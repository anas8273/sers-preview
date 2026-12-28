/**
 * SERS v8.2-S13 — Specialist Deepening tRPC Router (`specialistDeepRouter`):
 * - `behCase`: 100+100 Conduct/Attendance Ledger, hard `409 COMPENSATION_EXCEEDS_DEDUCTION`,
 *   hard `409 ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED`, Early Warning (`KS-13`) &
 *   strictly PDPL-anonymized Behavioral Phenomena Map.
 * - `kgObservation`: 7 Saudi Early Learning Standards (`SELS_DOMAINS_7`), `no_opportunity`
 *   exclusion, and optimistic `revision` locking (`409 KG_OBSERVATION_REVISION_CONFLICT`).
 * - `spedIep`: 36-goal SMART Arabic IEP Goal Bank, plan CRUD, goal mastery tracking, and
 *   Teacher-to-Teacher IEP Handover (`KS-13`) with strict active org membership verification
 *   on the target teacher + audit trail.
 * - `giftedCare`: Staged Gifted Nomination workflow (`withdrawn_no_show`), Individual
 *   Gifted Care Plan (`carePlanJson`), and hard `409 GIFTED_WINNER_NOT_ELIGIBLE` guard
 *   against awarding absent or withdrawn students.
 *
 * Security & PDPL Invariants:
 * - Strict active organization membership (`memberships.status = "active"`) on ALL org routes.
 * - Cross-org IDOR blocked on every single query and mutation.
 * - Zero student PII/aliases inside anonymized Behavioral Phenomena Map responses.
 * - Strict official Saudi MoE principal terminology ("مدير المدرسة" / "مديرة المدرسة").
 */

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import { giftedNominations } from "../drizzle/school-modules";
import {
  behCaseRecords,
  kgChildObservations,
  spedIepHandovers,
  spedIepPlans,
  type BehCaseRecord,
  type KgChildObservation,
  type SpedIepHandover,
  type SpedIepPlan,
} from "../drizzle/specialist-deepening";
import {
  ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE,
  aggregateAnonymizedBehavioralPhenomenaMap,
  BEH_ABSENCE_CLASSIFICATIONS,
  BEH_CASE_KINDS,
  BEH_CASE_STATUSES,
  BEH_PHENOMENA_CATEGORIES,
  BEH_TRACKS,
  BEH_VIOLATION_DEGREES_5,
  computeBehavior100Plus100Score,
  computeIepOverallMastery,
  computeKgSelsProgress,
  getBehaviorViolationDegreeMeta,
  GIFTED_AWARD_LEVELS,
  GIFTED_NATIONAL_OPPORTUNITIES,
  GIFTED_WORKFLOW_STATUSES,
  KG_LEVELS,
  KG_OBSERVATION_REVISION_CONFLICT_CODE,
  KG_OBSERVATION_STATES,
  searchSpedIepGoalBank,
  SELS_DOMAIN_IDS,
  SELS_DOMAINS_7,
  SPED_GUARDIAN_CONSENT_STATUSES,
  SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE,
  SPED_IEP_GOAL_BANK,
  SPED_IEP_GOAL_STATUSES,
  SPED_SUPPORT_CATEGORIES,
  SPED_SUPPORT_CATEGORY_LABELS_AR,
  validateBehaviorCompensation,
  validateGiftedStatusTransition,
  type Behavior100Plus100Score,
  type BehaviorCompensationEntry,
  type GiftedCarePlanPayload,
  type GiftedWorkflowStatus,
  type KgSelsIndicatorObservation,
  type SpedIepPlanGoalItem,
} from "../shared/specialist-deepening-contracts";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";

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

async function assertActiveOrgMembership(
  db: DbLike,
  organizationId: number,
  userId: number,
): Promise<{
  org: { id: number; name: string };
  membership: { id: number; role: string; status: string };
}> {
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

function getTodayRiyadhIso(): string {
  const now = new Date();
  const riyadhMs = now.getTime() + 3 * 60 * 60 * 1000;
  return new Date(riyadhMs).toISOString().slice(0, 10);
}

async function computeStudentScoreInOrg(
  db: DbLike,
  organizationId: number,
  studentAliasId: string,
): Promise<Behavior100Plus100Score> {
  const rows = await db
    .select({
      track: behCaseRecords.track,
      deductedPoints: behCaseRecords.deductedPoints,
      compensatedPoints: behCaseRecords.compensatedPoints,
      excellenceBonusPoints: behCaseRecords.excellenceBonusPoints,
    })
    .from(behCaseRecords)
    .where(
      and(
        eq(behCaseRecords.organizationId, organizationId),
        eq(behCaseRecords.studentAliasId, studentAliasId),
      ),
    );
  return computeBehavior100Plus100Score(rows);
}

function isMysqlDuplicateError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as {
    code?: string;
    errno?: number;
    cause?: { code?: string; errno?: number };
  };
  return (
    e.code === "ER_DUP_ENTRY" ||
    e.errno === 1062 ||
    e.cause?.code === "ER_DUP_ENTRY" ||
    e.cause?.errno === 1062
  );
}

// ─── Sub-router 1: BEH-CASE (100+100 Ledger, Compensation, Absence Lock & KS-13) ─

const behCaseRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        studentAliasId: z.string().trim().min(2).max(64),
        gradeCode: z.string().trim().min(1).max(64),
        gradeLabelAr: z.string().trim().min(2).max(120),
        academicYear: z.string().trim().min(3).max(32).default("1448هـ"),
        academicTerm: z
          .string()
          .trim()
          .min(2)
          .max(64)
          .default("الفصل الدراسي الثاني"),
        track: z.enum(BEH_TRACKS).default("behavior"),
        caseKind: z.enum(BEH_CASE_KINDS).default("behavior_violation"),
        violationDegree: z.number().int().min(1).max(5).nullable().optional(),
        phenomenonCategory: z
          .enum(BEH_PHENOMENA_CATEGORIES)
          .default("classroom_disruption"),
        incidentDateIso: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        weekdayIndex: z.number().int().min(0).max(4).default(0),
        periodSlot: z.number().int().min(1).max(8).default(1),
        absenceClassification: z
          .enum(BEH_ABSENCE_CLASSIFICATIONS)
          .nullable()
          .optional(),
        deductedPoints: z.number().int().min(0).max(100).optional(),
        excellenceBonusPoints: z.number().int().min(0).max(50).default(0),
        applyDisciplineNow: z.boolean().default(false),
        summaryAr: z.string().trim().min(3).max(2000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const isUnclassifiedAbsence =
        input.caseKind === "absence_unclassified" ||
        input.absenceClassification === "unclassified";

      // Hard 1447H rule: block any disciplinary action or deduction on unclassified absence
      if (
        isUnclassifiedAbsence &&
        (input.applyDisciplineNow || (input.deductedPoints ?? 0) > 0)
      ) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `${ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE}: قواعد السلوك والمواظبة 1447هـ: يُحظر تطبيق إجراء تأديبي أو خصم درجات على غياب غير مصنف؛ يرجى تصنيف الغياب (بعذر أو بدون عذر) أولاً.`,
        });
      }

      const effectiveTrack = isUnclassifiedAbsence ? "attendance" : input.track;
      const effectiveAbsenceClassification = isUnclassifiedAbsence
        ? "unclassified"
        : (input.absenceClassification ?? null);
      const disciplineActionBlocked = isUnclassifiedAbsence;

      let effectiveDeductedPoints = input.deductedPoints ?? 0;
      if (isUnclassifiedAbsence) {
        effectiveDeductedPoints = 0;
      } else if (
        input.caseKind === "behavior_violation" &&
        input.deductedPoints === undefined &&
        input.violationDegree
      ) {
        effectiveDeductedPoints = getBehaviorViolationDegreeMeta(
          input.violationDegree,
        ).defaultDeductionPoints;
      } else if (
        input.caseKind === "absence_classified" &&
        effectiveAbsenceClassification === "unexcused" &&
        input.deductedPoints === undefined
      ) {
        effectiveDeductedPoints = 1;
      }

      const initialStatus = disciplineActionBlocked
        ? "awaiting_absence_classification"
        : input.caseKind === "positive_note"
          ? "resolved"
          : (input.violationDegree ?? 0) >= 4
            ? "escalated"
            : "open";

      const incidentDateIso = input.incidentDateIso ?? getTodayRiyadhIso();

      const [inserted] = await db.insert(behCaseRecords).values({
        organizationId: org.id,
        studentAliasId: input.studentAliasId,
        gradeCode: input.gradeCode,
        gradeLabelAr: input.gradeLabelAr,
        academicYear: input.academicYear,
        academicTerm: input.academicTerm,
        track: effectiveTrack,
        caseKind: input.caseKind,
        violationDegree: input.violationDegree ?? null,
        phenomenonCategory: input.phenomenonCategory,
        incidentDateIso,
        weekdayIndex: input.weekdayIndex,
        periodSlot: input.periodSlot,
        absenceClassification: effectiveAbsenceClassification,
        disciplineActionBlocked,
        deductedPoints: effectiveDeductedPoints,
        compensatedPoints: 0,
        excellenceBonusPoints: input.excellenceBonusPoints,
        status: initialStatus,
        summaryAr: input.summaryAr,
        compensationHistoryJson: [],
        createdByUserId: ctx.user.id,
      });

      const caseId = Number(inserted.insertId);
      const [record] = await db
        .select()
        .from(behCaseRecords)
        .where(eq(behCaseRecords.id, caseId))
        .limit(1);

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: "beh_case.create",
        resourceType: "beh_case_record",
        resourceId: String(caseId),
        metadata: {
          organizationId: org.id,
          track: effectiveTrack,
          caseKind: input.caseKind,
          deductedPoints: effectiveDeductedPoints,
          disciplineActionBlocked,
        },
      });

      const studentScore100Plus100 = await computeStudentScoreInOrg(
        db,
        org.id,
        input.studentAliasId,
      );

      return {
        caseRecord: record!,
        studentScore100Plus100,
      };
    }),

  list: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          studentAliasId: z.string().trim().max(64).optional(),
          gradeCode: z.string().trim().max(64).optional(),
          status: z.enum(BEH_CASE_STATUSES).optional(),
          track: z.enum(BEH_TRACKS).optional(),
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

      const conditions = [eq(behCaseRecords.organizationId, org.id)];
      if (input?.studentAliasId) {
        conditions.push(
          eq(behCaseRecords.studentAliasId, input.studentAliasId),
        );
      }
      if (input?.gradeCode) {
        conditions.push(eq(behCaseRecords.gradeCode, input.gradeCode));
      }
      if (input?.status) {
        conditions.push(eq(behCaseRecords.status, input.status));
      }
      if (input?.track) {
        conditions.push(eq(behCaseRecords.track, input.track));
      }

      const records: BehCaseRecord[] = await db
        .select()
        .from(behCaseRecords)
        .where(and(...conditions))
        .orderBy(desc(behCaseRecords.id))
        .limit(200);

      // Compute 100+100 score per distinct student alias present in results
      const byAlias = new Map<string, BehCaseRecord[]>();
      for (const r of records) {
        const bucket = byAlias.get(r.studentAliasId) ?? [];
        bucket.push(r);
        byAlias.set(r.studentAliasId, bucket);
      }

      const studentScores: Array<{
        studentAliasId: string;
        gradeLabelAr: string;
        score: Behavior100Plus100Score;
        openCasesCount: number;
        unclassifiedAbsencesCount: number;
      }> = [];

      for (const [alias, list] of Array.from(byAlias.entries())) {
        studentScores.push({
          studentAliasId: alias,
          gradeLabelAr: list[0]?.gradeLabelAr ?? "",
          score: computeBehavior100Plus100Score(list),
          openCasesCount: list.filter(i => i.status !== "resolved").length,
          unclassifiedAbsencesCount: list.filter(
            i => i.absenceClassification === "unclassified",
          ).length,
        });
      }

      return {
        organizationId: org.id,
        organizationName: org.name,
        records,
        studentScores,
        violationDegrees: BEH_VIOLATION_DEGREES_5,
      };
    }),

  recordCompensation: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        caseId: z.number().int().positive(),
        compensationPoints: z.number().int().min(1).max(100),
        programTitleAr: z.string().trim().min(3).max(240),
        noteAr: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const { updated, remainingCompensable, studentAliasId } =
        await db.transaction(async tx => {
          const [existing] = await tx
            .select()
            .from(behCaseRecords)
            .where(
              and(
                eq(behCaseRecords.id, input.caseId),
                eq(behCaseRecords.organizationId, org.id),
              ),
            )
            .limit(1)
            .for("update");

          if (!existing) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "الحالة السلوكية المطلوبة غير موجودة في هذه المدرسة.",
            });
          }

          if (
            existing.disciplineActionBlocked ||
            existing.absenceClassification === "unclassified"
          ) {
            throw new TRPCError({
              code: "CONFLICT",
              message: `${ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE}: لا يمكن تسجيل تعويض أو إجراء على حالة غياب غير مصنف؛ يرجى تصنيف الغياب أولاً.`,
            });
          }

          const check = validateBehaviorCompensation({
            deductedPoints: existing.deductedPoints,
            alreadyCompensatedPoints: existing.compensatedPoints,
            requestedCompensationPoints: input.compensationPoints,
          });

          if (!check.allowed) {
            throw new TRPCError({
              code: "CONFLICT",
              message:
                check.messageAr ??
                "COMPENSATION_EXCEEDS_DEDUCTION: نقاط التعويض تتجاوز قيمة الخصم الفعلي.",
            });
          }

          const entry: BehaviorCompensationEntry = {
            id: `cmp_${randomBytes(6).toString("hex")}`,
            points: input.compensationPoints,
            programTitleAr: input.programTitleAr,
            recordedAtIso: new Date().toISOString(),
            recordedByUserId: ctx.user.id,
            ...(input.noteAr ? { noteAr: input.noteAr } : {}),
          };

          const nextHistory = [
            ...(Array.isArray(existing.compensationHistoryJson)
              ? existing.compensationHistoryJson
              : []),
            entry,
          ];

          const nextStatus =
            check.nextCompensatedTotal >= existing.deductedPoints
              ? "compensated"
              : existing.status;

          await tx
            .update(behCaseRecords)
            .set({
              compensatedPoints: check.nextCompensatedTotal,
              status: nextStatus,
              compensationHistoryJson: nextHistory,
            })
            .where(
              and(
                eq(behCaseRecords.id, existing.id),
                eq(behCaseRecords.organizationId, org.id),
              ),
            );

          const [updatedRow] = await tx
            .select()
            .from(behCaseRecords)
            .where(eq(behCaseRecords.id, existing.id))
            .limit(1);

          await tx.insert(auditLogs).values({
            actorUserId: ctx.user.id,
            action: "beh_case.compensation_recorded",
            resourceType: "beh_case_record",
            resourceId: String(existing.id),
            metadata: {
              organizationId: org.id,
              compensationPoints: input.compensationPoints,
              compensatedTotal: check.nextCompensatedTotal,
              deductedPoints: existing.deductedPoints,
            },
          });

          return {
            updated: updatedRow!,
            remainingCompensable: check.remainingCompensable,
            studentAliasId: existing.studentAliasId,
          };
        });

      const studentScore100Plus100 = await computeStudentScoreInOrg(
        db,
        org.id,
        studentAliasId,
      );

      return {
        caseRecord: updated,
        remainingCompensable,
        studentScore100Plus100,
      };
    }),

  classifyAbsence: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        caseId: z.number().int().positive(),
        classification: z.enum(BEH_ABSENCE_CLASSIFICATIONS),
        applyDisciplineAction: z.boolean().default(false),
        deductedPoints: z.number().int().min(0).max(20).optional(),
        noteAr: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select()
        .from(behCaseRecords)
        .where(
          and(
            eq(behCaseRecords.id, input.caseId),
            eq(behCaseRecords.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "سجل الغياب المطلوب غير موجود في هذه المدرسة.",
        });
      }

      if (input.classification === "unclassified") {
        if (input.applyDisciplineAction || (input.deductedPoints ?? 0) > 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE}: قواعد السلوك والمواظبة 1447هـ: يُحظر تطبيق إجراء تأديبي أو خصم مواظبة على غياب غير مصنف؛ يجب اختيار (بعذر) أو (بدون عذر) أولاً.`,
          });
        }
        return {
          caseRecord: existing,
          studentScore100Plus100: await computeStudentScoreInOrg(
            db,
            org.id,
            existing.studentAliasId,
          ),
        };
      }

      const nextDeducted =
        input.classification === "excused"
          ? 0
          : (input.deductedPoints ?? Math.max(1, existing.deductedPoints));
      const nextStatus =
        input.classification === "excused" ? "resolved" : "open";
      const nextSummary = input.noteAr
        ? `${existing.summaryAr} — [تصنيف الغياب: ${input.classification === "excused" ? "بعذر مقبول" : "بدون عذر"} — ${input.noteAr}]`
        : existing.summaryAr;

      await db
        .update(behCaseRecords)
        .set({
          caseKind: "absence_classified",
          absenceClassification: input.classification,
          disciplineActionBlocked: false,
          deductedPoints: nextDeducted,
          status: nextStatus,
          summaryAr: nextSummary,
        })
        .where(
          and(
            eq(behCaseRecords.id, existing.id),
            eq(behCaseRecords.organizationId, org.id),
          ),
        );

      const [updated] = await db
        .select()
        .from(behCaseRecords)
        .where(eq(behCaseRecords.id, existing.id))
        .limit(1);

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: "beh_case.absence_classified",
        resourceType: "beh_case_record",
        resourceId: String(existing.id),
        metadata: {
          organizationId: org.id,
          classification: input.classification,
          deductedPoints: nextDeducted,
        },
      });

      const studentScore100Plus100 = await computeStudentScoreInOrg(
        db,
        org.id,
        existing.studentAliasId,
      );

      return {
        caseRecord: updated!,
        studentScore100Plus100,
      };
    }),

  earlyWarningAndPhenomenaMap: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          academicTerm: z.string().trim().max(64).optional(),
          gradeCode: z.string().trim().max(64).optional(),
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

      const conditions = [eq(behCaseRecords.organizationId, org.id)];
      if (input?.academicTerm) {
        conditions.push(eq(behCaseRecords.academicTerm, input.academicTerm));
      }
      if (input?.gradeCode) {
        conditions.push(eq(behCaseRecords.gradeCode, input.gradeCode));
      }

      const rows = await db
        .select()
        .from(behCaseRecords)
        .where(and(...conditions));

      // Strict PDPL anonymization: ZERO student aliases, names, or IDs in response!
      const phenomenaMap = aggregateAnonymizedBehavioralPhenomenaMap(
        rows.map(r => ({
          studentAliasId: r.studentAliasId,
          gradeCode: r.gradeCode,
          gradeLabelAr: r.gradeLabelAr,
          phenomenonCategory: r.phenomenonCategory,
          violationDegree: r.violationDegree,
          weekdayIndex: r.weekdayIndex,
          periodSlot: r.periodSlot,
          incidentDateIso: r.incidentDateIso,
          deductedPoints: r.deductedPoints,
          compensatedPoints: r.compensatedPoints,
          track: r.track,
          absenceClassification: r.absenceClassification,
          status: r.status,
        })),
      );

      const unclassifiedPendingCount = rows.filter(
        r => r.disciplineActionBlocked || r.absenceClassification === "unclassified",
      ).length;

      return {
        organizationId: org.id,
        organizationName: org.name,
        pdplAnonymized: true as const,
        unclassifiedPendingCount,
        phenomenaMap,
      };
    }),
});

// ─── Sub-router 2: OBS-CHILD (KG SELS 7 Domains + Optimistic Revision Lock) ─

const kgIndicatorInputSchema = z.object({
  domainId: z.enum(SELS_DOMAIN_IDS),
  indicatorCode: z.string().trim().min(2).max(32),
  indicatorTitleAr: z.string().trim().min(2).max(240),
  state: z.enum(KG_OBSERVATION_STATES),
  noteAr: z.string().trim().max(300).optional(),
});

const kgObservationRouter = router({
  create: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        childAliasId: z.string().trim().min(2).max(64),
        kgLevel: z.enum(KG_LEVELS).default("kg2"),
        academicYear: z.string().trim().min(3).max(32).default("1448هـ"),
        academicTerm: z
          .string()
          .trim()
          .min(2)
          .max(64)
          .default("الفصل الدراسي الثاني"),
        unitTitleAr: z.string().trim().min(2).max(180),
        observationDateIso: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        indicators: z.array(kgIndicatorInputSchema).min(1).max(60),
        guardianPhotoConsentVerified: z.boolean().default(false),
        familySummaryNoteAr: z.string().trim().max(2000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const indicators: KgSelsIndicatorObservation[] = input.indicators;
      const progress = computeKgSelsProgress(indicators);

      const [inserted] = await db.insert(kgChildObservations).values({
        organizationId: org.id,
        childAliasId: input.childAliasId,
        kgLevel: input.kgLevel,
        academicYear: input.academicYear,
        academicTerm: input.academicTerm,
        unitTitleAr: input.unitTitleAr,
        observationDateIso: input.observationDateIso ?? getTodayRiyadhIso(),
        indicatorsJson: indicators,
        observedCount: progress.observedCount,
        notShownCount: progress.notShownCount,
        noOpportunityCount: progress.noOpportunityCount,
        progressPercent:
          progress.progressPercent === null
            ? null
            : progress.progressPercent.toFixed(1),
        guardianPhotoConsentVerified: input.guardianPhotoConsentVerified,
        earlyReferralRecommended: progress.earlyReferralRecommended,
        familySummaryNoteAr: input.familySummaryNoteAr ?? null,
        revision: 1,
        createdByUserId: ctx.user.id,
        updatedByUserId: ctx.user.id,
      });

      const obsId = Number(inserted.insertId);
      const [observation] = await db
        .select()
        .from(kgChildObservations)
        .where(eq(kgChildObservations.id, obsId))
        .limit(1);

      return {
        observation: observation!,
        progress,
      };
    }),

  list: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          childAliasId: z.string().trim().max(64).optional(),
          kgLevel: z.enum(KG_LEVELS).optional(),
          academicTerm: z.string().trim().max(64).optional(),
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

      const conditions = [eq(kgChildObservations.organizationId, org.id)];
      if (input?.childAliasId) {
        conditions.push(
          eq(kgChildObservations.childAliasId, input.childAliasId),
        );
      }
      if (input?.kgLevel) {
        conditions.push(eq(kgChildObservations.kgLevel, input.kgLevel));
      }
      if (input?.academicTerm) {
        conditions.push(
          eq(kgChildObservations.academicTerm, input.academicTerm),
        );
      }

      const observations: KgChildObservation[] = await db
        .select()
        .from(kgChildObservations)
        .where(and(...conditions))
        .orderBy(desc(kgChildObservations.id))
        .limit(200);

      return {
        organizationId: org.id,
        organizationName: org.name,
        observations,
        selsDomains: SELS_DOMAINS_7,
      };
    }),

  updateWithRevision: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        observationId: z.number().int().positive(),
        expectedRevision: z.number().int().min(1),
        unitTitleAr: z.string().trim().min(2).max(180).optional(),
        indicators: z.array(kgIndicatorInputSchema).min(1).max(60).optional(),
        guardianPhotoConsentVerified: z.boolean().optional(),
        familySummaryNoteAr: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select()
        .from(kgChildObservations)
        .where(
          and(
            eq(kgChildObservations.id, input.observationId),
            eq(kgChildObservations.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "بطاقة ملاحظة الطفل غير موجودة في هذه المدرسة.",
        });
      }

      if (existing.revision !== input.expectedRevision) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `${KG_OBSERVATION_REVISION_CONFLICT_CODE}: تعارض إصدار التزامن (الإصدار الحالي ${existing.revision} مقابل المتوقع ${input.expectedRevision}). يرجى تحديث البطاقة قبل إعادة الحفظ لتجنب مسح ملاحظات الزميلة.`,
        });
      }

      const nextIndicators: KgSelsIndicatorObservation[] =
        input.indicators ?? existing.indicatorsJson;
      const progress = computeKgSelsProgress(nextIndicators);

      const [updateResult] = await db
        .update(kgChildObservations)
        .set({
          unitTitleAr: input.unitTitleAr ?? existing.unitTitleAr,
          indicatorsJson: nextIndicators,
          observedCount: progress.observedCount,
          notShownCount: progress.notShownCount,
          noOpportunityCount: progress.noOpportunityCount,
          progressPercent:
            progress.progressPercent === null
              ? null
              : progress.progressPercent.toFixed(1),
          guardianPhotoConsentVerified:
            input.guardianPhotoConsentVerified ??
            existing.guardianPhotoConsentVerified,
          earlyReferralRecommended: progress.earlyReferralRecommended,
          familySummaryNoteAr:
            input.familySummaryNoteAr === undefined
              ? existing.familySummaryNoteAr
              : input.familySummaryNoteAr,
          revision: existing.revision + 1,
          updatedByUserId: ctx.user.id,
        })
        .where(
          and(
            eq(kgChildObservations.id, existing.id),
            eq(kgChildObservations.organizationId, org.id),
            eq(kgChildObservations.revision, input.expectedRevision),
          ),
        );

      if (Number(updateResult.affectedRows ?? 0) === 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `${KG_OBSERVATION_REVISION_CONFLICT_CODE}: تم تحديث بطاقة الملاحظة للتو في جلسة متزامنة أخرى؛ يرجى التحديث وإعادة المحاولة.`,
        });
      }

      const [updated] = await db
        .select()
        .from(kgChildObservations)
        .where(eq(kgChildObservations.id, existing.id))
        .limit(1);

      return {
        observation: updated!,
        progress,
      };
    }),
});

// ─── Sub-router 3: SPED-IEP (Goal Bank, Plans, Progress & Teacher Handover KS-13) ─

const spedPlanGoalInputSchema = z.object({
  goalCode: z.string().trim().min(2).max(32),
  domainAr: z.string().trim().min(2).max(160),
  smartGoalAr: z.string().trim().min(5).max(800),
  masteryCriterionPct: z.number().int().min(50).max(100).default(80),
  currentProgressPct: z.number().int().min(0).max(100).default(0),
  status: z.enum(SPED_IEP_GOAL_STATUSES).default("not_started"),
  lastSessionNoteAr: z.string().trim().max(400).optional(),
});

const spedIepRouter = router({
  getGoalBank: publicProcedure
    .input(
      z
        .object({
          category: z.union([z.enum(SPED_SUPPORT_CATEGORIES), z.literal("all")]).optional(),
          query: z.string().trim().max(120).optional(),
        })
        .optional(),
    )
    .query(({ input }) => {
      const goals = searchSpedIepGoalBank({
        category: input?.category ?? "all",
        query: input?.query ?? "",
      });
      return {
        totalBankSize: SPED_IEP_GOAL_BANK.length,
        categories: SPED_SUPPORT_CATEGORIES.map(id => ({
          id,
          labelAr: SPED_SUPPORT_CATEGORY_LABELS_AR[id],
          count: SPED_IEP_GOAL_BANK.filter(g => g.category === id).length,
        })),
        goals,
      };
    }),

  createPlan: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        studentAliasId: z.string().trim().min(2).max(64),
        gradeLabelAr: z.string().trim().min(2).max(120),
        academicYear: z.string().trim().min(3).max(32).default("1448هـ"),
        academicTerm: z
          .string()
          .trim()
          .min(2)
          .max(64)
          .default("الفصل الدراسي الثاني"),
        supportCategory: z.enum(SPED_SUPPORT_CATEGORIES),
        isEarlyInterventionTrack: z.boolean().default(false),
        assignedTeacherUserId: z.number().int().positive().optional(),
        planTitleAr: z.string().trim().min(3).max(200),
        baselineSummaryAr: z.string().trim().min(5).max(2000),
        goals: z.array(spedPlanGoalInputSchema).min(1).max(30),
        accommodations: z.array(z.string().trim().min(2).max(200)).default([]),
        mdtMembers: z.array(z.string().trim().min(2).max(160)).default([]),
        guardianConsentStatus: z
          .enum(SPED_GUARDIAN_CONSENT_STATUSES)
          .default("draft"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const targetTeacherId = input.assignedTeacherUserId ?? ctx.user.id;
      if (targetTeacherId !== ctx.user.id) {
        const [targetMem] = await db
          .select({ id: memberships.id })
          .from(memberships)
          .where(
            and(
              eq(memberships.organizationId, org.id),
              eq(memberships.userId, targetTeacherId),
              eq(memberships.status, "active"),
            ),
          )
          .limit(1);
        if (!targetMem) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: `${SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE}: المعلم المعيّن للخطة لا يملك عضوية نشطة في هذه المدرسة.`,
          });
        }
      }

      const nowIso = new Date().toISOString();
      const goalsJson: SpedIepPlanGoalItem[] = input.goals.map(g => ({
        ...g,
        updatedAtIso: nowIso,
      }));
      const mastery = computeIepOverallMastery(goalsJson);

      const [inserted] = await db.insert(spedIepPlans).values({
        organizationId: org.id,
        studentAliasId: input.studentAliasId,
        gradeLabelAr: input.gradeLabelAr,
        academicYear: input.academicYear,
        academicTerm: input.academicTerm,
        supportCategory: input.supportCategory,
        isEarlyInterventionTrack: input.isEarlyInterventionTrack,
        assignedTeacherUserId: targetTeacherId,
        planTitleAr: input.planTitleAr,
        baselineSummaryAr: input.baselineSummaryAr,
        goalsJson,
        accommodationsJson: input.accommodations,
        mdtMembersJson: input.mdtMembers,
        guardianConsentStatus: input.guardianConsentStatus,
        status: "active",
        overallMasteryPercent: mastery.overallMasteryPercent,
        createdByUserId: ctx.user.id,
      });

      const planId = Number(inserted.insertId);
      const [plan] = await db
        .select()
        .from(spedIepPlans)
        .where(eq(spedIepPlans.id, planId))
        .limit(1);

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: "sped_iep.plan_created",
        resourceType: "sped_iep_plan",
        resourceId: String(planId),
        metadata: {
          organizationId: org.id,
          supportCategory: input.supportCategory,
          goalsCount: goalsJson.length,
        },
      });

      return { plan: plan!, mastery };
    }),

  listPlans: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          studentAliasId: z.string().trim().max(64).optional(),
          supportCategory: z.enum(SPED_SUPPORT_CATEGORIES).optional(),
          assignedTeacherUserId: z.number().int().positive().optional(),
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

      const conditions = [eq(spedIepPlans.organizationId, org.id)];
      if (input?.studentAliasId) {
        conditions.push(eq(spedIepPlans.studentAliasId, input.studentAliasId));
      }
      if (input?.supportCategory) {
        conditions.push(
          eq(spedIepPlans.supportCategory, input.supportCategory),
        );
      }
      if (input?.assignedTeacherUserId) {
        conditions.push(
          eq(spedIepPlans.assignedTeacherUserId, input.assignedTeacherUserId),
        );
      }

      const plans: SpedIepPlan[] = await db
        .select()
        .from(spedIepPlans)
        .where(and(...conditions))
        .orderBy(desc(spedIepPlans.id))
        .limit(200);

      const orgActiveMembers = await db
        .select({
          userId: memberships.userId,
          role: memberships.role,
          name: users.name,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.organizationId, org.id),
            eq(memberships.status, "active"),
          ),
        )
        .orderBy(asc(memberships.id));

      return {
        organizationId: org.id,
        organizationName: org.name,
        plans,
        orgActiveTeachers: orgActiveMembers.map(m => ({
          userId: m.userId,
          name: m.name ?? `عضو #${m.userId}`,
          role: m.role,
        })),
      };
    }),

  updateGoalProgress: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        planId: z.number().int().positive(),
        goalCode: z.string().trim().min(2).max(32),
        currentProgressPct: z.number().int().min(0).max(100),
        status: z.enum(SPED_IEP_GOAL_STATUSES).optional(),
        sessionNoteAr: z.string().trim().max(400).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select()
        .from(spedIepPlans)
        .where(
          and(
            eq(spedIepPlans.id, input.planId),
            eq(spedIepPlans.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الخطة التربوية الفردية غير موجودة في هذه المدرسة.",
        });
      }

      let foundGoal = false;
      const nowIso = new Date().toISOString();
      const nextGoals: SpedIepPlanGoalItem[] = existing.goalsJson.map(goal => {
        if (goal.goalCode !== input.goalCode) return goal;
        foundGoal = true;
        const autoStatus =
          input.status ??
          (input.currentProgressPct >= goal.masteryCriterionPct
            ? "mastered"
            : input.currentProgressPct > 0
              ? "in_progress"
              : "not_started");
        return {
          ...goal,
          currentProgressPct: input.currentProgressPct,
          status: autoStatus,
          ...(input.sessionNoteAr
            ? { lastSessionNoteAr: input.sessionNoteAr }
            : {}),
          updatedAtIso: nowIso,
        };
      });

      if (!foundGoal) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: `الهدف ${input.goalCode} غير موجود داخل هذه الخطة التربوية الفردية.`,
        });
      }

      const mastery = computeIepOverallMastery(nextGoals);
      await db
        .update(spedIepPlans)
        .set({
          goalsJson: nextGoals,
          overallMasteryPercent: mastery.overallMasteryPercent,
        })
        .where(
          and(
            eq(spedIepPlans.id, existing.id),
            eq(spedIepPlans.organizationId, org.id),
          ),
        );

      const [updated] = await db
        .select()
        .from(spedIepPlans)
        .where(eq(spedIepPlans.id, existing.id))
        .limit(1);

      return { plan: updated!, mastery };
    }),

  handoverPlanToTeacher: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        planId: z.number().int().positive(),
        toTeacherUserId: z.number().int().positive(),
        reasonAr: z.string().trim().min(3).max(400),
        handoverSummaryAr: z.string().trim().min(5).max(2000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select()
        .from(spedIepPlans)
        .where(
          and(
            eq(spedIepPlans.id, input.planId),
            eq(spedIepPlans.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الخطة التربوية الفردية غير موجودة في هذه المدرسة.",
        });
      }

      // Verify target teacher has ACTIVE membership in the SAME organization (blocks cross-org / suspended IDOR!)
      const [targetMembership] = await db
        .select({
          id: memberships.id,
          userId: memberships.userId,
          status: memberships.status,
        })
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, org.id),
            eq(memberships.userId, input.toTeacherUserId),
            eq(memberships.status, "active"),
          ),
        )
        .limit(1);

      if (!targetMembership) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `${SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE}: يُحظر نقل ملف البرنامج التربوي الفردي إلى مستخدم لا يملك عضوية نشطة في المدرسة نفسها.`,
        });
      }

      const fromTeacherUserId = existing.assignedTeacherUserId;

      const handoverId = await db.transaction(async tx => {
        const [ins] = await tx.insert(spedIepHandovers).values({
          organizationId: org.id,
          iepPlanId: existing.id,
          fromTeacherUserId,
          toTeacherUserId: input.toTeacherUserId,
          initiatedByUserId: ctx.user.id,
          reasonAr: input.reasonAr,
          handoverSummaryAr: input.handoverSummaryAr,
          goalsSnapshotCount: existing.goalsJson.length,
          masteryAtHandoverPercent: existing.overallMasteryPercent,
          status: "completed",
        });

        await tx
          .update(spedIepPlans)
          .set({
            assignedTeacherUserId: input.toTeacherUserId,
            status: "handed_over",
          })
          .where(
            and(
              eq(spedIepPlans.id, existing.id),
              eq(spedIepPlans.organizationId, org.id),
            ),
          );

        await tx.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "sped_iep.handover_completed",
          resourceType: "sped_iep_plan",
          resourceId: String(existing.id),
          metadata: {
            organizationId: org.id,
            fromTeacherUserId,
            toTeacherUserId: input.toTeacherUserId,
            goalsSnapshotCount: existing.goalsJson.length,
            masteryAtHandoverPercent: existing.overallMasteryPercent,
          },
        });

        return Number(ins.insertId);
      });

      const [updatedPlan] = await db
        .select()
        .from(spedIepPlans)
        .where(eq(spedIepPlans.id, existing.id))
        .limit(1);

      const [handover] = await db
        .select()
        .from(spedIepHandovers)
        .where(eq(spedIepHandovers.id, handoverId))
        .limit(1);

      return {
        plan: updatedPlan!,
        handover: handover!,
      };
    }),

  listHandovers: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          planId: z.number().int().positive().optional(),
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

      const conditions = [eq(spedIepHandovers.organizationId, org.id)];
      if (input?.planId) {
        conditions.push(eq(spedIepHandovers.iepPlanId, input.planId));
      }

      const handovers: SpedIepHandover[] = await db
        .select()
        .from(spedIepHandovers)
        .where(and(...conditions))
        .orderBy(desc(spedIepHandovers.id))
        .limit(100);

      const userIds = Array.from(
        new Set(
          handovers.flatMap(h => [
            h.fromTeacherUserId,
            h.toTeacherUserId,
            h.initiatedByUserId,
          ]),
        ),
      );
      const userMap = new Map<number, string>();
      if (userIds.length > 0) {
        const uRows = await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds));
        for (const u of uRows) {
          userMap.set(u.id, u.name ?? `عضو #${u.id}`);
        }
      }

      return {
        organizationId: org.id,
        organizationName: org.name,
        handovers: handovers.map(h => ({
          ...h,
          fromTeacherName:
            userMap.get(h.fromTeacherUserId) ?? `معلم #${h.fromTeacherUserId}`,
          toTeacherName:
            userMap.get(h.toTeacherUserId) ?? `معلم #${h.toTeacherUserId}`,
          initiatedByName:
            userMap.get(h.initiatedByUserId) ?? `عضو #${h.initiatedByUserId}`,
        })),
      };
    }),
});

// ─── Sub-router 4: GIFT-NOM (Care Plan + Staged Status + 409 Absent-Winner Guard) ─

const giftedCareRouter = router({
  listNominations: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          opportunityKey: z.string().trim().max(128).optional(),
          nominationStatus: z.enum(GIFTED_WORKFLOW_STATUSES).optional(),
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

      const conditions = [eq(giftedNominations.organizationId, org.id)];
      if (input?.opportunityKey) {
        conditions.push(
          eq(giftedNominations.opportunityKey, input.opportunityKey),
        );
      }
      if (input?.nominationStatus) {
        conditions.push(
          eq(giftedNominations.nominationStatus, input.nominationStatus),
        );
      }

      const nominations = await db
        .select()
        .from(giftedNominations)
        .where(and(...conditions))
        .orderBy(desc(giftedNominations.id))
        .limit(200);

      return {
        organizationId: org.id,
        organizationName: org.name,
        nominations,
        nationalOpportunities: GIFTED_NATIONAL_OPPORTUNITIES,
      };
    }),

  createNomination: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        opportunityKey: z.string().trim().min(2).max(128),
        opportunityTitle: z.string().trim().min(3).max(255),
        studentCode: z.string().trim().min(2).max(128),
        nominationNoteAr: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      try {
        const [inserted] = await db.insert(giftedNominations).values({
          organizationId: org.id,
          creatorUserId: ctx.user.id,
          opportunityKey: input.opportunityKey,
          opportunityTitle: input.opportunityTitle,
          studentCode: input.studentCode,
          nominationStatus: "nominated",
          nominationEventJson: {
            nominatedByUserId: ctx.user.id,
            nominatedAtIso: new Date().toISOString(),
            noteAr: input.nominationNoteAr ?? null,
          },
          participationEventJson: null,
          resultEventJson: null,
          carePlanJson: null,
        });

        const nomId = Number(inserted.insertId);
        const [nomination] = await db
          .select()
          .from(giftedNominations)
          .where(eq(giftedNominations.id, nomId))
          .limit(1);

        return { nomination: nomination! };
      } catch (err) {
        if (isMysqlDuplicateError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "الطالب مرشّح مسبقاً في هذه الفرصة للموهوبين.",
          });
        }
        throw err;
      }
    }),

  createCarePlan: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        nominationId: z.number().int().positive(),
        talentDomainAr: z.string().trim().min(2).max(180),
        mentorNameAr: z.string().trim().min(2).max(160),
        enrichmentProgramAr: z.string().trim().min(3).max(240),
        projectTitleAr: z.string().trim().max(240).optional(),
        milestonesAr: z.array(z.string().trim().min(2).max(240)).min(1).max(12),
        impactSummaryAr: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select()
        .from(giftedNominations)
        .where(
          and(
            eq(giftedNominations.id, input.nominationId),
            eq(giftedNominations.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "ترشيح الموهوب غير موجود في هذه المدرسة.",
        });
      }

      const carePlan: GiftedCarePlanPayload = {
        talentDomainAr: input.talentDomainAr,
        mentorNameAr: input.mentorNameAr,
        enrichmentProgramAr: input.enrichmentProgramAr,
        ...(input.projectTitleAr ? { projectTitleAr: input.projectTitleAr } : {}),
        milestonesAr: input.milestonesAr,
        ...(input.impactSummaryAr
          ? { impactSummaryAr: input.impactSummaryAr }
          : {}),
        updatedAtIso: new Date().toISOString(),
      };

      await db
        .update(giftedNominations)
        .set({
          carePlanJson: carePlan as unknown as Record<string, unknown>,
        })
        .where(
          and(
            eq(giftedNominations.id, existing.id),
            eq(giftedNominations.organizationId, org.id),
          ),
        );

      const [updated] = await db
        .select()
        .from(giftedNominations)
        .where(eq(giftedNominations.id, existing.id))
        .limit(1);

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: "gifted_care.plan_saved",
        resourceType: "gifted_nomination",
        resourceId: String(existing.id),
        metadata: {
          organizationId: org.id,
          milestonesCount: carePlan.milestonesAr.length,
        },
      });

      return {
        nomination: updated!,
        carePlan,
      };
    }),

  transitionNominationStatus: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        nominationId: z.number().int().positive(),
        nextStatus: z.enum(GIFTED_WORKFLOW_STATUSES),
        awardLevel: z.enum(GIFTED_AWARD_LEVELS).optional(),
        reasonAr: z.string().trim().max(500).optional(),
        scoreOrRankAr: z.string().trim().max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [existing] = await db
        .select()
        .from(giftedNominations)
        .where(
          and(
            eq(giftedNominations.id, input.nominationId),
            eq(giftedNominations.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "ترشيح الموهوب غير موجود في هذه المدرسة.",
        });
      }

      const currentStatus = existing.nominationStatus as GiftedWorkflowStatus;
      const transitionCheck = validateGiftedStatusTransition({
        currentStatus,
        nextStatus: input.nextStatus,
        awardLevel: input.awardLevel ?? null,
      });

      if (!transitionCheck.allowed) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            transitionCheck.messageAr ??
            "GIFTED_WINNER_NOT_ELIGIBLE: الطالب غير مؤهل لاعتماد الفوز.",
        });
      }

      const nowIso = new Date().toISOString();
      let participationEventJson = existing.participationEventJson;
      let resultEventJson = existing.resultEventJson;

      if (input.nextStatus === "participated") {
        participationEventJson = {
          status: "participated",
          recordedByUserId: ctx.user.id,
          recordedAtIso: nowIso,
          noteAr: input.reasonAr ?? null,
        };
      } else if (input.nextStatus === "withdrawn_no_show") {
        participationEventJson = {
          status: "withdrawn_no_show",
          recordedByUserId: ctx.user.id,
          recordedAtIso: nowIso,
          reasonAr: input.reasonAr ?? "انسحاب / عدم حضور الفعالية",
        };
        resultEventJson = null;
      } else if (input.nextStatus === "result_recorded") {
        resultEventJson = {
          awardLevel: input.awardLevel ?? "school_winner",
          scoreOrRankAr: input.scoreOrRankAr ?? null,
          noteAr: input.reasonAr ?? null,
          recordedByUserId: ctx.user.id,
          recordedAtIso: nowIso,
        };
      }

      await db
        .update(giftedNominations)
        .set({
          nominationStatus: input.nextStatus,
          participationEventJson,
          resultEventJson,
        })
        .where(
          and(
            eq(giftedNominations.id, existing.id),
            eq(giftedNominations.organizationId, org.id),
          ),
        );

      const [updated] = await db
        .select()
        .from(giftedNominations)
        .where(eq(giftedNominations.id, existing.id))
        .limit(1);

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: "gifted_care.status_transition",
        resourceType: "gifted_nomination",
        resourceId: String(existing.id),
        metadata: {
          organizationId: org.id,
          fromStatus: currentStatus,
          toStatus: input.nextStatus,
          awardLevel: input.awardLevel ?? null,
        },
      });

      return { nomination: updated! };
    }),
});

export const specialistDeepRouter = router({
  behCase: behCaseRouter,
  kgObservation: kgObservationRouter,
  spedIep: spedIepRouter,
  giftedCare: giftedCareRouter,
});

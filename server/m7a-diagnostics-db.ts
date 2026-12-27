import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { isAssignmentWritableNow } from "./assignment-db";
import {
  assets,
  memberships,
  organizations,
  outputs,
  reviews,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import {
  certBatches,
  certItems,
  diagnosticPairEntries,
  diagnosticPairs,
  examSpecs,
  schoolModuleRecords,
  workAssignments,
} from "../drizzle/school-modules";
import {
  analyzeDiagnosticPair,
  compareDiagnosticCohorts,
  computeDiagPlanTracks,
  DiagPayloadTooLargeError,
  DiagValidationError,
  EXAM_GUIDE_2025_NOTICE,
  MAX_DIAG_ROWS,
  NAFS_MISSING_BASELINE_LABEL,
  parseGradeScores,
  preflightCertificateBatch,
  validateAndBuildExamSpec,
  validateNafsSeriesAndBounds,
  type CertBatchInputRow,
  type DiagPairRawRow,
  type ExamSpecQuestionInput,
  type ExamSpecSkillInput,
} from "../shared/m7a-diagnostics-contracts";
import { getRolePack } from "../shared/role-pack-registry";
import {
  SCHOOL_MODULE_METADATA,
  type ModuleRecordFrozenSnapshot,
  type RoleDiscoveryItem,
} from "../shared/school-modules-contracts";
import { ResourceLimitError } from "./bounded-work";
import { getDb } from "./db";
import { registerRoleDiscoveryProvider } from "./role-discovery-service";
import {
  assertOrgAssignmentExistsInTx,
  freezeModuleRecordVersionInTx,
  requireActiveOrgMemberInTx,
  sanitizeReportIdentity,
  SchoolModuleAccessError,
  SchoolModuleConflictError,
  SchoolModuleNotFoundError,
  SchoolModuleValidationError,
  type DbTransaction,
} from "./school-modules-db";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { exportStructuredXlsx } from "./xlsx-exporter";

function rethrowDiagError(error: unknown): never {
  if (error instanceof DiagPayloadTooLargeError) {
    throw new ResourceLimitError(error.message, 413);
  }
  if (error instanceof DiagValidationError) {
    throw new SchoolModuleValidationError(error.message);
  }
  throw error;
}

/**
 * Resolves the canonical public origin for QR verification links (X007).
 * Rejects synthetic `.local` hostnames and falls back to the canonical SERS origin.
 */
export function resolvePublicOutputOrigin(): string {
  const candidates = [process.env.APP_PUBLIC_ORIGIN, process.env.PUBLIC_APP_URL];
  for (const raw of candidates) {
    if (!raw || !raw.trim()) continue;
    try {
      const parsed = new URL(raw.trim());
      const host = parsed.hostname.toLowerCase();
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        host !== "sers.local" &&
        !host.endsWith(".local")
      ) {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed env values and fall back safely
    }
  }
  return "https://sers.edu.sa";
}

async function hasAcademicRoleInTx(
  tx: DbTransaction,
  userId: number,
  organizationId: number,
): Promise<boolean> {
  const rows = await tx
    .select({
      rolePackId: workAssignments.rolePackId,
      status: workAssignments.status,
      startsAt: workAssignments.startsAt,
      endsAt: workAssignments.endsAt,
    })
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, userId),
        eq(workAssignments.status, "active"),
      ),
    );
  const now = new Date();
  return rows.some(
    r =>
      isAssignmentWritableNow({ status: "active", startsAt: r.startsAt, endsAt: r.endsAt }, now) &&
      (r.rolePackId === "deputy-academic" ||
        r.rolePackId === "principal" ||
        r.rolePackId === "reviewer-supervisor" ||
        r.rolePackId === "reviewer-internal"),
  );
}

// ===========================================================================
// 1. DIAG-PAIR — Pre/Post Paired Measurement
// ===========================================================================

export async function analyzeDiagnosticPairForUser(
  userId: number,
  input: {
    organizationId?: number;
    indicatorKey?: string;
    scaleMax?: number;
    csvContent?: string;
    rows?: DiagPairRawRow[];
    rowCount?: number;
  },
) {
  if (input.organizationId !== undefined) {
    const db = await getDb();
    if (!db) throw new Error("Database not available");
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, input.organizationId!);
    });
  }
  try {
    return analyzeDiagnosticPair(input);
  } catch (error) {
    rethrowDiagError(error);
  }
}

export async function recordDiagnosticPairForUser(
  userId: number,
  input: {
    organizationId?: number;
    assignmentId?: number;
    indicatorKey?: string;
    title?: string;
    subject?: string;
    grade?: string;
    scaleMax?: number;
    csvContent?: string;
    rows?: DiagPairRawRow[];
    rowCount?: number;
    baseline?: { passed: number; total: number };
    target?: { passed: number; total: number };
    postMeasure?: { passed: number; total: number };
  },
) {
  if (input.rowCount !== undefined && input.rowCount > MAX_DIAG_ROWS) {
    throw new ResourceLimitError(
      `عدد الصفوف (${input.rowCount}) يتجاوز الحد الأقصى (${MAX_DIAG_ROWS})`,
      413,
    );
  }

  let pairedCount = 0;
  let excludedCount = 0;
  let preMean: number | null = null;
  let postMean: number | null = null;
  let delta: number | null = null;
  let comparisonStatus: "تعذرت المقارنة" | "تحسّن" | "تراجع" | "ثبات" = "تعذرت المقارنة";
  let attainmentPercent: number | null = null;
  let excluded: Array<{ studentCode: string; reason: string }> = [];
  let analyzedRows: ReturnType<typeof analyzeDiagnosticPair>["rows"] = [];
  let scaleMax = input.scaleMax ?? 20;

  if (input.baseline && input.target && input.postMeasure) {
    const { baseline, target, postMeasure } = input;
    if (
      baseline.total <= 0 ||
      target.total <= 0 ||
      postMeasure.total <= 0 ||
      baseline.passed < 0 ||
      target.passed < 0 ||
      postMeasure.passed < 0 ||
      baseline.passed > baseline.total ||
      target.passed > target.total ||
      postMeasure.passed > postMeasure.total
    ) {
      throw new SchoolModuleValidationError(
        "SCALE_MISMATCH: قيم القياس القبلي والمستهدف والبعدي غير متسقة مع المقام",
      );
    }
    if (baseline.total !== target.total || baseline.total !== postMeasure.total) {
      throw new SchoolModuleValidationError(
        `COHORT_MISMATCH: عدم تطابق عدد العينة (${baseline.total} قبلي / ${target.total} مستهدف / ${postMeasure.total} بعدي)`,
      );
    }
    scaleMax = postMeasure.total;
    pairedCount = postMeasure.total;
    preMean = baseline.passed;
    postMean = postMeasure.passed;
    delta = postMeasure.passed - baseline.passed;
    comparisonStatus = delta > 0 ? "تحسّن" : delta < 0 ? "تراجع" : "ثبات";
    const denom = target.passed - baseline.passed;
    attainmentPercent =
      denom !== 0
        ? Math.round(((postMeasure.passed - baseline.passed) / denom) * 1000) / 10
        : 100;
  } else {
    let analyzed: ReturnType<typeof analyzeDiagnosticPair>;
    try {
      analyzed = analyzeDiagnosticPair({
        scaleMax,
        csvContent: input.csvContent,
        rows: input.rows,
        rowCount: input.rowCount,
      });
    } catch (error) {
      rethrowDiagError(error);
    }
    pairedCount = analyzed.pairedCount;
    excludedCount = analyzed.excludedCount;
    preMean = analyzed.preMean;
    postMean = analyzed.postMean;
    delta = analyzed.delta;
    comparisonStatus = analyzed.comparisonStatus;
    excluded = analyzed.excluded.map(e => ({
      studentCode: e.studentCode,
      reason: e.reason,
    }));
    analyzedRows = analyzed.rows;
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    let reportIdentity: ModuleRecordFrozenSnapshot["reportIdentity"];
    if (input.organizationId !== undefined) {
      const { org } = await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
      if (input.assignmentId != null) {
        await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, userId);
      }
      reportIdentity = sanitizeReportIdentity(
        (org.settings as Record<string, unknown> | null)?.reportIdentity,
        org.name,
      ).reportIdentity;
    } else if (input.assignmentId != null) {
      throw new SchoolModuleValidationError("لا يمكن ربط تكليف مدرسي بسجل شخصي");
    }

    const title =
      input.title?.trim() ||
      `قياس قبلي وبعدي${input.subject ? ` — ${input.subject}` : ""}`;

    const summaryJson = {
      pairedCount,
      excludedCount,
      preMean,
      postMean,
      delta,
      comparable: pairedCount > 0 && preMean !== null && postMean !== null && delta !== null,
      comparisonStatus,
      attainmentPercent,
      excluded,
    };

    const [inserted] = await tx.insert(diagnosticPairs).values({
      organizationId: input.organizationId ?? null,
      creatorUserId: userId,
      assignmentId: input.assignmentId ?? null,
      title: title.slice(0, 255),
      subject: input.subject?.trim() || null,
      grade: input.grade?.trim() || null,
      indicatorKey: input.indicatorKey?.trim() || null,
      scaleMax,
      preScaleMax: scaleMax,
      postScaleMax: scaleMax,
      pairedCount,
      excludedCount,
      summaryJson,
    });
    const pairId = Number(inserted.insertId);

    if (analyzedRows.length > 0) {
      const seenCodes = new Set<string>();
      const entryValues = analyzedRows.map((row, idx) => {
        let code = row.studentCode.slice(0, 120);
        if (seenCodes.has(code)) {
          code = `${code}-${idx + 1}`.slice(0, 128);
        }
        seenCodes.add(code);
        const dbEntryStatus =
          row.status === "excluded_exempt_pre"
            ? "excluded_absent_pre"
            : row.status === "excluded_exempt_post"
              ? "excluded_absent_post"
              : row.status;
        return {
          diagnosticPairId: pairId,
          organizationId: input.organizationId ?? null,
          studentCode: code,
          preRaw: row.preRaw ? row.preRaw.slice(0, 64) : null,
          postRaw: row.postRaw ? row.postRaw.slice(0, 64) : null,
          preScoreMilli: row.preScore !== null ? Math.round(row.preScore * 1000) : null,
          postScoreMilli: row.postScore !== null ? Math.round(row.postScore * 1000) : null,
          status: dbEntryStatus,
          exclusionReason: row.exclusionReason ? row.exclusionReason.slice(0, 255) : null,
        };
      });
      for (let i = 0; i < entryValues.length; i += 500) {
        await tx.insert(diagnosticPairEntries).values(entryValues.slice(i, i + 500));
      }
    }

    let workItemId: number | null = null;
    if (input.organizationId !== undefined) {
      const [workInserted] = await tx.insert(workItems).values({
        creatorUserId: userId,
        ownerType: "organization",
        ownerOrganizationId: input.organizationId,
        type: "report",
        title: title.slice(0, 255),
        status: "draft",
        currentVersionNumber: 1,
        assignmentId: input.assignmentId ?? null,
        metadata: {
          module: "DIAG-PAIR",
          diagnosticPairId: pairId,
        },
      });
      workItemId = Number(workInserted.insertId);
      await tx
        .update(diagnosticPairs)
        .set({ workItemId })
        .where(eq(diagnosticPairs.id, pairId));

      const snapshot: ModuleRecordFrozenSnapshot = {
        schemaVersion: 1,
        kind: "module_record",
        moduleCode: "DIAG-PAIR",
        moduleTitleAr: SCHOOL_MODULE_METADATA["DIAG-PAIR"]!.titleAr,
        work: {
          id: workItemId,
          title,
          ownerType: "organization",
          ownerOrganizationId: input.organizationId,
        },
        ...(reportIdentity ? { reportIdentity } : {}),
        denominatorSummary: {
          label: "المقترنون بالقياس القبلي والبعدي",
          numerator: pairedCount,
          denominator: pairedCount + excludedCount,
          badge: `${pairedCount}/${pairedCount + excludedCount}`,
          percent:
            pairedCount + excludedCount > 0
              ? Math.round((pairedCount / (pairedCount + excludedCount)) * 100)
              : null,
        },
        sections: [
          {
            title: "ملخص نتائج القياس المقترن",
            paragraphs: [
              pairedCount === 0 || preMean === null || postMean === null || delta === null
                ? "تعذرت المقارنة (لا توجد حالات مقترنة) · المتوسط القبلي: غير متاح · المتوسط البعدي: غير متاح · الفرق: غير متاح"
                : `المتوسط القبلي للمقترنين: ${preMean} · المتوسط البعدي للمقترنين: ${postMean} · الفرق: ${delta >= 0 ? `+${delta}` : delta}`,
              `عدد المقترنين: ${pairedCount} · المستبعدون من المتوسط: ${excludedCount}`,
            ],
          },
          ...(excluded.length
            ? [
                {
                  title: "ملحق المستبعدين وأسباب الاستبعاد",
                  items: excluded.map(e => `${e.studentCode}: ${e.reason}`),
                },
              ]
            : []),
        ],
        ...(analyzedRows.length
          ? {
              tables: [
                {
                  title: "تفاصيل القياس القبلي والبعدي",
                  headers: ["الطالب", "القبلي", "البعدي", "الفرق", "الحالة"],
                  rows: analyzedRows.slice(0, 200).map(r => [
                    r.studentCode,
                    r.preScore !== null ? String(r.preScore) : "مستبعد",
                    r.postScore !== null ? String(r.postScore) : "مستبعد",
                    r.delta !== null ? String(r.delta) : "—",
                    r.exclusionReason ?? "مقترن",
                  ]),
                },
              ],
            }
          : {}),
        capturedAt: new Date().toISOString(),
      };

      await tx.insert(workVersions).values({
        workItemId,
        versionNumber: 1,
        createdByUserId: userId,
        reason: "توثيق نتيجة القياس القبلي والبعدي",
        snapshot: snapshot as unknown as Record<string, unknown>,
      });
    }

    return {
      id: pairId,
      pairedCount,
      excludedCount,
      preMean,
      postMean,
      delta,
      comparable: pairedCount > 0 && preMean !== null && postMean !== null && delta !== null,
      comparisonStatus,
      attainmentPercent,
      excluded,
      workItemId,
    };
  });
}

export function compareDiagnosticCohortsForUser(input: {
  preScaleMax: number;
  postScaleMax: number;
  preCount: number;
  postCount: number;
  preMean?: number;
  postMean?: number;
}) {
  try {
    return compareDiagnosticCohorts(input);
  } catch (error) {
    rethrowDiagError(error);
  }
}

// ===========================================================================
// 2. DIAG-PLAN — Remedial & Enrichment Plans (Isolated from SPED-IEP)
// ===========================================================================

export type DiagPlanStatus =
  | "eligible_identified"
  | "planned"
  | "sessions_logged"
  | "closed_improved"
  | "closed_unchanged"
  | "closed_declined"
  | "needs_followup";

export async function createDiagnosticPlanForUser(
  userId: number,
  input: {
    organizationId: number;
    title?: string;
    diagPairId?: number;
    scaleMax: number;
    students: Array<{ studentCode: string; score: number }>;
    plannedSessions?: number;
    executedSessions?: Array<{ title: string; date?: string; evidenceAssetId?: number }>;
    postMeasureRecorded?: boolean;
    closePlan?: boolean;
    status?: DiagPlanStatus;
  },
) {
  let tracks: ReturnType<typeof computeDiagPlanTracks>;
  try {
    tracks = computeDiagPlanTracks({
      scaleMax: input.scaleMax,
      students: input.students,
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  const requestedClosureStatus =
    input.status === "closed_improved" ||
    input.status === "closed_unchanged" ||
    input.status === "closed_declined" ||
    input.status === "needs_followup";
  const wantsClosure = input.closePlan === true || requestedClosureStatus;

  if (wantsClosure && input.postMeasureRecorded === false) {
    throw new SchoolModuleValidationError(
      "POST_MEASURE_REQUIRED: لا يمكن إغلاق الخطة العلاجية قبل تسجيل القياس البعدي الموثق",
    );
  }
  if (wantsClosure && input.diagPairId === undefined) {
    throw new SchoolModuleValidationError(
      "POST_MEASURE_RECORD_REQUIRED: لا يكفي الإقرار النصي لإغلاق الخطة؛ يلزم ربط سجل قياس قبلي وبعدي موثق (diagPairId)",
    );
  }

  const executedSessions = input.executedSessions ?? [];
  const plannedSessions = input.plannedSessions ?? (tracks.remedialStudents.length > 0 ? 2 : 1);

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
    let verifiedPostMeasure: {
      diagPairId: number;
      pairedCount: number;
      preMean: number;
      postMean: number;
      delta: number;
    } | null = null;

    if (input.diagPairId !== undefined) {
      const [pair] = await tx
        .select()
        .from(diagnosticPairs)
        .where(eq(diagnosticPairs.id, input.diagPairId))
        .limit(1);
      if (!pair) throw new SchoolModuleNotFoundError("سجل القياس القبلي والبعدي غير موجود");
      if (pair.organizationId !== null && pair.organizationId !== input.organizationId) {
        throw new SchoolModuleAccessError("سجل القياس يتبع مدرسة أخرى");
      }

      if (wantsClosure) {
        if (pair.pairedCount <= 0) {
          throw new SchoolModuleValidationError(
            "POST_MEASURE_UNCOMPARABLE: سجل القياس المرتبط لا يحتوي على حالات مقترنة صالحة لإغلاق الخطة",
          );
        }
        const preMax = pair.preScaleMax ?? pair.scaleMax;
        const postMax = pair.postScaleMax ?? pair.scaleMax;
        if (preMax !== postMax || pair.scaleMax !== input.scaleMax) {
          throw new SchoolModuleValidationError(
            `SCALE_MISMATCH: سلم الدرجات في القياس المرتبط (${pair.scaleMax}) لا يطابق سلم الخطة (${input.scaleMax})`,
          );
        }
        const summary = (pair.summaryJson ?? {}) as Record<string, unknown>;
        const pairPreMean = typeof summary.preMean === "number" ? summary.preMean : null;
        const pairPostMean = typeof summary.postMean === "number" ? summary.postMean : null;
        const pairDelta = typeof summary.delta === "number" ? summary.delta : null;

        if (pairPreMean === null || pairPostMean === null || pairDelta === null) {
          throw new SchoolModuleValidationError(
            "POST_MEASURE_INCOMPLETE: سجل القياس المرتبط لا يحتوي على متوسطات قبلية وبعدية قابلة للمقارنة",
          );
        }
        if (input.status === "closed_improved" && pairDelta <= 0) {
          throw new SchoolModuleValidationError(
            `OUTCOME_INCONSISTENT: لا يمكن إغلاق الخطة بحالة (تحسّن) لأن فرق القياس البعدي الفعلي هو (${pairDelta})`,
          );
        }
        verifiedPostMeasure = {
          diagPairId: pair.id,
          pairedCount: pair.pairedCount,
          preMean: pairPreMean,
          postMean: pairPostMean,
          delta: pairDelta,
        };
      }
    }

    let status: DiagPlanStatus;
    if (wantsClosure && verifiedPostMeasure) {
      if (verifiedPostMeasure.delta > 0) {
        status = "closed_improved";
      } else if (verifiedPostMeasure.delta === 0) {
        status = input.status === "needs_followup" ? "needs_followup" : "closed_unchanged";
      } else {
        status = input.status === "needs_followup" ? "needs_followup" : "closed_declined";
      }
    } else if (executedSessions.length > 0) {
      status = "sessions_logged";
    } else if (plannedSessions > 0) {
      status = "planned";
    } else {
      status = "eligible_identified";
    }

    const title = input.title?.trim() || "خطة علاجية وإثرائية تشخيصية";
    const payloadJson = {
      diagPairId: input.diagPairId ?? null,
      scaleMax: input.scaleMax,
      ...tracks,
      plannedSessions,
      executedSessions,
      postMeasureRecorded: Boolean(verifiedPostMeasure),
      verifiedPostMeasure,
      isolatedFromSpedIep: true,
    };

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "DIAG-PLAN",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: userId,
      linkedSourceCode: input.diagPairId ? "DIAG-PAIR" : null,
      linkedSourceRef: input.diagPairId ? String(input.diagPairId) : null,
      title: title.slice(0, 255),
      status,
      revision: 1,
      payloadJson,
    });

    return {
      id: Number(inserted.insertId),
      organizationId: input.organizationId,
      diagPairId: input.diagPairId ?? null,
      title,
      ...tracks,
      plannedSessions,
      executedSessions: executedSessions.length,
      verifiedPostMeasure,
      status,
    };
  });
}

export async function generateDiagnosticPlanFromScoresForUser(
  userId: number,
  input: {
    organizationId: number;
    diagPairId?: number;
    maxScore: number;
    scores: Array<{ studentCode: string; score: number }>;
    title?: string;
  },
) {
  const created = await createDiagnosticPlanForUser(userId, {
    organizationId: input.organizationId,
    diagPairId: input.diagPairId,
    scaleMax: input.maxScore,
    students: input.scores,
    title: input.title,
  });
  return {
    id: created.id,
    diagPairId: created.diagPairId,
    remedialStudents: created.remedialStudents,
    enrichmentActivities: created.enrichmentActivities,
    plans: created.plans,
    trackSummary: created.trackSummary,
  };
}

// ===========================================================================
// 3. NAFS-PLAN — Official vs Simulation Separation
// ===========================================================================

export async function recordNafsPlanForUser(
  userId: number,
  input: {
    organizationId: number;
    series?: "official" | "simulation";
    source?: string;
    scorePercent?: number;
    officialScore?: number;
    simulationScore?: number;
    grade?: string;
    subject?: string;
    errorPatterns?: string[];
    interventionNote?: string;
  },
) {
  if (input.series !== undefined && input.scorePercent !== undefined) {
    try {
      validateNafsSeriesAndBounds({
        series: input.series,
        source: input.source,
        scorePercent: input.scorePercent,
      });
    } catch (error) {
      rethrowDiagError(error);
    }
  } else {
    if (
      input.officialScore !== undefined &&
      (!Number.isFinite(input.officialScore) || input.officialScore < 0 || input.officialScore > 100)
    ) {
      throw new SchoolModuleValidationError("درجة نافس الرسمية يجب أن تكون بين 0 و 100");
    }
    if (
      input.simulationScore !== undefined &&
      (!Number.isFinite(input.simulationScore) || input.simulationScore < 0 || input.simulationScore > 100)
    ) {
      throw new SchoolModuleValidationError("درجة المحاكاة يجب أن تكون بين 0 و 100");
    }
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const gradeNorm = input.grade?.trim() || "";
  const subjectNorm = input.subject?.trim() || "";

  return db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);

    const existingRows = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, input.organizationId),
          eq(schoolModuleRecords.moduleCode, "NAFS-PLAN"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id))
      .for("update");

    const matching = existingRows.find(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return (p.grade ?? "") === gradeNorm && (p.subject ?? "") === subjectNorm;
    });

    const prevPayload = (matching?.payloadJson ?? {}) as Record<string, unknown>;
    let officialPercent: number | null =
      typeof prevPayload.officialPercent === "number" ? prevPayload.officialPercent : null;
    let simulationPercent: number | null =
      typeof prevPayload.simulationPercent === "number" ? prevPayload.simulationPercent : null;

    if (input.series === "official" && input.scorePercent !== undefined) {
      officialPercent = input.scorePercent;
    } else if (input.series === "simulation" && input.scorePercent !== undefined) {
      simulationPercent = input.scorePercent;
    }
    if (input.officialScore !== undefined) {
      officialPercent = input.officialScore;
    }
    if (input.simulationScore !== undefined) {
      simulationPercent = input.simulationScore;
    }

    const statusLabel =
      officialPercent === null ? NAFS_MISSING_BASELINE_LABEL : `${officialPercent}%`;

    const nextPayload = {
      grade: gradeNorm,
      subject: subjectNorm,
      officialPercent,
      simulationPercent,
      officialScore: officialPercent,
      simulationScore: simulationPercent,
      errorPatterns: input.errorPatterns ?? (prevPayload.errorPatterns as string[] | undefined) ?? [],
      interventionNote: input.interventionNote ?? (prevPayload.interventionNote as string | undefined) ?? "",
      independentFromActivityPlan: true,
    };

    const title = `بطاقة نافس${subjectNorm ? ` — ${subjectNorm}` : ""}${gradeNorm ? ` (${gradeNorm})` : ""}`;
    let recordId: number;
    if (matching) {
      await tx
        .update(schoolModuleRecords)
        .set({
          title: title.slice(0, 255),
          status: officialPercent !== null ? "baseline_logged" : "intervention_active",
          revision: matching.revision + 1,
          payloadJson: nextPayload,
        })
        .where(eq(schoolModuleRecords.id, matching.id));
      recordId = matching.id;
    } else {
      const [inserted] = await tx.insert(schoolModuleRecords).values({
        moduleCode: "NAFS-PLAN",
        ownerType: "organization",
        ownerUserId: null,
        organizationId: input.organizationId,
        creatorUserId: userId,
        title: title.slice(0, 255),
        status: officialPercent !== null ? "baseline_logged" : "intervention_active",
        revision: 1,
        payloadJson: nextPayload,
      });
      recordId = Number(inserted.insertId);
    }

    return {
      id: recordId,
      organizationId: input.organizationId,
      grade: gradeNorm || null,
      subject: subjectNorm || null,
      officialScore: officialPercent,
      simulationScore: simulationPercent,
      officialPercent,
      simulationPercent,
      statusLabel,
      independentFromActivityPlan: true as const,
    };
  });
}

export async function getNafsPlanForUser(
  userId: number,
  input: {
    organizationId: number;
    grade?: string;
    subject?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
  });

  const rows = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, input.organizationId),
        eq(schoolModuleRecords.moduleCode, "NAFS-PLAN"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  const gradeFilter = input.grade?.trim();
  const subjectFilter = input.subject?.trim();
  const filtered = rows.filter(r => {
    const p = r.payloadJson as Record<string, unknown>;
    if (gradeFilter && (p.grade ?? "") !== gradeFilter) return false;
    if (subjectFilter && (p.subject ?? "") !== subjectFilter) return false;
    return true;
  });

  const latestPayload = (filtered[0]?.payloadJson ?? {}) as Record<string, unknown>;
  const officialPercent =
    typeof latestPayload.officialPercent === "number" ? latestPayload.officialPercent : null;
  const simulationPercent =
    typeof latestPayload.simulationPercent === "number" ? latestPayload.simulationPercent : null;

  return {
    officialPercent,
    simulationPercent,
    officialScore: officialPercent,
    simulationScore: simulationPercent,
    statusLabel:
      officialPercent === null ? NAFS_MISSING_BASELINE_LABEL : `${officialPercent}%`,
    records: filtered.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      const off = typeof p.officialPercent === "number" ? p.officialPercent : null;
      const sim = typeof p.simulationPercent === "number" ? p.simulationPercent : null;
      return {
        id: r.id,
        title: r.title,
        grade: typeof p.grade === "string" && p.grade ? p.grade : null,
        subject: typeof p.subject === "string" && p.subject ? p.subject : null,
        officialPercent: off,
        simulationPercent: sim,
        statusLabel: off === null ? NAFS_MISSING_BASELINE_LABEL : `${off}%`,
      };
    }),
  };
}

// ===========================================================================
// 4. EXAM-SPEC & GRADE-ANALYZE
// ===========================================================================

export async function createExamSpecForUser(
  userId: number,
  input: {
    organizationId: number;
    assignmentId?: number;
    title?: string;
    subject?: string;
    grade?: string;
    semester?: string;
    maxScore: number;
    totalWeightPercent?: number;
    sampleScore?: number;
    skills?: ExamSpecSkillInput[];
    questions?: ExamSpecQuestionInput[];
    answerKey?: string | string[] | Record<string, unknown>;
  },
) {
  let built: ReturnType<typeof validateAndBuildExamSpec>;
  try {
    built = validateAndBuildExamSpec(input);
  } catch (error) {
    rethrowDiagError(error);
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
    if (input.assignmentId != null) {
      await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, userId);
    }

    const [inserted] = await tx.insert(examSpecs).values({
      organizationId: input.organizationId,
      creatorUserId: userId,
      assignmentId: input.assignmentId ?? null,
      title: built.title.slice(0, 255),
      subject: built.subject.slice(0, 128),
      grade: built.grade.slice(0, 128),
      semester: built.semester.slice(0, 64),
      maxScore: built.maxScore,
      totalWeight: 100,
      policyVersion: "دليل الاختبارات 2025",
      specTableJson: built.specTable as unknown as Record<string, unknown>,
      examPaperText: built.examPaper,
      answerKeyJson: input.answerKey ?? null,
    });

    return {
      id: Number(inserted.insertId),
      organizationId: input.organizationId,
      title: built.title,
      subject: built.subject,
      grade: built.grade,
      maxScore: built.maxScore,
      examPaper: built.examPaper,
      specTable: built.specTable,
      guideNotice: built.guideNotice,
    };
  });
}

export async function getExamSpecForUser(userId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [row] = await db.select().from(examSpecs).where(eq(examSpecs.id, id)).limit(1);
  if (!row) throw new SchoolModuleNotFoundError("جدول المواصفات غير موجود");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, row.organizationId);
  });

  return {
    id: row.id,
    organizationId: row.organizationId,
    title: row.title,
    subject: row.subject,
    grade: row.grade,
    maxScore: row.maxScore,
    examPaper: row.examPaperText,
    specTable: row.specTableJson,
    guideNotice: EXAM_GUIDE_2025_NOTICE,
  };
}

export async function getExamSpecAnswerKeyForUser(userId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [row] = await db.select().from(examSpecs).where(eq(examSpecs.id, id)).limit(1);
  if (!row) throw new SchoolModuleNotFoundError("جدول المواصفات غير موجود");

  await db.transaction(async tx => {
    const { member } = await requireActiveOrgMemberInTx(tx, userId, row.organizationId);
    if (row.creatorUserId === userId || member.role === "owner") {
      return;
    }
    const isAcademic = await hasAcademicRoleInTx(tx, userId, row.organizationId);
    if (isAcademic) {
      return;
    }
    if (member.role === "admin") {
      // Also verify admin does not only hold a non-academic role assignment
      const allActiveAssigns = await tx
        .select({
          rolePackId: workAssignments.rolePackId,
          status: workAssignments.status,
          startsAt: workAssignments.startsAt,
          endsAt: workAssignments.endsAt,
        })
        .from(workAssignments)
        .where(
          and(
            eq(workAssignments.organizationId, row.organizationId),
            eq(workAssignments.assigneeUserId, userId),
            eq(workAssignments.status, "active"),
          ),
        );
      const now = new Date();
      const assigns = allActiveAssigns.filter(a =>
        isAssignmentWritableNow({ status: "active", startsAt: a.startsAt, endsAt: a.endsAt }, now),
      );
      if (
        assigns.length > 0 &&
        !assigns.some(
          a =>
            a.rolePackId === "deputy-academic" ||
            a.rolePackId === "principal" ||
            a.rolePackId === "teacher-general",
        )
      ) {
        throw new SchoolModuleAccessError("مفتاح التصحيح محصور بالمُعد والوكيل التعليمي وقائد المدرسة");
      }
      return;
    }
    throw new SchoolModuleAccessError("مفتاح التصحيح محصور بالمُعد والوكيل التعليمي وقائد المدرسة");
  });

  return {
    id: row.id,
    answerKey: row.answerKeyJson,
  };
}

export async function importGradeScoresForUser(
  userId: number,
  input: {
    organizationId?: number;
    examId?: number;
    scaleMax?: number;
    csvContent?: string;
    rows?: Array<{ studentCode: string; score: number | string | null }>;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  let effectiveOrgId = input.organizationId;
  let effectiveScaleMax = input.scaleMax ?? 20;

  if (input.examId !== undefined) {
    const [exam] = await db.select().from(examSpecs).where(eq(examSpecs.id, input.examId)).limit(1);
    if (!exam) throw new SchoolModuleNotFoundError("الاختبار المحدد غير موجود");
    if (effectiveOrgId !== undefined && effectiveOrgId !== exam.organizationId) {
      throw new SchoolModuleAccessError("الاختبار لا يتبع المدرسة المحددة");
    }
    effectiveOrgId = exam.organizationId;
    effectiveScaleMax = input.scaleMax ?? exam.maxScore;
  }

  if (effectiveOrgId !== undefined) {
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, effectiveOrgId!);
    });
  }

  let parsed: ReturnType<typeof parseGradeScores>;
  try {
    parsed = parseGradeScores({
      scaleMax: effectiveScaleMax,
      csvContent: input.csvContent,
      rows: input.rows,
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  const [inserted] = await db.insert(schoolModuleRecords).values({
    moduleCode: "GRADE-ANALYZE",
    ownerType: effectiveOrgId ? "organization" : "personal",
    ownerUserId: effectiveOrgId ? null : userId,
    organizationId: effectiveOrgId ?? null,
    creatorUserId: userId,
    linkedSourceCode: input.examId ? "EXAM-SPEC" : null,
    linkedSourceRef: input.examId ? String(input.examId) : null,
    title: input.examId ? `تحليل نتائج اختبار #${input.examId}` : "تحليل الدرجات المستوردة",
    status: "verified_analysis",
    revision: 1,
    payloadJson: {
      examId: input.examId ?? null,
      scaleMax: effectiveScaleMax,
      ...parsed,
    },
  });

  return {
    analysisId: Number(inserted.insertId),
    ...parsed,
  };
}

export async function saveGradeAnalysisForUser(
  userId: number,
  input: {
    organizationId: number;
    examId?: number;
    title?: string;
    subject?: string;
    grade?: string;
    maxScore: number;
    rows: Array<{ studentCode: string; score: number | string | null }>;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
    if (input.examId !== undefined) {
      const [exam] = await tx
        .select()
        .from(examSpecs)
        .where(eq(examSpecs.id, input.examId))
        .limit(1);
      if (!exam || exam.organizationId !== input.organizationId) {
        throw new SchoolModuleAccessError("الاختبار المحدد غير موجود في هذه المدرسة");
      }
    }
  });

  let parsed: ReturnType<typeof parseGradeScores>;
  try {
    parsed = parseGradeScores({
      scaleMax: input.maxScore,
      rows: input.rows,
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  const title = input.title?.trim() || "تحليل نتائج الطلاب";
  const [inserted] = await db.insert(schoolModuleRecords).values({
    moduleCode: "GRADE-ANALYZE",
    ownerType: "organization",
    ownerUserId: null,
    organizationId: input.organizationId,
    creatorUserId: userId,
    linkedSourceCode: input.examId ? "EXAM-SPEC" : null,
    linkedSourceRef: input.examId ? String(input.examId) : null,
    title: title.slice(0, 255),
    status: "verified_analysis",
    revision: 1,
    payloadJson: {
      examId: input.examId ?? null,
      subject: input.subject ?? null,
      grade: input.grade ?? null,
      scaleMax: input.maxScore,
      ...parsed,
    },
  });

  return {
    id: Number(inserted.insertId),
    ...parsed,
  };
}

export async function loadGradeAnalysisRowsForExport(
  userId: number,
  input: {
    organizationId?: number;
    examId?: number;
    analysisId?: number;
  },
): Promise<{ title: string; rows: Array<Record<string, unknown>> }> {
  const db = await getDb();
  if (!db) return { title: "تحليل الدرجات", rows: [] };

  if (input.organizationId !== undefined) {
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, input.organizationId!);
    });
  }

  if (input.analysisId !== undefined) {
    const [rec] = await db
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.analysisId),
          eq(schoolModuleRecords.moduleCode, "GRADE-ANALYZE"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1);
    if (!rec) throw new SchoolModuleNotFoundError("سجل تحليل الدرجات غير موجود");
    if (rec.ownerType === "personal") {
      if (rec.ownerUserId !== userId) throw new SchoolModuleAccessError();
    } else if (rec.organizationId) {
      await db.transaction(async tx => {
        await requireActiveOrgMemberInTx(tx, userId, rec.organizationId!);
      });
    }
    const payload = rec.payloadJson as { rows?: Array<Record<string, unknown>> };
    return { title: rec.title, rows: payload.rows ?? [] };
  }

  if (input.examId !== undefined) {
    const [exam] = await db
      .select()
      .from(examSpecs)
      .where(eq(examSpecs.id, input.examId))
      .limit(1);
    if (!exam) throw new SchoolModuleNotFoundError("الاختبار المحدد غير موجود");
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, exam.organizationId);
    });

    const [latest] = await db
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.organizationId, exam.organizationId),
          eq(schoolModuleRecords.moduleCode, "GRADE-ANALYZE"),
          eq(schoolModuleRecords.linkedSourceRef, String(exam.id)),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id))
      .limit(1);

    const payload = (latest?.payloadJson ?? {}) as { rows?: Array<Record<string, unknown>> };
    return {
      title: latest?.title ?? `تحليل نتائج ${exam.title}`,
      rows: payload.rows ?? [],
    };
  }

  return { title: "تحليل الدرجات", rows: [] };
}

export async function exportGradeAnalysisForUser(
  userId: number,
  input: {
    examId?: number;
    analysisId?: number;
    organizationId?: number;
    title?: string;
    rows?: Array<Record<string, unknown>>;
  },
) {
  let rows = input.rows;
  let title = input.title?.trim() || "تحليل الدرجات";

  if (!rows || rows.length === 0) {
    const loaded = await loadGradeAnalysisRowsForExport(userId, input);
    rows = loaded.rows;
    if (!input.title) title = loaded.title;
  } else if (input.organizationId !== undefined) {
    const db = await getDb();
    if (!db) throw new Error("Database not available");
    await db.transaction(async tx => {
      await requireActiveOrgMemberInTx(tx, userId, input.organizationId!);
    });
  }

  const exported = await exportStructuredXlsx({
    title,
    kind: "grade-analysis",
    columns: [
      { header: "رمز الطالب", key: "studentCode", width: 24 },
      { header: "الدرجة", key: "score", width: 16 },
    ],
    rows: rows.map(r => ({
      studentCode: r.studentCode ?? r.name ?? r.student ?? "",
      score: r.score !== undefined && r.score !== null ? r.score : (r.grade ?? null),
    })),
  });

  return {
    base64: exported.base64,
    sha256: exported.sha256,
    filename: exported.filename,
    mimeType: exported.mimeType,
    sheetNames: exported.sheetNames,
    rowCount: exported.rowCount,
  };
}

// ===========================================================================
// 5. CERT-BATCH — Batch Certificates & Single-QR Revocation
// ===========================================================================

export async function preflightCertBatchForUser(
  userId: number,
  input: {
    organizationId: number;
    rows?: CertBatchInputRow[];
    csvContent?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
  });

  try {
    return preflightCertificateBatch({
      rows: input.rows,
      csvContent: input.csvContent,
    });
  } catch (error) {
    rethrowDiagError(error);
  }
}

export async function generateCertBatchForUser(
  userId: number,
  input: {
    organizationId: number;
    workItemId?: number;
    assignmentId?: number;
    title?: string;
    rows?: CertBatchInputRow[];
    csvContent?: string;
  },
) {
  let preflight: ReturnType<typeof preflightCertificateBatch>;
  try {
    preflight = preflightCertificateBatch({
      rows: input.rows,
      csvContent: input.csvContent,
    });
  } catch (error) {
    rethrowDiagError(error);
  }

  if (!preflight.canIssue) {
    const firstReason = preflight.errors[0]?.reason ?? "فشل فحص ما قبل الإصدار للشهادات";
    throw new SchoolModuleValidationError(
      `PREFLIGHT_BLOCKED: ${firstReason}`,
    );
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const batchResult = await db.transaction(async tx => {
    const { org } = await requireActiveOrgMemberInTx(tx, userId, input.organizationId, [
      "owner",
      "admin",
      "member",
    ]);
    if (input.assignmentId != null) {
      await assertOrgAssignmentExistsInTx(tx, input.organizationId, input.assignmentId, userId);
    }
    if (input.workItemId != null) {
      const [linkedWork] = await tx
        .select({ id: workItems.id })
        .from(workItems)
        .where(
          and(
            eq(workItems.id, input.workItemId),
            eq(workItems.ownerType, "organization"),
            eq(workItems.ownerOrganizationId, input.organizationId),
            isNull(workItems.deletedAt),
          ),
        )
        .limit(1);
      if (!linkedWork) {
        throw new SchoolModuleValidationError("العمل المحدد غير موجود في هذه المدرسة");
      }
    }

    const { schoolName, reportIdentity } = sanitizeReportIdentity(
      (org.settings as Record<string, unknown> | null)?.reportIdentity,
      org.name,
    );

    const batchTitle = input.title?.trim() || "دفعة شهادات الشكر والتقدير";
    const [batchInserted] = await tx.insert(certBatches).values({
      organizationId: input.organizationId,
      creatorUserId: userId,
      assignmentId: input.assignmentId ?? null,
      workItemId: input.workItemId ?? null,
      title: batchTitle.slice(0, 255),
      totalRows: preflight.totalRows,
      cleanCount: preflight.cleanCount,
      blankCount: preflight.blankCount,
      duplicateCount: preflight.duplicateCount,
      status: "issued",
      preflightJson: preflight as unknown as Record<string, unknown>,
    });
    const batchId = Number(batchInserted.insertId);

    const pendingDocs: Array<{
      recipientName: string;
      outputId: number;
      outputToken: string;
      qrUrl: string;
      snapshot: ModuleRecordFrozenSnapshot;
    }> = [];

    for (let idx = 0; idx < preflight.cleanRows.length; idx += 1) {
      const row = preflight.cleanRows[idx]!;
      const certWorkTitle = `${row.title} — ${row.name}`.slice(0, 255);

      const [workInserted] = await tx.insert(workItems).values({
        creatorUserId: userId,
        ownerType: "organization",
        ownerUserId: null,
        ownerOrganizationId: input.organizationId,
        type: "report",
        title: certWorkTitle,
        status: "approved",
        currentVersionNumber: 1,
        assignmentId: input.assignmentId ?? null,
        metadata: {
          module: "CERT-BATCH",
          batchId,
          rowIndex: idx,
        },
      });
      const workItemId = Number(workInserted.insertId);

      const outputToken = nanoid(32);
      const qrUrl = `${resolvePublicOutputOrigin()}/output/${outputToken}`;

      const snapshot: ModuleRecordFrozenSnapshot = {
        schemaVersion: 1,
        kind: "module_record",
        moduleCode: "CERT-BATCH",
        moduleTitleAr: "شهادة شكر وتقدير",
        work: {
          id: workItemId,
          title: certWorkTitle,
          ownerType: "organization",
          ownerOrganizationId: input.organizationId,
        },
        ...(reportIdentity ? { reportIdentity } : {}),
        sections: [
          {
            title: row.title,
            paragraphs: [
              `تُمنح هذه الشهادة إلى: ${row.name}${row.role ? ` (${row.role})` : ""}`,
              `الجهة المصدرة: ${schoolName} · تاريخ الإصدار: ${row.date}`,
            ],
          },
        ],
        notices: ["وثيقة تقدير صادرة من المدرسة (لا تُثبت حضورًا تدريبيًا بمفردها دون سجل حضور)."],
        capturedAt: new Date().toISOString(),
        shareReference: {
          url: qrUrl,
          label: "رمز التحقق من الشهادة",
        },
      };

      const [verInserted] = await tx.insert(workVersions).values({
        workItemId,
        versionNumber: 1,
        createdByUserId: userId,
        reason: "إصدار شهادة ضمن دفعة جماعية",
        snapshot: snapshot as unknown as Record<string, unknown>,
      });
      const workVersionId = Number(verInserted.insertId);

      // Required by publicOutput.resolve: an approved review for this exact workVersionId
      await tx.insert(reviews).values({
        workVersionId,
        requestedByUserId: userId,
        reviewerUserId: userId,
        status: "approved",
        decidedAt: new Date(),
        decisionNote: "اعتماد إصدار الشهادة ضمن الدفعة",
      });

      const [outInserted] = await tx.insert(outputs).values({
        workVersionId,
        createdByUserId: userId,
        type: "qr",
        visibility: "public",
        token: outputToken,
      });
      const outputId = Number(outInserted.insertId);

      await tx.insert(certItems).values({
        batchId,
        organizationId: input.organizationId,
        rowIndex: idx,
        recipientName: row.name.slice(0, 255),
        certTitle: row.title.slice(0, 255),
        issuedDate: row.date.slice(0, 64),
        workVersionId,
        outputId,
        outputToken,
        qrUrl,
      });

      pendingDocs.push({
        recipientName: row.name,
        outputId,
        outputToken,
        qrUrl,
        snapshot,
      });
    }

    return { batchId, pendingDocs };
  });

  const certificates = await Promise.all(
    batchResult.pendingDocs.map(async doc => {
      const docxBuf = await renderReportWorkVersionDocx(doc.snapshot, 1);
      return {
        recipientName: doc.recipientName,
        outputId: doc.outputId,
        outputToken: doc.outputToken,
        qrUrl: doc.qrUrl,
        docxBase64: docxBuf.toString("base64"),
      };
    }),
  );

  return {
    batchId: batchResult.batchId,
    certificates,
  };
}

// ===========================================================================
// 6. DEV-IND — Individual Employee PD Plan (Two-Party Agreement, Isolated from SPED-IEP)
// ===========================================================================

export async function createDevIndForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    userId: number;
    standardKey: string;
    title: string;
    dueDate?: string;
    successCriteria?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId);
    await requireActiveOrgMemberInTx(tx, input.userId, input.organizationId);

    if (actorUserId !== input.userId && member.role !== "owner" && member.role !== "admin") {
      throw new SchoolModuleAccessError(
        "لا تملك صلاحية إنشاء خطة تطوير فردية لموظف آخر",
      );
    }

    const payload = {
      userId: input.userId,
      standardKey: input.standardKey.trim(),
      title: input.title.trim(),
      dueDate: input.dueDate?.trim() || null,
      successCriteria: input.successCriteria?.trim() || null,
      recordType: "employee_dev_ind" as const,
      employeeApproved: false,
      principalApproved: false,
      proofAssetId: null as number | null,
    };

    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "DEV-IND",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      assigneeUserId: input.userId,
      title: input.title.trim().slice(0, 255),
      status: "proposed",
      dueDate: input.dueDate ? new Date(input.dueDate) : null,
      revision: 1,
      payloadJson: payload,
    });

    return {
      id: Number(inserted.insertId),
      organizationId: input.organizationId,
      userId: input.userId,
      standardKey: payload.standardKey,
      title: payload.title,
      status: "proposed" as const,
      recordType: "employee_dev_ind" as const,
      employeeApproved: false,
      principalApproved: false,
    };
  });
}

export async function approveDevIndForUser(actorUserId: number, id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, id),
          eq(schoolModuleRecords.moduleCode, "DEV-IND"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!current || !current.organizationId) {
      throw new SchoolModuleNotFoundError("خطة التطوير الفردية غير موجودة");
    }

    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, current.organizationId);
    if (current.status === "evaluated") {
      throw new SchoolModuleConflictError(
        "تم تقييم وإغلاق خطة التطوير الفردية ولا يمكن إعادة فتحها أو تعديل اعتمادها",
      );
    }

    const payload = { ...(current.payloadJson as Record<string, unknown>) };
    const targetUserId = Number(payload.userId ?? current.assigneeUserId ?? 0);

    let employeeApproved = Boolean(payload.employeeApproved);
    let principalApproved = Boolean(payload.principalApproved);

    if (member.role === "owner" || member.role === "admin") {
      if (actorUserId === targetUserId) {
        employeeApproved = true;
      }
      principalApproved = true;
    } else if (actorUserId === targetUserId) {
      employeeApproved = true;
    } else {
      throw new SchoolModuleAccessError(
        "الموافقة على خطة التطوير الفردية محصورة بالموظف المعني ومدير المدرسة",
      );
    }

    const nextStatus = principalApproved ? "agreed_active" : "proposed";
    payload.employeeApproved = employeeApproved;
    payload.principalApproved = principalApproved;

    const updated = await tx
      .update(schoolModuleRecords)
      .set({
        status: nextStatus,
        revision: current.revision + 1,
        payloadJson: payload,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );
    const affected = Number(
      ((Array.isArray(updated) ? updated[0] : updated) as { affectedRows?: number } | undefined)
        ?.affectedRows ?? 0,
    );
    if (affected !== 1) {
      throw new SchoolModuleConflictError();
    }

    return {
      id: current.id,
      status: nextStatus,
      employeeApproved,
      principalApproved,
    };
  });
}

export async function transitionDevIndForUser(
  actorUserId: number,
  input: {
    id: number;
    nextStatus: "agreed_active" | "evaluated";
    proofAssetId?: number;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.id, input.id),
          eq(schoolModuleRecords.moduleCode, "DEV-IND"),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!current || !current.organizationId) {
      throw new SchoolModuleNotFoundError("خطة التطوير الفردية غير موجودة");
    }

    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, current.organizationId);
    const payload = { ...(current.payloadJson as Record<string, unknown>) };
    const targetUserId = Number(payload.userId ?? current.assigneeUserId ?? 0);

    if (
      actorUserId !== targetUserId &&
      member.role !== "owner" &&
      member.role !== "admin"
    ) {
      throw new SchoolModuleAccessError("لا تملك صلاحية تحديث حالة خطة التطوير الفردية");
    }

    if (current.status === "evaluated") {
      throw new SchoolModuleConflictError(
        "تم تقييم وإغلاق خطة التطوير الفردية ولا يمكن إعادة فتحها أو تغيير حالتها",
      );
    }

    if (input.nextStatus === "agreed_active") {
      if (member.role !== "owner" && member.role !== "admin") {
        throw new SchoolModuleAccessError(
          "اعتماد خطة التطوير الفردية يتطلب موافقة مدير المدرسة عبر مسار الاعتماد",
        );
      }
      throw new SchoolModuleConflictError(
        "يتم اعتماد خطة التطوير الفردية عبر مسار الاعتماد الثنائي (devInd.approve) فقط",
      );
    }

    let proofAssetId: number | null =
      typeof payload.proofAssetId === "number" ? payload.proofAssetId : null;

    if (input.nextStatus === "evaluated") {
      if (current.status !== "agreed_active" || !Boolean(payload.principalApproved)) {
        throw new SchoolModuleConflictError(
          "يجب أن تكون الخطة معتمدة من مدير المدرسة (agreed_active) قبل إغلاقها بالتقييم",
        );
      }
      if (!input.proofAssetId) {
        throw new SchoolModuleValidationError(
          "يتطلب تقييم خطة التطوير الفردية إرفاق شاهد أثر فعلي (proofAssetId)",
        );
      }
      const [asset] = await tx
        .select()
        .from(assets)
        .where(and(eq(assets.id, input.proofAssetId), isNull(assets.deletedAt)))
        .limit(1);
      if (!asset) {
        throw new SchoolModuleValidationError("شاهد الأثر المحدد غير موجود");
      }
      if (
        asset.ownerType === "organization" &&
        asset.ownerOrganizationId !== current.organizationId
      ) {
        throw new SchoolModuleAccessError("شاهد الأثر يتبع مدرسة أخرى");
      }
      if (
        asset.ownerType === "personal" &&
        asset.ownerUserId !== targetUserId &&
        asset.ownerUserId !== actorUserId
      ) {
        throw new SchoolModuleAccessError("لا تملك صلاحية ربط هذا الشاهد الشخصي");
      }
      proofAssetId = asset.id;
      payload.proofAssetId = proofAssetId;
    }

    const updated = await tx
      .update(schoolModuleRecords)
      .set({
        status: input.nextStatus,
        revision: current.revision + 1,
        payloadJson: payload,
      })
      .where(
        and(
          eq(schoolModuleRecords.id, current.id),
          eq(schoolModuleRecords.revision, current.revision),
        ),
      );
    const affected = Number(
      ((Array.isArray(updated) ? updated[0] : updated) as { affectedRows?: number } | undefined)
        ?.affectedRows ?? 0,
    );
    if (affected !== 1) {
      throw new SchoolModuleConflictError();
    }

    return {
      id: current.id,
      status: input.nextStatus,
      proofAssetId,
    };
  });
}

export async function listDevIndForUser(actorUserId: number, organizationId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, organizationId);
  });

  // Strictly query moduleCode === "DEV-IND" (zero leakage from SPED-IEP)
  const rows = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, organizationId),
        eq(schoolModuleRecords.moduleCode, "DEV-IND"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  return {
    items: rows.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return {
        id: r.id,
        userId: Number(p.userId ?? r.assigneeUserId ?? 0),
        standardKey: String(p.standardKey ?? ""),
        title: r.title,
        status: r.status,
        recordType: "employee_dev_ind" as const,
        dueDate: typeof p.dueDate === "string" ? p.dueDate : null,
        proofAssetId: typeof p.proofAssetId === "number" ? p.proofAssetId : null,
      };
    }),
  };
}

// ===========================================================================
// 7. SUP-VISIT — Supervisory Visit (Isolated from Official Performance)
// ===========================================================================

export async function createSupVisitForUser(
  actorUserId: number,
  input: {
    organizationId: number;
    teacherUserId: number;
    classRoom?: string;
    toolVersion?: string;
    toolScore: number;
    toolMax: number;
    recommendation: string;
    dueDate?: string;
  },
) {
  if (!Number.isFinite(input.toolMax) || input.toolMax <= 0) {
    throw new SchoolModuleValidationError("يجب أن تكون الدرجة العظمى لأداة الزيارة أكبر من صفر");
  }
  if (!Number.isFinite(input.toolScore) || input.toolScore < 0 || input.toolScore > input.toolMax) {
    throw new SchoolModuleValidationError("درجة الزيارة خارج نطاق الأداة");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const { member } = await requireActiveOrgMemberInTx(tx, actorUserId, input.organizationId);
    const hasAcademicAssign = await hasAcademicRoleInTx(tx, actorUserId, input.organizationId);
    if (
      member.role !== "owner" &&
      member.role !== "admin" &&
      member.role !== "reviewer" &&
      !hasAcademicAssign
    ) {
      throw new SchoolModuleAccessError("توثيق الزيارة الإشرافية مقتصر على المشرف والمراجع والقيادة");
    }

    await requireActiveOrgMemberInTx(tx, input.teacherUserId, input.organizationId);

    const visitScore = `${input.toolScore}/${input.toolMax}`;
    const followUpAction = {
      dueDate: input.dueDate?.trim() || null,
      recommendation: input.recommendation.trim(),
      ownerUserId: input.teacherUserId,
    };

    const payloadJson = {
      teacherUserId: input.teacherUserId,
      classRoom: input.classRoom?.trim() || null,
      toolVersion: input.toolVersion?.trim() || "v2",
      toolScore: input.toolScore,
      toolMax: input.toolMax,
      visitScore,
      doesNotAffectOfficialPerformance: true,
      followUpAction,
    };

    // Stored strictly in school_module_records; NEVER mutates assetStandardLinks or TCH-EVID!
    const [inserted] = await tx.insert(schoolModuleRecords).values({
      moduleCode: "SUP-VISIT",
      ownerType: "organization",
      ownerUserId: null,
      organizationId: input.organizationId,
      creatorUserId: actorUserId,
      assigneeUserId: input.teacherUserId,
      title: `زيارة إشرافية${input.classRoom ? ` — ${input.classRoom}` : ""}`.slice(0, 255),
      status: "action_assigned_to_school",
      dueDate: input.dueDate ? new Date(input.dueDate) : null,
      revision: 1,
      payloadJson,
    });

    return {
      id: Number(inserted.insertId),
      organizationId: input.organizationId,
      teacherUserId: input.teacherUserId,
      classRoom: payloadJson.classRoom,
      toolVersion: payloadJson.toolVersion,
      visitScore,
      doesNotAffectOfficialPerformance: true as const,
      followUpAction,
    };
  });
}

export async function listSupVisitsForSchoolForUser(actorUserId: number, organizationId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.transaction(async tx => {
    await requireActiveOrgMemberInTx(tx, actorUserId, organizationId);
  });

  const rows = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.organizationId, organizationId),
        eq(schoolModuleRecords.moduleCode, "SUP-VISIT"),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id));

  return {
    items: rows.map(r => {
      const p = r.payloadJson as Record<string, unknown>;
      return {
        id: r.id,
        organizationId: r.organizationId!,
        teacherUserId: Number(p.teacherUserId ?? r.assigneeUserId ?? 0),
        classRoom: typeof p.classRoom === "string" ? p.classRoom : null,
        toolVersion: typeof p.toolVersion === "string" ? p.toolVersion : "v2",
        visitScore: typeof p.visitScore === "string" ? p.visitScore : "0/0",
        doesNotAffectOfficialPerformance: true as const,
        followUpAction: p.followUpAction as {
          dueDate: string | null;
          recommendation: string;
          ownerUserId: number;
        },
      };
    }),
  };
}

// ===========================================================================
// 8. Role Discovery Provider for `#13` Modules
// ===========================================================================

let providerRegistered = false;

export function registerDiagnosticsRoleDiscoveryProvider(): void {
  if (providerRegistered) return;
  providerRegistered = true;

  registerRoleDiscoveryProvider(async ctx => {
    const db = await getDb();
    if (!db) return [];

    const allowedModuleCodes = new Set<string>();
    for (const a of ctx.assignments) {
      for (const code of getRolePack(a.rolePackId)?.moduleCodes ?? []) {
        allowedModuleCodes.add(code);
      }
    }
    if (ctx.membershipRole === "owner") {
      for (const c of [
        "DIAG-PAIR",
        "DIAG-PLAN",
        "NAFS-PLAN",
        "EXAM-SPEC",
        "GRADE-ANALYZE",
        "CERT-BATCH",
        "DEV-IND",
        "SUP-VISIT",
      ]) {
        allowedModuleCodes.add(c);
      }
    } else if (ctx.membershipRole === "reviewer") {
      allowedModuleCodes.add("SUP-VISIT");
    } else if (ctx.membershipRole === "member") {
      for (const c of [
        "DIAG-PAIR",
        "DIAG-PLAN",
        "EXAM-SPEC",
        "GRADE-ANALYZE",
        "DEV-IND",
      ]) {
        allowedModuleCodes.add(c);
      }
    }

    const defaultRolePack =
      ctx.assignments[0]?.rolePackId ??
      (ctx.membershipRole === "owner"
        ? "principal"
        : ctx.membershipRole === "reviewer"
          ? "reviewer-supervisor"
          : ctx.membershipRole === "admin"
            ? "deputy-student"
            : "teacher-general");

    const matchingAssignment = (moduleCode: string) =>
      ctx.assignments.find(a =>
        (getRolePack(a.rolePackId)?.moduleCodes ?? []).includes(moduleCode),
      ) ?? null;

    const items: RoleDiscoveryItem[] = [];

    const [pairs, specs, batches] = await Promise.all([
      allowedModuleCodes.has("DIAG-PAIR")
        ? db
            .select()
            .from(diagnosticPairs)
            .where(eq(diagnosticPairs.organizationId, ctx.organizationId))
            .orderBy(desc(diagnosticPairs.id))
            .limit(10)
        : Promise.resolve([]),
      allowedModuleCodes.has("EXAM-SPEC")
        ? db
            .select()
            .from(examSpecs)
            .where(eq(examSpecs.organizationId, ctx.organizationId))
            .orderBy(desc(examSpecs.id))
            .limit(10)
        : Promise.resolve([]),
      allowedModuleCodes.has("CERT-BATCH")
        ? db
            .select()
            .from(certBatches)
            .where(eq(certBatches.organizationId, ctx.organizationId))
            .orderBy(desc(certBatches.id))
            .limit(10)
        : Promise.resolve([]),
    ]);

    for (const pair of pairs) {
      const meta = SCHOOL_MODULE_METADATA["DIAG-PAIR"]!;
      const assign = matchingAssignment("DIAG-PAIR");
      const total = pair.pairedCount + pair.excludedCount;
      items.push({
        id: `diag-pair:${pair.id}`,
        sourceKind: "module_record",
        assignment: assign,
        rolePackId: assign?.rolePackId ?? defaultRolePack,
        workType: meta.workType,
        moduleCode: "DIAG-PAIR",
        title: pair.title,
        titleAr: pair.title,
        route: meta.routePath,
        routePath: meta.routePath,
        dueDate: null,
        status: pair.pairedCount > 0 ? "paired_complete" : "pre_recorded",
        denominatorBadge: `${pair.pairedCount}/${Math.max(1, total)}`,
        priorityRank: 2,
      });
    }

    for (const spec of specs) {
      const meta = SCHOOL_MODULE_METADATA["EXAM-SPEC"]!;
      const assign = matchingAssignment("EXAM-SPEC");
      items.push({
        id: `exam-spec:${spec.id}`,
        sourceKind: "module_record",
        assignment: assign,
        rolePackId: assign?.rolePackId ?? defaultRolePack,
        workType: meta.workType,
        moduleCode: "EXAM-SPEC",
        title: spec.title,
        titleAr: spec.title,
        route: meta.routePath,
        routePath: meta.routePath,
        dueDate: null,
        status: "ready_for_use",
        denominatorBadge: `${spec.totalWeight}/100`,
        priorityRank: 2,
      });
    }

    for (const batch of batches) {
      const meta = SCHOOL_MODULE_METADATA["CERT-BATCH"]!;
      const assign = matchingAssignment("CERT-BATCH");
      items.push({
        id: `cert-batch:${batch.id}`,
        sourceKind: "module_record",
        assignment: assign,
        rolePackId: assign?.rolePackId ?? defaultRolePack,
        workType: meta.workType,
        moduleCode: "CERT-BATCH",
        title: batch.title,
        titleAr: batch.title,
        route: meta.routePath,
        routePath: meta.routePath,
        dueDate: null,
        status: batch.status,
        denominatorBadge: `${batch.cleanCount}/${Math.max(1, batch.totalRows)}`,
        priorityRank: 2,
      });
    }

    return items;
  });
}

registerDiagnosticsRoleDiscoveryProvider();

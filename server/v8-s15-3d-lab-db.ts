/**
 * SERS v8.3-S15 — 3D Interactive Classroom Lab Database Layer & Domain Logic
 *
 * Enforces:
 * - Active organization membership (`memberships.status = "active"`) whenever `organizationId` is scoped.
 * - Zero cross-user and zero cross-org IDOR across `sers_3d_scenes`, `sers_3d_sessions`, and `sers_3d_asset_audits`.
 * - Strict 4 MB / 50k triangles / 1024px GLB/glTF asset budget enforcement.
 * - D007 honest classroom execution proof: `documentSessionAsEvidence` runs inside `db.transaction`
 *   with InnoDB `.for("update")` row locking, returning 409 CONFLICT on duplicate documentation and
 *   412 PRECONDITION_FAILED if session is incomplete or `< 180` seconds (`preparatory_asset` guard).
 */

import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  assets,
  assetStandardLinks,
  memberships,
  organizations,
  standardVersions,
  workAssetLinks,
  workItems,
} from "../drizzle/domain-core";
import { auditLogs } from "../drizzle/schema";
import {
  sers3dAssetAudits,
  sers3dScenes,
  sers3dSessions,
  type Sers3dAssetAudit,
  type Sers3dAssetAuditDiagnostics,
  type Sers3dScene,
  type Sers3dSession,
} from "../drizzle/v8-s15-3d-lab";
import {
  getSers3dCatalogModelById,
  SERS_3D_DEFAULT_STANDARDS,
  SERS_3D_MAX_ASSET_BYTES,
  SERS_3D_MAX_TEXTURE_PX,
  SERS_3D_MAX_TRIANGLES,
  SERS_3D_MIN_EVIDENCE_DURATION_SECONDS,
  SERS_3D_QUALITY_TIER_LABELS_AR,
  validateGlbAssetBudget,
  type Sers3dAssetFormat,
  type Sers3dCompressionCodec,
  type Sers3dGlbAssetBudgetResult,
  type Sers3dHotspot,
  type Sers3dQualityTier,
  type Sers3dSceneStatus,
  type Sers3dSubjectCategory,
} from "../shared/v8-s15-3d-lab-contracts";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type TxInstance = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type QueryableDb = DbInstance | TxInstance;

const STANDARD_FALLBACK_TITLES_AR: Record<string, string> = {
  "SA-TEACHER-PERF-04": "توظيف تقنيات ووسائل التعلم المناسبة",
  "SA-TEACHER-PERF-07": "تنوع استراتيجيات التدريس",
  "SA-TEACHER-PERF-08": "تحسين نتائج المتعلمين وتقويم التعلم",
};

// ─── Helpers & Guards ────────────────────────────────────────────────────────

export async function requireLab3dDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حاليًا.",
    });
  }
  return db;
}

export async function assertOrgMembership(
  db: QueryableDb,
  userId: number,
  organizationId: number,
): Promise<{ organizationName: string; role: string }> {
  const rows = await db
    .select({
      membershipId: memberships.id,
      role: memberships.role,
      organizationName: organizations.name,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  const match = rows[0];
  if (!match) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "الوصول محصور بالأعضاء النشطين في المدرسة المحددة فقط.",
    });
  }

  return {
    organizationName: match.organizationName,
    role: match.role,
  };
}

function extractInsertId(result: unknown): number {
  const row = Array.isArray(result) ? result[0] : result;
  const insertId = Number((row as { insertId?: number } | undefined)?.insertId ?? 0);
  if (!Number.isInteger(insertId) || insertId <= 0) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر استخراج المعرّف الجديد من قاعدة البيانات.",
    });
  }
  return insertId;
}

async function assertSceneAccess(
  db: QueryableDb,
  userId: number,
  sceneId: number,
  expectedOrganizationId?: number | null,
): Promise<Sers3dScene> {
  const [scene] = await db
    .select()
    .from(sers3dScenes)
    .where(eq(sers3dScenes.id, sceneId))
    .limit(1);

  if (!scene) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "المشهد ثلاثي الأبعاد المطلوب غير موجود.",
    });
  }

  if (scene.ownerUserId !== userId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك صلاحية الوصول إلى هذا المشهد ثلاثي الأبعاد.",
    });
  }

  if (
    expectedOrganizationId !== undefined &&
    expectedOrganizationId !== scene.organizationId
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "المشهد ثلاثي الأبعاد لا يتبع المدرسة المحددة.",
    });
  }

  if (scene.organizationId !== null) {
    await assertOrgMembership(db, userId, scene.organizationId);
  }

  return scene;
}

// ─── DTO Mappers ─────────────────────────────────────────────────────────────

export interface Sers3dSceneDto {
  id: number;
  ownerUserId: number;
  organizationId: number | null;
  modelCatalogId: string;
  titleAr: string;
  subject: Sers3dSubjectCategory;
  gradeBandAr: string;
  customHotspots: Sers3dHotspot[];
  assetFormat: Sers3dAssetFormat;
  assetBytes: number;
  triangleCount: number;
  maxTexturePx: number;
  compressionCodec: Sers3dCompressionCodec;
  defaultQualityTier: Sers3dQualityTier;
  projectorModeDefault: boolean;
  offlinePackReady: boolean;
  status: Sers3dSceneStatus;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface Sers3dSessionDto {
  id: number;
  sceneId: number;
  ownerUserId: number;
  organizationId: number | null;
  qualityTierUsed: Sers3dQualityTier;
  contextLossCount: number;
  lastRecoveryMs: number | null;
  projectorModeUsed: boolean;
  hotspotsInspectedCount: number;
  explodedViewUsed: boolean;
  exitTicketResponsesCount: number;
  exitTicketAvgScorePct: number;
  durationSeconds: number;
  startedAtIso: string;
  endedAtIso: string | null;
  evidenceAssetId: number | null;
  evidenceWorkId: number | null;
  status: "active" | "completed" | "documented";
  d007EvidenceEligible: boolean;
  evidenceClassification: "preparatory_asset" | "classroom_execution_proof";
}

export interface Sers3dAssetAuditDto {
  id: number;
  sceneId: number | null;
  ownerUserId: number;
  organizationId: number | null;
  fileName: string;
  rawBytes: number;
  optimizedBytes: number | null;
  triangleCount: number;
  maxTexturePx: number;
  compressionCodec: Sers3dCompressionCodec;
  gatePassed: boolean;
  diagnostics: Sers3dAssetAuditDiagnostics;
  createdAtIso: string;
}

export function toSceneDto(row: Sers3dScene): Sers3dSceneDto {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    organizationId: row.organizationId ?? null,
    modelCatalogId: row.modelCatalogId,
    titleAr: row.titleAr,
    subject: row.subject,
    gradeBandAr: row.gradeBandAr,
    customHotspots: Array.isArray(row.customHotspotsJson) ? row.customHotspotsJson : [],
    assetFormat: row.assetFormat,
    assetBytes: row.assetBytes,
    triangleCount: row.triangleCount,
    maxTexturePx: row.maxTexturePx,
    compressionCodec: row.compressionCodec,
    defaultQualityTier: row.defaultQualityTier,
    projectorModeDefault: row.projectorModeDefault,
    offlinePackReady: row.offlinePackReady,
    status: row.status,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

export function toSessionDto(row: Sers3dSession): Sers3dSessionDto {
  const d007EvidenceEligible =
    row.status === "completed" &&
    row.durationSeconds >= SERS_3D_MIN_EVIDENCE_DURATION_SECONDS;

  const evidenceClassification =
    row.status === "documented" || d007EvidenceEligible
      ? "classroom_execution_proof"
      : "preparatory_asset";

  return {
    id: row.id,
    sceneId: row.sceneId,
    ownerUserId: row.ownerUserId,
    organizationId: row.organizationId ?? null,
    qualityTierUsed: row.qualityTierUsed,
    contextLossCount: row.contextLossCount,
    lastRecoveryMs: row.lastRecoveryMs ?? null,
    projectorModeUsed: row.projectorModeUsed,
    hotspotsInspectedCount: row.hotspotsInspectedCount,
    explodedViewUsed: row.explodedViewUsed,
    exitTicketResponsesCount: row.exitTicketResponsesCount,
    exitTicketAvgScorePct: row.exitTicketAvgScorePct,
    durationSeconds: row.durationSeconds,
    startedAtIso: row.startedAt.toISOString(),
    endedAtIso: row.endedAt ? row.endedAt.toISOString() : null,
    evidenceAssetId: row.evidenceAssetId ?? null,
    evidenceWorkId: row.evidenceWorkId ?? null,
    status: row.status,
    d007EvidenceEligible,
    evidenceClassification,
  };
}

export function toAssetAuditDto(row: Sers3dAssetAudit): Sers3dAssetAuditDto {
  return {
    id: row.id,
    sceneId: row.sceneId ?? null,
    ownerUserId: row.ownerUserId,
    organizationId: row.organizationId ?? null,
    fileName: row.fileName,
    rawBytes: row.rawBytes,
    optimizedBytes: row.optimizedBytes ?? null,
    triangleCount: row.triangleCount,
    maxTexturePx: row.maxTexturePx,
    compressionCodec: row.compressionCodec,
    gatePassed: row.gatePassed,
    diagnostics: row.gateDiagnosticsJson,
    createdAtIso: row.createdAt.toISOString(),
  };
}

// ─── Scenes CRUD & Workflow ──────────────────────────────────────────────────

export async function listScenesForUser(params: {
  userId: number;
  organizationId?: number | null;
  subject?: Sers3dSubjectCategory;
}): Promise<Sers3dSceneDto[]> {
  const db = await requireLab3dDb();
  const orgId = params.organizationId ?? null;
  if (orgId !== null) {
    await assertOrgMembership(db, params.userId, orgId);
  }

  const conditions = [
    eq(sers3dScenes.ownerUserId, params.userId),
    orgId !== null
      ? eq(sers3dScenes.organizationId, orgId)
      : isNull(sers3dScenes.organizationId),
  ];

  if (params.subject) {
    conditions.push(eq(sers3dScenes.subject, params.subject));
  }

  const rows = await db
    .select()
    .from(sers3dScenes)
    .where(and(...conditions))
    .orderBy(desc(sers3dScenes.updatedAt))
    .limit(100);

  return rows.map(toSceneDto);
}

export async function createSceneForUser(params: {
  userId: number;
  organizationId?: number | null;
  modelCatalogId: string;
  titleAr?: string;
  subject?: Sers3dSubjectCategory;
  gradeBandAr?: string;
  customHotspots?: Sers3dHotspot[];
  assetFormat?: Sers3dAssetFormat;
  assetFileName?: string;
  assetBytes?: number;
  triangleCount?: number;
  maxTexturePx?: number;
  compressionCodec?: Sers3dCompressionCodec;
  headerMagicHex?: string;
  defaultQualityTier?: Sers3dQualityTier;
  projectorModeDefault?: boolean;
  offlinePackReady?: boolean;
}): Promise<Sers3dSceneDto> {
  const db = await requireLab3dDb();
  const orgId = params.organizationId ?? null;
  if (orgId !== null) {
    await assertOrgMembership(db, params.userId, orgId);
  }

  const catalogModel = getSers3dCatalogModelById(params.modelCatalogId);
  if (!catalogModel) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "النموذج المرجعي المطلوب غير موجود في مكتبة المجسمات السعودية.",
    });
  }

  const assetFormat: Sers3dAssetFormat = params.assetFormat ?? "procedural";
  const assetBytes = params.assetBytes ?? catalogModel.compressedBudgetBytes;
  const triangleCount = params.triangleCount ?? catalogModel.estimatedTriangles;
  const maxTexturePx = params.maxTexturePx ?? catalogModel.maxTexturePx;
  const compressionCodec: Sers3dCompressionCodec =
    params.compressionCodec ?? (assetFormat === "procedural" ? "procedural" : "meshopt");

  // Enforce strict classroom asset budget gate (<= 4 MB, <= 50k tris, <= 1024px)
  if (assetFormat !== "procedural") {
    const fileName =
      params.assetFileName?.trim() ||
      `${catalogModel.id}.${assetFormat === "gltf_optimized" ? "gltf" : "glb"}`;
    const budget = validateGlbAssetBudget({
      fileName,
      byteSize: assetBytes,
      triangleCount,
      maxTexturePx,
      compressionCodec,
      headerMagicHex: params.headerMagicHex,
    });
    if (!budget.passed) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: budget.errorsAr.join(" | "),
      });
    }
  } else {
    if (
      assetBytes < 0 ||
      assetBytes > SERS_3D_MAX_ASSET_BYTES ||
      triangleCount < 0 ||
      triangleCount > SERS_3D_MAX_TRIANGLES ||
      maxTexturePx < 0 ||
      maxTexturePx > SERS_3D_MAX_TEXTURE_PX
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "تجاوز المشهد الميزانية الصفيّة المسموحة (4 ميجابايت / 50,000 مثلث / 1024px).",
      });
    }
  }

  const titleAr = params.titleAr?.trim() || catalogModel.titleAr;
  const subject: Sers3dSubjectCategory = params.subject ?? catalogModel.subject;
  const gradeBandAr = params.gradeBandAr?.trim() || catalogModel.gradeBandAr;
  const customHotspots: Sers3dHotspot[] =
    params.customHotspots && params.customHotspots.length > 0
      ? params.customHotspots
      : catalogModel.hotspots;

  const [insertRes] = await db.insert(sers3dScenes).values({
    ownerUserId: params.userId,
    organizationId: orgId,
    modelCatalogId: catalogModel.id,
    titleAr,
    subject,
    gradeBandAr,
    customHotspotsJson: customHotspots,
    assetFormat,
    assetBytes,
    triangleCount,
    maxTexturePx,
    compressionCodec,
    defaultQualityTier: params.defaultQualityTier ?? "tier2_lite_3d",
    projectorModeDefault: params.projectorModeDefault ?? false,
    offlinePackReady: params.offlinePackReady ?? true,
    status: "draft",
  });

  const newId = extractInsertId(insertRes);
  const [created] = await db
    .select()
    .from(sers3dScenes)
    .where(eq(sers3dScenes.id, newId))
    .limit(1);

  if (!created) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر استرجاع المشهد ثلاثي الأبعاد بعد حفظه.",
    });
  }

  return toSceneDto(created);
}

export async function approveSceneForUser(params: {
  userId: number;
  sceneId: number;
  organizationId?: number | null;
  targetStatus?: "teacher_approved" | "classroom_ready";
}): Promise<Sers3dSceneDto> {
  const db = await requireLab3dDb();
  const scene = await assertSceneAccess(
    db,
    params.userId,
    params.sceneId,
    params.organizationId,
  );

  const nextStatus: Sers3dSceneStatus =
    params.targetStatus ??
    (scene.status === "draft" ? "teacher_approved" : "classroom_ready");

  if (scene.status === "draft" && nextStatus === "classroom_ready") {
    // Allow direct promotion only after teacher review OR step-by-step;
    // keep clean monotonic progression draft -> teacher_approved -> classroom_ready.
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "يجب اعتماد المشهد من المعلم أولًا (teacher_approved) قبل ترقيته إلى جاهز للعرض الصفي (classroom_ready).",
    });
  }

  await db
    .update(sers3dScenes)
    .set({ status: nextStatus })
    .where(
      and(
        eq(sers3dScenes.id, scene.id),
        eq(sers3dScenes.ownerUserId, params.userId),
      ),
    );

  const [updated] = await db
    .select()
    .from(sers3dScenes)
    .where(eq(sers3dScenes.id, scene.id))
    .limit(1);

  if (!updated) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "تعذر العثور على المشهد بعد التحديث.",
    });
  }

  return toSceneDto(updated);
}

export async function deleteSceneForUser(params: {
  userId: number;
  sceneId: number;
  organizationId?: number | null;
}): Promise<{ deletedId: number }> {
  const db = await requireLab3dDb();
  const scene = await assertSceneAccess(
    db,
    params.userId,
    params.sceneId,
    params.organizationId,
  );

  await db
    .delete(sers3dScenes)
    .where(
      and(
        eq(sers3dScenes.id, scene.id),
        eq(sers3dScenes.ownerUserId, params.userId),
      ),
    );

  return { deletedId: scene.id };
}

// ─── Classroom Sessions & Telemetry ──────────────────────────────────────────

export async function startSessionForUser(params: {
  userId: number;
  organizationId?: number | null;
  sceneId?: number;
  modelCatalogId?: string;
  qualityTierUsed?: Sers3dQualityTier;
  projectorModeUsed?: boolean;
}): Promise<Sers3dSessionDto> {
  const db = await requireLab3dDb();
  const orgId = params.organizationId ?? null;
  if (orgId !== null) {
    await assertOrgMembership(db, params.userId, orgId);
  }

  let targetSceneId: number;
  let effectiveOrgId: number | null = orgId;
  let defaultTier: Sers3dQualityTier = params.qualityTierUsed ?? "tier2_lite_3d";
  let defaultProjector = params.projectorModeUsed ?? false;

  if (params.sceneId !== undefined) {
    const scene = await assertSceneAccess(
      db,
      params.userId,
      params.sceneId,
      params.organizationId,
    );
    targetSceneId = scene.id;
    effectiveOrgId = scene.organizationId ?? null;
    defaultTier = params.qualityTierUsed ?? scene.defaultQualityTier;
    defaultProjector = params.projectorModeUsed ?? scene.projectorModeDefault;
  } else if (params.modelCatalogId) {
    const existing = await db
      .select()
      .from(sers3dScenes)
      .where(
        and(
          eq(sers3dScenes.ownerUserId, params.userId),
          eq(sers3dScenes.modelCatalogId, params.modelCatalogId),
          orgId !== null
            ? eq(sers3dScenes.organizationId, orgId)
            : isNull(sers3dScenes.organizationId),
        ),
      )
      .orderBy(desc(sers3dScenes.updatedAt))
      .limit(1);

    if (existing[0]) {
      targetSceneId = existing[0].id;
      effectiveOrgId = existing[0].organizationId ?? null;
      defaultTier = params.qualityTierUsed ?? existing[0].defaultQualityTier;
      defaultProjector = params.projectorModeUsed ?? existing[0].projectorModeDefault;
    } else {
      const createdScene = await createSceneForUser({
        userId: params.userId,
        organizationId: orgId,
        modelCatalogId: params.modelCatalogId,
        defaultQualityTier: defaultTier,
        projectorModeDefault: defaultProjector,
      });
      targetSceneId = createdScene.id;
      effectiveOrgId = createdScene.organizationId;
    }
  } else {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يجب تحديد معرّف المشهد أو النموذج المرجعي لبدء جلسة الحصة.",
    });
  }

  const [insertRes] = await db.insert(sers3dSessions).values({
    sceneId: targetSceneId,
    ownerUserId: params.userId,
    organizationId: effectiveOrgId,
    qualityTierUsed: defaultTier,
    projectorModeUsed: defaultProjector,
    status: "active",
  });

  const sessionId = extractInsertId(insertRes);
  const [created] = await db
    .select()
    .from(sers3dSessions)
    .where(eq(sers3dSessions.id, sessionId))
    .limit(1);

  if (!created) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر استرجاع الجلسة الصفيّة بعد إنشائها.",
    });
  }

  return toSessionDto(created);
}

export async function recordSessionTelemetryForUser(params: {
  userId: number;
  sessionId: number;
  organizationId?: number | null;
  qualityTierUsed?: Sers3dQualityTier;
  contextLossCount?: number;
  lastRecoveryMs?: number | null;
  projectorModeUsed?: boolean;
  hotspotsInspectedCount?: number;
  explodedViewUsed?: boolean;
  exitTicketResponsesCount?: number;
  exitTicketAvgScorePct?: number;
  durationSeconds?: number;
}): Promise<Sers3dSessionDto> {
  const db = await requireLab3dDb();

  const [session] = await db
    .select()
    .from(sers3dSessions)
    .where(eq(sers3dSessions.id, params.sessionId))
    .limit(1);

  if (!session) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "الجلسة الصفيّة غير موجودة.",
    });
  }

  if (session.ownerUserId !== params.userId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك صلاحية تحديث بيانات هذه الجلسة الصفيّة.",
    });
  }

  if (
    params.organizationId !== undefined &&
    params.organizationId !== session.organizationId
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "الجلسة الصفيّة لا تتبع المدرسة المحددة.",
    });
  }

  if (session.organizationId !== null) {
    await assertOrgMembership(db, params.userId, session.organizationId);
  }

  if (session.status !== "active") {
    throw new TRPCError({
      code: "CONFLICT",
      message: "لا يمكن تعديل قياسات جلسة صفيّة مكتملة أو موثقة مسبقًا.",
    });
  }

  const nextDuration =
    params.durationSeconds !== undefined
      ? Math.max(session.durationSeconds, Math.max(0, Math.round(params.durationSeconds)))
      : session.durationSeconds;

  await db
    .update(sers3dSessions)
    .set({
      qualityTierUsed: params.qualityTierUsed ?? session.qualityTierUsed,
      contextLossCount:
        params.contextLossCount !== undefined
          ? Math.max(session.contextLossCount, params.contextLossCount)
          : session.contextLossCount,
      lastRecoveryMs:
        params.lastRecoveryMs !== undefined
          ? params.lastRecoveryMs
          : session.lastRecoveryMs,
      projectorModeUsed:
        params.projectorModeUsed !== undefined
          ? session.projectorModeUsed || params.projectorModeUsed
          : session.projectorModeUsed,
      hotspotsInspectedCount:
        params.hotspotsInspectedCount !== undefined
          ? Math.max(session.hotspotsInspectedCount, params.hotspotsInspectedCount)
          : session.hotspotsInspectedCount,
      explodedViewUsed:
        params.explodedViewUsed !== undefined
          ? session.explodedViewUsed || params.explodedViewUsed
          : session.explodedViewUsed,
      exitTicketResponsesCount:
        params.exitTicketResponsesCount !== undefined
          ? Math.max(session.exitTicketResponsesCount, params.exitTicketResponsesCount)
          : session.exitTicketResponsesCount,
      exitTicketAvgScorePct:
        params.exitTicketAvgScorePct !== undefined
          ? Math.min(100, Math.max(0, Math.round(params.exitTicketAvgScorePct)))
          : session.exitTicketAvgScorePct,
      durationSeconds: nextDuration,
    })
    .where(
      and(
        eq(sers3dSessions.id, session.id),
        eq(sers3dSessions.ownerUserId, params.userId),
      ),
    );

  const [updated] = await db
    .select()
    .from(sers3dSessions)
    .where(eq(sers3dSessions.id, session.id))
    .limit(1);

  if (!updated) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "تعذر استرجاع الجلسة بعد التحديث.",
    });
  }

  return toSessionDto(updated);
}

export async function completeSessionForUser(params: {
  userId: number;
  sessionId: number;
  organizationId?: number | null;
  durationSeconds?: number;
  qualityTierUsed?: Sers3dQualityTier;
  contextLossCount?: number;
  lastRecoveryMs?: number | null;
  projectorModeUsed?: boolean;
  hotspotsInspectedCount?: number;
  explodedViewUsed?: boolean;
  exitTicketResponsesCount?: number;
  exitTicketAvgScorePct?: number;
}): Promise<Sers3dSessionDto> {
  const db = await requireLab3dDb();

  const [session] = await db
    .select()
    .from(sers3dSessions)
    .where(eq(sers3dSessions.id, params.sessionId))
    .limit(1);

  if (!session) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "الجلسة الصفيّة غير موجودة.",
    });
  }

  if (session.ownerUserId !== params.userId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك صلاحية إنهاء هذه الجلسة الصفيّة.",
    });
  }

  if (
    params.organizationId !== undefined &&
    params.organizationId !== session.organizationId
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "الجلسة الصفيّة لا تتبع المدرسة المحددة.",
    });
  }

  if (session.organizationId !== null) {
    await assertOrgMembership(db, params.userId, session.organizationId);
  }

  if (session.status !== "active") {
    throw new TRPCError({
      code: "CONFLICT",
      message: "تم إنهاء هذه الجلسة الصفيّة مسبقًا.",
    });
  }

  const now = new Date();
  const elapsedFromStart = Math.max(
    0,
    Math.floor((now.getTime() - session.startedAt.getTime()) / 1000),
  );
  const finalDurationSeconds =
    params.durationSeconds !== undefined
      ? Math.max(0, Math.round(params.durationSeconds))
      : Math.max(session.durationSeconds, elapsedFromStart);

  await db
    .update(sers3dSessions)
    .set({
      qualityTierUsed: params.qualityTierUsed ?? session.qualityTierUsed,
      contextLossCount:
        params.contextLossCount !== undefined
          ? Math.max(session.contextLossCount, params.contextLossCount)
          : session.contextLossCount,
      lastRecoveryMs:
        params.lastRecoveryMs !== undefined
          ? params.lastRecoveryMs
          : session.lastRecoveryMs,
      projectorModeUsed:
        params.projectorModeUsed !== undefined
          ? session.projectorModeUsed || params.projectorModeUsed
          : session.projectorModeUsed,
      hotspotsInspectedCount:
        params.hotspotsInspectedCount !== undefined
          ? Math.max(session.hotspotsInspectedCount, params.hotspotsInspectedCount)
          : session.hotspotsInspectedCount,
      explodedViewUsed:
        params.explodedViewUsed !== undefined
          ? session.explodedViewUsed || params.explodedViewUsed
          : session.explodedViewUsed,
      exitTicketResponsesCount:
        params.exitTicketResponsesCount !== undefined
          ? Math.max(session.exitTicketResponsesCount, params.exitTicketResponsesCount)
          : session.exitTicketResponsesCount,
      exitTicketAvgScorePct:
        params.exitTicketAvgScorePct !== undefined
          ? Math.min(100, Math.max(0, Math.round(params.exitTicketAvgScorePct)))
          : session.exitTicketAvgScorePct,
      durationSeconds: finalDurationSeconds,
      endedAt: now,
      status: "completed",
    })
    .where(
      and(
        eq(sers3dSessions.id, session.id),
        eq(sers3dSessions.ownerUserId, params.userId),
      ),
    );

  const [updated] = await db
    .select()
    .from(sers3dSessions)
    .where(eq(sers3dSessions.id, session.id))
    .limit(1);

  if (!updated) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "تعذر استرجاع الجلسة بعد إنهائها.",
    });
  }

  return toSessionDto(updated);
}

export async function listSessionsForUser(params: {
  userId: number;
  organizationId?: number | null;
  sceneId?: number;
}): Promise<Sers3dSessionDto[]> {
  const db = await requireLab3dDb();
  const orgId = params.organizationId ?? null;
  if (orgId !== null) {
    await assertOrgMembership(db, params.userId, orgId);
  }

  const conditions = [
    eq(sers3dSessions.ownerUserId, params.userId),
    orgId !== null
      ? eq(sers3dSessions.organizationId, orgId)
      : isNull(sers3dSessions.organizationId),
  ];

  if (params.sceneId !== undefined) {
    await assertSceneAccess(db, params.userId, params.sceneId, orgId);
    conditions.push(eq(sers3dSessions.sceneId, params.sceneId));
  }

  const rows = await db
    .select()
    .from(sers3dSessions)
    .where(and(...conditions))
    .orderBy(desc(sers3dSessions.startedAt))
    .limit(50);

  return rows.map(toSessionDto);
}

// ─── D007 Transactional Evidence Documentation (`.for("update")` Lock) ───────

export interface DocumentSessionEvidenceResult {
  sessionId: number;
  status: "documented";
  evidenceWorkId: number;
  evidenceAssetId: number;
  linkedStandards: string[];
  verificationStatus: "pending_review";
  durationSeconds: number;
  summaryAr: string;
}

export async function documentSessionAsEvidenceForUser(params: {
  userId: number;
  sessionId: number;
  organizationId?: number | null;
  teacherReflectionAr?: string;
}): Promise<DocumentSessionEvidenceResult> {
  const db = await requireLab3dDb();

  return db.transaction(async (tx) => {
    // 1. Lock the session row with InnoDB SELECT ... FOR UPDATE to prevent concurrent duplicate documentation
    const [session] = await tx
      .select()
      .from(sers3dSessions)
      .where(eq(sers3dSessions.id, params.sessionId))
      .for("update")
      .limit(1);

    if (!session) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "الجلسة الصفيّة غير موجودة.",
      });
    }

    if (session.ownerUserId !== params.userId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "لا تملك صلاحية توثيق هذه الجلسة الصفيّة كشاهد أداء.",
      });
    }

    if (
      params.organizationId !== undefined &&
      params.organizationId !== session.organizationId
    ) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "الجلسة الصفيّة لا تتبع المدرسة المحددة.",
      });
    }

    if (session.organizationId !== null) {
      await assertOrgMembership(tx, params.userId, session.organizationId);
    }

    // 2. Strict 409 CONFLICT guard on duplicate documentation
    if (session.status === "documented") {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "تم توثيق هذه الجلسة الصفيّة كشاهد أداء مسبقًا ولا يُسمح بتكرار إصدار الشاهد.",
      });
    }

    // 3. Strict 412 PRECONDITION_FAILED D007 guards (no fabricated execution proof!)
    if (session.status !== "completed") {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "يجب إنهاء الجلسة الصفيّة فعليًا قبل التوثيق؛ إعداد المشهد وحده يُعد مادة تمهيدية (preparatory_asset) وليس شاهد تنفيذ.",
      });
    }

    if (session.durationSeconds < SERS_3D_MIN_EVIDENCE_DURATION_SECONDS) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: `مدة التنفيذ الصفي المسجلة (${session.durationSeconds} ثانية) أقل من الحد الأدنى المطلوب (${SERS_3D_MIN_EVIDENCE_DURATION_SECONDS} ثانية / 3 دقائق)؛ وفق ضابط D007 يبقى هذا العمل مادة تمهيدية (preparatory_asset) حتى يكتمل التنفيذ الفعلي.`,
      });
    }

    // 4. Load associated scene + catalog model
    const [scene] = await tx
      .select()
      .from(sers3dScenes)
      .where(eq(sers3dScenes.id, session.sceneId))
      .limit(1);

    const catalogModel = scene
      ? getSers3dCatalogModelById(scene.modelCatalogId)
      : undefined;

    const sceneTitleAr = scene?.titleAr ?? catalogModel?.titleAr ?? "جلسة مختبر المجسمات ثلاثي الأبعاد";
    const targetStandardKeys = [
      ...(catalogModel?.suggestedStandards ?? SERS_3D_DEFAULT_STANDARDS),
    ];

    const reflection = params.teacherReflectionAr?.trim() ?? "";
    const minutesDisplay = Math.floor(session.durationSeconds / 60);
    const secondsRem = session.durationSeconds % 60;
    const summaryAr = [
      `شاهد تنفيذ صفي تفاعلي عبر مختبر المجسمات ثلاثي الأبعاد — «${sceneTitleAr}».`,
      `مدة التنفيذ الصفي الفعلي: ${minutesDisplay} دقيقة و${secondsRem} ثانية (${session.durationSeconds} ثانية).`,
      `وضع العرض المستخدم: ${SERS_3D_QUALITY_TIER_LABELS_AR[session.qualityTierUsed]} | نقاط الشرح المستعرضة: ${session.hotspotsInspectedCount} | استجابات بطاقة الخروج: ${session.exitTicketResponsesCount} (متوسط الإتقان ${session.exitTicketAvgScorePct}%).`,
      reflection ? `تأمل المعلم: ${reflection}` : "",
    ]
      .filter(Boolean)
      .join(" ");

    const isOrgOwned = session.organizationId !== null;
    const observedAt = session.endedAt ?? new Date();

    // 5. Insert real WorkItem (respecting work_items_owner_check constraint)
    const [workRes] = await tx.insert(workItems).values({
      creatorUserId: params.userId,
      ownerType: isOrgOwned ? "organization" : "personal",
      ownerUserId: isOrgOwned ? null : params.userId,
      ownerOrganizationId: isOrgOwned ? session.organizationId : null,
      type: "report",
      title: `شاهد توظيف مختبر المجسمات ثلاثي الأبعاد: ${sceneTitleAr}`.slice(0, 255),
      status: "draft",
      metadata: {
        sourceModule: "SERS-3D-LAB",
        evidenceClassification: "classroom_execution_proof",
        d007VerifiedDurationSeconds: session.durationSeconds,
        sceneId: session.sceneId,
        sessionId: session.id,
        modelCatalogId: scene?.modelCatalogId ?? null,
        qualityTierUsed: session.qualityTierUsed,
        hotspotsInspectedCount: session.hotspotsInspectedCount,
        explodedViewUsed: session.explodedViewUsed,
        exitTicketResponsesCount: session.exitTicketResponsesCount,
        exitTicketAvgScorePct: session.exitTicketAvgScorePct,
        summaryAr,
      },
    });
    const evidenceWorkId = extractInsertId(workRes);

    // 6. Insert real Asset (respecting assets_owner_check constraint)
    const [assetRes] = await tx.insert(assets).values({
      creatorUserId: params.userId,
      ownerType: isOrgOwned ? "organization" : "personal",
      ownerUserId: isOrgOwned ? null : params.userId,
      ownerOrganizationId: isOrgOwned ? session.organizationId : null,
      kind: "text",
      title: `توثيق جلسة مجسم 3D: ${sceneTitleAr}`.slice(0, 255),
      mimeType: "application/json",
      metadata: {
        sourceModule: "SERS-3D-LAB",
        sessionId: session.id,
        sceneId: session.sceneId,
        durationSeconds: session.durationSeconds,
        qualityTierUsed: session.qualityTierUsed,
        projectorModeUsed: session.projectorModeUsed,
        contextLossCount: session.contextLossCount,
        lastRecoveryMs: session.lastRecoveryMs ?? null,
        exitTicketResponsesCount: session.exitTicketResponsesCount,
        exitTicketAvgScorePct: session.exitTicketAvgScorePct,
        summaryAr,
      },
    });
    const evidenceAssetId = extractInsertId(assetRes);

    // 7. Link WorkItem <-> Asset with verificationStatus = "pending_review"
    await tx.insert(workAssetLinks).values({
      workItemId: evidenceWorkId,
      assetId: evidenceAssetId,
      role: "execution_evidence",
      caption: summaryAr,
      observedAt,
      verificationStatus: "pending_review",
    });

    // 8. Resolve active standardVersions for SA-TEACHER-PERF-04/07/08 (self-seeding if missing in fresh test DB)
    const existingStdRows = await tx
      .select({
        id: standardVersions.id,
        standardKey: standardVersions.standardKey,
      })
      .from(standardVersions)
      .where(
        and(
          inArray(standardVersions.standardKey, targetStandardKeys),
          eq(standardVersions.isActive, true),
        ),
      );

    const stdMap = new Map<string, number>();
    for (const row of existingStdRows) {
      if (!stdMap.has(row.standardKey)) {
        stdMap.set(row.standardKey, row.id);
      }
    }

    for (const stdKey of targetStandardKeys) {
      if (!stdMap.has(stdKey)) {
        const [stdRes] = await tx.insert(standardVersions).values({
          standardKey: stdKey,
          version: "moe-ed2",
          title: STANDARD_FALLBACK_TITLES_AR[stdKey] ?? stdKey,
          isActive: true,
        });
        stdMap.set(stdKey, extractInsertId(stdRes));
      }
    }

    // 9. Insert asset_standard_links with verificationStatus = "pending_review"
    for (const stdKey of targetStandardKeys) {
      const standardVersionId = stdMap.get(stdKey);
      if (!standardVersionId) continue;
      await tx.insert(assetStandardLinks).values({
        assetId: evidenceAssetId,
        standardVersionId,
        note: summaryAr,
        observedAt,
        verificationStatus: "pending_review",
      });
    }

    // 10. Mark session as documented with pointers to WorkItem & Asset
    await tx
      .update(sers3dSessions)
      .set({
        status: "documented",
        evidenceWorkId,
        evidenceAssetId,
      })
      .where(eq(sers3dSessions.id, session.id));

    // 11. Record concise audit trail
    await tx.insert(auditLogs).values({
      actorUserId: params.userId,
      action: "lab3d.session.documented_evidence",
      resourceType: "sers_3d_session",
      resourceId: String(session.id),
      metadata: {
        sceneId: session.sceneId,
        evidenceWorkId,
        evidenceAssetId,
        durationSeconds: session.durationSeconds,
        standardsCount: targetStandardKeys.length,
      },
    });

    return {
      sessionId: session.id,
      status: "documented" as const,
      evidenceWorkId,
      evidenceAssetId,
      linkedStandards: targetStandardKeys,
      verificationStatus: "pending_review" as const,
      durationSeconds: session.durationSeconds,
      summaryAr,
    };
  });
}

// ─── GLB/glTF Asset Budget Audit Gate ────────────────────────────────────────

export async function auditAssetBudgetForUser(params: {
  userId: number;
  organizationId?: number | null;
  sceneId?: number | null;
  fileName: string;
  rawBytes: number;
  optimizedBytes?: number | null;
  triangleCount: number;
  maxTexturePx: number;
  compressionCodec: Sers3dCompressionCodec;
  headerMagicHex?: string;
}): Promise<{
  audit: Sers3dAssetAuditDto;
  validation: Sers3dGlbAssetBudgetResult;
}> {
  const db = await requireLab3dDb();
  const orgId = params.organizationId ?? null;
  if (orgId !== null) {
    await assertOrgMembership(db, params.userId, orgId);
  }

  let verifiedSceneId: number | null = null;
  if (params.sceneId !== undefined && params.sceneId !== null) {
    const scene = await assertSceneAccess(db, params.userId, params.sceneId, orgId);
    verifiedSceneId = scene.id;
  }

  const effectiveBytes =
    params.optimizedBytes !== undefined && params.optimizedBytes !== null
      ? params.optimizedBytes
      : params.rawBytes;

  const validation = validateGlbAssetBudget({
    fileName: params.fileName,
    byteSize: effectiveBytes,
    triangleCount: params.triangleCount,
    maxTexturePx: params.maxTexturePx,
    compressionCodec: params.compressionCodec,
    headerMagicHex: params.headerMagicHex,
  });

  const diagnostics: Sers3dAssetAuditDiagnostics = {
    errorsAr: validation.errorsAr,
    warningsAr: validation.warningsAr,
    optimizeCommand: validation.optimizeCommand,
    budgetRatioPct: validation.budgetRatioPct,
    headerMagicHex: params.headerMagicHex ?? null,
  };

  const [insertRes] = await db.insert(sers3dAssetAudits).values({
    sceneId: verifiedSceneId,
    ownerUserId: params.userId,
    organizationId: orgId,
    fileName: params.fileName.trim().slice(0, 255),
    rawBytes: Math.max(0, Math.round(params.rawBytes)),
    optimizedBytes:
      params.optimizedBytes !== undefined && params.optimizedBytes !== null
        ? Math.max(0, Math.round(params.optimizedBytes))
        : null,
    triangleCount: Math.max(0, Math.round(params.triangleCount)),
    maxTexturePx: Math.max(0, Math.round(params.maxTexturePx)),
    compressionCodec: params.compressionCodec,
    gatePassed: validation.passed,
    gateDiagnosticsJson: diagnostics,
  });

  const auditId = extractInsertId(insertRes);
  const [created] = await db
    .select()
    .from(sers3dAssetAudits)
    .where(eq(sers3dAssetAudits.id, auditId))
    .limit(1);

  if (!created) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "تعذر استرجاع سجل فحص الأصل ثلاثي الأبعاد.",
    });
  }

  return {
    audit: toAssetAuditDto(created),
    validation,
  };
}

export async function listAssetAuditsForUser(params: {
  userId: number;
  organizationId?: number | null;
  sceneId?: number;
}): Promise<Sers3dAssetAuditDto[]> {
  const db = await requireLab3dDb();
  const orgId = params.organizationId ?? null;
  if (orgId !== null) {
    await assertOrgMembership(db, params.userId, orgId);
  }

  const conditions = [
    eq(sers3dAssetAudits.ownerUserId, params.userId),
    orgId !== null
      ? eq(sers3dAssetAudits.organizationId, orgId)
      : isNull(sers3dAssetAudits.organizationId),
  ];

  if (params.sceneId !== undefined) {
    await assertSceneAccess(db, params.userId, params.sceneId, orgId);
    conditions.push(eq(sers3dAssetAudits.sceneId, params.sceneId));
  }

  const rows = await db
    .select()
    .from(sers3dAssetAudits)
    .where(and(...conditions))
    .orderBy(desc(sers3dAssetAudits.createdAt))
    .limit(50);

  return rows.map(toAssetAuditDto);
}

// ─── Commercial Classroom Scene Guide PDF Export (Zero MoE Impersonation) ────

export function buildSceneGuideHtml(params: {
  titleAr: string;
  subtitleAr: string;
  subjectLabelAr: string;
  gradeBandAr: string;
  curriculumUnitAr: string;
  learningObjectivesAr: string[];
  hotspots: Sers3dHotspot[];
  exitTicketQuestions: Array<{
    id: string;
    questionAr: string;
    optionsAr: [string, string, string, string];
    correctIndex: number;
  }>;
  estimatedTriangles: number;
  assetBytes: number;
  suggestedStandards: string[];
  schoolNameAr?: string;
  teacherNameAr?: string;
  themeId?: string;
  numeralMode?: "arabic_indic" | "western";
}): string {
  const optionLetters = ["أ", "ب", "ج", "د"] as const;
  const mbText = `${(params.assetBytes / (1024 * 1024)).toFixed(2)} MB`;

  const objectivesBody = params.learningObjectivesAr
    .map((obj, idx) => `${idx + 1}. ${obj}`)
    .join("\n");

  const exitTicketBody = params.exitTicketQuestions
    .map((q, idx) => {
      const opts = q.optionsAr
        .map((opt, optIdx) => `${optionLetters[optIdx] ?? String(optIdx + 1)}) ${opt}`)
        .join("  |  ");
      const answerLetter = optionLetters[q.correctIndex] ?? "أ";
      return `س${idx + 1}: ${q.questionAr}\n${opts} — (الإجابة الصحيحة: ${answerLetter})`;
    })
    .join("\n");

  const governanceNoteBody =
    "يُستخدم هذا الدليل كمادة تعليمية مساندة للعرض الصفي والطباعة. وفق ضابط التحقق التربوي (D007)، لا يُعتمد تحضير المجسم وحده كشاهد تنفيذ، وإنما يوثق المعلم الجلسة بعد تنفيذ صفي فعلي لا يقل عن 3 دقائق ليُرفع للمراجعة من قبل مدير/مديرة المدرسة.";

  const safeSchoolName = params.schoolNameAr?.trim() || "مختبر SERS التعليمي ثلاثي الأبعاد";

  return renderSmartDocumentHtml({
    code: "SERS-3D-GUIDE",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: "منصة SERS التعليمية — مختبر المجسمات ثلاثي الأبعاد",
      subtitleAr: "دليل الحصة التفاعلي وبطاقة الخروج الصفيّة",
      linesAr: [
        safeSchoolName,
        params.teacherNameAr?.trim()
          ? `إعداد المعلم/ة: ${params.teacherNameAr.trim()}`
          : "دليل تجاري مساند للعرض الصفي — بدون شعار رسمي",
      ],
    },
    titleAr: `دليل الحصة ثلاثي الأبعاد: ${params.titleAr}`,
    subtitleAr: params.subtitleAr,
    schoolName: safeSchoolName,
    themeId: params.themeId ?? "diriyah_heritage",
    layoutMasterId: "L1",
    numeralMode: params.numeralMode ?? "western",
    metaFields: [
      { label: "المادة الدراسية", value: params.subjectLabelAr },
      { label: "المرحلة / الصف", value: params.gradeBandAr },
      { label: "الوحدة الدراسية", value: params.curriculumUnitAr },
      { label: "معايير الأداء المقترحة", value: params.suggestedStandards.join(" ، ") },
    ],
    kpis: [
      { label: "نقاط الشرح (Hotspots)", value: String(params.hotspots.length) },
      { label: "أسئلة بطاقة الخروج", value: String(params.exitTicketQuestions.length) },
      { label: "المثلثات المقدرة", value: params.estimatedTriangles.toLocaleString("en-US") },
      { label: "ميزانية الأصل (≤ 4 MB)", value: mbText },
    ],
    sections: [
      {
        title: "الأهداف التعليمية للحصة",
        body: objectivesBody,
      },
      {
        title: "بطاقة الخروج التكوينية (Exit Ticket)",
        body: exitTicketBody,
      },
      {
        title: "ضابط التوظيف الصفي وتوثيق الشاهد (D007)",
        body: governanceNoteBody,
      },
    ],
    table: {
      headers: ["#", "نقطة الشرح (Hotspot)", "التوضيح العلمي للمعلم", "الإحداثيات (X, Y, Z)"],
      rows: params.hotspots.map((spot, idx) => [
        String(idx + 1),
        spot.labelAr,
        spot.descriptionAr,
        `${spot.position[0].toFixed(1)}, ${spot.position[1].toFixed(1)}, ${spot.position[2].toFixed(1)}`,
      ]),
      nowrapColumns: [0, 3],
    },
  });
}

export async function generateSceneGuidePdfForUser(params: {
  userId: number;
  organizationId?: number | null;
  sceneId?: number;
  modelCatalogId?: string;
  schoolNameAr?: string;
  teacherNameAr?: string;
  themeId?: string;
  numeralMode?: "arabic_indic" | "western";
}): Promise<{
  fileName: string;
  mimeType: "application/pdf";
  base64: string;
  byteLength: number;
  headerMode: "commercial";
  showMinistryLogo: false;
}> {
  const db = await requireLab3dDb();
  let orgName = params.schoolNameAr?.trim() || "";

  if (params.organizationId !== undefined && params.organizationId !== null) {
    const membership = await assertOrgMembership(db, params.userId, params.organizationId);
    if (!orgName) orgName = membership.organizationName;
  }

  let scene: Sers3dScene | null = null;
  if (params.sceneId !== undefined) {
    scene = await assertSceneAccess(
      db,
      params.userId,
      params.sceneId,
      params.organizationId,
    );
    if (!orgName && scene.organizationId !== null) {
      const membership = await assertOrgMembership(db, params.userId, scene.organizationId);
      orgName = membership.organizationName;
    }
  }

  const catalogId = scene?.modelCatalogId ?? params.modelCatalogId;
  if (!catalogId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "يجب تحديد معرّف المشهد أو النموذج لتصدير دليل الحصة.",
    });
  }

  const model = getSers3dCatalogModelById(catalogId);
  if (!model) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "النموذج المرجعي غير موجود.",
    });
  }

  const html = buildSceneGuideHtml({
    titleAr: scene?.titleAr ?? model.titleAr,
    subtitleAr: model.subtitleAr,
    subjectLabelAr: model.subjectLabelAr,
    gradeBandAr: scene?.gradeBandAr ?? model.gradeBandAr,
    curriculumUnitAr: model.curriculumUnitAr,
    learningObjectivesAr: model.learningObjectivesAr,
    hotspots:
      scene && Array.isArray(scene.customHotspotsJson) && scene.customHotspotsJson.length > 0
        ? scene.customHotspotsJson
        : model.hotspots,
    exitTicketQuestions: model.exitTicketQuestions,
    estimatedTriangles: scene?.triangleCount || model.estimatedTriangles,
    assetBytes: scene?.assetBytes || model.compressedBudgetBytes,
    suggestedStandards: model.suggestedStandards,
    schoolNameAr: orgName || undefined,
    teacherNameAr: params.teacherNameAr,
    themeId: params.themeId,
    numeralMode: params.numeralMode,
  });

  const pdfBuffer = await renderHtmlToPdf(html, {
    embedOnlyFonts: true,
    format: "A4",
    landscape: false,
  });

  return {
    fileName: `sers-3d-guide-${model.id}.pdf`,
    mimeType: "application/pdf",
    base64: pdfBuffer.toString("base64"),
    byteLength: pdfBuffer.length,
    headerMode: "commercial",
    showMinistryLogo: false,
  };
}

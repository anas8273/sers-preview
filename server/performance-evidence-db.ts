import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  assets,
  assetStandardLinks,
  memberships,
  organizations,
  standardVersions,
  workItems,
} from "../drizzle/domain-core";
import { schoolModuleRecords } from "../drizzle/school-modules";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../shared/saudi-standards-packs";
import {
  TEACHER_PERFORMANCE_MODEL,
  teacherPerformanceEstimate,
} from "../shared/teacher-performance-model";
import { getDb } from "./db";
import {
  requireActiveOrgMemberInTx,
  SchoolModuleAccessError,
  SchoolModuleValidationError,
} from "./school-modules-db";

export type PerformanceEvidenceAssetLinkInput = {
  standardKey: string;
  assetId: number;
  caption?: string;
};

export type PerformanceEvidenceState = {
  packId: typeof TEACHER_PERFORMANCE_MODEL.packId;
  version: typeof TEACHER_PERFORMANCE_MODEL.version;
  estimate: number | null;
  rated: number;
  total: number;
  coveragePercent: number;
  ratings: Record<string, { score: number }>;
  assetLinks: PerformanceEvidenceAssetLinkInput[];
  workItemId: number | null;
};

function resolveCriterionId(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  const byId = TEACHER_PERFORMANCE_MODEL.criteria.find(c => c.id === trimmed);
  if (byId) return byId.id;
  const byKey = TEACHER_PERFORMANCE_MODEL.criteria.find(c => c.key === trimmed);
  if (byKey) return byKey.id;
  return null;
}

function resolveStandardKey(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  const byId = TEACHER_PERFORMANCE_MODEL.criteria.find(c => c.id === trimmed);
  if (byId) return byId.key;
  const byKey = TEACHER_PERFORMANCE_MODEL.criteria.find(c => c.key === trimmed);
  if (byKey) return byKey.key;
  return null;
}

function normalizeStoredRatings(raw: unknown): Record<string, { score: number }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, { score: number }> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const criterionId = resolveCriterionId(k);
    if (!criterionId || !v || typeof v !== "object") continue;
    const score = (v as { score?: unknown }).score;
    if (typeof score === "number" && Number.isInteger(score) && score >= 1 && score <= 5) {
      result[criterionId] = { score };
    }
  }
  return result;
}

function normalizeStoredAssetLinks(raw: unknown): PerformanceEvidenceAssetLinkInput[] {
  if (!Array.isArray(raw)) return [];
  const out: PerformanceEvidenceAssetLinkInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { standardKey?: unknown; assetId?: unknown; caption?: unknown };
    if (
      typeof rec.standardKey === "string" &&
      typeof rec.assetId === "number" &&
      Number.isInteger(rec.assetId) &&
      rec.assetId > 0
    ) {
      out.push({
        standardKey: rec.standardKey,
        assetId: rec.assetId,
        ...(typeof rec.caption === "string" ? { caption: rec.caption } : {}),
      });
    }
  }
  return out;
}

export async function getPerformanceEvidenceForUser(
  userId: number,
  organizationId?: number,
): Promise<PerformanceEvidenceState> {
  const db = await getDb();
  if (!db) {
    return {
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      version: TEACHER_PERFORMANCE_MODEL.version,
      estimate: null,
      rated: 0,
      total: TEACHER_PERFORMANCE_MODEL.criteria.length,
      coveragePercent: 0,
      ratings: {},
      assetLinks: [],
      workItemId: null,
    };
  }

  if (organizationId !== undefined) {
    const [member] = await db
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(
        and(
          eq(memberships.organizationId, organizationId),
          eq(memberships.userId, userId),
          eq(memberships.status, "active"),
          eq(organizations.status, "active"),
        ),
      )
      .limit(1);
    if (!member) {
      throw new SchoolModuleAccessError("أنت لست عضوًا نشطًا في هذه المدرسة");
    }
  }

  const [record] = await db
    .select()
    .from(schoolModuleRecords)
    .where(
      and(
        eq(schoolModuleRecords.moduleCode, "TCH-EVID"),
        eq(schoolModuleRecords.ownerType, "personal"),
        eq(schoolModuleRecords.ownerUserId, userId),
        isNull(schoolModuleRecords.deletedAt),
      ),
    )
    .orderBy(desc(schoolModuleRecords.id))
    .limit(1);

  const payload = (record?.payloadJson ?? {}) as Record<string, unknown>;
  const ratings = normalizeStoredRatings(payload.ratings);
  const assetLinks = normalizeStoredAssetLinks(payload.assetLinks);
  const est = teacherPerformanceEstimate(ratings);

  return {
    packId: TEACHER_PERFORMANCE_MODEL.packId,
    version: TEACHER_PERFORMANCE_MODEL.version,
    estimate: est.value,
    rated: est.rated,
    total: est.total,
    coveragePercent: Math.round((est.rated / est.total) * 100),
    ratings,
    assetLinks,
    workItemId: record?.workItemId ?? null,
  };
}

export async function savePerformanceEvidenceForUser(
  userId: number,
  input: {
    organizationId?: number;
    ratings: Record<string, { score: number }>;
    assetLinks?: PerformanceEvidenceAssetLinkInput[];
  },
): Promise<PerformanceEvidenceState> {
  // Validate every score is an integer 1..5 BEFORE touching DB
  const normalizedRatings: Record<string, { score: number }> = {};
  for (const [key, entry] of Object.entries(input.ratings)) {
    const criterionId = resolveCriterionId(key);
    if (!criterionId) {
      throw new SchoolModuleValidationError(
        `عنصر الأداء "${key}" غير معرف في نموذج أداء المعلم (${TEACHER_PERFORMANCE_MODEL.version})`,
      );
    }
    const score = entry?.score;
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) {
      throw new SchoolModuleValidationError(
        `يجب أن تكون درجة عنصر الأداء (${criterionId}) عددًا صحيحًا بين 1 و 5 فقط`,
      );
    }
    normalizedRatings[criterionId] = { score };
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const est = teacherPerformanceEstimate(normalizedRatings);
  const normalizedLinks: PerformanceEvidenceAssetLinkInput[] = (input.assetLinks ?? []).map(l => ({
    standardKey: l.standardKey.trim(),
    assetId: l.assetId,
    ...(l.caption !== undefined ? { caption: l.caption.trim() } : {}),
  }));

  const workItemId = await db.transaction(async tx => {
    if (input.organizationId !== undefined) {
      await requireActiveOrgMemberInTx(tx, userId, input.organizationId);
    }

    // Idempotently seed official teacher standard_versions if absent on fresh DB
    const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
    );
    for (const seed of teacherSeeds) {
      await tx
        .insert(standardVersions)
        .values({
          standardKey: seed.standardKey,
          version: seed.version,
          title: seed.title,
          data: {
            packId: seed.packId,
            packTitle: seed.packTitle,
            domainLabel: seed.domainLabel,
            ...(typeof seed.weightPercent === "number" ? { weightPercent: seed.weightPercent } : {}),
          },
          isActive: true,
        })
        .onDuplicateKeyUpdate({
          set: {
            title: seed.title,
            isActive: sql`isActive`,
          },
        });
    }

    const [existingRecord] = await tx
      .select()
      .from(schoolModuleRecords)
      .where(
        and(
          eq(schoolModuleRecords.moduleCode, "TCH-EVID"),
          eq(schoolModuleRecords.ownerType, "personal"),
          eq(schoolModuleRecords.ownerUserId, userId),
          isNull(schoolModuleRecords.deletedAt),
        ),
      )
      .orderBy(desc(schoolModuleRecords.id))
      .limit(1)
      .for("update");

    let targetWorkItemId = existingRecord?.workItemId ?? null;
    if (targetWorkItemId) {
      const [existingWork] = await tx
        .select({ id: workItems.id })
        .from(workItems)
        .where(and(eq(workItems.id, targetWorkItemId), isNull(workItems.deletedAt)))
        .limit(1);
      if (!existingWork) targetWorkItemId = null;
    }

    if (!targetWorkItemId) {
      const [insertedWork] = await tx.insert(workItems).values({
        creatorUserId: userId,
        ownerType: "personal",
        ownerUserId: userId,
        ownerOrganizationId: null,
        type: "report",
        title: "ملف شواهد الأداء الوظيفي للمعلم",
        status: "draft",
        currentVersionNumber: 0,
        metadata: {
          module: "TCH-EVID",
          packId: TEACHER_PERFORMANCE_MODEL.packId,
          version: TEACHER_PERFORMANCE_MODEL.version,
        },
      });
      targetWorkItemId = Number(insertedWork.insertId);
    }

    const payloadJson = {
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      version: TEACHER_PERFORMANCE_MODEL.version,
      ratings: normalizedRatings,
      assetLinks: normalizedLinks,
      estimate: est.value,
      rated: est.rated,
      total: est.total,
    };

    if (existingRecord) {
      await tx
        .update(schoolModuleRecords)
        .set({
          workItemId: targetWorkItemId,
          status: est.value !== null ? "complete" : "draft",
          revision: existingRecord.revision + 1,
          payloadJson,
        })
        .where(eq(schoolModuleRecords.id, existingRecord.id));
    } else {
      await tx.insert(schoolModuleRecords).values({
        moduleCode: "TCH-EVID",
        ownerType: "personal",
        ownerUserId: userId,
        organizationId: null,
        creatorUserId: userId,
        assigneeUserId: userId,
        workItemId: targetWorkItemId,
        title: "ملف شواهد الأداء الوظيفي للمعلم",
        status: est.value !== null ? "complete" : "draft",
        revision: 1,
        payloadJson,
      });
    }

    // Link accessible assets to standardVersions if those asset IDs exist in DB
    if (normalizedLinks.length > 0) {
      const assetIds = Array.from(new Set(normalizedLinks.map(l => l.assetId)));
      const foundAssets = await tx
        .select({
          id: assets.id,
          ownerType: assets.ownerType,
          ownerUserId: assets.ownerUserId,
          ownerOrganizationId: assets.ownerOrganizationId,
        })
        .from(assets)
        .where(and(inArray(assets.id, assetIds), isNull(assets.deletedAt)))
        .for("update");

      const teacherStandards = await tx
        .select({
          id: standardVersions.id,
          standardKey: standardVersions.standardKey,
        })
        .from(standardVersions)
        .where(eq(standardVersions.version, TEACHER_PERFORMANCE_MODEL.version));
      const stdByKey = new Map(teacherStandards.map(s => [s.standardKey, s.id]));

      for (const link of normalizedLinks) {
        const asset = foundAssets.find(a => a.id === link.assetId);
        if (!asset) continue;
        if (asset.ownerType === "personal") {
          if (asset.ownerUserId !== userId) continue;
        } else {
          if (!asset.ownerOrganizationId) continue;
          const [orgMember] = await tx
            .select({ id: memberships.id, role: memberships.role })
            .from(memberships)
            .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
            .where(
              and(
                eq(memberships.organizationId, asset.ownerOrganizationId),
                eq(memberships.userId, userId),
                eq(memberships.status, "active"),
                eq(organizations.status, "active"),
              ),
            )
            .limit(1);
          if (!orgMember) continue;
          const matchesSpecifiedOrg =
            input.organizationId === undefined ||
            asset.ownerOrganizationId === input.organizationId;
          const canWriteRole =
            orgMember.role === "owner" ||
            orgMember.role === "admin" ||
            orgMember.role === "member";
          if (!matchesSpecifiedOrg || !canWriteRole) {
            continue;
          }
        }
        const stdKey = resolveStandardKey(link.standardKey);
        const stdId = stdKey ? stdByKey.get(stdKey) : undefined;
        if (!stdId) continue;

        const nextNote = link.caption ?? null;
        const [existingLink] = await tx
          .select()
          .from(assetStandardLinks)
          .where(
            and(
              eq(assetStandardLinks.assetId, asset.id),
              eq(assetStandardLinks.standardVersionId, stdId),
            ),
          )
          .limit(1)
          .for("update");

        if (existingLink) {
          const noteChanged = nextNote !== existingLink.note;
          await tx
            .update(assetStandardLinks)
            .set({
              note: nextNote,
              ...(noteChanged
                ? {
                    verificationStatus: "pending_review",
                    verifiedByUserId: null,
                    verifiedAt: null,
                    verificationNote: null,
                  }
                : {}),
            })
            .where(eq(assetStandardLinks.id, existingLink.id));
        } else {
          await tx.insert(assetStandardLinks).values({
            assetId: asset.id,
            standardVersionId: stdId,
            note: nextNote,
            verificationStatus: "pending_review",
          });
        }
      }
    }

    return targetWorkItemId;
  });

  return {
    packId: TEACHER_PERFORMANCE_MODEL.packId,
    version: TEACHER_PERFORMANCE_MODEL.version,
    estimate: est.value,
    rated: est.rated,
    total: est.total,
    coveragePercent: Math.round((est.rated / est.total) * 100),
    ratings: normalizedRatings,
    assetLinks: normalizedLinks,
    workItemId,
  };
}

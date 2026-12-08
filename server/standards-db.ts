import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { assets, assetStandardLinks, memberships, organizations, standardVersions } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import { getDb } from "./db";
import { assertAssetAccess, AssetVerificationError, listAssetsForUser, listOrganizationsForUser } from "./domain-db";
import {
  buildSmartEvidenceCoverage,
  assetMatchesEvidenceMatrix,
  OFFICIAL_SAUDI_STANDARD_SEEDS,
  type OfficialStandardPackId,
} from "../shared/saudi-standards-packs";
import {
  isSupportingMaterialAssetMetadata,
  type AssetScanStatus,
  type AssetVerificationStatus,
} from "../shared/evidence-readiness";
import {
  hasActiveShareGrantForAsset,
  listReusableAssetsForPersonalForUser,
  sanitizeStudentPiiText,
} from "./share-grant-db";

export class StandardLinkValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StandardLinkValidationError";
  }
}

function canWriteOrganization(role: string) {
  return role === "owner" || role === "admin" || role === "member";
}

async function lockAssetForWriteInTransaction(tx: any, userId: number, assetId: number) {
  const [hint] = await tx
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), isNull(assets.deletedAt)))
    .limit(1);
  if (!hint) return undefined;
  if (hint.ownerType === "personal") {
    if (hint.ownerUserId !== userId) return undefined;
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    if (!user) return undefined;
  } else {
    if (!hint.ownerOrganizationId) return undefined;
    const [organization] = await tx.select().from(organizations).where(eq(organizations.id, hint.ownerOrganizationId)).limit(1).for("update");
    if (!organization || organization.status !== "active") return undefined;
    const [membership] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.organizationId, hint.ownerOrganizationId), eq(memberships.status, "active")))
      .limit(1)
      .for("update");
    if (!membership) return undefined;
    if (!canWriteOrganization(membership.role)) {
      return undefined;
    }
  }
  const [asset] = await tx
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), isNull(assets.deletedAt)))
    .limit(1)
    .for("update");
  if (!asset || asset.ownerType !== hint.ownerType || asset.ownerUserId !== hint.ownerUserId || asset.ownerOrganizationId !== hint.ownerOrganizationId) {
    return undefined;
  }
  return asset;
}

export async function listStandardVersions(
  options: boolean | { activeOnly?: boolean; academicYear?: string; packId?: string } = true,
) {
  const activeOnly = typeof options === "boolean" ? options : (options.activeOnly ?? true);
  const academicYear = typeof options === "boolean" ? undefined : options.academicYear?.trim();
  const packId = typeof options === "boolean" ? undefined : options.packId?.trim();
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(standardVersions)
    .where(activeOnly ? eq(standardVersions.isActive, true) : undefined)
    .orderBy(desc(standardVersions.effectiveFrom), desc(standardVersions.id));

  const enriched = rows.map(row => {
    const data = row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>) : {};
    return {
      ...row,
      packId: typeof data.packId === "string" ? data.packId : null,
      packTitle: typeof data.packTitle === "string" ? data.packTitle : null,
      domainLabel: typeof data.domainLabel === "string" ? data.domainLabel : null,
      effectiveAcademicYear: typeof data.effectiveAcademicYear === "string" ? data.effectiveAcademicYear : null,
      weightPercent: typeof data.weightPercent === "number" ? data.weightPercent : null,
    };
  });

  if (!academicYear && activeOnly) {
    const defaultOnly = enriched.filter(row => !row.effectiveAcademicYear);
    const deduped: typeof enriched = [];
    const seenKeys = new Set<string>();
    for (const row of defaultOnly) {
      if (packId && row.packId !== packId) continue;
      if (seenKeys.has(row.standardKey)) continue;
      seenKeys.add(row.standardKey);
      deduped.push(row);
    }
    return deduped;
  }

  if (!academicYear && !packId) return enriched;
  const filtered = enriched.filter(row => {
    if (academicYear) {
      if (row.effectiveAcademicYear !== academicYear && !row.version.includes(academicYear)) return false;
    }
    if (packId) {
      if (row.packId !== packId) return false;
    }
    return true;
  });
  if (!activeOnly) return filtered;
  const deduped: typeof filtered = [];
  const seenKeys = new Set<string>();
  for (const row of filtered) {
    if (seenKeys.has(row.standardKey)) continue;
    seenKeys.add(row.standardKey);
    deduped.push(row);
  }
  return deduped;
}

export async function publishStandardsVersionForAdmin(
  actor: { id: number; role?: string | null },
  input: {
    packId: OfficialStandardPackId;
    newVersion: string;
    effectiveAcademicYear?: string;
    criteria?: Array<{
      code?: string;
      standardKey?: string;
      titleAr?: string;
      title?: string;
      weight?: number;
      weightPercent?: number;
    }>;
  },
) {
  if (actor.role !== "admin") {
    throw new AssetVerificationError("يتطلب نشر إصدار معايير جديد صلاحية مدير المنصة (admin)", "FORBIDDEN");
  }
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const baseSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === input.packId);
  const itemsToInsert =
    input.criteria && input.criteria.length > 0
      ? input.criteria.map((c, idx) => ({
          standardKey: (c.standardKey ?? c.code ?? `${input.packId}-${idx + 1}`).trim(),
          title: (c.titleAr ?? c.title ?? baseSeeds[idx]?.title ?? `معيار ${idx + 1}`).trim(),
          weightPercent: c.weightPercent ?? c.weight ?? baseSeeds[idx]?.weightPercent,
          domainLabel: baseSeeds[idx]?.domainLabel ?? "المعايير المعتمدة",
          packTitle: baseSeeds[idx]?.packTitle ?? input.packId,
        }))
      : baseSeeds.map(s => ({
          standardKey: s.standardKey,
          title: s.title,
          weightPercent: s.weightPercent,
          domainLabel: s.domainLabel,
          packTitle: s.packTitle,
        }));

  if (itemsToInsert.length === 0) {
    throw new StandardLinkValidationError("لا توجد بنود معايير صالحة للنشر في هذه الحزمة");
  }

  await db.transaction(async tx => {
    for (const item of itemsToInsert) {
      const metadata = {
        packId: input.packId,
        packTitle: item.packTitle,
        domainLabel: item.domainLabel,
        effectiveAcademicYear: input.effectiveAcademicYear ?? null,
        ...(typeof item.weightPercent === "number" ? { weightPercent: item.weightPercent } : {}),
      };
      await tx
        .insert(standardVersions)
        .values({
          standardKey: item.standardKey,
          version: input.newVersion.trim(),
          title: item.title,
          data: metadata,
          isActive: true,
        })
        .onDuplicateKeyUpdate({
          set: {
            title: item.title,
            data: metadata,
            isActive: true,
          },
        });
    }

    await tx.insert(auditLogs).values({
      actorUserId: actor.id,
      action: "standards.version_published",
      resourceType: "standard_pack",
      resourceId: input.packId,
      metadata: {
        packId: input.packId,
        version: input.newVersion.trim(),
        effectiveAcademicYear: input.effectiveAcademicYear ?? null,
        publishedCount: itemsToInsert.length,
      },
    });
  });

  return {
    packId: input.packId,
    version: input.newVersion.trim(),
    effectiveAcademicYear: input.effectiveAcademicYear ?? null,
    publishedCount: itemsToInsert.length,
  };
}

export async function listStandardsForAssetForUser(userId: number, assetId: number) {
  const asset = await assertAssetAccess(userId, assetId, "read");
  if (!asset) return undefined;
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const isViaShareGrant = asset.ownerType === "organization"
    ? Boolean(await hasActiveShareGrantForAsset(db, userId, assetId, "personal_performance_reuse"))
    : false;
  const rows = await db
    .select({
      linkId: assetStandardLinks.id,
      note: assetStandardLinks.note,
      observedAt: assetStandardLinks.observedAt,
      verificationStatus: assetStandardLinks.verificationStatus,
      verifiedByUserId: assetStandardLinks.verifiedByUserId,
      verifiedByName: users.name,
      verifiedAt: assetStandardLinks.verifiedAt,
      verificationNote: assetStandardLinks.verificationNote,
      linkedAt: assetStandardLinks.createdAt,
      standardVersionId: standardVersions.id,
      standardKey: standardVersions.standardKey,
      version: standardVersions.version,
      title: standardVersions.title,
      effectiveFrom: standardVersions.effectiveFrom,
      effectiveTo: standardVersions.effectiveTo,
      isActive: standardVersions.isActive,
    })
    .from(assetStandardLinks)
    .innerJoin(standardVersions, eq(assetStandardLinks.standardVersionId, standardVersions.id))
    .leftJoin(users, eq(users.id, assetStandardLinks.verifiedByUserId))
    .where(eq(assetStandardLinks.assetId, assetId))
    .orderBy(desc(assetStandardLinks.createdAt));

  return rows.map(row => ({
    ...row,
    note: isViaShareGrant && row.note ? sanitizeStudentPiiText(row.note).sanitized : row.note,
    observedAt: row.observedAt ? row.observedAt.toISOString() : null,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
  }));
}

export async function linkAssetToStandardInTx(
  tx: any,
  userId: number,
  input: { assetId: number; standardVersionId: number; note?: string; observedAt?: Date | null; preserveExistingNote?: boolean },
) {
  const asset = await lockAssetForWriteInTransaction(tx, userId, input.assetId);
  if (!asset) return undefined;
  if (isSupportingMaterialAssetMetadata(asset.metadata)) {
    throw new StandardLinkValidationError(
      "المادة المساندة للتطبيق المستقبلي لا تُربط كإثبات تنفيذ ولا ترفع تغطية المعايير؛ أرفق شاهد تنفيذ فعلي بعد التطبيق.",
    );
  }

  const [standard] = await tx
    .select()
    .from(standardVersions)
    .where(and(eq(standardVersions.id, input.standardVersionId), eq(standardVersions.isActive, true)))
    .limit(1);
  if (!standard) return null;

  const [existing] = await tx
    .select()
    .from(assetStandardLinks)
    .where(and(
      eq(assetStandardLinks.assetId, input.assetId),
      eq(assetStandardLinks.standardVersionId, input.standardVersionId),
    ))
    .limit(1)
    .for("update");

  if (existing) {
    const nextNote = input.preserveExistingNote ? existing.note : (input.note ?? null);
    const nextObservedAt = input.observedAt !== undefined ? input.observedAt : existing.observedAt;
    const observedChanged =
      (nextObservedAt?.getTime() ?? null) !== (existing.observedAt?.getTime() ?? null);
    const noteChanged = nextNote !== existing.note;
    await tx
      .update(assetStandardLinks)
      .set({
        note: nextNote,
        observedAt: nextObservedAt ?? null,
        ...(observedChanged || noteChanged
          ? {
              verificationStatus: "pending_review",
              verifiedByUserId: null,
              verifiedAt: null,
              verificationNote: null,
            }
          : {}),
      })
      .where(eq(assetStandardLinks.id, existing.id));
  } else {
    await tx
      .insert(assetStandardLinks)
      .values({
        assetId: input.assetId,
        standardVersionId: input.standardVersionId,
        note: input.note ?? null,
        observedAt: input.observedAt ?? null,
        verificationStatus: "pending_review",
      });
  }

  return {
    linked: true as const,
    assetId: input.assetId,
    standardVersionId: input.standardVersionId,
    version: standard.version,
  };
}

export async function linkAssetToStandardForUser(
  userId: number,
  input: { assetId: number; standardVersionId: number; note?: string; observedAt?: Date | null; preserveExistingNote?: boolean },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(tx => linkAssetToStandardInTx(tx, userId, input));
}

export async function verifyAssetStandardLinkForUser(
  actorUserId: number,
  input: {
    assetId: number;
    standardVersionId?: number;
    standardKey?: string;
    decision: AssetVerificationStatus;
    observedAt?: Date | null;
    note?: string;
  },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [asset] = await tx
      .select()
      .from(assets)
      .where(and(eq(assets.id, input.assetId), isNull(assets.deletedAt)))
      .limit(1)
      .for("update");
    if (!asset) throw new AssetVerificationError("الشاهد غير موجود", "NOT_FOUND");
    if (isSupportingMaterialAssetMetadata(asset.metadata)) {
      throw new AssetVerificationError(
        "المادة المساندة للتطبيق المستقبلي لا تُوثّق كإثبات تنفيذ",
        "FORBIDDEN",
      );
    }
    if (asset.ownerType !== "organization" || !asset.ownerOrganizationId) {
      throw new AssetVerificationError(
        "التحقق البشري المؤسسي متاح لأصول المدرسة فقط",
        "FORBIDDEN",
      );
    }

    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, asset.ownerOrganizationId))
      .limit(1)
      .for("update");
    if (!org || org.status !== "active") {
      throw new AssetVerificationError("المدرسة غير نشطة", "FORBIDDEN");
    }

    const [actorMembership] = await tx
      .select()
      .from(memberships)
      .where(and(
        eq(memberships.organizationId, asset.ownerOrganizationId),
        eq(memberships.userId, actorUserId),
        eq(memberships.status, "active"),
      ))
      .limit(1)
      .for("update");
    if (!actorMembership || !["owner", "admin", "reviewer"].includes(actorMembership.role)) {
      throw new AssetVerificationError(
        "توثيق روابط المعايير متاح للمراجع أو مدير المدرسة أو مالكها فقط",
        "FORBIDDEN",
      );
    }

    if (actorUserId === asset.creatorUserId) {
      throw new AssetVerificationError(
        "لا يجوز لمنشئ الشاهد توثيق شاهده لنفسه (BR01)",
        "FORBIDDEN",
      );
    }

    let resolvedStandardVersionId = input.standardVersionId;
    if (resolvedStandardVersionId === undefined && input.standardKey) {
      const [matchedStd] = await tx
        .select({ standardVersionId: assetStandardLinks.standardVersionId })
        .from(assetStandardLinks)
        .innerJoin(standardVersions, eq(assetStandardLinks.standardVersionId, standardVersions.id))
        .where(and(
          eq(assetStandardLinks.assetId, input.assetId),
          eq(standardVersions.standardKey, input.standardKey),
        ))
        .orderBy(desc(standardVersions.isActive), desc(assetStandardLinks.id))
        .limit(1);
      resolvedStandardVersionId = matchedStd?.standardVersionId;
    }

    if (resolvedStandardVersionId === undefined) {
      throw new AssetVerificationError("ربط الشاهد بالمعيار غير موجود", "NOT_FOUND");
    }

    const [link] = await tx
      .select()
      .from(assetStandardLinks)
      .where(and(
        eq(assetStandardLinks.assetId, input.assetId),
        eq(assetStandardLinks.standardVersionId, resolvedStandardVersionId),
      ))
      .limit(1)
      .for("update");
    if (!link) {
      throw new AssetVerificationError("ربط الشاهد بالمعيار غير موجود", "NOT_FOUND");
    }

    const now = new Date();
    const isReset = input.decision === "pending_review";
    const nextObservedAt = input.observedAt !== undefined ? input.observedAt : link.observedAt;
    await tx
      .update(assetStandardLinks)
      .set({
        verificationStatus: input.decision,
        verifiedByUserId: isReset ? null : actorUserId,
        verifiedAt: isReset ? null : now,
        verificationNote: input.note?.trim() || null,
        ...(input.observedAt !== undefined ? { observedAt: input.observedAt } : {}),
      })
      .where(eq(assetStandardLinks.id, link.id));

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "asset_standard.verification_updated",
      resourceType: "asset_standard_link",
      resourceId: String(link.id),
      metadata: {
        assetId: input.assetId,
        standardVersionId: resolvedStandardVersionId,
        decision: input.decision,
        observedAt: nextObservedAt ? nextObservedAt.toISOString() : null,
        note: input.note?.trim() || null,
      },
    });

    const [actorRow] = await tx.select({ name: users.name }).from(users).where(eq(users.id, actorUserId)).limit(1);
    return {
      linkId: link.id,
      assetId: input.assetId,
      standardVersionId: resolvedStandardVersionId,
      verificationStatus: input.decision,
      verifiedByUserId: isReset ? null : actorUserId,
      verifiedByName: isReset ? null : (actorRow?.name ?? null),
      verifiedAt: isReset ? null : now.toISOString(),
      observedAt: nextObservedAt ? nextObservedAt.toISOString() : null,
      verificationNote: input.note?.trim() || null,
    };
  });
}

export async function unlinkAssetFromStandardForUser(
  userId: number,
  input: { assetId: number; standardVersionId: number },
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const asset = await lockAssetForWriteInTransaction(tx, userId, input.assetId);
    if (!asset) return false;
    await tx
      .delete(assetStandardLinks)
      .where(and(
        eq(assetStandardLinks.assetId, input.assetId),
        eq(assetStandardLinks.standardVersionId, input.standardVersionId),
      ));
    return true;
  });
}

export async function seedOfficialStandardsPacks(packFilter: OfficialStandardPackId | "all" = "all") {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const seeds = packFilter === "all"
    ? OFFICIAL_SAUDI_STANDARD_SEEDS
    : OFFICIAL_SAUDI_STANDARD_SEEDS.filter(seed => seed.packId === packFilter);

  await db.transaction(async tx => {
    for (const seed of seeds) {
      const metadata = {
        packId: seed.packId,
        packTitle: seed.packTitle,
        domainLabel: seed.domainLabel,
        ...(typeof seed.weightPercent === "number" ? { weightPercent: seed.weightPercent } : {}),
      };
      await tx
        .insert(standardVersions)
        .values({
          standardKey: seed.standardKey,
          version: seed.version,
          title: seed.title,
          data: metadata,
          isActive: true,
        })
        .onDuplicateKeyUpdate({
          set: {
            title: seed.title,
            data: metadata,
            // Preserve existing `isActive` flag if an admin intentionally toggled a standard
            isActive: sql`isActive`,
          },
        });
    }
  });

  return { seededCount: seeds.length };
}

export async function getSmartEvidenceMatrixForUser(
  userId: number,
  packFilter: OfficialStandardPackId | "all" = "saudi-teacher-performance-11",
  options?: { scope?: "personal" | "organization"; organizationId?: number; academicYear?: string },
) {
  const targetAcademicYear = options?.academicYear?.trim();
  const db = await getDb();
  if (!db) {
    return buildSmartEvidenceCoverage({
      packId: packFilter,
      ...(targetAcademicYear ? { academicYear: targetAcademicYear, allowNonDefaultVersion: true } : {}),
      standards: [],
      assets: [],
      links: [],
    });
  }

  const allStandards = await db
    .select()
    .from(standardVersions)
    .where(eq(standardVersions.isActive, true))
    .orderBy(desc(standardVersions.effectiveFrom), desc(standardVersions.id));

  const yearScopedStandards = allStandards.filter(std => {
    const dataYear =
      std.data && typeof std.data === "object"
        ? (std.data as Record<string, unknown>).effectiveAcademicYear
        : undefined;
    const effectiveYear = typeof dataYear === "string" && dataYear.trim() ? dataYear.trim() : null;
    if (targetAcademicYear) {
      return effectiveYear === targetAcademicYear || std.version.includes(targetAcademicYear);
    }
    return effectiveYear === null;
  });

  const dedupedByKey = new Map<string, (typeof allStandards)[number]>();
  for (const std of yearScopedStandards) {
    if (!dedupedByKey.has(std.standardKey)) {
      dedupedByKey.set(std.standardKey, std);
    }
  }
  const canonicalStandards = Array.from(dedupedByKey.values()).sort((a, b) =>
    a.standardKey.localeCompare(b.standardKey),
  );

  const seedPackByKey = new Map(OFFICIAL_SAUDI_STANDARD_SEEDS.map(s => [s.standardKey, s.packId]));
  const filteredStandards = packFilter === "all"
    ? canonicalStandards
    : canonicalStandards.filter(std => {
      const dataPack = std.data && typeof std.data === "object" ? (std.data as Record<string, unknown>).packId : undefined;
      const effectivePack = typeof dataPack === "string" ? dataPack : seedPackByKey.get(std.standardKey);
      return effectivePack === packFilter;
    });

  const readableAssets = await listAssetsForUser(userId);
  const schoolPack = packFilter === "etec-school-accreditation-10";
  const targetSchoolId = options?.organizationId ?? (schoolPack ? (await listOrganizationsForUser(userId))[0]?.id : undefined);
  const scopedBaseAssets = readableAssets
    .filter(asset => assetMatchesEvidenceMatrix(packFilter, targetSchoolId, asset))
    .map(a => {
      const materialRole = (a as { materialRole?: "execution_proof" | "supporting_material" }).materialRole;
      const countsAsExecutionProof = (a as { countsAsExecutionProof?: boolean }).countsAsExecutionProof;
      const isSupporting = isSupportingMaterialAssetMetadata(a.metadata) ||
        materialRole === "supporting_material" ||
        countsAsExecutionProof === false;
      return {
        id: a.id,
        title: a.title,
        kind: a.kind,
        scanStatus: a.scanStatus as AssetScanStatus,
        viaShareGrant: false,
        ...(isSupporting ? { materialRole: "supporting_material" as const, countsAsExecutionProof: false as const } : {}),
      };
    });

  const grantedAssets =
    !schoolPack && options?.scope !== "organization"
      ? await listReusableAssetsForPersonalForUser(userId)
      : [];
  const mergedAssetsMap = new Map<number, {
    id: number;
    title: string;
    kind: string;
    scanStatus?: AssetScanStatus;
    viaShareGrant?: boolean;
    materialRole?: "execution_proof" | "supporting_material";
    countsAsExecutionProof?: boolean;
  }>();
  for (const a of scopedBaseAssets) mergedAssetsMap.set(a.id, a);
  for (const g of grantedAssets) {
    if (!mergedAssetsMap.has(g.assetId)) {
      const materialRole = (g as { materialRole?: "execution_proof" | "supporting_material" }).materialRole;
      const countsAsExecutionProof = (g as { countsAsExecutionProof?: boolean }).countsAsExecutionProof;
      const isSupporting = materialRole === "supporting_material" || countsAsExecutionProof === false;
      mergedAssetsMap.set(g.assetId, {
        id: g.assetId,
        title: g.title,
        kind: g.kind,
        scanStatus: g.scanStatus,
        viaShareGrant: true,
        ...(isSupporting ? { materialRole: "supporting_material" as const, countsAsExecutionProof: false as const } : {}),
      });
    }
  }

  const matrixAssets = Array.from(mergedAssetsMap.values());
  const assetIds = matrixAssets.map(asset => asset.id);

  const linkRows = assetIds.length > 0
    ? await db
      .select({
        assetId: assetStandardLinks.assetId,
        standardVersionId: assetStandardLinks.standardVersionId,
        note: assetStandardLinks.note,
        verificationStatus: assetStandardLinks.verificationStatus,
        verifiedByName: users.name,
        verifiedAt: assetStandardLinks.verifiedAt,
        observedAt: assetStandardLinks.observedAt,
      })
      .from(assetStandardLinks)
      .leftJoin(users, eq(users.id, assetStandardLinks.verifiedByUserId))
      .where(inArray(assetStandardLinks.assetId, assetIds))
    : [];

  return buildSmartEvidenceCoverage({
    packId: packFilter,
    ...(targetAcademicYear ? { academicYear: targetAcademicYear, allowNonDefaultVersion: true } : {}),
    standards: filteredStandards,
    assets: matrixAssets,
    links: linkRows.map(l => {
      const assetMeta = mergedAssetsMap.get(l.assetId);
      const sanitizedNote = assetMeta?.viaShareGrant
        ? (l.note ? sanitizeStudentPiiText(l.note).sanitized : null)
        : l.note;
      return {
        assetId: l.assetId,
        standardVersionId: l.standardVersionId,
        note: sanitizedNote,
        verificationStatus: (l.verificationStatus ?? "pending_review") as AssetVerificationStatus,
        verifiedByName: l.verifiedByName ?? null,
        verifiedAt: l.verifiedAt ? l.verifiedAt.toISOString() : null,
        observedAt: l.observedAt ? l.observedAt.toISOString() : null,
      };
    }),
  });
}

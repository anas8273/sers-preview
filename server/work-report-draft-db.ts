import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  assets,
  contentBlocks,
  memberships,
  organizations,
  workAssetLinks,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { uploadIntents } from "../drizzle/upload-intents";
import { workAssignments } from "../drizzle/school-modules";
import { getDb } from "./db";
import { users } from "../drizzle/schema";
import {
  applyTemplateSwitch,
  normalizeReportDraft,
  previewTemplateSwitch,
  REPORT_TEMPLATE_DEFINITIONS,
  type NormalizedReportDraft,
  type ReportFieldValue,
  type TemplateSwitchPreview,
  ReportDocumentValidationError,
} from "../shared/report-projection";
import { REPORT_IDENTITY_VERSION, type ReportIdentity } from "../shared/report-appearance";
import { sanitizeModuleReportIdentity } from "../shared/school-modules-contracts";
import {
  normalizeWorkAssetRole,
  type AssetVerificationStatus,
} from "../shared/evidence-readiness";
import { downloadReadyAssetForUser } from "./upload-lifecycle-service";
import { getReadyUploadAssetForUser } from "./upload-intent-db";
import { getConfiguredPrivateStorage } from "./upload-runtime";
import { sanitizeEvidenceImage } from "./work-version-inline-image";
import { sanitizeReportSchoolLogo } from "./work-version-report-assets";
import { assertActiveAssignmentInTx } from "./assignment-db";
import { hasActiveShareGrantForAsset, resolveRedactedShareGrantTitle } from "./share-grant-db";
import { deriveAssetScanStatus } from "./domain-db";

export const REPORT_DOCUMENT_BLOCK = "report_document";
export const REPORT_TEMPLATE_HISTORY_BLOCK = "report_template_history";
const REPORT_TEMPLATE_HISTORY_MAX_ENTRIES = 5;

export type ReportTemplateHistoryEntry = {
  historyId: string;
  switchedAt: string;
  fromTemplateId: string;
  fromTemplateLabel: string;
  snapshot: ReportDraftData;
};

export type ReportTemplateHistorySummary = {
  historyId: string;
  switchedAt: string;
  fromTemplateId: string;
  fromTemplateLabel: string;
};

export type ReportDraftData = {
  schemaVersion: 2;
  revision: number;
  templateId: string;
  templateVersionId: string;
  themeId: string;
  fontFamily: string;
  fields: Record<string, ReportFieldValue>;
  evidenceAssetIds: number[];
  reportIdentity?: ReportIdentity;
  /** When true (restored or explicitly saved draft), intentionally blank identity fields stay blank instead of being backfilled from live school settings. */
  identityLockedToSnapshot?: boolean;
  /** Optional provenance metadata recording which historical version this draft was restored from. */
  restoredFromVersionNumber?: number;
  updatedAt: string;
  fieldDefinitions: NormalizedReportDraft["fieldDefinitions"];
  migratedFromSchemaVersion?: number;
};

export type MergeReportIdentityOptions = {
  /** Preserve intentionally blank identity fields on saved/restored drafts unless refreshFromCurrentSchool is explicitly true. */
  preserveIntentionalBlanks?: boolean;
  /** Explicit opt-in to refresh empty identity fields from current school settings. */
  refreshFromCurrentSchool?: boolean;
  /** Explicit keys intentionally left blank by the user or historical snapshot. */
  explicitBlankKeys?: ReadonlyArray<keyof Omit<ReportIdentity, "version">>;
};

export type MissingRestoredAssetInfo = {
  assetId: number;
  title: string;
  kind: string;
  mimeType: string | null;
  role: string;
  caption: string | null;
  canRelink: boolean;
  reasonAr: string;
};

export type PartialEvidenceRestoreSummary = {
  originalEvidenceCount: number;
  restoredEvidenceCount: number;
  missingAssetIds: number[];
  missingAssets: MissingRestoredAssetInfo[];
  partialRestore: boolean;
  partialRestoreNoticeAr?: string;
};

export class ReportDraftValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportDraftValidationError";
  }
}

export class ReportEvidenceFreezeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportEvidenceFreezeError";
  }
}

export class ReportDraftConflictError extends Error {
  constructor(message = "Report draft changed") {
    super(message);
    this.name = "ReportDraftConflictError";
  }
}

export class ReportDraftAccessError extends Error {
  constructor(message = "Report draft access denied") {
    super(message);
    this.name = "ReportDraftAccessError";
  }
}

export class ReportDraftNotFoundError extends Error {
  constructor(message = "Report draft resource not found") {
    super(message);
    this.name = "ReportDraftNotFoundError";
  }
}

function canWriteOrganization(role: string) {
  return role === "owner" || role === "admin" || role === "member";
}

function parseMaybeJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function normalizeDraft(value: unknown): ReportDraftData {
  try {
    const parsed = parseMaybeJsonValue(value);
    const data = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
    const isFrozenV2 = data.schemaVersion === 2;
    if (isFrozenV2 && (typeof data.templateId !== "string" || typeof data.templateVersionId !== "string"
      || !data.templateVersionId.trim() || data.templateVersionId.length > 128)) {
      throw new ReportDocumentValidationError("Schema v2 requires its original template version");
    }
    // The shared normalizer validates v2 values against the supplied frozen
    // descriptors. The historical version id is required by that contract;
    // it is not compared with today's registry and is persisted unchanged.
    const normalized = normalizeReportDraft(data);
    return {
      ...normalized,
      ...(isFrozenV2 ? { templateVersionId: data.templateVersionId as string } : {}),
      ...(data.identityLockedToSnapshot === true ? { identityLockedToSnapshot: true } : {}),
      ...(Number.isInteger(data.restoredFromVersionNumber) && Number(data.restoredFromVersionNumber) > 0
        ? { restoredFromVersionNumber: Number(data.restoredFromVersionNumber) }
        : {}),
      revision: Number.isInteger(data.revision) && Number(data.revision) >= 0 ? Number(data.revision) : 0,
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : new Date(0).toISOString(),
    };
  } catch (error) {
    if (error instanceof ReportDocumentValidationError) throw new ReportDraftValidationError(error.message);
    throw error;
  }
}

async function assertWriteAccessInTransaction(tx: any, userId: number, workItemId: number) {
  const [hint] = await tx.select().from(workItems).where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt))).limit(1);
  if (!hint) return undefined;
  if (hint.ownerType === "personal") {
    if (hint.ownerUserId !== userId) return undefined;
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    if (!user) return undefined;
  } else {
    if (!hint.ownerOrganizationId) return undefined;
    const [organization] = await tx.select().from(organizations).where(eq(organizations.id, hint.ownerOrganizationId)).limit(1).for("update");
    if (!organization || organization.status !== "active") return undefined;
    const [membership] = await tx.select().from(memberships).where(and(eq(memberships.userId, userId), eq(memberships.organizationId, hint.ownerOrganizationId), eq(memberships.status, "active"))).limit(1).for("update");
    if (!membership || !canWriteOrganization(membership.role)) return undefined;
  }
  const [work] = await tx.select().from(workItems).where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt))).limit(1).for("update");
  if (!work || work.ownerType !== hint.ownerType || work.ownerUserId !== hint.ownerUserId || work.ownerOrganizationId !== hint.ownerOrganizationId) return undefined;
  if (work.assignmentId != null) {
    await assertActiveAssignmentInTx(tx, userId, {
      assignmentId: work.assignmentId,
      organizationId: work.ownerOrganizationId,
      ownerType: work.ownerType,
    });
  }
  return work;
}

async function assertReadAccess(userId: number, workItemId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [work] = await db
    .select()
    .from(workItems)
    .where(and(eq(workItems.id, workItemId), isNull(workItems.deletedAt)))
    .limit(1);
  if (!work) return undefined;

  if (work.ownerType === "personal") {
    return work.ownerUserId === userId ? work : undefined;
  }

  if (!work.ownerOrganizationId) return undefined;
  const [memberRow] = await db
    .select({ membership: memberships })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(
      eq(organizations.status, "active"),
      eq(memberships.userId, userId),
      eq(memberships.organizationId, work.ownerOrganizationId),
      eq(memberships.status, "active"),
    ))
    .limit(1);
  return memberRow?.membership ? work : undefined;
}

export function mergeEmptyReportIdentity(
  existing: ReportIdentity | undefined,
  orgIdentity: ReportIdentity | undefined,
  options: MergeReportIdentityOptions = {},
): ReportIdentity | undefined {
  if (!orgIdentity) return existing;
  if (options.preserveIntentionalBlanks && !options.refreshFromCurrentSchool) {
    return existing;
  }
  const blankKeys = new Set(options.explicitBlankKeys ?? []);
  const merged: ReportIdentity = existing
    ? { ...existing, version: REPORT_IDENTITY_VERSION }
    : { version: REPORT_IDENTITY_VERSION };
  if (!blankKeys.has("schoolName") && !merged.schoolName?.trim() && orgIdentity.schoolName?.trim()) {
    merged.schoolName = orgIdentity.schoolName.trim();
  }
  if (!blankKeys.has("reportPreparer") && !merged.reportPreparer?.trim() && orgIdentity.reportPreparer?.trim()) {
    merged.reportPreparer = orgIdentity.reportPreparer.trim();
  }
  if (!blankKeys.has("schoolPrincipal") && !merged.schoolPrincipal?.trim() && orgIdentity.schoolPrincipal?.trim()) {
    merged.schoolPrincipal = orgIdentity.schoolPrincipal.trim();
  }
  if (!blankKeys.has("ministryLogo") && merged.ministryLogo === undefined && orgIdentity.ministryLogo) {
    merged.ministryLogo = true;
  }
  if (!blankKeys.has("schoolLogoPng") && !merged.schoolLogoPng && orgIdentity.schoolLogoPng) {
    merged.schoolLogoPng = orgIdentity.schoolLogoPng;
  }
  const hasAny = Boolean(
    merged.schoolName ||
    merged.reportPreparer ||
    merged.schoolPrincipal ||
    merged.ministryLogo ||
    merged.schoolLogoPng,
  );
  return hasAny ? merged : undefined;
}

export function formatPartialEvidenceRestoreNoticeAr(
  restoredCount: number,
  originalCount: number,
  allImages: boolean,
): string | undefined {
  if (originalCount <= 0 || restoredCount >= originalCount) return undefined;
  const missingCount = originalCount - restoredCount;
  if (allImages) {
    if (originalCount === 2 && restoredCount === 1) {
      return "استُعيدت صورة من صورتين؛ توجد صورة مفصولة عن العمل أو غير متاحة حاليًا.";
    }
    if (originalCount === 2 && restoredCount === 0) {
      return "لم تُستعَد أي صورة من صورتين؛ الصورتان مفصولتان عن العمل أو غير متاحتين حاليًا.";
    }
    if (restoredCount === 0) {
      return `لم تُستعَد أي صورة من ${originalCount} صور؛ المرفقات مفصولة عن العمل أو غير متاحة حاليًا.`;
    }
    if (restoredCount === 1) {
      return `استُعيدت صورة من ${originalCount} صور؛ تعذرت استعادة ${missingCount} لعدم ارتباطها بالعمل حاليًا.`;
    }
    if (restoredCount === 2) {
      return `استُعيدت صورتان من ${originalCount} صور؛ تعذرت استعادة ${missingCount} لعدم ارتباطها بالعمل حاليًا.`;
    }
    return `استُعيدت ${restoredCount} من ${originalCount} صور؛ تعذرت استعادة ${missingCount} لعدم ارتباطها بالعمل حاليًا.`;
  }
  if (originalCount === 2 && restoredCount === 1) {
    return "استُعيد مرفق واحد من مرفقين؛ يوجد مرفق مفصول عن العمل أو غير متاح حاليًا.";
  }
  if (restoredCount === 0) {
    return `لم يُستعَد أي مرفق من ${originalCount} مرفقات؛ المرفقات مفصولة عن العمل أو غير متاحة حاليًا.`;
  }
  return `استُعيد ${restoredCount} من ${originalCount} مرفقات؛ تعذرت استعادة ${missingCount} لعدم ارتباطها بالعمل حاليًا.`;
}

export function buildPartialEvidenceRestoreSummary(input: {
  originalEvidenceIds: readonly number[];
  restoredEvidenceIds: readonly number[];
  snapshotAssets?: ReadonlyArray<Record<string, unknown>>;
  relinkableAssetIds?: ReadonlySet<number>;
}): PartialEvidenceRestoreSummary {
  const uniqueOriginal = Array.from(new Set(input.originalEvidenceIds));
  const restoredSet = new Set(input.restoredEvidenceIds);
  const missingAssetIds = uniqueOriginal.filter(id => !restoredSet.has(id));
  const snapshotAssetMap = new Map<number, Record<string, unknown>>();
  for (const item of input.snapshotAssets ?? []) {
    const id = typeof item.id === "number" ? item.id : Number(item.id);
    if (Number.isInteger(id) && id > 0) {
      snapshotAssetMap.set(id, item);
    }
  }

  const allImages =
    uniqueOriginal.length > 0 &&
    uniqueOriginal.every(id => {
      const snap = snapshotAssetMap.get(id);
      if (!snap) return false;
      const kind = typeof snap.kind === "string" ? snap.kind : "";
      const mimeType = typeof snap.mimeType === "string" ? snap.mimeType.toLowerCase() : "";
      return kind === "file" && (mimeType === "" || mimeType.startsWith("image/"));
    });

  const relinkable = input.relinkableAssetIds ?? new Set<number>();
  const missingAssets: MissingRestoredAssetInfo[] = missingAssetIds.map(assetId => {
    const snap = snapshotAssetMap.get(assetId);
    const title = typeof snap?.title === "string" && snap.title.trim() ? snap.title.trim() : `مرفق #${assetId}`;
    const kind = typeof snap?.kind === "string" ? snap.kind : "file";
    const mimeType = typeof snap?.mimeType === "string" ? snap.mimeType : null;
    const role = typeof snap?.role === "string" ? snap.role : "execution_proof";
    const caption = typeof snap?.caption === "string" && snap.caption.trim() ? snap.caption.trim() : null;
    const canRelink = relinkable.has(assetId);
    return {
      assetId,
      title,
      kind,
      mimeType,
      role,
      caption,
      canRelink,
      reasonAr: canRelink
        ? "المرفق ما يزال موجودًا ضمن أصولك المأذونة ويمكن إعادة ربطه بهذا العمل."
        : "المرفق محذوف أو لم تعد صلاحية الوصول إليه قائمة؛ يظل محفوظًا داخل النسخة التاريخية فقط.",
    };
  });

  const restoredEvidenceCount = uniqueOriginal.length - missingAssetIds.length;
  const partialRestoreNoticeAr = formatPartialEvidenceRestoreNoticeAr(
    restoredEvidenceCount,
    uniqueOriginal.length,
    allImages,
  );

  return {
    originalEvidenceCount: uniqueOriginal.length,
    restoredEvidenceCount,
    missingAssetIds,
    missingAssets,
    partialRestore: missingAssetIds.length > 0,
    ...(partialRestoreNoticeAr ? { partialRestoreNoticeAr } : {}),
  };
}

async function loadOrgReportIdentityForWork(
  dbOrTx: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select">,
  work: { ownerType: string; ownerOrganizationId: number | null },
): Promise<ReportIdentity | undefined> {
  if (work.ownerType !== "organization" || !work.ownerOrganizationId) return undefined;
  const [org] = await dbOrTx
    .select({ name: organizations.name, settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, work.ownerOrganizationId))
    .limit(1);
  if (!org) return undefined;
  const parsedSettings = parseMaybeJsonValue(org.settings);
  const rawIdentity = (parsedSettings as Record<string, unknown> | null | undefined)?.reportIdentity;
  if (!rawIdentity || typeof rawIdentity !== "object" || Array.isArray(rawIdentity)) {
    return undefined;
  }
  return sanitizeModuleReportIdentity(rawIdentity, org.name).reportIdentity;
}

export async function getReportDraftForUser(userId: number, workItemId: number) {
  const work = await assertReadAccess(userId, workItemId);
  if (!work) return undefined;
  if (work.type !== "report") throw new ReportDraftAccessError("Only report work supports a report draft");

  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [block] = await db
    .select()
    .from(contentBlocks)
    .where(and(eq(contentBlocks.workItemId, workItemId), eq(contentBlocks.blockType, REPORT_DOCUMENT_BLOCK)))
    .orderBy(asc(contentBlocks.id))
    .limit(1);

  let draft = block ? normalizeDraft(block.data) : normalizeDraft(undefined);
  // A56: Only backfill live school identity on brand-new unsaved drafts (!block && revision === 0).
  // Saved or restored drafts preserve intentionally blank fields (schoolPrincipal, schoolLogoPng, etc.)
  // until the user explicitly chooses to refresh from current school settings.
  const preserveIntentionalBlanks = Boolean(
    block || draft.identityLockedToSnapshot || draft.revision > 0,
  );
  if (work.ownerType === "organization" && work.ownerOrganizationId && !preserveIntentionalBlanks) {
    const orgIdentity = await loadOrgReportIdentityForWork(db, work);
    if (orgIdentity) {
      const mergedIdentity = mergeEmptyReportIdentity(draft.reportIdentity, orgIdentity, {
        preserveIntentionalBlanks: false,
      });
      if (mergedIdentity) {
        draft = { ...draft, reportIdentity: mergedIdentity };
      }
    }
  }

  return {
    work: {
      id: work.id,
      title: work.title,
      status: work.status,
      ownerType: work.ownerType,
      ownerOrganizationId: work.ownerOrganizationId,
      currentVersionNumber: work.currentVersionNumber,
    },
    draft,
    blockId: block?.id ?? null,
  };
}

function sanitizeDraftIdentityLogo(draft: ReportDraftData): ReportDraftData {
  const logo = draft.reportIdentity?.schoolLogoPng;
  if (!logo) return draft;
  try {
    const sanitized = sanitizeReportSchoolLogo(logo).bytes.toString("base64");
    return {
      ...draft,
      reportIdentity: { ...draft.reportIdentity!, schoolLogoPng: sanitized },
    };
  } catch {
    throw new ReportDraftValidationError("تعذّر حفظ شعار المدرسة. اختر صورة PNG صالحة ضمن الحجم المسموح.");
  }
}

export async function saveReportDraftForUser(userId: number, input: {
  workItemId: number;
  expectedRevision: number;
  schemaVersion?: number;
  templateId: string;
  templateVersionId?: string;
  themeId: string;
  fontFamily: string;
  fields: Record<string, ReportFieldValue>;
  reportIdentity?: ReportIdentity;
  evidenceAssetIds: number[];
  fieldDefinitions?: unknown;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const work = await assertWriteAccessInTransaction(tx, userId, input.workItemId);
    if (!work) throw new ReportDraftAccessError();
    if (work.type !== "report") throw new ReportDraftAccessError("Only report work supports a report draft");
    if (work.status === "archived") throw new ReportDraftConflictError("Archived work cannot be edited");

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_DOCUMENT_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1).for("update");
    const current = block ? normalizeDraft(block.data) : normalizeDraft(undefined);
    if (current.revision !== input.expectedRevision) throw new ReportDraftConflictError();

    if (current.schemaVersion === 2 && input.schemaVersion !== 2) {
      throw new ReportDraftValidationError("لا يمكن حفظ مسودة schema v2 بعقد v1؛ أعد تحميل العقد المجمد قبل الحفظ");
    }
    if (block && input.schemaVersion === 2 && current.schemaVersion === 2 && input.templateId !== current.templateId) {
      throw new ReportDraftValidationError("لا يمكن تغيير قالب schema مختلف دون تعيين حقول صريح؛ لم تتغير المسودة");
    }

    const linkedAssetRows = input.evidenceAssetIds.length > 0
      ? await tx
        .select({ assetId: workAssetLinks.assetId })
        .from(workAssetLinks)
        .innerJoin(assets, eq(workAssetLinks.assetId, assets.id))
        .where(and(eq(workAssetLinks.workItemId, input.workItemId), isNull(assets.deletedAt))).for("update")
      : [];
    const linkedAssetIds = new Set(linkedAssetRows.map((row: { assetId: number }) => row.assetId));
    const evidenceAssetIds = Array.from(new Set(input.evidenceAssetIds)).filter(id => linkedAssetIds.has(id));

    let normalized: ReportDraftData;
    try {
      normalized = sanitizeDraftIdentityLogo(
        normalizeDraft({ ...input, revision: current.revision + 1, updatedAt: new Date().toISOString() }),
      );
    } catch (error) {
      if (error instanceof ReportDocumentValidationError) throw new ReportDraftValidationError(error.message);
      throw error;
    }
    const draft: ReportDraftData = {
      ...normalized,
      identityLockedToSnapshot: true,
      revision: current.revision + 1,
      evidenceAssetIds,
      updatedAt: new Date().toISOString(),
    };

    if (block) {
      await tx
        .update(contentBlocks)
        .set({ data: draft, updatedAt: new Date() })
        .where(and(eq(contentBlocks.id, block.id), eq(contentBlocks.workItemId, input.workItemId)));
    } else {
      await tx.insert(contentBlocks).values({
        workItemId: input.workItemId,
        blockType: REPORT_DOCUMENT_BLOCK,
        sortOrder: 0,
        data: draft,
      });
    }
    await tx.update(workItems).set({ updatedAt: new Date() }).where(eq(workItems.id, input.workItemId));
    return draft;
  });
}

type PreparedEvidence = {
  assetId: number;
  intentId: string;
  intentRevision: number;
  version: string;
  sha256: string;
  bytes: number;
  mimeType: string;
  preview: { mimeType: "image/png"; dataBase64: string; width: number; height: number };
};

/** Provider I/O and image sanitization deliberately happen before the version
 * transaction. The result is only a proposal; the short transaction below
 * rechecks every identity and scope before writing an immutable snapshot. */
async function prepareEvidenceOutsideTransaction(userId: number, workItemId: number, selectedIds: Set<number>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const readable = await assertReadAccess(userId, workItemId);
  if (!readable || readable.type !== "report") throw new ReportDraftAccessError();
  const linkedAssets = await db
    .select({
      id: assets.id,
      title: assets.title,
      kind: assets.kind,
      mimeType: assets.mimeType,
      fileSize: assets.fileSize,
      metadata: assets.metadata,
      role: workAssetLinks.role,
      caption: workAssetLinks.caption,
      ownerType: assets.ownerType,
      ownerUserId: assets.ownerUserId,
      ownerOrganizationId: assets.ownerOrganizationId,
    })
    .from(workAssetLinks)
    .innerJoin(assets, eq(workAssetLinks.assetId, assets.id))
    .where(and(eq(workAssetLinks.workItemId, workItemId), isNull(assets.deletedAt)));
  const candidates = linkedAssets.filter(asset => selectedIds.has(asset.id)
    && asset.kind === "file" && asset.mimeType?.toLowerCase().startsWith("image/"));
  const prepared = new Map<number, PreparedEvidence>();
  if (!candidates.length) return { linkedAssets, prepared };
  const storage = await getConfiguredPrivateStorage();
  for (const asset of candidates) {
    try {
      const before = await getReadyUploadAssetForUser(userId, asset.id);
      if (!before) throw new ReportEvidenceFreezeError("تعذر تثبيت صورة الشاهد: الأصل ليس جاهزًا أو لم تعد صلاحية الوصول إليه قائمة");
      const ready = await downloadReadyAssetForUser(userId, asset.id, storage);
      if (!ready || !/^image\/(?:png|jpeg)$/i.test(ready.mimeType)) throw new ReportEvidenceFreezeError("تعذر تثبيت صورة الشاهد: الأصل غير جاهز أو نوعه غير مدعوم");
      const after = await getReadyUploadAssetForUser(userId, asset.id);
      if (!after || after.intentId !== before.intentId || after.version !== before.version || after.sha256 !== before.sha256
        || after.bytes !== before.bytes || ready.mimeType !== after.mimeType || ready.bytes.length !== after.bytes) {
        throw new ReportEvidenceFreezeError("تعذر تثبيت صورة الشاهد: تغيرت هوية الأصل أثناء القراءة");
      }
      const [intent] = await db.select({ revision: uploadIntents.revision }).from(uploadIntents).where(eq(uploadIntents.id, after.intentId)).limit(1);
      if (!intent) throw new ReportEvidenceFreezeError("تعذر تثبيت صورة الشاهد: سجل الرفع غير موجود");
      const preview = sanitizeEvidenceImage(ready.bytes, ready.mimeType);
      prepared.set(asset.id, {
        assetId: asset.id,
        intentId: after.intentId,
        intentRevision: intent.revision,
        version: after.version,
        sha256: after.sha256,
        bytes: after.bytes,
        mimeType: ready.mimeType,
        preview: { mimeType: "image/png", dataBase64: preview.bytes.toString("base64"), width: preview.width, height: preview.height },
      });
    } catch (error) {
      if (error instanceof ReportEvidenceFreezeError) throw error;
      throw new ReportEvidenceFreezeError("تعذر تثبيت صورة الشاهد بعد الفحص؛ لم تُنشأ النسخة");
    }
  }
  return { linkedAssets, prepared };
}

export async function createReportDraftVersionForUser(userId: number, input: {
  workItemId: number;
  expectedRevision: number;
  reason?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // This read is only preparation, never authorization proof. The transaction
  // below locks the work/draft/links and repeats all security checks.
  const [hint] = await db.select().from(contentBlocks)
    .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_DOCUMENT_BLOCK)))
    .orderBy(asc(contentBlocks.id)).limit(1);
  let preparedDraft: ReportDraftData;
  if (hint) {
    preparedDraft = sanitizeDraftIdentityLogo(normalizeDraft(hint.data));
    if (preparedDraft.revision !== input.expectedRevision) throw new ReportDraftConflictError();
  } else {
    if (input.expectedRevision !== 0 && input.expectedRevision !== 1) {
      throw new ReportDraftConflictError("Save the report before creating a version");
    }
    const readable = await assertReadAccess(userId, input.workItemId);
    if (!readable) throw new ReportDraftAccessError();
    if (readable.type !== "report") throw new ReportDraftAccessError("Only report work supports a report draft");
    preparedDraft = normalizeDraft(undefined);
  }
  const preparedEvidence = await prepareEvidenceOutsideTransaction(userId, input.workItemId, new Set(preparedDraft.evidenceAssetIds));

  return db.transaction(async tx => {
    const work = await assertWriteAccessInTransaction(tx, userId, input.workItemId);
    if (!work) throw new ReportDraftAccessError();
    if (work.type !== "report") throw new ReportDraftAccessError("Only report work supports a report draft");
    if (work.status === "archived") throw new ReportDraftConflictError("Archived work cannot be versioned");

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_DOCUMENT_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1).for("update");
    let draft: ReportDraftData;
    if (!block) {
      if (input.expectedRevision !== 0 && input.expectedRevision !== 1) {
        throw new ReportDraftConflictError("Save the report before creating a version");
      }
      draft = normalizeDraft({ revision: 1, updatedAt: new Date().toISOString() });
      if (work.ownerType === "organization" && work.ownerOrganizationId) {
        const orgIdentity = await loadOrgReportIdentityForWork(tx, work);
        if (orgIdentity) {
          const mergedIdentity = mergeEmptyReportIdentity(draft.reportIdentity, orgIdentity);
          if (mergedIdentity) {
            draft = sanitizeDraftIdentityLogo({ ...draft, reportIdentity: mergedIdentity });
          }
        }
      }
      await tx.insert(contentBlocks).values({
        workItemId: input.workItemId,
        blockType: REPORT_DOCUMENT_BLOCK,
        sortOrder: 0,
        data: draft,
      });
    } else {
      draft = sanitizeDraftIdentityLogo(normalizeDraft(block.data));
      if (draft.revision !== input.expectedRevision) throw new ReportDraftConflictError();
      // A56: Do NOT silently backfill live school director/logo into an existing saved or restored draft.
      const preserveIntentionalBlanks = Boolean(
        draft.identityLockedToSnapshot || draft.revision > 0 || draft.restoredFromVersionNumber,
      );
      if (work.ownerType === "organization" && work.ownerOrganizationId && !preserveIntentionalBlanks) {
        const orgIdentity = await loadOrgReportIdentityForWork(tx, work);
        if (orgIdentity) {
          const mergedIdentity = mergeEmptyReportIdentity(draft.reportIdentity, orgIdentity, {
            preserveIntentionalBlanks: false,
          });
          if (mergedIdentity) {
            draft = sanitizeDraftIdentityLogo({ ...draft, reportIdentity: mergedIdentity });
          }
        }
      }
    }

    const linkedAssets = await tx
      .select({
        id: assets.id,
        title: assets.title,
        kind: assets.kind,
        mimeType: assets.mimeType,
        fileSize: assets.fileSize,
        metadata: assets.metadata,
        role: workAssetLinks.role,
        caption: workAssetLinks.caption,
        observedAt: workAssetLinks.observedAt,
        verificationStatus: workAssetLinks.verificationStatus,
        verifiedByUserId: workAssetLinks.verifiedByUserId,
        verifiedAt: workAssetLinks.verifiedAt,
        verificationNote: workAssetLinks.verificationNote,
        ownerType: assets.ownerType,
        ownerUserId: assets.ownerUserId,
        ownerOrganizationId: assets.ownerOrganizationId,
        intentId: uploadIntents.id,
        intentRevision: uploadIntents.revision,
        intentState: uploadIntents.state,
        intentAssetId: uploadIntents.assetId,
        intentVersion: uploadIntents.objectVersion,
        intentSha256: uploadIntents.sha256,
        intentBytes: uploadIntents.expectedBytes,
        intentMimeType: uploadIntents.detectedMimeType,
        intentScopeKey: uploadIntents.scopeKey,
        intentTombstonedAt: uploadIntents.tombstonedAt,
      })
      .from(workAssetLinks)
      .innerJoin(assets, eq(workAssetLinks.assetId, assets.id))
      .leftJoin(uploadIntents, eq(uploadIntents.assetId, assets.id))
      .where(and(eq(workAssetLinks.workItemId, input.workItemId), isNull(assets.deletedAt))).for("update");

    const verifierIds = Array.from(
      new Set(
        linkedAssets
          .map((a: { verifiedByUserId: number | null }) => a.verifiedByUserId)
          .filter((id: number | null): id is number => typeof id === "number" && id > 0),
      ),
    );
    const verifierRows = verifierIds.length > 0
      ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, verifierIds))
      : [];
    const verifierNameById = new Map(verifierRows.map(u => [u.id, u.name]));

    const selectedIds = new Set(draft.evidenceAssetIds);
    if ((block && draft.revision !== input.expectedRevision)
      || JSON.stringify(draft.evidenceAssetIds) !== JSON.stringify(preparedDraft.evidenceAssetIds)) {
      throw new ReportDraftConflictError("تغيرت المسودة أو الشواهد أثناء تجهيز النسخة؛ أعد المحاولة");
    }
    const orderRank = new Map(draft.evidenceAssetIds.map((id, idx) => [id, idx]));
    const orderedLinkedAssets = [...linkedAssets].sort((a, b) => {
      const rankA = orderRank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rankB = orderRank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return rankA !== rankB ? rankA - rankB : a.id - b.id;
    });
    const frozenAssets = [] as Array<Record<string, unknown>>;
    for (const asset of orderedLinkedAssets) {
      const sameScope =
        asset.ownerType === work.ownerType &&
        asset.ownerUserId === work.ownerUserId &&
        asset.ownerOrganizationId === work.ownerOrganizationId;
      const shareGrant =
        !sameScope &&
        work.ownerType === "personal" &&
        work.ownerUserId === userId &&
        asset.ownerType === "organization"
          ? await hasActiveShareGrantForAsset(tx, userId, asset.id, "personal_performance_reuse")
          : undefined;
      if (selectedIds.has(asset.id) && !sameScope && !shareGrant) {
        throw new ReportEvidenceFreezeError("تغير نطاق شاهد التقرير أثناء تجهيز النسخة؛ لم تُنشأ النسخة");
      }

      // Never carry owner, intent, storage or raw metadata columns into the
      // immutable report snapshot. They are only recheck inputs for this tx.
      const base: Record<string, unknown> = {
        id: asset.id,
        title: shareGrant ? resolveRedactedShareGrantTitle(shareGrant.sanitizedTitle, "شاهد مدرسي مأذون") : asset.title,
        kind: asset.kind,
        mimeType: asset.mimeType,
        role: normalizeWorkAssetRole(asset.role),
        caption: asset.caption,
        observedAt: asset.observedAt ? asset.observedAt.toISOString() : null,
        scanStatus: deriveAssetScanStatus(asset.kind, asset.intentState, asset.intentTombstonedAt),
        verificationStatus: (asset.verificationStatus ?? "pending_review") as AssetVerificationStatus,
        verifiedByUserId: asset.verifiedByUserId ?? null,
        verifiedByName: asset.verifiedByUserId ? (verifierNameById.get(asset.verifiedByUserId) ?? null) : null,
        verifiedAt: asset.verifiedAt ? asset.verifiedAt.toISOString() : null,
        verificationNote: asset.verificationNote ?? null,
        ...(shareGrant ? { viaShareGrantId: shareGrant.id, piiStripped: true } : {}),
      };
      const prepared = preparedEvidence.prepared.get(asset.id);
      if (!selectedIds.has(asset.id) || asset.kind !== "file" || !asset.mimeType?.toLowerCase().startsWith("image/")) {
        frozenAssets.push(base);
        continue;
      }
      const expectedIntentScope =
        asset.ownerType === "personal"
          ? `personal:${asset.ownerUserId}`
          : `organization:${asset.ownerOrganizationId}`;
      if (!prepared || (!sameScope && !shareGrant)
        || asset.intentId !== prepared.intentId || asset.intentRevision !== prepared.intentRevision
        || asset.intentState !== "ready" || asset.intentAssetId !== asset.id || asset.intentTombstonedAt
        || asset.intentVersion !== prepared.version || asset.intentSha256 !== prepared.sha256
        || asset.intentBytes !== prepared.bytes || asset.intentMimeType !== prepared.mimeType
        || asset.intentScopeKey !== expectedIntentScope) {
        throw new ReportEvidenceFreezeError("تغيرت صلاحية أو هوية شاهد الصورة أثناء تجهيز النسخة؛ لم تُنشأ النسخة");
      }
      frozenAssets.push({ ...base, frozen: {
        referenceVersion: prepared.version,
        digest: prepared.sha256,
        bytes: prepared.bytes,
        contentType: prepared.mimeType,
        sourceAssetId: asset.id,
        sourceUploadIntentId: prepared.intentId,
        preview: prepared.preview,
      } });
    }

    let assignmentSnapshot: Record<string, unknown> | undefined;
    if (work.assignmentId != null) {
      const [assignmentRow] = await tx
        .select()
        .from(workAssignments)
        .where(eq(workAssignments.id, work.assignmentId))
        .limit(1);
      if (assignmentRow) {
        assignmentSnapshot = {
          id: assignmentRow.id,
          rolePackId: assignmentRow.rolePackId,
          title: assignmentRow.title,
          decisionRef: assignmentRow.decisionRef,
          assigneeUserId: assignmentRow.assigneeUserId,
        };
      }
    }

    const nextVersion = work.currentVersionNumber + 1;
    // Keep older review decisions intact while the new version awaits review.
    await tx.update(workItems).set({ currentVersionNumber: nextVersion, status: "draft" }).where(eq(workItems.id, input.workItemId));
    const snapshot = {
      schemaVersion: 2,
      kind: "report",
      template: {
        templateId: draft.templateId,
        templateVersionId: draft.templateVersionId,
        schemaVersion: draft.schemaVersion,
        fieldDefinitions: draft.fieldDefinitions,
      },
      work: {
        id: work.id,
        title: work.title,
        ownerType: work.ownerType,
        ownerUserId: work.ownerUserId,
        ownerOrganizationId: work.ownerOrganizationId,
        ...(assignmentSnapshot ? { assignment: assignmentSnapshot } : {}),
      },
      academicContext: work.academicContext,
      reportDraft: draft,
      assets: frozenAssets,
      capturedAt: new Date().toISOString(),
    };
    const inserted = await tx.insert(workVersions).values({
      workItemId: input.workItemId,
      versionNumber: nextVersion,
      createdByUserId: userId,
      reason: input.reason ?? null,
      snapshot,
    });

    const versionId = Number(inserted[0].insertId);
    return {
      id: versionId,
      versionNumber: nextVersion,
      reportRevision: draft.revision,
      version: {
        id: versionId,
        versionNumber: nextVersion,
        reportRevision: draft.revision,
        snapshot,
      },
    };
  });
}

function parseTemplateHistoryEntries(value: unknown): ReportTemplateHistoryEntry[] {
  const parsed = parseMaybeJsonValue(value);
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).entries)
      ? (parsed as Record<string, unknown>).entries as unknown[]
      : [];
  const entries: ReportTemplateHistoryEntry[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (
      typeof record.historyId === "string"
      && typeof record.switchedAt === "string"
      && typeof record.fromTemplateId === "string"
      && typeof record.fromTemplateLabel === "string"
      && record.snapshot
      && typeof record.snapshot === "object"
    ) {
      entries.push({
        historyId: record.historyId,
        switchedAt: record.switchedAt,
        fromTemplateId: record.fromTemplateId,
        fromTemplateLabel: record.fromTemplateLabel,
        snapshot: record.snapshot as ReportDraftData,
      });
    }
  }
  return entries.slice(0, REPORT_TEMPLATE_HISTORY_MAX_ENTRIES);
}

function assertStoredDraftIsV2(block: { data: unknown } | undefined): ReportDraftData {
  const parsed = block ? parseMaybeJsonValue(block.data) : undefined;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || (parsed as Record<string, unknown>).schemaVersion !== 2) {
    throw new ReportDraftValidationError("تبديل القالب غير التدميري متاح لمسودات إصدار المخطط 2 فقط؛ احفظ المسودة أولًا");
  }
  return normalizeDraft(parsed);
}

export async function previewReportTemplateSwitchForUser(
  userId: number,
  input: { workItemId: number; targetTemplateId: string },
): Promise<TemplateSwitchPreview> {
  const work = await assertReadAccess(userId, input.workItemId);
  if (!work) throw new ReportDraftAccessError("لا تملك صلاحية الوصول إلى هذا التقرير");
  if (work.type !== "report") throw new ReportDraftAccessError("تبديل القوالب متاح لأعمال التقارير فقط");

  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [block] = await db
    .select()
    .from(contentBlocks)
    .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_DOCUMENT_BLOCK)))
    .orderBy(asc(contentBlocks.id))
    .limit(1);

  const current = assertStoredDraftIsV2(block);
  try {
    return previewTemplateSwitch(current, input.targetTemplateId);
  } catch (error) {
    if (error instanceof ReportDocumentValidationError) throw new ReportDraftValidationError(error.message);
    throw error;
  }
}

export async function switchReportTemplateForUser(
  userId: number,
  input: {
    workItemId: number;
    expectedRevision: number;
    targetTemplateId: string;
    unmappedStrategy: "append_to_summary" | "discard";
  },
): Promise<{ revision: number; updatedAt: string; historyId: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const work = await assertWriteAccessInTransaction(tx, userId, input.workItemId);
    if (!work) throw new ReportDraftAccessError("لا تملك صلاحية تعديل هذا التقرير");
    if (work.type !== "report") throw new ReportDraftAccessError("تبديل القوالب متاح لأعمال التقارير فقط");
    if (work.status === "archived") throw new ReportDraftConflictError("لا يمكن تعديل عمل مؤرشف");

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_DOCUMENT_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    const current = assertStoredDraftIsV2(block);
    if (current.revision !== input.expectedRevision) throw new ReportDraftConflictError();

    let switched: NormalizedReportDraft;
    try {
      switched = applyTemplateSwitch(current, input.targetTemplateId, input.unmappedStrategy);
    } catch (error) {
      if (error instanceof ReportDocumentValidationError) throw new ReportDraftValidationError(error.message);
      throw error;
    }

    const [historyBlock] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_TEMPLATE_HISTORY_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    const existingHistory = historyBlock ? parseTemplateHistoryEntries(historyBlock.data) : [];
    const historyId = randomBytes(12).toString("hex");
    const switchedAt = new Date().toISOString();
    const fromTemplateLabel = REPORT_TEMPLATE_DEFINITIONS[current.templateId]?.label ?? current.templateId;
    const nextHistory: ReportTemplateHistoryEntry[] = [
      {
        historyId,
        switchedAt,
        fromTemplateId: current.templateId,
        fromTemplateLabel,
        snapshot: current,
      },
      ...existingHistory,
    ].slice(0, REPORT_TEMPLATE_HISTORY_MAX_ENTRIES);

    if (historyBlock) {
      await tx
        .update(contentBlocks)
        .set({ data: { entries: nextHistory }, updatedAt: new Date() })
        .where(and(eq(contentBlocks.id, historyBlock.id), eq(contentBlocks.workItemId, input.workItemId)));
    } else {
      await tx.insert(contentBlocks).values({
        workItemId: input.workItemId,
        blockType: REPORT_TEMPLATE_HISTORY_BLOCK,
        sortOrder: 1,
        data: { entries: nextHistory },
      });
    }

    const nextDraft: ReportDraftData = sanitizeDraftIdentityLogo({
      ...switched,
      identityLockedToSnapshot: true,
      revision: current.revision + 1,
      updatedAt: switchedAt,
    });

    await tx
      .update(contentBlocks)
      .set({ data: nextDraft, updatedAt: new Date() })
      .where(and(eq(contentBlocks.id, block!.id), eq(contentBlocks.workItemId, input.workItemId)));
    await tx.update(workItems).set({ updatedAt: new Date() }).where(eq(workItems.id, input.workItemId));

    return {
      revision: nextDraft.revision,
      updatedAt: nextDraft.updatedAt,
      historyId,
    };
  });
}

export async function rollbackReportTemplateForUser(
  userId: number,
  input: {
    workItemId: number;
    expectedRevision: number;
    historyId: string;
  },
): Promise<{ revision: number; updatedAt: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const work = await assertWriteAccessInTransaction(tx, userId, input.workItemId);
    if (!work) throw new ReportDraftAccessError("لا تملك صلاحية تعديل هذا التقرير");
    if (work.type !== "report") throw new ReportDraftAccessError("تبديل القوالب متاح لأعمال التقارير فقط");
    if (work.status === "archived") throw new ReportDraftConflictError("لا يمكن تعديل عمل مؤرشف");

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_DOCUMENT_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    const current = assertStoredDraftIsV2(block);
    if (current.revision !== input.expectedRevision) throw new ReportDraftConflictError();

    const [historyBlock] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_TEMPLATE_HISTORY_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    const entries = historyBlock ? parseTemplateHistoryEntries(historyBlock.data) : [];
    const targetEntry = entries.find(entry => entry.historyId === input.historyId);
    if (!targetEntry) {
      throw new ReportDraftNotFoundError("سجل القالب المطلوب غير موجود أو تمت إزالته");
    }

    const restoredBase = normalizeDraft(targetEntry.snapshot);
    const linkedAssetRows = restoredBase.evidenceAssetIds.length > 0
      ? await tx
        .select({ assetId: workAssetLinks.assetId })
        .from(workAssetLinks)
        .innerJoin(assets, eq(workAssetLinks.assetId, assets.id))
        .where(and(eq(workAssetLinks.workItemId, input.workItemId), isNull(assets.deletedAt)))
      : [];
    const linkedIds = new Set(linkedAssetRows.map((row: { assetId: number }) => row.assetId));
    const safeEvidenceIds = restoredBase.evidenceAssetIds.filter(id => linkedIds.has(id));
    const updatedAt = new Date().toISOString();
    const restoredDraft: ReportDraftData = sanitizeDraftIdentityLogo({
      ...restoredBase,
      evidenceAssetIds: safeEvidenceIds,
      identityLockedToSnapshot: true,
      revision: current.revision + 1,
      updatedAt,
    });

    await tx
      .update(contentBlocks)
      .set({ data: restoredDraft, updatedAt: new Date() })
      .where(and(eq(contentBlocks.id, block!.id), eq(contentBlocks.workItemId, input.workItemId)));
    await tx.update(workItems).set({ updatedAt: new Date() }).where(eq(workItems.id, input.workItemId));

    return {
      revision: restoredDraft.revision,
      updatedAt: restoredDraft.updatedAt,
    };
  });
}

export async function listReportTemplateHistoryForUser(
  userId: number,
  workItemId: number,
): Promise<ReportTemplateHistorySummary[]> {
  const work = await assertReadAccess(userId, workItemId);
  if (!work) throw new ReportDraftAccessError("لا تملك صلاحية الوصول إلى هذا التقرير");
  if (work.type !== "report") throw new ReportDraftAccessError("سجل القوالب متاح لأعمال التقارير فقط");

  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const [historyBlock] = await db
    .select()
    .from(contentBlocks)
    .where(and(eq(contentBlocks.workItemId, workItemId), eq(contentBlocks.blockType, REPORT_TEMPLATE_HISTORY_BLOCK)))
    .orderBy(asc(contentBlocks.id))
    .limit(1);

  if (!historyBlock) return [];
  return parseTemplateHistoryEntries(historyBlock.data).map(({ historyId, switchedAt, fromTemplateId, fromTemplateLabel }) => ({
    historyId,
    switchedAt,
    fromTemplateId,
    fromTemplateLabel,
  }));
}

export async function restoreReportVersionAsDraftForUser(
  userId: number,
  input: {
    workItemId: number;
    expectedRevision: number;
    versionId: number;
  },
): Promise<
  {
    revision: number;
    updatedAt: string;
    restoredFromVersionNumber: number;
    identityPreserved: true;
  } & PartialEvidenceRestoreSummary
> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const work = await assertWriteAccessInTransaction(tx, userId, input.workItemId);
    if (!work) throw new ReportDraftAccessError("لا تملك صلاحية تعديل هذا التقرير");
    if (work.type !== "report") throw new ReportDraftAccessError("استعادة النسخ متاحة لأعمال التقارير فقط");
    if (work.status === "archived") throw new ReportDraftConflictError("لا يمكن تعديل عمل مؤرشف");

    const [block] = await tx
      .select()
      .from(contentBlocks)
      .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_DOCUMENT_BLOCK)))
      .orderBy(asc(contentBlocks.id))
      .limit(1)
      .for("update");

    const current = block ? normalizeDraft(block.data) : normalizeDraft(undefined);
    if (current.revision !== input.expectedRevision) throw new ReportDraftConflictError();

    const [versionRow] = await tx
      .select()
      .from(workVersions)
      .where(and(eq(workVersions.id, input.versionId), eq(workVersions.workItemId, input.workItemId)))
      .limit(1);
    if (!versionRow) {
      throw new ReportDraftNotFoundError("النسخة المطلوبة غير موجودة لهذا العمل");
    }

    const parsedSnapshot = parseMaybeJsonValue(versionRow.snapshot);
    const snapshot = parsedSnapshot && typeof parsedSnapshot === "object" && !Array.isArray(parsedSnapshot)
      ? parsedSnapshot as Record<string, unknown>
      : undefined;
    if (!snapshot?.reportDraft) {
      throw new ReportDraftValidationError("النسخة المحددة لا تحتوي على مسودة تقرير قابلة للاستعادة");
    }

    const restoredBase = normalizeDraft(snapshot.reportDraft);
    const linkedAssetRows = restoredBase.evidenceAssetIds.length > 0
      ? await tx
        .select({ assetId: workAssetLinks.assetId })
        .from(workAssetLinks)
        .innerJoin(assets, eq(workAssetLinks.assetId, assets.id))
        .where(and(eq(workAssetLinks.workItemId, input.workItemId), isNull(assets.deletedAt)))
      : [];
    const linkedIds = new Set(linkedAssetRows.map((row: { assetId: number }) => row.assetId));
    const safeEvidenceIds = restoredBase.evidenceAssetIds.filter(id => linkedIds.has(id));
    const missingCandidateIds = restoredBase.evidenceAssetIds.filter(id => !linkedIds.has(id));

    // A58: Check which missing assets still exist and are permitted to be re-linked by this user & scope.
    const relinkableAssetIds = new Set<number>();
    if (missingCandidateIds.length > 0) {
      const existingAssets = await tx
        .select({
          id: assets.id,
          ownerType: assets.ownerType,
          ownerUserId: assets.ownerUserId,
          ownerOrganizationId: assets.ownerOrganizationId,
        })
        .from(assets)
        .where(and(inArray(assets.id, missingCandidateIds), isNull(assets.deletedAt)));
      for (const candidate of existingAssets) {
        const sameScope =
          candidate.ownerType === work.ownerType &&
          candidate.ownerUserId === work.ownerUserId &&
          candidate.ownerOrganizationId === work.ownerOrganizationId;
        if (sameScope) {
          relinkableAssetIds.add(candidate.id);
          continue;
        }
        if (
          work.ownerType === "personal" &&
          work.ownerUserId === userId &&
          candidate.ownerType === "organization"
        ) {
          const shareGrant = await hasActiveShareGrantForAsset(tx, userId, candidate.id, "personal_performance_reuse");
          if (shareGrant) {
            relinkableAssetIds.add(candidate.id);
          }
        }
      }
    }

    const snapshotAssets = Array.isArray(snapshot.assets)
      ? (snapshot.assets.filter(item => item && typeof item === "object") as Array<Record<string, unknown>>)
      : [];
    const partialSummary = buildPartialEvidenceRestoreSummary({
      originalEvidenceIds: restoredBase.evidenceAssetIds,
      restoredEvidenceIds: safeEvidenceIds,
      snapshotAssets,
      relinkableAssetIds,
    });

    // Save current head into template history so the restore itself is undoable
    if (block) {
      const [historyBlock] = await tx
        .select()
        .from(contentBlocks)
        .where(and(eq(contentBlocks.workItemId, input.workItemId), eq(contentBlocks.blockType, REPORT_TEMPLATE_HISTORY_BLOCK)))
        .orderBy(asc(contentBlocks.id))
        .limit(1)
        .for("update");
      const existingHistory = historyBlock ? parseTemplateHistoryEntries(historyBlock.data) : [];
      const historyId = randomBytes(12).toString("hex");
      const switchedAt = new Date().toISOString();
      const fromTemplateLabel = REPORT_TEMPLATE_DEFINITIONS[current.templateId]?.label ?? current.templateId;
      const nextHistory: ReportTemplateHistoryEntry[] = [
        { historyId, switchedAt, fromTemplateId: current.templateId, fromTemplateLabel, snapshot: current },
        ...existingHistory,
      ].slice(0, REPORT_TEMPLATE_HISTORY_MAX_ENTRIES);

      if (historyBlock) {
        await tx
          .update(contentBlocks)
          .set({ data: { entries: nextHistory }, updatedAt: new Date() })
          .where(and(eq(contentBlocks.id, historyBlock.id), eq(contentBlocks.workItemId, input.workItemId)));
      } else {
        await tx.insert(contentBlocks).values({
          workItemId: input.workItemId,
          blockType: REPORT_TEMPLATE_HISTORY_BLOCK,
          sortOrder: 1,
          data: { entries: nextHistory },
        });
      }
    }

    const updatedAt = new Date().toISOString();
    // A56: Preserve restored historical identity (including intentionally blank principal/logo & existing schoolLogoPng)
    // and lock against silent live-school backfill.
    const restoredDraft: ReportDraftData = sanitizeDraftIdentityLogo({
      ...restoredBase,
      evidenceAssetIds: safeEvidenceIds,
      identityLockedToSnapshot: true,
      restoredFromVersionNumber: versionRow.versionNumber,
      revision: current.revision + 1,
      updatedAt,
    });

    if (block) {
      await tx
        .update(contentBlocks)
        .set({ data: restoredDraft, updatedAt: new Date() })
        .where(and(eq(contentBlocks.id, block.id), eq(contentBlocks.workItemId, input.workItemId)));
    } else {
      await tx.insert(contentBlocks).values({
        workItemId: input.workItemId,
        blockType: REPORT_DOCUMENT_BLOCK,
        sortOrder: 0,
        data: restoredDraft,
      });
    }
    await tx.update(workItems).set({ updatedAt: new Date() }).where(eq(workItems.id, input.workItemId));

    return {
      revision: restoredDraft.revision,
      updatedAt: restoredDraft.updatedAt,
      restoredFromVersionNumber: versionRow.versionNumber,
      identityPreserved: true,
      ...partialSummary,
    };
  });
}

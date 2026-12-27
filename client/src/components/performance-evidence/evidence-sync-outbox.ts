/**
 * Slice P2 — Honest Recoverable Sync Outbox (A08) & Full Diff Sync for Edit / Move / Unlink (A09).
 * Never reports cloud success before server acknowledgment; retries ONLY failed items without duplicates.
 */
import {
  resolveOfficialCriterionById,
  type CriterionDataLike,
  type CriterionLike,
  type EvidenceLifecycleStatus,
  type ExtendedEvidenceItem,
} from "./evidence-lifecycle";
import { safeExternalHttpUrl } from "@/lib/safe-url";
import {
  computeStableContentHash,
  getEvidenceArtifactFingerprint,
  isFilenameOnlyText,
  isSupportingOrUnappliedEvidence,
  validateEvidenceDate,
} from "@shared/performance-evidence-coverage";

export interface SyncedEvidenceSnapshot {
  localId: string;
  serverAssetId: number;
  criterionId: string;
  standardKey: string | null;
  standardVersionId: number | null;
  subEvidenceId: string;
  role: "execution_proof" | "supporting_material" | "evidence";
  contentFingerprint: string;
  caption: string;
  observedAt: string | null;
}

export type SyncOutboxAction = "create" | "update_content" | "move_criterion" | "unlink";

export type SyncLinkStage =
  | "queued"
  | "creating_asset"
  | "asset_created_pending_link"
  | "linking_work"
  | "linking_standard"
  | "synced"
  | "failed";

export interface SyncOutboxEntry {
  outboxId: string;
  userId: string;
  scopeKey: string;
  localId: string;
  fileName: string;
  criterionId: string;
  criterionTitle: string;
  previousCriterionId?: string;
  previousStandardVersionId?: number | null;
  targetStandardKey?: string | null;
  serverAssetId?: number;
  /** F08: Persisted immediately after asset creation so retry after link failure NEVER duplicates the asset */
  createdAssetId?: number;
  /** F08: Scoped deterministic idempotency key sent on asset creation to prevent server-side duplicates on response drop */
  idempotencyKey?: string;
  /** F08: Explicit link progress stage surfaced to UI */
  linkStage?: SyncLinkStage;
  /** F08: Step-level checkpoint flags for idempotent partial-failure recovery */
  workLinked?: boolean;
  standardUnlinked?: boolean;
  standardLinked?: boolean;
  workUnlinked?: boolean;
  partialFailure?: boolean;
  action: SyncOutboxAction;
  role: "execution_proof" | "supporting_material" | "evidence";
  caption: string;
  linkCandidate: string | null;
  textBody: string;
  contentFingerprint: string;
  /** R74-E03: Content-anchored artifact fingerprint so identical repeated files/notes reuse ONE server asset */
  artifactFingerprint?: string | null;
  /** R74-E03: Original media type so real server uploads preserve file/image kind instead of degrading to text */
  evidenceType?: ExtendedEvidenceItem["type"];
  inlineFileData?: string | null;
  observedAt: string | null;
  subEvidenceId: string;
  status: "queued" | "syncing" | "failed" | "synced" | "blocked";
  lifecycleStatus: EvidenceLifecycleStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SyncDiffResult {
  operations: SyncOutboxEntry[];
  deviceOnlySkipped: Array<{
    localId: string;
    criterionId: string;
    fileName: string;
    reasonAr: string;
  }>;
  unchangedCount: number;
}

function stableHash(input: string): string {
  return computeStableContentHash(input);
}

export function buildEvidenceContentPayload(
  ev: ExtendedEvidenceItem,
  criterionTitle: string,
): {
  linkCandidate: string | null;
  textBody: string;
  role: "execution_proof" | "supporting_material" | "evidence";
  caption: string;
  observedAt: string | null;
  contentFingerprint: string;
  artifactFingerprint: string | null;
  evidenceType: ExtendedEvidenceItem["type"];
  inlineFileData: string | null;
  isDeviceOnlyPointer: boolean;
} {
  const linkCandidate = safeExternalHttpUrl(ev.uploadedUrl) || safeExternalHttpUrl(ev.link);
  const formText = ev.formData
    ? Object.values(ev.formData)
        .map(v => (typeof v === "string" ? v.trim() : ""))
        .filter(Boolean)
        .join(" — ")
    : "";
  const rawEvText = ev.text?.trim() ?? "";
  const effectiveEvText = isFilenameOnlyText(rawEvText, ev.fileName) ? "" : rawEvText;
  const textBody = [effectiveEvText, formText].filter(Boolean).join("\n").trim();

  const rawFileData = typeof ev.fileData === "string" ? ev.fileData.trim() : "";
  const isDeviceOnlyPointer = Boolean(
    !linkCandidate &&
      rawFileData &&
      /^idb:\/\//i.test(rawFileData),
  );
  const inlineFileData =
    rawFileData && /^data:[^,]+,[\s\S]+/.test(rawFileData) ? rawFileData : null;

  const isDraftOrFilenameOnly =
    isSupportingOrUnappliedEvidence(ev) ||
    (rawEvText.length > 0 && effectiveEvText.length === 0 && !formText);

  const role: "execution_proof" | "supporting_material" | "evidence" =
    isDraftOrFilenameOnly
      ? "supporting_material"
      : ev.materialRole === "execution_proof"
        ? "execution_proof"
        : "evidence";

  const caption = [criterionTitle ?? "", ev.fileName || ev.eventTitle || ""]
    .map(s => String(s ?? "").trim())
    .filter(Boolean)
    .join(" — ")
    .slice(0, 1000);

  const rawDateCandidate =
    role === "supporting_material"
      ? null
      : (ev.executionDate?.trim() || ev.formData?.date?.trim() || null);
  const dateCheck = rawDateCandidate
    ? validateEvidenceDate(rawDateCandidate, { mode: "execution" })
    : null;
  const observedAt = dateCheck?.valid ? dateCheck.normalizedIso : null;

  // R74-E02 / R74-E03: Content-anchored fingerprint distinguishes two different files with the same
  // filename (via full-content hash of fileData) AND stays identical across 11 repeated copies of the
  // same image+note+date so outbox sync NEVER inflates 1 logical artifact into 11 server assets!
  const artifactFingerprint = getEvidenceArtifactFingerprint(ev);
  const contentFingerprint = stableHash(
    JSON.stringify({
      type: ev.type,
      linkCandidate: linkCandidate ?? "",
      textBody,
      role,
      fileName: ev.fileName?.trim() ?? "",
      eventTitle: ev.eventTitle?.trim() ?? "",
      observedAt: observedAt ?? "",
      artifactFingerprint: artifactFingerprint ?? "",
    }),
  );

  return {
    linkCandidate,
    textBody,
    role,
    caption,
    observedAt,
    contentFingerprint,
    artifactFingerprint,
    evidenceType: ev.type,
    inlineFileData,
    isDeviceOnlyPointer,
  };
}

function buildScopedCreateIdempotencyKey(op: Pick<SyncOutboxEntry, "scopeKey" | "action" | "localId" | "contentFingerprint" | "artifactFingerprint">): string {
  if (op.action === "create") {
    // R74-E03: Deterministic content/artifact-scoped idempotency key (independent of random localId)
    // guarantees identical repeated uploads in the same scope resolve to ONE server asset row,
    // while distinct files (even with the same filename) yield distinct contentFingerprints & assets.
    const identity = op.artifactFingerprint
      ? `${op.artifactFingerprint}:${op.contentFingerprint}`
      : op.contentFingerprint;
    return `${op.scopeKey}:create:${computeStableContentHash(identity)}`.slice(0, 160);
  }
  return `${op.scopeKey}:${op.action}:${op.localId}:${op.contentFingerprint}`.slice(0, 160);
}

/**
 * A09 & X002: Computes exact create / update_content / move_criterion / unlink diff
 * between live UI state and last server-acknowledged snapshot — NEVER skipping already-known IDs!
 */
export function computeEvidenceSyncDiff(params: {
  userId: string;
  scopeKey: string;
  jobId: string;
  allCriteria: readonly CriterionLike[];
  criteriaData: Record<string, CriterionDataLike>;
  previousSynced: Record<string, SyncedEvidenceSnapshot>;
  nowIso?: string;
}): SyncDiffResult {
  const now = params.nowIso ?? new Date().toISOString();
  const operations: SyncOutboxEntry[] = [];
  const deviceOnlySkipped: SyncDiffResult["deviceOnlySkipped"] = [];
  let unchangedCount = 0;

  const seenLocalIds = new Set<string>();

  for (const criterion of params.allCriteria) {
    const cData = params.criteriaData[criterion.id];
    if (!cData) continue;

    // X002: Resolve official standard strictly by stable criterion.id (never array index!)
    const officialCrit = resolveOfficialCriterionById(params.jobId, criterion.id);
    const targetStandardKey = officialCrit?.key ?? null;

    for (const ev of cData.evidences) {
      seenLocalIds.add(ev.id);
      const payload = buildEvidenceContentPayload(ev, criterion.title);
      const prev = params.previousSynced[ev.id];

      if (payload.isDeviceOnlyPointer && payload.textBody.length < 2) {
        deviceOnlySkipped.push({
          localId: ev.id,
          criterionId: criterion.id,
          fileName: ev.fileName || "مرفق محلي",
          reasonAr: "الملف محفوظ على هذا الجهاز فقط (idb://) ولم يُرفع إلى خادم الملفات بعد.",
        });
        continue;
      }

      const hasSyncableContent = Boolean(payload.linkCandidate || payload.textBody.length >= 2);
      if (!hasSyncableContent && !prev) {
        continue;
      }

      if (!prev) {
        const createEntry: SyncOutboxEntry = {
          outboxId: `create:${ev.id}:${payload.contentFingerprint}`,
          userId: params.userId,
          scopeKey: params.scopeKey,
          localId: ev.id,
          fileName: ev.fileName || criterion.title,
          criterionId: criterion.id,
          criterionTitle: criterion.title,
          targetStandardKey,
          action: "create",
          role: payload.role,
          caption: payload.caption,
          linkCandidate: payload.linkCandidate,
          textBody: payload.textBody,
          contentFingerprint: payload.contentFingerprint,
          artifactFingerprint: payload.artifactFingerprint,
          evidenceType: payload.evidenceType,
          inlineFileData: payload.inlineFileData,
          observedAt: payload.observedAt,
          subEvidenceId: ev.subEvidenceId,
          status: "queued",
          lifecycleStatus: "upload_pending",
          attempts: 0,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        };
        createEntry.idempotencyKey = buildScopedCreateIdempotencyKey(createEntry);
        operations.push(createEntry);
        continue;
      }

      const movedCriterion = prev.criterionId !== criterion.id;
      const contentChanged = prev.contentFingerprint !== payload.contentFingerprint;

      if (movedCriterion && !contentChanged) {
        operations.push({
          outboxId: `move:${ev.id}:${prev.criterionId}->${criterion.id}`,
          userId: params.userId,
          scopeKey: params.scopeKey,
          localId: ev.id,
          fileName: ev.fileName || criterion.title,
          criterionId: criterion.id,
          criterionTitle: criterion.title,
          previousCriterionId: prev.criterionId,
          previousStandardVersionId: prev.standardVersionId,
          targetStandardKey,
          serverAssetId: prev.serverAssetId,
          action: "move_criterion",
          role: payload.role,
          caption: payload.caption,
          linkCandidate: payload.linkCandidate,
          textBody: payload.textBody,
          contentFingerprint: payload.contentFingerprint,
          observedAt: payload.observedAt,
          subEvidenceId: ev.subEvidenceId,
          status: "queued",
          lifecycleStatus: "upload_pending",
          attempts: 0,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        });
      } else if (contentChanged) {
        // Edited content (or edited + moved): create new revision asset & unlink prior work link,
        // preserving any frozen historical WorkVersion intact!
        const updateEntry: SyncOutboxEntry = {
          outboxId: `update:${ev.id}:${payload.contentFingerprint}`,
          userId: params.userId,
          scopeKey: params.scopeKey,
          localId: ev.id,
          fileName: ev.fileName || criterion.title,
          criterionId: criterion.id,
          criterionTitle: criterion.title,
          previousCriterionId: prev.criterionId,
          previousStandardVersionId: prev.standardVersionId,
          targetStandardKey,
          serverAssetId: prev.serverAssetId,
          action: "update_content",
          role: payload.role,
          caption: payload.caption,
          linkCandidate: payload.linkCandidate,
          textBody: payload.textBody,
          contentFingerprint: payload.contentFingerprint,
          artifactFingerprint: payload.artifactFingerprint,
          evidenceType: payload.evidenceType,
          inlineFileData: payload.inlineFileData,
          observedAt: payload.observedAt,
          subEvidenceId: ev.subEvidenceId,
          status: "queued",
          lifecycleStatus: "upload_pending",
          attempts: 0,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        };
        updateEntry.idempotencyKey = buildScopedCreateIdempotencyKey(updateEntry);
        operations.push(updateEntry);
      } else {
        unchangedCount += 1;
      }
    }
  }

  // Detect unlinked / removed evidences
  for (const [localId, prev] of Object.entries(params.previousSynced)) {
    if (!seenLocalIds.has(localId)) {
      operations.push({
        outboxId: `unlink:${localId}:${prev.serverAssetId}`,
        userId: params.userId,
        scopeKey: params.scopeKey,
        localId,
        fileName: prev.caption || localId,
        criterionId: prev.criterionId,
        criterionTitle: prev.caption || prev.criterionId,
        previousCriterionId: prev.criterionId,
        previousStandardVersionId: prev.standardVersionId,
        targetStandardKey: null,
        serverAssetId: prev.serverAssetId,
        action: "unlink",
        role: prev.role,
        caption: prev.caption,
        linkCandidate: null,
        textBody: "",
        contentFingerprint: prev.contentFingerprint,
        observedAt: prev.observedAt,
        subEvidenceId: prev.subEvidenceId,
        status: "queued",
        lifecycleStatus: "upload_pending",
        attempts: 0,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  return { operations, deviceOnlySkipped, unchangedCount };
}

export type SyncOutboxProgressPatch = Partial<
  Pick<
    SyncOutboxEntry,
    | "serverAssetId"
    | "createdAssetId"
    | "linkStage"
    | "workLinked"
    | "standardUnlinked"
    | "standardLinked"
    | "workUnlinked"
    | "partialFailure"
  >
>;

export interface SyncOutboxExecutor {
  executeEntry(
    entry: SyncOutboxEntry,
    onProgress?: (patch: SyncOutboxProgressPatch) => void,
  ): Promise<{
    serverAssetId?: number;
    standardVersionId?: number | null;
  }>;
}

export interface SyncOutboxRunResult {
  allSucceeded: boolean;
  syncedCount: number;
  failedCount: number;
  entries: SyncOutboxEntry[];
  nextSyncedMap: Record<string, SyncedEvidenceSnapshot>;
}

/**
 * F08 / P2.2: Safely merges freshly computed diff operations with existing non-synced outbox entries
 * so durable checkpoints (`createdAssetId`, `workLinked`, `standardUnlinked`, `idempotencyKey`,
 * `attempts`, `linkStage`) are NEVER wiped when the user clicks normal Save after a mid-link disconnect.
 */
export function mergeOutboxOperations(
  existingEntries: readonly SyncOutboxEntry[],
  freshDiffOps: readonly SyncOutboxEntry[],
): SyncOutboxEntry[] {
  const merged = new Map<string, SyncOutboxEntry>();
  const existingByLocalAndAction = new Map<string, SyncOutboxEntry>();

  for (const prev of existingEntries) {
    if (prev.status === "synced") continue;
    merged.set(prev.outboxId, prev);
    existingByLocalAndAction.set(
      `${prev.localId}::${prev.action}::${prev.contentFingerprint}`,
      prev,
    );
  }

  for (const op of freshDiffOps) {
    const exactPrev = merged.get(op.outboxId);
    const sameContentPrev =
      exactPrev ??
      existingByLocalAndAction.get(`${op.localId}::${op.action}::${op.contentFingerprint}`);

    const idempotencyKey =
      sameContentPrev?.idempotencyKey ??
      op.idempotencyKey ??
      buildScopedCreateIdempotencyKey(op);

    if (sameContentPrev) {
      // Remove old key if outboxId changed (e.g., criterion re-selected) so we never double-queue
      if (sameContentPrev.outboxId !== op.outboxId) {
        merged.delete(sameContentPrev.outboxId);
      }
      const sameTarget =
        sameContentPrev.criterionId === op.criterionId &&
        sameContentPrev.targetStandardKey === op.targetStandardKey;
      merged.set(op.outboxId, {
        ...op,
        idempotencyKey,
        createdAssetId: sameContentPrev.createdAssetId ?? op.createdAssetId,
        serverAssetId: sameContentPrev.serverAssetId ?? op.serverAssetId,
        workLinked: sameContentPrev.workLinked ?? op.workLinked,
        standardUnlinked: sameContentPrev.standardUnlinked ?? op.standardUnlinked,
        standardLinked: sameTarget ? (sameContentPrev.standardLinked ?? op.standardLinked) : false,
        workUnlinked: sameContentPrev.workUnlinked ?? op.workUnlinked,
        partialFailure: sameContentPrev.partialFailure ?? op.partialFailure,
        linkStage:
          sameContentPrev.createdAssetId && !(sameTarget && sameContentPrev.standardLinked)
            ? "asset_created_pending_link"
            : (sameContentPrev.linkStage ?? op.linkStage ?? "queued"),
        attempts: sameContentPrev.attempts,
        lastError: sameContentPrev.lastError,
      });
    } else {
      merged.set(op.outboxId, {
        ...op,
        idempotencyKey,
        linkStage: op.linkStage ?? "queued",
      });
    }
  }

  return Array.from(merged.values());
}

/**
 * A08 & F08: Executes outbox entries sequentially/safely, persisting intermediate step progress
 * (especially `createdAssetId` immediately after asset creation via `onEntryProgress`) so retrying
 * after a link failure or crash resumes ONLY from linking with ZERO duplicate assets, and returning
 * `allSucceeded: true` ONLY when every queued entry completed every required step.
 */
export async function executeSyncOutbox(
  entries: readonly SyncOutboxEntry[],
  previousSynced: Record<string, SyncedEvidenceSnapshot>,
  executor: SyncOutboxExecutor,
  options: {
    onlyOutboxId?: string;
    onEntryProgress?: (snapshot: SyncOutboxEntry[]) => void;
  } = {},
): Promise<SyncOutboxRunResult> {
  const nextSyncedMap: Record<string, SyncedEvidenceSnapshot> = { ...previousSynced };
  const liveEntries: SyncOutboxEntry[] = entries.map(e => ({ ...e }));
  let syncedCount = 0;
  let failedCount = 0;

  // R74-E03: Reuse ONE server asset across identical creates within the same scope & batch
  // (also pre-seeded from already-synced snapshots with identical contentFingerprint!).
  const resolvedAssetIdByCreateKey = new Map<string, number>();
  const resolvedAssetIdByFingerprint = new Map<string, number>();
  for (const snap of Object.values(previousSynced)) {
    if (snap.serverAssetId > 0 && snap.contentFingerprint) {
      resolvedAssetIdByFingerprint.set(snap.contentFingerprint, snap.serverAssetId);
    }
  }
  for (const existing of liveEntries) {
    if (existing.action === "create" && existing.createdAssetId && existing.idempotencyKey) {
      resolvedAssetIdByCreateKey.set(existing.idempotencyKey, existing.createdAssetId);
    }
  }

  for (let idx = 0; idx < liveEntries.length; idx += 1) {
    const raw = liveEntries[idx]!;
    // When retrying a single failed item, leave already-synced or non-target items untouched!
    if (options.onlyOutboxId && raw.outboxId !== options.onlyOutboxId) {
      if (raw.status === "failed") failedCount += 1;
      continue;
    }
    if (raw.status === "synced") {
      continue;
    }

    const effectiveIdempotencyKey = raw.idempotencyKey ?? buildScopedCreateIdempotencyKey(raw);
    const reusedBatchAssetId =
      raw.action === "create"
        ? (raw.createdAssetId ??
          resolvedAssetIdByCreateKey.get(effectiveIdempotencyKey) ??
          resolvedAssetIdByFingerprint.get(raw.contentFingerprint))
        : raw.createdAssetId;

    const attemptEntry: SyncOutboxEntry = {
      ...raw,
      idempotencyKey: effectiveIdempotencyKey,
      ...(reusedBatchAssetId ? { createdAssetId: reusedBatchAssetId } : {}),
      status: "syncing",
      linkStage: reusedBatchAssetId ? "asset_created_pending_link" : "creating_asset",
      attempts: raw.attempts + 1,
      updatedAt: new Date().toISOString(),
    };
    liveEntries[idx] = attemptEntry;

    let progressPatch: SyncOutboxProgressPatch = {};
    const onProgress = (patch: SyncOutboxProgressPatch) => {
      progressPatch = { ...progressPatch, ...patch };
      const knownAssetId = patch.createdAssetId ?? patch.serverAssetId;
      if (attemptEntry.action === "create" && typeof knownAssetId === "number" && knownAssetId > 0) {
        resolvedAssetIdByCreateKey.set(effectiveIdempotencyKey, knownAssetId);
        resolvedAssetIdByFingerprint.set(attemptEntry.contentFingerprint, knownAssetId);
      }
      // F08: Immediately persist durable checkpoint (especially createdAssetId) BEFORE next network call!
      liveEntries[idx] = {
        ...attemptEntry,
        ...progressPatch,
        updatedAt: new Date().toISOString(),
      };
      options.onEntryProgress?.(liveEntries.map(e => ({ ...e })));
    };

    try {
      const ack = await executor.executeEntry(attemptEntry, onProgress);
      const mergedAssetId =
        ack.serverAssetId ?? progressPatch.createdAssetId ?? progressPatch.serverAssetId ?? attemptEntry.createdAssetId ?? attemptEntry.serverAssetId;

      if (attemptEntry.action === "unlink") {
        delete nextSyncedMap[attemptEntry.localId];
      } else {
        if (typeof mergedAssetId !== "number" || mergedAssetId <= 0) {
          throw new Error("لم يُعِد الخادم معرّف أصل دائم بعد الحفظ.");
        }
        if (attemptEntry.action === "create") {
          resolvedAssetIdByCreateKey.set(effectiveIdempotencyKey, mergedAssetId);
          resolvedAssetIdByFingerprint.set(attemptEntry.contentFingerprint, mergedAssetId);
        }
        nextSyncedMap[attemptEntry.localId] = {
          localId: attemptEntry.localId,
          serverAssetId: mergedAssetId,
          criterionId: attemptEntry.criterionId,
          standardKey: attemptEntry.targetStandardKey ?? null,
          standardVersionId: ack.standardVersionId ?? null,
          subEvidenceId: attemptEntry.subEvidenceId,
          role: attemptEntry.role,
          contentFingerprint: attemptEntry.contentFingerprint,
          caption: attemptEntry.caption,
          observedAt: attemptEntry.observedAt,
        };
      }

      syncedCount += 1;
      liveEntries[idx] = {
        ...attemptEntry,
        ...progressPatch,
        serverAssetId: mergedAssetId,
        linkStage: "synced",
        partialFailure: false,
        status: "synced",
        lifecycleStatus: attemptEntry.action === "unlink" ? "revoked" : "saved_to_server",
        lastError: null,
        updatedAt: new Date().toISOString(),
      };
      options.onEntryProgress?.(liveEntries.map(e => ({ ...e })));
    } catch (err) {
      failedCount += 1;
      const msg = err instanceof Error ? err.message : "تعذرت المزامنة مع الخادم";
      const persistedCreatedId = progressPatch.createdAssetId ?? attemptEntry.createdAssetId;
      const hasPartialStep = Boolean(
        persistedCreatedId ||
          progressPatch.workLinked ||
          progressPatch.standardUnlinked ||
          progressPatch.standardLinked ||
          progressPatch.workUnlinked ||
          attemptEntry.workLinked ||
          attemptEntry.standardUnlinked ||
          attemptEntry.standardLinked ||
          attemptEntry.workUnlinked,
      );
      liveEntries[idx] = {
        ...attemptEntry,
        ...progressPatch,
        linkStage: persistedCreatedId ? "asset_created_pending_link" : "failed",
        partialFailure: hasPartialStep,
        status: "failed",
        lifecycleStatus: "saved_locally",
        lastError: msg,
        updatedAt: new Date().toISOString(),
      };
      options.onEntryProgress?.(liveEntries.map(e => ({ ...e })));
    }
  }

  return {
    allSucceeded: failedCount === 0,
    syncedCount,
    failedCount,
    entries: liveEntries,
    nextSyncedMap,
  };
}

export interface PerformanceEvidenceOutboxTransport {
  workItemId: number;
  ownerType: "personal" | "organization";
  organizationId?: number;
  /** R74-E03: Optional binary uploader so real image/file evidences persist as `kind: "file"` with SHA-256 */
  uploadFileAsset?: (input: {
    title: string;
    fileName: string;
    dataUrl: string;
    ownerType: "personal" | "organization";
    organizationId?: number;
    idempotencyKey: string;
    text?: string;
    observedAt?: string | null;
  }) => Promise<{ id: number } | undefined>;
  createAsset: (input: {
    title: string;
    kind: "link" | "text";
    externalUrl?: string;
    text?: string;
    ownerType: "personal" | "organization";
    organizationId?: number;
    idempotencyKey?: string;
    duplicatePolicy?: "prompt" | "reuse" | "create_separate" | "allow";
  }) => Promise<{ id: number } | undefined>;
  linkAssetToWork: (input: {
    workItemId: number;
    assetId: number;
    role: "execution_proof" | "supporting_material" | "evidence";
    caption: string;
    observedAt?: string;
  }) => Promise<unknown>;
  unlinkAssetFromWork: (input: { workItemId: number; assetId: number }) => Promise<unknown>;
  resolveStandardVersionId: (standardKey: string | null | undefined) => Promise<number | null>;
  linkAssetToStandard: (input: {
    assetId: number;
    standardVersionId: number;
    note: string;
    observedAt?: string;
  }) => Promise<unknown>;
  unlinkAssetFromStandard: (input: { assetId: number; standardVersionId: number }) => Promise<unknown>;
}

/**
 * F08 / A08 / A09: Resumable step-by-step outbox execution engine.
 * - Persists `createdAssetId` immediately after asset creation so retry after link failure
 *   resumes ONLY from linking (ZERO duplicate assets).
 * - Never swallows unlink errors or missing destination standards on move_criterion.
 */
export async function executePerformanceEvidenceOutboxStep(
  entry: SyncOutboxEntry,
  transport: PerformanceEvidenceOutboxTransport,
  onProgress?: (patch: SyncOutboxProgressPatch) => void,
): Promise<{ serverAssetId?: number; standardVersionId?: number | null }> {
  if (entry.action === "unlink") {
    if (entry.serverAssetId) {
      if (!entry.workUnlinked) {
        await transport.unlinkAssetFromWork({
          workItemId: transport.workItemId,
          assetId: entry.serverAssetId,
        });
        onProgress?.({ workUnlinked: true });
      }
      if (entry.previousStandardVersionId && !entry.standardUnlinked) {
        await transport.unlinkAssetFromStandard({
          assetId: entry.serverAssetId,
          standardVersionId: entry.previousStandardVersionId,
        });
        onProgress?.({ standardUnlinked: true });
      }
    }
    return { serverAssetId: entry.serverAssetId, standardVersionId: null };
  }

  if (entry.action === "move_criterion") {
    if (!entry.serverAssetId) {
      throw new Error("لا يوجد معرّف أصل دائم لإتمام نقل الشاهد بين المعايير.");
    }
    if (entry.previousStandardVersionId && !entry.standardUnlinked) {
      // F08: NEVER swallow unlink errors; keep entry failed/pending so user can retry cleanly
      await transport.unlinkAssetFromStandard({
        assetId: entry.serverAssetId,
        standardVersionId: entry.previousStandardVersionId,
      });
      onProgress?.({ standardUnlinked: true });
    }
    const nextStdId = await transport.resolveStandardVersionId(entry.targetStandardKey);
    if (entry.targetStandardKey && !nextStdId) {
      // F08: Missing destination MUST NEVER report total success
      throw new Error(`تعذر العثور على المعيار الوجهة (${entry.targetStandardKey}) على الخادم؛ بقي النقل معلقًا.`);
    }
    if (nextStdId && !entry.standardLinked) {
      await transport.linkAssetToStandard({
        assetId: entry.serverAssetId,
        standardVersionId: nextStdId,
        note: entry.caption.slice(0, 1000),
        ...(entry.observedAt && entry.role !== "supporting_material" ? { observedAt: entry.observedAt } : {}),
      });
      onProgress?.({ standardLinked: true });
    }
    return { serverAssetId: entry.serverAssetId, standardVersionId: nextStdId };
  }

  // create or update_content
  let targetAssetId = entry.createdAssetId;
  const scopedIdempotencyKey =
    entry.idempotencyKey ?? buildScopedCreateIdempotencyKey(entry);
  if (!targetAssetId) {
    let createdAsset: { id: number } | undefined;
    if (
      transport.uploadFileAsset &&
      entry.inlineFileData &&
      (entry.evidenceType === "image" || entry.evidenceType === "file" || entry.evidenceType === "video")
    ) {
      createdAsset = await transport.uploadFileAsset({
        title: String(entry.fileName || entry.criterionTitle || "").trim().slice(0, 255) || "شاهد أداء وظيفي",
        fileName: entry.fileName || "evidence.jpg",
        dataUrl: entry.inlineFileData,
        ownerType: transport.ownerType,
        ...(transport.organizationId ? { organizationId: transport.organizationId } : {}),
        idempotencyKey: scopedIdempotencyKey,
        ...(entry.textBody ? { text: entry.textBody.slice(0, 10000) } : {}),
        observedAt: entry.observedAt,
      });
    } else if (entry.linkCandidate) {
      createdAsset = await transport.createAsset({
        title: String(entry.fileName || entry.criterionTitle || "").trim().slice(0, 255) || "شاهد أداء وظيفي",
        kind: "link",
        externalUrl: entry.linkCandidate,
        ownerType: transport.ownerType,
        ...(transport.organizationId ? { organizationId: transport.organizationId } : {}),
        idempotencyKey: scopedIdempotencyKey,
        duplicatePolicy: "reuse",
      });
    } else if (entry.textBody.length >= 2) {
      createdAsset = await transport.createAsset({
        title: String(entry.criterionTitle || "").trim().slice(0, 255) || "شاهد أداء وظيفي",
        kind: "text",
        text: entry.textBody.slice(0, 10000),
        ownerType: transport.ownerType,
        ...(transport.organizationId ? { organizationId: transport.organizationId } : {}),
        idempotencyKey: scopedIdempotencyKey,
        duplicatePolicy: "reuse",
      });
    }
    if (!createdAsset?.id) {
      throw new Error("تعذر إنشاء مرجع الأصل على الخادم.");
    }
    targetAssetId = createdAsset.id;
    // F08: Persist createdAssetId IMMEDIATELY before any link step can fail!
    onProgress?.({
      createdAssetId: targetAssetId,
      serverAssetId: entry.action === "create" ? targetAssetId : entry.serverAssetId,
      linkStage: "asset_created_pending_link",
    });
  }

  // On update_content, unlink old asset from live work item & old standard while preserving frozen versions
  if (entry.action === "update_content" && entry.serverAssetId && entry.serverAssetId !== targetAssetId) {
    if (!entry.workUnlinked) {
      await transport.unlinkAssetFromWork({ workItemId: transport.workItemId, assetId: entry.serverAssetId });
      onProgress?.({ workUnlinked: true });
    }
    if (entry.previousStandardVersionId && !entry.standardUnlinked) {
      await transport.unlinkAssetFromStandard({
        assetId: entry.serverAssetId,
        standardVersionId: entry.previousStandardVersionId,
      });
      onProgress?.({ standardUnlinked: true });
    }
  }

  const safeRole = entry.role === "execution_proof" && !entry.caption.trim() ? "evidence" : entry.role;
  if (!entry.workLinked) {
    await transport.linkAssetToWork({
      workItemId: transport.workItemId,
      assetId: targetAssetId,
      role: safeRole,
      caption: (entry.caption || entry.criterionTitle).slice(0, 1000),
      ...(entry.observedAt && safeRole !== "supporting_material" ? { observedAt: entry.observedAt } : {}),
    });
    onProgress?.({ workLinked: true });
  }

  const nextStdId = await transport.resolveStandardVersionId(entry.targetStandardKey);
  if (entry.targetStandardKey && !nextStdId) {
    throw new Error(`تعذر العثور على المعيار الوجهة (${entry.targetStandardKey}) على الخادم؛ بقي الربط معلقًا.`);
  }
  if (nextStdId && !entry.standardLinked) {
    await transport.linkAssetToStandard({
      assetId: targetAssetId,
      standardVersionId: nextStdId,
      note: (entry.caption || entry.criterionTitle).slice(0, 1000),
      ...(entry.observedAt && safeRole !== "supporting_material" ? { observedAt: entry.observedAt } : {}),
    });
    onProgress?.({ standardLinked: true });
  }

  return { serverAssetId: targetAssetId, standardVersionId: nextStdId };
}

export function getOutboxStorageKey(userId: string | number | null | undefined, scopeKey: string): string {
  return `sers_perf_sync_outbox_v1_${String(userId ?? "guest")}_${scopeKey || "personal"}`;
}

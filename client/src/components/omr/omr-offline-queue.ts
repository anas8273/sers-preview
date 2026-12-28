/**
 * SERS v8.1-S6 — PDPL-Strict Local IndexedDB Offline Queue for SERS-OMR.
 *
 * Security & Privacy Guarantee (PDPL Zero-Cloud-Image-Upload):
 * - Raw sheet images, camera frames, data URLs, Blobs, and File objects NEVER leave the browser.
 * - `sanitizeScanSubmissionForCloud` strips all local-only fields and delegates to
 *   `containsForbiddenImagePayload` from `@shared/omr-contracts` before any cloud sync.
 * - Uses IndexedDB (`sers-omr-offline-v1`) with a deterministic in-memory fallback for SSR / tests.
 * - Zero `localStorage` usage (complies with SEC-LS-01).
 */
import {
  OMR_PDPL_IMAGE_REJECTED_MESSAGE_AR,
  OMR_PDPL_LOCAL_ONLY_NOTICE_AR,
  containsForbiddenImagePayload,
  type OmrFormCode,
  type OmrIngestSubmissionInput,
  type OmrOfflineQueueItem,
  type OmrScannedQuestionAnswer,
} from "@shared/omr-contracts";

export const OMR_PDPL_SHIELD_TEXT_AR = OMR_PDPL_LOCAL_ONLY_NOTICE_AR;
export const OMR_OFFLINE_DB_NAME = "sers-omr-offline-v1" as const;
export const OMR_OFFLINE_STORE_NAME = "scan_queue" as const;

export interface LocalQueuedOmrRecord extends OmrOfflineQueueItem {
  /** Strictly local-only note or preview metadata — NEVER serialized to server. */
  localPreviewNote?: string;
  /** Strictly local-only thumbnail in browser IndexedDB — stripped before cloud sync. */
  localThumbnailDataUrl?: string;
}

export class PdplImageUploadBlockedError extends Error {
  readonly reason: string;
  constructor(reason: string, message = OMR_PDPL_IMAGE_REJECTED_MESSAGE_AR) {
    super(message);
    this.name = "PdplImageUploadBlockedError";
    this.reason = reason;
  }
}

/**
 * Strictly asserts that an outgoing network/tRPC payload contains ZERO images,
 * data URLs, Blobs, Files, typed pixel arrays, or image-named keys.
 */
export function assertNoImagePayloadForCloud(payload: unknown): void {
  if (typeof Blob !== "undefined" && payload instanceof Blob) {
    throw new PdplImageUploadBlockedError("blob_payload");
  }
  const check = containsForbiddenImagePayload(payload);
  if (check.detected) {
    throw new PdplImageUploadBlockedError(check.reason ?? "forbidden_image_payload");
  }
}

/**
 * Strips any local-only preview artifacts from a queued scan and validates the
 * resulting structured JSON against the PDPL zero-image-upload contract.
 */
export function sanitizeScanSubmissionForCloud(
  record: LocalQueuedOmrRecord | OmrOfflineQueueItem,
  options?: { replaceExisting?: boolean },
): OmrIngestSubmissionInput {
  const cleanAnswers: OmrScannedQuestionAnswer[] = record.answers.map((ans) => ({
    questionNumber: ans.questionNumber,
    selectedChoiceIndex: ans.selectedChoiceIndex,
    ...(ans.selectedChoiceLabel !== undefined
      ? { selectedChoiceLabel: ans.selectedChoiceLabel }
      : {}),
    status: ans.status,
    confidence: ans.confidence,
    fillRatios: [...ans.fillRatios],
    ...(ans.crossedOutIndices ? { crossedOutIndices: [...ans.crossedOutIndices] } : {}),
    ...(ans.suggestedChoiceIndex !== undefined
      ? { suggestedChoiceIndex: ans.suggestedChoiceIndex }
      : {}),
    needsHitl: Boolean(ans.needsHitl),
  }));

  const payload: OmrIngestSubmissionInput = {
    assessmentId: Number(record.assessmentId),
    studentCode: String(record.studentCode).trim(),
    ...(record.studentName ? { studentName: String(record.studentName).trim() } : {}),
    formCode: (record.formCode || "A") as OmrFormCode,
    ...(record.sheetNonce ? { sheetNonce: String(record.sheetNonce).trim() } : {}),
    idempotencyKey: String(record.idempotencyKey).trim(),
    replaceExisting: Boolean(options?.replaceExisting),
    meanConfidence: Number.isFinite(record.meanConfidence) ? record.meanConfidence : 0,
    answers: cleanAnswers,
    scannedAt: record.createdAt || new Date().toISOString(),
  };

  assertNoImagePayloadForCloud(payload);
  return payload;
}

export function buildOmrIdempotencyKey(
  assessmentId: number,
  studentCode: string,
  sheetNonce?: string,
): string {
  const cleanStudent = studentCode.trim().replace(/[^a-zA-Z0-9_-]/g, "") || "anon";
  const cleanNonce = (sheetNonce || "").trim().replace(/[^a-zA-Z0-9_-]/g, "") || "n1";
  return `omr_${assessmentId}_${cleanStudent}_${cleanNonce}`;
}

export interface OmrOfflineQueueAdapter {
  enqueue(
    record: LocalQueuedOmrRecord,
  ): Promise<{ record: LocalQueuedOmrRecord; duplicateOf?: LocalQueuedOmrRecord }>;
  list(assessmentId?: number): Promise<LocalQueuedOmrRecord[]>;
  updateStatus(
    idempotencyKey: string,
    syncStatus: OmrOfflineQueueItem["syncStatus"],
    lastError?: string,
  ): Promise<void>;
  remove(idempotencyKey: string): Promise<void>;
  clearSynced(assessmentId?: number): Promise<number>;
}

/**
 * Deterministic in-memory queue adapter used for SSR, unit tests, and browsers where
 * IndexedDB is disabled (e.g. restricted private sessions).
 */
export function createMemoryOmrOfflineQueue(): OmrOfflineQueueAdapter {
  const store = new Map<string, LocalQueuedOmrRecord>();

  return {
    async enqueue(record) {
      let duplicateOf: LocalQueuedOmrRecord | undefined;
      for (const existing of Array.from(store.values())) {
        if (
          existing.assessmentId === record.assessmentId &&
          (existing.idempotencyKey === record.idempotencyKey ||
            (existing.sheetNonce &&
              record.sheetNonce &&
              existing.sheetNonce === record.sheetNonce) ||
            (existing.studentCode &&
              record.studentCode &&
              existing.studentCode === record.studentCode))
        ) {
          duplicateOf = existing;
          break;
        }
      }
      const copy: LocalQueuedOmrRecord = { ...record };
      store.set(copy.idempotencyKey, copy);
      return { record: copy, duplicateOf };
    },

    async list(assessmentId) {
      const all = Array.from(store.values());
      const filtered =
        typeof assessmentId === "number"
          ? all.filter((item) => item.assessmentId === assessmentId)
          : all;
      return filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async updateStatus(idempotencyKey, syncStatus, lastError) {
      const existing = store.get(idempotencyKey);
      if (!existing) return;
      store.set(idempotencyKey, {
        ...existing,
        syncStatus,
        lastError: lastError ?? undefined,
      });
    },

    async remove(idempotencyKey) {
      store.delete(idempotencyKey);
    },

    async clearSynced(assessmentId) {
      let removed = 0;
      for (const [key, value] of Array.from(store.entries())) {
        if (
          value.syncStatus === "synced" &&
          (typeof assessmentId !== "number" || value.assessmentId === assessmentId)
        ) {
          store.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
  };
}

function openOmrIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(OMR_OFFLINE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(OMR_OFFLINE_STORE_NAME)) {
        const store = db.createObjectStore(OMR_OFFLINE_STORE_NAME, {
          keyPath: "idempotencyKey",
        });
        store.createIndex("by_assessment", "assessmentId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("تعذر فتح قاعدة IndexedDB المحلية"));
  });
}

function createIndexedDbOmrOfflineQueue(): OmrOfflineQueueAdapter {
  const memoryFallback = createMemoryOmrOfflineQueue();

  const withStore = async <T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await openOmrIndexedDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(OMR_OFFLINE_STORE_NAME, mode);
        const store = tx.objectStore(OMR_OFFLINE_STORE_NAME);
        const req = run(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB request error"));
      });
    } finally {
      db.close();
    }
  };

  return {
    async enqueue(record) {
      try {
        const existingList = await this.list(record.assessmentId);
        const duplicateOf = existingList.find(
          (item) =>
            item.idempotencyKey === record.idempotencyKey ||
            (item.sheetNonce &&
              record.sheetNonce &&
              item.sheetNonce === record.sheetNonce) ||
            (item.studentCode &&
              record.studentCode &&
              item.studentCode === record.studentCode),
        );
        await withStore("readwrite", (store) => store.put(record));
        return { record, duplicateOf };
      } catch {
        return memoryFallback.enqueue(record);
      }
    },

    async list(assessmentId) {
      try {
        const all = await withStore<LocalQueuedOmrRecord[]>("readonly", (store) =>
          typeof assessmentId === "number"
            ? store.index("by_assessment").getAll(IDBKeyRange.only(assessmentId))
            : store.getAll(),
        );
        return (all ?? []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      } catch {
        return memoryFallback.list(assessmentId);
      }
    },

    async updateStatus(idempotencyKey, syncStatus, lastError) {
      try {
        const existing = await withStore<LocalQueuedOmrRecord | undefined>("readonly", (store) =>
          store.get(idempotencyKey),
        );
        if (!existing) return;
        await withStore("readwrite", (store) =>
          store.put({ ...existing, syncStatus, lastError: lastError ?? undefined }),
        );
      } catch {
        await memoryFallback.updateStatus(idempotencyKey, syncStatus, lastError);
      }
    },

    async remove(idempotencyKey) {
      try {
        await withStore("readwrite", (store) => store.delete(idempotencyKey));
      } catch {
        await memoryFallback.remove(idempotencyKey);
      }
    },

    async clearSynced(assessmentId) {
      try {
        const items = await this.list(assessmentId);
        const toDelete = items.filter((item) => item.syncStatus === "synced");
        for (const item of toDelete) {
          await withStore("readwrite", (store) => store.delete(item.idempotencyKey));
        }
        return toDelete.length;
      } catch {
        return memoryFallback.clearSynced(assessmentId);
      }
    },
  };
}

let defaultQueueSingleton: OmrOfflineQueueAdapter | null = null;

export function getDefaultOmrOfflineQueue(): OmrOfflineQueueAdapter {
  if (!defaultQueueSingleton) {
    defaultQueueSingleton =
      typeof indexedDB !== "undefined"
        ? createIndexedDbOmrOfflineQueue()
        : createMemoryOmrOfflineQueue();
  }
  return defaultQueueSingleton;
}

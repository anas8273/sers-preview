import { createHash } from "node:crypto";
import {
  claimUploadReceptionForUser, claimUploadReconciliationForUser, expireUploadIntentsForScope,
  finishUploadReception, listUploadLifecycleCandidates, listUploadReconciliationCandidates,
  listUploadScopesPendingMaintenance, prepareUploadReception, registerOpportunisticQuarantineSweep,
  UploadIntentAccessError,
} from "./upload-intent-db";
import { cleanupUploadIntent } from "./upload-lifecycle-service";
import { receivePrivateUpload, withUploadAbort, type PrivateUploadResult, type PrivateUploadStorage } from "./private-upload-storage";

/** Upload reception timeout (120s) to support slow school mobile networks for smartphone photos/PDFs. */
export const UPLOAD_RECEPTION_TIMEOUT_MS = 120_000;

/** Internal service only. No production provider, HTTP route, scan or publication
 * is selected here. A client never supplies a storage key, hash or lease token. */
export async function receiveUploadIntentForUser(userId: number, input: {
  id: string; expectedRevision: number; source: AsyncIterable<Uint8Array>; signal?: AbortSignal;
}, adapter: PrivateUploadStorage) {
  const lease = await claimUploadReceptionForUser(userId, input.id, input.expectedRevision);
  if (!lease) throw new UploadIntentAccessError();
  const timeout = AbortSignal.timeout(UPLOAD_RECEPTION_TIMEOUT_MS);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  const result = await receivePrivateUpload(adapter, {
    key: lease.key, source: input.source, expectedBytes: lease.expectedBytes, signal,
    beforeStore: ({ bytes, sha256 }) => prepareUploadReception(lease, bytes, sha256),
  });
  // If this commit fails, the durable receiving row and digest survive. Never
  // compensate by deleting the object or rolling back its capacity charge.
  return finishUploadReception(lease, result);
}

export async function reconcileUploadIntentForUser(userId: number, id: string, adapter: PrivateUploadStorage) {
  const lease = await claimUploadReconciliationForUser(userId, id);
  if (!lease) return undefined;
  let result: PrivateUploadResult = { status: "unknown", reason: "storage_unconfirmed" };
  if (!lease.sha256) {
    // No writer can pass preparation with the old token after this takeover.
    result = { status: "rejected", reason: "unprepared_source" };
  } else if (adapter.capabilities.privateObjects && adapter.capabilities.conditionalCreate && adapter.capabilities.versionedDelete) {
    try {
      const signal = AbortSignal.timeout(30_000);
      const head = await withUploadAbort(adapter.headPrivate(lease.key), signal);
      if (head.status === "found" && head.private === true && typeof head.version === "string" && head.version.length > 0 && head.version.length <= 1024 && head.bytes === lease.expectedBytes && head.sha256 === lease.sha256) {
        // Verify the immutable bytes too: metadata alone cannot repair a partial
        // or inconsistent write. Recovery never overwrites or deletes anything.
        const read = await withUploadAbort(adapter.readPrivate(lease.key, head.version, lease.expectedBytes), signal);
        if (read.status === "found" && read.bytes instanceof Uint8Array && read.bytes.byteLength === lease.expectedBytes && createHash("sha256").update(read.bytes).digest("hex") === lease.sha256) {
          result = { status: "confirmed", receipt: { key: lease.key, version: head.version, bytes: head.bytes, sha256: head.sha256 } };
        }
      }
      // Missing is also inconclusive: a timed-out writer might still complete.
    } catch { /* Retain the charge and schedule bounded reconciliation. */ }
  }
  return finishUploadReception(lease, result);
}

/** Caller schedules explicitly; there is no background worker enabled by import. */
export async function reconcileUploadReceptionsForScope(scopeKey: string, adapter: PrivateUploadStorage, limit = 100) {
  const candidates = await listUploadReconciliationCandidates(scopeKey, limit);
  let processed = 0;
  for (const candidate of candidates) {
    if (await reconcileUploadIntentForUser(candidate.userId, candidate.id, adapter)) processed++;
  }
  return { inspected: candidates.length, processed };
}

export interface UploadQuarantineSweepReport {
  scopeKey: string;
  expired: number;
  reconciled: number;
  cleaned: number;
}

/**
 * Performs a bounded maintenance sweep for a single scope:
 * 1. Expires due upload intents (releasing reserved quota).
 * 2. Reconciles stalled `receiving` intents.
 * 3. Deletes orphaned quarantine objects and releases `retainedBytes` + `activeIntents`
 *    for terminal (`rejected` / `cancelled` / `expired`) intents (`P0-01`).
 */
export async function sweepUploadQuarantineForScope(
  scopeKey: string,
  adapter: PrivateUploadStorage,
  limit = 50,
): Promise<UploadQuarantineSweepReport> {
  const boundedLimit = Math.min(Math.max(1, Math.trunc(limit)), 100);
  const { expired } = await expireUploadIntentsForScope(scopeKey, boundedLimit);
  const { processed: reconciled } = await reconcileUploadReceptionsForScope(scopeKey, adapter, boundedLimit);
  const cleanupCandidates = await listUploadLifecycleCandidates(scopeKey, "cleanup", boundedLimit);
  let cleaned = 0;
  for (const candidate of cleanupCandidates) {
    const res = await cleanupUploadIntent(candidate.id, adapter);
    if (res.completed) cleaned += 1;
  }
  return { scopeKey, expired, reconciled, cleaned };
}

/**
 * Discovers scopes with pending expired/stalled/rejected upload intents and sweeps each cleanly.
 */
export async function sweepAllUploadQuarantineScopes(
  adapter: PrivateUploadStorage,
  options?: { scopeLimit?: number; perScopeLimit?: number },
): Promise<{ scopesSwept: number; expired: number; reconciled: number; cleaned: number }> {
  const scopes = await listUploadScopesPendingMaintenance(options?.scopeLimit ?? 50);
  let expired = 0;
  let reconciled = 0;
  let cleaned = 0;
  for (const scopeKey of scopes) {
    const report = await sweepUploadQuarantineForScope(scopeKey, adapter, options?.perScopeLimit ?? 50);
    expired += report.expired;
    reconciled += report.reconciled;
    cleaned += report.cleaned;
  }
  return { scopesSwept: scopes.length, expired, reconciled, cleaned };
}

export interface UploadQuarantineSweeperHandle {
  stop: () => void;
  runOnce: () => Promise<{ scopesSwept: number; expired: number; reconciled: number; cleaned: number }>;
  sweepScope: (scopeKey: string) => Promise<UploadQuarantineSweepReport | undefined>;
  timer: NodeJS.Timeout;
}

/**
 * Starts a safe periodic quarantine sweeper using `.unref()` so Node/Vitest processes exit cleanly.
 * Also registers opportunistic scope cleanup on new upload intent creation and scan rejections.
 */
export function startUploadQuarantineSweeper(options: {
  getStorage: () => Promise<PrivateUploadStorage>;
  intervalMs?: number;
  scopeLimit?: number;
  perScopeLimit?: number;
  registerOpportunistic?: boolean;
  onError?: (error: unknown) => void;
}): UploadQuarantineSweeperHandle {
  const intervalMs = Math.max(1_000, options.intervalMs ?? 60_000);
  let running = false;
  let stopped = false;
  const activeOpportunisticScopes = new Set<string>();

  const runOnce = async () => {
    if (running || stopped) {
      return { scopesSwept: 0, expired: 0, reconciled: 0, cleaned: 0 };
    }
    running = true;
    try {
      const storage = await options.getStorage();
      return await sweepAllUploadQuarantineScopes(storage, {
        scopeLimit: options.scopeLimit ?? 50,
        perScopeLimit: options.perScopeLimit ?? 50,
      });
    } catch (error) {
      options.onError?.(error);
      return { scopesSwept: 0, expired: 0, reconciled: 0, cleaned: 0 };
    } finally {
      running = false;
    }
  };

  const sweepScope = async (scopeKey: string) => {
    if (stopped || activeOpportunisticScopes.has(scopeKey)) return undefined;
    activeOpportunisticScopes.add(scopeKey);
    try {
      const storage = await options.getStorage();
      return await sweepUploadQuarantineForScope(scopeKey, storage, options.perScopeLimit ?? 25);
    } catch (error) {
      options.onError?.(error);
      return undefined;
    } finally {
      activeOpportunisticScopes.delete(scopeKey);
    }
  };

  if (options.registerOpportunistic !== false) {
    registerOpportunisticQuarantineSweep(scopeKey => {
      void sweepScope(scopeKey);
    });
  }

  const timer = setInterval(() => {
    void runOnce();
  }, intervalMs);
  // Critical: unref() guarantees the sweeper timer never keeps tests or graceful shutdown alive
  timer.unref();

  return {
    timer,
    runOnce,
    sweepScope,
    stop: () => {
      stopped = true;
      clearInterval(timer);
      if (options.registerOpportunistic !== false) {
        registerOpportunisticQuarantineSweep(null);
      }
    },
  };
}

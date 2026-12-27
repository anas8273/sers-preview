/**
 * Cross-platform Crash-Safe Checkpoint, Concurrent-Writer Fencing & Manual-vs-Monitor Separation (K06 / R74-V02).
 *
 * Guarantees:
 * 1. Atomic write-temp + fsync + rename with verified `.bak` shadow copy and SHA-256 digest envelope.
 * 2. Exclusive writer lockfile (`O_CREAT | O_EXCL`) + monotonic fencing epoch to block 2 concurrent writers
 *    from corrupting state or performing silent lost updates.
 * 3. Explicit detection of corrupt/truncated primary checkpoints with verified fallback to `.bak` ONLY on
 *    explicit manual resume (NEVER silently auto-mutated by the read-only monitor!).
 * 4. Strict separation between read-only automated health monitoring (`inspectCheckpointHealth`) and
 *    explicit operator recovery (`manualResumeCheckpoint`), recording an audit event on manual resume.
 */
import { createHash, randomUUID } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";

export type CheckpointLifecycleStatus =
  | "running"
  | "completed"
  | "paused_for_manual_resume"
  | "interrupted";

export interface CheckpointPayload {
  runId: string;
  revision: number;
  epoch: number;
  writerId: string;
  status: CheckpointLifecycleStatus;
  completedStepIds: string[];
  pendingStepIds: string[];
  lastStepId: string | null;
  updatedAt: string;
  resumeAudit: Array<{
    mode: "manual_resume";
    operatorId: string;
    recoveredFrom: "primary" | "backup";
    reasonAr: string;
    at: string;
  }>;
}

export interface CheckpointEnvelope {
  schemaVersion: 1;
  payload: CheckpointPayload;
  sha256: string;
}

export class CheckpointLockConflictError extends Error {
  readonly code = "CHECKPOINT_LOCK_CONFLICT" as const;
  readonly holderWriterId: string | null;
  constructor(holderWriterId: string | null, message?: string) {
    super(
      message ??
        `CHECKPOINT_LOCK_CONFLICT: يوجد كاتب نشط آخر (${holderWriterId ?? "غير معروف"}) يمتلك قفل نقطة الاستئناف حاليًا.`,
    );
    this.name = "CheckpointLockConflictError";
    this.holderWriterId = holderWriterId;
  }
}

export class CheckpointEpochConflictError extends Error {
  readonly code = "CHECKPOINT_STALE_EPOCH" as const;
  constructor(expectedEpoch: number, actualEpoch: number) {
    super(
      `CHECKPOINT_STALE_EPOCH: محاولة كتابة بحقبة قديمة (${expectedEpoch}) مقابل الحقبة الحالية (${actualEpoch}).`,
    );
    this.name = "CheckpointEpochConflictError";
  }
}

export class CheckpointCorruptError extends Error {
  readonly code = "CHECKPOINT_CORRUPT" as const;
  constructor(message = "CHECKPOINT_CORRUPT: تعذرت قراءة نقطة الاستئناف بسبب تلف الملف أو عدم تطابق البصمة.") {
    super(message);
    this.name = "CheckpointCorruptError";
  }
}

export interface CheckpointHealthReport {
  monitorMode: "read_only_automated_monitor";
  mutatedState: false;
  healthy: boolean;
  primaryValid: boolean;
  backupValid: boolean;
  lockHeld: boolean;
  lockStale: boolean;
  lockHolderWriterId: string | null;
  heartbeatStale: boolean;
  stateSummary: {
    runId: string;
    revision: number;
    epoch: number;
    status: CheckpointLifecycleStatus;
    completedCount: number;
    pendingCount: number;
    updatedAt: string;
  } | null;
  issueCode:
    | "ok"
    | "missing"
    | "primary_corrupt_backup_available"
    | "both_corrupt"
    | "stale_lock_detected"
    | "stale_heartbeat";
  recommendedActionAr: string;
}

export interface ManualResumeResult {
  mode: "manual_resume";
  recoveredFrom: "primary" | "backup";
  staleLockCleared: boolean;
  restoredPrimaryFromBackup: boolean;
  checkpoint: CheckpointPayload;
}

interface LockFileBody {
  writerId: string;
  pid: number;
  acquiredAt: string;
  expiresAt: string;
}

function computePayloadDigest(payload: CheckpointPayload): string {
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}

function parseAndVerifyEnvelope(raw: string): CheckpointPayload | null {
  try {
    const parsed = JSON.parse(raw) as Partial<CheckpointEnvelope>;
    if (!parsed || parsed.schemaVersion !== 1 || !parsed.payload || typeof parsed.sha256 !== "string") {
      return null;
    }
    const p = parsed.payload;
    if (
      typeof p.runId !== "string" ||
      !Number.isInteger(p.revision) ||
      p.revision < 0 ||
      !Number.isInteger(p.epoch) ||
      p.epoch < 0 ||
      !Array.isArray(p.completedStepIds) ||
      !Array.isArray(p.pendingStepIds)
    ) {
      return null;
    }
    const expected = computePayloadDigest(p);
    if (expected !== parsed.sha256) {
      return null;
    }
    return structuredClone(p);
  } catch {
    return null;
  }
}

async function atomicWriteFileWithSync(targetPath: string, content: string): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  const handle = await open(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    await handle.writeFile(content, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmpPath, targetPath);
}

export class ResilientCheckpointStore {
  readonly primaryPath: string;
  readonly backupPath: string;
  readonly lockPath: string;

  constructor(private readonly stateDir: string, checkpointName = "run-checkpoint.json") {
    this.primaryPath = path.resolve(stateDir, checkpointName);
    this.backupPath = `${this.primaryPath}.bak`;
    this.lockPath = `${this.primaryPath}.lock`;
  }

  private async readLockInfo(nowMs = Date.now()): Promise<{
    exists: boolean;
    stale: boolean;
    body: LockFileBody | null;
  }> {
    if (!existsSync(this.lockPath)) {
      return { exists: false, stale: false, body: null };
    }
    try {
      const raw = await readFile(this.lockPath, "utf8");
      const body = JSON.parse(raw) as LockFileBody;
      const exp = Date.parse(body.expiresAt);
      const stale = !Number.isFinite(exp) || exp <= nowMs;
      return { exists: true, stale, body };
    } catch {
      const st = await stat(this.lockPath).catch(() => null);
      const stale = !st || nowMs - st.mtimeMs > 30_000;
      return { exists: true, stale, body: null };
    }
  }

  /**
   * Acquires an exclusive writer lease using atomic O_CREAT|O_EXCL lock creation.
   * Rejects a second concurrent writer immediately with `CheckpointLockConflictError`.
   */
  async acquireWriterLock(
    writerId: string,
    options?: { leaseMs?: number; nowMs?: number },
  ): Promise<{ writerId: string; release: () => Promise<void> }> {
    await mkdir(this.stateDir, { recursive: true });
    const nowMs = options?.nowMs ?? Date.now();
    const leaseMs = options?.leaseMs ?? 30_000;
    const body: LockFileBody = {
      writerId,
      pid: process.pid,
      acquiredAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + leaseMs).toISOString(),
    };

    try {
      const handle = await open(this.lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
      try {
        await handle.writeFile(JSON.stringify(body), "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "EEXIST") {
        const current = await this.readLockInfo(nowMs);
        throw new CheckpointLockConflictError(current.body?.writerId ?? null);
      }
      throw err;
    }

    let released = false;
    return {
      writerId,
      release: async () => {
        if (released) return;
        released = true;
        const current = await this.readLockInfo();
        if (current.exists && (!current.body || current.body.writerId === writerId)) {
          await rm(this.lockPath, { force: true });
        }
      },
    };
  }

  private async readVerifiedFile(filePath: string): Promise<CheckpointPayload | null> {
    if (!existsSync(filePath)) return null;
    try {
      const raw = await readFile(filePath, "utf8");
      return parseAndVerifyEnvelope(raw);
    } catch {
      return null;
    }
  }

  /**
   * Commits a checkpoint under exclusive writer lock + monotonic epoch fencing + `.bak` shadow copy.
   */
  async commitCheckpoint(input: {
    writerId: string;
    expectedEpoch: number;
    runId: string;
    status: CheckpointLifecycleStatus;
    completedStepIds: string[];
    pendingStepIds: string[];
    lastStepId: string | null;
    nowIso?: string;
    leaseMs?: number;
  }): Promise<CheckpointPayload> {
    const lease = await this.acquireWriterLock(input.writerId, { leaseMs: input.leaseMs });
    try {
      const existing = await this.readVerifiedFile(this.primaryPath);
      if (existsSync(this.primaryPath) && !existing) {
        throw new CheckpointCorruptError(
          "CHECKPOINT_CORRUPT: الملف الأساسي تالف — يلزم تشغيل الاستئناف اليدوي قبل أي كتابة جديدة.",
        );
      }
      const currentEpoch = existing?.epoch ?? 0;
      if (input.expectedEpoch !== currentEpoch) {
        throw new CheckpointEpochConflictError(input.expectedEpoch, currentEpoch);
      }

      // Preserve verified backup BEFORE replacing primary
      if (existing) {
        const backupEnv: CheckpointEnvelope = {
          schemaVersion: 1,
          payload: existing,
          sha256: computePayloadDigest(existing),
        };
        await atomicWriteFileWithSync(this.backupPath, JSON.stringify(backupEnv, null, 2));
      }

      const nextPayload: CheckpointPayload = {
        runId: input.runId,
        revision: (existing?.revision ?? 0) + 1,
        epoch: currentEpoch + 1,
        writerId: input.writerId,
        status: input.status,
        completedStepIds: Array.from(new Set(input.completedStepIds)),
        pendingStepIds: input.pendingStepIds.filter(id => !input.completedStepIds.includes(id)),
        lastStepId: input.lastStepId,
        updatedAt: input.nowIso ?? new Date().toISOString(),
        resumeAudit: existing?.resumeAudit ?? [],
      };
      const nextEnv: CheckpointEnvelope = {
        schemaVersion: 1,
        payload: nextPayload,
        sha256: computePayloadDigest(nextPayload),
      };
      await atomicWriteFileWithSync(this.primaryPath, JSON.stringify(nextEnv, null, 2));
      return structuredClone(nextPayload);
    } finally {
      await lease.release();
    }
  }

  /**
   * 100% READ-ONLY automated monitor check (K06):
   * Inspects primary/backup integrity, stale locks, and stale heartbeats WITHOUT ever mutating
   * files, clearing locks, or auto-resuming interrupted work.
   */
  async inspectCheckpointHealth(options?: {
    nowMs?: number;
    maxStaleHeartbeatMs?: number;
  }): Promise<CheckpointHealthReport> {
    const nowMs = options?.nowMs ?? Date.now();
    const maxStaleMs = options?.maxStaleHeartbeatMs ?? 120_000;

    const primaryExists = existsSync(this.primaryPath);
    const backupExists = existsSync(this.backupPath);
    const primary = primaryExists ? await this.readVerifiedFile(this.primaryPath) : null;
    const backup = backupExists ? await this.readVerifiedFile(this.backupPath) : null;
    const lock = await this.readLockInfo(nowMs);

    const activePayload = primary ?? backup;
    const updatedMs = activePayload ? Date.parse(activePayload.updatedAt) : Number.NaN;
    const heartbeatStale =
      Boolean(activePayload) &&
      activePayload!.status === "running" &&
      (!Number.isFinite(updatedMs) || nowMs - updatedMs > maxStaleMs);

    const stateSummary = activePayload
      ? {
          runId: activePayload.runId,
          revision: activePayload.revision,
          epoch: activePayload.epoch,
          status: activePayload.status,
          completedCount: activePayload.completedStepIds.length,
          pendingCount: activePayload.pendingStepIds.length,
          updatedAt: activePayload.updatedAt,
        }
      : null;

    if (!primaryExists && !backupExists) {
      return {
        monitorMode: "read_only_automated_monitor",
        mutatedState: false,
        healthy: false,
        primaryValid: false,
        backupValid: false,
        lockHeld: lock.exists,
        lockStale: lock.stale,
        lockHolderWriterId: lock.body?.writerId ?? null,
        heartbeatStale: false,
        stateSummary: null,
        issueCode: "missing",
        recommendedActionAr: "لا توجد نقطة استئناف محفوظة بعد.",
      };
    }

    if (primaryExists && !primary) {
      if (backup) {
        return {
          monitorMode: "read_only_automated_monitor",
          mutatedState: false,
          healthy: false,
          primaryValid: false,
          backupValid: true,
          lockHeld: lock.exists,
          lockStale: lock.stale,
          lockHolderWriterId: lock.body?.writerId ?? null,
          heartbeatStale,
          stateSummary,
          issueCode: "primary_corrupt_backup_available",
          recommendedActionAr:
            "نقطة الاستئناف الأساسية تالفة والنسخة الاحتياطية سليمة — شغّل الاستئناف اليدوي (manualResumeCheckpoint) لاستعادة آخر حالة سليمة دون تدخل آلي صامت.",
        };
      }
      return {
        monitorMode: "read_only_automated_monitor",
        mutatedState: false,
        healthy: false,
        primaryValid: false,
        backupValid: false,
        lockHeld: lock.exists,
        lockStale: lock.stale,
        lockHolderWriterId: lock.body?.writerId ?? null,
        heartbeatStale: false,
        stateSummary: null,
        issueCode: "both_corrupt",
        recommendedActionAr:
          "تعذر التحقق من سلامة نقطة الاستئناف والنسخة الاحتياطية — يلزم تدخل بشري ومراجعة السجلات قبل إعادة التشغيل.",
      };
    }

    if (lock.exists && lock.stale) {
      return {
        monitorMode: "read_only_automated_monitor",
        mutatedState: false,
        healthy: false,
        primaryValid: true,
        backupValid: Boolean(backup),
        lockHeld: true,
        lockStale: true,
        lockHolderWriterId: lock.body?.writerId ?? null,
        heartbeatStale,
        stateSummary,
        issueCode: "stale_lock_detected",
        recommendedActionAr:
          "رُصد قفل كاتب منتهي الصلاحية بعد انقطاع — شغّل الاستئناف اليدوي لفك القفل بأمان واستكمال الخطوات المتبقية فقط.",
      };
    }

    if (heartbeatStale) {
      return {
        monitorMode: "read_only_automated_monitor",
        mutatedState: false,
        healthy: false,
        primaryValid: true,
        backupValid: Boolean(backup),
        lockHeld: lock.exists,
        lockStale: lock.stale,
        lockHolderWriterId: lock.body?.writerId ?? null,
        heartbeatStale: true,
        stateSummary,
        issueCode: "stale_heartbeat",
        recommendedActionAr:
          "توقفت نبضة الكاتب عن التحديث — تحقق من حالة العملية ثم نفّذ الاستئناف اليدوي.",
      };
    }

    return {
      monitorMode: "read_only_automated_monitor",
      mutatedState: false,
      healthy: true,
      primaryValid: true,
      backupValid: Boolean(backup),
      lockHeld: lock.exists,
      lockStale: false,
      lockHolderWriterId: lock.body?.writerId ?? null,
      heartbeatStale: false,
      stateSummary,
      issueCode: "ok",
      recommendedActionAr: "الحالة سليمة.",
    };
  }

  /**
   * Explicit operator-initiated manual resume (K06):
   * - Requires `mode: "manual_resume"` and non-empty `operatorId`.
   * - Refuses to hijack a non-stale active writer lock.
   * - Clears ONLY stale locks left by crashed writers.
   * - Recovers deterministically from verified `.bak` if primary is corrupt, bumps epoch, and appends manual audit trail.
   */
  async manualResumeCheckpoint(input: {
    mode: "manual_resume";
    operatorId: string;
    reasonAr: string;
    nowMs?: number;
  }): Promise<ManualResumeResult> {
    if (input.mode !== "manual_resume") {
      throw new Error("MANUAL_RESUME_REQUIRED: يجب تشغيل الاستئناف بصيغة manual_resume صراحةً.");
    }
    if (!input.operatorId.trim()) {
      throw new Error("OPERATOR_ID_REQUIRED: معرّف المشغّل مطلوب لتوثيق الاستئناف اليدوي.");
    }
    const nowMs = input.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const lock = await this.readLockInfo(nowMs);
    let staleLockCleared = false;
    if (lock.exists) {
      if (!lock.stale) {
        throw new CheckpointLockConflictError(
          lock.body?.writerId ?? null,
          "لا يمكن الاستئناف اليدوي أثناء وجود كاتب نشط ساري الصلاحية.",
        );
      }
      await rm(this.lockPath, { force: true });
      staleLockCleared = true;
    }

    const lease = await this.acquireWriterLock(`manual-resume:${input.operatorId.trim()}`, { nowMs });
    try {
      const primary = await this.readVerifiedFile(this.primaryPath);
      const backup = await this.readVerifiedFile(this.backupPath);

      let recoveredFrom: "primary" | "backup";
      let basePayload: CheckpointPayload;
      let restoredPrimaryFromBackup = false;

      if (primary) {
        recoveredFrom = "primary";
        basePayload = primary;
      } else if (backup) {
        recoveredFrom = "backup";
        basePayload = backup;
        restoredPrimaryFromBackup = true;
      } else {
        throw new CheckpointCorruptError(
          "CHECKPOINT_CORRUPT: تعذر الاستئناف اليدوي لأن الملف الأساسي والنسخة الاحتياطية تالفان أو مفقودان.",
        );
      }

      const resumedPayload: CheckpointPayload = {
        ...basePayload,
        revision: basePayload.revision + 1,
        epoch: basePayload.epoch + 1,
        writerId: `manual-resume:${input.operatorId.trim()}`,
        status: basePayload.pendingStepIds.length > 0 ? "paused_for_manual_resume" : "completed",
        updatedAt: nowIso,
        resumeAudit: [
          ...basePayload.resumeAudit,
          {
            mode: "manual_resume",
            operatorId: input.operatorId.trim(),
            recoveredFrom,
            reasonAr: input.reasonAr.trim() || "استئناف يدوي بعد انقطاع الكاتب",
            at: nowIso,
          },
        ],
      };

      const env: CheckpointEnvelope = {
        schemaVersion: 1,
        payload: resumedPayload,
        sha256: computePayloadDigest(resumedPayload),
      };
      await atomicWriteFileWithSync(this.primaryPath, JSON.stringify(env, null, 2));
      await atomicWriteFileWithSync(this.backupPath, JSON.stringify(env, null, 2));

      return {
        mode: "manual_resume",
        recoveredFrom,
        staleLockCleared,
        restoredPrimaryFromBackup,
        checkpoint: structuredClone(resumedPayload),
      };
    } finally {
      await lease.release();
    }
  }
}

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CheckpointCorruptError,
  CheckpointEpochConflictError,
  CheckpointLockConflictError,
  ResilientCheckpointStore,
} from "./resilience-checkpoint";
import { UpgradeOrderService } from "./upgrade-service";
import {
  getNotificationPreferencesForUser,
  resetNotificationRuntimeStateForTests,
  simulateNotificationProcessRestartForTests,
  updateNotificationPreferencesForUser,
} from "./notification-db";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("R74-V02 (K06) — Writer Crash, Corrupt Checkpoint, 2 Concurrent Writers, Restart Recovery & Manual-vs-Monitor Separation", () => {
  it("survives real child-process writer crash mid-write leaving prior committed checkpoint 100% intact", async () => {
    const dir = makeTempDir("sers-k06-crash-");
    const store = new ResilientCheckpointStore(dir);

    // Commit valid step 1 checkpoint
    const committed = await store.commitCheckpoint({
      writerId: "writer-primary-1",
      expectedEpoch: 0,
      runId: "r74-run-crash",
      status: "running",
      completedStepIds: ["step-1"],
      pendingStepIds: ["step-2", "step-3"],
      lastStepId: "step-1",
    });
    expect(committed.revision).toBe(1);
    expect(committed.epoch).toBe(1);

    // Spawn a real child Node process that acquires a temp file write and crashes violently (process.exit(137)) before rename!
    const tmpCrashFile = `${store.primaryPath}.crashed-writer.tmp`;
    const exitCode = await new Promise<number | null>(resolve => {
      const child = spawn(
        process.execPath,
        [
          "-e",
          `const fs = require('node:fs');
           fs.writeFileSync(${JSON.stringify(tmpCrashFile)}, '{"schemaVersion":1,"payload":{"truncated":true', 'utf8');
           process.exit(137);`,
        ],
        { stdio: "ignore" },
      );
      child.once("exit", code => resolve(code));
    });
    expect(exitCode).toBe(137);

    // Primary checkpoint MUST remain 100% valid and readable after the crashed writer!
    const health = await store.inspectCheckpointHealth();
    expect(health.monitorMode).toBe("read_only_automated_monitor");
    expect(health.mutatedState).toBe(false);
    expect(health.healthy).toBe(true);
    expect(health.primaryValid).toBe(true);
    expect(health.stateSummary?.revision).toBe(1);
    expect(health.stateSummary?.completedCount).toBe(1);
    expect(health.stateSummary?.pendingCount).toBe(2);
  });

  it("detects corrupt primary checkpoint in read-only monitor WITHOUT mutating it, and recovers from verified .bak ONLY via manual resume", async () => {
    const dir = makeTempDir("sers-k06-corrupt-");
    const store = new ResilientCheckpointStore(dir);

    // Commit rev 1 then rev 2 so verified .bak holds rev 1
    await store.commitCheckpoint({
      writerId: "writer-1",
      expectedEpoch: 0,
      runId: "r74-run-corrupt",
      status: "running",
      completedStepIds: ["step-1"],
      pendingStepIds: ["step-2", "step-3"],
      lastStepId: "step-1",
    });
    await store.commitCheckpoint({
      writerId: "writer-1",
      expectedEpoch: 1,
      runId: "r74-run-corrupt",
      status: "running",
      completedStepIds: ["step-1", "step-2"],
      pendingStepIds: ["step-3"],
      lastStepId: "step-2",
    });

    // Corrupt the primary checkpoint (simulated disk bitrot / truncated write)
    const corruptPayload = "{corrupted_json_bytes_from_power_loss";
    writeFileSync(store.primaryPath, corruptPayload, "utf8");

    // 1. Automated monitor MUST detect corruption cleanly WITHOUT mutating disk state!
    const monitorReport = await store.inspectCheckpointHealth();
    expect(monitorReport.monitorMode).toBe("read_only_automated_monitor");
    expect(monitorReport.mutatedState).toBe(false);
    expect(monitorReport.healthy).toBe(false);
    expect(monitorReport.primaryValid).toBe(false);
    expect(monitorReport.backupValid).toBe(true);
    expect(monitorReport.issueCode).toBe("primary_corrupt_backup_available");
    // Verify monitor did NOT silently repair or alter the corrupt primary file!
    expect(readFileSync(store.primaryPath, "utf8")).toBe(corruptPayload);

    // 2. Normal automated writer refuses to blindly overwrite corrupt primary
    await expect(
      store.commitCheckpoint({
        writerId: "writer-2",
        expectedEpoch: 2,
        runId: "r74-run-corrupt",
        status: "running",
        completedStepIds: ["step-1", "step-2", "step-3"],
        pendingStepIds: [],
        lastStepId: "step-3",
      }),
    ).rejects.toThrow(CheckpointCorruptError);

    // 3. Explicit operator manual resume recovers cleanly from verified .bak and logs manual_resume audit entry
    const resumed = await store.manualResumeCheckpoint({
      mode: "manual_resume",
      operatorId: "ops-reviewer-1",
      reasonAr: "استعادة يدوية من النسخة الاحتياطية بعد رصد تلف الملف الأساسي",
    });
    expect(resumed.mode).toBe("manual_resume");
    expect(resumed.recoveredFrom).toBe("backup");
    expect(resumed.restoredPrimaryFromBackup).toBe(true);
    expect(resumed.checkpoint.completedStepIds).toEqual(["step-1"]);
    expect(resumed.checkpoint.pendingStepIds).toEqual(["step-2", "step-3"]);
    expect(resumed.checkpoint.resumeAudit).toHaveLength(1);
    expect(resumed.checkpoint.resumeAudit[0]).toMatchObject({
      mode: "manual_resume",
      operatorId: "ops-reviewer-1",
      recoveredFrom: "backup",
    });

    // 4. Both primary AND backup corrupt -> monitor reports both_corrupt & manual resume throws CheckpointCorruptError
    writeFileSync(store.primaryPath, "BROKEN-PRIMARY", "utf8");
    writeFileSync(store.backupPath, "BROKEN-BACKUP", "utf8");
    const bothBad = await store.inspectCheckpointHealth();
    expect(bothBad.issueCode).toBe("both_corrupt");
    expect(bothBad.healthy).toBe(false);
    await expect(
      store.manualResumeCheckpoint({
        mode: "manual_resume",
        operatorId: "ops-reviewer-1",
        reasonAr: "محاولة استعادة على ملفين تالفين",
      }),
    ).rejects.toThrow(CheckpointCorruptError);
  });

  it("fences 2 concurrent writers with exclusive lock & monotonic epoch (zero split-brain or silent lost updates)", async () => {
    const dir = makeTempDir("sers-k06-concurrent-");
    const store = new ResilientCheckpointStore(dir);

    // Writer A holds the exclusive lock -> Writer B MUST immediately fail with CheckpointLockConflictError
    const leaseA = await store.acquireWriterLock("writer-A");
    try {
      await expect(store.acquireWriterLock("writer-B")).rejects.toThrow(CheckpointLockConflictError);
    } finally {
      await leaseA.release();
    }

    // Two concurrent commits racing on expectedEpoch=0 -> strictly ONE succeeds, ONE fails cleanly!
    const [res1, res2] = await Promise.allSettled([
      store.commitCheckpoint({
        writerId: "writer-A",
        expectedEpoch: 0,
        runId: "r74-race",
        status: "running",
        completedStepIds: ["step-A"],
        pendingStepIds: ["step-B"],
        lastStepId: "step-A",
      }),
      store.commitCheckpoint({
        writerId: "writer-B",
        expectedEpoch: 0,
        runId: "r74-race",
        status: "running",
        completedStepIds: ["step-B"],
        pendingStepIds: ["step-A"],
        lastStepId: "step-B",
      }),
    ]);

    const fulfilled = [res1, res2].filter(r => r.status === "fulfilled");
    const rejected = [res1, res2].filter(r => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const err = (rejected[0] as PromiseRejectedResult).reason;
    expect(err instanceof CheckpointLockConflictError || err instanceof CheckpointEpochConflictError).toBe(true);

    // Final checkpoint is strictly consistent (epoch 1, valid SHA-256)
    const health = await store.inspectCheckpointHealth();
    expect(health.healthy).toBe(true);
    expect(health.stateSummary?.epoch).toBe(1);
  });

  it("recovers across test-env restart (checkpoint + durable upgrade orders + notification prefs) and keeps stale-lock monitor strictly read-only", async () => {
    const dir = makeTempDir("sers-k06-restart-");
    const storeBefore = new ResilientCheckpointStore(dir);
    const t0 = Date.parse("2026-12-24T12:00:00Z");

    await storeBefore.commitCheckpoint({
      writerId: "writer-pre-restart",
      expectedEpoch: 0,
      runId: "r74-restart-run",
      status: "running",
      completedStepIds: ["wave-0", "wave-1"],
      pendingStepIds: ["wave-2"],
      lastStepId: "wave-1",
      nowIso: new Date(t0).toISOString(),
    });

    // Simulate a writer that died while holding a lease (stale lock left on disk!)
    await storeBefore.acquireWriterLock("crashed-writer-pid", { nowMs: t0, leaseMs: 10_000 });

    // Simulated full process/test-env restart with a fresh store instance 60s later
    const storeAfterRestart = new ResilientCheckpointStore(dir);
    const tLater = t0 + 60_000;

    // Automated monitor detects stale lock WITHOUT deleting or clearing it!
    const monitorAfterRestart = await storeAfterRestart.inspectCheckpointHealth({ nowMs: tLater });
    expect(monitorAfterRestart.healthy).toBe(false);
    expect(monitorAfterRestart.lockHeld).toBe(true);
    expect(monitorAfterRestart.lockStale).toBe(true);
    expect(monitorAfterRestart.issueCode).toBe("stale_lock_detected");
    expect(monitorAfterRestart.mutatedState).toBe(false);

    // Explicit manual resume clears stale lock & resumes ONLY remaining step ("wave-2")
    const manual = await storeAfterRestart.manualResumeCheckpoint({
      mode: "manual_resume",
      operatorId: "qa-operator",
      reasonAr: "استئناف يدوي بعد إعادة تشغيل بيئة الاختبار",
      nowMs: tLater,
    });
    expect(manual.staleLockCleared).toBe(true);
    expect(manual.checkpoint.completedStepIds).toEqual(["wave-0", "wave-1"]);
    expect(manual.checkpoint.pendingStepIds).toEqual(["wave-2"]);

    // Verify durable UpgradeOrderService + Notification prefs survive process restart cleanly too!
    const orderFile = path.join(dir, "upgrade-orders.json");
    const upg1 = new UpgradeOrderService({ storageFilePath: orderFile });
    const created = upg1.createOrder({
      customerId: "u-restart",
      schoolContext: "مدرسة الاستعادة",
      track: "hybrid_google_sites",
      templateLabel: "الإطار الرسمي للترقية",
      sourceWorkIds: [11],
      userConfirmed: true,
    });
    const upg2 = new UpgradeOrderService({ storageFilePath: orderFile });
    expect(upg2.getOrder(created.orderId)?.orderRef).toBe(created.orderRef);

    const notifFile = path.join(dir, "notif-state.json");
    process.env.SERS_NOTIFICATION_STATE_FILE = notifFile;
    try {
      resetNotificationRuntimeStateForTests();
      updateNotificationPreferencesForUser(777, {
        remindersEnabled: false,
        quietHoursEnabled: true,
        quietHoursStart: "22:00",
        quietHoursEnd: "07:00",
      });
      simulateNotificationProcessRestartForTests();
      expect(getNotificationPreferencesForUser(777)).toMatchObject({
        remindersEnabled: false,
        quietHoursEnabled: true,
        quietHoursStart: "22:00",
        quietHoursEnd: "07:00",
      });
    } finally {
      resetNotificationRuntimeStateForTests();
      delete process.env.SERS_NOTIFICATION_STATE_FILE;
    }
  });
});

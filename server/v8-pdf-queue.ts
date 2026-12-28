/**
 * SERS v8.2-S14 — Bounded Anti-OOM PDF Render Queue.
 *
 * Prevents Chromium/Puppeteer out-of-memory crashes under concurrent peak load
 * (e.g. Saudi Faris / ETEC submission week) by enforcing:
 * - `maxConcurrent = 2` active PDF renders at any instant
 * - `maxQueueSize = 24` waiting jobs (rejects overflow immediately with
 *   `PDF_QUEUE_OVERLOADED` backpressure error instead of buffering unbounded jobs)
 * - Per-job timeout (`25_000 ms` default) with automatic slot recovery on timeout
 * - Live RSS / V8 heap telemetry (`getPdfQueueStats()`)
 * - Graceful drain & pending job cancellation
 */

import { randomUUID } from "node:crypto";

// ─── Constants ───────────────────────────────────────────────────────────────

export const DEFAULT_PDF_QUEUE_MAX_CONCURRENT = 2 as const;
export const DEFAULT_PDF_QUEUE_MAX_QUEUE_SIZE = 24 as const;
export const DEFAULT_PDF_QUEUE_TIMEOUT_MS = 25_000 as const;

// ─── Errors ──────────────────────────────────────────────────────────────────

export class PdfQueueOverloadedError extends Error {
  readonly code = "PDF_QUEUE_OVERLOADED" as const;
  readonly statusCode = 503 as const;

  constructor(
    public readonly active: number,
    public readonly pending: number,
    public readonly maxQueueSize: number,
  ) {
    super(
      `PDF_QUEUE_OVERLOADED: طابور توليد ملفات PDF مزدحم حالياً (${active} نشط / ${pending} من أصل ${maxQueueSize})، يُرجى إعادة المحاولة بعد لحظات`,
    );
    this.name = "PdfQueueOverloadedError";
  }
}

export class PdfQueueTimeoutError extends Error {
  readonly code = "PDF_QUEUE_TIMEOUT" as const;
  readonly statusCode = 504 as const;

  constructor(public readonly timeoutMs: number, public readonly jobId: string) {
    super(
      `PDF_QUEUE_TIMEOUT: تجاوزت عملية توليد PDF المهلة المحددة (${timeoutMs}ms)`,
    );
    this.name = "PdfQueueTimeoutError";
  }
}

export class PdfQueueCancelledError extends Error {
  readonly code = "PDF_QUEUE_CANCELLED" as const;
  readonly statusCode = 499 as const;

  constructor(message = "PDF_QUEUE_CANCELLED: تم إلغاء مهمة توليد PDF") {
    super(message);
    this.name = "PdfQueueCancelledError";
  }
}

export class PdfQueueDrainingError extends Error {
  readonly code = "PDF_QUEUE_DRAINING" as const;
  readonly statusCode = 503 as const;

  constructor(
    message = "PDF_QUEUE_DRAINING: طابور توليد PDF في وضع التفريغ التدريجي ولا يقبل مهام جديدة",
  ) {
    super(message);
    this.name = "PdfQueueDrainingError";
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

export interface PdfRenderQueueOptions {
  readonly maxConcurrent?: number;
  readonly maxQueueSize?: number;
  readonly timeoutMs?: number;
}

export interface PdfRenderJobContext {
  readonly jobId: string;
  readonly signal: AbortSignal;
  readonly label?: string;
}

export interface PdfRenderEnqueueOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly label?: string;
}

export type PdfQueueHealthStatus = "healthy" | "busy" | "overloaded";

export interface PdfQueueStats {
  readonly active: number;
  readonly pending: number;
  readonly completed: number;
  readonly failed: number;
  readonly rejected: number;
  readonly timedOut: number;
  readonly cancelled: number;
  readonly maxConcurrent: number;
  readonly maxQueueSize: number;
  readonly timeoutMs: number;
  readonly draining: boolean;
  readonly heapUsedMb: number;
  readonly heapTotalMb: number;
  readonly rssMb: number;
  readonly healthStatus: PdfQueueHealthStatus;
}

export interface PdfQueueDrainResult {
  readonly drained: boolean;
  readonly cancelledPending: number;
  readonly remainingActive: number;
}

interface QueuedPdfJob {
  readonly jobId: string;
  readonly label?: string;
  readonly timeoutMs: number;
  readonly externalSignal?: AbortSignal;
  readonly onExternalAbort?: () => void;
  readonly start: () => void;
  readonly cancel: (error: Error) => void;
}

// ─── PdfRenderQueue Implementation ───────────────────────────────────────────

function bytesToRoundedMb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

export class PdfRenderQueue {
  readonly maxConcurrent: number;
  readonly maxQueueSize: number;
  readonly defaultTimeoutMs: number;

  private active = 0;
  private completed = 0;
  private failed = 0;
  private rejected = 0;
  private timedOut = 0;
  private cancelled = 0;
  private draining = false;
  private pending: QueuedPdfJob[] = [];
  private drainWaiters: Array<() => void> = [];

  constructor(options: PdfRenderQueueOptions = {}) {
    const maxConcurrent = options.maxConcurrent ?? DEFAULT_PDF_QUEUE_MAX_CONCURRENT;
    const maxQueueSize = options.maxQueueSize ?? DEFAULT_PDF_QUEUE_MAX_QUEUE_SIZE;
    const timeoutMs = options.timeoutMs ?? DEFAULT_PDF_QUEUE_TIMEOUT_MS;

    if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new Error("PdfRenderQueue: maxConcurrent must be a positive integer");
    }
    if (!Number.isSafeInteger(maxQueueSize) || maxQueueSize < 0) {
      throw new Error("PdfRenderQueue: maxQueueSize must be a non-negative integer");
    }
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 10) {
      throw new Error("PdfRenderQueue: timeoutMs must be >= 10 ms");
    }

    this.maxConcurrent = maxConcurrent;
    this.maxQueueSize = maxQueueSize;
    this.defaultTimeoutMs = timeoutMs;
  }

  enqueue<T>(
    task: (ctx: PdfRenderJobContext) => Promise<T>,
    options: PdfRenderEnqueueOptions = {},
  ): Promise<T> {
    if (this.draining) {
      this.rejected += 1;
      return Promise.reject(new PdfQueueDrainingError());
    }

    if (options.signal?.aborted) {
      this.cancelled += 1;
      return Promise.reject(new PdfQueueCancelledError());
    }

    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 10) {
      return Promise.reject(new Error("PdfRenderQueue: job timeoutMs must be >= 10 ms"));
    }

    if (this.active >= this.maxConcurrent && this.pending.length >= this.maxQueueSize) {
      this.rejected += 1;
      return Promise.reject(
        new PdfQueueOverloadedError(this.active, this.pending.length, this.maxQueueSize),
      );
    }

    const jobId = `pdf-${randomUUID().slice(0, 12)}`;

    return new Promise<T>((resolve, reject) => {
      const controller = new AbortController();
      let settled = false;
      let started = false;
      let slotReleased = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const cleanupListeners = () => {
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        if (options.signal && onExternalAbort) {
          options.signal.removeEventListener("abort", onExternalAbort);
        }
      };

      const releaseSlotOnce = () => {
        if (!started || slotReleased) return;
        slotReleased = true;
        this.active = Math.max(0, this.active - 1);
        this.pump();
        this.notifyDrainWaitersIfIdle();
      };

      const settleResolve = (value: T) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        this.completed += 1;
        releaseSlotOnce();
        resolve(value);
      };

      const settleReject = (
        err: unknown,
        kind: "failed" | "timedOut" | "cancelled" = "failed",
      ) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        if (kind === "timedOut") {
          this.timedOut += 1;
        } else if (kind === "cancelled") {
          this.cancelled += 1;
        } else {
          this.failed += 1;
        }
        releaseSlotOnce();
        reject(err);
      };

      const onExternalAbort = () => {
        const cancelErr = new PdfQueueCancelledError();
        if (!started) {
          this.pending = this.pending.filter(item => item !== job);
          settleReject(cancelErr, "cancelled");
          this.notifyDrainWaitersIfIdle();
          return;
        }
        controller.abort(cancelErr);
        settleReject(cancelErr, "cancelled");
      };

      if (options.signal) {
        options.signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      const job: QueuedPdfJob = {
        jobId,
        label: options.label,
        timeoutMs,
        externalSignal: options.signal,
        onExternalAbort,
        cancel: (error: Error) => {
          settleReject(error, "cancelled");
        },
        start: () => {
          if (settled) return;
          started = true;
          this.active += 1;

          timer = setTimeout(() => {
            const timeoutErr = new PdfQueueTimeoutError(timeoutMs, jobId);
            controller.abort(timeoutErr);
            // Release execution slot on timeout so a stuck renderer cannot
            // permanently starve the queue. `slotReleased` prevents double-release
            // if the underlying promise later settles.
            settleReject(timeoutErr, "timedOut");
          }, timeoutMs);
          timer.unref?.();

          Promise.resolve()
            .then(() =>
              task({
                jobId,
                signal: controller.signal,
                label: options.label,
              }),
            )
            .then(
              value => {
                settleResolve(value);
              },
              err => {
                if (err instanceof PdfQueueCancelledError) {
                  settleReject(err, "cancelled");
                } else if (err instanceof PdfQueueTimeoutError) {
                  settleReject(err, "timedOut");
                } else {
                  settleReject(err, "failed");
                }
              },
            );
        },
      };

      if (this.active < this.maxConcurrent) {
        job.start();
      } else {
        this.pending.push(job);
      }
    });
  }

  /** Cancels all queued (not yet started) jobs cleanly. */
  cancelPending(reason?: string): number {
    const toCancel = this.pending.splice(0, this.pending.length);
    const err = new PdfQueueCancelledError(
      reason ?? "PDF_QUEUE_CANCELLED: تم إلغاء المهام المنتظرة في طابور PDF",
    );
    for (const job of toCancel) {
      job.cancel(err);
    }
    this.notifyDrainWaitersIfIdle();
    return toCancel.length;
  }

  /**
   * Transitions the queue into draining mode (rejects new enqueues) and waits
   * for active (and optionally pending) jobs to finish up to `timeoutMs`.
   */
  async drain(options?: {
    cancelPending?: boolean;
    timeoutMs?: number;
  }): Promise<PdfQueueDrainResult> {
    this.draining = true;
    let cancelledPending = 0;
    if (options?.cancelPending) {
      cancelledPending = this.cancelPending();
    }

    if (this.active === 0 && this.pending.length === 0) {
      return { drained: true, cancelledPending, remainingActive: 0 };
    }

    const drainTimeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const drained = await new Promise<boolean>(resolve => {
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.drainWaiters = this.drainWaiters.filter(w => w !== onIdle);
        resolve(ok);
      };
      const onIdle = () => finish(true);
      this.drainWaiters.push(onIdle);
      const timer = setTimeout(() => finish(false), drainTimeoutMs);
      timer.unref?.();
    });

    return {
      drained,
      cancelledPending,
      remainingActive: this.active,
    };
  }

  /** Re-enables enqueuing after a graceful drain (useful for worker restart/tests). */
  reopen(): void {
    this.draining = false;
  }

  getStats(): PdfQueueStats {
    const mem = process.memoryUsage();
    const healthStatus: PdfQueueHealthStatus =
      this.draining || this.pending.length >= Math.max(1, Math.floor(this.maxQueueSize * 0.8))
        ? "overloaded"
        : this.active >= this.maxConcurrent || this.pending.length > 0
          ? "busy"
          : "healthy";

    return {
      active: this.active,
      pending: this.pending.length,
      completed: this.completed,
      failed: this.failed,
      rejected: this.rejected,
      timedOut: this.timedOut,
      cancelled: this.cancelled,
      maxConcurrent: this.maxConcurrent,
      maxQueueSize: this.maxQueueSize,
      timeoutMs: this.defaultTimeoutMs,
      draining: this.draining,
      heapUsedMb: bytesToRoundedMb(mem.heapUsed),
      heapTotalMb: bytesToRoundedMb(mem.heapTotal),
      rssMb: bytesToRoundedMb(mem.rss),
      healthStatus,
    };
  }

  private pump(): void {
    while (this.active < this.maxConcurrent && this.pending.length > 0) {
      const next = this.pending.shift();
      if (next) {
        next.start();
      }
    }
  }

  private notifyDrainWaitersIfIdle(): void {
    if (this.active === 0 && this.pending.length === 0 && this.drainWaiters.length > 0) {
      const waiters = this.drainWaiters.splice(0, this.drainWaiters.length);
      for (const waiter of waiters) {
        waiter();
      }
    }
  }
}

// ─── Process Singleton ───────────────────────────────────────────────────────

export const sersPdfQueue = new PdfRenderQueue({
  maxConcurrent: DEFAULT_PDF_QUEUE_MAX_CONCURRENT,
  maxQueueSize: DEFAULT_PDF_QUEUE_MAX_QUEUE_SIZE,
  timeoutMs: DEFAULT_PDF_QUEUE_TIMEOUT_MS,
});

export function getPdfQueueStats(): PdfQueueStats {
  return sersPdfQueue.getStats();
}

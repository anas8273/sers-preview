/**
 * SERS v8.2-S11 — Node.js `worker_threads` Timetable Solver Worker & Runner
 *
 * Executes CPU-bound CSP + Kempe-Chain + LNS solving and Mid-Term Repair off the main
 * Express/tRPC event loop with strict V8 heap caps and deterministic timeouts.
 *
 * Works cleanly in ALL runtimes:
 *  - Dev (`tsx watch`) & Vitest: spawns a real `node:worker_threads` `Worker` bootstrapped
 *    via `tsx/esm/api` (`tsImport`) loading `server/v8-timetable-solver-core.ts`.
 *  - Production (`dist/index.js`): spawns a compiled sibling `v8-timetable-solver.worker.js`
 *    when present, or `tsx/esm/api` if source tree is present, or gracefully yields via
 *    `setImmediate` if running in a stripped single-file bundle without `devDependencies`.
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, threadId, workerData } from "node:worker_threads";
import {
  MAX_SOLVER_TIME_MS,
  type KempeSwapInput,
  type KempeSwapOutput,
  type MidTermRepairInput,
  type MidTermRepairOutput,
  type SolveTimetableInput,
  type SolveTimetableOutput,
  type SolverWorkerRequest,
  type SolverWorkerResponse,
} from "../shared/hs-tracks-solver-contracts";
import {
  applyKempeChainSwap,
  repairTimetableMidTerm,
  solveTimetableCspLns,
} from "./v8-timetable-solver-core";

export interface TimetableSolverWorkerOptions {
  /** Maximum wall-clock wait in ms before terminating the worker thread. */
  timeoutMs?: number;
}

export type TimetableSolverWorkerResult = SolverWorkerResponse & {
  readonly workerThreadId?: number;
  readonly executedInWorker?: boolean;
};

/**
 * Pure dispatcher executed inside the worker thread (or fallback path).
 */
export function executeSolverWorkerRequest(
  request: SolverWorkerRequest,
  executedInWorker = false,
): SolverWorkerResponse {
  try {
    if (request.kind === "solve") {
      const result = solveTimetableCspLns(request.payload);
      return {
        ok: true,
        kind: "solve",
        result: {
          ...result,
          stats: {
            ...result.stats,
            executedInWorker,
          },
        },
      };
    }
    if (request.kind === "midterm_repair") {
      const result = repairTimetableMidTerm(request.payload);
      return {
        ok: true,
        kind: "midterm_repair",
        result: {
          ...result,
          executedInWorker,
        },
      };
    }
    if (request.kind === "kempe_swap") {
      const result = applyKempeChainSwap(request.payload);
      return {
        ok: true,
        kind: "kempe_swap",
        result,
      };
    }
    return { ok: false, errorMessage: "نوع طلب المحرك غير مدعوم." };
  } catch (err) {
    return {
      ok: false,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

// Direct worker-thread entry when launched as a compiled JS/TS worker script
if (
  !isMainThread &&
  parentPort &&
  workerData &&
  typeof workerData === "object" &&
  (workerData as { __sersSolverWorker?: boolean }).__sersSolverWorker === true
) {
  const req = (workerData as { request: SolverWorkerRequest }).request;
  const response = executeSolverWorkerRequest(req, true);
  parentPort.postMessage({
    ...response,
    workerThreadId: threadId,
    executedInWorker: true,
  });
}

// Inline CommonJS bootstrap executed inside a real Node.js `worker_threads` Worker
// using `tsx/esm/api` so TypeScript modules resolve cleanly under Vitest, tsx, and Node 22.
const TS_WORKER_EVAL_BOOTSTRAP = `
const { parentPort, workerData, threadId } = require("node:worker_threads");
const { tsImport } = require("tsx/esm/api");
const { coreUrl, request } = workerData;

tsImport(coreUrl, __filename)
  .then((core) => {
    let response;
    if (request.kind === "solve") {
      const result = core.solveTimetableCspLns(request.payload);
      response = {
        ok: true,
        kind: "solve",
        result: {
          ...result,
          stats: {
            ...result.stats,
            executedInWorker: true,
          },
        },
        workerThreadId: threadId,
        executedInWorker: true,
      };
    } else if (request.kind === "midterm_repair") {
      const result = core.repairTimetableMidTerm(request.payload);
      response = {
        ok: true,
        kind: "midterm_repair",
        result: {
          ...result,
          executedInWorker: true,
        },
        workerThreadId: threadId,
        executedInWorker: true,
      };
    } else if (request.kind === "kempe_swap") {
      const result = core.applyKempeChainSwap(request.payload);
      response = {
        ok: true,
        kind: "kempe_swap",
        result,
        workerThreadId: threadId,
        executedInWorker: true,
      };
    } else {
      response = { ok: false, errorMessage: "نوع طلب المحرك غير مدعوم.", workerThreadId: threadId, executedInWorker: true };
    }
    parentPort.postMessage(response);
  })
  .catch((err) => {
    parentPort.postMessage({
      ok: false,
      errorMessage: err && err.message ? err.message : String(err),
      workerThreadId: threadId,
      executedInWorker: true,
    });
  });
`;

function resolveWorkerLaunchTarget():
  | { mode: "compiled_file"; filePath: string }
  | { mode: "ts_eval"; coreUrl: string }
  | { mode: "in_process" } {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const cwd = process.cwd();

  // 1. Check compiled JS worker bundle (production build alongside dist/index.js)
  const compiledCandidates = [
    path.join(thisDir, "v8-timetable-solver.worker.js"),
    path.join(thisDir, "v8-timetable-solver.worker.mjs"),
    path.join(cwd, "dist", "v8-timetable-solver.worker.js"),
  ];
  for (const candidate of compiledCandidates) {
    if (fs.existsSync(candidate)) {
      return { mode: "compiled_file", filePath: candidate };
    }
  }

  // 2. Check TypeScript source core + resolvable `tsx/esm/api` (dev, Vitest, full server deploy)
  const tsCoreCandidates = [
    path.join(thisDir, "v8-timetable-solver-core.ts"),
    path.join(cwd, "server", "v8-timetable-solver-core.ts"),
  ];
  const coreTsPath = tsCoreCandidates.find(p => fs.existsSync(p));
  if (coreTsPath) {
    try {
      const req = createRequire(import.meta.url);
      req.resolve("tsx/esm/api");
      return { mode: "ts_eval", coreUrl: pathToFileURL(coreTsPath).href };
    } catch {
      // `tsx` not installed in stripped production image -> fall through cleanly
    }
  }

  return { mode: "in_process" };
}

/**
 * Spawns a real Node.js `worker_threads` Worker with bounded timeout and V8 heap limits
 * to run CSP+Kempe+LNS timetable solving, Kempe swaps, or Mid-Term Repair without
 * blocking the main Node.js event loop.
 */
export async function runTimetableSolverInWorker(
  request: SolverWorkerRequest,
  options: TimetableSolverWorkerOptions = {},
): Promise<TimetableSolverWorkerResult> {
  const timeoutMs = Math.max(
    500,
    Math.min(MAX_SOLVER_TIME_MS + 5_000, Math.floor(options.timeoutMs ?? MAX_SOLVER_TIME_MS + 2_000)),
  );

  const launchTarget = resolveWorkerLaunchTarget();

  if (launchTarget.mode === "in_process") {
    return new Promise(resolve => {
      setImmediate(() => {
        const resp = executeSolverWorkerRequest(request, false);
        resolve({ ...resp, executedInWorker: false });
      });
    });
  }

  return new Promise<TimetableSolverWorkerResult>(resolve => {
    const resourceLimits = {
      maxOldGenerationSizeMb: 256,
      maxYoungGenerationSizeMb: 32,
    };

    let worker: Worker;
    try {
      worker =
        launchTarget.mode === "compiled_file"
          ? new Worker(launchTarget.filePath, {
              workerData: { __sersSolverWorker: true, request },
              resourceLimits,
            })
          : new Worker(TS_WORKER_EVAL_BOOTSTRAP, {
              eval: true,
              workerData: { coreUrl: launchTarget.coreUrl, request },
              resourceLimits,
            });
    } catch (err) {
      // Defensive fallback if Worker creation fails in a restricted environment
      const resp = executeSolverWorkerRequest(request, false);
      resolve({
        ...resp,
        executedInWorker: false,
      });
      return;
    }

    let settled = false;
    const finish = (result: TimetableSolverWorkerResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().then(
        () => resolve(result),
        () => resolve(result),
      );
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        errorMessage: `انتهت المهلة الزمنية لمحرك الجدولة (${timeoutMs} مللي ثانية) وتم إيقاف العامل بأمان.`,
        executedInWorker: true,
      });
    }, timeoutMs);

    worker.once("message", (msg: TimetableSolverWorkerResult) => {
      if (msg && typeof msg === "object" && "ok" in msg) {
        finish({
          ...msg,
          executedInWorker: true,
        });
      } else {
        finish({
          ok: false,
          errorMessage: "استجابة غير صالحة من عامل محرك الجدولة.",
          executedInWorker: true,
        });
      }
    });

    worker.once("error", err => {
      finish({
        ok: false,
        errorMessage: err instanceof Error ? err.message : String(err),
        executedInWorker: true,
      });
    });

    worker.once("exit", code => {
      if (!settled) {
        finish({
          ok: false,
          errorMessage: `توقف عامل محرك الجدولة بشكل غير متوقع (رمز الخروج ${code}).`,
          executedInWorker: true,
        });
      }
    });
  });
}

// ─── Typed Convenience Wrappers for tRPC Router ──────────────────────────────

export async function runSolveTimetableInWorker(
  payload: SolveTimetableInput,
  options?: TimetableSolverWorkerOptions,
): Promise<SolveTimetableOutput> {
  const resp = await runTimetableSolverInWorker({ kind: "solve", payload }, options);
  if (!resp.ok || resp.kind !== "solve") {
    throw new Error(resp.ok ? "استجابة محرك غير متطابقة." : resp.errorMessage);
  }
  return resp.result;
}

export async function runMidTermRepairInWorker(
  payload: MidTermRepairInput,
  options?: TimetableSolverWorkerOptions,
): Promise<MidTermRepairOutput> {
  const resp = await runTimetableSolverInWorker({ kind: "midterm_repair", payload }, options);
  if (!resp.ok || resp.kind !== "midterm_repair") {
    throw new Error(resp.ok ? "استجابة محرك غير متطابقة." : resp.errorMessage);
  }
  return resp.result;
}

export async function runKempeSwapInWorker(
  payload: KempeSwapInput,
  options?: TimetableSolverWorkerOptions,
): Promise<KempeSwapOutput> {
  const resp = await runTimetableSolverInWorker({ kind: "kempe_swap", payload }, options);
  if (!resp.ok || resp.kind !== "kempe_swap") {
    throw new Error(resp.ok ? "استجابة محرك غير متطابقة." : resp.errorMessage);
  }
  return resp.result;
}

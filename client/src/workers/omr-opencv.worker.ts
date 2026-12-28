/**
 * SERS v8.1-S6 — 100% On-Device OMR WebWorker (`omr-opencv.worker.ts`)
 *
 * Strictly Offline / Zero-Cloud-Upload PDPL Architecture:
 *   - ZERO network calls (`fetch` / `XMLHttpRequest` / remote `importScripts` are never used).
 *   - Runs `shared/omr-cv-core.ts` deterministically on local RGBA pixel buffers.
 *   - Supports an optional locally-bundled OpenCV.js WASM module (`self.cv`) with strict
 *     `try / finally` Mat `.delete()` disposal so 30+ consecutive scans leak 0 WASM memory.
 *   - Decodes the sheet header QR payload locally via bundled `jsqr` when present.
 */

import jsQR from "jsqr";
import {
  omrQrPayloadSchema,
  type OmrChoiceCount,
  type OmrCvScanResult,
  type OmrFormCode,
  type OmrQrPayload,
  type OmrSheetLayout,
} from "../../../shared/omr-contracts";
import {
  runWithOpenCvMatScope,
  scanOmrSheetBuffer,
  type OmrOpenCvMat,
  type OmrOpenCvModule,
  type OmrScanOptions,
} from "../../../shared/omr-cv-core";

export type OmrWorkerEngineKind = "opencv_wasm" | "pure_ts_deterministic";

export interface OmrWorkerScanPayload {
  readonly width: number;
  readonly height: number;
  /** Raw RGBA pixel bytes (transferred or copied; never retained after scan). */
  readonly buffer: ArrayBuffer;
  readonly sheetLayout: OmrSheetLayout;
  readonly questionCount: number;
  readonly choiceCount: OmrChoiceCount;
  readonly assessmentId?: number;
  readonly formCode?: OmrFormCode;
  readonly studentCode?: string;
  readonly sheetNonce?: string;
  readonly decodeQr?: boolean;
  readonly skipFiducialDetection?: boolean;
}

export type OmrWorkerRequest =
  | { readonly type: "init"; readonly requestId: string }
  | { readonly type: "ping"; readonly requestId: string }
  | { readonly type: "scan"; readonly requestId: string; readonly payload: OmrWorkerScanPayload };

export type OmrWorkerResponse =
  | {
      readonly type: "ready";
      readonly requestId: string;
      readonly engine: OmrWorkerEngineKind;
      readonly offlineGuaranteed: true;
      readonly scansProcessed: number;
    }
  | {
      readonly type: "pong";
      readonly requestId: string;
      readonly engine: OmrWorkerEngineKind;
      readonly scansProcessed: number;
      readonly activeWasmMats: number;
    }
  | {
      readonly type: "result";
      readonly requestId: string;
      readonly engine: OmrWorkerEngineKind;
      readonly result: OmrCvScanResult;
      readonly qrDecoded: OmrQrPayload | null;
      readonly scansProcessed: number;
      readonly activeWasmMats: number;
    }
  | {
      readonly type: "error";
      readonly requestId: string;
      readonly message: string;
      readonly activeWasmMats: number;
    };

// ─── Local OpenCV.js WASM Bridge (Zero CDN, Strict Mat Lifecycle Accounting) ─

interface WorkerRuntimeState {
  scansProcessed: number;
  activeWasmMats: number;
  customOpenCv: OmrOpenCvModule | null;
}

const runtimeState: WorkerRuntimeState = {
  scansProcessed: 0,
  activeWasmMats: 0,
  customOpenCv: null,
};

function isValidOpenCvModule(candidate: unknown): candidate is OmrOpenCvModule {
  if (!candidate || typeof candidate !== "object") return false;
  const cv = candidate as Partial<OmrOpenCvModule>;
  return (
    typeof cv.Mat === "function" &&
    typeof cv.matFromImageData === "function" &&
    typeof cv.matFromArray === "function" &&
    typeof cv.cvtColor === "function" &&
    typeof cv.getPerspectiveTransform === "function" &&
    typeof cv.warpPerspective === "function"
  );
}

/**
 * Wraps a locally initialized OpenCV.js module to guarantee Mat accounting and strict disposal.
 * Never loads WASM from any network/CDN URL.
 */
function resolveLocalOpenCvModule(): OmrOpenCvModule | null {
  if (runtimeState.customOpenCv && isValidOpenCvModule(runtimeState.customOpenCv)) {
    return runtimeState.customOpenCv;
  }
  const globalCv = (globalThis as { cv?: unknown }).cv;
  if (isValidOpenCvModule(globalCv)) {
    return globalCv;
  }
  return null;
}

export function attachLocalOpenCvModule(cv: OmrOpenCvModule | null): void {
  runtimeState.customOpenCv = cv;
}

export function getOmrWorkerStats(): Readonly<{
  scansProcessed: number;
  activeWasmMats: number;
  engine: OmrWorkerEngineKind;
}> {
  return {
    scansProcessed: runtimeState.scansProcessed,
    activeWasmMats: runtimeState.activeWasmMats,
    engine: resolveLocalOpenCvModule() ? "opencv_wasm" : "pure_ts_deterministic",
  };
}

function createAccountingOpenCvProxy(rawCv: OmrOpenCvModule): OmrOpenCvModule {
  const wrapMat = <M extends OmrOpenCvMat>(mat: M): M => {
    runtimeState.activeWasmMats += 1;
    let disposed = false;
    const originalDelete = mat.delete.bind(mat);
    return new Proxy(mat, {
      get(target, prop, receiver) {
        if (prop === "delete") {
          return () => {
            if (disposed) return;
            disposed = true;
            try {
              originalDelete();
            } finally {
              runtimeState.activeWasmMats = Math.max(0, runtimeState.activeWasmMats - 1);
            }
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
  };

  const TrackedMat = function (this: unknown) {
    return wrapMat(new rawCv.Mat());
  } as unknown as new () => OmrOpenCvMat;

  return {
    Mat: TrackedMat,
    Size: rawCv.Size,
    Scalar: rawCv.Scalar,
    CV_32FC2: rawCv.CV_32FC2,
    COLOR_RGBA2GRAY: rawCv.COLOR_RGBA2GRAY,
    INTER_LINEAR: rawCv.INTER_LINEAR,
    BORDER_CONSTANT: rawCv.BORDER_CONSTANT,
    matFromArray: (r, c, t, arr) => wrapMat(rawCv.matFromArray(r, c, t, arr)),
    matFromImageData: img => wrapMat(rawCv.matFromImageData(img)),
    cvtColor: (src, dst, code) => rawCv.cvtColor(src, dst, code),
    getPerspectiveTransform: (src, dst) => wrapMat(rawCv.getPerspectiveTransform(src, dst)),
    warpPerspective: (src, dst, m, dsize, flags, borderMode, borderValue) =>
      rawCv.warpPerspective(src, dst, m, dsize, flags, borderMode, borderValue),
  };
}

function tryDecodeLocalQr(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): OmrQrPayload | null {
  try {
    const decoded = jsQR(rgba, width, height, { inversionAttempts: "dontInvert" });
    if (!decoded?.data) return null;
    const parsedJson = JSON.parse(decoded.data) as unknown;
    const validated = omrQrPayloadSchema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

/**
 * Pure request dispatcher callable directly in unit tests AND from the WebWorker `message` handler.
 * Guarantees zero retained pixel buffers and strict `try / finally` WASM Mat cleanup.
 */
export function processOmrWorkerRequest(request: OmrWorkerRequest): OmrWorkerResponse {
  const localCv = resolveLocalOpenCvModule();
  const engine: OmrWorkerEngineKind = localCv ? "opencv_wasm" : "pure_ts_deterministic";

  if (request.type === "init") {
    // Verify OpenCV Mat scope sanity if local WASM is attached
    if (localCv) {
      const trackedCv = createAccountingOpenCvProxy(localCv);
      runWithOpenCvMatScope(trackedCv, track => {
        track(new trackedCv.Mat());
      });
    }
    return {
      type: "ready",
      requestId: request.requestId,
      engine,
      offlineGuaranteed: true,
      scansProcessed: runtimeState.scansProcessed,
    };
  }

  if (request.type === "ping") {
    return {
      type: "pong",
      requestId: request.requestId,
      engine,
      scansProcessed: runtimeState.scansProcessed,
      activeWasmMats: runtimeState.activeWasmMats,
    };
  }

  if (request.type === "scan") {
    const { payload } = request;
    let rgbaView: Uint8ClampedArray | null = null;
    try {
      if (
        !Number.isInteger(payload.width) ||
        !Number.isInteger(payload.height) ||
        payload.width < 32 ||
        payload.height < 32
      ) {
        throw new Error("أبعاد الصورة غير صالحة لمعالجة ورقة التظليل.");
      }

      const expectedBytes = payload.width * payload.height * 4;
      if (!(payload.buffer instanceof ArrayBuffer) || payload.buffer.byteLength < expectedBytes) {
        throw new Error("مخزن البكسلات RGBA غير مكتمل.");
      }

      rgbaView = new Uint8ClampedArray(payload.buffer, 0, expectedBytes);

      const qrDecoded =
        payload.decodeQr !== false
          ? tryDecodeLocalQr(rgbaView, payload.width, payload.height)
          : null;

      const trackedCv = localCv ? createAccountingOpenCvProxy(localCv) : null;
      const scanOptions: OmrScanOptions = {
        sheetLayout: qrDecoded?.sheetLayout ?? payload.sheetLayout,
        questionCount: qrDecoded?.questionCount ?? payload.questionCount,
        choiceCount: qrDecoded?.choiceCount ?? payload.choiceCount,
        assessmentId: qrDecoded?.assessmentId ?? payload.assessmentId,
        formCode: qrDecoded?.formCode ?? payload.formCode ?? "A",
        studentCode: qrDecoded?.studentCode ?? payload.studentCode,
        sheetNonce: qrDecoded?.sheetNonce ?? payload.sheetNonce,
        qrPayload: qrDecoded,
        openCv: trackedCv,
        skipFiducialDetection: payload.skipFiducialDetection,
      };

      const result = scanOmrSheetBuffer(
        { width: payload.width, height: payload.height, data: rgbaView },
        scanOptions,
      );

      runtimeState.scansProcessed += 1;

      return {
        type: "result",
        requestId: request.requestId,
        engine,
        result,
        qrDecoded,
        scansProcessed: runtimeState.scansProcessed,
        activeWasmMats: runtimeState.activeWasmMats,
      };
    } catch (err) {
      return {
        type: "error",
        requestId: request.requestId,
        message: err instanceof Error ? err.message : "فشلت المعالجة المحلية لورقة التظليل.",
        activeWasmMats: runtimeState.activeWasmMats,
      };
    } finally {
      // Drop pixel reference immediately so GC reclaims image memory right away
      rgbaView = null;
    }
  }

  return {
    type: "error",
    requestId: "unknown",
    message: "نوع رسالة العامل غير مدعوم.",
    activeWasmMats: runtimeState.activeWasmMats,
  };
}

// Wire browser DedicatedWorkerGlobalScope listener only when executing inside a WebWorker context
const workerScope =
  typeof self !== "undefined" &&
  typeof (self as unknown as { postMessage?: unknown }).postMessage === "function" &&
  typeof (self as unknown as { document?: unknown }).document === "undefined"
    ? (self as unknown as {
        addEventListener: (
          type: "message",
          listener: (event: MessageEvent<OmrWorkerRequest>) => void,
        ) => void;
        postMessage: (message: OmrWorkerResponse) => void;
      })
    : null;

if (workerScope) {
  workerScope.addEventListener("message", event => {
    const response = processOmrWorkerRequest(event.data);
    workerScope.postMessage(response);
  });
}

/**
 * SERS v8.1-S6 — 100% On-Device Deterministic OMR Computer Vision Core
 *
 * Shared pure-TypeScript CV pipeline executable identically in BOTH:
 *   - Browser WebWorker (`client/src/workers/omr-opencv.worker.ts`) — offline, zero CDN, zero cloud upload
 *   - Node.js (`server/v8-s6-omr-cv-stress.test.ts` & PDF-to-CV verification)
 *
 * Also acts as the SINGLE SOURCE OF TRUTH for RTL Arabic sheet geometry (`computeOmrSheetGeometry`),
 * shared directly by `server/omr-pdf-renderer.ts` so printed PDF sheets and the CV scanner agree
 * to sub-millimeter precision across A4 (60/30 questions) and A5 (25/15 questions) layouts.
 */

import {
  getOmrChoiceLabels,
  OMR_AUTO_ACCEPT_CONFIDENCE,
  OMR_MAX_QUESTIONS,
  OMR_MIN_QUESTIONS,
  OMR_SHEET_LAYOUT_SPECS,
  type OmrBubbleStatus,
  type OmrChoiceCount,
  type OmrCvScanResult,
  type OmrFormCode,
  type OmrQrPayload,
  type OmrScannedQuestionAnswer,
  type OmrSheetLayout,
} from "./omr-contracts";

// ─── Geometry & Coordinate System (Single Source of Truth) ───────────────────

export interface Point2D {
  x: number;
  y: number;
}

export interface OmrBubbleGeometry {
  readonly questionNumber: number;
  readonly columnIndex: number;
  readonly rowIndex: number;
  readonly choiceIndex: number;
  readonly choiceLabel: string;
  /** Normalized horizontal coordinate inside fiducial bounding box [0..1] (left to right). */
  readonly u: number;
  /** Normalized vertical coordinate inside fiducial bounding box [0..1] (top to bottom). */
  readonly v: number;
  /** Normalized radius relative to fiducialWidthMm / fiducialHeightMm. */
  readonly radiusU: number;
  readonly radiusV: number;
  /** Absolute page coordinates in mm (left-to-right, top-to-bottom). */
  readonly xMm: number;
  readonly yMm: number;
  readonly radiusMm: number;
}

export interface OmrTimingMarkGeometry {
  readonly rowIndex: number;
  readonly v: number;
  readonly yMm: number;
  readonly leftXMm: number;
  readonly rightXMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

export interface OmrStudentIdBubbleGeometry {
  readonly digitColumn: number; // 0..3 (left-to-right numeric order)
  readonly digitValue: number; // 0..9
  readonly u: number;
  readonly v: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly radiusMm: number;
}

export interface OmrSheetGeometry {
  readonly sheetLayout: OmrSheetLayout;
  readonly pageSize: "A4" | "A5";
  readonly pageWidthMm: number;
  readonly pageHeightMm: number;
  readonly fiducialMarginMm: number;
  readonly fiducialSizeMm: number;
  readonly fiducialInnerHoleRatio: number;
  readonly fiducialOriginXMm: number;
  readonly fiducialOriginYMm: number;
  readonly fiducialWidthMm: number;
  readonly fiducialHeightMm: number;
  readonly fiducialCentersMm: Readonly<{
    tl: Point2D;
    tr: Point2D;
    br: Point2D;
    bl: Point2D;
  }>;
  readonly pxPerMm: number;
  readonly canonicalWidth: number;
  readonly canonicalHeight: number;
  readonly questionCount: number;
  readonly choiceCount: OmrChoiceCount;
  readonly columns: number;
  readonly rowsPerColumn: number;
  readonly gridTopMm: number;
  readonly gridBottomMm: number;
  readonly gridLeftMm: number;
  readonly gridRightMm: number;
  readonly bubbleRadiusMm: number;
  readonly bubbles: readonly OmrBubbleGeometry[];
  readonly timingMarks: readonly OmrTimingMarkGeometry[];
  readonly leftTimingTrackU: number;
  readonly rightTimingTrackU: number;
  readonly hasStudentIdBubbles: boolean;
  readonly studentIdBubbles: readonly OmrStudentIdBubbleGeometry[];
}

export function computeOmrSheetGeometry(params: {
  sheetLayout: OmrSheetLayout;
  questionCount: number;
  choiceCount: OmrChoiceCount;
}): OmrSheetGeometry {
  const spec = OMR_SHEET_LAYOUT_SPECS[params.sheetLayout];
  if (!spec) {
    throw new Error(`Unsupported OMR sheet layout: ${String(params.sheetLayout)}`);
  }
  const questionCount = Math.max(
    OMR_MIN_QUESTIONS,
    Math.min(Math.min(OMR_MAX_QUESTIONS, spec.maxQuestions), Math.floor(params.questionCount)),
  );
  const choiceCount: OmrChoiceCount = params.choiceCount === 5 ? 5 : 4;
  const choiceLabels = getOmrChoiceLabels(choiceCount);

  const isA4 = spec.pageSize === "A4";
  const pageWidthMm = isA4 ? 210 : 148;
  const pageHeightMm = isA4 ? 297 : 210;
  const fiducialMarginMm = isA4 ? 12 : 9;
  const fiducialSizeMm = isA4 ? 8 : 6.4;
  const fiducialInnerHoleRatio = 0.45; // Top-left fiducial has inner white square for orientation detection

  const fiducialOriginXMm = fiducialMarginMm;
  const fiducialOriginYMm = fiducialMarginMm;
  const fiducialWidthMm = pageWidthMm - 2 * fiducialMarginMm;
  const fiducialHeightMm = pageHeightMm - 2 * fiducialMarginMm;

  const pxPerMm = 5;
  const canonicalWidth = Math.round(fiducialWidthMm * pxPerMm);
  const canonicalHeight = Math.round(fiducialHeightMm * pxPerMm);

  const fiducialCentersMm = {
    tl: { x: fiducialOriginXMm, y: fiducialOriginYMm },
    tr: { x: fiducialOriginXMm + fiducialWidthMm, y: fiducialOriginYMm },
    br: { x: fiducialOriginXMm + fiducialWidthMm, y: fiducialOriginYMm + fiducialHeightMm },
    bl: { x: fiducialOriginXMm, y: fiducialOriginYMm + fiducialHeightMm },
  } as const;

  // Vertical bands (in mm from top of page)
  const gridTopMm = isA4 ? 92 : 66;
  const gridBottomMm = isA4 ? 268 : 190;
  const sideTrackInsetMm = isA4 ? 4.5 : 3.5;
  const gridLeftMm = fiducialOriginXMm + sideTrackInsetMm + (isA4 ? 5 : 3.5);
  const gridRightMm = fiducialOriginXMm + fiducialWidthMm - sideTrackInsetMm - (isA4 ? 5 : 3.5);

  const columns = spec.columns;
  const rowsPerColumn = spec.rowsPerColumn;
  const colGapMm = columns === 1 ? 0 : columns === 2 ? (isA4 ? 12 : 7) : 7.5;
  const totalGridWidthMm = gridRightMm - gridLeftMm;
  const colWidthMm = (totalGridWidthMm - colGapMm * (columns - 1)) / columns;

  const rowPitchMm = (gridBottomMm - gridTopMm) / rowsPerColumn;
  const bubbleRadiusMm =
    params.sheetLayout === "a4_60_rtl"
      ? choiceCount === 5
        ? 2.25
        : 2.5
      : params.sheetLayout === "a4_30_rtl"
        ? 2.85
        : params.sheetLayout === "a5_25_rtl"
          ? choiceCount === 5
            ? 2.0
            : 2.25
          : 2.55;

  const qNumBandMm = isA4 ? (columns === 3 ? 9.5 : 13) : columns === 2 ? 8.5 : 13;
  const bubblesSpanMm = colWidthMm - qNumBandMm - 2;
  const bubbleStepMm = bubblesSpanMm / choiceCount;

  const bubbles: OmrBubbleGeometry[] = [];
  for (let q = 1; q <= questionCount; q += 1) {
    const columnIndex = Math.floor((q - 1) / rowsPerColumn);
    const rowIndex = (q - 1) % rowsPerColumn;
    if (columnIndex >= columns) break;

    // RTL Column Ordering: columnIndex 0 is RIGHTMOST, increasing leftward
    const colRightXMm = gridRightMm - columnIndex * (colWidthMm + colGapMm);
    const firstChoiceCenterXMm = colRightXMm - qNumBandMm - bubbleStepMm * 0.5;
    const rowCenterYMm = gridTopMm + (rowIndex + 0.5) * rowPitchMm;

    for (let c = 0; c < choiceCount; c += 1) {
      // RTL Choice Ordering: choice 0 ('أ') is RIGHTMOST, choice 3/4 ('د'/'هـ') is LEFTMOST
      const xMm = firstChoiceCenterXMm - c * bubbleStepMm;
      const yMm = rowCenterYMm;
      const u = (xMm - fiducialOriginXMm) / fiducialWidthMm;
      const v = (yMm - fiducialOriginYMm) / fiducialHeightMm;
      bubbles.push({
        questionNumber: q,
        columnIndex,
        rowIndex,
        choiceIndex: c,
        choiceLabel: choiceLabels[c] ?? String(c + 1),
        u,
        v,
        radiusU: bubbleRadiusMm / fiducialWidthMm,
        radiusV: bubbleRadiusMm / fiducialHeightMm,
        xMm,
        yMm,
        radiusMm: bubbleRadiusMm,
      });
    }
  }

  const timingMarkWidthMm = isA4 ? 3.2 : 2.5;
  const timingMarkHeightMm = isA4 ? 1.8 : 1.5;
  const leftTrackCenterXMm = fiducialOriginXMm + sideTrackInsetMm * 0.65;
  const rightTrackCenterXMm = fiducialOriginXMm + fiducialWidthMm - sideTrackInsetMm * 0.65;
  const timingMarks: OmrTimingMarkGeometry[] = [];
  for (let rowIndex = 0; rowIndex < rowsPerColumn; rowIndex += 1) {
    const yMm = gridTopMm + (rowIndex + 0.5) * rowPitchMm;
    timingMarks.push({
      rowIndex,
      v: (yMm - fiducialOriginYMm) / fiducialHeightMm,
      yMm,
      leftXMm: leftTrackCenterXMm,
      rightXMm: rightTrackCenterXMm,
      widthMm: timingMarkWidthMm,
      heightMm: timingMarkHeightMm,
    });
  }

  // Optional compact 4-digit Student Numeric ID bubbles on A4 header (center-left of header, beside QR)
  const studentIdBubbles: OmrStudentIdBubbleGeometry[] = [];
  const hasStudentIdBubbles = isA4;
  if (hasStudentIdBubbles) {
    // 4 digit columns × 10 rows (0..9) placed neatly inside header y=[40..84mm], x=[52..78mm]
    const idStartXMm = 54;
    const idStepXMm = 6.2;
    const idStartYMm = 45.5;
    const idStepYMm = 3.9;
    const idRadiusMm = 1.45;
    for (let dCol = 0; dCol < 4; dCol += 1) {
      for (let dVal = 0; dVal < 10; dVal += 1) {
        const xMm = idStartXMm + dCol * idStepXMm;
        const yMm = idStartYMm + dVal * idStepYMm;
        studentIdBubbles.push({
          digitColumn: dCol,
          digitValue: dVal,
          u: (xMm - fiducialOriginXMm) / fiducialWidthMm,
          v: (yMm - fiducialOriginYMm) / fiducialHeightMm,
          xMm,
          yMm,
          radiusMm: idRadiusMm,
        });
      }
    }
  }

  return {
    sheetLayout: params.sheetLayout,
    pageSize: spec.pageSize,
    pageWidthMm,
    pageHeightMm,
    fiducialMarginMm,
    fiducialSizeMm,
    fiducialInnerHoleRatio,
    fiducialOriginXMm,
    fiducialOriginYMm,
    fiducialWidthMm,
    fiducialHeightMm,
    fiducialCentersMm,
    pxPerMm,
    canonicalWidth,
    canonicalHeight,
    questionCount,
    choiceCount,
    columns,
    rowsPerColumn,
    gridTopMm,
    gridBottomMm,
    gridLeftMm,
    gridRightMm,
    bubbleRadiusMm,
    bubbles,
    timingMarks,
    leftTimingTrackU: (leftTrackCenterXMm - fiducialOriginXMm) / fiducialWidthMm,
    rightTimingTrackU: (rightTrackCenterXMm - fiducialOriginXMm) / fiducialWidthMm,
    hasStudentIdBubbles,
    studentIdBubbles,
  };
}

// ─── Optional OpenCV.js WASM Acceleration Hook (Zero-CDN, Zero-Leak) ─────────

export interface OmrOpenCvMat {
  readonly rows: number;
  readonly cols: number;
  readonly data: Uint8Array;
  delete(): void;
}

export interface OmrOpenCvModule {
  Mat: new () => OmrOpenCvMat;
  Size: new (width: number, height: number) => unknown;
  Scalar: new (v0: number, v1?: number, v2?: number, v3?: number) => unknown;
  CV_32FC2: number;
  COLOR_RGBA2GRAY: number;
  INTER_LINEAR: number;
  BORDER_CONSTANT: number;
  matFromArray(rows: number, cols: number, type: number, array: number[]): OmrOpenCvMat;
  matFromImageData(imageData: { width: number; height: number; data: Uint8ClampedArray | Uint8Array }): OmrOpenCvMat;
  cvtColor(src: OmrOpenCvMat, dst: OmrOpenCvMat, code: number): void;
  getPerspectiveTransform(src: OmrOpenCvMat, dst: OmrOpenCvMat): OmrOpenCvMat;
  warpPerspective(
    src: OmrOpenCvMat,
    dst: OmrOpenCvMat,
    matrix: OmrOpenCvMat,
    dsize: unknown,
    flags: number,
    borderMode: number,
    borderValue: unknown,
  ): void;
}

/**
 * Tracks all allocated OpenCV WASM `Mat` objects inside a lexical scope and guarantees
 * `.delete()` on every single Mat in reverse allocation order inside `finally`.
 */
export function runWithOpenCvMatScope<T>(
  cv: OmrOpenCvModule,
  fn: (track: <M extends OmrOpenCvMat>(mat: M) => M) => T,
): T {
  const allocated: OmrOpenCvMat[] = [];
  const track = <M extends OmrOpenCvMat>(mat: M): M => {
    allocated.push(mat);
    return mat;
  };
  try {
    return fn(track);
  } finally {
    for (let i = allocated.length - 1; i >= 0; i -= 1) {
      try {
        allocated[i]?.delete();
      } catch {
        // Never allow a secondary disposal error to mask cleanup of remaining Mats
      }
    }
    allocated.length = 0;
  }
}

// ─── Image Buffer & Scan Option Types ────────────────────────────────────────

export interface OmrRgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array;
}

export interface OmrScanOptions {
  readonly sheetLayout: OmrSheetLayout;
  readonly questionCount: number;
  readonly choiceCount: OmrChoiceCount;
  readonly assessmentId?: number;
  readonly formCode?: OmrFormCode;
  readonly studentCode?: string;
  readonly sheetNonce?: string;
  readonly qrPayload?: OmrQrPayload | null;
  readonly openCv?: OmrOpenCvModule | null;
  /** Internal/test override when image is already canonically rectified. */
  readonly skipFiducialDetection?: boolean;
}

export interface OmrFiducialDetection {
  readonly detectedCount: number;
  readonly corners: readonly [Point2D, Point2D, Point2D, Point2D] | null;
  readonly orientationDeg: 0 | 90 | 180 | 270;
  readonly cornerScores: readonly [number, number, number, number];
}

// ─── Stage 1: Grayscale & Salt-and-Pepper Impulse Denoising ──────────────────

export function rgbaToGrayscale(image: OmrRgbaImage): Float32Array {
  const { width, height, data } = image;
  const total = width * height;
  if (data.length < total * 4) {
    throw new Error(`Invalid RGBA buffer length: expected >= ${total * 4}, got ${data.length}`);
  }
  const gray = new Float32Array(total);
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    gray[i] = 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!;
  }
  return gray;
}

/**
 * Fast edge-preserving impulse filter: replaces isolated salt/pepper spikes (pixels far outside
 * their 4 cardinal neighbors) with the cardinal median, leaving crisp X-diagonals and bubble edges intact.
 */
export function removeImpulseNoise(
  gray: Float32Array,
  width: number,
  height: number,
  spikeDelta = 34,
): Float32Array {
  const out = new Float32Array(gray);
  if (width < 3 || height < 3) return out;

  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const c = gray[idx]!;
      const n = gray[idx - width]!;
      const s = gray[idx + width]!;
      const w = gray[idx - 1]!;
      const e = gray[idx + 1]!;

      const minN = Math.min(n, s, w, e);
      const maxN = Math.max(n, s, w, e);
      if (c < minN - spikeDelta || c > maxN + spikeDelta) {
        // Median of 4 neighbors = average of middle two
        const sum = n + s + w + e;
        out[idx] = (sum - minN - maxN) * 0.5;
      }
    }
  }
  return out;
}

// ─── Stage 2: Local Adaptive Illumination & Shadow Normalization ─────────────

/**
 * Estimates the local paper white-point across coarse tiles (88th percentile per tile, immune to
 * dark bubbles/text AND sparse salt noise) and bilinearly divides the grayscale image by that
 * background surface so heavy uneven lighting gradients and cast shadows vanish cleanly.
 */
export function normalizeIllumination(
  gray: Float32Array,
  width: number,
  height: number,
  tileSize = 32,
): Float32Array {
  const step = Math.max(12, Math.min(tileSize, Math.floor(Math.min(width, height) / 4) || 12));
  const cols = Math.max(1, Math.ceil(width / step));
  const rows = Math.max(1, Math.ceil(height / step));
  const bgGrid = new Float32Array(cols * rows);
  const hist = new Int32Array(256);

  for (let ty = 0; ty < rows; ty += 1) {
    const y0 = ty * step;
    const y1 = Math.min(height, y0 + step);
    for (let tx = 0; tx < cols; tx += 1) {
      const x0 = tx * step;
      const x1 = Math.min(width, x0 + step);
      hist.fill(0);
      let count = 0;
      for (let y = y0; y < y1; y += 1) {
        const rowOffset = y * width;
        for (let x = x0; x < x1; x += 1) {
          const bin = Math.max(0, Math.min(255, Math.round(gray[rowOffset + x]!)));
          hist[bin]! += 1;
          count += 1;
        }
      }
      const target = Math.max(1, Math.floor(count * 0.88));
      let acc = 0;
      let p88 = 235;
      for (let b = 0; b < 256; b += 1) {
        acc += hist[b]!;
        if (acc >= target) {
          p88 = b;
          break;
        }
      }
      bgGrid[ty * cols + tx] = Math.max(28, p88);
    }
  }

  // Light 3x3 smoothing on the coarse background grid to avoid blocky tile seams on curved shadows
  const smoothBg = new Float32Array(cols * rows);
  for (let ty = 0; ty < rows; ty += 1) {
    for (let tx = 0; tx < cols; tx += 1) {
      let sum = 0;
      let wSum = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = ty + dy;
        if (ny < 0 || ny >= rows) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = tx + dx;
          if (nx < 0 || nx >= cols) continue;
          const weight = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          sum += bgGrid[ny * cols + nx]! * weight;
          wSum += weight;
        }
      }
      smoothBg[ty * cols + tx] = sum / wSum;
    }
  }

  const out = new Float32Array(width * height);
  const invStep = 1 / step;
  for (let y = 0; y < height; y += 1) {
    const fy = y * invStep - 0.5;
    const ty0 = Math.max(0, Math.min(rows - 1, Math.floor(fy)));
    const ty1 = Math.min(rows - 1, ty0 + 1);
    const wy = Math.max(0, Math.min(1, fy - ty0));
    const rowOff = y * width;
    const gRow0 = ty0 * cols;
    const gRow1 = ty1 * cols;

    for (let x = 0; x < width; x += 1) {
      const fx = x * invStep - 0.5;
      const tx0 = Math.max(0, Math.min(cols - 1, Math.floor(fx)));
      const tx1 = Math.min(cols - 1, tx0 + 1);
      const wx = Math.max(0, Math.min(1, fx - tx0));

      const b00 = smoothBg[gRow0 + tx0]!;
      const b10 = smoothBg[gRow0 + tx1]!;
      const b01 = smoothBg[gRow1 + tx0]!;
      const b11 = smoothBg[gRow1 + tx1]!;
      const bg =
        (b00 * (1 - wx) + b10 * wx) * (1 - wy) +
        (b01 * (1 - wx) + b11 * wx) * wy;

      const norm = (gray[rowOff + x]! * 255) / Math.max(bg, 25);
      out[rowOff + x] = norm > 255 ? 255 : norm < 0 ? 0 : norm;
    }
  }

  return out;
}

// ─── Stage 3: Corner Fiducial Detection & Orientation Identification ─────────

interface CornerCandidate {
  x: number;
  y: number;
  width: number;
  height: number;
  area: number;
  score: number;
  innerCenterMean: number;
}

function findCornerFiducialInRoi(
  normGray: Float32Array,
  imgWidth: number,
  imgHeight: number,
  roiX0: number,
  roiY0: number,
  roiX1: number,
  roiY1: number,
  cornerAnchorX: number,
  cornerAnchorY: number,
): CornerCandidate | null {
  const rw = roiX1 - roiX0;
  const rh = roiY1 - roiY0;
  if (rw <= 8 || rh <= 8) return null;

  const visited = new Uint8Array(rw * rh);
  const queueX = new Int32Array(rw * rh);
  const queueY = new Int32Array(rw * rh);

  const imgArea = imgWidth * imgHeight;
  const minArea = Math.max(36, Math.floor(imgArea * 0.00014));
  const maxArea = Math.floor(imgArea * 0.014);
  const minSide = Math.max(6, Math.floor(Math.min(imgWidth, imgHeight) * 0.012));
  const maxSide = Math.floor(Math.min(imgWidth, imgHeight) * 0.12);
  const darkThreshold = 135;

  let best: CornerCandidate | null = null;
  const maxCornerDist = Math.hypot(rw, rh);

  for (let ly = 1; ly < rh - 1; ly += 1) {
    const gy = roiY0 + ly;
    const rowOff = gy * imgWidth;
    for (let lx = 1; lx < rw - 1; lx += 1) {
      const lIdx = ly * rw + lx;
      if (visited[lIdx]) continue;
      const val = normGray[rowOff + roiX0 + lx]!;
      if (val >= darkThreshold) continue;

      // Flood-fill 4-connected dark component
      let head = 0;
      let tail = 0;
      visited[lIdx] = 1;
      queueX[tail] = lx;
      queueY[tail] = ly;
      tail += 1;

      let minX = lx;
      let maxX = lx;
      let minY = ly;
      let maxY = ly;
      let area = 0;
      let weightSum = 0;
      let sumX = 0;
      let sumY = 0;
      let touchesRoiOuterEdge = false;

      while (head < tail) {
        const cx = queueX[head]!;
        const cy = queueY[head]!;
        head += 1;

        const gx = roiX0 + cx;
        const gy2 = roiY0 + cy;
        const darkness = Math.max(1, 255 - normGray[gy2 * imgWidth + gx]!);
        area += 1;
        weightSum += darkness;
        sumX += gx * darkness;
        sumY += gy2 * darkness;

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        if (gx <= 1 || gx >= imgWidth - 2 || gy2 <= 1 || gy2 >= imgHeight - 2) {
          touchesRoiOuterEdge = true;
        }

        // 4-neighbors
        const nx1 = cx - 1;
        if (nx1 >= 0) {
          const ni = cy * rw + nx1;
          if (!visited[ni] && normGray[gy2 * imgWidth + (roiX0 + nx1)]! < darkThreshold) {
            visited[ni] = 1;
            queueX[tail] = nx1;
            queueY[tail] = cy;
            tail += 1;
          }
        }
        const nx2 = cx + 1;
        if (nx2 < rw) {
          const ni = cy * rw + nx2;
          if (!visited[ni] && normGray[gy2 * imgWidth + (roiX0 + nx2)]! < darkThreshold) {
            visited[ni] = 1;
            queueX[tail] = nx2;
            queueY[tail] = cy;
            tail += 1;
          }
        }
        const ny1 = cy - 1;
        if (ny1 >= 0) {
          const ni = ny1 * rw + cx;
          if (!visited[ni] && normGray[(roiY0 + ny1) * imgWidth + gx]! < darkThreshold) {
            visited[ni] = 1;
            queueX[tail] = cx;
            queueY[tail] = ny1;
            tail += 1;
          }
        }
        const ny2 = cy + 1;
        if (ny2 < rh) {
          const ni = ny2 * rw + cx;
          if (!visited[ni] && normGray[(roiY0 + ny2) * imgWidth + gx]! < darkThreshold) {
            visited[ni] = 1;
            queueX[tail] = cx;
            queueY[tail] = ny2;
            tail += 1;
          }
        }
      }

      if (touchesRoiOuterEdge) continue;
      if (area < minArea || area > maxArea) continue;

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minSide || bh < minSide || bw > maxSide || bh > maxSide) continue;

      const aspect = bw / bh;
      if (aspect < 0.62 || aspect > 1.62) continue;

      const fillRatio = area / (bw * bh);
      // Solid rotated square (~0.68..1.0), hollow TL fiducial square (~0.52..0.85)
      if (fillRatio < 0.44 || fillRatio > 1.0) continue;

      const centerX = sumX / weightSum;
      const centerY = sumY / weightSum;

      // Quiet-zone brightness check on a ring around the bounding box
      const pad = Math.max(3, Math.round(Math.max(bw, bh) * 0.28));
      const qx0 = Math.max(0, Math.floor(roiX0 + minX - pad));
      const qx1 = Math.min(imgWidth - 1, Math.ceil(roiX0 + maxX + pad));
      const qy0 = Math.max(0, Math.floor(roiY0 + minY - pad));
      const qy1 = Math.min(imgHeight - 1, Math.ceil(roiY0 + maxY + pad));
      const innerX0 = roiX0 + minX - 1;
      const innerX1 = roiX0 + maxX + 1;
      const innerY0 = roiY0 + minY - 1;
      const innerY1 = roiY0 + maxY + 1;

      let ringSum = 0;
      let ringCount = 0;
      for (let ry = qy0; ry <= qy1; ry += 2) {
        const rOff = ry * imgWidth;
        for (let rx = qx0; rx <= qx1; rx += 2) {
          if (rx >= innerX0 && rx <= innerX1 && ry >= innerY0 && ry <= innerY1) continue;
          ringSum += normGray[rOff + rx]!;
          ringCount += 1;
        }
      }
      const quietMean = ringCount > 0 ? ringSum / ringCount : 0;
      if (quietMean < 185) continue;

      // Measure inner center patch luminance (for TL white-center orientation target)
      const innerRad = Math.max(1, Math.floor(Math.min(bw, bh) * 0.16));
      let centerSum = 0;
      let centerCnt = 0;
      const icx = Math.round(centerX);
      const icy = Math.round(centerY);
      for (let dy = -innerRad; dy <= innerRad; dy += 1) {
        const py = icy + dy;
        if (py < 0 || py >= imgHeight) continue;
        for (let dx = -innerRad; dx <= innerRad; dx += 1) {
          const px = icx + dx;
          if (px < 0 || px >= imgWidth) continue;
          centerSum += normGray[py * imgWidth + px]!;
          centerCnt += 1;
        }
      }
      const innerCenterMean = centerCnt > 0 ? centerSum / centerCnt : 0;

      const squareScore = 1 - Math.abs(1 - aspect);
      const quietScore = Math.min(1, (quietMean - 170) / 75);
      const dist = Math.hypot(centerX - cornerAnchorX, centerY - cornerAnchorY);
      const proximityScore = Math.max(0, 1 - dist / Math.max(1, maxCornerDist));
      const fillScore = Math.min(1, fillRatio / 0.8);

      const score = squareScore * 0.30 + quietScore * 0.28 + proximityScore * 0.27 + fillScore * 0.15;

      if (!best || score > best.score) {
        best = {
          x: centerX,
          y: centerY,
          width: bw,
          height: bh,
          area,
          score,
          innerCenterMean,
        };
      }
    }
  }

  return best;
}

export function detectCornerFiducials(
  normGray: Float32Array,
  width: number,
  height: number,
): OmrFiducialDetection {
  // Search outer 32% x 32% of each quadrant
  const rx = Math.floor(width * 0.32);
  const ry = Math.floor(height * 0.32);

  const rawTL = findCornerFiducialInRoi(normGray, width, height, 0, 0, rx, ry, 0, 0);
  const rawTR = findCornerFiducialInRoi(normGray, width, height, width - rx, 0, width, ry, width, 0);
  const rawBR = findCornerFiducialInRoi(
    normGray,
    width,
    height,
    width - rx,
    height - ry,
    width,
    height,
    width,
    height,
  );
  const rawBL = findCornerFiducialInRoi(normGray, width, height, 0, height - ry, rx, height, 0, height);

  const candidates = [rawTL, rawTR, rawBR, rawBL];
  const detectedCount = candidates.filter(Boolean).length;
  const cornerScores: [number, number, number, number] = [
    rawTL?.score ?? 0,
    rawTR?.score ?? 0,
    rawBR?.score ?? 0,
    rawBL?.score ?? 0,
  ];

  if (!rawTL || !rawTR || !rawBR || !rawBL) {
    return {
      detectedCount,
      corners: null,
      orientationDeg: 0,
      cornerScores,
    };
  }

  // Validate quadrilateral geometry: non-degenerate area (> 22% of image) and matching edge scales
  const pts: [CornerCandidate, CornerCandidate, CornerCandidate, CornerCandidate] = [
    rawTL,
    rawTR,
    rawBR,
    rawBL,
  ];
  const quadArea =
    0.5 *
    Math.abs(
      pts[0].x * pts[1].y -
        pts[1].x * pts[0].y +
        pts[1].x * pts[2].y -
        pts[2].x * pts[1].y +
        pts[2].x * pts[3].y -
        pts[3].x * pts[2].y +
        pts[3].x * pts[0].y -
        pts[0].x * pts[3].y,
    );
  if (quadArea < width * height * 0.20) {
    return {
      detectedCount: 0,
      corners: null,
      orientationDeg: 0,
      cornerScores,
    };
  }

  // Orientation detection: Top-Left fiducial has a bright white inner square, whereas TR/BR/BL are solid black
  const centerLuminances = pts.map(p => p.innerCenterMean);
  const sortedLum = [...centerLuminances].sort((a, b) => b - a);
  let orientationDeg: 0 | 90 | 180 | 270 = 0;
  let ordered: [Point2D, Point2D, Point2D, Point2D] = [
    { x: rawTL.x, y: rawTL.y },
    { x: rawTR.x, y: rawTR.y },
    { x: rawBR.x, y: rawBR.y },
    { x: rawBL.x, y: rawBL.y },
  ];

  // Require clear brightness separation between the unique hollow TL target and the 3 solid targets
  if (sortedLum[0]! >= 160 && sortedLum[0]! - sortedLum[1]! >= 60) {
    const hollowIdx = centerLuminances.indexOf(sortedLum[0]!);
    if (hollowIdx === 1) {
      // Hollow target appeared at image TR -> sheet is rotated 90 deg clockwise
      orientationDeg = 90;
      ordered = [
        { x: rawTR.x, y: rawTR.y },
        { x: rawBR.x, y: rawBR.y },
        { x: rawBL.x, y: rawBL.y },
        { x: rawTL.x, y: rawTL.y },
      ];
    } else if (hollowIdx === 2) {
      // Hollow target appeared at image BR -> sheet is upside-down (180 deg)
      orientationDeg = 180;
      ordered = [
        { x: rawBR.x, y: rawBR.y },
        { x: rawBL.x, y: rawBL.y },
        { x: rawTL.x, y: rawTL.y },
        { x: rawTR.x, y: rawTR.y },
      ];
    } else if (hollowIdx === 3) {
      // Hollow target appeared at image BL -> sheet is rotated 270 deg clockwise
      orientationDeg = 270;
      ordered = [
        { x: rawBL.x, y: rawBL.y },
        { x: rawTL.x, y: rawTL.y },
        { x: rawTR.x, y: rawTR.y },
        { x: rawBR.x, y: rawBR.y },
      ];
    }
  }

  return {
    detectedCount: 4,
    corners: ordered,
    orientationDeg,
    cornerScores,
  };
}

// ─── Stage 4: Projective Homography & Bilinear Rectification ─────────────────

/**
 * Solves 3x3 projective homography H such that [x', y', 1]^T ~ H * [x, y, 1]^T
 * mapping 4 source points -> 4 destination points using Gaussian elimination with partial pivoting.
 */
export function computeHomography(
  src: readonly [Point2D, Point2D, Point2D, Point2D],
  dst: readonly [Point2D, Point2D, Point2D, Point2D],
): Float64Array {
  // Augmented 8x9 linear system A * h = b
  const A: number[][] = [];
  for (let i = 0; i < 4; i += 1) {
    const sx = src[i]!.x;
    const sy = src[i]!.y;
    const dx = dst[i]!.x;
    const dy = dst[i]!.y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy, dx]);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy, dy]);
  }

  const n = 8;
  for (let col = 0; col < n; col += 1) {
    // Partial pivoting
    let pivotRow = col;
    let maxAbs = Math.abs(A[col]![col]!);
    for (let r = col + 1; r < n; r += 1) {
      const v = Math.abs(A[r]![col]!);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) {
      throw new Error("Singular homography matrix: corner fiducials are collinear");
    }
    if (pivotRow !== col) {
      const tmp = A[col]!;
      A[col] = A[pivotRow]!;
      A[pivotRow] = tmp;
    }

    const pivotVal = A[col]![col]!;
    for (let c = col; c <= n; c += 1) {
      A[col]![c] = A[col]![c]! / pivotVal;
    }

    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = A[r]![col]!;
      if (factor === 0) continue;
      for (let c = col; c <= n; c += 1) {
        A[r]![c] = A[r]![c]! - factor * A[col]![c]!;
      }
    }
  }

  const H = new Float64Array(9);
  for (let i = 0; i < 8; i += 1) {
    H[i] = A[i]![8]!;
  }
  H[8] = 1;
  return H;
}

export function applyHomography(H: Float64Array, x: number, y: number): Point2D {
  const w = H[6]! * x + H[7]! * y + H[8]!;
  const invW = Math.abs(w) < 1e-12 ? 1 : 1 / w;
  return {
    x: (H[0]! * x + H[1]! * y + H[2]!) * invW,
    y: (H[3]! * x + H[4]! * y + H[5]!) * invW,
  };
}

/**
 * Warps the input sheet onto the canonical `[0..canonicalWidth] x [0..canonicalHeight]` rectangle.
 * Uses optional local OpenCV.js WASM `warpPerspective` when provided (with strict Mat `.delete()`
 * cleanup in `finally`), or falls back seamlessly to pure-TS inverse bilinear projective warp.
 */
export function rectifySheetToCanonical(
  gray: Float32Array,
  width: number,
  height: number,
  corners: readonly [Point2D, Point2D, Point2D, Point2D],
  canonicalWidth: number,
  canonicalHeight: number,
  openCv?: OmrOpenCvModule | null,
  rawRgbaForOpenCv?: OmrRgbaImage | null,
): Float32Array {
  const dstCorners: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: canonicalWidth - 1, y: 0 },
    { x: canonicalWidth - 1, y: canonicalHeight - 1 },
    { x: 0, y: canonicalHeight - 1 },
  ];

  if (openCv && rawRgbaForOpenCv) {
    return runWithOpenCvMatScope(openCv, track => {
      const rgbaMat = track(openCv.matFromImageData(rawRgbaForOpenCv));
      const grayMat = track(new openCv.Mat());
      openCv.cvtColor(rgbaMat, grayMat, openCv.COLOR_RGBA2GRAY);

      const srcTri = track(
        openCv.matFromArray(4, 1, openCv.CV_32FC2, [
          corners[0].x,
          corners[0].y,
          corners[1].x,
          corners[1].y,
          corners[2].x,
          corners[2].y,
          corners[3].x,
          corners[3].y,
        ]),
      );
      const dstTri = track(
        openCv.matFromArray(4, 1, openCv.CV_32FC2, [
          dstCorners[0].x,
          dstCorners[0].y,
          dstCorners[1].x,
          dstCorners[1].y,
          dstCorners[2].x,
          dstCorners[2].y,
          dstCorners[3].x,
          dstCorners[3].y,
        ]),
      );
      const transform = track(openCv.getPerspectiveTransform(srcTri, dstTri));
      const warpedMat = track(new openCv.Mat());
      openCv.warpPerspective(
        grayMat,
        warpedMat,
        transform,
        new openCv.Size(canonicalWidth, canonicalHeight),
        openCv.INTER_LINEAR,
        openCv.BORDER_CONSTANT,
        new openCv.Scalar(255, 255, 255, 255),
      );

      const out = new Float32Array(canonicalWidth * canonicalHeight);
      const srcBytes = warpedMat.data;
      const limit = Math.min(out.length, srcBytes.length);
      for (let i = 0; i < limit; i += 1) {
        out[i] = srcBytes[i]!;
      }
      return out;
    });
  }

  // Inverse homography: canonical (cx, cy) -> source (sx, sy)
  const Hinv = computeHomography(dstCorners, corners);
  const h0 = Hinv[0]!;
  const h1 = Hinv[1]!;
  const h2 = Hinv[2]!;
  const h3 = Hinv[3]!;
  const h4 = Hinv[4]!;
  const h5 = Hinv[5]!;
  const h6 = Hinv[6]!;
  const h7 = Hinv[7]!;
  const h8 = Hinv[8]!;

  const out = new Float32Array(canonicalWidth * canonicalHeight);
  const maxX = width - 1;
  const maxY = height - 1;

  for (let cy = 0; cy < canonicalHeight; cy += 1) {
    const rowOff = cy * canonicalWidth;
    const baseX = h1 * cy + h2;
    const baseY = h4 * cy + h5;
    const baseW = h7 * cy + h8;

    for (let cx = 0; cx < canonicalWidth; cx += 1) {
      const w = h6 * cx + baseW;
      const invW = 1 / w;
      const sx = (h0 * cx + baseX) * invW;
      const sy = (h3 * cx + baseY) * invW;

      if (sx < 0 || sy < 0 || sx >= maxX || sy >= maxY) {
        out[rowOff + cx] = 255;
        continue;
      }

      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const idx00 = y0 * width + x0;
      const idx10 = idx00 + 1;
      const idx01 = idx00 + width;
      const idx11 = idx01 + 1;

      const v0 = gray[idx00]! * (1 - fx) + gray[idx10]! * fx;
      const v1 = gray[idx01]! * (1 - fx) + gray[idx11]! * fx;
      out[rowOff + cx] = v0 * (1 - fy) + v1 * fy;
    }
  }

  return out;
}

// ─── Stage 5: Micro-Row Timing Track Alignment & Bubble Feature Extraction ───

function refineRowYOffset(
  normCanonical: Float32Array,
  canonicalWidth: number,
  canonicalHeight: number,
  geometry: OmrSheetGeometry,
  rowIndex: number,
): number {
  const mark = geometry.timingMarks[rowIndex];
  if (!mark) return 0;

  const expectedY = mark.v * canonicalHeight;
  const leftX = Math.round(geometry.leftTimingTrackU * canonicalWidth);
  const rightX = Math.round(geometry.rightTimingTrackU * canonicalWidth);
  const searchHalfPx = Math.max(3, Math.round(canonicalHeight * 0.0045));
  const halfTrackW = Math.max(2, Math.round(mark.widthMm * geometry.pxPerMm * 0.45));

  let weightedY = 0;
  let totalWeight = 0;

  for (const trackX of [leftX, rightX]) {
    for (let dy = -searchHalfPx; dy <= searchHalfPx; dy += 1) {
      const py = Math.round(expectedY + dy);
      if (py < 1 || py >= canonicalHeight - 1) continue;
      let rowDark = 0;
      let cnt = 0;
      for (let dx = -halfTrackW; dx <= halfTrackW; dx += 1) {
        const px = trackX + dx;
        if (px < 0 || px >= canonicalWidth) continue;
        const d = (255 - normCanonical[py * canonicalWidth + px]!) / 255;
        if (d > 0.35) rowDark += d;
        cnt += 1;
      }
      if (cnt > 0 && rowDark / cnt > 0.25) {
        const w = rowDark / cnt;
        weightedY += dy * w;
        totalWeight += w;
      }
    }
  }

  if (totalWeight < 0.8) return 0;
  const shift = weightedY / totalWeight;
  return Math.max(-searchHalfPx * 0.6, Math.min(searchHalfPx * 0.6, shift));
}

interface BubbleFeatures {
  readonly choiceIndex: number;
  readonly choiceLabel: string;
  readonly coreMeanDarkness: number;
  readonly centerDarkness: number;
  readonly innerDiagMean: number;
  readonly innerCardMean: number;
  readonly innerDiagActiveCount: number;
  readonly outerDiagMean: number;
  readonly outerCardMean: number;
  readonly outerDiagActiveCount: number;
  readonly isCrossedOut: boolean;
}

function extractBubbleFeatures(
  normCanonical: Float32Array,
  canonicalWidth: number,
  canonicalHeight: number,
  bubble: OmrBubbleGeometry,
  rowOffsetPx: number,
): BubbleFeatures {
  const cx = bubble.u * canonicalWidth;
  const cy = bubble.v * canonicalHeight + rowOffsetPx;
  const rx = bubble.radiusU * canonicalWidth;
  const ry = bubble.radiusV * canonicalHeight;
  const radius = (rx + ry) * 0.5;

  const maxR = Math.ceil(radius * 1.62);
  const x0 = Math.max(0, Math.floor(cx - maxR));
  const x1 = Math.min(canonicalWidth - 1, Math.ceil(cx + maxR));
  const y0 = Math.max(0, Math.floor(cy - maxR));
  const y1 = Math.min(canonicalHeight - 1, Math.ceil(cy + maxR));

  let coreSum = 0;
  let coreCnt = 0;
  let centerSum = 0;
  let centerCnt = 0;

  // 8 angular sectors inside [0.34R .. 0.84R] and outside [1.14R .. 1.56R]
  // Even indices (0=E, 2=N, 4=W, 6=S) = cardinal; Odd indices (1=NE, 3=NW, 5=SW, 7=SE) = diagonal
  const innerSecSum = new Float64Array(8);
  const innerSecCnt = new Int32Array(8);
  const outerSecSum = new Float64Array(8);
  const outerSecCnt = new Int32Array(8);

  const invRadius = 1 / Math.max(radius, 1);

  for (let py = y0; py <= y1; py += 1) {
    const dy = (py - cy) * invRadius;
    const dy2 = dy * dy;
    const rowOff = py * canonicalWidth;
    for (let px = x0; px <= x1; px += 1) {
      const dx = (px - cx) * invRadius;
      const r2 = dx * dx + dy2;
      if (r2 > 2.50) continue; // (1.58)^2

      const r = Math.sqrt(r2);
      const rawDark = (255 - normCanonical[rowOff + px]!) / 255;
      // Suppress negligible paper grain (< 0.04)
      const d = rawDark > 0.04 ? rawDark : 0;

      if (r <= 0.72) {
        coreSum += d;
        coreCnt += 1;
        if (r <= 0.32) {
          centerSum += d;
          centerCnt += 1;
        }
      }

      if ((r >= 0.34 && r <= 0.84) || (r >= 1.14 && r <= 1.56)) {
        // Map angle into 8 sectors of 45 deg centered at 0, 45, 90, ...
        let angle = Math.atan2(-dy, dx); // [-pi, pi]
        if (angle < 0) angle += Math.PI * 2;
        const sector = Math.floor(((angle + Math.PI / 8) % (Math.PI * 2)) / (Math.PI / 4)) & 7;
        if (r <= 0.84) {
          innerSecSum[sector]! += d;
          innerSecCnt[sector]! += 1;
        } else {
          outerSecSum[sector]! += d;
          outerSecCnt[sector]! += 1;
        }
      }
    }
  }

  const coreMeanDarkness = coreCnt > 0 ? coreSum / coreCnt : 0;
  const centerDarkness = centerCnt > 0 ? centerSum / centerCnt : 0;

  let innerDiagSum = 0;
  let innerCardSum = 0;
  let innerDiagActiveCount = 0;
  let outerDiagSum = 0;
  let outerCardSum = 0;
  let outerDiagActiveCount = 0;

  for (let s = 0; s < 8; s += 1) {
    const inMean = innerSecCnt[s]! > 0 ? innerSecSum[s]! / innerSecCnt[s]! : 0;
    const outMean = outerSecCnt[s]! > 0 ? outerSecSum[s]! / outerSecCnt[s]! : 0;
    if ((s & 1) === 1) {
      // Diagonal sector: NE, NW, SW, SE
      innerDiagSum += inMean;
      outerDiagSum += outMean;
      if (inMean >= 0.11) innerDiagActiveCount += 1;
      if (outMean >= 0.11) outerDiagActiveCount += 1;
    } else {
      // Cardinal sector: E, N, W, S
      innerCardSum += inMean;
      outerCardSum += outMean;
    }
  }

  const innerDiagMean = innerDiagSum * 0.25;
  const innerCardMean = innerCardSum * 0.25;
  const outerDiagMean = outerDiagSum * 0.25;
  const outerCardMean = outerCardSum * 0.25;

  // Two distinct geometric signatures for an X-strikeout:
  // (1) Bare X drawn inside a bubble: strong center + strong diagonals + clean cardinal gaps
  const bareXStrikeout =
    centerDarkness >= 0.18 &&
    innerDiagActiveCount >= 3 &&
    innerDiagMean >= 0.15 &&
    innerDiagMean >= innerCardMean * 1.50 + 0.055;

  // (2) X drawn over an already-filled bubble (arms protrude diagonally outside the bubble rim into quiet whitespace)
  const cancelFillXStrikeout =
    outerDiagActiveCount >= 3 &&
    outerDiagMean >= 0.13 &&
    outerDiagMean >= outerCardMean * 1.65 + 0.045;

  const isCrossedOut = bareXStrikeout || cancelFillXStrikeout;

  return {
    choiceIndex: bubble.choiceIndex,
    choiceLabel: bubble.choiceLabel,
    coreMeanDarkness,
    centerDarkness,
    innerDiagMean,
    innerCardMean,
    innerDiagActiveCount,
    outerDiagMean,
    outerCardMean,
    outerDiagActiveCount,
    isCrossedOut,
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx]!;
}

// ─── Optional Student Numeric ID Bubble Reader (A4 layouts) ──────────────────

function readStudentIdFromBubbles(
  normCanonical: Float32Array,
  canonicalWidth: number,
  canonicalHeight: number,
  geometry: OmrSheetGeometry,
): string | undefined {
  if (!geometry.hasStudentIdBubbles || geometry.studentIdBubbles.length === 0) {
    return undefined;
  }

  const digits: string[] = [];
  for (let col = 0; col < 4; col += 1) {
    const colBubbles = geometry.studentIdBubbles.filter(b => b.digitColumn === col);
    let bestVal = -1;
    let bestDark = 0;
    let secondDark = 0;

    for (const b of colBubbles) {
      const cx = b.u * canonicalWidth;
      const cy = b.v * canonicalHeight;
      const rad = b.radiusMm * geometry.pxPerMm * 0.72;
      const x0 = Math.max(0, Math.floor(cx - rad));
      const x1 = Math.min(canonicalWidth - 1, Math.ceil(cx + rad));
      const y0 = Math.max(0, Math.floor(cy - rad));
      const y1 = Math.min(canonicalHeight - 1, Math.ceil(cy + rad));
      const r2Max = rad * rad;

      let sum = 0;
      let cnt = 0;
      for (let py = y0; py <= y1; py += 1) {
        const dy = py - cy;
        const rowOff = py * canonicalWidth;
        for (let px = x0; px <= x1; px += 1) {
          const dx = px - cx;
          if (dx * dx + dy * dy > r2Max) continue;
          sum += (255 - normCanonical[rowOff + px]!) / 255;
          cnt += 1;
        }
      }
      const meanDark = cnt > 0 ? sum / cnt : 0;
      if (meanDark > bestDark) {
        secondDark = bestDark;
        bestDark = meanDark;
        bestVal = b.digitValue;
      } else if (meanDark > secondDark) {
        secondDark = meanDark;
      }
    }

    if (bestVal >= 0 && bestDark >= 0.30 && bestDark - secondDark >= 0.14) {
      digits.push(String(bestVal));
    }
  }

  return digits.length === 4 ? digits.join("") : undefined;
}

// ─── Main End-to-End Entrypoint: scanOmrSheetBuffer ──────────────────────────

export function scanOmrSheetBuffer(
  image: OmrRgbaImage,
  options: OmrScanOptions,
): OmrCvScanResult {
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  const warnings: string[] = [];

  const effectiveLayout = options.qrPayload?.sheetLayout ?? options.sheetLayout;
  const effectiveQuestions = options.qrPayload?.questionCount ?? options.questionCount;
  const effectiveChoices = options.qrPayload?.choiceCount ?? options.choiceCount;
  const effectiveFormCode: OmrFormCode = options.qrPayload?.formCode ?? options.formCode ?? "A";
  const effectiveAssessmentId = options.qrPayload?.assessmentId ?? options.assessmentId;

  const geometry = computeOmrSheetGeometry({
    sheetLayout: effectiveLayout,
    questionCount: effectiveQuestions,
    choiceCount: effectiveChoices,
  });

  // 1. Grayscale conversion + fast impulse noise suppression
  const rawGray = rgbaToGrayscale(image);
  const denoisedGray = removeImpulseNoise(rawGray, image.width, image.height, 34);

  // 2. Illumination normalization for fiducial localization under heavy shadows
  const normFull = normalizeIllumination(denoisedGray, image.width, image.height, 32);

  // 3. Fiducial detection & projective homography rectification
  let fiducialsDetected = 0;
  let orientationDeg: 0 | 90 | 180 | 270 = 0;
  let rectifiedGray: Float32Array;

  if (options.skipFiducialDetection) {
    fiducialsDetected = 4;
    rectifiedGray = rectifySheetToCanonical(
      denoisedGray,
      image.width,
      image.height,
      [
        { x: 0, y: 0 },
        { x: image.width - 1, y: 0 },
        { x: image.width - 1, y: image.height - 1 },
        { x: 0, y: image.height - 1 },
      ],
      geometry.canonicalWidth,
      geometry.canonicalHeight,
      options.openCv,
      image,
    );
  } else {
    const fiducialResult = detectCornerFiducials(normFull, image.width, image.height);
    fiducialsDetected = fiducialResult.detectedCount;
    orientationDeg = fiducialResult.orientationDeg;

    if (fiducialResult.corners) {
      rectifiedGray = rectifySheetToCanonical(
        denoisedGray,
        image.width,
        image.height,
        fiducialResult.corners,
        geometry.canonicalWidth,
        geometry.canonicalHeight,
        options.openCv,
        image,
      );
    } else {
      warnings.push(
        "تعذّر رصد جميع العلامات المرجعية الأربع في زوايا الورقة؛ يُنصح بإعادة التصوير بإضاءة متوازنة.",
      );
      // Graceful fallback warp using expected physical margins so caller still gets inspectable HITL result
      const mx = (geometry.fiducialMarginMm / geometry.pageWidthMm) * image.width;
      const my = (geometry.fiducialMarginMm / geometry.pageHeightMm) * image.height;
      rectifiedGray = rectifySheetToCanonical(
        denoisedGray,
        image.width,
        image.height,
        [
          { x: mx, y: my },
          { x: image.width - 1 - mx, y: my },
          { x: image.width - 1 - mx, y: image.height - 1 - my },
          { x: mx, y: image.height - 1 - my },
        ],
        geometry.canonicalWidth,
        geometry.canonicalHeight,
        options.openCv,
        image,
      );
    }
  }

  // 4. Local adaptive illumination normalization on rectified canonical sheet
  const denoisedCanonical = removeImpulseNoise(
    rectifiedGray,
    geometry.canonicalWidth,
    geometry.canonicalHeight,
    30,
  );
  const normCanonical = normalizeIllumination(
    denoisedCanonical,
    geometry.canonicalWidth,
    geometry.canonicalHeight,
    28,
  );

  // 5. Micro-align each row using side timing tracks
  const rowOffsets = new Float32Array(geometry.rowsPerColumn);
  for (let r = 0; r < geometry.rowsPerColumn; r += 1) {
    rowOffsets[r] = refineRowYOffset(
      normCanonical,
      geometry.canonicalWidth,
      geometry.canonicalHeight,
      geometry,
      r,
    );
  }

  // 6. Extract features for every bubble grouped by question
  const featuresByQuestion = new Map<number, BubbleFeatures[]>();
  const allCoreDarkness: number[] = [];

  for (const bubble of geometry.bubbles) {
    const rowShift = rowOffsets[bubble.rowIndex] ?? 0;
    const feat = extractBubbleFeatures(
      normCanonical,
      geometry.canonicalWidth,
      geometry.canonicalHeight,
      bubble,
      rowShift,
    );
    let list = featuresByQuestion.get(bubble.questionNumber);
    if (!list) {
      list = [];
      featuresByQuestion.set(bubble.questionNumber, list);
    }
    list.push(feat);
    allCoreDarkness.push(feat.coreMeanDarkness);
  }

  // 7. Per-sheet adaptive ink & blank calibration (handles light 2H pencil & heavy ink alike)
  const sortedCore = [...allCoreDarkness].sort((a, b) => a - b);
  const blankBaseline = Math.min(0.18, percentile(sortedCore, 0.30));
  const activeCore = sortedCore.filter(v => v >= blankBaseline + 0.14);
  const rawInkRef = activeCore.length >= 2 ? percentile(activeCore, 0.90) : blankBaseline + 0.45;
  const inkReference = Math.max(blankBaseline + 0.22, Math.min(0.88, rawInkRef));
  const dynamicSpan = Math.max(0.20, inkReference - blankBaseline);

  // 8. Per-question classification: selected / blank / double_mark / crossed_out / low_confidence
  const answers: OmrScannedQuestionAnswer[] = [];
  let confidenceSum = 0;
  let needsHitlCount = 0;

  for (let q = 1; q <= geometry.questionCount; q += 1) {
    const qFeats = (featuresByQuestion.get(q) ?? []).sort((a, b) => a.choiceIndex - b.choiceIndex);
    const fillRatios = qFeats.map(f => {
      const delta = f.coreMeanDarkness - blankBaseline;
      if (delta <= 0.045) return round3(clamp01(delta * 0.6));
      return round3(clamp01(delta / dynamicSpan));
    });

    const crossedOutIndices: number[] = [];
    const solidCandidates: Array<{ index: number; fill: number; label: string }> = [];
    const weakCandidates: Array<{ index: number; fill: number; label: string }> = [];

    for (let i = 0; i < qFeats.length; i += 1) {
      const f = qFeats[i]!;
      const ratio = fillRatios[i]!;
      if (f.isCrossedOut && (f.coreMeanDarkness >= blankBaseline + 0.07 || f.outerDiagMean >= 0.13)) {
        crossedOutIndices.push(f.choiceIndex);
        continue;
      }
      if (ratio >= 0.34 && f.coreMeanDarkness >= blankBaseline + 0.105) {
        solidCandidates.push({ index: f.choiceIndex, fill: ratio, label: f.choiceLabel });
      } else if (ratio >= 0.21 && f.coreMeanDarkness >= blankBaseline + 0.075) {
        weakCandidates.push({ index: f.choiceIndex, fill: ratio, label: f.choiceLabel });
      }
    }

    solidCandidates.sort((a, b) => b.fill - a.fill);
    weakCandidates.sort((a, b) => b.fill - a.fill);

    let status: OmrBubbleStatus = "blank";
    let selectedChoiceIndex: number | null = null;
    let selectedChoiceLabel: string | null = null;
    let suggestedChoiceIndex: number | null = null;
    let confidence = 0.96;
    let needsHitl = false;

    if (solidCandidates.length >= 2) {
      const first = solidCandidates[0]!;
      const second = solidCandidates[1]!;
      if (second.fill >= 0.34 && second.fill >= first.fill * 0.42) {
        status = "double_mark";
        selectedChoiceIndex = null;
        selectedChoiceLabel = null;
        suggestedChoiceIndex = first.fill - second.fill >= 0.22 ? first.index : null;
        confidence = round3(clamp01(0.45 + Math.min(0.20, (first.fill - second.fill) * 0.5)));
        needsHitl = true;
      } else {
        // One dominant fill, one marginal faint ghost mark -> low_confidence HITL
        status = "low_confidence";
        selectedChoiceIndex = first.index;
        selectedChoiceLabel = first.label;
        suggestedChoiceIndex = first.index;
        confidence = round3(clamp01(0.68 + (first.fill - second.fill) * 0.2));
        needsHitl = true;
      }
    } else if (crossedOutIndices.length > 0) {
      // X-strikeout detected on one or more bubbles
      status = "crossed_out";
      if (solidCandidates.length === 1) {
        const chosen = solidCandidates[0]!;
        selectedChoiceIndex = chosen.index;
        selectedChoiceLabel = chosen.label;
        suggestedChoiceIndex = chosen.index;
        confidence = round3(clamp01(0.74 + Math.min(0.10, chosen.fill * 0.1)));
      } else {
        selectedChoiceIndex = null;
        selectedChoiceLabel = null;
        suggestedChoiceIndex = weakCandidates[0]?.index ?? null;
        confidence = 0.55;
      }
      // Per Saudi SERS-OMR HITL protocol, crossed-out corrections are surfaced for 1-click teacher verification
      needsHitl = true;
    } else if (solidCandidates.length === 1) {
      const chosen = solidCandidates[0]!;
      const maxOther = fillRatios.reduce(
        (acc, val, idx) => (idx === chosen.index ? acc : Math.max(acc, val)),
        0,
      );
      const margin = chosen.fill - maxOther;

      if (chosen.fill >= 0.44 && margin >= 0.24 && fiducialsDetected === 4) {
        status = "selected";
        selectedChoiceIndex = chosen.index;
        selectedChoiceLabel = chosen.label;
        suggestedChoiceIndex = chosen.index;
        confidence = round3(clamp01(0.86 + Math.min(0.13, margin * 0.16 + (chosen.fill - 0.44) * 0.08)));
        needsHitl = confidence < OMR_AUTO_ACCEPT_CONFIDENCE;
      } else {
        status = "low_confidence";
        selectedChoiceIndex = chosen.index;
        selectedChoiceLabel = chosen.label;
        suggestedChoiceIndex = chosen.index;
        confidence = round3(clamp01(0.62 + margin * 0.35));
        needsHitl = true;
      }
    } else if (weakCandidates.length > 0) {
      // Faint partial smudge / very light mark -> HITL review
      const faint = weakCandidates[0]!;
      status = "low_confidence";
      selectedChoiceIndex = null;
      selectedChoiceLabel = null;
      suggestedChoiceIndex = faint.index;
      confidence = round3(clamp01(0.55 + faint.fill * 0.4));
      needsHitl = true;
    } else {
      // Cleanly blank question
      status = "blank";
      selectedChoiceIndex = null;
      selectedChoiceLabel = null;
      suggestedChoiceIndex = null;
      const maxResidual = Math.max(0, ...fillRatios);
      confidence = round3(clamp01(fiducialsDetected === 4 ? 0.96 - maxResidual * 0.25 : 0.72));
      needsHitl = fiducialsDetected < 4;
    }

    if (needsHitl) needsHitlCount += 1;
    confidenceSum += confidence;

    answers.push({
      questionNumber: q,
      selectedChoiceIndex,
      selectedChoiceLabel,
      status,
      confidence,
      fillRatios,
      ...(crossedOutIndices.length > 0 ? { crossedOutIndices } : {}),
      suggestedChoiceIndex,
      needsHitl,
    });
  }

  const resolvedStudentCode =
    options.qrPayload?.studentCode ??
    options.studentCode ??
    readStudentIdFromBubbles(
      normCanonical,
      geometry.canonicalWidth,
      geometry.canonicalHeight,
      geometry,
    );

  const endedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  const processingTimeMs = Math.max(0, Math.round((endedAt - startedAt) * 100) / 100);
  const meanConfidence = answers.length > 0 ? round3(confidenceSum / answers.length) : 0;

  return {
    schemaVersion: 1,
    ...(effectiveAssessmentId ? { assessmentId: effectiveAssessmentId } : {}),
    sheetLayout: geometry.sheetLayout,
    questionCount: geometry.questionCount,
    choiceCount: geometry.choiceCount,
    formCode: effectiveFormCode,
    ...(resolvedStudentCode ? { studentCode: resolvedStudentCode } : {}),
    ...(options.qrPayload?.sheetNonce ?? options.sheetNonce
      ? { sheetNonce: options.qrPayload?.sheetNonce ?? options.sheetNonce }
      : {}),
    orientationDeg,
    fiducialsDetected,
    meanConfidence,
    needsHitlCount,
    answers,
    processingTimeMs,
    warnings,
  };
}

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it } from "vitest";
import {
  attachLocalOpenCvModule,
  getOmrWorkerStats,
  processOmrWorkerRequest,
} from "../client/src/workers/omr-opencv.worker";
import {
  OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR,
  OMR_PDPL_LOCAL_ONLY_NOTICE_AR,
  OMR_SHEET_NON_SUMMATIVE_HEADER_AR,
  omrCvScanResultSchema,
  type OmrChoiceCount,
  type OmrSheetLayout,
} from "../shared/omr-contracts";
import {
  computeHomography,
  computeOmrSheetGeometry,
  runWithOpenCvMatScope,
  scanOmrSheetBuffer,
  type OmrOpenCvMat,
  type OmrOpenCvModule,
  type Point2D,
} from "../shared/omr-cv-core";
import {
  buildOmrSheetHtml,
  OmrForbiddenAssessmentTypeError,
  renderOmrSheetPdf,
} from "./omr-pdf-renderer";
import { closeBrowser } from "./pdf-renderer";

// ─── Deterministic Seeded PRNG (Mulberry32) ──────────────────────────────────

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianNoise(rng: () => number, sigma: number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sigma;
}

// ─── Synthetic Stress-Test Sheet Generator ───────────────────────────────────

type SyntheticQuestionKind = "solid" | "blank" | "double_mark" | "x_strikeout_replaced" | "x_strikeout_only";

interface SyntheticQuestionTruth {
  readonly questionNumber: number;
  readonly kind: SyntheticQuestionKind;
  readonly expectedChoiceIndex: number | null;
  readonly secondaryChoiceIndex?: number;
  readonly crossedChoiceIndex?: number;
  readonly lightPencil?: boolean;
}

interface SyntheticSheetConfig {
  readonly seed: number;
  readonly sheetLayout: OmrSheetLayout;
  readonly questionCount: number;
  readonly choiceCount: OmrChoiceCount;
  readonly rotationDeg: number;
  readonly perspectiveJitter: number;
  readonly shadowStrength: number; // 0..0.48
  readonly gaussianSigma: number;
  readonly saltPepperRate: number;
  readonly upsideDown?: boolean;
}

function drawFilledRect(
  buf: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  lum: number,
) {
  const ix0 = Math.max(0, Math.floor(x0));
  const ix1 = Math.min(w - 1, Math.ceil(x1));
  const iy0 = Math.max(0, Math.floor(y0));
  const iy1 = Math.min(h - 1, Math.ceil(y1));
  for (let y = iy0; y <= iy1; y += 1) {
    const row = y * w;
    for (let x = ix0; x <= ix1; x += 1) {
      buf[row + x] = lum;
    }
  }
}

function drawCircleOutline(
  buf: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  strokeWidth: number,
  lum: number,
) {
  const outer = radius + strokeWidth * 0.5;
  const inner = Math.max(0, radius - strokeWidth * 0.5);
  const x0 = Math.max(0, Math.floor(cx - outer - 1));
  const x1 = Math.min(w - 1, Math.ceil(cx + outer + 1));
  const y0 = Math.max(0, Math.floor(cy - outer - 1));
  const y1 = Math.min(h - 1, Math.ceil(cy + outer + 1));
  for (let y = y0; y <= y1; y += 1) {
    const dy = y - cy;
    const row = y * w;
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - cx;
      const dist = Math.hypot(dx, dy);
      if (dist >= inner && dist <= outer) {
        buf[row + x] = Math.min(buf[row + x]!, lum);
      }
    }
  }
}

function drawSolidPencilFill(
  buf: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  baseLum: number,
  rng: () => number,
) {
  const fillR = radius * 0.86;
  const ox = (rng() - 0.5) * radius * 0.14;
  const oy = (rng() - 0.5) * radius * 0.14;
  const x0 = Math.max(0, Math.floor(cx + ox - fillR - 1));
  const x1 = Math.min(w - 1, Math.ceil(cx + ox + fillR + 1));
  const y0 = Math.max(0, Math.floor(cy + oy - fillR - 1));
  const y1 = Math.min(h - 1, Math.ceil(cy + oy + fillR + 1));
  for (let y = y0; y <= y1; y += 1) {
    const dy = y - (cy + oy);
    const row = y * w;
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - (cx + ox);
      const dist = Math.hypot(dx, dy);
      if (dist <= fillR) {
        const edgeFade = dist > fillR * 0.8 ? (dist - fillR * 0.8) / (fillR * 0.2) : 0;
        const grain = (rng() - 0.5) * 14;
        const val = Math.max(10, Math.min(245, baseLum + edgeFade * 35 + grain));
        buf[row + x] = Math.min(buf[row + x]!, val);
      }
    }
  }
}

function drawXStrikeout(
  buf: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  armReachFactor: number,
  strokeHalfWidth: number,
  lum: number,
) {
  const reach = radius * armReachFactor;
  const x0 = Math.max(0, Math.floor(cx - reach - strokeHalfWidth - 1));
  const x1 = Math.min(w - 1, Math.ceil(cx + reach + strokeHalfWidth + 1));
  const y0 = Math.max(0, Math.floor(cy - reach - strokeHalfWidth - 1));
  const y1 = Math.min(h - 1, Math.ceil(cy + reach + strokeHalfWidth + 1));

  const invSqrt2 = Math.SQRT1_2;
  for (let y = y0; y <= y1; y += 1) {
    const dy = y - cy;
    const row = y * w;
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - cx;
      if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
      // Distance to the two diagonals y = x and y = -x
      const d1 = Math.abs(dx - dy) * invSqrt2;
      const d2 = Math.abs(dx + dy) * invSqrt2;
      if (d1 <= strokeHalfWidth || d2 <= strokeHalfWidth) {
        buf[row + x] = Math.min(buf[row + x]!, lum);
      }
    }
  }
}

function generateSyntheticStressSheet(config: SyntheticSheetConfig): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  truths: SyntheticQuestionTruth[];
} {
  const rng = createRng(config.seed);
  const geom = computeOmrSheetGeometry({
    sheetLayout: config.sheetLayout,
    questionCount: config.questionCount,
    choiceCount: config.choiceCount,
  });

  // Render crisp base page at 4 px/mm (A4: 840x1188, A5: 592x840)
  const scale = 4;
  const baseW = Math.round(geom.pageWidthMm * scale);
  const baseH = Math.round(geom.pageHeightMm * scale);
  const base = new Float32Array(baseW * baseH);
  base.fill(246);

  // 1. Draw 4 corner fiducials (TL hollow orientation target, TR/BR/BL solid)
  const halfFid = geom.fiducialSizeMm * 0.5 * scale;
  const halfInner = geom.fiducialSizeMm * geom.fiducialInnerHoleRatio * 0.5 * scale;
  const corners = [
    { pt: geom.fiducialCentersMm.tl, hollow: true },
    { pt: geom.fiducialCentersMm.tr, hollow: false },
    { pt: geom.fiducialCentersMm.br, hollow: false },
    { pt: geom.fiducialCentersMm.bl, hollow: false },
  ];
  for (const c of corners) {
    const cx = c.pt.x * scale;
    const cy = c.pt.y * scale;
    drawFilledRect(base, baseW, baseH, cx - halfFid, cy - halfFid, cx + halfFid, cy + halfFid, 12);
    if (c.hollow) {
      drawFilledRect(
        base,
        baseW,
        baseH,
        cx - halfInner,
        cy - halfInner,
        cx + halfInner,
        cy + halfInner,
        246,
      );
    }
  }

  // 2. Draw side timing tracks
  for (const m of geom.timingMarks) {
    const hw = m.widthMm * 0.5 * scale;
    const hh = m.heightMm * 0.5 * scale;
    const cy = m.yMm * scale;
    drawFilledRect(
      base,
      baseW,
      baseH,
      m.leftXMm * scale - hw,
      cy - hh,
      m.leftXMm * scale + hw,
      cy + hh,
      15,
    );
    drawFilledRect(
      base,
      baseW,
      baseH,
      m.rightXMm * scale - hw,
      cy - hh,
      m.rightXMm * scale + hw,
      cy + hh,
      15,
    );
  }

  // 3. Decide deterministic ground truth per question
  const truths: SyntheticQuestionTruth[] = [];
  for (let q = 1; q <= geom.questionCount; q += 1) {
    const roll = rng();
    if (roll < 0.06) {
      // Intentional blank (~6%)
      truths.push({ questionNumber: q, kind: "blank", expectedChoiceIndex: null });
    } else if (roll < 0.11) {
      // Intentional double-mark (~5%)
      const c1 = Math.floor(rng() * geom.choiceCount);
      const c2 = (c1 + 1 + Math.floor(rng() * (geom.choiceCount - 1))) % geom.choiceCount;
      truths.push({
        questionNumber: q,
        kind: "double_mark",
        expectedChoiceIndex: null,
        secondaryChoiceIndex: c2,
        crossedChoiceIndex: c1, // used as first filled bubble index
      });
    } else if (roll < 0.17) {
      // Intentional X-strikeout + clean replacement choice (~6%)
      const crossed = Math.floor(rng() * geom.choiceCount);
      const chosen = (crossed + 1 + Math.floor(rng() * (geom.choiceCount - 1))) % geom.choiceCount;
      truths.push({
        questionNumber: q,
        kind: "x_strikeout_replaced",
        expectedChoiceIndex: chosen,
        crossedChoiceIndex: crossed,
        lightPencil: rng() < 0.35,
      });
    } else {
      // Normal single solid fill (~83%, mixing light pencil and heavy dark ink)
      const chosen = Math.floor(rng() * geom.choiceCount);
      truths.push({
        questionNumber: q,
        kind: "solid",
        expectedChoiceIndex: chosen,
        lightPencil: rng() < 0.4,
      });
    }
  }

  const truthByQ = new Map(truths.map(t => [t.questionNumber, t]));

  // 4. Draw bubbles & student marks
  for (const b of geom.bubbles) {
    const cx = b.xMm * scale;
    const cy = b.yMm * scale;
    const r = b.radiusMm * scale;
    // Printed circle border + faint printed letter dot in center
    drawCircleOutline(base, baseW, baseH, cx, cy, r, 1.5, 160);
    drawFilledRect(base, baseW, baseH, cx - 1.2, cy - 1.2, cx + 1.2, cy + 1.2, 185);

    const truth = truthByQ.get(b.questionNumber)!;
    if (truth.kind === "solid" && b.choiceIndex === truth.expectedChoiceIndex) {
      const lum = truth.lightPencil ? 115 + rng() * 28 : 22 + rng() * 32;
      drawSolidPencilFill(base, baseW, baseH, cx, cy, r, lum, rng);
    } else if (
      truth.kind === "double_mark" &&
      (b.choiceIndex === truth.crossedChoiceIndex || b.choiceIndex === truth.secondaryChoiceIndex)
    ) {
      const lum = 35 + rng() * 55;
      drawSolidPencilFill(base, baseW, baseH, cx, cy, r, lum, rng);
    } else if (truth.kind === "x_strikeout_replaced") {
      if (b.choiceIndex === truth.expectedChoiceIndex) {
        const lum = truth.lightPencil ? 110 + rng() * 25 : 25 + rng() * 35;
        drawSolidPencilFill(base, baseW, baseH, cx, cy, r, lum, rng);
      } else if (b.choiceIndex === truth.crossedChoiceIndex) {
        // Alternate between bare X-mark and filled-then-crossed-out X-mark!
        const filledBeforeCross = (b.questionNumber + config.seed) % 2 === 0;
        if (filledBeforeCross) {
          drawSolidPencilFill(base, baseW, baseH, cx, cy, r, 90 + rng() * 30, rng);
          drawXStrikeout(base, baseW, baseH, cx, cy, r, 1.52, Math.max(1.5, r * 0.16), 20);
        } else {
          drawXStrikeout(base, baseW, baseH, cx, cy, r, 1.15, Math.max(1.4, r * 0.15), 25);
        }
      }
    }
  }

  // 5. Warp base sheet onto camera canvas with rotation ±6° (or 180°), slight perspective & border padding
  const pad = 42;
  const outW = baseW + pad * 2;
  const outH = baseH + pad * 2;
  const cxOut = outW * 0.5;
  const cyOut = outH * 0.5;
  const cxBase = baseW * 0.5;
  const cyBase = baseH * 0.5;

  const angleRad = ((config.rotationDeg + (config.upsideDown ? 180 : 0)) * Math.PI) / 180;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const zoom = 0.94 + rng() * 0.04;

  const mapBasePoint = (bx: number, by: number, jx: number, jy: number): Point2D => {
    const dx = (bx - cxBase) * zoom;
    const dy = (by - cyBase) * zoom;
    return {
      x: cxOut + dx * cosA - dy * sinA + jx,
      y: cyOut + dx * sinA + dy * cosA + jy,
    };
  };

  const jitterMax = config.perspectiveJitter * Math.min(baseW, baseH);
  const srcQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: baseW - 1, y: 0 },
    { x: baseW - 1, y: baseH - 1 },
    { x: 0, y: baseH - 1 },
  ];
  const dstQuad: [Point2D, Point2D, Point2D, Point2D] = [
    mapBasePoint(0, 0, (rng() - 0.5) * jitterMax, (rng() - 0.5) * jitterMax),
    mapBasePoint(baseW - 1, 0, (rng() - 0.5) * jitterMax, (rng() - 0.5) * jitterMax),
    mapBasePoint(baseW - 1, baseH - 1, (rng() - 0.5) * jitterMax, (rng() - 0.5) * jitterMax),
    mapBasePoint(0, baseH - 1, (rng() - 0.5) * jitterMax, (rng() - 0.5) * jitterMax),
  ];

  // Inverse warp: camera pixel (ox, oy) -> base sheet pixel (bx, by)
  const Hinv = computeHomography(dstQuad, srcQuad);
  const rgba = new Uint8ClampedArray(outW * outH * 4);

  // Uneven lighting gradient parameters
  const gradAngle = rng() * Math.PI * 2;
  const gx = Math.cos(gradAngle);
  const gy = Math.sin(gradAngle);
  const bandCenter = 0.25 + rng() * 0.5;
  const bandWidth = 0.16 + rng() * 0.14;

  for (let oy = 0; oy < outH; oy += 1) {
    const ny = oy / outH - 0.5;
    const baseX = Hinv[1]! * oy + Hinv[2]!;
    const baseY = Hinv[4]! * oy + Hinv[5]!;
    const baseWTerm = Hinv[7]! * oy + Hinv[8]!;
    const rowPix = oy * outW * 4;

    for (let ox = 0; ox < outW; ox += 1) {
      const wTerm = Hinv[6]! * ox + baseWTerm;
      const bx = (Hinv[0]! * ox + baseX) / wTerm;
      const by = (Hinv[3]! * ox + baseY) / wTerm;

      let lum = 232; // desk background outside page
      if (bx >= 0 && by >= 0 && bx < baseW - 1 && by < baseH - 1) {
        const ix = bx | 0;
        const iy = by | 0;
        const fx = bx - ix;
        const fy = by - iy;
        const i00 = iy * baseW + ix;
        const v0 = base[i00]! * (1 - fx) + base[i00 + 1]! * fx;
        const v1 = base[i00 + baseW]! * (1 - fx) + base[i00 + baseW + 1]! * fx;
        lum = v0 * (1 - fy) + v1 * fy;
      }

      // Apply uneven illumination gradient + smooth diagonal cast shadow band
      const nx = ox / outW - 0.5;
      const linearShade = 1 - config.shadowStrength * 0.65 * (0.5 + nx * gx + ny * gy);
      const bandCoord = (ox / outW) * 0.7 + (oy / outH) * 0.3;
      const bandDist = Math.abs(bandCoord - bandCenter);
      const shadowBand =
        bandDist < bandWidth
          ? 1 - config.shadowStrength * 0.55 * (1 - bandDist / bandWidth)
          : 1;

      let shaded = lum * Math.max(0.42, linearShade * shadowBand);

      // Gaussian sensor noise
      if (config.gaussianSigma > 0) {
        shaded += gaussianNoise(rng, config.gaussianSigma);
      }

      // Salt-and-pepper speckle noise
      if (config.saltPepperRate > 0) {
        const sp = rng();
        if (sp < config.saltPepperRate * 0.5) {
          shaded = 0;
        } else if (sp < config.saltPepperRate) {
          shaded = 255;
        }
      }

      const byte = Math.max(0, Math.min(255, Math.round(shaded)));
      const p = rowPix + ox * 4;
      rgba[p] = byte;
      rgba[p + 1] = byte;
      rgba[p + 2] = byte;
      rgba[p + 3] = 255;
    }
  }

  return { width: outW, height: outH, data: rgba, truths };
}

// ─── Instrumented Mock OpenCV WASM Module for Zero-Leak Verification ─────────

function createInstrumentedMockOpenCv(options?: { failOnWarp?: boolean }) {
  let allocatedCount = 0;
  let deletedCount = 0;

  class MockMat implements OmrOpenCvMat {
    rows: number;
    cols: number;
    data: Uint8Array;
    private isDeleted = false;

    constructor(rows = 1, cols = 1, data?: Uint8Array) {
      allocatedCount += 1;
      this.rows = rows;
      this.cols = cols;
      this.data = data ?? new Uint8Array(rows * cols);
    }

    delete() {
      if (this.isDeleted) return;
      this.isDeleted = true;
      deletedCount += 1;
      this.data = new Uint8Array(0);
    }
  }

  const cv: OmrOpenCvModule = {
    Mat: MockMat,
    Size: class {
      constructor(
        public width: number,
        public height: number,
      ) {}
    },
    Scalar: class {
      constructor(public v0: number) {}
    },
    CV_32FC2: 13,
    COLOR_RGBA2GRAY: 11,
    INTER_LINEAR: 1,
    BORDER_CONSTANT: 0,
    matFromArray(rows, cols, _type, arr) {
      return new MockMat(rows, cols, new Uint8Array(arr.length));
    },
    matFromImageData(img) {
      return new MockMat(img.height, img.width, new Uint8Array(img.data));
    },
    cvtColor(src, dst) {
      const m = dst as MockMat;
      m.rows = src.rows;
      m.cols = src.cols;
      const total = src.rows * src.cols;
      const gray = new Uint8Array(total);
      for (let i = 0, p = 0; i < total && p + 2 < src.data.length; i += 1, p += 4) {
        gray[i] = Math.round(0.299 * src.data[p]! + 0.587 * src.data[p + 1]! + 0.114 * src.data[p + 2]!);
      }
      m.data = gray;
    },
    getPerspectiveTransform() {
      return new MockMat(3, 3, new Uint8Array(9));
    },
    warpPerspective(_src, dst, _m, dsize) {
      if (options?.failOnWarp) {
        throw new Error("Simulated OpenCV WASM warp failure");
      }
      const size = dsize as { width: number; height: number };
      const m = dst as MockMat;
      m.rows = size.height;
      m.cols = size.width;
      m.data = new Uint8Array(size.width * size.height).fill(245);
    },
  };

  return {
    cv,
    stats: () => ({
      allocatedCount,
      deletedCount,
      activeCount: allocatedCount - deletedCount,
    }),
  };
}

// ─── Test Suite ──────────────────────────────────────────────────────────────

afterAll(async () => {
  attachLocalOpenCvModule(null);
  await closeBrowser();
});

describe("v8.1-S6 OMR CV Core & PDF Renderer — LOG-19 Mandatory Gate", () => {
  it("LOG-19: achieves >= 99.5% bubble accuracy across 100 degraded synthetic sheets (2,000+ questions), 100% double-mark flagging, and accurate X-strikeout detection", {
    timeout: 60_000,
  }, () => {
    const layouts: ReadonlyArray<{ layout: OmrSheetLayout; qCount: number; choices: OmrChoiceCount }> = [
      { layout: "a4_30_rtl", qCount: 30, choices: 4 },
      { layout: "a4_60_rtl", qCount: 40, choices: 5 },
      { layout: "a5_25_rtl", qCount: 20, choices: 4 },
      { layout: "a5_15_rtl", qCount: 15, choices: 5 },
    ];

    const totalSheets = 100;
    let totalQuestions = 0;
    let totalBubbles = 0;
    let correctQuestions = 0;

    let totalDoubleMarks = 0;
    let detectedDoubleMarks = 0;

    let totalXStrikeouts = 0;
    let detectedXStrikeouts = 0;
    let correctXReplacementChoices = 0;

    let totalBlanks = 0;
    let correctBlanks = 0;

    let fiducials4of4 = 0;
    let pureCvElapsedMs = 0;
    const t0 = performance.now();

    for (let s = 0; s < totalSheets; s += 1) {
      const cfg = layouts[s % layouts.length]!;
      // Sweep rotation smoothly across [-6°, +6°]
      const rotationDeg = -6 + (s / (totalSheets - 1)) * 12;
      const shadowStrength = 0.14 + ((s * 7) % 10) * 0.032; // up to ~0.43 uneven gradient/shadow
      const gaussianSigma = 3.5 + (s % 5) * 1.1; // 3.5 .. 7.9
      const saltPepperRate = 0.002 + (s % 4) * 0.0025; // 0.2% .. 0.95%

      const synthetic = generateSyntheticStressSheet({
        seed: 8100 + s * 37,
        sheetLayout: cfg.layout,
        questionCount: cfg.qCount,
        choiceCount: cfg.choices,
        rotationDeg,
        perspectiveJitter: 0.012,
        shadowStrength,
        gaussianSigma,
        saltPepperRate,
      });

      const tCvStart = performance.now();
      const result = scanOmrSheetBuffer(
        { width: synthetic.width, height: synthetic.height, data: synthetic.data },
        {
          sheetLayout: cfg.layout,
          questionCount: cfg.qCount,
          choiceCount: cfg.choices,
          assessmentId: 500 + s,
          formCode: "A",
        },
      );
      pureCvElapsedMs += performance.now() - tCvStart;

      expect(omrCvScanResultSchema.safeParse(result).success).toBe(true);
      if (result.fiducialsDetected === 4) fiducials4of4 += 1;

      totalBubbles += cfg.qCount * cfg.choices;

      for (const truth of synthetic.truths) {
        totalQuestions += 1;
        const ans = result.answers.find(a => a.questionNumber === truth.questionNumber);
        expect(ans).toBeDefined();
        if (!ans) continue;

        if (truth.kind === "solid") {
          if (ans.selectedChoiceIndex === truth.expectedChoiceIndex && ans.status !== "double_mark") {
            correctQuestions += 1;
          }
        } else if (truth.kind === "blank") {
          totalBlanks += 1;
          if (ans.status === "blank" && ans.selectedChoiceIndex === null) {
            correctBlanks += 1;
            correctQuestions += 1;
          }
        } else if (truth.kind === "double_mark") {
          totalDoubleMarks += 1;
          if (ans.status === "double_mark" && ans.needsHitl) {
            detectedDoubleMarks += 1;
            correctQuestions += 1;
          }
        } else if (truth.kind === "x_strikeout_replaced") {
          totalXStrikeouts += 1;
          const flaggedCrossed =
            ans.status === "crossed_out" &&
            Array.isArray(ans.crossedOutIndices) &&
            ans.crossedOutIndices.includes(truth.crossedChoiceIndex!);
          if (flaggedCrossed) {
            detectedXStrikeouts += 1;
          }
          if (ans.selectedChoiceIndex === truth.expectedChoiceIndex) {
            correctXReplacementChoices += 1;
          }
          if (flaggedCrossed && ans.selectedChoiceIndex === truth.expectedChoiceIndex) {
            correctQuestions += 1;
          }
        }
      }
    }

    const elapsedMs = Math.round(performance.now() - t0);
    const overallAccuracyPct = (correctQuestions / totalQuestions) * 100;
    const doubleMarkPct = (detectedDoubleMarks / Math.max(1, totalDoubleMarks)) * 100;
    const xStrikeoutPct = (detectedXStrikeouts / Math.max(1, totalXStrikeouts)) * 100;
    const xReplacementPct = (correctXReplacementChoices / Math.max(1, totalXStrikeouts)) * 100;
    const blankPct = (correctBlanks / Math.max(1, totalBlanks)) * 100;

    console.error(
      JSON.stringify({
        gate: "LOG-19",
        totalSheets,
        totalQuestions,
        totalBubbles,
        fiducials4of4,
        overallAccuracyPct: Number(overallAccuracyPct.toFixed(3)),
        doubleMarkFlagged: `${detectedDoubleMarks}/${totalDoubleMarks} (${doubleMarkPct.toFixed(2)}%)`,
        xStrikeoutDetected: `${detectedXStrikeouts}/${totalXStrikeouts} (${xStrikeoutPct.toFixed(2)}%)`,
        xReplacementAccuracy: `${correctXReplacementChoices}/${totalXStrikeouts} (${xReplacementPct.toFixed(2)}%)`,
        blankAccuracy: `${correctBlanks}/${totalBlanks} (${blankPct.toFixed(2)}%)`,
        pureCvElapsedMs: Math.round(pureCvElapsedMs),
        avgCvMsPerSheet: Number((pureCvElapsedMs / totalSheets).toFixed(2)),
        totalElapsedMs: elapsedMs,
      }),
    );

    expect(totalQuestions).toBeGreaterThanOrEqual(2000);
    expect(fiducials4of4).toBe(100);
    expect(overallAccuracyPct).toBeGreaterThanOrEqual(99.5);
    expect(totalDoubleMarks).toBeGreaterThan(20);
    expect(detectedDoubleMarks).toBe(totalDoubleMarks); // 100% double-mark flagging
    expect(totalXStrikeouts).toBeGreaterThan(20);
    expect(xStrikeoutPct).toBeGreaterThanOrEqual(98.0);
    expect(xReplacementPct).toBeGreaterThanOrEqual(98.0);
    expect(blankPct).toBeGreaterThanOrEqual(99.0);
  });

  it("auto-corrects 180-degree upside-down sheet orientation using asymmetric TL fiducial target", () => {
    const synthetic = generateSyntheticStressSheet({
      seed: 9091,
      sheetLayout: "a4_30_rtl",
      questionCount: 20,
      choiceCount: 4,
      rotationDeg: 2.5,
      perspectiveJitter: 0.008,
      shadowStrength: 0.25,
      gaussianSigma: 4,
      saltPepperRate: 0.003,
      upsideDown: true,
    });

    const result = scanOmrSheetBuffer(
      { width: synthetic.width, height: synthetic.height, data: synthetic.data },
      {
        sheetLayout: "a4_30_rtl",
        questionCount: 20,
        choiceCount: 4,
        assessmentId: 777,
      },
    );

    expect(result.fiducialsDetected).toBe(4);
    expect(result.orientationDeg).toBe(180);
    let matches = 0;
    for (const truth of synthetic.truths) {
      const ans = result.answers.find(a => a.questionNumber === truth.questionNumber);
      if (!ans) continue;
      if (truth.kind === "double_mark" && ans.status === "double_mark") matches += 1;
      else if (truth.kind === "blank" && ans.status === "blank") matches += 1;
      else if (ans.selectedChoiceIndex === truth.expectedChoiceIndex) matches += 1;
    }
    expect(matches).toBe(20);
  });

  it("maintains zero WASM Mat leaks & bounded memory across 30 consecutive worker scans (plus error cleanup)", () => {
    // 1. Verify worker guarantees zero network calls statically (strip comments first)
    const workerSrc = readFileSync(
      path.resolve(process.cwd(), "client/src/workers/omr-opencv.worker.ts"),
      "utf8",
    ).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    expect(workerSrc).not.toMatch(/\bfetch\s*\(/);
    expect(workerSrc).not.toMatch(/\bXMLHttpRequest\b/);
    expect(workerSrc).not.toMatch(/importScripts\s*\(/i);
    expect(workerSrc).not.toMatch(/https?:\/\//i);

    // 2. Run 30 consecutive scans with instrumented OpenCV WASM mock & verify 0 Mat leaks
    const mockOk = createInstrumentedMockOpenCv();
    attachLocalOpenCvModule(mockOk.cv);

    const initResp = processOmrWorkerRequest({ type: "init", requestId: "init-1" });
    expect(initResp.type).toBe("ready");
    if (initResp.type === "ready") {
      expect(initResp.engine).toBe("opencv_wasm");
      expect(initResp.offlineGuaranteed).toBe(true);
    }

    const sampleSheet = generateSyntheticStressSheet({
      seed: 4242,
      sheetLayout: "a5_15_rtl",
      questionCount: 15,
      choiceCount: 4,
      rotationDeg: 1.5,
      perspectiveJitter: 0.005,
      shadowStrength: 0.2,
      gaussianSigma: 3,
      saltPepperRate: 0.002,
    });

    const heapSamplesMb: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      // Fresh copy simulating transferred ArrayBuffer per camera frame
      const copy = new Uint8ClampedArray(sampleSheet.data).buffer;
      const resp = processOmrWorkerRequest({
        type: "scan",
        requestId: `scan-wasm-${i}`,
        payload: {
          width: sampleSheet.width,
          height: sampleSheet.height,
          buffer: copy,
          sheetLayout: "a5_15_rtl",
          questionCount: 15,
          choiceCount: 4,
          decodeQr: false,
        },
      });
      expect(resp.type).toBe("result");
      if (resp.type === "result") {
        expect(resp.activeWasmMats).toBe(0);
      }
      expect(mockOk.stats().activeCount).toBe(0);
      if (i % 10 === 9) {
        heapSamplesMb.push(process.memoryUsage().heapUsed / (1024 * 1024));
      }
    }

    expect(mockOk.stats().allocatedCount).toBeGreaterThan(150);
    expect(mockOk.stats().deletedCount).toBe(mockOk.stats().allocatedCount);
    expect(mockOk.stats().activeCount).toBe(0);

    // 3. Verify strict try/finally Mat disposal even when OpenCV throws mid-warp
    const mockFail = createInstrumentedMockOpenCv({ failOnWarp: true });
    expect(() =>
      runWithOpenCvMatScope(mockFail.cv, track => {
        const m1 = track(new mockFail.cv.Mat());
        const m2 = track(new mockFail.cv.Mat());
        const m3 = track(new mockFail.cv.Mat());
        mockFail.cv.warpPerspective(m1, m2, m3, new mockFail.cv.Size(10, 10), 1, 0, new mockFail.cv.Scalar(0));
      }),
    ).toThrow("Simulated OpenCV WASM warp failure");
    expect(mockFail.stats().activeCount).toBe(0);

    // 4. Verify pure-TS deterministic fallback works offline with 0 OpenCV attached
    attachLocalOpenCvModule(null);
    const pureStats = getOmrWorkerStats();
    expect(pureStats.engine).toBe("pure_ts_deterministic");
    expect(pureStats.activeWasmMats).toBe(0);

    const pureBuf = new Uint8ClampedArray(sampleSheet.data).buffer;
    const pureResp = processOmrWorkerRequest({
      type: "scan",
      requestId: "scan-pure-1",
      payload: {
        width: sampleSheet.width,
        height: sampleSheet.height,
        buffer: pureBuf,
        sheetLayout: "a5_15_rtl",
        questionCount: 15,
        choiceCount: 4,
        decodeQr: false,
      },
    });
    expect(pureResp.type).toBe("result");
    if (pureResp.type === "result") {
      expect(pureResp.engine).toBe("pure_ts_deterministic");
      expect(pureResp.result.fiducialsDetected).toBe(4);
      expect(pureResp.result.answers).toHaveLength(15);
    }

    // Heap growth across 30 scans must remain tightly bounded (< 160 MB even without forced GC)
    const heapSpreadMb = Math.max(...heapSamplesMb) - Math.min(...heapSamplesMb);
    expect(heapSpreadMb).toBeLessThan(160);
  });

  it("hard-refuses official_final_exam per Saudi 2025 Exam Guide", async () => {
    expect(() =>
      buildOmrSheetHtml({
        assessmentId: 99,
        title: "اختبار نهائي محظور",
        assessmentType: "official_final_exam",
        sheetLayout: "a4_30_rtl",
        questionCount: 20,
        choiceCount: 4,
        formCode: "A",
      }),
    ).toThrow(OmrForbiddenAssessmentTypeError);

    await expect(
      renderOmrSheetPdf({
        assessmentId: 99,
        title: "اختبار نهائي محظور",
        assessmentType: "official_final_exam",
        sheetLayout: "a4_30_rtl",
        questionCount: 20,
        choiceCount: 4,
        formCode: "A",
      }),
    ).rejects.toThrow(OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR);
  });

  it("renders crisp 1-page RTL A4 & A5 OMR PDFs, converts A4 via pdftoppm to /tmp/s6_omr_preview/sheet-a4.png, and verifies live QR + fiducials + 100% blank bubbles end-to-end", {
    timeout: 45_000,
  }, async () => {
    const previewDir = "/tmp/s6_omr_preview";
    mkdirSync(previewDir, { recursive: true });

    // 1. Render real A4 RTL bubble sheet (30 questions, أ ب ج د)
    const a4Spec = {
      assessmentId: 1447,
      title: "الاختبار التشخيصي القبلي — رياضيات الصف الثاني المتوسط",
      subject: "الرياضيات",
      grade: "الثاني المتوسط",
      assessmentType: "diagnostic" as const,
      sheetLayout: "a4_30_rtl" as const,
      questionCount: 30,
      choiceCount: 4 as const,
      formCode: "A" as const,
      schoolName: "متوسطة الملك عبدالعزيز النموذجية",
      teacherName: "أ. عبدالله السبيعي",
      studentCode: "4021",
      studentName: "خالد محمد العتيبي",
      sheetNonce: "s6-preview-a4",
      numeralMode: "western" as const,
    };

    const builtA4 = buildOmrSheetHtml(a4Spec);
    expect(builtA4.html).toContain(OMR_SHEET_NON_SUMMATIVE_HEADER_AR);
    expect(builtA4.html).toContain(OMR_PDPL_LOCAL_ONLY_NOTICE_AR);
    expect(builtA4.html).not.toContain("قائد مدرسة");
    expect(builtA4.html).not.toContain("إبلاس");
    expect(builtA4.html).not.toContain("إي بلس");

    const renderedA4 = await renderOmrSheetPdf(a4Spec);
    expect(renderedA4.mimeType).toBe("application/pdf");
    expect(renderedA4.headerNoticeAr).toBe(OMR_SHEET_NON_SUMMATIVE_HEADER_AR);
    expect(renderedA4.pdfBuffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(renderedA4.pdfBuffer.byteLength).toBeGreaterThan(15_000);

    const a4PdfPath = path.join(previewDir, "sheet-a4.pdf");
    const a4PngPrefix = path.join(previewDir, "sheet-a4-page");
    const a4PngFinal = path.join(previewDir, "sheet-a4.png");
    writeFileSync(a4PdfPath, renderedA4.pdfBuffer);

    // Assert exact 1 page via pdfinfo
    const infoOut = execFileSync("pdfinfo", [a4PdfPath], { encoding: "utf8" });
    expect(infoOut).toMatch(/Pages:\s+1\b/);

    // Assert non-summative header text embedded in PDF via pdftotext
    const pdfText = execFileSync("pdftotext", [a4PdfPath, "-"], { encoding: "utf8" });
    expect(pdfText).toContain("2025");
    expect(pdfText).toMatch(/تقييم|تكويني|تشخيصي/);
    expect(pdfText).not.toContain("قائد مدرسة");

    // Convert to PNG at 150 DPI via pdftoppm into /tmp/s6_omr_preview/sheet-a4.png
    rmSync(`${a4PngPrefix}-1.png`, { force: true });
    rmSync(a4PngFinal, { force: true });
    execFileSync("pdftoppm", ["-png", "-r", "150", a4PdfPath, a4PngPrefix]);
    const generatedPage1 = `${a4PngPrefix}-1.png`;
    expect(existsSync(generatedPage1)).toBe(true);
    renameSync(generatedPage1, a4PngFinal);
    expect(existsSync(a4PngFinal)).toBe(true);

    // Decode the real rendered A4 PNG and scan it live through our Worker + CV core!
    const pngBytes = readFileSync(a4PngFinal);
    const decodedPng = PNG.sync.read(pngBytes);
    expect(decodedPng.width).toBeGreaterThan(1100);
    expect(decodedPng.height).toBeGreaterThan(1600);

    const rgbaCopy = new Uint8ClampedArray(decodedPng.data).buffer;
    const liveWorkerResp = processOmrWorkerRequest({
      type: "scan",
      requestId: "live-pdf-a4",
      payload: {
        width: decodedPng.width,
        height: decodedPng.height,
        buffer: rgbaCopy,
        sheetLayout: "a4_30_rtl",
        questionCount: 30,
        choiceCount: 4,
        decodeQr: true,
      },
    });
    expect(liveWorkerResp.type).toBe("result");
    if (liveWorkerResp.type === "result") {
      // QR code decoded directly from real Chromium-printed PDF!
      expect(liveWorkerResp.qrDecoded).toEqual({
        v: 1,
        assessmentId: 1447,
        sheetLayout: "a4_30_rtl",
        questionCount: 30,
        choiceCount: 4,
        formCode: "A",
        studentCode: "4021",
        sheetNonce: "s6-preview-a4",
      });
      // All 4 corner fiducials detected on real printed PDF!
      expect(liveWorkerResp.result.fiducialsDetected).toBe(4);
      expect(liveWorkerResp.result.orientationDeg).toBe(0);
      // Every single bubble on the blank printed sheet is cleanly read as blank (0 false positives!)
      const blankCount = liveWorkerResp.result.answers.filter(a => a.status === "blank").length;
      expect(blankCount).toBe(30);
    }

    // 2. Render real A5 RTL bubble sheet (25 questions, أ ب ج د هـ) and assert exact 1 page A5
    const renderedA5 = await renderOmrSheetPdf({
      assessmentId: 1448,
      title: "تدريب محاكاة نافس — العلوم",
      subject: "العلوم",
      grade: "السادس الابتدائي",
      assessmentType: "nafs_drill",
      sheetLayout: "a5_25_rtl",
      questionCount: 25,
      choiceCount: 5,
      formCode: "B",
      schoolName: "ابتدائية الفيصلية",
      teacherName: "أ. نورة القحطاني",
      numeralMode: "arabic",
    });
    expect(renderedA5.pdfBuffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const a5PdfPath = path.join(previewDir, "sheet-a5.pdf");
    writeFileSync(a5PdfPath, renderedA5.pdfBuffer);
    const a5Info = execFileSync("pdfinfo", [a5PdfPath], { encoding: "utf8" });
    expect(a5Info).toMatch(/Pages:\s+1\b/);
    // A5 page size = 148mm x 210mm (~419.5-420 x 594.9-595.3 pts)
    expect(a5Info).toMatch(/Page size:\s+4(?:19|20)(?:\.\d+)?\s+x\s+59[45](?:\.\d+)?\s+pts/);
  });
});

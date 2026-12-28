/**
 * SERS v8.1-S10b — Local PDPL Redaction, Local Face-Blur (YuNet ONNX Hook + Deterministic Fallback)
 * & `pdpl-egress-spy` Core Guard (`LOG-26, 35`)
 *
 * Security & Saudi PDPL guarantees:
 * 1. `redactTextForAiEgress(text)` strips raw Saudi National IDs/Iqamas (Western, Arabic-Indic,
 *    Persian, spaced/dashed), Saudi mobile numbers, Saudi IBANs (`SA...`), email addresses,
 *    and student clinical/medical diagnoses (`findMedicalDiagnosisLeaks`) 100% locally.
 * 2. `blurFacesLocallyInImageBuffer(rgba, options)` irreversibly pixelates detected face regions
 *    100% locally using a pluggable YuNet ONNX detector (`OnnxYuNetDetector`) with a deterministic
 *    YCbCr skin-cluster + bounding-box fallback — ZERO external cloud vision calls ever!
 * 3. `assertPdplEgressClean(payload)` (`pdpl-egress-spy` core guard) recursively inspects every
 *    outgoing AI payload and throws `PdplEgressViolationError` (`code: "PDPL_EGRESS_VIOLATION"`)
 *    if ANY raw National ID, mobile number, IBAN, email, or medical diagnosis is present.
 *    Error messages report ONLY categories and field paths — NEVER raw PII values.
 */

import { createHash } from "node:crypto";
import {
  type FaceBoundingBox,
  type FaceBlurSummaryDto,
  type PdplRedactionCategory,
  type RagRedactionStats,
} from "../shared/launch-commerce-contracts";
import {
  findMedicalDiagnosisLeaks,
  FORBIDDEN_MEDICAL_DIAGNOSIS_PATTERNS,
} from "../shared/school-health-contracts";
import { invokeAiRouter2026 } from "./ai-router-2026";

// ─── 1. Digit & Arabic Text Normalization ────────────────────────────────────

const DIGIT_NORMALIZE_MAP: Readonly<Record<string, string>> = Object.freeze({
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
});

const ARABIC_DIACRITICS_AND_TATWEEL_RE =
  /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7-\u06E8\u06EA-\u06ED]/g;

export function normalizeDigitsToWestern(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, ch => DIGIT_NORMALIZE_MAP[ch] ?? ch);
}

export function normalizeArabicForSearch(input: string): string {
  return normalizeDigitsToWestern(input)
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS_AND_TATWEEL_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^a-zA-Z0-9\u0600-\u06FF\s\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// ─── 2. Saudi PII & Medical Diagnosis Detection Patterns ─────────────────────

/**
 * Saudi IBAN: `SA` followed by 2 check digits and 20 alphanumeric/digit characters
 * (24 chars total), allowing spaces or dashes between groups (e.g. `SA03 8000 0000 6080 1016 7519`).
 */
const SAUDI_IBAN_RE =
  /(?<![A-Za-z0-9])SA[\s\-]?[0-9]{2}(?:[\s\-]?[A-Za-z0-9]){20}(?![A-Za-z0-9])/gi;

/**
 * Saudi Mobile Number:
 * - `+9665xxxxxxxx`, `009665xxxxxxxx`, `9665xxxxxxxx`, `+966 05xxxxxxxx`, `05xxxxxxxx`
 * - Supports spaces, dashes, or dots between digit groups.
 */
const SAUDI_MOBILE_RE =
  /(?:(?:\+|00)?966[\s\-.]?0?5|(?<![0-9A-Za-z])05)(?:[\s\-.]?[0-9]){8}(?![0-9])/g;

/**
 * Saudi National ID (starts with 1) or Iqama (starts with 2):
 * Exact 10 digits, supporting optional spaces or dashes (e.g. `1023456789`, `1023-456-789`, `2 012 345 678`).
 * Excludes ISO timestamps like `2026-12-28 14:30` via lookahead/validator.
 */
const SAUDI_NATIONAL_ID_CANDIDATE_RE =
  /(?<![0-9])[12](?:[\s\-]?[0-9]){9}(?![0-9])/g;

const ISO_DATE_PREFIX_RE = /^(?:19|20)[0-9]{2}-[01][0-9]-[0-3][0-9][\s\-]+[0-2][0-9]$/;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

function isLikelySaudiNationalId(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (ISO_DATE_PREFIX_RE.test(trimmed)) return false;
  const digitsOnly = trimmed.replace(/[^0-9]/g, "");
  return digitsOnly.length === 10 && (digitsOnly.startsWith("1") || digitsOnly.startsWith("2"));
}

// ─── 3. Local PDPL Text Redaction (`redactTextForAiEgress`) ──────────────────

export interface RedactTextForAiEgressResult {
  readonly redactedText: string;
  readonly redactionsCount: number;
  readonly categories: readonly PdplRedactionCategory[];
  readonly stats: RagRedactionStats;
}

/**
 * Redacts all Saudi PDPL-sensitive data 100% locally BEFORE indexing or AI egress:
 * 1. Saudi IBANs (`SA...`)
 * 2. Saudi mobile numbers (`05...`, `+9665...`, Arabic-Indic & Persian digits)
 * 3. Saudi National IDs & Iqamas (10-digit `1...`/`2...`, Western/Arabic-Indic/Persian, spaced/dashed)
 * 4. Email addresses
 * 5. Student medical / clinical diagnoses (canonical `findMedicalDiagnosisLeaks`)
 */
export function redactTextForAiEgress(rawText: string): RedactTextForAiEgressResult {
  if (!rawText) {
    return {
      redactedText: "",
      redactionsCount: 0,
      categories: [],
      stats: {
        nationalIds: 0,
        saudiMobiles: 0,
        ibans: 0,
        emails: 0,
        medicalDiagnoses: 0,
        totalRedactions: 0,
        hadRedactions: false,
      },
    };
  }

  let working = normalizeDigitsToWestern(rawText);
  let ibans = 0;
  let saudiMobiles = 0;
  let nationalIds = 0;
  let emails = 0;
  let medicalDiagnoses = 0;

  // Pass 1: Saudi IBANs first (prevents embedded 10-digit runs from colliding with IDs/phones)
  working = working.replace(SAUDI_IBAN_RE, () => {
    ibans += 1;
    return "[آيبان-محجوب-PDPL]";
  });

  // Pass 2: Saudi mobile numbers (before 10-digit IDs so `05...`/`9665...` match cleanly)
  working = working.replace(SAUDI_MOBILE_RE, () => {
    saudiMobiles += 1;
    return "[جوال-محجوب-PDPL]";
  });

  // Pass 3: Saudi National IDs & Iqamas
  working = working.replace(SAUDI_NATIONAL_ID_CANDIDATE_RE, match => {
    if (!isLikelySaudiNationalId(match)) return match;
    nationalIds += 1;
    return "[هوية-محجوبة-PDPL]";
  });

  // Pass 4: Email addresses
  working = working.replace(EMAIL_RE, () => {
    emails += 1;
    return "[بريد-محجوب-PDPL]";
  });

  // Pass 5: Student medical / clinical diagnoses (canonical school-health patterns)
  if (findMedicalDiagnosisLeaks(working).length > 0) {
    let medicalClean = working.replace(ARABIC_DIACRITICS_AND_TATWEEL_RE, "");
    for (const basePattern of FORBIDDEN_MEDICAL_DIAGNOSIS_PATTERNS) {
      const flags = basePattern.flags.includes("g")
        ? basePattern.flags
        : `${basePattern.flags}g`;
      const tolerantSource = basePattern.source
        .replace(/ا/g, "[أإآٱا]")
        .replace(/ه/g, "[ةه]")
        .replace(/ي/g, "[يى]");
      const tolerantRe = new RegExp(tolerantSource, flags);
      medicalClean = medicalClean.replace(tolerantRe, matched => {
        const leadingSep = matched.match(/^[\s،,.;:()\-_/]+/)?.[0] ?? "";
        medicalDiagnoses += 1;
        return `${leadingSep}[تشخيص-محجوب-PDPL]`;
      });
    }

    // Final safety net if any multi-word or residual medical diagnosis survived
    if (findMedicalDiagnosisLeaks(medicalClean).length > 0) {
      const tokens = medicalClean.split(/(\s+)/);
      medicalClean = tokens
        .map(token => {
          if (findMedicalDiagnosisLeaks(token).length > 0) {
            medicalDiagnoses += 1;
            return "[تشخيص-محجوب-PDPL]";
          }
          return token;
        })
        .join("");
    }
    working = medicalClean;
  }

  const categories: PdplRedactionCategory[] = [];
  if (nationalIds > 0) categories.push("national_id");
  if (saudiMobiles > 0) categories.push("saudi_mobile");
  if (ibans > 0) categories.push("saudi_iban");
  if (emails > 0) categories.push("email");
  if (medicalDiagnoses > 0) categories.push("medical_diagnosis");

  const totalRedactions =
    nationalIds + saudiMobiles + ibans + emails + medicalDiagnoses;

  return {
    redactedText: working,
    redactionsCount: totalRedactions,
    categories,
    stats: {
      nationalIds,
      saudiMobiles,
      ibans,
      emails,
      medicalDiagnoses,
      totalRedactions,
      hadRedactions: totalRedactions > 0,
    },
  };
}

// ─── 4. `pdpl-egress-spy` Core Guard (`assertPdplEgressClean`) ───────────────

export interface PdplEgressViolationItem {
  readonly category: PdplRedactionCategory;
  readonly path: string;
  readonly count: number;
}

export class PdplEgressViolationError extends Error {
  readonly code = "PDPL_EGRESS_VIOLATION" as const;
  readonly violations: readonly PdplEgressViolationItem[];
  readonly categories: readonly PdplRedactionCategory[];

  constructor(violations: readonly PdplEgressViolationItem[], contextLabel?: string) {
    const categories = Array.from(new Set(violations.map(v => v.category)));
    const paths = Array.from(new Set(violations.map(v => v.path))).slice(0, 5);
    super(
      `PDPL_EGRESS_VIOLATION${contextLabel ? ` (${contextLabel})` : ""}: blocked outgoing AI payload containing raw sensitive categories [${categories.join(", ")}] at [${paths.join(", ")}]`,
    );
    this.name = "PdplEgressViolationError";
    this.violations = violations;
    this.categories = categories;
  }
}

function scanStringForPdplViolations(
  value: string,
  fieldPath: string,
  out: PdplEgressViolationItem[],
): void {
  if (!value || value.length < 3) return;
  const normalized = normalizeDigitsToWestern(value);

  // 1. IBANs
  const ibanMatches = normalized.match(SAUDI_IBAN_RE);
  if (ibanMatches && ibanMatches.length > 0) {
    out.push({ category: "saudi_iban", path: fieldPath, count: ibanMatches.length });
  }
  const withoutIbans = normalized.replace(SAUDI_IBAN_RE, " ");

  // 2. Saudi mobile numbers
  const mobileMatches = withoutIbans.match(SAUDI_MOBILE_RE);
  if (mobileMatches && mobileMatches.length > 0) {
    out.push({ category: "saudi_mobile", path: fieldPath, count: mobileMatches.length });
  }
  const withoutMobiles = withoutIbans.replace(SAUDI_MOBILE_RE, " ");

  // 3. Saudi National IDs / Iqamas
  const idCandidates = withoutMobiles.match(SAUDI_NATIONAL_ID_CANDIDATE_RE) ?? [];
  const validIds = idCandidates.filter(isLikelySaudiNationalId);
  if (validIds.length > 0) {
    out.push({ category: "national_id", path: fieldPath, count: validIds.length });
  }

  // 4. Emails
  const emailMatches = normalized.match(EMAIL_RE);
  if (emailMatches && emailMatches.length > 0) {
    out.push({ category: "email", path: fieldPath, count: emailMatches.length });
  }

  // 5. Medical diagnoses
  const medicalLeaks = findMedicalDiagnosisLeaks(normalized);
  if (medicalLeaks.length > 0) {
    out.push({
      category: "medical_diagnosis",
      path: fieldPath,
      count: medicalLeaks.length,
    });
  }
}

export function scanPayloadForPdplViolations(
  payload: unknown,
  rootPath = "payload",
  maxDepth = 12,
): { readonly clean: boolean; readonly violations: readonly PdplEgressViolationItem[] } {
  const violations: PdplEgressViolationItem[] = [];

  const visit = (node: unknown, currentPath: string, depth: number): void => {
    if (depth > maxDepth || node === null || node === undefined) return;
    if (typeof node === "string") {
      scanStringForPdplViolations(node, currentPath, violations);
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        visit(node[i], `${currentPath}[${i}]`, depth + 1);
      }
      return;
    }
    if (typeof node === "object") {
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        visit(val, `${currentPath}.${key}`, depth + 1);
      }
    }
  };

  visit(payload, rootPath, 0);
  return { clean: violations.length === 0, violations };
}

/**
 * `pdpl-egress-spy` mandatory gate: throws `PdplEgressViolationError` (`PDPL_EGRESS_VIOLATION`)
 * if ANY raw National ID, Saudi mobile, IBAN, email, or student medical diagnosis appears
 * anywhere inside an outgoing AI payload.
 */
export function assertPdplEgressClean(payload: unknown, contextLabel = "ai_egress"): void {
  const scan = scanPayloadForPdplViolations(payload);
  if (!scan.clean) {
    throw new PdplEgressViolationError(scan.violations, contextLabel);
  }
}

/**
 * Spy-guarded wrapper around `invokeAiRouter2026`.
 * Enforces `assertPdplEgressClean` strictly BEFORE the external AI router is ever called.
 */
export async function invokeAiRouter2026Guarded(
  input: Parameters<typeof invokeAiRouter2026>[0],
  invoker: typeof invokeAiRouter2026 = invokeAiRouter2026,
): Promise<Awaited<ReturnType<typeof invokeAiRouter2026>>> {
  assertPdplEgressClean(
    {
      prompt: input.prompt,
      systemInstruction: input.systemInstruction,
      responseJsonSchema: input.responseJsonSchema,
    },
    `aiRouter2026:${input.taskClass ?? "fast_draft"}`,
  );
  return invoker(input);
}

// ─── 5. Local Face-Blur Pipeline (Pluggable YuNet ONNX + Deterministic Fallback) ─

export interface RgbaImageBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/**
 * Pluggable local ONNX YuNet face detector interface (zero cloud calls).
 * Compatible with `onnxruntime-node` or any local WASM/ONNX YuNet model runner.
 */
export interface OnnxYuNetDetector {
  readonly modelName?: string;
  detectFaces(
    rgba: RgbaImageBuffer,
  ): Promise<readonly FaceBoundingBox[]> | readonly FaceBoundingBox[];
}

export interface FaceBlurOptions {
  /** Optional pluggable local YuNet ONNX detector (takes priority over deterministic fallback). */
  readonly detector?: OnnxYuNetDetector;
  /** Optional explicit bounding boxes (e.g. client-confirmed regions) to blur deterministically. */
  readonly explicitBoxes?: ReadonlyArray<{
    x: number;
    y: number;
    width: number;
    height: number;
    confidence?: number;
  }>;
  /** Pixelation block size in pixels (default 12; irreversible mosaic anonymization). */
  readonly blockSizePx?: number;
  /** Expansion padding ratio around each face bounding box (default 0.12). */
  readonly expandRatio?: number;
  /** Enable deterministic local YCbCr skin-cluster face region fallback (default true). */
  readonly enableSkinRegionFallback?: boolean;
}

export interface LocalFaceBlurResult {
  readonly blurredImage: RgbaImageBuffer;
  readonly summary: FaceBlurSummaryDto;
}

function sha256OfBytes(bytes: Uint8ClampedArray): string {
  return createHash("sha256")
    .update(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    .digest("hex");
}

function isYCbCrSkinPixel(r: number, g: number, b: number, a: number): boolean {
  if (a < 128) return false;
  // Standard BT.601 RGB -> YCbCr skin-tone range (Chai & Ngan / Kovac)
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 45 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;
}

/**
 * Deterministic 100%-local skin-region bounding box detector fallback.
 * Uses coarse spatial grid connected components in YCbCr color space so face-like
 * skin regions are reliably localized and blurred even when ONNX weights are absent.
 */
export function detectFaceRegionsSkinFallback(rgba: RgbaImageBuffer): FaceBoundingBox[] {
  const { width, height, data } = rgba;
  if (width < 8 || height < 8) return [];

  const cellSize = Math.max(2, Math.min(8, Math.floor(Math.min(width, height) / 16) || 2));
  const cols = Math.ceil(width / cellSize);
  const rows = Math.ceil(height / cellSize);
  const activeGrid = new Uint8Array(cols * rows);

  for (let cy = 0; cy < rows; cy += 1) {
    const yStart = cy * cellSize;
    const yEnd = Math.min(height, yStart + cellSize);
    for (let cx = 0; cx < cols; cx += 1) {
      const xStart = cx * cellSize;
      const xEnd = Math.min(width, xStart + cellSize);
      let skinPixels = 0;
      let totalPixels = 0;
      for (let py = yStart; py < yEnd; py += 1) {
        for (let px = xStart; px < xEnd; px += 1) {
          const idx = (py * width + px) * 4;
          if (isYCbCrSkinPixel(data[idx]!, data[idx + 1]!, data[idx + 2]!, data[idx + 3]!)) {
            skinPixels += 1;
          }
          totalPixels += 1;
        }
      }
      if (totalPixels > 0 && skinPixels / totalPixels >= 0.45) {
        activeGrid[cy * cols + cx] = 1;
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
  const boxes: FaceBoundingBox[] = [];
  const totalImageArea = width * height;
  const minArea = Math.max(16, Math.floor(totalImageArea * 0.005));

  for (let cy = 0; cy < rows; cy += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      const startIdx = cy * cols + cx;
      if (!activeGrid[startIdx] || visited[startIdx]) continue;

      let minCx = cx;
      let maxCx = cx;
      let minCy = cy;
      let maxCy = cy;
      let cellCount = 0;
      const queue: number[] = [startIdx];
      visited[startIdx] = 1;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        const qy = Math.floor(cur / cols);
        const qx = cur % cols;
        cellCount += 1;
        if (qx < minCx) minCx = qx;
        if (qx > maxCx) maxCx = qx;
        if (qy < minCy) minCy = qy;
        if (qy > maxCy) maxCy = qy;

        const neighbors = [
          [qx - 1, qy],
          [qx + 1, qy],
          [qx, qy - 1],
          [qx, qy + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const nIdx = ny * cols + nx;
          if (activeGrid[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }

      const bx = minCx * cellSize;
      const by = minCy * cellSize;
      const bw = Math.min(width - bx, (maxCx - minCx + 1) * cellSize);
      const bh = Math.min(height - by, (maxCy - minCy + 1) * cellSize);
      const area = bw * bh;
      const aspect = bw / Math.max(1, bh);

      if (area >= minArea && aspect >= 0.35 && aspect <= 2.5) {
        const fillDensity = (cellCount * cellSize * cellSize) / Math.max(1, area);
        boxes.push({
          x: bx,
          y: by,
          width: bw,
          height: bh,
          confidence: Number(Math.min(0.95, Math.max(0.5, fillDensity)).toFixed(3)),
          detector: "skin_region_fallback",
        });
      }
    }
  }

  return boxes;
}

/**
 * Helper adapter for wiring an `onnxruntime-node` YuNet session into `OnnxYuNetDetector`.
 * Expects raw YuNet detection rows `[x, y, w, h, score]` in input-image coordinates or normalized [0..1].
 */
export function createOnnxYuNetDetector(config: {
  readonly modelName?: string;
  readonly scoreThreshold?: number;
  readonly runInference: (
    rgba: RgbaImageBuffer,
  ) =>
    | Promise<ReadonlyArray<readonly [number, number, number, number, number]>>
    | ReadonlyArray<readonly [number, number, number, number, number]>;
}): OnnxYuNetDetector {
  const scoreThreshold = config.scoreThreshold ?? 0.5;
  return {
    modelName: config.modelName ?? "face_detection_yunet_2023mar.onnx",
    async detectFaces(rgba: RgbaImageBuffer): Promise<FaceBoundingBox[]> {
      const rows = await config.runInference(rgba);
      const boxes: FaceBoundingBox[] = [];
      for (const row of rows) {
        const [rx, ry, rw, rh, score] = row;
        if (!Number.isFinite(score) || score < scoreThreshold) continue;
        const normalized = rx <= 1 && ry <= 1 && rw <= 1 && rh <= 1;
        const x = Math.max(0, Math.round(normalized ? rx * rgba.width : rx));
        const y = Math.max(0, Math.round(normalized ? ry * rgba.height : ry));
        const width = Math.max(1, Math.round(normalized ? rw * rgba.width : rw));
        const height = Math.max(1, Math.round(normalized ? rh * rgba.height : rh));
        boxes.push({
          x,
          y,
          width: Math.min(rgba.width - x, width),
          height: Math.min(rgba.height - y, height),
          confidence: Number(Math.min(1, Math.max(0, score)).toFixed(3)),
          detector: "onnx_yunet",
        });
      }
      return boxes;
    },
  };
}

/**
 * Applies irreversible block-mosaic pixelation blur locally inside the target RGBA buffer.
 * Every pixel in each `blockSize × blockSize` tile is overwritten with the coarse quantized
 * block average so facial landmarks cannot be reconstructed.
 */
function applyIrreversiblePixelationToBox(
  data: Uint8ClampedArray,
  imgWidth: number,
  imgHeight: number,
  box: FaceBoundingBox,
  blockSizePx: number,
  expandRatio: number,
): FaceBoundingBox {
  const padX = Math.round(box.width * expandRatio);
  const padY = Math.round(box.height * expandRatio);
  const x0 = Math.max(0, Math.floor(box.x - padX));
  const y0 = Math.max(0, Math.floor(box.y - padY));
  const x1 = Math.min(imgWidth, Math.ceil(box.x + box.width + padX));
  const y1 = Math.min(imgHeight, Math.ceil(box.y + box.height + padY));

  const effectiveBlock = Math.max(
    4,
    Math.min(blockSizePx, Math.max(4, Math.floor(Math.min(x1 - x0, y1 - y0) / 2))),
  );

  for (let by = y0; by < y1; by += effectiveBlock) {
    const byEnd = Math.min(y1, by + effectiveBlock);
    for (let bx = x0; bx < x1; bx += effectiveBlock) {
      const bxEnd = Math.min(x1, bx + effectiveBlock);
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let count = 0;

      for (let py = by; py < byEnd; py += 1) {
        for (let px = bx; px < bxEnd; px += 1) {
          const idx = (py * imgWidth + px) * 4;
          rSum += data[idx]!;
          gSum += data[idx + 1]!;
          bSum += data[idx + 2]!;
          aSum += data[idx + 3]!;
          count += 1;
        }
      }

      if (count === 0) continue;
      // Quantize averaged channel values to 8-step buckets for extra irreversibility
      const avgR = Math.round(rSum / count / 8) * 8;
      const avgG = Math.round(gSum / count / 8) * 8;
      const avgB = Math.round(bSum / count / 8) * 8;
      const avgA = Math.round(aSum / count);

      for (let py = by; py < byEnd; py += 1) {
        for (let px = bx; px < bxEnd; px += 1) {
          const idx = (py * imgWidth + px) * 4;
          data[idx] = Math.min(255, avgR);
          data[idx + 1] = Math.min(255, avgG);
          data[idx + 2] = Math.min(255, avgB);
          data[idx + 3] = Math.min(255, avgA);
        }
      }
    }
  }

  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
    confidence: box.confidence,
    detector: box.detector,
  };
}

/**
 * Local-only face-blur pipeline:
 * 1. Validates RGBA buffer integrity (`data.length === width * height * 4`).
 * 2. Detects face regions via pluggable local `OnnxYuNetDetector` (if provided),
 *    optional `explicitBoxes`, or deterministic YCbCr skin-cluster fallback.
 * 3. Irreversibly pixelates every detected face bounding box on a cloned buffer.
 * 4. Guarantees ZERO external cloud vision calls (`externalCloudCalls: 0`).
 */
export async function blurFacesLocallyInImageBuffer(
  rgba: RgbaImageBuffer,
  options: FaceBlurOptions = {},
): Promise<LocalFaceBlurResult> {
  const { width, height, data } = rgba;
  const expectedLength = width * height * 4;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error("Invalid RGBA image dimensions for local face blur");
  }
  if (data.length !== expectedLength) {
    throw new Error(
      `Invalid RGBA buffer length: expected ${expectedLength} bytes, got ${data.length}`,
    );
  }

  const blockSizePx = Math.max(4, Math.min(64, Math.round(options.blockSizePx ?? 12)));
  const expandRatio = Math.max(0, Math.min(0.4, options.expandRatio ?? 0.12));
  const beforeSha256 = sha256OfBytes(data);

  let detectorUsed: "onnx_yunet" | "skin_region_fallback" = "skin_region_fallback";
  let detectedBoxes: FaceBoundingBox[] = [];

  if (options.detector) {
    detectorUsed = "onnx_yunet";
    const yunetBoxes = await options.detector.detectFaces(rgba);
    detectedBoxes = yunetBoxes
      .filter(b => b.width > 0 && b.height > 0)
      .map(b => ({ ...b, detector: "onnx_yunet" as const }));
  }

  if (options.explicitBoxes && options.explicitBoxes.length > 0) {
    for (const eb of options.explicitBoxes) {
      if (eb.width > 0 && eb.height > 0) {
        detectedBoxes.push({
          x: Math.max(0, Math.round(eb.x)),
          y: Math.max(0, Math.round(eb.y)),
          width: Math.min(width, Math.round(eb.width)),
          height: Math.min(height, Math.round(eb.height)),
          confidence: eb.confidence ?? 0.99,
          detector: detectorUsed,
        });
      }
    }
  }

  if (detectedBoxes.length === 0 && options.enableSkinRegionFallback !== false) {
    const fallbackBoxes = detectFaceRegionsSkinFallback(rgba);
    if (fallbackBoxes.length > 0) {
      detectorUsed = "skin_region_fallback";
      detectedBoxes = fallbackBoxes;
    }
  }

  const outData = new Uint8ClampedArray(data);
  const appliedBoxes: FaceBoundingBox[] = [];
  for (const box of detectedBoxes) {
    const applied = applyIrreversiblePixelationToBox(
      outData,
      width,
      height,
      box,
      blockSizePx,
      expandRatio,
    );
    if (applied.width > 0 && applied.height > 0) {
      appliedBoxes.push(applied);
    }
  }

  const afterSha256 = sha256OfBytes(outData);

  return {
    blurredImage: {
      width,
      height,
      data: outData,
    },
    summary: {
      facesDetected: detectedBoxes.length,
      regionsBlurred: appliedBoxes.length,
      detectorUsed,
      externalCloudCalls: 0,
      irreversiblePixelation: true,
      blockSizePx,
      boundingBoxes: appliedBoxes,
      beforeSha256,
      afterSha256,
    },
  };
}

// ─── 6. Chunking & Arabic-Normalized BM25 Lexical Ranking ────────────────────

const ARABIC_STOP_WORDS = new Set([
  "في",
  "من",
  "الي",
  "على",
  "علي",
  "عن",
  "مع",
  "هذا",
  "هذه",
  "ذلك",
  "تلك",
  "التي",
  "الذي",
  "الذين",
  "او",
  "و",
  "ثم",
  "ان",
  "ما",
  "لا",
  "لم",
  "لن",
  "قد",
  "كل",
  "بين",
  "تم",
  "وفق",
  "the",
  "and",
  "for",
  "with",
]);

export function tokenizeArabicBm25(text: string): string[] {
  const norm = normalizeArabicForSearch(text);
  if (!norm) return [];
  return norm
    .split(/\s+/)
    .map(tok => tok.replace(/^ال(?=\S{3,})/, ""))
    .filter(tok => tok.length >= 2 && !ARABIC_STOP_WORDS.has(tok));
}

export function chunkRedactedText(
  redactedText: string,
  maxCharsPerChunk = 750,
  overlapChars = 80,
): string[] {
  const cleaned = redactedText.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxCharsPerChunk) return [cleaned];

  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buffer = "";

  const pushWithOverlap = (segment: string) => {
    chunks.push(segment.trim());
  };

  for (const para of paragraphs) {
    if (buffer.length + para.length + 2 <= maxCharsPerChunk) {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
      continue;
    }
    if (buffer) {
      pushWithOverlap(buffer);
      const tail = overlapChars > 0 ? buffer.slice(-overlapChars).trim() : "";
      buffer = tail ? `${tail}\n${para}` : para;
    } else {
      buffer = para;
    }

    while (buffer.length > maxCharsPerChunk) {
      const slicePoint = buffer.lastIndexOf(" ", maxCharsPerChunk);
      const cut = slicePoint > Math.floor(maxCharsPerChunk * 0.5) ? slicePoint : maxCharsPerChunk;
      pushWithOverlap(buffer.slice(0, cut));
      const nextStart = Math.max(0, cut - overlapChars);
      buffer = buffer.slice(nextStart).trim();
    }
  }

  if (buffer.trim()) {
    pushWithOverlap(buffer);
  }

  return chunks;
}

export interface Bm25CandidateChunk {
  readonly documentId: number;
  readonly chunkIndex: number;
  readonly text: string;
}

export interface Bm25RankedChunk extends Bm25CandidateChunk {
  readonly score: number;
  readonly matchedTerms: readonly string[];
}

/**
 * Deterministic BM25 ranking over Arabic-normalized chunks (`k1 = 1.5`, `b = 0.75`).
 */
export function rankChunksBm25Arabic(
  query: string,
  candidates: readonly Bm25CandidateChunk[],
  topK = 5,
): Bm25RankedChunk[] {
  const queryTerms = Array.from(new Set(tokenizeArabicBm25(query)));
  if (queryTerms.length === 0 || candidates.length === 0) return [];

  const tokenizedDocs = candidates.map(c => tokenizeArabicBm25(c.text));
  const N = candidates.length;
  const avgDl =
    tokenizedDocs.reduce((sum, toks) => sum + toks.length, 0) / Math.max(1, N);

  const df = new Map<string, number>();
  for (const toks of tokenizedDocs) {
    const unique = Array.from(new Set(toks));
    for (const term of queryTerms) {
      for (const docTerm of unique) {
        if (docTerm === term || docTerm.includes(term) || term.includes(docTerm)) {
          df.set(term, (df.get(term) ?? 0) + 1);
          break;
        }
      }
    }
  }

  const k1 = 1.5;
  const b = 0.75;
  const scored: Bm25RankedChunk[] = [];

  for (let i = 0; i < candidates.length; i += 1) {
    const toks = tokenizedDocs[i]!;
    const dl = Math.max(1, toks.length);
    let score = 0;
    const matchedTerms: string[] = [];

    for (const term of queryTerms) {
      let tf = 0;
      for (const docTerm of toks) {
        if (docTerm === term) {
          tf += 1;
        } else if (term.length >= 3 && (docTerm.includes(term) || term.includes(docTerm))) {
          tf += 0.65;
        }
      }
      if (tf <= 0) continue;
      matchedTerms.push(term);
      const docFreq = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * dl) / Math.max(1, avgDl))));
    }

    if (score > 0) {
      scored.push({
        ...candidates[i]!,
        score: Number(score.toFixed(4)),
        matchedTerms,
      });
    }
  }

  scored.sort((a, bItem) => bItem.score - a.score || a.documentId - bItem.documentId);
  return scored.slice(0, Math.max(1, topK));
}

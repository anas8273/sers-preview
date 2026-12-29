#!/usr/bin/env node
/**
 * SERS v8.3-S15 — 3D GLB/glTF Asset Optimization & Budget Gate Script
 *
 * Inspects any `.glb` or `.gltf` file locally without heavy runtime dependencies:
 *   - Verifies `.glb` binary magic (`glTF` / 0x46546C67) and version 2
 *   - Enforces strict <= 4 MB (4,194,304 bytes) classroom budget
 *   - Estimates triangle count from JSON chunk meshes/accessors (<= 50,000 tris)
 *   - Inspects embedded PNG/JPEG/WebP texture dimensions (<= 1024px)
 *   - Checks compression codec (`EXT_meshopt_compression` / `KHR_draco_mesh_compression`)
 *   - Prints structured pass/fail JSON + exact `@gltf-transform/cli` optimization recipe
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SERS_GLB_MAX_BYTES = 4 * 1024 * 1024; // 4,194,304 bytes
export const SERS_GLB_MAX_TRIANGLES = 50_000;
export const SERS_GLB_MAX_TEXTURE_PX = 1024;
export const GLB_MAGIC_UINT32 = 0x46546c67; // "glTF" in little-endian
export const GLB_CHUNK_JSON = 0x4e4f534a; // "JSON"
export const GLB_CHUNK_BIN = 0x004e4942; // "BIN\0"

export function buildGltfTransformCommand(inputPath, outputPath) {
  const safeInput = inputPath || "model.glb";
  const parsed = path.parse(safeInput);
  const safeOutput =
    outputPath ||
    path.join(parsed.dir || ".", `${parsed.name}.optimized.glb`);
  return `npx @gltf-transform/cli optimize "${safeInput}" "${safeOutput}" --compress meshopt --texture-compress webp --texture-size ${SERS_GLB_MAX_TEXTURE_PX}`;
}

function estimateTrianglesFromGltfJson(gltf) {
  if (!gltf || !Array.isArray(gltf.meshes)) return 0;
  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  let total = 0;

  for (const mesh of gltf.meshes) {
    if (!mesh || !Array.isArray(mesh.primitives)) continue;
    for (const prim of mesh.primitives) {
      if (!prim) continue;
      // mode 4 = TRIANGLES (default when omitted), 5 = TRIANGLE_STRIP, 6 = TRIANGLE_FAN
      const mode = prim.mode ?? 4;
      let vertexOrIndexCount = 0;

      if (typeof prim.indices === "number" && accessors[prim.indices]) {
        vertexOrIndexCount = Number(accessors[prim.indices].count) || 0;
      } else if (
        prim.attributes &&
        typeof prim.attributes.POSITION === "number" &&
        accessors[prim.attributes.POSITION]
      ) {
        vertexOrIndexCount = Number(accessors[prim.attributes.POSITION].count) || 0;
      }

      if (mode === 4) {
        total += Math.floor(vertexOrIndexCount / 3);
      } else if ((mode === 5 || mode === 6) && vertexOrIndexCount >= 3) {
        total += vertexOrIndexCount - 2;
      }
    }
  }
  return total;
}

function readImageDimensionsFromSlice(bytes) {
  if (!bytes || bytes.length < 24) return 0;

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16, height@20 (big-endian)
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const w = view.getUint32(16, false);
    const h = view.getUint32(20, false);
    return Math.max(w, h);
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunkTag = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunkTag === "VP8X" && bytes.length >= 30) {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return Math.max(w, h);
    }
    if (chunkTag === "VP8 " && bytes.length >= 30) {
      const w = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const h = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      return Math.max(w, h);
    }
  }

  // JPEG: FF D8 ... SOF0 (C0) / SOF2 (C2)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (marker === 0xc0 || marker === 0xc2) {
        const h = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const w = (bytes[offset + 7] << 8) | bytes[offset + 8];
        return Math.max(w, h);
      }
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  return 0;
}

function estimateMaxTexturePx(gltf, binBytes) {
  if (!gltf || !Array.isArray(gltf.images)) return 0;
  const bufferViews = Array.isArray(gltf.bufferViews) ? gltf.bufferViews : [];
  let maxPx = 0;

  for (const img of gltf.images) {
    if (!img) continue;
    if (typeof img.extras?.width === "number" || typeof img.extras?.height === "number") {
      maxPx = Math.max(maxPx, Number(img.extras.width) || 0, Number(img.extras.height) || 0);
    }
    if (binBytes && typeof img.bufferView === "number" && bufferViews[img.bufferView]) {
      const bv = bufferViews[img.bufferView];
      const start = Number(bv.byteOffset) || 0;
      const end = Math.min(binBytes.length, start + (Number(bv.byteLength) || 0));
      if (end > start) {
        const dim = readImageDimensionsFromSlice(binBytes.subarray(start, end));
        if (dim > maxPx) maxPx = dim;
      }
    }
  }
  return maxPx;
}

function detectCompressionCodec(gltf) {
  const used = new Set([
    ...(Array.isArray(gltf?.extensionsUsed) ? gltf.extensionsUsed : []),
    ...(Array.isArray(gltf?.extensionsRequired) ? gltf.extensionsRequired : []),
  ]);
  if (used.has("EXT_meshopt_compression")) return "meshopt";
  if (used.has("KHR_draco_mesh_compression")) return "draco";
  return "uncompressed";
}

export function inspectGlbBuffer(inputBuffer, fileName = "model.glb") {
  const bytes =
    inputBuffer instanceof Uint8Array
      ? inputBuffer
      : new Uint8Array(inputBuffer);
  const ext = path.extname(fileName).toLowerCase();
  const byteSize = bytes.byteLength;
  const budgetRatioPct = Math.round((byteSize / SERS_GLB_MAX_BYTES) * 1000) / 10;
  const errors = [];
  const warnings = [];
  const optimizeCommand = buildGltfTransformCommand(fileName);

  let format = ext === ".gltf" ? "gltf" : "glb";
  let magicValid = false;
  let version = null;
  let gltfJson = null;
  let binBytes = null;

  if (ext !== ".glb" && ext !== ".gltf") {
    errors.push(`Unsupported 3D file extension "${ext || "(none)"}"; expected .glb or .gltf.`);
  }

  if (format === "glb") {
    if (byteSize < 12) {
      errors.push("GLB header is truncated (< 12 bytes).");
    } else {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const magic = view.getUint32(0, true);
      version = view.getUint32(4, true);
      const declaredLength = view.getUint32(8, true);

      magicValid = magic === GLB_MAGIC_UINT32;
      if (!magicValid) {
        errors.push(
          `Invalid GLB magic header (0x${magic.toString(16)}); expected 0x${GLB_MAGIC_UINT32.toString(16)} ("glTF").`,
        );
      }
      if (version !== 2) {
        errors.push(`Unsupported glTF binary version ${version}; expected version 2.`);
      }
      if (declaredLength > byteSize) {
        warnings.push(
          `Declared GLB byteLength (${declaredLength}) exceeds actual buffer length (${byteSize}).`,
        );
      }

      // Walk GLB chunks
      let offset = 12;
      while (magicValid && offset + 8 <= byteSize) {
        const chunkLength = view.getUint32(offset, true);
        const chunkType = view.getUint32(offset + 4, true);
        const chunkStart = offset + 8;
        const chunkEnd = Math.min(byteSize, chunkStart + chunkLength);

        if (chunkType === GLB_CHUNK_JSON && chunkEnd > chunkStart) {
          const text = new TextDecoder("utf-8").decode(bytes.subarray(chunkStart, chunkEnd));
          try {
            gltfJson = JSON.parse(text.trim());
          } catch {
            errors.push("Failed to parse GLB JSON chunk.");
          }
        } else if (chunkType === GLB_CHUNK_BIN && chunkEnd > chunkStart) {
          binBytes = bytes.subarray(chunkStart, chunkEnd);
        }

        if (chunkLength === 0) break;
        offset = chunkStart + chunkLength;
      }
    }
  } else {
    try {
      gltfJson = JSON.parse(new TextDecoder("utf-8").decode(bytes));
      magicValid = Boolean(gltfJson && gltfJson.asset && gltfJson.asset.version);
      version = gltfJson?.asset?.version ? Number.parseInt(String(gltfJson.asset.version), 10) : null;
      if (!magicValid) {
        errors.push("Invalid glTF JSON: missing asset.version.");
      }
    } catch {
      errors.push("Failed to parse .gltf JSON document.");
    }
  }

  const triangleCount = estimateTrianglesFromGltfJson(gltfJson);
  const maxTexturePx = estimateMaxTexturePx(gltfJson, binBytes);
  const compressionCodec = detectCompressionCodec(gltfJson);

  if (byteSize > SERS_GLB_MAX_BYTES) {
    errors.push(
      `Asset size ${(byteSize / (1024 * 1024)).toFixed(2)} MB exceeds the strict 4.00 MB SERS classroom budget.`,
    );
  }
  if (triangleCount > SERS_GLB_MAX_TRIANGLES) {
    errors.push(
      `Triangle count ${triangleCount.toLocaleString("en-US")} exceeds the 50,000 triangle mobile budget.`,
    );
  }
  if (maxTexturePx > SERS_GLB_MAX_TEXTURE_PX) {
    errors.push(
      `Max texture dimension ${maxTexturePx}px exceeds the 1024px budget.`,
    );
  }
  if (compressionCodec === "uncompressed" && byteSize > 256 * 1024) {
    warnings.push(
      "Geometry is uncompressed; apply Meshopt + WebP compression via @gltf-transform/cli before shipping.",
    );
  }

  return {
    passed: errors.length === 0,
    fileName: path.basename(fileName),
    format,
    byteSize,
    maxBytes: SERS_GLB_MAX_BYTES,
    budgetRatioPct,
    magicValid,
    version,
    triangleCount,
    maxTriangles: SERS_GLB_MAX_TRIANGLES,
    maxTexturePx,
    maxAllowedTexturePx: SERS_GLB_MAX_TEXTURE_PX,
    compressionCodec,
    errors,
    warnings,
    optimizeCommand,
  };
}

export function inspectGlbFile(filePath) {
  const resolved = path.resolve(filePath);
  const buf = fs.readFileSync(resolved);
  return inspectGlbBuffer(buf, resolved);
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const target = process.argv[2];
  if (!target || target === "--help" || target === "-h") {
    console.log(
      JSON.stringify(
        {
          usage: "node scripts/optimize-3d-glb.mjs <path-to-model.glb|.gltf>",
          budget: {
            maxBytes: SERS_GLB_MAX_BYTES,
            maxTriangles: SERS_GLB_MAX_TRIANGLES,
            maxTexturePx: SERS_GLB_MAX_TEXTURE_PX,
          },
          exampleOptimizeCommand: buildGltfTransformCommand("input.glb", "output.glb"),
        },
        null,
        2,
      ),
    );
    process.exit(target ? 0 : 1);
  }

  if (!fs.existsSync(target)) {
    console.error(JSON.stringify({ passed: false, errors: [`File not found: ${target}`] }, null, 2));
    process.exit(1);
  }

  const report = inspectGlbFile(target);
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.passed ? 0 : 1);
}

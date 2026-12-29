import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  SERS_3D_CONTEXT_RECOVERY_SLA_MS,
  SERS_3D_MAX_TRIANGLES,
  SERS_3D_MODELS_CATALOG,
} from "@shared/v8-s15-3d-lab-contracts";
import {
  PROCEDURAL_MODEL_IDS,
  applyCrossSection,
  applyExplodeFactor,
  buildProceduralSersModel,
  countGroupTriangles,
} from "./procedural-models";
import {
  buildContextLossRecoveryReport,
  detectWebGlCapabilities,
  resolveViewportQuality,
} from "./Sers3dViewport";
// @ts-expect-error -- standalone ESM .mjs CLI script tested directly in Vitest
import {
  GLB_CHUNK_BIN,
  GLB_CHUNK_JSON,
  GLB_MAGIC_UINT32,
  SERS_GLB_MAX_BYTES,
  buildGltfTransformCommand,
  inspectGlbBuffer,
} from "../../../../scripts/optimize-3d-glb.mjs";

function createSyntheticGlbBuffer(options: {
  gltfJson: Record<string, unknown>;
  binPayload?: Uint8Array;
  magic?: number;
  version?: number;
}): Uint8Array {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(options.gltfJson));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonChunkLen = jsonBytes.length + jsonPad;

  const binBytes = options.binPayload ?? new Uint8Array(0);
  const binPad = binBytes.length > 0 ? (4 - (binBytes.length % 4)) % 4 : 0;
  const binChunkLen = binBytes.length + binPad;
  const hasBin = binChunkLen > 0;

  const totalLength = 12 + 8 + jsonChunkLen + (hasBin ? 8 + binChunkLen : 0);
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);

  view.setUint32(0, options.magic ?? GLB_MAGIC_UINT32, true);
  view.setUint32(4, options.version ?? 2, true);
  view.setUint32(8, totalLength, true);

  // JSON chunk
  view.setUint32(12, jsonChunkLen, true);
  view.setUint32(16, GLB_CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i += 1) {
    out[20 + jsonBytes.length + i] = 0x20; // space padding per GLB spec
  }

  // Optional BIN chunk
  if (hasBin) {
    const binHeaderOffset = 20 + jsonChunkLen;
    view.setUint32(binHeaderOffset, binChunkLen, true);
    view.setUint32(binHeaderOffset + 4, GLB_CHUNK_BIN, true);
    out.set(binBytes, binHeaderOffset + 8);
  }

  return out;
}

function createFakePngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

describe("SERS v8.3-S15 Procedural Three.js 3D Engine", () => {
  it("covers all 8 Saudi K-12 catalog models", () => {
    const catalogIds = SERS_3D_MODELS_CATALOG.map((m) => m.id).sort();
    const proceduralIds = [...PROCEDURAL_MODEL_IDS].sort();
    expect(proceduralIds).toEqual(catalogIds);
    expect(proceduralIds).toHaveLength(8);
  });

  it.each(SERS_3D_MODELS_CATALOG.map((m) => m.id))(
    "builds %s cleanly within <= 50,000 triangles with explode, cross-section, animate, and leak-free dispose",
    (modelId) => {
      const built = buildProceduralSersModel(modelId);
      expect(built.modelId).toBe(modelId);
      expect(built.parts.length).toBeGreaterThanOrEqual(4);
      expect(built.triangleCount).toBeGreaterThan(0);
      expect(built.triangleCount).toBeLessThanOrEqual(SERS_3D_MAX_TRIANGLES);
      expect(countGroupTriangles(built.group)).toBe(built.triangleCount);

      // Explode factor moves parts to basePos + explodeOffset and resets cleanly at 0
      const movablePart = built.parts.find((p) => p.explodeOffset.lengthSq() > 0.01);
      expect(movablePart).toBeDefined();
      if (movablePart) {
        const startPos = movablePart.basePos.clone();
        applyExplodeFactor(built.parts, 1);
        expect(movablePart.mesh.position.distanceTo(startPos)).toBeCloseTo(
          movablePart.explodeOffset.length(),
          4,
        );
        applyExplodeFactor(built.parts, 0);
        expect(movablePart.mesh.position.distanceTo(startPos)).toBeCloseTo(0, 5);
      }

      // Cross-section toggles clipping planes and restores original material side
      applyCrossSection(built.group, true);
      expect(built.group.userData.crossSectionEnabled).toBe(true);
      let clippedMeshCount = 0;
      built.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.userData.clippable !== false) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat && mat.clippingPlanes && mat.clippingPlanes.length === 1) {
              clippedMeshCount += 1;
            }
          }
        }
      });
      expect(clippedMeshCount).toBeGreaterThan(0);

      applyCrossSection(built.group, false);
      expect(built.group.userData.crossSectionEnabled).toBe(false);
      built.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat && mat.clippingPlanes) {
              expect(mat.clippingPlanes).toHaveLength(0);
            }
          }
        }
      });

      // Animation tick & full GPU disposal execute cleanly
      expect(() => built.animate(1.25, 0.016)).not.toThrow();
      expect(() => built.dispose()).not.toThrow();
      expect(built.group.children).toHaveLength(0);
    },
  );

  it("falls back safely when given an unknown model ID", () => {
    const fallback = buildProceduralSersModel("unknown-custom-id");
    expect(fallback.triangleCount).toBeGreaterThan(0);
    expect(fallback.triangleCount).toBeLessThanOrEqual(SERS_3D_MAX_TRIANGLES);
    expect(() => fallback.dispose()).not.toThrow();
  });
});

describe("SERS v8.3-S15 4-Tier Progressive Degradation & < 300ms WebGL Recovery", () => {
  it("probes WebGL safely in headless/Node environments with zero exceptions", () => {
    const caps = detectWebGlCapabilities();
    expect(caps).toEqual({ webgl2Supported: false, webgl1Supported: false });
  });

  it("caps Tier 3 DPR <= 2, enforces Tier 2 demand frameloop & DPR=1, and degrades cleanly without WebGL", () => {
    const tier3 = resolveViewportQuality(
      {
        preference: "tier3_full_3d",
        webgl2Supported: true,
        webgl1Supported: true,
        prefersReducedMotion: false,
        projectorMode: false,
      },
      3,
    );
    expect(tier3.tier).toBe("tier3_full_3d");
    expect(tier3.dpr).toBe(2);
    expect(tier3.frameloop).toBe("always");

    const tier2 = resolveViewportQuality(
      {
        preference: "tier2_lite_3d",
        webgl2Supported: true,
        webgl1Supported: true,
      },
      2,
    );
    expect(tier2.tier).toBe("tier2_lite_3d");
    expect(tier2.dpr).toBe(1);
    expect(tier2.frameloop).toBe("demand");
    expect(tier2.shadowsEnabled).toBe(false);

    const noGpuAuto = resolveViewportQuality(
      {
        preference: "auto",
        webgl2Supported: false,
        webgl1Supported: false,
      },
      2,
    );
    expect(noGpuAuto.tier).toBe("tier1_interactive_svg");
    expect(noGpuAuto.frameloop).toBe("none");

    const printTier = resolveViewportQuality(
      {
        preference: "tier0_static_print",
        webgl2Supported: true,
        webgl1Supported: true,
      },
      2,
    );
    expect(printTier.tier).toBe("tier0_static_print");
    expect(printTier.frameloop).toBe("none");
  });

  it("computes < 300ms webglcontextlost recovery SLA report and locks fallback tier", () => {
    const fast = buildContextLossRecoveryReport(100, 112, "tier3_full_3d", 1);
    expect(fast.fallbackTier).toBe("tier1_interactive_svg");
    expect(fast.elapsedMs).toBe(12);
    expect(fast.withinSla).toBe(true);
    expect(fast.elapsedMs).toBeLessThan(SERS_3D_CONTEXT_RECOVERY_SLA_MS);
    expect(fast.count).toBe(1);
    expect(fast.noticeAr).toContain("300ms");

    const slow = buildContextLossRecoveryReport(100, 520, "tier2_lite_3d", 2);
    expect(slow.fallbackTier).toBe("tier1_interactive_svg");
    expect(slow.elapsedMs).toBe(420);
    expect(slow.withinSla).toBe(false);
    expect(slow.count).toBe(2);

    const postLoss = resolveViewportQuality(
      {
        preference: "auto",
        webgl2Supported: true,
        webgl1Supported: true,
        contextLossCount: 1,
      },
      2,
    );
    expect(postLoss.tier).toBe("tier1_interactive_svg");
  });
});

describe("scripts/optimize-3d-glb.mjs Asset Gate Validation", () => {
  it("passes a compliant (< 4 MB, <= 50k tris, <= 1024px, meshopt) synthetic GLB", () => {
    const png512 = createFakePngHeader(512, 512);
    const buf = createSyntheticGlbBuffer({
      gltfJson: {
        asset: { version: "2.0" },
        extensionsUsed: ["EXT_meshopt_compression"],
        accessors: [{ count: 3600 }],
        meshes: [{ primitives: [{ indices: 0, mode: 4 }] }],
        bufferViews: [{ byteOffset: 0, byteLength: png512.length }],
        images: [{ bufferView: 0, mimeType: "image/png" }],
      },
      binPayload: png512,
    });

    const report = inspectGlbBuffer(buf, "cell-biology.glb");
    expect(report.passed).toBe(true);
    expect(report.magicValid).toBe(true);
    expect(report.version).toBe(2);
    expect(report.triangleCount).toBe(1200);
    expect(report.maxTexturePx).toBe(512);
    expect(report.compressionCodec).toBe("meshopt");
    expect(report.errors).toHaveLength(0);
    expect(report.optimizeCommand).toContain("npx @gltf-transform/cli optimize");
    expect(report.optimizeCommand).toContain("--compress meshopt");
    expect(report.optimizeCommand).toContain("--texture-compress webp");
    expect(report.optimizeCommand).toContain("--texture-size 1024");
  });

  it("rejects an oversized (> 4 MB) synthetic GLB and prints optimization recipe", () => {
    const oversizedBin = new Uint8Array(SERS_GLB_MAX_BYTES + 256 * 1024);
    const buf = createSyntheticGlbBuffer({
      gltfJson: {
        asset: { version: "2.0" },
        accessors: [{ count: 900 }],
        meshes: [{ primitives: [{ indices: 0, mode: 4 }] }],
      },
      binPayload: oversizedBin,
    });

    const report = inspectGlbBuffer(buf, "bloated-heart.glb");
    expect(report.passed).toBe(false);
    expect(report.magicValid).toBe(true);
    expect(report.byteSize).toBeGreaterThan(SERS_GLB_MAX_BYTES);
    expect(report.errors.some((e: string) => e.includes("4.00 MB"))).toBe(true);
    expect(report.optimizeCommand).toBe(buildGltfTransformCommand("bloated-heart.glb"));
  });

  it("rejects invalid GLB magic bytes, excessive triangles, and >1024px textures", () => {
    const badMagic = createSyntheticGlbBuffer({
      gltfJson: { asset: { version: "2.0" } },
      magic: 0xdeadbeef,
    });
    const badMagicReport = inspectGlbBuffer(badMagic, "corrupted.glb");
    expect(badMagicReport.passed).toBe(false);
    expect(badMagicReport.magicValid).toBe(false);

    const png2048 = createFakePngHeader(2048, 2048);
    const heavyBuf = createSyntheticGlbBuffer({
      gltfJson: {
        asset: { version: "2.0" },
        accessors: [{ count: 180_000 }], // 60,000 triangles
        meshes: [{ primitives: [{ indices: 0, mode: 4 }] }],
        bufferViews: [{ byteOffset: 0, byteLength: png2048.length }],
        images: [{ bufferView: 0, mimeType: "image/png" }],
      },
      binPayload: png2048,
    });
    const heavyReport = inspectGlbBuffer(heavyBuf, "heavy-volcano.glb");
    expect(heavyReport.passed).toBe(false);
    expect(heavyReport.triangleCount).toBe(60_000);
    expect(heavyReport.maxTexturePx).toBe(2048);
    expect(heavyReport.errors.some((e: string) => e.includes("50,000"))).toBe(true);
    expect(heavyReport.errors.some((e: string) => e.includes("1024px"))).toBe(true);
  });
});

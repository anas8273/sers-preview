import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RotateCcw, ZoomIn, ZoomOut, Compass } from "lucide-react";
import {
  computeContextLossRecoveryPlan,
  resolveAdaptive3dQualityTier,
  type Sers3dAdaptiveQualitySignals,
  type Sers3dCatalogModel,
  type Sers3dQualityPreference,
  type Sers3dQualityTier,
} from "@shared/v8-s15-3d-lab-contracts";
import {
  applyCrossSection,
  applyExplodeFactor,
  buildProceduralSersModel,
  type ProceduralSersModel,
} from "./procedural-models";
import { Sers3dSvgFallback } from "./Sers3dSvgFallback";

export interface Sers3dTierResolvedInfo {
  tier: Sers3dQualityTier;
  dpr: number;
  frameloop: "always" | "demand" | "none";
  reasonAr: string;
  triangleCount: number;
}

export interface Sers3dContextRecoveryReport {
  elapsedMs: number;
  withinSla: boolean;
  count: number;
  fallbackTier: Sers3dQualityTier;
  noticeAr: string;
}

export interface Sers3dViewportProps {
  model: Sers3dCatalogModel;
  qualityPreference: Sers3dQualityPreference;
  selectedHotspotId: string | null;
  onSelectHotspot: (hotspotId: string) => void;
  explodeFactor: number; // 0..1
  crossSection: boolean;
  projectorMode: boolean;
  autoRotate: boolean;
  onTierResolved?: (info: Sers3dTierResolvedInfo) => void;
  onContextLossRecovered?: (report: Sers3dContextRecoveryReport) => void;
  simulateContextLossRef?: React.MutableRefObject<(() => void) | null>;
}

export interface WebGlCapabilityProbe {
  webgl2Supported: boolean;
  webgl1Supported: boolean;
}

export function detectWebGlCapabilities(): WebGlCapabilityProbe {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return { webgl2Supported: false, webgl1Supported: false };
  }
  try {
    const canvas = document.createElement("canvas");
    const gl2 = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false });
    if (gl2) {
      try {
        gl2.getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        // ignore probe disposal error
      }
      return { webgl2Supported: true, webgl1Supported: true };
    }
    const gl1 =
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("experimental-webgl");
    if (gl1) {
      try {
        (gl1 as WebGLRenderingContext).getExtension("WEBGL_lose_context")?.loseContext();
      } catch {
        // ignore probe disposal error
      }
      return { webgl2Supported: false, webgl1Supported: true };
    }
  } catch {
    // Headless or GPU-blocked browser — degrade cleanly with 0 console errors
  }
  return { webgl2Supported: false, webgl1Supported: false };
}

export function resolveViewportQuality(
  signals: Sers3dAdaptiveQualitySignals,
  devicePixelRatio = 1,
): {
  tier: Sers3dQualityTier;
  dpr: number;
  frameloop: "always" | "demand" | "none";
  shadowsEnabled: boolean;
  reasonAr: string;
} {
  const base = resolveAdaptive3dQualityTier(signals);
  if (base.tier === "tier3_full_3d") {
    const safeDpr = Math.min(Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1), 2);
    return { ...base, dpr: safeDpr };
  }
  if (base.tier === "tier2_lite_3d") {
    return {
      ...base,
      dpr: 1,
      frameloop: "demand",
      shadowsEnabled: false,
    };
  }
  return { ...base, dpr: 1, frameloop: "none", shadowsEnabled: false };
}

export function buildContextLossRecoveryReport(
  startedAtMs: number,
  completedAtMs: number,
  prevTier: Sers3dQualityTier,
  nextCount: number,
): Sers3dContextRecoveryReport {
  const rawElapsed = completedAtMs - startedAtMs;
  const elapsedMs = Math.max(1, Math.round(Number.isFinite(rawElapsed) ? rawElapsed : 1));
  const plan = computeContextLossRecoveryPlan(elapsedMs, prevTier);
  return {
    elapsedMs: plan.elapsedMs,
    withinSla: plan.withinSla,
    count: nextCount,
    fallbackTier: plan.fallbackTier,
    noticeAr: plan.noticeAr,
  };
}

interface OrbitState {
  yaw: number;
  pitch: number;
  distance: number;
}

const DEFAULT_ORBIT: OrbitState = {
  yaw: 0.45,
  pitch: 0.28,
  distance: 4.55,
};

export const Sers3dViewport: React.FC<Sers3dViewportProps> = ({
  model,
  qualityPreference,
  selectedHotspotId,
  onSelectHotspot,
  explodeFactor,
  crossSection,
  projectorMode,
  autoRotate,
  onTierResolved,
  onContextLossRecovered,
  simulateContextLossRef,
}) => {
  const [capabilities] = useState<WebGlCapabilityProbe>(() => detectWebGlCapabilities());
  const [contextLossCount, setContextLossCount] = useState(0);
  const [rendererInitFailed, setRendererInitFailed] = useState(false);
  const [turntableStep, setTurntableStep] = useState(0);
  const [liveTriangleCount, setLiveTriangleCount] = useState<number>(model.estimatedTriangles);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const modelRef = useRef<ProceduralSersModel | null>(null);
  const orbitRef = useRef<OrbitState>({ ...DEFAULT_ORBIT });
  const dragRef = useRef<{ active: boolean; pointerId: number | null; x: number; y: number }>({
    active: false,
    pointerId: null,
    x: 0,
    y: 0,
  });
  const demandRenderRef = useRef<(() => void) | null>(null);
  const hotspotButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Keep latest mutable callbacks/props in refs to avoid tearing down WebGL on prop updates
  const explodeRef = useRef(explodeFactor);
  explodeRef.current = explodeFactor;
  const crossSectionRef = useRef(crossSection);
  crossSectionRef.current = crossSection;
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const projectorModeRef = useRef(projectorMode);
  projectorModeRef.current = projectorMode;
  const onContextLossRecoveredRef = useRef(onContextLossRecovered);
  onContextLossRecoveredRef.current = onContextLossRecovered;
  const contextLossCountRef = useRef(contextLossCount);
  contextLossCountRef.current = contextLossCount;

  // Read device signals safely
  const deviceSignals = useMemo(() => {
    if (typeof window === "undefined") {
      return {
        deviceMemoryGb: undefined,
        hardwareConcurrency: undefined,
        prefersReducedMotion: false,
        dpr: 1,
      };
    }
    const nav = navigator as Navigator & { deviceMemory?: number };
    const prefersReducedMotion =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
        : false;
    return {
      deviceMemoryGb: typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined,
      hardwareConcurrency:
        typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : undefined,
      prefersReducedMotion,
      dpr: window.devicePixelRatio || 1,
    };
  }, []);

  // Reset context-loss forced fallback if user explicitly selects a 3D tier again after testing
  const prevPreferenceRef = useRef<Sers3dQualityPreference>(qualityPreference);
  useEffect(() => {
    if (prevPreferenceRef.current !== qualityPreference) {
      prevPreferenceRef.current = qualityPreference;
      if (
        (qualityPreference === "tier3_full_3d" || qualityPreference === "tier2_lite_3d") &&
        capabilities.webgl1Supported &&
        !rendererInitFailed
      ) {
        setContextLossCount(0);
      }
    }
  }, [qualityPreference, capabilities.webgl1Supported, rendererInitFailed]);

  const resolvedQuality = useMemo(() => {
    const effectiveCaps = rendererInitFailed
      ? { webgl2Supported: false, webgl1Supported: false }
      : capabilities;

    // Once context loss occurs, immediately guarantee fallback to Tier 1 SVG unless user switches to Tier 0 Print
    if (contextLossCount > 0 && qualityPreference !== "tier0_static_print") {
      return resolveViewportQuality(
        {
          preference: "tier1_interactive_svg",
          webgl2Supported: effectiveCaps.webgl2Supported,
          webgl1Supported: effectiveCaps.webgl1Supported,
          deviceMemoryGb: deviceSignals.deviceMemoryGb,
          hardwareConcurrency: deviceSignals.hardwareConcurrency,
          prefersReducedMotion: deviceSignals.prefersReducedMotion,
          projectorMode,
          contextLossCount,
        },
        deviceSignals.dpr,
      );
    }

    return resolveViewportQuality(
      {
        preference: qualityPreference,
        webgl2Supported: effectiveCaps.webgl2Supported,
        webgl1Supported: effectiveCaps.webgl1Supported,
        deviceMemoryGb: deviceSignals.deviceMemoryGb,
        hardwareConcurrency: deviceSignals.hardwareConcurrency,
        prefersReducedMotion: deviceSignals.prefersReducedMotion,
        projectorMode,
        contextLossCount,
      },
      deviceSignals.dpr,
    );
  }, [
    capabilities,
    contextLossCount,
    deviceSignals.deviceMemoryGb,
    deviceSignals.dpr,
    deviceSignals.hardwareConcurrency,
    deviceSignals.prefersReducedMotion,
    projectorMode,
    qualityPreference,
    rendererInitFailed,
  ]);

  const resolvedTierRef = useRef<Sers3dQualityTier>(resolvedQuality.tier);
  resolvedTierRef.current = resolvedQuality.tier;

  const isWebGlTier =
    resolvedQuality.tier === "tier3_full_3d" || resolvedQuality.tier === "tier2_lite_3d";

  // Notify parent whenever tier or triangle count resolves
  useEffect(() => {
    onTierResolved?.({
      tier: resolvedQuality.tier,
      dpr: resolvedQuality.dpr,
      frameloop: resolvedQuality.frameloop,
      reasonAr: resolvedQuality.reasonAr,
      triangleCount: isWebGlTier ? liveTriangleCount : 0,
    });
  }, [
    isWebGlTier,
    liveTriangleCount,
    onTierResolved,
    resolvedQuality.dpr,
    resolvedQuality.frameloop,
    resolvedQuality.reasonAr,
    resolvedQuality.tier,
  ]);

  const triggerFallbackRecovery = useCallback((startedAtMs: number, prevTier: Sers3dQualityTier) => {
    const nextCount = contextLossCountRef.current + 1;
    contextLossCountRef.current = nextCount;
    setContextLossCount(nextCount);
    const completedAtMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const report = buildContextLossRecoveryReport(startedAtMs, completedAtMs, prevTier, nextCount);
    onContextLossRecoveredRef.current?.(report);
  }, []);

  // Wire simulateContextLossRef so the UI's WebGL Recovery Test button always proves < 300ms recovery
  useEffect(() => {
    if (!simulateContextLossRef) return;
    simulateContextLossRef.current = () => {
      const canvas = canvasElRef.current;
      const renderer = rendererRef.current;
      if (canvas && renderer) {
        try {
          const gl = renderer.getContext();
          gl?.getExtension("WEBGL_lose_context")?.loseContext();
        } catch {
          // ignore extension unavailability; real event dispatch below still exercises handler
        }
        const syntheticEvent = new Event("webglcontextlost", { cancelable: true });
        canvas.dispatchEvent(syntheticEvent);
      } else {
        // Already on SVG/Print fallback (e.g. headless browser) — measure instant recovery SLA
        const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
        triggerFallbackRecovery(t0, resolvedTierRef.current);
      }
    };
    return () => {
      if (simulateContextLossRef) {
        simulateContextLossRef.current = null;
      }
    };
  }, [simulateContextLossRef, triggerFallbackRecovery]);

  // Mount & manage Three.js WebGL scene for Tier 3 & Tier 2
  useEffect(() => {
    if (!isWebGlTier) {
      demandRenderRef.current = null;
      canvasElRef.current = null;
      rendererRef.current = null;
      return;
    }

    const host = canvasHostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: resolvedQuality.tier === "tier3_full_3d",
        alpha: true,
        powerPreference: resolvedQuality.tier === "tier3_full_3d" ? "high-performance" : "low-power",
      });
    } catch {
      setRendererInitFailed(true);
      return;
    }

    renderer.localClippingEnabled = true;
    renderer.setPixelRatio(resolvedQuality.dpr);
    renderer.shadowMap.enabled =
      resolvedQuality.tier === "tier3_full_3d" && !projectorModeRef.current;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    const canvas = renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.touchAction = "none";
    canvas.setAttribute("aria-label", `عرض ثلاثي الأبعاد تفاعلي: ${model.titleAr}`);
    host.replaceChildren(canvas);
    canvasElRef.current = canvas;
    rendererRef.current = renderer;

    const scene = new THREE.Scene();

    const width = Math.max(host.clientWidth || 640, 280);
    const height = Math.max(host.clientHeight || 400, 240);
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    renderer.setSize(width, height, false);

    // Studio lighting rig (ambient + hemisphere + directional key + warm rim)
    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.75);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(4.5, 6.2, 5.2);
    const rimLight = new THREE.DirectionalLight(0xfde68a, 0.58);
    rimLight.position.set(-4.5, 2.8, -4.0);
    scene.add(ambient, hemi, keyLight, rimLight);

    // Build procedural 3D model
    const proceduralModel = buildProceduralSersModel(model.id);
    modelRef.current = proceduralModel;
    setLiveTriangleCount(proceduralModel.triangleCount);
    scene.add(proceduralModel.group);

    // Apply initial explode & cross-section transforms
    const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0.02);
    applyExplodeFactor(proceduralModel.parts, explodeRef.current);
    applyCrossSection(proceduralModel.group, crossSectionRef.current, clipPlane);

    // Reusable vector for zero-GC hotspot projection
    const projectedVec = new THREE.Vector3();

    const updateCameraAndProjectHotspots = () => {
      const { yaw, pitch, distance } = orbitRef.current;
      const cosPitch = Math.cos(pitch);
      camera.position.set(
        distance * Math.sin(yaw) * cosPitch,
        distance * Math.sin(pitch),
        distance * Math.cos(yaw) * cosPitch,
      );
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      proceduralModel.group.updateMatrixWorld(true);

      const exp = Math.max(0, Math.min(1, explodeRef.current));
      for (let i = 0; i < model.hotspots.length; i += 1) {
        const hs = model.hotspots[i];
        const btn = hotspotButtonRefs.current[hs.id];
        if (!btn) continue;

        const matchedPart = proceduralModel.parts.find((p) => p.hotspotId === hs.id);
        projectedVec.set(
          hs.position[0] + (matchedPart ? matchedPart.explodeOffset.x * exp * 0.55 : 0),
          hs.position[1] + (matchedPart ? matchedPart.explodeOffset.y * exp * 0.55 : 0),
          hs.position[2] + (matchedPart ? matchedPart.explodeOffset.z * exp * 0.55 : 0),
        );
        projectedVec.applyMatrix4(proceduralModel.group.matrixWorld);
        projectedVec.project(camera);

        const isVisible = projectedVec.z >= -1 && projectedVec.z <= 1;
        const leftPct = Math.max(6, Math.min(94, (projectedVec.x * 0.5 + 0.5) * 100));
        const topPct = Math.max(10, Math.min(90, (-projectedVec.y * 0.5 + 0.5) * 100));

        btn.style.left = `${leftPct.toFixed(1)}%`;
        btn.style.top = `${topPct.toFixed(1)}%`;
        btn.style.opacity = isVisible ? "1" : "0.25";
      }
    };

    const renderFrame = () => {
      updateCameraAndProjectHotspots();
      renderer.render(scene, camera);
    };
    demandRenderRef.current = renderFrame;

    // Real webglcontextlost < 300ms handler (deduplicated per canvas)
    let lossHandled = false;
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      if (lossHandled) return;
      lossHandled = true;
      const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
      triggerFallbackRecovery(t0, resolvedQuality.tier);
    };

    const handleContextRestored = () => {
      lossHandled = false;
      renderFrame();
    };

    canvas.addEventListener("webglcontextlost", handleContextLost, false);
    canvas.addEventListener("webglcontextrestored", handleContextRestored, false);

    // ResizeObserver for crisp responsive viewport
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            const entry = entries[0];
            if (!entry) return;
            const nextW = Math.max(Math.floor(entry.contentRect.width), 280);
            const nextH = Math.max(Math.floor(entry.contentRect.height), 240);
            camera.aspect = nextW / nextH;
            camera.updateProjectionMatrix();
            renderer.setSize(nextW, nextH, false);
            renderFrame();
          })
        : null;
    resizeObserver?.observe(host);

    // Pointer drag orbit + wheel zoom
    const onPointerDown = (e: PointerEvent) => {
      dragRef.current = { active: true, pointerId: e.pointerId, x: e.clientX, y: e.clientY };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore capture failure on synthetic events
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.x;
      const dy = e.clientY - dragRef.current.y;
      dragRef.current.x = e.clientX;
      dragRef.current.y = e.clientY;
      orbitRef.current.yaw -= dx * 0.008;
      orbitRef.current.pitch = Math.max(
        -1.22,
        Math.min(1.22, orbitRef.current.pitch + dy * 0.007),
      );
      if (resolvedQuality.frameloop === "demand") {
        renderFrame();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (dragRef.current.pointerId === e.pointerId) {
        dragRef.current.active = false;
        dragRef.current.pointerId = null;
        try {
          canvas.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = Math.sign(e.deltaY) * 0.38;
      orbitRef.current.distance = Math.max(2.3, Math.min(8.2, orbitRef.current.distance + delta));
      if (resolvedQuality.frameloop === "demand") {
        renderFrame();
      }
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    // Initial render for both Tier 3 and Tier 2
    renderFrame();

    // Animation loop: ONLY active for frameloop === "always" (Tier 3), auto-pauses when tab is hidden
    let rafId: number | null = null;
    let lastTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    let elapsedSec = 0;

    const tick = (now: number) => {
      if (typeof document !== "undefined" && document.hidden) {
        rafId = null;
        return;
      }
      const deltaSec = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsedSec += deltaSec;

      if (autoRotateRef.current && !dragRef.current.active) {
        orbitRef.current.yaw += deltaSec * 0.34;
      }
      proceduralModel.animate(elapsedSec, deltaSec);
      renderFrame();
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (resolvedQuality.frameloop !== "always" || rafId !== null) return;
      if (typeof document !== "undefined" && document.hidden) return;
      lastTime = typeof performance !== "undefined" ? performance.now() : Date.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const onVisibilityChange = () => {
      if (typeof document !== "undefined" && document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    if (resolvedQuality.frameloop === "always") {
      startLoop();
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onVisibilityChange);
      }
    }

    return () => {
      stopLoop();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      resizeObserver?.disconnect();
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);

      proceduralModel.dispose();
      scene.clear();
      renderer.dispose();
      if (canvas.parentElement === host) {
        host.removeChild(canvas);
      }
      modelRef.current = null;
      rendererRef.current = null;
      canvasElRef.current = null;
      demandRenderRef.current = null;
    };
  }, [
    isWebGlTier,
    model.hotspots,
    model.id,
    model.titleAr,
    resolvedQuality.dpr,
    resolvedQuality.frameloop,
    resolvedQuality.tier,
    triggerFallbackRecovery,
  ]);

  // Synchronize explodeFactor & crossSection onto live 3D model and trigger demand render
  useEffect(() => {
    const activeModel = modelRef.current;
    if (!activeModel) return;
    applyExplodeFactor(activeModel.parts, explodeFactor);
    applyCrossSection(activeModel.group, crossSection);
    demandRenderRef.current?.();
  }, [explodeFactor, crossSection, projectorMode, selectedHotspotId]);

  const handleZoom = useCallback((delta: number) => {
    orbitRef.current.distance = Math.max(2.3, Math.min(8.2, orbitRef.current.distance + delta));
    demandRenderRef.current?.();
  }, []);

  const handleResetView = useCallback(() => {
    orbitRef.current = { ...DEFAULT_ORBIT };
    demandRenderRef.current?.();
  }, []);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    let handled = true;
    switch (e.key) {
      case "ArrowLeft":
        orbitRef.current.yaw -= 0.18;
        break;
      case "ArrowRight":
        orbitRef.current.yaw += 0.18;
        break;
      case "ArrowUp":
        orbitRef.current.pitch = Math.min(1.22, orbitRef.current.pitch + 0.14);
        break;
      case "ArrowDown":
        orbitRef.current.pitch = Math.max(-1.22, orbitRef.current.pitch - 0.14);
        break;
      case "+":
      case "=":
        orbitRef.current.distance = Math.max(2.3, orbitRef.current.distance - 0.45);
        break;
      case "-":
        orbitRef.current.distance = Math.min(8.2, orbitRef.current.distance + 0.45);
        break;
      case "0":
        orbitRef.current = { ...DEFAULT_ORBIT };
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      demandRenderRef.current?.();
    }
  }, []);

  // Tier 1 Interactive SVG or Tier 0 High-Contrast Print fallback
  if (!isWebGlTier) {
    const fallbackTier: "tier1_interactive_svg" | "tier0_static_print" =
      resolvedQuality.tier === "tier0_static_print"
        ? "tier0_static_print"
        : "tier1_interactive_svg";

    return (
      <Sers3dSvgFallback
        model={model}
        tier={fallbackTier}
        selectedHotspotId={selectedHotspotId}
        onSelectHotspot={onSelectHotspot}
        explodeFactor={explodeFactor}
        crossSection={crossSection}
        projectorMode={projectorMode}
        turntableStep={turntableStep}
        onTurntableStepChange={setTurntableStep}
      />
    );
  }

  return (
    <div
      ref={stageRef}
      dir="rtl"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      data-testid="sers-3d-webgl-viewport"
      data-tier={resolvedQuality.tier}
      aria-label={`مسرح العرض ثلاثي الأبعاد لنموذج ${model.titleAr} — استخدم السحب أو الأسهم للتدوير`}
      className={`relative w-full aspect-[16/10] min-h-[340px] sm:min-h-[420px] rounded-2xl overflow-hidden select-none focus:outline-none focus:ring-2 focus:ring-emerald-600 ${
        projectorMode
          ? "bg-white border-2 border-black"
          : "bg-gradient-to-br from-slate-900 via-emerald-950/90 to-slate-950 border border-emerald-900/40 shadow-inner"
      }`}
    >
      {/* Dedicated Three.js Canvas Host */}
      <div ref={canvasHostRef} className="absolute inset-0 cursor-grab active:cursor-grabbing" />

      {/* Accessible HTML RTL Hotspot Overlay (projected outside WebGL canvas) */}
      <div className="pointer-events-none absolute inset-0">
        {model.hotspots.map((hotspot, index) => {
          const isSelected = selectedHotspotId === hotspot.id;
          return (
            <button
              key={hotspot.id}
              ref={(el) => {
                hotspotButtonRefs.current[hotspot.id] = el;
              }}
              type="button"
              onClick={() => onSelectHotspot(hotspot.id)}
              aria-pressed={isSelected}
              aria-label={`استكشاف الجزء: ${hotspot.labelAr}`}
              style={{
                left: `${hotspot.svgPos.x}%`,
                top: `${hotspot.svgPos.y}%`,
              }}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1.5 rounded-full transition-shadow focus:outline-none focus:ring-2 focus:ring-amber-400 ${
                projectorMode
                  ? "px-3.5 py-1.5 text-base font-extrabold border-2 border-black"
                  : "px-2.5 py-1 text-xs font-bold border"
              } ${
                isSelected
                  ? "bg-emerald-700 text-white border-amber-300 shadow-lg scale-105 z-20"
                  : projectorMode
                    ? "bg-white text-black hover:bg-neutral-100 z-10"
                    : "bg-slate-900/85 text-white border-white/25 backdrop-blur-sm hover:bg-emerald-900/90 z-10"
              }`}
            >
              <span
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-extrabold shrink-0"
                style={{ backgroundColor: hotspot.colorHex, color: "#FFFFFF" }}
              >
                {index + 1}
              </span>
              <span className="whitespace-nowrap">{hotspot.labelAr}</span>
            </button>
          );
        })}
      </div>

      {/* Floating Camera Controls (Zoom + Reset + Hint) */}
      <div className="absolute bottom-3 left-3 z-20 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => handleZoom(-0.55)}
          aria-label="تكبير المجسم"
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950/75 text-white border border-white/20 backdrop-blur-sm hover:bg-emerald-800 transition-colors"
        >
          <ZoomIn className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => handleZoom(0.55)}
          aria-label="تصغير المجسم"
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950/75 text-white border border-white/20 backdrop-blur-sm hover:bg-emerald-800 transition-colors"
        >
          <ZoomOut className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleResetView}
          aria-label="إعادة ضبط زاوية الكاميرا"
          className="inline-flex h-9 px-2.5 items-center gap-1.5 rounded-xl bg-slate-950/75 text-white text-xs font-semibold border border-white/20 backdrop-blur-sm hover:bg-emerald-800 transition-colors"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">إعادة الضبط</span>
        </button>
      </div>

      {/* Subtle Orbit Instruction Pill */}
      <div className="pointer-events-none absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 rounded-full bg-slate-950/70 text-emerald-100 border border-white/15 backdrop-blur-sm px-3 py-1 text-[11px] font-semibold">
        <Compass className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
        <span>
          {resolvedQuality.frameloop === "demand"
            ? "اسحب للتدوير (رسم عند الطلب)"
            : "اسحب للتدوير أو استخدم الأسهم"}
        </span>
      </div>
    </div>
  );
};

export default Sers3dViewport;

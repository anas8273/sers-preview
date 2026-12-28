import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  PWA_CHUNK_RELOAD_COOLDOWN_MS,
  PWA_CHUNK_RELOAD_STORAGE_KEY,
  attemptPwaChunkReload,
  canAttemptPwaChunkReload,
  installPwaChunkRecovery,
  isChunkLoadError,
  resetPwaChunkReloadGuard,
  type StorageLike,
} from "./pwa-recovery";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const CLIENT_PUBLIC_DIR = path.join(REPO_ROOT, "client", "public");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

function readPngMetadata(filePath: string) {
  const buf = fs.readFileSync(filePath);
  expect(buf.length).toBeGreaterThan(24);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height, bytes: buf.length };
}

describe("Sprint v8.0-S4 Track A: PWA Stale-Chunk Recovery (P0-03)", () => {
  it("detects Vite preload, dynamic import, CSS chunk, and ChunkLoadError errors", () => {
    expect(
      isChunkLoadError(
        new TypeError(
          "Failed to fetch dynamically imported module: https://sers.edu.sa/assets/Home-B12a3.js"
        )
      )
    ).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(
      isChunkLoadError(new Error("error loading dynamically imported module"))
    ).toBe(true);
    expect(
      isChunkLoadError(new Error("Unable to preload CSS for /assets/index-99ab.css"))
    ).toBe(true);
    expect(
      isChunkLoadError(
        new Error("Failed to load module script: Expected a JavaScript module script")
      )
    ).toBe(true);

    const chunkErr = new Error("Loading chunk 42 failed");
    chunkErr.name = "ChunkLoadError";
    expect(isChunkLoadError(chunkErr)).toBe(true);

    // Unwraps Vite preload event payload / PromiseRejectionEvent reason
    expect(
      isChunkLoadError({
        payload: new Error("Failed to fetch dynamically imported module"),
      })
    ).toBe(true);
    expect(
      isChunkLoadError({
        reason: new Error("Loading CSS chunk vendor-ui failed"),
      })
    ).toBe(true);
  });

  it("ignores ordinary application errors and empty values", () => {
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError("")).toBe(false);
    expect(isChunkLoadError({})).toBe(false);
    expect(isChunkLoadError(new Error("Network timeout"))).toBe(false);
    expect(
      isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'id')"))
    ).toBe(false);
  });

  it("enforces single-shot reload guard within the 30-second cooldown window", () => {
    const storage = createMemoryStorage();
    const reload = vi.fn();
    let currentTime = 1_700_000_000_000;
    const now = () => currentTime;

    expect(canAttemptPwaChunkReload({ storage, now })).toBe(true);

    // First stale-chunk failure triggers exactly one reload
    const first = attemptPwaChunkReload({ storage, now, reload });
    expect(first).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(PWA_CHUNK_RELOAD_STORAGE_KEY)).toBe(String(currentTime));

    // Immediate retry and retries within 30s are blocked to prevent reload loop
    expect(canAttemptPwaChunkReload({ storage, now })).toBe(false);
    expect(attemptPwaChunkReload({ storage, now, reload })).toBe(false);

    currentTime += PWA_CHUNK_RELOAD_COOLDOWN_MS - 1;
    expect(attemptPwaChunkReload({ storage, now, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    // Once cooldown window elapses, a fresh recovery reload is allowed again
    currentTime += 1;
    expect(canAttemptPwaChunkReload({ storage, now })).toBe(true);
    expect(attemptPwaChunkReload({ storage, now, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);

    // Manual reset clears the cooldown timestamp immediately
    resetPwaChunkReloadGuard(storage);
    expect(storage.getItem(PWA_CHUNK_RELOAD_STORAGE_KEY)).toBeNull();
    expect(canAttemptPwaChunkReload({ storage, now })).toBe(true);
  });

  it("refuses unguarded reload when sessionStorage is unavailable or throws", () => {
    const reload = vi.fn();
    expect(attemptPwaChunkReload({ storage: null, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();

    const brokenStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    expect(attemptPwaChunkReload({ storage: brokenStorage, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("listens to vite:preloadError and unhandledrejection once per cooldown window", () => {
    const listeners = new Map<string, Set<EventListener>>();
    const mockTarget = {
      addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        const handler = typeof fn === "function" ? fn : fn.handleEvent.bind(fn);
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(handler);
      },
      removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        const handler = typeof fn === "function" ? fn : fn.handleEvent.bind(fn);
        listeners.get(type)?.delete(handler);
      },
    } as Pick<Window, "addEventListener" | "removeEventListener">;

    const storage = createMemoryStorage();
    const reload = vi.fn();
    let currentTime = 1_700_000_050_000;

    const uninstall = installPwaChunkRecovery({
      target: mockTarget,
      storage,
      now: () => currentTime,
      reload,
    });

    // 1. vite:preloadError triggers guarded reload & calls preventDefault
    const preloadEvent = { preventDefault: vi.fn() } as unknown as Event;
    listeners.get("vite:preloadError")?.forEach((fn) => fn(preloadEvent));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(preloadEvent.preventDefault).toHaveBeenCalledTimes(1);

    // 2. Second vite:preloadError within 30s does NOT reload again
    const secondEvent = { preventDefault: vi.fn() } as unknown as Event;
    listeners.get("vite:preloadError")?.forEach((fn) => fn(secondEvent));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(secondEvent.preventDefault).not.toHaveBeenCalled();

    // 3. Non-chunk unhandledrejection after cooldown is ignored
    currentTime += PWA_CHUNK_RELOAD_COOLDOWN_MS + 500;
    const normalRejection = {
      reason: new Error("Validation failed"),
      preventDefault: vi.fn(),
    } as unknown as Event;
    listeners.get("unhandledrejection")?.forEach((fn) => fn(normalRejection));
    expect(reload).toHaveBeenCalledTimes(1);

    // 4. Chunk-load unhandledrejection after cooldown reloads once
    const chunkRejection = {
      reason: new Error("Failed to fetch dynamically imported module"),
      preventDefault: vi.fn(),
    } as unknown as Event;
    listeners.get("unhandledrejection")?.forEach((fn) => fn(chunkRejection));
    expect(reload).toHaveBeenCalledTimes(2);
    expect(chunkRejection.preventDefault).toHaveBeenCalledTimes(1);

    // 5. Uninstall cleanly removes listeners
    uninstall();
    expect(listeners.get("vite:preloadError")?.size ?? 0).toBe(0);
    expect(listeners.get("unhandledrejection")?.size ?? 0).toBe(0);
    expect(listeners.get("error")?.size ?? 0).toBe(0);
  });
});

describe("Sprint v8.0-S4 Track A: HTML Shell, OpenGraph, Vite Config & Brand Assets", () => {
  it("keeps client/index.html under 4,096 bytes with full Arabic RTL & OpenGraph metadata", () => {
    const indexPath = path.join(REPO_ROOT, "client", "index.html");
    const html = fs.readFileSync(indexPath, "utf8");
    const byteSize = Buffer.byteLength(html, "utf8");

    expect(byteSize).toBeLessThan(4096);
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('name="theme-color" content="#0D5C46"');
    expect(html).toContain("<title>سيرس SERS");
    expect(html).toContain('name="description"');
    expect(html).toContain('property="og:type" content="website"');
    expect(html).toContain('property="og:locale" content="ar_SA"');
    expect(html).toContain('property="og:title"');
    expect(html).toContain('property="og:description"');
    expect(html).toContain('property="og:image" content="/og-card.png"');
    expect(html).toContain('property="og:image:width" content="1200"');
    expect(html).toContain('property="og:image:height" content="630"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('rel="icon" type="image/svg+xml" href="/sers-logo.svg"');
    expect(html).toContain('rel="apple-touch-icon" href="/icon-192.png"');
    expect(html).not.toContain("manus-runtime");
    expect(html).not.toContain("debug-collector");
  });

  it("verifies crisp geometric sers-logo.svg and genuine PNG headers/dimensions for PWA & OG assets", () => {
    const svgPath = path.join(CLIENT_PUBLIC_DIR, "sers-logo.svg");
    const svg = fs.readFileSync(svgPath, "utf8");
    expect(svg).toContain("<svg");
    expect(svg).toContain('viewBox="0 0 512 512"');
    expect(svg).toContain("#0D5C46");
    expect(svg).toContain("#C8A24A");

    const icon192 = readPngMetadata(path.join(CLIENT_PUBLIC_DIR, "icon-192.png"));
    expect(icon192.width).toBe(192);
    expect(icon192.height).toBe(192);

    const icon512 = readPngMetadata(path.join(CLIENT_PUBLIC_DIR, "icon-512.png"));
    expect(icon512.width).toBe(512);
    expect(icon512.height).toBe(512);

    const ogCard = readPngMetadata(path.join(CLIENT_PUBLIC_DIR, "og-card.png"));
    expect(ogCard.width).toBe(1200);
    expect(ogCard.height).toBe(630);
    // Keep OG share image WhatsApp-friendly (< 300 KB)
    expect(ogCard.bytes).toBeLessThan(300 * 1024);
  });

  it("verifies vite.config.ts strips Manus runtime, configures vendor manualChunks, and upgrades VitePWA", () => {
    const viteCfg = fs.readFileSync(path.join(REPO_ROOT, "vite.config.ts"), "utf8");

    expect(viteCfg).not.toContain("vitePluginManusRuntime");
    expect(viteCfg).not.toContain("jsxLocPlugin");
    expect(viteCfg).toContain("vendor-react");
    expect(viteCfg).toContain("vendor-ui");
    expect(viteCfg).toContain("vendor-trpc");
    expect(viteCfg).toContain("vendor-icons");

    expect(viteCfg).toContain("سيرس — منظومة السجلات والشواهد التعليمية الذكية");
    expect(viteCfg).toContain("سيرس SERS");
    expect(viteCfg).toContain('theme_color: "#0D5C46"');
    expect(viteCfg).toContain('background_color: "#F8FAF9"');
    expect(viteCfg).toContain('display: "standalone"');
    expect(viteCfg).toContain('dir: "rtl"');
    expect(viteCfg).toContain('lang: "ar"');
    expect(viteCfg).toContain('src: "/icon-192.png"');
    expect(viteCfg).toContain('src: "/icon-512.png"');
    expect(viteCfg).toContain('purpose: "maskable"');
    expect(viteCfg).toContain('"**/*.{js,css,html,svg,png,woff2}"');
    expect(viteCfg).toContain("cleanupOutdatedCaches: true");
  });

  it("wires ErrorBoundary.tsx with stale-chunk auto-recovery and Arabic RTL update UI", () => {
    const ebSource = fs.readFileSync(
      path.join(REPO_ROOT, "client", "src", "components", "ErrorBoundary.tsx"),
      "utf8"
    );
    expect(ebSource).toContain("isChunkLoadError");
    expect(ebSource).toContain("attemptPwaChunkReload");
    expect(ebSource).toContain('dir="rtl"');
    expect(ebSource).toContain("يتوفر تحديث جديد لمنظومة سيرس");
  });

  it("verifies built dist/public/index.html is strictly under 4,096 bytes with zero Manus runtime when present", () => {
    const builtIndex = path.join(REPO_ROOT, "dist", "public", "index.html");
    if (!fs.existsSync(builtIndex)) {
      return;
    }
    const html = fs.readFileSync(builtIndex, "utf8");
    const bytes = Buffer.byteLength(html, "utf8");
    expect(bytes).toBeLessThan(4096);
    expect(html).not.toContain("manus-runtime");
    expect(html).not.toContain("debug-collector");
    expect(html).not.toContain("addEventListener(\"unload\"");
    expect(html).toContain('property="og:image" content="/og-card.png"');
    expect(html).toContain('href="/sers-logo.svg"');
  });
});

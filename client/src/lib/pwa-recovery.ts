/**
 * PWA Stale-Chunk & Vite Preload Recovery Utility (P0-03)
 *
 * Detects stale hashed asset/chunk load errors that occur right after a fresh
 * deployment when an older tab or cached Service Worker references a removed
 * chunk, and performs a single guarded reload with a 30-second cooldown in
 * `sessionStorage` so the browser can never enter an infinite reload loop.
 */

export const PWA_CHUNK_RELOAD_STORAGE_KEY = "sers:pwa:chunk-reload-ts";
export const PWA_CHUNK_RELOAD_COOLDOWN_MS = 30_000;

const CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /ChunkLoadError/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS for/i,
  /Failed to load module script/i,
  /Loading (?:CSS )?chunk [\w-]+ failed/i,
  /dynamically imported module/i,
];

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface ChunkReloadOptions {
  storage?: StorageLike | null;
  now?: () => number;
  cooldownMs?: number;
  reload?: () => void;
}

export interface InstallPwaRecoveryOptions extends ChunkReloadOptions {
  target?: Pick<Window, "addEventListener" | "removeEventListener">;
}

function extractErrorFields(err: unknown): { name: string; message: string } {
  if (err == null) {
    return { name: "", message: "" };
  }
  if (typeof err === "string") {
    return { name: "", message: err };
  }
  if (err instanceof Error) {
    return { name: err.name || "", message: err.message || "" };
  }
  if (typeof err === "object") {
    const record = err as Record<string, unknown>;
    if ("payload" in record && record.payload != null) {
      return extractErrorFields(record.payload);
    }
    if ("reason" in record && record.reason != null) {
      return extractErrorFields(record.reason);
    }
    if ("error" in record && record.error != null) {
      return extractErrorFields(record.error);
    }
    const name = typeof record.name === "string" ? record.name : "";
    const message = typeof record.message === "string" ? record.message : "";
    return { name, message };
  }
  return { name: "", message: "" };
}

/**
 * Returns true if the error looks like a stale Vite preload / ES module chunk
 * load failure caused by a deployment update or outdated service worker cache.
 */
export function isChunkLoadError(err: unknown): boolean {
  const { name, message } = extractErrorFields(err);
  if (!name && !message) {
    return false;
  }
  const combined = `${name} ${message}`.trim();
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(combined));
}

function resolveSessionStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) {
    return override;
  }
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Checks whether a guarded single-shot reload is permitted outside the cooldown window.
 */
export function canAttemptPwaChunkReload(
  options: Pick<ChunkReloadOptions, "storage" | "now" | "cooldownMs"> = {}
): boolean {
  const storage = resolveSessionStorage(options.storage);
  if (!storage) {
    return false;
  }
  const now = options.now ?? (() => Date.now());
  const cooldownMs = options.cooldownMs ?? PWA_CHUNK_RELOAD_COOLDOWN_MS;
  try {
    const raw = storage.getItem(PWA_CHUNK_RELOAD_STORAGE_KEY);
    if (!raw) {
      return true;
    }
    const lastTs = Number(raw);
    if (!Number.isFinite(lastTs) || lastTs <= 0) {
      return true;
    }
    const elapsed = now() - lastTs;
    return elapsed < 0 || elapsed >= cooldownMs;
  } catch {
    return false;
  }
}

/**
 * Clears the stored reload cooldown timestamp (useful after a successful manual reset or in tests).
 */
export function resetPwaChunkReloadGuard(storage?: StorageLike | null): void {
  const resolved = resolveSessionStorage(storage);
  if (!resolved) {
    return;
  }
  try {
    resolved.removeItem(PWA_CHUNK_RELOAD_STORAGE_KEY);
  } catch {
    // Ignore restricted storage errors.
  }
}

/**
 * Triggers a single-shot page reload guarded by a 30-second sessionStorage
 * timestamp so stale-chunk recovery can never loop infinitely.
 *
 * Returns `true` if a reload was initiated, or `false` if suppressed by the
 * cooldown guard or unavailable storage.
 */
export function attemptPwaChunkReload(options: ChunkReloadOptions = {}): boolean {
  const storage = resolveSessionStorage(options.storage);
  if (!storage) {
    return false;
  }
  const now = options.now ?? (() => Date.now());
  const cooldownMs = options.cooldownMs ?? PWA_CHUNK_RELOAD_COOLDOWN_MS;

  if (!canAttemptPwaChunkReload({ storage, now, cooldownMs })) {
    return false;
  }

  try {
    storage.setItem(PWA_CHUNK_RELOAD_STORAGE_KEY, String(now()));
  } catch {
    // Never trigger an unguarded reload if persistence fails.
    return false;
  }

  try {
    if (
      typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      typeof navigator.serviceWorker?.getRegistration === "function"
    ) {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.update())
        .catch(() => {});
    }
  } catch {
    // Service worker update check is best-effort.
  }

  const doReload =
    options.reload ??
    (() => {
      if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
        window.location.reload();
      }
    });

  doReload();
  return true;
}

let defaultUninstall: (() => void) | null = null;

/**
 * Installs global listeners for Vite preload errors and stale dynamic import
 * rejections so the app transparently recovers once after a new deployment.
 *
 * Safe to call in SSR/tests and idempotent when called multiple times on the
 * default `window` target. Returns an uninstall cleanup function.
 */
export function installPwaChunkRecovery(
  options: InstallPwaRecoveryOptions = {}
): () => void {
  const isDefaultTarget = options.target === undefined;
  const target =
    options.target ?? (typeof window !== "undefined" ? window : undefined);

  if (!target) {
    return () => {};
  }

  if (isDefaultTarget && defaultUninstall) {
    return defaultUninstall;
  }

  const onVitePreloadError = (event: Event) => {
    const reloaded = attemptPwaChunkReload(options);
    if (reloaded && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
  };

  const onUnhandledRejection = (event: Event) => {
    const rejection = event as PromiseRejectionEvent;
    if (isChunkLoadError(rejection?.reason)) {
      const reloaded = attemptPwaChunkReload(options);
      if (reloaded && typeof event.preventDefault === "function") {
        event.preventDefault();
      }
    }
  };

  const onWindowError = (event: Event) => {
    const errorEvent = event as ErrorEvent;
    if (isChunkLoadError(errorEvent?.error ?? errorEvent?.message)) {
      attemptPwaChunkReload(options);
    }
  };

  target.addEventListener("vite:preloadError", onVitePreloadError);
  target.addEventListener("unhandledrejection", onUnhandledRejection);
  target.addEventListener("error", onWindowError);

  const uninstall = () => {
    target.removeEventListener("vite:preloadError", onVitePreloadError);
    target.removeEventListener("unhandledrejection", onUnhandledRejection);
    target.removeEventListener("error", onWindowError);
    if (isDefaultTarget && defaultUninstall === uninstall) {
      defaultUninstall = null;
    }
  };

  if (isDefaultTarget) {
    defaultUninstall = uninstall;
  }

  return uninstall;
}

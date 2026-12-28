export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import { safeAuthReturnPath } from "@shared/auth-return-path";

const AUTH_EXEMPT_PATH_PREFIXES = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/api/oauth/start",
  "/api/oauth/callback",
] as const;

const UNBATCHED_TRPC_PREFIXES = [
  "ai.",
  "genAI.",
  "uploads.",
  "evidenceUpload.",
  "reports.generate",
  "file.upload",
  "workVersionDocx.",
  "domain.export.",
  "domain.pdfImport.",
  "domain.reportAssistant.",
  "domain.output.generate",
  "domain.output.download",
  "studio.generate",
  "studio.copilotAssist",
  "studio.fillOfficialForm",
  "studio.voiceToEvidence",
  "studio.exportDocx",
  "etecPlan.",
  "admin.aiRecommendations",
  "upgrade.renderDesignPdf",
  "upgrade.provisionDriveWorkspace",
  "templates.uploadImage",
] as const;

function readBrowserCurrentPath(): string {
  if (typeof window === "undefined") return "/";
  const pathname = window.location.pathname || "/";
  const search = window.location.search || "";
  if (!search) return pathname;
  const withSearch = `${pathname}${search}`;
  return safeAuthReturnPath(withSearch) !== "/" ? withSearch : pathname;
}

/**
 * Checks whether a path belongs to an auth route so 401 handlers never trigger
 * an infinite redirect loop on `/login`, `/register`, `/forgot-password`, or `/reset-password`.
 */
export function isAuthRoutePath(path: string): boolean {
  if (typeof path !== "string" || !path.trim()) return false;
  const withoutHash = path.split("#")[0] ?? "";
  const withoutQuery = withoutHash.split("?")[0] ?? "";
  const normalized = withoutQuery.replace(/\/+$/, "") || "/";
  return AUTH_EXEMPT_PATH_PREFIXES.some(
    prefix => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

/**
 * Checks whether client-side OAuth portal configuration is explicitly enabled.
 * In standalone email/password deployments, this returns `false` so 401 redirects
 * go to `/login` instead of dead-ending at `/api/oauth/start` (HTTP 503).
 */
export function isOAuthClientConfigured(
  env?: Record<string, unknown>,
): boolean {
  const source =
    env ??
    (typeof import.meta !== "undefined" && (import.meta as { env?: Record<string, unknown> }).env
      ? (import.meta as { env?: Record<string, unknown> }).env
      : undefined);
  const portal = source?.VITE_OAUTH_PORTAL_URL;
  if (typeof portal !== "string") return false;
  const trimmed = portal.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && isLocal);
  } catch {
    return false;
  }
}

/**
 * Explicit OAuth start URL (used by dedicated OAuth buttons such as PrivateWorkspace/LoginPage).
 * The server creates and binds each OAuth attempt to this browser.
 */
export const getLoginUrl = (
  path = typeof window === "undefined" ? "/" : window.location.pathname,
) => {
  const returnTo = safeAuthReturnPath(path);
  return returnTo === "/"
    ? "/api/oauth/start"
    : `/api/oauth/start?returnTo=${encodeURIComponent(returnTo)}`;
};

/**
 * Standalone login URL (`/login` or `/login?returnTo=<safe-encoded-path>`).
 * Rejects open redirects, unsafe query params, and auth-page self-loops via `safeAuthReturnPath`.
 */
export const getStandaloneLoginUrl = (path?: string): string => {
  const rawPath = path !== undefined ? path : readBrowserCurrentPath();
  if (isAuthRoutePath(rawPath)) return "/login";
  const returnTo = safeAuthReturnPath(rawPath);
  return returnTo === "/" ? "/login" : `/login?returnTo=${encodeURIComponent(returnTo)}`;
};

/**
 * Resolves the safe redirect destination when an API query returns 401 Unauthorized.
 * - Returns `null` if already on an auth page (`/login`, `/register`, `/forgot-password`, `/reset-password`)
 *   to guarantee zero infinite redirect loops.
 * - Redirects to `/login?returnTo=...` by default for standalone deployments.
 * - Only routes to `/api/oauth/start?returnTo=...` when OAuth is explicitly configured.
 */
export function resolveUnauthorizedRedirectUrl(
  currentPath?: string,
  options?: { oauthConfigured?: boolean },
): string | null {
  const rawPath = currentPath !== undefined ? currentPath : readBrowserCurrentPath();
  if (isAuthRoutePath(rawPath)) return null;
  const useOAuth = options?.oauthConfigured ?? isOAuthClientConfigured();
  return useOAuth ? getLoginUrl(rawPath) : getStandaloneLoginUrl(rawPath);
}

/**
 * NET-P0-7: Predicate for tRPC `splitLink` so slow AI, upload, and document-generation
 * procedures bypass HTTP batching via `httpLink` without blocking fast UI queries.
 */
export function isUnbatchedTrpcProcedure(path: string): boolean {
  if (typeof path !== "string" || !path) return false;
  return UNBATCHED_TRPC_PREFIXES.some(prefix => path.startsWith(prefix));
}


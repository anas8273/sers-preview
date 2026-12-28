export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  authMode: process.env.AUTH_MODE ?? process.env.SERS_AUTH_MODE ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  oAuthPortalUrl: process.env.OAUTH_PORTAL_URL ?? process.env.VITE_OAUTH_PORTAL_URL ?? "",
  appPublicOrigin: process.env.APP_PUBLIC_ORIGIN ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
};

export type AuthBootMode = "standalone" | "oauth" | "hybrid";

export const AUTH_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const OAUTH_ATTEMPT_TTL_MS = 10 * 60 * 1000;

function parseDeploymentOrigin(value: string, originOnly: boolean, isProduction: boolean) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Authentication configuration is invalid"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.hash || url.search || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && !isProduction)) || (originOnly && url.pathname !== "/")) {
    throw new Error("Authentication configuration is invalid");
  }
  return url;
}

/** Session signing/verification config — works in both standalone and OAuth modes. */
export function getSessionConfig(env: Pick<typeof ENV, "appId" | "cookieSecret" | "appPublicOrigin" | "isProduction"> = ENV) {
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(env.appId) || Buffer.byteLength(env.cookieSecret, "utf8") < 32 || new Set(env.cookieSecret).size < 12) {
    throw new Error("Authentication configuration is invalid");
  }
  const publicOrigin = parseDeploymentOrigin(env.appPublicOrigin, true, env.isProduction).origin;
  return { appId: env.appId, secret: env.cookieSecret, publicOrigin, secureCookies: publicOrigin.startsWith("https://") };
}

export function getAuthConfig(env: Pick<typeof ENV, "appId" | "cookieSecret" | "appPublicOrigin" | "oAuthServerUrl" | "oAuthPortalUrl" | "isProduction"> = ENV) {
  const session = getSessionConfig(env);
  const provider = parseDeploymentOrigin(env.oAuthServerUrl, false, env.isProduction);
  const portal = parseDeploymentOrigin(env.oAuthPortalUrl, false, env.isProduction);
  const redirectUri = `${session.publicOrigin}/api/oauth/callback`;
  if (redirectUri.length > 512) throw new Error("Authentication configuration is invalid");
  return { ...session, redirectUri, providerUrl: provider.toString(), portalUrl: portal.toString() };
}

/**
 * Determines the effective auth boot mode (`SEC-P0-5`):
 * - Explicit `AUTH_MODE` / `SERS_AUTH_MODE`: `"standalone"`, `"oauth"`, or `"hybrid"`.
 * - When unset: defaults to `"standalone"` if BOTH `OAUTH_SERVER_URL` and `OAUTH_PORTAL_URL`
 *   are absent, and `"oauth"` if either OAuth variable is provided (so partial/malformed OAuth
 *   configs still fail closed).
 */
export function resolveAuthBootMode(
  env: Partial<Pick<typeof ENV, "authMode" | "oAuthServerUrl" | "oAuthPortalUrl">> = ENV,
): AuthBootMode {
  const rawMode = (env.authMode ?? "").trim().toLowerCase();
  if (rawMode === "standalone" || rawMode === "oauth" || rawMode === "hybrid") {
    return rawMode;
  }
  if (rawMode !== "") {
    throw new Error("Authentication configuration is invalid");
  }
  const hasOAuthEnv = Boolean((env.oAuthServerUrl ?? "").trim() || (env.oAuthPortalUrl ?? "").trim());
  return hasOAuthEnv ? "oauth" : "standalone";
}

/**
 * Validates production startup authentication configuration:
 * - In `"standalone"` mode: validates `getSessionConfig()` (`appId`, `JWT_SECRET`, `APP_PUBLIC_ORIGIN`)
 *   without requiring external OAuth URLs.
 * - In `"oauth"` or `"hybrid"` mode: enforces full `getAuthConfig()` validation.
 */
export function validateProductionBootAuthConfig(
  env: Pick<typeof ENV, "appId" | "cookieSecret" | "appPublicOrigin" | "oAuthServerUrl" | "oAuthPortalUrl" | "isProduction"> & { authMode?: string } = ENV,
) {
  const mode = resolveAuthBootMode(env);
  if (mode === "standalone") {
    return { mode, session: getSessionConfig(env) };
  }
  return { mode, session: getAuthConfig(env) };
}

export function isOAuthConfigured(env = ENV): boolean {
  try {
    getAuthConfig(env);
    return true;
  } catch {
    return false;
  }
}

/**
 * Only known application paths (and strictly allowlisted non-secret navigation
 * query parameters) can be restored after sign-in.
 * External URLs, protocol-relative paths, backslashes, fragments, unknown or
 * secret-bearing query params (e.g. token/next/redirect), percent-encodings,
 * auth/callback routes, and traversal segments are always rejected.
 */
const SAFE_AUTH_RETURN_PATH_RX =
  /^\/(?:work(?:\/[1-9][0-9]*(?:\/report)?)?|studio|forms(?:\/[a-z0-9][a-z0-9_-]{0,63})?|section\/[a-z0-9][a-z0-9_-]{0,63}|edu-tools|school-hub|discovery|assistant|reports(?:\/(?:assistant|legacy))?|self-evaluation|modules\/(?:leadership|diagnostics|specialist|support)|account|evidence|reviews|notifications|catalog|store|portfolio|performance-evidence|certificates|grade-analysis|covers|treatment-plans|school-radio|smart-cv|exams|audit-log|admin(?:\/templates)?)$/;

const SAFE_NUMERIC_QUERY_KEYS = new Set([
  "workId",
  "assignmentId",
  "reviewId",
  "assetId",
  "orgId",
  "portfolioId",
  "criterionId",
  "evidenceId",
  "cycleId",
  "examId",
  "templateId",
  "orderId",
  "classId",
]);

const SAFE_SLUG_QUERY_KEYS = new Set([
  "tab",
  "mode",
  "role",
  "category",
  "intent",
  "criterion",
  "standard",
  "filter",
  "view",
  "year",
  "period",
  "term",
  "semester",
  "slug",
  "section",
  "source",
  "grade",
  "cohort",
  "subject",
  "stage",
  "track",
  "status",
  "step",
  "job",
  "jobId",
  "pack",
  "design",
  "template",
  "type",
  "scope",
]);

const SAFE_NUMERIC_VALUE_RX = /^[1-9][0-9]{0,9}$/;
const SAFE_SLUG_VALUE_RX = /^[a-zA-Z0-9_-]{1,40}$/;

function isSafeAllowlistedQuery(rawQuery: string): boolean {
  if (!rawQuery || rawQuery.includes("?")) return false;
  const pairs = rawQuery.split("&");
  if (pairs.length === 0 || pairs.length > 4) return false;
  const seenKeys = new Set<string>();
  for (const pair of pairs) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx <= 0 || eqIdx !== pair.lastIndexOf("=")) return false;
    const key = pair.slice(0, eqIdx);
    const val = pair.slice(eqIdx + 1);
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    if (SAFE_NUMERIC_QUERY_KEYS.has(key)) {
      if (!SAFE_NUMERIC_VALUE_RX.test(val)) return false;
    } else if (SAFE_SLUG_QUERY_KEYS.has(key)) {
      if (!SAFE_SLUG_VALUE_RX.test(val)) return false;
    } else {
      return false;
    }
  }
  return true;
}

export function safeAuthReturnPath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 128) return "/";
  if (value === "/") return "/";
  if (
    value.includes("..") ||
    value.includes("\\") ||
    value.includes("%") ||
    value.includes("#") ||
    /[\s\r\n\t]/.test(value)
  ) {
    return "/";
  }
  const qIdx = value.indexOf("?");
  if (qIdx === -1) {
    return SAFE_AUTH_RETURN_PATH_RX.test(value) ? value : "/";
  }
  const pathname = value.slice(0, qIdx);
  const rawQuery = value.slice(qIdx + 1);
  if (!SAFE_AUTH_RETURN_PATH_RX.test(pathname)) return "/";
  if (!isSafeAllowlistedQuery(rawQuery)) return "/";
  return value;
}

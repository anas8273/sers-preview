/** Fixed provider resource limits; deployment admission is enforced separately. */
export const AI_PROVIDER_ID = "manus-forge";
export const AI_MODEL = "gemini-2.5-flash";
export const DEFAULT_GEMINI_MODEL = AI_MODEL;
export const GEMINI_FALLBACK_MODELS = ["gemini-3.5-flash-lite"] as const;
export const AI_DEFAULT_OUTPUT_TOKENS = 2048;
export const AI_MAX_OUTPUT_TOKENS = 4096;
export const AI_PROVIDER_TIMEOUT_MS = 45_000;
export const AI_MAX_RESPONSE_BYTES = 512 * 1024;
export const AI_MAX_REQUEST_BYTES = 12 * 1024 * 1024;

export type EffectiveAiProviderId = "manus-forge" | "gemini";

export const GEMINI_API_KEY_ENV_NAMES = [
  "GEMINI_API_KEY",
  "GEMINI_API_KEY_2",
  "GEMINI_API_KEY_3",
] as const;

export type GeminiKeySlot = {
  envName: (typeof GEMINI_API_KEY_ENV_NAMES)[number];
  slotIndex: number;
  key: string;
};

const DEPRECATED_GEMINI_MODEL_RE = /^gemini-(?:1\.5|2\.0)(?:-|$)/i;

function isSafeApiKey(raw: string | undefined): raw is string {
  const trimmed = (raw ?? "").trim();
  return trimmed.length > 0 && trimmed.length <= 8192 && !/[\r\n\0]/.test(trimmed);
}

/**
 * Resolves configured Gemini API key slots in strict fallback priority:
 * GEMINI_API_KEY -> GEMINI_API_KEY_2 -> GEMINI_API_KEY_3.
 * Never logs or exposes raw keys in errors or telemetry.
 */
export function getConfiguredGeminiKeySlots(env: NodeJS.ProcessEnv = process.env): GeminiKeySlot[] {
  const slots: GeminiKeySlot[] = [];
  const seen = new Set<string>();
  GEMINI_API_KEY_ENV_NAMES.forEach((envName, slotIndex) => {
    const raw = env[envName];
    if (!isSafeApiKey(raw)) return;
    const trimmed = raw.trim();
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    slots.push({ envName, slotIndex, key: trimmed });
  });
  return slots;
}

/**
 * Returns true when an explicit modern Gemini model override was configured via
 * SERS_GEMINI_MODEL or GEMINI_MODEL (deprecated 1.5/2.0 overrides are rejected).
 */
export function isExplicitGeminiModelConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const candidate = (env.SERS_GEMINI_MODEL ?? env.GEMINI_MODEL ?? "").trim();
  return Boolean(candidate) && !DEPRECATED_GEMINI_MODEL_RE.test(candidate);
}

/**
 * Returns a modern allowed Gemini model identifier (never deprecated gemini-1.5-* or gemini-2.0-*).
 */
export function resolveAllowedGeminiModel(env: NodeJS.ProcessEnv = process.env): string {
  const candidate = (env.SERS_GEMINI_MODEL ?? env.GEMINI_MODEL ?? "").trim();
  if (!candidate || DEPRECATED_GEMINI_MODEL_RE.test(candidate)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return candidate;
}

/**
 * Returns the ordered list of allowed modern Gemini models to try:
 * - If SERS_GEMINI_MODEL / GEMINI_MODEL was explicitly configured, returns ONLY that model (no silent override).
 * - Otherwise starts with DEFAULT_GEMINI_MODEL ("gemini-2.5-flash") and includes modern fallback models
 *   (e.g. "gemini-3.5-flash-lite") for automatic recovery if a project returns 404 NOT_FOUND for the default.
 * Never includes deprecated gemini-1.5-* or gemini-2.0-* models.
 */
export function resolveGeminiModelCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const primary = resolveAllowedGeminiModel(env);
  if (isExplicitGeminiModelConfigured(env)) {
    return [primary];
  }
  const candidates = [primary];
  for (const fallback of GEMINI_FALLBACK_MODELS) {
    if (!DEPRECATED_GEMINI_MODEL_RE.test(fallback) && !candidates.includes(fallback)) {
      candidates.push(fallback);
    }
  }
  return candidates;
}

export type EffectiveAiProviderResolution = {
  providerId: EffectiveAiProviderId;
  model: string;
  configured: boolean;
  keySlotCount: number;
  policyProviderConfigured?: string;
  policyAligned: boolean;
};

/**
 * Unifies effective runtime AI provider identity with data-policy enforcement (A27).
 * Checks explicit SERS_AI_PROVIDER, Forge credentials, and the 3-key Gemini pool.
 */
export function resolveEffectiveAiProvider(
  env: NodeJS.ProcessEnv = process.env,
  options?: { forgeConfiguredOverride?: boolean },
): EffectiveAiProviderResolution {
  const hasForge =
    options?.forgeConfiguredOverride ??
    Boolean((env.BUILT_IN_FORGE_API_URL ?? "").trim() && (env.BUILT_IN_FORGE_API_KEY ?? "").trim());
  const geminiSlots = getConfiguredGeminiKeySlots(env);
  const hasGemini = geminiSlots.length > 0;
  const requested = (env.SERS_AI_PROVIDER ?? "").trim().toLowerCase();

  let providerId: EffectiveAiProviderId;
  let configured: boolean;

  if (requested === "gemini") {
    providerId = "gemini";
    configured = hasGemini;
  } else if (requested === "manus-forge") {
    providerId = "manus-forge";
    configured = hasForge;
  } else if (hasForge) {
    providerId = "manus-forge";
    configured = true;
  } else if (hasGemini) {
    providerId = "gemini";
    configured = true;
  } else {
    providerId = AI_PROVIDER_ID;
    configured = false;
  }

  const policyProviderConfigured = (env.SERS_AI_DATA_POLICY_PROVIDER ?? "").trim() || undefined;
  const policyAligned = !policyProviderConfigured || policyProviderConfigured === providerId;

  return {
    providerId,
    model: providerId === "gemini" ? resolveAllowedGeminiModel(env) : AI_MODEL,
    configured,
    keySlotCount: providerId === "gemini" ? geminiSlots.length : hasForge ? 1 : 0,
    ...(policyProviderConfigured ? { policyProviderConfigured } : {}),
    policyAligned,
  };
}

export type AIProviderFailure =
  | "invalid_request"
  | "unavailable"
  | "rate_limited"
  | "timeout"
  | "response_too_large"
  | "invalid_response";

const messages: Record<AIProviderFailure, string> = {
  invalid_request: "AI request is invalid or exceeds its limits",
  unavailable: "AI provider is temporarily unavailable",
  rate_limited: "AI provider quota or rate limit was reached",
  timeout: "AI provider timed out",
  response_too_large: "AI provider response exceeds its limit",
  invalid_response: "AI provider returned an invalid response",
};

/** Contains no upstream message, URL, request content, credential or raw cause. */
export class AIProviderError extends Error {
  constructor(readonly kind: AIProviderFailure) {
    super(messages[kind]);
    this.name = "AIProviderError";
  }
}

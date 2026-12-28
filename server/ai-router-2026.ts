/**
 * Unified 2026 Gemini AI Router (`server/ai-router-2026.ts`).
 *
 * Security, PDPL & reliability invariants:
 * - Zero hardcoded API keys: credentials are exclusively read from `getConfiguredGeminiKeySlots(env)`.
 * - Paid-Tier PDPL enforcement: `assertPdplPaidTier()` fails closed in production unless
 *   `SERS_GEMINI_TIER=paid` (and rejects explicit `SERS_GEMINI_TIER=free` in every environment).
 * - Explicit `store: false` privacy mode by default on Interactions API payloads (prevents
 *   55-day default server-side retention on Google servers).
 * - Strict `finish_reason` guard: rejects `MAX_TOKENS`, `SAFETY`, `RECITATION`, `BLOCKLIST`,
 *   `PROHIBITED_CONTENT`, `SPII`, and `incomplete`/`failed` interaction statuses with
 *   `AIProviderError("invalid_response")` so truncated/filtered drafts never overwrite teacher work.
 * - Jittered exponential backoff on transient `429` (rate limit) and `503` (overload) errors
 *   with immediate abort propagation on `AbortSignal`.
 */

import { GoogleGenAI } from "@google/genai";
import {
  AI_MAX_RESPONSE_BYTES,
  AIProviderError,
  getConfiguredGeminiKeySlots,
} from "./ai-provider-policy";
import { markAiProviderStarted, recordAiProviderResult } from "./ai-execution-context";
import type { InvokeResult } from "./_core/llm";

export type SersAiTaskClass =
  | "fast_draft"
  | "structured_form"
  | "deep_synthesis"
  | "bulk_triage"
  | "decision_gate"
  | "voice_transcribe"
  | "studio_svg"
  | "studio_video"
  | "studio_tts";

export type ThinkingLevel2026 = "minimal" | "low" | "medium" | "high" | "xhigh";

export interface Ai2026RouteConfig {
  readonly taskClass: SersAiTaskClass;
  readonly models: readonly string[];
  readonly apiVersion: "v1" | "v1beta";
  readonly thinkingLevel?: ThinkingLevel2026;
  readonly maxOutputTokens?: number;
  readonly timeoutMs: number;
  /** PDPL zero-retention flag: `false` disables Google server-side prompt/response storage. */
  readonly store: false;
}

export const AI_2026_ROUTE_TABLE: Readonly<Record<SersAiTaskClass, Ai2026RouteConfig>> = Object.freeze({
  fast_draft: {
    taskClass: "fast_draft",
    models: ["gemini-helium", "gemini-3.5-flash-lite"],
    apiVersion: "v1",
    thinkingLevel: "minimal",
    maxOutputTokens: 32_768,
    timeoutMs: 45_000,
    store: false,
  },
  structured_form: {
    taskClass: "structured_form",
    models: ["gemini-helium", "gemini-3.5-flash-lite"],
    apiVersion: "v1",
    thinkingLevel: "low",
    maxOutputTokens: 32_768,
    timeoutMs: 60_000,
    store: false,
  },
  deep_synthesis: {
    taskClass: "deep_synthesis",
    models: ["gemini-4-neon", "gemini-helium"],
    apiVersion: "v1",
    thinkingLevel: "high",
    maxOutputTokens: 65_536,
    timeoutMs: 180_000,
    store: false,
  },
  bulk_triage: {
    taskClass: "bulk_triage",
    models: ["gemini-3.5-flash-lite", "gemini-helium"],
    apiVersion: "v1",
    thinkingLevel: "minimal",
    maxOutputTokens: 16_384,
    timeoutMs: 30_000,
    store: false,
  },
  decision_gate: {
    taskClass: "decision_gate",
    models: ["gemini-decision-2"],
    apiVersion: "v1beta",
    timeoutMs: 20_000,
    store: false,
  },
  voice_transcribe: {
    taskClass: "voice_transcribe",
    models: ["gemini-transcribe-1"],
    apiVersion: "v1beta",
    timeoutMs: 120_000,
    store: false,
  },
  studio_svg: {
    taskClass: "studio_svg",
    models: ["gemini-nano-banana-3"],
    apiVersion: "v1beta",
    thinkingLevel: "medium",
    timeoutMs: 300_000,
    store: false,
  },
  studio_video: {
    taskClass: "studio_video",
    models: ["gemini-omni-1.2-flash"],
    apiVersion: "v1beta",
    timeoutMs: 600_000,
    store: false,
  },
  studio_tts: {
    taskClass: "studio_tts",
    models: ["gemini-3.8-flash-lite-tts"],
    apiVersion: "v1beta",
    timeoutMs: 90_000,
    store: false,
  },
});

export interface GeminiTierConfig {
  tier: "paid" | "free" | "unspecified";
  isPaidTierAttested: boolean;
  storeDisabled: true;
}

export function resolveGeminiTierConfig(env: NodeJS.ProcessEnv = process.env): GeminiTierConfig {
  const raw = (env.SERS_GEMINI_TIER ?? "").trim().toLowerCase();
  const tier: GeminiTierConfig["tier"] =
    raw === "paid" ? "paid" : raw === "free" ? "free" : "unspecified";
  return {
    tier,
    isPaidTierAttested: tier === "paid",
    storeDisabled: true,
  };
}

/**
 * PDPL Paid-Tier guard:
 * - Free Tier allows Google to use content to improve products; reject unconditionally when
 *   `SERS_GEMINI_TIER=free`.
 * - In production (`NODE_ENV === "production"`) or when `SERS_GEMINI_REQUIRE_PAID_TIER=1`,
 *   fail closed unless `SERS_GEMINI_TIER=paid` is explicitly attested.
 */
export function assertPdplPaidTier(env: NodeJS.ProcessEnv = process.env): void {
  const { tier } = resolveGeminiTierConfig(env);
  if (tier === "free") {
    throw new AIProviderError("unavailable");
  }
  const requirePaid = env.NODE_ENV === "production" || env.SERS_GEMINI_REQUIRE_PAID_TIER === "1";
  if (requirePaid && tier !== "paid") {
    throw new AIProviderError("unavailable");
  }
}

// ─── Strict Finish-Reason Guard ──────────────────────────────────────────────

export type NormalizedFinishReason = "stop" | "length" | "content_filter";

const TRUNCATED_FINISH_REASONS = new Set([
  "MAX_TOKENS",
  "LENGTH",
  "INCOMPLETE",
]);

const BLOCKED_FINISH_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
  "MALFORMED_FUNCTION_CALL",
  "CONTENT_FILTER",
  "FAILED",
  "CANCELLED",
  "OTHER",
]);

export function extractGeminiFinishReason(response: unknown): string | undefined {
  if (!response || typeof response !== "object") return undefined;
  const record = response as {
    finishReason?: unknown;
    finish_reason?: unknown;
    status?: unknown;
    candidates?: Array<{ finishReason?: unknown; finish_reason?: unknown }>;
    promptFeedback?: { blockReason?: unknown };
  };
  if (typeof record.promptFeedback?.blockReason === "string" && record.promptFeedback.blockReason.trim()) {
    return record.promptFeedback.blockReason.trim();
  }
  const candidateReason =
    record.candidates?.[0]?.finishReason ?? record.candidates?.[0]?.finish_reason;
  if (typeof candidateReason === "string" && candidateReason.trim()) {
    return candidateReason.trim();
  }
  const direct = record.finishReason ?? record.finish_reason;
  if (typeof direct === "string" && direct.trim()) {
    return direct.trim();
  }
  if (typeof record.status === "string" && record.status.trim()) {
    const statusUpper = record.status.trim().toUpperCase();
    if (statusUpper !== "COMPLETED" && statusUpper !== "OK" && statusUpper !== "STOP") {
      return statusUpper;
    }
  }
  return undefined;
}

export function normalizeGeminiFinishReason(rawReason?: string | null): NormalizedFinishReason {
  if (!rawReason) return "stop";
  const upper = rawReason.trim().toUpperCase();
  if (!upper || upper === "STOP" || upper === "COMPLETED" || upper === "FINISH_REASON_UNSPECIFIED") {
    return "stop";
  }
  if (TRUNCATED_FINISH_REASONS.has(upper)) {
    return "length";
  }
  if (BLOCKED_FINISH_REASONS.has(upper)) {
    return "content_filter";
  }
  return "content_filter";
}

/**
 * Enforces strict completion integrity: any truncated (`MAX_TOKENS`/`incomplete`) or
 * filtered (`SAFETY`/`RECITATION`/etc.) completion throws `AIProviderError("invalid_response")`.
 */
export function assertSafeGeminiFinishReason(rawReason?: string | null): "stop" {
  const normalized = normalizeGeminiFinishReason(rawReason);
  if (normalized !== "stop") {
    throw new AIProviderError("invalid_response");
  }
  return "stop";
}

// ─── Exponential Backoff with Jitter for 429 / 503 ───────────────────────────

export interface AiBackoffPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
  randomFn?: () => number;
  sleepFn?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export const DEFAULT_AI_BACKOFF_POLICY: Readonly<AiBackoffPolicy> = Object.freeze({
  maxRetries: 2,
  baseDelayMs: 400,
  maxDelayMs: 8_000,
  jitterRatio: 0.25,
});

export function computeExponentialBackoffMs(
  attempt: number,
  policy: Partial<AiBackoffPolicy> = {},
): number {
  const base = Math.max(1, policy.baseDelayMs ?? DEFAULT_AI_BACKOFF_POLICY.baseDelayMs);
  const maxDelay = Math.max(base, policy.maxDelayMs ?? DEFAULT_AI_BACKOFF_POLICY.maxDelayMs);
  const jitterRatio = Math.min(0.9, Math.max(0, policy.jitterRatio ?? DEFAULT_AI_BACKOFF_POLICY.jitterRatio));
  const safeAttempt = Math.max(0, Math.trunc(attempt));
  const exponential = Math.min(maxDelay, base * 2 ** safeAttempt);
  const rand = policy.randomFn ? policy.randomFn() : Math.random();
  const clampedRand = Number.isFinite(rand) ? Math.min(1, Math.max(0, rand)) : 0.5;
  const jitterOffset = (clampedRand * 2 - 1) * jitterRatio * exponential;
  return Math.max(1, Math.min(maxDelay, Math.round(exponential + jitterOffset)));
}

export function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new AIProviderError("timeout"));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AIProviderError("timeout"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (typeof timer.unref === "function") timer.unref();
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// ─── Interactions API (`store: false`) Payload Builder & Unified Invocation ──

export interface Interactions2026Payload {
  model: string;
  input: string | Array<Record<string, unknown>>;
  system_instruction?: string;
  store: false;
  generation_config: {
    max_output_tokens?: number;
    thinking_level?: ThinkingLevel2026;
  };
  response_format?: Record<string, unknown>;
}

export function buildInteractions2026Payload(input: {
  taskClass?: SersAiTaskClass;
  model?: string;
  prompt: string | Array<Record<string, unknown>>;
  systemInstruction?: string;
  maxOutputTokens?: number;
  thinkingLevel?: ThinkingLevel2026;
  responseJsonSchema?: Record<string, unknown>;
}): Interactions2026Payload {
  const route = AI_2026_ROUTE_TABLE[input.taskClass ?? "fast_draft"];
  const model = (input.model ?? route.models[0]!).trim();
  const generationConfig: Interactions2026Payload["generation_config"] = {};
  const maxTokens = input.maxOutputTokens ?? route.maxOutputTokens;
  if (typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0) {
    generationConfig.max_output_tokens = Math.trunc(maxTokens);
  }
  const thinkingLevel = input.thinkingLevel ?? route.thinkingLevel;
  if (thinkingLevel) {
    generationConfig.thinking_level = thinkingLevel;
  }

  return {
    model,
    input: input.prompt,
    ...(input.systemInstruction ? { system_instruction: input.systemInstruction } : {}),
    // Explicit PDPL privacy mode: zero server-side storage/retention on Google servers
    store: false,
    generation_config: generationConfig,
    ...(input.responseJsonSchema ? { response_format: input.responseJsonSchema } : {}),
  };
}

export interface Interactions2026ResponseLike {
  id?: string;
  status?: string;
  finishReason?: string;
  outputs?: Array<{ type?: string; text?: string }>;
  text?: string | null;
  candidates?: Array<{ finishReason?: string | null }>;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
    total_tokens?: number;
  };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

export interface Router2026ClientLike {
  interactions?: {
    create: (payload: Interactions2026Payload) => Promise<Interactions2026ResponseLike>;
  };
}

function classifyTransientStatus(error: unknown): "rate_limited" | "overload" | "not_found" | "other" {
  if (!error || typeof error !== "object") {
    const s = String(error ?? "");
    if (/\b404\b|NOT_FOUND/i.test(s)) return "not_found";
    if (/\b429\b|RESOURCE_EXHAUSTED|rate.?limit|quota/i.test(s)) return "rate_limited";
    if (/\b503\b|SERVICE_UNAVAILABLE|UNAVAILABLE|overloaded/i.test(s)) return "overload";
    return "other";
  }
  const rec = error as { status?: unknown; code?: unknown; message?: unknown; error?: { code?: unknown; status?: unknown; message?: unknown } };
  const status = Number(rec.status ?? rec.code ?? rec.error?.code);
  const text = `${String(rec.status ?? "")} ${String(rec.error?.status ?? "")} ${String(rec.message ?? "")} ${String(rec.error?.message ?? "")}`;
  if (status === 404 || /\b404\b|NOT_FOUND/i.test(text)) return "not_found";
  if (status === 429 || /\b429\b|RESOURCE_EXHAUSTED|rate.?limit|quota.?exceeded/i.test(text)) return "rate_limited";
  if (status === 503 || rec.error?.status === "UNAVAILABLE" || /\b503\b|SERVICE_UNAVAILABLE|high demand|overloaded/i.test(text)) return "overload";
  return "other";
}

function extractInteractionText(res: Interactions2026ResponseLike): string {
  if (typeof res.text === "string" && res.text.trim()) return res.text.trim();
  if (Array.isArray(res.outputs)) {
    const parts = res.outputs
      .filter(out => typeof out?.text === "string" && out.text.trim().length > 0)
      .map(out => out.text!.trim());
    if (parts.length > 0) return parts.join("\n");
  }
  return "";
}

/**
 * Invokes the 2026 Gemini Interactions API with:
 * - Paid-Tier PDPL attestation check (`assertPdplPaidTier`)
 * - Explicit `store: false` privacy mode
 * - Strict `finish_reason` / `status` guard (`MAX_TOKENS` / `SAFETY` / `RECITATION` / `incomplete`)
 * - Key-slot cascade + jittered exponential backoff on `429` / `503`
 * - Zero hardcoded keys & zero key leakage in errors.
 */
export async function invokeAiRouter2026(input: {
  taskClass?: SersAiTaskClass;
  prompt: string | Array<Record<string, unknown>>;
  systemInstruction?: string;
  maxOutputTokens?: number;
  thinkingLevel?: ThinkingLevel2026;
  responseJsonSchema?: Record<string, unknown>;
  signal: AbortSignal;
  env?: NodeJS.ProcessEnv;
  retryPolicy?: Partial<AiBackoffPolicy>;
  clientFactory?: (apiKey: string, apiVersion: "v1" | "v1beta") => Router2026ClientLike;
  onRetry?: (info: { attempt: number; delayMs: number; reason: "rate_limited" | "overload"; model: string; envName: string }) => void;
}): Promise<InvokeResult & { storeDisabled: true; taskClass: SersAiTaskClass }> {
  const env = input.env ?? process.env;
  assertPdplPaidTier(env);

  const keySlots = getConfiguredGeminiKeySlots(env);
  if (keySlots.length === 0) {
    throw new AIProviderError("unavailable");
  }

  const taskClass = input.taskClass ?? "fast_draft";
  const route = AI_2026_ROUTE_TABLE[taskClass];
  const explicitModel = (env.SERS_GEMINI_MODEL ?? env.GEMINI_MODEL ?? "").trim();
  const models = explicitModel ? [explicitModel] : [...route.models];

  const maxRetries = Math.max(0, Math.min(5, input.retryPolicy?.maxRetries ?? DEFAULT_AI_BACKOFF_POLICY.maxRetries));
  const sleep = input.retryPolicy?.sleepFn ?? sleepWithAbort;
  const createClient =
    input.clientFactory ??
    ((apiKey: string, apiVersion: "v1" | "v1beta") =>
      new GoogleGenAI({ apiKey, httpOptions: { apiVersion, timeout: route.timeoutMs } }) as unknown as Router2026ClientLike);

  markAiProviderStarted();

  let lastFailure: "rate_limited" | "unavailable" = "unavailable";

  for (let m = 0; m < models.length; m += 1) {
    const model = models[m]!;
    const payload = buildInteractions2026Payload({
      taskClass,
      model,
      prompt: input.prompt,
      systemInstruction: input.systemInstruction,
      maxOutputTokens: input.maxOutputTokens,
      thinkingLevel: input.thinkingLevel,
      responseJsonSchema: input.responseJsonSchema,
    });

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let sawRetryable = false;
      let retryReason: "rate_limited" | "overload" = "overload";
      let retrySlotEnvName = keySlots[0]!.envName;

      for (const slot of keySlots) {
        if (input.signal.aborted) {
          throw new AIProviderError("timeout");
        }
        let onAbort: (() => void) | undefined;
        const abortPromise = new Promise<never>((_, reject) => {
          if (input.signal.aborted) {
            reject(new AIProviderError("timeout"));
            return;
          }
          onAbort = () => reject(new AIProviderError("timeout"));
          input.signal.addEventListener("abort", onAbort, { once: true });
        });

        try {
          const client = createClient(slot.key, route.apiVersion);
          if (!client.interactions?.create) {
            throw new AIProviderError("unavailable");
          }
          const response = await Promise.race([
            client.interactions.create(payload),
            abortPromise,
          ]);
          const rawFinish = extractGeminiFinishReason(response);
          const safeFinish = assertSafeGeminiFinishReason(rawFinish);
          const text = extractInteractionText(response);
          if (!text) throw new AIProviderError("invalid_response");
          if (Buffer.byteLength(text, "utf8") > AI_MAX_RESPONSE_BYTES) {
            throw new AIProviderError("response_too_large");
          }

          const promptTokens = Number(response.usage?.total_input_tokens ?? response.usageMetadata?.promptTokenCount ?? 0);
          const completionTokens = Number(response.usage?.total_output_tokens ?? response.usageMetadata?.candidatesTokenCount ?? 0);
          const totalTokens = Math.max(
            promptTokens + completionTokens,
            Number(response.usage?.total_tokens ?? response.usageMetadata?.totalTokenCount ?? 0),
          );
          const usage =
            totalTokens > 0
              ? { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: totalTokens }
              : undefined;

          recordAiProviderResult({ model, usage });

          return {
            id: response.id ?? `gemini2026_${Date.now().toString(36)}`,
            created: Math.floor(Date.now() / 1000),
            model,
            storeDisabled: true,
            taskClass,
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: text },
                finish_reason: safeFinish,
              },
            ],
            ...(usage ? { usage } : {}),
          };
        } catch (error) {
          if (error instanceof AIProviderError) {
            throw error;
          }
          if (input.signal.aborted) {
            throw new AIProviderError("timeout");
          }
          const kind = classifyTransientStatus(error);
          if (kind === "not_found") {
            // Try next model in route chain immediately
            sawRetryable = false;
            break;
          }
          if (kind === "rate_limited" || kind === "overload") {
            lastFailure = kind === "rate_limited" ? "rate_limited" : "unavailable";
            sawRetryable = true;
            retryReason = kind;
            retrySlotEnvName = slot.envName;
            continue;
          }
          throw new AIProviderError("unavailable");
        } finally {
          if (onAbort) {
            input.signal.removeEventListener("abort", onAbort);
          }
        }
      }

      if (!sawRetryable) {
        // Move to next model (e.g. after 404)
        break;
      }

      if (attempt < maxRetries) {
        const delayMs = computeExponentialBackoffMs(attempt, input.retryPolicy);
        input.onRetry?.({
          attempt: attempt + 1,
          delayMs,
          reason: retryReason,
          model,
          envName: retrySlotEnvName,
        });
        await sleep(delayMs, input.signal);
      }
    }
  }

  throw new AIProviderError(lastFailure);
}

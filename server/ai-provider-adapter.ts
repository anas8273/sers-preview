import { GoogleGenAI, type Content, type Part } from "@google/genai";
import {
  AI_MAX_OUTPUT_TOKENS,
  AI_MAX_RESPONSE_BYTES,
  AIProviderError,
  getConfiguredGeminiKeySlots,
  resolveEffectiveAiProvider,
  resolveGeminiModelCandidates,
} from "./ai-provider-policy";
import {
  assertPdplPaidTier,
  assertSafeGeminiFinishReason,
  computeExponentialBackoffMs,
  extractGeminiFinishReason,
  invokeAiRouter2026,
  resolveGeminiTierConfig,
  sleepWithAbort,
  type AiBackoffPolicy,
  type SersAiTaskClass,
} from "./ai-router-2026";
import { markAiProviderStarted, recordAiProviderResult } from "./ai-execution-context";
import { ENV } from "./_core/env";
import type { InvokeResult } from "./_core/llm";

export {
  assertPdplPaidTier,
  assertSafeGeminiFinishReason,
  invokeAiRouter2026,
  resolveGeminiTierConfig,
};

const ALLOWED_INLINE_DATA_RE = /^data:((?:image\/(?:png|jpeg|webp)|audio\/(?:mpeg|mp3|wav|webm|mp4|ogg)|application\/pdf));base64,([A-Za-z0-9+/=]+)$/;

export function isGeminiAdapterConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getConfiguredGeminiKeySlots(env).length > 0;
}

export function shouldUseGeminiAdapter(env: NodeJS.ProcessEnv = process.env): boolean {
  const usingDefaultEnv = env === process.env;
  const hasForge = Boolean(
    ((env.BUILT_IN_FORGE_API_URL ?? "").trim() && (env.BUILT_IN_FORGE_API_KEY ?? "").trim())
    || (usingDefaultEnv && ENV.forgeApiUrl.trim() && ENV.forgeApiKey.trim()),
  );
  const resolved = resolveEffectiveAiProvider(env, { forgeConfiguredOverride: hasForge });
  return resolved.providerId === "gemini" && resolved.configured;
}

export type AiExecutionMode = "live_provider" | "local_deterministic" | "mock_test";

export type TruthfulAiProviderStatus = {
  available: boolean;
  enabled: boolean;
  configured: boolean;
  executionMode: AiExecutionMode;
  providerId: string;
  model: string;
  keySlotCount: number;
  statusLabelAr: string;
  reason: "ok" | "disabled" | "not_configured";
};

/**
 * Returns the truthful runtime availability of the AI provider (F07 / A27).
 * Never claims "ذكاء مفعّل" when disabled or when no provider credentials are configured,
 * and never exposes any secret key material.
 */
export function getTruthfulAiProviderStatus(env: NodeJS.ProcessEnv = process.env): TruthfulAiProviderStatus {
  const enabled = env.SERS_AI_ENABLED === "1";
  const keySlots = getConfiguredGeminiKeySlots(env);
  const usingDefaultEnv = env === process.env;
  const hasForge = Boolean(
    ((env.BUILT_IN_FORGE_API_URL ?? "").trim() && (env.BUILT_IN_FORGE_API_KEY ?? "").trim())
    || (usingDefaultEnv && ENV.forgeApiUrl.trim() && ENV.forgeApiKey.trim()),
  );
  const resolved = resolveEffectiveAiProvider(env, { forgeConfiguredOverride: hasForge });
  const configured = Boolean(resolved.configured);
  const available = enabled && configured;
  const reason: TruthfulAiProviderStatus["reason"] = !enabled
    ? "disabled"
    : !configured
      ? "not_configured"
      : "ok";

  const statusLabelAr = available
    ? `المساعد الذكي متاح (${resolved.providerId})`
    : !enabled
      ? "المساعد الذكي غير مفعّل حاليًا — الوضع اليدوي المنظم يعمل"
      : "المساعد الذكي غير مهيّأ (لا يوجد مزود متصل) — الوضع اليدوي المنظم يعمل";

  return {
    available,
    enabled,
    configured,
    executionMode: available ? "live_provider" : "local_deterministic",
    providerId: resolved.providerId,
    model: resolved.model,
    keySlotCount: keySlots.length,
    statusLabelAr,
    reason,
  };
}

export function isGeminiQuotaOrRateLimitError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return typeof error === "string" && /\b429\b|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(error);
  }
  const record = error as { status?: unknown; code?: unknown; message?: unknown; error?: { code?: unknown; status?: unknown; message?: unknown } };
  const status = Number(record.status ?? record.code ?? record.error?.code);
  if (status === 429) return true;
  const statusText = `${String(record.status ?? "")} ${String(record.error?.status ?? "")} ${String(record.message ?? "")} ${String(record.error?.message ?? "")}`;
  return /\b429\b|RESOURCE_EXHAUSTED|rate.?limit|quota.?exceeded/i.test(statusText);
}

export function isGeminiTransientOverloadError(error: unknown): boolean {
  if (isGeminiModelNotFoundError(error)) return false;
  if (!error || typeof error !== "object") {
    return typeof error === "string" && /\b503\b|SERVICE_UNAVAILABLE|high demand|overloaded/i.test(error);
  }
  const record = error as { status?: unknown; code?: unknown; message?: unknown; error?: { code?: unknown; status?: unknown; message?: unknown } };
  const status = Number(record.status ?? record.code ?? record.error?.code);
  if (status === 503) return true;
  const rpcStatus = String(record.error?.status ?? (typeof record.status === "string" ? record.status : "")).trim();
  if (rpcStatus === "UNAVAILABLE") return true;
  const statusText = `${String(record.status ?? "")} ${String(record.error?.status ?? "")} ${String(record.message ?? "")} ${String(record.error?.message ?? "")}`;
  return /\b503\b|SERVICE_UNAVAILABLE|high demand|overloaded/i.test(statusText);
}

export function isGeminiModelNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return typeof error === "string" && /\b404\b|NOT_FOUND|models\/[^\s]+ is not found|no longer available to new users/i.test(error);
  }
  const record = error as { status?: unknown; code?: unknown; message?: unknown; error?: { code?: unknown; status?: unknown; message?: unknown } };
  const status = Number(record.status ?? record.code ?? record.error?.code);
  if (status === 404) return true;
  const statusText = `${String(record.status ?? "")} ${String(record.error?.status ?? "")} ${String(record.message ?? "")} ${String(record.error?.message ?? "")}`;
  return /\b404\b|NOT_FOUND|models\/[^\s]+ is not found|no longer available to new users/i.test(statusText);
}

type NormalizedPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: string } }
  | { type: "file_url"; file_url: { url: string; mime_type?: string } };

type NormalizedMessage = {
  role: string;
  content: string | NormalizedPart[];
};

export type GeminiClientLike = {
  models: {
    generateContent: (params: {
      model: string;
      contents: Content[];
      config?: Record<string, unknown>;
    }) => Promise<{
      text?: string | null;
      finishReason?: string | null;
      candidates?: Array<{ finishReason?: string | null }>;
      promptFeedback?: { blockReason?: string | null };
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    }>;
  };
};

function parseInlineDataPart(dataUrl: string): Part {
  const match = ALLOWED_INLINE_DATA_RE.exec(dataUrl);
  if (!match) throw new AIProviderError("invalid_request");
  const mimeType = match[1] === "audio/mp3" ? "audio/mpeg" : match[1];
  const data = match[2];
  if (Buffer.byteLength(data, "utf8") > 10 * 1024 * 1024) throw new AIProviderError("invalid_request");
  return { inlineData: { mimeType, data } };
}

function buildGeminiContents(messages: NormalizedMessage[]): { systemInstruction?: string; contents: Content[] } {
  const systemParts: string[] = [];
  const contents: Content[] = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      if (typeof msg.content === "string") {
        systemParts.push(msg.content);
      } else {
        for (const p of msg.content) {
          if (p.type === "text") systemParts.push(p.text);
        }
      }
      continue;
    }

    const role: "user" | "model" = msg.role === "assistant" ? "model" : "user";
    const parts: Part[] = [];
    if (typeof msg.content === "string") {
      parts.push({ text: msg.content });
    } else {
      for (const p of msg.content) {
        if (p.type === "text") parts.push({ text: p.text });
        else if (p.type === "image_url") parts.push(parseInlineDataPart(p.image_url.url));
        else if (p.type === "file_url") parts.push(parseInlineDataPart(p.file_url.url));
      }
    }
    if (parts.length > 0) contents.push({ role, parts });
  }

  if (contents.length === 0) throw new AIProviderError("invalid_request");
  return {
    systemInstruction: systemParts.length > 0 ? systemParts.join("\n\n") : undefined,
    contents,
  };
}

export async function invokeGeminiProvider(input: {
  messages: NormalizedMessage[];
  maxTokens: number;
  responseFormat?: { type: "text" } | { type: "json_object" } | { type: "json_schema"; json_schema: { name: string; schema: Record<string, unknown>; strict?: boolean } };
  signal: AbortSignal;
  env?: NodeJS.ProcessEnv;
  taskClass?: SersAiTaskClass;
  retryPolicy?: Partial<AiBackoffPolicy>;
  clientFactory?: (apiKey: string) => GeminiClientLike;
  onKeyFallback?: (info: { fromSlot: number; toSlot: number; fromEnvName: string; toEnvName: string }) => void;
  onModelFallback?: (info: { fromModel: string; toModel: string }) => void;
}): Promise<InvokeResult> {
  const env = input.env ?? process.env;
  assertPdplPaidTier(env);

  const keySlots = getConfiguredGeminiKeySlots(env);
  if (keySlots.length === 0) {
    throw new AIProviderError("unavailable");
  }

  const maxOutputTokens = Math.min(Math.max(1, input.maxTokens), AI_MAX_OUTPUT_TOKENS);
  const { systemInstruction, contents } = buildGeminiContents(input.messages);

  // Optional 2026 Interactions API delegation (`store: false` PDPL zero-retention mode)
  if (env.SERS_AI_USE_INTERACTIONS_API === "1" && !input.clientFactory && contents.every(c => c.parts?.every(p => "text" in p))) {
    const promptText = contents
      .map(c => (c.parts ?? []).map(p => ("text" in p && p.text ? p.text : "")).join("\n"))
      .join("\n\n");
    return invokeAiRouter2026({
      taskClass: input.taskClass ?? (input.responseFormat?.type === "json_schema" ? "structured_form" : "fast_draft"),
      prompt: promptText,
      systemInstruction,
      maxOutputTokens,
      responseJsonSchema: input.responseFormat?.type === "json_schema" ? input.responseFormat.json_schema.schema : undefined,
      signal: input.signal,
      env,
      retryPolicy: input.retryPolicy,
    });
  }

  const config: Record<string, unknown> = {
    maxOutputTokens,
    ...(systemInstruction ? { systemInstruction } : {}),
  };

  if (input.responseFormat?.type === "json_object") {
    config.responseMimeType = "application/json";
  } else if (input.responseFormat?.type === "json_schema") {
    config.responseMimeType = "application/json";
    config.responseJsonSchema = input.responseFormat.json_schema.schema;
  }

  markAiProviderStarted();

  const candidateModels = resolveGeminiModelCandidates(env);
  const createClient = input.clientFactory ?? ((apiKey: string) => new GoogleGenAI({ apiKey }) as unknown as GeminiClientLike);
  const maxBackoffRetries = Math.max(
    0,
    Math.min(4, input.retryPolicy?.maxRetries ?? (input.clientFactory ? 0 : 2)),
  );
  const sleep = input.retryPolicy?.sleepFn ?? sleepWithAbort;

  let response: Awaited<ReturnType<GeminiClientLike["models"]["generateContent"]>> | undefined;
  let resolvedModel = candidateModels[0]!;
  let lastWasQuota = false;
  let keyStartIndex = 0;

  outerModelLoop: for (let m = 0; m < candidateModels.length; m += 1) {
    const activeModel = candidateModels[m]!;
    resolvedModel = activeModel;

    for (let retryRound = 0; retryRound <= maxBackoffRetries; retryRound += 1) {
      let retryableExhausted = false;

      for (let i = keyStartIndex; i < keySlots.length; i += 1) {
        const slot = keySlots[i]!;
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
          const ai = createClient(slot.key);
          response = await Promise.race([
            ai.models.generateContent({
              model: activeModel,
              contents,
              config,
            }),
            abortPromise,
          ]);
          lastWasQuota = false;
          break outerModelLoop;
        } catch (error) {
          if (error instanceof AIProviderError) {
            if (error.kind === "timeout") throw error;
            throw error;
          }
          if (input.signal.aborted) throw new AIProviderError("timeout");

          if (isGeminiQuotaOrRateLimitError(error)) {
            lastWasQuota = true;
            const nextSlot = keySlots[i + 1];
            if (nextSlot) {
              input.onKeyFallback?.({
                fromSlot: slot.slotIndex,
                toSlot: nextSlot.slotIndex,
                fromEnvName: slot.envName,
                toEnvName: nextSlot.envName,
              });
              continue;
            }
            retryableExhausted = true;
            break;
          }

          if (isGeminiModelNotFoundError(error)) {
            const nextModel = candidateModels[m + 1];
            if (nextModel) {
              input.onModelFallback?.({
                fromModel: activeModel,
                toModel: nextModel,
              });
              keyStartIndex = i;
              continue outerModelLoop;
            }
            throw new AIProviderError("unavailable");
          }

          if (isGeminiTransientOverloadError(error)) {
            lastWasQuota = false;
            const nextSlot = keySlots[i + 1];
            if (nextSlot) {
              input.onKeyFallback?.({
                fromSlot: slot.slotIndex,
                toSlot: nextSlot.slotIndex,
                fromEnvName: slot.envName,
                toEnvName: nextSlot.envName,
              });
              continue;
            }
            retryableExhausted = true;
            break;
          }

          throw new AIProviderError("unavailable");
        } finally {
          if (onAbort) input.signal.removeEventListener("abort", onAbort);
        }
      }

      if (retryableExhausted && retryRound < maxBackoffRetries) {
        keyStartIndex = 0;
        const delayMs = computeExponentialBackoffMs(retryRound, input.retryPolicy);
        await sleep(delayMs, input.signal);
        continue;
      }

      if (retryableExhausted) {
        throw new AIProviderError(lastWasQuota ? "rate_limited" : "unavailable");
      }
      break;
    }
  }

  if (!response) {
    throw new AIProviderError(lastWasQuota ? "rate_limited" : "unavailable");
  }

  // Strict finish_reason guard: reject MAX_TOKENS / SAFETY / RECITATION instead of masking as "stop"
  const safeFinishReason = assertSafeGeminiFinishReason(extractGeminiFinishReason(response));

  const text = (response.text ?? "").trim();
  if (!text) throw new AIProviderError("invalid_response");
  if (Buffer.byteLength(text, "utf8") > AI_MAX_RESPONSE_BYTES) {
    throw new AIProviderError("response_too_large");
  }

  const promptTokens = Number(response.usageMetadata?.promptTokenCount ?? 0);
  const completionTokens = Number(response.usageMetadata?.candidatesTokenCount ?? 0);
  const totalTokens = Math.max(promptTokens + completionTokens, Number(response.usageMetadata?.totalTokenCount ?? 0));
  const usage = totalTokens > 0
    ? { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: totalTokens }
    : undefined;

  recordAiProviderResult({ model: resolvedModel, usage });

  return {
    id: `gemini_${Date.now().toString(36)}`,
    created: Math.floor(Date.now() / 1000),
    model: resolvedModel,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: text },
        finish_reason: safeFinishReason,
      },
    ],
    ...(usage ? { usage } : {}),
  };
}

import { GoogleGenAI, type Content, type Part } from "@google/genai";
import { AI_MAX_OUTPUT_TOKENS, AI_MAX_RESPONSE_BYTES, AI_MODEL, AIProviderError } from "./ai-provider-policy";
import { markAiProviderStarted, recordAiProviderResult } from "./ai-execution-context";
import { ENV } from "./_core/env";
import type { InvokeResult } from "./_core/llm";

const ALLOWED_INLINE_DATA_RE = /^data:((?:image\/(?:png|jpeg|webp)|audio\/(?:mpeg|mp3|wav|webm|mp4|ogg)|application\/pdf));base64,([A-Za-z0-9+/=]+)$/;

export function isGeminiAdapterConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const key = (env.GEMINI_API_KEY ?? "").trim();
  return key.length > 0 && key.length <= 8192 && !/[\r\n\0]/.test(key);
}

export function shouldUseGeminiAdapter(env: NodeJS.ProcessEnv = process.env): boolean {
  const usingDefaultEnv = env === process.env;
  const hasForge = Boolean(
    ((env.BUILT_IN_FORGE_API_URL ?? "").trim() && (env.BUILT_IN_FORGE_API_KEY ?? "").trim())
    || (usingDefaultEnv && ENV.forgeApiUrl.trim() && ENV.forgeApiKey.trim()),
  );
  if ((env.SERS_AI_PROVIDER ?? "").trim().toLowerCase() === "gemini") return isGeminiAdapterConfigured(env);
  return !hasForge && isGeminiAdapterConfigured(env);
}

type NormalizedPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: string } }
  | { type: "file_url"; file_url: { url: string; mime_type?: string } };

type NormalizedMessage = {
  role: string;
  content: string | NormalizedPart[];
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
}): Promise<InvokeResult> {
  const apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey || apiKey.length > 8192 || /[\r\n\0]/.test(apiKey)) {
    throw new AIProviderError("unavailable");
  }

  const maxOutputTokens = Math.min(Math.max(1, input.maxTokens), AI_MAX_OUTPUT_TOKENS);
  const { systemInstruction, contents } = buildGeminiContents(input.messages);

  const ai = new GoogleGenAI({ apiKey });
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

  const abortPromise = new Promise<never>((_, reject) => {
    if (input.signal.aborted) reject(new AIProviderError("timeout"));
    input.signal.addEventListener("abort", () => reject(new AIProviderError("timeout")), { once: true });
  });

  const geminiModel = (process.env.SERS_GEMINI_MODEL ?? "").trim() || "gemini-3.5-flash-lite";

  let response: Awaited<ReturnType<typeof ai.models.generateContent>>;
  try {
    response = await Promise.race([
      ai.models.generateContent({
        model: geminiModel,
        contents,
        config,
      }),
      abortPromise,
    ]);
  } catch (error) {
    if (error instanceof AIProviderError) throw error;
    if (input.signal.aborted) throw new AIProviderError("timeout");
    throw new AIProviderError("unavailable");
  }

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

  recordAiProviderResult({ model: geminiModel, usage });

  return {
    id: `gemini_${Date.now().toString(36)}`,
    created: Math.floor(Date.now() / 1000),
    model: geminiModel,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: text },
        finish_reason: "stop",
      },
    ],
    ...(usage ? { usage } : {}),
  };
}

import {
  AI_MODEL,
  AI_PROVIDER_ID,
  resolveEffectiveAiProvider,
  type EffectiveAiProviderId,
} from "./ai-provider-policy";

export const AI_OPERATIONS = [
  "classifyEvidence",
  "suggestEvidence",
  "fillFormFields",
  "improveText",
  "suggest",
  "analyzeGaps",
  "fillReport",
  "generateRadio",
  "generateCV",
  "generateExamQuestions",
  "extractGradesFromImage",
  "generatePortfolioContent",
  "specialistSuggestion",
  "generateLessonPlan",
  "generateWorksheet",
  "generateSlides",
  "generateNafsDrill",
  "voiceToEvidence",
  "copilotAssist",
  "extractEtecReport",
  "principalPreReview",
  "generateTrainingKit",
  "fillOfficialForm",
] as const;
export type AiOperation = typeof AI_OPERATIONS[number];
export const AI_PROVIDER = AI_PROVIDER_ID;
export const AI_CONFIGURED_MODEL = AI_MODEL;
export const AI_PROMPT_VERSION = "educational-proposals-v1";
export const AI_LEASE_MS = 90_000;
export const AI_CIRCUIT_FAILURES = 3;
export const AI_CIRCUIT_OPEN_MS = 60_000;
export type AiLimits = { userDaily: number; globalDaily: number; userMinute: number; userConcurrency: number; globalConcurrency: number };

export function getAiLimits(env: NodeJS.ProcessEnv = process.env): AiLimits {
  const read = (name: string, fallback: number, max: number) => {
    const raw = env[name];
    if (raw === undefined || raw === "") return fallback;
    if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > max) throw new Error("Invalid AI budget configuration");
    return Number(raw);
  };
  return {
    userDaily: read("SERS_AI_USER_DAILY_LIMIT", 30, 1000),
    globalDaily: read("SERS_AI_GLOBAL_DAILY_LIMIT", 300, 10000),
    userMinute: read("SERS_AI_USER_MINUTE_LIMIT", 5, 60),
    userConcurrency: read("SERS_AI_USER_CONCURRENCY", 2, 4),
    globalConcurrency: read("SERS_AI_GLOBAL_CONCURRENCY", 8, 32),
  };
}

export function aiAvailability(authenticated: boolean, env: NodeJS.ProcessEnv = process.env) {
  const enabled = env.SERS_AI_ENABLED === "1";
  const resolved = resolveEffectiveAiProvider(env);
  const configured = Boolean(resolved.configured && env.APP_PUBLIC_ORIGIN);
  let limits: AiLimits;
  try {
    limits = getAiLimits(env);
  } catch {
    return {
      enabled,
      authenticated,
      available: false,
      requiresSignIn: !authenticated,
      reason: "not_configured" as const,
      effectiveProvider: resolved.providerId,
      effectiveModel: resolved.model,
      policyAligned: resolved.policyAligned,
      statusLabelAr: "المساعد الذكي غير مهيّأ (إعدادات الحصص غير صالحة) — الوضع اليدوي المنظم يعمل",
      limits: { dailyRequests: 0, minuteRequests: 0 },
    };
  }
  // A27 / NEW-AI-009: Policy provider identity MUST align with effective runtime provider before dispatch.
  const available = enabled && configured && authenticated && resolved.policyAligned;
  const reason = !authenticated
    ? ("sign_in" as const)
    : !enabled
      ? ("disabled" as const)
      : !configured
        ? ("not_configured" as const)
        : !resolved.policyAligned
          ? ("policy_mismatch" as const)
          : undefined;
  const statusLabelAr = available
    ? `المساعد الذكي متاح (${resolved.providerId})`
    : !authenticated
      ? "سجّل الدخول لاستخدام المساعد الذكي — الوضع اليدوي المنظم يعمل"
      : !enabled
        ? "المساعد الذكي غير مفعّل حاليًا — الوضع اليدوي المنظم يعمل"
        : !configured
          ? "المساعد الذكي غير مهيّأ (لا يوجد مزود متصل) — الوضع اليدوي المنظم يعمل"
          : "المساعد الذكي موقوف مؤقتًا لعدم تطابق سياسة البيانات مع المزود الفعلي — الوضع اليدوي المنظم يعمل";
  return {
    enabled,
    authenticated,
    available,
    requiresSignIn: !authenticated,
    reason,
    effectiveProvider: resolved.providerId,
    effectiveModel: resolved.model,
    policyAligned: resolved.policyAligned,
    statusLabelAr,
    limits: { dailyRequests: limits.userDaily, minuteRequests: limits.userMinute },
  };
}

export type AiBatchItemStatus =
  | "queued"
  | "running"
  | "rate_limited"
  | "retrying"
  | "succeeded"
  | "manual_fallback"
  | "failed"
  | "cancelled";

export type AiBatchItemInput<TPayload> = {
  id: string;
  idempotencyKey: string;
  payload: TPayload;
};

export type AiBatchItemState<TResult> = {
  id: string;
  idempotencyKey: string;
  status: AiBatchItemStatus;
  attempts: number;
  deduplicated: boolean;
  provider?: EffectiveAiProviderId;
  result?: TResult;
  manualFallbackReasonAr?: string;
  errorCode?: string;
};

export type AiBatchQueueSummary<TResult> = {
  total: number;
  succeeded: number;
  manualFallback: number;
  failed: number;
  cancelled: number;
  providerCalls: number;
  deduplicatedCount: number;
  rateLimitWaits: number;
  items: AiBatchItemState<TResult>[];
};

function isRetryableBatchError(error: unknown): { retryable: boolean; code: string } {
  if (!error || typeof error !== "object") return { retryable: false, code: "unknown_error" };
  const rec = error as { kind?: unknown; status?: unknown; code?: unknown; message?: unknown };
  const kind = String(rec.kind ?? "");
  const status = Number(rec.status ?? rec.code ?? 0);
  const message = String(rec.message ?? "");
  if (kind === "rate_limited" || status === 429 || /\b429\b|RESOURCE_EXHAUSTED|TOO_MANY_REQUESTS/i.test(message)) {
    return { retryable: true, code: "rate_limited" };
  }
  if (kind === "unavailable" || status === 503 || status === 502 || /\b503\b|temporarily unavailable|offline/i.test(message)) {
    return { retryable: true, code: "service_unavailable" };
  }
  if (kind === "timeout" || /timed?\s*out|abort/i.test(message)) {
    return { retryable: true, code: "timeout" };
  }
  if (kind === "invalid_response" || /invalid.?output/i.test(message)) {
    return { retryable: false, code: "invalid_output" };
  }
  return { retryable: false, code: kind || "failed" };
}

/**
 * Bounded, rate-limited, idempotent AI batch queue (A27).
 * Handles multi-file batches (e.g. 10 files under 5 req/min limit) with per-file progress,
 * zero duplicate calls/billing for repeated idempotency keys, retry/backoff, cancellation,
 * timeout, invalid-output guard, and honest manual fallback on outages.
 */
export async function runAiBatchQueue<TPayload, TResult>(options: {
  items: ReadonlyArray<AiBatchItemInput<TPayload>>;
  execute: (payload: TPayload, ctx: { signal: AbortSignal; attempt: number; idempotencyKey: string }) => Promise<TResult>;
  validateOutput?: (result: TResult) => boolean;
  manualFallbackBuilder?: (payload: TPayload, reasonAr: string) => TResult;
  maxPerMinute?: number;
  maxConcurrency?: number;
  maxRetries?: number;
  perItemTimeoutMs?: number;
  baseBackoffMs?: number;
  windowMs?: number;
  signal?: AbortSignal;
  isOffline?: () => boolean;
  providerId?: EffectiveAiProviderId;
  idempotencyStore?: Map<string, TResult>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onProgress?: (snapshot: { completed: number; total: number; items: AiBatchItemState<TResult>[] }) => void;
}): Promise<AiBatchQueueSummary<TResult>> {
  const maxPerMinute = Math.max(1, options.maxPerMinute ?? getAiLimits().userMinute);
  const maxConcurrency = Math.max(1, Math.min(4, options.maxConcurrency ?? getAiLimits().userConcurrency));
  const maxRetries = Math.max(0, Math.min(4, options.maxRetries ?? 2));
  const perItemTimeoutMs = Math.max(50, options.perItemTimeoutMs ?? 30_000);
  const baseBackoffMs = Math.max(1, options.baseBackoffMs ?? 200);
  const windowMs = Math.max(10, options.windowMs ?? 60_000);
  const now = options.now ?? (() => Date.now());
  const sleep =
    options.sleep ??
    ((ms: number, signal?: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error("aborted"));
          return;
        }
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
      }));

  const cache = options.idempotencyStore ?? new Map<string, TResult>();
  const inFlightByKey = new Map<string, Promise<{ ok: true; value: TResult } | { ok: false; code: string; reasonAr: string }>>();
  const states: AiBatchItemState<TResult>[] = options.items.map(item => ({
    id: item.id,
    idempotencyKey: item.idempotencyKey,
    status: "queued",
    attempts: 0,
    deduplicated: false,
    ...(options.providerId ? { provider: options.providerId } : {}),
  }));

  const dispatchTimestamps: number[] = [];
  let rateLimitWaits = 0;
  let providerCalls = 0;

  const emitProgress = () => {
    if (!options.onProgress) return;
    const completed = states.filter(s =>
      s.status === "succeeded" || s.status === "manual_fallback" || s.status === "failed" || s.status === "cancelled",
    ).length;
    options.onProgress({
      completed,
      total: states.length,
      items: states.map(s => ({ ...s })),
    });
  };

  let rateGateChain = Promise.resolve();
  const acquireRateSlot = (state: AiBatchItemState<TResult>): Promise<void> => {
    const waitTurn = rateGateChain.then(async () => {
      while (true) {
        if (options.signal?.aborted) throw new Error("aborted");
        const t = now();
        while (dispatchTimestamps.length > 0 && t - dispatchTimestamps[0]! >= windowMs) {
          dispatchTimestamps.shift();
        }
        if (dispatchTimestamps.length < maxPerMinute) {
          dispatchTimestamps.push(t);
          return;
        }
        const waitMs = Math.max(1, windowMs - (t - dispatchTimestamps[0]!));
        rateLimitWaits += 1;
        state.status = "rate_limited";
        emitProgress();
        await sleep(waitMs, options.signal);
      }
    });
    rateGateChain = waitTurn.catch(() => undefined);
    return waitTurn;
  };

  const runSingleUniqueKey = async (
    item: AiBatchItemInput<TPayload>,
    state: AiBatchItemState<TResult>,
  ): Promise<{ ok: true; value: TResult } | { ok: false; code: string; reasonAr: string }> => {
    if (options.isOffline?.()) {
      return {
        ok: false,
        code: "offline",
        reasonAr: "الاتصال بالشبكة غير متاح حاليًا؛ تم التبديل إلى المسار اليدوي المنظم مع حفظ تقدمك.",
      };
    }

    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      if (options.signal?.aborted) {
        return { ok: false, code: "cancelled", reasonAr: "تم إلغاء الطلب بناءً على طلبك." };
      }

      try {
        await acquireRateSlot(state);
      } catch {
        return { ok: false, code: "cancelled", reasonAr: "تم إلغاء الطلب أثناء انتظار الحصة." };
      }

      if (options.signal?.aborted) {
        return { ok: false, code: "cancelled", reasonAr: "تم إلغاء الطلب بناءً على طلبك." };
      }

      state.attempts = attempt;
      state.status = attempt === 1 ? "running" : "retrying";
      emitProgress();

      const itemController = new AbortController();
      const onOuterAbort = () => itemController.abort();
      options.signal?.addEventListener("abort", onOuterAbort, { once: true });
      const timeoutTimer = setTimeout(() => itemController.abort(), perItemTimeoutMs);

      try {
        providerCalls += 1;
        const result = await options.execute(item.payload, {
          signal: itemController.signal,
          attempt,
          idempotencyKey: item.idempotencyKey,
        });
        if (options.validateOutput && !options.validateOutput(result)) {
          return {
            ok: false,
            code: "invalid_output",
            reasonAr: "أعاد المزود مخرجات غير صالحة هيكليًا؛ تم حفظ المدخلات للتحرير اليدوي دون استبدال.",
          };
        }
        cache.set(item.idempotencyKey, result);
        return { ok: true, value: result };
      } catch (error) {
        if (options.signal?.aborted) {
          return { ok: false, code: "cancelled", reasonAr: "تم إلغاء المعالجة قبل الاكتمال." };
        }
        const { retryable, code } = isRetryableBatchError(
          itemController.signal.aborted ? { kind: "timeout" } : error,
        );
        if (retryable && attempt <= maxRetries) {
          state.status = code === "rate_limited" ? "rate_limited" : "retrying";
          emitProgress();
          try {
            await sleep(baseBackoffMs * Math.pow(2, attempt - 1), options.signal);
          } catch {
            return { ok: false, code: "cancelled", reasonAr: "تم إلغاء إعادة المحاولة." };
          }
          continue;
        }
        const reasonAr =
          code === "rate_limited"
            ? "تم بلوغ حد الطلبات في الدقيقة (429)؛ يمكنك إكمال العنصر يدويًا أو إعادة المحاولة لاحقًا."
            : code === "invalid_output"
              ? "أعاد المزود مخرجات غير مطابقة للعقد؛ تم التحويل للمسار اليدوي."
              : code === "timeout"
                ? "انتهت مهلة الاستجابة لهذا الملف؛ يمكنك إعادة محاولة هذا العنصر منفردًا أو إكماله يدويًا."
                : "خدمة المساعد غير متاحة مؤقتًا؛ تم حفظ مدخلاتك للمتابعة اليدوية.";
        return { ok: false, code, reasonAr };
      } finally {
        clearTimeout(timeoutTimer);
        options.signal?.removeEventListener("abort", onOuterAbort);
      }
    }

    return { ok: false, code: "failed", reasonAr: "تعذر إكمال المعالجة؛ استخدم المسار اليدوي." };
  };

  let nextIdx = 0;
  const worker = async () => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= options.items.length) return;
      const item = options.items[idx]!;
      const state = states[idx]!;

      if (options.signal?.aborted) {
        state.status = "cancelled";
        state.errorCode = "cancelled";
        emitProgress();
        continue;
      }

      if (cache.has(item.idempotencyKey)) {
        state.status = "succeeded";
        state.deduplicated = true;
        state.result = cache.get(item.idempotencyKey);
        emitProgress();
        continue;
      }

      let shared = inFlightByKey.get(item.idempotencyKey);
      let isDuplicateInFlight = false;
      if (!shared) {
        shared = runSingleUniqueKey(item, state).finally(() => {
          inFlightByKey.delete(item.idempotencyKey);
        });
        inFlightByKey.set(item.idempotencyKey, shared);
      } else {
        isDuplicateInFlight = true;
      }

      const outcome = await shared;
      if (outcome.ok) {
        state.status = "succeeded";
        state.deduplicated = isDuplicateInFlight;
        state.result = outcome.value;
      } else if (outcome.code === "cancelled") {
        state.status = "cancelled";
        state.errorCode = "cancelled";
      } else if (options.manualFallbackBuilder) {
        state.status = "manual_fallback";
        state.errorCode = outcome.code;
        state.manualFallbackReasonAr = outcome.reasonAr;
        state.result = options.manualFallbackBuilder(item.payload, outcome.reasonAr);
      } else {
        state.status = "failed";
        state.errorCode = outcome.code;
        state.manualFallbackReasonAr = outcome.reasonAr;
      }
      emitProgress();
    }
  };

  await Promise.all(Array.from({ length: Math.min(maxConcurrency, Math.max(1, options.items.length)) }, () => worker()));

  return {
    total: states.length,
    succeeded: states.filter(s => s.status === "succeeded").length,
    manualFallback: states.filter(s => s.status === "manual_fallback").length,
    failed: states.filter(s => s.status === "failed").length,
    cancelled: states.filter(s => s.status === "cancelled").length,
    providerCalls,
    deduplicatedCount: states.filter(s => s.deduplicated).length,
    rateLimitWaits,
    items: states,
  };
}

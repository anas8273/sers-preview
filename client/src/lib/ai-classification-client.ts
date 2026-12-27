/**
 * Client-side Grounded AI Classification, Rate-Limited 10-File Batch Queue (A27),
 * Non-Destructive Per-Field AI Diff/Undo (A26), Strict A52 Context Coupling,
 * and Truthful AI Provider Status Badge Helpers (F07).
 *
 * Ready for 1-step wiring into PerformanceEvidence.tsx and ReportCenter.tsx.
 */
import type { EvidenceReviewProposal } from "@/components/EvidenceClassificationReview";

export type ClientAiStatusLike = {
  available?: boolean;
  enabled?: boolean;
  requiresSignIn?: boolean;
  reason?: string;
  effectiveProvider?: string;
  policyAligned?: boolean;
  statusLabelAr?: string;
  limits?: { dailyRequests?: number; minuteRequests?: number };
} | null | undefined;

export type TruthfulAiBadgeModel = {
  available: boolean;
  labelAr: string;
  descriptionAr: string;
  tone: "available" | "manual";
};

/**
 * F07: Truthful AI availability badge for selection screens, editors, and drawers.
 * NEVER outputs "ذكاء مفعّل" or "ذكاء اصطناعي مفعّل تلقائياً" when status is loading,
 * disabled, unconfigured, unauthenticated, or policy-mismatched.
 */
export function resolveTruthfulAiBadge(status: ClientAiStatusLike): TruthfulAiBadgeModel {
  if (status?.available === true && status.policyAligned !== false) {
    return {
      available: true,
      labelAr: status.statusLabelAr || `المساعد الذكي متاح (${status.effectiveProvider || "مزود معتمد"})`,
      descriptionAr: "الاقتراحات الذكية متاحة للمراجعة البشرية قبل الاعتماد، والمسار اليدوي يعمل دائمًا.",
      tone: "available",
    };
  }
  if (status?.requiresSignIn) {
    return {
      available: false,
      labelAr: "الوضع اليدوي والتصنيف المحلي المنظم (سجّل الدخول للمساعد الذكي)",
      descriptionAr: "يمكنك بناء شواهدك وتصنيفها يدويًا أو محليًا، وسجّل الدخول لتفعيل الاقتراحات الاختيارية.",
      tone: "manual",
    };
  }
  if (status?.reason === "policy_mismatch" || status?.policyAligned === false) {
    return {
      available: false,
      labelAr: "المساعد الذكي موقوف لعدم تطابق سياسة البيانات — الوضع اليدوي يعمل",
      descriptionAr: "لا يُرسل أي نص لمزود خارجي قبل تطابق سياسة البيانات؛ التصنيف المحلي والعمل اليدوي متاحان.",
      tone: "manual",
    };
  }
  return {
    available: false,
    labelAr: status?.statusLabelAr || "المساعد الذكي غير متاح حاليًا — الوضع اليدوي والتصنيف المحلي يعملان",
    descriptionAr: "يستخلص النظام محتوى الملفات محليًا (PDF / Word / عروض / نصوص) ويعرض اقتراحًا بمقتطف داعم دون فقدان مسودتك.",
    tone: "manual",
  };
}

/**
 * A24 / F07: Builds a full-content classification payload (up to 16MB file base64, NO 2000-char cap!)
 * for `trpc.ai.classifyEvidenceContent` across PDF, DOCX, PPTX, XLSX, TXT/MD/CSV, and images.
 */
export async function buildContentClassificationPayload(params: {
  file: File;
  assetId?: number;
  assetRevision?: string;
  role: string;
  modelVersion?: string;
  schoolId?: number | null;
  workRevision?: number;
  ocrAllowed?: boolean;
  ocrText?: string;
  criteriaList: Array<{
    id: string;
    title: string;
    subEvidences: Array<{ id: string; title: string }>;
  }>;
}): Promise<{
  idempotencyKey: string;
  assetId: number;
  assetRevision: string;
  fileName: string;
  mimeType: string;
  fileBase64: string;
  extractedText?: string;
  ocrAllowed: boolean;
  ocrText?: string;
  role: string;
  modelVersion: string;
  schoolId: number | null;
  workRevision: number;
  criteriaList: Array<{
    id: string;
    title: string;
    subEvidences: Array<{ id: string; title: string }>;
  }>;
}> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("تعذر قراءة الملف")));
    reader.onerror = () => reject(new Error("تعذر قراءة الملف"));
    reader.readAsDataURL(params.file);
  });
  const base64 = dataUrl.replace(/^data:[^;]+;base64,/, "");
  let extractedText: string | undefined;
  if (params.file.type.startsWith("text/") || /\.(txt|md|csv)$/i.test(params.file.name)) {
    try {
      extractedText = (await params.file.text()).trim().slice(0, 100_000);
    } catch {
      extractedText = undefined;
    }
  }
  const idempotencyKey = `${params.role}:${params.schoolId ?? "personal"}:${params.file.name}:${params.file.size}:${params.file.lastModified}`;
  return {
    idempotencyKey,
    assetId: params.assetId ?? 1,
    assetRevision: params.assetRevision ?? `rev-${params.file.lastModified || Date.now()}`,
    fileName: params.file.name,
    mimeType: params.file.type || "application/octet-stream",
    fileBase64: base64,
    ...(extractedText ? { extractedText } : {}),
    ocrAllowed: Boolean(params.ocrAllowed),
    ...(params.ocrText ? { ocrText: params.ocrText } : {}),
    role: params.role || "teacher",
    modelVersion: params.modelVersion || "moe-ed2",
    schoolId: params.schoolId ?? null,
    workRevision: params.workRevision ?? 1,
    criteriaList: params.criteriaList,
  };
}

export type ContentClassificationServerReply = {
  success: boolean;
  status: "proposed" | "needs_clarification" | "abstained";
  abstained: boolean;
  extractedCharCount?: number;
  provenance?: {
    page: number | null;
    cell?: { row: number; col: number } | null;
    excerpt: string | null;
    signalUsed: "native_text" | "table_cells" | "ocr_text" | "filename_only_limited";
  };
  confidenceCategory?: "high" | "medium" | "low" | "abstained";
  confidenceScore?: number;
  confidenceExplanationAr?: string;
  alternatives?: Array<{ criterionId: string; titleAr: string; score: number }>;
  limitedSignalDisclosed?: boolean;
  limitedSignalNoticeAr?: string | null;
  abstentionReasonAr?: string | null;
  clarificationQuestionAr?: string | null;
  proposedEvidenceRole?: "execution_proof" | "supporting_material" | "impact_measurement" | null;
  injectionAttemptDetected?: boolean;
  classification: {
    standardId: string;
    subEvidenceId: string;
    confidence: number;
    reasoning: string;
    excerpt?: string | null;
    page?: number | null;
  } | null;
};

/** Maps `ai.classifyEvidenceContent` reply into rich `EvidenceReviewProposal` UI state. */
export function mapContentReplyToReviewProposal(
  id: string,
  fileName: string,
  persisted: boolean,
  reply: ContentClassificationServerReply,
): EvidenceReviewProposal {
  const isProposed = reply.status === "proposed" && Boolean(reply.classification);
  return {
    id,
    fileName,
    persisted,
    analyzing: false,
    status: isProposed ? "proposed" : "unclassified",
    criterionId: reply.classification?.standardId,
    subEvidenceId: reply.classification?.subEvidenceId,
    confidence: reply.classification?.confidence ?? reply.confidenceScore ?? 0,
    reason:
      reply.status === "abstained"
        ? reply.abstentionReasonAr || reply.limitedSignalNoticeAr || "امتنع النظام عن التخمين لغياب نص واضح؛ اختر المعيار يدويًا."
        : reply.status === "needs_clarification"
          ? reply.clarificationQuestionAr || "يرتبط الملف بأكثر من معيار؛ اختر المعيار الأنسب قبل الاعتماد."
          : reply.confidenceExplanationAr || reply.classification?.reasoning || "اقتراح مستند إلى المحتوى الفعلي؛ راجع المقتطف قبل الاعتماد.",
    description: reply.classification?.reasoning,
    signalType: reply.provenance?.signalUsed,
    excerpt: reply.provenance?.excerpt ?? reply.classification?.excerpt ?? null,
    page: reply.provenance?.page ?? reply.classification?.page ?? null,
    cell: reply.provenance?.cell ?? null,
    confidenceExplanationAr: reply.confidenceExplanationAr,
    alternatives: reply.alternatives ?? [],
    limitedSignalDisclosed: Boolean(reply.limitedSignalDisclosed),
    limitedSignalNoticeAr: reply.limitedSignalNoticeAr ?? null,
    abstentionReasonAr: reply.abstentionReasonAr ?? null,
    clarificationQuestionAr: reply.clarificationQuestionAr ?? null,
    proposedEvidenceRole: reply.proposedEvidenceRole ?? null,
    injectionAttemptDetected: Boolean(reply.injectionAttemptDetected),
    batchStatus: "succeeded",
  };
}

export type ClientBatchItemStatus =
  | "queued"
  | "running"
  | "rate_limited"
  | "retrying"
  | "succeeded"
  | "manual_fallback"
  | "failed"
  | "cancelled";

export type ClientBatchItemState<TResult> = {
  id: string;
  idempotencyKey: string;
  fileName: string;
  status: ClientBatchItemStatus;
  attempts: number;
  deduplicated: boolean;
  result?: TResult;
  errorMessageAr?: string;
};

/**
 * A27: Client-side rate-limited, idempotent, cancellable 10-file classification batch queue.
 * Respects per-minute rate limit, deduplicates identical files, retries transient 429/503/timeout,
 * and allows isolated retry of failed items without re-processing succeeded files.
 */
export async function runClientClassificationBatch<TPayload, TResult>(options: {
  items: ReadonlyArray<{ id: string; idempotencyKey: string; fileName: string; payload: TPayload }>;
  execute: (payload: TPayload, signal: AbortSignal) => Promise<TResult>;
  maxPerMinute?: number;
  maxConcurrency?: number;
  maxRetries?: number;
  windowMs?: number;
  baseBackoffMs?: number;
  signal?: AbortSignal;
  idempotencyCache?: Map<string, TResult>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onUpdate?: (items: ClientBatchItemState<TResult>[]) => void;
}): Promise<{
  items: ClientBatchItemState<TResult>[];
  succeeded: number;
  failed: number;
  cancelled: number;
  deduplicatedCount: number;
  providerCalls: number;
  rateLimitWaits: number;
}> {
  const maxPerMinute = Math.max(1, options.maxPerMinute ?? 5);
  const maxConcurrency = Math.max(1, Math.min(3, options.maxConcurrency ?? 2));
  const maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 2));
  const windowMs = Math.max(10, options.windowMs ?? 60_000);
  const baseBackoffMs = Math.max(1, options.baseBackoffMs ?? 250);
  const now = options.now ?? (() => Date.now());
  const sleep =
    options.sleep ??
    ((ms: number, sig?: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        if (sig?.aborted) {
          reject(new Error("aborted"));
          return;
        }
        const timer = setTimeout(() => {
          sig?.removeEventListener("abort", onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        };
        sig?.addEventListener("abort", onAbort, { once: true });
      }));

  const cache = options.idempotencyCache ?? new Map<string, TResult>();
  const inFlight = new Map<string, Promise<{ ok: true; data: TResult } | { ok: false; cancelled?: boolean; messageAr: string }>>();
  const states: ClientBatchItemState<TResult>[] = options.items.map(item => ({
    id: item.id,
    idempotencyKey: item.idempotencyKey,
    fileName: item.fileName,
    status: "queued",
    attempts: 0,
    deduplicated: false,
  }));

  const timestamps: number[] = [];
  let providerCalls = 0;
  let rateLimitWaits = 0;
  let rateChain = Promise.resolve();

  const emit = () => {
    options.onUpdate?.(states.map(s => ({ ...s })));
  };

  const acquireSlot = (state: ClientBatchItemState<TResult>) => {
    const turn = rateChain.then(async () => {
      while (true) {
        if (options.signal?.aborted) throw new Error("aborted");
        const t = now();
        while (timestamps.length > 0 && t - timestamps[0]! >= windowMs) {
          timestamps.shift();
        }
        if (timestamps.length < maxPerMinute) {
          timestamps.push(t);
          return;
        }
        const waitMs = Math.max(1, windowMs - (t - timestamps[0]!));
        rateLimitWaits += 1;
        state.status = "rate_limited";
        emit();
        await sleep(waitMs, options.signal);
      }
    });
    rateChain = turn.catch(() => undefined);
    return turn;
  };

  const runUnique = async (
    item: { id: string; idempotencyKey: string; fileName: string; payload: TPayload },
    state: ClientBatchItemState<TResult>,
  ): Promise<{ ok: true; data: TResult } | { ok: false; cancelled?: boolean; messageAr: string }> => {
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      if (options.signal?.aborted) return { ok: false, cancelled: true, messageAr: "تم إلغاء الطلب." };
      try {
        await acquireSlot(state);
      } catch {
        return { ok: false, cancelled: true, messageAr: "تم إلغاء الطلب أثناء انتظار الحصة." };
      }
      if (options.signal?.aborted) return { ok: false, cancelled: true, messageAr: "تم إلغاء الطلب." };

      state.attempts = attempt;
      state.status = attempt === 1 ? "running" : "retrying";
      emit();

      try {
        providerCalls += 1;
        const data = await options.execute(item.payload, options.signal ?? new AbortController().signal);
        cache.set(item.idempotencyKey, data);
        return { ok: true, data };
      } catch (err) {
        if (options.signal?.aborted) return { ok: false, cancelled: true, messageAr: "تم إلغاء الطلب." };
        const msg = err instanceof Error ? err.message : String(err ?? "");
        const retryable = /\b429\b|\b503\b|TOO_MANY_REQUESTS|RESOURCE_EXHAUSTED|SERVICE_UNAVAILABLE|timeout|network/i.test(msg);
        if (retryable && attempt <= maxRetries) {
          state.status = /\b429\b|TOO_MANY_REQUESTS/i.test(msg) ? "rate_limited" : "retrying";
          emit();
          try {
            await sleep(baseBackoffMs * Math.pow(2, attempt - 1), options.signal);
          } catch {
            return { ok: false, cancelled: true, messageAr: "تم إلغاء إعادة المحاولة." };
          }
          continue;
        }
        return {
          ok: false,
          messageAr: /\b429\b|TOO_MANY_REQUESTS/i.test(msg)
            ? "بلغت حد الطلبات مؤقتًا؛ يمكنك إعادة محاولة هذا الملف وحده أو تصنيفه يدويًا."
            : "تعذر التصنيف الآلي لهذا الملف؛ الملف محفوظ ويمكنك إعادة محاولته أو تصنيفه يدويًا.",
        };
      }
    }
    return { ok: false, messageAr: "تعذر إكمال المعالجة؛ صنّف الملف يدويًا." };
  };

  let cursor = 0;
  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= options.items.length) return;
      const item = options.items[idx]!;
      const state = states[idx]!;

      if (options.signal?.aborted) {
        state.status = "cancelled";
        emit();
        continue;
      }
      if (cache.has(item.idempotencyKey)) {
        state.status = "succeeded";
        state.deduplicated = true;
        state.result = cache.get(item.idempotencyKey);
        emit();
        continue;
      }

      let shared = inFlight.get(item.idempotencyKey);
      let isDup = false;
      if (!shared) {
        shared = runUnique(item, state).finally(() => inFlight.delete(item.idempotencyKey));
        inFlight.set(item.idempotencyKey, shared);
      } else {
        isDup = true;
      }

      const outcome = await shared;
      if (outcome.ok) {
        state.status = "succeeded";
        state.deduplicated = isDup;
        state.result = outcome.data;
      } else if (outcome.cancelled) {
        state.status = "cancelled";
        state.errorMessageAr = outcome.messageAr;
      } else {
        state.status = "failed";
        state.errorMessageAr = outcome.messageAr;
      }
      emit();
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(maxConcurrency, Math.max(1, options.items.length)) }, () => worker()),
  );

  return {
    items: states,
    succeeded: states.filter(s => s.status === "succeeded").length,
    failed: states.filter(s => s.status === "failed").length,
    cancelled: states.filter(s => s.status === "cancelled").length,
    deduplicatedCount: states.filter(s => s.deduplicated).length,
    providerCalls,
    rateLimitWaits,
  };
}

/**
 * A52 / NEW-AI-002: Strictly couples selected evidence to the actively selected sub-evidence.
 * If `selectedSubEvidenceId` is active, NEVER returns an evidence item belonging to a different sub-evidence!
 */
export function resolveStrictlyCoupledEvidence<
  TEv extends { id: string; subEvidenceId: string },
>(params: {
  selectedSubEvidenceId: string | null | undefined;
  selectedEvidenceId: string | null | undefined;
  evidences: readonly TEv[];
}): TEv | null {
  const subId = params.selectedSubEvidenceId?.trim() || null;
  if (params.selectedEvidenceId) {
    const exact = params.evidences.find(e => e.id === params.selectedEvidenceId) ?? null;
    if (exact && (!subId || exact.subEvidenceId === subId)) {
      return exact;
    }
  }
  if (subId) {
    return params.evidences.find(e => e.subEvidenceId === subId) ?? null;
  }
  return null;
}

/**
 * A26: Non-destructive per-field AI diff / accept / reject / undo state helpers.
 * Guarantees AI NEVER silently overwrites user-edited fields.
 */
export type FieldDiffProposal = {
  fieldId: string;
  label: string;
  previousValue: string;
  proposedValue: string;
  status: "pending" | "accepted" | "rejected";
};

export function createFieldDiffProposals(
  fields: ReadonlyArray<{ id: string; label: string }>,
  currentValues: Readonly<Record<string, string>>,
  proposedValues: Readonly<Record<string, string>>,
): Record<string, FieldDiffProposal> {
  const out: Record<string, FieldDiffProposal> = {};
  for (const field of fields) {
    const rawProposed = proposedValues[field.id];
    if (typeof rawProposed !== "string" || !rawProposed.trim()) continue;
    const prev = currentValues[field.id] ?? "";
    const next = rawProposed.trim();
    if (prev.trim() === next) continue;
    out[field.id] = {
      fieldId: field.id,
      label: field.label,
      previousValue: prev,
      proposedValue: next,
      status: "pending",
    };
  }
  return out;
}

export function acceptFieldDiffProposal(
  proposals: Readonly<Record<string, FieldDiffProposal>>,
  currentValues: Readonly<Record<string, string>>,
  fieldId: string,
): { proposals: Record<string, FieldDiffProposal>; values: Record<string, string> } {
  const target = proposals[fieldId];
  if (!target) return { proposals: { ...proposals }, values: { ...currentValues } };
  return {
    proposals: { ...proposals, [fieldId]: { ...target, status: "accepted" } },
    values: { ...currentValues, [fieldId]: target.proposedValue },
  };
}

export function rejectFieldDiffProposal(
  proposals: Readonly<Record<string, FieldDiffProposal>>,
  fieldId: string,
): Record<string, FieldDiffProposal> {
  const target = proposals[fieldId];
  if (!target) return { ...proposals };
  return { ...proposals, [fieldId]: { ...target, status: "rejected" } };
}

export function undoFieldDiffProposal(
  proposals: Readonly<Record<string, FieldDiffProposal>>,
  currentValues: Readonly<Record<string, string>>,
  fieldId: string,
): { proposals: Record<string, FieldDiffProposal>; values: Record<string, string> } {
  const target = proposals[fieldId];
  if (!target) return { proposals: { ...proposals }, values: { ...currentValues } };
  return {
    proposals: { ...proposals, [fieldId]: { ...target, status: "pending" } },
    values: { ...currentValues, [fieldId]: target.previousValue },
  };
}

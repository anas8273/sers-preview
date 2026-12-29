/**
 * SERS v8.3-S18 — National Scale Vector Index & Distributed Cache Adapters.
 *
 * Provides dual-mode adapters that scale horizontally across multi-replica Saudi
 * KSA deployments when external Qdrant & Redis clusters are configured, while
 * degrading cleanly to deterministic, bounded, zero-OOM local adapters in offline
 * dev/CI/single-node environments:
 *
 * 1. `VectorIndexAdapter`:
 *    - `QdrantVectorIndexAdapter`: fetch-based Qdrant REST v1 client with bounded
 *      5,000ms AbortController timeouts and mandatory `must` tenant + non-archived
 *      filters (making cross-school leakage architecturally impossible).
 *    - `HybridFallbackVectorIndexAdapter`: deterministic cosine similarity +
 *      normalized Arabic BM25 (`أ/إ/آ/ٱ -> ا`, `ة -> ه`, `ى -> ي`, diacritics
 *      stripped) fused via Reciprocal Rank Fusion (`RRF`, `k = 60`), strictly
 *      enforcing school tenant isolation and non-destructive historical exclusion.
 *
 * 2. `DistributedCacheAdapter`:
 *    - `RedisCacheAdapter`: Upstash/REST-compatible Redis client with bounded
 *      timeouts and atomic fixed/sliding rate-limit window counters.
 *    - `MemoryLruCacheAdapter`: strictly bounded `maxEntries` (default `5_000`)
 *      LRU + TTL cache & sliding-window rate limiter with ZERO unbounded Map growth.
 *
 * Strict TypeScript — ZERO `any`.
 */

import type {
  CacheBackendKind,
  NationalScaleAdapterStatusDto,
  VectorBackendKind,
  VectorDocumentRecord,
  VectorSearchHit,
  VectorSearchQuery,
} from "@shared/v8-s18-national-scale-contracts";

// ─── Constants ───────────────────────────────────────────────────────────────

export const DEFAULT_QDRANT_COLLECTION = "sers_knowledge_v8" as const;
export const DEFAULT_QDRANT_TIMEOUT_MS = 5_000 as const;
export const DEFAULT_REDIS_TIMEOUT_MS = 3_000 as const;
export const DEFAULT_MEMORY_LRU_MAX_ENTRIES = 5_000 as const;
export const DEFAULT_FALLBACK_MAX_DOCUMENTS = 50_000 as const;
export const DEFAULT_EMBEDDING_DIMS = 64 as const;
export const RRF_K_CONSTANT = 60 as const;

// ─── Arabic Normalization & Deterministic Embeddings ─────────────────────────

const DIGIT_NORMALIZE_MAP: Readonly<Record<string, string>> = Object.freeze({
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
});

const ARABIC_DIACRITICS_AND_TATWEEL_RE =
  /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7-\u06E8\u06EA-\u06ED]/g;

/**
 * Normalizes Arabic & mixed Latin/numeric text for deterministic BM25 & hashing:
 * - Converts Arabic-Indic & Persian digits to Western digits
 * - Strips Arabic diacritics (tashkeel) and tatweel
 * - Normalizes Alef variants (`أ/إ/آ/ٱ` -> `ا`), Ta Marbuta (`ة` -> `ه`), Alef Maksura (`ى` -> `ي`)
 */
export function normalizeArabicForHybridSearch(input: string): string {
  return input
    .replace(/[٠-٩۰-۹]/g, ch => DIGIT_NORMALIZE_MAP[ch] ?? ch)
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS_AND_TATWEEL_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^a-zA-Z0-9\u0600-\u06FF\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function tokenizeArabicHybrid(input: string): string[] {
  const normalized = normalizeArabicForHybridSearch(input);
  if (!normalized) return [];
  return normalized.split(" ").filter(token => token.length > 0);
}

function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Builds a deterministic, unit-normalized feature-hash vector for Arabic/Latin text.
 * Uses both normalized tokens and character trigrams so morphologically related
 * Saudi Arabic educational terms map to nearby regions in vector space.
 */
export function buildDeterministicArabicEmbedding(
  text: string,
  dims: number = DEFAULT_EMBEDDING_DIMS,
): number[] {
  if (!Number.isSafeInteger(dims) || dims < 8) {
    throw new Error("buildDeterministicArabicEmbedding: dims must be an integer >= 8");
  }

  const vec = new Float64Array(dims);
  const tokens = tokenizeArabicHybrid(text);

  if (tokens.length === 0) {
    vec[0] = 1;
    return Array.from(vec);
  }

  for (const token of tokens) {
    const bucket = fnv1a32(`tok:${token}`, 0x811c9dc5) % dims;
    const sign = (fnv1a32(`sgn:${token}`, 0x9e3779b9) & 1) === 0 ? 1 : -1;
    vec[bucket] += sign * 2.0;

    if (token.length >= 3) {
      for (let i = 0; i <= token.length - 3; i += 1) {
        const tri = token.slice(i, i + 3);
        const triBucket = fnv1a32(`tri:${tri}`, 0x811c9dc5) % dims;
        const triSign = (fnv1a32(`tsg:${tri}`, 0x9e3779b9) & 1) === 0 ? 1 : -1;
        vec[triBucket] += triSign * 0.75;
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < dims; i += 1) {
    normSq += vec[i] * vec[i];
  }

  if (normSq <= 1e-12) {
    vec[0] = 1;
    return Array.from(vec);
  }

  const invNorm = 1 / Math.sqrt(normSq);
  const out = new Array<number>(dims);
  for (let i = 0; i < dims; i += 1) {
    out[i] = Math.round(vec[i] * invNorm * 1_000_000) / 1_000_000;
  }
  return out;
}

export function cosineSimilarity(
  a: readonly number[],
  b: readonly number[],
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-12) return 0;
  return dot / denom;
}

function roundScore(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

// ─── Vector Index Adapter Interface ──────────────────────────────────────────

export interface VectorIndexStats {
  readonly backendKind: VectorBackendKind;
  readonly documentCount: number;
  readonly collectionName: string;
  readonly healthy: boolean;
}

export interface VectorIndexAdapter {
  readonly backendKind: VectorBackendKind;
  upsertBatch(docs: readonly VectorDocumentRecord[]): Promise<{ upserted: number }>;
  deleteById(id: string): Promise<{ deleted: boolean }>;
  queryHybrid(query: VectorSearchQuery): Promise<VectorSearchHit[]>;
  healthCheck(): Promise<boolean>;
  stats(): Promise<VectorIndexStats>;
}

// ─── Qdrant REST v1 Vector Index Adapter ─────────────────────────────────────

export interface QdrantVectorIndexAdapterOptions {
  readonly url: string;
  readonly apiKey?: string;
  readonly collectionName?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

interface QdrantMustCondition {
  readonly key: string;
  readonly match:
    | { readonly value: number | boolean | string }
    | { readonly any: readonly number[] };
}

interface QdrantSearchResultItem {
  readonly id: string | number;
  readonly score: number;
  readonly payload?: Readonly<Record<string, unknown>>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseQdrantSearchItems(raw: unknown): QdrantSearchResultItem[] {
  if (!isPlainRecord(raw) || !Array.isArray(raw.result)) {
    return [];
  }
  const items: QdrantSearchResultItem[] = [];
  for (const entry of raw.result) {
    if (!isPlainRecord(entry)) continue;
    const id = entry.id;
    const score = entry.score;
    if (
      (typeof id === "string" || typeof id === "number") &&
      typeof score === "number" &&
      Number.isFinite(score)
    ) {
      const payload = isPlainRecord(entry.payload) ? entry.payload : undefined;
      items.push({ id, score, payload });
    }
  }
  return items;
}

function parseQdrantPointsCount(raw: unknown): number {
  if (!isPlainRecord(raw) || !isPlainRecord(raw.result)) {
    return 0;
  }
  const count = raw.result.points_count;
  return typeof count === "number" && Number.isFinite(count) && count >= 0
    ? Math.floor(count)
    : 0;
}

function computeBm25ForDocs(
  queryTokens: readonly string[],
  docs: readonly { readonly id: string; readonly tokens: readonly string[] }[],
): Map<string, number> {
  const scores = new Map<string, number>();
  if (queryTokens.length === 0 || docs.length === 0) {
    for (const d of docs) scores.set(d.id, 0);
    return scores;
  }

  const uniqueQueryTerms = Array.from(new Set(queryTokens));
  const totalDocs = docs.length;
  let totalLen = 0;

  const docTermFreqs = new Map<string, Map<string, number>>();
  const docLengths = new Map<string, number>();
  const docFreq = new Map<string, number>();

  for (const doc of docs) {
    totalLen += doc.tokens.length;
    docLengths.set(doc.id, doc.tokens.length);

    const tfMap = new Map<string, number>();
    for (const tok of doc.tokens) {
      tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
    }
    docTermFreqs.set(doc.id, tfMap);

    for (const term of uniqueQueryTerms) {
      if (tfMap.has(term)) {
        docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
      }
    }
  }

  const avgDocLen = totalLen > 0 ? totalLen / totalDocs : 1;
  const k1 = 1.5;
  const b = 0.75;

  for (const doc of docs) {
    const tfMap = docTermFreqs.get(doc.id);
    const docLen = docLengths.get(doc.id) ?? 0;
    let score = 0;
    if (tfMap && docLen > 0) {
      for (const term of uniqueQueryTerms) {
        const tf = tfMap.get(term) ?? 0;
        if (tf === 0) continue;
        const df = docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
        const numerator = tf * (k1 + 1);
        const denominator = tf + k1 * (1 - b + b * (docLen / avgDocLen));
        score += idf * (numerator / denominator);
      }
    }
    scores.set(doc.id, roundScore(score));
  }

  return scores;
}

export class QdrantVectorIndexAdapter implements VectorIndexAdapter {
  readonly backendKind: VectorBackendKind = "qdrant";
  readonly collectionName: string;
  readonly timeoutMs: number;

  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: QdrantVectorIndexAdapterOptions) {
    const normalizedUrl = options.url.trim().replace(/\/+$/, "");
    if (!normalizedUrl) {
      throw new Error("QdrantVectorIndexAdapter: url is required");
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_QDRANT_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100) {
      throw new Error("QdrantVectorIndexAdapter: timeoutMs must be an integer >= 100");
    }

    this.baseUrl = normalizedUrl;
    this.apiKey = options.apiKey?.trim() || undefined;
    this.collectionName = options.collectionName?.trim() || DEFAULT_QDRANT_COLLECTION;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private buildHeaders(includeJsonContentType: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (includeJsonContentType) {
      headers["Content-Type"] = "application/json";
    }
    if (this.apiKey) {
      headers["api-key"] = this.apiKey;
    }
    return headers;
  }

  private async requestJson(
    path: string,
    method: "GET" | "POST" | "PUT",
    body?: unknown,
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Qdrant request timed out after ${this.timeoutMs}ms`));
    }, this.timeoutMs);
    timer.unref?.();

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: this.buildHeaders(body !== undefined),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      let data: unknown = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      return { ok: response.ok, status: response.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Builds the mandatory Qdrant `must` filter enforcing strict school isolation
   * and non-destructive historical-cycle exclusion.
   */
  buildMandatoryMustFilter(query: VectorSearchQuery): { must: QdrantMustCondition[] } {
    const must: QdrantMustCondition[] = [];

    if (query.includeGlobal === true && query.organizationId !== 0) {
      must.push({
        key: "organizationId",
        match: { any: [query.organizationId, 0] },
      });
    } else {
      must.push({
        key: "organizationId",
        match: { value: query.organizationId },
      });
    }

    if (query.includeArchived !== true) {
      must.push({
        key: "isArchived",
        match: { value: false },
      });
    }

    return { must };
  }

  async upsertBatch(
    docs: readonly VectorDocumentRecord[],
  ): Promise<{ upserted: number }> {
    if (docs.length === 0) {
      return { upserted: 0 };
    }

    const points = docs.map(doc => ({
      id: doc.id,
      vector: doc.embedding,
      payload: {
        ...(doc.metadata ?? {}),
        organizationId: doc.organizationId,
        isArchived: doc.isArchived,
        editionYear: doc.editionYear,
        titleAr: doc.titleAr,
        contentAr: doc.contentAr,
      },
    }));

    const res = await this.requestJson(
      `/collections/${encodeURIComponent(this.collectionName)}/points?wait=true`,
      "PUT",
      { points },
    );

    if (!res.ok) {
      throw new Error(`Qdrant upsertBatch failed with HTTP ${res.status}`);
    }

    return { upserted: docs.length };
  }

  async deleteById(id: string): Promise<{ deleted: boolean }> {
    const res = await this.requestJson(
      `/collections/${encodeURIComponent(this.collectionName)}/points/delete?wait=true`,
      "POST",
      { points: [id] },
    );

    if (!res.ok) {
      throw new Error(`Qdrant deleteById failed with HTTP ${res.status}`);
    }

    return { deleted: true };
  }

  async queryHybrid(query: VectorSearchQuery): Promise<VectorSearchHit[]> {
    const limit = Math.max(1, Math.min(100, Math.floor(query.topK)));
    const filter = this.buildMandatoryMustFilter(query);

    const res = await this.requestJson(
      `/collections/${encodeURIComponent(this.collectionName)}/points/search`,
      "POST",
      {
        vector: query.queryEmbedding,
        limit,
        with_payload: true,
        filter,
      },
    );

    if (!res.ok) {
      throw new Error(`Qdrant queryHybrid failed with HTTP ${res.status}`);
    }

    const rawItems = parseQdrantSearchItems(res.data);

    // Defense-in-depth: re-verify tenant & archival invariants on returned payload
    const verifiedItems: Array<{
      id: string;
      organizationId: number;
      titleAr: string;
      contentAr: string;
      vectorScore: number;
    }> = [];

    for (const item of rawItems) {
      const payloadOrg = item.payload?.organizationId;
      const orgId =
        typeof payloadOrg === "number" && Number.isFinite(payloadOrg)
          ? payloadOrg
          : -1;
      const isArchived = item.payload?.isArchived === true;

      const tenantAllowed =
        orgId === query.organizationId ||
        (query.includeGlobal === true && orgId === 0);
      const archiveAllowed = query.includeArchived === true || !isArchived;

      if (!tenantAllowed || !archiveAllowed) {
        continue;
      }

      verifiedItems.push({
        id: String(item.id),
        organizationId: orgId,
        titleAr:
          typeof item.payload?.titleAr === "string" ? item.payload.titleAr : "",
        contentAr:
          typeof item.payload?.contentAr === "string" ? item.payload.contentAr : "",
        vectorScore: roundScore(item.score),
      });
    }

    if (verifiedItems.length === 0) {
      return [];
    }

    const queryTokens = tokenizeArabicHybrid(query.queryTextAr);
    const bm25Map = computeBm25ForDocs(
      queryTokens,
      verifiedItems.map(item => ({
        id: item.id,
        tokens: tokenizeArabicHybrid(`${item.titleAr} ${item.contentAr}`),
      })),
    );

    const vecRankOrder = [...verifiedItems].sort(
      (a, b) => b.vectorScore - a.vectorScore || a.id.localeCompare(b.id),
    );
    const bm25RankOrder = [...verifiedItems].sort((a, b) => {
      const ba = bm25Map.get(a.id) ?? 0;
      const bb = bm25Map.get(b.id) ?? 0;
      return bb - ba || b.vectorScore - a.vectorScore || a.id.localeCompare(b.id);
    });

    const vecRank = new Map<string, number>();
    vecRankOrder.forEach((item, idx) => vecRank.set(item.id, idx + 1));

    const bm25Rank = new Map<string, number>();
    bm25RankOrder.forEach((item, idx) => bm25Rank.set(item.id, idx + 1));

    const hits: VectorSearchHit[] = verifiedItems.map(item => {
      const bm25Score = bm25Map.get(item.id) ?? 0;
      const vr = vecRank.get(item.id) ?? verifiedItems.length;
      const br = bm25Rank.get(item.id) ?? verifiedItems.length;
      const rrf =
        1 / (RRF_K_CONSTANT + vr) +
        (bm25Score > 0 ? 1 / (RRF_K_CONSTANT + br) : 0);

      return {
        id: item.id,
        organizationId: item.organizationId,
        titleAr: item.titleAr,
        score: roundScore(rrf),
        vectorScore: item.vectorScore,
        bm25Score,
      };
    });

    hits.sort(
      (a, b) =>
        b.score - a.score ||
        b.bm25Score - a.bm25Score ||
        b.vectorScore - a.vectorScore ||
        a.id.localeCompare(b.id),
    );

    return hits.slice(0, limit);
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await this.requestJson("/healthz", "GET");
      return res.ok;
    } catch {
      return false;
    }
  }

  async stats(): Promise<VectorIndexStats> {
    try {
      const res = await this.requestJson(
        `/collections/${encodeURIComponent(this.collectionName)}`,
        "GET",
      );
      if (!res.ok) {
        return {
          backendKind: this.backendKind,
          documentCount: 0,
          collectionName: this.collectionName,
          healthy: false,
        };
      }
      return {
        backendKind: this.backendKind,
        documentCount: parseQdrantPointsCount(res.data),
        collectionName: this.collectionName,
        healthy: true,
      };
    } catch {
      return {
        backendKind: this.backendKind,
        documentCount: 0,
        collectionName: this.collectionName,
        healthy: false,
      };
    }
  }
}

// ─── Hybrid Fallback Vector Index Adapter (Cosine + Arabic BM25 + RRF k=60) ─

interface StoredFallbackDocument {
  readonly record: VectorDocumentRecord;
  readonly tokens: readonly string[];
}

export interface HybridFallbackVectorOptions {
  readonly maxDocuments?: number;
  readonly collectionName?: string;
}

export class HybridFallbackVectorIndexAdapter implements VectorIndexAdapter {
  readonly backendKind: VectorBackendKind = "mysql_hybrid_fallback";
  readonly maxDocuments: number;
  readonly collectionName: string;

  private readonly docs = new Map<string, StoredFallbackDocument>();

  constructor(options: HybridFallbackVectorOptions = {}) {
    const maxDocuments = options.maxDocuments ?? DEFAULT_FALLBACK_MAX_DOCUMENTS;
    if (!Number.isSafeInteger(maxDocuments) || maxDocuments < 1) {
      throw new Error(
        "HybridFallbackVectorIndexAdapter: maxDocuments must be a positive integer",
      );
    }
    this.maxDocuments = maxDocuments;
    this.collectionName =
      options.collectionName?.trim() || `${DEFAULT_QDRANT_COLLECTION}_fallback`;
  }

  async upsertBatch(
    docs: readonly VectorDocumentRecord[],
  ): Promise<{ upserted: number }> {
    for (const doc of docs) {
      if (this.docs.has(doc.id)) {
        this.docs.delete(doc.id);
      } else if (this.docs.size >= this.maxDocuments) {
        const oldestKey = this.docs.keys().next().value;
        if (oldestKey !== undefined) {
          this.docs.delete(oldestKey);
        }
      }

      const clonedRecord: VectorDocumentRecord = {
        ...doc,
        embedding: [...doc.embedding],
        metadata: doc.metadata ? { ...doc.metadata } : undefined,
      };
      const tokens = tokenizeArabicHybrid(`${doc.titleAr} ${doc.contentAr}`);
      this.docs.set(doc.id, { record: clonedRecord, tokens });
    }
    return { upserted: docs.length };
  }

  async deleteById(id: string): Promise<{ deleted: boolean }> {
    return { deleted: this.docs.delete(id) };
  }

  async queryHybrid(query: VectorSearchQuery): Promise<VectorSearchHit[]> {
    const limit = Math.max(1, Math.min(100, Math.floor(query.topK)));

    // 1. Strict tenant isolation + non-destructive historical-cycle exclusion
    const candidates: StoredFallbackDocument[] = [];
    this.docs.forEach(stored => {
      const { record } = stored;
      const tenantMatch =
        record.organizationId === query.organizationId ||
        (query.includeGlobal === true && record.organizationId === 0);
      if (!tenantMatch) return;

      if (query.includeArchived !== true && record.isArchived) {
        return;
      }

      candidates.push(stored);
    });

    if (candidates.length === 0) {
      return [];
    }

    // 2. Dense vector cosine similarity
    const vectorScores = new Map<string, number>();
    for (const c of candidates) {
      const sim = cosineSimilarity(query.queryEmbedding, c.record.embedding);
      vectorScores.set(c.record.id, roundScore(sim));
    }

    // 3. Normalized Arabic BM25
    const queryTokens = tokenizeArabicHybrid(query.queryTextAr);
    const bm25Scores = computeBm25ForDocs(
      queryTokens,
      candidates.map(c => ({ id: c.record.id, tokens: c.tokens })),
    );

    // 4. Reciprocal Rank Fusion (RRF, k = 60)
    const vecRanked = [...candidates].sort((a, b) => {
      const va = vectorScores.get(a.record.id) ?? 0;
      const vb = vectorScores.get(b.record.id) ?? 0;
      return vb - va || a.record.id.localeCompare(b.record.id);
    });

    const bm25Ranked = [...candidates].sort((a, b) => {
      const ba = bm25Scores.get(a.record.id) ?? 0;
      const bb = bm25Scores.get(b.record.id) ?? 0;
      const va = vectorScores.get(a.record.id) ?? 0;
      const vb = vectorScores.get(b.record.id) ?? 0;
      return bb - ba || vb - va || a.record.id.localeCompare(b.record.id);
    });

    const vecRankById = new Map<string, number>();
    vecRanked.forEach((c, idx) => vecRankById.set(c.record.id, idx + 1));

    const bm25RankById = new Map<string, number>();
    bm25Ranked.forEach((c, idx) => bm25RankById.set(c.record.id, idx + 1));

    const hits: VectorSearchHit[] = candidates.map(c => {
      const id = c.record.id;
      const vectorScore = vectorScores.get(id) ?? 0;
      const bm25Score = bm25Scores.get(id) ?? 0;
      const vr = vecRankById.get(id) ?? candidates.length;
      const br = bm25RankById.get(id) ?? candidates.length;

      const rrfScore =
        1 / (RRF_K_CONSTANT + vr) +
        (bm25Score > 0 ? 1 / (RRF_K_CONSTANT + br) : 0);

      return {
        id,
        organizationId: c.record.organizationId,
        titleAr: c.record.titleAr,
        score: roundScore(rrfScore),
        vectorScore,
        bm25Score,
      };
    });

    hits.sort(
      (a, b) =>
        b.score - a.score ||
        b.bm25Score - a.bm25Score ||
        b.vectorScore - a.vectorScore ||
        a.id.localeCompare(b.id),
    );

    return hits.slice(0, limit);
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }

  async stats(): Promise<VectorIndexStats> {
    return {
      backendKind: this.backendKind,
      documentCount: this.docs.size,
      collectionName: this.collectionName,
      healthy: true,
    };
  }
}

// ─── Distributed Cache Adapter Interface ─────────────────────────────────────

export interface RateLimitWindowResult {
  readonly allowed: boolean;
  readonly count: number;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAtMs: number;
}

export interface DistributedCacheAdapter {
  readonly backendKind: CacheBackendKind;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<boolean>;
  incrementWindow(
    key: string,
    windowSeconds: number,
    maxRequests: number,
  ): Promise<RateLimitWindowResult>;
  healthCheck(): Promise<boolean>;
  size(): Promise<number>;
}

// ─── Redis REST/Upstash-Compatible Distributed Cache Adapter ─────────────────

export interface RedisCacheAdapterOptions {
  readonly restUrl: string;
  readonly restToken: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly nowFn?: () => number;
}

function parseRedisResult(raw: unknown): unknown {
  if (isPlainRecord(raw) && "result" in raw) {
    return raw.result;
  }
  return null;
}

export class RedisCacheAdapter implements DistributedCacheAdapter {
  readonly backendKind: CacheBackendKind = "redis";
  readonly timeoutMs: number;

  private readonly restUrl: string;
  private readonly restToken: string;
  private readonly fetchImpl: typeof fetch;
  private readonly nowFn: () => number;

  constructor(options: RedisCacheAdapterOptions) {
    const restUrl = options.restUrl.trim().replace(/\/+$/, "");
    const restToken = options.restToken.trim();
    if (!restUrl || !restToken) {
      throw new Error("RedisCacheAdapter: restUrl and restToken are required");
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_REDIS_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100) {
      throw new Error("RedisCacheAdapter: timeoutMs must be an integer >= 100");
    }

    this.restUrl = restUrl;
    this.restToken = restToken;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.nowFn = options.nowFn ?? Date.now;
  }

  private async executeCommand(
    command: readonly (string | number)[],
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Redis REST timed out after ${this.timeoutMs}ms`));
    }, this.timeoutMs);
    timer.unref?.();

    try {
      const response = await this.fetchImpl(this.restUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.restToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(command),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Redis REST command failed with HTTP ${response.status}`);
      }

      const data: unknown = await response.json();
      return parseRedisResult(data);
    } finally {
      clearTimeout(timer);
    }
  }

  private async executePipeline(
    commands: ReadonlyArray<readonly (string | number)[]>,
  ): Promise<unknown[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(
        new Error(`Redis REST pipeline timed out after ${this.timeoutMs}ms`),
      );
    }, this.timeoutMs);
    timer.unref?.();

    try {
      const response = await this.fetchImpl(`${this.restUrl}/pipeline`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.restToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(commands),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Redis REST pipeline failed with HTTP ${response.status}`);
      }

      const data: unknown = await response.json();
      if (!Array.isArray(data)) {
        return [];
      }
      return data.map(entry => parseRedisResult(entry));
    } finally {
      clearTimeout(timer);
    }
  }

  async get(key: string): Promise<string | null> {
    const result = await this.executeCommand(["GET", key]);
    return typeof result === "string" ? result : null;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    const ttl = Math.max(1, Math.floor(ttlSeconds));
    await this.executeCommand(["SET", key, value, "EX", ttl]);
  }

  async del(key: string): Promise<boolean> {
    const result = await this.executeCommand(["DEL", key]);
    return typeof result === "number" && result > 0;
  }

  async incrementWindow(
    key: string,
    windowSeconds: number,
    maxRequests: number,
  ): Promise<RateLimitWindowResult> {
    const safeWindowSec = Math.max(1, Math.floor(windowSeconds));
    const safeLimit = Math.max(1, Math.floor(maxRequests));
    const now = this.nowFn();
    const windowMs = safeWindowSec * 1000;
    const bucket = Math.floor(now / windowMs);
    const bucketKey = `sers:rl:${key}:${bucket}`;
    const resetAtMs = (bucket + 1) * windowMs;

    const results = await this.executePipeline([
      ["INCR", bucketKey],
      ["EXPIRE", bucketKey, safeWindowSec + 1, "NX"],
    ]);

    const rawCount = results[0];
    const count =
      typeof rawCount === "number" && Number.isFinite(rawCount)
        ? Math.floor(rawCount)
        : 1;

    return {
      allowed: count <= safeLimit,
      count,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - count),
      resetAtMs,
    };
  }

  async healthCheck(): Promise<boolean> {
    try {
      const result = await this.executeCommand(["PING"]);
      return result === "PONG" || result === "OK";
    } catch {
      return false;
    }
  }

  async size(): Promise<number> {
    try {
      const result = await this.executeCommand(["DBSIZE"]);
      return typeof result === "number" && Number.isFinite(result)
        ? Math.max(0, Math.floor(result))
        : 0;
    } catch {
      return 0;
    }
  }
}

// ─── Bounded Memory LRU + TTL + Sliding-Window Cache Adapter ─────────────────

export interface MemoryLruCacheAdapterOptions {
  readonly maxEntries?: number;
  readonly nowFn?: () => number;
}

type LruEntry =
  | {
      readonly kind: "value";
      readonly value: string;
      readonly expiresAtMs: number;
    }
  | {
      readonly kind: "window";
      readonly timestamps: number[];
      readonly overflowCount: number;
      readonly expiresAtMs: number;
    };

export class MemoryLruCacheAdapter implements DistributedCacheAdapter {
  readonly backendKind: CacheBackendKind = "memory_lru_fallback";
  readonly maxEntries: number;

  private readonly entries = new Map<string, LruEntry>();
  private readonly nowFn: () => number;

  constructor(options: MemoryLruCacheAdapterOptions = {}) {
    const maxEntries = options.maxEntries ?? DEFAULT_MEMORY_LRU_MAX_ENTRIES;
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new Error("MemoryLruCacheAdapter: maxEntries must be a positive integer");
    }
    this.maxEntries = maxEntries;
    this.nowFn = options.nowFn ?? Date.now;
  }

  private evictIfNeeded(now: number): void {
    if (this.entries.size < this.maxEntries) {
      return;
    }

    // First evict any expired entries from the oldest end
    const iter = this.entries.entries();
    let step = iter.next();
    while (!step.done) {
      const [k, entry] = step.value;
      if (now >= entry.expiresAtMs) {
        this.entries.delete(k);
        if (this.entries.size < this.maxEntries) {
          return;
        }
      }
      step = iter.next();
    }

    // Evict strictly least-recently-used entries until strictly under capacity
    while (this.entries.size >= this.maxEntries) {
      const lruKey = this.entries.keys().next().value;
      if (lruKey === undefined) break;
      this.entries.delete(lruKey);
    }
  }

  async get(key: string): Promise<string | null> {
    const entry = this.entries.get(key);
    if (!entry || entry.kind !== "value") {
      return null;
    }

    const now = this.nowFn();
    if (now >= entry.expiresAtMs) {
      this.entries.delete(key);
      return null;
    }

    // Touch LRU: delete & re-insert at MRU tail
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    const now = this.nowFn();
    const safeTtlMs = Math.max(1, Math.floor(ttlSeconds * 1000));

    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else {
      this.evictIfNeeded(now);
    }

    this.entries.set(key, {
      kind: "value",
      value,
      expiresAtMs: now + safeTtlMs,
    });
  }

  async del(key: string): Promise<boolean> {
    return this.entries.delete(key);
  }

  async incrementWindow(
    key: string,
    windowSeconds: number,
    maxRequests: number,
  ): Promise<RateLimitWindowResult> {
    const safeWindowSec = Math.max(1, Math.floor(windowSeconds));
    const safeLimit = Math.max(1, Math.floor(maxRequests));
    const now = this.nowFn();
    const windowMs = safeWindowSec * 1000;
    const cutoff = now - windowMs;
    const rlKey = `rl:${key}`;

    const existing = this.entries.get(rlKey);
    let timestamps: number[] = [];
    let overflowCount = 0;

    if (existing && existing.kind === "window" && now < existing.expiresAtMs) {
      timestamps = existing.timestamps.filter(ts => ts > cutoff);
      // Only preserve overflow count while oldest retained hit is still inside window
      overflowCount = timestamps.length > 0 ? existing.overflowCount : 0;
      this.entries.delete(rlKey);
    } else {
      if (existing) {
        this.entries.delete(rlKey);
      } else {
        this.evictIfNeeded(now);
      }
    }

    const maxStoredTimestamps = Math.min(safeLimit + 16, 256);
    if (timestamps.length < maxStoredTimestamps) {
      timestamps.push(now);
    } else {
      overflowCount += 1;
    }

    const count = timestamps.length + overflowCount;
    const allowed = count <= safeLimit;
    const oldestInWindow = timestamps[0] ?? now;
    const resetAtMs = oldestInWindow + windowMs;

    this.entries.set(rlKey, {
      kind: "window",
      timestamps,
      overflowCount,
      expiresAtMs: now + windowMs,
    });

    return {
      allowed,
      count,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - count),
      resetAtMs,
    };
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }

  async size(): Promise<number> {
    const now = this.nowFn();
    this.entries.forEach((entry, k) => {
      if (now >= entry.expiresAtMs) {
        this.entries.delete(k);
      }
    });
    return this.entries.size;
  }
}

// ─── Factory & Status Inspector ──────────────────────────────────────────────

export interface NationalScaleAdapters {
  readonly vector: VectorIndexAdapter;
  readonly cache: DistributedCacheAdapter;
  getStatus(): Promise<NationalScaleAdapterStatusDto>;
}

export async function getNationalScaleAdapterStatus(
  vector: VectorIndexAdapter,
  cache: DistributedCacheAdapter,
): Promise<NationalScaleAdapterStatusDto> {
  const [vectorHealthy, cacheHealthy, vectorStats, cacheEntriesCount] =
    await Promise.all([
      vector.healthCheck(),
      cache.healthCheck(),
      vector.stats(),
      cache.size(),
    ]);

  const multiReplicaReady =
    vector.backendKind === "qdrant" &&
    cache.backendKind === "redis" &&
    vectorHealthy &&
    cacheHealthy;

  const notesAr = multiReplicaReady
    ? "محول المتجهات (Qdrant) والذاكرة الموزعة (Redis) متصلان ويعملان بكفاءة كاملة للتوسع الأفقي متعدد النسخ داخل المملكة."
    : "النظام يعمل حالياً على المحول الهجين المحلي المحدود (Cosine + Arabic BM25 RRF) وذاكرة LRU المقيدة بسقف آمن ضد نفاد الذاكرة؛ فعّل QDRANT_URL و REDIS_REST_URL للتوسع متعدد النسخ.";

  return {
    vectorBackend: vector.backendKind,
    cacheBackend: cache.backendKind,
    vectorHealthy,
    cacheHealthy,
    indexedDocumentsCount: vectorStats.documentCount,
    cacheEntriesCount,
    multiReplicaReady,
    notesAr,
  };
}

export function createNationalScaleAdapters(
  env: Readonly<Record<string, string | undefined>> = process.env,
): NationalScaleAdapters {
  const qdrantUrl = env.QDRANT_URL?.trim();
  const qdrantApiKey = env.QDRANT_API_KEY?.trim();
  const qdrantCollection = env.QDRANT_COLLECTION?.trim() || DEFAULT_QDRANT_COLLECTION;

  const vector: VectorIndexAdapter = qdrantUrl
    ? new QdrantVectorIndexAdapter({
        url: qdrantUrl,
        apiKey: qdrantApiKey,
        collectionName: qdrantCollection,
        timeoutMs: DEFAULT_QDRANT_TIMEOUT_MS,
      })
    : new HybridFallbackVectorIndexAdapter({
        maxDocuments: DEFAULT_FALLBACK_MAX_DOCUMENTS,
      });

  const redisUrl = env.REDIS_REST_URL?.trim();
  const redisToken = env.REDIS_REST_TOKEN?.trim();

  const cache: DistributedCacheAdapter =
    redisUrl && redisToken
      ? new RedisCacheAdapter({
          restUrl: redisUrl,
          restToken: redisToken,
          timeoutMs: DEFAULT_REDIS_TIMEOUT_MS,
        })
      : new MemoryLruCacheAdapter({
          maxEntries: DEFAULT_MEMORY_LRU_MAX_ENTRIES,
        });

  return {
    vector,
    cache,
    getStatus: () => getNationalScaleAdapterStatus(vector, cache),
  };
}

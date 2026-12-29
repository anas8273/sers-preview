/**
 * SERS v8.3-S18 — Vector Index Adapters, Bounded LRU/Redis Cache Adapters,
 * and 500-Teacher Faris-Week Peak Load Gate Tests.
 *
 * Strict TypeScript — ZERO `any`.
 */

import { describe, expect, it, vi } from "vitest";
import type { VectorDocumentRecord } from "@shared/v8-s18-national-scale-contracts";
import {
  HybridFallbackVectorIndexAdapter,
  MemoryLruCacheAdapter,
  QdrantVectorIndexAdapter,
  RedisCacheAdapter,
  buildDeterministicArabicEmbedding,
  cosineSimilarity,
  createNationalScaleAdapters,
  normalizeArabicForHybridSearch,
} from "./v8-s18-vector-cache-adapter";
import { runFarisWeekLoadSimulation } from "./v8-s18-faris-load-harness";

function makeDoc(
  overrides: Partial<VectorDocumentRecord> & {
    id: string;
    organizationId: number;
    titleAr: string;
    contentAr: string;
  },
): VectorDocumentRecord {
  const fullText = `${overrides.titleAr} ${overrides.contentAr}`;
  return {
    id: overrides.id,
    organizationId: overrides.organizationId,
    isArchived: overrides.isArchived ?? false,
    editionYear: overrides.editionYear ?? "1448",
    titleAr: overrides.titleAr,
    contentAr: overrides.contentAr,
    embedding:
      overrides.embedding ?? buildDeterministicArabicEmbedding(fullText),
    metadata: overrides.metadata,
  };
}

describe("S18 Arabic normalization & deterministic embeddings", () => {
  it("normalizes diacritics, Alef/Ta-Marbuta/Alef-Maksura variants, and Arabic-Indic digits", () => {
    const raw = "أَهْدَافُ المَدْرَسَةِ الإِبْتِدَائِيَّةِ لِعَامِ ١٤٤٨ — التَّقْوِيمُ المَدْرَسِيُّ وَمُؤَشِّرَاتُ نَافِسٍ";
    const normalized = normalizeArabicForHybridSearch(raw);
    expect(normalized).toContain("اهداف");
    expect(normalized).toContain("المدرسه");
    expect(normalized).toContain("1448");
    expect(normalized).not.toMatch(/[\u064B-\u065F]/);

    const embA = buildDeterministicArabicEmbedding("أداء المدرسة الإسلامية ١٤٤٨");
    const embB = buildDeterministicArabicEmbedding("اداء المدرسه الاسلاميه 1448");
    expect(embA).toHaveLength(64);
    expect(embA).toEqual(embB);

    const selfSim = cosineSimilarity(embA, embB);
    expect(selfSim).toBeGreaterThan(0.999);
  });
});

describe("S18 HybridFallbackVectorIndexAdapter (RRF + Tenant Isolation + Historical Exclusion)", () => {
  it("ranks Arabic hybrid cosine + BM25 RRF results accurately and enforces strict school isolation & archived exclusion", async () => {
    const adapter = new HybridFallbackVectorIndexAdapter();

    await adapter.upsertBatch([
      makeDoc({
        id: "school-101-faris",
        organizationId: 101,
        titleAr: "دليل شواهد الأداء الوظيفي لمعلمي المدرسة ١٠١",
        contentAr: "إرشادات توثيق شواهد نظام فارس والزيارات الصفية للعام ١٤٤٨",
      }),
      makeDoc({
        id: "school-101-sports",
        organizationId: 101,
        titleAr: "خطة النشاط الرياضي والمسابقات المدرسية",
        contentAr: "دوري كرة القدم واللياقة البدنية والرحلات الكشفية",
      }),
      makeDoc({
        id: "school-101-archived-1446",
        organizationId: 101,
        isArchived: true,
        editionYear: "1446",
        titleAr: "أرشيف شواهد الأداء الوظيفي نظام فارس ١٤٤٦",
        contentAr: "وثيقة تاريخية مؤرشفة لدورة التقويم السابقة ١٤٤٦",
      }),
      makeDoc({
        id: "school-202-secret",
        organizationId: 202,
        titleAr: "شواهد الأداء الوظيفي السرية لمدرسة ٢٠٢",
        contentAr: "تقرير شواهد نظام فارس الخاص بالمدرسة ٢٠٢ ولا يجوز كشفه لمدرسة ١٠١",
      }),
      makeDoc({
        id: "global-etec-standards",
        organizationId: 0,
        titleAr: "معايير هيئة تقويم التعليم والتدريب ونظام فارس",
        contentAr: "الإطار الوطني العام لمعايير التقويم المدرسي وشواهد الأداء",
      }),
    ]);

    const queryTextAr = "توثيق شواهد الاداء الوظيفي نظام فارس 1448";
    const queryEmbedding = buildDeterministicArabicEmbedding(queryTextAr);

    // Query for org 101 with global standards included, archived excluded
    const hits = await adapter.queryHybrid({
      queryTextAr,
      queryEmbedding,
      organizationId: 101,
      includeGlobal: true,
      includeArchived: false,
      topK: 5,
    });

    expect(hits.length).toBeGreaterThanOrEqual(2);
    // Exact school-101 Faris doc must rank #1 via RRF (high cosine + high Arabic BM25)
    expect(hits[0]?.id).toBe("school-101-faris");
    expect(hits[0]?.bm25Score).toBeGreaterThan(0);
    expect(hits[0]?.vectorScore).toBeGreaterThan(0);
    expect(hits[0]?.score).toBeGreaterThan(0);

    // Zero cross-school leaks (school 202 MUST NEVER appear)
    expect(hits.some(h => h.organizationId === 202)).toBe(false);
    // Non-destructive historical exclusion (archived 1446 doc MUST NOT appear)
    expect(hits.some(h => h.id === "school-101-archived-1446")).toBe(false);
    // Global standards doc included when includeGlobal=true
    expect(hits.some(h => h.id === "global-etec-standards")).toBe(true);

    // Excluding global docs returns ONLY org 101
    const privateOnlyHits = await adapter.queryHybrid({
      queryTextAr,
      queryEmbedding,
      organizationId: 101,
      includeGlobal: false,
      includeArchived: false,
      topK: 5,
    });
    expect(privateOnlyHits.every(h => h.organizationId === 101)).toBe(true);
    expect(privateOnlyHits.some(h => h.organizationId === 0)).toBe(false);

    // Explicitly opting into archived cycles returns the historical 1446 doc (still zero org 202!)
    const withArchivedHits = await adapter.queryHybrid({
      queryTextAr: "أرشيف شواهد الأداء الوظيفي ١٤٤٦",
      queryEmbedding: buildDeterministicArabicEmbedding(
        "أرشيف شواهد الأداء الوظيفي ١٤٤٦",
      ),
      organizationId: 101,
      includeGlobal: false,
      includeArchived: true,
      topK: 5,
    });
    expect(withArchivedHits.some(h => h.id === "school-101-archived-1446")).toBe(
      true,
    );
    expect(withArchivedHits.some(h => h.organizationId === 202)).toBe(false);

    // Deletion & stats
    const delResult = await adapter.deleteById("school-101-sports");
    expect(delResult.deleted).toBe(true);
    const stats = await adapter.stats();
    expect(stats.backendKind).toBe("mysql_hybrid_fallback");
    expect(stats.documentCount).toBe(4);
    expect(await adapter.healthCheck()).toBe(true);
  });
});

describe("S18 QdrantVectorIndexAdapter (REST v1 request/filter contract + defense-in-depth)", () => {
  it("sends mandatory must tenant + isArchived filters, api-key header, AbortSignal, and drops rogue cross-tenant hits", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];

    const mockFetch: typeof fetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        calls.push({ url, init });

        if (url.endsWith("/points/search")) {
          return new Response(
            JSON.stringify({
              result: [
                {
                  id: "doc-org-77",
                  score: 0.91,
                  payload: {
                    organizationId: 77,
                    isArchived: false,
                    titleAr: "شواهد فارس لمدرسة 77",
                    contentAr: "ملف شواهد الأداء الوظيفي",
                  },
                },
                {
                  // Rogue cross-school result to test defense-in-depth drop
                  id: "doc-org-999-leak",
                  score: 0.99,
                  payload: {
                    organizationId: 999,
                    isArchived: false,
                    titleAr: "تسرب غير مصرح",
                    contentAr: "بيانات مدرسة أخرى",
                  },
                },
                {
                  // Rogue archived result to test defense-in-depth drop
                  id: "doc-org-77-archived",
                  score: 0.95,
                  payload: {
                    organizationId: 77,
                    isArchived: true,
                    titleAr: "أرشيف 1446",
                    contentAr: "دورة مؤرشفة",
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.endsWith("/healthz")) {
          return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
        }

        if (url.includes("/collections/sers_knowledge_v8") && init?.method === "GET") {
          return new Response(
            JSON.stringify({ result: { points_count: 142 } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
      },
    );

    const qdrant = new QdrantVectorIndexAdapter({
      url: "https://qdrant.ksa.internal:6333/",
      apiKey: "test-qdrant-secret",
      timeoutMs: 5_000,
      fetchImpl: mockFetch,
    });

    const doc = makeDoc({
      id: "doc-org-77",
      organizationId: 77,
      titleAr: "شواهد فارس لمدرسة 77",
      contentAr: "ملف شواهد الأداء الوظيفي",
    });

    const upserted = await qdrant.upsertBatch([doc]);
    expect(upserted.upserted).toBe(1);

    const hits = await qdrant.queryHybrid({
      queryTextAr: "شواهد الأداء الوظيفي",
      queryEmbedding: doc.embedding,
      organizationId: 77,
      includeGlobal: true,
      includeArchived: false,
      topK: 5,
    });

    // Defense-in-depth MUST drop both org 999 and archived doc
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe("doc-org-77");
    expect(hits[0]?.organizationId).toBe(77);

    // Inspect the exact search payload sent to Qdrant REST v1
    const searchCall = calls.find(c => c.url.endsWith("/points/search"));
    expect(searchCall).toBeDefined();
    expect(searchCall?.url).toBe(
      "https://qdrant.ksa.internal:6333/collections/sers_knowledge_v8/points/search",
    );
    expect(searchCall?.init?.signal).toBeInstanceOf(AbortSignal);
    const headers = searchCall?.init?.headers as Record<string, string>;
    expect(headers["api-key"]).toBe("test-qdrant-secret");

    const parsedBody = JSON.parse(String(searchCall?.init?.body)) as {
      filter: {
        must: Array<{
          key: string;
          match: { value?: unknown; any?: number[] };
        }>;
      };
    };

    expect(parsedBody.filter.must).toEqual([
      { key: "organizationId", match: { any: [77, 0] } },
      { key: "isArchived", match: { value: false } },
    ]);

    expect(await qdrant.healthCheck()).toBe(true);
    const stats = await qdrant.stats();
    expect(stats.backendKind).toBe("qdrant");
    expect(stats.documentCount).toBe(142);
    expect(stats.healthy).toBe(true);
  });
});

describe("S18 Distributed Cache Adapters (MemoryLruCacheAdapter + RedisCacheAdapter)", () => {
  it("enforces bounded maxEntries LRU eviction, deterministic TTL expiry, and sliding-window rate limits", async () => {
    let nowMs = 1_700_000_000_000;
    const cache = new MemoryLruCacheAdapter({
      maxEntries: 50,
      nowFn: () => nowMs,
    });

    // Insert 120 keys -> size must NEVER exceed maxEntries (50)
    for (let i = 0; i < 120; i += 1) {
      await cache.set(`key:${i}`, `val:${i}`, 60);
    }
    expect(await cache.size()).toBe(50);
    // Oldest keys evicted, newest retained
    expect(await cache.get("key:0")).toBeNull();
    expect(await cache.get("key:119")).toBe("val:119");

    // Touch key:70 (making it MRU) and insert one more key -> key:70 survives, key:71 evicted
    expect(await cache.get("key:70")).toBe("val:70");
    await cache.set("key:120", "val:120", 60);
    expect(await cache.get("key:70")).toBe("val:70");
    expect(await cache.get("key:71")).toBeNull();

    // TTL expiration
    await cache.set("short-lived", "ok", 5);
    expect(await cache.get("short-lived")).toBe("ok");
    nowMs += 6_000;
    expect(await cache.get("short-lived")).toBeNull();

    // Sliding window rate-limit check
    const r1 = await cache.incrementWindow("teacher:42", 10, 3);
    const r2 = await cache.incrementWindow("teacher:42", 10, 3);
    const r3 = await cache.incrementWindow("teacher:42", 10, 3);
    const r4 = await cache.incrementWindow("teacher:42", 10, 3);

    expect(r1).toMatchObject({ allowed: true, count: 1, limit: 3, remaining: 2 });
    expect(r2).toMatchObject({ allowed: true, count: 2, limit: 3, remaining: 1 });
    expect(r3).toMatchObject({ allowed: true, count: 3, limit: 3, remaining: 0 });
    expect(r4).toMatchObject({ allowed: false, count: 4, limit: 3, remaining: 0 });

    // Advance past 10s sliding window -> cleanly resets
    nowMs += 11_000;
    const r5 = await cache.incrementWindow("teacher:42", 10, 3);
    expect(r5).toMatchObject({ allowed: true, count: 1, limit: 3, remaining: 2 });

    // Even under 200 distinct rate-limit keys, LRU size stays strictly <= 50
    for (let k = 0; k < 200; k += 1) {
      await cache.incrementWindow(`burst:${k}`, 60, 10);
    }
    expect(await cache.size()).toBeLessThanOrEqual(50);
  });

  it("executes Upstash/REST Redis pipeline and commands cleanly with mocked fetch", async () => {
    let counter = 0;
    const mockFetch: typeof fetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const headers = init?.headers as Record<string, string>;
        expect(headers.Authorization).toBe("Bearer redis-secret-token");

        if (url.endsWith("/pipeline")) {
          counter += 1;
          return new Response(
            JSON.stringify([{ result: counter }, { result: 1 }]),
            { status: 200 },
          );
        }

        const cmd = JSON.parse(String(init?.body)) as unknown[];
        if (cmd[0] === "PING") {
          return new Response(JSON.stringify({ result: "PONG" }), { status: 200 });
        }
        if (cmd[0] === "DBSIZE") {
          return new Response(JSON.stringify({ result: 18 }), { status: 200 });
        }
        return new Response(JSON.stringify({ result: "cached-value" }), {
          status: 200,
        });
      },
    );

    const redis = new RedisCacheAdapter({
      restUrl: "https://redis.ksa.internal",
      restToken: "redis-secret-token",
      fetchImpl: mockFetch,
    });

    expect(await redis.healthCheck()).toBe(true);
    expect(await redis.size()).toBe(18);
    expect(await redis.get("k1")).toBe("cached-value");

    const w1 = await redis.incrementWindow("school:1", 60, 2);
    const w2 = await redis.incrementWindow("school:1", 60, 2);
    const w3 = await redis.incrementWindow("school:1", 60, 2);
    expect(w1.allowed).toBe(true);
    expect(w2.allowed).toBe(true);
    expect(w3.allowed).toBe(false);
    expect(w3.count).toBe(3);
  });

  it("selects offline fallback adapters when env vars are unset and remote adapters when configured", async () => {
    const offline = createNationalScaleAdapters({});
    const status = await offline.getStatus();
    expect(status.vectorBackend).toBe("mysql_hybrid_fallback");
    expect(status.cacheBackend).toBe("memory_lru_fallback");
    expect(status.vectorHealthy).toBe(true);
    expect(status.cacheHealthy).toBe(true);
    expect(status.multiReplicaReady).toBe(false);

    const online = createNationalScaleAdapters({
      QDRANT_URL: "https://qdrant.ksa.internal",
      QDRANT_API_KEY: "q-key",
      REDIS_REST_URL: "https://redis.ksa.internal",
      REDIS_REST_TOKEN: "r-token",
    });
    expect(online.vector.backendKind).toBe("qdrant");
    expect(online.cache.backendKind).toBe("redis");
  });
});

describe("S18 Live 500-Teacher Faris-Week Peak Load Simulation (0 OOM, 0 Cross-School Leaks)", () => {
  it("passes all national-scale gates under 500 concurrent teachers across 10 isolated Saudi schools", async () => {
    const report = await runFarisWeekLoadSimulation({
      teacherCount: 500,
      schoolCount: 10,
      pdfMaxConcurrent: 4,
      pdfMaxQueued: 48,
    });

    expect(report.teachersSimulated).toBe(500);
    expect(report.totalOperations).toBe(1_500);
    expect(report.vectorQueriesCompleted).toBe(500);
    expect(report.rateLimitChecksCompleted).toBe(500);
    expect(report.pdfQueueMaxConcurrent).toBe(4);
    expect(report.pdfQueueCompleted).toBeGreaterThan(0);
    expect(report.pdfQueueRejectedBackpressure).toBeGreaterThan(0);
    expect(
      report.succeededOperations +
        report.pdfQueueRejectedBackpressure +
        report.failedOperations,
    ).toBe(report.totalOperations);

    expect(report.failedOperations).toBe(0);
    expect(report.crossSchoolLeaks).toBe(0);
    expect(report.oomEvents).toBe(0);
    expect(report.p50Ms).toBeGreaterThanOrEqual(0);
    expect(report.p95Ms).toBeLessThan(1_000);
    expect(report.p99Ms).toBeGreaterThanOrEqual(report.p95Ms);
    expect(report.heapBeforeMb).toBeGreaterThan(0);
    expect(report.heapPeakMb).toBeGreaterThanOrEqual(report.heapBeforeMb);
    expect(report.heapAfterMb).toBeGreaterThan(0);
    expect(report.passedAllGates).toBe(true);
  });
});

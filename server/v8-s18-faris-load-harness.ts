/**
 * SERS v8.3-S18 — 500-Teacher Faris-Week Peak Load Simulation Harness (`0 OOM`).
 *
 * Proves three national-scale Saudi peak-week invariants under 500 concurrent teachers:
 * 1. **Zero Cross-School Leakage (`crossSchoolLeaks === 0`):** Every teacher across
 *    10 isolated Saudi schools runs hybrid Arabic vector + BM25 RRF search against
 *    private school docs + global Saudi standards docs while excluding archived
 *    historical cycles (`isArchived: true`).
 * 2. **Bounded Rate-Limit Memory (`MemoryLruCacheAdapter`):** Sliding-window checks
 *    stay strictly within `maxEntries` with zero unbounded `Map` growth.
 * 3. **Bounded Anti-OOM PDF Rendering (`PdfRenderQueue`):** Enqueues real bounded
 *    PDF render jobs into `server/v8-pdf-queue.ts`, verifying concurrency never
 *    exceeds `pdfMaxConcurrent`, overflow cleanly returns structured
 *    `PDF_QUEUE_OVERLOADED` backpressure instead of crashing, and `oomEvents === 0`.
 *
 * Strict TypeScript — ZERO `any`.
 */

import { performance } from "node:perf_hooks";
import type {
  FarisWeekLoadReportDto,
  VectorDocumentRecord,
} from "@shared/v8-s18-national-scale-contracts";
import { PdfQueueOverloadedError, PdfRenderQueue } from "./v8-pdf-queue";
import {
  HybridFallbackVectorIndexAdapter,
  MemoryLruCacheAdapter,
  buildDeterministicArabicEmbedding,
} from "./v8-s18-vector-cache-adapter";

// ─── Options & Defaults ──────────────────────────────────────────────────────

export interface FarisWeekLoadOptions {
  readonly teacherCount?: number;
  readonly schoolCount?: number;
  readonly pdfMaxConcurrent?: number;
  readonly pdfMaxQueued?: number;
}

const DEFAULT_TEACHER_COUNT = 500;
const DEFAULT_SCHOOL_COUNT = 10;
const DEFAULT_PDF_MAX_CONCURRENT = 4;
const DEFAULT_PDF_MAX_QUEUED = 48;
const HEAP_OOM_GUARD_MB = 1_536;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function bytesToMb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

function roundMs(ms: number): number {
  return Math.round(ms * 100) / 100;
}

function computePercentile(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sortedAsc.length) - 1;
  const idx = Math.max(0, Math.min(sortedAsc.length - 1, rank));
  return roundMs(sortedAsc[idx]);
}

function buildSeedDocuments(schoolCount: number): VectorDocumentRecord[] {
  const docs: VectorDocumentRecord[] = [];

  // 4 Global Saudi Official Standards Documents (organizationId = 0)
  const globalTemplates: ReadonlyArray<{
    readonly id: string;
    readonly titleAr: string;
    readonly contentAr: string;
    readonly editionYear: string;
  }> = [
    {
      id: "global-etec-2026",
      titleAr: "إطار ومعايير التقويم المدرسي — هيئة تقويم التعليم والتدريب 2026",
      contentAr:
        "معايير الإدارة المدرسية والتعليم والتعلم ونواتج التعلم والبيئة المدرسية والامتثال لمدارس التعليم العام بالمملكة العربية السعودية.",
      editionYear: "2026",
    },
    {
      id: "global-faris-performance-1448",
      titleAr: "دليل توثيق شواهد الأداء الوظيفي لشاغلي الوظائف التعليمية (أسبوع فارس)",
      contentAr:
        "توثيق شواهد الأداء الوظيفي وملف الإنجاز المهني وتقارير الزيارات الصفية وخطط التحسين قبل إغلاق نافذة نظام فارس.",
      editionYear: "1448",
    },
    {
      id: "global-pdpl-schools",
      titleAr: "ضوابط حماية البيانات الشخصية للطلبة والمدارس (SDAIA PDPL)",
      contentAr:
        "تنقيح أرقام الهوية الوطنية والإقامة والبيانات الصحية للطلبة وعزل السجلات بين المدارس ومنع تسرب البيانات الشخصية.",
      editionYear: "2026",
    },
    {
      id: "global-moe-exams-1448",
      titleAr: "لائحة الاختبارات ولجان الملاحظة والتصحيح المعتمدة 1448هـ",
      contentAr:
        "توزيع الملاحظين ومنع تعارض التخصص والقرابة وتوثيق محاضر فتح المظاريف وكشوف الرصد.",
      editionYear: "1448",
    },
  ];

  for (const g of globalTemplates) {
    docs.push({
      id: g.id,
      organizationId: 0,
      isArchived: false,
      editionYear: g.editionYear,
      titleAr: g.titleAr,
      contentAr: g.contentAr,
      embedding: buildDeterministicArabicEmbedding(`${g.titleAr} ${g.contentAr}`),
      metadata: { scope: "global_saudi_standards" },
    });
  }

  // Per-school private documents + 1 archived historical cycle document
  for (let s = 0; s < schoolCount; s += 1) {
    const orgId = 1001 + s;
    const schoolCode = `SCH-${orgId}`;

    const activeSchoolDocs: ReadonlyArray<{
      readonly suffix: string;
      readonly titleAr: string;
      readonly contentAr: string;
    }> = [
      {
        suffix: "faris-evidence",
        titleAr: `خطة شواهد الأداء الوظيفي لمدرسة ${schoolCode}`,
        contentAr: `توزيع مهام شواهد نظام فارس والزيارات الصفية والتطوير المهني لمعلمي مدرسة ${schoolCode} للعام الدراسي 1448هـ.`,
      },
      {
        suffix: "improvement-plan",
        titleAr: `خطة التحسين المدرسي ونواتج التعلم — ${schoolCode}`,
        contentAr: `تحليل نتائج الاختبارات الوطنية نافس ورفع مؤشرات الفاقد التعليمي والانضباط المدرسي في ${schoolCode}.`,
      },
      {
        suffix: "excellence-minutes",
        titleAr: `محضر لجنة التميز والجودة المدرسية — ${schoolCode}`,
        contentAr: `مراجعة مؤشرات التقويم الذاتي واعتماد الشواهد الرقمية الموثقة للمعلمين في مدرسة ${schoolCode}.`,
      },
    ];

    for (const item of activeSchoolDocs) {
      docs.push({
        id: `org-${orgId}-${item.suffix}`,
        organizationId: orgId,
        isArchived: false,
        editionYear: "1448",
        titleAr: item.titleAr,
        contentAr: item.contentAr,
        embedding: buildDeterministicArabicEmbedding(
          `${item.titleAr} ${item.contentAr}`,
        ),
        metadata: { scope: "school_private", schoolCode },
      });
    }

    // Archived historical cycle doc (must NEVER appear when includeArchived is false)
    const archivedTitle = `أرشيف شواهد الأداء الوظيفي 1446هـ — ${schoolCode}`;
    const archivedContent = `سجل تاريخي مؤرشف غير نشط لشواهد فارس القديمة لمدرسة ${schoolCode}.`;
    docs.push({
      id: `archived-org-${orgId}-1446`,
      organizationId: orgId,
      isArchived: true,
      editionYear: "1446",
      titleAr: archivedTitle,
      contentAr: archivedContent,
      embedding: buildDeterministicArabicEmbedding(
        `${archivedTitle} ${archivedContent}`,
      ),
      metadata: { scope: "school_archived", schoolCode },
    });
  }

  return docs;
}

const FARIS_WEEK_QUERY_TEMPLATES: readonly string[] = [
  "شواهد الأداء الوظيفي لنظام فارس والزيارات الصفية",
  "معايير هيئة تقويم التعليم والتدريب ونواتج التعلم",
  "خطة التحسين المدرسي ورفع مؤشرات اختبارات نافس",
  "محضر لجنة التميز واعتماد الشواهد الرقمية",
  "ضوابط حماية البيانات الشخصية للمدارس والطلبة",
];

// ─── Main Simulation Runner ──────────────────────────────────────────────────

export async function runFarisWeekLoadSimulation(
  options: FarisWeekLoadOptions = {},
): Promise<FarisWeekLoadReportDto> {
  const teacherCount = Math.max(
    1,
    Math.min(5_000, Math.floor(options.teacherCount ?? DEFAULT_TEACHER_COUNT)),
  );
  const schoolCount = Math.max(
    1,
    Math.min(100, Math.floor(options.schoolCount ?? DEFAULT_SCHOOL_COUNT)),
  );
  const pdfMaxConcurrent = Math.max(
    1,
    Math.min(32, Math.floor(options.pdfMaxConcurrent ?? DEFAULT_PDF_MAX_CONCURRENT)),
  );
  const pdfMaxQueued = Math.max(
    1,
    Math.min(512, Math.floor(options.pdfMaxQueued ?? DEFAULT_PDF_MAX_QUEUED)),
  );

  const heapBeforeBytes = process.memoryUsage().heapUsed;
  let heapPeakBytes = heapBeforeBytes;

  const vectorAdapter = new HybridFallbackVectorIndexAdapter({
    maxDocuments: 10_000,
  });
  const cacheAdapter = new MemoryLruCacheAdapter({
    maxEntries: 5_000,
  });
  const pdfQueue = new PdfRenderQueue({
    maxConcurrent: pdfMaxConcurrent,
    maxQueueSize: pdfMaxQueued,
    timeoutMs: 10_000,
  });

  // Seed isolated Saudi schools + global standards docs
  const seedDocs = buildSeedDocuments(schoolCount);
  await vectorAdapter.upsertBatch(seedDocs);

  let vectorQueriesCompleted = 0;
  let rateLimitChecksCompleted = 0;
  let pdfQueueCompleted = 0;
  let pdfQueueRejectedBackpressure = 0;
  let failedOperations = 0;
  let crossSchoolLeaks = 0;
  let oomEvents = 0;
  let activePdfRenders = 0;
  let peakConcurrentObserved = 0;

  const latenciesMs: number[] = new Array<number>(teacherCount);

  const runTeacherWorkload = async (teacherIdx: number): Promise<void> => {
    const startedAt = performance.now();
    const orgId = 1001 + (teacherIdx % schoolCount);
    const schoolCode = `SCH-${orgId}`;
    const template =
      FARIS_WEEK_QUERY_TEMPLATES[teacherIdx % FARIS_WEEK_QUERY_TEMPLATES.length];
    const queryTextAr = `${template} ${schoolCode}`;
    const queryEmbedding = buildDeterministicArabicEmbedding(queryTextAr);

    try {
      // 1. Isolated Arabic hybrid vector + BM25 RRF search
      const hits = await vectorAdapter.queryHybrid({
        queryTextAr,
        queryEmbedding,
        organizationId: orgId,
        includeGlobal: true,
        includeArchived: false,
        topK: 5,
      });

      for (const hit of hits) {
        const leakedTenant =
          hit.organizationId !== orgId && hit.organizationId !== 0;
        const leakedArchived = hit.id.startsWith("archived-");
        if (leakedTenant || leakedArchived) {
          crossSchoolLeaks += 1;
        }
      }
      vectorQueriesCompleted += 1;

      // 2. Bounded LRU sliding-window rate-limit check
      const rl = await cacheAdapter.incrementWindow(
        `faris:org:${orgId}:teacher:${teacherIdx}`,
        60,
        30,
      );
      if (rl.allowed) {
        rateLimitChecksCompleted += 1;
      } else {
        failedOperations += 1;
      }

      // 3. Real bounded PdfRenderQueue enqueue (proves concurrency bound + clean backpressure)
      try {
        await pdfQueue.enqueue(
          async jobCtx => {
            activePdfRenders += 1;
            if (activePdfRenders > peakConcurrentObserved) {
              peakConcurrentObserved = activePdfRenders;
            }
            try {
              // Allocate a small transient PDF-like payload buffer and release immediately
              const payload = Buffer.from(
                `%PDF-1.4\n% SERS Faris Evidence Job ${jobCtx.jobId} Org ${orgId} Teacher ${teacherIdx}\n%%EOF\n`,
                "utf8",
              );
              await new Promise<void>(resolve => setImmediate(resolve));
              return payload.byteLength;
            } finally {
              activePdfRenders -= 1;
            }
          },
          { label: `faris-org-${orgId}-teacher-${teacherIdx}` },
        );
        pdfQueueCompleted += 1;
      } catch (err) {
        if (err instanceof PdfQueueOverloadedError) {
          pdfQueueRejectedBackpressure += 1;
        } else {
          failedOperations += 1;
        }
      }
    } catch (err) {
      failedOperations += 1;
      if (err instanceof RangeError) {
        oomEvents += 1;
      }
    } finally {
      latenciesMs[teacherIdx] = performance.now() - startedAt;
      if (teacherIdx % 10 === 0) {
        const currentHeap = process.memoryUsage().heapUsed;
        if (currentHeap > heapPeakBytes) {
          heapPeakBytes = currentHeap;
        }
      }
    }
  };

  // Launch all simulated teachers concurrently
  const tasks: Array<Promise<void>> = new Array<Promise<void>>(teacherCount);
  for (let i = 0; i < teacherCount; i += 1) {
    tasks[i] = runTeacherWorkload(i);
  }
  await Promise.all(tasks);

  // Verify cache strictly respected LRU capacity bound
  const finalCacheSize = await cacheAdapter.size();
  if (finalCacheSize > cacheAdapter.maxEntries) {
    failedOperations += 1;
  }

  // Verify PDF queue strictly respected maxConcurrent bound
  if (peakConcurrentObserved > pdfMaxConcurrent) {
    failedOperations += 1;
  }

  const heapAfterBytes = process.memoryUsage().heapUsed;
  if (heapAfterBytes > heapPeakBytes) {
    heapPeakBytes = heapAfterBytes;
  }

  const heapBeforeMb = bytesToMb(heapBeforeBytes);
  const heapPeakMb = bytesToMb(heapPeakBytes);
  const heapAfterMb = bytesToMb(heapAfterBytes);

  if (heapPeakMb > HEAP_OOM_GUARD_MB) {
    oomEvents += 1;
  }

  const sortedLatencies = [...latenciesMs].sort((a, b) => a - b);
  const p50Ms = computePercentile(sortedLatencies, 50);
  const p95Ms = computePercentile(sortedLatencies, 95);
  const p99Ms = computePercentile(sortedLatencies, 99);

  const totalOperations = teacherCount * 3;
  const succeededOperations =
    vectorQueriesCompleted + rateLimitChecksCompleted + pdfQueueCompleted;

  const passedAllGates =
    teacherCount >= 500 &&
    crossSchoolLeaks === 0 &&
    oomEvents === 0 &&
    failedOperations === 0 &&
    p95Ms < 1000 &&
    succeededOperations > 0 &&
    pdfQueueCompleted > 0;

  return {
    teachersSimulated: teacherCount,
    totalOperations,
    succeededOperations,
    failedOperations,
    crossSchoolLeaks,
    pdfQueueMaxConcurrent: pdfMaxConcurrent,
    pdfQueueCompleted,
    pdfQueueRejectedBackpressure,
    vectorQueriesCompleted,
    rateLimitChecksCompleted,
    p50Ms,
    p95Ms,
    p99Ms,
    heapBeforeMb,
    heapPeakMb,
    heapAfterMb,
    oomEvents,
    passedAllGates,
    executedAtIso: new Date().toISOString(),
  };
}

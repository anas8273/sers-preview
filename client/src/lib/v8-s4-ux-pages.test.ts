import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SMART_DOCUMENTS_CATALOG_BATCH1 } from "@shared/smart-documents-catalog";
import {
  deriveHomeEtecReadiness,
  formatEtecReadinessTier,
  HOME_CORE_MODULE_CARDS,
  HOME_PRIMARY_ENTRY_ACTIONS,
  HOME_SMART_DOCS_LIVE_COUNT,
} from "../pages/Home";
import {
  countPendingReviews,
  resolvePostDecisionSelection,
  selectNextPendingReviewId,
  type ReviewQueueItemLike,
} from "../pages/ReviewsHub";
import {
  computePeStandardsSummary,
  resolvePeReadinessTierAr,
} from "../components/performance-evidence/PeStandardsSummaryBar";
import { resolvePeSyncStatusMeta } from "../components/performance-evidence/PeQuickActionsPanel";

const readRepoFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), "utf8");

describe("v8.0-S4 Track D — ReviewsHub 1-Click Approve & Next Queue Logic", () => {
  const sampleQueue: ReviewQueueItemLike[] = [
    { id: 101, status: "approved", reviewerUserId: 7 },
    { id: 102, status: "pending", reviewerUserId: 7 },
    { id: 103, status: "changes_requested", reviewerUserId: 7 },
    { id: 104, status: "pending", reviewerUserId: 9 },
    { id: 105, status: "pending", reviewerUserId: 7 },
    { id: 106, status: "rejected", reviewerUserId: 7 },
    { id: 107, status: "pending", reviewerUserId: 7 },
  ];

  it("advances cleanly to the next pending item while skipping decided reviews", () => {
    expect(selectNextPendingReviewId(sampleQueue, 102)).toBe(104);
    expect(selectNextPendingReviewId(sampleQueue, 102, 7)).toBe(105);
    expect(selectNextPendingReviewId(sampleQueue, 105, 7)).toBe(107);
  });

  it("wraps around to an earlier pending review when deciding the last pending item in the list", () => {
    expect(selectNextPendingReviewId(sampleQueue, 107, 7)).toBe(102);
    expect(selectNextPendingReviewId(sampleQueue, 107)).toBe(102);
  });

  it("returns null when no other pending reviews remain in the queue", () => {
    const singlePending: ReviewQueueItemLike[] = [
      { id: 201, status: "approved", reviewerUserId: 7 },
      { id: 202, status: "pending", reviewerUserId: 7 },
      { id: 203, status: "rejected", reviewerUserId: 7 },
    ];
    expect(selectNextPendingReviewId(singlePending, 202, 7)).toBeNull();
    expect(selectNextPendingReviewId(singlePending, 202)).toBeNull();
    expect(selectNextPendingReviewId([], 202)).toBeNull();
  });

  it("picks the first eligible pending review when currentId is null or not found", () => {
    expect(selectNextPendingReviewId(sampleQueue, null, 7)).toBe(102);
    expect(selectNextPendingReviewId(sampleQueue, undefined, 9)).toBe(104);
    expect(selectNextPendingReviewId(sampleQueue, 999, 7)).toBe(102);
    expect(countPendingReviews(sampleQueue, 7)).toBe(3);
    expect(countPendingReviews(sampleQueue)).toBe(4);
  });

  it("skips concurrently approved items using fresh post-invalidation queue instead of stale closure", () => {
    // Before approval: #11, #12, #13 were pending. While approving #11, #12 was concurrently approved.
    const freshAfterConcurrentApproval: ReviewQueueItemLike[] = [
      { id: 11, status: "approved", reviewerUserId: 7 },
      { id: 12, status: "approved", reviewerUserId: 7 },
      { id: 13, status: "pending", reviewerUserId: 7 },
    ];

    const res = resolvePostDecisionSelection({
      freshReviews: freshAfterConcurrentApproval,
      decidedReviewId: 11,
      reviewerUserId: 7,
      advanceToNext: true,
      decisionSelectionGen: 4,
      currentSelectionGen: 4,
    });
    expect(res).toEqual({
      shouldAdvance: true,
      nextReviewId: 13,
      reason: "advanced",
    });

    // When #13 was also concurrently decided, reports queue_completed cleanly
    const allDecided: ReviewQueueItemLike[] = [
      { id: 11, status: "approved", reviewerUserId: 7 },
      { id: 12, status: "approved", reviewerUserId: 7 },
      { id: 13, status: "changes_requested", reviewerUserId: 7 },
    ];
    expect(
      resolvePostDecisionSelection({
        freshReviews: allDecided,
        decidedReviewId: 11,
        reviewerUserId: 7,
        advanceToNext: true,
        decisionSelectionGen: 4,
        currentSelectionGen: 4,
      }),
    ).toEqual({
      shouldAdvance: true,
      nextReviewId: null,
      reason: "queue_completed",
    });
  });

  it("respects manual selection precedence and never hijacks selection when user switched mid-flight", () => {
    const freshReviews: ReviewQueueItemLike[] = [
      { id: 11, status: "approved", reviewerUserId: 7 },
      { id: 12, status: "pending", reviewerUserId: 7 },
      { id: 13, status: "pending", reviewerUserId: 7 },
    ];
    // User clicked review #13 manually while #11 approval was in flight -> selectionGen advanced 4 -> 5
    expect(
      resolvePostDecisionSelection({
        freshReviews,
        decidedReviewId: 11,
        reviewerUserId: 7,
        advanceToNext: true,
        decisionSelectionGen: 4,
        currentSelectionGen: 5,
      }),
    ).toEqual({
      shouldAdvance: false,
      nextReviewId: null,
      reason: "manual_selection_changed",
    });

    // Single-action decision does not auto-advance
    expect(
      resolvePostDecisionSelection({
        freshReviews,
        decidedReviewId: 11,
        reviewerUserId: 7,
        advanceToNext: false,
        decisionSelectionGen: 4,
        currentSelectionGen: 4,
      }),
    ).toEqual({
      shouldAdvance: false,
      nextReviewId: null,
      reason: "single_decision",
    });
  });
});

describe("v8.0-S4 Track D — Home ETEC /100 Readiness Tier & Honest Derivation", () => {
  it("formats all 4 Saudi ETEC readiness tiers accurately (متميز / متقدم / منطلق / تهيئة)", () => {
    expect(formatEtecReadinessTier(96)?.tier).toBe("متميز");
    expect(formatEtecReadinessTier(90)?.tier).toBe("متميز");
    expect(formatEtecReadinessTier(89.9)?.tier).toBe("متقدم");
    expect(formatEtecReadinessTier(75)?.tier).toBe("متقدم");
    expect(formatEtecReadinessTier(74.9)?.tier).toBe("منطلق");
    expect(formatEtecReadinessTier(50)?.tier).toBe("منطلق");
    expect(formatEtecReadinessTier(49.9)?.tier).toBe("تهيئة");
    expect(formatEtecReadinessTier(0)?.tier).toBe("تهيئة");
    expect(formatEtecReadinessTier(null)).toBeNull();
    expect(formatEtecReadinessTier(undefined)).toBeNull();
    expect(formatEtecReadinessTier(Number.NaN)).toBeNull();
  });

  it("returns an honest empty state with zero fake numbers when no evaluation is started or rated", () => {
    const empty = deriveHomeEtecReadiness([]);
    expect(empty.hasEvaluation).toBe(false);
    expect(empty.hasScore).toBe(false);
    expect(empty.score100).toBeNull();
    expect(empty.tier).toBeNull();

    const unrated = deriveHomeEtecReadiness([
      {
        id: 11,
        title: "دورة التقويم الذاتي 1448 هـ",
        summary: {
          totalIndicators: 48,
          ratedIndicators: 0,
          completionPercent: 0,
          ratedAverageLevel: null,
          overallAverageLevel: null,
          domains: [],
        },
      },
    ]);
    expect(unrated.hasEvaluation).toBe(true);
    expect(unrated.hasScore).toBe(false);
    expect(unrated.score100).toBeNull();
    expect(unrated.tier).toBeNull();
    expect(unrated.cycleTitle).toBe("دورة التقويم الذاتي 1448 هـ");
  });

  it("computes accurate weighted /100 readiness from real cycle domain summaries", () => {
    const partial = deriveHomeEtecReadiness([
      {
        id: 22,
        title: "التقويم المدرسي الفصل الأول",
        organizationName: "متوسطة الملك عبدالعزيز",
        summary: {
          totalIndicators: 48,
          ratedIndicators: 24,
          completionPercent: 50,
          ratedAverageLevel: 3.4,
          overallAverageLevel: 1.7,
          domains: [
            { weightPercent: 25, ratedCount: 10, totalCount: 14, averageLevel: 3.6 },
            { weightPercent: 35, ratedCount: 14, totalCount: 16, averageLevel: 3.2 },
            { weightPercent: 25, ratedCount: 0, totalCount: 10, averageLevel: null },
            { weightPercent: 15, ratedCount: 0, totalCount: 8, averageLevel: null },
          ],
        },
      },
    ]);
    expect(partial.hasScore).toBe(true);
    expect(partial.isComplete).toBe(false);
    expect(partial.coveragePercent).toBe(50);
    // Weighted across rated domains: (25*90 + 35*80) / 60 = (2250 + 2800) / 60 = 84.166 -> 84.2
    expect(partial.score100).toBe(84.2);
    expect(partial.tier?.tier).toBe("متقدم");

    const complete = deriveHomeEtecReadiness([
      {
        id: 23,
        title: "التقويم المدرسي السنوي المكتمل",
        summary: {
          totalIndicators: 48,
          ratedIndicators: 48,
          completionPercent: 100,
          ratedAverageLevel: 3.8,
          overallAverageLevel: 3.8,
          domains: [
            { weightPercent: 25, ratedCount: 14, totalCount: 14, averageLevel: 4.0 },
            { weightPercent: 35, ratedCount: 16, totalCount: 16, averageLevel: 3.8 },
            { weightPercent: 25, ratedCount: 10, totalCount: 10, averageLevel: 3.6 },
            { weightPercent: 15, ratedCount: 8, totalCount: 8, averageLevel: 3.6 },
          ],
        },
      },
    ]);
    expect(complete.isComplete).toBe(true);
    // 25*100 + 35*95 + 25*90 + 15*90 = 2500 + 3325 + 2250 + 1350 = 9425 / 100 = 94.3
    expect(complete.score100).toBe(94.3);
    expect(complete.tier?.tier).toBe("متميز");
  });
});

describe("v8.0-S4 Track D — PeStandardsSummaryBar Coverage Math & PeQuickActionsPanel Sync", () => {
  it("computes 11 MoE standards coverage percentages and honest /100 readiness", () => {
    const partial = computePeStandardsSummary({
      totalStandards: 11,
      executionReadyCount: 7,
      linkedCount: 9,
      supportingOnlyCount: 2,
      internallyApprovedCount: 5,
      verifiedCount: 4,
      totalEvidences: 14,
      selfRatingOutOf5: null,
      ratedCriteriaCount: 6,
      totalRatedDenominator: 11,
      officialScoringEnabled: true,
    });
    expect(partial.totalStandards).toBe(11);
    expect(partial.executionCoveragePercent).toBe(64);
    expect(partial.linkedCoveragePercent).toBe(82);
    expect(partial.remainingStandards).toBe(4);
    expect(partial.estimatedReadiness100).toBeNull();
    expect(partial.readinessTierAr).toBeNull();

    const complete = computePeStandardsSummary({
      totalStandards: 11,
      executionReadyCount: 11,
      linkedCount: 11,
      supportingOnlyCount: 0,
      internallyApprovedCount: 11,
      verifiedCount: 11,
      totalEvidences: 22,
      selfRatingOutOf5: 4.9,
      ratedCriteriaCount: 11,
      totalRatedDenominator: 11,
      officialScoringEnabled: true,
    });
    expect(complete.executionCoveragePercent).toBe(100);
    expect(complete.remainingStandards).toBe(0);
    expect(complete.estimatedReadiness100).toBe(98);
    expect(complete.readinessTierAr).toBe("متميز");
    expect(resolvePeReadinessTierAr(80)).toBe("متقدم");
    expect(resolvePeReadinessTierAr(60)).toBe("منطلق");
    expect(resolvePeReadinessTierAr(40)).toBe("تهيئة");
  });

  it("never fabricates /100 readiness for guidance-only roles without official scoring", () => {
    const guidance = computePeStandardsSummary({
      totalStandards: 8,
      executionReadyCount: 8,
      linkedCount: 8,
      supportingOnlyCount: 0,
      internallyApprovedCount: 0,
      totalEvidences: 8,
      selfRatingOutOf5: 4.5,
      ratedCriteriaCount: 8,
      totalRatedDenominator: 8,
      officialScoringEnabled: false,
    });
    expect(guidance.estimatedReadiness100).toBeNull();
    expect(guidance.readinessTierAr).toBeNull();
  });

  it("resolves truthful Arabic cloud sync status metadata across all network/sync states", () => {
    expect(
      resolvePeSyncStatusMeta({
        isOnline: false,
        isSaving: false,
        isSyncing: false,
        pendingCount: 2,
        coreWorkId: 42,
      }).state,
    ).toBe("offline");
    expect(
      resolvePeSyncStatusMeta({
        isOnline: true,
        isSaving: true,
        isSyncing: false,
        pendingCount: 0,
        coreWorkId: null,
      }).state,
    ).toBe("saving");
    expect(
      resolvePeSyncStatusMeta({
        isOnline: true,
        isSaving: false,
        isSyncing: true,
        pendingCount: 0,
        coreWorkId: 42,
      }).state,
    ).toBe("syncing");
    expect(
      resolvePeSyncStatusMeta({
        isOnline: true,
        isSaving: false,
        isSyncing: false,
        pendingCount: 3,
        coreWorkId: 42,
      }).state,
    ).toBe("pending");
    const synced = resolvePeSyncStatusMeta({
      isOnline: true,
      isSaving: false,
      isSyncing: false,
      pendingCount: 0,
      coreWorkId: 88,
    });
    expect(synced.state).toBe("synced");
    expect(synced.labelAr).toContain("#88");
    expect(
      resolvePeSyncStatusMeta({
        isOnline: true,
        isSaving: false,
        isSyncing: false,
        pendingCount: 0,
        coreWorkId: null,
      }).state,
    ).toBe("local_draft");
  });
});

describe("v8.0-S4 Track D — Home, ReviewsHub & PerformanceEvidence UX Contracts", () => {
  it("Home module registry has zero truncated or placeholder titles and live Smart Docs count", () => {
    expect(HOME_SMART_DOCS_LIVE_COUNT).toBe(SMART_DOCUMENTS_CATALOG_BATCH1.length);
    expect(HOME_SMART_DOCS_LIVE_COUNT).toBe(114);
    expect(HOME_CORE_MODULE_CARDS.length).toBeGreaterThanOrEqual(10);
    expect(HOME_PRIMARY_ENTRY_ACTIONS).toHaveLength(3);

    for (const card of HOME_CORE_MODULE_CARDS) {
      expect(card.title.trim().length).toBeGreaterThan(4);
      expect(card.title).not.toContain("...");
      expect(card.title).not.toContain("…");
      expect(card.title).not.toMatch(/TODO|TBD|placeholder/i);
      expect(card.desc).not.toMatch(/وWord|وPDF|وQR/);
    }

    const titles = HOME_CORE_MODULE_CARDS.map(c => c.title);
    expect(titles).toContain("مركز إدارة المدرسة التنفيذي");
    expect(titles).toContain("النماذج والتقارير الرسمية A4");

    const homeSrc = readRepoFile("client/src/pages/Home.tsx");
    expect(homeSrc).toContain('data-testid="home-etec-readiness-card"');
    expect(homeSrc).toContain('data-testid="home-quick-verify-badge"');
    expect(homeSrc).toContain('data-testid="home-smart-docs-badge"');
    expect(homeSrc).toContain('navigate("/verify")');
    expect(homeSrc).toContain("49–52 مؤشرًا");
    expect(homeSrc).not.toContain("48 مؤشرًا");
    expect(homeSrc).not.toContain('className="truncate text-xs font-bold text-slate-900');
  });

  it("ReviewsHub mounts RTL split-pane workbench, 1-Click Approve & Next, race guards, and accessible Skeletons", () => {
    const src = readRepoFile("client/src/pages/ReviewsHub.tsx");
    expect(src).toContain('data-testid="reviews-split-workbench"');
    expect(src).toContain('data-testid="reviews-master-queue"');
    expect(src).toContain('data-testid="reviews-detail-pane"');
    expect(src).toContain('data-testid="review-approve-and-next-btn"');
    expect(src).toContain("اعتماد والتالي");
    expect(src).toContain('"review-queue-completed-banner"');
    expect(src).toContain('data-testid="reviews-loading-skeleton"');
    expect(src).toContain('aria-busy="true"');
    expect(src).toContain("motion-reduce:animate-none");
    // Major 1 regression guards: fresh post-decision queue, sync in-flight lock, manual selection gen guard
    expect(src).toContain("utils.domain.review.list.fetch(undefined, { staleTime: 0 })");
    expect(src).toContain("decisionInFlightRef.current");
    expect(src).toContain("selectionGenRef.current");
    expect(src).toContain("resolvePostDecisionSelection(");
  });

  it("PerformanceEvidence preserves exact cloud-save toast and mounts modular summary + quick actions panels", () => {
    const src = readRepoFile("client/src/pages/PerformanceEvidence.tsx");
    expect(src).toContain("تم حفظ البيانات والصور في السحابة ومزامنتها بنجاح!");
    expect(src).toContain("<PeStandardsSummaryBar");
    expect(src).toContain("<PeQuickActionsPanel");
    expect(src).toContain("trpc.domain.export.pptx.useMutation()");
  });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getEvidenceArtifactFingerprint,
  hasPortfolioEvidence,
  isCriterionTitleEchoText,
  isFutureIntentOrPlanText,
  isSubstantiveExecutionText,
  validateEvidenceForExecution,
} from "../shared/performance-evidence-coverage";
import {
  evaluateLabReadinessGap,
  evaluateModelPerformanceEstimate,
  MOE_GUIDE_ED2_VERSION,
  OFFICIAL_MOE_ED2_MODELS_LIST,
  resolveCanonicalCriterionForModel,
  teacherPerformanceEstimate,
  TEACHER_PERFORMANCE_MODEL,
} from "../shared/teacher-performance-model";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../shared/saudi-standards-packs";
import {
  computeInboxRowsAndCounters,
  computeSeparateCoverageMetrics,
  type CriterionLike,
  type ExtendedEvidenceItem,
} from "../client/src/components/performance-evidence/evidence-lifecycle";
import {
  computeEvidenceSyncDiff,
  executePerformanceEvidenceOutboxStep,
  executeSyncOutbox,
  mergeOutboxOperations,
  type PerformanceEvidenceOutboxTransport,
  type SyncOutboxEntry,
} from "../client/src/components/performance-evidence/evidence-sync-outbox";
import {
  getStandardsForJob,
  GIFTED_TEACHER_STANDARDS,
  SPECIAL_ED_STANDARDS,
} from "../client/src/lib/all-jobs-standards";
import {
  buildPortfolioContextKey,
  resolvePortfolioSaveOperation,
} from "../client/src/hooks/usePortfolio";
import {
  computeSeparatedPerformanceCoverage,
  resolveCriterionIdForModel,
  resolveStandardKeyForModel,
} from "./performance-evidence-db";
import { validatePortfolioReviewTransition } from "./db";
import {
  isAssignmentWritableNow,
  normalizeAssignmentWindowToRiyadh,
} from "./assignment-db";
import {
  getNotificationPreferencesForUser,
  resetNotificationRuntimeStateForTests,
  simulateNotificationProcessRestartForTests,
  updateNotificationPreferencesForUser,
} from "./notification-db";

const CRITERIA_11: CriterionLike[] = TEACHER_PERFORMANCE_MODEL.criteria.map(c => ({
  id: c.id,
  title: c.title,
  maxScore: 5,
  description: c.title,
  subEvidences: [{ id: `${c.id}-sub-1`, title: `مؤشر ${c.ordinal}`, description: "" }],
}));

function makeEv(overrides: Partial<ExtendedEvidenceItem> = {}): ExtendedEvidenceItem {
  return {
    id: "ev-r72-1",
    subEvidenceId: "std-1-sub-1",
    type: "text",
    text: "",
    link: "",
    fileData: null,
    fileName: "",
    displayAs: "image",
    priority: "essential",
    keywords: [],
    showBarcode: true,
    ...overrides,
  };
}

const tempNotifStateFile = path.join(
  os.tmpdir(),
  `sers-r72-notif-test-${process.pid}-${Date.now()}.json`,
);

describe("SERS R7.2 — P1.1 & P1.2 Semantic Evidence Validity, K01 Counter & Immutable Review Decisions", () => {
  it("P1.1: repeating external unverified links (example.com OR any arbitrary domain) across all 11 criteria saves cleanly as pending_verification and yields 0/11 verified implementation & 0 approvals", () => {
    for (const url of ["https://example.com", "https://any-external-site.org/doc-1"]) {
      const criteriaData: Record<string, { score: number; notes: string; evidences: ExtendedEvidenceItem[] }> = {};
      for (const c of CRITERIA_11) {
        const ev = makeEv({
          id: `ev-${c.id}`,
          subEvidenceId: `${c.id}-sub-1`,
          type: "link",
          link: url,
          uploadedUrl: url,
          text: `تم تطبيق النشاط الصفي بتاريخ محدد لمعيار ${c.id} مع الصف الخامس أ`,
          executionDate: "2026-10-01",
          materialRole: "execution_proof",
          countsAsExecutionProof: true,
          applied: true,
        });
        const v = validateEvidenceForExecution(ev, { criterionTitle: c.title });
        expect(v.eligibleForExecutionReadiness).toBe(false);
        expect(v.canonicalState).toBe("pending_verification");
        expect(v.reasons).toContain("unverified_external_link");
        expect(v.reasonsAr[0]).toContain("رابط خارجي غير موثّق");
        criteriaData[c.id] = { score: 0, notes: "", evidences: [ev] };
      }

      const metrics = computeSeparateCoverageMetrics(CRITERIA_11, criteriaData, {
        jobId: "teacher",
        performanceModelVersion: MOE_GUIDE_ED2_VERSION,
      });
      expect(metrics.linkedCriteriaCount).toBe(11);
      expect(metrics.executionReadyCriteriaCount).toBe(0);
      expect(metrics.executionReadyPercent).toBe(0);
      expect(metrics.internallyApprovedCriteriaCount).toBe(0);
    }
  });

  it("P1.1 / A06 / P1.2: rejects note-only, criterion-title-in-text, draft, supporting-only, pending_review, no-context link, and withdrawn approvals (all yield 0/11)", () => {
    const noteOnly = makeEv({
      id: "ev-note",
      type: "text",
      text: "طبقت استراتيجية التعلم النشط اليوم في الفصل الخامس",
      executionDate: "2026-10-02",
    });
    expect(validateEvidenceForExecution(noteOnly).canonicalState).toBe("self_declaration");
    expect(hasPortfolioEvidence(noteOnly)).toBe(false);

    const titleEcho = makeEv({
      id: "ev-title",
      type: "file",
      fileName: "proof.pdf",
      uploadedUrl: "/api/storage/proof.pdf",
      storageKey: "uploads/u1/proof.pdf",
      text: "أداء الواجبات الوظيفية",
      executionDate: "2026-10-02",
    });
    expect(isCriterionTitleEchoText("أداء الواجبات الوظيفية", "أداء الواجبات الوظيفية")).toBe(true);
    expect(isCriterionTitleEchoText("شاهد أداء الواجبات الوظيفية", "أداء الواجبات الوظيفية")).toBe(true);
    expect(validateEvidenceForExecution(titleEcho, { criterionTitle: "أداء الواجبات الوظيفية" }).eligibleForExecutionReadiness).toBe(false);
    expect(validateEvidenceForExecution(titleEcho, { criterionTitle: "أداء الواجبات الوظيفية" }).reasons).toContain("title_echo_only");

    const pendingReview = makeEv({
      id: "ev-pending",
      type: "file",
      fileName: "pending.pdf",
      uploadedUrl: "/api/storage/pending.pdf",
      storageKey: "uploads/u1/pending.pdf",
      text: "تطبيق فعلي مؤرخ مع عينات الطالبات",
      executionDate: "2026-10-02",
      verificationStatus: "pending_review",
    });
    expect(validateEvidenceForExecution(pendingReview).canonicalState).toBe("pending_verification");
    expect(hasPortfolioEvidence(pendingReview)).toBe(false);

    const noContextLink = makeEv({
      id: "ev-nocontext",
      type: "link",
      link: "https://schools.moe.gov.sa/item/42",
      text: "",
      executionDate: null,
      verificationStatus: "verified",
    });
    expect(validateEvidenceForExecution(noContextLink).eligibleForExecutionReadiness).toBe(false);
    expect(validateEvidenceForExecution(noContextLink).reasons).toContain("missing_execution_context");

    const withdrawnPreviouslyApproved = makeEv({
      id: "ev-withdrawn",
      type: "file",
      fileName: "withdrawn.pdf",
      uploadedUrl: "/api/storage/withdrawn.pdf",
      storageKey: "uploads/u1/withdrawn.pdf",
      text: "تطبيق فعلي مؤرخ مع عينات الطالبات",
      executionDate: "2026-10-02",
      status: "withdrawn",
      lifecycleStatus: "revoked",
      internalApprovalDecision: "approved",
    });
    const metrics = computeSeparateCoverageMetrics(
      CRITERIA_11,
      {
        "std-1": { score: 0, notes: "", evidences: [noteOnly, titleEcho, pendingReview, noContextLink, withdrawnPreviouslyApproved] },
      },
      { jobId: "teacher", performanceModelVersion: MOE_GUIDE_ED2_VERSION },
    );
    expect(metrics.executionReadyCriteriaCount).toBe(0);
    expect(metrics.internallyApprovedCriteriaCount).toBe(0);
  });

  it("P1.1 K08 hardening: strips Arabic Tatweel/Kashida, rejects single bare words, and detects Arabic/English preliminary/scheduled/preparing future-intent phrasings", () => {
    // Tatweel / Kashida (\u0640) stubs & single bare words MUST NOT count as substantive
    expect(isSubstantiveExecutionText("ـ ـ ـ ـ ـ ـ")).toBe(false);
    expect(isSubstantiveExecutionText("تـــــــــم")).toBe(false);
    expect(isSubstantiveExecutionText("تــــــطــــــبــــــيــــــق")).toBe(false);
    expect(isSubstantiveExecutionText("تطبيق")).toBe(false);
    expect(isSubstantiveExecutionText("الشاهد")).toBe(false);
    expect(isSubstantiveExecutionText("ممتاز")).toBe(false);
    expect(isSubstantiveExecutionText("evidence")).toBe(false);
    expect(isSubstantiveExecutionText("تطبيق تطبيق")).toBe(false);

    // Genuine multi-word execution context MUST pass
    expect(isSubstantiveExecutionText("طُبّق النشاط الصفي مع الصف الخامس")).toBe(true);
    expect(isSubstantiveExecutionText("تم تنفيذ ورشة القراءة بنجاح")).toBe(true);
    expect(isSubstantiveExecutionText("Applied differentiated worksheet in Grade 5A")).toBe(true);

    // Arabic & English preliminary / preparing / scheduled future-intent phrasings MUST be detected
    for (const futureText of [
      "مقترح أولي لورشة التعلم النشط",
      "مسودة أولية لخطة التحسين",
      "جاري الإعداد للنشاط الصفي",
      "جارٍ التحضير لتنفيذ المبادرة",
      "نستعد لتنفيذ الورشة الأسبوع القادم",
      "الورشة مجدولة للفصل الدراسي القادم",
      "مجدول للتنفيذ في الفصل القادم",
      "سيعقد اللقاء الأسبوع المقبل",
      "Preliminary proposal for Grade 5 workshop",
      "Preparing for next week reading activity",
      "Scheduled for next semester",
      "Upcoming workshop for mathematics teachers",
    ]) {
      expect(isFutureIntentOrPlanText(futureText)).toBe(true);
    }

    // Past completed execution text MUST NOT false-positive as future intent
    expect(isFutureIntentOrPlanText("طُبّقت استراتيجية التعلم التعاوني مع الصف الخامس أ بتاريخ 2026-10-12")).toBe(false);
    expect(isFutureIntentOrPlanText("نتائج مجدولة لاختبار التشخيص المطبّق في أكتوبر 2026")).toBe(false);
  });

  it("P1.1 positive + duplicate artifact guard: a valid owned uploaded artifact raises ONLY its justified criterion (1/11), never inflating 11/11 on unconfirmed repetition", () => {
    const ownedFile = makeEv({
      id: "ev-owned-1",
      type: "file",
      fileName: "grade5-cooperative-lesson.pdf",
      uploadedUrl: "/api/storage/u1/grade5-cooperative-lesson.pdf",
      storageKey: "uploads/u1/grade5-cooperative-lesson.pdf",
      serverAssetId: 501,
      artifactOrigin: "owned_upload",
      text: "طُبّقت استراتيجية التعلم التعاوني مع الصف الخامس أ بتاريخ 2026-10-12 مع حفظ عينات مجهّلة لأعمال الطالبات.",
      executionDate: "2026-10-12",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
    });
    expect(validateEvidenceForExecution(ownedFile, { criterionTitle: CRITERIA_11[0]!.title }).canonicalState).toBe("verified_execution");
    expect(getEvidenceArtifactFingerprint(ownedFile)).toBe("asset:501");

    // Single justified criterion -> 1/11 execution ready, 0 approvals
    const singleMetrics = computeSeparateCoverageMetrics(
      CRITERIA_11,
      { "std-1": { score: 0, notes: "", evidences: [ownedFile] } },
      { jobId: "teacher", performanceModelVersion: MOE_GUIDE_ED2_VERSION },
    );
    expect(singleMetrics.executionReadyCriteriaCount).toBe(1);
    expect(singleMetrics.executionReadyPercent).toBe(9);
    expect(singleMetrics.internallyApprovedCriteriaCount).toBe(0);

    // Repeating that exact same artifact across all 11 criteria WITHOUT confirmed per-criterion rationale stays 1/11!
    const repeatedData = Object.fromEntries(
      CRITERIA_11.map(c => [c.id, { score: 0, notes: "", evidences: [{ ...ownedFile, id: `dup-${c.id}` }] }]),
    );
    const repeatedMetrics = computeSeparateCoverageMetrics(CRITERIA_11, repeatedData, {
      jobId: "teacher",
      performanceModelVersion: MOE_GUIDE_ED2_VERSION,
    });
    expect(repeatedMetrics.executionReadyCriteriaCount).toBe(1);
    expect(repeatedMetrics.internallyApprovedCriteriaCount).toBe(0);

    // Server computeSeparatedPerformanceCoverage enforces identical parity!
    const unvalidatedServerCov = computeSeparatedPerformanceCoverage({
      modelKey: "teacher",
      ratings: {},
      assetLinks: TEACHER_PERFORMANCE_MODEL.criteria.map((c, idx) => ({
        standardKey: c.key,
        assetId: 900 + idx,
        role: "execution_proof" as const,
      })),
    });
    expect(unvalidatedServerCov.coveredCriteriaCount).toBe(0);

    const ownedAssetMap = new Map([
      [
        501,
        {
          id: 501,
          kind: "file",
          title: "grade5-cooperative-lesson.pdf",
          storageKey: "uploads/u1/grade5-cooperative-lesson.pdf",
          metadata: {
            text: "طُبّقت استراتيجية التعلم التعاوني مع الصف الخامس أ مع عينات مجهّلة.",
            executionDate: "2026-10-12",
          },
        },
      ],
    ]);
    const repeatedServerCov = computeSeparatedPerformanceCoverage({
      modelKey: "teacher",
      ratings: {},
      assetLinks: TEACHER_PERFORMANCE_MODEL.criteria.map(c => ({
        standardKey: c.key,
        assetId: 501,
        caption: c.title, // echoing criterion title does NOT justify multi-criterion reuse!
        role: "execution_proof" as const,
      })),
      assetById: ownedAssetMap,
    });
    expect(repeatedServerCov.coveredCriteriaCount).toBe(1);
  });

  it("K01: counts local IndexedDB pending upload (persisted:true, no serverAssetId) accurately in device_only counter", () => {
    const res = computeInboxRowsAndCounters({
      allCriteria: CRITERIA_11,
      criteriaData: {},
      pendingItems: [
        {
          id: "pending-idb-1",
          fileName: "local-photo.png",
          status: "ready",
          persisted: true, // persisted in IndexedDB on this device, NOT on server!
        },
      ],
      outboxEntries: [],
    });
    expect(res.counts.all).toBe(1);
    expect(res.counts.device_only).toBe(1);
    expect(res.rows[0]!.isLocalOnly).toBe(true);
  });

  it("P1.2 / A13 / J4 / A43: validatePortfolioReviewTransition blocks self-approval, draft approval, immutable decision overwrite, and reasonless rejection", () => {
    expect(
      validatePortfolioReviewTransition({
        portfolioUserId: 10,
        reviewerId: 10,
        currentStatus: "submitted",
        nextStatus: "approved",
        notes: "",
      }),
    ).toMatchObject({ ok: false, code: "FORBIDDEN" });

    expect(
      validatePortfolioReviewTransition({
        portfolioUserId: 10,
        reviewerId: 20,
        currentStatus: "draft",
        nextStatus: "approved",
        notes: "",
      }),
    ).toMatchObject({ ok: false, code: "PRECONDITION_FAILED" });

    expect(
      validatePortfolioReviewTransition({
        portfolioUserId: 10,
        reviewerId: 20,
        currentStatus: "approved",
        nextStatus: "rejected",
        notes: "تغيير قرار سابق",
      }),
    ).toMatchObject({ ok: false, code: "CONFLICT" });

    expect(
      validatePortfolioReviewTransition({
        portfolioUserId: 10,
        reviewerId: 20,
        currentStatus: "submitted",
        nextStatus: "rejected",
        notes: "   ",
      }),
    ).toMatchObject({ ok: false, code: "BAD_REQUEST" });

    expect(
      validatePortfolioReviewTransition({
        portfolioUserId: 10,
        reviewerId: 20,
        currentStatus: "submitted",
        nextStatus: "approved",
        notes: "مكتمل ومعتمد",
      }),
    ).toEqual({ ok: true });
  });
});

describe("SERS R7.2 — P1.3 & P1.4 Special Ed, Gifted, All 8 Official MoE Ed.2 Models & A57 Lab Readiness", () => {
  it("P1.3 / X002 / A01-A03: scores Special Ed (se-std-*), Gifted (g-std-*), and ALL 8 official models accurately even when reordered", () => {
    // Reversed Special Ed ratings all = 4 -> MUST produce exact 4.00/5!
    const reversedSpecialEdRatings = Object.fromEntries(
      [...SPECIAL_ED_STANDARDS].reverse().map(s => [s.id, { score: 4 }]),
    );
    expect(teacherPerformanceEstimate(reversedSpecialEdRatings)).toMatchObject({
      rated: 11,
      total: 11,
      value: 4,
    });
    expect(evaluateModelPerformanceEstimate("special_ed", reversedSpecialEdRatings)).toMatchObject({
      officialScoringEnabled: true,
      rated: 11,
      total: 11,
      value: 4,
    });
    expect(resolveCriterionIdForModel("se-std-1", "teacher")).toBe("std-1");
    expect(resolveStandardKeyForModel("se-std-11", "teacher")).toBe("SA-TEACHER-PERF-11");

    // Gifted teacher role (11 criteria bound to Teacher p.14)
    expect(getStandardsForJob("gifted")).toBe(GIFTED_TEACHER_STANDARDS);
    expect(GIFTED_TEACHER_STANDARDS).toHaveLength(11);
    const giftedRatings = Object.fromEntries(GIFTED_TEACHER_STANDARDS.map(s => [s.id, { score: 5 }]));
    expect(evaluateModelPerformanceEstimate("gifted", giftedRatings)).toMatchObject({
      rated: 11,
      total: 11,
      value: 5,
    });

    // All 7 non-teacher official MoE Ed.2 UI prefixes return exact 4.00/5
    const nonTeacherRoles = [
      "principal",
      "vice_principal",
      "counselor",
      "health_counselor",
      "activity_leader",
      "lab_technician",
      "kindergarten",
    ] as const;
    for (const role of nonTeacherRoles) {
      const uiStds = getStandardsForJob(role);
      expect(uiStds.length).toBeGreaterThanOrEqual(11);
      expect(uiStds.every(s => Boolean(s.canonicalCriterionId && s.canonicalKey))).toBe(true);
      const ratings = Object.fromEntries(uiStds.map(s => [s.id, { score: 4 }]));
      const est = evaluateModelPerformanceEstimate(role, ratings);
      expect(est.rated).toBe(uiStds.length);
      expect(est.total).toBe(uiStds.length);
      expect(est.value).toBe(4);
      expect(resolveCanonicalCriterionForModel(role, uiStds[0]!.id)).not.toBeNull();
    }

    // All 8 official MoE Ed.2 packs are seeded in OFFICIAL_SAUDI_STANDARD_SEEDS (123 total)
    for (const model of OFFICIAL_MOE_ED2_MODELS_LIST) {
      const seeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === model.packId);
      expect(seeds).toHaveLength(model.criteria.length);
    }
  });

  it("P1.4 / A57: 4 usable kits for 6 required groups ALWAYS surfaces deficit=2 and maxRubricLevel=1 even with receipt", () => {
    const res = evaluateLabReadinessGap({
      requiredGroups: 6,
      usableKits: 4,
      hasInventoryReceipt: true,
      hasOperationalCheck: false,
    });
    expect(res).toMatchObject({
      requiredGroups: 6,
      usableKits: 4,
      deficit: 2,
      sufficient: false,
      ready: false,
      maxRubricLevel: 1,
    });
    expect(res.warningAr).toContain("عجز بمقدار 2");
  });
});

describe("SERS R7.2 — P2.2 & P2.3 Sync Outbox Zero-Double-Create (F08) & Scope Isolation (A38/X005)", () => {
  it("F08 / P2.2: persists createdAssetId BEFORE linking AND mergeOutboxOperations preserves it across normal Save so createAsset is called ONCE (never twice)", async () => {
    const ev = makeEv({
      id: "ev-f08-normal-save",
      type: "link",
      link: "https://schools.moe.gov.sa/docs/f08-proof.pdf",
      uploadedUrl: "https://schools.moe.gov.sa/docs/f08-proof.pdf",
      text: "شاهد تطبيق فعلي لاختبار الاستئناف في الحفظ العادي",
      executionDate: "2026-10-12",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
    });

    const diff1 = computeEvidenceSyncDiff({
      userId: "u-1",
      scopeKey: "personal:teacher:1448:1",
      jobId: "teacher",
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [ev] } },
      previousSynced: {},
    });

    let createCalls = 0;
    let linkCalls = 0;
    let failLinkOnce = true;
    let persistedDuringRun: SyncOutboxEntry[] = [];

    const transport: PerformanceEvidenceOutboxTransport = {
      workItemId: 42,
      ownerType: "personal",
      createAsset: vi.fn(async input => {
        createCalls += 1;
        expect(input.idempotencyKey).toBeTruthy();
        return { id: 801 };
      }),
      linkAssetToWork: vi.fn(async () => {
        linkCalls += 1;
        if (failLinkOnce) {
          failLinkOnce = false;
          throw new Error("Network disconnected right after createAsset");
        }
        return { ok: true };
      }),
      unlinkAssetFromWork: vi.fn(async () => ({ ok: true })),
      resolveStandardVersionId: vi.fn(async () => 11),
      linkAssetToStandard: vi.fn(async () => ({ ok: true })),
      unlinkAssetFromStandard: vi.fn(async () => ({ ok: true })),
    };

    // Attempt 1: createAsset succeeds (801), linkAssetToWork disconnects!
    const run1 = await executeSyncOutbox(
      mergeOutboxOperations([], diff1.operations),
      {},
      { executeEntry: (entry, onProgress) => executePerformanceEvidenceOutboxStep(entry, transport, onProgress) },
      {
        onEntryProgress: snap => {
          persistedDuringRun = snap;
        },
      },
    );
    expect(run1.allSucceeded).toBe(false);
    expect(createCalls).toBe(1);
    expect(persistedDuringRun[0]?.createdAssetId).toBe(801);
    expect(persistedDuringRun[0]?.linkStage).toBe("asset_created_pending_link");

    // Attempt 2: User clicks normal Save (which recomputes diff2 with fresh ops lacking createdAssetId)
    const diff2 = computeEvidenceSyncDiff({
      userId: "u-1",
      scopeKey: "personal:teacher:1448:1",
      jobId: "teacher",
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [ev] } },
      previousSynced: run1.nextSyncedMap,
    });
    const mergedForAttempt2 = mergeOutboxOperations(run1.entries, diff2.operations);
    expect(mergedForAttempt2).toHaveLength(1);
    expect(mergedForAttempt2[0]!.createdAssetId).toBe(801);

    const run2 = await executeSyncOutbox(
      mergedForAttempt2,
      run1.nextSyncedMap,
      { executeEntry: (entry, onProgress) => executePerformanceEvidenceOutboxStep(entry, transport, onProgress) },
    );
    expect(run2.allSucceeded).toBe(true);
    expect(createCalls).toBe(1); // STRICTLY 1 — ZERO duplicate asset creation!
    expect(linkCalls).toBe(2);
    expect(run2.nextSyncedMap["ev-f08-normal-save"]?.serverAssetId).toBe(801);
  });

  it("A38 / X005: switching from School A to School B creates a separate portfolio context and NEVER overwrites School A", () => {
    const ctxA = { scope: "organization" as const, organizationId: 10, academicYearId: "1448", jobId: "teacher" };
    const ctxB = { scope: "organization" as const, organizationId: 20, academicYearId: "1448", jobId: "teacher" };
    const bound = { id: 55, contextKey: buildPortfolioContextKey(ctxA) };

    const op = resolvePortfolioSaveOperation(bound, { jobId: "teacher", personalInfo: { year: "1448" } }, ctxB);
    expect(op.action).toBe("create");
    expect(op.targetId).toBeNull();
    expect(op.contextChanged).toBe(true);
  });
});

describe("SERS R7.2 — P8.1 Durable Notification Prefs, Riyadh Boundary (A44), Deep Links & Clean UI Guards", () => {
  beforeEach(() => {
    process.env.SERS_NOTIFICATION_STATE_FILE = tempNotifStateFile;
    resetNotificationRuntimeStateForTests();
  });

  afterAll(() => {
    resetNotificationRuntimeStateForTests();
    delete process.env.SERS_NOTIFICATION_STATE_FILE;
    if (fs.existsSync(tempNotifStateFile)) {
      fs.rmSync(tempNotifStateFile, { force: true });
    }
  });

  it("P8.1: notification preferences survive simulated process restart durably (not volatile in-memory Maps)", () => {
    updateNotificationPreferencesForUser(901, {
      remindersEnabled: false,
      quietHoursEnabled: true,
      quietHoursStart: "21:00",
      quietHoursEnd: "08:00",
      mutedTypes: ["reminder_deadline"],
    });

    // Clear ONLY in-memory Maps (simulating full server restart)
    simulateNotificationProcessRestartForTests();

    const afterRestart = getNotificationPreferencesForUser(901);
    expect(afterRestart).toMatchObject({
      remindersEnabled: false,
      quietHoursEnabled: true,
      quietHoursStart: "21:00",
      quietHoursEnd: "08:00",
      mutedTypes: ["reminder_deadline"],
    });
  });

  it("A44: assignment.reassign (startsAt=now, endsAt=date-only) preserves inclusive Riyadh 23:59:59+03:00 boundary", () => {
    const win = normalizeAssignmentWindowToRiyadh(
      new Date("2026-10-01T10:15:00.000Z"),
      new Date("2026-10-05T00:00:00.000Z"),
    );
    expect(win.endsOnRiyadh).toBe("2026-10-05");
    const middayOct5Riyadh = new Date("2026-10-05T15:00:00+03:00");
    const lateOct5Riyadh = new Date("2026-10-05T23:59:00+03:00");
    const afterEndRiyadh = new Date("2026-10-06T00:01:00+03:00");

    expect(
      isAssignmentWritableNow({ status: "active", startsAt: win.startsAt, endsAt: win.endsAt }, middayOct5Riyadh),
    ).toBe(true);
    expect(
      isAssignmentWritableNow({ status: "active", startsAt: win.startsAt, endsAt: win.endsAt }, lateOct5Riyadh),
    ).toBe(true);
    expect(
      isAssignmentWritableNow({ status: "active", startsAt: win.startsAt, endsAt: win.endsAt }, afterEndRiyadh),
    ).toBe(false);
  });

  it("Static end-to-end wiring checks: deep links, F04 overflow, explicit multi-school, zero fake demo roster, zero leaked audit codes", () => {
    const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

    const evLib = read("client/src/pages/EvidenceLibrary.tsx");
    expect(evLib).toContain("assetId");
    expect(evLib).toContain("min-w-0 max-w-full overflow-hidden");
    expect(evLib).toContain("duplicatePolicy");

    const leader = read("client/src/pages/Modules/LeadershipOpsPage.tsx");
    expect(leader).toContain("assignmentId");
    expect(leader).toContain("needsSchoolSelection");
    expect(leader).not.toContain("أ. عبدالله الشهري");
    expect(leader).not.toContain("أ. خالد الدوسري");

    const support = read("client/src/pages/Modules/SupportModulesPage.tsx");
    expect(support).toContain("evaluateLabReadinessGap");
    expect(support).toContain("needsSchoolSelection");

    const diag = read("client/src/pages/Modules/DiagnosticsModulesPage.tsx");
    expect(diag).toContain("needsSchoolSelection");
    expect(diag).not.toContain("ADJ-02 متوافق");

    const spec = read("client/src/pages/Modules/SpecialistModulesPage.tsx");
    expect(spec).toContain("needsSchoolSelection");

    const perf = read("client/src/pages/PerformanceEvidence.tsx");
    expect(perf).toContain("mergeOutboxOperations(");
    expect(perf).toContain("usePortfolio(isAuthenticated, portfolioContext)");
    expect(perf).not.toContain('placeholder="https://example.com"');
    expect(perf).not.toContain("<bdo dir=\"ltr\"");
    expect(perf).not.toContain("prompt(");
    expect(perf).not.toContain("(O009)");

    // All 6 server files enforce isAssignmentWritableNow instead of raw timestamp comparisons
    for (const srvFile of [
      "server/m7a-diagnostics-db.ts",
      "server/m7b-specialist-db.ts",
      "server/m7b-support-db.ts",
      "server/role-discovery-service.ts",
      "server/school-modules-db.ts",
      "server/specialist-privacy.ts",
    ]) {
      const content = read(srvFile);
      expect(content).toContain("isAssignmentWritableNow");
      expect(content).not.toMatch(/\.startsAt\.getTime\(\)\s*<=\s*now/);
    }
  });
});

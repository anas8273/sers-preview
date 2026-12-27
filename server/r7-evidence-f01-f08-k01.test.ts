import { describe, expect, it, vi } from "vitest";
import {
  CANONICAL_EVIDENCE_STATE_META,
  evaluateCriterionDisplayReadiness,
  hasPortfolioEvidence,
  isFutureIntentOrPlanText,
  isSubstantiveExecutionText,
  validateEvidenceForExecution,
  validateEvidenceUrl,
  type CanonicalEvidenceState,
} from "../shared/performance-evidence-coverage";
import { evaluateWorkReadiness } from "../shared/evidence-readiness";
import { TEACHER_PERFORMANCE_MODEL } from "../shared/teacher-performance-model";
import {
  buildPerformanceWorkspaceScopeKey,
  computeInboxRowsAndCounters,
  computeSeparateCoverageMetrics,
  confirmPostUseExecution,
  createTruthfulSelfDescriptionEvidence,
  deriveEvidenceMaturityFacts,
  evaluateModelVersionLock,
  filterInboxRows,
  findDeviceOnlyExportBlockers,
  resolveExplicitWorkspaceScope,
  type CriterionDataLike,
  type CriterionLike,
  type ExtendedEvidenceItem,
} from "../client/src/components/performance-evidence/evidence-lifecycle";
import {
  computeEvidenceSyncDiff,
  executePerformanceEvidenceOutboxStep,
  executeSyncOutbox,
  type PerformanceEvidenceOutboxTransport,
  type SyncedEvidenceSnapshot,
} from "../client/src/components/performance-evidence/evidence-sync-outbox";
import {
  findDuplicateAssetCandidate,
  hasDeleteImpactChanged,
} from "./domain-db";

const CRITERIA_11: CriterionLike[] = TEACHER_PERFORMANCE_MODEL.criteria.map(c => ({
  id: c.id,
  title: c.title,
  maxScore: 5,
  description: c.title,
  subEvidences: [{ id: `${c.id}-sub-1`, title: `مؤشر ${c.ordinal}`, description: "" }],
}));

function makeEv(overrides: Partial<ExtendedEvidenceItem> = {}): ExtendedEvidenceItem {
  return {
    id: "ev-test-1",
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

describe("SERS R7.1 — Evidence Lifecycle, Readiness, Inbox Counter & Sync (F01, F08, K01, A04-A09, A37-A38, A53-A54, A59)", () => {
  // -------------------------------------------------------------------------
  // 1. F01 + A05 + A06 + A59: Canonical states & strict execution validation
  // -------------------------------------------------------------------------
  it("F01/A06/A59: defines all 11 separated canonical states and rejects invalid URL, '?', future-intent, withdrawn, title-only, and supporting-only evidence", () => {
    const expectedStates: CanonicalEvidenceState[] = [
      "idea",
      "draft",
      "supporting_material",
      "self_declaration",
      "pending_verification",
      "verified_execution",
      "ready_to_submit",
      "submitted",
      "returned",
      "accepted",
      "withdrawn",
    ];
    expect(Object.keys(CANONICAL_EVIDENCE_STATE_META).sort()).toEqual([...expectedStates].sort());

    // Exact F01 reproduction: future-intent text + past date + checkbox + https://example.invalid
    const f01Card = makeEv({
      id: "ev-f01",
      type: "link",
      text: "خطة مقترحة وسأنفذها لاحقًا",
      link: "https://example.invalid",
      uploadedUrl: "https://example.invalid",
      executionDate: "2026-09-15",
      subject: "لغتي",
      grade: "الصف الخامس",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
      lifecycleStatus: "saved_locally",
    });

    const f01Validation = validateEvidenceForExecution(f01Card);
    expect(f01Validation.eligibleForExecutionReadiness).toBe(false);
    expect(f01Validation.isFutureIntent).toBe(true);
    expect(hasPortfolioEvidence(f01Card)).toBe(false);

    const f01Facts = deriveEvidenceMaturityFacts(f01Card);
    expect(f01Facts).not.toContain("documented_execution");
    expect(f01Facts).not.toContain("ready_for_display");

    // Coverage across all 11 criteria MUST remain 0/11 (0%) — NEVER 1/11 (9%)!
    const metrics = computeSeparateCoverageMetrics(
      CRITERIA_11,
      { "std-1": { score: 0, notes: "", evidences: [f01Card] } },
      { jobId: "teacher", performanceModelVersion: TEACHER_PERFORMANCE_MODEL.version },
    );
    expect(metrics.totalCriteria).toBe(11);
    expect(metrics.executionReadyCriteriaCount).toBe(0);
    expect(metrics.executionReadyPercent).toBe(0);
    expect(metrics.selfEstimate.value).toBeNull(); // missing inputs -> no final rating

    // Invalid URL alone (even with real execution text & past date) MUST be rejected
    const badUrls = [
      "https://example.invalid",
      "https://school.invalid/proof.pdf",
      "http://localhost:3000/evidence.pdf",
      "http://127.0.0.1/file.png",
      "http://192.168.1.5/doc.pdf",
      "https://portal.local/report",
      "https://draft.test/item",
      "https://user:pass@cdn.moe.gov.sa/doc.pdf",
      "javascript:alert(1)",
      "not-a-url",
    ];
    for (const url of badUrls) {
      expect(validateEvidenceUrl(url).valid).toBe(false);
      const linkEv = makeEv({
        type: "link",
        text: "تم تطبيق الدرس وتوثيق عينات عمل الطالبات",
        link: url,
        uploadedUrl: url,
        executionDate: "2026-10-01",
        materialRole: "execution_proof",
        countsAsExecutionProof: true,
        applied: true,
      });
      expect(hasPortfolioEvidence(linkEv)).toBe(false);
      expect(deriveEvidenceMaturityFacts(linkEv)).not.toContain("documented_execution");
      expect(deriveEvidenceMaturityFacts(linkEv)).not.toContain("ready_for_display");
    }

    // Single '?' / '؟' / punctuation / date-only / title-only metadata MUST be rejected
    expect(isSubstantiveExecutionText("?")).toBe(false);
    expect(isSubstantiveExecutionText("؟")).toBe(false);
    expect(isSubstantiveExecutionText("...")).toBe(false);
    expect(isSubstantiveExecutionText("2026-10-01")).toBe(false);
    expect(hasPortfolioEvidence(makeEv({ type: "text", text: "?" }))).toBe(false);
    expect(hasPortfolioEvidence(makeEv({ type: "text", text: "2026-10-01" }))).toBe(false);
    expect(
      hasPortfolioEvidence(
        makeEv({
          type: "text",
          text: "",
          formData: { title: "عنوان الشاهد فقط", date: "2026-10-01", subject: "الرياضيات" },
        }),
      ),
    ).toBe(false);

    // Future-intent texts (Arabic & English) MUST be rejected
    expect(isFutureIntentOrPlanText("خطة مقترحة وسأنفذها لاحقًا")).toBe(true);
    expect(isFutureIntentOrPlanText("سيتم تنفيذ الورشة الأسبوع القادم")).toBe(true);
    expect(isFutureIntentOrPlanText("Proposed plan to be executed next month")).toBe(true);
    expect(hasPortfolioEvidence(makeEv({ type: "text", text: "سيتم تنفيذ النشاط الصفي لاحقًا" }))).toBe(false);

    // Withdrawn / revoked / returned / blocked evidence MUST be rejected
    for (const badStatus of ["withdrawn", "revoked", "returned", "blocked"]) {
      const withdrawnEv = makeEv({
        type: "link",
        text: "تطبيق فعلي مؤرخ مع عينة مجهّلة",
        link: "https://cdn.example.edu/redacted/sample.pdf",
        uploadedUrl: "https://cdn.example.edu/redacted/sample.pdf",
        executionDate: "2026-10-01",
        status: badStatus,
        lifecycleStatus: badStatus === "withdrawn" ? "revoked" : (badStatus as any),
        materialRole: "execution_proof",
        countsAsExecutionProof: true,
        applied: true,
      });
      expect(hasPortfolioEvidence(withdrawnEv)).toBe(false);
      expect(deriveEvidenceMaturityFacts(withdrawnEv)).not.toContain("documented_execution");
      expect(deriveEvidenceMaturityFacts(withdrawnEv)).not.toContain("ready_for_display");
    }

    // Supporting-only worksheet & self-declaration MUST NOT elevate readiness
    const supportingWs = makeEv({
      type: "link",
      text: "ورقة عمل جاهزة للطباعة قبل التطبيق",
      link: "https://cdn.example.edu/worksheets/blank.pdf",
      materialRole: "supporting_material",
      countsAsExecutionProof: false,
      applied: false,
    });
    expect(hasPortfolioEvidence(supportingWs)).toBe(false);
    expect(evaluateCriterionDisplayReadiness([supportingWs]).readyForDisplay).toBe(false);

    const selfDecl = createTruthfulSelfDescriptionEvidence({
      id: "ev-self",
      subEvidenceId: "std-1-sub-1",
      summary: "تابعت الواجبات المنزلية أسبوعيًا مع الصف الخامس",
      executionDate: "2026-10-05",
    });
    expect(hasPortfolioEvidence(selfDecl)).toBe(false);

    // Valid real owned uploaded execution artifact MUST be accepted cleanly (P1.1)
    const validProof = makeEv({
      id: "ev-valid",
      type: "file",
      fileName: "grade5-coop-redacted.pdf",
      text: "طُبّقت استراتيجية التعلم التعاوني مع الصف الخامس أ ورُفعت عينة عمل مجهّلة.",
      uploadedUrl: "https://cdn.example.edu/redacted/grade5-coop.pdf",
      storageKey: "uploads/u1/grade5-coop-redacted.pdf",
      artifactOrigin: "owned_upload",
      executionDate: "2026-10-12",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
    });
    expect(hasPortfolioEvidence(validProof)).toBe(true);
    expect(deriveEvidenceMaturityFacts(validProof)).toContain("documented_execution");
    expect(deriveEvidenceMaturityFacts(validProof)).toContain("ready_for_display");

    // Unverified external link alone (without owned upload or human verification) MUST NOT count as verified execution
    const unverifiedExternalLink = makeEv({
      id: "ev-unverified-ext",
      type: "link",
      text: "طُبّقت استراتيجية التعلم التعاوني مع الصف الخامس أ",
      link: "https://cdn.example.edu/redacted/grade5-coop.pdf",
      uploadedUrl: "https://cdn.example.edu/redacted/grade5-coop.pdf",
      executionDate: "2026-10-12",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
    });
    expect(hasPortfolioEvidence(unverifiedExternalLink)).toBe(false);
    expect(validateEvidenceForExecution(unverifiedExternalLink).canonicalState).toBe("pending_verification");

    // confirmPostUseExecution rejects future-intent note and invalid URL
    expect(
      confirmPostUseExecution(supportingWs, {
        executionDate: "2026-10-15",
        contextNote: "خطة مقترحة وسأنفذها لاحقًا",
      }).ok,
    ).toBe(false);
    expect(
      confirmPostUseExecution(supportingWs, {
        executionDate: "2026-10-15",
        contextNote: "طُبّقت الورقة في الصف الخامس أ بنجاح",
        redactedDerivativeUrl: "https://example.invalid/bad.pdf",
      }).ok,
    ).toBe(false);
  });

  // -------------------------------------------------------------------------
  // 2. Server / Admin Dashboard Parity (shared/evidence-readiness.ts)
  // -------------------------------------------------------------------------
  it("F01/K01 server parity: evaluateWorkReadiness enforces the exact same validation engine against invalid URLs, '?', future-intent, and withdrawn assets", () => {
    const result = evaluateWorkReadiness({
      workType: "report",
      hasAcademicContext: true,
      hasSubstantiveContent: true,
      linkedAssets: [
        {
          id: 1,
          kind: "link",
          role: "execution_proof",
          externalUrl: "https://example.invalid",
          text: "خطة مقترحة وسأنفذها لاحقًا",
          observedAt: "2026-10-01",
        },
        {
          id: 2,
          kind: "text",
          role: "execution_proof",
          text: "?",
          observedAt: "2026-10-01",
        },
        {
          id: 3,
          kind: "link",
          role: "execution_proof",
          externalUrl: "https://cdn.example.edu/proof-withdrawn.pdf",
          text: "تطبيق مسحوب",
          status: "withdrawn",
          observedAt: "2026-10-01",
        },
        {
          id: 4,
          kind: "file",
          role: "execution_proof",
          title: "valid-proof.pdf",
          externalUrl: "https://cdn.example.edu/valid-proof.pdf",
          text: "تم تنفيذ الورشة التدريبية وتوثيق عينات المستفيدين",
          scanStatus: "clean",
          observedAt: "2026-10-10",
        },
      ],
    });

    // ONLY asset #4 is a valid execution proof!
    expect(result.humanVerificationSummary.executionProofCount).toBe(1);
    expect(result.humanVerificationSummary.hasExecutionProof).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 3. K01: Local-Only Counter & Save-State vs Readiness-State Separation
  // -------------------------------------------------------------------------
  it("K01: keeps 'على هذا الجهاز فقط' counter strictly equal to local-only cards across create, offline fail, sync, withdraw, delete, and reload with zero double counting", () => {
    const localCard1 = makeEv({
      id: "ev-local-1",
      type: "link",
      text: "تم تطبيق بطاقات القراءة المتدرجة مع الصف الثالث أ",
      link: "https://cdn.example.edu/redacted/card-1.pdf",
      uploadedUrl: "https://cdn.example.edu/redacted/card-1.pdf",
      executionDate: "2026-10-10",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
      lifecycleStatus: "saved_locally",
    });

    // Step 1: After creating a local card (the exact F01/K01 bug where counter was 0!)
    const afterCreate = computeInboxRowsAndCounters({
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [localCard1] } },
      pendingItems: [],
      outboxEntries: [],
    });
    expect(afterCreate.counts.all).toBe(1);
    expect(afterCreate.counts.device_only).toBe(1); // NEVER 0 when a local card exists!
    expect(filterInboxRows(afterCreate.rows, "device_only")).toHaveLength(1);
    expect(filterInboxRows(afterCreate.rows, "device_only")[0]!.evidenceId).toBe("ev-local-1");

    // Step 2: Offline disconnect (outbox failed) + second idb:// local card -> no double counting!
    const localIdb2 = makeEv({
      id: "ev-local-idb-2",
      type: "image",
      fileName: "board_photo.png",
      fileData: "idb://ev-local-idb-2",
      lifecycleStatus: "saved_locally",
    });
    const afterOffline = computeInboxRowsAndCounters({
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [localCard1, localIdb2] } },
      pendingItems: [],
      outboxEntries: [
        {
          outboxId: "create:ev-local-1:abc",
          localId: "ev-local-1",
          fileName: "card-1.pdf",
          criterionId: "std-1",
          criterionTitle: CRITERIA_11[0]!.title,
          subEvidenceId: "std-1-sub-1",
          action: "create",
          status: "failed",
          lastError: "انقطاع الاتصال",
          observedAt: "2026-10-10",
        },
      ],
    });
    expect(afterOffline.counts.all).toBe(2); // NEVER double-counted!
    expect(afterOffline.counts.device_only).toBe(2);
    expect(afterOffline.counts.failed).toBe(1);
    expect(filterInboxRows(afterOffline.rows, "device_only")).toHaveLength(2);

    // Step 3: After syncing card 1 (confirmed serverAssetId + saved_to_server)
    const syncedCard1: ExtendedEvidenceItem = {
      ...localCard1,
      serverAssetId: 701,
      lifecycleStatus: "saved_to_server",
    };
    const afterSync = computeInboxRowsAndCounters({
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [syncedCard1, localIdb2] } },
      pendingItems: [],
      outboxEntries: [],
    });
    expect(afterSync.counts.all).toBe(2);
    expect(afterSync.counts.device_only).toBe(1);
    expect(afterSync.counts.synced).toBe(1);
    expect(filterInboxRows(afterSync.rows, "device_only").map(r => r.evidenceId)).toEqual(["ev-local-idb-2"]);

    // Step 4: After withdrawing card 1 -> readiness becomes withdrawn, excluded from ready
    const withdrawnCard1: ExtendedEvidenceItem = {
      ...syncedCard1,
      status: "withdrawn",
      lifecycleStatus: "revoked",
    };
    const afterWithdraw = computeInboxRowsAndCounters({
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [withdrawnCard1, localIdb2] } },
      pendingItems: [],
      outboxEntries: [],
    });
    expect(afterWithdraw.counts.withdrawn).toBe(1);
    expect(afterWithdraw.counts.ready).toBe(0);
    expect(afterWithdraw.counts.device_only).toBe(1);

    // Step 5: After deleting localIdb2 -> device_only drops strictly to 0
    const afterDelete = computeInboxRowsAndCounters({
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [withdrawnCard1] } },
      pendingItems: [],
      outboxEntries: [],
    });
    expect(afterDelete.counts.device_only).toBe(0);
    expect(filterInboxRows(afterDelete.rows, "device_only")).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // 4. F08 + A08: Persist assetId after creation so retry NEVER duplicates asset
  // -------------------------------------------------------------------------
  it("F08/A08: persists createdAssetId immediately after asset creation so retry after link failure resumes ONLY from linking with ZERO duplicate assets", async () => {
    const ev = makeEv({
      id: "ev-f08-create",
      subEvidenceId: "std-1-sub-1",
      type: "link",
      link: "https://cdn.example.edu/redacted/f08-proof.pdf",
      uploadedUrl: "https://cdn.example.edu/redacted/f08-proof.pdf",
      text: "شاهد تطبيق فعلي لاختبار الاستئناف دون تكرار",
      executionDate: "2026-10-11",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
    });

    const diff = computeEvidenceSyncDiff({
      userId: "u-f08",
      scopeKey: "personal:teacher:1448:1",
      jobId: "teacher",
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [ev] } },
      previousSynced: {},
    });
    expect(diff.operations).toHaveLength(1);

    let assetCreates = 0;
    let workLinks = 0;
    let stdLinks = 0;
    let failWorkLink = true;
    let failStdLink = true;

    const transport: PerformanceEvidenceOutboxTransport = {
      workItemId: 50,
      ownerType: "personal",
      createAsset: async () => {
        assetCreates += 1;
        return { id: 900 + assetCreates };
      },
      linkAssetToWork: async () => {
        workLinks += 1;
        if (failWorkLink) throw new Error("انقطاع الشبكة أثناء ربط الأصل بالعمل");
        return { success: true };
      },
      unlinkAssetFromWork: async () => ({ success: true }),
      resolveStandardVersionId: async key => (key ? 301 : null),
      linkAssetToStandard: async () => {
        stdLinks += 1;
        if (failStdLink) throw new Error("انقطاع الشبكة أثناء ربط الأصل بالمعيار");
        return { success: true };
      },
      unlinkAssetFromStandard: async () => ({ success: true }),
    };

    // Attempt 1: createAsset succeeds (id=901), linkAssetToWork fails!
    const run1 = await executeSyncOutbox(diff.operations, {}, {
      executeEntry: (entry, onProgress) => executePerformanceEvidenceOutboxStep(entry, transport, onProgress),
    });
    expect(run1.allSucceeded).toBe(false);
    expect(run1.failedCount).toBe(1);
    expect(assetCreates).toBe(1);
    expect(run1.entries[0]!.createdAssetId).toBe(901);
    expect(run1.entries[0]!.partialFailure).toBe(true);

    // Attempt 2: work link now succeeds, standard link fails — createAsset MUST NOT run again!
    failWorkLink = false;
    const run2 = await executeSyncOutbox(
      run1.entries,
      run1.nextSyncedMap,
      { executeEntry: (entry, onProgress) => executePerformanceEvidenceOutboxStep(entry, transport, onProgress) },
      { onlyOutboxId: run1.entries[0]!.outboxId },
    );
    expect(run2.allSucceeded).toBe(false);
    expect(assetCreates).toBe(1); // ZERO duplicate assets!
    expect(workLinks).toBe(2);
    expect(run2.entries[0]!.workLinked).toBe(true);
    expect(run2.entries[0]!.createdAssetId).toBe(901);

    // Attempt 3: standard link now succeeds — NEITHER createAsset NOR linkAssetToWork runs again!
    failStdLink = false;
    const run3 = await executeSyncOutbox(
      run2.entries,
      run2.nextSyncedMap,
      { executeEntry: (entry, onProgress) => executePerformanceEvidenceOutboxStep(entry, transport, onProgress) },
      { onlyOutboxId: run2.entries[0]!.outboxId },
    );
    expect(run3.allSucceeded).toBe(true);
    expect(assetCreates).toBe(1); // Still strictly 1 asset!
    expect(workLinks).toBe(2); // Not re-called on attempt 3!
    expect(stdLinks).toBe(2);
    expect(run3.nextSyncedMap["ev-f08-create"]?.serverAssetId).toBe(901);
  });

  // -------------------------------------------------------------------------
  // 5. F08 + A09: Move across criteria — unlink failure or missing destination NEVER shows total success
  // -------------------------------------------------------------------------
  it("F08/A09: never reports total success when move_criterion fails to unlink old standard or when destination standard is missing", async () => {
    const movedEv = makeEv({
      id: "ev-move-1",
      subEvidenceId: "std-4-sub-1",
      type: "link",
      link: "https://cdn.example.edu/redacted/move-proof.pdf",
      uploadedUrl: "https://cdn.example.edu/redacted/move-proof.pdf",
      text: "شاهد منقول من المعيار الأول إلى المعيار الرابع",
      executionDate: "2026-10-12",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
    });

    const initialDiff = computeEvidenceSyncDiff({
      userId: "u-move",
      scopeKey: "personal:teacher:1448:1",
      jobId: "teacher",
      allCriteria: CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [movedEv] } },
      previousSynced: {},
    });
    const prevOp = initialDiff.operations[0]!;
    const prevSynced: Record<string, SyncedEvidenceSnapshot> = {
      "ev-move-1": {
        localId: "ev-move-1",
        serverAssetId: 888,
        criterionId: "std-1",
        standardKey: prevOp.targetStandardKey ?? "SA-TEACHER-PERF-01",
        standardVersionId: 101,
        subEvidenceId: "std-1-sub-1",
        role: prevOp.role,
        contentFingerprint: prevOp.contentFingerprint,
        caption: prevOp.caption,
        observedAt: prevOp.observedAt,
      },
    };

    const moveDiff = computeEvidenceSyncDiff({
      userId: "u-move",
      scopeKey: "personal:teacher:1448:1",
      jobId: "teacher",
      allCriteria: CRITERIA_11,
      criteriaData: { "std-4": { score: 0, notes: "", evidences: [movedEv] } },
      previousSynced: prevSynced,
    });
    expect(moveDiff.operations[0]?.action).toBe("move_criterion");

    // Case A: unlinkAssetFromStandard fails -> MUST fail honestly (NEVER total success)
    const failUnlinkTransport: PerformanceEvidenceOutboxTransport = {
      workItemId: 50,
      ownerType: "personal",
      createAsset: vi.fn(),
      linkAssetToWork: vi.fn(),
      unlinkAssetFromWork: vi.fn(),
      resolveStandardVersionId: async () => 104,
      linkAssetToStandard: vi.fn(),
      unlinkAssetFromStandard: async () => {
        throw new Error("تعذر فك الربط عن المعيار السابق");
      },
    };
    const unlinkFailRun = await executeSyncOutbox(moveDiff.operations, prevSynced, {
      executeEntry: (entry, onProgress) => executePerformanceEvidenceOutboxStep(entry, failUnlinkTransport, onProgress),
    });
    expect(unlinkFailRun.allSucceeded).toBe(false);
    expect(unlinkFailRun.failedCount).toBe(1);
    expect(unlinkFailRun.entries[0]!.status).toBe("failed");
    expect(failUnlinkTransport.linkAssetToStandard).not.toHaveBeenCalled();

    // Case B: unlink succeeds, destination standard is MISSING (returns null) -> MUST fail honestly (NEVER total success!)
    const missingDestTransport: PerformanceEvidenceOutboxTransport = {
      workItemId: 50,
      ownerType: "personal",
      createAsset: vi.fn(),
      linkAssetToWork: vi.fn(),
      unlinkAssetFromWork: vi.fn(),
      resolveStandardVersionId: async () => null,
      linkAssetToStandard: vi.fn(),
      unlinkAssetFromStandard: async () => ({ success: true }),
    };
    const missingDestRun = await executeSyncOutbox(moveDiff.operations, prevSynced, {
      executeEntry: (entry, onProgress) => executePerformanceEvidenceOutboxStep(entry, missingDestTransport, onProgress),
    });
    expect(missingDestRun.allSucceeded).toBe(false);
    expect(missingDestRun.entries[0]!.status).toBe("failed");
    expect(missingDestRun.entries[0]!.standardUnlinked).toBe(true);
    expect(missingDestRun.entries[0]!.partialFailure).toBe(true);
    expect(missingDestRun.entries[0]!.lastError).toContain("المعيار الوجهة");

    // Case C: Retry ONLY the failed move once destination becomes available -> unlink is NOT repeated, link completes!
    const retryUnlinkSpy = vi.fn(async () => ({ success: true }));
    const retryLinkSpy = vi.fn(async () => ({ success: true }));
    const recoveredRun = await executeSyncOutbox(
      missingDestRun.entries,
      missingDestRun.nextSyncedMap,
      {
        executeEntry: (entry, onProgress) =>
          executePerformanceEvidenceOutboxStep(
            entry,
            {
              ...missingDestTransport,
              unlinkAssetFromStandard: retryUnlinkSpy,
              resolveStandardVersionId: async () => 104,
              linkAssetToStandard: retryLinkSpy,
            },
            onProgress,
          ),
      },
      { onlyOutboxId: missingDestRun.entries[0]!.outboxId },
    );
    expect(recoveredRun.allSucceeded).toBe(true);
    expect(retryUnlinkSpy).not.toHaveBeenCalled(); // already unlinked!
    expect(retryLinkSpy).toHaveBeenCalledTimes(1);
    expect(recoveredRun.nextSyncedMap["ev-move-1"]?.criterionId).toBe("std-4");
  });

  // -------------------------------------------------------------------------
  // 6. A04 + A37 + A38 + A07 + A53 + A54: Scope, Historical Lock, Durable Asset, Dedupe & Delete Guard
  // -------------------------------------------------------------------------
  it("A04/A37/A38/A07/A53/A54: isolates scopes across school/year/role, locks historical ratings, blocks idb://, deduplicates same-scope URLs, and guards concurrent deletes", () => {
    // A04 + A38: Scope keys strictly isolate school, academic year, term, and role
    const kSchoolA1447 = buildPerformanceWorkspaceScopeKey({
      mode: "school",
      organizationId: 10,
      jobId: "teacher",
      academicYear: "1447هـ",
      academicTerm: "الأول",
    });
    const kSchoolA1448 = buildPerformanceWorkspaceScopeKey({
      mode: "school",
      organizationId: 10,
      jobId: "teacher",
      academicYear: "1448هـ",
      academicTerm: "الأول",
    });
    const kSchoolB1448 = buildPerformanceWorkspaceScopeKey({
      mode: "school",
      organizationId: 20,
      jobId: "teacher",
      academicYear: "1448هـ",
      academicTerm: "الأول",
    });
    const kRoleVP = buildPerformanceWorkspaceScopeKey({
      mode: "school",
      organizationId: 10,
      jobId: "vice_principal",
      academicYear: "1448هـ",
      academicTerm: "الأول",
    });
    expect(new Set([kSchoolA1447, kSchoolA1448, kSchoolB1448, kRoleVP]).size).toBe(4);

    // X005: Explicit scope never auto-selects orgs[0]
    const personal = resolveExplicitWorkspaceScope({
      requestedMode: "personal",
      requestedOrgId: null,
      organizations: [{ id: 10, name: "مدرسة أ", role: "teacher" }],
    });
    expect(personal.mode).toBe("personal");
    expect(personal.organizationId).toBeNull();

    // A37: Historical prior-version ratings remain locked read-only
    const lock = evaluateModelVersionLock({
      jobId: "teacher",
      savedModelVersion: "moe-ed1-1446",
      currentModelVersion: TEACHER_PERFORMANCE_MODEL.version,
      criteriaData: { "std-1": { score: 4, notes: "", evidences: [] } },
    });
    expect(lock.isHistoricalLocked).toBe(true);

    // A07: Device-only idb:// attachment is flagged as blocker
    const blockers = findDeviceOnlyExportBlockers(CRITERIA_11, {
      "std-1": {
        score: 0,
        notes: "",
        evidences: [makeEv({ id: "ev-idb", type: "image", fileName: "local.png", fileData: "idb://ev-idb" })],
      },
    });
    expect(blockers).toHaveLength(1);

    // A53: Same-scope URL deduplication (case/trailing-slash/query-order normalized) without cross-user/org leakage
    const existingAssets = [
      {
        id: 501,
        title: "شاهد المعلم الأول",
        kind: "link",
        ownerType: "personal" as const,
        ownerUserId: 1,
        ownerOrganizationId: null,
        externalUrl: "https://cdn.example.edu/files/proof.pdf?b=2&a=1",
        metadata: null,
      },
    ];
    const sameScopeDup = findDuplicateAssetCandidate(existingAssets, {
      kind: "link",
      ownerType: "personal",
      ownerUserId: 1,
      ownerOrganizationId: null,
      externalUrl: "HTTPS://CDN.EXAMPLE.EDU/files/proof.pdf/?a=1&b=2",
    });
    expect(sameScopeDup?.asset.id).toBe(501);
    expect(sameScopeDup?.matchReason).toBe("url");

    const otherUserNoLeak = findDuplicateAssetCandidate(existingAssets, {
      kind: "link",
      ownerType: "personal",
      ownerUserId: 2,
      ownerOrganizationId: null,
      externalUrl: "https://cdn.example.edu/files/proof.pdf?a=1&b=2",
    });
    expect(otherUserNoLeak).toBeNull();

    // A54: Concurrent link change before asset deletion MUST trigger stale impact conflict
    expect(
      hasDeleteImpactChanged(
        { activeLinkIds: [11, 12], activeWorkIds: [100, 200], selfEvalBlockIds: [], totalImpactCount: 2 },
        { expectedActiveLinkIds: [11], expectedActiveWorkIds: [100], expectedImpactCount: 1 },
      ),
    ).toBe(true);
    expect(
      hasDeleteImpactChanged(
        { activeLinkIds: [11], activeWorkIds: [100], selfEvalBlockIds: [], totalImpactCount: 1 },
        { expectedActiveLinkIds: [11], expectedActiveWorkIds: [100], expectedImpactCount: 1 },
      ),
    ).toBe(false);
  });
});

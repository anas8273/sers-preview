import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import {
  TEACHER_PERFORMANCE_MODEL,
  evaluateLabReadinessGap,
} from "../shared/teacher-performance-model";
import {
  exportStudioDocx,
  studioDocxInputSchema,
} from "./studio-docx-exporter";
import {
  MATURITY_FACT_META,
  TEACHER_DOMAIN_COACHING_EXAMPLES,
  buildCoupledAiContext,
  computeSeparateCoverageMetrics,
  confirmPostUseExecution,
  createAsyncSelectionGuard,
  createTruthfulSelfDescriptionEvidence,
  deriveEvidenceMaturityFacts,
  evaluateCriterionPracticeParts,
  evaluateModelVersionLock,
  findDeviceOnlyExportBlockers,
  resolveExplicitWorkspaceScope,
  resolveExportableImageState,
  resolveOfficialCriterionById,
  resolveThemeFromDraft,
  unlinkEvidenceAssociation,
  type CriterionDataLike,
  type CriterionLike,
  type ExtendedEvidenceItem,
  type PinnedThemeSnapshot,
} from "../client/src/components/performance-evidence/evidence-lifecycle";
import {
  computeEvidenceSyncDiff,
  executeSyncOutbox,
  getOutboxStorageKey,
  type SyncedEvidenceSnapshot,
} from "../client/src/components/performance-evidence/evidence-sync-outbox";
import {
  buildSelectiveExportSnapshot,
  buildStudioDocxPayloadFromSnapshot,
  renderSelectiveExportHtml,
} from "../client/src/components/performance-evidence/evidence-selective-export";

// 1×1 transparent valid PNG data URL for real DOCX ImageRun embedding verification
const TINY_VALID_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const SAMPLE_CRITERIA: CriterionLike[] = [
  {
    id: "std-1",
    title: "أداء الواجبات الوظيفية",
    maxScore: 5,
    description: "الالتزام بالأنظمة والدوام وتنفيذ المهام",
    subEvidences: [
      { id: "std-1-sub-1", title: "سجل المتابعة والانضباط", description: "متابعة الدوام والمهام" },
      { id: "std-1-sub-2", title: "معالجة التأخر أو التعثر", description: "إجراء متابعة مؤرخ" },
    ],
  },
  {
    id: "std-4",
    title: "التنويع في استراتيجيات التدريس",
    maxScore: 5,
    description: "توظيف استراتيجيات متنوعة تراعي الفروق الفردية",
    subEvidences: [
      { id: "std-4-sub-1", title: "تحضير بطريقتين", description: "تكييف التدريس" },
      { id: "std-4-sub-2", title: "عينة عمل مجهّلة", description: "أثر التطبيق الصفي" },
    ],
  },
  {
    id: "std-9",
    title: "الإدارة الصفية",
    maxScore: 5,
    description: "تنظيم الروتين الصفي ووقت التعلم",
    subEvidences: [
      { id: "std-9-sub-1", title: "روتين صفي منظم", description: "إدارة وقت التعلم" },
    ],
  },
];

function makeBaseEvidence(overrides: Partial<ExtendedEvidenceItem> = {}): ExtendedEvidenceItem {
  return {
    id: "ev-1",
    subEvidenceId: "std-4-sub-1",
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

describe("Slice P2 — Complete Performance-Evidence Centerpiece Journey", () => {
  // -------------------------------------------------------------------------
  // 1. X002 — Stable Criterion ID Mapping (Zero Array-Index Mis-Mapping)
  // -------------------------------------------------------------------------
  it("X002: maps official standards strictly by stable criterion.id (never array index) across roles & custom/reordered lists", () => {
    const teacherC9 = resolveOfficialCriterionById("teacher", "std-9");
    expect(teacherC9?.key).toBe("SA-TEACHER-PERF-09");
    expect(teacherC9?.weightPct).toBe(5);
    expect(teacherC9?.titleAr).toBe("الإدارة الصفية");

    // Special Ed maps to Model 1 (MoE 2nd Ed. p.14 footnote) with #9 = الإدارة الصفية
    const specialEdC9 = resolveOfficialCriterionById("special_ed", "se-std-9");
    expect(specialEdC9?.key).toBe("SA-TEACHER-PERF-09");
    expect(specialEdC9?.weightPct).toBe(5);

    // Health Counselor verified p.29 weights (#3 = 10%, #10 = 5%)
    expect(resolveOfficialCriterionById("health_counselor", "hc-std-3")?.weightPct).toBe(10);
    expect(resolveOfficialCriterionById("health_counselor", "hc-std-10")?.weightPct).toBe(5);

    // Custom or guidance-only criteria NEVER silently map to an index
    expect(resolveOfficialCriterionById("teacher", "custom_main_173000")).toBeNull();
    expect(resolveOfficialCriterionById("teacher", "p-std-1")).toBeNull();
    expect(resolveOfficialCriterionById("librarian", "l_1")).toBeNull();

    // Reordered + custom-prepended list in computeEvidenceSyncDiff still resolves exact standardKey
    const reorderedCriteria: CriterionLike[] = [
      { id: "custom_main_1", title: "بند مخصص", maxScore: 5, description: "", subEvidences: [{ id: "cm1", title: "عام", description: "" }] },
      SAMPLE_CRITERIA[2]!, // std-9 at index 1!
      SAMPLE_CRITERIA[1]!, // std-4 at index 2!
    ];
    const diff = computeEvidenceSyncDiff({
      userId: "u-1",
      scopeKey: "personal:teacher",
      jobId: "teacher",
      allCriteria: reorderedCriteria,
      criteriaData: {
        custom_main_1: { score: 0, notes: "", evidences: [makeBaseEvidence({ id: "ev-custom", subEvidenceId: "cm1", text: "توثيق مخصص خارج المعيار" })] },
        "std-9": { score: 0, notes: "", evidences: [makeBaseEvidence({ id: "ev-c9", subEvidenceId: "std-9-sub-1", text: "تطبيق روتين صفي مؤرخ", executionDate: "2026-10-12", materialRole: "execution_proof", countsAsExecutionProof: true })] },
        "std-4": { score: 0, notes: "", evidences: [makeBaseEvidence({ id: "ev-c4", subEvidenceId: "std-4-sub-1", text: "تنويع استراتيجيات القراءة", executionDate: "2026-10-14", materialRole: "execution_proof", countsAsExecutionProof: true })] },
      },
      previousSynced: {},
    });

    const opCustom = diff.operations.find(o => o.localId === "ev-custom");
    const opC9 = diff.operations.find(o => o.localId === "ev-c9");
    const opC4 = diff.operations.find(o => o.localId === "ev-c4");

    expect(opCustom?.targetStandardKey).toBeNull();
    expect(opC9?.targetStandardKey).toBe("SA-TEACHER-PERF-09");
    expect(opC4?.targetStandardKey).toBe("SA-TEACHER-PERF-04");
  });

  // -------------------------------------------------------------------------
  // 2. X005 — Explicit Personal vs School Scope (Zero Blind orgs[0])
  // -------------------------------------------------------------------------
  it("X005: keeps personal workspace isolated by default and never auto-selects orgs[0]", () => {
    const orgs = [
      { id: 101, name: "ابتدائية النور الأهلية", role: "teacher" },
      { id: 202, name: "متوسطة الأفق الحكومية", role: "teacher" },
    ];

    const personal = resolveExplicitWorkspaceScope({
      requestedMode: "personal",
      requestedOrgId: null,
      organizations: orgs,
      academicYear: "1448هـ",
      academicTerm: "الأول",
    });
    expect(personal.mode).toBe("personal");
    expect(personal.organizationId).toBeNull();
    expect(personal.organizationName).toBe("");

    // Unknown org ID cannot hijack scope
    const unknown = resolveExplicitWorkspaceScope({
      requestedMode: "school",
      requestedOrgId: 999,
      organizations: orgs,
    });
    expect(unknown.mode).toBe("personal");
    expect(unknown.organizationId).toBeNull();

    // Explicit selection of org #202 binds cleanly
    const explicitSchool = resolveExplicitWorkspaceScope({
      requestedMode: "school",
      requestedOrgId: 202,
      organizations: orgs,
      academicYear: "1448هـ",
    });
    expect(explicitSchool.mode).toBe("school");
    expect(explicitSchool.organizationId).toBe(202);
    expect(explicitSchool.organizationName).toBe("متوسطة الأفق الحكومية");
  });

  // -------------------------------------------------------------------------
  // 3. A06 / A59 / P2 §3 — 6 Coexisting Maturity Facts, Self-Description, Post-Use Confirmation & Separate Denominators
  // -------------------------------------------------------------------------
  it("A06/A59/P2 §3: separates supporting materials, truthful self-descriptions, and dated execution proofs with explicit denominators", () => {
    // 1. Blank/unapplied generated worksheet (supporting material only)
    const blankWorksheet = makeBaseEvidence({
      id: "ev-ws-1",
      subEvidenceId: "std-4-sub-1",
      type: "text",
      text: "ورقة عمل قراءة الصف الثالث — غير مطبّقة بعد",
      materialRole: "supporting_material",
      countsAsExecutionProof: false,
      applied: false,
      executionDate: null,
      practiceParts: ["resource"],
    });
    const wsFacts = deriveEvidenceMaturityFacts(blankWorksheet);
    expect(wsFacts).toContain("supporting_material");
    expect(wsFacts).not.toContain("documented_execution");
    expect(wsFacts).not.toContain("ready_for_display");

    // 2. Truthful self-description without independent artifact
    const selfDesc = createTruthfulSelfDescriptionEvidence({
      id: "ev-self-1",
      subEvidenceId: "std-1-sub-1",
      summary: "نفّذت متابعة أسبوعية للواجبات المنزلية مع الطالبات",
      executionDate: "2026-10-05",
      subject: "لغتي",
      grade: "الثالث الابتدائي",
    });
    expect(selfDesc.selfDescriptionOnly).toBe(true);
    expect(selfDesc.countsAsExecutionProof).toBe(false);
    expect(selfDesc.missingSourceNote).toContain("وصف ذاتي");

    // Coverage metrics with only supporting & self-description -> 0 executionReady!
    const metricsBefore = computeSeparateCoverageMetrics(
      SAMPLE_CRITERIA,
      {
        "std-1": { score: 4, notes: "", evidences: [selfDesc] },
        "std-4": { score: 0, notes: "", evidences: [blankWorksheet] },
        "std-9": { score: 0, notes: "", evidences: [] },
      },
      { jobId: "teacher", performanceModelVersion: TEACHER_PERFORMANCE_MODEL.version },
    );
    expect(metricsBefore.totalCriteria).toBe(3);
    expect(metricsBefore.linkedCriteriaCount).toBe(2);
    expect(metricsBefore.executionReadyCriteriaCount).toBe(0);
    expect(metricsBefore.supportingOnlyCriteriaCount).toBe(2);
    expect(metricsBefore.selfEstimate.value).toBeNull(); // incomplete self ratings
    expect(metricsBefore.selfEstimate.disclaimerAr).toContain("لا يضمن 5/5");
    expect(metricsBefore.denominatorsLabelAr).toContain("0/3");

    // 3. Post-use confirmation validation: rejects missing date, future date, short note
    expect(confirmPostUseExecution(blankWorksheet, { executionDate: "", contextNote: "تطبيق فعلي بالصف" }).ok).toBe(false);
    expect(confirmPostUseExecution(blankWorksheet, { executionDate: "2099-05-01", contextNote: "تطبيق فعلي بالصف" }).ok).toBe(false);
    expect(confirmPostUseExecution(blankWorksheet, { executionDate: "2026-10-18", contextNote: "تم" }).ok).toBe(false);

    // 4. Valid post-use confirmation promotes cleanly while preserving original material
    const promoted = confirmPostUseExecution(blankWorksheet, {
      executionDate: "2026-10-18",
      contextNote: "طُبّقت بطاقات القراءة المتدرجة مع الصف الثالث أ وحُفظت عينة عمل مجهّلة.",
      group: "الصف الثالث الابتدائي — أ",
      redactedDerivativeUrl: "https://cdn.example.edu/redacted/reading-sample-g3.pdf",
      practiceParts: ["classroom_use"],
    });
    expect(promoted.ok).toBe(true);
    if (!promoted.ok) throw new Error("expected ok");
    expect(promoted.evidence.originalPreserved).toBe(true);
    expect(promoted.evidence.countsAsExecutionProof).toBe(true);
    expect(promoted.evidence.hasRedactedDerivative).toBe(true);
    expect(promoted.evidence.maturityFacts).toContain("documented_execution");
    expect(promoted.evidence.maturityFacts).toContain("ready_for_display");

    // Now executionReadyCriteriaCount advances to 1/3 cleanly
    const metricsAfter = computeSeparateCoverageMetrics(
      SAMPLE_CRITERIA,
      {
        "std-1": { score: 0, notes: "", evidences: [selfDesc] },
        "std-4": { score: 0, notes: "", evidences: [promoted.evidence] },
        "std-9": { score: 0, notes: "", evidences: [] },
      },
      { jobId: "teacher", performanceModelVersion: TEACHER_PERFORMANCE_MODEL.version },
    );
    expect(metricsAfter.executionReadyCriteriaCount).toBe(1);
    expect(metricsAfter.supportingOnlyCriteriaCount).toBe(1);
    expect(Object.keys(MATURITY_FACT_META)).toHaveLength(6);
  });

  // -------------------------------------------------------------------------
  // 4. A07 — Device-Only idb:// Image Pointer Safety
  // -------------------------------------------------------------------------
  it("A07: flags device-only idb:// attachments and never emits broken <img src=\"\"> in HTML or DOCX", () => {
    const idbEvidence = makeBaseEvidence({
      id: "ev-idb-1",
      subEvidenceId: "std-4-sub-2",
      type: "image",
      fileName: "classroom_activity_local.png",
      fileData: "idb://ev-idb-1",
      displayAs: "image",
    });

    const imgState = resolveExportableImageState(idbEvidence);
    expect(imgState.kind).toBe("device_only_blocked");
    if (imgState.kind === "device_only_blocked") {
      expect(imgState.idbKey).toBe("ev-idb-1");
      expect(imgState.labelAr).toContain("مسودة على هذا الجهاز فقط");
    }

    const blockers = findDeviceOnlyExportBlockers(SAMPLE_CRITERIA, {
      "std-4": { score: 0, notes: "", evidences: [idbEvidence] },
    });
    expect(blockers).toHaveLength(1);
    expect(blockers[0]!.evidenceId).toBe("ev-idb-1");

    const snapshot = buildSelectiveExportSnapshot({
      mode: "selective",
      selectedCriterionIds: ["std-4"],
      allCriteria: SAMPLE_CRITERIA,
      criteriaData: { "std-4": { score: 0, notes: "", evidences: [idbEvidence] } },
      personalInfo: {
        name: "أ. نورة",
        school: "ابتدائية البيان",
        department: "وزارة التعليم",
        year: "1448هـ",
        semester: "الأول",
        evaluator: "أ. سارة",
        evaluatorRole: "مديرة المدرسة",
        date: "2026-10-20",
        reportTitle: "شواهد الأداء",
      },
      theme: { id: "default", name: "افتراضي", accent: "#0F766E", borderColor: "#0F766E", headerBg: "#FFFFFF", headerText: "#0F766E" },
      jobTitle: "معلم / معلمة",
    });

    expect(snapshot.deviceOnlyBlockerCount).toBe(1);
    const html = renderSelectiveExportHtml(snapshot);
    expect(html).not.toMatch(/<img[^>]*src=["']\s*["']/i);
    expect(html).not.toContain("idb://");
    expect(html).toContain("مسودة على هذا الجهاز فقط");

    const docxPayload = buildStudioDocxPayloadFromSnapshot(snapshot);
    expect(docxPayload.photos).toBeUndefined(); // idb:// MUST NOT be placed into DOCX photos
    const serializedDocx = JSON.stringify(docxPayload);
    expect(serializedDocx).not.toContain("idb://");
    expect(serializedDocx).toContain("مسودة على هذا الجهاز فقط");
  });

  // -------------------------------------------------------------------------
  // 5. A08 — Honest Recoverable Outbox & Single-Failed-Item Retry Without Duplication
  // -------------------------------------------------------------------------
  it("A08: preserves failed outbox items without claiming cloud success and retries ONLY the selected failed item", async () => {
    const criteriaData: Record<string, CriterionDataLike> = {
      "std-1": {
        score: 0,
        notes: "",
        evidences: [
          makeBaseEvidence({ id: "ev-a", subEvidenceId: "std-1-sub-1", text: "شاهد الانضباط الأول", executionDate: "2026-10-01", materialRole: "execution_proof", countsAsExecutionProof: true }),
          makeBaseEvidence({ id: "ev-b", subEvidenceId: "std-1-sub-2", text: "شاهد المتابعة الثاني", executionDate: "2026-10-02", materialRole: "execution_proof", countsAsExecutionProof: true }),
        ],
      },
      "std-9": {
        score: 0,
        notes: "",
        evidences: [
          makeBaseEvidence({ id: "ev-c", subEvidenceId: "std-9-sub-1", text: "شاهد الروتين الصفي الثالث", executionDate: "2026-10-03", materialRole: "execution_proof", countsAsExecutionProof: true }),
        ],
      },
    };

    const diff = computeEvidenceSyncDiff({
      userId: "teacher-42",
      scopeKey: "personal:teacher",
      jobId: "teacher",
      allCriteria: SAMPLE_CRITERIA,
      criteriaData,
      previousSynced: {},
    });
    expect(diff.operations).toHaveLength(3);

    const executedCalls: string[] = [];
    let nextId = 500;
    // First pass: ev-b fails due to transient network error
    const firstRun = await executeSyncOutbox(diff.operations, {}, {
      async executeEntry(entry) {
        executedCalls.push(entry.localId);
        if (entry.localId === "ev-b") {
          throw new Error("انقطاع مؤقت في الشبكة");
        }
        nextId += 1;
        return { serverAssetId: nextId, standardVersionId: 10 };
      },
    });

    expect(firstRun.allSucceeded).toBe(false);
    expect(firstRun.syncedCount).toBe(2);
    expect(firstRun.failedCount).toBe(1);
    expect(Object.keys(firstRun.nextSyncedMap).sort()).toEqual(["ev-a", "ev-c"]);

    const failedEntry = firstRun.entries.find(e => e.localId === "ev-b");
    expect(failedEntry?.status).toBe("failed");
    expect(failedEntry?.lastError).toContain("انقطاع مؤقت");

    // Second pass: retry ONLY the single failed outboxId — ev-a and ev-c MUST NOT be re-executed or duplicated!
    executedCalls.length = 0;
    const retryRun = await executeSyncOutbox(
      firstRun.entries,
      firstRun.nextSyncedMap,
      {
        async executeEntry(entry) {
          executedCalls.push(entry.localId);
          nextId += 1;
          return { serverAssetId: nextId, standardVersionId: 10 };
        },
      },
      { onlyOutboxId: failedEntry!.outboxId },
    );

    expect(executedCalls).toEqual(["ev-b"]);
    expect(retryRun.allSucceeded).toBe(true);
    expect(retryRun.syncedCount).toBe(1);
    expect(retryRun.failedCount).toBe(0);
    expect(Object.keys(retryRun.nextSyncedMap).sort()).toEqual(["ev-a", "ev-b", "ev-c"]);

    // Per-user + per-scope key partitioning
    expect(getOutboxStorageKey("user-1", "personal:teacher")).not.toBe(
      getOutboxStorageKey("user-2", "personal:teacher"),
    );
  });

  // -------------------------------------------------------------------------
  // 6. A09 — Full Diff Sync Detects Edit, Move, and Unlink (Never Skips Known IDs)
  // -------------------------------------------------------------------------
  it("A09: detects edit (update_content), criterion move (move_criterion), and removal (unlink) for previously synced items", () => {
    const ev1 = makeBaseEvidence({
      id: "ev-sync-1",
      subEvidenceId: "std-1-sub-1",
      text: "النص الأصلي للشاهد الأول",
      executionDate: "2026-10-01",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
    });
    const ev2 = makeBaseEvidence({
      id: "ev-sync-2",
      subEvidenceId: "std-4-sub-1",
      type: "link",
      link: "https://cdn.example.edu/evidence/strategy-session.pdf",
      text: "شاهد استراتيجية التدريس",
      executionDate: "2026-10-02",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
    });
    const ev3 = makeBaseEvidence({
      id: "ev-sync-3",
      subEvidenceId: "std-9-sub-1",
      text: "شاهد سيتم فك ارتباطه لاحقًا",
      executionDate: "2026-10-03",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
    });

    const initialDiff = computeEvidenceSyncDiff({
      userId: "u-9",
      scopeKey: "personal:teacher",
      jobId: "teacher",
      allCriteria: SAMPLE_CRITERIA,
      criteriaData: {
        "std-1": { score: 0, notes: "", evidences: [ev1] },
        "std-4": { score: 0, notes: "", evidences: [ev2] },
        "std-9": { score: 0, notes: "", evidences: [ev3] },
      },
      previousSynced: {},
    });

    const previousSynced: Record<string, SyncedEvidenceSnapshot> = {};
    initialDiff.operations.forEach((op, idx) => {
      previousSynced[op.localId] = {
        localId: op.localId,
        serverAssetId: 800 + idx,
        criterionId: op.criterionId,
        standardKey: op.targetStandardKey ?? null,
        standardVersionId: 20 + idx,
        subEvidenceId: op.subEvidenceId,
        role: op.role,
        contentFingerprint: op.contentFingerprint,
        caption: op.caption,
        observedAt: op.observedAt,
      };
    });

    // Mutate state:
    // - ev-sync-1: edited text
    // - ev-sync-2: moved from std-4 -> std-9 (same text/caption? note caption changes if title changes, so verify move or update+new targetStandardKey)
    // - ev-sync-3: removed from UI (unlinked)
    // - ev-local-idb: device-only pointer
    const nextDiff = computeEvidenceSyncDiff({
      userId: "u-9",
      scopeKey: "personal:teacher",
      jobId: "teacher",
      allCriteria: SAMPLE_CRITERIA,
      criteriaData: {
        "std-1": {
          score: 0,
          notes: "",
          evidences: [{ ...ev1, text: "النص المعدّل بعد التطوير والمراجعة" }],
        },
        "std-4": {
          score: 0,
          notes: "",
          evidences: [
            makeBaseEvidence({ id: "ev-local-idb", subEvidenceId: "std-4-sub-2", type: "image", fileName: "local.png", fileData: "idb://ev-local-idb", text: "" }),
          ],
        },
        "std-9": {
          score: 0,
          notes: "",
          evidences: [{ ...ev2, subEvidenceId: "std-9-sub-1" }],
        },
      },
      previousSynced,
    });

    const opEdit = nextDiff.operations.find(o => o.localId === "ev-sync-1");
    const opMoved = nextDiff.operations.find(o => o.localId === "ev-sync-2");
    const opUnlink = nextDiff.operations.find(o => o.localId === "ev-sync-3");

    expect(opEdit?.action).toBe("update_content");
    expect(opEdit?.textBody).toContain("النص المعدّل");

    // Moving an unchanged link from std-4 -> std-9 MUST emit `move_criterion` reusing serverAssetId (avoiding A53 DuplicateAssetError!)
    expect(opMoved?.action).toBe("move_criterion");
    expect(opMoved?.serverAssetId).toBe(801);
    expect(opMoved?.previousCriterionId).toBe("std-4");
    expect(opMoved?.criterionId).toBe("std-9");
    expect(opMoved?.targetStandardKey).toBe("SA-TEACHER-PERF-09");

    expect(opUnlink?.action).toBe("unlink");
    expect(opUnlink?.serverAssetId).toBe(802);

    expect(nextDiff.deviceOnlySkipped).toHaveLength(1);
    expect(nextDiff.deviceOnlySkipped[0]!.localId).toBe("ev-local-idb");
  });

  // -------------------------------------------------------------------------
  // 7. A20 & X004 — Pure Data-Driven Selective Export + Real Native Editable RTL Word (.docx)
  // -------------------------------------------------------------------------
  it("A20 & X004: exports exact 2 selected criteria without DOM and produces a valid editable RTL Word (.docx) with embedded image", async () => {
    const criteriaData: Record<string, CriterionDataLike> = {
      "std-1": {
        score: 4,
        notes: "غير مختار للتصدير",
        evidences: [makeBaseEvidence({ id: "ev-unsel", subEvidenceId: "std-1-sub-1", text: "محتوى البند الأول غير المختار" })],
      },
      "std-4": {
        score: 5,
        notes: "",
        evidences: [
          makeBaseEvidence({
            id: "ev-sel-4",
            subEvidenceId: "std-4-sub-1",
            type: "image",
            text: "تطبيق استراتيجية المحطات التعليمية في القراءة",
            fileName: "stations_grade3.png",
            fileData: TINY_VALID_PNG_DATA_URL,
            executionDate: "2026-10-15",
            materialRole: "execution_proof",
            countsAsExecutionProof: true,
          }),
        ],
      },
      "std-9": {
        score: 4,
        notes: "",
        evidences: [
          makeBaseEvidence({
            id: "ev-sel-9",
            subEvidenceId: "std-9-sub-1",
            type: "text",
            text: "تطبيق روتين الدخول الهادئ وخفض وقت الانتقال إلى دقيقتين",
            executionDate: "2026-10-16",
            materialRole: "execution_proof",
            countsAsExecutionProof: true,
          }),
        ],
      },
    };

    // Select 2 criteria (std-9 and std-4 passed out of order) — snapshot must preserve canonical order [std-4, std-9]
    const snapshot = buildSelectiveExportSnapshot({
      mode: "selective",
      selectedCriterionIds: ["std-9", "std-4"],
      allCriteria: SAMPLE_CRITERIA,
      criteriaData,
      personalInfo: {
        name: "أ. منى العتيبي",
        school: "ابتدائية الرؤية",
        department: "وزارة التعليم",
        year: "1448هـ",
        semester: "الأول",
        evaluator: "أ. هند الدوسري",
        evaluatorRole: "مديرة المدرسة",
        date: "2026-10-20",
        reportTitle: "تقرير شواهد الأداء الانتقائي",
      },
      theme: { id: "default", name: "الهوية البصرية", accent: "#0F766E", borderColor: "#2EA87A", headerBg: "#FFFFFF", headerText: "#0F766E" },
      jobTitle: "معلم / معلمة",
    });

    expect(snapshot.criteria.map(c => c.criterionId)).toEqual(["std-4", "std-9"]);
    expect(snapshot.deviceOnlyBlockerCount).toBe(0);

    const html = renderSelectiveExportHtml(snapshot);
    expect(html).toContain("التنويع في استراتيجيات التدريس");
    expect(html).toContain("الإدارة الصفية");
    expect(html).not.toContain("محتوى البند الأول غير المختار");

    // X004: Validate DOCX payload against real server schema & generate real .docx binary!
    const docxPayload = buildStudioDocxPayloadFromSnapshot(snapshot);
    const parsed = studioDocxInputSchema.parse(docxPayload);
    expect(parsed.photos).toHaveLength(1);

    const exported = await exportStudioDocx(parsed);
    expect(exported.mimeType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(exported.filename.endsWith(".docx")).toBe(true);

    const zip = await JSZip.loadAsync(Buffer.from(exported.base64, "base64"));
    const docXml = await zip.file("word/document.xml")?.async("string");
    expect(docXml).toBeDefined();
    expect(docXml).toContain("w:bidi");
    expect(docXml).toContain("التنويع في استراتيجيات التدريس");
    expect(docXml).toContain("الإدارة الصفية");
    expect(docXml).not.toContain("محتوى البند الأول غير المختار");

    const mediaFiles = Object.keys(zip.files).filter(f => f.startsWith("word/media/"));
    expect(mediaFiles.length).toBeGreaterThanOrEqual(1);
  });

  // -------------------------------------------------------------------------
  // 8. A37 — Frozen Historical Model Ratings Lock
  // -------------------------------------------------------------------------
  it("A37: locks unversioned and prior-version ratings read-only without restamping moe-ed2", () => {
    const scoredData: Record<string, CriterionDataLike> = {
      "std-1": { score: 4, notes: "", evidences: [] },
    };

    const unversioned = evaluateModelVersionLock({
      jobId: "teacher",
      savedModelVersion: "",
      currentModelVersion: TEACHER_PERFORMANCE_MODEL.version,
      criteriaData: scoredData,
    });
    expect(unversioned.isHistoricalLocked).toBe(true);
    expect(unversioned.isMissingVersion).toBe(true);
    expect(unversioned.bannerTitleAr).toContain("بلا رقم إصدار");

    const priorVersion = evaluateModelVersionLock({
      jobId: "teacher",
      savedModelVersion: "moe-ed1-1446",
      currentModelVersion: TEACHER_PERFORMANCE_MODEL.version,
      criteriaData: scoredData,
    });
    expect(priorVersion.isHistoricalLocked).toBe(true);
    expect(priorVersion.effectiveVersion).toBe("moe-ed1-1446");

    const freshEd2 = evaluateModelVersionLock({
      jobId: "teacher",
      savedModelVersion: TEACHER_PERFORMANCE_MODEL.version,
      currentModelVersion: TEACHER_PERFORMANCE_MODEL.version,
      criteriaData: scoredData,
    });
    expect(freshEd2.isHistoricalLocked).toBe(false);
  });

  // -------------------------------------------------------------------------
  // 9. A50 — Pinned Theme Snapshot Resilience (Fetch Failure vs Upstream Deletion vs Opt-In Upgrade)
  // -------------------------------------------------------------------------
  it("A50: separates theme fetch failure from deletion, preserves pinned snapshots, and surfaces opt-in upgrades", () => {
    const pinned: PinnedThemeSnapshot = {
      id: "db-42",
      name: "قالب المدرسة الرسمي",
      layoutType: "white-header-classic",
      headerBg: "#FFFFFF",
      headerText: "#0F766E",
      accent: "#0F766E",
      borderColor: "#0F766E",
      titleBg: "#0F766E",
      fieldLabelBg: "#0F766E",
      footerBg: "#0F766E",
      tableStyle: false,
    };
    const fallback: PinnedThemeSnapshot = { ...pinned, id: "default", name: "افتراضي", accent: "#1a6b6a" };

    // Case 1: Temporary fetch failure — MUST NOT report deleted!
    const onFetchFail = resolveThemeFromDraft({
      savedThemeSnapshot: pinned,
      savedThemeId: "db-42",
      liveThemes: [],
      themesFetchFailed: true,
      fallbackTheme: fallback,
    });
    expect(onFetchFail.activeTheme.id).toBe("db-42");
    expect(onFetchFail.fetchFailed).toBe(true);
    expect(onFetchFail.themeDeletedUpstream).toBe(false);
    expect(onFetchFail.statusNoticeAr).toContain("القالب لم يُحذف");

    // Case 2: Deleted upstream — keeps pinned snapshot intact
    const onDeleted = resolveThemeFromDraft({
      savedThemeSnapshot: pinned,
      savedThemeId: "db-42",
      liveThemes: [fallback],
      themesFetchFailed: false,
      fallbackTheme: fallback,
    });
    expect(onDeleted.activeTheme.id).toBe("db-42");
    expect(onDeleted.themeDeletedUpstream).toBe(true);
    expect(onDeleted.statusNoticeAr).toContain("تحافظ على لقطة التصميم المثبّتة");

    // Case 3: Upstream template updated — preserves pinned snapshot and offers opt-in upgrade
    const updatedUpstream: PinnedThemeSnapshot = { ...pinned, accent: "#1D4ED8" };
    const onUpdated = resolveThemeFromDraft({
      savedThemeSnapshot: pinned,
      savedThemeId: "db-42",
      liveThemes: [updatedUpstream],
      themesFetchFailed: false,
      fallbackTheme: fallback,
    });
    expect(onUpdated.activeTheme.accent).toBe("#0F766E");
    expect(onUpdated.upgradeAvailable?.accent).toBe("#1D4ED8");
  });

  // -------------------------------------------------------------------------
  // 10. A52 & A24 — Coupled AI Context & Stale Async Selection Guard
  // -------------------------------------------------------------------------
  it("A52 & A24: binds AI context to the actively selected sub-evidence/item (never [0]), discloses filename-only signal, and discards stale replies", () => {
    const ev1 = makeBaseEvidence({ id: "ev-first", subEvidenceId: "std-4-sub-1", text: "محتوى العنصر الأول" });
    const ev2 = makeBaseEvidence({ id: "ev-second", subEvidenceId: "std-4-sub-2", type: "file", fileName: "grade6_math_fractions.pdf", text: "" });

    const ctx = buildCoupledAiContext({
      jobId: "teacher",
      jobTitle: "معلم / معلمة",
      criterion: SAMPLE_CRITERIA[1]!,
      selectedSubEvidenceId: "std-4-sub-2",
      selectedEvidenceId: "ev-second",
      evidences: [ev1, ev2],
      scopeKey: "personal:teacher",
      modelVersion: TEACHER_PERFORMANCE_MODEL.version,
    });

    expect(ctx.subEvidenceId).toBe("std-4-sub-2");
    expect(ctx.subEvidenceName).toBe("عينة عمل مجهّلة");
    expect(ctx.evidenceId).toBe("ev-second");
    expect(ctx.existingContent).not.toContain("محتوى العنصر الأول");
    expect(ctx.signalDisclosureAr).toContain("تنبيه إشارة محدودة");

    // Stale async response guard
    const guard = createAsyncSelectionGuard();
    const token1 = guard.issueToken("personal::std-4::ev-first");
    expect(guard.isStillCurrent(token1)).toBe(true);
    guard.updateCurrentSelection("personal::std-9::ev-other");
    expect(guard.isStillCurrent(token1)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // 11. P2 §2 & §7 End-to-End Centerpiece Journey + Domain Differentiation + Lab A57 + Source Regression Checks
  // -------------------------------------------------------------------------
  it("P2 §2/§7: executes empty -> idea -> dated execution -> unlink-with-gap-report journey, domain differentiation, and A57 lab deficit", () => {
    // 1. All 11 Appendix D coaching examples present with subject differentiation (Grade 3 Reading vs Grade 6 Math)
    expect(TEACHER_DOMAIN_COACHING_EXAMPLES).toHaveLength(11);
    const std4Coaching = TEACHER_DOMAIN_COACHING_EXAMPLES.find(c => c.criterionId === "std-4");
    const grade3Idea = std4Coaching?.differentiationIdeasBySubject?.["القراءة — الصف الثالث الابتدائي"];
    const grade6Idea = std4Coaching?.differentiationIdeasBySubject?.["الرياضيات — الصف السادس الابتدائي"];
    expect(grade3Idea).toBeTruthy();
    expect(grade6Idea).toBeTruthy();
    expect(grade3Idea).not.toBe(grade6Idea);

    // 2. Lab Technician A57 4 usable kits / 6 required groups -> deficit 2, not ready
    const lab = evaluateLabReadinessGap({ requiredGroups: 6, usableKits: 4, hasInventoryReceipt: true, hasOperationalCheck: false });
    expect(lab.deficit).toBe(2);
    expect(lab.ready).toBe(false);
    expect(lab.maxRubricLevel).toBeLessThanOrEqual(2);

    // 3. Practice parts progression & unlink-with-exact-gap-message while preserving original serverAssetId
    const idea = makeBaseEvidence({
      id: "ev-j-1",
      subEvidenceId: "std-4-sub-1",
      text: grade3Idea!,
      materialRole: "supporting_material",
      countsAsExecutionProof: false,
      practiceParts: ["resource"],
    });
    const partsAfterIdea = evaluateCriterionPracticeParts([idea]);
    expect(partsAfterIdea.find(p => p.part === "resource")?.satisfied).toBe(true);
    expect(partsAfterIdea.find(p => p.part === "classroom_use")?.satisfied).toBe(false);

    const exec = makeBaseEvidence({
      id: "ev-j-2",
      type: "file",
      fileName: "sample-g3.pdf",
      subEvidenceId: "std-4-sub-2",
      serverAssetId: 777,
      storageKey: "uploads/u1/sample-g3.pdf",
      artifactOrigin: "owned_upload",
      text: "تنفيذ فعلي لبطاقات القراءة مع الصف الثالث",
      uploadedUrl: "https://cdn.example.edu/redacted/sample-g3.pdf",
      executionDate: "2026-10-19",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      practiceParts: ["classroom_use"],
    });
    const partsAfterExec = evaluateCriterionPracticeParts([idea, exec]);
    expect(partsAfterExec.find(p => p.part === "classroom_use")?.satisfied).toBe(true);
    expect(partsAfterExec.find(p => p.part === "differentiation")?.satisfied).toBe(false);
    expect(partsAfterExec.find(p => p.part === "peer_sharing")?.satisfied).toBe(false);

    // Unlink ONE association -> preserves original serverAssetId (777) and emits exact gap for classroom_use!
    const unlinked = unlinkEvidenceAssociation([idea, exec], "ev-j-2");
    expect(unlinked.remaining).toHaveLength(1);
    expect(unlinked.preservedOriginalAssetId).toBe(777);
    expect(unlinked.newGapMessagesAr.some(m => m.includes("التطبيق الفعلي"))).toBe(true);
  });

  it("Regression guard: PerformanceEvidence.tsx contains zero legacy X002/X005/A07/A08/A20/A52/X004 defects", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/pages/PerformanceEvidence.tsx"),
      "utf8",
    );

    // X002: no array-index lookup into TEACHER_PERFORMANCE_MODEL.criteria
    expect(src).not.toContain("TEACHER_PERFORMANCE_MODEL.criteria[criterionIdx]");
    expect(src).not.toContain("TEACHER_PERFORMANCE_MODEL.criteria[currentCriterionIndex]");
    expect(src).toContain("resolveOfficialCriterionById(");

    // X005: no blind orgsQuery.data[0] auto-fill
    expect(src).not.toContain("orgsQuery.data[0]");
    expect(src).toContain("resolveExplicitWorkspaceScope(");

    // A07: no empty src="" for idb:// pointers
    expect(src).not.toContain("ev.fileData.startsWith('idb://') ? ''");
    expect(src).not.toContain("displayData.startsWith('idb://') ? ''");

    // A20: handleMultiExportPDF uses pure data-driven snapshot (zero single-preview DOM scrape)
    expect(src).not.toContain("exportMultipleReportsToPDF(");
    expect(src).toContain("buildSelectiveExportSnapshot(");
    expect(src).toContain("renderSelectiveExportHtml(");

    // X004: native Word (.docx) export restored via trpc.studio.exportDocx
    expect(src).toContain("trpc.studio.exportDocx.useMutation()");
    expect(src).toContain("buildStudioDocxPayloadFromSnapshot(");

    // A52: no hardcoded [0] subEvidence/evidence in AIAssistantPanel
    expect(src).not.toContain("currentCriterion?.subEvidences?.[0]?.title");
    expect(src).toContain("buildCoupledAiContext(");

    // A08: no premature cloud-success toast before syncCoreWorkspace()
    expect(src).not.toContain('toast.success("تم حفظ البيانات في السحابة بنجاح!");\n        try {\n          await syncCoreWorkspace();');
    expect(src).toContain("executeSyncOutbox(");
    expect(src).toContain("computeEvidenceSyncDiff(");
  });
});

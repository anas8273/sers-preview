import fs from "node:fs";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { describe, expect, it, beforeAll } from "vitest";
import jpeg from "jpeg-js";
import { and, eq, inArray } from "drizzle-orm";
import {
  computeStableContentHash,
  convertHijriToGregorianIso,
  criterionEvidenceCoverage,
  evaluatePortfolioEvidenceEligibility,
  formatGregorianToHijriRiyadh,
  getEvidenceArtifactFingerprint,
  getRiyadhTodayIso,
  parseStrictIsoCalendarDate,
  validateEvidenceDate,
  validateEvidenceForExecution,
} from "../shared/performance-evidence-coverage";
import {
  ARCHIVED_LEGACY_PERFORMANCE_MODELS,
  MOE_GUIDE_ED2_EDITION,
  MOE_GUIDE_ED2_EFFECTIVE_FROM,
  MOE_GUIDE_ED2_VERSION,
  OFFICIAL_MOE_ED2_MODELS,
  OFFICIAL_MOE_ED2_MODELS_LIST,
  TEACHER_PERFORMANCE_MODEL,
} from "../shared/teacher-performance-model";
import { checkBuiltinStandardsDiff } from "../scripts/check-standards-diff";
import {
  computeSeparateCoverageMetrics,
  confirmPostUseExecution,
  invalidateApprovalOnSubstantiveEdit,
  prepareCriteriaDataForCloudSave,
  type CriterionDataLike,
  type CriterionLike,
  type ExtendedEvidenceItem,
} from "../client/src/components/performance-evidence/evidence-lifecycle";
import {
  buildSelectiveExportSnapshot,
  renderSelectiveExportHtml,
} from "../client/src/components/performance-evidence/evidence-selective-export";
import {
  computeEvidenceSyncDiff,
  executePerformanceEvidenceOutboxStep,
  executeSyncOutbox,
  mergeOutboxOperations,
  type PerformanceEvidenceOutboxTransport,
} from "../client/src/components/performance-evidence/evidence-sync-outbox";
import { STANDARDS } from "../client/src/lib/standards-data";
import {
  ACTIVITY_LEADER_STANDARDS,
  COUNSELOR_STANDARDS,
  GIFTED_TEACHER_STANDARDS,
  HEALTH_COUNSELOR_STANDARDS,
  KINDERGARTEN_STANDARDS,
  LAB_TECHNICIAN_STANDARDS,
  PRINCIPAL_STANDARDS,
  SPECIAL_ED_STANDARDS,
  VICE_PRINCIPAL_STANDARDS,
} from "../client/src/lib/all-jobs-standards";
import {
  isSafeLegacyImageSrc,
  legacyCriteriaDataSchema,
  sanitizeCriteriaDataForShareView,
} from "./legacy-input-validation";
import {
  buildPerformanceScopeKey,
  computeSeparatedPerformanceCoverage,
  getPerformanceEvidenceForUser,
  savePerformanceEvidenceForUser,
  type ServerAssetValidationSnapshot,
} from "./performance-evidence-db";
import {
  createAssetForUser,
  createWorkItemForUser,
  linkAssetToWorkForUser,
} from "./domain-db";
import {
  linkAssetToStandardForUser,
  seedOfficialStandardsPacks,
  verifyAssetStandardLinkForUser,
} from "./standards-db";
import {
  resetNotificationRuntimeStateForTests,
  scheduleContextualReminderForUser,
  updateNotificationPreferencesForUser,
} from "./notification-db";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import {
  assets,
  assetStandardLinks,
  memberships,
  organizations,
  standardVersions,
  workAssetLinks,
} from "../drizzle/domain-core";
import { auditLogs, portfolios, users } from "../drizzle/schema";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";

const TEACHER_CRITERIA_11: CriterionLike[] = STANDARDS.map(s => ({
  id: s.id,
  title: s.title,
  maxScore: 5,
  description: s.title,
  subEvidences: s.items.map(item => ({ id: item.id, title: item.text, description: "" })),
}));

const DEFAULT_THEME = {
  id: "official",
  name: "الهوية البصرية تدرج",
  accent: "#1a6b6a",
  borderColor: "#2ea87a",
  headerBg: "#ffffff",
  headerText: "#1a6b6a",
};

const DEFAULT_INFO = {
  name: "أ. نورة العتيبي",
  school: "ابتدائية البيان النموذجية",
  department: "إدارة تعليم الرياض",
  year: "1448هـ",
  semester: "الأول",
  evaluator: "أ. سارة القحطاني",
  evaluatorRole: "مديرة المدرسة",
  date: "2026-10-15",
  reportTitle: "ملف شواهد الأداء الوظيفي",
  performanceModelVersion: MOE_GUIDE_ED2_VERSION,
};

function makeDeterministicJpegDataUrl(size: number, seed = 99): string {
  let s = seed >>> 0;
  const bytes = Buffer.alloc(size * size * 4);
  for (let i = 0; i < bytes.length; i += 1) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    bytes[i] = i % 4 === 3 ? 255 : s >>> 24;
  }
  const encoded = jpeg.encode({ width: size, height: size, data: bytes }, 70).data;
  return `data:image/jpeg;base64,${encoded.toString("base64")}`;
}

function makeEvidence(overrides: Partial<ExtendedEvidenceItem> = {}): ExtendedEvidenceItem {
  return {
    id: `ev-${Math.random().toString(36).slice(2, 8)}`,
    subEvidenceId: "std-1-item-1",
    type: "image",
    text: "",
    link: "",
    fileData: null,
    fileName: "IMG_test.jpg",
    displayAs: "image",
    formData: {},
    status: "draft",
    lifecycleStatus: "saved_locally",
    materialRole: "supporting_material",
    countsAsExecutionProof: false,
    applied: false,
    originalPreserved: true,
    priority: "essential",
    keywords: [],
    showBarcode: true,
    ...overrides,
  };
}

function extractBlock(src: string, from: string, to: string, after = ""): string {
  const pivot = src.indexOf(after);
  const a = src.indexOf(from, pivot);
  const b = src.indexOf(to, a + from.length);
  if (pivot < 0 || a < 0 || b < 0) {
    throw new Error(`Failed to extract block from "${from}" to "${to}"`);
  }
  return src.slice(a, b);
}

describe("SERS R7.4 — Evidence & Core Integrity Suite (R74-E01 .. R74-E11)", () => {
  // -------------------------------------------------------------------------
  // R74-E01: 11 raw images without practice -> 0/0; confirm 1 -> 1/0
  // -------------------------------------------------------------------------
  it("R74-E01: keeps 11 raw images (filename-only / device-only / unapplied / no-file) at [0, 0] and advances to [1, 0] upon confirming 1 valid practice", () => {
    const sampleImg = makeDeterministicJpegDataUrl(180, 77);
    const rawMap: Record<string, CriterionDataLike> = {};
    for (let i = 0; i < TEACHER_CRITERIA_11.length; i += 1) {
      const c = TEACHER_CRITERIA_11[i]!;
      rawMap[c.id] = {
        score: 0,
        notes: "",
        evidences: [
          makeEvidence({
            id: `raw-${i + 1}`,
            subEvidenceId: c.subEvidences[0]!.id,
            fileName: `IMG_${100 + i}.jpg`,
            text: `IMG_${100 + i}.jpg`,
            fileData: sampleImg,
          }),
        ],
        customSubEvidences: [],
      };
    }

    // All 4 check-images.mjs variants yield [0, 0]
    for (const variant of ["only-filename-inline", "device-only", "not-applied", "no-file"] as const) {
      const cloned: Record<string, CriterionDataLike> = structuredClone(rawMap);
      for (const cData of Object.values(cloned)) {
        const e = cData.evidences[0]!;
        if (variant === "device-only") e.fileData = `idb://${e.id}`;
        if (variant === "not-applied") e.applied = false;
        if (variant === "no-file") e.fileData = null;
      }
      const metrics = computeSeparateCoverageMetrics(TEACHER_CRITERIA_11, cloned, {
        jobId: "teacher",
        performanceModelVersion: MOE_GUIDE_ED2_VERSION,
      });
      expect([metrics.executionReadyCriteriaCount, metrics.internallyApprovedCriteriaCount]).toEqual([0, 0]);
    }

    // Confirm 1 valid practice -> [1, 0] (never approved until reviewer decides)
    const promoted = confirmPostUseExecution(rawMap["std-1"]!.evidences[0]!, {
      executionDate: "2026-10-15",
      contextNote: "نُفذ نشاط القراءة المتدرجة مع طلاب الصف الخامس وتوثيق مشاركة الطلاب في الجلسة",
    });
    expect(promoted.ok).toBe(true);
    if (!promoted.ok) throw new Error("Expected confirmation to succeed");

    rawMap["std-1"]!.evidences[0] = promoted.evidence;
    const afterMetrics = computeSeparateCoverageMetrics(TEACHER_CRITERIA_11, rawMap, {
      jobId: "teacher",
      performanceModelVersion: MOE_GUIDE_ED2_VERSION,
    });
    expect(afterMetrics.executionReadyCriteriaCount).toBe(1);
    expect(afterMetrics.internallyApprovedCriteriaCount).toBe(0);
  });

  // -------------------------------------------------------------------------
  // R74-E02 & R74-E04: Unified eligibility, multi-criterion justification,
  // same-filename different-bytes, and selective export order/subset invariance
  // -------------------------------------------------------------------------
  it("R74-E02 & R74-E04: unifies gapAnalysis, separateCoverageMetrics, and selective export; supports justified multi-criterion reuse and distinguishes two different files with the same filename", () => {
    const imgA = makeDeterministicJpegDataUrl(180, 101);
    const imgB = makeDeterministicJpegDataUrl(180, 202); // genuinely different bytes, SAME filename & size!
    expect(imgA).not.toBe(imgB);

    const repeated11: Record<string, CriterionDataLike> = {};
    for (let i = 0; i < TEACHER_CRITERIA_11.length; i += 1) {
      const c = TEACHER_CRITERIA_11[i]!;
      const raw = makeEvidence({
        id: `dup-${i + 1}`,
        subEvidenceId: c.subEvidences[0]!.id,
        fileName: "IMG_test.jpg",
        fileData: imgA,
      });
      const confirmed = confirmPostUseExecution(raw, {
        executionDate: "2026-10-15",
        contextNote: "نُفذ نشاط القراءة مع طلاب الصف الخامس وتوثيق مشاركة الطلاب في الجلسة",
      });
      if (!confirmed.ok) throw new Error(confirmed.errorAr);
      repeated11[c.id] = { score: 0, notes: "", evidences: [confirmed.evidence], customSubEvidences: [] };
    }

    // 1. Unified engine: 1/11 across computeSeparateCoverageMetrics AND criterionEvidenceCoverage (gapAnalysis)
    const unified = evaluatePortfolioEvidenceEligibility(TEACHER_CRITERIA_11, repeated11);
    const sepMetrics = computeSeparateCoverageMetrics(TEACHER_CRITERIA_11, repeated11, { jobId: "teacher" });
    let gapCovered = 0;
    let gapTotalEv = 0;
    for (const c of TEACHER_CRITERIA_11) {
      const cov = criterionEvidenceCoverage(repeated11[c.id]?.evidences, {
        criterionId: c.id,
        criterionTitle: c.title,
        allCriteria: TEACHER_CRITERIA_11,
        criteriaData: repeated11,
      });
      gapTotalEv += cov.count;
      if (cov.status === "complete") gapCovered += 1;
    }
    expect(unified.executionReadyCriteriaCount).toBe(1);
    expect(sepMetrics.executionReadyCriteriaCount).toBe(1);
    expect(gapCovered).toBe(1);
    expect(gapTotalEv).toBe(1);

    // 2. Selective export subset & reorder invariance (R74-E04)
    const pairExport = buildSelectiveExportSnapshot({
      mode: "selective",
      selectedCriterionIds: ["std-1", "std-2"],
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: repeated11,
      personalInfo: DEFAULT_INFO,
      theme: DEFAULT_THEME,
      jobTitle: "معلم / معلمة",
    });
    const singleSecondExport = buildSelectiveExportSnapshot({
      mode: "selective",
      selectedCriterionIds: ["std-2"],
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: repeated11,
      personalInfo: DEFAULT_INFO,
      theme: DEFAULT_THEME,
      jobTitle: "معلم / معلمة",
    });
    const reversedCriteria = [...TEACHER_CRITERIA_11].reverse();
    const reversedExport = buildSelectiveExportSnapshot({
      mode: "selective",
      selectedCriterionIds: ["std-2", "std-1"],
      allCriteria: reversedCriteria,
      criteriaData: repeated11,
      personalInfo: DEFAULT_INFO,
      theme: DEFAULT_THEME,
      jobTitle: "معلم / معلمة",
    });

    expect(pairExport.criteria[0]!.executionProofCount).toBe(1);
    expect(pairExport.criteria[1]!.executionProofCount).toBe(0);
    expect(singleSecondExport.criteria[0]!.executionProofCount).toBe(0); // NEVER flips 0 -> 1!
    expect(reversedExport.criteria.find(c => c.criterionId === "std-2")!.executionProofCount).toBe(0);
    expect(reversedExport.criteria.find(c => c.criterionId === "std-1")!.executionProofCount).toBe(1);

    // Excluded item MUST NOT show positive badges ("تنفيذ موثّق", "جاهز للعرض", "اعتماد داخلي")
    const excludedLabels = singleSecondExport.criteria[0]!.evidences[0]!.maturityLabelsAr;
    expect(excludedLabels).not.toContain("تنفيذ موثّق");
    expect(excludedLabels).not.toContain("جاهز للعرض");
    expect(excludedLabels).not.toContain("اعتماد داخلي");
    expect(excludedLabels).toContain("مكرر دون تعليل مستقل للبند");
    expect(singleSecondExport.criteria[0]!.evidences[0]!.exclusionReasonCode).toBe(
      "duplicate_artifact_without_independent_rationale",
    );

    // 3. Legitimate multi-criterion reuse WITH independent documented rationale -> BOTH count (2/11)
    const justifiedMap: Record<string, CriterionDataLike> = {
      "std-1": repeated11["std-1"]!,
      "std-2": {
        score: 0,
        notes: "",
        customSubEvidences: [],
        evidences: [
          {
            ...repeated11["std-2"]!.evidences[0]!,
            multiCriterionLinks: [
              {
                criterionId: "std-2",
                subEvidenceId: "std-2-item-1",
                rationale:
                  "عُرضت نتائج تطبيق نشاط القراءة في لقاء مجتمع التعلم المهني للزملاء لمشاركة التجربة وتطوير الأداة",
                role: "execution_proof",
                confirmedByUser: true,
              },
            ],
          },
        ],
      },
    };
    const justifiedMetrics = computeSeparateCoverageMetrics(TEACHER_CRITERIA_11, justifiedMap, {
      jobId: "teacher",
    });
    expect(justifiedMetrics.executionReadyCriteriaCount).toBe(2);

    // 4. Two genuinely DIFFERENT files sharing the EXACT SAME filename (`IMG_test.jpg`) -> BOTH count (2/11)
    const confirmedA = confirmPostUseExecution(
      makeEvidence({ id: "diff-a", fileName: "IMG_test.jpg", fileData: imgA }),
      { executionDate: "2026-10-15", contextNote: "توثيق نشاط القراءة المتدرجة للصف الخامس أ" },
    );
    const confirmedB = confirmPostUseExecution(
      makeEvidence({ id: "diff-b", fileName: "IMG_test.jpg", fileData: imgB }),
      { executionDate: "2026-10-15", contextNote: "توثيق نشاط القراءة المتدرجة للصف الخامس أ" },
    );
    if (!confirmedA.ok || !confirmedB.ok) throw new Error("Expected both confirmations to pass");
    expect(getEvidenceArtifactFingerprint(confirmedA.evidence)).not.toBe(
      getEvidenceArtifactFingerprint(confirmedB.evidence),
    );
    const twoDifferentFilesMetrics = computeSeparateCoverageMetrics(
      TEACHER_CRITERIA_11,
      {
        "std-1": { score: 0, notes: "", evidences: [confirmedA.evidence], customSubEvidences: [] },
        "std-2": { score: 0, notes: "", evidences: [confirmedB.evidence], customSubEvidences: [] },
      },
      { jobId: "teacher" },
    );
    expect(twoDifferentFilesMetrics.executionReadyCriteriaCount).toBe(2);
  });

  // -------------------------------------------------------------------------
  // R74-E03 (Unit/Outbox): Repeated 11 copies never inflate execution 1 -> 11
  // -------------------------------------------------------------------------
  it("R74-E03 (outbox): deduplicates 11 identical repeated copies into 1 server asset, preserves before===after===1, and supports real file upload preservation", async () => {
    const imgA = makeDeterministicJpegDataUrl(160, 55);
    const project: Record<string, CriterionDataLike> = {};
    for (let i = 0; i < TEACHER_CRITERIA_11.length; i += 1) {
      const c = TEACHER_CRITERIA_11[i]!;
      const confirmed = confirmPostUseExecution(
        makeEvidence({ id: `upload-${i}`, subEvidenceId: c.subEvidences[0]!.id, fileData: imgA }),
        {
          executionDate: "2026-10-15",
          contextNote: "نُفذ نشاط القراءة مع طلاب الصف الخامس وتوثيق مشاركة الطلاب في الجلسة",
        },
      );
      if (!confirmed.ok) throw new Error(confirmed.errorAr);
      project[c.id] = { score: 0, notes: "", evidences: [confirmed.evidence], customSubEvidences: [] };
    }

    const beforeCount = computeSeparateCoverageMetrics(TEACHER_CRITERIA_11, project, {
      jobId: "teacher",
    }).executionReadyCriteriaCount;
    expect(beforeCount).toBe(1);

    const diff = computeEvidenceSyncDiff({
      userId: "u-r74",
      scopeKey: "personal/1448",
      jobId: "teacher",
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: project,
      previousSynced: {},
    });
    const ops = mergeOutboxOperations([], diff.operations);
    const createdByKey = new Map<string, number>();
    let uploadFileCalls = 0;

    const transport: PerformanceEvidenceOutboxTransport = {
      workItemId: 10,
      ownerType: "personal",
      uploadFileAsset: async input => {
        uploadFileCalls += 1;
        if (!createdByKey.has(input.idempotencyKey)) {
          createdByKey.set(input.idempotencyKey, 2000 + createdByKey.size);
        }
        return { id: createdByKey.get(input.idempotencyKey)! };
      },
      createAsset: async input => {
        if (!createdByKey.has(input.idempotencyKey!)) {
          createdByKey.set(input.idempotencyKey!, 2000 + createdByKey.size);
        }
        return { id: createdByKey.get(input.idempotencyKey!)! };
      },
      linkAssetToWork: async () => ({ linked: true }),
      unlinkAssetFromWork: async () => ({ unlinked: true }),
      resolveStandardVersionId: async key => Number(key?.split("-").at(-1) ?? 1),
      linkAssetToStandard: async x => ({ standardVersionId: x.standardVersionId }),
      unlinkAssetFromStandard: async () => ({ unlinked: true }),
    };

    const run = await executeSyncOutbox(ops, {}, {
      executeEntry: (entry, onProgress) =>
        executePerformanceEvidenceOutboxStep(entry, transport, onProgress),
    });
    expect(run.allSucceeded).toBe(true);
    expect(createdByKey.size).toBe(1);
    expect(uploadFileCalls).toBe(1); // Only 1 real file upload for 11 identical copies!

    // Attach returned serverAssetId to UI state -> execution count MUST remain 1 (NOT 11!)
    const afterProject: Record<string, CriterionDataLike> = structuredClone(project);
    for (const cData of Object.values(afterProject)) {
      for (const ev of cData.evidences) {
        ev.serverAssetId = run.nextSyncedMap[ev.id]?.serverAssetId;
      }
    }
    const afterCount = computeSeparateCoverageMetrics(TEACHER_CRITERIA_11, afterProject, {
      jobId: "teacher",
    }).executionReadyCriteriaCount;
    expect(afterCount).toBe(1);

    // Repeat save produces 0 new creates
    const repeat = computeEvidenceSyncDiff({
      userId: "u-r74",
      scopeKey: "personal/1448",
      jobId: "teacher",
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: afterProject,
      previousSynced: run.nextSyncedMap,
    });
    expect(repeat.operations.filter(o => o.action === "create")).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // R74-E05 & R74-E06: 100k/200k boundary round-trips, IDB persistence,
  // storage failure notice, and strict legacyEvidenceItemSchema separation
  // -------------------------------------------------------------------------
  it("R74-E05 & R74-E06: preserves all 5 image references across <100k, =100k, 100k..200k, =200k, >200k boundaries, strips _hadFile & idb:// before server save, and surfaces storage failure honestly", async () => {
    const pageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/pages/PerformanceEvidence.tsx"),
      "utf8",
    ).replace(/\r\n?/g, "\n");

    const serializeFn = Function(
      `${stripTypeScriptTypes(extractBlock(pageSrc, "function serializeState(", "function saveStateToStorage("))}\nreturn serializeState;`,
    )() as (data: any) => string;

    const createEmptyFn = Function(
      `${stripTypeScriptTypes(`${extractBlock(pageSrc, "function createEmptyEvidence(", "\n}")}\n}`)}\nreturn createEmptyEvidence;`,
    )() as (subId: string) => ExtendedEvidenceItem;

    const uploadBlock = extractBlock(
      pageSrc,
      "const evId =",
      "addEvidenceToCriterion(criterionId, newEv);",
      "const handleFileUpload =",
    );
    const uploadFn = Function(
      "createEmptyEvidence",
      `${stripTypeScriptTypes(
        `async function upload(file, subEvidenceId, processedData, saveFileToIDB) { const isImage = true, isVideo = false;\n${uploadBlock}\nreturn newEv; }`,
      )}\nreturn upload;`,
    )(createEmptyFn) as (
      file: { name: string; type: string },
      subId: string,
      data: string,
      saveIdb: (rec: { id: string; data: string; fileName: string; fileType: string }) => Promise<void>,
    ) => Promise<ExtendedEvidenceItem>;

    const restoreBlock = extractBlock(
      pageSrc,
      "const allCrit = [...job.criteria",
      "setCriteriaData(merged);",
      "if (saved.criteriaData)",
    );
    const restoreFn = Function(
      `${stripTypeScriptTypes(`function restore(job, saved) { ${restoreBlock}\nreturn merged; }`)}\nreturn restore;`,
    )() as (job: { criteria: CriterionLike[] }, saved: any) => Record<string, CriterionDataLike>;

    // Build exact boundary fixtures: <100k, ===100k, 142k (between 100k and 200k), ===200k, >200k
    const makeExactLengthDataUrl = (targetLen: number, seedChar: string) => {
      const prefix = "data:image/jpeg;base64,";
      const bodyLen = targetLen - prefix.length;
      const paddedBodyLen = bodyLen - (bodyLen % 4);
      const body = seedChar.repeat(paddedBodyLen).padEnd(bodyLen, "A");
      return prefix + body;
    };

    const boundaryCases = [
      { label: "under-100k", url: makeDeterministicJpegDataUrl(230, 11) },
      { label: "exact-100k", url: makeExactLengthDataUrl(100_000, "B") },
      { label: "mid-142k", url: makeDeterministicJpegDataUrl(300, 33) },
      { label: "exact-200k", url: makeExactLengthDataUrl(200_000, "C") },
      { label: "over-200k", url: makeDeterministicJpegDataUrl(365, 55) },
    ];
    expect(boundaryCases[0]!.url.length).toBeLessThan(100_000);
    expect(boundaryCases[1]!.url.length).toBe(100_000);
    expect(boundaryCases[2]!.url.length).toBeGreaterThan(100_000);
    expect(boundaryCases[2]!.url.length).toBeLessThan(200_000);
    expect(boundaryCases[3]!.url.length).toBe(200_000);
    expect(boundaryCases[4]!.url.length).toBeGreaterThan(200_000);

    const idbStore = new Map<string, { data: string; fileName: string; fileType: string }>();
    const criteriaData: Record<string, CriterionDataLike> = {};

    for (let i = 0; i < boundaryCases.length; i += 1) {
      const bc = boundaryCases[i]!;
      const crit = TEACHER_CRITERIA_11[i]!;
      const ev = await uploadFn(
        { name: `photo_${i + 1}.jpg`, type: "image/jpeg" },
        crit.subEvidences[0]!.id,
        bc.url,
        async rec => {
          idbStore.set(rec.id, { data: rec.data, fileName: rec.fileName, fileType: rec.fileType });
        },
      );
      criteriaData[crit.id] = { score: 0, notes: "", evidences: [ev], customSubEvidences: [] };
    }

    // 1. Local reload BEFORE cloud save: ALL 5 references preserved + ZERO `_hadFile`
    const serialized = serializeFn({
      step: "dashboard",
      jobId: "teacher",
      themeId: "default",
      criteriaData,
      personalInfo: DEFAULT_INFO,
      customCriteria: [],
      currentCriterionIndex: 0,
      activeTab: "criteria",
      expandedSubEvidence: null,
    });
    const restored = restoreFn({ criteria: TEACHER_CRITERIA_11 }, JSON.parse(serialized));
    for (let i = 0; i < boundaryCases.length; i += 1) {
      const crit = TEACHER_CRITERIA_11[i]!;
      const originalEv = criteriaData[crit.id]!.evidences[0]!;
      const restoredEv = restored[crit.id]!.evidences[0]!;
      expect(Object.hasOwn(restoredEv, "_hadFile")).toBe(false);
      expect(
        restoredEv.fileData === boundaryCases[i]!.url ||
          restoredEv.fileData === `idb://${originalEv.id}`,
      ).toBe(true);
    }

    // 2. Strict server schema checks (R74-E06): rejects `_hadFile` AND rejects raw `idb://`
    expect(isSafeLegacyImageSrc("idb://ev-synthetic")).toBe(false);
    expect(
      legacyCriteriaDataSchema.safeParse({
        "std-1": {
          score: 0,
          notes: "",
          evidences: [{ id: "e1", type: "image", fileData: "idb://e1" }],
        },
      }).success,
    ).toBe(false);
    expect(
      legacyCriteriaDataSchema.safeParse({
        "std-1": {
          score: 0,
          notes: "",
          evidences: [{ id: "e1", type: "image", fileData: null, _hadFile: true }],
        },
      }).success,
    ).toBe(false);

    // 3. prepareCriteriaDataForCloudSave resolves all 5 images cleanly for strict server save (0 idb://, 0 _hadFile)
    const prepared = await prepareCriteriaDataForCloudSave(restored, {
      getIdbFile: async id => idbStore.get(id) ?? null,
    });
    expect(prepared.unresolvedLocalFiles).toHaveLength(0);
    expect(prepared.resolvedIdbCount).toBe(4); // 4 idb:// items resolved + 1 inline = 5/5!
    const zodResult = legacyCriteriaDataSchema.safeParse(prepared.criteriaData);
    expect(zodResult.success).toBe(true);
    for (let i = 0; i < boundaryCases.length; i += 1) {
      const crit = TEACHER_CRITERIA_11[i]!;
      const savedEv = prepared.criteriaData[crit.id]!.evidences[0]!;
      expect(savedEv.fileData).toBe(boundaryCases[i]!.url);
    }

    // 4. Simulated IndexedDB failure / missing local bytes -> explicit unresolvedLocalFiles (NO false saved claim, NO raw idb:// sent!)
    const failedCloudPrep = await prepareCriteriaDataForCloudSave(restored, {
      getIdbFile: async () => null,
    });
    expect(failedCloudPrep.unresolvedLocalFiles).toHaveLength(4);
    expect(legacyCriteriaDataSchema.safeParse(failedCloudPrep.criteriaData).success).toBe(true);
    expect(JSON.stringify(failedCloudPrep.criteriaData)).not.toContain("idb://");

    // 5. Public share view sanitizer also strips legacy `_hadFile`
    const shareSafe = sanitizeCriteriaDataForShareView({
      "std-1": { evidences: [{ id: "e1", type: "image", fileData: "idb://e1", _hadFile: true }] },
    }) as Record<string, any>;
    expect(shareSafe["std-1"].evidences[0]._hadFile).toBeUndefined();
    expect(shareSafe["std-1"].evidences[0].fileData).toBeNull();
  });

  // -------------------------------------------------------------------------
  // R74-E07 & R74-E08 (Unit): Per-asset approval, lost source, workAssetLinks parity,
  // and dropping approval on substantive edit
  // -------------------------------------------------------------------------
  it("R74-E07 & R74-E08: enforces strict per-asset approval, invalidates lost-source approval, honors workAssetLinks, and drops approval on edit", () => {
    const standardKey = "SA-TEACHER-PERF-01";
    const validNote = "نُفذ نشاط القراءة مع طلاب الصف الخامس وتوثيق مشاركة الطلاب في الجلسة";

    const a1Withdrawn: ServerAssetValidationSnapshot = {
      id: 1,
      kind: "file",
      title: "IMG_01.pdf",
      storageKey: "uploads/test/IMG_01.pdf",
      metadata: { text: validNote, status: "withdrawn" },
    };
    const a1Supporting: ServerAssetValidationSnapshot = {
      id: 1,
      kind: "file",
      title: "IMG_01.pdf",
      storageKey: "uploads/test/IMG_01.pdf",
      metadata: { text: validNote },
    };
    const a2PendingFilenameOnly: ServerAssetValidationSnapshot = {
      id: 2,
      kind: "file",
      title: "IMG_02.pdf",
      storageKey: "uploads/test/IMG_02.pdf",
      metadata: { text: "IMG_02.pdf" },
    };
    const a3IndependentHealthy: ServerAssetValidationSnapshot = {
      id: 3,
      kind: "file",
      title: "reading_proof_v1.pdf",
      storageKey: "uploads/test/reading_proof_v1.pdf",
      metadata: { text: validNote, executionDate: "2026-10-15" },
    };

    // Full per-asset matrix: withdrawn/supporting verified + pending filename-only MUST yield [0, 0]
    for (const firstKind of ["withdrawn", "supporting_material"] as const) {
      for (const ids of [[1], [2], [1, 2]]) {
        const res = computeSeparatedPerformanceCoverage({
          modelKey: "teacher",
          ratings: {},
          assetLinks: ids.map(id => ({
            standardKey,
            assetId: id,
            role: id === 1 && firstKind === "supporting_material" ? "supporting_material" : "execution_proof",
          })),
          assetById: new Map(
            ids.map(id => [
              id,
              id === 1 ? (firstKind === "withdrawn" ? a1Withdrawn : a1Supporting) : a2PendingFilenameOnly,
            ]),
          ),
          verifiedStandardKeys: new Set(ids.includes(1) ? [standardKey] : []),
          linkVerificationByAssetStandard: new Map(
            ids.map(id => [`${id}:${standardKey}`, id === 1 ? "verified" : "pending_review"]),
          ),
        });
        expect({ firstKind, ids, execution: res.coveredCriteriaCount, approved: res.verifiedCount }).toEqual({
          firstKind,
          ids,
          execution: 0,
          approved: 0,
        });
      }
    }

    // Independent healthy verified asset #3 stays [1, 1] even alongside withdrawn #1 & pending #2!
    const withHealthy = computeSeparatedPerformanceCoverage({
      modelKey: "teacher",
      ratings: {},
      assetLinks: [
        { standardKey, assetId: 1, role: "execution_proof" },
        { standardKey, assetId: 2, role: "execution_proof" },
        { standardKey, assetId: 3, role: "execution_proof" },
      ],
      assetById: new Map([
        [1, a1Withdrawn],
        [2, a2PendingFilenameOnly],
        [3, a3IndependentHealthy],
      ]),
      linkVerificationByAssetStandard: new Map([
        [`1:${standardKey}`, "verified"],
        [`2:${standardKey}`, "pending_review"],
        [`3:${standardKey}`, "verified"],
      ]),
    });
    expect(withHealthy.coveredCriteriaCount).toBe(1);
    expect(withHealthy.verifiedCount).toBe(1);

    // workAssetLinks parity: rejected/supporting on workAssetLinks invalidates execution & approval
    const workRejected = computeSeparatedPerformanceCoverage({
      modelKey: "teacher",
      ratings: {},
      assetLinks: [{ standardKey, assetId: 3, role: "execution_proof" }],
      assetById: new Map([[3, a3IndependentHealthy]]),
      linkVerificationByAssetStandard: new Map([[`3:${standardKey}`, "verified"]]),
      workLinkByAssetId: new Map([[3, { role: "execution_proof", verificationStatus: "rejected_relevance" }]]),
    });
    expect(workRejected.coveredCriteriaCount).toBe(0);
    expect(workRejected.verifiedCount).toBe(0);

    // Lost source approval on client MUST yield [0, 0]
    const validConfirmed = confirmPostUseExecution(
      makeEvidence({ id: "ev-lost", fileData: makeDeterministicJpegDataUrl(120, 7) }),
      { executionDate: "2026-10-15", contextNote: validNote },
    );
    if (!validConfirmed.ok) throw new Error(validConfirmed.errorAr);
    const approvedHealthy: ExtendedEvidenceItem = {
      ...validConfirmed.evidence,
      internalApprovalDecision: "approved",
      lifecycleStatus: "accepted_internally",
      assetVersion: 1,
      approvedVersion: 1,
    };
    const lostSource: ExtendedEvidenceItem = {
      ...approvedHealthy,
      fileData: null,
    };
    const lostMetrics = computeSeparateCoverageMetrics(
      TEACHER_CRITERIA_11,
      { "std-1": { score: 0, notes: "", evidences: [lostSource], customSubEvidences: [] } },
      { jobId: "teacher" },
    );
    expect([lostMetrics.executionReadyCriteriaCount, lostMetrics.internallyApprovedCriteriaCount]).toEqual([0, 0]);

    // Editing an approved version drops prior approval immediately (R74-E08)
    const edited = invalidateApprovalOnSubstantiveEdit(approvedHealthy, {
      text: "تم تعديل وصف الشاهد بعد الاعتماد السابق لإضافة تفاصيل جديدة",
    });
    expect(edited.approvalDropped).toBe(true);
    expect(edited.evidence.internalApprovalDecision).toBe("pending");
    expect(edited.evidence.assetVersion).toBe(2);
    expect(edited.evidence.approvedVersion).toBeNull();
    const afterEditMetrics = computeSeparateCoverageMetrics(
      TEACHER_CRITERIA_11,
      { "std-1": { score: 0, notes: "", evidences: [edited.evidence], customSubEvidences: [] } },
      { jobId: "teacher" },
    );
    expect([afterEditMetrics.executionReadyCriteriaCount, afterEditMetrics.internallyApprovedCriteriaCount]).toEqual([1, 0]);
  });

  // -------------------------------------------------------------------------
  // R74-E09: Strict Calendar Dates, Leap Year, Asia/Riyadh Timezone,
  // Planning vs Execution, and Hijri Conversion
  // -------------------------------------------------------------------------
  it("R74-E09: validates calendar dates, leap years, Asia/Riyadh today boundary, planning-only future dates, and Hijri Umm al-Qura conversion", () => {
    const fixedNowUtc = new Date("2026-10-14T21:30:00Z"); // Already 2026-10-15 00:30 in Asia/Riyadh!
    expect(getRiyadhTodayIso(fixedNowUtc)).toBe("2026-10-15");

    // Execution mode: accepts Riyadh today + past + leap year 2024-02-29
    expect(validateEvidenceDate("2026-10-15", { mode: "execution", now: fixedNowUtc }).valid).toBe(true);
    expect(validateEvidenceDate("2024-02-29", { mode: "execution", now: fixedNowUtc }).valid).toBe(true);

    // Execution mode: rejects empty, non-date, SQL tail, impossible calendar dates, non-leap 2026-02-29, and future dates
    for (const bad of ["", "   ", "not-a-date", "2026-02-31", "2026-02-29", "2026-04-31", "2026-10-15; DROP TABLE", "2026-10-16", "2099-01-01"]) {
      const check = validateEvidenceDate(bad, { mode: "execution", now: fixedNowUtc });
      expect(check.valid, `Expected execution date "${bad}" to be rejected`).toBe(false);
    }
    expect(parseStrictIsoCalendarDate("2026-02-31").valid).toBe(false);

    // Planning mode: allows valid future dates, STILL rejects impossible/malformed dates
    expect(validateEvidenceDate("2099-01-01", { mode: "planning", now: fixedNowUtc }).valid).toBe(true);
    expect(validateEvidenceDate("2026-10-16", { mode: "planning", now: fixedNowUtc }).valid).toBe(true);
    expect(validateEvidenceDate("2026-02-31", { mode: "planning", now: fixedNowUtc }).valid).toBe(false);
    expect(validateEvidenceDate("2026-02-29", { mode: "planning", now: fixedNowUtc }).valid).toBe(false);
    expect(validateEvidenceDate("not-a-date", { mode: "planning", now: fixedNowUtc }).valid).toBe(false);

    // confirmPostUseExecution & validateEvidenceForExecution reject invalid dates end-to-end
    const baseEv = makeEvidence({ id: "ev-date", fileData: makeDeterministicJpegDataUrl(100, 12) });
    for (const bad of ["", "2026-02-31", "2026-02-29", "not-a-date", "2099-01-01"]) {
      const res = confirmPostUseExecution(baseEv, {
        executionDate: bad,
        contextNote: "نُفذ نشاط القراءة مع طلاب الصف الخامس وتوثيق مشاركة الطلاب في الجلسة",
      });
      expect(res.ok).toBe(false);
      // Even if forced directly on the object, validateEvidenceForExecution rejects it
      const directValidation = validateEvidenceForExecution({
        ...baseEv,
        status: "verified_execution",
        materialRole: "execution_proof",
        countsAsExecutionProof: true,
        applied: true,
        text: "نُفذ نشاط القراءة مع طلاب الصف الخامس وتوثيق مشاركة الطلاب في الجلسة",
        executionDate: bad || null,
      });
      expect(directValidation.eligibleForExecutionReadiness).toBe(false);
    }

    // Hijri Umm al-Qura conversion round-trip + Arabic-Indic digits + impossible Hijri rejection
    const hijri = formatGregorianToHijriRiyadh("2026-10-15");
    expect(hijri).not.toBeNull();
    expect(hijri!.year).toBeGreaterThanOrEqual(1447);
    const roundTripped = convertHijriToGregorianIso(hijri!.hijriIso);
    expect(roundTripped.valid).toBe(true);
    if (roundTripped.valid) {
      expect(roundTripped.gregorianIso).toBe("2026-10-15");
    }
    const arabicIndic = hijri!.hijriIso.replace(/[0-9]/g, d => String.fromCharCode(0x0660 + Number(d)));
    const arabicRoundTrip = convertHijriToGregorianIso(`${arabicIndic}هـ`);
    expect(arabicRoundTrip.valid).toBe(true);
    if (arabicRoundTrip.valid) {
      expect(arabicRoundTrip.gregorianIso).toBe("2026-10-15");
    }
    expect(convertHijriToGregorianIso("1448-13-01").valid).toBe(false);
    expect(convertHijriToGregorianIso("1448-01-31").valid).toBe(false);
  });

  // -------------------------------------------------------------------------
  // R74-E10 & R74-E11: 8 models / 123 weights + metadata + historical preservation
  // + guided 3-entry first view
  // -------------------------------------------------------------------------
  it("R74-E10 & R74-E11: verifies 8 models / 123 weights + primary source metadata + historical preservation + guided 3-entry UI", () => {
    const expectedWeightsByPage: Record<number, number[]> = {
      14: [10, 10, 10, 10, 10, 10, 10, 5, 5, 10, 10],
      26: [10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 5, 10, 5, 5, 10],
      29: [10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 5, 15, 5, 10],
      32: [10, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
      38: [10, 10, 10, 10, 10, 5, 5, 5, 5, 5, 5, 10, 10],
      42: [20, 5, 5, 5, 5, 10, 10, 10, 10, 5, 5, 5, 5],
      49: [5, 5, 5, 5, 10, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
      50: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 10, 5, 5, 5, 5, 5, 5],
    };

    expect(OFFICIAL_MOE_ED2_MODELS_LIST).toHaveLength(8);
    let totalWeightsCount = 0;
    for (const model of OFFICIAL_MOE_ED2_MODELS_LIST) {
      expect(model.sourceEdition).toBe(MOE_GUIDE_ED2_EDITION);
      expect(model.version).toBe(MOE_GUIDE_ED2_VERSION);
      expect(model.effectiveFrom).toBe(MOE_GUIDE_ED2_EFFECTIVE_FROM);
      expect(model.sourceUrl).toContain(`#page=${model.sourcePage}`);
      const actualWeights = model.criteria.map(c => c.weightPct);
      expect(actualWeights).toEqual(expectedWeightsByPage[model.sourcePage]);
      expect(actualWeights.reduce((a, b) => a + b, 0)).toBe(100);
      totalWeightsCount += actualWeights.length;
    }
    expect(totalWeightsCount).toBe(123);

    // Health counselor #3=10%, #10=5%; UI standards match 100%
    expect(OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria[2]!.weightPct).toBe(10);
    expect(OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria[9]!.weightPct).toBe(5);
    expect(STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[14]);
    expect(ACTIVITY_LEADER_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[26]);
    expect(HEALTH_COUNSELOR_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[29]);
    expect(KINDERGARTEN_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[32]);
    expect(LAB_TECHNICIAN_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[38]);
    expect(COUNSELOR_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[42]);
    expect(VICE_PRINCIPAL_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[49]);
    expect(PRINCIPAL_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[50]);
    expect(SPECIAL_ED_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[14]);
    expect(GIFTED_TEACHER_STANDARDS.map(s => s.weight)).toEqual(expectedWeightsByPage[14]);

    // Historical cycle preservation & standards diff gate
    expect(ARCHIVED_LEGACY_PERFORMANCE_MODELS.length).toBeGreaterThanOrEqual(2);
    const diff = checkBuiltinStandardsDiff();
    expect(diff.historicalCyclePreserved).toBe(true);
    expect(diff.moeEd2Audit.passed).toBe(true);

    // Role / School / Year / Term / Assignment scope isolation
    const scope1 = buildPerformanceScopeKey({ organizationId: 10, academicYearId: 2026, academicTermId: 1, rolePackId: "teacher-general" });
    const scope2 = buildPerformanceScopeKey({ organizationId: 20, academicYearId: 2026, academicTermId: 1, rolePackId: "teacher-general" });
    const scope3 = buildPerformanceScopeKey({ organizationId: 10, academicYearId: 2027, academicTermId: 1, rolePackId: "teacher-general" });
    const scope4 = buildPerformanceScopeKey({ organizationId: 10, academicYearId: 2026, academicTermId: 1, rolePackId: "counselor-health" });
    expect(new Set([scope1, scope2, scope3, scope4]).size).toBe(4);

    // Guided 3-entry first view (R74-E11)
    const perfPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/pages/PerformanceEvidence.tsx"),
      "utf8",
    );
    const draftEntrySrc = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/components/performance-evidence/EvidenceDraftEntry.tsx"),
      "utf8",
    );
    expect(perfPageSrc).toContain("وش عندي؟");
    expect(perfPageSrc).toContain("وش ناقصني؟");
    expect(perfPageSrc).toContain("وش أسوي الحين؟");
    expect(perfPageSrc).toContain("عندي شواهد وأبي أصنفها");
    expect(perfPageSrc).toContain("أحتاج أجهز شاهد");
    expect(perfPageSrc).toContain("نفذت عملًا وأبي أوثقه");
    expect(draftEntrySrc).toContain("تنزيل ورقة الطالب");
    expect(draftEntrySrc).toContain("تنزيل دليل المعلم");
    expect(draftEntrySrc).toContain("تنزيل مسودة العرض");
  });
});

// ===========================================================================
// Real Isolated MySQL 8.4 Integration Suite (R74-E03, R74-E05/E06, R74-E07, R74-E08, R74-E10)
// ===========================================================================
const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const describeDb = describe.skipIf(!integrationEnabled);

describeDb("SERS R7.4 — Real MySQL 8.4 Evidence Sync, Cloud Restore, Principal Return/Approve Loop & Gap Reminders", () => {
  beforeAll(async () => {
    assertDisposableMySQL();
    await seedOfficialStandardsPacks("all");
  });

  function makeAuthCtx(user: {
    id: number;
    openId: string;
    name: string;
    email: string;
    role: "user" | "admin";
  }): TrpcContext {
    return {
      user: {
        ...user,
        loginMethod: "local",
        createdAt: new Date(),
        updatedAt: new Date(),
        lastSignedIn: new Date(),
      },
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
    };
  }

  it("R74-E03 + R74-E05 + R74-E06 (MySQL): real outbox dedup (1 asset for 11 identical copies + concurrent double-click + mid-link retry) and 5-photo cloud save -> clean-device restore", async () => {
    const db = await getDb();
    if (!db) throw new Error("Expected MySQL DB");
    const runTag = `r74e03_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const [insertedUser] = await db.insert(users).values({
      openId: `oid_${runTag}`,
      name: "معلمة اختبار R7.4",
      email: `${runTag}@sers.local`,
      role: "user",
    });
    const teacherId = Number(insertedUser.insertId);
    const work = await createWorkItemForUser(teacherId, {
      title: `ملف شواهد ${runTag}`,
      type: "report",
      ownerType: "personal",
    });
    if (!work) throw new Error("Failed to create work item");

    const stdRows = await db
      .select({ id: standardVersions.id, standardKey: standardVersions.standardKey })
      .from(standardVersions)
      .where(eq(standardVersions.version, MOE_GUIDE_ED2_VERSION));
    const stdIdByKey = new Map(stdRows.map(r => [r.standardKey, r.id]));

    // 1. 11 identical repeated copies through real outbox -> ONLY 1 asset row in MySQL!
    const repeatedImg = makeDeterministicJpegDataUrl(150, 91);
    const repeatedProject: Record<string, CriterionDataLike> = {};
    for (let i = 0; i < TEACHER_CRITERIA_11.length; i += 1) {
      const c = TEACHER_CRITERIA_11[i]!;
      const confirmed = confirmPostUseExecution(
        makeEvidence({ id: `db-dup-${i}`, subEvidenceId: c.subEvidences[0]!.id, fileData: repeatedImg }),
        {
          executionDate: "2026-10-15",
          contextNote: "نُفذ نشاط القراءة المتدرجة مع الصف الخامس وتوثيق مشاركة الطالبات",
        },
      );
      if (!confirmed.ok) throw new Error(confirmed.errorAr);
      repeatedProject[c.id] = { score: 0, notes: "", evidences: [confirmed.evidence], customSubEvidences: [] };
    }

    const diff = computeEvidenceSyncDiff({
      userId: String(teacherId),
      scopeKey: `personal:${runTag}`,
      jobId: "teacher",
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: repeatedProject,
      previousSynced: {},
    });
    const ops = mergeOutboxOperations([], diff.operations);
    let failFirstWorkLink = true;

    const realTransport: PerformanceEvidenceOutboxTransport = {
      workItemId: work.id,
      ownerType: "personal",
      createAsset: async input => {
        const created = await createAssetForUser(teacherId, {
          title: input.title,
          kind: input.kind,
          externalUrl: input.externalUrl,
          metadata: input.text ? { text: input.text, sha256: computeStableContentHash(repeatedImg) } : undefined,
          ownerType: input.ownerType,
          idempotencyKey: input.idempotencyKey,
          duplicatePolicy: input.duplicatePolicy ?? "reuse",
        });
        return created ? { id: created.id } : undefined;
      },
      linkAssetToWork: async input => {
        if (failFirstWorkLink) {
          failFirstWorkLink = false;
          throw new Error("SIMULATED_DISCONNECT_AFTER_CREATE_BEFORE_LINK");
        }
        return linkAssetToWorkForUser(teacherId, {
          workItemId: input.workItemId,
          assetId: input.assetId,
          role: input.role === "execution_proof" ? "execution_proof" : "supporting_material",
          caption: input.caption,
          observedAt: input.observedAt ? new Date(`${input.observedAt}T00:00:00Z`) : null,
        });
      },
      unlinkAssetFromWork: async () => ({ success: true }),
      resolveStandardVersionId: async key => (key ? (stdIdByKey.get(key) ?? null) : null),
      linkAssetToStandard: async input =>
        linkAssetToStandardForUser(teacherId, {
          assetId: input.assetId,
          standardVersionId: input.standardVersionId,
          note: input.note,
          observedAt: input.observedAt ? new Date(`${input.observedAt}T00:00:00Z`) : null,
        }),
      unlinkAssetFromStandard: async () => true,
    };

    // First run: disconnect right after asset create before link on op[0]; ops[1..10] reuse that createdAssetId!
    const run1 = await executeSyncOutbox(ops, {}, {
      executeEntry: (e, p) => executePerformanceEvidenceOutboxStep(e, realTransport, p),
    });
    expect(run1.failedCount).toBe(1);
    expect(run1.entries[0]!.createdAssetId).toBeGreaterThan(0);

    // Retry failed entry -> resumes ONLY from link with ZERO duplicate assets!
    const run2 = await executeSyncOutbox(run1.entries, run1.nextSyncedMap, {
      executeEntry: (e, p) => executePerformanceEvidenceOutboxStep(e, realTransport, p),
    });
    expect(run2.allSucceeded).toBe(true);

    // Double-click / concurrent createAssetForUser with same idempotencyKey -> still 1 row in MySQL!
    const sameIdempKey = ops[0]!.idempotencyKey!;
    const [dc1, dc2] = await Promise.all([
      createAssetForUser(teacherId, {
        title: "double-click",
        kind: "text",
        metadata: { text: "نُفذ نشاط القراءة المتدرجة مع الصف الخامس وتوثيق مشاركة الطالبات" },
        ownerType: "personal",
        idempotencyKey: sameIdempKey,
      }),
      createAssetForUser(teacherId, {
        title: "double-click",
        kind: "text",
        metadata: { text: "نُفذ نشاط القراءة المتدرجة مع الصف الخامس وتوثيق مشاركة الطالبات" },
        ownerType: "personal",
        idempotencyKey: sameIdempKey,
      }),
    ]);
    expect(dc1?.id).toBe(dc2?.id);

    const dbAssets = await db
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.ownerUserId, teacherId), eq(assets.ownerType, "personal")));
    expect(dbAssets).toHaveLength(1);

    const dbWorkLinks = await db
      .select({ id: workAssetLinks.id })
      .from(workAssetLinks)
      .where(eq(workAssetLinks.workItemId, work.id));
    expect(dbWorkLinks).toHaveLength(1);

    // 2. Five photos across <100k..>200k saved to MySQL via portfolio.create -> clean-device restore via portfolio.get
    const callerDevice1 = appRouter.createCaller(
      makeAuthCtx({ id: teacherId, openId: `oid_${runTag}`, name: "معلمة اختبار R7.4", email: `${runTag}@sers.local`, role: "user" }),
    );
    const idbMem = new Map<string, { data: string; fileName: string; fileType: string }>();
    const fiveUrls = [230, 260, 300, 320, 365].map((n, idx) => makeDeterministicJpegDataUrl(n, 300 + idx));
    const localFive: Record<string, CriterionDataLike> = {};
    for (let i = 0; i < 5; i += 1) {
      const c = TEACHER_CRITERIA_11[i]!;
      const evId = `cloud-photo-${i + 1}`;
      idbMem.set(evId, { data: fiveUrls[i]!, fileName: `p${i + 1}.jpg`, fileType: "image/jpeg" });
      localFive[c.id] = {
        score: 0,
        notes: "",
        customSubEvidences: [],
        evidences: [
          makeEvidence({
            id: evId,
            subEvidenceId: c.subEvidences[0]!.id,
            fileName: `p${i + 1}.jpg`,
            fileData: fiveUrls[i]!.length < 100_000 ? fiveUrls[i]! : `idb://${evId}`,
          }),
        ],
      };
    }

    const sanitizedFive = await prepareCriteriaDataForCloudSave(localFive, {
      getIdbFile: async id => idbMem.get(id) ?? null,
    });
    expect(sanitizedFive.unresolvedLocalFiles).toHaveLength(0);

    const createdPortfolio = await callerDevice1.portfolio.create({
      jobId: "teacher",
      jobTitle: "معلم / معلمة",
      personalInfo: { name: "معلمة اختبار R7.4", school: "ابتدائية البيان" },
      criteriaData: sanitizedFive.criteriaData as any,
      themeId: "default",
      completionPercentage: 0,
    });

    // Clean device 2 (fresh caller, zero localStorage/IDB) recovers ALL 5 photos in exact positions
    // via BOTH portfolio.list() (clean-device auto-hydration) AND portfolio.get() without ER_OUT_OF_SORTMEMORY!
    const callerDevice2 = appRouter.createCaller(
      makeAuthCtx({ id: teacherId, openId: `oid_${runTag}`, name: "معلمة اختبار R7.4", email: `${runTag}@sers.local`, role: "user" }),
    );
    const listedCloud = await callerDevice2.portfolio.list();
    expect(listedCloud.some(p => p.id === createdPortfolio.id)).toBe(true);
    const restoredCloud = await callerDevice2.portfolio.get({ id: createdPortfolio.id });
    expect(restoredCloud).not.toBeNull();
    const restoredCriteria = restoredCloud!.criteriaData as Record<string, any>;
    for (let i = 0; i < 5; i += 1) {
      const c = TEACHER_CRITERIA_11[i]!;
      expect(restoredCriteria[c.id].evidences[0].id).toBe(`cloud-photo-${i + 1}`);
      expect(restoredCriteria[c.id].evidences[0].fileData).toBe(fiveUrls[i]);
      expect(Object.hasOwn(restoredCriteria[c.id].evidences[0], "_hadFile")).toBe(false);
    }

    // Clean up test portfolio row so repeated runs leave sers_test spotless
    await db.delete(portfolios).where(eq(portfolios.id, createdPortfolio.id));
  });

  it("R74-E07 + R74-E08 + R74-E10 (MySQL): full Principal return -> Teacher sees reason -> fixes & resubmits -> Principal approves -> re-login parity across UI, Export & Audit Log + gap reminder auto-cancellation", async () => {
    const db = await getDb();
    if (!db) throw new Error("Expected MySQL DB");
    resetNotificationRuntimeStateForTests();
    const runTag = `r74e08_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const [insTeacher] = await db.insert(users).values({
      openId: `oid_t_${runTag}`,
      name: "المعلمة هند",
      email: `teacher_${runTag}@sers.local`,
      role: "user",
    });
    const [insPrincipal] = await db.insert(users).values({
      openId: `oid_p_${runTag}`,
      name: "المديرة سارة",
      email: `principal_${runTag}@sers.local`,
      role: "user",
    });
    const teacherId = Number(insTeacher.insertId);
    const principalId = Number(insPrincipal.insertId);

    const [insOrg] = await db.insert(organizations).values({
      name: `مدرسة النور ${runTag}`,
      slug: `school-${runTag}`,
      status: "active",
    });
    const orgId = Number(insOrg.insertId);

    await db.insert(memberships).values([
      { organizationId: orgId, userId: principalId, role: "owner", status: "active" },
      { organizationId: orgId, userId: teacherId, role: "member", status: "active" },
    ]);

    // R74-E10: Schedule a gap reminder for Teacher on SA-TEACHER-PERF-01
    const scopeKey = buildPerformanceScopeKey({
      organizationId: orgId,
      rolePackId: "teacher-general",
    });
    updateNotificationPreferencesForUser(teacherId, {
      remindersEnabled: true,
      quietHoursEnabled: false,
    });
    const remBefore = await scheduleContextualReminderForUser({
      userId: teacherId,
      type: "evidence_gap_reminder",
      dedupeKey: `gap:${scopeKey}:SA-TEACHER-PERF-01`,
      title: "تذكير: بند أداء الواجبات الوظيفية ينقصه شاهد تنفيذ",
      targetType: "evidence_gap",
      targetId: `${scopeKey}:SA-TEACHER-PERF-01`,
      dueDateSourceLabel: "جدول متابعة الشواهد",
    });
    expect(remBefore.status).toBe("delivered");

    // Teacher creates a real owned file asset in the school workspace
    const proofAsset = await createAssetForUser(teacherId, {
      title: "reading_evidence_v1.pdf",
      kind: "file",
      ownerType: "organization",
      organizationId: orgId,
      storageKey: `uploads/${runTag}/reading_evidence_v1.pdf`,
      mimeType: "application/pdf",
      fileSize: 24576,
      metadata: {
        text: "تطبيق استراتيجية القراءة المتدرجة مع الصف الخامس أ بتاريخ 2026-10-15",
        executionDate: "2026-10-15",
        sha256: computeStableContentHash(`pdf-v1-${runTag}`),
        assetVersion: 1,
      },
    });
    if (!proofAsset) throw new Error("Failed to create proof asset");

    // Save performance evidence linking asset to SA-TEACHER-PERF-01 -> closes gap & cancels reminder!
    const savedV1 = await savePerformanceEvidenceForUser(teacherId, {
      organizationId: orgId,
      rolePackId: "teacher-general",
      modelVersion: MOE_GUIDE_ED2_VERSION,
      ratings: { "std-1": { score: 4 } },
      assetLinks: [
        {
          standardKey: "SA-TEACHER-PERF-01",
          assetId: proofAsset.id,
          caption: "النسخة الأولى من توثيق نشاط القراءة مع الصف الخامس أ",
          role: "execution_proof",
        },
      ],
    });
    expect(savedV1.coveredCriteriaCount).toBe(1);
    expect(savedV1.verifiedCount).toBe(0);

    // Gap reminder MUST NOT re-fire once gap is closed!
    const remAfterClose = await scheduleContextualReminderForUser({
      userId: teacherId,
      type: "evidence_gap_reminder",
      dedupeKey: `gap:${scopeKey}:SA-TEACHER-PERF-01:repeat`,
      title: "تذكير مكرر لبند مغلق",
      targetType: "evidence_gap",
      targetId: `${scopeKey}:SA-TEACHER-PERF-01`,
      dueDateSourceLabel: "جدول متابعة الشواهد",
    });
    expect(remAfterClose.status).toBe("cancelled_target");

    // BR01: Teacher CANNOT self-verify!
    await expect(
      verifyAssetStandardLinkForUser(teacherId, {
        assetId: proofAsset.id,
        standardKey: "SA-TEACHER-PERF-01",
        decision: "verified",
      }),
    ).rejects.toThrow();

    // Principal returns item with explicit reason
    const returnReason = "يرجى إرفاق عينة عمل مجهّلة وتوضيح عدد الطالبات المشاركات";
    const returnedDecision = await verifyAssetStandardLinkForUser(principalId, {
      assetId: proofAsset.id,
      standardKey: "SA-TEACHER-PERF-01",
      decision: "rejected_relevance",
      note: returnReason,
    });
    expect(returnedDecision.verificationStatus).toBe("rejected_relevance");

    // Teacher opens her screen -> sees exact return reason & 0 execution / 0 approved
    const teacherSeesReturn = await getPerformanceEvidenceForUser(teacherId, {
      organizationId: orgId,
      rolePackId: "teacher-general",
    });
    expect(teacherSeesReturn.coveredCriteriaCount).toBe(0);
    expect(teacherSeesReturn.verifiedCount).toBe(0);
    expect(teacherSeesReturn.reviewDecisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          assetId: proofAsset.id,
          standardKey: "SA-TEACHER-PERF-01",
          verificationStatus: "rejected_relevance",
          verificationNote: returnReason,
          verifiedByName: "المديرة سارة",
        }),
      ]),
    );

    // Teacher corrects & resubmits -> resets status to pending_review
    const resubmitted = await savePerformanceEvidenceForUser(teacherId, {
      organizationId: orgId,
      rolePackId: "teacher-general",
      modelVersion: MOE_GUIDE_ED2_VERSION,
      ratings: { "std-1": { score: 4 } },
      assetLinks: [
        {
          standardKey: "SA-TEACHER-PERF-01",
          assetId: proofAsset.id,
          caption: "النسخة المصححة: أُرفقت عينة مجهّلة لـ 24 طالبة من الصف الخامس أ بتاريخ 2026-10-15",
          role: "execution_proof",
        },
      ],
    });
    expect(resubmitted.coveredCriteriaCount).toBe(1);
    expect(resubmitted.verifiedCount).toBe(0);

    // Principal approves corrected version
    const approvalNote = "مكتمل ومعتمد بعد التصحيح والتحقق من العينة المجهّلة";
    const approvedDecision = await verifyAssetStandardLinkForUser(principalId, {
      assetId: proofAsset.id,
      standardKey: "SA-TEACHER-PERF-01",
      decision: "verified",
      note: approvalNote,
    });
    expect(approvedDecision.verificationStatus).toBe("verified");

    // Teacher logs out & logs back in -> UI state, export, and decision log ALL match!
    const teacherAfterRelogin = await getPerformanceEvidenceForUser(teacherId, {
      organizationId: orgId,
      rolePackId: "teacher-general",
    });
    expect(teacherAfterRelogin.coveredCriteriaCount).toBe(1);
    expect(teacherAfterRelogin.verifiedCount).toBe(1);
    const matchingDecision = teacherAfterRelogin.reviewDecisions?.find(
      d => d.assetId === proofAsset.id && d.standardKey === "SA-TEACHER-PERF-01",
    );
    expect(matchingDecision).toMatchObject({
      verificationStatus: "verified",
      verificationNote: approvalNote,
      verifiedByName: "المديرة سارة",
    });

    // Export matches exact approval + reviewer reason
    const exportSnap = buildSelectiveExportSnapshot({
      mode: "selective",
      selectedCriterionIds: ["std-1"],
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: {
        "std-1": {
          score: 4,
          notes: "",
          customSubEvidences: [],
          evidences: [
            makeEvidence({
              id: "ev-approved-ui",
              type: "file",
              storageKey: `uploads/${runTag}/reading_evidence_v1.pdf`,
              serverAssetId: proofAsset.id,
              artifactOrigin: "owned_upload",
              text: "النسخة المصححة: أُرفقت عينة مجهّلة لـ 24 طالبة من الصف الخامس أ بتاريخ 2026-10-15",
              executionDate: "2026-10-15",
              status: "verified_execution",
              materialRole: "execution_proof",
              countsAsExecutionProof: true,
              applied: true,
              verificationStatus: matchingDecision!.verificationStatus,
              internalApprovalDecision: "approved",
              lifecycleStatus: "accepted_internally",
              reviewerNote: matchingDecision!.verificationNote,
              reviewerName: matchingDecision!.verifiedByName,
              verifiedAt: matchingDecision!.verifiedAt,
              assetVersion: matchingDecision!.assetVersion,
              approvedVersion: matchingDecision!.assetVersion,
            }),
          ],
        },
      },
      personalInfo: DEFAULT_INFO,
      theme: DEFAULT_THEME,
      jobTitle: "معلم / معلمة",
    });
    expect(exportSnap.criteria[0]!.executionProofCount).toBe(1);
    expect(exportSnap.criteria[0]!.approvedProofCount).toBe(1);
    expect(exportSnap.criteria[0]!.evidences[0]!.reviewerDecision).toBe("approved");
    expect(exportSnap.criteria[0]!.evidences[0]!.reviewerNote).toBe(approvalNote);
    const exportHtml = renderSelectiveExportHtml(exportSnap);
    expect(exportHtml).toContain(approvalNote);
    expect(exportHtml).toContain("المديرة سارة");

    // Audit log (decision log) contains BOTH the return AND the subsequent approval
    const linkRows = await db
      .select({ id: assetStandardLinks.id })
      .from(assetStandardLinks)
      .where(eq(assetStandardLinks.assetId, proofAsset.id));
    const linkIds = linkRows.map(r => String(r.id));
    const decisionLogs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "asset_standard.verification_updated"),
          inArray(auditLogs.resourceId, linkIds),
        ),
      );
    expect(decisionLogs.length).toBeGreaterThanOrEqual(2);
    expect(decisionLogs.some(l => (l.metadata as any)?.decision === "rejected_relevance")).toBe(true);
    expect(decisionLogs.some(l => (l.metadata as any)?.decision === "verified")).toBe(true);

    // Editing the approved item AGAIN drops prior approval cleanly (requires re-review!)
    const editedAfterApproval = await savePerformanceEvidenceForUser(teacherId, {
      organizationId: orgId,
      rolePackId: "teacher-general",
      modelVersion: MOE_GUIDE_ED2_VERSION,
      ratings: { "std-1": { score: 4 } },
      assetLinks: [
        {
          standardKey: "SA-TEACHER-PERF-01",
          assetId: proofAsset.id,
          caption: "تعديل لاحق بعد الاعتماد يستوجب إعادة المراجعة والاعتماد",
          role: "execution_proof",
        },
      ],
    });
    expect(editedAfterApproval.coveredCriteriaCount).toBe(1);
    expect(editedAfterApproval.verifiedCount).toBe(0);
  });
});

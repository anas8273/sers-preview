import fs from "node:fs";
import path from "node:path";
import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  isFilenameOnlyText,
  validateEvidenceForExecution,
} from "../shared/performance-evidence-coverage";
import { evaluateWorkReadiness } from "../shared/evidence-readiness";
import {
  MOE_GUIDE_ED2_VERSION,
  TEACHER_PERFORMANCE_MODEL,
} from "../shared/teacher-performance-model";
import {
  computeSeparateCoverageMetrics,
  confirmPostUseExecution,
  resolveExplicitWorkspaceScope,
  type CriterionDataLike,
  type CriterionLike,
  type ExtendedEvidenceItem,
} from "../client/src/components/performance-evidence/evidence-lifecycle";
import {
  buildEvidenceContentPayload,
  computeEvidenceSyncDiff,
  executePerformanceEvidenceOutboxStep,
  executeSyncOutbox,
  mergeOutboxOperations,
  type PerformanceEvidenceOutboxTransport,
  type SyncedEvidenceSnapshot,
} from "../client/src/components/performance-evidence/evidence-sync-outbox";
import {
  buildSelectiveExportSnapshot,
  renderSelectiveExportHtml,
} from "../client/src/components/performance-evidence/evidence-selective-export";
import { PrivateBrowserVault } from "../client/src/lib/private-browser-storage";
import {
  buildPerformanceScopeKey,
  computeSeparatedPerformanceCoverage,
  type ServerAssetValidationSnapshot,
} from "./performance-evidence-db";
import {
  legacyCriteriaDataSchema,
  sanitizeCriteriaDataForShareView,
} from "./legacy-input-validation";

const TINY_JPEG_DATA_URL =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

const TEACHER_CRITERIA_11: CriterionLike[] = TEACHER_PERFORMANCE_MODEL.criteria.map(c => ({
  id: c.id,
  title: c.title,
  maxScore: 5,
  description: c.title,
  subEvidences: [{ id: `${c.id}-sub-1`, title: `مؤشر ${c.ordinal}`, description: "" }],
}));

const DEFAULT_THEME = {
  id: "official",
  name: "رسمي",
  accent: "#0F766E",
  borderColor: "#0F766E",
  headerBg: "#0F766E",
  headerText: "#FFFFFF",
};

const DEFAULT_INFO = {
  name: "أ. سارة العتيبي",
  school: "ابتدائية النور",
  department: "تعليم الرياض",
  year: "1448هـ",
  semester: "الأول",
  evaluator: "أ. نورة القحطاني",
  evaluatorRole: "مديرة المدرسة",
  date: "2026-10-15",
  reportTitle: "ملف شواهد الأداء الوظيفي",
  performanceModelVersion: MOE_GUIDE_ED2_VERSION,
};

function makeEv(overrides: Partial<ExtendedEvidenceItem> = {}): ExtendedEvidenceItem {
  return {
    id: "ev-r73-1",
    subEvidenceId: "std-1-sub-1",
    type: "image",
    text: "",
    link: "",
    fileData: null,
    fileName: "",
    displayAs: "image",
    formData: {},
    priority: "essential",
    keywords: [],
    showBarcode: true,
    ...overrides,
  };
}

class MemoryStorage {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  key(i: number) {
    return Array.from(this.data.keys())[i] ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe("SERS R7.3 — P1.1 / A06 / A59 / F01 Semantic Attachment Validation & Full-Stack Parity", () => {
  it("keeps bare attached images/files with filename-only text as DRAFTS (0/11 execution, 0/11 approved) across shared, UI, server, readiness, and export", () => {
    // 1. General filename-only semantic detector (ZERO image color/dimension rules!)
    expect(isFilenameOnlyText("IMG_100.jpg", "IMG_100.jpg")).toBe(true);
    expect(isFilenameOnlyText("IMG_100", "IMG_100.jpg")).toBe(true);
    expect(isFilenameOnlyText("Screenshot 2026-10-01.png")).toBe(true);
    expect(isFilenameOnlyText("WhatsApp Image 2026-10-01 at 12.00.00.jpeg")).toBe(true);
    expect(isFilenameOnlyText("لقطة شاشة 2026-10-01.png")).toBe(true);
    expect(isFilenameOnlyText("classroom_obs_01.pdf")).toBe(true);
    expect(
      isFilenameOnlyText(
        "طُبّقت استراتيجية التعلم التعاوني مع الصف الخامس أ بتاريخ 2026-10-12 مع حفظ عينة grade5.pdf",
        "grade5.pdf",
      ),
    ).toBe(false);

    // 2. Replicate check-images.mjs only-filename-inline across all 11 criteria
    const criteriaData: Record<string, CriterionDataLike> = {};
    for (let i = 0; i < TEACHER_CRITERIA_11.length; i++) {
      const c = TEACHER_CRITERIA_11[i]!;
      const fn = `IMG_${100 + i}.jpg`;
      const ev = makeEv({
        id: `ev_${i + 1}`,
        subEvidenceId: c.subEvidences[0]!.id,
        type: "image",
        text: fn,
        fileName: fn,
        fileData: TINY_JPEG_DATA_URL,
      });
      const v = validateEvidenceForExecution(ev, { criterionTitle: c.title });
      expect(v.eligibleForExecutionReadiness).toBe(false);
      expect(v.canonicalState).toBe("draft");
      expect(v.reasons).toContain("filename_only_context");
      criteriaData[c.id] = { score: 0, notes: "", evidences: [ev], customSubEvidences: [] };
    }

    // UI coverage = [0, 0]
    const uiMetrics = computeSeparateCoverageMetrics(TEACHER_CRITERIA_11, criteriaData, {
      jobId: "teacher",
      performanceModelVersion: MOE_GUIDE_ED2_VERSION,
    });
    expect(uiMetrics.linkedCriteriaCount).toBe(11);
    expect(uiMetrics.executionReadyCriteriaCount).toBe(0);
    expect(uiMetrics.internallyApprovedCriteriaCount).toBe(0);

    // Sync outbox NEVER promotes filename-only drafts to execution_proof
    const payload = buildEvidenceContentPayload(
      criteriaData["std-1"]!.evidences[0]!,
      TEACHER_CRITERIA_11[0]!.title,
    );
    expect(payload.role).toBe("supporting_material");
    expect(payload.textBody).toBe("");

    // Export projection agrees: 0 execution proofs across all 11 criteria + labeled as draft
    const snapshot = buildSelectiveExportSnapshot({
      mode: "full",
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData,
      personalInfo: DEFAULT_INFO,
      theme: DEFAULT_THEME,
      jobTitle: "معلم / معلمة",
    });
    expect(snapshot.criteria.reduce((sum, s) => sum + s.executionProofCount, 0)).toBe(0);
    expect(snapshot.criteria[0]!.evidences[0]!.maturityLabelsAr).toContain("مسودة غير مكتملة");

    // Server computeSeparatedPerformanceCoverage agrees: 11 uploaded files with filename-only title -> 0/11
    const serverAssetMap = new Map<number, ServerAssetValidationSnapshot>();
    const serverLinks = TEACHER_PERFORMANCE_MODEL.criteria.map((c, idx) => {
      const id = 700 + idx;
      const fn = `IMG_${100 + idx}.jpg`;
      serverAssetMap.set(id, {
        id,
        kind: "file",
        title: fn,
        storageKey: `uploads/u1/${fn}`,
        metadata: {},
      });
      return { standardKey: c.key, assetId: id, role: "execution_proof" as const };
    });
    const serverCov = computeSeparatedPerformanceCoverage({
      modelKey: "teacher",
      ratings: {},
      assetLinks: serverLinks,
      assetById: serverAssetMap,
    });
    expect(serverCov.coveredCriteriaCount).toBe(0);
    expect(serverCov.verifiedCount).toBe(0);

    // Work readiness agrees: uploaded file with filename-only title & no practice text -> 0 execution proofs
    const workReadiness = evaluateWorkReadiness({
      workType: "portfolio",
      hasAcademicContext: true,
      hasSubstantiveContent: true,
      linkedAssets: [
        {
          id: 700,
          kind: "file",
          title: "IMG_100.jpg",
          role: "execution_proof",
          scanStatus: "clean",
          verificationStatus: "pending_review",
        },
      ],
    });
    expect(workReadiness.humanVerificationSummary.executionProofCount).toBe(0);
    expect(workReadiness.humanVerificationSummary.hasExecutionProof).toBe(false);
  });

  it("keeps unconfirmed inline data-URL images (even with casual caption, no date/confirmation) as drafts, and promotes cleanly via confirmPostUseExecution", () => {
    // Unconfirmed inline image with caption but no date & no applied confirmation -> draft (0/11)
    const unconfirmedInline = makeEv({
      id: "ev-inline-unconfirmed",
      type: "image",
      fileName: "IMG_202.jpg",
      text: "صورة من نشاط الصف الخامس",
      fileData: TINY_JPEG_DATA_URL,
    });
    const vBefore = validateEvidenceForExecution(unconfirmedInline, {
      criterionTitle: TEACHER_CRITERIA_11[0]!.title,
    });
    expect(vBefore.eligibleForExecutionReadiness).toBe(false);
    expect(vBefore.canonicalState).toBe("draft");
    expect(vBefore.reasons).toContain("unconfirmed_local_attachment");

    // Draft attachment created by handleFileUpload (status: "draft", applied: false, text: "")
    const draftUpload = makeEv({
      id: "ev-draft-upload",
      type: "image",
      fileName: "IMG_203.jpg",
      text: "",
      fileData: TINY_JPEG_DATA_URL,
      status: "draft",
      lifecycleStatus: "saved_locally",
      materialRole: "supporting_material",
      countsAsExecutionProof: false,
      applied: false,
    });
    expect(validateEvidenceForExecution(draftUpload).eligibleForExecutionReadiness).toBe(false);

    // Promote via confirmPostUseExecution (verifies R73-NEW-01: clears status="draft", strips filename-only text)
    const promoted = confirmPostUseExecution(draftUpload, {
      executionDate: "2026-10-14",
      contextNote: "طُبّق نشاط القراءة المتدرجة مع الصف الخامس أ وحُفظت عينات مجهّلة لأعمال الطالبات.",
      group: "الصف الخامس أ",
    });
    expect(promoted.ok).toBe(true);
    if (!promoted.ok) throw new Error("Expected confirmation to succeed");
    expect(promoted.evidence.status).toBe("verified_execution");
    expect(promoted.evidence.applied).toBe(true);
    expect(promoted.evidence.materialRole).toBe("execution_proof");
    expect(promoted.evidence.text).not.toContain("IMG_203.jpg");

    const vAfter = validateEvidenceForExecution(promoted.evidence, {
      criterionTitle: TEACHER_CRITERIA_11[0]!.title,
    });
    expect(vAfter.eligibleForExecutionReadiness).toBe(true);
    expect(vAfter.canonicalState).toBe("verified_execution");

    const metricsAfter = computeSeparateCoverageMetrics(
      TEACHER_CRITERIA_11,
      { "std-1": { score: 0, notes: "", evidences: [promoted.evidence] } },
      { jobId: "teacher", performanceModelVersion: MOE_GUIDE_ED2_VERSION },
    );
    expect(metricsAfter.executionReadyCriteriaCount).toBe(1);
    expect(metricsAfter.internallyApprovedCriteriaCount).toBe(0);

    const exportAfter = buildSelectiveExportSnapshot({
      mode: "selective",
      selectedCriterionIds: ["std-1"],
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [promoted.evidence] } },
      personalInfo: DEFAULT_INFO,
      theme: DEFAULT_THEME,
      jobTitle: "معلم / معلمة",
    });
    expect(exportAfter.criteria[0]!.executionProofCount).toBe(1);
    const html = renderSelectiveExportHtml(exportAfter);
    expect(html).toContain("شواهد التنفيذ الصالحة: 1");
  });

  it("enforces full parity across withdrawal, attachment loss, local vs cloud, offline disconnect/retry dedup, and account/school isolation", async () => {
    // A. Genuine durable cloud execution proof -> 1/11 across UI, server, and export
    const cloudEv = makeEv({
      id: "ev-cloud-1",
      type: "file",
      fileName: "grade5-reading-proof.pdf",
      storageKey: "uploads/u1/grade5-reading-proof.pdf",
      uploadedUrl: "/api/storage/u1/grade5-reading-proof.pdf",
      serverAssetId: 801,
      artifactOrigin: "owned_upload",
      text: "تطبيق فعلي لبطاقات القراءة المتدرجة مع الصف الخامس أ وتوثيق نتائج الطالبات.",
      executionDate: "2026-10-12",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
      internalApprovalDecision: "approved",
      lifecycleStatus: "accepted_internally",
    });

    const uiBeforeWithdraw = computeSeparateCoverageMetrics(
      TEACHER_CRITERIA_11,
      { "std-1": { score: 4, notes: "", evidences: [cloudEv] } },
      { jobId: "teacher", performanceModelVersion: MOE_GUIDE_ED2_VERSION },
    );
    expect(uiBeforeWithdraw.executionReadyCriteriaCount).toBe(1);
    expect(uiBeforeWithdraw.internallyApprovedCriteriaCount).toBe(1);

    // B. Withdrawal parity: withdrawn previously-approved item drops to [0, 0] in UI, server, and export!
    const withdrawnEv: ExtendedEvidenceItem = {
      ...cloudEv,
      status: "withdrawn",
      lifecycleStatus: "revoked",
    };
    const uiAfterWithdraw = computeSeparateCoverageMetrics(
      TEACHER_CRITERIA_11,
      { "std-1": { score: 4, notes: "", evidences: [withdrawnEv] } },
      { jobId: "teacher", performanceModelVersion: MOE_GUIDE_ED2_VERSION },
    );
    expect(uiAfterWithdraw.executionReadyCriteriaCount).toBe(0);
    expect(uiAfterWithdraw.internallyApprovedCriteriaCount).toBe(0);

    const exportAfterWithdraw = buildSelectiveExportSnapshot({
      mode: "selective",
      selectedCriterionIds: ["std-1"],
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: { "std-1": { score: 4, notes: "", evidences: [withdrawnEv] } },
      personalInfo: DEFAULT_INFO,
      theme: DEFAULT_THEME,
      jobTitle: "معلم / معلمة",
    });
    expect(exportAfterWithdraw.criteria[0]!.executionProofCount).toBe(0);
    expect(exportAfterWithdraw.criteria[0]!.evidences[0]!.maturityLabelsAr).toContain("مسحوب / ملغى");

    const serverWithdrawnCov = computeSeparatedPerformanceCoverage({
      modelKey: "teacher",
      ratings: { "std-1": { score: 4 } },
      assetLinks: [{ standardKey: "SA-TEACHER-PERF-01", assetId: 801, role: "execution_proof" }],
      verifiedStandardKeys: new Set(["SA-TEACHER-PERF-01"]),
      assetById: new Map([
        [
          801,
          {
            id: 801,
            kind: "file",
            title: "grade5-reading-proof.pdf",
            storageKey: "uploads/u1/grade5-reading-proof.pdf",
            metadata: {
              text: cloudEv.text,
              executionDate: "2026-10-12",
              status: "withdrawn",
            },
          },
        ],
      ]),
    });
    expect(serverWithdrawnCov.coveredCriteriaCount).toBe(0);
    expect(serverWithdrawnCov.verifiedCount).toBe(0);

    // C. Attachment loss parity (R73-NEW-04): deleted/missing asset in hydrated assetById NEVER counts even if standard link was verified!
    const serverLostAssetCov = computeSeparatedPerformanceCoverage({
      modelKey: "teacher",
      ratings: { "std-1": { score: 4 } },
      assetLinks: [{ standardKey: "SA-TEACHER-PERF-01", assetId: 801, role: "execution_proof" }],
      verifiedStandardKeys: new Set(["SA-TEACHER-PERF-01"]),
      assetById: new Map(), // hydrated DB returned 0 non-deleted rows because asset 801 was deleted!
    });
    expect(serverLostAssetCov.coveredCriteriaCount).toBe(0);
    expect(serverLostAssetCov.verifiedCount).toBe(0);

    // D. Offline disconnect after asset creation before link + normal Save retry -> 1 asset, 1 link, 0 duplicates
    let createAssetCalls = 0;
    let linkWorkCalls = 0;
    let failLinkOnce = true;
    const transport: PerformanceEvidenceOutboxTransport = {
      workItemId: 400,
      ownerType: "personal",
      createAsset: async () => {
        createAssetCalls += 1;
        return { id: 9101 };
      },
      linkAssetToWork: async () => {
        linkWorkCalls += 1;
        if (failLinkOnce) {
          failLinkOnce = false;
          throw new Error("OFFLINE_MID_LINK");
        }
        return { linked: true };
      },
      unlinkAssetFromWork: async () => ({ unlinked: true }),
      resolveStandardVersionId: async () => 11,
      linkAssetToStandard: async () => ({ standardVersionId: 11 }),
      unlinkAssetFromStandard: async () => ({ unlinked: true }),
    };

    const syncEv = makeEv({
      id: "ev-sync-1",
      type: "link",
      link: "https://cdn.school.edu.sa/proofs/lesson-1.pdf",
      uploadedUrl: "https://cdn.school.edu.sa/proofs/lesson-1.pdf",
      text: "تنفيذ استراتيجية التعلم التعاوني مع الصف الخامس أ بتاريخ محدد",
      executionDate: "2026-10-12",
      materialRole: "execution_proof",
      countsAsExecutionProof: true,
      applied: true,
    });
    const diff1 = computeEvidenceSyncDiff({
      userId: "u-1",
      scopeKey: "org:personal|yr:1448|term:1|asg:none|role:teacher",
      jobId: "teacher",
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [syncEv] } },
      previousSynced: {},
    });
    const merged1 = mergeOutboxOperations([], diff1.operations);
    const run1 = await executeSyncOutbox(merged1, {}, {
      executeEntry: (entry, onProgress) =>
        executePerformanceEvidenceOutboxStep(entry, transport, onProgress),
    });
    expect(run1.allSucceeded).toBe(false);
    expect(run1.entries[0]!.createdAssetId).toBe(9101);
    expect(createAssetCalls).toBe(1);

    // User clicks normal Save again -> mergeOutboxOperations preserves createdAssetId=9101!
    const diff2 = computeEvidenceSyncDiff({
      userId: "u-1",
      scopeKey: "org:personal|yr:1448|term:1|asg:none|role:teacher",
      jobId: "teacher",
      allCriteria: TEACHER_CRITERIA_11,
      criteriaData: { "std-1": { score: 0, notes: "", evidences: [syncEv] } },
      previousSynced: run1.nextSyncedMap as Record<string, SyncedEvidenceSnapshot>,
    });
    const merged2 = mergeOutboxOperations(run1.entries, diff2.operations);
    expect(merged2[0]!.createdAssetId).toBe(9101);
    const run2 = await executeSyncOutbox(merged2, run1.nextSyncedMap, {
      executeEntry: (entry, onProgress) =>
        executePerformanceEvidenceOutboxStep(entry, transport, onProgress),
    });
    expect(run2.allSucceeded).toBe(true);
    expect(createAssetCalls).toBe(1);
    expect(linkWorkCalls).toBe(2);

    // E. Logout/login + account isolation + school scope switch isolation
    const store = new MemoryStorage();
    const vault = new PrivateBrowserVault(() => store as unknown as Storage, webcrypto as Crypto);
    const alice = { key: "a1".repeat(32), scope: "b2".repeat(32) };
    const bob = { key: "c3".repeat(32), scope: "d4".repeat(32) };
    await vault.unlock(alice);
    await vault.setItemDurably("sers:perf:draft", JSON.stringify({ std1: "Alice evidence" }));
    await vault.prepareLogout();
    vault.lock();
    await vault.unlock(bob);
    expect(vault.getItem("sers:perf:draft")).toBeNull();
    await vault.unlock(alice);
    expect(vault.getItem("sers:perf:draft")).toContain("Alice evidence");

    const scopeA = buildPerformanceScopeKey({ organizationId: 101, academicYearId: 2026, rolePackId: "teacher-general" });
    const scopeB = buildPerformanceScopeKey({ organizationId: 202, academicYearId: 2026, rolePackId: "teacher-general" });
    expect(scopeA).not.toBe(scopeB);
    const resolvedSchoolB = resolveExplicitWorkspaceScope({
      requestedMode: "school",
      requestedOrgId: 202,
      organizations: [
        { id: 101, name: "مدرسة أ", role: "teacher" },
        { id: 202, name: "مدرسة ب", role: "teacher" },
      ],
    });
    expect(resolvedSchoolB.organizationId).toBe(202);
  });

  it("verifies PerformanceEvidence.tsx raw upload paths create drafts without filename-as-text, zero auto MoE logo claim, and Pillar-2 3-start wording", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/pages/PerformanceEvidence.tsx"),
      "utf8",
    );
    expect(src).not.toContain("newEv.text = file.name;");
    expect(src).not.toContain("شعار وزارة التعليم مرفق تلقائياً في جميع التقارير.");
    expect(src).toContain("عندي شواهد وأريد تصنيفها");
    expect(src).toContain("نفذت عملًا وأريد توثيقه");
    expect(src).toContain("أحتاج مساعدة لإعداد الشواهد");
  });

  it("R73-NEW-05: legacyCriteriaDataSchema accepts typed P2/R7.3 evidence lifecycle fields while strictly rejecting arbitrary unknown keys and stripping storageKey in public share views", () => {
    const validPayload = {
      "std-1": {
        score: 4,
        notes: "توثيق مؤرخ",
        evidences: [
          {
            id: "ev-lifecycle-1",
            subEvidenceId: "std-1-sub-1",
            type: "image" as const,
            fileName: "grade5-reading.jpg",
            fileData: TINY_JPEG_DATA_URL,
            text: "تم تنفيذ حصة القراءة المتدرجة مع الصف الخامس أ وتوثيق العينات.",
            status: "verified_execution",
            lifecycleStatus: "saved_to_server" as const,
            materialRole: "execution_proof" as const,
            countsAsExecutionProof: true,
            applied: true,
            executionDate: "2026-10-12",
            maturityFacts: ["documented_execution", "ready_for_display"] as const,
            practiceParts: ["classroom_use"] as const,
            originalPreserved: true,
            storageKey: "uploads/u1/grade5-reading.jpg",
            serverAssetId: 801,
          },
        ],
      },
    };
    expect(legacyCriteriaDataSchema.safeParse(validPayload).success).toBe(true);

    // Arbitrary unknown keys MUST still be rejected by .strict()
    const invalidPayload = {
      "std-1": {
        score: 4,
        evidences: [
          {
            id: "ev-bad-1",
            type: "text" as const,
            text: "نص اختباري",
            injectedArbitraryKey: "evil",
          },
        ],
      },
    };
    expect(legacyCriteriaDataSchema.safeParse(invalidPayload).success).toBe(false);

    // Public share projection strips internal storageKey
    const shared = sanitizeCriteriaDataForShareView(validPayload) as Record<string, any>;
    expect(shared["std-1"].evidences[0].storageKey).toBeUndefined();
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ARCHIVED_LEGACY_PERFORMANCE_MODELS,
  buildGate2WeightsRegistryExport,
  evaluateLabReadinessGap,
  evaluateModelPerformanceEstimate,
  GUIDANCE_ONLY_ROLE_MODELS,
  MOE_GUIDE_ED2_VERSION,
  MOE_RTL_RATING_SCALE_DIRECTION,
  OFFICIAL_MOE_ED2_MODELS,
  OFFICIAL_MOE_ED2_MODELS_LIST,
  TEACHER_PERFORMANCE_MODEL,
  teacherPerformanceEstimate,
} from "../shared/teacher-performance-model";
import {
  ACCEPTED_ROLE_PACK_IDS,
  ONBOARDING_ROLE_CATALOG,
  ROLE_PACK_IDS,
  resolveCanonicalRolePackId,
  resolveRoleEvaluationBinding,
} from "../shared/role-pack-registry";
import {
  getRoleStandardPackStatus,
  getVersionedRoleStandardStatus,
  LEGACY_ROLE_STANDARD_ARCHIVES,
  NON_TEACHER_ROLE_STANDARD_PACKS,
} from "../shared/role-standards-catalog";
import {
  ACTIVITY_LEADER_STANDARDS,
  COUNSELOR_STANDARDS,
  getStandardsForJob,
  HEALTH_COUNSELOR_STANDARDS,
  KINDERGARTEN_STANDARDS,
  LAB_TECHNICIAN_STANDARDS,
  LEGACY_HEALTH_COUNSELOR_WEIGHTS_V1,
  LEGACY_SPECIAL_ED_META_V1,
  PRINCIPAL_STANDARDS,
  SPECIAL_ED_STANDARDS,
  VICE_PRINCIPAL_STANDARDS,
} from "../client/src/lib/all-jobs-standards";
import {
  buildSmartEvidenceCoverage,
  OFFICIAL_SAUDI_STANDARD_SEEDS,
} from "../shared/saudi-standards-packs";
import {
  criterionEvidenceCoverage,
  evaluateCriterionDisplayReadiness,
  hasPortfolioEvidence,
} from "../client/src/lib/performance-evidence-coverage";
import {
  buildPerformanceScopeKey,
  computeSeparatedPerformanceCoverage,
  normalizePerformanceScope,
  resolveStoredPerformanceRecordVersion,
} from "./performance-evidence-db";
import {
  AssetDeleteConflictError,
  DuplicateAssetError,
  findDuplicateAssetCandidate,
  hasDeleteImpactChanged,
  normalizeEvidenceRole,
  normalizeExternalUrlForDedupe,
} from "./domain-db";
import {
  buildPortfolioContextKey,
  resolvePortfolioSaveOperation,
} from "../client/src/hooks/usePortfolio";
import {
  DEFAULT_MAX_EVIDENCE_UPLOAD_BYTES,
  isDurableUploadComplete,
  validateEvidenceFileBeforeUpload,
} from "../client/src/components/PrivateEvidenceUpload";
import { resolveOnboardingRoleSelection } from "../client/src/components/RoleOnboardingModal";

const usePortfolioSource = readFileSync(
  resolve(import.meta.dirname, "../client/src/hooks/usePortfolio.ts"),
  "utf8",
);

describe("P1 Vertical Slice — 5 Core Acceptance Contracts (A04, A07, A08, A38, A59)", () => {
  it("A04: isolates multi-school, multi-year, and multi-assignment performance scopes deterministically", () => {
    const schoolAYear1447 = normalizePerformanceScope({
      organizationId: 10,
      academicYearId: 1447,
      academicTermId: 1,
      assignmentId: 101,
      rolePackId: "teacher-general",
    });
    const schoolBYear1447 = normalizePerformanceScope({
      organizationId: 20,
      academicYearId: 1447,
      academicTermId: 1,
      assignmentId: 101,
      rolePackId: "teacher-general",
    });
    const schoolAYear1448 = normalizePerformanceScope({
      organizationId: 10,
      academicYearId: 1448,
      academicTermId: 1,
      assignmentId: 101,
      rolePackId: "teacher-general",
    });
    const schoolASecondAssignment = normalizePerformanceScope({
      organizationId: 10,
      academicYearId: 1447,
      academicTermId: 1,
      assignmentId: 102,
      rolePackId: "activity-leader",
    });
    const personalUnscoped = normalizePerformanceScope({});

    const keys = [
      schoolAYear1447.scopeKey,
      schoolBYear1447.scopeKey,
      schoolAYear1448.scopeKey,
      schoolASecondAssignment.scopeKey,
      personalUnscoped.scopeKey,
    ];
    expect(new Set(keys).size).toBe(5);
    expect(schoolASecondAssignment.modelKey).toBe("activity_leader");
    expect(buildPerformanceScopeKey({ organizationId: 10, academicYearId: 1447 })).not.toBe(
      buildPerformanceScopeKey({ organizationId: 20, academicYearId: 1447 }),
    );
  });

  it("A07-contract: distinguishes durable server uploads (ready + assetId) from idb:// local pointers and removes obsolete trpc.file.upload", () => {
    expect(
      isDurableUploadComplete({ id: "u1", state: "ready", revision: 2, assetId: 501 }),
    ).toBe(true);
    expect(
      isDurableUploadComplete({ id: "u2", state: "ready", revision: 2, assetId: null }),
    ).toBe(false);
    expect(
      isDurableUploadComplete({ id: "u3", state: "quarantined", revision: 1, assetId: null }),
    ).toBe(false);
    expect(
      hasPortfolioEvidence({ type: "file", fileData: "idb://local-device-only-file" }),
    ).toBe(false);
    expect(usePortfolioSource).not.toContain("trpc.file.upload");
  });

  it("A08-contract: enforces same-scope idempotent asset reuse without cross-user leak or duplicate inflation", () => {
    const existing = [
      {
        id: 77,
        title: "شهادة حضور ورشة التخطيط",
        kind: "file",
        ownerType: "personal" as const,
        ownerUserId: 1,
        ownerOrganizationId: null,
        externalUrl: null,
        metadata: { sha256: "abc123def456" },
      },
      {
        id: 88,
        title: "ملف معلم آخر بنفس البصمة",
        kind: "file",
        ownerType: "personal" as const,
        ownerUserId: 2,
        ownerOrganizationId: null,
        externalUrl: null,
        metadata: { sha256: "abc123def456" },
      },
    ];

    const sameUserDup = findDuplicateAssetCandidate(existing, {
      kind: "file",
      ownerType: "personal",
      ownerUserId: 1,
      ownerOrganizationId: null,
      sha256: "ABC123DEF456",
    });
    expect(sameUserDup?.asset.id).toBe(77);
    expect(sameUserDup?.matchReason).toBe("sha256");

    const thirdUserNoLeak = findDuplicateAssetCandidate(existing, {
      kind: "file",
      ownerType: "personal",
      ownerUserId: 3,
      ownerOrganizationId: null,
      sha256: "abc123def456",
    });
    expect(thirdUserNoLeak).toBeNull();
  });

  it("A38: prevents overwriting previous role/year portfolio when context switches", () => {
    const initialContext = {
      scope: "personal" as const,
      academicYearId: "1447",
      jobId: "teacher",
    };
    const bound = {
      id: 42,
      contextKey: buildPortfolioContextKey(initialContext),
    };

    // Saving in the SAME role/year updates portfolio #42
    const sameOp = resolvePortfolioSaveOperation(
      bound,
      { jobId: "teacher", personalInfo: { year: "1447" } },
      initialContext,
    );
    expect(sameOp).toMatchObject({ action: "update", targetId: 42, contextChanged: false });

    // Switching role (teacher -> activity_leader) MUST create a new portfolio, NEVER update #42
    const switchedRoleOp = resolvePortfolioSaveOperation(
      bound,
      { jobId: "activity_leader", personalInfo: { year: "1447" } },
    );
    expect(switchedRoleOp).toMatchObject({ action: "create", targetId: null, contextChanged: true });

    // Switching year (1447 -> 1448) MUST create a new portfolio, NEVER update #42
    const switchedYearOp = resolvePortfolioSaveOperation(
      bound,
      { jobId: "teacher", personalInfo: { year: "1448" } },
    );
    expect(switchedYearOp).toMatchObject({ action: "create", targetId: null, contextChanged: true });
  });

  it("A59: unused worksheet (supporting_material) yields 0 execution credit while confirmed dated execution record yields 1", () => {
    // 1. Portfolio readiness layer
    const unusedWorksheet = {
      type: "file",
      uploadedUrl: "https://cdn.example.org/worksheets/reading-sheet.pdf",
      materialRole: "supporting_material" as const,
      countsAsExecutionProof: false,
      applied: false,
    };
    const bareFileNoContext = {
      type: "file",
      uploadedUrl: "https://cdn.example.org/evidence/IMG_100.jpg",
      fileName: "IMG_100.jpg",
      materialRole: "execution_proof" as const,
      countsAsExecutionProof: true,
      applied: true,
    };
    const confirmedExecution = {
      type: "file",
      uploadedUrl: "https://cdn.example.org/evidence/applied-session-2026-12-01.pdf",
      storageKey: "uploads/u1/applied-session-2026-12-01.pdf",
      artifactOrigin: "owned_upload" as const,
      text: "تم تنفيذ حصة القراءة المتدرجة مع الصف الخامس أ وتوثيق عينات مجهّلة لأعمال الطالبات.",
      executionDate: "2026-12-01",
      materialRole: "execution_proof" as const,
      countsAsExecutionProof: true,
      applied: true,
    };
    expect(hasPortfolioEvidence(unusedWorksheet)).toBe(false);
    expect(hasPortfolioEvidence(bareFileNoContext)).toBe(false);
    expect(evaluateCriterionDisplayReadiness([unusedWorksheet])).toMatchObject({
      readyForDisplay: false,
      status: "supporting_only",
      executionProofCount: 0,
      supportingCount: 1,
    });
    expect(evaluateCriterionDisplayReadiness([unusedWorksheet, confirmedExecution])).toMatchObject({
      readyForDisplay: true,
      status: "ready",
      executionProofCount: 1,
      supportingCount: 1,
    });

    // 2. Domain role normalization NEVER upgrades a supporting asset to execution_proof
    expect(
      normalizeEvidenceRole("execution_proof", { materialRole: "supporting_material" }),
    ).toBe("supporting_material");
    expect(
      normalizeEvidenceRole("execution_proof", { countsAsExecutionProof: false }),
    ).toBe("supporting_material");
    expect(normalizeEvidenceRole("impact_measurement", {})).toBe("impact_measurement");

    // 3. Standards coverage matrix gives 0 coverage for supporting-only worksheet, 1 for confirmed execution record
    const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
    ).map((seed, idx) => ({
      id: idx + 1,
      standardKey: seed.standardKey,
      version: seed.version,
      title: seed.title,
      data: { packId: seed.packId, weightPercent: seed.weightPercent, domainLabel: seed.domainLabel },
    }));

    const onlySupporting = buildSmartEvidenceCoverage({
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      standards: teacherSeeds,
      assets: [
        {
          id: 100,
          title: "ورقة عمل غير مطبقة",
          kind: "file",
          materialRole: "supporting_material",
          countsAsExecutionProof: false,
        },
      ],
      links: [{ assetId: 100, standardVersionId: 4, note: "ورقة معدة للطباعة" }],
    });
    expect(onlySupporting.coveredStandards).toBe(0);
    expect(onlySupporting.executionProofStandards).toBe(0);
    expect(onlySupporting.supportingOnlyStandards).toBe(1);
    expect(onlySupporting.weightedCoveragePercent).toBe(0);

    const withConfirmedRecord = buildSmartEvidenceCoverage({
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      standards: teacherSeeds,
      assets: [
        {
          id: 100,
          title: "ورقة عمل غير مطبقة",
          kind: "file",
          materialRole: "supporting_material",
          countsAsExecutionProof: false,
        },
        {
          id: 101,
          title: "محضر تطبيق مؤرخ لورقة العمل مع عينة طلابية",
          kind: "file",
          materialRole: "execution_proof",
          countsAsExecutionProof: true,
        },
      ],
      links: [
        { assetId: 100, standardVersionId: 4, note: "مساندة" },
        {
          assetId: 101,
          standardVersionId: 4,
          role: "execution_proof",
          note: "تطبيق فعلي بتاريخ 2026-12-01",
          observedAt: "2026-12-01",
        },
      ],
    });
    expect(withConfirmedRecord.coveredStandards).toBe(1);
    expect(withConfirmedRecord.executionProofStandards).toBe(1);
    expect(withConfirmedRecord.supportingOnlyStandards).toBe(0);
  });
});

describe("P1 Versioned 8-Model / 123-Weight Standards Registry (W01–W03, A01, A02, A57)", () => {
  it("contains all 8 verified MoE 2nd Edition models with exact 123 weights, unique IDs, complete Arabic L1–L5 rubrics, and RTL metadata", () => {
    expect(OFFICIAL_MOE_ED2_MODELS_LIST).toHaveLength(8);
    const totalPositions = OFFICIAL_MOE_ED2_MODELS_LIST.reduce(
      (sum, model) => sum + model.criteria.length,
      0,
    );
    expect(totalPositions).toBe(123);

    const seenIds = new Set<string>();
    const expectedByPage: Record<number, number[]> = {
      14: [10, 10, 10, 10, 10, 10, 10, 5, 5, 10, 10],
      26: [10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 5, 10, 5, 5, 10],
      29: [10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 5, 15, 5, 10],
      32: [10, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
      38: [10, 10, 10, 10, 10, 5, 5, 5, 5, 5, 5, 10, 10],
      42: [20, 5, 5, 5, 5, 10, 10, 10, 10, 5, 5, 5, 5],
      49: [5, 5, 5, 5, 10, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
      50: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 10, 5, 5, 5, 5, 5, 5],
    };

    for (const model of OFFICIAL_MOE_ED2_MODELS_LIST) {
      expect(model.validationStatus).toBe("verified_official");
      expect(model.officialScoringEnabled).toBe(true);
      expect(model.ratingScaleDirection).toEqual(MOE_RTL_RATING_SCALE_DIRECTION);
      const weights = model.criteria.map(c => c.weightPct);
      expect(weights).toEqual(expectedByPage[model.sourcePage]);
      expect(weights.reduce((a, b) => a + b, 0)).toBe(100);

      model.criteria.forEach((c, idx) => {
        expect(c.ordinal).toBe(idx + 1);
        expect(seenIds.has(c.id)).toBe(false);
        seenIds.add(c.id);
        expect(c.titleAr).toMatch(/[\u0600-\u06FF]/);
        for (const lv of ["1", "2", "3", "4", "5"] as const) {
          expect(c.levels[lv]).toMatch(/[\u0600-\u06FF]/);
        }
      });
    }
    expect(seenIds.size).toBe(123);

    // Export shape matches Gate 2 expectations and preserves guidance_only guard
    const exported = buildGate2WeightsRegistryExport("test-sha");
    expect(exported.models).toHaveLength(8);
    expect(exported.additionalModels.every(m => m.validationStatus === "guidance_only" && m.officialScoringEnabled === false)).toBe(true);
    expect(GUIDANCE_ONLY_ROLE_MODELS.length).toBeGreaterThanOrEqual(4);
  });

  it("A01 / W02: fixes Health Counselor p.29 weights (#3=10% parents, #10=5% results analysis) and preserves legacy archive", () => {
    const hcModel = OFFICIAL_MOE_ED2_MODELS.health_counselor;
    expect(hcModel.criteria[2]!.weightPct).toBe(10);
    expect(hcModel.criteria[2]!.titleAr).toContain("أولياء");
    expect(hcModel.criteria[9]!.weightPct).toBe(5);
    expect(hcModel.criteria[9]!.titleAr).toContain("تحليل نتائج");

    const hcStd3 = HEALTH_COUNSELOR_STANDARDS.find(s => s.id === "hc-std-3")!;
    const hcStd10 = HEALTH_COUNSELOR_STANDARDS.find(s => s.id === "hc-std-10")!;
    expect(hcStd3.weight).toBe(10);
    expect(hcStd10.weight).toBe(5);
    expect(HEALTH_COUNSELOR_STANDARDS.reduce((s, c) => s + c.weight, 0)).toBe(100);

    // Legacy weights archived non-destructively
    expect(LEGACY_HEALTH_COUNSELOR_WEIGHTS_V1["hc-std-3"]).toBe(5);
    expect(LEGACY_HEALTH_COUNSELOR_WEIGHTS_V1["hc-std-10"]).toBe(10);
    expect(ARCHIVED_LEGACY_PERFORMANCE_MODELS.some(m => m.roleKey === "health_counselor")).toBe(true);
  });

  it("A02: binds Special Education & Gifted to Teacher Model 1 weights [10..5,5,10,10] + #9 الإدارة الصفية while archiving legacy", () => {
    const seWeights = SPECIAL_ED_STANDARDS.map(s => s.weight);
    expect(seWeights).toEqual([10, 10, 10, 10, 10, 10, 10, 5, 5, 10, 10]);
    expect(SPECIAL_ED_STANDARDS[8]!.title).toBe("الإدارة الصفية");
    expect(LEGACY_SPECIAL_ED_META_V1.weights["se-std-4"]).toBe(15);
    expect(LEGACY_SPECIAL_ED_META_V1.criterion9TitleAr).toBe("التقييم والتشخيص وإدارة السلوك");

    expect(getVersionedRoleStandardStatus("special_ed")).toMatchObject({
      validationStatus: "verified_official",
      officialScoringEnabled: true,
      modelKey: "teacher",
      sourcePage: 14,
      specialtyOverlayId: "special_ed",
    });
    expect(getVersionedRoleStandardStatus("gifted-coordinator")).toMatchObject({
      validationStatus: "verified_official",
      officialScoringEnabled: true,
      modelKey: "teacher",
      sourcePage: 14,
      specialtyOverlayId: "gifted",
    });

    // Unverified roles MUST remain guidance_only with officialScoringEnabled=false
    for (const unverifiedId of ["lrc-librarian", "lrc_specialist", "admin-assistant", "admin_staff", "trainer", "reviewer-supervisor", "supervisor"]) {
      const st = getVersionedRoleStandardStatus(unverifiedId);
      expect(st.validationStatus).toBe("guidance_only");
      expect(st.officialScoringEnabled).toBe(false);
    }

    // Legacy O009 API compatibility preserved for existing contract tests
    expect(NON_TEACHER_ROLE_STANDARD_PACKS).toHaveLength(9);
    expect(getRoleStandardPackStatus("principal").referenceStatus).toBe("reference_unverified");
    expect(LEGACY_ROLE_STANDARD_ARCHIVES).toHaveLength(2);
  });

  it("W01 / W03: computes exact weighted estimate only when ALL criteria are rated 1..5 and blocks guidance_only scoring", () => {
    const partialRatings = Object.fromEntries(
      TEACHER_PERFORMANCE_MODEL.criteria.slice(0, 10).map(c => [c.id, { score: 5 }]),
    );
    expect(teacherPerformanceEstimate(partialRatings)).toEqual({ rated: 10, total: 11, value: null });

    const completeTeacher = Object.fromEntries(
      TEACHER_PERFORMANCE_MODEL.criteria.map(c => [c.id, { score: c.weight === 5 ? 4 : 5 }]),
    );
    // 90% weight * 5 + 10% weight * 4 = 490 / 100 = 4.9
    expect(teacherPerformanceEstimate(completeTeacher)).toEqual({ rated: 11, total: 11, value: 4.9 });
    expect(evaluateModelPerformanceEstimate("teacher", completeTeacher)).toMatchObject({
      officialScoringEnabled: true,
      rated: 11,
      total: 11,
      value: 4.9,
      missingCriteriaIds: [],
    });

    // Guidance-only role never produces a numeric score
    expect(evaluateModelPerformanceEstimate(null, completeTeacher)).toMatchObject({
      officialScoringEnabled: false,
      validationStatus: "guidance_only",
      value: null,
    });
  });

  it("A57: Lab Technician #8 detects sufficiency deficit (4 usable kits / 6 required groups => deficit 2) and caps inventory-only at Level 1–2", () => {
    const gap = evaluateLabReadinessGap({
      requiredGroups: 6,
      usableKits: 4,
      hasInventoryReceipt: true,
      hasOperationalCheck: false,
      hasContingencyPlan: false,
    });
    expect(gap.deficit).toBe(2);
    expect(gap.sufficient).toBe(false);
    expect(gap.ready).toBe(false);
    expect(gap.maxRubricLevel).toBeLessThanOrEqual(2);
    expect(gap.warningAr).toContain("عجز");
    expect(gap.warningAr).toContain("2");

    const readyL4 = evaluateLabReadinessGap({
      requiredGroups: 6,
      usableKits: 6,
      hasInventoryReceipt: true,
      hasOperationalCheck: true,
      hasContingencyPlan: false,
    });
    expect(readyL4.deficit).toBe(0);
    expect(readyL4.ready).toBe(true);
    expect(readyL4.maxRubricLevel).toBe(4);

    const readyL5 = evaluateLabReadinessGap({
      requiredGroups: 6,
      usableKits: 6,
      hasInventoryReceipt: true,
      hasOperationalCheck: true,
      hasContingencyPlan: true,
    });
    expect(readyL5.maxRubricLevel).toBe(5);

    const lt8 = LAB_TECHNICIAN_STANDARDS.find(s => s.id === "lt-std-8")!;
    expect(lt8.items[0]!.subItems?.some(s => s.title.includes("الكفاية"))).toBe(true);
    expect(lt8.items[0]!.subItems?.some(s => s.title.includes("جاهزية"))).toBe(true);
    expect(lt8.items[0]!.subItems?.some(s => s.title.includes("خطة بديلة"))).toBe(true);
  });
});

describe("P1 Canonical Role Reconciliation (A03)", () => {
  it("maps all 14 onboarding roles, 16+3 role packs, and 12 evidence jobs via stable IDs without index lookups", () => {
    expect(ONBOARDING_ROLE_CATALOG).toHaveLength(14);
    for (const entry of ONBOARDING_ROLE_CATALOG) {
      const resolved = resolveOnboardingRoleSelection(entry.id);
      expect(resolved.entry.id).toBe(entry.id);
      expect(resolved.binding.validationStatus).toBe(entry.validationStatus);
      expect(resolved.binding.officialScoringEnabled).toBe(entry.officialScoringEnabled);
    }

    for (const packId of ACCEPTED_ROLE_PACK_IDS) {
      const canonical = resolveCanonicalRolePackId(packId);
      expect(canonical).not.toBeNull();
      expect(ROLE_PACK_IDS).toContain(canonical);
      expect(resolveRoleEvaluationBinding(packId)).not.toBeNull();
    }

    // Cross-checks between canonical RolePackIds and all-jobs-standards lookup
    expect(getStandardsForJob("principal")).toBe(PRINCIPAL_STANDARDS);
    expect(getStandardsForJob("deputy-academic")).toBe(VICE_PRINCIPAL_STANDARDS);
    expect(getStandardsForJob("counselor-student")).toBe(COUNSELOR_STANDARDS);
    expect(getStandardsForJob("counselor-health")).toBe(HEALTH_COUNSELOR_STANDARDS);
    expect(getStandardsForJob("activity-leader")).toBe(ACTIVITY_LEADER_STANDARDS);
    expect(getStandardsForJob("lab-technician")).toBe(LAB_TECHNICIAN_STANDARDS);
    expect(getStandardsForJob("lab_tech")).toBe(LAB_TECHNICIAN_STANDARDS);
    expect(getStandardsForJob("kindergarten-teacher")).toBe(KINDERGARTEN_STANDARDS);
    expect(getStandardsForJob("special-ed-teacher")).toBe(SPECIAL_ED_STANDARDS);
    expect(getStandardsForJob("sped_teacher")).toBe(SPECIAL_ED_STANDARDS);
  });
});

describe("P1 Coverage Separation, Substantive Readiness, Upload Compatibility, Historical Cycles & Concurrency (A05, A06, A19, A37, A53, A54)", () => {
  it("A05: separates self-ratings, linked execution coverage, supporting-only, and human verification with explicit denominators", () => {
    const allRatings = Object.fromEntries(
      TEACHER_PERFORMANCE_MODEL.criteria.map(c => [c.id, { score: 5 }]),
    );
    const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
    ).map((seed, idx) => ({
      id: idx + 1,
      standardKey: seed.standardKey,
      version: seed.version,
      title: seed.title,
      data: { packId: seed.packId, weightPercent: seed.weightPercent, domainLabel: seed.domainLabel },
    }));

    // 11 ratings with 0 assets => 0 evidence coverage
    const ratingsOnly = buildSmartEvidenceCoverage({
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      selfRatings: allRatings,
      standards: teacherSeeds,
      assets: [],
      links: [],
    });
    expect(ratingsOnly.selfRatedStandards).toBe(11);
    expect(ratingsOnly.coveredStandards).toBe(0);
    expect(ratingsOnly.verifiedStandards).toBe(0);
    expect(ratingsOnly.coveragePercent).toBe(0);
    expect(ratingsOnly.metricsSummary.selfRating).toMatchObject({ count: 11, denominator: 11 });
    expect(ratingsOnly.metricsSummary.linkedCoverage).toMatchObject({ count: 0, denominator: 11, percent: 0 });

    // Server helper also computes 0% coveragePercent when 11 ratings have 0 execution assets
    const serverCoverage = computeSeparatedPerformanceCoverage({
      modelKey: "teacher",
      ratings: allRatings,
      assetLinks: [],
    });
    expect(serverCoverage.rated).toBe(11);
    expect(serverCoverage.estimate).toBe(5);
    expect(serverCoverage.coveredCriteriaCount).toBe(0);
    expect(serverCoverage.coveragePercent).toBe(0);

    // 11 pending text items => 0 verified
    const pendingTexts = buildSmartEvidenceCoverage({
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      standards: teacherSeeds,
      assets: teacherSeeds.map(s => ({ id: s.id + 500, title: `نص ${s.id}`, kind: "text" })),
      links: teacherSeeds.map(s => ({
        assetId: s.id + 500,
        standardVersionId: s.id,
        note: "ملاحظة بانتظار المراجعة",
        verificationStatus: "pending_review" as const,
      })),
    });
    expect(pendingTexts.coveredStandards).toBe(11);
    expect(pendingTexts.verifiedStandards).toBe(0);
    expect(pendingTexts.verifiedCoveragePercent).toBe(0);
    expect(pendingTexts.pendingReviewStandards).toBe(11);
  });

  it("A06: rejects title-only, date-only, field-name-only, and unapplied blank worksheets from showing جاهز للعرض", () => {
    const metadataOnly = {
      type: "text",
      formData: {
        title: "درس التخطيط",
        report_title: "ورقة عمل",
        date: "2026-12-01",
        fieldName: "المعيار الأول",
      },
    };
    const dateOnlyText = { type: "text", text: "2026-12-01" };
    const blankWorksheet = {
      type: "file",
      uploadedUrl: "https://example.org/blank.pdf",
      status: "blank_worksheet",
    };

    expect(hasPortfolioEvidence(metadataOnly)).toBe(false);
    expect(hasPortfolioEvidence(dateOnlyText)).toBe(false);
    expect(hasPortfolioEvidence(blankWorksheet)).toBe(false);
    expect(criterionEvidenceCoverage([metadataOnly, dateOnlyText])).toEqual({
      status: "partial",
      count: 0,
    });
    expect(evaluateCriterionDisplayReadiness([metadataOnly, dateOnlyText, blankWorksheet]).readyForDisplay).toBe(
      false,
    );

    // Bare text note without owned artifact stays self_declaration (P1.1); owned uploaded artifact or human-verified observation passes
    const bareNote = { type: "text", formData: { result: "تحسن متوسط الصف من 68% إلى 86% بعد التدخل" } };
    expect(hasPortfolioEvidence(bareNote)).toBe(false);
    const substantive = {
      type: "file",
      fileName: "intervention-report.pdf",
      uploadedUrl: "/api/storage/intervention-report.pdf",
      storageKey: "uploads/u1/intervention-report.pdf",
      artifactOrigin: "owned_upload" as const,
      formData: { result: "تحسن متوسط الصف من 68% إلى 86% بعد التدخل" },
    };
    expect(hasPortfolioEvidence(substantive)).toBe(true);
    expect(evaluateCriterionDisplayReadiness([substantive]).readyForDisplay).toBe(true);
  });

  it("A19: validates file compatibility before upload and provides honest alternatives for video, Office, empty, and oversized files", () => {
    expect(
      validateEvidenceFileBeforeUpload({ name: "report.pdf", size: 1024, type: "application/pdf" }),
    ).toEqual({ valid: true, mimeType: "application/pdf", extension: "pdf" });
    expect(
      validateEvidenceFileBeforeUpload({ name: "photo.JPEG", size: 2048, type: "image/jpeg" }),
    ).toEqual({ valid: true, mimeType: "image/jpeg", extension: "jpeg" });

    const video = validateEvidenceFileBeforeUpload({ name: "lesson.mp4", size: 5000, type: "video/mp4" });
    expect(video.valid).toBe(false);
    if (!video.valid) {
      expect(video.code).toBe("unsupported_video");
      expect(video.alternativeAr).toContain("رابط");
    }

    const docx = validateEvidenceFileBeforeUpload({ name: "plan.docx", size: 4000 });
    expect(docx.valid).toBe(false);
    if (!docx.valid) {
      expect(docx.code).toBe("unsupported_office");
      expect(docx.alternativeAr).toContain("PDF");
    }

    const empty = validateEvidenceFileBeforeUpload({ name: "empty.pdf", size: 0 });
    expect(empty.valid).toBe(false);
    if (!empty.valid) expect(empty.code).toBe("empty");

    const huge = validateEvidenceFileBeforeUpload({
      name: "huge.pdf",
      size: DEFAULT_MAX_EVIDENCE_UPLOAD_BYTES + 1,
    });
    expect(huge.valid).toBe(false);
    if (!huge.valid) expect(huge.code).toBe("oversized");
  });

  it("A37: preserves historical/missing standards versions read-only without silently restamping current edition", () => {
    const missingVersion = resolveStoredPerformanceRecordVersion(
      { ratings: { "std-1": { score: 4 } } },
      MOE_GUIDE_ED2_VERSION,
    );
    expect(missingVersion).toMatchObject({
      storedVersion: "unversioned-legacy",
      currentModelVersion: MOE_GUIDE_ED2_VERSION,
      isHistoricalReadOnly: true,
      requiresExplicitMigration: true,
      archivedHistoricalRatings: { "std-1": { score: 4 } },
    });

    const oldVersion = resolveStoredPerformanceRecordVersion(
      { version: "2026.1", ratings: { "std-1": { score: 5 }, "std-2": { score: 4 } } },
      MOE_GUIDE_ED2_VERSION,
    );
    expect(oldVersion.storedVersion).toBe("2026.1");
    expect(oldVersion.isHistoricalReadOnly).toBe(true);
    expect(oldVersion.archivedHistoricalRatings).toEqual({
      "std-1": { score: 5 },
      "std-2": { score: 4 },
    });

    const currentVersion = resolveStoredPerformanceRecordVersion(
      { version: MOE_GUIDE_ED2_VERSION, ratings: { "std-1": { score: 5 } } },
      MOE_GUIDE_ED2_VERSION,
    );
    expect(currentVersion.isHistoricalReadOnly).toBe(false);
    expect(currentVersion.archivedHistoricalRatings).toBeNull();
  });

  it("A53 & A54: normalizes duplicate URLs within same scope only and aborts stale delete confirmation when concurrent links appear", () => {
    // A53 URL normalization + DuplicateAssetError contract
    expect(normalizeExternalUrlForDedupe("https://Example.ORG/proof/?b=2&a=1")).toBe(
      normalizeExternalUrlForDedupe("https://example.org/proof?a=1&b=2"),
    );
    expect(normalizeExternalUrlForDedupe("https://Example.ORG/proof/")).toBe(
      normalizeExternalUrlForDedupe("https://example.org/proof"),
    );

    const err = new DuplicateAssetError("مكرر", 15, "شاهد مكرر", "url");
    expect(err.existingAssetId).toBe(15);
    expect(err.options).toEqual(["reuse", "create_separate"]);

    // A54: Concurrent link added after delete dialog snapshot opened => MUST detect change & abort
    const snapshotBeforeRace = {
      expectedActiveLinkIds: [10],
      expectedActiveWorkIds: [100],
      expectedSelfEvalBlockIds: [],
      expectedImpactCount: 1,
    };
    const liveUnchanged = {
      activeLinkIds: [10],
      activeWorkIds: [100],
      selfEvalBlockIds: [],
      totalImpactCount: 1,
    };
    const liveAfterConcurrentLink = {
      activeLinkIds: [10, 11],
      activeWorkIds: [100, 200],
      selfEvalBlockIds: [],
      totalImpactCount: 2,
    };
    expect(hasDeleteImpactChanged(liveUnchanged, snapshotBeforeRace)).toBe(false);
    expect(hasDeleteImpactChanged(liveAfterConcurrentLink, snapshotBeforeRace)).toBe(true);

    const conflictErr = new AssetDeleteConflictError(
      "تغيّر الأثر",
      "stale_impact_changed",
      liveAfterConcurrentLink,
    );
    expect(conflictErr.conflictReason).toBe("stale_impact_changed");
    expect(conflictErr.currentImpact?.activeWorkIds).toEqual([100, 200]);
  });
});

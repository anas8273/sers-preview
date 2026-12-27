import { describe, expect, it } from "vitest";
import {
  buildBuiltinStandardPacks,
  checkBuiltinStandardsDiff,
  diffStandardPacks,
  validateAllOfficialMoEEd2Standards,
} from "../scripts/check-standards-diff";
import {
  ARCHIVED_LEGACY_PACK_IDS,
  ARCHIVED_LEGACY_STANDARD_SEEDS,
  buildSmartEvidenceCoverage,
  getOfficialMoEEd2SeedSummary,
  getOfficialStandardSeedsByPack,
  GUIDANCE_ONLY_PACK_SUMMARIES,
  LEGACY_HEALTH_COUNSELOR_LINKS,
  LEGACY_SPECIAL_ED_LINKS,
  OFFICIAL_SAUDI_STANDARD_SEEDS,
  OFFICIAL_STANDARD_PACK_IDS,
} from "../shared/saudi-standards-packs";
import {
  evaluateLabReadinessGap,
  evaluateModelPerformanceEstimate,
  OFFICIAL_MOE_ED2_MODELS,
  OFFICIAL_MOE_ED2_MODELS_LIST,
} from "../shared/teacher-performance-model";

describe("R73-NEW-05: Saudi MoE Ed.2 8-Model / 123-Weight Seeds & Standards Diff Gate", () => {
  it("non-destructively seeds all 8 official MoE Ed.2 models (123/123 weights) while preserving every historical pack", () => {
    const summary = getOfficialMoEEd2SeedSummary();
    expect(summary.officialModelsCount).toBe(8);
    expect(summary.totalOfficialCriteria).toBe(123);
    expect(summary.totalSeededOfficialCriteria).toBe(123);

    const expectedCounts: Record<string, number> = {
      "saudi-teacher-performance-11": 11,
      "saudi-activity-leader-performance-15": 15,
      "saudi-health-counselor-performance-14": 14,
      "saudi-kindergarten-performance-19": 19,
      "saudi-lab-technician-performance-13": 13,
      "saudi-counselor-performance-13": 13,
      "saudi-vice-principal-performance-19": 19,
      "saudi-principal-performance-19": 19,
    };

    for (const model of OFFICIAL_MOE_ED2_MODELS_LIST) {
      expect(OFFICIAL_STANDARD_PACK_IDS).toContain(model.packId);
      const seeds = getOfficialStandardSeedsByPack(model.packId as any);
      expect(seeds).toHaveLength(expectedCounts[model.packId]!);
      expect(seeds.reduce((sum, s) => sum + (s.weightPercent ?? 0), 0)).toBe(100);
      expect(seeds.every(s => s.version === "moe-ed2")).toBe(true);
      expect(seeds.every(s => s.modelKey === model.modelKey)).toBe(true);
      expect(seeds.every(s => Boolean(s.canonicalCriterionId))).toBe(true);
      expect(seeds.map(s => s.standardKey)).toEqual(model.criteria.map(c => c.key));
      expect(seeds.map(s => s.weightPercent)).toEqual(model.criteria.map(c => c.weightPct));
    }

    // Teacher p.14 footnote covers Special Ed & Gifted specialties
    const teacherSeeds = getOfficialStandardSeedsByPack("saudi-teacher-performance-11");
    expect(teacherSeeds[0]?.coveredSpecialtyRoles).toEqual(
      expect.arrayContaining(["special-ed-teacher", "gifted-coordinator"]),
    );

    // Historical and supplementary packs remain 100% preserved & globally unique
    expect(summary.historicalPacks.teacherEval7Count).toBe(7);
    expect(summary.historicalPacks.teacherProfessionalStandards11Count).toBe(11);
    expect(summary.historicalPacks.etecSchoolAccreditation10Count).toBe(10);
    expect(summary.historicalPacks.archivedLegacyPackIds).toEqual([
      "legacy-health-counselor-v1",
      "legacy-special-ed-v1",
    ]);
    expect(summary.historicalPacks.archivedLegacySeedCount).toBe(25);

    const activeKeys = OFFICIAL_SAUDI_STANDARD_SEEDS.map(s => s.standardKey);
    expect(OFFICIAL_SAUDI_STANDARD_SEEDS).toHaveLength(151); // 123 MoE Ed.2 + 7 eval7 + 11 std11 + 10 ETEC
    expect(new Set(activeKeys).size).toBe(activeKeys.length);

    // Archived legacy packs remain separate & read-only (never mixed into active seeds)
    expect(ARCHIVED_LEGACY_PACK_IDS).toEqual([
      "legacy-health-counselor-v1",
      "legacy-special-ed-v1",
    ]);
    expect(ARCHIVED_LEGACY_STANDARD_SEEDS.every(s => s.archivedSuperseded === true)).toBe(true);
    expect(Object.keys(LEGACY_HEALTH_COUNSELOR_LINKS)).toHaveLength(14);
    expect(Object.keys(LEGACY_SPECIAL_ED_LINKS)).toHaveLength(11);
  });

  it("validateAllOfficialMoEEd2Standards passes all 8 models, 123/123 weights, A01/A02/A57, and historicalCyclePreserved=true", () => {
    const audit = validateAllOfficialMoEEd2Standards();
    expect(audit.errors).toEqual([]);
    expect(audit.passed).toBe(true);
    expect(audit.modelsCount).toBe(8);
    expect(audit.totalCriteriaCount).toBe(123);
    expect(audit.seededCriteriaCount).toBe(123);
    expect(audit.allWeightsSum100).toBe(true);
    expect(audit.allSeedsParityOk).toBe(true);
    expect(audit.a01WeightInvariantsVerified).toBe(true);
    expect(audit.a02GuidanceOnlyRolesVerified).toBe(true);
    expect(audit.a57LabReadinessVerified).toBe(true);
    expect(audit.specialtyRolesMappedToTeacher).toBe(true);
    expect(audit.historicalCyclePreserved).toBe(true);
    expect(audit.historicalPacksPreserved.allPreserved).toBe(true);

    // Guidance-only roles strictly block numeric scoring (A02)
    expect(GUIDANCE_ONLY_PACK_SUMMARIES.length).toBeGreaterThanOrEqual(4);
    for (const role of ["librarian", "lrc-librarian", "supervisor", "reviewer-supervisor", "admin-assistant", "trainer"]) {
      const est = evaluateModelPerformanceEstimate(role, { "std-1": { score: 5 } });
      expect(est.officialScoringEnabled).toBe(false);
      expect(est.validationStatus).toBe("guidance_only");
      expect(est.value).toBeNull();
    }

    // A57 Lab Technician Criterion #8 operational readiness
    const deficitRes = evaluateLabReadinessGap({
      requiredGroups: 6,
      usableKits: 4,
      hasInventoryReceipt: true,
      hasOperationalCheck: false,
    });
    expect(deficitRes).toMatchObject({
      deficit: 2,
      sufficient: false,
      ready: false,
      maxRubricLevel: 1,
    });
  });

  it("checkBuiltinStandardsDiff blocks A01 legacy weight/title drift while preserving historical cycles", () => {
    const diff = checkBuiltinStandardsDiff();
    expect(diff.historicalCyclePreserved).toBe(true);
    expect(diff.moeEd2Audit.passed).toBe(true);

    // Health Counselor legacy v1 (#3=5%, #10=10%) -> MoE Ed.2 (#3=10%, #10=5%)
    expect(diff.legacyHealthV1ToEd2.sourceCounts.total).toBe(14);
    expect(diff.legacyHealthV1ToEd2.targetCounts.total).toBe(14);
    expect(diff.legacyHealthV1ToEd2.counts.weight_changed).toBe(2);
    expect(diff.legacyHealthV1ToEd2.counts.unchanged).toBe(12);
    expect(diff.legacyHealthV1ToEd2.historicalCyclePreserved).toBe(true);
    expect(diff.legacyHealthV1ToEd2.autoMigrateBlockedKeys).toEqual(
      expect.arrayContaining(["SA-HEALTH-PERF-03", "SA-HEALTH-PERF-10"]),
    );

    // Special Ed legacy v1 (#3=5%, #4=15%, #9 diagnostic) -> Teacher MoE Ed.2 (#3=10%, #4=10%, #9 classroom mgmt)
    expect(diff.legacySpecialEdV1ToTeacherEd2.sourceCounts.total).toBe(11);
    expect(diff.legacySpecialEdV1ToTeacherEd2.targetCounts.total).toBe(11);
    expect(diff.legacySpecialEdV1ToTeacherEd2.counts.weight_changed).toBe(2);
    expect(diff.legacySpecialEdV1ToTeacherEd2.counts.title_or_scope_changed).toBe(1);
    expect(diff.legacySpecialEdV1ToTeacherEd2.historicalCyclePreserved).toBe(true);
    expect(diff.legacySpecialEdV1ToTeacherEd2.autoMigrateBlockedKeys).toEqual(
      expect.arrayContaining([
        "SA-TEACHER-PERF-03",
        "SA-TEACHER-PERF-04",
        "SA-TEACHER-PERF-09",
      ]),
    );

    // Tampered weight pack fails auto-migration cleanly
    const packs = buildBuiltinStandardPacks();
    const tamperedLab = {
      ...packs.officialMoEEd2Packs.lab_technician,
      version: "tampered-test",
      entries: packs.officialMoEEd2Packs.lab_technician.entries.map((entry, idx) =>
        idx === 7 ? { ...entry, weightPercent: 15 } : entry,
      ),
    };
    const tamperedReport = diffStandardPacks(packs.officialMoEEd2Packs.lab_technician, tamperedLab);
    expect(tamperedReport.counts.weight_changed).toBe(1);
    expect(tamperedReport.autoMigrateBlockedKeys).toContain("SA-LAB-PERF-08");
  });

  it("buildSmartEvidenceCoverage preserves exact denominators and MoE Ed.2 weights across all 8 official role packs", () => {
    for (const model of OFFICIAL_MOE_ED2_MODELS_LIST) {
      const seeds = getOfficialStandardSeedsByPack(model.packId as any).map((seed, idx) => ({
        id: idx + 1,
        standardKey: seed.standardKey,
        version: seed.version,
        title: seed.title,
        data: { packId: seed.packId, weightPercent: seed.weightPercent, domainLabel: seed.domainLabel },
      }));

      const firstWeight = OFFICIAL_MOE_ED2_MODELS[model.modelKey].criteria[0]!.weightPct;
      const matrix = buildSmartEvidenceCoverage({
        packId: model.packId as any,
        standards: seeds,
        assets: [{ id: 10, title: "شاهد تنفيذ موثق", kind: "file" }],
        links: [{ assetId: 10, standardVersionId: 1, note: "موثق" }],
      });
      expect(matrix.totalStandards).toBe(model.criteria.length);
      expect(matrix.denominator).toBe(model.criteria.length);
      expect(matrix.coveredStandards).toBe(1);
      expect(matrix.weightedCoveragePercent).toBe(firstWeight);
    }
  });
});

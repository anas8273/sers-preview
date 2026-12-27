import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  ARCHIVED_LEGACY_PACK_IDS,
  ARCHIVED_LEGACY_STANDARD_SEEDS,
  LEGACY_HEALTH_COUNSELOR_LINKS,
  LEGACY_SPECIAL_ED_LINKS,
  LEGACY_TEACHER_PERFORMANCE_LINKS,
  OFFICIAL_SAUDI_STANDARD_SEEDS,
} from "../shared/saudi-standards-packs";
import { SELF_EVALUATION_INDICATORS } from "../shared/self-evaluation";
import {
  ARCHIVED_LEGACY_PERFORMANCE_MODELS,
  evaluateLabReadinessGap,
  evaluateModelPerformanceEstimate,
  GUIDANCE_ONLY_ROLE_MODELS,
  MOE_GUIDE_ED2_CANONICAL_URL,
  MOE_GUIDE_ED2_VERSION,
  OFFICIAL_MOE_ED2_MODELS,
  OFFICIAL_MOE_ED2_MODELS_LIST,
  resolveOfficialModelKeyFromRole,
  TEACHER_PERFORMANCE_MODEL,
  type OfficialPerformanceModelKey,
} from "../shared/teacher-performance-model";

export const StandardEntrySchema = z.object({
  key: z.string().min(1),
  title: z.string().min(1),
  weightPercent: z.number().min(0).max(100).nullable().optional(),
  applicableTo: z.enum(["all", "private_only"]).optional(),
  domainLabel: z.string().optional(),
});

export const StandardPackSchema = z.object({
  packId: z.string().min(1),
  version: z.string().min(1),
  entries: z.array(StandardEntrySchema),
  keyAliases: z.record(z.string(), z.string()).optional(),
});

export type StandardEntry = z.infer<typeof StandardEntrySchema>;
export type StandardPack = z.infer<typeof StandardPackSchema>;

export type DiffClassification =
  | "unchanged"
  | "formatting_only"
  | "weight_changed"
  | "title_or_scope_changed"
  | "key_semantic_collision"
  | "added"
  | "removed";

export type StandardDiffItem = {
  sourceKey: string | null;
  targetKey: string | null;
  classification: DiffClassification;
  jaccardSimilarity: number | null;
  sourceTitle: string | null;
  targetTitle: string | null;
  sourceWeight: number | null;
  targetWeight: number | null;
  autoMigrateAllowed: boolean;
  requiresHumanReview: boolean;
  reason: string;
};

export type StandardPackDiffReport = {
  sourcePackId: string;
  sourceVersion: string;
  targetPackId: string;
  targetVersion: string;
  sourceCounts: { total: number; applicableAll: number };
  targetCounts: { total: number; applicableAll: number };
  historicalCyclePreserved: boolean;
  counts: Record<DiffClassification, number>;
  autoMigrateBlockedKeys: string[];
  requiresHumanReviewCount: number;
  items: StandardDiffItem[];
};

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_TATWEEL = /\u0640/g;
const PUNCTUATION_AND_SYMBOLS = /[^\p{L}\p{N}\s]+/gu;

export function normalizeArabicForComparison(value: string): string {
  return value
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS, "")
    .replace(ARABIC_TATWEEL, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(PUNCTUATION_AND_SYMBOLS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function jaccardSimilarity(a: string, b: string): number {
  const tokensA = new Set(
    normalizeArabicForComparison(a)
      .split(" ")
      .filter(Boolean),
  );
  const tokensB = new Set(
    normalizeArabicForComparison(b)
      .split(" ")
      .filter(Boolean),
  );
  if (tokensA.size === 0 && tokensB.size === 0) return 1;
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return Number((intersection / union).toFixed(4));
}

const SEMANTIC_COLLISION_THRESHOLD = 0.45;

export function diffStandardPacks(
  rawSource: StandardPack,
  rawTarget: StandardPack,
): StandardPackDiffReport {
  const source = StandardPackSchema.parse(rawSource);
  const target = StandardPackSchema.parse(rawTarget);

  const aliases = source.keyAliases ?? {};
  const sourceEntriesByEffectiveKey = new Map<string, StandardEntry[]>();
  for (const entry of source.entries) {
    const effectiveKey = aliases[entry.key] ?? entry.key;
    const group = sourceEntriesByEffectiveKey.get(effectiveKey);
    if (group) group.push(entry);
    else sourceEntriesByEffectiveKey.set(effectiveKey, [entry]);
  }
  const targetByKey = new Map<string, StandardEntry>(
    target.entries.map(entry => [entry.key, entry]),
  );

  const items: StandardDiffItem[] = [];
  const counts: Record<DiffClassification, number> = {
    unchanged: 0,
    formatting_only: 0,
    weight_changed: 0,
    title_or_scope_changed: 0,
    key_semantic_collision: 0,
    added: 0,
    removed: 0,
  };
  const autoMigrateBlockedKeys: string[] = [];

  for (const [effectiveKey, srcEntries] of sourceEntriesByEffectiveKey.entries()) {
    const tgtEntry = targetByKey.get(effectiveKey);
    if (srcEntries.length > 1) {
      const blockedKey = tgtEntry?.key ?? effectiveKey;
      if (!autoMigrateBlockedKeys.includes(blockedKey)) {
        autoMigrateBlockedKeys.push(blockedKey);
      }
      const collidingSourceKeys = srcEntries.map(e => e.key).join(", ");
      for (const srcEntry of srcEntries) {
        counts.key_semantic_collision += 1;
        items.push({
          sourceKey: srcEntry.key,
          targetKey: tgtEntry?.key ?? null,
          classification: "key_semantic_collision",
          jaccardSimilarity: tgtEntry
            ? jaccardSimilarity(srcEntry.title, tgtEntry.title)
            : null,
          sourceTitle: srcEntry.title,
          targetTitle: tgtEntry?.title ?? null,
          sourceWeight: srcEntry.weightPercent ?? null,
          targetWeight: tgtEntry?.weightPercent ?? null,
          autoMigrateAllowed: false,
          requiresHumanReview: true,
          reason: `Duplicate source mapping to effectiveKey ${effectiveKey} via keyAliases (${collidingSourceKeys}); auto-migration blocked.`,
        });
      }
      continue;
    }

    const srcEntry = srcEntries[0]!;
    if (!tgtEntry) {
      counts.removed += 1;
      items.push({
        sourceKey: srcEntry.key,
        targetKey: null,
        classification: "removed",
        jaccardSimilarity: null,
        sourceTitle: srcEntry.title,
        targetTitle: null,
        sourceWeight: srcEntry.weightPercent ?? null,
        targetWeight: null,
        autoMigrateAllowed: false,
        requiresHumanReview: true,
        reason: "Removed from target standards pack; historical records keep original snapshot.",
      });
      continue;
    }

    const rawSrcTitle = srcEntry.title.normalize("NFKC").trim();
    const rawTgtTitle = tgtEntry.title.normalize("NFKC").trim();
    const normSrcTitle = normalizeArabicForComparison(srcEntry.title);
    const normTgtTitle = normalizeArabicForComparison(tgtEntry.title);
    const jaccard = jaccardSimilarity(srcEntry.title, tgtEntry.title);
    const srcWeight = srcEntry.weightPercent ?? null;
    const tgtWeight = tgtEntry.weightPercent ?? null;
    const weightChanged = srcWeight !== tgtWeight;
    const scopeChanged =
      (srcEntry.applicableTo ?? "all") !== (tgtEntry.applicableTo ?? "all");
    const isDirectSameKey = srcEntry.key === tgtEntry.key;

    let classification: DiffClassification;
    let autoMigrateAllowed = false;
    let requiresHumanReview = false;
    let reason = "";

    if (isDirectSameKey && jaccard < SEMANTIC_COLLISION_THRESHOLD) {
      classification = "key_semantic_collision";
      autoMigrateAllowed = false;
      requiresHumanReview = true;
      autoMigrateBlockedKeys.push(tgtEntry.key);
      reason = `Key collision on ${tgtEntry.key} (Jaccard=${jaccard} < ${SEMANTIC_COLLISION_THRESHOLD}); auto-migration blocked.`;
    } else if (weightChanged) {
      classification = "weight_changed";
      autoMigrateAllowed = false;
      requiresHumanReview = true;
      autoMigrateBlockedKeys.push(tgtEntry.key);
      reason = `Weight changed from ${srcWeight ?? "none"}% to ${tgtWeight ?? "none"}%.`;
    } else if (scopeChanged || normSrcTitle !== normTgtTitle) {
      classification = "title_or_scope_changed";
      autoMigrateAllowed = false;
      requiresHumanReview = true;
      autoMigrateBlockedKeys.push(tgtEntry.key);
      reason = scopeChanged
        ? "Applicability scope changed; requires human review."
        : `Wording changed (Jaccard=${jaccard}); requires human review for subtle threshold/scope shifts.`;
    } else if (rawSrcTitle !== rawTgtTitle) {
      classification = "formatting_only";
      autoMigrateAllowed = true;
      requiresHumanReview = false;
      reason = "Punctuation/hamza/formatting difference only; normalized Arabic text matches.";
    } else {
      classification = "unchanged";
      autoMigrateAllowed = true;
      requiresHumanReview = false;
      reason = "Exact title, scope, and weight match.";
    }

    counts[classification] += 1;
    items.push({
      sourceKey: srcEntry.key,
      targetKey: tgtEntry.key,
      classification,
      jaccardSimilarity: jaccard,
      sourceTitle: srcEntry.title,
      targetTitle: tgtEntry.title,
      sourceWeight: srcWeight,
      targetWeight: tgtWeight,
      autoMigrateAllowed,
      requiresHumanReview,
      reason,
    });
  }

  for (const tgtEntry of target.entries) {
    if (sourceEntriesByEffectiveKey.has(tgtEntry.key)) continue;
    counts.added += 1;
    items.push({
      sourceKey: null,
      targetKey: tgtEntry.key,
      classification: "added",
      jaccardSimilarity: null,
      sourceTitle: null,
      targetTitle: tgtEntry.title,
      sourceWeight: null,
      targetWeight: tgtEntry.weightPercent ?? null,
      autoMigrateAllowed: false,
      requiresHumanReview: true,
      reason: "New standard/indicator added in target; historical cycles keep prior denominator.",
    });
  }

  return {
    sourcePackId: source.packId,
    sourceVersion: source.version,
    targetPackId: target.packId,
    targetVersion: target.version,
    sourceCounts: {
      total: source.entries.length,
      applicableAll: source.entries.filter(e => (e.applicableTo ?? "all") === "all").length,
    },
    targetCounts: {
      total: target.entries.length,
      applicableAll: target.entries.filter(e => (e.applicableTo ?? "all") === "all").length,
    },
    historicalCyclePreserved: true,
    counts,
    autoMigrateBlockedKeys,
    requiresHumanReviewCount: items.filter(item => item.requiresHumanReview).length,
    items,
  };
}

export function buildBuiltinStandardPacks() {
  const teacher7: StandardPack = {
    packId: "saudi-teacher-eval-7",
    version: "2026.1",
    keyAliases: { ...LEGACY_TEACHER_PERFORMANCE_LINKS },
    entries: OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      seed => seed.packId === "saudi-teacher-eval-7",
    ).map(seed => ({
      key: seed.standardKey,
      title: seed.title,
      weightPercent: seed.weightPercent ?? null,
      domainLabel: seed.domainLabel,
    })),
  };

  const teacher11: StandardPack = {
    packId: TEACHER_PERFORMANCE_MODEL.packId,
    version: TEACHER_PERFORMANCE_MODEL.version,
    entries: OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      seed => seed.packId === TEACHER_PERFORMANCE_MODEL.packId,
    ).map(seed => ({
      key: seed.standardKey,
      title: seed.title,
      weightPercent: seed.weightPercent ?? null,
      domainLabel: seed.domainLabel,
    })),
  };

  const etecCurrent: StandardPack = {
    packId: "etec-school-accreditation-2026-v2",
    version: "2026.2",
    entries: SELF_EVALUATION_INDICATORS.map(ind => ({
      key: ind.key,
      title: ind.title,
      applicableTo: ind.applicableTo,
      domainLabel: ind.standardTitle,
    })),
  };

  // Reference 49/52 fixture documented in docs/vnext/13_CORE_JOURNEYS.md:57-69
  // with formatting diff on 1-1-1-1, added 1-5-1-1, and collisions on 2-1-1-9 & 4-1-1-1..4.
  const etec4952Sample: StandardPack = {
    packId: "etec-49-52-reference",
    version: "2026.2-ref",
    entries: [
      ...SELF_EVALUATION_INDICATORS.map(ind => {
        if (ind.key === "1-1-1-1") {
          return {
            key: ind.key,
            title: "تضع المدرسة خطه تشغيلية مكتملة العناصر وفق أهداف تطويرية محددة",
            applicableTo: ind.applicableTo,
            domainLabel: ind.standardTitle,
          };
        }
        if (ind.key === "2-1-1-9") {
          return {
            key: ind.key,
            title: "تعزز المدرسة دافعية المتعلمين للتعلم والاستمتاع به.",
            applicableTo: ind.applicableTo,
            domainLabel: ind.standardTitle,
          };
        }
        if (ind.key === "4-1-1-1") {
          return {
            key: ind.key,
            title: "مواصفات المبنى وخدماته وتوفره.",
            applicableTo: ind.applicableTo,
            domainLabel: ind.standardTitle,
          };
        }
        if (ind.key === "4-1-1-2") {
          return {
            key: ind.key,
            title: "تنظيم مبنى المدرسة ملائم لعدد المتعلمين والمرحلة العمرية.",
            applicableTo: ind.applicableTo,
            domainLabel: ind.standardTitle,
          };
        }
        if (ind.key === "4-1-1-3") {
          return {
            key: ind.key,
            title: "تتوافر فصول ومعامل ملائمة للعملية التعليمية.",
            applicableTo: ind.applicableTo,
            domainLabel: ind.standardTitle,
          };
        }
        if (ind.key === "4-1-1-4") {
          return {
            key: ind.key,
            title: "تتوافر تجهيزات ومصادر تعلم متنوعة.",
            applicableTo: ind.applicableTo,
            domainLabel: ind.standardTitle,
          };
        }
        return {
          key: ind.key,
          title: ind.title,
          applicableTo: ind.applicableTo,
          domainLabel: ind.standardTitle,
        };
      }),
      {
        key: "1-5-1-1",
        title: "تلتزم المدرسة بحماية حقوق المتعلم وسلامته وتكافؤ الفرص.",
        applicableTo: "all",
        domainLabel: "حقوق المتعلم وحمايته",
      },
    ],
  };

  const officialMoEEd2Packs = Object.fromEntries(
    OFFICIAL_MOE_ED2_MODELS_LIST.map(model => [
      model.modelKey,
      {
        packId: model.packId,
        version: model.version,
        entries: OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
          seed => seed.packId === model.packId,
        ).map(seed => ({
          key: seed.standardKey,
          title: seed.title,
          weightPercent: seed.weightPercent ?? null,
          domainLabel: seed.domainLabel,
        })),
      } satisfies StandardPack,
    ]),
  ) as Record<OfficialPerformanceModelKey, StandardPack>;

  const legacyHealthV1: StandardPack = {
    packId: "legacy-health-counselor-v1",
    version:
      ARCHIVED_LEGACY_PERFORMANCE_MODELS.find(
        m => m.legacyModelId === "legacy-health-counselor-v1",
      )?.version ?? "legacy-v1-pre-moe-ed2",
    keyAliases: { ...LEGACY_HEALTH_COUNSELOR_LINKS },
    entries: ARCHIVED_LEGACY_STANDARD_SEEDS.filter(
      seed => seed.packId === "legacy-health-counselor-v1",
    ).map(seed => ({
      key: seed.standardKey,
      title: seed.title,
      weightPercent: seed.weightPercent,
      domainLabel: seed.domainLabel,
    })),
  };

  const legacySpecialEdV1: StandardPack = {
    packId: "legacy-special-ed-v1",
    version:
      ARCHIVED_LEGACY_PERFORMANCE_MODELS.find(
        m => m.legacyModelId === "legacy-special-ed-v1",
      )?.version ?? "legacy-v1-pre-moe-ed2",
    keyAliases: { ...LEGACY_SPECIAL_ED_LINKS },
    entries: ARCHIVED_LEGACY_STANDARD_SEEDS.filter(
      seed => seed.packId === "legacy-special-ed-v1",
    ).map(seed => ({
      key: seed.standardKey,
      title: seed.title,
      weightPercent: seed.weightPercent,
      domainLabel: seed.domainLabel,
    })),
  };

  return {
    teacher7,
    teacher11,
    etecCurrent,
    etec4952Sample,
    officialMoEEd2Packs,
    legacyHealthV1,
    healthEd2: officialMoEEd2Packs.health_counselor,
    legacySpecialEdV1,
  };
}

export type MoEEd2ModelAuditRow = {
  modelNumber: number;
  modelKey: OfficialPerformanceModelKey;
  packId: string;
  version: string;
  sourcePage: number;
  criteriaCount: number;
  seededCount: number;
  weightSum: number;
  seededWeightSum: number;
  rubricLevelsComplete: boolean;
  canonicalUrlValid: boolean;
  rtlScaleVerified: boolean;
  seedParityOk: boolean;
};

export type MoEEd2StandardsAuditReport = {
  modelsCount: number;
  expectedModelsCount: 8;
  totalCriteriaCount: number;
  expectedCriteriaCount: 123;
  seededCriteriaCount: number;
  allWeightsSum100: boolean;
  allSeedsParityOk: boolean;
  a01WeightInvariantsVerified: boolean;
  a02GuidanceOnlyRolesVerified: boolean;
  a57LabReadinessVerified: boolean;
  specialtyRolesMappedToTeacher: boolean;
  historicalPacksPreserved: {
    teacherEval7Count: number;
    teacherEval7WeightSum: number;
    teacherProfessionalStandards11Count: number;
    etecSchoolAccreditation10Count: number;
    archivedLegacyPackIds: string[];
    archivedLegacyHealthV1Count: number;
    archivedLegacySpecialEdV1Count: number;
    allPreserved: boolean;
  };
  guidanceOnlyRoles: Array<{
    roleKey: string;
    packId: string;
    validationStatus: string;
    officialScoringEnabled: boolean;
    scoringBlocked: boolean;
  }>;
  models: MoEEd2ModelAuditRow[];
  historicalCyclePreserved: boolean;
  passed: boolean;
  errors: string[];
};

export function validateAllOfficialMoEEd2Standards(): MoEEd2StandardsAuditReport {
  const errors: string[] = [];
  const seenGlobalKeys = new Set<string>();
  const seenGlobalIds = new Set<string>();

  const models: MoEEd2ModelAuditRow[] = [];
  let totalCriteriaCount = 0;
  let seededCriteriaCount = 0;

  if (OFFICIAL_MOE_ED2_MODELS_LIST.length !== 8) {
    errors.push(`Expected 8 official MoE Ed.2 models, found ${OFFICIAL_MOE_ED2_MODELS_LIST.length}`);
  }

  for (const model of OFFICIAL_MOE_ED2_MODELS_LIST) {
    const seeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === model.packId);
    const weightSum = model.criteria.reduce((sum, c) => sum + c.weightPct, 0);
    const seededWeightSum = seeds.reduce((sum, s) => sum + (s.weightPercent ?? 0), 0);
    totalCriteriaCount += model.criteria.length;
    seededCriteriaCount += seeds.length;

    const rubricLevelsComplete = model.criteria.every(c =>
      (["1", "2", "3", "4", "5"] as const).every(
        lvl => typeof c.levels[lvl] === "string" && c.levels[lvl].trim().length > 0,
      ),
    );
    const canonicalUrlValid =
      model.sourceUrl.startsWith(MOE_GUIDE_ED2_CANONICAL_URL) &&
      !model.sourceUrl.includes("www.moe.gov.sa");
    const rtlScaleVerified =
      model.ratingScaleDirection.dir === "rtl" &&
      model.ratingScaleDirection.visualOrderVerified === true &&
      model.ratingScaleDirection.persistedValueMatchesLabel === true &&
      model.ratingScaleDirection.columnOrder.join(",") === "1,2,3,4,5";

    let seedParityOk = seeds.length === model.criteria.length;
    for (let i = 0; i < model.criteria.length; i += 1) {
      const crit = model.criteria[i]!;
      const seed = seeds[i];
      if (seenGlobalKeys.has(crit.key)) {
        errors.push(`Duplicate official criterion key across models: ${crit.key}`);
      }
      seenGlobalKeys.add(crit.key);
      if (seenGlobalIds.has(crit.id)) {
        errors.push(`Duplicate official criterion id across models: ${crit.id}`);
      }
      seenGlobalIds.add(crit.id);

      if (!Number.isInteger(crit.weightPct) || crit.weightPct <= 0) {
        errors.push(`Non-positive or non-integer weight on ${crit.key}: ${crit.weightPct}`);
      }
      if (!seed) {
        seedParityOk = false;
        errors.push(`Missing seed in OFFICIAL_SAUDI_STANDARD_SEEDS for ${model.packId} / ${crit.key}`);
        continue;
      }
      if (
        seed.standardKey !== crit.key ||
        seed.version !== MOE_GUIDE_ED2_VERSION ||
        seed.weightPercent !== crit.weightPct ||
        normalizeArabicForComparison(seed.title) !== normalizeArabicForComparison(crit.titleAr)
      ) {
        seedParityOk = false;
        errors.push(
          `Seed mismatch on ${model.packId} / ${crit.key} (seedKey=${seed.standardKey}, seedWeight=${seed.weightPercent}, expectedWeight=${crit.weightPct})`,
        );
      }
    }

    if (model.validationStatus !== "verified_official" || !model.officialScoringEnabled) {
      errors.push(`Official model ${model.modelKey} is not verified_official/officialScoringEnabled`);
    }
    if (weightSum !== 100) {
      errors.push(`Model ${model.modelKey} weightSum=${weightSum} (expected 100)`);
    }
    if (seededWeightSum !== 100) {
      errors.push(`Seeded pack ${model.packId} weightSum=${seededWeightSum} (expected 100)`);
    }
    if (!rubricLevelsComplete) {
      errors.push(`Model ${model.modelKey} has incomplete 1..5 Arabic rubric descriptors`);
    }
    if (!canonicalUrlValid) {
      errors.push(`Model ${model.modelKey} sourceUrl is not canonical moe.gov.sa: ${model.sourceUrl}`);
    }
    if (!rtlScaleVerified) {
      errors.push(`Model ${model.modelKey} RTL 1->5 ratingScaleDirection invariant failed`);
    }

    // W03 check: complete ratings -> 5, partial ratings -> null
    const fullRatings = Object.fromEntries(model.criteria.map(c => [c.id, { score: 5 }]));
    const fullEst = evaluateModelPerformanceEstimate(model.modelKey, fullRatings);
    if (fullEst.value !== 5 || fullEst.rated !== model.criteria.length) {
      errors.push(`Model ${model.modelKey} full-5 estimate failed (value=${fullEst.value})`);
    }
    const partialRatings = Object.fromEntries(model.criteria.slice(1).map(c => [c.id, { score: 5 }]));
    const partialEst = evaluateModelPerformanceEstimate(model.modelKey, partialRatings);
    if (partialEst.value !== null) {
      errors.push(`Model ${model.modelKey} partial rating did not block numeric estimate (W03)`);
    }

    models.push({
      modelNumber: model.modelNumber,
      modelKey: model.modelKey,
      packId: model.packId,
      version: model.version,
      sourcePage: model.sourcePage,
      criteriaCount: model.criteria.length,
      seededCount: seeds.length,
      weightSum,
      seededWeightSum,
      rubricLevelsComplete,
      canonicalUrlValid,
      rtlScaleVerified,
      seedParityOk,
    });
  }

  if (totalCriteriaCount !== 123) {
    errors.push(`Expected 123 total criteria across 8 models, found ${totalCriteriaCount}`);
  }
  if (seededCriteriaCount !== 123) {
    errors.push(`Expected 123 seeded official criteria, found ${seededCriteriaCount}`);
  }

  // A01 / W02 pinned weight invariants across models
  const healthC3 = OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria[2]?.weightPct;
  const healthC10 = OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria[9]?.weightPct;
  const healthC12 = OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria[11]?.weightPct;
  const healthC13 = OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria[12]?.weightPct;
  const healthC14 = OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria[13]?.weightPct;
  const vpC5 = OFFICIAL_MOE_ED2_MODELS.vice_principal.criteria[4]?.weightPct;
  const vpC13 = OFFICIAL_MOE_ED2_MODELS.vice_principal.criteria[12]?.weightPct;
  const principalC5 = OFFICIAL_MOE_ED2_MODELS.principal.criteria[4]?.weightPct;
  const principalC13 = OFFICIAL_MOE_ED2_MODELS.principal.criteria[12]?.weightPct;
  const counselorC1 = OFFICIAL_MOE_ED2_MODELS.counselor.criteria[0]?.weightPct;

  const a01WeightInvariantsVerified =
    healthC3 === 10 &&
    healthC10 === 5 &&
    healthC12 === 15 &&
    healthC13 === 5 &&
    healthC14 === 10 &&
    vpC5 === 10 &&
    vpC13 === 5 &&
    principalC5 === 5 &&
    principalC13 === 10 &&
    counselorC1 === 20;
  if (!a01WeightInvariantsVerified) {
    errors.push("A01/W02 pinned weight invariants failed (health/vp/principal/counselor)");
  }

  // Teacher p.14 footnote coverage for Special Ed & Gifted
  const coveredRoles = OFFICIAL_MOE_ED2_MODELS.teacher.coveredSpecialtyRoles ?? [];
  const specialtyRolesMappedToTeacher =
    coveredRoles.includes("special-ed-teacher") &&
    coveredRoles.includes("gifted-coordinator") &&
    resolveOfficialModelKeyFromRole("special_ed") === "teacher" &&
    resolveOfficialModelKeyFromRole("special-ed-teacher") === "teacher" &&
    resolveOfficialModelKeyFromRole("gifted") === "teacher" &&
    resolveOfficialModelKeyFromRole("gifted-coordinator") === "teacher";
  if (!specialtyRolesMappedToTeacher) {
    errors.push("MoE Ed.2 p.14 footnote mapping for Special Ed and Gifted to Teacher model failed");
  }

  // A02 guidance-only roles invariant (librarian, supervisor, admin-assistant, trainer)
  const requiredGuidanceRoles = ["lrc-librarian", "reviewer-supervisor", "admin-assistant", "trainer"];
  const guidanceOnlyRoles = GUIDANCE_ONLY_ROLE_MODELS.map(g => {
    const est = evaluateModelPerformanceEstimate(g.roleKey, { "std-1": { score: 5 } });
    const scoringBlocked =
      !g.officialScoringEnabled &&
      g.validationStatus === "guidance_only" &&
      !est.officialScoringEnabled &&
      est.value === null &&
      resolveOfficialModelKeyFromRole(g.roleKey) === null;
    if (!scoringBlocked) {
      errors.push(`A02 guidance-only role ${g.roleKey} failed numeric-scoring block`);
    }
    return {
      roleKey: g.roleKey,
      packId: g.packId,
      validationStatus: g.validationStatus,
      officialScoringEnabled: g.officialScoringEnabled,
      scoringBlocked,
    };
  });
  for (const alias of ["librarian", "supervisor"]) {
    const aliasEst = evaluateModelPerformanceEstimate(alias, { "std-1": { score: 5 } });
    if (aliasEst.officialScoringEnabled || aliasEst.value !== null || resolveOfficialModelKeyFromRole(alias) !== null) {
      errors.push(`A02 guidance-only alias '${alias}' unexpectedly enabled official scoring`);
    }
  }
  const hasAllRequiredGuidance = requiredGuidanceRoles.every(rk =>
    guidanceOnlyRoles.some(g => g.roleKey === rk && g.scoringBlocked),
  );
  if (!hasAllRequiredGuidance) {
    errors.push("Missing required A02 guidance-only roles (lrc-librarian/reviewer-supervisor/admin-assistant/trainer)");
  }
  const a02GuidanceOnlyRolesVerified =
    hasAllRequiredGuidance && guidanceOnlyRoles.every(g => g.scoringBlocked);

  // A57 Lab Technician Criterion #8 operational readiness check
  const labC8 = OFFICIAL_MOE_ED2_MODELS.lab_technician.criteria[7];
  const labDeficit = evaluateLabReadinessGap({
    requiredGroups: 6,
    usableKits: 4,
    hasInventoryReceipt: true,
    hasOperationalCheck: false,
  });
  const labSufficientNoCheck = evaluateLabReadinessGap({
    requiredGroups: 6,
    usableKits: 6,
    hasInventoryReceipt: true,
    hasOperationalCheck: false,
  });
  const labReady = evaluateLabReadinessGap({
    requiredGroups: 6,
    usableKits: 6,
    hasInventoryReceipt: true,
    hasOperationalCheck: true,
  });
  const a57LabReadinessVerified =
    labC8?.key === "SA-LAB-PERF-08" &&
    labC8.weightPct === 5 &&
    labC8.rubricPage === 40 &&
    labC8.levels["1"].includes("يحصر الاحتياجات") &&
    labDeficit.deficit === 2 &&
    labDeficit.sufficient === false &&
    labDeficit.ready === false &&
    labDeficit.maxRubricLevel === 1 &&
    labSufficientNoCheck.sufficient === true &&
    labSufficientNoCheck.ready === false &&
    labSufficientNoCheck.maxRubricLevel === 3 &&
    labReady.sufficient === true &&
    labReady.ready === true &&
    labReady.maxRubricLevel === 4;
  if (!a57LabReadinessVerified) {
    errors.push("A57 Lab Technician Criterion #8 operational readiness invariant failed");
  }

  // Historical packs preservation (non-destructive)
  const eval7Seeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === "saudi-teacher-eval-7");
  const eval7WeightSum = eval7Seeds.reduce((sum, s) => sum + (s.weightPercent ?? 0), 0);
  const prof11Seeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
    s => s.packId === "saudi-teacher-standards-11",
  );
  const etec10Seeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
    s => s.packId === "etec-school-accreditation-10",
  );
  const archivedHealthSeeds = ARCHIVED_LEGACY_STANDARD_SEEDS.filter(
    s => s.packId === "legacy-health-counselor-v1",
  );
  const archivedSpecialEdSeeds = ARCHIVED_LEGACY_STANDARD_SEEDS.filter(
    s => s.packId === "legacy-special-ed-v1",
  );

  // Confirm active seed keys are globally unique (zero collision across packs)
  const activeKeySet = new Set<string>();
  for (const seed of OFFICIAL_SAUDI_STANDARD_SEEDS) {
    if (activeKeySet.has(seed.standardKey)) {
      errors.push(`Duplicate active standardKey in OFFICIAL_SAUDI_STANDARD_SEEDS: ${seed.standardKey}`);
    }
    activeKeySet.add(seed.standardKey);
  }

  const allHistoricalPreserved =
    eval7Seeds.length === 7 &&
    eval7WeightSum === 100 &&
    prof11Seeds.length === 11 &&
    etec10Seeds.length === 10 &&
    archivedHealthSeeds.length === 14 &&
    archivedHealthSeeds.reduce((sum, s) => sum + s.weightPercent, 0) === 100 &&
    archivedSpecialEdSeeds.length === 11 &&
    archivedSpecialEdSeeds.reduce((sum, s) => sum + s.weightPercent, 0) === 100 &&
    ARCHIVED_LEGACY_PERFORMANCE_MODELS.every(m => m.status === "archived_superseded");
  if (!allHistoricalPreserved) {
    errors.push("Historical standards pack preservation check failed");
  }

  const allWeightsSum100 = models.every(m => m.weightSum === 100 && m.seededWeightSum === 100);
  const allSeedsParityOk = models.every(m => m.seedParityOk);
  const historicalCyclePreserved = allHistoricalPreserved;
  const passed =
    errors.length === 0 &&
    models.length === 8 &&
    totalCriteriaCount === 123 &&
    seededCriteriaCount === 123 &&
    allWeightsSum100 &&
    allSeedsParityOk &&
    a01WeightInvariantsVerified &&
    a02GuidanceOnlyRolesVerified &&
    a57LabReadinessVerified &&
    specialtyRolesMappedToTeacher &&
    historicalCyclePreserved;

  return {
    modelsCount: models.length,
    expectedModelsCount: 8,
    totalCriteriaCount,
    expectedCriteriaCount: 123,
    seededCriteriaCount,
    allWeightsSum100,
    allSeedsParityOk,
    a01WeightInvariantsVerified,
    a02GuidanceOnlyRolesVerified,
    a57LabReadinessVerified,
    specialtyRolesMappedToTeacher,
    historicalPacksPreserved: {
      teacherEval7Count: eval7Seeds.length,
      teacherEval7WeightSum: eval7WeightSum,
      teacherProfessionalStandards11Count: prof11Seeds.length,
      etecSchoolAccreditation10Count: etec10Seeds.length,
      archivedLegacyPackIds: [...ARCHIVED_LEGACY_PACK_IDS],
      archivedLegacyHealthV1Count: archivedHealthSeeds.length,
      archivedLegacySpecialEdV1Count: archivedSpecialEdSeeds.length,
      allPreserved: allHistoricalPreserved,
    },
    guidanceOnlyRoles,
    models,
    historicalCyclePreserved,
    passed,
    errors,
  };
}

export function checkBuiltinStandardsDiff() {
  const {
    teacher7,
    teacher11,
    etecCurrent,
    etec4952Sample,
    legacyHealthV1,
    healthEd2,
    legacySpecialEdV1,
  } = buildBuiltinStandardPacks();
  const teacher7To11 = diffStandardPacks(teacher7, teacher11);
  const etec48To49 = diffStandardPacks(etecCurrent, etec4952Sample);
  const legacyHealthV1ToEd2 = diffStandardPacks(legacyHealthV1, healthEd2);
  const legacySpecialEdV1ToTeacherEd2 = diffStandardPacks(legacySpecialEdV1, teacher11);
  const moeEd2Audit = validateAllOfficialMoEEd2Standards();
  const historicalCyclePreserved =
    teacher7To11.historicalCyclePreserved &&
    etec48To49.historicalCyclePreserved &&
    legacyHealthV1ToEd2.historicalCyclePreserved &&
    legacySpecialEdV1ToTeacherEd2.historicalCyclePreserved &&
    moeEd2Audit.historicalCyclePreserved;

  return {
    teacher7To11,
    etec48To49,
    legacyHealthV1ToEd2,
    legacySpecialEdV1ToTeacherEd2,
    moeEd2Audit,
    historicalCyclePreserved,
  };
}

const isCli =
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCli) {
  const result = checkBuiltinStandardsDiff();
  console.log(
    JSON.stringify(
      {
        status: result.moeEd2Audit.passed && result.historicalCyclePreserved ? "checked" : "failed",
        historicalCyclePreserved: result.historicalCyclePreserved,
        teacher7To11: {
          sourceCounts: result.teacher7To11.sourceCounts,
          targetCounts: result.teacher7To11.targetCounts,
          counts: result.teacher7To11.counts,
          autoMigrateBlockedKeys: result.teacher7To11.autoMigrateBlockedKeys,
        },
        etec48To49: {
          sourceCounts: result.etec48To49.sourceCounts,
          targetCounts: result.etec48To49.targetCounts,
          counts: result.etec48To49.counts,
          autoMigrateBlockedKeys: result.etec48To49.autoMigrateBlockedKeys,
          historicalCyclePreserved: result.etec48To49.historicalCyclePreserved,
        },
        legacyHealthV1ToEd2: {
          sourceCounts: result.legacyHealthV1ToEd2.sourceCounts,
          targetCounts: result.legacyHealthV1ToEd2.targetCounts,
          counts: result.legacyHealthV1ToEd2.counts,
          autoMigrateBlockedKeys: result.legacyHealthV1ToEd2.autoMigrateBlockedKeys,
          historicalCyclePreserved: result.legacyHealthV1ToEd2.historicalCyclePreserved,
        },
        legacySpecialEdV1ToTeacherEd2: {
          sourceCounts: result.legacySpecialEdV1ToTeacherEd2.sourceCounts,
          targetCounts: result.legacySpecialEdV1ToTeacherEd2.targetCounts,
          counts: result.legacySpecialEdV1ToTeacherEd2.counts,
          autoMigrateBlockedKeys: result.legacySpecialEdV1ToTeacherEd2.autoMigrateBlockedKeys,
          historicalCyclePreserved: result.legacySpecialEdV1ToTeacherEd2.historicalCyclePreserved,
        },
        moeEd2Audit: result.moeEd2Audit,
      },
      null,
      2,
    ),
  );
  const blockedEtec = result.etec48To49.autoMigrateBlockedKeys;
  const blockedHealth = result.legacyHealthV1ToEd2.autoMigrateBlockedKeys;
  const blockedSpecialEd = result.legacySpecialEdV1ToTeacherEd2.autoMigrateBlockedKeys;
  if (!blockedEtec.includes("2-1-1-9") || !blockedEtec.includes("4-1-1-1")) {
    console.error("Expected ETEC collision keys 2-1-1-9 and 4-1-1-1 to be blocked.");
    process.exit(1);
  }
  if (!blockedHealth.includes("SA-HEALTH-PERF-03") || !blockedHealth.includes("SA-HEALTH-PERF-10")) {
    console.error("Expected A01 Health Counselor weight-changed keys SA-HEALTH-PERF-03 and SA-HEALTH-PERF-10 to be blocked.");
    process.exit(1);
  }
  if (
    !blockedSpecialEd.includes("SA-TEACHER-PERF-03") ||
    !blockedSpecialEd.includes("SA-TEACHER-PERF-04") ||
    !blockedSpecialEd.includes("SA-TEACHER-PERF-09")
  ) {
    console.error("Expected legacy Special Ed weight/title-changed keys SA-TEACHER-PERF-03/04/09 to be blocked.");
    process.exit(1);
  }
  if (!result.moeEd2Audit.passed || !result.historicalCyclePreserved) {
    console.error("MoE Ed.2 8-model / 123-weight / A01/A02/A57 gate failed:", result.moeEd2Audit.errors);
    process.exit(1);
  }
}

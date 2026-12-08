import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  LEGACY_TEACHER_PERFORMANCE_LINKS,
  OFFICIAL_SAUDI_STANDARD_SEEDS,
} from "../shared/saudi-standards-packs";
import { SELF_EVALUATION_INDICATORS } from "../shared/self-evaluation";
import { TEACHER_PERFORMANCE_MODEL } from "../shared/teacher-performance-model";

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

  return { teacher7, teacher11, etecCurrent, etec4952Sample };
}

export function checkBuiltinStandardsDiff() {
  const { teacher7, teacher11, etecCurrent, etec4952Sample } =
    buildBuiltinStandardPacks();
  return {
    teacher7To11: diffStandardPacks(teacher7, teacher11),
    etec48To49: diffStandardPacks(etecCurrent, etec4952Sample),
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
        status: "checked",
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
      },
      null,
      2,
    ),
  );
  const blocked = result.etec48To49.autoMigrateBlockedKeys;
  if (!blocked.includes("2-1-1-9") || !blocked.includes("4-1-1-1")) {
    console.error("Expected collision keys 2-1-1-9 and 4-1-1-1 to be blocked.");
    process.exit(1);
  }
}

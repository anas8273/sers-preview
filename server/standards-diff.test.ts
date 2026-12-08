import { describe, expect, it } from "vitest";
import {
  checkBuiltinStandardsDiff,
  diffStandardPacks,
  jaccardSimilarity,
  normalizeArabicForComparison,
} from "../scripts/check-standards-diff";

describe("Saudi standards diff validator", () => {
  it("normalizes Arabic formatting differences without losing semantic distinctions", () => {
    expect(
      normalizeArabicForComparison("تضع المدرسة خطّةً تشغيليةً."),
    ).toBe(
      normalizeArabicForComparison("تضع المدرسة خطه تشغيلية"),
    );
    expect(
      jaccardSimilarity(
        "تنمي المدرسة المهارات الرقمية لدى المتعلمين.",
        "تعزز المدرسة دافعية المتعلمين للتعلم والاستمتاع به.",
      ),
    ).toBeLessThan(0.45);
  });

  it("classifies saudi-teacher-eval-7 vs saudi-teacher-performance-11 (moe-ed2)", () => {
    const { teacher7To11 } = checkBuiltinStandardsDiff();
    expect(teacher7To11.sourceCounts.total).toBe(7);
    expect(teacher7To11.targetCounts.total).toBe(11);
    expect(teacher7To11.counts.unchanged).toBe(4);
    expect(teacher7To11.counts.weight_changed).toBe(3);
    expect(teacher7To11.counts.added).toBe(4);
    expect(teacher7To11.counts.key_semantic_collision).toBe(0);
    expect(teacher7To11.autoMigrateBlockedKeys).toEqual(
      expect.arrayContaining(["SA-TEACHER-PERF-04", "SA-TEACHER-PERF-05", "SA-TEACHER-PERF-07"]),
    );
  });

  it("blocks 2-1-1-9 and 4-1-1-1..4 key_semantic_collision between 48/51 and 49/52 while allowing formatting_only", () => {
    const { etec48To49 } = checkBuiltinStandardsDiff();
    expect(etec48To49.sourceCounts).toEqual({ total: 51, applicableAll: 48 });
    expect(etec48To49.targetCounts).toEqual({ total: 52, applicableAll: 49 });
    expect(etec48To49.historicalCyclePreserved).toBe(true);
    expect(etec48To49.counts.formatting_only).toBe(1);
    expect(etec48To49.counts.added).toBe(1);
    expect(etec48To49.counts.key_semantic_collision).toBe(5);

    const byKey = new Map(
      etec48To49.items.map(item => [item.targetKey ?? item.sourceKey, item]),
    );
    expect(byKey.get("1-1-1-1")?.classification).toBe("formatting_only");
    expect(byKey.get("1-1-1-1")?.autoMigrateAllowed).toBe(true);
    expect(byKey.get("1-5-1-1")?.classification).toBe("added");
    for (const collisionKey of ["2-1-1-9", "4-1-1-1", "4-1-1-2", "4-1-1-3", "4-1-1-4"]) {
      expect(byKey.get(collisionKey)?.classification).toBe("key_semantic_collision");
      expect(byKey.get(collisionKey)?.autoMigrateAllowed).toBe(false);
      expect(byKey.get(collisionKey)?.requiresHumanReview).toBe(true);
    }
  });

  it("detects removed entries and title_or_scope_changed for human review", () => {
    const report = diffStandardPacks(
      {
        packId: "p1",
        version: "v1",
        entries: [
          { key: "k1", title: "إعداد خطة النشاط للمرحلة الابتدائية", applicableTo: "all" },
          { key: "k2", title: "بند قديم محذوف", applicableTo: "all" },
        ],
      },
      {
        packId: "p1",
        version: "v2",
        entries: [
          { key: "k1", title: "إعداد خطة النشاط للمرحلة المتوسطة", applicableTo: "all" },
        ],
      },
    );
    expect(report.counts.title_or_scope_changed).toBe(1);
    expect(report.counts.removed).toBe(1);
    expect(report.requiresHumanReviewCount).toBe(2);
    expect(report.autoMigrateBlockedKeys).toContain("k1");
  });

  it("reports duplicate effectiveKey collisions via keyAliases without silently overwriting source entries", () => {
    const report = diffStandardPacks(
      {
        packId: "legacy-src",
        version: "v1",
        keyAliases: { K1: "T1", K2: "T1" },
        entries: [
          { key: "K1", title: "أداء الواجبات الوظيفية", applicableTo: "all" },
          { key: "K2", title: "تحسين نتائج المتعلمين", applicableTo: "all" },
        ],
      },
      {
        packId: "target-pack",
        version: "v2",
        entries: [
          { key: "T1", title: "أداء الواجبات الوظيفية", applicableTo: "all" },
        ],
      },
    );
    const totalClassified = Object.values(report.counts).reduce((sum, n) => sum + n, 0);
    expect(report.sourceCounts.total).toBe(2);
    expect(totalClassified).toBe(report.sourceCounts.total + report.counts.added);
    expect(report.counts.key_semantic_collision).toBe(2);
    expect(report.items).toHaveLength(2);
    expect(report.items.every(item => item.classification === "key_semantic_collision")).toBe(true);
    expect(report.items.every(item => item.autoMigrateAllowed === false && item.requiresHumanReview)).toBe(true);
    expect(report.autoMigrateBlockedKeys).toEqual(["T1"]);
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildSmartEvidenceCoverage,
  assetMatchesEvidenceMatrix,
  LEGACY_TEACHER_PERFORMANCE_LINKS,
  OFFICIAL_SAUDI_STANDARD_SEEDS,
} from "../shared/saudi-standards-packs";
import { TEACHER_PERFORMANCE_MODEL, teacherPerformanceEstimate } from "../shared/teacher-performance-model";
import { criterionEvidenceCoverage } from "../client/src/lib/performance-evidence-coverage";
import { HIJRI_SCHOOL_CALENDAR_TRIGGERS } from "../shared/hijri-school-triggers";
import { evaluateReportPreflight } from "../shared/report-preflight";
import { REPORT_TEMPLATE_DEFINITIONS } from "../shared/report-projection";

const instantLabSource = readFileSync(
  resolve(import.meta.dirname, "../client/src/components/InstantReportLab.tsx"),
  "utf8",
);

describe("SmartEvidence model versions and coverage (R14)", () => {
  it("keeps the original seven and the professional standards separate from the new performance model", () => {
    const eval7 = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === "saudi-teacher-eval-7");
    const std11 = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === "saudi-teacher-standards-11");

    const current = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === TEACHER_PERFORMANCE_MODEL.packId);
    expect(current.map(s => s.weightPercent)).toEqual([10, 10, 10, 10, 10, 10, 10, 5, 5, 10, 10]);
    expect(current.every(s => s.version === "moe-ed2")).toBe(true);
    expect(eval7.map(s => LEGACY_TEACHER_PERFORMANCE_LINKS[s.standardKey])).toEqual(current.slice(0, 7).map(s => s.standardKey));
    expect(eval7.map(s => s.weightPercent)).toEqual([10, 10, 10, 20, 20, 10, 20]);
    expect(eval7).toHaveLength(7);
    expect(std11).toHaveLength(11);
    const weightSum = eval7.reduce((sum, item) => sum + (item.weightPercent ?? 0), 0);
    expect(weightSum).toBe(100);
  });

  it("computes the raw edition-2 grade only from a complete set of explicit ratings", () => {
    const ratings = Object.fromEntries(TEACHER_PERFORMANCE_MODEL.criteria.map(c => [c.id, { score: 5 }]));
    expect(teacherPerformanceEstimate({})).toEqual({ rated: 0, total: 11, value: null });
    expect(teacherPerformanceEstimate(ratings).value).toBe(5);
    ratings["std-4"] = { score: 4 };
    expect(teacherPerformanceEstimate(ratings).value).toBe(4.90);
    expect(teacherPerformanceEstimate({ ...ratings, extra: { score: 800 } }).value).toBe(4.90);
    for (const score of [0, 5.5, 6, NaN]) {
      expect(teacherPerformanceEstimate({ ...ratings, "std-8": { score } })).toEqual({ rated: 10, total: 11, value: null });
    }
  });

  it("keeps coverage scoped to the individual or the selected school", () => {
    const personal = { ownerType: "personal" } as const;
    const school = { ownerType: "organization", ownerOrganizationId: 2 } as const;
    expect(assetMatchesEvidenceMatrix(TEACHER_PERFORMANCE_MODEL.packId, 2, personal)).toBe(true);
    expect(assetMatchesEvidenceMatrix(TEACHER_PERFORMANCE_MODEL.packId, 2, school)).toBe(false);
    expect(assetMatchesEvidenceMatrix("etec-school-accreditation-10", undefined, personal)).toBe(false);
    expect(assetMatchesEvidenceMatrix("etec-school-accreditation-10", 3, school)).toBe(false);
    expect(assetMatchesEvidenceMatrix("etec-school-accreditation-10", 2, school)).toBe(true);
  });

  it("retains the published denominator and weight when only one current teacher row is active", () => {
    const input = {
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      standards: [
        { id: 1, standardKey: "SA-TEACHER-PERF-04", version: "moe-ed2", title: "تنويع", data: { weightPercent: 20 } },
        { id: 2, standardKey: "SA-TEACHER-PERF-04", version: "prior", title: "سابق" },
      ],
      assets: [{ id: 4, kind: "link", title: "شاهد" }],
      links: [{ assetId: 4, standardVersionId: 1, note: null }],
    };
    expect(buildSmartEvidenceCoverage(input)).toMatchObject({ totalStandards: 11, coveredStandards: 1, coveragePercent: 9, weightedCoveragePercent: 10 });
  });

  it("distinguishes a portable evidence item, an empty editor and a device-only pointer independently of ratings", () => {
    expect(criterionEvidenceCoverage([])).toEqual({ status: "missing", count: 0 });
    expect(criterionEvidenceCoverage([{ type: "text", text: " " }, { type: "file", fileData: "idb://fixture" }])).toEqual({ status: "partial", count: 0 });
    expect(
      criterionEvidenceCoverage([
        {
          type: "file",
          fileName: "classroom-obs.pdf",
          uploadedUrl: "/api/storage/classroom-obs.pdf",
          storageKey: "uploads/u1/classroom-obs.pdf",
          formData: { result: "ملاحظة صفية موثقة لتطبيق استراتيجية التعلم" },
        },
        {
          type: "link",
          link: "https://schools.moe.gov.sa/proof/2026",
          text: "توثيق مجتمع التعلم المهني في المدرسة",
          verificationStatus: "verified",
        },
      ]),
    ).toEqual({ status: "complete", count: 2 });
  });

  it("counts linked file and supporting evidence and returns the covered weight rather than a rating", () => {
    const eval7 = OFFICIAL_SAUDI_STANDARD_SEEDS
      .filter(s => s.packId === "saudi-teacher-eval-7")
      .map((seed, index) => ({
        id: index + 1,
        standardKey: seed.standardKey,
        version: seed.version,
        title: seed.title,
        data: { packId: seed.packId, weightPercent: seed.weightPercent, domainLabel: seed.domainLabel },
      }));

    const matrix = buildSmartEvidenceCoverage({
      standards: eval7,
      assets: [
        { id: 10, title: "ملف شهادة حضور", kind: "file" },
        { id: 20, title: "رابط مجتمع مهني", kind: "link" },
      ],
      links: [
        { assetId: 10, standardVersionId: 4, note: null }, // 20% weight, file -> verified
        { assetId: 20, standardVersionId: 2, note: "لقاء" }, // 10% weight, link -> supporting
      ],
    });

    expect(matrix.totalStandards).toBe(7);
    expect(matrix.coveredStandards).toBe(2);
    expect(matrix.standardsWithFile).toBe(1);
    expect(matrix.weightedCoveragePercent).toBe(30);
    expect(matrix.rows.find(r => r.standardVersionId === 4)?.status).toBe("file_linked");
    expect(matrix.rows.find(r => r.standardVersionId === 2)?.status).toBe("supporting");
    expect(matrix.rows.find(r => r.standardVersionId === 1)?.status).toBe("missing");
  });
});

describe("Tier-1 Hijri School Calendar Triggers", () => {
  it("provides non-empty unique triggers with suggested report titles", () => {
    expect(HIJRI_SCHOOL_CALENDAR_TRIGGERS.length).toBeGreaterThanOrEqual(5);
    const ids = new Set(HIJRI_SCHOOL_CALENDAR_TRIGGERS.map(t => t.id));
    expect(ids.size).toBe(HIJRI_SCHOOL_CALENDAR_TRIGGERS.length);
    for (const trigger of HIJRI_SCHOOL_CALENDAR_TRIGGERS) {
      expect(trigger.suggestedTitle.trim().length).toBeGreaterThan(5);
    }
  });
});

describe("CONV-05 Document Preflight before version freeze", () => {
  const customFields = REPORT_TEMPLATE_DEFINITIONS.custom.fields;

  it("flags empty draft and unselected linked evidence, and passes when core fields & evidence are set", () => {
    const attention = evaluateReportPreflight({
      title: "تقرير تجريبي",
      fieldDefinitions: customFields,
      fields: {},
      linkedAssetCount: 2,
      selectedEvidenceCount: 0,
    });
    expect(attention.status).toBe("attention");
    expect(attention.filledFieldCount).toBe(0);
    expect(attention.checks.some(c => c.id === "evidence-selection" && !c.passed)).toBe(true);

    const ready = evaluateReportPreflight({
      title: "تقرير مكتمل",
      fieldDefinitions: customFields,
      fields: { summary: "ملخص واضح", objectives: "أهداف محددة" },
      linkedAssetCount: 1,
      selectedEvidenceCount: 1,
    });
    expect(ready.status).toBe("ready");
    expect(ready.checks.every(c => c.passed)).toBe(true);
  });
});

describe("Tier-1 Instant 30-second Report Lab privacy & isolation", () => {
  it("keeps InstantReportLab strictly in-memory without localStorage, fetch, or trpc mutations", () => {
    expect(instantLabSource).not.toContain("localStorage");
    expect(instantLabSource).not.toContain("sessionStorage");
    expect(instantLabSource).not.toContain("fetch(");
    expect(instantLabSource).not.toContain("trpc.");
  });
});

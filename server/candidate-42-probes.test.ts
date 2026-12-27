import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { extractMetricsAndDatesFromRuns } from "./pdf-import-reader";
import { buildDeterministicFields, selectTemplateAndKind } from "./report-assistant-service";
import { REPORT_TEMPLATE_DEFINITIONS } from "../shared/report-projection";
import {
  analyzeDiagnosticPair,
  preflightCertificateBatch,
} from "../shared/m7a-diagnostics-contracts";
import { adaptNafsQuestionsToOnlineExam } from "../shared/nafs-exam-adapter";
import { safeAuthReturnPath } from "../shared/auth-return-path";
import {
  TEACHER_PERFORMANCE_MODEL,
  teacherPerformanceEstimate,
} from "../shared/teacher-performance-model";
import { HEALTH_COUNSELOR_STANDARDS } from "../client/src/lib/all-jobs-standards";

type ProbeResult = {
  id: string;
  scope: string;
  status: "PASS" | "FAIL";
  actual: unknown;
  expected: unknown;
  pass: boolean;
};

const FROZEN_42_PROBE_IDS = [
  "R01", "R02", "R03", "R04", "R05", "R06", "R07", "R08",
  "G01", "G02", "G03", "G04", "G05",
  "C01", "C02",
  "N01", "N02", "N03",
  "U01", "U02", "U03", "U04", "U05",
  "W01", "W02", "W03",
  "T01", "T02", "T03", "T04", "T05", "T06", "T07", "T08",
  "T09", "T10", "T11", "T12", "T13", "T14", "T15", "T16",
] as const;

function strictDeepEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    return a.length === b.length && a.every((item, idx) => strictDeepEqual(item, b[idx]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const keysA = Object.keys(a as Record<string, unknown>);
    const keysB = Object.keys(b as Record<string, unknown>);
    return (
      keysA.length === keysB.length &&
      keysA.every(
        k =>
          Object.prototype.hasOwnProperty.call(b, k) &&
          strictDeepEqual(
            (a as Record<string, unknown>)[k],
            (b as Record<string, unknown>)[k],
          ),
      )
    );
  }
  return Object.is(a, b);
}

function runDraftProbe(text: string, overrides?: Record<string, string>) {
  const provenance = extractMetricsAndDatesFromRuns(
    text.split("\n").map((rawSnippet, i) => ({ page: i + 1, x: 5, y: 30, rawSnippet })),
  );
  const out = buildDeterministicFields({
    promptText: "ورشة في القراءة",
    documentKind: "execution_report",
    templateId: "workshop-report",
    provenance,
    confirmedMetricIds: provenance.metrics.map(m => m.key),
    overrides,
  });
  return {
    participants: out.fields.participantsCount ?? null,
    date: out.fields.workshopDate ?? null,
    metrics: provenance.metrics.map(m => m.formattedValue),
    conflicts: provenance.conflicts.length,
    results: out.fields.results ?? null,
  };
}

function runPairProbe(csvContent: string): [number, number, number | null] {
  const result = analyzeDiagnosticPair({ scaleMax: 20, csvContent });
  return [result.pairedCount, result.excludedCount, result.delta];
}

function runNafsKeyProbe(answer: string): number | null {
  const adapted = adaptNafsQuestionsToOnlineExam([
    {
      type: "mcq",
      stem: "5 / 2",
      options: ["1.5", "2.5", "3.5", "4.5"],
      correctAnswer: answer,
    },
  ])[0];
  return adapted?.correctIndex ?? null;
}

function resolveCandidateSha(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "candidate-working-tree";
  }
}

export function executeAll42CandidateProbes(): ProbeResult[] {
  const checks: ProbeResult[] = [];
  const record = (id: string, scope: string, actual: unknown, expected: unknown) => {
    const pass = strictDeepEqual(actual, expected);
    checks.push({
      id,
      scope,
      status: pass ? "PASS" : "FAIL",
      actual,
      expected,
      pass,
    });
  };

  // R01–R08: Report assistant PDF metric/date/conflict probes
  const d1 = runDraftProbe("نسبة الإنجاز ٨ من ١٠");
  record("R01", "completion ratio must not populate attendance", d1.participants, null);
  record("R02", "valid explicit attendance", runDraftProbe("حضور ٨ من ١٠").participants, 8);
  const over = runDraftProbe("حضور ٨ من ١٠", { attendance_ratio: "9/10 (90%)" });
  record("R03", "corrected attendance agrees with the numeric count", over.participants, 9);
  record(
    "R04",
    "do not adopt a printing date as an event date",
    runDraftProbe("تاريخ الطباعة 2026/12/05\nتاريخ التنفيذ 2026/11/25").date,
    "2026-11-25",
  );
  record(
    "R05",
    "reject impossible calendar dates",
    runDraftProbe("تاريخ التنفيذ 2026-02-31").date,
    null,
  );
  record(
    "R06",
    "do not turn invalid attendance into unqualified data",
    runDraftProbe("حضور ١٥ من ١٠").participants,
    null,
  );
  const df = runDraftProbe("حضور ٦ من ١٠\nحضور ٩ من ١٠");
  record("R07", "conflicts are detected", df.conflicts, 1);
  record("R08", "do not preselect a value for an unresolved conflict", df.participants, null);

  // G01–G05: Diagnostic pre/post grade pairing probes
  const arab = "الطالب ١,0,20\nالطالب ٢,20,20";
  record("G01", "two Arabic labels, no CSV header", runPairProbe(arab), [2, 0, 10]);
  record(
    "G02",
    "same data with CSV header",
    runPairProbe(`الطالب,قبلي,بعدي\n${arab}`),
    [2, 0, 10],
  );
  record(
    "G03",
    "absent is not zero",
    runPairProbe("S1,0,4\nS2,6,10\nS3,,8\nS4,5,غائب"),
    [2, 2, 4],
  );
  record(
    "G04",
    "delta is unavailable with no pairs",
    runPairProbe("S3,,8\nS4,5,غائب")[2],
    null,
  );
  record("G05", "same dataset with neutral codes", runPairProbe("X1,0,20\nX2,20,20"), [2, 0, 10]);

  // C01–C02: Certificate batch column mapping probes
  const certFirstRow = (csvContent: string) =>
    preflightCertificateBatch({ csvContent }).cleanRows[0];
  record(
    "C01",
    "date must not become certificate title",
    certFirstRow("name,date\nS1,2026-12-20")?.title === "2026-12-20",
    false,
  );
  record(
    "C02",
    "explicit certificate title",
    certFirstRow("name,title,date\nS1,مشاركة,2026-12-20")?.title,
    "مشاركة",
  );

  // N01–N03: NAFS exam question adapter probes
  record("N01", "decimal answer resolves to second choice (zero based)", runNafsKeyProbe("2.5"), 1);
  record("N02", "Arabic letter resolves to second choice (zero based)", runNafsKeyProbe("ب"), 1);
  record("N03", "missing key cannot resolve silently to first choice", runNafsKeyProbe(""), null);

  // U01–U05: Safe auth return path probes
  const returnPaths = [
    "/work/42/report",
    "/forms",
    "/studio",
    "/modules/diagnostics",
    "/reports/assistant",
  ] as const;
  returnPaths.forEach((p, idx) => {
    record(`U0${idx + 1}`, "permitted task should resume where left off", safeAuthReturnPath(p), p);
  });

  // W01–W03: MoE 2nd Edition weight & estimate probes
  const tc = TEACHER_PERFORMANCE_MODEL.criteria;
  record(
    "W01",
    "teacher weights",
    tc.map(t => t.weight),
    [10, 10, 10, 10, 10, 10, 10, 5, 5, 10, 10],
  );
  record(
    "W02",
    "health weights, guide p.29",
    HEALTH_COUNSELOR_STANDARDS.map(t => t.weight),
    [10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 5, 15, 5, 10],
  );
  record(
    "W03",
    "no estimate before all teacher ratings",
    teacherPerformanceEstimate(
      Object.fromEntries(tc.slice(0, 10).map(t => [t.id, { score: 5 }])),
    ).value,
    null,
  );

  // T01–T12: All 12 REPORT_TEMPLATE_DEFINITIONS semantic routing probes
  Object.values(REPORT_TEMPLATE_DEFINITIONS).forEach((def, idx) => {
    const selected = selectTemplateAndKind(def.label);
    record(`T${String(idx + 1).padStart(2, "0")}`, def.label, selected.templateId, def.id);
  });

  // T13–T16: Ambiguous/tense/overlap routing probes
  const extraTemplates: readonly [string, string][] = [
    ["تقرير تطبيق استراتيجية القراءة الموجهة", "strategy-report"],
    ["أسبوع القراءة", "clarify"],
    ["سيتم تنفيذ ورشة القراءة", "workshop-plan"],
    ["تم تنفيذ ورشة القراءة", "workshop-report"],
  ];
  extraTemplates.forEach(([prompt, expected], idx) => {
    record(`T${13 + idx}`, prompt, selectTemplateAndKind(prompt).templateId, expected);
  });

  return checks;
}

describe("Candidate-Native 42-Probe Regression Suite (Gate 1 — Appendix F)", () => {
  const results = executeAll42CandidateProbes();
  const byId = new Map(results.map(r => [r.id, r]));

  afterAll(() => {
    const reportPath = process.env.SERS_42_PROBES_REPORT_PATH?.trim();
    if (!reportPath) return;
    mkdirSync(dirname(reportPath), { recursive: true });
    const payload = {
      candidateSha: resolveCandidateSha(),
      generatedAt: new Date().toISOString(),
      source: "server/candidate-42-probes.test.ts",
      total: results.length,
      met: results.filter(r => r.pass).length,
      unmet: results.filter(r => !r.pass).length,
      typedEquivalences: [],
      checks: results,
    };
    writeFileSync(reportPath, JSON.stringify(payload, null, 2), "utf8");
  });

  it("executes all 42 frozen probe IDs with zero missing, duplicate, extra, skipped, or unmet results", () => {
    expect(results).toHaveLength(42);
    const ids = results.map(r => r.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(42);
    for (const expectedId of FROZEN_42_PROBE_IDS) {
      expect(uniqueIds.has(expectedId), `Missing frozen probe ${expectedId}`).toBe(true);
    }
    const extraIds = ids.filter(id => !(FROZEN_42_PROBE_IDS as readonly string[]).includes(id));
    expect(extraIds).toEqual([]);

    const unmet = results.filter(r => !r.pass);
    expect(unmet).toEqual([]);
  });

  for (const probeId of FROZEN_42_PROBE_IDS) {
    it(`probe ${probeId} matches frozen Appendix F expectation`, () => {
      const result = byId.get(probeId);
      expect(result, `Probe ${probeId} was not executed`).toBeDefined();
      expect(result!.status).toBe("PASS");
      expect(result!.actual).toEqual(result!.expected);
      expect(typeof result!.actual).toBe(typeof result!.expected);
    });
  }
});

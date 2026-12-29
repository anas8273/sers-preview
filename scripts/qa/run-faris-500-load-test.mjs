#!/usr/bin/env node
/**
 * SERS v8.3-S18 — 500-Teacher Faris-Week Peak Load QA Runner (`0 OOM` Gate).
 *
 * Usage:
 *   npx tsx scripts/qa/run-faris-500-load-test.mjs
 *   npx tsx scripts/qa/run-faris-500-load-test.mjs --teachers=500 --schools=10 --pdf-concurrent=4 --pdf-queued=48
 *
 * Exits `0` iff `report.passedAllGates === true`, printing a crisp JSON report.
 */

import { runFarisWeekLoadSimulation } from "../../server/v8-s18-faris-load-harness.ts";

function parseNumericArg(flagName, fallback) {
  const prefix = `--${flagName}=`;
  const match = process.argv.find(arg => arg.startsWith(prefix));
  if (!match) return fallback;
  const parsed = Number.parseInt(match.slice(prefix.length), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function main() {
  const teacherCount = parseNumericArg("teachers", 500);
  const schoolCount = parseNumericArg("schools", 10);
  const pdfMaxConcurrent = parseNumericArg("pdf-concurrent", 4);
  const pdfMaxQueued = parseNumericArg("pdf-queued", 48);

  const report = await runFarisWeekLoadSimulation({
    teacherCount,
    schoolCount,
    pdfMaxConcurrent,
    pdfMaxQueued,
  });

  console.log(JSON.stringify(report, null, 2));

  if (!report.passedAllGates) {
    console.error(
      `[FARIS-500-LOAD-GATE] FAILED: teachers=${report.teachersSimulated} leaks=${report.crossSchoolLeaks} oom=${report.oomEvents} failedOps=${report.failedOperations} p95Ms=${report.p95Ms}`,
    );
    process.exit(1);
  }
}

main().catch(error => {
  console.error("[FARIS-500-LOAD-GATE] Unhandled error:", error);
  process.exit(1);
});

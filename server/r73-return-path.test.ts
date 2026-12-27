import { describe, expect, it } from "vitest";
import { safeAuthReturnPath } from "../shared/auth-return-path";

describe("SERS R7.3 — HO-P3.2-NEG-01 / A36 / U01-U05 Safe Auth Return Paths", () => {
  it.each([
    "/",
    "/work/42/report?tab=preview",
    "/forms?category=school",
    "/studio?grade=5",
    "/modules/diagnostics?cohort=2026",
    "/reports/assistant?mode=manual",
    "/section/extra-tools",
    "/self-evaluation?cycleId=7",
    "/evidence?assetId=51&tab=library",
    "/reviews?reviewId=501",
    "/modules/leadership?assignmentId=77",
    "/performance-evidence?jobId=teacher&step=dashboard",
    "/grade-analysis?subject=math&year=1448",
    "/forms/program-execution-report?workId=42&mode=edit",
  ])("preserves legitimate internal deep return path %s", validPath => {
    expect(safeAuthReturnPath(validPath)).toBe(validPath);
  });

  it.each([
    "//evil.example/forms",
    "https://evil.example/studio",
    "http://evil.example/work/42",
    "http://127.0.0.1:3000/studio",
    "/\\evil.example/work/42/report",
    "/forms%0d%0aSet-Cookie:evil=1",
    "/%2f%2fevil.example/forms",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "//127.0.0.1/reports/assistant",
    "/forms/../admin",
    "/studio?grade=5#frag",
    "/work/42/report?token=secret",
    "/forms?next=https://evil.example",
    "/forms?redirect=/admin",
    "/work/42?extra=1",
    "/studio?grade=5&grade=6",
    "/studio?grade=../../etc",
    "/evidence?assetId=0",
    "/login",
    "/register",
    "/reset-password",
    "/api/oauth/callback",
    "/output/public-token-123",
    "/share/share-token-123",
    "/exam/exam-token-123",
    "/work/123\n",
    "/forms/" + "a".repeat(130),
    "",
    null,
    undefined,
    ["/studio?grade=5"],
  ])("strictly blocks hostile/external/encoded/secret return path %s -> '/'", badPath => {
    expect(safeAuthReturnPath(badPath)).toBe("/");
  });
});

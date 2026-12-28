import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BASELINE_DEBT,
  REPO_ROOT,
  runArabicUxLint,
} from "./check-arabic-ux-lint.mjs";
import {
  SCHEDULED_FOR_FUTURE_SPRINT,
  runLiveWiringCheck,
} from "./check-live-wiring.mjs";

const LINT_SCRIPT = path.resolve(
  REPO_ROOT,
  "scripts/qa/check-arabic-ux-lint.mjs",
);
const WIRING_SCRIPT = path.resolve(
  REPO_ROOT,
  "scripts/qa/check-live-wiring.mjs",
);
const BOOTSTRAP_SCRIPT = path.resolve(
  REPO_ROOT,
  "scripts/qa/bootstrap-vm-qa-tools.sh",
);

const tempDirs: string[] = [];

function createTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sers-qa-factory-"));
  tempDirs.push(dir);
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, "utf8");
  }
  return dir;
}

function runNodeScript(scriptPath: string, args: string[]) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SERS QA Factory: check-arabic-ux-lint.mjs", () => {
  it("runs cleanly on the live repository in baseline mode and emits valid JSON", () => {
    const res = runNodeScript(LINT_SCRIPT, ["--json"]);
    expect(res.status).toBe(0);
    const report = JSON.parse(res.stdout);
    expect(report.tool).toBe("check-arabic-ux-lint");
    expect(report.ok).toBe(true);
    expect(report.mode).toBe("baseline");
    expect(report.filesScanned).toBeGreaterThan(50);
    expect(report.summary.newErrors).toBe(0);
    expect(report.summary.baselineDebt).toBeGreaterThan(0);
    expect(Object.keys(BASELINE_DEBT).length).toBeGreaterThan(0);
  });

  it("exits non-zero in --strict mode when live repository baseline debt exists", () => {
    const res = runNodeScript(LINT_SCRIPT, ["--strict", "--json"]);
    expect(res.status).toBe(1);
    const report = JSON.parse(res.stdout);
    expect(report.ok).toBe(false);
    expect(report.mode).toBe("strict");
    expect(report.summary.newErrors).toBeGreaterThan(0);
    expect(report.summary.baselineDebt).toBe(0);
  });

  it("passes with zero findings on a clean Saudi Arabic & accessible fixture", () => {
    const root = createTempProject({
      "client/src/pages/CleanPage.tsx": `
import { privateLocalStorage as localStorage } from "@/lib/private-browser-storage";

export function CleanPage() {
  const inputId = "clean-file-upload";
  const title = "مدير المدرسة / مديرة المدرسة";
  // arabic-ux-allow: AR-TITLE-01
  const legacyMap = { oldTitle: "قائد مدرسة", nextTitle: "مدير المدرسة" };
  const saved = localStorage.getItem("draft");
  return (
    <main dir="rtl">
      <h1>{title}</h1>
      <p>تصدير PDF و Word رسمي معتمد ({legacyMap.nextTitle})</p>
      <a href="/documents">الانتقال إلى الوثائق</a>
      <label htmlFor={inputId}>إرفاق ملف الشاهد</label>
      <input id={inputId} type="file" accept=".pdf,.png" />
      <label>
        رفع صورة
        <input type="file" accept="image/png,image/jpeg" />
      </label>
      <input type="file" accept=".csv" aria-label="استيراد ملف CSV" />
      <span>{saved}</span>
    </main>
  );
}
`,
      // Test files must be excluded from production scans
      "client/src/pages/CleanPage.test.tsx": `
const ignoredTitle = "قائد مدرسة";
const ignoredSecret = "SECRET_KIT_KEY_1448";
window.alert("test only");
`,
      "server/clean-service.ts": `
export function formatSchoolLead(isGirls: boolean) {
  return isGirls ? "مديرة المدرسة" : "مدير المدرسة";
}
`,
    });

    const res = runNodeScript(LINT_SCRIPT, ["--root", root, "--strict", "--json"]);
    expect(res.status).toBe(0);
    const report = JSON.parse(res.stdout);
    expect(report.ok).toBe(true);
    expect(report.filesScanned).toBe(2);
    expect(report.summary.totalFindings).toBe(0);
    expect(report.summary.newErrors).toBe(0);
  });

  it("detects all synthetic Arabic, competitor, dialog, secret, anchor, file-a11y, BiDi, and localStorage violations", () => {
    const root = createTempProject({
      "client/src/pages/BadPage.tsx": `
export function BadPage() {
  const secret = "SECRET_KIT_KEY_1448";
  const oldRole = "قائد مدرسة";
  const fakeComp = "مقارنة مع EduMax ومنافس وهمي";
  const onDelete = () => {
    if (window.confirm("حذف؟")) {
      window.alert("تم الحذف");
    }
    window.localStorage.setItem("leak", secret);
  };
  return (
    <div>
      <p>{oldRole} - {fakeComp} - تصدير PDF وWord</p>
      <a href="#">رابط ميت</a>
      <input type="file" />
      <input type="file" accept="image/*" />
      <input type="file" aria-label="ملف بدون صيغ" />
      <button onClick={onDelete}>حذف</button>
    </div>
  );
}
`,
      "server/bad-server.ts": `
export const LEGACY_LABEL = "قائدة مدرسة";
export const LEAKED_KEY = "SECRET_KIT_KEY_PROD";
`,
    });

    const res = runNodeScript(LINT_SCRIPT, ["--root", root, "--strict", "--json"]);
    expect(res.status).toBe(1);
    const report = JSON.parse(res.stdout);
    expect(report.ok).toBe(false);

    const byRule = report.summary.byRuleNewErrors;
    expect(byRule["AR-TITLE-01"]).toBe(2);
    expect(byRule["BRAND-COMP-01"]).toBe(2);
    expect(byRule["UX-DIALOG-01"]).toBe(2);
    expect(byRule["SEC-SECRET-01"]).toBe(2);
    expect(byRule["UX-ANCHOR-01"]).toBe(1);
    expect(byRule["A11Y-FILE-01"]).toBe(3);
    expect(byRule["BIDI-03"]).toBe(1);
    expect(byRule["SEC-LS-01"]).toBe(1);
  });

  it("enforces ratchet baseline mode (allows recorded debt <= maxCount, fails on regressions)", () => {
    const root = createTempProject({
      "client/src/pages/DebtPage.tsx": `
export const a = "قائد مدرسة";
export const b = "قائدة مدرسة";
`,
    });

    // Under recorded ceiling (maxCount = 2) -> PASS with 2 baselineDebt, 0 newErrors
    const okReport = runArabicUxLint({
      rootDir: root,
      useBaseline: true,
      strict: false,
      baselineLedger: {
        "AR-TITLE-01::client/src/pages/DebtPage.tsx": {
          maxCount: 2,
          sprintTarget: "v8.0-S2",
          reason: "Scheduled cleanup",
        },
      },
    });
    expect(okReport.ok).toBe(true);
    expect(okReport.summary.newErrors).toBe(0);
    expect(okReport.summary.baselineDebt).toBe(2);

    // Regression above ceiling (maxCount = 1, actual = 2) -> FAIL with 1 newError
    const regressedReport = runArabicUxLint({
      rootDir: root,
      useBaseline: true,
      strict: false,
      baselineLedger: {
        "AR-TITLE-01::client/src/pages/DebtPage.tsx": {
          maxCount: 1,
          sprintTarget: "v8.0-S2",
          reason: "Scheduled cleanup",
        },
      },
    });
    expect(regressedReport.ok).toBe(false);
    expect(regressedReport.summary.newErrors).toBe(1);
    expect(regressedReport.summary.baselineDebt).toBe(1);
    expect(regressedReport.newErrors[0]?.status).toBe("baseline_regression");
  });
});

describe("SERS QA Factory: check-live-wiring.mjs", () => {
  it("runs cleanly on the live repository with allowlisted S2 modules and 0 unexpected orphans", () => {
    const res = runNodeScript(WIRING_SCRIPT, ["--json"]);
    expect(res.status).toBe(0);
    const report = JSON.parse(res.stdout);
    expect(report.tool).toBe("check-live-wiring");
    expect(report.ok).toBe(true);
    expect(report.summary.totalServerModules).toBeGreaterThan(80);
    expect(report.summary.reachableCount).toBeGreaterThan(80);
    expect(report.summary.orphanedCount).toBe(0);

    const reachableFiles = report.reachable.map(
      (item: { file: string }) => item.file,
    );
    const scheduledFiles = report.scheduledForFutureSprint.map(
      (item: { file: string }) => item.file,
    );
    expect(reachableFiles).toContain("server/certificate-lifecycle.ts");
    expect(scheduledFiles).not.toContain("server/certificate-lifecycle.ts");
    expect(SCHEDULED_FOR_FUTURE_SPRINT["server/certificate-lifecycle.ts"]).toBeUndefined();
    expect(report.summary.staleAllowlistCount).toBe(0);
    expect(scheduledFiles).toContain("server/resilience-checkpoint.ts");
    expect(
      SCHEDULED_FOR_FUTURE_SPRINT["server/resilience-checkpoint.ts"]
        ?.sprintTarget,
    ).toBe("v8.0-S2");
  });

  it("exits non-zero in --strict mode while scheduled future-sprint modules remain unwired", () => {
    const res = runNodeScript(WIRING_SCRIPT, ["--strict", "--json"]);
    expect(res.status).toBe(1);
    const report = JSON.parse(res.stdout);
    expect(report.ok).toBe(false);
    expect(report.summary.orphanedCount).toBeGreaterThan(0);
    expect(report.summary.scheduledFutureCount).toBe(0);
  });

  it("passes on a clean fixture graph using multi-hop static, re-export, and dynamic imports", () => {
    const root = createTempProject({
      "server/_core/index.ts": `
import { appRouter } from "../root-router";
export async function boot() {
  const lazy = await import("../lazy-exporter");
  return { appRouter, lazy };
}
`,
      "server/root-router.ts": `
import { legacyRouter } from "./routers";
export * from "./reexported-service";
export const appRouter = { legacyRouter };
`,
      "server/routers.ts": `
import { domainAction } from "./domain-service";
export const legacyRouter = { domainAction };
`,
      "server/domain-service.ts": `
import { helperFn } from "./utils/helper-util";
export function domainAction() { return helperFn(); }
`,
      "server/utils/helper-util.ts": `
export function helperFn() { return 42; }
`,
      "server/lazy-exporter.ts": `
export function exportDoc() { return "ok"; }
`,
      "server/reexported-service.ts": `
export function reexported() { return true; }
`,
      // Test and _core files must be ignored
      "server/domain-service.test.ts": `
export const testOnly = true;
`,
      "server/_core/internal-only.ts": `
export const coreInternal = true;
`,
    });

    const res = runNodeScript(WIRING_SCRIPT, [
      "--root",
      root,
      "--strict",
      "--json",
    ]);
    expect(res.status).toBe(0);
    const report = JSON.parse(res.stdout);
    expect(report.ok).toBe(true);
    expect(report.summary.totalServerModules).toBe(6);
    expect(report.summary.reachableCount).toBe(6);
    expect(report.summary.orphanedCount).toBe(0);
  });

  it("flags genuinely orphaned, commented-out, and type-only-imported server modules", () => {
    const root = createTempProject({
      "server/_core/index.ts": `
import { router } from "../routers";
// import { deadFn } from "../commented-orphan";
import type { OnlyType } from "../type-only-orphan";
export const live: OnlyType | null = router ? null : null;
`,
      "server/routers.ts": `
export const router = {};
`,
      "server/orphan-service.ts": `
export function neverCalled() { return "dead"; }
`,
      "server/commented-orphan.ts": `
export function deadFn() { return "commented"; }
`,
      "server/type-only-orphan.ts": `
export interface OnlyType { ok: boolean; }
export function runtimeUnused() { return false; }
`,
    });

    const res = runNodeScript(WIRING_SCRIPT, ["--root", root, "--json"]);
    expect(res.status).toBe(1);
    const report = JSON.parse(res.stdout);
    expect(report.ok).toBe(false);
    const orphanedFiles = report.orphaned.map((o: { file: string }) => o.file);
    expect(orphanedFiles).toEqual([
      "server/commented-orphan.ts",
      "server/orphan-service.ts",
      "server/type-only-orphan.ts",
    ]);
  });

  it("honors scheduledForFutureSprint allowlist and flags stale entries once wired", () => {
    const root = createTempProject({
      "server/_core/index.ts": `
import { alreadyWired } from "../now-wired-service";
export const boot = () => alreadyWired();
`,
      "server/now-wired-service.ts": `
export function alreadyWired() { return true; }
`,
      "server/future-s2-service.ts": `
export function pendingS2() { return true; }
`,
    });

    const report = runLiveWiringCheck({
      rootDir: root,
      useAllowlist: true,
      strict: false,
      allowlist: {
        "server/future-s2-service.ts": {
          sprintTarget: "v8.0-S2",
          action: "wire",
          reason: "Scheduled for S2",
        },
        "server/now-wired-service.ts": {
          sprintTarget: "v8.0-S2",
          action: "wire",
          reason: "Should be flagged as stale now that it is wired",
        },
      },
    });

    expect(report.ok).toBe(true);
    expect(report.summary.orphanedCount).toBe(0);
    expect(report.summary.scheduledFutureCount).toBe(1);
    expect(report.scheduledForFutureSprint[0]?.file).toBe(
      "server/future-s2-service.ts",
    );
    expect(report.summary.staleAllowlistCount).toBe(1);
    expect(report.staleAllowlist[0]?.file).toBe("server/now-wired-service.ts");
    expect(report.staleAllowlist[0]?.status).toBe("now_wired");
  });
});

describe("SERS QA Factory: bootstrap-vm-qa-tools.sh", () => {
  it("exists, is executable, passes bash syntax check, and covers all QA Factory tools", () => {
    expect(fs.existsSync(BOOTSTRAP_SCRIPT)).toBe(true);
    const stat = fs.statSync(BOOTSTRAP_SCRIPT);
    expect((stat.mode & 0o111) !== 0).toBe(true);

    // Must pass bash -n syntax validation cleanly
    execFileSync("bash", ["-n", BOOTSTRAP_SCRIPT], { stdio: "pipe" });

    const content = fs.readFileSync(BOOTSTRAP_SCRIPT, "utf8");
    expect(content).toContain("libreoffice-writer");
    expect(content).toContain("libreoffice-impress");
    expect(content).toContain("libreoffice-calc");
    expect(content).toContain("pdftoppm");
    expect(content).toContain("qpdf");
    expect(content).toContain("ffmpeg");
    expect(content).toContain("imagemagick");
    expect(content).toContain("Cairo");
    expect(content).toContain("Tajawal");
    expect(content).toContain("Noto Kufi Arabic");
    expect(content).toContain("mysql:8.4");
    expect(content).toContain("sers-qa-mysql");
  });
});

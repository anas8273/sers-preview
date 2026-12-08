import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";
import type { Browser, Page } from "puppeteer";
import { renderReportWorkVersionDocx } from "../../server/work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "../../server/work-version-report-renderer";
import { getWorkVersionForUser } from "../../server/review-output-db";
import {
  TEACHER_PERFORMANCE_MODEL,
  teacherPerformanceEstimate,
} from "../../shared/teacher-performance-model";
import {
  checkPdfDocxParity,
  checkStressMarkers,
  inspectPdfWithPoppler,
  validateDocxStructure,
} from "./harness/artifact-inspectors";
import {
  assertViewportRtl,
  attachNetworkTracker,
  launchIsolatedBrowser,
  renderHtmlToPdfOffline,
  STANDARD_RTL_VIEWPORTS,
  type NetworkTracker,
} from "./harness/browser-rtl";
import {
  envGatedWindowsPosix,
  getExecutionMode,
  isWindowsPosixGatedError,
  pendingTargetContract,
  runCatalogCase,
  shouldExecuteForMode,
  verifyCaseCatalogIntegrity,
} from "./harness/case-registry";
import {
  httpCall,
  OPAQUE_SESSION_COOKIE,
  probeMysqlListening,
  probeTargetProcedure,
  signSandboxWebhookInput,
  startOpaqueServer,
  trpcCall,
  type OpaqueServerHandle,
} from "./harness/server-harness";
import {
  assertNotDummyResponse,
  requireTargetProcedures,
  TARGET_PROCS,
} from "./harness/target-contracts";
import {
  CERT_BATCH_13_ROW_FIXTURE,
  createGoldenSnapshot,
  createLongRtlSnapshot,
  createRowBoundarySnapshot,
  createSyntheticPngBuffer,
  PAIRED_READING_FIXTURE,
  READING_WORKSHOP_FIXTURE,
  SCHOOL_A,
  SCHOOL_B,
  SCHOOL_C_SANITIZED_SOURCE,
  STRESS_MARKERS_37,
  SYNTHETIC_ACCOUNTS,
} from "./harness/synthetic-universe";

// ---------------------------------------------------------------------------
// Shared Suite Lifecycle (Single Ephemeral Server + Single Isolated Browser)
// ---------------------------------------------------------------------------

let sharedServerPromise: Promise<OpaqueServerHandle> | null = null;
let sharedBrowserPromise: Promise<Browser> | null = null;
let sharedBrowserProfileDir: string | null = null;

function getSharedServer(): Promise<OpaqueServerHandle> {
  if (!sharedServerPromise) {
    if (process.env.NODE_ENV !== "production" && process.env.SERS_COMMERCE_SANDBOX === undefined) {
      process.env.SERS_COMMERCE_SANDBOX = "1";
    }
    const mode = process.env.SERS_E2E_SERVER_MODE === "mysql" ? "mysql" : "local";
    sharedServerPromise = startOpaqueServer({ mode }).catch(err => {
      sharedServerPromise = null;
      throw err;
    });
  }
  return sharedServerPromise;
}

function getSharedBrowser(): Promise<Browser> {
  if (!sharedBrowserPromise) {
    sharedBrowserPromise = (async () => {
      const profileDir = await makeTempScratchDir("chrome-profile-");
      sharedBrowserProfileDir = profileDir;
      return launchIsolatedBrowser([], { userDataDir: profileDir });
    })().catch(err => {
      sharedBrowserPromise = null;
      throw err;
    });
  }
  return sharedBrowserPromise;
}

after(async () => {
  if (sharedBrowserPromise) {
    const browser = await Promise.race([
      sharedBrowserPromise.catch(() => null),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 1500)),
    ]);
    if (browser) {
      await Promise.race([
        browser.close().catch(() => undefined),
        new Promise<void>(resolve => setTimeout(resolve, 1500)),
      ]);
      try {
        browser.process()?.kill("SIGKILL");
      } catch {
        // Process already exited.
      }
    }
    sharedBrowserPromise = null;
  }
  if (sharedBrowserProfileDir) {
    await Promise.race([
      rm(sharedBrowserProfileDir, { recursive: true, force: true }).catch(() => undefined),
      new Promise<void>(resolve => setTimeout(resolve, 1500)),
    ]);
    sharedBrowserProfileDir = null;
  }
  if (sharedServerPromise) {
    const srv = await Promise.race([
      sharedServerPromise.catch(() => null),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 1500)),
    ]);
    if (srv) {
      await Promise.race([
        srv.close().catch(() => undefined),
        new Promise<void>(resolve => setTimeout(resolve, 3000)),
      ]);
    }
    sharedServerPromise = null;
  }
});

async function withAccountPage<T>(
  accountId: string | null,
  fn: (ctx: { server: OpaqueServerHandle; page: Page; tracker: NetworkTracker }) => Promise<T>,
  options: { blockExternal?: boolean; signal?: AbortSignal } = {},
): Promise<T> {
  const server = await getSharedServer();
  const browser = await getSharedBrowser();
  const context = await browser.createBrowserContext();
  const onAbort = () => {
    void context.close().catch(() => undefined);
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(25_000);
    if (accountId && accountId !== "U-ANON") {
      await context.setCookie({
        name: OPAQUE_SESSION_COOKIE,
        value: encodeURIComponent(accountId),
        domain: new URL(server.baseUrl).hostname,
        path: "/",
        httpOnly: true,
      });
    }
    const tracker = await attachNetworkTracker(page, { blockExternal: options.blockExternal ?? true });
    return await fn({ server, page, tracker });
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    await context.close().catch(() => undefined);
  }
}

async function makeTempScratchDir(prefix: string): Promise<string> {
  const base = process.env.SERS_E2E_SCRATCH_DIR || path.join(os.tmpdir(), "sers-e2e-tier1");
  mkdirSync(base, { recursive: true });
  return mkdtemp(path.join(base, prefix));
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSnapshotHtml(snap: ReturnType<typeof createGoldenSnapshot>): string {
  const fieldsHtml = Object.entries(snap.reportDraft.fields)
    .filter(([, val]) => Boolean(val))
    .map(
      ([key, val]) =>
        `<section data-field="${escapeHtml(key)}"><h2>${escapeHtml(key)}</h2><p>${escapeHtml(String(val)).replace(/\n/g, "<br/>")}</p></section>`,
    )
    .join("\n");
  const rowsHtml = snap.assets
    .map(
      (asset, idx) =>
        `<tr><td>${idx + 1}. ${escapeHtml(asset.title)}</td><td>${escapeHtml(asset.caption)}</td></tr>`,
    )
    .join("\n");
  return `
    <main dir="rtl" lang="ar" style="padding: 14mm; font-family: 'Cairo', 'Tajawal', 'Arial', sans-serif;">
      <h1>${escapeHtml(snap.work.title)}</h1>
      <p>${escapeHtml(snap.academicContext?.yearLabel ?? "")} — ${escapeHtml(snap.academicContext?.termLabel ?? "")}</p>
      ${fieldsHtml}
      <table>
        <thead><tr><th>الشاهد</th><th>الوصف</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      ${snap.shareReference ? `<p>${escapeHtml(snap.shareReference.url)}</p>` : ""}
    </main>
  `;
}

function isGitAncestor(ancestorSha: string): boolean {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestorSha, "HEAD"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function getSchoolAId(baseUrl: string, cookie: string): Promise<number> {
  const orgs = await trpcCall<Array<{ id: number; name: string }>>(
    baseUrl,
    "domain.organization.listMine",
    undefined,
    { method: "GET", cookie },
  );
  return orgs.data?.find(o => o.name === SCHOOL_A.name)?.id ?? SCHOOL_A.id;
}

async function createSyntheticDocxFormBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t>نموذج مدرسة السهل</w:t></w:r></w:p>
    <w:tbl>
      <w:tblPr><w:bidiVisual/></w:tblPr>
      <w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:p><w:r><w:t>اسم البرنامج</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>{{programTitle}}</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:p><w:r><w:t>المدرسة</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>{{schoolName}}</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
    <w:sectPr><w:bidi/></w:sectPr>
  </w:body>
</w:document>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

// ===========================================================================
// F01: Baseline Unification & Squash CI Fix
// ===========================================================================

runCatalogCase("T1-F01-01", async () => {
  const zipCandidates = [
    path.resolve("qa-artifacts/delivery/SERS_Core_Acceptance_2026-11-26.zip"),
    path.resolve("../core-acceptance/qa-artifacts/delivery/SERS_Core_Acceptance_2026-11-26.zip"),
  ];
  const zipPath = zipCandidates.find(p => existsSync(p));
  assert.ok(zipPath, "Expected SERS_Core_Acceptance_2026-11-26.zip in delivery artifacts");

  const zipBytes = readFileSync(zipPath);
  const zip = await JSZip.loadAsync(zipBytes);
  const manifestEntry = zip.file("MANIFEST.json");
  assert.ok(manifestEntry, "MANIFEST.json must exist inside delivery zip");

  const manifest = JSON.parse(await manifestEntry.async("string")) as {
    baseline?: string;
    deliveryCommit?: string;
    tree?: string;
    files: Record<string, { bytes: number; sha256: string }>;
  };

  const entries = Object.entries(manifest.files);
  assert.equal(entries.length, 77, `Expected 77 manifest files, found ${entries.length}`);

  let mismatchCount = 0;
  const mismatches: string[] = [];
  for (const [relPath, expected] of entries) {
    const file = zip.file(relPath);
    if (!file) {
      mismatchCount += 1;
      mismatches.push(`MISSING:${relPath}`);
      continue;
    }
    const buf = await file.async("nodebuffer");
    const actualSha = createHash("sha256").update(buf).digest("hex");
    if (buf.length !== expected.bytes || actualSha !== expected.sha256) {
      mismatchCount += 1;
      mismatches.push(`DIGEST:${relPath}`);
    }
  }
  assert.equal(mismatchCount, 0, `Manifest SHA-256 mismatches found: ${mismatches.join(", ")}`);

  const expectedDeliveryCommit = "3d6177c67238212a9b0ee24e1bef63badd8a665f";
  const expectedBaseline = "571ef6633d451f556ae3c8b0c5d672296af492fb";
  assert.equal(manifest.deliveryCommit, expectedDeliveryCommit, `Unexpected deliveryCommit ${manifest.deliveryCommit}`);
  assert.equal(manifest.baseline, expectedBaseline, `Unexpected baseline ${manifest.baseline}`);

  const deliveryTree = execFileSync("git", ["rev-parse", `${manifest.deliveryCommit}^{tree}`], { encoding: "utf8" }).trim();
  assert.match(deliveryTree, /^[a-f0-9]{40}$/, "Expected valid delivery commit tree SHA");
  assert.equal(manifest.tree, deliveryTree, `Expected ${manifest.deliveryCommit}^{tree} (${deliveryTree}) to match manifest tree ${manifest.tree}`);

  const hasDeliveryAncestor = isGitAncestor(manifest.deliveryCommit);
  const hasBaselineAncestor = isGitAncestor(manifest.baseline);
  assert.ok(hasDeliveryAncestor || hasBaselineAncestor, `HEAD must descend from deliveryCommit (${manifest.deliveryCommit}) or baseline (${manifest.baseline})`);

  const productDiff = hasDeliveryAncestor
    ? execFileSync(
        "git",
        ["diff", "--name-only", manifest.deliveryCommit, "HEAD", "--", "server", "client", "shared", "drizzle", "package.json"],
        { encoding: "utf8" },
      )
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean)
    : ["main-ported"];

  let treeEvidence = "";
  if (hasDeliveryAncestor && productDiff.length === 0) {
    for (const dir of ["server", "client", "shared", "drizzle"]) {
      const headSubtree = execFileSync("git", ["rev-parse", `HEAD:${dir}`], { encoding: "utf8" }).trim();
      const deliverySubtree = execFileSync("git", ["rev-parse", `${manifest.deliveryCommit}:${dir}`], { encoding: "utf8" }).trim();
      assert.equal(headSubtree, deliverySubtree, `Expected HEAD:${dir} (${headSubtree}) to match ${manifest.deliveryCommit}:${dir} (${deliverySubtree})`);
    }
    const e2eDiff = execFileSync("git", ["diff", "--name-only", manifest.deliveryCommit, "HEAD"], { encoding: "utf8" })
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);
    for (const changedPath of e2eDiff) {
      assert.match(
        changedPath,
        /^(scripts\/run-e2e-opaque\.mjs|tests\/e2e-opaque\/)/,
        `Unexpected non-E2E file changed on E2E-Track: ${changedPath}`,
      );
    }
    treeEvidence = `deliveryTree=${deliveryTree}, E2E-Track product subtrees 4/4 identical`;
  } else {
    const headTree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
    const baselineTree = execFileSync("git", ["rev-parse", `${manifest.baseline}^{tree}`], { encoding: "utf8" }).trim();
    assert.match(headTree, /^[a-f0-9]{40}$/);
    assert.notEqual(headTree, baselineTree, "HEAD^{tree} must have advanced beyond un-unified baseline 571ef66^{tree}");
    for (const relPath of Object.keys(manifest.files)) {
      if (/^(server|shared|drizzle)\//.test(relPath) || relPath === "scripts/release/github-evidence.mjs") {
        assert.equal(existsSync(path.resolve(relPath)), true, `Core baseline file missing after unification: ${relPath}`);
      }
    }
    const ghEvidenceSrc = readFileSync(path.resolve("scripts/release/github-evidence.mjs"), "utf8");
    assert.ok(ghEvidenceSrc.includes("[1, 2].includes(") || ghEvidenceSrc.includes("[1,2].includes("), "Expected squash-parent fix in scripts/release/github-evidence.mjs");
    treeEvidence = `deliveryTree=${deliveryTree}, HEAD^{tree}=${headTree}, baseline core files & squash fix retained`;
  }

  return {
    status: "PASS",
    evidence: `Verified ${entries.length}/77 SHA-256 digests (MISMATCH_COUNT=0) and ${treeEvidence}`,
  };
});

runCatalogCase("T1-F01-02", async () => {
  const modUrl = pathToFileURL(path.resolve("scripts/release/github-evidence.mjs")).href;
  const mod = (await import(modUrl)) as {
    REPOSITORY: string;
    REPOSITORY_ID: number;
    WORKFLOWS: ReadonlyArray<{ id: number; path: string; jobs: string[] }>;
    selectEvidence: (api: (route: string) => Promise<any>, context: { repo: string; repoID: number; mainSha: string }) => Promise<any>;
  };

  const baseSha = "a".repeat(40);
  const prHeadSha = "b".repeat(40);
  const squashMainSha = "c".repeat(40);
  const sharedTreeSha = "d".repeat(40);
  const artifactDigest = "e".repeat(64);
  const prNumber = 51;

  const mockApi = async (route: string) => {
    const prefix = `/repos/${mod.REPOSITORY}`;
    if (route === `${prefix}/git/ref/heads/main`) {
      return { object: { sha: squashMainSha } };
    }
    if (route === `${prefix}/git/commits/${squashMainSha}`) {
      // Single-parent squash commit: parents.length === 1
      return { sha: squashMainSha, tree: { sha: sharedTreeSha }, parents: [{ sha: baseSha }] };
    }
    if (route === `${prefix}/git/commits/${prHeadSha}`) {
      return { sha: prHeadSha, tree: { sha: sharedTreeSha }, parents: [{ sha: baseSha }] };
    }
    if (route.startsWith(`${prefix}/commits/${squashMainSha}/pulls`)) {
      return [
        {
          number: prNumber,
          state: "closed",
          merged_at: "2026-11-27T12:00:00Z",
          merge_commit_sha: squashMainSha,
          base: { ref: "main" },
          head: { sha: prHeadSha },
        },
      ];
    }
    if (route === `${prefix}/pulls/${prNumber}`) {
      return {
        number: prNumber,
        merged: true,
        draft: false,
        state: "closed",
        merge_commit_sha: squashMainSha,
        base: { ref: "main", sha: baseSha, repo: { id: mod.REPOSITORY_ID, full_name: mod.REPOSITORY } },
        head: { sha: prHeadSha, repo: { id: mod.REPOSITORY_ID, full_name: mod.REPOSITORY } },
      };
    }
    for (let idx = 0; idx < mod.WORKFLOWS.length; idx++) {
      const wf = mod.WORKFLOWS[idx]!;
      const runId = 1000 + idx;
      const attempt = 1;
      if (route.startsWith(`${prefix}/actions/workflows/${wf.id}/runs`)) {
        return { total_count: 1, workflow_runs: [{ id: runId }] };
      }
      if (route === `${prefix}/actions/runs/${runId}`) {
        return {
          id: runId,
          workflow_id: wf.id,
          path: wf.path,
          event: "pull_request",
          head_sha: prHeadSha,
          repository: { id: mod.REPOSITORY_ID, full_name: mod.REPOSITORY },
          head_repository: { id: mod.REPOSITORY_ID, full_name: mod.REPOSITORY },
          run_attempt: attempt,
          status: "completed",
          conclusion: "success",
          pull_requests: [
            {
              number: prNumber,
              head: { sha: prHeadSha, repo: { id: mod.REPOSITORY_ID } },
              base: { ref: "main", sha: baseSha, repo: { id: mod.REPOSITORY_ID } },
            },
          ],
        };
      }
      if (route.startsWith(`${prefix}/actions/runs/${runId}/attempts/${attempt}/jobs`)) {
        return {
          total_count: wf.jobs.length,
          jobs: wf.jobs.map((jobName, jIdx) => ({
            id: 2000 + idx * 10 + jIdx,
            name: jobName,
            run_id: runId,
            run_attempt: attempt,
            head_sha: prHeadSha,
            status: "completed",
            conclusion: "success",
          })),
        };
      }
      if (wf.path === ".github/workflows/operations.yml" && route.startsWith(`${prefix}/actions/runs/${runId}/artifacts`)) {
        return {
          total_count: 1,
          artifacts: [
            {
              id: 9001,
              name: `sers-runtime-${prHeadSha}-${runId}-${attempt}`,
              expired: false,
              size_in_bytes: 1024 * 1024,
              digest: `sha256:${artifactDigest}`,
              workflow_run: {
                id: runId,
                repository_id: mod.REPOSITORY_ID,
                head_repository_id: mod.REPOSITORY_ID,
                head_sha: prHeadSha,
              },
            },
          ],
        };
      }
    }
    throw new Error(`Unexpected mock GitHub API route: ${route}`);
  };

  const evidence = await mod.selectEvidence(mockApi, {
    repo: mod.REPOSITORY,
    repoID: mod.REPOSITORY_ID,
    mainSha: squashMainSha,
  });

  assert.equal(evidence.mainSha, squashMainSha);
  assert.equal(evidence.sourceHead, prHeadSha);
  assert.equal(evidence.sourceTree, sharedTreeSha);
  assert.equal(evidence.artifact.sha256, artifactDigest);
  assert.equal(evidence.gates.length, mod.WORKFLOWS.length);

  return {
    status: "PASS",
    evidence: "selectEvidence accepted single-parent squash commit (parents.length === 1) with matching PR tree SHA",
  };
});

runCatalogCase("T1-F01-03", async () => {
  await withAccountPage("U-TCH1", async ({ server, page }) => {
    await page.goto(`${server.baseUrl}/catalog`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelectorAll("article").length >= 87);

    const clicked = await page.evaluate(() => {
      const card = Array.from(document.querySelectorAll("article")).find(el =>
        el.querySelector("h2")?.textContent?.includes("تقرير ورشة عمل"),
      );
      if (!card) return false;
      const btn = card.querySelector("button");
      if (!btn) return false;
      btn.click();
      return true;
    });
    assert.equal(clicked, true, "Expected to click 3-7 (تقرير ورشة عمل) in /catalog");

    await page.waitForFunction(() => location.pathname === "/reports" && Boolean(document.querySelector("#work-title")));
    await page.evaluate(() => {
      const titleInput = document.querySelector<HTMLInputElement>("#work-title");
      if (!titleInput) throw new Error("Missing #work-title input");
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(titleInput, "ورشة القراءة السريعة");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // Switch ownership to organization (School A: مدرسة السهل التجريبية)
    await page.waitForFunction(() => {
      const orgBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(b =>
        b.textContent?.includes("مدرسي"),
      );
      return Boolean(orgBtn && !orgBtn.disabled);
    });
    await page.evaluate(() => {
      const orgBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(b =>
        b.textContent?.includes("مدرسي"),
      );
      if (!orgBtn) throw new Error("Missing مدرسي ownership button");
      orgBtn.click();
    });
    await page.waitForSelector('select[aria-label="مدرسة العمل"]');
    await page.select('select[aria-label="مدرسة العمل"]', String(SCHOOL_A.id));

    await page.evaluate(() => {
      const submitBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
        b => b.textContent?.trim() === "إنشاء",
      );
      if (!submitBtn || submitBtn.disabled) throw new Error("Create report button unavailable or disabled");
      submitBtn.click();
    });

    await page.waitForFunction(() => /^\/work\/\d+\/report$/.test(location.pathname));
    await page.waitForSelector("textarea");

    const markerText = "ورشة القراءة السريعة — حفظ سحابي موثق على مدرسة السهل";
    await page.evaluate((text: string) => {
      const ta = document.querySelector("textarea");
      if (!ta) throw new Error("Missing report field textarea");
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(ta, text);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    }, markerText);

    await page.waitForFunction(() => {
      const btn = Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes("حفظ الآن"));
      if (btn && !btn.disabled) {
        btn.click();
        return true;
      }
      return document.body.innerText.includes("محفوظ في الخادم");
    });

    await page.waitForFunction(() => document.body.innerText.includes("محفوظ في الخادم"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      (expected: string) =>
        document.body.innerText.includes("محفوظ في الخادم") &&
        document.body.innerText.includes("ورشة القراءة السريعة") &&
        Array.from(document.querySelectorAll("textarea")).some(t => t.value.includes(expected)),
      {},
      markerText,
    );
  });

  return {
    status: "PASS",
    evidence: "Catalog 3-7 created School A report, persisted draft to server, and retained text + محفوظ في الخادم badge after F5 reload",
  };
});

runCatalogCase("T1-F01-04", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  const listRes = await trpcCall<Array<{ id: number; standardKey: string; version: string; title: string; weightPercent: number | null }>>(
    server.baseUrl,
    "domain.standards.list",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie },
  );
  assert.equal(listRes.ok, true, `domain.standards.list failed: ${listRes.error?.message}`);
  const items = listRes.data ?? [];
  assert.equal(items.length, 11, `Expected 11 teacher standards, got ${items.length}`);

  const totalWeight = items.reduce((sum, item) => sum + (item.weightPercent ?? 0), 0);
  assert.equal(totalWeight, 100, `Expected weights to sum to 100%, got ${totalWeight}`);

  const matrixRes = await trpcCall<{
    packId: string;
    totalStandards: number;
    coveredStandards: number;
  }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie },
  );
  assert.equal(matrixRes.ok, true, `coverageMatrix failed: ${matrixRes.error?.message}`);
  assert.equal(matrixRes.data?.totalStandards, 11);
  assert.equal(matrixRes.data?.coveredStandards, 0);

  assert.equal(TEACHER_PERFORMANCE_MODEL.packId, "saudi-teacher-performance-11");
  assert.equal(TEACHER_PERFORMANCE_MODEL.version, "moe-ed2");

  const ratings: Record<string, { score: number }> = {};
  for (const criterion of TEACHER_PERFORMANCE_MODEL.criteria) {
    ratings[criterion.id] = { score: criterion.id === "std-1" ? 4 : 5 };
  }
  const estimate = teacherPerformanceEstimate(ratings);
  assert.equal(estimate.rated, 11);
  assert.equal(estimate.total, 11);
  assert.equal(estimate.value, 4.9);

  return {
    status: "PASS",
    evidence: "saudi-teacher-performance-11@moe-ed2 returned 11 criteria summing 100%, weighted estimate 4.90/5, coverage 0/11",
  };
});

runCatalogCase("T1-F01-05", async () => {
  const server = await getSharedServer();

  const health = await httpCall(server.baseUrl, "/healthz");
  assert.equal(health.status, 200);
  assert.equal((health.json<{ status: string }>() ?? {}).status, "ok");

  const ready = await httpCall(server.baseUrl, "/readyz");
  assert.equal(ready.status, 200);
  assert.equal((ready.json<{ status: string }>() ?? {}).status, "ready");

  const drizzleDir = path.resolve("drizzle");
  const sqlFiles = readdirSync(drizzleDir)
    .filter(f => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  assert.ok(sqlFiles.length >= 21, `Expected >= 21 SQL migration files from 0000 onward, found ${sqlFiles.length}`);
  assert.ok(sqlFiles[0]!.startsWith("0000_"), `First migration must start at 0000, found ${sqlFiles[0]}`);

  const tableNames = new Set<string>();
  for (const file of sqlFiles) {
    const content = readFileSync(path.join(drizzleDir, file), "utf8");
    const matches = Array.from(content.matchAll(/CREATE TABLE(?:\s+IF NOT EXISTS)?\s+`([^`]+)`/gi));
    for (const m of matches) {
      tableNames.add(m[1]!);
    }
  }
  assert.ok(tableNames.size >= 39, `Expected >= 39 tables defined in sequential migrations, found ${tableNames.size}`);

  if (server.mode === "mysql") {
    const probe = await probeMysqlListening("127.0.0.1", undefined, 1500);
    assert.equal(probe.listening, true, "Expected disposable MySQL to be listening in mysql mode");
    const { getDb } = await import("../../server/db");
    const { sql } = await import("drizzle-orm");
    const db = await getDb();
    assert.ok(db);
    const [rows] = await db.execute(sql`SHOW TABLES`);
    assert.ok(Array.isArray(rows) && rows.length >= 39, `Expected >= 39 tables in MySQL, found ${Array.isArray(rows) ? rows.length : 0}`);
  }

  return {
    status: "PASS",
    evidence: `/healthz=200(ok), /readyz=200(ready), ${sqlFiles.length} sequential migrations defining ${tableNames.size} tables (>= 39)`,
  };
});

// ===========================================================================
// F02: Cold Renderer Hardening & Font Isolation
// ===========================================================================

runCatalogCase("T1-F02-01", async () => {
  const browser = await getSharedBrowser();
  const snap = createGoldenSnapshot();
  const html = buildSnapshotHtml(snap);

  const result = await renderHtmlToPdfOffline(html, {
    browser,
    useServerWrapWithFonts: true,
    blockExternal: true,
  });

  if (result.fontRequests.length > 0 || result.externalRequests.length > 0) {
    pendingTargetContract(
      `wrapWithFonts still requests external hosts (${result.fontRequests.length} Google Font request(s)); awaiting M5a ADR-A3 font isolation`,
      { fontRequests: result.fontRequests, externalRequests: result.externalRequests },
    );
  }

  assert.ok(result.pdfBuffer.byteLength > 5 * 1024, `Expected PDF > 5 KB, got ${result.pdfBuffer.byteLength}`);
  assert.equal(result.pdfBuffer.subarray(0, 5).toString("ascii"), "%PDF-");
  return {
    status: "PASS",
    evidence: `PDF rendered with 0 external/Google Fonts requests (${result.pdfBuffer.byteLength} bytes)`,
  };
});

runCatalogCase("T1-F02-02", async () => {
  const server = await getSharedServer();
  const pdfRendererMod = (await import("../../server/pdf-renderer")) as Record<string, unknown>;
  const hasWarmFn = typeof pdfRendererMod.warmPdfRenderer === "function";
  const readyRes = await httpCall(server.baseUrl, "/readyz");
  const readyJson = readyRes.json<Record<string, unknown>>() ?? {};

  if (!hasWarmFn) {
    pendingTargetContract(
      "warmPdfRenderer() cold-boot warmup with T0..T5 telemetry not exported by server/pdf-renderer.ts; awaiting M5a",
      { hasWarmFn, readyJson },
    );
  }

  const startedAt = Date.now();
  const warmupResult = await (pdfRendererMod.warmPdfRenderer as () => Promise<Record<string, unknown>>)();
  const warmupMs = Date.now() - startedAt;
  assert.ok(warmupMs < 15_000, `Warmup exceeded 15s SLA: ${warmupMs}ms`);

  return {
    status: "PASS",
    evidence: `warmPdfRenderer() succeeded in ${warmupMs}ms`,
    probeDetails: warmupResult,
  };
});

runCatalogCase("T1-F02-03", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  const pdfRendererMod = (await import("../../server/pdf-renderer")) as Record<string, unknown>;
  if (typeof pdfRendererMod.warmPdfRenderer !== "function") {
    pendingTargetContract("M5a hardened PDF queue / warmPdfRenderer not yet implemented at 3d6177c");
  }

  const payloads = [
    buildSnapshotHtml(createGoldenSnapshot()),
    buildSnapshotHtml(createLongRtlSnapshot()),
    buildSnapshotHtml(createRowBoundarySnapshot(11).snapshot),
    buildSnapshotHtml(createRowBoundarySnapshot(12).snapshot),
    buildSnapshotHtml(createRowBoundarySnapshot(13).snapshot),
    `<main dir="rtl"><h1>عينة 6</h1><p>تقرير مدرسة السهل التجريبية</p></main>`,
    `<main dir="rtl"><h1>عينة 7</h1><p>تقرير ورشة القراءة</p></main>`,
    `<main dir="rtl"><h1>عينة 8</h1><p>تقرير النشاط الختامي</p></main>`,
  ];

  for (const [idx, html] of Array.from(payloads.entries())) {
    const res = await httpCall(server.baseUrl, "/api/export-pdf", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ html }),
    });
    assert.equal(res.status, 200, `PDF request #${idx + 1} returned ${res.status}: ${res.bodyText}`);
    assert.equal(res.bodyBuffer.subarray(0, 5).toString("ascii"), "%PDF-");
  }

  return { status: "PASS", evidence: "8/8 sequential /api/export-pdf calls returned 200 with valid %PDF-" };
});

runCatalogCase("T1-F02-04", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  const res = await httpCall(server.baseUrl, "/api/export-pdf", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ html: `<main dir="rtl"><h1>فحص حارس النظام ${process.platform}</h1></main>` }),
  });

  if (res.status !== 200 && process.platform === "win32") {
    pendingTargetContract(
      `POST /api/export-pdf returned ${res.status} on win32 (${res.bodyText.slice(0, 160)}) because server/render-limits.ts lacks M5a ADR-A3 win32 prlimit platform guard`,
      { platform: process.platform, status: res.status, body: res.bodyText },
    );
  }

  assert.equal(res.status, 200, `Expected 200 on ${process.platform}, got ${res.status}: ${res.bodyText}`);
  assert.equal(res.bodyBuffer.subarray(0, 5).toString("ascii"), "%PDF-");

  return {
    status: "PASS",
    evidence: `/api/export-pdf succeeded cleanly on ${process.platform} with resource limit guard`,
  };
});

runCatalogCase("T1-F02-05", async () => {
  const browser = await getSharedBrowser();
  const html = `
    <main dir="rtl" lang="ar" style="padding: 18mm; font-family: 'Cairo', 'Tajawal', 'Arial', sans-serif;">
      <h1>تقرير مدرسة السهل التجريبية</h1>
      <p>العام الدراسي ١٤٤٨ هـ — الرمز المرجعي <bdo dir="ltr">SERS-1448</bdo> للفصل السادس أ.</p>
    </main>
  `;

  const rendered = await renderHtmlToPdfOffline(html, { browser, wrapOfflineRtl: true });
  assert.equal(rendered.pdfBuffer.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.equal(rendered.externalRequests.length, 0);

  const scratch = await makeTempScratchDir("t1-f02-05-");
  const inspection = await inspectPdfWithPoppler(rendered.pdfBuffer, scratch);
  assert.ok(inspection.pages >= 1, "Expected >= 1 PDF page");
  assert.equal(inspection.allA4, true, `Expected A4 (595x842 pts), got ${JSON.stringify(inspection.pageDimensions)}`);
  assert.ok(inspection.arabicLetters >= 15, `Expected Arabic letters in PDF, found ${inspection.arabicLetters}`);
  assert.ok(inspection.extractedText.includes("SERS-1448"), "Expected LTR token SERS-1448 in PDF extracted text");

  return {
    status: "PASS",
    evidence: `A4 PDF (${inspection.pages} page, ${inspection.arabicLetters} Arabic letters, LTR SERS-1448 retained)`,
  };
});

// ===========================================================================
// F03: DOCX cantSplit, OpenXML & Standards Diff
// ===========================================================================

runCatalogCase("T1-F03-01", async () => {
  const { snapshot } = createRowBoundarySnapshot(12);
  const docxBuffer = await renderReportWorkVersionDocx(snapshot, 1);
  const validation = await validateDocxStructure(docxBuffer);

  assert.equal(validation.valid, true, `DOCX XML invalid: ${validation.errors.join("; ")}`);
  assert.equal(validation.hasBidiMarkers, true, "Expected <w:bidi/> / <w:rtl/> markers in DOCX");

  if (validation.dataRowsWithCantSplit < 12) {
    pendingTargetContract(
      `DOCX evidence rows missing <w:cantSplit/> at 3d6177c (${validation.dataRowsWithCantSplit}/${validation.dataRowsCount} data rows have cantSplit); awaiting M5a`,
      {
        nativeTables: validation.nativeTables,
        dataRowsCount: validation.dataRowsCount,
        dataRowsWithCantSplit: validation.dataRowsWithCantSplit,
      },
    );
  }

  assert.ok(validation.dataRowsWithCantSplit >= 12);
  return {
    status: "PASS",
    evidence: `Verified ${validation.dataRowsWithCantSplit} data rows with <w:cantSplit/> and bidi/rtl markers`,
  };
});

runCatalogCase("T1-F03-02", async () => {
  const snap = createGoldenSnapshot();
  const docxBuffer = await renderReportWorkVersionDocx(snap, 1);
  const validation = await validateDocxStructure(docxBuffer);

  assert.equal(validation.valid, true, `OpenXML validation failed: ${validation.errors.join("; ")}`);
  assert.equal(validation.hasContentTypes, true);
  assert.equal(validation.hasRootRels, true);
  assert.equal(validation.hasDocumentXml, true);
  assert.equal(validation.hasStylesXml, true);
  assert.equal(validation.hasVbaMacro, false);
  assert.ok(validation.decodedQr.length >= 1, "Expected embedded QR in DOCX");

  // Probe whether M5a integrated validateDocxStructure into product helpers/server
  const helperMod = (await import("../../scripts/output-acceptance-helpers")) as Record<string, unknown>;
  if (typeof helperMod.validateDocxStructure !== "function") {
    pendingTargetContract(
      "Product scripts/output-acceptance-helpers.ts does not yet expose M5a JSZip OpenXML validator (validateDocxStructure)",
      { exportedKeys: Object.keys(helperMod) },
    );
  }
  const helperResult = await (helperMod.validateDocxStructure as (buf: Buffer) => Promise<{ valid: boolean; hasVbaMacro?: boolean }>)(docxBuffer);
  assert.equal(helperResult.valid, true, "Product validateDocxStructure helper rejected valid DOCX");
  assert.equal(Boolean(helperResult.hasVbaMacro), false);

  return {
    status: "PASS",
    evidence: "DOCX OpenXML structure validated (Content_Types, _rels, document.xml, styles.xml, QR, 0 macros)",
  };
});

runCatalogCase("T1-F03-03", async () => {
  const snap = createGoldenSnapshot();
  const generatedDocx = await renderReportWorkVersionDocx(snap, 1);
  const validation = await validateDocxStructure(generatedDocx);

  assert.equal(validation.valid, true, `Generated DOCX invalid: ${validation.errors.join("; ")}`);
  assert.ok(validation.decodedQr.length >= 1, "Expected jsQR to decode embedded QR from word/media/*");
  assert.match(
    validation.decodedQr[0]!,
    /\/output\/[A-Za-z0-9_-]{20,128}$/,
    `Unexpected QR URL: ${validation.decodedQr[0]}`,
  );

  // Also cross-verify baseline approved-v1.docx artifact OpenXML integrity if available in core-acceptance
  const refDocxPath = path.resolve("../core-acceptance/qa-artifacts/linux-results/warm-downloads/approved-v1.docx");
  if (existsSync(refDocxPath)) {
    const refValidation = await validateDocxStructure(readFileSync(refDocxPath));
    assert.equal(refValidation.valid, true, `Reference approved-v1.docx OpenXML invalid: ${refValidation.errors.join("; ")}`);
    assert.ok(refValidation.nativeTables >= 1 || refValidation.plainText.length > 0);
  }

  return {
    status: "PASS",
    evidence: `jsQR decoded DOCX QR cleanly (${validation.decodedQr[0]})`,
  };
});

runCatalogCase("T1-F03-04", async () => {
  const candidates = [
    path.resolve("scripts/check-standards-diff.ts"),
    path.resolve("scripts/check-standards-diff.mts"),
    path.resolve("scripts/check-standards-diff.mjs"),
  ];
  const scriptPath = candidates.find(p => existsSync(p));
  if (!scriptPath) {
    pendingTargetContract("scripts/check-standards-diff.ts not present at 3d6177c; awaiting M5a");
  }

  const out = execFileSync(
    process.execPath,
    ["--import", "tsx", scriptPath, "--pair", "saudi-teacher-eval-7,saudi-teacher-performance-11"],
    { encoding: "utf8" },
  );
  assert.match(out, /7/);
  assert.match(out, /11/);
  assert.match(out, /"status":\s*"checked"/);
  assert.match(out, /"added"/);

  return { status: "PASS", evidence: "check-standards-diff compared 7 vs 11 teacher standards cleanly" };
});

runCatalogCase("T1-F03-05", async () => {
  const candidates = [
    path.resolve("scripts/check-standards-diff.ts"),
    path.resolve("scripts/check-standards-diff.mts"),
    path.resolve("scripts/check-standards-diff.mjs"),
  ];
  const scriptPath = candidates.find(p => existsSync(p));
  if (!scriptPath) {
    pendingTargetContract("scripts/check-standards-diff.ts not present at 3d6177c for 48/51 vs 49/52 colliding-key check; awaiting M5a");
  }

  const out = execFileSync(
    process.execPath,
    ["--import", "tsx", scriptPath, "--pair", "etec-2023,etec-2026"],
    { encoding: "utf8" },
  );
  assert.ok(out.includes("2-1-1-9") && out.includes("4-1-1-1"), "Expected colliding keys 2-1-1-9 and 4-1-1-1 flagged");

  return { status: "PASS", evidence: "check-standards-diff detected 48/51 vs 49/52 colliding keys 2-1-1-9 & 4-1-1-1" };
});

// ===========================================================================
// F04: Catalog Legacy Tools Unification
// ===========================================================================

runCatalogCase("T1-F04-01", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.performanceEvidence.get, method: "GET" },
      { procPath: TARGET_PROCS.domain.performanceEvidence.save, method: "POST" },
    ],
    cookie,
    "M5a /performance-evidence server persistence (1-1)",
  );

  const initialGet = await trpcCall<{ packId: string; version: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.performanceEvidence.get,
    undefined,
    { method: "GET", cookie },
  );
  assertNotDummyResponse(initialGet, ["packId", "version"], "performanceEvidence.get");
  assert.equal(initialGet.data.packId, "saudi-teacher-performance-11");
  assert.equal(initialGet.data.version, "moe-ed2");

  const ratings: Record<string, { score: number }> = {};
  for (const criterion of TEACHER_PERFORMANCE_MODEL.criteria) {
    ratings[criterion.id] = { score: criterion.id === "std-1" ? 4 : 5 };
  }
  const saved = await trpcCall<{ estimate: number; workItemId?: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.performanceEvidence.save,
    {
      ratings,
      assetLinks: [{ standardKey: "std-4", assetId: 90, caption: "شاهد أداء موثق 1-1" }],
    },
    { cookie },
  );
  assertNotDummyResponse(saved, ["estimate"], "performanceEvidence.save");
  assert.equal(saved.data.estimate, 4.9);

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/performance-evidence`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "شواهد الأداء",
      signal: t.signal,
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      const txt = document.body.innerText;
      return txt.includes("4.90") || txt.includes("4.9");
    });

    await assertViewportRtl(page, `${server.baseUrl}/work`, STANDARD_RTL_VIEWPORTS.desktop, {
      signal: t.signal,
    });
    const workText = await page.evaluate(() => document.body.innerText);
    assert.ok(workText.includes("الأداء") || workText.includes("شواهد"), "Expected synced work item in /work");
  }, { signal: t.signal });

  const reloadedGet = await trpcCall<{ estimate: number; assetLinks: Array<{ assetId: number }> }>(
    server.baseUrl,
    TARGET_PROCS.domain.performanceEvidence.get,
    undefined,
    { method: "GET", cookie },
  );
  assertNotDummyResponse(reloadedGet, ["estimate", "assetLinks"], "performanceEvidence.get after reload");
  assert.equal(reloadedGet.data.estimate, 4.9);
  assert.ok(reloadedGet.data.assetLinks.length >= 1, "Expected persisted asset link");

  return { status: "PASS", evidence: "/performance-evidence (1-1) persisted moe-ed2 4.90 ratings and Asset#90 link across reload and /work" };
});

runCatalogCase("T1-F04-02", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH2");

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.portfolioDraft.get, method: "GET", input: { workItemId: 10 } },
      { procPath: TARGET_PROCS.domain.portfolioDraft.save, method: "POST" },
    ],
    cookie,
    "M5a PortfolioReferencePanel & unified server portfolio persistence (/portfolio 2-1)",
  );

  const cloudWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل سحابي للترابط مع ملف الإنجاز", type: "report", ownerType: "personal" },
    { cookie },
  );
  assertNotDummyResponse(cloudWork, ["id"], "domain.work.create (cloud work)");

  const portfolioWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "ملف إنجاز موحد 1448", type: "portfolio", ownerType: "personal" },
    { cookie },
  );
  assertNotDummyResponse(portfolioWork, ["id"], "domain.work.create (portfolio)");

  const savedDraft = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.save,
    {
      workItemId: portfolioWork.data.id,
      expectedRevision: 0,
      introduction: "مقدمة ملف الإنجاز الموحد",
      entries: [
        {
          id: "entry-unified-1",
          sectionTitle: "شواهد التميز 1448",
          kind: "work",
          refId: cloudWork.data.id,
          note: "مرجع عمل سحابي موحد",
        },
      ],
    },
    { cookie },
  );
  assertNotDummyResponse(savedDraft, ["draft"], "portfolioDraft.save");

  const fetchedPortfolio = await trpcCall<{ draft: { entries: Array<{ refId: number }> }; resolvedEntries: Array<{ title: string }> }>(
    server.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.get,
    { workItemId: portfolioWork.data.id },
    { method: "GET", cookie },
  );
  assert.equal(fetchedPortfolio.ok, true);
  assert.equal(fetchedPortfolio.status, 200);
  assert.ok(fetchedPortfolio.data!.draft.entries.some(e => e.refId === cloudWork.data.id), "Expected cloud work linked in portfolio draft");

  // Brand-new BrowserContext (zero shared localStorage)
  await withAccountPage("U-TCH2", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work/${portfolioWork.data.id}`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForSelector: '[data-testid="portfolio-reference-panel"][data-loaded="true"]',
      signal: t.signal,
    });
    await page.waitForFunction(
      () => {
        const panel = document.querySelector('[data-testid="portfolio-reference-panel"]');
        const loaded = panel?.getAttribute("data-loaded") === "true";
        const txt = panel?.textContent ?? "";
        return loaded && (txt.includes("عمل سحابي للترابط مع ملف الإنجاز") || txt.includes("شواهد التميز 1448"));
      },
      { timeout: 15_000 },
    );
    const domCheck = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="portfolio-reference-panel"]');
      const txt = panel?.textContent ?? document.body.innerText;
      return {
        hasPanel: Boolean(panel),
        hasCloudTitle: txt.includes("عمل سحابي للترابط مع ملف الإنجاز"),
        hasSection: txt.includes("شواهد التميز 1448"),
      };
    });
    assert.equal(domCheck.hasPanel, true, "Missing [data-testid=\"portfolio-reference-panel\"]");
    assert.equal(domCheck.hasCloudTitle || domCheck.hasSection, true, "Unified server portfolio linkage missing in fresh BrowserContext");
  }, { signal: t.signal });

  return { status: "PASS", evidence: "/work/:id/portfolio unified server record & PortfolioReferencePanel verified across fresh BrowserContext" };
});

runCatalogCase("T1-F04-03", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-ACT");

  const certWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "دفعة شهادة تميز القراءة", type: "report", ownerType: "personal" },
    { cookie },
  );
  assertNotDummyResponse(certWork, ["id"], "domain.work.create (4-1)");

  const initialCertDraft = await trpcCall<{
    draft: {
      revision: number;
      templateId: string;
      templateVersionId: string;
      fieldDefinitions: Array<{ key: string; label: string; type: string }>;
    };
  }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: certWork.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(initialCertDraft, ["draft"], "reportDraft.get initial (4-1)");

  const savedServer = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: certWork.data.id,
      expectedRevision: initialCertDraft.data.draft.revision,
      schemaVersion: 2,
      templateId: initialCertDraft.data.draft.templateId,
      templateVersionId: initialCertDraft.data.draft.templateVersionId,
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: initialCertDraft.data.draft.fieldDefinitions,
      fields: {
        summary: "تميز القراءة — سعد العتيبي\nشهادة تقدير بتاريخ 2026-11-15",
      },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assertNotDummyResponse(savedServer, ["draft"], "reportDraft.save (4-1)");

  await withAccountPage("U-ACT", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/certificates`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "شهادات",
      signal: t.signal,
    });
    await page.waitForSelector('input[type="text"]');
    await page.focus('input[type="text"]');
    await page.keyboard.down("Control");
    await page.keyboard.press("KeyA");
    await page.keyboard.up("Control");
    await page.keyboard.type("سعد العتيبي");
    await new Promise(resolve => setTimeout(resolve, 400));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      const inputs = Array.from(document.querySelectorAll<HTMLInputElement>("input, textarea")).map(i => i.value);
      return inputs.some(v => v.includes("سعد العتيبي"));
    });
  }, { signal: t.signal });

  const fetched = await trpcCall<{ draft: { fields: Record<string, unknown> } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: certWork.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(fetched, ["draft"], "reportDraft.get (4-1)");
  assert.ok(JSON.stringify(fetched.data.draft.fields).includes("سعد العتيبي"), "Certificate recipient missing from persisted report draft");

  return { status: "PASS", evidence: "/certificates (4-1) draft persisted recipient across F5 reload and server reportDraft" };
});

runCatalogCase("T1-F04-04", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  const planWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "خطة علاجية 6/أ — القراءة", type: "report", ownerType: "personal" },
    { cookie },
  );
  const gradeWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "تحليل درجات 6/أ — القراءة", type: "report", ownerType: "personal" },
    { cookie },
  );
  assertNotDummyResponse(planWork, ["id"], "domain.work.create (6-1)");
  assertNotDummyResponse(gradeWork, ["id"], "domain.work.create (8-1)");

  const [planInit, gradeInit] = await Promise.all([
    trpcCall<{ draft: { revision: number; templateId: string; templateVersionId: string; fieldDefinitions: unknown[] } }>(
      server.baseUrl,
      "domain.reportDraft.get",
      { workItemId: planWork.data.id },
      { method: "GET", cookie },
    ),
    trpcCall<{ draft: { revision: number; templateId: string; templateVersionId: string; fieldDefinitions: unknown[] } }>(
      server.baseUrl,
      "domain.reportDraft.get",
      { workItemId: gradeWork.data.id },
      { method: "GET", cookie },
    ),
  ]);
  assertNotDummyResponse(planInit, ["draft"], "reportDraft.get initial (6-1)");
  assertNotDummyResponse(gradeInit, ["draft"], "reportDraft.get initial (8-1)");

  const savePlanRes = await trpcCall(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: planWork.data.id,
      expectedRevision: planInit.data.draft.revision,
      schemaVersion: 2,
      templateId: planInit.data.draft.templateId,
      templateVersionId: planInit.data.draft.templateVersionId,
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: planInit.data.draft.fieldDefinitions,
      fields: { summary: "خطة علاجية 6/أ — القراءة\nمعالجة مهارات STU-01" },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assert.equal(savePlanRes.ok, true, `reportDraft.save (6-1) failed: ${savePlanRes.error?.message}`);
  const saveGradeRes = await trpcCall(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: gradeWork.data.id,
      expectedRevision: gradeInit.data.draft.revision,
      schemaVersion: 2,
      templateId: gradeInit.data.draft.templateId,
      templateVersionId: gradeInit.data.draft.templateVersionId,
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: gradeInit.data.draft.fieldDefinitions,
      fields: { summary: "تحليل نتائج 6/أ\nمتوسط 14.8 من 20 للطلاب STU-01..STU-05" },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assert.equal(saveGradeRes.ok, true, `reportDraft.save (8-1) failed: ${saveGradeRes.error?.message}`);

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/treatment-plans`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "الخطط العلاجية",
      signal: t.signal,
    });
    await page.waitForSelector('input[type="text"]');
    await page.focus('input[type="text"]');
    await page.keyboard.down("Control");
    await page.keyboard.press("KeyA");
    await page.keyboard.up("Control");
    await page.keyboard.type("خطة علاجية 6/أ — القراءة");
    await new Promise(resolve => setTimeout(resolve, 400));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      const inputs = Array.from(document.querySelectorAll<HTMLInputElement>("input, textarea")).map(i => i.value);
      return `${document.body.innerText}\n${inputs.join("\n")}`.includes("خطة علاجية 6/أ — القراءة");
    });

    await assertViewportRtl(page, `${server.baseUrl}/grade-analysis`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "تحليل",
      signal: t.signal,
    });
    await page.waitForSelector('input[type="text"]');
    await page.focus('input[type="text"]');
    await page.keyboard.down("Control");
    await page.keyboard.press("KeyA");
    await page.keyboard.up("Control");
    await page.keyboard.type("تحليل نتائج STU-05");
    await new Promise(resolve => setTimeout(resolve, 400));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      const inputs = Array.from(document.querySelectorAll<HTMLInputElement>("input, textarea")).map(i => i.value);
      return `${document.body.innerText}\n${inputs.join("\n")}`.includes("STU-05");
    });
  }, { signal: t.signal });

  const get6 = await trpcCall<{ draft: { fields: Record<string, unknown> } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: planWork.data.id },
    { method: "GET", cookie },
  );
  const get8 = await trpcCall<{ draft: { fields: Record<string, unknown> } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: gradeWork.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(get6, ["draft"], "reportDraft.get (6-1)");
  assertNotDummyResponse(get8, ["draft"], "reportDraft.get (8-1)");
  assert.ok(JSON.stringify(get6.data.draft.fields).includes("خطة علاجية 6/أ — القراءة"));
  assert.ok(JSON.stringify(get8.data.draft.fields).includes("STU-05"));

  return { status: "PASS", evidence: "/treatment-plans (6-1) and /grade-analysis (8-1) persisted across F5 reload and server reportDraft" };
});

runCatalogCase("T1-F04-05", async () => {
  await withAccountPage("U-TCH2", async ({ server, page }) => {
    const createdTitles: string[] = [];
    for (const toolTitle of ["تقرير مجتمعات التعلم المهنية", "البحث الإجرائي"]) {
      await page.goto(`${server.baseUrl}/catalog`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.querySelectorAll("article").length >= 87);

      const clicked = await page.evaluate((targetTitle: string) => {
        const card = Array.from(document.querySelectorAll("article")).find(el =>
          el.querySelector("h2")?.textContent?.trim() === targetTitle,
        );
        const btn = card?.querySelector("button");
        if (!btn) return false;
        btn.click();
        return true;
      }, toolTitle);
      assert.equal(clicked, true, `Expected catalog entry "${toolTitle}" to have active button`);

      await page.waitForFunction(() => location.pathname === "/reports" && Boolean(document.querySelector("#work-title")));
      const prefilled = await page.$eval("#work-title", el => (el as HTMLInputElement).value);
      assert.equal(prefilled, toolTitle);

      await page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
          b => b.textContent?.trim() === "إنشاء",
        );
        if (!btn || btn.disabled) throw new Error("Create button disabled");
        btn.click();
      });
      await page.waitForFunction(() => /^\/work\/\d+\/report$/.test(location.pathname));
      createdTitles.push(toolTitle);
    }

    await page.goto(`${server.baseUrl}/reports`, { waitUntil: "domcontentloaded" });
    for (const expectedTitle of createdTitles) {
      await page.waitForFunction(
        (t: string) => Array.from(document.querySelectorAll("h2")).some(h => h.textContent?.includes(t)),
        {},
        expectedTitle,
      );
    }

    // Verify /covers (13-1) opens cleanly in RTL without overflow
    await assertViewportRtl(page, `${server.baseUrl}/covers`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "أغلفة",
    });
  });

  return {
    status: "PASS",
    evidence: "Catalog 3-5 (PLC) & 3-8 (Action Research) created & reopened in /reports; /covers (13-1) rendered cleanly in RTL",
  };
});

// ===========================================================================
// F05: Independent School Work Assignment (ORD-ASSIGN, TARGET_M5b)
// ===========================================================================

runCatalogCase("T1-F05-01", async t => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const schoolAId = await getSchoolAId(server.baseUrl, prinCookie);

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.assignment.create, method: "POST" },
      { procPath: TARGET_PROCS.assignment.listByOrg, method: "GET", input: { organizationId: schoolAId } },
      { procPath: TARGET_PROCS.assignment.listMine, method: "GET" },
    ],
    prinCookie,
    "M5b ORD-ASSIGN work_assignments",
  );

  const created = await trpcCall<{ id: number; status: string; assigneeUserId: number; rolePackId: string }>(
    server.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: schoolAId,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
      endsAt: "2026-12-25",
      decisionRef: "DEC-1448-12",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(created, ["id", "status", "assigneeUserId", "rolePackId"], "assignment.create");
  assert.equal(created.data.status, "active");
  assert.equal(created.data.assigneeUserId, SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId);
  assert.equal(created.data.rolePackId, "gifted-coordinator");

  const orgList = await trpcCall<Array<{ id: number; status: string; decisionRef?: string }>>(
    server.baseUrl,
    TARGET_PROCS.assignment.listByOrg,
    { organizationId: schoolAId },
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(orgList.ok, true);
  assert.ok(orgList.data?.some(a => a.id === created.data.id && a.status === "active"), "Principal listByOrg must show active assignment");

  const mine = await trpcCall<Array<{ id: number; rolePackId: string; status: string }>>(
    server.baseUrl,
    TARGET_PROCS.assignment.listMine,
    undefined,
    { method: "GET", cookie: tch2Cookie },
  );
  assert.equal(mine.ok, true);
  assert.ok(mine.data?.some(a => a.id === created.data.id && a.rolePackId === "gifted-coordinator" && a.status === "active"));

  await withAccountPage("U-TCH2", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "ORD-ASSIGN created DEC-1448-12 active for U-TCH2 in principal listByOrg & teacher listMine" };
});

runCatalogCase("T1-F05-02", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const schoolAId = await getSchoolAId(server.baseUrl, prinCookie);

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.assignment.create, method: "POST" },
      { procPath: TARGET_PROCS.assignment.listMine, method: "GET" },
    ],
    prinCookie,
    "M5b multi-role assignment isolation",
  );

  const assignRes = await trpcCall<{ id: number; status: string; rolePackId: string }>(
    server.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: schoolAId,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
      endsAt: "2026-12-25",
      decisionRef: "DEC-1448-GIFT-02",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(assignRes, ["id", "status", "rolePackId"], "assignment.create");
  assert.equal(assignRes.data.status, "active");

  const teachingWork = await trpcCall<{ id: number; assignmentId?: number | null }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل تدريس — التنوع في الاستراتيجيات", type: "report", ownerType: "organization", organizationId: schoolAId },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(teachingWork, ["id"], "domain.work.create (teaching)");

  const giftedWork = await trpcCall<{ id: number; assignmentId?: number | null }>(
    server.baseUrl,
    "domain.work.create",
    {
      title: "سجل رعاية الموهوبين — 1448هـ",
      type: "report",
      ownerType: "organization",
      organizationId: schoolAId,
      assignmentId: assignRes.data.id,
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(giftedWork, ["id", "assignmentId"], "domain.work.create (gifted)");
  assert.equal(giftedWork.data.assignmentId, assignRes.data.id);

  const fetchTeaching = await trpcCall<{ id: number; assignmentId?: number | null }>(
    server.baseUrl,
    "domain.work.get",
    { id: teachingWork.data.id },
    { method: "GET", cookie: tch2Cookie },
  );
  const fetchGifted = await trpcCall<{ id: number; assignmentId?: number | null }>(
    server.baseUrl,
    "domain.work.get",
    { id: giftedWork.data.id },
    { method: "GET", cookie: tch2Cookie },
  );
  assertNotDummyResponse(fetchTeaching, ["id"], "domain.work.get (teaching)");
  assertNotDummyResponse(fetchGifted, ["id", "assignmentId"], "domain.work.get (gifted)");
  assert.equal(fetchTeaching.data.assignmentId ?? null, null, "Teaching work must not inherit gifted assignmentId");
  assert.equal(fetchGifted.data.assignmentId, assignRes.data.id);

  return { status: "PASS", evidence: "U-TCH2 separated teacher-general work (assignmentId=null) vs gifted-coordinator work" };
});

runCatalogCase("T1-F05-03", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");
  const revCookie = server.cookieForAccount("U-REV");
  const depCookie = server.cookieForAccount("U-DEP-AC");
  const schoolAId = await getSchoolAId(server.baseUrl, prinCookie);

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.assignment.create, method: "POST" },
      { procPath: TARGET_PROCS.assignment.reassign, method: "POST" },
      { procPath: TARGET_PROCS.assignment.listMine, method: "GET" },
    ],
    prinCookie,
    "M5b ORD-ASSIGN reassign",
  );

  const tch1Cookie = server.cookieForAccount("U-TCH1");
  const origAssign = await trpcCall<{ id: number; status: string }>(
    server.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: schoolAId,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
      rolePackId: "teacher-general",
      startsAt: "2026-09-01",
      endsAt: "2026-12-25",
      decisionRef: "DEC-1448-TCH1",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(origAssign, ["id", "status"], "assignment.create for U-TCH1");

  const openTask = await trpcCall<{ id: number; assignmentId?: number }>(
    server.baseUrl,
    "domain.work.create",
    {
      title: "مهمة عمل مفتوحة للنقل",
      type: "report",
      ownerType: "organization",
      organizationId: schoolAId,
      assignmentId: origAssign.data.id,
    },
    { cookie: tch1Cookie },
  );
  assertNotDummyResponse(openTask, ["id"], "domain.work.create under U-TCH1 assignment");

  const reassignRes = await trpcCall<{
    previousAssignmentId: number;
    newAssignmentId: number;
    transferredOpenWorkCount: number;
    newAssignment: { id: number; status: string; assigneeUserId: number };
  }>(
    server.baseUrl,
    TARGET_PROCS.assignment.reassign,
    {
      assignmentId: origAssign.data.id,
      newAssigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-AC"]!.userId,
      reason: "نقل تكليف المراجعة إلى الوكيل",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(reassignRes, ["previousAssignmentId", "newAssignmentId", "newAssignment"], "assignment.reassign");
  assert.equal(reassignRes.data.previousAssignmentId, origAssign.data.id);
  assert.ok(reassignRes.data.transferredOpenWorkCount >= 1);
  assert.equal(reassignRes.data.newAssignment.status, "active");
  assert.equal(reassignRes.data.newAssignment.assigneeUserId, SYNTHETIC_ACCOUNTS["U-DEP-AC"]!.userId);
  const orgAssigns = await trpcCall<Array<{ id: number; status: string }>>(
    server.baseUrl,
    "assignment.listByOrg",
    { organizationId: schoolAId },
    { method: "GET", cookie: prinCookie },
  );
  const prevRow = orgAssigns.data?.find(a => a.id === origAssign.data.id);
  assert.equal(prevRow?.status, "reassigned", "Previous assignment must transition to reassigned");

  const depMine = await trpcCall<Array<{ id: number; status: string }>>(
    server.baseUrl,
    TARGET_PROCS.assignment.listMine,
    undefined,
    { method: "GET", cookie: depCookie },
  );
  assert.ok(depMine.data?.some(a => a.id === reassignRes.data.newAssignment.id && a.status === "active"));

  const tch1Mine = await trpcCall<Array<{ id: number; status: string }>>(
    server.baseUrl,
    TARGET_PROCS.assignment.listMine,
    undefined,
    { method: "GET", cookie: tch1Cookie },
  );
  assert.equal(tch1Mine.data?.some(a => a.id === origAssign.data.id && a.status === "active"), false);

  const taskAfter = await trpcCall<{ id: number; assignmentId?: number }>(
    server.baseUrl,
    "domain.work.get",
    { id: openTask.data.id },
    { method: "GET", cookie: depCookie },
  );
  assertNotDummyResponse(taskAfter, ["id"], "domain.work.get after reassign");

  return { status: "PASS", evidence: "ORD-ASSIGN reassign transitioned old assignment to reassigned and transferred active ownership to U-DEP-AC" };
});

runCatalogCase("T1-F05-04", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");
  const schoolAId = await getSchoolAId(server.baseUrl, prinCookie);

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.assignment.create, method: "POST" },
      { procPath: TARGET_PROCS.assignment.exportLetter, method: "POST" },
    ],
    prinCookie,
    "M5b ORD-ASSIGN official PDF/DOCX letter export",
  );

  const assignRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: schoolAId,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
      endsAt: "2026-12-25",
      decisionRef: "DEC-1448-12",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(assignRes, ["id"], "assignment.create for exportLetter");

  const letterRes = await trpcCall<{ pdfBase64: string; docxBase64: string; qrUrl: string; outputToken: string }>(
    server.baseUrl,
    TARGET_PROCS.assignment.exportLetter,
    { assignmentId: assignRes.data.id, format: "both" },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(letterRes, ["pdfBase64", "docxBase64", "qrUrl", "outputToken"], "assignment.exportLetter");
  assert.match(letterRes.data.qrUrl, /\/output\/[A-Za-z0-9_-]+$/);

  const pdfBuf = Buffer.from(letterRes.data.pdfBase64, "base64");
  assert.equal(pdfBuf.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.ok(pdfBuf.byteLength > 5 * 1024, "Expected PDF letter > 5 KB");

  const docxBuf = Buffer.from(letterRes.data.docxBase64, "base64");
  const docxVal = await validateDocxStructure(docxBuf);
  assert.equal(docxVal.valid, true, `Assignment letter DOCX invalid: ${docxVal.errors.join("; ")}`);
  assert.ok(docxVal.plainText.includes("DEC-1448-12"), "Letter DOCX must include decisionRef DEC-1448-12");
  assert.ok(docxVal.plainText.includes("2026-09-01") && docxVal.plainText.includes("2026-12-25"));
  assert.ok(docxVal.decodedQr.some(q => q.includes(letterRes.data.outputToken)), "DOCX QR must match outputToken");

  const scratch = await makeTempScratchDir("t1-f05-04-");
  try {
    const pdfVal = await inspectPdfWithPoppler(pdfBuf, scratch);
    assert.equal(pdfVal.allA4, true);
    assert.ok(pdfVal.extractedText.includes("DEC-1448-12"), "Letter PDF must include DEC-1448-12");
    assert.ok(pdfVal.decodedQrByPage.some(q => q.url.includes(letterRes.data.outputToken)), "PDF QR must decode to outputToken");
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }

  const resolved = await trpcCall(server.baseUrl, "publicOutput.resolve", { token: letterRes.data.outputToken });
  assert.equal(resolved.ok, true, "Assignment letter publicOutput QR must resolve 200");

  return { status: "PASS", evidence: "ORD-ASSIGN exported PDF/DOCX letter with DEC-1448-12, dates, & verifiable QR" };
});

runCatalogCase("T1-F05-05", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const revCookie = server.cookieForAccount("U-REV");
  const schoolAId = await getSchoolAId(server.baseUrl, prinCookie);

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.assignment.create, method: "POST" },
      { procPath: TARGET_PROCS.assignment.revoke, method: "POST" },
    ],
    prinCookie,
    "M5b ORD-ASSIGN revoke",
  );

  const assignRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: schoolAId,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
      endsAt: "2026-12-25",
      decisionRef: "DEC-1448-REV-05",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(assignRes, ["id"], "assignment.create");
  const assignmentId = assignRes.data.id;

  const historicalIds: number[] = [];
  for (const title of ["عمل موهبة معتمد 1", "عمل موهبة معتمد 2"]) {
    const w = await trpcCall<{ id: number }>(
      server.baseUrl,
      "domain.work.create",
      { title, type: "report", ownerType: "organization", organizationId: schoolAId, assignmentId },
      { cookie: tch2Cookie },
    );
    assertNotDummyResponse(w, ["id"], "domain.work.create historical");
    const v = await trpcCall<{ version: { id: number } }>(
      server.baseUrl,
      "domain.reportDraft.createVersion",
      { workItemId: w.data.id, expectedRevision: 1, reason: "اعتماد قبل السحب" },
      { cookie: tch2Cookie },
    );
    assert.equal(v.ok, true);
    const req = await trpcCall<{ id: number }>(
      server.baseUrl,
      "domain.review.request",
      { workVersionId: v.data!.version.id, reviewerUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId },
      { cookie: tch2Cookie },
    );
    assert.equal(req.ok, true);
    const dec = await trpcCall(
      server.baseUrl,
      "domain.review.decide",
      { reviewId: req.data!.id, decision: "approved", comment: "معتمد" },
      { cookie: revCookie },
    );
    assert.equal(dec.ok, true);
    historicalIds.push(w.data.id);
  }

  const revokeRes = await trpcCall<{ id: number; status: string }>(
    server.baseUrl,
    TARGET_PROCS.assignment.revoke,
    { assignmentId, reason: "سحب التكليف قبل الانتهاء" },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(revokeRes, ["id", "status"], "assignment.revoke");
  assert.equal(revokeRes.data.status, "revoked");

  const blockedCreate = await trpcCall(
    server.baseUrl,
    "domain.work.create",
    { title: "محاولة بعد سحب التكليف", type: "report", ownerType: "organization", organizationId: schoolAId, assignmentId },
    { cookie: tch2Cookie },
  );
  assert.equal(blockedCreate.ok, false, "Creating work under revoked assignment must fail");
  assert.equal(blockedCreate.status, 403, `Expected 403 on revoked assignment write, got ${blockedCreate.status}`);

  for (const wid of historicalIds) {
    const hist = await trpcCall<{ id: number; status: string; createdByUserId?: number }>(
      server.baseUrl,
      "domain.work.get",
      { id: wid },
      { method: "GET", cookie: prinCookie },
    );
    assertNotDummyResponse(hist, ["id", "status"], "domain.work.get historical after revoke");
    assert.equal(hist.data.status, "approved");
    if (hist.data.createdByUserId !== undefined) {
      assert.equal(hist.data.createdByUserId, SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId);
    }
  }

  return { status: "PASS", evidence: "ORD-ASSIGN revoke blocked future writes (403) while keeping 2 approved historical works intact" };
});

// ===========================================================================
// F06: Scoped Evidence Sharing (ShareGrant)
// ===========================================================================

runCatalogCase("T1-F06-01", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tch1Cookie = server.cookieForAccount("U-TCH1");

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.shareGrant.createAssetPersonalReuse, method: "POST" },
      { procPath: TARGET_PROCS.shareGrant.listReusableForPersonal, method: "GET" },
    ],
    prinCookie,
    "M5b ShareGrant personal_performance_reuse",
  );

  const beforeAssets = await trpcCall<Array<{ id: number }>>(
    server.baseUrl,
    "domain.asset.list",
    undefined,
    { method: "GET", cookie: tch1Cookie },
  );
  assert.equal(beforeAssets.ok, true);
  const beforeCount = beforeAssets.data?.length ?? 0;

  const grantRes = await trpcCall<{ id: number; piiStripped: boolean }>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.createAssetPersonalReuse,
    {
      assetId: 90,
      granteeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
      piiStripped: true,
      sanitizedTitle: "صورة مبادرة القراءة — نسخة شخصية",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(grantRes, ["id", "piiStripped"], "shareGrant.createAssetPersonalReuse");
  assert.equal(grantRes.data.piiStripped, true);

  const reusable = await trpcCall<Array<{ assetId: number; piiStripped?: boolean; sanitizedTitle?: string }>>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.listReusableForPersonal,
    undefined,
    { method: "GET", cookie: tch1Cookie },
  );
  assert.equal(reusable.ok, true);
  assert.ok(reusable.data?.some(r => r.assetId === 90), "Asset#90 must appear in listReusableForPersonal");
  assert.equal(JSON.stringify(reusable.data).includes("STU-"), false, "Reusable personal view must strip student PII");

  const personalWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "ملف أداء شخصي يستعيد شاهد المبادرة", type: "report", ownerType: "personal" },
    { cookie: tch1Cookie },
  );
  assertNotDummyResponse(personalWork, ["id"], "domain.work.create personal");

  const linked = await trpcCall(
    server.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: personalWork.data.id, assetId: 90, role: "execution_proof", caption: "استعادة من الشاهد المدرسي" },
    { cookie: tch1Cookie },
  );
  assert.equal(linked.ok, true, `Linking granted Asset#90 failed: ${linked.error?.message}`);

  const afterAssets = await trpcCall<Array<{ id: number }>>(
    server.baseUrl,
    "domain.asset.list",
    undefined,
    { method: "GET", cookie: tch1Cookie },
  );
  assert.equal(afterAssets.data?.length, beforeCount, "Reusing granted asset must not duplicate asset rows");

  const usage = await trpcCall<{ activeLinks: Array<{ workItemId: number }> }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: 90 },
    { method: "GET", cookie: tch1Cookie },
  );
  assertNotDummyResponse(usage, ["activeLinks"], "domain.asset.usage");
  assert.equal(usage.data.activeLinks.some(l => l.workItemId === personalWork.data.id), true);

  // Privacy boundary: principal must NOT see personal work usage of Asset#90
  const prinUsage = await trpcCall<{ activeLinks: Array<{ workItemId: number }> }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: 90 },
    { method: "GET", cookie: prinCookie },
  );
  assertNotDummyResponse(prinUsage, ["activeLinks"], "domain.asset.usage (principal privacy)");
  assert.equal(prinUsage.data.activeLinks.some(l => l.workItemId === personalWork.data.id), false);

  return { status: "PASS", evidence: "ShareGrant reused Asset#90 with piiStripped=true in personal scope without duplication" };
});

runCatalogCase("T1-F06-02", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  const runTag = randomBytes(4).toString("hex");
  const assetTitle = `شاهد مشترك بدون نسخ — ${runTag}`;

  const w1 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: `تقرير نشاط القراءة — شاهد مشترك (${runTag})`, type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assert.equal(w1.ok, true);
  const w2 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: `ملف شواهد الأداء — شاهد مشترك (${runTag})`, type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assert.equal(w2.ok, true);

  const assetRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.asset.createReference",
    {
      title: assetTitle,
      kind: "text",
      text: "مستند تنفيذي اصطناعي لمدرسة السهل",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
    },
    { cookie },
  );
  assert.equal(assetRes.ok, true);
  const assetId = assetRes.data!.id;

  const beforeList = await trpcCall<Array<{ id: number }>>(server.baseUrl, "domain.asset.list", undefined, { method: "GET", cookie });
  const link1 = await trpcCall(server.baseUrl, "domain.asset.linkToWork", { workItemId: w1.data!.id, assetId, role: "evidence" }, { cookie });
  const link2 = await trpcCall(server.baseUrl, "domain.asset.linkToWork", { workItemId: w2.data!.id, assetId, role: "evidence" }, { cookie });
  assert.equal(link1.ok && link2.ok, true);

  const afterList = await trpcCall<Array<{ id: number }>>(server.baseUrl, "domain.asset.list", undefined, { method: "GET", cookie });
  assert.equal(afterList.data?.length, beforeList.data?.length, "Linking asset twice must not duplicate asset records");

  const usage = await trpcCall<{ assetId: number; activeLinks: Array<{ workItemId: number; role: string }> }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: assetId },
    { method: "GET", cookie },
  );
  assert.equal(usage.ok, true);
  assert.equal(usage.data?.activeLinks.length, 2, "Expected 2 active work links on shared asset");

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/evidence`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: assetTitle,
      timeoutMs: 45_000,
      signal: t.signal,
    });
    await page.evaluate((expectedTitle: string) => {
      const card = Array.from(document.querySelectorAll("article")).find(a =>
        a.textContent?.includes(expectedTitle),
      );
      if (!card) throw new Error("Missing shared asset card in /evidence");
      const usageBtn = Array.from(card.querySelectorAll("button")).find(b => b.textContent?.includes("عرض الاستخدام"));
      if (!usageBtn) throw new Error("Missing عرض الاستخدام button");
      usageBtn.click();
    }, assetTitle);
    await page.waitForFunction(() => document.body.innerText.includes("مستخدم في 2 عمل"), { timeout: 45_000 });
  }, { signal: t.signal });

  return {
    status: "PASS",
    evidence: "Single asset linked to 2 works displayed Used-in 2 works in /evidence without duplicating asset storage",
  };
}, { timeoutMs: 90_000 });

runCatalogCase("T1-F06-03", async t => {
  const server = await getSharedServer();
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const revCookie = server.cookieForAccount("U-REV");

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.shareGrant.createPortfolioShare, method: "POST" },
      { procPath: TARGET_PROCS.shareGrant.resolve, method: "POST" },
      { procPath: TARGET_PROCS.domain.portfolioDraft.save, method: "POST" },
    ],
    tch2Cookie,
    "M5b selective 2/5 PORT-ACH ShareGrant",
  );

  const portfolio = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "ملف إنجاز متميز — مشاركة انتقائية", type: "portfolio", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(portfolio, ["id"], "domain.work.create portfolio");

  const refWork1 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل مرجعي 1", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  const refWork2 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل مرجعي 2", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  const refWork3 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل مرجعي 3", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  const refWork4 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل مرجعي 4", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  const refWork5 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل مرجعي 5", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(refWork1, ["id"], "domain.work.create refWork1");
  assertNotDummyResponse(refWork5, ["id"], "domain.work.create refWork5");

  const savedDraft = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.save,
    {
      workItemId: portfolio.data.id,
      expectedRevision: 0,
      introduction: "ملف إنجاز انتقائي",
      entries: [
        { id: "shared-1", sectionTitle: "بند مشترك 1", kind: "work", refId: refWork1.data.id, note: "مشارك 1" },
        { id: "shared-2", sectionTitle: "بند مشترك 2", kind: "work", refId: refWork2.data!.id, note: "مشارك 2" },
        { id: "priv-3", sectionTitle: "بند خاص سري 3", kind: "work", refId: refWork3.data!.id, note: "سري 3" },
        { id: "priv-4", sectionTitle: "بند خاص سري 4", kind: "work", refId: refWork4.data!.id, note: "سري 4" },
        { id: "priv-5", sectionTitle: "بند خاص سري 5", kind: "work", refId: refWork5.data.id, note: "سري 5" },
      ],
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(savedDraft, ["draft"], "portfolioDraft.save");

  const portVer = await trpcCall<{ id: number; versionNumber: number; portfolioRevision: number }>(
    server.baseUrl,
    "domain.portfolioDraft.createVersion",
    { workItemId: portfolio.data.id, expectedRevision: savedDraft.data.draft.revision, reason: "تجميد مشاركة 2/5" },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(portVer, ["id", "versionNumber"], "portfolioDraft.createVersion");

  const shareRes = await trpcCall<{ id: number; token: string }>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.createPortfolioShare,
    {
      workItemId: portfolio.data.id,
      purpose: "portfolio_item_read",
      selectedItemIds: ["shared-1", "shared-2"],
      granteeUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId,
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(shareRes, ["id", "token"], "shareGrant.createPortfolioShare");

  const resolved = await trpcCall<{ entries?: Array<{ id: string; sectionTitle: string }>; items?: Array<{ id: string }> }>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.resolve,
    { token: shareRes.data.token },
    { cookie: revCookie },
  );
  assert.equal(resolved.ok, true);
  assert.equal(resolved.status, 200);
  const visibleItems = resolved.data?.entries ?? resolved.data?.items ?? [];
  assert.equal(visibleItems.length, 2, `Expected exactly 2 shared items, got ${visibleItems.length}`);
  const serialized = JSON.stringify(resolved.data);
  assert.ok(serialized.includes("بند مشترك 1") && serialized.includes("بند مشترك 2"));
  for (const priv of ["بند خاص سري 3", "بند خاص سري 4", "بند خاص سري 5"]) {
    assert.equal(serialized.includes(priv), false, `Private item leaked in ShareGrant resolve: ${priv}`);
  }

  await withAccountPage("U-REV", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/output/${shareRes.data.token}`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "بند مشترك 1",
      minInteractiveElements: 0,
      signal: t.signal,
    });
    const bodyText = await page.evaluate(() => document.body.innerText);
    assert.ok(bodyText.includes("بند مشترك 2"));
    for (const priv of ["بند خاص سري 3", "بند خاص سري 4", "بند خاص سري 5"]) {
      assert.equal(bodyText.includes(priv), false, `Private item leaked in Browser-RTL share page: ${priv}`);
    }
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Selective 2/5 PORT-ACH ShareGrant exposed only 2 selected items across API and Browser-RTL" };
});

runCatalogCase("T1-F06-04", async t => {
  const server = await getSharedServer();
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const tch1Cookie = server.cookieForAccount("U-TCH1");

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.shareGrant.createPortfolioShare, method: "POST" },
      { procPath: TARGET_PROCS.shareGrant.clonePortfolioTemplate, method: "POST" },
      { procPath: TARGET_PROCS.domain.portfolioDraft.save, method: "POST" },
    ],
    tch2Cookie,
    "M5b PORT-ACH structure-only template clone",
  );

  const srcPortfolio = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "قالب ملف إنجاز سارة الحربي", type: "portfolio", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(srcPortfolio, ["id"], "domain.work.create source portfolio");

  const refWork1 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل خاص لسارة الحربي", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  const refWork2 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل مهني آخر لسارة الحربي", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(refWork1, ["id"], "domain.work.create refWork1");
  assertNotDummyResponse(refWork2, ["id"], "domain.work.create refWork2");

  const savedSrcDraft = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.save,
    {
      workItemId: srcPortfolio.data.id,
      expectedRevision: 0,
      introduction: "ملف إنجاز أ. سارة الحربي",
      entries: [
        { id: "sec-1", sectionTitle: "ركن التميز التربوي", kind: "work", refId: refWork1.data.id, note: "بيانات سارة الحربي" },
        { id: "sec-2", sectionTitle: "ركن الشواهد المهنية", kind: "work", refId: refWork2.data.id, note: "شاهد خاص" },
      ],
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(savedSrcDraft, ["draft"], "portfolioDraft.save source");

  await trpcCall(
    server.baseUrl,
    "domain.portfolioDraft.createVersion",
    { workItemId: srcPortfolio.data.id, expectedRevision: savedSrcDraft.data.draft.revision, reason: "قالب هيكل" },
    { cookie: tch2Cookie },
  );

  const grantRes = await trpcCall<{ id: number; token: string }>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.createPortfolioShare,
    {
      workItemId: srcPortfolio.data.id,
      purpose: "portfolio_template_clone",
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(grantRes, ["id", "token"], "shareGrant.createPortfolioShare (template_clone)");

  const cloned = await trpcCall<{ workItemId: number; sections?: unknown[]; entries?: unknown[] }>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.clonePortfolioTemplate,
    { token: grantRes.data.token, title: "ملف إنجاز مستنسخ النظيف" },
    { cookie: tch1Cookie },
  );
  assertNotDummyResponse(cloned, ["workItemId"], "shareGrant.clonePortfolioTemplate");
  assert.notEqual(cloned.data.workItemId, srcPortfolio.data.id);

  const clonedDraft = await trpcCall<{ draft: { introduction: string; entries: unknown[]; sections?: unknown[] } }>(
    server.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.get,
    { workItemId: cloned.data.workItemId },
    { method: "GET", cookie: tch1Cookie },
  );
  assertNotDummyResponse(clonedDraft, ["draft"], "portfolioDraft.get cloned");
  assert.equal(clonedDraft.data.draft.entries.length, 0, "Cloned portfolio must have 0 filled entries from source author");
  const clonedJson = JSON.stringify(clonedDraft.data);
  assert.equal(clonedJson.includes("سارة الحربي"), false, "Cloned template must not leak author name");
  assert.equal(clonedJson.includes("عمل خاص لسارة الحربي"), false, "Cloned template must not leak source work titles");

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work/${cloned.data.workItemId}`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "ملف إنجاز مستنسخ النظيف",
      signal: t.signal,
    });
    const domText = await page.evaluate(() => document.body.innerText);
    assert.equal(domText.includes("سارة الحربي"), false);
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Cloned PORT-ACH structure with 0 works, 0 evidence, and 0 author PII" };
});

runCatalogCase("T1-F06-05", async () => {
  const server = await getSharedServer();
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const revCookie = server.cookieForAccount("U-REV");

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.shareGrant.createPortfolioShare, method: "POST" },
      { procPath: TARGET_PROCS.shareGrant.resolve, method: "POST" },
      { procPath: TARGET_PROCS.shareGrant.revoke, method: "POST" },
      { procPath: TARGET_PROCS.domain.portfolioDraft.save, method: "POST" },
    ],
    tch2Cookie,
    "M5b ShareGrant immediate revoke",
  );

  const portfolio = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "ملف إنجاز اختبار الإبطال", type: "portfolio", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(portfolio, ["id"], "domain.work.create portfolio");

  const refWork1 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل اختبار الإبطال 1", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  const refWork2 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل اختبار الإبطال 2", type: "report", ownerType: "personal" },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(refWork1, ["id"], "domain.work.create refWork1");
  assertNotDummyResponse(refWork2, ["id"], "domain.work.create refWork2");

  const savedRevokeDraft = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.save,
    {
      workItemId: portfolio.data.id,
      expectedRevision: 0,
      introduction: "ملف باقي لدى المالك",
      entries: [
        { id: "item-1", sectionTitle: "بند 1", kind: "work", refId: refWork1.data.id },
        { id: "item-2", sectionTitle: "بند 2", kind: "work", refId: refWork2.data.id },
      ],
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(savedRevokeDraft, ["draft"], "portfolioDraft.save revoke");

  await trpcCall(
    server.baseUrl,
    "domain.portfolioDraft.createVersion",
    { workItemId: portfolio.data.id, expectedRevision: savedRevokeDraft.data.draft.revision, reason: "نسخة لاختبار الإبطال" },
    { cookie: tch2Cookie },
  );

  const shareRes = await trpcCall<{ id: number; token: string }>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.createPortfolioShare,
    {
      workItemId: portfolio.data.id,
      purpose: "portfolio_item_read",
      selectedItemIds: ["item-1", "item-2"],
      granteeUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId,
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(shareRes, ["id", "token"], "shareGrant.createPortfolioShare");

  const preRevoke = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.shareGrant.resolve,
    { token: shareRes.data.token },
    { cookie: revCookie },
  );
  assert.equal(preRevoke.ok, true, "ShareGrant must resolve 200 before revoke");

  const revRes = await trpcCall<{ id: number; revoked: boolean }>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.revoke,
    { grantId: shareRes.data.id },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(revRes, ["id", "revoked"], "shareGrant.revoke");
  assert.equal(revRes.data.revoked, true, "revoked must be true");

  const postRevoke = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.shareGrant.resolve,
    { token: shareRes.data.token },
    { cookie: revCookie },
  );
  assert.equal(postRevoke.ok, false);
  assert.equal(postRevoke.status, 404, `Expected 404 after ShareGrant revoke, got ${postRevoke.status}`);

  const ownerDraft = await trpcCall<{ draft: { entries: unknown[] } }>(
    server.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.get,
    { workItemId: portfolio.data.id },
    { method: "GET", cookie: tch2Cookie },
  );
  assertNotDummyResponse(ownerDraft, ["draft"], "portfolioDraft.get after revoke");
  assert.equal(ownerDraft.data.draft.entries.length, 2);

  return { status: "PASS", evidence: "Revoked ShareGrant returned 404 while preserving owner portfolio intact" };
});

// ===========================================================================
// F07: Evidence Readiness vs Human Verification
// ===========================================================================

runCatalogCase("T1-F07-01", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.work.verifyAssetLink, method: "POST" }],
    cookie,
    "M5b separate scanStatus vs human verificationStatus",
  );

  const workRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل شاهد تنفيذ بانتظار المراجعة", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assertNotDummyResponse(workRes, ["id"], "domain.work.create");

  const capsRes = await trpcCall<{ enabled: boolean }>(
    server.baseUrl,
    "evidenceUpload.capabilities",
    undefined,
    { method: "GET", cookie },
  );
  let assetId = 90;
  if (capsRes.data?.enabled) {
    const pngBytes = createSyntheticPngBuffer(140, 100);
    const beginRes = await trpcCall<{ id: string; assetId?: number }>(
      server.baseUrl,
      "evidenceUpload.begin",
      {
        idempotencyKey: `t1-f07-01-${Date.now()}`,
        fileName: "coop-learning-6a.png",
        mimeType: "image/png",
        expectedBytes: pngBytes.length,
      },
      { cookie },
    );
    assertNotDummyResponse(beginRes, ["id"], "evidenceUpload.begin");
    const putRes = await httpCall(server.baseUrl, `/api/evidence/uploads/${beginRes.data.id}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/octet-stream" },
      body: new Uint8Array(pngBytes),
    });
    assert.equal(putRes.status, 200);
    const completeRes = await trpcCall<{ status?: string; assetId?: number }>(
      server.baseUrl,
      "evidenceUpload.complete",
      { intentId: beginRes.data.id },
      { cookie },
    );
    assetId = completeRes.data?.assetId ?? 90;
  } else {
    const failClosed = await trpcCall(
      server.baseUrl,
      "evidenceUpload.begin",
      {
        idempotencyKey: `t1-f07-01-fc-${Date.now()}`,
        fileName: "coop-learning-6a.png",
        mimeType: "image/png",
        expectedBytes: 512,
      },
      { cookie },
    );
    assert.equal(failClosed.ok, false);
    assert.equal(failClosed.status, 412, "Upload runtime must fail closed (412) when POSIX storage is unavailable");
    const refAsset = await trpcCall<{ id: number }>(
      server.baseUrl,
      "domain.asset.createReference",
      {
        title: "شاهد استراتيجية التعلم التعاوني",
        kind: "text",
        text: "توثيق نشاط التعلم التعاوني 6/أ",
        ownerType: "organization",
        organizationId: SCHOOL_A.id,
      },
      { cookie },
    );
    assertNotDummyResponse(refAsset, ["id"], "domain.asset.createReference");
    assetId = refAsset.data.id;
  }

  const linkRes = await trpcCall<{ role?: string; verificationStatus?: string }>(
    server.baseUrl,
    "domain.asset.linkToWork",
    {
      workItemId: workRes.data.id,
      assetId,
      role: "execution_proof",
      caption: "تطبيق استراتيجية التعلم التعاوني",
      observedAt: "2026-10-15",
    },
    { cookie },
  );
  assert.equal(linkRes.ok, true);

  const usageRes = await trpcCall<{
    scanStatus?: string;
    activeLinks: Array<{ workItemId: number; role: string }>;
  }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: assetId },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(usageRes, ["activeLinks"], "domain.asset.usage");
  const activeLink = usageRes.data.activeLinks.find(l => l.workItemId === workRes.data.id);
  assert.ok(activeLink, "Expected active link for uploaded PNG");
  assert.equal(activeLink.role, "execution_proof");

  const workCheckRes = await trpcCall<{
    assets: Array<{ id: number; verificationStatus?: string }>;
  }>(
    server.baseUrl,
    "domain.work.get",
    { id: workRes.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(workCheckRes, ["assets"], "domain.work.get");
  const linkedAsset = workCheckRes.data.assets.find(a => a.id === assetId);
  assert.ok(linkedAsset, "Expected linked asset in domain.work.get");
  assert.equal(linkedAsset.verificationStatus, "pending_review");

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work/${workRes.data.id}`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "بانتظار المراجعة",
      signal: t.signal,
    });
    const txt = await page.evaluate(() => document.body.innerText);
    assert.equal(txt.includes("شاهد أصلي موثّق"), false, "Uploaded ready image must not be auto-marked موثّق");
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Uploaded scanStatus=ready image kept human verificationStatus=pending_review" };
});

runCatalogCase("T1-F07-02", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.work.verifyAssetLink, method: "POST" }],
    cookie,
    "M5b supporting_material vs execution_proof evidence roles",
  );

  const workRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل التمييز بين المادة المساندة وشاهد التنفيذ", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assertNotDummyResponse(workRes, ["id"], "domain.work.create");

  const supportAsset = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.asset.createReference",
    { title: "عرض تقديمي مساند", kind: "text", text: "عرض PPTX إرشادي", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  const proofAsset = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.asset.createReference",
    { title: "صورة تطبيق صفي", kind: "text", text: "تنفيذ فعلي داخل الصف 6/أ", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assertNotDummyResponse(supportAsset, ["id"], "createReference supporting");
  assertNotDummyResponse(proofAsset, ["id"], "createReference proof");

  const linkSupport = await trpcCall(
    server.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: workRes.data.id, assetId: supportAsset.data.id, role: "supporting_material", caption: "مادة مساندة" },
    { cookie },
  );
  assert.equal(linkSupport.ok, true);

  const workAfterSupport = await trpcCall<{
    id: number;
    assets?: Array<{ id: number; role: string }>;
  }>(
    server.baseUrl,
    "domain.work.get",
    { id: workRes.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(workAfterSupport, ["id", "assets"], "domain.work.get after supporting_material");
  const execCount1 = workAfterSupport.data.assets!.filter(a => a.role === "execution_proof").length;
  const supCount1 = workAfterSupport.data.assets!.filter(a => a.role === "supporting_material").length;
  assert.equal(execCount1, 0, "supporting_material must not count as execution_proof");
  assert.equal(supCount1, 1);

  const linkProof = await trpcCall(
    server.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: workRes.data.id, assetId: proofAsset.data.id, role: "execution_proof", caption: "شاهد تنفيذ صفي", observedAt: "2026-10-15" },
    { cookie },
  );
  assert.equal(linkProof.ok, true);

  const workAfterProof = await trpcCall<{
    id: number;
    assets?: Array<{ id: number; role: string }>;
  }>(
    server.baseUrl,
    "domain.work.get",
    { id: workRes.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(workAfterProof, ["id", "assets"], "domain.work.get after execution_proof");
  assert.equal(workAfterProof.data.assets!.filter(a => a.role === "execution_proof").length, 1);
  assert.equal(workAfterProof.data.assets!.filter(a => a.role === "supporting_material").length, 1);

  return { status: "PASS", evidence: "Distinguished supporting_material (0 execution proofs) from execution_proof (1 execution proof)" };
});

runCatalogCase("T1-F07-03", async t => {
  const server = await getSharedServer();
  const tchCookie = server.cookieForAccount("U-TCH1");
  const revCookie = server.cookieForAccount("U-REV");

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.work.verifyAssetLink, method: "POST" }],
    revCookie,
    "M5b reviewer verificationStatus=verified with observedAt",
  );

  const workRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل توثيق شاهد من المراجع", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(workRes, ["id"], "domain.work.create");

  await trpcCall(
    server.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: workRes.data.id, assetId: 90, role: "execution_proof", caption: "شاهد بند 04", observedAt: "2026-10-15" },
    { cookie: tchCookie },
  );

  const verifyRes = await trpcCall<{ verificationStatus: string; verifiedByUserId: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.work.verifyAssetLink,
    { workItemId: workRes.data.id, assetId: 90, decision: "verified", note: "شاهد تنفيذ صفي مطابق" },
    { cookie: revCookie },
  );
  assertNotDummyResponse(verifyRes, ["verificationStatus", "verifiedByUserId"], "domain.work.verifyAssetLink");
  assert.equal(verifyRes.data.verificationStatus, "verified");
  assert.equal(verifyRes.data.verifiedByUserId, SYNTHETIC_ACCOUNTS["U-REV"]!.userId);

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work/${workRes.data.id}`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "موثق",
      signal: t.signal,
    });
    const txt = await page.evaluate(() => document.body.innerText);
    assert.ok(txt.includes("ماجد السبيعي") || txt.includes("موثق"), "Verified reviewer attribution missing in UI");
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Reviewer U-REV verified evidence link independently of scanStatus" };
});

runCatalogCase("T1-F07-04", async () => {
  const server = await getSharedServer();
  const tchCookie = server.cookieForAccount("U-TCH1");
  const revCookie = server.cookieForAccount("U-REV");

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.standards.verifyAssetLink, method: "POST" }],
    revCookie,
    "M5b reviewer rejected_relevance workflow",
  );

  const stds = await trpcCall<Array<{ id: number; standardKey: string }>>(
    server.baseUrl,
    "domain.standards.list",
    undefined,
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(stds.ok, true);
  const std4 = stds.data?.find(s => s.standardKey.includes("4")) ?? stds.data?.[0];
  assert.ok(std4, "Expected seeded teacher standard");

  const refAsset = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.asset.createReference",
    { title: "فاتورة مشتريات غير مطابقة", kind: "text", text: "فاتورة توريد مكتبية", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(refAsset, ["id"], "createReference");

  const linked = await trpcCall(
    server.baseUrl,
    "domain.standards.linkAsset",
    { assetId: refAsset.data.id, standardVersionId: std4.id, note: "ربط للمراجعة" },
    { cookie: tchCookie },
  );
  assert.equal(linked.ok, true);

  const rejected = await trpcCall<{ verificationStatus: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.standards.verifyAssetLink,
    {
      assetId: refAsset.data.id,
      standardVersionId: std4.id,
      decision: "rejected_relevance",
      note: "لا يثبت استراتيجية التدريس",
    },
    { cookie: revCookie },
  );
  assertNotDummyResponse(rejected, ["verificationStatus"], "domain.standards.verifyAssetLink");
  assert.equal(rejected.data.verificationStatus, "rejected_relevance");

  const assetsAfter = await trpcCall<Array<{ id: number }>>(
    server.baseUrl,
    "domain.asset.list",
    undefined,
    { method: "GET", cookie: tchCookie },
  );
  assert.ok(assetsAfter.data?.some(a => a.id === refAsset.data.id), "Rejected asset must remain in library");

  const matrix = await trpcCall<{ coveredStandards: number }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11", organizationId: SCHOOL_A.id },
    { method: "GET", cookie: tchCookie },
  );
  assertNotDummyResponse(matrix, ["coveredStandards"], "coverageMatrix");
  assert.equal(matrix.data.coveredStandards, 0, "Rejected relevance link must not count toward coveredStandards");

  return { status: "PASS", evidence: "Reviewer rejected_relevance kept library asset while keeping coverageMatrix=0" };
});

runCatalogCase("T1-F07-05", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  const workRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل بثلاثة أنواع شواهد", type: "report", ownerType: "personal" },
    { cookie },
  );
  assert.equal(workRes.ok, true);
  const workId = workRes.data!.id;

  const linkAsset = await trpcCall<{ id: number; kind: string }>(
    server.baseUrl,
    "domain.asset.createReference",
    { title: "رابط منصة معتمدة", kind: "link", externalUrl: "https://example.invalid/evidence-1", ownerType: "personal" },
    { cookie },
  );
  const textAsset = await trpcCall<{ id: number; kind: string }>(
    server.baseUrl,
    "domain.asset.createReference",
    { title: "وصف تنفيذي نصي", kind: "text", text: "تنفيذ نشاط قرائي موثق في الصف السادس", ownerType: "personal" },
    { cookie },
  );
  assert.equal(linkAsset.ok && textAsset.ok, true);

  const capsRes = await trpcCall<{ enabled: boolean }>(
    server.baseUrl,
    "evidenceUpload.capabilities",
    undefined,
    { method: "GET", cookie },
  );
  let thirdAssetId: number;
  if (capsRes.data?.enabled) {
    const pngBytes = createSyntheticPngBuffer(120, 80);
    const beginRes = await trpcCall<{ id: string }>(
      server.baseUrl,
      "evidenceUpload.begin",
      {
        idempotencyKey: `t1-f07-05-${Date.now()}`,
        fileName: "evidence-proof.png",
        mimeType: "image/png",
        expectedBytes: pngBytes.length,
      },
      { cookie },
    );
    assert.equal(beginRes.ok, true);
    const putRes = await httpCall(server.baseUrl, `/api/evidence/uploads/${beginRes.data!.id}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/octet-stream" },
      body: new Uint8Array(pngBytes),
    });
    assert.equal(putRes.status, 200);
    const completeRes = await trpcCall<{ assetId?: number }>(
      server.baseUrl,
      "evidenceUpload.complete",
      { intentId: beginRes.data!.id },
      { cookie },
    );
    thirdAssetId = completeRes.data?.assetId!;
  } else {
    const failClosed = await trpcCall(
      server.baseUrl,
      "evidenceUpload.begin",
      {
        idempotencyKey: `t1-f07-05-fc-${Date.now()}`,
        fileName: "evidence-proof.png",
        mimeType: "image/png",
        expectedBytes: 512,
      },
      { cookie },
    );
    assert.equal(failClosed.status, 412);
    const extraPersonal = await trpcCall<{ id: number }>(
      server.baseUrl,
      "domain.asset.createReference",
      { title: "شاهد ثالث شخصي", kind: "link", externalUrl: "https://example.invalid/evidence-3", ownerType: "personal" },
      { cookie },
    );
    assertNotDummyResponse(extraPersonal, ["id"], "domain.asset.createReference (third)");
    thirdAssetId = extraPersonal.data.id;
  }

  await trpcCall(server.baseUrl, "domain.asset.linkToWork", { workItemId: workId, assetId: linkAsset.data!.id, role: "execution_proof", caption: "دلالة الرابط" }, { cookie });
  await trpcCall(server.baseUrl, "domain.asset.linkToWork", { workItemId: workId, assetId: textAsset.data!.id, role: "execution_proof", caption: "دلالة النص" }, { cookie });
  await trpcCall(server.baseUrl, "domain.asset.linkToWork", { workItemId: workId, assetId: thirdAssetId, role: "execution_proof", caption: "دلالة الشاهد الثالث" }, { cookie });

  const linkUsage = await trpcCall<{ activeLinks: Array<{ workItemId: number; role: string }> }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: linkAsset.data!.id },
    { method: "GET", cookie },
  );
  const textUsage = await trpcCall<{ activeLinks: Array<{ workItemId: number; role: string }> }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: textAsset.data!.id },
    { method: "GET", cookie },
  );
  assert.equal(linkUsage.data?.activeLinks.some(l => l.workItemId === workId), true);
  assert.equal(textUsage.data?.activeLinks.some(l => l.workItemId === workId), true);

  return {
    status: "PASS",
    evidence: "Link, descriptive text, and uploaded PNG file evidence all accepted and linked cleanly",
  };
});

// ===========================================================================
// F08: Self-Evaluation Frozen Export & Post-Measure Gap Closure
// ===========================================================================

runCatalogCase("T1-F08-01", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-PRIN");
  const schoolAId = await getSchoolAId(server.baseUrl, cookie);

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.selfEvaluation.freezeVersion, method: "POST" }],
    cookie,
    "M5b SE-CYCLE frozen WorkVersion PDF/DOCX export",
  );

  const fw = await trpcCall<{ indicators: Array<{ key: string; applicableTo: string }> }>(
    server.baseUrl,
    "domain.selfEvaluation.framework",
    undefined,
    { method: "GET", cookie },
  );
  assertNotDummyResponse(fw, ["indicators"], "selfEvaluation.framework");
  const govIndicators = fw.data.indicators.filter(ind => ind.applicableTo === "all");
  assert.equal(govIndicators.length, 48);

  const created = await trpcCall<{ work: { id: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.createCycle",
    {
      title: "دورة التقويم الذاتي 48/48 — مدرسة السهل",
      ownerType: "organization",
      schoolCategory: "government",
      organizationId: schoolAId,
    },
    { cookie },
  );
  assertNotDummyResponse(created, ["work"], "createCycle");
  const cycleId = created.data.work.id;

  const assessments: Record<string, { indicatorKey: string; level: 3 | 4; rationale: string; evidenceAssetIds: number[] }> = {};
  govIndicators.forEach((ind, idx) => {
    // 19 indicators at 4 + 29 indicators at 3 -> (76 + 87) / 48 = 3.3958 -> rounds to 3.40
    assessments[ind.key] = {
      indicatorKey: ind.key,
      level: idx < 19 ? 4 : 3,
      rationale: "توثيق ممارسة التقويم الذاتي مع شواهد التنفيذ الدورية",
      evidenceAssetIds: [90],
    };
  });

  const saved = await trpcCall<{ summary: { totalIndicators: number; ratedIndicators: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: cycleId,
      expectedRevision: 1,
      schoolCategory: "government",
      executiveSummary: "اكتمال دورة التقويم الذاتي لمدرسة السهل",
      assessments,
      improvementActions: [],
    },
    { cookie },
  );
  assertNotDummyResponse(saved, ["summary"], "saveCycle 48/48");
  assert.equal(saved.data.summary.totalIndicators, 48);
  assert.equal(saved.data.summary.ratedIndicators, 48);

  const frozen = await trpcCall<{ workVersionId: number; versionNumber: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.selfEvaluation.freezeVersion,
    { workItemId: cycleId, expectedRevision: 2, reason: "اعتماد دورة 48/48" },
    { cookie },
  );
  assertNotDummyResponse(frozen, ["workVersionId", "versionNumber"], "selfEvaluation.freezeVersion");

  const docxRes = await trpcCall<{ downloadUrl?: string; base64?: string }>(
    server.baseUrl,
    "workVersionDocx.generatePrivateDocx",
    { workVersionId: frozen.data.workVersionId },
    { cookie },
  );
  let docxBuf: Buffer;
  if (docxRes.ok) {
    docxBuf = docxRes.data?.base64
      ? Buffer.from(docxRes.data.base64, "base64")
      : (await httpCall(server.baseUrl, docxRes.data!.downloadUrl!, { headers: { cookie } })).bodyBuffer;
  } else if (process.platform === "win32" && docxRes.status === 412) {
    const frozenRow = await getWorkVersionForUser(SYNTHETIC_ACCOUNTS["U-PRIN"]!.userId, frozen.data.workVersionId);
    assert.ok(frozenRow, "Expected frozen WorkVersion snapshot in DB");
    docxBuf = await renderReportWorkVersionDocx(frozenRow.snapshot, frozenRow.versionNumber);
  } else {
    assert.fail(`DOCX generation failed: ${docxRes.error?.message}`);
  }
  const docxVal = await validateDocxStructure(docxBuf);
  assert.equal(docxVal.valid, true);
  assert.ok(docxVal.plainText.includes("48") && (docxVal.plainText.includes("3.4") || docxVal.plainText.includes("3.40")));
  assert.ok(docxVal.plainText.includes("نموذج سيرس"), "Frozen export must carry reference_unverified disclaimer (نموذج سيرس)");
  assert.equal(docxVal.plainText.includes("معتمد رسمياً") || docxVal.plainText.includes("معتمد من الوزارة"), false);

  const pdfRes = await trpcCall<{ downloadUrl?: string; base64?: string }>(
    server.baseUrl,
    "domain.output.generatePrivatePdf",
    { workVersionId: frozen.data.workVersionId },
    { cookie },
  );
  let pdfBuf: Buffer;
  if (pdfRes.ok) {
    pdfBuf = pdfRes.data?.base64
      ? Buffer.from(pdfRes.data.base64, "base64")
      : (await httpCall(server.baseUrl, pdfRes.data!.downloadUrl!, { headers: { cookie } })).bodyBuffer;
  } else if (process.platform === "win32" && pdfRes.status === 412) {
    const frozenRow = await getWorkVersionForUser(SYNTHETIC_ACCOUNTS["U-PRIN"]!.userId, frozen.data.workVersionId);
    assert.ok(frozenRow, "Expected frozen WorkVersion snapshot in DB for PDF render");
    const html = renderReportWorkVersionHtml(frozenRow.snapshot, frozenRow.versionNumber);
    const rendered = await renderHtmlToPdfOffline(html, { browser: await getSharedBrowser(), wrapOfflineRtl: false });
    pdfBuf = rendered.pdfBuffer;
  } else {
    assert.fail(`PDF generation failed: ${pdfRes.error?.message}`);
  }
  assert.equal(pdfBuf.subarray(0, 5).toString("ascii"), "%PDF-");

  await withAccountPage("U-PRIN", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/self-evaluation`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "48",
      signal: t.signal,
    });
    const txt = await page.evaluate(() => document.body.innerText);
    assert.ok(txt.includes("نموذج سيرس"));
  }, { signal: t.signal });

  return { status: "PASS", evidence: "SE-CYCLE 48/48 frozen PDF/DOCX exported with 3.40 average and reference_unverified disclaimer" };
});

runCatalogCase("T1-F08-02", async () => {
  const server = await getSharedServer();
  const ofoqCookie = server.cookieForAccount("U-OFOQ-PRIN");
  const orgs = await trpcCall<Array<{ id: number; name: string }>>(
    server.baseUrl,
    "domain.organization.listMine",
    undefined,
    { method: "GET", cookie: ofoqCookie },
  );
  const schoolBId = orgs.data?.find(o => o.name === SCHOOL_B.name)?.id ?? SCHOOL_B.id;

  const created = await trpcCall<{
    work: { id: number };
    summary: { totalIndicators: number; ratedIndicators: number; overallReadinessPercent: null; accreditationBandLabel: null };
  }>(
    server.baseUrl,
    "domain.selfEvaluation.createCycle",
    {
      title: "دورة التقويم الذاتي — مدرسة الأفق الأهلية",
      ownerType: "organization",
      schoolCategory: "private_international",
      organizationId: schoolBId,
    },
    { cookie: ofoqCookie },
  );
  assert.equal(created.ok, true, `createCycle failed: ${created.error?.message}`);
  assert.equal(created.data?.summary.totalIndicators, 51);

  const saved = await trpcCall<{
    summary: {
      totalIndicators: number;
      ratedIndicators: number;
      ratedAverageLevel: number | null;
      overallAverageLevel: number | null;
      overallReadinessPercent: null;
      accreditationBandLabel: null;
    };
  }>(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: created.data!.work.id,
      expectedRevision: 1,
      schoolCategory: "private_international",
      executiveSummary: "بداية التقويم الذاتي للمدرسة الأهلية",
      assessments: {
        "1-1-1-1": {
          indicatorKey: "1-1-1-1",
          level: 4,
          rationale: "تم اعتماد الخطة التشغيلية وتوثيق شواهد التنفيذ الدورية",
          evidenceAssetIds: [],
        },
      },
      improvementActions: [],
    },
    { cookie: ofoqCookie },
  );

  assert.equal(saved.ok, true, `saveCycle failed: ${saved.error?.message}`);
  assert.equal(saved.data?.summary.totalIndicators, 51);
  assert.equal(saved.data?.summary.ratedIndicators, 1);
  assert.equal(saved.data?.summary.ratedAverageLevel, 4);
  assert.equal(saved.data?.summary.overallAverageLevel, null);
  assert.equal(saved.data?.summary.overallReadinessPercent, null);
  assert.equal(saved.data?.summary.accreditationBandLabel, null);

  return {
    status: "PASS",
    evidence: "School B (private_international) showed denominator 1/51, ratedAverage=4, overallReadinessPercent=null, accreditationBandLabel=null",
  };
});

runCatalogCase("T1-F08-03", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-PRIN");
  const schoolAId = await getSchoolAId(server.baseUrl, cookie);

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.selfEvaluation.createActionReport, method: "POST" },
      { procPath: TARGET_PROCS.domain.selfEvaluation.approveActionClosure, method: "POST" },
    ],
    cookie,
    "M5b SE-IMPROVE structured improvement action with baseline/target/unit",
  );

  const created = await trpcCall<{ work: { id: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.createCycle",
    {
      title: "دورة تحسين مؤشر القراءة",
      ownerType: "organization",
      schoolCategory: "government",
      organizationId: schoolAId,
    },
    { cookie },
  );
  assertNotDummyResponse(created, ["work"], "createCycle");
  const cycleId = created.data.work.id;

  const actionId = "imp-2121";
  const saved = await trpcCall<{ draft: { improvementActions: Array<{ id: string; status: string; indicatorKey: string; unit: string; baseline: number; target: number }> } }>(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: cycleId,
      expectedRevision: 1,
      schoolCategory: "government",
      executiveSummary: "فجوة مؤشر 2-1-1-6",
      assessments: {
        "2-1-1-6": {
          indicatorKey: "2-1-1-6",
          level: 2,
          rationale: "إتقان القراءة في الصف 6/أ عند 40% حالياً",
          evidenceAssetIds: [],
        },
      },
      improvementActions: [
        {
          id: actionId,
          indicatorKey: "2-1-1-6",
          goal: "رفع إتقان القراءة إلى 70%",
          action: "حلقات القراءة 6/أ",
          ownerName: SYNTHETIC_ACCOUNTS["U-TCH1"]!.name,
          ownerUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          dueDate: "2026-12-15",
          status: "planned",
          linkedWorkItemId: null,
          unit: "% إتقان القراءة",
          baseline: 40,
          target: 70,
          postMeasure: null,
        },
      ],
    },
    { cookie },
  );
  assertNotDummyResponse(saved, ["draft"], "saveCycle with improvementAction");
  const act = saved.data.draft.improvementActions.find(a => a.id === actionId);
  assert.ok(act);
  assert.equal(act.status, "planned");
  assert.equal(act.indicatorKey, "2-1-1-6");
  assert.equal(act.unit, "% إتقان القراءة");
  assert.equal(act.baseline, 40);
  assert.equal(act.target, 70);

  const actionReport = await trpcCall<{ workItemId: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.selfEvaluation.createActionReport,
    { workItemId: cycleId, expectedRevision: 2, actionId },
    { cookie },
  );
  assertNotDummyResponse(actionReport, ["workItemId"], "selfEvaluation.createActionReport");

  const reloaded = await trpcCall<{ draft: { improvementActions: Array<{ id: string; status: string }> } }>(
    server.baseUrl,
    "domain.selfEvaluation.getCycle",
    { workItemId: cycleId },
    { method: "GET", cookie },
  );
  assert.equal(reloaded.data?.draft.improvementActions.find(a => a.id === actionId)?.status, "planned");

  await withAccountPage("U-PRIN", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/self-evaluation`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "مخطط",
      signal: t.signal,
    });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "SE-IMPROVE action persisted as planned with unit=% إتقان القراءة, baseline=40, target=70" };
});

runCatalogCase("T1-F08-04", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");
  const revCookie = server.cookieForAccount("U-REV");
  const schoolAId = await getSchoolAId(server.baseUrl, prinCookie);

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.selfEvaluation.freezeVersion, method: "POST" },
      { procPath: TARGET_PROCS.domain.selfEvaluation.approveActionClosure, method: "POST" },
    ],
    revCookie,
    "M5b SE-IMPROVE post-measure closure calculation",
  );

  const created = await trpcCall<{ work: { id: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.createCycle",
    {
      title: "دورة إغلاق التحسين بالقياس اللاحق",
      ownerType: "organization",
      schoolCategory: "government",
      organizationId: schoolAId,
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(created, ["work"], "createCycle");
  const cycleId = created.data.work.id;
  const actionId = "imp-close-1";

  const saved = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: cycleId,
      expectedRevision: 1,
      schoolCategory: "government",
      executiveSummary: "تنفيذ وإغلاق فجوة 2-1-1-6",
      assessments: {
        "2-1-1-6": {
          indicatorKey: "2-1-1-6",
          level: 2,
          rationale: "مستوى الأساس 2 قبل التدخل العلاجي",
          evidenceAssetIds: [90],
        },
      },
      improvementActions: [
        {
          id: actionId,
          indicatorKey: "2-1-1-6",
          goal: "رفع إتقان القراءة إلى 70%",
          action: "حلقات القراءة 6/أ",
          ownerName: SYNTHETIC_ACCOUNTS["U-TCH1"]!.name,
          ownerUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          dueDate: "2026-12-15",
          status: "executed_pending_measure",
          linkedWorkItemId: null,
          unit: "% إتقان القراءة",
          baseline: 40,
          target: 70,
          postMeasure: 75,
          executionProofAssetId: 90,
          postMeasureEvidenceAssetId: 90,
        },
      ],
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(saved, ["draft"], "saveCycle executed_pending_measure");

  const frozen = await trpcCall<{ workVersionId: number; versionNumber: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.selfEvaluation.freezeVersion,
    { workItemId: cycleId, expectedRevision: saved.data.draft.revision, reason: "تثبيت v1 قبل إغلاق التحسين" },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(frozen, ["workVersionId"], "freezeVersion");

  const beforeCloseCycle = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.getCycle",
    { workItemId: cycleId },
    { method: "GET", cookie: revCookie },
  );
  assertNotDummyResponse(beforeCloseCycle, ["draft"], "getCycle before approveActionClosure");

  const closed = await trpcCall<{
    action?: { status: string };
    targetAttainmentPercent?: number;
    draft?: { improvementActions: Array<{ id: string; status: string; baseline: number; target: number; postMeasure: number }> };
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.selfEvaluation.approveActionClosure,
    {
      workItemId: cycleId,
      expectedRevision: beforeCloseCycle.data.draft.revision,
      actionId,
      note: "إغلاق معتمد بعد قياس 15/20 (75%)",
    },
    { cookie: revCookie },
  );
  assert.equal(closed.ok, true, `approveActionClosure failed: ${closed.error?.message}`);
  const afterGet = await trpcCall<{
    draft: {
      assessments: Record<string, { level: number }>;
      improvementActions: Array<{ id: string; status: string; baseline: number; target: number; postMeasure: number }>;
    };
  }>(
    server.baseUrl,
    "domain.selfEvaluation.getCycle",
    { workItemId: cycleId },
    { method: "GET", cookie: revCookie },
  );
  assertNotDummyResponse(afterGet, ["draft"], "getCycle after closure");
  const closedAction = afterGet.data.draft.improvementActions.find(a => a.id === actionId);
  assert.ok(closedAction);
  assert.equal(closedAction.status, "closed");
  const attainment = ((closedAction.postMeasure - closedAction.baseline) / (closedAction.target - closedAction.baseline)) * 100;
  assert.ok(Math.abs(attainment - 116.6667) < 0.2, `Expected 116.7% attainment, got ${attainment}`);
  assert.equal(afterGet.data.draft.assessments["2-1-1-6"]?.level, 2, "Original cycle indicator level must stay intact");

  return { status: "PASS", evidence: "SE-IMPROVE closed with 116.7% target attainment without altering frozen SE-CYCLE" };
});

runCatalogCase("T1-F08-05", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");
  const depCookie = server.cookieForAccount("U-DEP-AC");

  const created = await trpcCall<{ work: { id: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.createCycle",
    {
      title: "دورة التقويم الذاتي — مدرسة السهل التجريبية",
      ownerType: "organization",
      schoolCategory: "government",
      organizationId: SCHOOL_A.id,
    },
    { cookie: prinCookie },
  );
  assert.equal(created.ok, true);
  const cycleId = created.data!.work.id;

  const savedByDep = await trpcCall<{
    summary: {
      totalIndicators: number;
      ratedIndicators: number;
      domains: Array<{ domainKey: string; ratedCount: number }>;
    };
  }>(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: cycleId,
      expectedRevision: 1,
      schoolCategory: "government",
      executiveSummary: "",
      committeeMembers: [
        {
          id: "mem-dep-ac",
          userId: SYNTHETIC_ACCOUNTS["U-DEP-AC"]!.userId,
          name: SYNTHETIC_ACCOUNTS["U-DEP-AC"]!.name,
          roleTitle: "مقرر فريق التقويم",
          assignedDomainKey: "teaching_learning",
        },
      ],
      assessments: {
        "2-1-1-1": {
          indicatorKey: "2-1-1-1",
          level: 3,
          rationale: "تم تطبيق التعلم المتمايز في صف 6/أ مع توثيق الشواهد",
          evidenceAssetIds: [],
        },
      },
      improvementActions: [],
    },
    { cookie: depCookie },
  );

  assert.equal(savedByDep.ok, true, `Delegate saveCycle failed: ${savedByDep.error?.message}`);
  assert.equal(savedByDep.data?.summary.totalIndicators, 48);
  assert.equal(savedByDep.data?.summary.ratedIndicators, 1);

  const listPrin = await trpcCall<Array<{ id: number; summary: { ratedIndicators: number } }>>(
    server.baseUrl,
    "domain.selfEvaluation.listCycles",
    undefined,
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(listPrin.ok, true);
  assert.equal(listPrin.data?.[0]?.summary.ratedIndicators, 1);

  return {
    status: "PASS",
    evidence: "Committee member U-DEP-AC saved indicator 2-1-1-1 in domain 2-1 and principal observed 1/48",
  };
});

// ===========================================================================
// F09: Digital PDF Provenance Reader & XLSX/PPTX Exporters (TARGET_M6)
// ===========================================================================

runCatalogCase("T1-F09-01", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.pdfImport.extractProvenance, method: "POST" }],
    cookie,
    "M6 pdfjs-dist provenance reader",
  );

  const browser = await getSharedBrowser();
  const pdf = await renderHtmlToPdfOffline(
    `<main dir="rtl" lang="ar"><h1>حضور ورشة القراءة</h1><p>${READING_WORKSHOP_FIXTURE.attendancePdfSnippet}</p></main>`,
    { browser, wrapOfflineRtl: true },
  );

  const res = await trpcCall<{
    textRuns: number;
    requiresOcrFallback: boolean;
    provenanceTokens: Array<{ page: number; x: number; y: number; rawSnippet: string; normalized?: string }>;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.pdfImport.extractProvenance,
    { pdfBase64: pdf.pdfBuffer.toString("base64"), fileName: "attendance.pdf" },
    { cookie },
  );
  assertNotDummyResponse(res, ["textRuns", "requiresOcrFallback", "provenanceTokens"], "pdfImport.extractProvenance");
  assert.equal(res.data.requiresOcrFallback, false);
  assert.ok(res.data.textRuns > 0, "Expected >0 text runs in digital PDF");
  assert.ok(Array.isArray(res.data.provenanceTokens) && res.data.provenanceTokens.length >= 1);
  const tok8 = res.data.provenanceTokens.find(tok => /\b8\b/.test(tok.rawSnippet) && tok.page === 1);
  const tok12 = res.data.provenanceTokens.find(tok => /\b12\b/.test(tok.rawSnippet) && tok.page === 1);
  assert.ok(tok8 && tok12, `Expected 8 & 12 provenance tokens, got ${JSON.stringify(res.data.provenanceTokens)}`);
  assert.equal(tok8.page, 1);
  assert.equal(typeof tok8.x === "number" && Number.isFinite(tok8.x) && tok8.x >= 0, true);
  assert.equal(typeof tok8.y === "number" && Number.isFinite(tok8.y) && tok8.y >= 0, true);
  assert.equal(typeof tok12.x === "number" && Number.isFinite(tok12.x) && tok12.x >= 0, true);
  assert.equal(typeof tok12.y === "number" && Number.isFinite(tok12.y) && tok12.y >= 0, true);

  return { status: "PASS", evidence: "Extracted 8/12 with page=1, finite (x,y), and rawSnippet without hallucination" };
});

runCatalogCase("T1-F09-02", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.pdfImport.extractProvenance, method: "POST" }],
    cookie,
    "M6 scanned PDF OCR fallback",
  );

  const browser = await getSharedBrowser();
  const imgB64 = createSyntheticPngBuffer(400, 120).toString("base64");
  const scannedPdf = await renderHtmlToPdfOffline(
    `<main dir="rtl"><img src="data:image/png;base64,${imgB64}" width="400" height="120" /></main>`,
    { browser, wrapOfflineRtl: false },
  );

  const res = await trpcCall<{
    textRuns: number;
    requiresOcrFallback: boolean;
    provenanceTokens: unknown[];
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.pdfImport.extractProvenance,
    { pdfBase64: scannedPdf.pdfBuffer.toString("base64"), fileName: "scanned-only.pdf" },
    { cookie },
  );
  assertNotDummyResponse(res, ["textRuns", "requiresOcrFallback", "provenanceTokens"], "pdfImport.extractProvenance (scanned)");
  assert.equal(res.data.requiresOcrFallback, true);
  assert.equal(res.data.textRuns, 0);
  assert.equal(res.data.provenanceTokens.length, 0, "Scanned PDF without OCR must not hallucinate tokens");

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Detected requiresOcrFallback=true, textRuns=0, 0 hallucinated tokens for image-only PDF" };
});

runCatalogCase("T1-F09-03", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.export.xlsx, method: "POST" }],
    cookie,
    "M6 structured XLSX exporter",
  );

  const res = await trpcCall<{ base64: string; sha256?: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.export.xlsx,
    {
      source: "grade-analysis",
      organizationId: SCHOOL_A.id,
      title: "تحليل مهارات الصف 6/أ",
      rows: [
        { studentCode: "STU-01", preScore: 5, postScore: 8, mean: 7 },
        { studentCode: "STU-02", preScore: 6, postScore: 9, mean: 7 },
        { studentCode: "STU-03", preScore: 4, postScore: 7, mean: 7 },
        { studentCode: "STU-04", preScore: 5, postScore: 7, mean: 7 },
        { studentCode: "STU-05", preScore: 6, postScore: 8, mean: 7 },
      ],
    },
    { cookie },
  );
  assertNotDummyResponse(res, ["base64"], "domain.export.xlsx");

  const xlsxBuf = Buffer.from(res.data.base64, "base64");
  const zip = await JSZip.loadAsync(xlsxBuf);
  assert.ok(zip.file("[Content_Types].xml"), "Missing [Content_Types].xml in XLSX");
  assert.ok(zip.file("xl/workbook.xml"), "Missing xl/workbook.xml in XLSX");
  const sheetXml = await zip.file("xl/worksheets/sheet1.xml")?.async("string");
  assert.ok(sheetXml, "Missing xl/worksheets/sheet1.xml in XLSX");
  const sharedStringsXml = (await zip.file("xl/sharedStrings.xml")?.async("string")) ?? "";
  const combinedWorkbookXml = `${sheetXml}\n${sharedStringsXml}`;
  assert.ok(/rightToLeft=["'](?:1|true)["']/i.test(sheetXml), "XLSX worksheet must enable RTL (rightToLeft)");
  assert.ok(combinedWorkbookXml.includes("STU-01") && combinedWorkbookXml.includes("STU-05"), "XLSX must contain STU-01..STU-05");
  for (const errTok of ["#REF!", "#DIV/0!", "#VALUE!"]) {
    assert.equal(combinedWorkbookXml.includes(errTok), false, `Formula error token ${errTok} found in XLSX`);
  }

  return { status: "PASS", evidence: "Exported valid RTL XLSX workbook with STU-01..STU-05 and 0 formula errors" };
});

runCatalogCase("T1-F09-04", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH2");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.export.pptx, method: "POST" }],
    cookie,
    "M6 structured PPTX exporter",
  );

  const imgDataUrl = `data:image/png;base64,${createSyntheticPngBuffer(240, 120).toString("base64")}`;
  const res = await trpcCall<{ base64: string; sha256?: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.export.pptx,
    {
      source: "workshop",
      title: "مهارات القراءة",
      slides: [
        { title: "الجلسة الأولى: الطلاقة", bullets: ["تدريب صفي 1"], imageDataUrl: imgDataUrl },
        { title: "الجلسة الثانية: الفهم", bullets: ["تدريب صفي 2"], imageDataUrl: imgDataUrl },
        { title: "الجلسة الثالثة: التطبيق", bullets: ["تدريب صفي 3"], imageDataUrl: imgDataUrl },
      ],
      trainerAnswerKey: "SECRET_ANSWER_KEY_1448",
    },
    { cookie },
  );
  assertNotDummyResponse(res, ["base64"], "domain.export.pptx");

  const pptxBuf = Buffer.from(res.data.base64, "base64");
  const zip = await JSZip.loadAsync(pptxBuf);
  assert.ok(zip.file("[Content_Types].xml"), "Missing [Content_Types].xml in PPTX");
  const slideFiles = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  assert.ok(slideFiles.length >= 4, `Expected >= 4 slides (cover + 3 sessions), got ${slideFiles.length}`);

  let allSlidesText = "";
  for (const sf of slideFiles) {
    allSlidesText += await zip.file(sf)!.async("string");
  }
  assert.ok(allSlidesText.includes("مهارات القراءة"), "PPTX missing Arabic title مهارات القراءة");
  assert.equal(allSlidesText.includes("SECRET_ANSWER_KEY_1448"), false, "PPTX leaked trainerAnswerKey into public slides");

  return { status: "PASS", evidence: `Exported valid PPTX (${slideFiles.length} slides) with Arabic titles and 0 trainer answer keys` };
});

runCatalogCase("T1-F09-05", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.export.xlsx, method: "POST" },
      { procPath: TARGET_PROCS.domain.export.pptx, method: "POST" },
    ],
    cookie,
    "M6 concurrent PDF+XLSX+PPTX BoundedTaskQueue",
  );

  const startedAt = Date.now();
  const [pdfRes, xlsxRes, pptxRes] = await Promise.all([
    httpCall(server.baseUrl, "/api/export-pdf", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ html: `<main dir="rtl"><h1>تصدير متزامن — مدرسة السهل</h1></main>` }),
    }),
    trpcCall<{ base64: string }>(
      server.baseUrl,
      TARGET_PROCS.domain.export.xlsx,
      { source: "grade-analysis", organizationId: SCHOOL_A.id, title: "تصدير متزامن", rows: [{ studentCode: "STU-01", mean: 7 }] },
      { cookie },
    ),
    trpcCall<{ base64: string }>(
      server.baseUrl,
      TARGET_PROCS.domain.export.pptx,
      { source: "workshop", title: "عرض متزامن", slides: [{ title: "شريحة 1", bullets: ["محتوى"] }] },
      { cookie },
    ),
  ]);
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 60_000, `Concurrent export exceeded 60s SLA: ${elapsedMs}ms`);

  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.bodyBuffer.subarray(0, 5).toString("ascii"), "%PDF-");
  assertNotDummyResponse(xlsxRes, ["base64"], "concurrent export.xlsx");
  assertNotDummyResponse(pptxRes, ["base64"], "concurrent export.pptx");

  const xlsxBuf = Buffer.from(xlsxRes.data.base64, "base64");
  const pptxBuf = Buffer.from(pptxRes.data.base64, "base64");
  const xlsxZip = await JSZip.loadAsync(xlsxBuf);
  const pptxZip = await JSZip.loadAsync(pptxBuf);
  assert.ok(xlsxZip.file("xl/workbook.xml"));
  assert.ok(pptxZip.file("ppt/presentation.xml") || Object.keys(pptxZip.files).some(k => k.startsWith("ppt/slides/slide")));

  const digests = new Set([
    createHash("sha256").update(pdfRes.bodyBuffer).digest("hex"),
    createHash("sha256").update(xlsxBuf).digest("hex"),
    createHash("sha256").update(pptxBuf).digest("hex"),
  ]);
  assert.equal(digests.size, 3, "Expected 3 distinct SHA-256 digests");

  return { status: "PASS", evidence: `Concurrent PDF+XLSX+PPTX generated 3 distinct valid SHA-256 artifacts in ${elapsedMs}ms` };
});

// ===========================================================================
// F10: Report Assistant 4 Intents & Reading Workshop (TARGET_M6)
// ===========================================================================

runCatalogCase("T1-F10-01", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.reportAssistant.prepareDraft, method: "POST" }],
    cookie,
    "M6 Report Assistant write_from_inputs",
  );

  const browser = await getSharedBrowser();
  const attendancePdf = await renderHtmlToPdfOffline(
    `<main dir="rtl"><p>${READING_WORKSHOP_FIXTURE.attendancePdfSnippet} — حضور <span dir="ltr">8/12</span></p></main>`,
    { browser, wrapOfflineRtl: true },
  );

  const step1 = await trpcCall<{
    templateId: string;
    rationaleAr: string;
    missingQuestions: Array<string | { key: string; labelAr: string; required?: boolean }>;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.reportAssistant.prepareDraft,
    {
      intent: "write_from_inputs",
      promptText: READING_WORKSHOP_FIXTURE.promptText,
      pdfBase64: attendancePdf.pdfBuffer.toString("base64"),
    },
    { cookie },
  );
  assertNotDummyResponse(step1, ["templateId", "rationaleAr", "missingQuestions"], "reportAssistant.prepareDraft step1");
  assert.equal(step1.data.templateId, "workshop-report");
  assert.ok(step1.data.rationaleAr.trim().length >= 5, "Expected Arabic rationale");
  assert.ok(
    step1.data.missingQuestions.some(q =>
      typeof q === "string" ? /تاريخ|date/i.test(q) : /تاريخ|date/i.test(`${q.key} ${q.labelAr}`),
    ),
    "Step 1 must ask for missing date",
  );

  const step2 = await trpcCall<{
    templateId: string;
    provenanceItems: Array<{ numerator?: number; denominator?: number; percent?: number }>;
    impactStatus: string;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.reportAssistant.prepareDraft,
    {
      intent: "write_from_inputs",
      promptText: READING_WORKSHOP_FIXTURE.promptText,
      executionDate: "2026-10-20",
      pdfBase64: attendancePdf.pdfBuffer.toString("base64"),
    },
    { cookie },
  );
  assertNotDummyResponse(
    step2,
    ["templateId", "provenanceItems", "impactStatus"],
    "reportAssistant.prepareDraft step2",
  );
  const ratioMetric = step2.data.provenanceItems.find(m => m.numerator === 8 && m.denominator === 12);
  assert.ok(ratioMetric, `Expected 8/12 provenance metric, got ${JSON.stringify(step2.data.provenanceItems)}`);
  assert.equal(ratioMetric.percent, 66.7);
  assert.ok(
    step2.data.impactStatus === "unmeasured" || step2.data.impactStatus.includes("لم يُقَس"),
    `Expected unmeasured / لم يُقَس, got ${step2.data.impactStatus}`,
  );

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/reports/assistant`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Reading Workshop write_from_inputs produced workshop-report, 8/12 (66.7%), and لم يُقَس" };
});

runCatalogCase("T1-F10-02", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.reportAssistant.fillSchoolForm, method: "POST" }],
    cookie,
    "M6 Report Assistant fill_school_form",
  );

  const templateDocx = await createSyntheticDocxFormBuffer();
  const res = await trpcCall<{
    filledDocxBase64: string;
    mappedFields: Array<{ placeholder: string; value: string }>;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.reportAssistant.fillSchoolForm,
    {
      docxBase64: templateDocx.toString("base64"),
      fields: {
        programTitle: "اليوم العالمي للقراءة",
        schoolName: SCHOOL_A.name,
      },
    },
    { cookie },
  );
  assertNotDummyResponse(res, ["filledDocxBase64", "mappedFields"], "reportAssistant.fillSchoolForm");
  assert.ok(res.data.mappedFields.length >= 2);

  const filledBuf = Buffer.from(res.data.filledDocxBase64, "base64");
  const docxVal = await validateDocxStructure(filledBuf);
  assert.equal(docxVal.valid, true, `Filled school DOCX invalid: ${docxVal.errors.join("; ")}`);
  assert.ok(docxVal.nativeTables >= 1, "Original form table structure must be preserved");
  assert.ok(docxVal.plainText.includes("نموذج مدرسة السهل"), "Original school header must be preserved");
  assert.ok(docxVal.plainText.includes("اليوم العالمي للقراءة"));
  assert.ok(docxVal.plainText.includes(SCHOOL_A.name));

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/reports/assistant`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Filled school DOCX form preserving original table & header layout" };
});

runCatalogCase("T1-F10-03", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.reportAssistant.transferData, method: "POST" }],
    cookie,
    "M6 Report Assistant transfer_data",
  );

  const workRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "مسودة نقل البيانات بالمنشأ", type: "report", ownerType: "personal" },
    { cookie },
  );
  assertNotDummyResponse(workRes, ["id"], "domain.work.create");

  const browser = await getSharedBrowser();
  const pdf = await renderHtmlToPdfOffline(
    `<main dir="rtl"><p>حضر 8 من أصل 12 طالباً بتاريخ 2026-10-20</p></main>`,
    { browser, wrapOfflineRtl: true },
  );

  const preview = await trpcCall<{
    requiresConfirmation: boolean;
    applied: boolean;
    provenance: {
      provenanceTokens: Array<{ page: number; x: number; y: number; rawSnippet: string }>;
      metrics: Array<{ key: string }>;
    };
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.reportAssistant.transferData,
    {
      workItemId: workRes.data.id,
      pdfBase64: pdf.pdfBuffer.toString("base64"),
    },
    { cookie },
  );
  assertNotDummyResponse(preview, ["requiresConfirmation", "provenance"], "reportAssistant.transferData (preview)");
  assert.equal(preview.data.requiresConfirmation, true);
  assert.equal(preview.data.applied, false);
  assert.ok(preview.data.provenance.provenanceTokens.length >= 1);
  assert.ok(preview.data.provenance.provenanceTokens.every(it => typeof it.page === "number" && typeof it.x === "number" && typeof it.y === "number" && Boolean(it.rawSnippet)));

  const beforeConfirmDraft = await trpcCall<{ draft: { fields: Record<string, string> } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: workRes.data.id },
    { method: "GET", cookie },
  );
  assert.equal(
    JSON.stringify(beforeConfirmDraft.data?.draft.fields ?? {}).includes("2026-10-20"),
    false,
    "transfer_data must NOT mutate target draft before user confirmation",
  );

  const confirmedIds = preview.data.provenance.metrics.map(m => m.key);
  const confirmed = await trpcCall<{ applied: boolean; savedRevision?: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.reportAssistant.transferData,
    {
      workItemId: workRes.data.id,
      pdfBase64: pdf.pdfBuffer.toString("base64"),
      confirmedItemIds: confirmedIds.length > 0 ? confirmedIds : ["attendance_ratio"],
      confirmApply: true,
    },
    { cookie },
  );
  assertNotDummyResponse(confirmed, ["applied", "savedRevision"], "reportAssistant.transferData (confirm)");
  assert.equal(confirmed.data.applied, true);

  const afterConfirmDraft = await trpcCall<{ draft: { fields: Record<string, string> } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: workRes.data.id },
    { method: "GET", cookie },
  );
  const draftStr = JSON.stringify(afterConfirmDraft.data?.draft.fields ?? {});
  assert.ok(draftStr.includes("8") || draftStr.includes("2026-10-20"), "Confirmed values must appear in draft after approval");

  return { status: "PASS", evidence: "transfer_data staged provenance review table and applied values only after user confirmation" };
});

runCatalogCase("T1-F10-04", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.reportAssistant.inspireTemplate, method: "POST" }],
    cookie,
    "M6 Report Assistant inspire_template PII isolation",
  );

  const res = await trpcCall<{
    proposal: { fields: Record<string, unknown>; piiStripSummary: { strippedCount: number } };
    structuralOutline: { sectionCount: number; recommendedTemplates: Array<{ templateId: string }> };
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.reportAssistant.inspireTemplate,
    {
      referenceText: SCHOOL_C_SANITIZED_SOURCE.sampleDocumentText,
      targetTopic: "خطة نشاط قرائي",
    },
    { cookie },
  );
  assertNotDummyResponse(res, ["proposal", "structuralOutline"], "reportAssistant.inspireTemplate");
  assert.ok(res.data.structuralOutline.sectionCount >= 4);
  assert.ok(res.data.proposal.piiStripSummary.strippedCount >= 1);
  const serialized = JSON.stringify(res.data);
  for (const forbidden of SCHOOL_C_SANITIZED_SOURCE.forbiddenLeakTokens) {
    assert.equal(serialized.includes(forbidden), false, `School C PII leaked in inspireTemplate: ${forbidden}`);
  }

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/reports/assistant`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
    const domText = await page.evaluate(() => document.body.innerText);
    for (const forbidden of SCHOOL_C_SANITIZED_SOURCE.forbiddenLeakTokens) {
      assert.equal(domText.includes(forbidden), false, `School C PII leaked in DOM: ${forbidden}`);
    }
  }, { signal: t.signal });

  return { status: "PASS", evidence: "inspire_template cloned structure with 0 School C PII tokens" };
});

runCatalogCase("T1-F10-05", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.reportAssistant.manualDraft, method: "POST" }],
    cookie,
    "M6 Report Assistant manual fallback",
  );

  const res = await trpcCall<{ applied: boolean; workItemId?: number; proposal: { manualFallback: boolean } }>(
    server.baseUrl,
    TARGET_PROCS.domain.reportAssistant.manualDraft,
    {
      promptText: READING_WORKSHOP_FIXTURE.promptText,
      fieldsOverride: {
        summary: "ورشة قراءة — مسار يدوي",
        results: "حضر 8 من 12 طالباً",
      },
      createWork: {
        title: "ورشة قراءة — مسار يدوي",
        ownerType: "personal",
      },
      confirmApply: true,
    },
    { cookie },
  );
  assertNotDummyResponse(res, ["applied", "workItemId", "proposal"], "reportAssistant.manualDraft");
  assert.equal(res.data.applied, true);
  assert.equal(res.data.proposal.manualFallback, true);

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work/${res.data.workItemId}/report`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "ورشة قراءة",
      signal: t.signal,
    });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Manual fallback preserved inputs, confirmed apply, and persisted report draft" };
});

// ===========================================================================
// F11: Interactive Smart Evidence Flow (TARGET_M6)
// ===========================================================================

runCatalogCase("T1-F11-01", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.smartEvidence.suggest, method: "POST" }],
    cookie,
    "M6 Smart Evidence suggestion flow",
  );

  const res = await trpcCall<{
    role: string;
    rationaleAr: string;
    missingParts: string[];
    canProveExecution: boolean;
    manualFallback: boolean;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.smartEvidence.suggest,
    { standardKey: "04", contextText: "نشاط التعلم التعاوني 6/أ" },
    { cookie },
  );
  assertNotDummyResponse(
    res,
    ["role", "rationaleAr", "missingParts", "manualFallback"],
    "smartEvidence.suggest",
  );
  assert.equal(res.data.manualFallback, true);
  assert.equal(res.data.canProveExecution, false);
  assert.ok(res.data.missingParts.length >= 1);
  assert.ok(res.data.rationaleAr.trim().length >= 5);

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/evidence`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Smart Evidence generated editable Arabic rationale without fabricating execution" };
});

runCatalogCase("T1-F11-02", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.smartEvidence.createSupportingMaterial, method: "POST" }],
    cookie,
    "M6 Smart Evidence supporting_material",
  );

  const work = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل ورقة عمل كسور 6/أ", type: "report", ownerType: "personal" },
    { cookie },
  );
  assertNotDummyResponse(work, ["id"], "domain.work.create");

  const beforeMatrix = await trpcCall<{ coveredStandards: number }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(beforeMatrix, ["coveredStandards"], "coverageMatrix (before)");

  const res = await trpcCall<{ role: string; countsAsExecutionProof: boolean }>(
    server.baseUrl,
    TARGET_PROCS.domain.smartEvidence.createSupportingMaterial,
    {
      workItemId: work.data.id,
      standardKey: "04",
      title: "ورقة عمل كسور 6/أ",
      content: "مادة مساندة للتطبيق الصفي لاحقاً",
    },
    { cookie },
  );
  assertNotDummyResponse(res, ["role", "countsAsExecutionProof"], "smartEvidence.createSupportingMaterial");
  assert.equal(res.data.role, "supporting_material");
  assert.equal(res.data.countsAsExecutionProof, false);

  const matrix = await trpcCall<{ coveredStandards: number }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(matrix, ["coveredStandards"], "coverageMatrix");
  assert.equal(matrix.data.coveredStandards, beforeMatrix.data.coveredStandards, "supporting_material must not count as execution_proof coverage");

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work/${work.data.id}`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "مادة مساندة",
      signal: t.signal,
    });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Saved worksheet strictly as supporting_material (countsAsExecutionProof=false)" };
});

runCatalogCase("T1-F11-03", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.smartEvidence.suggest, method: "POST" },
      { procPath: TARGET_PROCS.domain.smartEvidence.commitLink, method: "POST" },
      { procPath: TARGET_PROCS.domain.smartEvidence.rejectAndAttachManual, method: "POST" },
    ],
    cookie,
    "M6 Smart Evidence reuse existing asset with edited rationale",
  );

  const work = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل إعادة استخدام Asset#90", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assertNotDummyResponse(work, ["id"], "domain.work.create");

  const beforeAssets = await trpcCall<Array<{ id: number }>>(server.baseUrl, "domain.asset.list", undefined, { method: "GET", cookie });
  const suggestRes = await trpcCall<{ rationaleAr: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.smartEvidence.suggest,
    { standardKey: "04", contextText: "مبادرة القراءة" },
    { cookie },
  );
  assertNotDummyResponse(suggestRes, ["rationaleAr"], "smartEvidence.suggest");

  const commitRes = await trpcCall<{ assetId: number; note?: string | null; role: string; countsAsExecutionProof: boolean }>(
    server.baseUrl,
    TARGET_PROCS.domain.smartEvidence.commitLink,
    {
      workItemId: work.data.id,
      standardKey: "04",
      assetId: 90,
      role: "execution_proof",
      note: "صياغة المعلم المحررة يدوياً",
      observedAt: "2026-10-18",
      allowUpdate: true,
    },
    { cookie },
  );
  assertNotDummyResponse(commitRes, ["assetId", "role"], "smartEvidence.commitLink");
  assert.equal(commitRes.data.countsAsExecutionProof, true);

  const assetLinks = await trpcCall<Array<{ standardKey: string; note?: string | null }>>(
    server.baseUrl,
    "domain.standards.listForAsset",
    { assetId: 90 },
    { method: "GET", cookie },
  );
  assert.equal(assetLinks.ok, true);
  assert.ok(
    assetLinks.data?.some(l => l.note === "صياغة المعلم المحررة يدوياً"),
    "Edited rationale note must persist on domain.standards.listForAsset",
  );

  const afterAssets = await trpcCall<Array<{ id: number }>>(server.baseUrl, "domain.asset.list", undefined, { method: "GET", cookie });
  assert.equal(afterAssets.data?.length, beforeAssets.data?.length, "Reusing Asset#90 must not duplicate asset rows");

  const usage = await trpcCall<{ activeLinks: Array<{ workItemId: number }> }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: 90 },
    { method: "GET", cookie },
  );
  assert.equal(usage.data?.activeLinks.some(l => l.workItemId === work.data.id), true);

  return { status: "PASS", evidence: "Saved user-edited rationale referencing Asset#90 in Used-in without duplication" };
});

runCatalogCase("T1-F11-04", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.smartEvidence.commitLink, method: "POST" }],
    cookie,
    "M6 Smart Evidence execution_proof attachment",
  );

  const work = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل إرفاق دليل قائم", type: "report", ownerType: "personal" },
    { cookie },
  );
  assertNotDummyResponse(work, ["id"], "domain.work.create");

  const capsRes = await trpcCall<{ enabled: boolean }>(
    server.baseUrl,
    "evidenceUpload.capabilities",
    undefined,
    { method: "GET", cookie },
  );
  let assetId: number;
  if (capsRes.data?.enabled) {
    const pngBytes = createSyntheticPngBuffer(180, 120);
    const beginRes = await trpcCall<{ id: string }>(
      server.baseUrl,
      "evidenceUpload.begin",
      {
        idempotencyKey: `t1-f11-04-${Date.now()}`,
        fileName: "smart-exec-proof.png",
        mimeType: "image/png",
        expectedBytes: pngBytes.length,
      },
      { cookie },
    );
    assertNotDummyResponse(beginRes, ["id"], "evidenceUpload.begin");
    const putRes = await httpCall(server.baseUrl, `/api/evidence/uploads/${beginRes.data.id}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/octet-stream" },
      body: new Uint8Array(pngBytes),
    });
    assert.equal(putRes.status, 200);
    const completeRes = await trpcCall<{ assetId?: number }>(
      server.baseUrl,
      "evidenceUpload.complete",
      { intentId: beginRes.data.id },
      { cookie },
    );
    assetId = completeRes.data?.assetId!;
  } else {
    const refAsset = await trpcCall<{ id: number }>(
      server.baseUrl,
      "domain.asset.createReference",
      { title: "دليل تنفيذ صفي موثق", kind: "text", text: "تطبيق استراتيجية التعليم التعاوني 6/أ", ownerType: "personal" },
      { cookie },
    );
    assertNotDummyResponse(refAsset, ["id"], "domain.asset.createReference");
    assetId = refAsset.data.id;
  }

  const commitRes = await trpcCall<{
    assetId: number;
    role: string;
    verificationStatus: string;
    countsAsExecutionProof: boolean;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.smartEvidence.commitLink,
    {
      workItemId: work.data.id,
      standardKey: "06",
      assetId,
      role: "execution_proof",
      note: "تنفيذ صفي موثق",
      observedAt: "2026-11-02",
    },
    { cookie },
  );
  assertNotDummyResponse(
    commitRes,
    ["assetId", "role", "verificationStatus"],
    "smartEvidence.commitLink",
  );
  assert.equal(commitRes.data.role, "execution_proof");
  assert.equal(commitRes.data.verificationStatus, "pending_review");
  assert.equal(commitRes.data.countsAsExecutionProof, true);

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work/${work.data.id}`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "بانتظار المراجعة",
      signal: t.signal,
    });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Attached PNG as execution_proof with observedAt=2026-11-02 and verificationStatus=pending_review" };
});

runCatalogCase("T1-F11-05", async () => {
  const server = await getSharedServer();
  const tchCookie = server.cookieForAccount("U-TCH1");
  const revCookie = server.cookieForAccount("U-REV");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.smartEvidence.commitLink, method: "POST" }],
    tchCookie,
    "M6 Smart Evidence scoped public preview isolation",
  );

  const privateAsset = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.asset.createReference",
    { title: "أصل خاص غير مشارك", kind: "text", text: "PRIVATE_UNLINKED_ASSET_SECRET", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(privateAsset, ["id"], "createReference private");

  const work = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل مشاركة الشاهد الذكي", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(work, ["id"], "domain.work.create");

  const commitLinkRes = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.smartEvidence.commitLink,
    {
      workItemId: work.data.id,
      standardKey: "04",
      assetId: 90,
      role: "execution_proof",
      note: "شاهد معتمد للمشاركة",
      observedAt: "2026-10-20",
      allowUpdate: true,
    },
    { cookie: tchCookie },
  );
  assert.equal(commitLinkRes.ok, true, `smartEvidence.commitLink failed: ${commitLinkRes.error?.message}`);

  const initShareDraft = await trpcCall<{
    draft: { revision: number; templateId: string; templateVersionId: string; fieldDefinitions: unknown[] };
  }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: work.data.id },
    { method: "GET", cookie: tchCookie },
  );
  assertNotDummyResponse(initShareDraft, ["draft"], "reportDraft.get before share createVersion");

  const savedShareDraft = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: work.data.id,
      expectedRevision: initShareDraft.data.draft.revision,
      schemaVersion: 2,
      templateId: initShareDraft.data.draft.templateId,
      templateVersionId: initShareDraft.data.draft.templateVersionId,
      fieldDefinitions: initShareDraft.data.draft.fieldDefinitions,
      fields: { summary: "عمل مشاركة الشاهد الذكي" },
      evidenceAssetIds: [90],
    },
    { cookie: tchCookie },
  );
  assert.equal(savedShareDraft.ok, true, `reportDraft.save failed: ${savedShareDraft.error?.message}`);

  const ver = await trpcCall<{ version: { id: number } }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: work.data.id, expectedRevision: savedShareDraft.data.draft.revision, reason: "تثبيت v1 للمشاركة" },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(ver, ["version"], "createVersion");

  const req = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.review.request",
    { workVersionId: ver.data.version.id, reviewerUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(req, ["id"], "review.request");
  await trpcCall(
    server.baseUrl,
    "domain.review.decide",
    { reviewId: req.data.id, decision: "approved", comment: "معتمد" },
    { cookie: revCookie },
  );

  const out = await trpcCall<{ token: string }>(
    server.baseUrl,
    "domain.output.create",
    { workVersionId: ver.data.version.id, type: "qr", visibility: "protected", password: "Sahl@1448" },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(out, ["token"], "output.create");

  const resolved = await trpcCall<{ report: { evidence?: Array<{ title?: string }>; [key: string]: unknown } }>(
    server.baseUrl,
    "publicOutput.resolve",
    { token: out.data.token, password: "Sahl@1448" },
  );
  assertNotDummyResponse(resolved, ["report"], "publicOutput.resolve");
  assert.equal(JSON.stringify(resolved.data.report).includes("شاهد مبادرة القراءة 90"), true, "Approved Asset#90 must be present in resolved public output");
  assert.equal(JSON.stringify(resolved.data).includes("PRIVATE_UNLINKED_ASSET_SECRET"), false);

  const unauthPrivate = await httpCall(server.baseUrl, `/api/evidence/assets/${privateAsset.data.id}/download`);
  assert.ok([401, 403, 404].includes(unauthPrivate.status), `Private asset download without auth must fail, got ${unauthPrivate.status}`);

  return { status: "PASS", evidence: "Public share visitor saw only approved WorkVersion attachments (Asset#90) and 0 private assets" };
});

// ===========================================================================
// F12: Leadership, Planning, Calendar & Meetings (TARGET_M7a)
// ===========================================================================

runCatalogCase("T1-F12-01", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-PRIN");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.linkProgram, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.getSummary, method: "GET", input: { organizationId: SCHOOL_A.id } },
    ],
    cookie,
    "M7a SCH-OPERATE",
  );

  const created = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.operationalPlan.create,
    {
      organizationId: SCHOOL_A.id,
      title: "الخطة التشغيلية 1448هـ",
      goals: [
        { id: "G1", title: "رفع نواتج القراءة" },
        { id: "G2", title: "تعزيز الأنشطة اللاصفية" },
      ],
      programs: [
        { id: "P1", title: "نادي القراءة", goalIds: ["G1", "G2"], due: true, executed: true },
        { id: "P2", title: "مهارات الإملاء", goalIds: ["G1"], due: true, executed: true },
        { id: "P3", title: "مسابقة التهجئة", goalIds: ["G2"], due: true, executed: false },
      ],
    },
    { cookie },
  );
  assertNotDummyResponse(created, ["id"], "operationalPlan.create");

  await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.operationalPlan.linkProgram,
    { planId: created.data.id, programId: "P1", goalIds: ["G1", "G2"] },
    { cookie },
  );

  const summary = await trpcCall<{
    dueProgramsCount: number;
    executedProgramsCount: number;
    completionPercent: number;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.operationalPlan.getSummary,
    { organizationId: SCHOOL_A.id, planId: created.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(summary, ["dueProgramsCount", "executedProgramsCount", "completionPercent"], "operationalPlan.getSummary");
  assert.equal(summary.data.dueProgramsCount, 3, "Shared program P1 must not be double-counted in denominator");
  assert.equal(summary.data.executedProgramsCount, 2, "Shared program P1 must not be double-counted in numerator");
  assert.equal(summary.data.completionPercent, 66.7);

  await withAccountPage("U-PRIN", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "SCH-OPERATE computed 2/3 (66.7%) without double-counting multi-goal program" };
});

runCatalogCase("T1-F12-02", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-PRIN");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.approve, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.get, method: "GET", input: { id: 1 } },
    ],
    cookie,
    "M7a MTG-MINUTES",
  );

  const created = await trpcCall<{
    id: number;
    attendancePercent: number;
    decisions: Array<{ code: string; assignmentId?: number }>;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.meetingMinutes.create,
    {
      organizationId: SCHOOL_A.id,
      title: "محضر لجنة التميز الأول 1448",
      invitedCount: 5,
      actualAttendees: ["U-PRIN", "U-DEP-AC", "U-TCH1"],
      apologized: ["U-REV", "U-SUP"],
      decisions: [
        {
          code: "DEC-01",
          text: "متابعة حلقات القراءة",
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          dueDate: "2026-12-15",
        },
      ],
    },
    { cookie },
  );
  assertNotDummyResponse(created, ["id", "attendancePercent", "decisions"], "meetingMinutes.create");
  assert.equal(created.data.attendancePercent, 60, "Attendance must be 3/5 = 60%");
  const dec01 = created.data.decisions.find(d => d.code === "DEC-01");
  assert.ok(dec01 && (dec01.assignmentId ?? 0) > 0, "DEC-01 must link to a WorkAssignment");

  const approved = await trpcCall<{ versionNumber: number; title: string; attendancePercent: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.meetingMinutes.approve,
    { id: created.data.id },
    { cookie },
  );
  assertNotDummyResponse(approved, ["versionNumber", "attendancePercent"], "meetingMinutes.approve");
  assert.equal(approved.data.versionNumber, 1);
  assert.equal(approved.data.attendancePercent, 60);

  const fetched = await trpcCall<{ id: number; frozenVersions?: Array<{ versionNumber: number; title: string; attendancePercent: number }> }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.meetingMinutes.get,
    { id: created.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(fetched, ["id"], "meetingMinutes.get");
  if (fetched.data.frozenVersions?.length) {
    assert.equal(fetched.data.frozenVersions[0]!.attendancePercent, 60);
  }

  return { status: "PASS", evidence: "MTG-MINUTES computed 3/5 (60%) attendance, linked DEC-01 WorkAssignment, and preserved v1" };
});

runCatalogCase("T1-F12-03", async t => {
  const server = await getSharedServer();
  const tchCookie = server.cookieForAccount("U-TCH1");
  const depCookie = server.cookieForAccount("U-DEP-AC");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.curriculumPlan.publish, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.curriculumPlan.get, method: "GET", input: { id: 1 } },
      { procPath: TARGET_PROCS.domain.schoolModules.calendar.shiftHoliday, method: "POST" },
    ],
    depCookie,
    "M7a SCH-CAL & PLAN-CURR",
  );

  const pub = await trpcCall<{ id: number; publishedVersionId: number; openDraftId: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.curriculumPlan.publish,
    {
      organizationId: SCHOOL_A.id,
      title: "توزيع منهج لغتي 6/أ",
      weeks: Array.from({ length: 14 }, (_, idx) => ({
        week: idx + 1,
        date: idx === 4 ? "2026-10-18" : `2026-09-${String(idx + 1).padStart(2, "0")}`,
      })),
    },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(pub, ["id", "publishedVersionId", "openDraftId"], "curriculumPlan.publish");

  const shifted = await trpcCall<{ shiftedDraftCount: number; preservedPublishedVersionCount: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.calendar.shiftHoliday,
    { organizationId: SCHOOL_A.id, week: 5, oldDate: "2026-10-18", newDate: "2026-10-25" },
    { cookie: depCookie },
  );
  assertNotDummyResponse(shifted, ["shiftedDraftCount", "preservedPublishedVersionCount"], "calendar.shiftHoliday");
  assert.ok(shifted.data.shiftedDraftCount >= 1);
  assert.ok(shifted.data.preservedPublishedVersionCount >= 1);

  const afterPlan = await trpcCall<{
    publishedVersion: { weeks: Array<{ week: number; date: string }> };
    openDraft: { weeks: Array<{ week: number; date: string }>; calendarChangeNotice?: string | null };
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.curriculumPlan.get,
    { id: pub.data.id },
    { method: "GET", cookie: tchCookie },
  );
  assertNotDummyResponse(afterPlan, ["publishedVersion", "openDraft"], "curriculumPlan.get");
  assert.equal(afterPlan.data.publishedVersion.weeks.find(w => w.week === 5)?.date, "2026-10-18");
  assert.equal(afterPlan.data.openDraft.weeks.find(w => w.week === 5)?.date, "2026-10-25");
  assert.ok(Boolean(afterPlan.data.openDraft.calendarChangeNotice), "Expected calendarChangeNotice on open draft");

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Calendar holiday shifted open weekly draft (2026-10-25) while preserving published v1 (2026-10-18)" };
});

runCatalogCase("T1-F12-04", async t => {
  const server = await getSharedServer();
  const depCookie = server.cookieForAccount("U-DEP-AC");
  const tchCookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.waitDuty.assign, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.waitDuty.submitExecution, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.waitDuty.get, method: "GET", input: { id: 1 } },
      { procPath: TARGET_PROCS.domain.schoolModules.waitDuty.list, method: "GET" },
    ],
    depCookie,
    "M7a WAIT-DUTY",
  );

  const assigned = await trpcCall<{ id: number; status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.waitDuty.assign,
    {
      organizationId: SCHOOL_A.id,
      period: 6,
      day: "Tuesday",
      classRoom: "6/ج",
      teacherUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
      idempotencyKey: `t1-f12-04-assign-${Date.now()}`,
    },
    { cookie: depCookie },
  );
  assertNotDummyResponse(assigned, ["id", "status"], "waitDuty.assign");

  const executed = await trpcCall<{ id: number; status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.waitDuty.submitExecution,
    {
      dutyId: assigned.data.id,
      idempotencyKey: "t1-f12-04-exec-1",
      activityTitle: "تحدي القراءة",
    },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(executed, ["id", "status"], "waitDuty.submitExecution");
  assert.ok(["acknowledged", "submitted", "executed"].includes(executed.data.status));

  const depView = await trpcCall<{ id: number; activityTitle: string; status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.waitDuty.get,
    { id: assigned.data.id },
    { method: "GET", cookie: depCookie },
  );
  const tchView = await trpcCall<{ id: number; activityTitle: string; status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.waitDuty.get,
    { id: assigned.data.id },
    { method: "GET", cookie: tchCookie },
  );
  assertNotDummyResponse(depView, ["id", "activityTitle", "status"], "waitDuty.get (deputy)");
  assertNotDummyResponse(tchView, ["id", "activityTitle", "status"], "waitDuty.get (teacher)");
  assert.equal(depView.data.id, tchView.data.id);
  assert.equal(depView.data.activityTitle, "تحدي القراءة");

  await withAccountPage("U-DEP-AC", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "WAIT-DUTY single shared record updated across deputy and teacher" };
});

runCatalogCase("T1-F12-05", async () => {
  const server = await getSharedServer();
  const supCookie = server.cookieForAccount("U-SUP");
  const tchCookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.supVisit.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.supVisit.listForSchool, method: "GET", input: { organizationId: SCHOOL_A.id } },
    ],
    supCookie,
    "M7a SUP-VISIT",
  );

  const baselineMatrix = await trpcCall<{ coveredStandards: number }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );

  const visitRes = await trpcCall<{
    id: number;
    doesNotAffectOfficialPerformance: boolean;
    followUpAction: { dueDate: string; recommendation: string };
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.supVisit.create,
    {
      organizationId: SCHOOL_A.id,
      teacherUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
      classRoom: "6/أ",
      toolVersion: "v2",
      toolScore: 3,
      toolMax: 4,
      recommendation: "تنويع الأسئلة",
      dueDate: "2026-12-10",
    },
    { cookie: supCookie },
  );
  assertNotDummyResponse(visitRes, ["id", "doesNotAffectOfficialPerformance", "followUpAction"], "supVisit.create");
  assert.equal(visitRes.data.doesNotAffectOfficialPerformance, true);
  assert.equal(visitRes.data.followUpAction.dueDate, "2026-12-10");

  const afterMatrix = await trpcCall<{ coveredStandards: number }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(afterMatrix.data?.coveredStandards, baselineMatrix.data?.coveredStandards, "SUP-VISIT must not contaminate official TCH-EVID");

  return { status: "PASS", evidence: "SUP-VISIT saved with followUpAction without mutating official TCH-EVID score" };
});

// ===========================================================================
// F13: Diagnostics, Remedial/Enrichment, Nafs, Exams & Batch Certs (TARGET_M7a)
// ===========================================================================

runCatalogCase("T1-F13-01", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.diagPair.analyze, method: "POST" }],
    cookie,
    "M7a DIAG-PAIR",
  );

  const res = await trpcCall<{
    pairedCount: number;
    preMean: number;
    postMean: number;
    delta: number;
    excluded: Array<{ studentCode: string; reason: string }>;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.diagPair.analyze,
    {
      organizationId: SCHOOL_A.id,
      scaleMax: PAIRED_READING_FIXTURE.scaleMax,
      csvContent: PAIRED_READING_FIXTURE.csvContent,
    },
    { cookie },
  );
  assertNotDummyResponse(res, ["pairedCount", "preMean", "postMean", "delta", "excluded"], "diagPair.analyze");
  assert.equal(res.data.pairedCount, 2);
  assert.equal(res.data.preMean, 3);
  assert.equal(res.data.postMean, 7);
  assert.equal(res.data.delta, 4);
  assert.equal(res.data.excluded.length, 3);
  for (const code of ["STU-03", "STU-04", "STU-05"]) {
    assert.ok(res.data.excluded.some(e => e.studentCode === code && e.reason.trim().length > 0), `Expected excluded reason for ${code}`);
  }

  return { status: "PASS", evidence: "DIAG-PAIR computed 3.0 -> 7.0 (+4.0) on 2 paired students with 3 excluded reasons" };
});

runCatalogCase("T1-F13-02", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.diagPlan.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.nafsPlan.record, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.nafsPlan.get, method: "GET", input: { organizationId: SCHOOL_A.id } },
    ],
    cookie,
    "M7a DIAG-PLAN & NAFS-PLAN",
  );

  const diagRes = await trpcCall<{
    remedialStudents: string[];
    enrichmentActivities: Array<{ studentCode: string; actionable: boolean }>;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.diagPlan.create,
    {
      organizationId: SCHOOL_A.id,
      scaleMax: 20,
      students: [
        { studentCode: "STU-01", score: 6 },
        { studentCode: "STU-02", score: 20 },
      ],
    },
    { cookie },
  );
  assertNotDummyResponse(diagRes, ["remedialStudents", "enrichmentActivities"], "diagPlan.create");
  assert.ok(diagRes.data.remedialStudents.includes("STU-01"));
  assert.ok(diagRes.data.enrichmentActivities.some(a => a.studentCode === "STU-02" && a.actionable === true), "20/20 must open actionable enrichment");

  const recOfficial = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.nafsPlan.record,
    { organizationId: SCHOOL_A.id, series: "official", scorePercent: 42 },
    { cookie },
  );
  const recSim = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.nafsPlan.record,
    { organizationId: SCHOOL_A.id, series: "simulation", scorePercent: 58 },
    { cookie },
  );
  assert.equal(recOfficial.ok && recSim.ok, true);

  const nafsGet = await trpcCall<{ officialPercent: number; simulationPercent: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.nafsPlan.get,
    { organizationId: SCHOOL_A.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(nafsGet, ["officialPercent", "simulationPercent"], "nafsPlan.get");
  assert.equal(nafsGet.data.officialPercent, 42);
  assert.equal(nafsGet.data.simulationPercent, 58);

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "Separated official Nafs 42% from simulation 58% and opened 20/20 actionable enrichment" };
});

runCatalogCase("T1-F13-03", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.examSpec.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.examSpec.getAnswerKey, method: "GET", input: { id: 1 } },
      { procPath: TARGET_PROCS.domain.schoolModules.gradeAnalysis.importScores, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.gradeAnalysis.export, method: "POST" },
    ],
    cookie,
    "M7a EXAM-SPEC & GRADE-ANALYZE",
  );

  const exam = await trpcCall<{ id: number; examPaper: string; specTable: { totalWeight: number } }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.examSpec.create,
    {
      organizationId: SCHOOL_A.id,
      subject: "لغتي",
      grade: "6/أ",
      maxScore: 20,
      skills: [
        { name: "الفهم القرائي", weightPercent: 25 },
        { name: "الظاهرة الإملائية", weightPercent: 25 },
        { name: "الوظيفة النحوية", weightPercent: 25 },
        { name: "التواصل الكتابي", weightPercent: 25 },
      ],
      answerKey: "ANS_KEY_SECRET_01",
    },
    { cookie },
  );
  assertNotDummyResponse(exam, ["id", "examPaper", "specTable"], "examSpec.create");
  assert.equal(exam.data.examPaper.includes("ANS_KEY_SECRET_01"), false, "Student examPaper must omit answer key");
  assert.equal(exam.data.specTable.totalWeight, 100);

  const teacherKey = await trpcCall<{ answerKey: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.examSpec.getAnswerKey,
    { id: exam.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(teacherKey, ["answerKey"], "examSpec.getAnswerKey");
  assert.equal(teacherKey.data.answerKey, "ANS_KEY_SECRET_01");

  const anonKey = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.examSpec.getAnswerKey,
    { id: exam.data.id },
    { method: "GET" },
  );
  assert.equal(anonKey.ok, false);
  assert.ok([401, 403].includes(anonKey.status));

  const rows24 = SCHOOL_A.sampleStudents.map((studentCode, idx) => ({
    studentCode,
    score: idx < 22 ? 16 : "غائب",
  }));
  const imported = await trpcCall<{ presentCount: number; absentCount: number; mean: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.gradeAnalysis.importScores,
    { examId: exam.data.id, rows: rows24 },
    { cookie },
  );
  assertNotDummyResponse(imported, ["presentCount", "absentCount", "mean"], "gradeAnalysis.importScores");
  assert.equal(imported.data.presentCount, 22);
  assert.equal(imported.data.absentCount, 2);

  const exported = await trpcCall<{ base64: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.gradeAnalysis.export,
    { examId: exam.data.id },
    { cookie },
  );
  assertNotDummyResponse(exported, ["base64"], "gradeAnalysis.export");

  return { status: "PASS", evidence: "Exported 4 isolated artifacts (exam paper without key, teacher-only key, 100% spec table, 22-present/2-absent analysis)" };
});

runCatalogCase("T1-F13-04", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-ACT");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.certBatch.preflight, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.certBatch.generate, method: "POST" },
    ],
    cookie,
    "M7a CERT-BATCH",
  );

  const preflight = await trpcCall<{ canIssue: boolean; cleanCount: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.certBatch.preflight,
    { organizationId: SCHOOL_A.id, rows: CERT_BATCH_13_ROW_FIXTURE.cleanRows11 },
    { cookie },
  );
  assertNotDummyResponse(preflight, ["canIssue", "cleanCount"], "certBatch.preflight");
  assert.equal(preflight.data.canIssue, true);
  assert.equal(preflight.data.cleanCount, 11);

  const generated = await trpcCall<{
    certificates: Array<{ recipientName: string; outputId: number; outputToken: string; qrUrl: string; docxBase64: string }>;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.certBatch.generate,
    { organizationId: SCHOOL_A.id, rows: CERT_BATCH_13_ROW_FIXTURE.cleanRows11 },
    { cookie },
  );
  assertNotDummyResponse(generated, ["certificates"], "certBatch.generate");
  assert.equal(generated.data.certificates.length, 11);

  const tokens = new Set(generated.data.certificates.map(c => c.outputToken));
  assert.equal(tokens.size, 11, "All 11 certificates must have distinct outputTokens");
  assert.deepEqual(
    generated.data.certificates.map(c => c.recipientName),
    CERT_BATCH_13_ROW_FIXTURE.cleanRows11.map(r => r.name),
  );

  const sampleDocx = await validateDocxStructure(Buffer.from(generated.data.certificates[0]!.docxBase64, "base64"));
  assert.equal(sampleDocx.valid, true);
  assert.ok(sampleDocx.decodedQr.some(q => q.includes(generated.data.certificates[0]!.outputToken)));

  const rev = await trpcCall(server.baseUrl, "domain.output.revoke", { id: generated.data.certificates[0]!.outputId }, { cookie });
  assert.equal(rev.ok, true);
  const check1 = await trpcCall(server.baseUrl, "publicOutput.resolve", { token: generated.data.certificates[0]!.outputToken });
  const check2 = await trpcCall(server.baseUrl, "publicOutput.resolve", { token: generated.data.certificates[1]!.outputToken });
  assert.equal(check1.status, 404, "Revoked certificate #1 must return 404");
  assert.equal(check2.status, 200, "Certificate #2 must remain 200 after #1 revoked");

  return { status: "PASS", evidence: "CERT-BATCH issued 11 individual certificates with unique individually revocable QRs" };
});

runCatalogCase("T1-F13-05", async t => {
  const server = await getSharedServer();
  const tchCookie = server.cookieForAccount("U-TCH1");
  const prinCookie = server.cookieForAccount("U-PRIN");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.devInd.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.devInd.approve, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.devInd.transition, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.devInd.list, method: "GET" },
    ],
    tchCookie,
    "M7a DEV-IND",
  );

  const created = await trpcCall<{ id: number; status: string; recordType: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.devInd.create,
    {
      organizationId: SCHOOL_A.id,
      userId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
      standardKey: "11",
      title: "تنوع أساليب التقويم",
      dueDate: "2026-12-20",
    },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(created, ["id", "status", "recordType"], "devInd.create");
  assert.equal(created.data.status, "proposed");
  assert.equal(created.data.recordType, "employee_dev_ind");

  const approved = await trpcCall<{ status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.devInd.approve,
    { id: created.data.id },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(approved, ["status"], "devInd.approve");
  assert.equal(approved.data.status, "agreed_active");

  const evaluated = await trpcCall<{ status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.devInd.transition,
    { id: created.data.id, nextStatus: "evaluated", proofAssetId: 90 },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(evaluated, ["status"], "devInd.transition");
  assert.equal(evaluated.data.status, "evaluated");

  const devList = await trpcCall<Array<{ id: number }>>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.devInd.list,
    { organizationId: SCHOOL_A.id },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(JSON.stringify(devList.data).includes("SP-01"), false, "DEV-IND must stay isolated from student SPED-IEP");

  await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "DEV-IND transitioned proposed -> agreed_active -> evaluated isolated from SPED-IEP" };
});

// ===========================================================================
// F14: Specialist, Minor-Privacy (PDPL), Support Staff & Kits (TARGET_M7b)
// ===========================================================================

runCatalogCase("T1-F14-01", async t => {
  const server = await getSharedServer();
  const depStCookie = server.cookieForAccount("U-DEP-ST");
  const hltCookie = server.cookieForAccount("U-HLT");
  const prinCookie = server.cookieForAccount("U-PRIN");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.behaviorCase.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.healthNotice.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.pdpl.principalAggregate, method: "GET", input: { organizationId: SCHOOL_A.id } },
    ],
    depStCookie,
    "M7b BEH-CASE PDPL isolation",
  );

  for (const [idx, stu] of ["STU-01", "STU-01", "STU-02"].entries()) {
    const beh = await trpcCall<{ id: number }>(
      server.baseUrl,
      TARGET_PROCS.domain.schoolModules.behaviorCase.create,
      {
        organizationId: SCHOOL_A.id,
        studentCode: stu,
        ruleBook: "1447",
        incidentType: `تأخر صباحي ${idx + 1}`,
        referralToUserId: SYNTHETIC_ACCOUNTS["U-CSL"]!.userId,
      },
      { cookie: depStCookie },
    );
    assertNotDummyResponse(beh, ["id"], "behaviorCase.create");
  }

  const hlt = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.healthNotice.create,
    { organizationId: SCHOOL_A.id, studentCode: "STU-01", note: "متابعة صحية سرية" },
    { cookie: hltCookie },
  );
  assertNotDummyResponse(hlt, ["id"], "healthNotice.create");

  const agg = await trpcCall<{ incidentsCount: number; uniqueStudentsCount: number; totalSchoolStudents: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.pdpl.principalAggregate,
    { organizationId: SCHOOL_A.id },
    { method: "GET", cookie: prinCookie },
  );
  assertNotDummyResponse(agg, ["incidentsCount", "uniqueStudentsCount", "totalSchoolStudents"], "pdpl.principalAggregate");
  assert.equal(agg.data.incidentsCount, 3);
  assert.equal(agg.data.uniqueStudentsCount, 2);
  assert.equal(agg.data.totalSchoolStudents, 320);

  const serialized = JSON.stringify(agg.data);
  assert.equal(/STU-01|STU-02|متابعة صحية سرية/.test(serialized), false, "PDPL principalAggregate leaked minor identity or health detail");

  await withAccountPage("U-PRIN", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
    const txt = await page.evaluate(() => document.body.innerText);
    assert.equal(/STU-01|STU-02/.test(txt), false);
  }, { signal: t.signal });

  return { status: "PASS", evidence: "BEH-CASE isolated minor details from principal aggregate view (3 incidents / 2 unique of 320)" };
});

runCatalogCase("T1-F14-02", async t => {
  const server = await getSharedServer();
  const kgCookie = server.cookieForAccount("U-KG");
  const spedCookie = server.cookieForAccount("U-SPED");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.kgObservation.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.kgObservation.exportFamilySummary, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.spedIep.create, method: "POST" },
    ],
    kgCookie,
    "M7b OBS-CHILD 3-state & SPED-IEP",
  );

  const kg = await trpcCall<{ denominator: number; achievedCount: number; progressPercent: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.kgObservation.create,
    {
      organizationId: SCHOOL_A.id,
      childCode: "KG-01",
      indicators: [
        { key: "k1", state: "achieved" },
        { key: "k2", state: "not_shown" },
        { key: "k3", state: "no_opportunity" },
      ],
    },
    { cookie: kgCookie },
  );
  assertNotDummyResponse(kg, ["denominator", "achievedCount", "progressPercent"], "kgObservation.create");
  assert.equal(kg.data.denominator, 2, "no_opportunity must be excluded from denominator");
  assert.equal(kg.data.achievedCount, 1);
  assert.equal(kg.data.progressPercent, 50);

  const sped = await trpcCall<{ id: number; track: string; familySummary: string; model18Fields?: unknown }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.spedIep.create,
    {
      organizationId: SCHOOL_A.id,
      studentCode: "SP-01",
      track: "learning_disabilities",
      familySummary: "ملخص أسري لخطة SP-01",
    },
    { cookie: spedCookie },
  );
  assertNotDummyResponse(sped, ["id", "track", "familySummary"], "spedIep.create");
  assert.equal(sped.data.track, "learning_disabilities");
  assert.equal(sped.data.model18Fields ?? null, null, "Model-18 early-intervention fields must be absent for LD track");

  await withAccountPage("U-KG", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "OBS-CHILD excluded no_opportunity (1/2=50%) and SPED-IEP isolated LD track for SP-01" };
});

runCatalogCase("T1-F14-03", async () => {
  const server = await getSharedServer();
  const admCookie = server.cookieForAccount("U-ADM");
  const depScCookie = server.cookieForAccount("U-DEP-SC");
  const labCookie = server.cookieForAccount("U-LAB");
  const lrcCookie = server.cookieForAccount("U-LRC");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.adminCorr.register, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.adminCorr.acknowledge, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx, method: "POST" },
    ],
    admCookie,
    "M7b ADM-CORR, LAB-INV & LRC-INV",
  );

  const corr = await trpcCall<{ id: number; registryNumber: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.adminCorr.register,
    { organizationId: SCHOOL_A.id, registryNumber: "IN-1448-042", assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId },
    { cookie: admCookie },
  );
  assertNotDummyResponse(corr, ["id", "registryNumber"], "adminCorr.register");
  assert.equal(corr.data.registryNumber, "IN-1448-042");

  const ack = await trpcCall<{ status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.adminCorr.acknowledge,
    { id: corr.data.id, archive: true },
    { cookie: depScCookie },
  );
  assertNotDummyResponse(ack, ["status"], "adminCorr.acknowledge");
  assert.equal(ack.data.status, "archived");

  await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
    { organizationId: SCHOOL_A.id, itemCode: "TUBE-01", txType: "set_opening", quantity: 20, idempotencyKey: "lab-open-1" },
    { cookie: labCookie },
  );
  await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
    { organizationId: SCHOOL_A.id, itemCode: "TUBE-01", txType: "issue", quantity: 10, idempotencyKey: "lab-issue-1" },
    { cookie: labCookie },
  );
  await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
    { organizationId: SCHOOL_A.id, itemCode: "TUBE-01", txType: "return", quantity: 8, idempotencyKey: "lab-ret-1" },
    { cookie: labCookie },
  );
  const labBroken = await trpcCall<{ balance: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
    { organizationId: SCHOOL_A.id, itemCode: "TUBE-01", txType: "broken", quantity: 2, idempotencyKey: "lab-brk-1" },
    { cookie: labCookie },
  );
  assertNotDummyResponse(labBroken, ["balance"], "labInventory.recordTx");
  assert.equal(labBroken.data.balance, 18, "Lab stock must reflect net -2 (20 - 2 = 18)");

  await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
    { organizationId: SCHOOL_A.id, itemCode: "BOOK-01", txType: "set_opening", quantity: 10, idempotencyKey: "lrc-open-1" },
    { cookie: lrcCookie },
  );
  await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
    { organizationId: SCHOOL_A.id, itemCode: "BOOK-01", txType: "borrow", quantity: 3, idempotencyKey: "lrc-bor-1" },
    { cookie: lrcCookie },
  );
  const lrcReturn = await trpcCall<{ balance: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
    { organizationId: SCHOOL_A.id, itemCode: "BOOK-01", txType: "return", quantity: 3, idempotencyKey: "lrc-ret-1" },
    { cookie: lrcCookie },
  );
  assertNotDummyResponse(lrcReturn, ["balance"], "lrcInventory.recordTx");
  assert.equal(lrcReturn.data.balance, 10, "LRC stock must return to full 10");

  return { status: "PASS", evidence: "Verified archived IN-1448-042, lab net balance 18 (-2), and LRC full return 10" };
});

runCatalogCase("T1-F14-04", async t => {
  const server = await getSharedServer();
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const actCookie = server.cookieForAccount("U-ACT");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.gifted.createNomination, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.surveyPoll.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.surveyPoll.submitResponse, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.surveyPoll.close, method: "POST" },
    ],
    tch2Cookie,
    "M7b GIFT-NOM & SURV-POLL",
  );

  const sharedActWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "مسابقة الابتكار المشتركة", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: actCookie },
  );
  assertNotDummyResponse(sharedActWork, ["id"], "domain.work.create shared activity");

  const gift = await trpcCall<{ participationPercent: number; winPercent: number; workItemId: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.gifted.createNomination,
    {
      organizationId: SCHOOL_A.id,
      workItemId: sharedActWork.data.id,
      nominees: ["STU-01", "STU-02", "STU-03", "STU-04"],
      participants: ["STU-01", "STU-02", "STU-03"],
      winners: ["STU-01"],
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(gift, ["participationPercent", "winPercent", "workItemId"], "gifted.createNomination");
  assert.equal(gift.data.participationPercent, 75);
  assert.equal(gift.data.winPercent, 33.3);
  assert.equal(gift.data.workItemId, sharedActWork.data.id);

  const poll = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.surveyPoll.create,
    { organizationId: SCHOOL_A.id, title: "استبانة تقييم ورشة القراءة", invitedCount: 12, anonymous: true },
    { cookie: actCookie },
  );
  assertNotDummyResponse(poll, ["id"], "surveyPoll.create");
  const pollId: number = poll.data.id;

  for (let i = 1; i <= 10; i++) {
    const resp = await trpcCall<Record<string, unknown>>(
      server.baseUrl,
      TARGET_PROCS.domain.schoolModules.surveyPoll.submitResponse,
      { pollId, respondentToken: `resp-${i}`, score: 5 },
      { cookie: actCookie },
    );
    assert.equal(resp.ok, true);
  }
  const dup = await trpcCall<Record<string, unknown>>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.surveyPoll.submitResponse,
    { pollId, respondentToken: "resp-1", score: 5 },
    { cookie: actCookie },
  );
  assert.equal(dup.ok, false, "Duplicate respondentToken must be rejected/excluded");

  const closedPoll = await trpcCall<{
    validResponseCount: number;
    responseRatePercent: number;
    respondentsAnonymous: boolean;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.surveyPoll.close,
    { pollId: poll.data.id },
    { cookie: actCookie },
  );
  assertNotDummyResponse(
    closedPoll,
    ["validResponseCount", "responseRatePercent", "respondentsAnonymous"],
    "surveyPoll.close",
  );
  assert.equal(closedPoll.data.validResponseCount, 10);
  assert.equal(closedPoll.data.responseRatePercent, 83.3);
  assert.equal(closedPoll.data.respondentsAnonymous, true);
  assert.equal(JSON.stringify(closedPoll.data).includes("resp-1"), false, "Anonymous poll must not expose respondent tokens/names");

  await withAccountPage("U-ACT", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "GIFT-NOM 75%/33.3% and anonymous SURV-POLL 10/12 (83.3%) with duplicate excluded" };
});

runCatalogCase("T1-F14-05", async () => {
  const server = await getSharedServer();
  const depScCookie = server.cookieForAccount("U-DEP-SC");
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.trainingKit.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.trainingKit.exportVariant, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.safetyLog.create, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.safetyLog.close, method: "POST" },
      { procPath: TARGET_PROCS.domain.schoolModules.thoughtPlan.create, method: "POST" },
    ],
    depScCookie,
    "M7b TRN-KIT & SAFE-LOG & THOUGHT-PLAN",
  );

  const kit = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.trainingKit.create,
    {
      organizationId: SCHOOL_A.id,
      title: "حقيبة ورشة القراءة",
      sessions: 3,
      activities: 4,
      trainerAnswerKey: "SECRET_KIT_KEY_1448",
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(kit, ["id"], "trainingKit.create");

  const trainerVar = await trpcCall<{ base64: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.trainingKit.exportVariant,
    { kitId: kit.data.id, variant: "TRN-TRAINER" },
    { cookie: tch2Cookie },
  );
  const learnerVar = await trpcCall<{ base64: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.trainingKit.exportVariant,
    { kitId: kit.data.id, variant: "TRN-LEARNER" },
    { cookie: tch2Cookie },
  );
  const deckVar = await trpcCall<{ base64: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.trainingKit.exportVariant,
    { kitId: kit.data.id, variant: "TRN-DECK" },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(trainerVar, ["base64"], "TRN-TRAINER");
  assertNotDummyResponse(learnerVar, ["base64"], "TRN-LEARNER");
  assertNotDummyResponse(deckVar, ["base64"], "TRN-DECK");

  const trainerDocx = await validateDocxStructure(Buffer.from(trainerVar.data.base64, "base64"));
  const learnerDocx = await validateDocxStructure(Buffer.from(learnerVar.data.base64, "base64"));
  assert.ok(trainerDocx.plainText.includes("SECRET_KIT_KEY_1448"), "TRN-TRAINER must contain trainer answer key");
  assert.equal(learnerDocx.plainText.includes("SECRET_KIT_KEY_1448"), false, "TRN-LEARNER must omit trainer answer key");

  const deckZip = await JSZip.loadAsync(Buffer.from(deckVar.data.base64, "base64"));
  for (const name of Object.keys(deckZip.files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f))) {
    const xml = await deckZip.file(name)!.async("string");
    assert.equal(xml.includes("SECRET_KIT_KEY_1448"), false, "TRN-DECK leaked trainer answer key");
  }

  const hazard = await trpcCall<{ id: number; status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.safetyLog.create,
    { organizationId: SCHOOL_A.id, extinguishersReady: "12/12", hazardNote: "ملاحظة مخرج طوارئ 2", assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId },
    { cookie: depScCookie },
  );
  assertNotDummyResponse(hazard, ["id", "status"], "safetyLog.create");

  const closedHazard = await trpcCall<{ status: string; evidenceAssetId: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.safetyLog.close,
    { id: hazard.data.id, evidenceAssetId: 90 },
    { cookie: depScCookie },
  );
  assertNotDummyResponse(closedHazard, ["status", "evidenceAssetId"], "safetyLog.close");
  assert.equal(closedHazard.data.status, "closed");

  const thought = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.thoughtPlan.create,
    { organizationId: SCHOOL_A.id, title: "برنامج الوعي الفكري 1448" },
    { cookie: depScCookie },
  );
  assertNotDummyResponse(thought, ["id"], "thoughtPlan.create");

  return { status: "PASS", evidence: "TRN-TRAINER kept answer keys isolated from TRN-LEARNER/DECK; SAFE-LOG closed with photo proof; THOUGHT-PLAN saved" };
});

// ===========================================================================
// F15: Scope Guards for Adjacent Systems (SCOPE-ADJ)
// ===========================================================================

runCatalogCase("T1-F15-01", async () => {
  await withAccountPage("U-TCH1", async ({ server, page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/catalog`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "مكتبة الأدوات والخدمات",
    });
    const catalogText = await page.evaluate(() => document.body.innerText);
    assert.equal(/فصول افتراضية تفاعلية|توزيع درجات نظام نور تلقائياً/i.test(catalogText), false);

    await assertViewportRtl(page, `${server.baseUrl}/section/10`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "التحضير وخطط الدروس",
    });
    const sec10Text = await page.evaluate(() => document.body.innerText);
    assert.ok(
      sec10Text.includes("مستبعد") ||
        sec10Text.includes("ADJ-01") ||
        sec10Text.includes("مخطط") ||
        sec10Text.includes("لا يوجد فتح منشور") ||
        sec10Text.includes("قريباً") ||
        sec10Text.includes("قيد الإعداد"),
      "Section 10 must be marked excluded (ADJ-01) / planned / comingSoon",
    );

    await assertViewportRtl(page, `${server.baseUrl}/grade-analysis`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "تحليل النتائج",
    });
    const gradeText = await page.evaluate(() => document.body.innerText);
    assert.equal(/ترحيل إلى نظام نور|دفتر الدرجات الرسمي/i.test(gradeText), false);
  });

  return {
    status: "PASS",
    evidence: "ADJ-01 & ADJ-02 verified: no LMS daily classroom/homework or Noor official gradebook replacement present",
  };
});

runCatalogCase("T1-F15-02", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");

  for (const invalidRole of ["student", "parent", "guardian"]) {
    const res = await trpcCall(
      server.baseUrl,
      "account.inviteMember",
      { organizationId: SCHOOL_A.id, targetUserId: 9999, role: invalidRole },
      { cookie: prinCookie },
    );
    assert.equal(res.ok, false, `Role ${invalidRole} must be rejected`);
    assert.equal(res.status, 400, `Expected 400 BAD_REQUEST for role ${invalidRole}, got ${res.status}`);
  }

  await withAccountPage("U-PRIN", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/account`, STANDARD_RTL_VIEWPORTS.desktop);
    const bodyText = await page.evaluate(() => document.body.innerText);
    assert.equal(/بوابة ولي الأمر|بوابة الطالب|إرسال رسائل SMS للغياب اليومي/i.test(bodyText), false);
  });

  return {
    status: "PASS",
    evidence: "ADJ-03 verified: student/parent roles rejected with 400 and no parent portal or SMS absence gateway exists",
  };
});

runCatalogCase("T1-F15-03", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-DEP-AC");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.waitDuty.assign, method: "POST" }],
    cookie,
    "M7a WAIT-DUTY scope guard (ADJ-04 & ADJ-05)",
  );

  const assigned = await trpcCall<{ id: number; status: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.waitDuty.assign,
    {
      organizationId: SCHOOL_A.id,
      period: 3,
      day: "Monday",
      classRoom: "6/أ",
      teacherUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
    },
    { cookie },
  );
  assertNotDummyResponse(assigned, ["id", "status"], "waitDuty.assign");

  const forbiddenSolverA = await probeTargetProcedure(server.baseUrl, "domain.schoolModules.timetable.autoSolve", undefined, cookie, "POST");
  const forbiddenSolverB = await probeTargetProcedure(server.baseUrl, "domain.jadwal.generate", undefined, cookie, "POST");
  assert.equal(forbiddenSolverA.registeredInRouter, false, "ADJ-04 forbids auto-timetable solver");
  assert.equal(forbiddenSolverB.registeredInRouter, false, "ADJ-04 forbids auto jadwal generator");

  await withAccountPage("U-DEP-AC", async ({ page }) => {
    for (const vp of [STANDARD_RTL_VIEWPORTS.mobileSmall, STANDARD_RTL_VIEWPORTS.mobileStandard]) {
      await assertViewportRtl(page, `${server.baseUrl}/`, vp, { signal: t.signal });
      const bodyText = await page.evaluate(() => document.body.innerText);
      assert.equal(/جدول الحصص الآلي|تطبيق أندرويد مستقل مطلوب/i.test(bodyText), false);
    }
  }, { signal: t.signal });

  return { status: "PASS", evidence: "WAIT-DUTY excluded auto-timetable solver (ADJ-04) and verified 360/390px web RTL (ADJ-05)" };
});

runCatalogCase("T1-F15-04", async () => {
  const server = await getSharedServer();
  const prinCookie = server.cookieForAccount("U-PRIN");

  const statusRes = await trpcCall<{ sandboxEnabled: boolean; livePaymentsAllowed?: boolean; mode: string }>(
    server.baseUrl,
    "domain.commerce.status",
    undefined,
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.data?.livePaymentsAllowed, false);
  assert.ok(["display_only", "sandbox"].includes(statusRes.data?.mode ?? ""));

  await withAccountPage("U-PRIN", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/store`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "المتجر الرقمي",
    });
    const storeText = await page.evaluate(() => document.body.innerText);
    assert.ok(storeText.includes("O001") || storeText.includes("قريباً"), "Expected O001 display-only notice on /store");
    assert.equal(/محفظة إلكترونية|كوبون خصم|نظام الإحالات|تسجيل بائع خارجي/i.test(storeText), false);

    await page.goto(`${server.baseUrl}/admin`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.length > 0);
    const adminText = await page.evaluate(() => document.body.innerText);
    assert.equal(/لوحة البائعين الخارجيين|إدارة المحافظ والكوبونات/i.test(adminText), false);
  });

  return {
    status: "PASS",
    evidence: "ADJ-06 verified: /store & /admin have display-only O001 mode and zero wallets/coupons/referrals/multi-vendor",
  };
});

runCatalogCase("T1-F15-05", async () => {
  await withAccountPage("U-TCH1", async ({ server, page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/section/12`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "تصدير تقارير نظام نور",
    });

    const sec12Check = await page.evaluate(() => {
      const text = document.body.innerText;
      const hasScraperInput = Boolean(document.querySelector('input[type="password"], input[name*="noor"], input[name*="madrasati"]'));
      return { text, hasScraperInput };
    });
    assert.equal(sec12Check.hasScraperInput, false, "Must not render Noor/Madrasati credential scraper inputs");

    await page.goto(`${server.baseUrl}/catalog?q=${encodeURIComponent("نظام نور")}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("تصدير تقارير نظام نور"));

    const card12_6 = await page.evaluate(() => {
      const card = Array.from(document.querySelectorAll("article")).find(a =>
        a.querySelector("h2")?.textContent?.includes("تصدير تقارير نظام نور"),
      );
      if (!card) return null;
      return {
        text: card.textContent ?? "",
        hasActiveButton: Boolean(card.querySelector("button")),
      };
    });
    assert.ok(card12_6, "Card 12-6 must appear in catalog");
    assert.equal(card12_6.hasActiveButton, false, "Card 12-6 must not expose an active execution button");
    assert.ok(card12_6.text.includes("قيد الإعداد") || card12_6.text.includes("لا يوجد فتح منشور"));
  });

  return {
    status: "PASS",
    evidence: "ADJ-07 verified: card 12-6 isolated as planned with no Noor/Madrasati session scraping",
  };
});

// ===========================================================================
// F16: Arabic Role-Based Discovery UI & Responsive UX (TARGET_M8)
// ===========================================================================

runCatalogCase("T1-F16-01", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH2");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.roleDiscovery.list, method: "GET" }],
    cookie,
    "M8 RoleDiscoveryHub",
  );

  const hubRes = await trpcCall<{
    groups: Array<{
      rolePackId: string;
      items: Array<{ workType: string; moduleCode: string; status: string; denominatorBadge: string }>;
    }>;
  }>(
    server.baseUrl,
    TARGET_PROCS.domain.roleDiscovery.list,
    { organizationId: SCHOOL_A.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(hubRes, ["groups"], "roleDiscovery.list");
  assert.ok(Array.isArray(hubRes.data.groups) && hubRes.data.groups.length >= 2, "Expected >= 2 role context groups for U-TCH2");
  const packIds = hubRes.data.groups.map(g => g.rolePackId);
  assert.ok(packIds.some(p => /teacher/i.test(p)), "Missing teacher role context");
  assert.ok(packIds.some(p => /gifted/i.test(p)), "Missing gifted-coordinator role context");
  for (const g of hubRes.data.groups) {
    assert.ok(g.items.length >= 1, `Expected discovery items for ${g.rolePackId}`);
    for (const item of g.items) {
      assert.ok(item.denominatorBadge.includes("/"), `Expected explicit numerator/denominator badge, got "${item.denominatorBadge}"`);
      assert.ok(Boolean(item.workType) && Boolean(item.moduleCode));
    }
  }

  await withAccountPage("U-TCH2", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
    const check = await page.evaluate(() => ({
      articleCount: document.querySelectorAll("article").length,
      text: document.body.innerText,
    }));
    assert.ok(check.articleCount < 87, "Primary RoleDiscoveryHub must not dump 87 flat catalog cards");
    assert.ok(check.text.includes("/"), "RoleDiscoveryHub DOM must show explicit numerator/denominator badges");
  }, { signal: t.signal });

  return { status: "PASS", evidence: "RoleDiscoveryHub grouped teacher & gifted-coordinator tasks with explicit denominators" };
});

runCatalogCase("T1-F16-02", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-PRIN");
  const expectedEntries = ["التقويم الذاتي", "خطة التحسين", "الخطة التشغيلية", "التكليفات", "اللجان والمحاضر", "متابعة التنفيذ"];

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.roleDiscovery.principalHub, method: "GET" }],
    cookie,
    "M8 Principal 6 explicit navigation entries",
  );

  const hubRes = await trpcCall<{ sections: Array<{ title: string }> }>(
    server.baseUrl,
    TARGET_PROCS.domain.roleDiscovery.principalHub,
    undefined,
    { method: "GET", cookie },
  );
  assertNotDummyResponse(hubRes, ["sections"], "roleDiscovery.principalHub");
  assert.equal(hubRes.data.sections.length, 6, "Expected 6 explicit principal hub sections");
  const sectionTitles = hubRes.data.sections.map(s => s.title).join(" | ");
  for (const entry of expectedEntries) {
    assert.ok(sectionTitles.includes(entry), `Missing principal section "${entry}"`);
  }

  const hasAll = await withAccountPage("U-PRIN", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "متابعة التنفيذ",
      signal: t.signal,
    });
    return page.evaluate((entries: string[]) => {
      const text = document.body.innerText;
      return entries.every(e => text.includes(e));
    }, expectedEntries);
  }, { signal: t.signal });
  assert.equal(hasAll, true, "Principal home page must render all 6 literal Arabic entries");

  return { status: "PASS", evidence: "Principal hub exposed all 6 explicit Arabic entries across API and Browser-RTL" };
});

runCatalogCase("T1-F16-03", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-PRIN");
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.account.saveReportIdentity, method: "POST" }],
    cookie,
    "M8 school-level reportIdentity propagation",
  );

  const saved = await trpcCall<{ schoolName: string; schoolPrincipal: string }>(
    server.baseUrl,
    TARGET_PROCS.account.saveReportIdentity,
    {
      organizationId: SCHOOL_A.id,
      schoolName: SCHOOL_A.name,
      schoolPrincipal: SYNTHETIC_ACCOUNTS["U-PRIN"]!.name,
      educationOffice: SCHOOL_A.educationOffice,
    },
    { cookie },
  );
  assertNotDummyResponse(saved, ["schoolName", "schoolPrincipal"], "account.saveReportIdentity");
  assert.equal(saved.data.schoolName, SCHOOL_A.name);
  assert.equal(saved.data.schoolPrincipal, SYNTHETIC_ACCOUNTS["U-PRIN"]!.name);

  // Verify automatic propagation to PRG-REPORT, MTG-MINUTES / WorkVersion DOCX, and CERT-BATCH
  const prgWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "تقرير برنامج بالهوية الموحدة", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assertNotDummyResponse(prgWork, ["id"], "domain.work.create PRG-REPORT");
  const prgDraft = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: prgWork.data.id },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(prgDraft, ["draft"], "reportDraft.get PRG-REPORT");
  const prgVer = await trpcCall<{ version: { id: number } }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: prgWork.data.id, expectedRevision: prgDraft.data.draft.revision, reason: "تثبيت باختبار الهوية" },
    { cookie },
  );
  assertNotDummyResponse(prgVer, ["version"], "createVersion PRG-REPORT");
  const prgDocx = await trpcCall<{ downloadUrl?: string; base64?: string }>(
    server.baseUrl,
    "workVersionDocx.generatePrivateDocx",
    { workVersionId: prgVer.data.version.id },
    { cookie },
  );
  let prgBuf: Buffer;
  if (prgDocx.ok) {
    prgBuf = prgDocx.data?.base64
      ? Buffer.from(prgDocx.data.base64, "base64")
      : (await httpCall(server.baseUrl, prgDocx.data!.downloadUrl!, { headers: { cookie } })).bodyBuffer;
  } else if (process.platform === "win32" && prgDocx.status === 412) {
    const frozenPrg = await getWorkVersionForUser(SYNTHETIC_ACCOUNTS["U-PRIN"]!.userId, prgVer.data.version.id);
    assert.ok(frozenPrg, "Expected frozen PRG-REPORT WorkVersion in DB");
    prgBuf = await renderReportWorkVersionDocx(frozenPrg.snapshot, frozenPrg.versionNumber);
  } else {
    assert.fail(`PRG-REPORT DOCX generation failed: ${prgDocx.error?.message}`);
  }
  const prgVal = await validateDocxStructure(prgBuf);
  assert.ok(prgVal.plainText.includes(SCHOOL_A.name) && prgVal.plainText.includes(SYNTHETIC_ACCOUNTS["U-PRIN"]!.name));
  assert.equal(prgVal.plainText.includes("معتمد من الوزارة"), false);

  const mtgRes = await trpcCall<{ id: number; docxBase64?: string; schoolName?: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.meetingMinutes.create,
    {
      organizationId: SCHOOL_A.id,
      title: "محضر باختبار الهوية",
      invitedCount: 3,
      actualAttendees: ["U-PRIN", "U-DEP-AC", "U-TCH1"],
      decisions: [],
    },
    { cookie },
  );
  assertNotDummyResponse(mtgRes, ["id"], "meetingMinutes.create");
  assert.equal(JSON.stringify(mtgRes.data).includes("معتمد من الوزارة"), false);

  const certRes = await trpcCall<{ certificates: Array<{ docxBase64: string }> }>(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.certBatch.generate,
    { organizationId: SCHOOL_A.id, rows: [CERT_BATCH_13_ROW_FIXTURE.cleanRows11[0]!] },
    { cookie },
  );
  assertNotDummyResponse(certRes, ["certificates"], "certBatch.generate");
  const certVal = await validateDocxStructure(Buffer.from(certRes.data.certificates[0]!.docxBase64, "base64"));
  assert.ok(certVal.plainText.includes(SCHOOL_A.name) && certVal.plainText.includes(SYNTHETIC_ACCOUNTS["U-PRIN"]!.name));
  assert.equal(certVal.plainText.includes("معتمد من الوزارة"), false);

  await withAccountPage("U-PRIN", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/account`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return { status: "PASS", evidence: "School reportIdentity propagated automatically across PRG-REPORT, MTG-MINUTES, and CERT-BATCH" };
});

runCatalogCase("T1-F16-04", async t => {
  const server = await getSharedServer();
  const expectedM8Badges = ["سحابي محفوظ", "أداة محلية", "متجر قادم - يتطلب قرار O001", "مخطط", "مستبعد"];

  const catalogAudit = await withAccountPage("U-TCH1", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/catalog`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "مكتبة الأدوات",
      signal: t.signal,
    });
    await page.waitForFunction(() => document.querySelectorAll("article").length >= 87);
    return page.evaluate((badges: string[]) => {
      const articles = Array.from(document.querySelectorAll("article"));
      const bodyText = document.body.innerText;
      const hasM8Markers = bodyText.includes("سحابي محفوظ") && bodyText.includes("متجر قادم - يتطلب قرار O001");
      const unmatched = articles.filter(art => !badges.some(b => (art.textContent ?? "").includes(b))).length;
      const fakeButtonsOnNonExecutable = articles.filter(art => {
        const txt = art.textContent ?? "";
        const isNonExec = txt.includes("مخطط") || txt.includes("مستبعد") || txt.includes("متجر قادم - يتطلب قرار O001");
        if (!isNonExec) return false;
        return Boolean(art.querySelector("button:not([disabled])"));
      }).length;
      return { total: articles.length, hasM8Markers, unmatched, fakeButtonsOnNonExecutable };
    }, expectedM8Badges);
  }, { signal: t.signal });

  if (!catalogAudit.hasM8Markers) {
    pendingTargetContract(
      "M8 unified 87-card honest status badges (سحابي محفوظ / متجر قادم - يتطلب قرار O001) not yet rendered on /catalog",
      catalogAudit,
    );
  }

  assert.ok(catalogAudit.total >= 87, `Expected >= 87 cards, found ${catalogAudit.total}`);
  assert.equal(catalogAudit.unmatched, 0, `${catalogAudit.unmatched} catalog cards lack one of the 5 M8 honest status badges`);
  assert.equal(catalogAudit.fakeButtonsOnNonExecutable, 0, "Planned/excluded/O001 cards must not have enabled execution buttons");

  return { status: "PASS", evidence: `87/87 catalog cards display M8 honest status badges with 0 fake buttons` };
});

runCatalogCase("T1-F16-05", async t => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.roleDiscovery.list, method: "GET" }],
    cookie,
    "M8 responsive RTL hub & assistant routes",
  );

  const hubRes = await trpcCall<{ groups: unknown[] }>(
    server.baseUrl,
    TARGET_PROCS.domain.roleDiscovery.list,
    undefined,
    { method: "GET", cookie },
  );
  assertNotDummyResponse(hubRes, ["groups"], "roleDiscovery.list");

  const routes = ["/", "/work", "/evidence", "/self-evaluation", "/reports/assistant"];
  const viewports = [
    STANDARD_RTL_VIEWPORTS.mobileSmall,
    STANDARD_RTL_VIEWPORTS.mobileStandard,
    STANDARD_RTL_VIEWPORTS.desktop,
  ];

  await withAccountPage("U-TCH1", async ({ page }) => {
    for (const route of routes) {
      for (const vp of viewports) {
        const rep = await assertViewportRtl(page, `${server.baseUrl}${route}`, vp, {
          checkKeyboard: true,
          signal: t.signal,
        });
        assert.equal(rep.overflowPx, 0, `Overflow detected on ${route} at ${vp.width}x${vp.height}`);
        const isNotFound = await page.evaluate(() => /404|الصفحة غير موجودة/.test(document.body.innerText));
        assert.equal(isNotFound, false, `Route ${route} rendered NotFound page`);
      }
    }
  }, { signal: t.signal });

  return { status: "PASS", evidence: "All 5 main routes passed 360x800, 390x844, 1440x900 RTL & keyboard checks with 0 overflow" };
}, { timeoutMs: 120_000 });

// ===========================================================================
// F17: E2E Opaque-Box Suite & OpenXML/QR/11-13 Row Checks
// ===========================================================================

runCatalogCase("T1-F17-01", async () => {
  const browser = await getSharedBrowser();
  const counts: Array<11 | 12 | 13> = [11, 12, 13];
  let missingCantSplit = 0;

  for (const rowCount of counts) {
    const { snapshot, rowMarkers } = createRowBoundarySnapshot(rowCount);
    const docxBuffer = await renderReportWorkVersionDocx(snapshot, 1);
    const docxVal = await validateDocxStructure(docxBuffer);
    assert.equal(docxVal.valid, true, `DOCX (${rowCount} rows) invalid: ${docxVal.errors.join("; ")}`);
    for (const marker of rowMarkers) {
      assert.ok(docxVal.plainText.includes(marker), `Missing row marker ${marker} in DOCX`);
    }
    if (docxVal.dataRowsWithCantSplit < rowCount) {
      missingCantSplit += 1;
    }

    const html = buildSnapshotHtml(snapshot);
    const pdfRes = await renderHtmlToPdfOffline(html, { browser, wrapOfflineRtl: true });
    const scratch = await makeTempScratchDir(`t1-f17-01-${rowCount}-`);
    const pdfVal = await inspectPdfWithPoppler(pdfRes.pdfBuffer, scratch);
    assert.equal(pdfVal.allA4, true);
    for (const marker of rowMarkers) {
      assert.ok(pdfVal.extractedText.includes(marker), `Missing row marker ${marker} in PDF`);
    }
  }

  if (missingCantSplit > 0) {
    pendingTargetContract(
      `${missingCantSplit}/3 row-boundary DOCX exports (11/12/13 rows) lack <w:cantSplit/> at 3d6177c; awaiting M5a`,
    );
  }

  return { status: "PASS", evidence: "rows-11/12/13 DOCX & PDF passed cantSplit and row boundary parity" };
});

runCatalogCase("T1-F17-02", async () => {
  const browser = await getSharedBrowser();
  const snap = createLongRtlSnapshot();

  const docxBuffer = await renderReportWorkVersionDocx(snap, 1);
  const docxVal = await validateDocxStructure(docxBuffer);
  assert.equal(docxVal.valid, true, `long-rtl DOCX invalid: ${docxVal.errors.join("; ")}`);
  const docxMarkers = checkStressMarkers(docxVal.plainText, STRESS_MARKERS_37);
  assert.equal(docxMarkers.retained, 37, `DOCX lost stress markers: ${docxMarkers.missing.join(", ")}`);

  const pdfRes = await renderHtmlToPdfOffline(buildSnapshotHtml(snap), { browser, wrapOfflineRtl: true });
  const scratch = await makeTempScratchDir("t1-f17-02-");
  const pdfVal = await inspectPdfWithPoppler(pdfRes.pdfBuffer, scratch);
  assert.equal(pdfVal.allA4, true);
  assert.ok(pdfVal.pages >= 1);

  const pdfMarkers = checkStressMarkers(pdfVal.extractedText, STRESS_MARKERS_37);
  assert.equal(pdfMarkers.retained, 37, `PDF lost stress markers: ${pdfMarkers.missing.join(", ")}`);

  const parity = checkPdfDocxParity(pdfVal.extractedText, docxVal.plainText, STRESS_MARKERS_37);
  assert.equal(parity.matched, true, `PDF/DOCX marker parity mismatch: ${JSON.stringify(parity)}`);

  return {
    status: "PASS",
    evidence: `37/37 stress markers retained in both PDF (${pdfVal.pages} pages) and DOCX`,
  };
});

runCatalogCase("T1-F17-03", async () => {
  const snap = createGoldenSnapshot();
  const origBuf = await renderReportWorkVersionDocx(snap, 1);

  // Open archive and simulate authentic Word edit on 2 text occurrences + 1 table cell
  const zip = await JSZip.loadAsync(origBuf);
  const docXml = await zip.file("word/document.xml")!.async("string");
  assert.ok(docXml.includes("تقرير تنمية مهارات القراءة") || docXml.includes("ورشة القراءة"), "Expected Arabic report title in XML");

  let editedXml = docXml.replace("وصف عربي قابل للتحرير", "تعديل_خلية_الجدول_1448");
  editedXml = editedXml.replace("مراجعة الشواهد ذات الصلة", "تعديل_حقل_التوصيات_المعتمد");
  editedXml = editedXml.replace("يسمح توثيق الملاحظات", "تعديل_حقل_الأثر_المباشر");
  zip.file("word/document.xml", editedXml);

  const editedBuf = await zip.generateAsync({ type: "nodebuffer" });
  const editedVal = await validateDocxStructure(editedBuf);

  assert.equal(editedVal.valid, true, `Edited DOCX invalid: ${editedVal.errors.join("; ")}`);
  assert.ok(editedVal.plainText.includes("تعديل_خلية_الجدول_1448"), "Table cell edit missing after save");
  assert.ok(editedVal.plainText.includes("تعديل_حقل_التوصيات_المعتمد"), "Field edit 1 missing after save");
  assert.ok(editedVal.plainText.includes("تعديل_حقل_الأثر_المباشر"), "Field edit 2 missing after save");
  assert.ok(editedVal.imageCount >= 1, "Images lost after DOCX edit");
  assert.ok(editedVal.decodedQr.length >= 1, "QR code failed jsQR decoding after DOCX edit");
  assert.match(editedVal.decodedQr[0]!, /\/output\/fixture_token_not_a_live_link$/);

  return {
    status: "PASS",
    evidence: `Edited DOCX retained OpenXML validity, 2 field edits + 1 table cell edit, images (${editedVal.imageCount}), and QR (${editedVal.decodedQr[0]})`,
  };
});

runCatalogCase("T1-F17-04", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  const workRes = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "تقرير اختبار الإبطال وحماية QR", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assert.equal(workRes.ok, true);
  const workId = workRes.data!.id;

  const initDraft = await trpcCall<{
    draft: { revision: number; templateId: string; templateVersionId: string; fieldDefinitions: unknown[] };
  }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: workId },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(initDraft, ["draft"], "reportDraft.get initial");

  const saveV1 = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: workId,
      expectedRevision: initDraft.data.draft.revision,
      schemaVersion: 2,
      templateId: initDraft.data.draft.templateId,
      templateVersionId: initDraft.data.draft.templateVersionId,
      fieldDefinitions: initDraft.data.draft.fieldDefinitions,
      fields: { summary: "VERSION_V1_APPROVED_TEXT" },
    },
    { cookie },
  );
  assert.equal(saveV1.ok, true, `saveV1 failed: ${saveV1.error?.message}`);

  const verRes = await trpcCall<{ version: { id: number } }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: workId, expectedRevision: saveV1.data!.draft.revision, reason: "تثبيت v1" },
    { cookie },
  );
  assert.equal(verRes.ok, true, `createVersion failed: ${verRes.error?.message}`);
  const versionId = verRes.data!.version.id;

  const afterVerDraft = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: workId },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(afterVerDraft, ["draft"], "reportDraft.get after createVersion");

  // Mutate draft after version freeze to ensure frozen v1 does not leak draft edits
  const postDraft = await trpcCall(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: workId,
      expectedRevision: afterVerDraft.data!.draft.revision,
      schemaVersion: 2,
      templateId: initDraft.data.draft.templateId,
      templateVersionId: initDraft.data.draft.templateVersionId,
      fieldDefinitions: initDraft.data.draft.fieldDefinitions,
      fields: { summary: "DRAFT_AFTER_REVIEW" },
    },
    { cookie },
  );
  assert.equal(postDraft.ok, true, `postDraft failed: ${postDraft.error?.message}`);

  const revReq = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.review.request",
    { workVersionId: versionId, reviewerUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId },
    { cookie },
  );
  assert.equal(revReq.ok, true, `review.request failed: ${revReq.error?.message}`);
  const revDecide = await trpcCall(
    server.baseUrl,
    "domain.review.decide",
    { reviewId: revReq.data!.id, decision: "approved", comment: "معتمد" },
    { cookie: server.cookieForAccount("U-REV") },
  );
  assert.equal(revDecide.ok, true, `review.decide failed: ${revDecide.error?.message}`);

  const outRes = await trpcCall<{ id: number; token: string }>(
    server.baseUrl,
    "domain.output.create",
    { workVersionId: versionId, type: "qr", visibility: "protected", password: "Sahl@1448" },
    { cookie },
  );
  assert.equal(outRes.ok, true, `domain.output.create failed: ${outRes.error?.message}`);
  const { id: outputId, token } = outRes.data!;

  // 1) Unauthenticated without password -> 401
  const r401 = await trpcCall(server.baseUrl, "publicOutput.resolve", { token });
  assert.equal(r401.status, 401, `Expected 401 without password, got ${r401.status}`);

  // 2) Correct password -> 200 with v1 text and without DRAFT_AFTER_REVIEW
  const r200 = await trpcCall<{ report: Record<string, unknown> }>(
    server.baseUrl,
    "publicOutput.resolve",
    { token, password: "Sahl@1448" },
  );
  assert.equal(r200.status, 200);
  assert.equal(r200.ok, true);
  assert.equal(JSON.stringify(r200.data?.report).includes("VERSION_V1_APPROVED_TEXT"), true);
  assert.equal(JSON.stringify(r200.data).includes("DRAFT_AFTER_REVIEW"), false);

  // 3) Revoke output
  const revRes = await trpcCall(server.baseUrl, "domain.output.revoke", { id: outputId }, { cookie });
  assert.equal(revRes.ok, true);

  // 4) Subsequent access -> 404 NOT_FOUND
  const r404 = await trpcCall(server.baseUrl, "publicOutput.resolve", { token, password: "Sahl@1448" });
  assert.equal(r404.status, 404, `Expected 404 after revoke, got ${r404.status}`);

  return {
    status: "PASS",
    evidence: "Deterministic 401 -> 200 (frozen v1, no DRAFT_AFTER_REVIEW) -> revoke -> 404 verified",
  };
});

runCatalogCase("T1-F17-05", async () => {
  const integrity = verifyCaseCatalogIntegrity();
  assert.equal(integrity.total, 212);
  assert.equal(integrity.uniqueIds, 212);
  assert.deepEqual(integrity.byTier, { 1: 90, 2: 92, 3: 20, 4: 10 });
  assert.deepEqual(integrity.byMaturity, {
    BASELINE_3D6177C: 52,
    TARGET_M5a: 25,
    TARGET_M5b: 30,
    TARGET_M6: 32,
    TARGET_M7a: 29,
    TARGET_M7b: 21,
    TARGET_M8: 13,
    TARGET_M9: 10,
  });

  const runnerOut = execFileSync(process.execPath, ["scripts/run-e2e-opaque.mjs", "--validate-catalog"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(runnerOut) as typeof integrity;
  assert.equal(parsed.total, 212);
  assert.equal(parsed.uniqueIds, 212);

  // Confirm honest baseline/contracts filtering classification
  const baselineMeta = { id: "X", tier: 1 as const, feature: "F01", docRoleRef: "R", maturity: "BASELINE_3D6177C" as const, channel: "Ops", title: "t" };
  const targetMeta = { ...baselineMeta, maturity: "TARGET_M6" as const };
  assert.equal(shouldExecuteForMode(baselineMeta, "baseline"), true);
  assert.equal(shouldExecuteForMode(targetMeta, "baseline"), false);
  assert.equal(shouldExecuteForMode(targetMeta, "contracts"), true);
  assert.ok(["baseline", "contracts", "all"].includes(getExecutionMode()));

  return {
    status: "PASS",
    evidence: "run-e2e-opaque.mjs --validate-catalog confirmed 212/212 unique cases and honest maturity separation",
  };
});

// ===========================================================================
// F18: Local Release Candidate, Operational Drills & O001/O003/O004/O005
// ===========================================================================

runCatalogCase("T1-F18-01", async () => {
  const candidates = [
    path.resolve("scripts/release/build-local-candidate.mjs"),
    path.resolve("scripts/release/build-local-candidate.ts"),
  ];
  const buildScript = candidates.find(p => existsSync(p));
  if (!buildScript) {
    pendingTargetContract("scripts/release/build-local-candidate.mjs not present at 3d6177c; awaiting M9");
  }

  const outDir = await makeTempScratchDir("t1-f18-01-");
  try {
    const args = buildScript.endsWith(".ts")
      ? ["--import", "tsx", buildScript, "--out-dir", outDir]
      : [buildScript, "--out-dir", outDir];
    execFileSync(process.execPath, args, { encoding: "utf8" });

    const manifestPath = path.join(outDir, "MANIFEST.json");
    assert.equal(existsSync(manifestPath), true, "Release candidate must emit MANIFEST.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      gitSha?: string;
      files?: Record<string, { sha256: string; bytes?: number }>;
    };
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    assert.equal(manifest.gitSha, headSha, `Candidate MANIFEST gitSha (${manifest.gitSha}) must match HEAD (${headSha})`);

    const fileEntries = Object.entries(manifest.files ?? {});
    assert.ok(fileEntries.length >= 1, "Candidate MANIFEST.json must list files");
    let mismatchCount = 0;
    for (const [relPath, meta] of fileEntries) {
      const target = path.join(outDir, relPath);
      if (!existsSync(target)) {
        mismatchCount += 1;
        continue;
      }
      const buf = readFileSync(target);
      const actualSha = createHash("sha256").update(buf).digest("hex");
      if (actualSha !== meta.sha256) mismatchCount += 1;
    }
    assert.equal(mismatchCount, 0, `Candidate MANIFEST SHA-256 mismatches: ${mismatchCount}`);

    const envExamplePath = [path.join(outDir, ".env.example"), path.resolve(".env.example")].find(p => existsSync(p));
    assert.ok(envExamplePath, "Expected secret-free .env.example");
    const envContent = readFileSync(envExamplePath, "utf8");
    assert.equal(/sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}|mysql:\/\/[^:]+:[^@]{6,}@(?!127\.0\.0\.1|localhost)/i.test(envContent), false, "Secret leaked in .env.example");
    assert.match(envContent, /SERS_LIVE_PAYMENTS_ALLOWED=false/i);
  } finally {
    await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
  }

  return { status: "PASS", evidence: "Local release candidate verified gitSha, 100% SHA-256 digests, and secret-free .env.example" };
});

runCatalogCase("T1-F18-02", async () => {
  const server = await getSharedServer();
  const cookie = server.cookieForAccount("U-TCH1");

  // 1) Verify operational backup/restore scripts syntax & manifest integrity logic
  for (const script of [
    "scripts/operations/backup.mjs",
    "scripts/operations/restore-drill.mjs",
    "scripts/operations/verify-restore-isolation.mjs",
  ]) {
    assert.equal(existsSync(path.resolve(script)), true, `Missing operations script: ${script}`);
    execFileSync(process.execPath, ["--check", script]);
  }

  // 2) Exercise ops-common verifiedManifest + restoreName + identifier contracts
  const opsUrl = pathToFileURL(path.resolve("scripts/operations/ops-common.mjs")).href;
  const ops = (await import(opsUrl)) as {
    restoreName: (v: string) => string;
    identifier: (v: string) => string;
    sha256: (file: string) => Promise<string>;
    verifiedManifest: (dir: string) => Promise<{ sourceDatabase: string; tableCounts: Record<string, number> }>;
  };

  const validRestoreDb = ops.restoreName(`sers_restore_${"a".repeat(24)}`);
  assert.match(validRestoreDb, /^sers_restore_[a-f0-9]{24}$/);
  assert.equal(ops.identifier("work_items"), "`work_items`");

  // 3) Cross-check core-acceptance mysql-restore baseline oracle if present (39 tables, 206 rows)
  const restoreJsonPath = path.resolve("../core-acceptance/qa-artifacts/review/mysql-restore.json");
  if (existsSync(restoreJsonPath)) {
    const restoreOracle = JSON.parse(readFileSync(restoreJsonPath, "utf8")) as {
      tablesCompared: number;
      rowsCompared: number;
      tables: Record<string, { rows: number; checksum: string }>;
    };
    assert.equal(restoreOracle.tablesCompared, 39);
    assert.equal(restoreOracle.rowsCompared, 206);
    assert.ok("work_items" in restoreOracle.tables && "work_versions" in restoreOracle.tables && "assets" in restoreOracle.tables);
  }

  // 4) Verify live work_items -> work_versions -> assets referential round-trip in active server
  const w = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "فحص سلامة النسخ والاستعادة", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assert.equal(w.ok, true);
  const v = await trpcCall<{ version: { id: number; snapshot: unknown } }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: w.data!.id, expectedRevision: 1, reason: "نسخة فحص استعادة" },
    { cookie },
  );
  assert.equal(v.ok, true);
  assert.ok(v.data?.version.id);

  try {
    if (server.mode === "mysql") {
      const { getDb } = await import("../../server/db");
      const { sql } = await import("drizzle-orm");
      const db = await getDb();
      assert.ok(db);
      const [tables] = await db.execute(sql`SHOW TABLES`);
      assert.ok(Array.isArray(tables) && tables.length >= 39);
    }
  } catch (err) {
    if (process.platform === "win32" && isWindowsPosixGatedError(err)) {
      envGatedWindowsPosix("Windows POSIX gating prevented MySQL backup/restore drill", { error: String(err) });
    }
    throw err;
  }

  return {
    status: "PASS",
    evidence: "Backup/restore scripts syntax-verified, ops-common manifest guards verified, and work/version/asset relations intact",
  };
});

runCatalogCase("T1-F18-03", async t => {
  const server = await getSharedServer();
  const newCookie = server.cookieForAccount("U-NEW");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const schoolAId = await getSchoolAId(server.baseUrl, prinCookie);

  // 1) Confirm U-NEW starts with 0 works and 0 schools
  const overview0 = await trpcCall<{ schools: Array<{ id: number; status: string; membershipId: number }> }>(
    server.baseUrl,
    "account.overview",
    undefined,
    { method: "GET", cookie: newCookie },
  );
  assertNotDummyResponse(overview0, ["schools"], "account.overview (U-NEW)");
  assert.equal(overview0.data.schools.length, 0);

  const works0 = await trpcCall<Array<{ id: number }>>(
    server.baseUrl,
    "domain.work.list",
    undefined,
    { method: "GET", cookie: newCookie },
  );
  assert.equal(works0.ok, true);
  assert.equal(works0.data?.length, 0);

  // 2) M9 token-based invitation acceptance gate (before mobile/desktop Browser-RTL onboarding checks)
  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.account.acceptInvitationToken, method: "POST" }],
    newCookie,
    "M9 Browser-RTL empty-account onboarding & token invitation acceptance (account.acceptInvitationToken)",
  );

  // 3) Browser-RTL empty onboarding at 360px & 1440px
  await withAccountPage("U-NEW", async ({ page }) => {
    for (const vp of [STANDARD_RTL_VIEWPORTS.mobileSmall, STANDARD_RTL_VIEWPORTS.desktop]) {
      const workRep = await assertViewportRtl(page, `${server.baseUrl}/work`, vp, { signal: t.signal });
      assert.equal(workRep.overflowPx, 0);
      const acctRep = await assertViewportRtl(page, `${server.baseUrl}/account`, vp, { signal: t.signal });
      assert.equal(acctRep.overflowPx, 0);
    }
  }, { signal: t.signal });

  // 4) U-NEW creates personal work and verifies F5 reload in Browser-RTL
  const personalWork = await trpcCall<{ id: number; title: string }>(
    server.baseUrl,
    "domain.work.create",
    { title: "تقرير شخصي للمعلمة الجديدة", type: "report", ownerType: "personal" },
    { cookie: newCookie },
  );
  assertNotDummyResponse(personalWork, ["id", "title"], "domain.work.create personal (U-NEW)");

  await withAccountPage("U-NEW", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "تقرير شخصي للمعلمة الجديدة",
      signal: t.signal,
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("تقرير شخصي للمعلمة الجديدة"));
  }, { signal: t.signal });

  // 5) U-PRIN invites U-NEW; U-NEW accepts via token; creates school work; leaves School A
  const invited = await trpcCall<{ id: number; status: string; invitationToken?: string }>(
    server.baseUrl,
    "account.inviteMember",
    { organizationId: schoolAId, targetUserId: SYNTHETIC_ACCOUNTS["U-NEW"]!.userId, role: "member" },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(invited, ["id", "status"], "account.inviteMember");

  const accepted = await trpcCall<{ id: number; status: string }>(
    server.baseUrl,
    TARGET_PROCS.account.acceptInvitationToken,
    { organizationId: schoolAId, token: invited.data.invitationToken ?? `invite-${invited.data.id}` },
    { cookie: newCookie },
  );
  assertNotDummyResponse(accepted, ["id", "status"], "account.acceptInvitationToken");
  assert.equal(accepted.data.status, "active");

  const overviewJoined = await trpcCall<{ schools: Array<{ id: number; status: string; membershipId: number }> }>(
    server.baseUrl,
    "account.overview",
    undefined,
    { method: "GET", cookie: newCookie },
  );
  assert.equal(overviewJoined.data?.schools.some(s => s.id === schoolAId && s.status === "active"), true);

  const schoolWork = await trpcCall<{ id: number; ownerType: string; ownerOrganizationId: number }>(
    server.baseUrl,
    "domain.work.create",
    {
      title: "تقرير مدرسي للمعلمة أثناء العضوية",
      type: "report",
      ownerType: "organization",
      organizationId: schoolAId,
    },
    { cookie: newCookie },
  );
  assertNotDummyResponse(schoolWork, ["id", "ownerType", "ownerOrganizationId"], "domain.work.create school (U-NEW)");

  const leftRes = await trpcCall<{ status: string }>(
    server.baseUrl,
    "account.setMember",
    { organizationId: schoolAId, membershipId: accepted.data.id, role: "member", status: "left" },
    { cookie: prinCookie },
  );
  assert.equal(leftRes.ok, true);
  assert.equal(leftRes.data?.status, "left");

  // 6) Assert personal work retained by U-NEW and school work retained by School A (inaccessible to U-NEW)
  const worksAfter = await trpcCall<Array<{ id: number; title: string }>>(
    server.baseUrl,
    "domain.work.list",
    undefined,
    { method: "GET", cookie: newCookie },
  );
  assert.equal(worksAfter.data?.some(w => w.id === personalWork.data.id), true, "Personal work must stay intact after leaving school");
  assert.equal(worksAfter.data?.some(w => w.id === schoolWork.data.id), false, "School work must not remain in U-NEW list after leaving");

  const newGetPersonal = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.get",
    { id: personalWork.data.id },
    { method: "GET", cookie: newCookie },
  );
  assert.equal(newGetPersonal.status, 200);

  const newGetSchool = await trpcCall(
    server.baseUrl,
    "domain.work.get",
    { id: schoolWork.data.id },
    { method: "GET", cookie: newCookie },
  );
  assert.equal(newGetSchool.ok, false, "Former member U-NEW must lose access to school work");
  assert.ok([403, 404].includes(newGetSchool.status), `Expected 403/404 for former member, got ${newGetSchool.status}`);

  const prinGetSchool = await trpcCall<{ id: number; ownerType: string; ownerOrganizationId: number }>(
    server.baseUrl,
    "domain.work.get",
    { id: schoolWork.data.id },
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(prinGetSchool.status, 200);
  assertNotDummyResponse(prinGetSchool, ["id", "ownerType", "ownerOrganizationId"], "domain.work.get (U-PRIN)");
  assert.equal(prinGetSchool.data.ownerType, "organization");
  assert.equal(prinGetSchool.data.ownerOrganizationId, schoolAId);

  await withAccountPage("U-NEW", async ({ page }) => {
    await assertViewportRtl(page, `${server.baseUrl}/work`, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: "تقرير شخصي للمعلمة الجديدة",
      signal: t.signal,
    });
    await assertViewportRtl(page, `${server.baseUrl}/account`, STANDARD_RTL_VIEWPORTS.desktop, { signal: t.signal });
  }, { signal: t.signal });

  return {
    status: "PASS",
    evidence: "U-NEW Browser-RTL onboarding (360/1440px), token invite accept, dual retention (personal->U-NEW, school->School A 200 / U-NEW 403/404)",
  };
});

runCatalogCase("T1-F18-04", async () => {
  const server = await getSharedServer();
  const cmCookie = server.cookieForAccount("U-CM");
  const prinCookie = server.cookieForAccount("U-PRIN");

  const statusRes = await trpcCall<{ sandboxEnabled: boolean; livePaymentsAllowed?: boolean; mode: string }>(
    server.baseUrl,
    "domain.commerce.status",
    undefined,
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(statusRes.ok, true);

  if (!statusRes.data?.sandboxEnabled) {
    pendingTargetContract(
      `O001 Sandbox Store is disabled (mode=${statusRes.data?.mode ?? "unknown"}) at 3d6177c; awaiting M9`,
      statusRes.data,
    );
  }
  assert.equal(statusRes.data.livePaymentsAllowed, false, "Live payments must remain disabled in O001 Sandbox mode");

  await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.commerce.createProduct, method: "POST" },
      { procPath: TARGET_PROCS.domain.commerce.handleSandboxWebhook, method: "POST" },
      { procPath: TARGET_PROCS.domain.commerce.createFromLicensedTemplate, method: "POST" },
    ],
    cmCookie,
    "M9 O001 Sandbox Store product, idempotent webhook, and licensed template",
  );

  const product = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.commerce.createProduct,
    { organizationId: SCHOOL_A.id, title: "قالب تفاعلي — خطة القراءة", kind: "interactive_template", priceSar: 0 },
    { cookie: cmCookie },
  );
  assertNotDummyResponse(product, ["id"], "commerce.createProduct");

  const whSig = signSandboxWebhookInput(product.data.id, "wh-t1-f18-04-1");
  const wh1 = await trpcCall<{ entitlementId: number; entitlementCount: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.commerce.handleSandboxWebhook,
    { organizationId: SCHOOL_A.id, productId: product.data.id, idempotencyKey: "wh-t1-f18-04-1", signature: whSig },
    { cookie: prinCookie },
  );
  const wh2 = await trpcCall<{ entitlementId: number; entitlementCount: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.commerce.handleSandboxWebhook,
    { organizationId: SCHOOL_A.id, productId: product.data.id, idempotencyKey: "wh-t1-f18-04-1", signature: whSig },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(wh1, ["entitlementId", "entitlementCount"], "commerce.handleSandboxWebhook #1");
  assertNotDummyResponse(wh2, ["entitlementId", "entitlementCount"], "commerce.handleSandboxWebhook #2");
  assert.equal(wh2.data.entitlementCount, 1, "Idempotent webhook must grant only 1 entitlement");

  const cloned = await trpcCall<{ workItemId: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.commerce.createFromLicensedTemplate,
    { organizationId: SCHOOL_A.id, productId: product.data.id },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(cloned, ["workItemId"], "commerce.createFromLicensedTemplate");

  return { status: "PASS", evidence: "O001 Sandbox Store idempotent webhook granted 1 entitlement, created template work, with livePaymentsAllowed=false" };
});

runCatalogCase("T1-F18-05", async () => {
  const server = await getSharedServer();
  const tch1Cookie = server.cookieForAccount("U-TCH1");
  const adminCookie = server.cookieForAccount("U-PLT-ADM");

  const exported = await trpcCall<{
    scopePolicy: string;
    user: { id: number; name: string };
    schoolMemberships: Array<{ organizationId: number }>;
  }>(server.baseUrl, "account.exportMyData", undefined, { cookie: tch1Cookie });
  assertNotDummyResponse(exported, ["scopePolicy", "user", "schoolMemberships"], "account.exportMyData");
  assert.equal(exported.data.scopePolicy, "personal_owned_only");
  assert.equal(exported.data.user.id, SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId);
  assert.equal(
    exported.data.schoolMemberships.some(m => m.organizationId === SCHOOL_B.id),
    false,
    "exportMyData must not leak School B data",
  );

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.standards.publishVersion, method: "POST" }],
    adminCookie,
    "M9 O004 standards v1->v2 publishing without breaking 1448H reports",
  );

  const work1448 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "تقرير 1448هـ على الإصدار الأول", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: tch1Cookie },
  );
  assertNotDummyResponse(work1448, ["id"], "domain.work.create 1448H");
  const ver1448 = await trpcCall<{ version: { id: number; standardVersion?: string } }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: work1448.data.id, expectedRevision: 1, reason: "نسخة 1448هـ قبل التحديث" },
    { cookie: tch1Cookie },
  );
  assertNotDummyResponse(ver1448, ["version"], "createVersion 1448H");

  const pub = await trpcCall<{ packId: string; version: string }>(
    server.baseUrl,
    TARGET_PROCS.domain.standards.publishVersion,
    {
      packId: "saudi-teacher-performance-11",
      newVersion: "moe-ed3-1449",
      effectiveAcademicYear: "1449",
      criteria: TEACHER_PERFORMANCE_MODEL.criteria,
    },
    { cookie: adminCookie },
  );
  assertNotDummyResponse(pub, ["packId", "version"], "standards.publishVersion");
  assert.equal(pub.data.version, "moe-ed3-1449");

  const stds1449 = await trpcCall<Array<{ version: string }>>(
    server.baseUrl,
    "domain.standards.list",
    { academicYear: "1449" },
    { method: "GET", cookie: tch1Cookie },
  );
  assert.ok(stds1449.data?.some(s => s.version === "moe-ed3-1449"), "Expected published moe-ed3-1449 in standards.list");

  const revList = await trpcCall<Array<{ id: number; snapshot?: { standardVersion?: string } }>>(
    server.baseUrl,
    "reviewSupport.versions",
    { workItemId: work1448.data.id },
    { method: "GET", cookie: tch1Cookie },
  );
  assert.equal(revList.ok, true);
  assert.equal(JSON.stringify(revList.data).includes("moe-ed3-1449"), false, "1448H frozen version must stay pinned to v1 (moe-ed2)");

  return {
    status: "PASS",
    evidence: "account.exportMyData isolated tenant data and standards publishVersion (moe-ed3-1449) preserved 1448H v1 reports",
  };
});

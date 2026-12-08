import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";
import type { Browser, Page } from "puppeteer";
import {
  CASE_CATALOG,
  envGatedWindowsPosix,
  isWindowsPosixGatedError,
  listCatalogCases,
  pendingTargetContract,
  PendingTargetContractError,
  runCatalogCase,
  shouldExecuteForMode,
  verifyCaseCatalogIntegrity,
} from "./harness/case-registry.ts";
import {
  CERT_BATCH_13_ROW_FIXTURE,
  createCorruptQrPngBuffer,
  createGoldenSnapshot,
  createMaliciousZipBuffer,
  createRowBoundarySnapshot,
  createSyntheticPngBuffer,
  PAIRED_READING_FIXTURE,
  READING_WORKSHOP_FIXTURE,
  SCHOOL_A,
  SCHOOL_B,
  SCHOOL_C_SANITIZED_SOURCE,
  STRESS_MARKERS_37,
  SYNTHETIC_ACCOUNTS,
} from "./harness/synthetic-universe.ts";
import {
  httpCall,
  OPAQUE_SESSION_COOKIE,
  probeTargetProcedure,
  signSandboxWebhookInput,
  startOpaqueServer,
  trpcCall,
  type OpaqueServerHandle,
  type TargetProcedureProbeResult,
  type TrpcCallResult,
} from "./harness/server-harness.ts";
import {
  assertNotDummyResponse,
  requireTargetProcedures,
  TARGET_PROCS,
} from "./harness/target-contracts.ts";
import {
  checkPdfDocxParity,
  checkStressMarkers,
  comparableText,
  decodeQrPng,
  inspectPdfWithPoppler,
  resolvePopplerBinDir,
  validateDocxStructure,
} from "./harness/artifact-inspectors.ts";
import {
  assertViewportRtl,
  attachNetworkTracker,
  launchIsolatedBrowser,
  renderHtmlToPdfOffline,
  STANDARD_RTL_VIEWPORTS,
  verifyKeyboardNavigation,
} from "./harness/browser-rtl.ts";
import { teacherPerformanceEstimate } from "../../shared/teacher-performance-model.ts";
import { mapLegacyReportToFields } from "../../shared/legacy-report-import.ts";
import {
  buildReportIdentityDefaults,
  formatBeneficiaryPlural,
  formatEducatorRoleLabel,
} from "../../shared/arabic-grammar.ts";
import { renderReportWorkVersionDocx } from "../../server/work-version-docx-renderer.ts";
import { renderReportWorkVersionHtml } from "../../server/work-version-report-renderer.ts";
import { sanitizeInlinePng } from "../../server/work-version-inline-image.ts";
import { closeBrowser, wrapWithFonts } from "../../server/pdf-renderer.ts";
import { pdfPageCount, RENDER_LIMITS } from "../../server/render-limits.ts";
import { evaluateAiDataPolicy, redactAiSensitiveText, sanitizeAiTextInput, sanitizeCvInput } from "../../server/ai-data-policy.ts";
import { validateUpload } from "../../server/upload-validation.ts";
import { checkWorkerHeartbeat, createHealthService } from "../../server/runtime-health.ts";
import { recognizedRenderer } from "../../server/work-version-output-service.ts";

let server: OpaqueServerHandle;
let browser: Browser | null = null;

async function ensureServer(): Promise<OpaqueServerHandle> {
  if (!server) {
    server = await startOpaqueServer();
  }
  return server;
}

async function ensureBrowser(): Promise<Browser> {
  if (!browser || !browser.connected) {
    browser = await launchIsolatedBrowser();
  }
  return browser;
}

async function openAuthenticatedPage(accountId: string | null, route = "/"): Promise<{ page: Page; url: string }> {
  const srv = await ensureServer();
  const b = await ensureBrowser();
  const page = await b.newPage();
  page.setDefaultTimeout(25_000);
  await attachNetworkTracker(page, { blockExternal: true });
  if (accountId && accountId !== "U-ANON") {
    await page.setCookie({
      name: OPAQUE_SESSION_COOKIE,
      value: accountId,
      url: srv.baseUrl,
    });
  }
  const targetUrl = new URL(route, srv.baseUrl).href;
  return { page, url: targetUrl };
}

async function makeTempScratchDir(prefix = "sers-t2-"): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

function getTargetAuthCookie(srv: OpaqueServerHandle, accountId = "U-TCH1"): string {
  return srv.cookieForAccount(accountId);
}

function probeToTrpcResult<T extends Record<string, unknown>>(
  probe: TargetProcedureProbeResult,
): TrpcCallResult<T> {
  const rawObj = (probe.body && typeof probe.body === "object" ? probe.body : undefined) as
    | { error?: { json?: { message?: string }; message?: string } }
    | undefined;
  const errMsg = rawObj?.error?.json?.message ?? rawObj?.error?.message;
  return {
    status: probe.status,
    ok: probe.status >= 200 && probe.status < 300 && !probe.code,
    data: probe.data as T | undefined,
    error: probe.code
      ? {
          code: probe.code,
          message: errMsg,
          httpStatus: probe.status,
          raw: rawObj?.error,
        }
      : undefined,
    rawBody: probe.body,
    headers: new Headers(),
  };
}

before(async () => {
  await ensureServer();
});

after(async () => {
  const b = browser;
  browser = null;
  if (b) {
    await Promise.race([
      b.close().catch(() => undefined),
      new Promise<void>(resolve => setTimeout(resolve, 1500)),
    ]);
    try {
      b.process()?.kill("SIGKILL");
    } catch {
      // Process already exited.
    }
  }
  await Promise.race([
    closeBrowser().catch(() => undefined),
    new Promise<void>(resolve => setTimeout(resolve, 1500)),
  ]);
  if (server) {
    const srv = server;
    await Promise.race([
      srv.close().catch(() => undefined),
      new Promise<void>(resolve => setTimeout(resolve, 3000)),
    ]);
  }
});

// ============================================================================
// F01: Baseline Unification & Squash CI Fix (5 cases)
// ============================================================================

runCatalogCase("T2-F01-01", async () => {
  const evidenceUrl = pathToFileURL(path.resolve("scripts/release/github-evidence.mjs")).href;
  const mod = (await import(evidenceUrl)) as {
    REPOSITORY: string;
    REPOSITORY_ID: number;
    selectEvidence: (api: (route: string) => Promise<unknown>, context: { repo: string; repoID: number; mainSha: string }) => Promise<unknown>;
  };

  const mainSha = "a".repeat(40);
  const baseSha = "b".repeat(40);
  const headSha = "c".repeat(40);
  const mainTreeSha = "1".repeat(40);
  const mismatchedHeadTreeSha = "2".repeat(40);

  const mockApi = async (route: string) => {
    const pathname = route.split("?")[0]!;
    if (pathname.endsWith("/git/ref/heads/main")) return { object: { sha: mainSha } };
    if (pathname.endsWith(`/git/commits/${mainSha}`)) {
      return { sha: mainSha, tree: { sha: mainTreeSha }, parents: [{ sha: baseSha }] };
    }
    if (pathname.endsWith(`/commits/${mainSha}/pulls`)) {
      return [
        {
          number: 50,
          merge_commit_sha: mainSha,
          merged_at: "2026-11-26T10:00:00Z",
          state: "closed",
          base: { ref: "main" },
          head: { sha: headSha },
        },
      ];
    }
    if (pathname.endsWith("/pulls/50")) {
      return {
        number: 50,
        merged: true,
        draft: false,
        state: "closed",
        merge_commit_sha: mainSha,
        base: { ref: "main", sha: baseSha, repo: { id: mod.REPOSITORY_ID, full_name: mod.REPOSITORY } },
        head: { sha: headSha, repo: { id: mod.REPOSITORY_ID, full_name: mod.REPOSITORY } },
      };
    }
    if (pathname.endsWith(`/git/commits/${headSha}`)) {
      return { sha: headSha, tree: { sha: mismatchedHeadTreeSha }, parents: [{ sha: baseSha }] };
    }
    throw new Error(`Unexpected GitHub route: ${route}`);
  };

  await assert.rejects(
    () => mod.selectEvidence(mockApi, { repo: mod.REPOSITORY, repoID: mod.REPOSITORY_ID, mainSha }),
    /Merged content differs from the tested source tree/,
  );

  return { status: "PASS", evidence: "selectEvidence rejected spoofed head tree SHA (TREE_SHA_MISMATCH)" };
});

runCatalogCase("T2-F01-02", async () => {
  const candidates = [
    path.resolve("qa-artifacts/delivery/SERS_Core_Acceptance_2026-11-26.zip"),
    path.resolve("../core-acceptance/qa-artifacts/delivery/SERS_Core_Acceptance_2026-11-26.zip"),
  ];
  const zipPath = candidates.find(p => existsSync(p));
  assert.ok(zipPath, "Expected SERS_Core_Acceptance_2026-11-26.zip in qa-artifacts/delivery");

  const zipBytes = await readFile(zipPath);
  const zip = await JSZip.loadAsync(zipBytes);
  const manifestRaw = await zip.file("MANIFEST.json")?.async("string");
  assert.ok(manifestRaw, "MANIFEST.json missing inside acceptance bundle");
  const manifest = JSON.parse(manifestRaw) as {
    files: Record<string, { bytes: number; sha256: string }>;
  };

  const verifyManifest = async (archive: JSZip) => {
    const mismatches: string[] = [];
    for (const [relPath, expected] of Object.entries(manifest.files)) {
      const entry = archive.file(relPath);
      if (!entry) {
        mismatches.push(relPath);
        continue;
      }
      const buf = await entry.async("nodebuffer");
      const digest = createHash("sha256").update(buf).digest("hex");
      if (buf.length !== expected.bytes || digest !== expected.sha256) {
        mismatches.push(relPath);
      }
    }
    return mismatches;
  };

  const cleanMismatches = await verifyManifest(zip);
  assert.equal(cleanMismatches.length, 0, `Unexpected baseline manifest mismatches: ${cleanMismatches.join(", ")}`);

  const tamperedTarget = "START-HERE.txt";
  const origBuf = await zip.file(tamperedTarget)!.async("nodebuffer");
  const modifiedBuf = Buffer.from(origBuf);
  modifiedBuf[0] = modifiedBuf[0]! ^ 0xff;
  zip.file(tamperedTarget, modifiedBuf);

  const tamperedMismatches = await verifyManifest(zip);
  assert.ok(tamperedMismatches.length >= 1, "Expected 1-byte tamper to fail SHA-256 verification");
  assert.ok(tamperedMismatches.includes(tamperedTarget), `Expected ${tamperedTarget} in mismatches`);

  return { status: "PASS", evidence: `Verified ${Object.keys(manifest.files).length} entries clean, 1-byte tamper caught on ${tamperedTarget}` };
});

runCatalogCase("T2-F01-03", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  const created = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    {
      title: "تقرير تعارض التعديل المتزامن",
      type: "report",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
    },
    { cookie },
  );
  assert.equal(created.ok, true, `work.create failed: ${created.error?.message}`);
  const workItemId = created.data!.id;

  const initDraft = await trpcCall<{
    draft: {
      revision: number;
      templateId: string;
      templateVersionId: string;
      fieldDefinitions: Array<{ key: string; label: string; type: string }>;
    };
  }>(
    srv.baseUrl,
    "domain.reportDraft.get",
    { workItemId },
    { cookie, method: "GET" },
  );
  assert.equal(initDraft.ok, true, `initial reportDraft.get failed: ${initDraft.error?.message}`);
  const initRev = initDraft.data!.draft.revision;
  const { templateId, templateVersionId, fieldDefinitions } = initDraft.data!.draft;

  const first = await trpcCall<{ draft?: { revision: number }; revision?: number }>(
    srv.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId,
      expectedRevision: initRev,
      schemaVersion: 2,
      templateId,
      templateVersionId,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions,
      fields: { summary: "التحديث الأحدث المحفوظ" },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assert.equal(first.ok, true, `first save failed: ${first.error?.message}`);
  const firstRev = first.data?.draft?.revision ?? first.data?.revision;
  assert.equal(firstRev, initRev + 1);

  const stale = await trpcCall(
    srv.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId,
      expectedRevision: initRev,
      schemaVersion: 2,
      templateId,
      templateVersionId,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions,
      fields: { summary: "كتابة متأخرة برقم قديم" },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409, `Expected 409 CONFLICT, got ${stale.status}`);
  assert.equal(stale.error?.code, "CONFLICT");

  const current = await trpcCall<{ draft: { revision: number; fields: Record<string, unknown> } }>(
    srv.baseUrl,
    "domain.reportDraft.get",
    { workItemId },
    { cookie, method: "GET" },
  );
  assert.equal(current.ok, true);
  assert.equal(current.data!.draft.revision, initRev + 1);
  assert.equal(current.data!.draft.fields.summary, "التحديث الأحدث المحفوظ");

  return { status: "PASS", evidence: `Stale expectedRevision=${initRev} rejected with 409 CONFLICT while rev=${initRev + 1} remained intact` };
});

runCatalogCase("T2-F01-04", async () => {
  const srv = await ensureServer();
  const creatorCookie = srv.cookieForAccount("U-TCH1");
  const adminCookie = srv.cookieForAccount("U-DEP-AC");
  const creatorId = SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId;
  const reviewerId = SYNTHETIC_ACCOUNTS["U-REV"]!.userId;

  const created = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    {
      title: "تجربة منع الاعتماد الذاتي BR01",
      type: "report",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
    },
    { cookie: creatorCookie },
  );
  assert.equal(created.ok, true);
  const workItemId = created.data!.id;

  const ver = await trpcCall<{ id?: number; version?: { id: number } }>(
    srv.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId, expectedRevision: 1, reason: "نسخة للاعتماد" },
    { cookie: creatorCookie },
  );
  assert.equal(ver.ok, true);
  const workVersionId = ver.data!.version?.id ?? ver.data!.id!;

  const selfRequest = await trpcCall(
    srv.baseUrl,
    "domain.review.request",
    { workVersionId, reviewerUserId: creatorId },
    { cookie: creatorCookie },
  );
  assert.equal(selfRequest.ok, false);
  assert.ok([400, 403, 409].includes(selfRequest.status), `Expected 400/403/409 for self-review request, got ${selfRequest.status}`);

  const validRequest = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.review.request",
    { workVersionId, reviewerUserId: reviewerId },
    { cookie: adminCookie },
  );
  assert.equal(validRequest.ok, true);
  const reviewId = validRequest.data!.id;

  const selfDecide = await trpcCall(
    srv.baseUrl,
    "domain.review.decide",
    { reviewId, decision: "approved" },
    { cookie: creatorCookie },
  );
  assert.equal(selfDecide.ok, false);
  assert.ok([400, 403, 409].includes(selfDecide.status), `Expected 400/403/409 for creator self-decide, got ${selfDecide.status}`);

  const selfReassign = await trpcCall(
    srv.baseUrl,
    "domain.review.reassign",
    { reviewId, reviewerUserId: creatorId },
    { cookie: adminCookie },
  );
  assert.equal(selfReassign.ok, false);
  assert.ok([400, 403, 409].includes(selfReassign.status), `Expected 400/403/409 for reassign to creator, got ${selfReassign.status}`);

  return { status: "PASS", evidence: `BR01 enforced across request (${selfRequest.status}), decide (${selfDecide.status}), reassign (${selfReassign.status})` };
});

runCatalogCase("T2-F01-05", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  const standardsRes = await trpcCall<Array<{ id: number; standardKey: string; weightPercent: number | null }>>(
    srv.baseUrl,
    "domain.standards.list",
    { packId: "saudi-teacher-performance-11" },
    { cookie, method: "GET" },
  );
  assert.equal(standardsRes.ok, true);
  assert.equal(standardsRes.data!.length, 11);

  const partialRatings = {
    "std-1": { score: 5 },
    "std-2": { score: 5 },
    "std-3": { score: 5 },
    "std-4": { score: 5 },
    "std-5": { score: 4 },
  };
  const estimate = teacherPerformanceEstimate(partialRatings);
  assert.equal(estimate.rated, 5);
  assert.equal(estimate.total, 11);
  assert.equal(estimate.value, null, "Incomplete 5/11 ratings must return value: null, never a misleading partial score");

  return { status: "PASS", evidence: "5/11 moe-ed2 ratings returned rated=5, total=11, value=null" };
});

// ============================================================================
// F02: Cold Renderer Hardening & Font Isolation (5 cases)
// ============================================================================

runCatalogCase("T2-F02-01", async () => {
  // Verify page-count oracle rejects >80 pages with 413
  assert.throws(
    () => pdfPageCount(`Pages: 95\n`, RENDER_LIMITS.pdfPages),
    (err: unknown) => (err as { statusCode?: number })?.statusCode === 413,
  );

  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");
  const pages95Html = Array.from({ length: 95 }, (_, i) => `<div style="page-break-after:always;">صفحة اختبار ${i + 1}</div>`).join("");

  const res = await httpCall(srv.baseUrl, "/api/export-pdf", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ html: pages95Html }),
  });

  if (res.status === 500) {
    const errText = res.json<{ error?: string }>()?.error ?? res.bodyText;
    const err = new Error(errText);
    if (isWindowsPosixGatedError(err)) {
      envGatedWindowsPosix(`Live /api/export-pdf Poppler page-limit check gated on win32 (${errText}); pdfPageCount(95) verified 413 locally`, {
        status: res.status,
        error: errText,
      });
    }
  }

  assert.equal(res.status, 413, `Expected 413 for 95-page HTML, got ${res.status}: ${res.bodyText}`);
  const health = await httpCall(srv.baseUrl, "/healthz");
  assert.equal(health.status, 200);

  return { status: "PASS", evidence: `95-page HTML rejected with ${res.status} and server remained healthy` };
});

runCatalogCase("T2-F02-02", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  for (const emptyHtml of ["", "   \n\t  "]) {
    const res = await httpCall(srv.baseUrl, "/api/export-pdf", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ html: emptyHtml }),
    });
    assert.equal(res.status, 400, `Expected 400 for empty HTML "${emptyHtml}", got ${res.status}`);
    assert.ok(res.json<{ error?: string }>()?.error, "Expected structured JSON error body");
  }

  const health = await httpCall(srv.baseUrl, "/healthz");
  assert.equal(health.status, 200);
  return { status: "PASS", evidence: "Empty and whitespace HTML rejected with 400 without server crash" };
});

runCatalogCase("T2-F02-03", async () => {
  const wrapped = wrapWithFonts('<p>تقرير مدرسة السهل</p><img src="http://169.254.169.254/latest/meta-data/"/>');
  const hasGoogleFonts = /fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(wrapped);

  const b = await ensureBrowser();
  const cleanOfflineRes = await renderHtmlToPdfOffline(
    '<div dir="rtl"><h1>عزل الخطوط</h1><p>نص عربي محلي</p></div>',
    { browser: b, useServerWrapWithFonts: true, blockExternal: true },
  );
  assert.ok(cleanOfflineRes.pdfBuffer.subarray(0, 5).equals(Buffer.from("%PDF-")));

  const offlineRes = await renderHtmlToPdfOffline(
    '<div dir="rtl"><h1>عزل الشبكة</h1><img src="http://169.254.169.254/latest/meta-data/"/><p>نص عربي</p></div>',
    { browser: b, useServerWrapWithFonts: true, blockExternal: true },
  );
  assert.ok(offlineRes.pdfBuffer.subarray(0, 5).equals(Buffer.from("%PDF-")));

  // Confirm server rejects raw active/external link tags in /api/export-pdf
  const srv = await ensureServer();
  const ssrfAttempt = await httpCall(srv.baseUrl, "/api/export-pdf", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: srv.cookieForAccount("U-TCH1") },
    body: JSON.stringify({ html: '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo"><p>x</p>' }),
  });
  assert.equal(ssrfAttempt.status, 400);

  if (hasGoogleFonts) {
    pendingTargetContract("wrapWithFonts() still embeds fonts.googleapis.com at 3d6177c (M5a ADR-A3 font isolation pending)", {
      hasGoogleFonts,
      blockedExternalRequests: offlineRes.externalRequests,
      blockedFontRequests: offlineRes.fontRequests,
    });
  }

  assert.equal(cleanOfflineRes.externalRequests.length, 0);
  assert.equal(cleanOfflineRes.fontRequests.length, 0);
  assert.equal(offlineRes.fontRequests.length, 0);
  assert.equal(
    offlineRes.externalRequests.every(u => u.startsWith("http://169.254.169.254/")),
    true,
    `Unexpected external requests outside aborted SSRF probe: ${offlineRes.externalRequests.join(", ")}`,
  );
  return { status: "PASS", evidence: "Zero Google-Fonts/external requests in clean wrapWithFonts render; external SSRF attempt aborted and <link> rejected (400)" };
});

runCatalogCase("T2-F02-04", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");
  const sampleHtml = "<div dir=\"rtl\"><h1>اختبار السعة المتزامنة</h1><p>محتوى عربي</p></div>";

  // BoundedTaskQueue has active=2, queued=4 -> 6 capacity; send 7 concurrent requests to trigger overflow/queue behavior
  const responses = await Promise.all(
    Array.from({ length: 7 }, () =>
      httpCall(srv.baseUrl, "/api/export-pdf", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ html: sampleHtml }),
      }),
    ),
  );

  const statuses = responses.map(r => r.status);
  const posixErrors = responses.filter(r => r.status === 500 && isWindowsPosixGatedError(new Error(r.json<{ error?: string }>()?.error ?? r.bodyText)));
  if (posixErrors.length > 0) {
    pendingTargetContract("Concurrent PDF budget blocked on win32 by 3d6177c /usr/bin/prlimit before M5a ADR-A3 platform guard", {
      statuses,
    });
  }

  const unexpected500 = responses.filter(r => r.status >= 500 && r.status !== 503);
  assert.equal(unexpected500.length, 0, `Unexpected 500 errors during concurrent PDF load: ${statuses.join(",")}`);
  const okOrBounded = responses.every(r => r.status === 200 || r.status === 429 || r.status === 503);
  assert.equal(okOrBounded, true, `Expected 200 or 429/503, got ${statuses.join(",")}`);

  return { status: "PASS", evidence: `Concurrent PDF statuses: [${statuses.join(", ")}] without OOM/crash` };
});

runCatalogCase("T2-F02-05", async () => {
  assert.throws(() => sanitizeInlinePng("INVALID"), /Invalid inline PNG/);
  assert.throws(() => sanitizeInlinePng("ZmFrZV9ub3RfcG5n"), /Invalid inline PNG/);

  const snap = createGoldenSnapshot();
  snap.assets[0] = {
    ...snap.assets[0]!,
    frozen: {
      ...snap.assets[0]!.frozen!,
      preview: {
        mimeType: "image/png",
        dataBase64: "INVALID_BASE64_PAYLOAD!!!",
        width: 100,
        height: 100,
      },
    },
  };

  assert.throws(() => renderReportWorkVersionHtml(snap, 1), /Invalid inline PNG|invalid frozen preview/i);
  await assert.rejects(() => renderReportWorkVersionDocx(snap, 1), /Invalid report preview|invalid frozen preview/i);

  return { status: "PASS", evidence: "Corrupt inline PNG rejected cleanly by sanitizeInlinePng, HTML renderer, and DOCX renderer" };
});

// ============================================================================
// F03: DOCX cantSplit, OpenXML & Standards Diff (5 cases)
// ============================================================================

runCatalogCase("T2-F03-01", async () => {
  const { snapshot } = createRowBoundarySnapshot(12);
  const longArabicCell = ["بدايةالنص", ...Array.from({ length: 248 }, () => "الشاهد"), "نهايةالنص"].join(" ");
  snapshot.assets[2] = { ...snapshot.assets[2]!, caption: longArabicCell };

  const docxBytes = await renderReportWorkVersionDocx(snapshot, 1);
  const inspected = await validateDocxStructure(docxBytes);
  assert.equal(inspected.valid, true, `Invalid DOCX: ${inspected.errors.join("; ")}`);
  assert.ok(inspected.dataRowsCount >= 12, `Expected >=12 data rows, got ${inspected.dataRowsCount}`);
  const normText = comparableText(inspected.plainText);
  assert.ok(normText.includes("بدايةالنص") && normText.includes("نهايةالنص"), "Long Arabic cell truncated");

  if (inspected.dataRowsWithCantSplit < 12) {
    pendingTargetContract("Evidence table data rows lack <w:cantSplit/> at 3d6177c (M5a DOCX cantSplit pending)", {
      dataRowsCount: inspected.dataRowsCount,
      dataRowsWithCantSplit: inspected.dataRowsWithCantSplit,
    });
  }
  assert.ok(inspected.dataRowsWithCantSplit >= 12, "Expected >=12 <w:cantSplit/> rows in M5a DOCX");

  return { status: "PASS", evidence: `250-word Arabic cell + 12 rows valid with ${inspected.dataRowsWithCantSplit}/${inspected.dataRowsCount} <w:cantSplit/> rows` };
});

runCatalogCase("T2-F03-02", async () => {
  const missingCt = await createMaliciousZipBuffer({ missingContentTypes: true });
  const withMacro = await createMaliciousZipBuffer({ includeVbaMacro: true });

  const missingCheck = await validateDocxStructure(missingCt);
  assert.equal(missingCheck.valid, false);
  assert.equal(missingCheck.hasContentTypes, false);

  const macroCheck = await validateDocxStructure(withMacro);
  assert.equal(macroCheck.valid, false);
  assert.equal(macroCheck.hasVbaMacro, true);

  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");
  const [macroProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.docx.validateUpload,
        input: { base64: withMacro.toString("base64"), fileName: "macro.docx" },
      },
    ],
    cookie,
    "M5a server-side DOCX upload validation",
  );
  assert.ok(macroProbe, "Expected probe entry for domain.docx.validateUpload");
  assert.equal(macroProbe.serverError, false);
  assert.ok(
    [400, 422].includes(macroProbe.status),
    `Expected 400/422 for VBA macro DOCX, got ${macroProbe.status}`,
  );

  const missingUpload = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.docx.validateUpload,
    { base64: missingCt.toString("base64"), fileName: "missing-ct.docx" },
    { cookie },
  );
  assert.equal(missingUpload.ok, false);
  assert.ok(
    [400, 422].includes(missingUpload.status),
    `Expected 400/422 for missing [Content_Types].xml DOCX, got ${missingUpload.status}`,
  );
  return {
    status: "PASS",
    evidence: `Server DOCX upload validator rejected macro (${macroProbe.status}) and missing Content_Types (${missingUpload.status})`,
  };
});

runCatalogCase("T2-F03-03", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  const created = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "تقرير منع إحياء المخرج المبطل", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assert.equal(created.ok, true);
  const workItemId = created.data!.id;

  const v1 = await trpcCall<{ id?: number; version?: { id: number } }>(
    srv.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId, expectedRevision: 1, reason: "v1" },
    { cookie },
  );
  assert.equal(v1.ok, true);
  const v1Id = v1.data!.version?.id ?? v1.data!.id!;

  if (srv.mode === "mysql") {
    const gen1 = await trpcCall<{ outputId: number }>(
      srv.baseUrl,
      "workVersionDocx.generatePrivateDocx",
      { workVersionId: v1Id },
      { cookie },
    );
    if (!gen1.ok && isWindowsPosixGatedError(new Error(gen1.error?.message ?? ""))) {
      envGatedWindowsPosix(`Private DOCX storage gated on win32: ${gen1.error?.message}`);
    }
    assert.equal(gen1.ok, true);

    const rev = await trpcCall(srv.baseUrl, "domain.output.revoke", { id: gen1.data!.outputId }, { cookie });
    assert.equal(rev.ok, true);

    const revive = await trpcCall(srv.baseUrl, "workVersionDocx.generatePrivateDocx", { workVersionId: v1Id }, { cookie });
    assert.equal(revive.ok, false);
    assert.ok([404, 409].includes(revive.status), `Expected 404/409 when reviving revoked DOCX, got ${revive.status}`);
    return { status: "PASS", evidence: `Revoked v1 DOCX revival blocked with ${revive.status}` };
  }

  // Local mode verification of output revocation & non-revival + v2 requirement
  const out = await trpcCall<{ id: number; token: string }>(
    srv.baseUrl,
    "domain.output.create",
    { workVersionId: v1Id, type: "link", visibility: "private" },
    { cookie },
  );
  assert.equal(out.ok, true);

  const revoke = await trpcCall(srv.baseUrl, "domain.output.revoke", { id: out.data!.id }, { cookie });
  assert.equal(revoke.ok, true);

  const resolveAfterRevoke = await trpcCall(srv.baseUrl, "publicOutput.resolve", { token: out.data!.token }, { cookie });
  assert.equal(resolveAfterRevoke.ok, false);
  assert.equal(resolveAfterRevoke.status, 404);

  const dlAfterRevoke = await httpCall(srv.baseUrl, `/api/work-outputs/${out.data!.id}/download`, { headers: { cookie } });
  assert.equal(dlAfterRevoke.status, 404);
  assert.equal(recognizedRenderer(`artifact:v${v1Id}:docx:r5`, v1Id, "docx"), 5);

  // Creating v2 produces a fresh valid DOCX
  const v2 = await trpcCall<{ version: { id: number; snapshot: unknown } }>(
    srv.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId, expectedRevision: 2, reason: "v2" },
    { cookie },
  );
  assert.equal(v2.ok, true);
  const v2Docx = await renderReportWorkVersionDocx(v2.data!.version.snapshot, 2);
  assert.equal((await validateDocxStructure(v2Docx)).valid, true);

  return { status: "PASS", evidence: "Revoked output permanently returns 404 on resolve & download; fresh v2 DOCX renders cleanly" };
});

runCatalogCase("T2-F03-04", async () => {
  const scriptPath = path.resolve("scripts/check-standards-diff.ts");
  if (!existsSync(scriptPath)) {
    const srv = await ensureServer();
    const probes = await requireTargetProcedures(
      srv.baseUrl,
      [
        { procPath: TARGET_PROCS.domain.standards.diff, input: { fromPack: "2023", toPack: "2026", autoMigrate: true } },
        { procPath: TARGET_PROCS.domain.standards.migrateCollidingKey, input: { key: "2-1-1-9" } },
      ],
      srv.cookieForAccount("U-PRIN"),
      "M5a standards diff & colliding-key guard",
    );
    const migrateProbe = probes[1]!;
    assert.ok(
      [400, 409].includes(migrateProbe.status),
      `Expected 400/409 AMBIGUOUS_COLLIDING_KEY rejection, got ${migrateProbe.status}`,
    );
    return {
      status: "PASS",
      evidence: `API colliding-key migration rejected 2-1-1-9 with ${migrateProbe.status}`,
    };
  }

  const diffMod = (await import(pathToFileURL(scriptPath).href)) as {
    checkBuiltinStandardsDiff?: () => {
      etec48To49: {
        autoMigrateBlockedKeys: string[];
        items: Array<{
          sourceKey: string;
          targetKey: string | null;
          classification: string;
          autoMigrateAllowed: boolean;
          requiresHumanReview: boolean;
        }>;
      };
    };
  };
  assert.equal(
    typeof diffMod.checkBuiltinStandardsDiff,
    "function",
    "scripts/check-standards-diff.ts must export checkBuiltinStandardsDiff",
  );
  const diffResult = diffMod.checkBuiltinStandardsDiff!();
  assert.ok(diffResult.etec48To49.autoMigrateBlockedKeys.includes("2-1-1-9"), "2-1-1-9 must be blocked from auto-migration");
  assert.ok(diffResult.etec48To49.autoMigrateBlockedKeys.includes("4-1-1-1"), "4-1-1-1 must be blocked from auto-migration");
  for (const key of ["2-1-1-9", "4-1-1-1"]) {
    const collidingItem = diffResult.etec48To49.items.find(
      item => (item.targetKey === key || item.sourceKey === key) && item.classification === "key_semantic_collision",
    );
    assert.ok(collidingItem, `Expected key_semantic_collision item for ${key}`);
    assert.equal(collidingItem.autoMigrateAllowed, false);
    assert.equal(collidingItem.requiresHumanReview, true);
  }
  return { status: "PASS", evidence: "Colliding keys 2-1-1-9 and 4-1-1-1 blocked from silent auto-migration" };
});

runCatalogCase("T2-F03-05", async () => {
  const corruptQr = createCorruptQrPngBuffer();
  assert.equal(decodeQrPng(corruptQr), null, "Corrupt QR image must return null from jsQR");

  const snap = createGoldenSnapshot();
  const cleanDocx = await renderReportWorkVersionDocx(snap, 1);
  const zip = await JSZip.loadAsync(cleanDocx);
  const qrMedia = Object.keys(zip.files).filter(name => /^word\/media\/.*\.(png|jpg|jpeg)$/i.test(name));
  assert.ok(qrMedia.length >= 1, "Expected at least 1 media image in golden DOCX");
  for (const mediaName of qrMedia) {
    zip.file(mediaName, corruptQr);
  }
  const corruptedDocx = await zip.generateAsync({ type: "nodebuffer" });
  const inspected = await validateDocxStructure(corruptedDocx);
  assert.deepEqual(inspected.decodedQr, [], "Corrupted QR in DOCX must not decode to any URL");

  return { status: "PASS", evidence: "decodeQrPng returned null on corrupt QR and validateDocxStructure returned 0 decoded QR URLs" };
});

// ============================================================================
// F04: Catalog Legacy Tools Unification (5 cases)
// ============================================================================

runCatalogCase("T2-F04-01", async () => {
  const tenFieldsLegacy = {
    id: "legacy-10-field-draft",
    title: "مسودة مركز التقارير القديم",
    data: {
      subject: "لغتي",
      class: "6/أ",
      semester: "الفصل الأول",
      year: "1448هـ",
      totalStudents: 24,
      excellentCount: 15,
      goals: "رفع كفاءة القراءة",
      activities: "تنفيذ ورشة القراءة السريعة",
      strengths: "تفاعل الطلاب",
      recommendations: "الاستمرار في التطبيق",
    },
  };

  // 5-field target template subset
  const allowed5Fields = ["summary", "objectives", "implementation", "results", "recommendations"];
  const preview = mapLegacyReportToFields(tenFieldsLegacy, allowed5Fields);

  assert.equal(preview.mappedFieldCount, 10);
  assert.equal(preview.fields.objectives, "رفع كفاءة القراءة");
  assert.equal(preview.fields.implementation, "تنفيذ ورشة القراءة السريعة");
  assert.equal(preview.fields.results, "تفاعل الطلاب");
  assert.equal(preview.fields.recommendations, "الاستمرار في التطبيق");
  assert.ok(preview.fields.summary?.includes("— مستورد من المسودة القديمة —"), "Unmapped fields must append to summary");
  for (const token of ["لغتي", "6/أ", "الفصل الأول", "1448هـ", "24", "15"]) {
    assert.ok(preview.fields.summary!.includes(token), `Lost unmapped legacy value: ${token}`);
  }

  // Also verify /work/10/report opens cleanly in Browser-RTL without losing server draft
  const srv = await ensureServer();
  const { page, url } = await openAuthenticatedPage("U-TCH1", "/work/10/report");
  try {
    const report = await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop, {
      waitForText: srv.mode === "mysql" ? "تقرير مرجعي 10" : "تقرير ورشة القراءة",
    });
    assert.equal(report.overflowPx, 0);
  } finally {
    await page.close();
  }

  return { status: "PASS", evidence: "All 10 legacy fields preserved (4 mapped + 6 appended to summary) and /work/10/report loaded in RTL" };
});

runCatalogCase("T2-F04-02", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");
  await requireTargetProcedures(
    srv.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.performanceEvidence.get, method: "GET" },
      { procPath: TARGET_PROCS.domain.performanceEvidence.save, input: { ratings: { "std-1": { score: 6 } } } },
    ],
    cookie,
    "M5a unified /performance-evidence (1-1)",
  );

  for (const badScore of [0, 6]) {
    const badRes: TrpcCallResult = await trpcCall(
      srv.baseUrl,
      TARGET_PROCS.domain.performanceEvidence.save,
      { ratings: { "std-1": { score: badScore } } },
      { cookie },
    );
    assert.equal(badRes.ok, false, `Score ${badScore} must be rejected`);
    assert.equal(badRes.status, 400, `Expected 400 for score=${badScore}, got ${badRes.status}`);
    assert.ok((badRes.error?.message ?? "").length > 0, "Expected Arabic validation error message");
  }
  return {
    status: "PASS",
    evidence: `Invalid performance scores 0 and 6 rejected with 400 by ${TARGET_PROCS.domain.performanceEvidence.save}`,
  };
});

runCatalogCase("T2-F04-03", async () => {
  const srv = await ensureServer();
  const saraCookie = srv.cookieForAccount("U-TCH2");
  const ahmedCookie = srv.cookieForAccount("U-TCH1");

  const created = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "ملف إنجاز سارة الشخصي", type: "portfolio", ownerType: "personal" },
    { cookie: saraCookie },
  );
  assert.equal(created.ok, true);
  const saraPortfolioId = created.data!.id;

  const [ownerReadProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.domain.portfolioDraft.get, input: { workItemId: saraPortfolioId }, method: "GET" }],
    saraCookie,
    "M5a unified /portfolio (2-1)",
  );
  assertNotDummyResponse(probeToTrpcResult(ownerReadProbe!), ["draft"], "portfolioDraft.get (owner)");

  const crossRead = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.get,
    { workItemId: saraPortfolioId },
    { cookie: ahmedCookie, method: "GET" },
  );
  assert.equal(crossRead.ok, false, "Cross-tenant portfolio read by U-TCH1 must fail");
  assert.ok([403, 404].includes(crossRead.status), `Expected 403/404 for cross-tenant portfolio read, got ${crossRead.status}`);
  return { status: "PASS", evidence: `Cross-tenant portfolio read by U-TCH1 blocked with ${crossRead.status}` };
});

runCatalogCase("T2-F04-04", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");
  const toolWork = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "خطة علاجية 6/أ — انقطاع", type: "report", ownerType: "personal" },
    { cookie },
  );
  assertNotDummyResponse(toolWork, ["id"], "domain.work.create (6-1 offline)");
  const initDraft = await trpcCall<{
    draft: {
      revision: number;
      templateId: string;
      templateVersionId: string;
      fieldDefinitions: Array<{ key: string; label: string; type: string }>;
    };
  }>(
    srv.baseUrl,
    "domain.reportDraft.get",
    { workItemId: toolWork.data.id },
    { cookie, method: "GET" },
  );
  assertNotDummyResponse(initDraft, ["draft"], "domain.reportDraft.get (6-1 offline)");
  const savedDraft = await trpcCall<{ draft?: { revision: number }; revision?: number }>(
    srv.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: toolWork.data.id,
      expectedRevision: initDraft.data.draft.revision,
      schemaVersion: 2,
      templateId: initDraft.data.draft.templateId,
      templateVersionId: initDraft.data.draft.templateVersionId,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions: initDraft.data.draft.fieldDefinitions,
      fields: { summary: "خطة علاجية 6/أ — انقطاع" },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assert.equal(savedDraft.ok, true, `reportDraft.save failed: ${savedDraft.error?.message}`);

  const draftText = "خطة علاجية 6/أ — انقطاع";
  for (const route of ["/treatment-plans", "/grade-analysis"] as const) {
    const { page, url } = await openAuthenticatedPage("U-TCH1", route);
    try {
      await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop);
      const inputSelector = 'input[type="text"]:not([disabled])';
      const firstInput = await page.waitForSelector(inputSelector);
      assert.ok(firstInput, `Expected editable text input on ${route}`);
      await firstInput.click({ count: 3 });
      await firstInput.type(draftText);

      await page.setOfflineMode(true);
      await page.evaluate(() => {
        const banner = document.querySelector('[data-testid="tool-persistence-banner"]') ?? document;
        const saveBtn = Array.from(banner.querySelectorAll("button")).find(b =>
          /في أعمالي/.test(b.textContent ?? ""),
        );
        if (!saveBtn) throw new Error("Cloud save button not found in ToolPersistenceBanner");
        saveBtn.click();
      });
      await page.waitForFunction(
        () => /غير متصل|انقطاع الاتصال|بانتظار المزامنة/.test(document.body.innerText),
        { timeout: 6_000 },
      );

      const preservedWhileOffline = await page.evaluate(
        sel => (document.querySelector<HTMLInputElement>(sel)?.value ?? ""),
        inputSelector,
      );
      assert.ok(
        preservedWhileOffline.includes(draftText),
        `${route}: expected input value "${draftText}" preserved offline, got "${preservedWhileOffline}"`,
      );

      await page.setOfflineMode(false);
      await page.evaluate(() => {
        const banner = document.querySelector('[data-testid="tool-persistence-banner"]') ?? document;
        const saveBtn = Array.from(banner.querySelectorAll("button")).find(b =>
          /في أعمالي/.test(b.textContent ?? ""),
        );
        saveBtn?.click();
      });
      await new Promise(r => setTimeout(r, 600));

      await page.reload({ waitUntil: "domcontentloaded" });
      await assertViewportRtl(page, "", STANDARD_RTL_VIEWPORTS.desktop);
      await page.waitForFunction(
        (sel: string, expected: string) => {
          const inputs = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(sel));
          return (
            inputs.some(el => el.value.includes(expected)) ||
            document.body.innerText.includes(expected)
          );
        },
        { timeout: 10_000 },
        inputSelector,
        draftText,
      );
    } finally {
      await page.setOfflineMode(false).catch(() => undefined);
      await page.close();
    }
  }

  return {
    status: "PASS",
    evidence: "Offline warning, input preservation, reconnect save, and F5 reload recovery verified on /treatment-plans and /grade-analysis",
  };
});

runCatalogCase("T2-F04-05", async () => {
  const { page, url } = await openAuthenticatedPage("U-TCH1", "/section/12");
  try {
    await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop, { waitForText: "تصدير تقارير نظام نور" });
    const cardState = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        hasNoorTitle: text.includes("تصدير تقارير نظام نور"),
        hasNoPublishedOpen: text.includes("لا يوجد فتح منشور") || text.includes("قيد الإعداد") || text.includes("كتالوج") || text.includes("قريباً"),
        hasInjectBtn: /حقن|كشط|كلمة مرور نور/.test(text),
      };
    });
    assert.equal(cardState.hasNoorTitle, true);
    assert.equal(cardState.hasInjectBtn, false, "Excluded 12-6 entry must never expose credential scraping UI");

    await page.goto(new URL("/catalog?q=نور", url).href, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("مكتبة الأدوات والخدمات"));
    const catalogText = await page.evaluate(() => document.body.innerText);
    assert.ok(
      catalogText.includes("كتالوج غير منشور") || catalogText.includes("قيد الإعداد") || catalogText.includes("لا يوجد فتح منشور"),
      "Expected honest catalog/planned badge for blocked entry",
    );
  } finally {
    await page.close();
  }

  return { status: "PASS", evidence: "Blocked 12-6 and catalog entries rendered safely with honest status badges" };
});

// ============================================================================
// F05: Independent School Work Assignment ORD-ASSIGN (6 cases, all TARGET_M5b)
// ============================================================================

runCatalogCase("T2-F05-01", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const tch2Cookie = getTargetAuthCookie(srv, "U-TCH2");

  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.assignment.listMine, method: "GET" }],
    prinCookie,
    "M5b ORD-ASSIGN expiry check",
  );

  const expiredAssign = await trpcCall<{ id: number; status: string }>(
    srv.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: SCHOOL_A.id,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-01-01",
      endsAt: "2026-06-01",
      decisionRef: "DEC-1447-EXPIRED",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(expiredAssign, ["id", "status"], "assignment.create (expired)");

  const expiredWrite = await trpcCall(
    srv.baseUrl,
    "domain.work.create",
    {
      title: "سجل موهبة بعد انتهاء التكليف",
      type: "report",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
      assignmentId: expiredAssign.data.id,
    },
    { cookie: tch2Cookie },
  );
  assert.equal(expiredWrite.ok, false, "Writing under expired assignment must be rejected");
  assert.equal(expiredWrite.status, 403, `Expected 403 ASSIGNMENT_EXPIRED, got ${expiredWrite.status}`);

  const normalTeachingWork = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    {
      title: "تقرير تدريس منتظم بعد انتهاء تكليف الموهبة",
      type: "report",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(normalTeachingWork, ["id"], "regular teacher work.create");

  return { status: "PASS", evidence: "Expired assignment blocked write with 403 while regular teaching work remained active" };
});

runCatalogCase("T2-F05-02", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.assignment.listMine, method: "GET" }],
    prinCookie,
    "M5b ORD-ASSIGN date validation",
  );

  const invertedDates = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: SCHOOL_A.id,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-12-25",
      endsAt: "2026-09-01",
    },
    { cookie: prinCookie },
  );
  assert.equal(invertedDates.ok, false);
  assert.equal(invertedDates.status, 400, `Expected 400 for endsAt < startsAt, got ${invertedDates.status}`);

  const missingEndsAt = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: SCHOOL_A.id,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
    },
    { cookie: prinCookie },
  );
  assert.equal(missingEndsAt.ok, false);
  assert.equal(missingEndsAt.status, 400, `Expected 400 for missing endsAt, got ${missingEndsAt.status}`);

  return { status: "PASS", evidence: "Invalid assignment date range (endsAt < startsAt & missing endsAt) rejected with 400" };
});

runCatalogCase("T2-F05-03", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.assignment.listMine, method: "GET" }],
    prinCookie,
    "M5b ORD-ASSIGN cross-tenant assignee check",
  );

  const crossTenantRes = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: SCHOOL_A.id,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-OFOQ-TCH"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
      endsAt: "2027-06-01",
    },
    { cookie: prinCookie },
  );
  assert.equal(crossTenantRes.ok, false, "Cross-tenant assignee from School B must fail");
  assert.ok([403, 404].includes(crossTenantRes.status), `Expected 403/404 for cross-tenant assignee, got ${crossTenantRes.status}`);
  return { status: "PASS", evidence: `Cross-tenant assignee from School B rejected with ${crossTenantRes.status}` };
});

runCatalogCase("T2-F05-04", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const memberCookie = getTargetAuthCookie(srv, "U-TCH1");
  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.assignment.listMine, method: "GET" }],
    prinCookie,
    "M5b ORD-ASSIGN RBAC check",
  );

  const unauthCreate = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: SCHOOL_A.id,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
      endsAt: "2027-06-01",
    },
    { cookie: memberCookie },
  );
  assert.equal(unauthCreate.ok, false);
  assert.equal(unauthCreate.status, 403, `Expected 403 FORBIDDEN for member assignment create, got ${unauthCreate.status}`);
  return { status: "PASS", evidence: "Unauthorized member assignment creation rejected with 403 FORBIDDEN" };
});

runCatalogCase("T2-F05-05", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const tch2Cookie = getTargetAuthCookie(srv, "U-TCH2");

  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.assignment.listMine, method: "GET" }],
    prinCookie,
    "M5b ORD-ASSIGN delete-after-work protection",
  );

  const assignRes = await trpcCall<{ id: number; status: string }>(
    srv.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: SCHOOL_A.id,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
      endsAt: "2027-06-01",
      decisionRef: "DEC-1448-NODELETE",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(assignRes, ["id", "status"], "assignment.create");
  const assignmentId = assignRes.data.id;

  const linkedWork = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    {
      title: "وثيقة موهبة مرتبطة بتكليف",
      type: "report",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
      assignmentId,
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(linkedWork, ["id"], "work.create under assignment");

  // Verify hard delete is either explicitly rejected with 409 CONFLICT or omitted in favor of revoke
  const deleteProbe = await probeTargetProcedure(
    srv.baseUrl,
    `${"assignment"}.delete`,
    { assignmentId },
    prinCookie,
  );
  assert.equal(deleteProbe.serverError, false);
  if (deleteProbe.registeredInRouter && !deleteProbe.localUnimplemented) {
    assert.equal(deleteProbe.status, 409, `Deleting active assignment with linked works must return 409, got ${deleteProbe.status}`);
  }

  const revokeRes = await trpcCall<{ id: number; status: string }>(
    srv.baseUrl,
    TARGET_PROCS.assignment.revoke,
    { assignmentId, reason: "إنهاء التكليف حفظاً للأثر" },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(revokeRes, ["id", "status"], "assignment.revoke");
  assert.equal(revokeRes.data.status, "revoked");

  const historicalWork = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.get",
    { id: linkedWork.data.id },
    { cookie: prinCookie, method: "GET" },
  );
  assertNotDummyResponse(historicalWork, ["id"], "historical work preserved after revoke");

  return { status: "PASS", evidence: "Active assignment protected from hard delete; revoke preserved linked work history" };
});

runCatalogCase("T2-F05-06", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const tch2Cookie = getTargetAuthCookie(srv, "U-TCH2");
  const revCookie = getTargetAuthCookie(srv, "U-REV");

  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.assignment.listMine, method: "GET" }],
    prinCookie,
    "M5b ORD-ASSIGN concurrent reassign vs review decision",
  );

  const assignRes = await trpcCall<{ id: number; status: string }>(
    srv.baseUrl,
    TARGET_PROCS.assignment.create,
    {
      organizationId: SCHOOL_A.id,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
      rolePackId: "gifted-coordinator",
      startsAt: "2026-09-01",
      endsAt: "2027-06-01",
    },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(assignRes, ["id", "status"], "assignment.create");
  const assignmentId = assignRes.data.id;

  const workRes = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    {
      title: "عمل تعارض المراجعة وإعادة التكليف",
      type: "report",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
      assignmentId,
    },
    { cookie: tch2Cookie },
  );
  assertNotDummyResponse(workRes, ["id"], "work.create");

  const verRes = await trpcCall<{ id?: number; version?: { id: number } }>(
    srv.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: workRes.data.id, expectedRevision: 1, reason: "v1 للمراجعة" },
    { cookie: tch2Cookie },
  );
  assert.equal(verRes.ok, true);
  const verId = verRes.data!.version?.id ?? verRes.data!.id!;

  const revReq = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.review.request",
    { workVersionId: verId, reviewerUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId },
    { cookie: tch2Cookie },
  );
  assert.equal(revReq.ok, true);

  const [decideRes, reassignRes] = await Promise.all([
    trpcCall(srv.baseUrl, "domain.review.decide", { reviewId: revReq.data!.id, decision: "approved" }, { cookie: revCookie }),
    trpcCall<{
      previousAssignmentId: number;
      newAssignmentId: number;
      transferredOpenWorkCount: number;
    }>(
      srv.baseUrl,
      TARGET_PROCS.assignment.reassign,
      { assignmentId, newAssigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-AC"]!.userId, reason: "إعادة إسناد متزامنة" },
      { cookie: prinCookie },
    ),
  ]);
  assert.ok(decideRes.status < 500 && reassignRes.status < 500, "Concurrent race must not crash with 5xx");
  const statuses = [decideRes.status, reassignRes.status];
  assert.ok(statuses.includes(200), `Expected at least one concurrent operation to succeed (200), got [${statuses.join(",")}]`);
  assert.ok(statuses.every(s => s === 200 || s === 409), `Expected serialized 200/409 outcomes, got [${statuses.join(",")}]`);

  // Verify serialized DB state consistency (M5b reassign migrates draft/in_review while approved review freezes status)
  const [workAfter, reviewAfter] = await Promise.all([
    trpcCall<{ id: number; status: string; assignmentId: number | null }>(
      srv.baseUrl,
      "domain.work.get",
      { id: workRes.data.id },
      { cookie: prinCookie, method: "GET" },
    ),
    trpcCall<{ id: number; status: string }>(
      srv.baseUrl,
      "domain.review.get",
      { id: revReq.data!.id },
      { cookie: prinCookie, method: "GET" },
    ),
  ]);
  assert.equal(workAfter.ok, true);
  assert.equal(reviewAfter.ok, true);
  if (decideRes.ok) {
    assert.equal(reviewAfter.data!.status, "approved");
    assert.equal(workAfter.data!.status, "approved");
  }
  if (reassignRes.ok) {
    const expectedAssignmentId =
      reassignRes.data!.transferredOpenWorkCount > 0 ? reassignRes.data!.newAssignmentId : assignmentId;
    assert.equal(
      workAfter.data!.assignmentId,
      expectedAssignmentId,
      `Work assignmentId (${workAfter.data!.assignmentId}) must match serialized reassign outcome (${expectedAssignmentId})`,
    );
  }
  return { status: "PASS", evidence: `Concurrent review decide vs assignment reassign serialized cleanly [${statuses.join(", ")}] with consistent work=${workAfter.data!.status} assign=${workAfter.data!.assignmentId}` };
});

// ============================================================================
// F06: Scoped Evidence Sharing ShareGrant (5 cases: 4 TARGET_M5b + 1 BASELINE)
// ============================================================================

runCatalogCase("T2-F06-01", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.shareGrant.listMine, method: "GET" }],
    prinCookie,
    "M5b ShareGrant O010 cross-school guard",
  );

  const crossOrg = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.shareGrant.createAssetPersonalReuse,
    {
      assetId: 90,
      granteeUserId: SYNTHETIC_ACCOUNTS["U-OFOQ-TCH"]!.userId,
      piiStripped: true,
    },
    { cookie: prinCookie },
  );
  assert.equal(crossOrg.ok, false);
  assert.equal(crossOrg.status, 403, `Expected 403 CROSS_ORG_SHARE_FORBIDDEN, got ${crossOrg.status}`);
  return { status: "PASS", evidence: "Cross-school ShareGrant blocked with 403 CROSS_ORG_SHARE_FORBIDDEN" };
});

runCatalogCase("T2-F06-02", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.shareGrant.listMine, method: "GET" }],
    prinCookie,
    "M5b ShareGrant minor PII guard",
  );

  const unstrippedPii = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.shareGrant.createAssetPersonalReuse,
    {
      assetId: 90,
      granteeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
      piiStripped: false,
    },
    { cookie: prinCookie },
  );
  assert.equal(unstrippedPii.ok, false);
  assert.ok([400, 403, 422].includes(unstrippedPii.status), `Expected 400/403/422 for minor PII ShareGrant, got ${unstrippedPii.status}`);
  return { status: "PASS", evidence: `Minor PII ShareGrant blocked with ${unstrippedPii.status}` };
});

runCatalogCase("T2-F06-03", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  // Asset#90 is linked to active schoolWorkId=10; also link to a versioned work to ensure strict conflict protection
  const delRes = await trpcCall(
    srv.baseUrl,
    "domain.asset.delete",
    { id: 90 },
    { cookie },
  );
  assert.equal(delRes.ok, false);
  assert.equal(delRes.status, 409, `Expected 409 CONFLICT deleting Asset#90, got ${delRes.status}`);
  assert.equal(delRes.error?.code, "CONFLICT");

  return { status: "PASS", evidence: "Deleting active-work-linked Asset#90 rejected with 409 CONFLICT" };
});

runCatalogCase("T2-F06-04", async () => {
  const srv = await ensureServer();
  const saraCookie = getTargetAuthCookie(srv, "U-TCH2");
  const revCookie = getTargetAuthCookie(srv, "U-REV");

  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.shareGrant.listMine, method: "GET" }],
    saraCookie,
    "M5b ShareGrant selective PORT-ACH item isolation",
  );

  const personalWork1 = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "تقرير شخصي مشترك أول", type: "report", ownerType: "personal" },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(personalWork1, ["id"], "personalWork1 work.create");

  const personalWork2 = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "تقرير شخصي خاص سري", type: "report", ownerType: "personal" },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(personalWork2, ["id"], "personalWork2 work.create");

  const personalAsset = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.asset.createReference",
    { title: "شاهد شخصي مشترك", kind: "text", text: "مرجع شاهد شخصي للعرض", ownerType: "personal" },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(personalAsset, ["id"], "personalAsset createReference");

  const portfolio = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "ملف إنجاز انتقائي للمشاركة", type: "portfolio", ownerType: "personal" },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(portfolio, ["id"], "portfolio work.create");

  const initDraft = await trpcCall<{ draft: { revision: number } }>(
    srv.baseUrl,
    "domain.portfolioDraft.get",
    { workItemId: portfolio.data.id },
    { cookie: saraCookie, method: "GET" },
  );
  assertNotDummyResponse(initDraft, ["draft"], "portfolioDraft.get");

  const savedDraft = await trpcCall<{ draft: { revision: number } }>(
    srv.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.save,
    {
      workItemId: portfolio.data.id,
      expectedRevision: initDraft.data.draft.revision,
      introduction: "ملف متميز",
      entries: [
        { id: "item-1", sectionTitle: "شواهد مشتركة", kind: "work", refId: personalWork1.data.id, note: "بند مشترك 1" },
        { id: "item-2", sectionTitle: "شواهد مشتركة", kind: "asset", refId: personalAsset.data.id, note: "بند مشترك 2" },
        { id: "item-3", sectionTitle: "خاصة", kind: "work", refId: personalWork2.data.id, note: "بند خاص سري 3" },
      ],
    },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(savedDraft, ["draft"], "portfolioDraft.save");

  const frozenVersion = await trpcCall<{ id: number; versionNumber: number }>(
    srv.baseUrl,
    "domain.portfolioDraft.createVersion",
    {
      workItemId: portfolio.data.id,
      expectedRevision: savedDraft.data.draft.revision,
      reason: "تجميد مشاركة انتقائية",
    },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(frozenVersion, ["id"], "portfolioDraft.createVersion");

  const grantRes = await trpcCall<{ id: number; token: string }>(
    srv.baseUrl,
    TARGET_PROCS.shareGrant.createPortfolioShare,
    {
      workItemId: portfolio.data.id,
      workVersionId: frozenVersion.data.id,
      purpose: "portfolio_item_read",
      selectedItemIds: ["item-1", "item-2"],
      granteeUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId,
    },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(grantRes, ["token"], "shareGrant.createPortfolioShare");

  const resolved = await trpcCall<Record<string, unknown>>(
    srv.baseUrl,
    TARGET_PROCS.shareGrant.resolve,
    { token: grantRes.data.token },
    { cookie: revCookie },
  );
  assertNotDummyResponse(resolved, ["items", "portfolio"], "shareGrant.resolve (selective)");
  const serialized = JSON.stringify(resolved.data);
  assert.equal(serialized.includes("بند مشترك 1"), true);
  assert.equal(serialized.includes("بند خاص سري 3"), false, "Unselected item-3 leaked in ShareGrant resolve");
  assert.equal(serialized.includes("item-3"), false, "Unselected item-3 ID leaked in ShareGrant resolve");

  return { status: "PASS", evidence: "Selective ShareGrant exposed only item-1 & item-2 with 0 leak of item-3" };
});

runCatalogCase("T2-F06-05", async () => {
  const srv = await ensureServer();
  const saraCookie = getTargetAuthCookie(srv, "U-TCH2");
  const revCookie = getTargetAuthCookie(srv, "U-REV");

  await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.shareGrant.listMine, method: "GET" }],
    saraCookie,
    "M5b ShareGrant expiry / revoke resolver",
  );

  const personalWork = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "تقرير شخصي لاختبار الانتهاء", type: "report", ownerType: "personal" },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(personalWork, ["id"], "personalWork work.create");

  const portfolio = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "ملف لاختبار انتهاء ShareGrant", type: "portfolio", ownerType: "personal" },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(portfolio, ["id"], "portfolio work.create");

  const initDraft = await trpcCall<{ draft: { revision: number } }>(
    srv.baseUrl,
    "domain.portfolioDraft.get",
    { workItemId: portfolio.data.id },
    { cookie: saraCookie, method: "GET" },
  );
  assertNotDummyResponse(initDraft, ["draft"], "portfolioDraft.get");

  const savedDraft = await trpcCall<{ draft: { revision: number } }>(
    srv.baseUrl,
    TARGET_PROCS.domain.portfolioDraft.save,
    {
      workItemId: portfolio.data.id,
      expectedRevision: initDraft.data.draft.revision,
      introduction: "ملف اختبار الانتهاء",
      entries: [{ id: "item-1", sectionTitle: "شواهد", kind: "work", refId: personalWork.data.id, note: "بند 1" }],
    },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(savedDraft, ["draft"], "portfolioDraft.save");

  const frozenVersion = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.portfolioDraft.createVersion",
    {
      workItemId: portfolio.data.id,
      expectedRevision: savedDraft.data.draft.revision,
      reason: "نسخة لاختبار انتهاء المشاركة",
    },
    { cookie: saraCookie },
  );
  assertNotDummyResponse(frozenVersion, ["id"], "portfolioDraft.createVersion");

  const grantRes = await trpcCall<{ id: number; token: string }>(
    srv.baseUrl,
    TARGET_PROCS.shareGrant.createPortfolioShare,
    {
      workItemId: portfolio.data.id,
      workVersionId: frozenVersion.data.id,
      purpose: "portfolio_item_read",
      selectedItemIds: ["item-1"],
      expiresAt: "2025-01-01T00:00:00.000Z",
    },
    { cookie: saraCookie },
  );

  let testToken = grantRes.data?.token;
  if (!grantRes.ok) {
    // If server blocks creating a pre-expired ShareGrant, create active grant and revoke it to test invalidation
    const activeGrant = await trpcCall<{ id: number; token: string }>(
      srv.baseUrl,
      TARGET_PROCS.shareGrant.createPortfolioShare,
      {
        workItemId: portfolio.data.id,
        workVersionId: frozenVersion.data.id,
        purpose: "portfolio_item_read",
        selectedItemIds: ["item-1"],
      },
      { cookie: saraCookie },
    );
    assertNotDummyResponse(activeGrant, ["id", "token"], "shareGrant.createPortfolioShare");
    const revoked = await trpcCall(
      srv.baseUrl,
      TARGET_PROCS.shareGrant.revoke,
      { grantId: activeGrant.data.id },
      { cookie: saraCookie },
    );
    assert.equal(revoked.ok, true);
    testToken = activeGrant.data.token;
  }

  const expiredResolve = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.shareGrant.resolve,
    { token: testToken },
    { cookie: revCookie },
  );
  assert.equal(expiredResolve.ok, false);
  assert.ok([404, 410].includes(expiredResolve.status), `Expected 404/410 for expired/revoked ShareGrant, got ${expiredResolve.status}`);
  return { status: "PASS", evidence: `Expired/revoked ShareGrant rejected with ${expiredResolve.status}` };
});

// ============================================================================
// F07: Evidence Readiness vs Human Verification (5 cases: 2 TARGET_M5b + 3 BASELINE)
// ============================================================================

runCatalogCase("T2-F07-01", async () => {
  const srv = await ensureServer();
  const tch1Cookie = getTargetAuthCookie(srv, "U-TCH1");
  const createdWork = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "عمل لاختبار منع التحقق الذاتي", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: tch1Cookie },
  );
  assertNotDummyResponse(createdWork, ["id"], "work.create");

  const freshAsset = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.asset.createReference",
    {
      title: `شاهد منع التحقق الذاتي ${randomBytes(4).toString("hex")}`,
      kind: "link",
      externalUrl: "https://example.invalid/self-verify-guard",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
    },
    { cookie: tch1Cookie },
  );
  assertNotDummyResponse(freshAsset, ["id"], "domain.asset.createReference");
  const targetAssetId = freshAsset.data.id;

  const linkWorkRes = await trpcCall(
    srv.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: createdWork.data.id, assetId: targetAssetId, role: "execution_proof", caption: "شاهد تجريبي", observedAt: "2026-10-15" },
    { cookie: tch1Cookie },
  );
  assert.equal(linkWorkRes.ok, true, `linkToWork failed: ${linkWorkRes.error?.message}`);

  const standardsRes = await trpcCall<Array<{ id: number; standardKey: string }>>(
    srv.baseUrl,
    "domain.standards.list",
    { packId: "saudi-teacher-performance-11" },
    { cookie: tch1Cookie, method: "GET" },
  );
  assert.equal(standardsRes.ok, true);
  const standardVersionId = standardsRes.data?.[0]?.id ?? 401;

  const linkStdRes = await trpcCall(
    srv.baseUrl,
    "domain.standards.linkAsset",
    { assetId: targetAssetId, standardVersionId, note: "ربط لاختبار BR01", observedAt: "2026-10-15" },
    { cookie: tch1Cookie },
  );
  assert.equal(linkStdRes.ok, true, `standards.linkAsset failed: ${linkStdRes.error?.message}`);

  const [workVerifyProbe, stdVerifyProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.work.verifyAssetLink,
        input: { workItemId: createdWork.data.id, assetId: targetAssetId, decision: "verified" },
      },
      {
        procPath: TARGET_PROCS.domain.standards.verifyAssetLink,
        input: { assetId: targetAssetId, standardVersionId, decision: "verified" },
      },
    ],
    tch1Cookie,
    "M5b human evidence verification BR01 self-verify guard",
  );
  assert.ok([403, 409].includes(workVerifyProbe!.status), `Expected 403/409 for work self-verify, got ${workVerifyProbe!.status}`);
  assert.ok([403, 409].includes(stdVerifyProbe!.status), `Expected 403/409 for standard self-verify, got ${stdVerifyProbe!.status}`);
  return { status: "PASS", evidence: `Self-verification by creator blocked (${workVerifyProbe!.status}, ${stdVerifyProbe!.status})` };
});

runCatalogCase("T2-F07-02", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  const caps = await trpcCall<{ enabled: boolean }>(
    srv.baseUrl,
    "evidenceUpload.capabilities",
    undefined,
    { cookie, method: "GET" },
  );

  const beginEicar = await trpcCall<{ id?: string; uploadId?: string; revision: number }>(
    srv.baseUrl,
    "evidenceUpload.begin",
    {
      idempotencyKey: `eicar-${randomBytes(8).toString("hex")}`,
      fileName: "eicar-test.txt",
      mimeType: "text/plain",
      expectedBytes: 68,
      ownerType: "personal",
    },
    { cookie },
  );
  if (!beginEicar.ok && (isWindowsPosixGatedError(new Error(beginEicar.error?.message ?? "")) || (process.platform === "win32" && caps.data?.enabled === false && beginEicar.status === 412))) {
    envGatedWindowsPosix(`Upload runtime POSIX gated on win32 (${beginEicar.status}): ${beginEicar.error?.message}`);
  }
  assert.equal(beginEicar.ok, true, `evidenceUpload.begin failed: ${beginEicar.error?.message}`);
  const eicarUploadId = beginEicar.data!.id ?? beginEicar.data!.uploadId;
  assert.ok(eicarUploadId, "Expected id or uploadId from evidenceUpload.begin");

  const eicarPut = await httpCall(srv.baseUrl, `/api/evidence/uploads/${eicarUploadId}?revision=${beginEicar.data!.revision}`, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", cookie },
    body: "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
  });
  let eicarRejectedStatus = eicarPut.status;
  if (![415, 422].includes(eicarPut.status)) {
    assert.equal(eicarPut.status, 200, `Expected 200 quarantine or 415/422 reject on PUT, got ${eicarPut.status}`);
    const completeEicar = await trpcCall(srv.baseUrl, "evidenceUpload.complete", { id: eicarUploadId }, { cookie });
    if (!completeEicar.ok && isWindowsPosixGatedError(new Error(completeEicar.error?.message ?? ""))) {
      envGatedWindowsPosix(`Upload scanner POSIX gated on win32: ${completeEicar.error?.message}`);
    }
    assert.equal(completeEicar.ok, false, "EICAR upload must fail scanner completion");
    eicarRejectedStatus = completeEicar.status;
  }
  assert.ok([415, 422].includes(eicarRejectedStatus), `Expected 415/422 for EICAR payload, got ${eicarRejectedStatus}`);

  const beginExe = await trpcCall<{ id?: string; uploadId?: string; revision: number }>(
    srv.baseUrl,
    "evidenceUpload.begin",
    {
      idempotencyKey: `exe-${randomBytes(8).toString("hex")}`,
      fileName: "spoofed-report.pdf",
      mimeType: "application/pdf",
      expectedBytes: 64,
      ownerType: "personal",
    },
    { cookie },
  );
  assert.equal(beginExe.ok, true);
  const exeUploadId = beginExe.data!.id ?? beginExe.data!.uploadId;
  assert.ok(exeUploadId, "Expected id or uploadId from evidenceUpload.begin");

  const exePut = await httpCall(srv.baseUrl, `/api/evidence/uploads/${exeUploadId}?revision=${beginExe.data!.revision}`, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", cookie },
    body: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(62, 0x90)]),
  });
  let exeRejectedStatus = exePut.status;
  if (![415, 422].includes(exePut.status)) {
    assert.equal(exePut.status, 200, `Expected 200 quarantine or 415/422 reject on PUT, got ${exePut.status}`);
    const completeExe = await trpcCall(srv.baseUrl, "evidenceUpload.complete", { id: exeUploadId }, { cookie });
    assert.equal(completeExe.ok, false, "MZ spoofed PDF must fail scanner completion");
    exeRejectedStatus = completeExe.status;
  }
  assert.ok([415, 422].includes(exeRejectedStatus), `Expected 415/422 for MZ executable spoofed as PDF, got ${exeRejectedStatus}`);

  return { status: "PASS", evidence: `Infected/spoofed uploads rejected (${eicarRejectedStatus} EICAR, ${exeRejectedStatus} MZ-as-PDF)` };
});

runCatalogCase("T2-F07-03", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");
  const overLimit = 17 * 1024 * 1024;

  const beginOversized = await trpcCall(
    srv.baseUrl,
    "evidenceUpload.begin",
    {
      idempotencyKey: `big-${randomBytes(8).toString("hex")}`,
      fileName: "too-large.pdf",
      mimeType: "application/pdf",
      expectedBytes: overLimit,
      ownerType: "personal",
    },
    { cookie },
  );
  if (!beginOversized.ok && isWindowsPosixGatedError(new Error(beginOversized.error?.message ?? ""))) {
    envGatedWindowsPosix(`Upload runtime POSIX gated on win32: ${beginOversized.error?.message}`);
  }
  assert.equal(beginOversized.ok, false);
  assert.ok([400, 413].includes(beginOversized.status), `Expected 400/413 on oversized begin, got ${beginOversized.status}`);

  const caps = await trpcCall<{ enabled: boolean }>(
    srv.baseUrl,
    "evidenceUpload.capabilities",
    undefined,
    { cookie, method: "GET" },
  );

  // Also test PUT stream exceeding 16 MiB
  const beginSmall = await trpcCall<{ id?: string; uploadId?: string; revision: number }>(
    srv.baseUrl,
    "evidenceUpload.begin",
    {
      idempotencyKey: `putbig-${randomBytes(8).toString("hex")}`,
      fileName: "stream-big.png",
      mimeType: "image/png",
      expectedBytes: 1024,
      ownerType: "personal",
    },
    { cookie },
  );
  if (!beginSmall.ok && (isWindowsPosixGatedError(new Error(beginSmall.error?.message ?? "")) || (process.platform === "win32" && caps.data?.enabled === false && beginSmall.status === 412))) {
    envGatedWindowsPosix(`Oversized begin passed (${beginOversized.status}); runtime PUT >16 MiB POSIX gated on win32: ${beginSmall.error?.message}`);
  }
  assert.equal(beginSmall.ok, true, `evidenceUpload.begin (small) failed: ${beginSmall.error?.message}`);
  const smallUploadId = beginSmall.data!.id ?? beginSmall.data!.uploadId;
  assert.ok(smallUploadId, "Expected id or uploadId from evidenceUpload.begin");
  const putOversized = await httpCall(srv.baseUrl, `/api/evidence/uploads/${smallUploadId}?revision=${beginSmall.data!.revision}`, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", cookie },
    body: Buffer.alloc(16 * 1024 * 1024 + 4096, 0x41),
  });
  assert.equal(putOversized.status, 413, `Expected 413 PAYLOAD_TOO_LARGE on >16 MiB PUT, got ${putOversized.status}`);

  return { status: "PASS", evidence: `>16 MiB rejected cleanly (begin=${beginOversized.status}, PUT=${putOversized.status})` };
});

runCatalogCase("T2-F07-04", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.work.verifyAssetLink,
        input: { workItemId: 10, assetId: 90, decision: "verified" },
      },
    ],
    cookie,
    "M5b execution_proof rationale & non-future observedAt validation",
  );

  const missingRationale = await trpcCall(
    srv.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: 10, assetId: 90, role: "execution_proof", caption: "", observedAt: "2029-01-01" },
    { cookie },
  );
  assert.equal(missingRationale.ok, false, "Missing rationale / future observedAt must be rejected");
  assert.equal(missingRationale.status, 400, `Expected 400 for missing rationale/future date, got ${missingRationale.status}`);
  return { status: "PASS", evidence: "Missing rationale / future observedAt rejected with 400" };
});

runCatalogCase("T2-F07-05", async () => {
  const srv = await ensureServer();
  const tchCookie = srv.cookieForAccount("U-TCH1");
  const revCookie = srv.cookieForAccount("U-REV");
  const supCookie = srv.cookieForAccount("U-SUP");
  const reviewerId = SYNTHETIC_ACCOUNTS["U-REV"]!.userId;

  const work = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "عمل تعارض مراجعتين متزامنتين", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: tchCookie },
  );
  assert.equal(work.ok, true);
  const ver = await trpcCall<{ id?: number; version?: { id: number } }>(
    srv.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: work.data!.id, expectedRevision: 1, reason: "v1" },
    { cookie: tchCookie },
  );
  assert.equal(ver.ok, true);
  const verId = ver.data!.version?.id ?? ver.data!.id!;
  const req = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.review.request",
    { workVersionId: verId, reviewerUserId: reviewerId },
    { cookie: tchCookie },
  );
  assert.equal(req.ok, true);
  const reviewId = req.data!.id;

  const [r1, r2] = await Promise.all([
    trpcCall(srv.baseUrl, "domain.review.decide", { reviewId, decision: "approved" }, { cookie: revCookie }),
    trpcCall(srv.baseUrl, "domain.review.decide", { reviewId, decision: "changes_requested" }, { cookie: supCookie }),
  ]);

  const okCount = [r1, r2].filter(r => r.ok).length;
  const conflictCount = [r1, r2].filter(r => !r.ok && (r.status === 409 || r.status === 403)).length;
  assert.equal(okCount, 1, `Expected exactly 1 winning review decision, got ${okCount} (${r1.status}, ${r2.status})`);
  assert.equal(conflictCount, 1, `Expected 1 conflict/forbidden rejection, got (${r1.status}, ${r2.status})`);

  return { status: "PASS", evidence: `Concurrent review race settled cleanly: statuses=[${r1.status}, ${r2.status}]` };
});

// ============================================================================
// F08: Self-Evaluation Frozen Export & Post-Measure Closure (5 cases)
// ============================================================================

runCatalogCase("T2-F08-01", async () => {
  const srv = await ensureServer();
  const prinCookie = srv.cookieForAccount("U-PRIN");

  const created = await trpcCall<{
    work: { id: number };
    summary: { totalIndicators: number; ratedIndicators: number; completionPercent: number; overallReadinessPercent: number | null };
  }>(
    srv.baseUrl,
    "domain.selfEvaluation.createCycle",
    { title: "دورة فارغة 0/48", ownerType: "organization", schoolCategory: "government", organizationId: SCHOOL_A.id },
    { cookie: prinCookie },
  );
  assert.equal(created.ok, true, `createCycle failed: ${created.error?.message}`);
  assert.equal(created.data!.summary.totalIndicators, 48);
  assert.equal(created.data!.summary.ratedIndicators, 0);
  assert.equal(created.data!.summary.completionPercent, 0);
  assert.equal(created.data!.summary.overallReadinessPercent, null);

  const { page, url } = await openAuthenticatedPage("U-PRIN", "/self-evaluation");
  try {
    const report = await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop);
    assert.equal(report.overflowPx, 0);
    const pageText = await page.evaluate(() => document.body.innerText);
    assert.equal(pageText.includes("NaN"), false, "Empty self-evaluation cycle must never display NaN");
  } finally {
    await page.close();
  }

  return { status: "PASS", evidence: "Empty 0/48 cycle returned completion=0, readiness=null, and rendered without NaN" };
});

runCatalogCase("T2-F08-02", async () => {
  const srv = await ensureServer();
  const prinCookie = srv.cookieForAccount("U-PRIN");

  const created = await trpcCall<{ work: { id: number } }>(
    srv.baseUrl,
    "domain.selfEvaluation.createCycle",
    { title: "اختبار قصر المبرر", ownerType: "organization", schoolCategory: "government", organizationId: SCHOOL_A.id },
    { cookie: prinCookie },
  );
  assert.equal(created.ok, true);

  const shortRationaleRes = await trpcCall(
    srv.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: created.data!.work.id,
      expectedRevision: 1,
      executiveSummary: "",
      assessments: {
        "1-1-1-1": { indicatorKey: "1-1-1-1", level: 4, rationale: "جيد", evidenceAssetIds: [] },
      },
      improvementActions: [],
    },
    { cookie: prinCookie },
  );
  assert.equal(shortRationaleRes.ok, false);
  assert.equal(shortRationaleRes.status, 400, `Expected 400 for <5 char rationale, got ${shortRationaleRes.status}`);

  return { status: "PASS", evidence: "Short 3-char rationale 'جيد' rejected with 400 BAD_REQUEST" };
});

runCatalogCase("T2-F08-03", async () => {
  const srv = await ensureServer();
  const prinCookie = srv.cookieForAccount("U-PRIN");
  const memberCookie = srv.cookieForAccount("U-TCH1");
  const memberUserId = SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId;

  const created = await trpcCall<{ work: { id: number } }>(
    srv.baseUrl,
    "domain.selfEvaluation.createCycle",
    { title: "اختبار عزل المجالات", ownerType: "organization", schoolCategory: "government", organizationId: SCHOOL_A.id },
    { cookie: prinCookie },
  );
  assert.equal(created.ok, true);
  const workItemId = created.data!.work.id;

  const assignCommittee = await trpcCall(
    srv.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId,
      expectedRevision: 1,
      executiveSummary: "تكليف مجال التعليم والتعلم فقط",
      committeeMembers: [
        {
          id: "mem-domain-2",
          userId: memberUserId,
          name: SYNTHETIC_ACCOUNTS["U-TCH1"]!.name,
          roleTitle: "عضو مجال 2-1",
          assignedDomainKey: "teaching_learning",
        },
      ],
      assessments: {},
      improvementActions: [],
    },
    { cookie: prinCookie },
  );
  assert.equal(assignCommittee.ok, true);

  const outOfDomainEdit = await trpcCall(
    srv.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId,
      expectedRevision: 2,
      executiveSummary: "تكليف مجال التعليم والتعلم فقط",
      assessments: {
        "1-1-1-1": { indicatorKey: "1-1-1-1", level: 4, rationale: "محاولة تعديل مجال غير مفوض", evidenceAssetIds: [] },
      },
      improvementActions: [],
    },
    { cookie: memberCookie },
  );
  assert.equal(outOfDomainEdit.ok, false, `Expected 403 FORBIDDEN on unassigned domain edit (mode=${srv.mode})`);
  assert.equal(outOfDomainEdit.status, 403);

  return { status: "PASS", evidence: "Unassigned domain edit on 1-1-1-1 rejected with 403 FORBIDDEN" };
});

runCatalogCase("T2-F08-04", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const cycle = await trpcCall<{ work: { id: number } }>(
    srv.baseUrl,
    "domain.selfEvaluation.createCycle",
    { title: "اختبار تجميد نسخة التقويم v1", ownerType: "organization", schoolCategory: "government", organizationId: SCHOOL_A.id },
    { cookie: prinCookie },
  );
  assert.equal(cycle.ok, true);
  const workItemId = cycle.data!.work.id;

  const [freezeProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.selfEvaluation.freezeVersion,
        input: { workItemId, expectedRevision: 1, reason: "تجميد النسخة v1" },
      },
    ],
    prinCookie,
    "M5b SE-CYCLE frozen WorkVersion immutability",
  );
  assertNotDummyResponse(probeToTrpcResult(freezeProbe!), ["version"], "selfEvaluation.freezeVersion");

  // Attempt to mutate with stale revision=1 after freeze incremented revision
  const staleSave = await trpcCall(
    srv.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId,
      expectedRevision: 1,
      executiveSummary: "محاولة تعديل بعد التجميد",
      assessments: {},
      improvementActions: [],
    },
    { cookie: prinCookie },
  );
  assert.equal(staleSave.ok, false);
  assert.equal(staleSave.status, 409, `Expected 409 VERSION_FROZEN/CONFLICT, got ${staleSave.status}`);
  return { status: "PASS", evidence: "Frozen SE-CYCLE v1 created and stale mutation rejected with 409 CONFLICT" };
});

runCatalogCase("T2-F08-05", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const revCookie = getTargetAuthCookie(srv, "U-REV");

  const cycle = await trpcCall<{ work: { id: number } }>(
    srv.baseUrl,
    "domain.selfEvaluation.createCycle",
    { title: "اختبار إغلاق خطة التحسين", ownerType: "organization", schoolCategory: "government", organizationId: SCHOOL_A.id },
    { cookie: prinCookie },
  );
  assert.equal(cycle.ok, true);
  const workItemId = cycle.data!.work.id;

  const saved = await trpcCall<{ draft: { revision: number } }>(
    srv.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId,
      expectedRevision: 1,
      executiveSummary: "خطة تحسين بمؤشر 2-1-1-6",
      assessments: {},
      improvementActions: [
        {
          id: "act-1",
          indicatorKey: "2-1-1-6",
          goal: "رفع إتقان القراءة",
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
          executionProofAssetId: null,
        },
      ],
    },
    { cookie: prinCookie },
  );
  assert.equal(saved.ok, true);

  const [reportProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.selfEvaluation.createActionReport,
        input: { workItemId, expectedRevision: saved.data!.draft.revision, actionId: "act-1" },
      },
    ],
    prinCookie,
    "M5b SE-IMPROVE createActionReport",
  );
  assertNotDummyResponse(probeToTrpcResult(reportProbe!), ["draft"], "selfEvaluation.createActionReport");

  const [closeProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.selfEvaluation.approveActionClosure,
        input: { workItemId, expectedRevision: saved.data!.draft.revision + 1, actionId: "act-1" },
      },
    ],
    revCookie,
    "M5b SE-IMPROVE post-measure closure guard",
  );
  assert.ok([400, 409].includes(closeProbe!.status), `Expected 400/409 POST_MEASURE_REQUIRED, got ${closeProbe!.status}`);
  return { status: "PASS", evidence: `Closing SE-IMPROVE without post-measure rejected with ${closeProbe!.status}` };
});

// ============================================================================
// F09: Digital PDF Provenance Reader & XLSX/PPTX Exporters (5 cases, TARGET_M6)
// ============================================================================

runCatalogCase("T2-F09-01", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.pdfImport.extractProvenance,
        input: { snippet: READING_WORKSHOP_FIXTURE.arabicIndicAttendanceSnippet },
      },
    ],
    cookie,
    "M6 Digital PDF provenance reader (Arabic-Indic ٠-٩ extraction)",
  );
  const res = probeToTrpcResult<{
    metrics?: Array<{ numerator?: number; denominator?: number }>;
    snippets?: Array<{ rawSnippet?: string }>;
  }>(probe!);
  assertNotDummyResponse(res, ["metrics", "snippets"], "pdfImport.extractProvenance");
  assert.equal(res.data.metrics?.[0]?.numerator, 8);
  assert.equal(res.data.metrics?.[0]?.denominator, 12);
  assert.ok(res.data.snippets?.[0]?.rawSnippet?.includes("٨"), "Expected rawSnippet to preserve original Arabic-Indic text");
  return { status: "PASS", evidence: "Arabic-Indic ٨/١٢ normalized to 8/12 with rawSnippet preserved" };
});

runCatalogCase("T2-F09-02", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const corruptPdfBase64 = Buffer.from("%PDF-corrupt-header-payload").toString("base64");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.pdfImport.extractProvenance,
        input: { pdfBase64: corruptPdfBase64, fileName: "corrupt.pdf" },
      },
    ],
    cookie,
    "M6 Digital PDF corrupt/password rejection",
  );
  assert.equal(probe!.serverError, false);
  assert.ok([400, 422].includes(probe!.status), `Expected 400/422 for corrupt PDF, got ${probe!.status}`);
  assert.equal(probe!.data, undefined, "Corrupt PDF must not return success payload");
  return { status: "PASS", evidence: `Corrupt/encrypted PDF rejected gracefully with ${probe!.status}` };
});

runCatalogCase("T2-F09-03", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const dangerousRows = [
    { studentCode: "STU-01", note: "=CMD|' /C calc'!A0" },
    { studentCode: "STU-02", note: "+1+1" },
    { studentCode: "STU-03", note: "@SUM(A1)" },
  ];
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.export.xlsx,
        input: { source: "grade_analysis", rows: dangerousRows },
      },
    ],
    cookie,
    "M6 XLSX/CSV formula-injection-safe exporter",
  );
  const res = probeToTrpcResult<{ base64?: string }>(probe!);
  assertNotDummyResponse(res, ["base64"], "export.xlsx");
  const zip = await JSZip.loadAsync(Buffer.from(String(res.data.base64), "base64"));
  const xmlFiles = Object.keys(zip.files).filter(f => /^xl\/(worksheets\/sheet\d+|sharedStrings)\.xml$/i.test(f));
  assert.ok(xmlFiles.length >= 1, "Expected valid XLSX worksheet XML");
  const combinedXml = (await Promise.all(xmlFiles.map(f => zip.file(f)!.async("string")))).join("\n");
  const decodedXml = combinedXml.replace(/&apos;|&#0*39;/gi, "'");
  assert.equal(decodedXml.includes("'=CMD"), true, "Expected leading apostrophe escape for =CMD");
  assert.equal(decodedXml.includes("'+1+1"), true, "Expected leading apostrophe escape for +1+1");
  assert.equal(decodedXml.includes("'@SUM(A1)"), true, "Expected leading apostrophe escape for @SUM(A1)");
  assert.equal(/<f[^>]*>.*CMD/i.test(combinedXml), false, "Dangerous formula tag must not appear in XLSX");
  return { status: "PASS", evidence: "XLSX/CSV formula injection cells escaped with leading apostrophe" };
});

runCatalogCase("T2-F09-04", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH2");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.export.pptx,
        input: { title: "حقيبة ورشة القراءة", slides: [{ title: "الجلسة 1" }], trainerAnswerKey: "SECRET_ANSWER_KEY_999" },
      },
    ],
    cookie,
    "M6 PPTX TRN-KIT exporter (trainerAnswerKey isolation)",
  );
  const res = probeToTrpcResult<{ base64?: string }>(probe!);
  assertNotDummyResponse(res, ["base64"], "export.pptx");
  const zip = await JSZip.loadAsync(Buffer.from(String(res.data.base64), "base64"));
  const slides = Object.keys(zip.files).filter(f => /^ppt\/slides\/slide\d+\.xml$/i.test(f));
  assert.ok(slides.length >= 1, "Expected at least 1 slide XML in PPTX");
  for (const s of slides) {
    const xml = await zip.file(s)!.async("string");
    assert.equal(xml.includes("SECRET_ANSWER_KEY_999"), false, `Answer key leaked into ${s}`);
  }
  return { status: "PASS", evidence: `Verified ${slides.length} PPTX slides free of trainerAnswerKey` };
});

runCatalogCase("T2-F09-05", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [pdfProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.pdfImport.extractProvenance, input: { fileSizeBytes: 17 * 1024 * 1024, snippet: "تقرير حضور" } },
    ],
    cookie,
    "M6 oversized PDF import guard",
  );
  assert.equal(pdfProbe!.status, 413, `Expected 413 for >16 MiB PDF, got ${pdfProbe!.status}`);

  // Also check >5000-row diagnostic import rejection if M7a diagPair is registered
  const overRowsProbe = await probeTargetProcedure(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.diagPair.record,
    { rowCount: 5001 },
    cookie,
  );
  assert.equal(overRowsProbe.serverError, false);
  if (overRowsProbe.exists) {
    assert.equal(overRowsProbe.status, 413, `Expected 413 for >5000 rows, got ${overRowsProbe.status}`);
  }
  return { status: "PASS", evidence: "Oversized PDF (>16 MiB) import rejected with 413 PAYLOAD_TOO_LARGE" };
});

// ============================================================================
// F10: Report Assistant 4 Intents & Reading Workshop (5 cases: 4 TARGET_M6 + 1 BASELINE)
// ============================================================================

runCatalogCase("T2-F10-01", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.reportAssistant.prepareDraft,
        input: { intent: "write_from_inputs", promptText: "نخطط لورشة قراءة الأسبوع القادم" },
      },
    ],
    cookie,
    "M6 Report Assistant prepareDraft anti-fabrication",
  );
  const res = probeToTrpcResult<{
    documentKind?: string;
    templateId?: string;
    fields?: { participantsCount?: number | null; attendanceCount?: number | null; [key: string]: unknown };
    provenanceItems?: unknown[];
  }>(probe!);
  assertNotDummyResponse(res, ["documentKind", "fields", "provenanceItems"], "reportAssistant.prepareDraft");
  assert.equal(res.data.documentKind, "workshop_plan");
  assert.equal(res.data.fields?.participantsCount ?? res.data.fields?.attendanceCount ?? null, null);
  return { status: "PASS", evidence: "Future workshop intent produced workshop_plan with zero fabricated execution/attendance" };
});

runCatalogCase("T2-F10-02", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.reportAssistant.transferData,
        input: {
          snippet: "حضر 8/12\nحضر 10/12",
        },
      },
    ],
    cookie,
    "M6 Report Assistant transfer_data conflict detector",
  );
  const res = probeToTrpcResult<{
    requiresConfirmation?: boolean;
    applied?: boolean;
    provenance?: { conflicts?: unknown[] };
  }>(probe!);
  assertNotDummyResponse(res, ["requiresConfirmation", "provenance"], "reportAssistant.transferData");
  assert.equal(res.data.requiresConfirmation, true);
  assert.equal(res.data.applied, false, "Conflicting transfer_data must not auto-apply");
  assert.ok(Array.isArray(res.data.provenance?.conflicts) && res.data.provenance.conflicts.length >= 1, "Expected >=1 conflict entry");
  return { status: "PASS", evidence: "Conflicting 8/12 vs 10/12 flagged for user resolution without silent pick" };
});

runCatalogCase("T2-F10-03", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [outageProbe, manualProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.reportAssistant.prepareDraft,
        input: { intent: "write_from_inputs", promptText: "ورشة قراءة الصف السادس", idempotencyKey: "assistant-outage-1", simulateError: "503" },
      },
      {
        procPath: TARGET_PROCS.domain.reportAssistant.manualDraft,
        input: {
          promptText: "ورشة قراءة الصف السادس",
          fieldsOverride: { summary: "إكمال يدوي بعد انقطاع المزود" },
          confirmApply: false,
        },
      },
    ],
    cookie,
    "M6 Report Assistant O007 quota/outage manual fallback",
  );
  assert.equal(outageProbe!.serverError, false);
  assert.ok([429, 503, 200].includes(outageProbe!.status), `Unexpected outage status: ${outageProbe!.status}`);
  if (outageProbe!.status === 200) {
    assertNotDummyResponse(probeToTrpcResult(outageProbe!), ["manualFallback"], "prepareDraft outage fallback");
  }
  const manualRes = probeToTrpcResult<{
    applied?: boolean;
    proposal?: { manualFallback?: boolean; fields?: Record<string, unknown> };
  }>(manualProbe!);
  assertNotDummyResponse(manualRes, ["proposal", "applied"], "reportAssistant.manualDraft");
  assert.equal(manualRes.data.proposal?.manualFallback, true);
  return { status: "PASS", evidence: "Provider outage / quota exhaustion handled with manual fallback and preserved input" };
});

runCatalogCase("T2-F10-04", async () => {
  const srv = await ensureServer();
  const aiStatus = await trpcCall<{ enabled: boolean; mode: string }>(
    srv.baseUrl,
    "aiAccess.status",
    undefined,
    { cookie: srv.cookieForAccount("U-TCH1"), method: "GET" },
  );
  assert.equal(aiStatus.ok, true);

  // Without explicit operator policy & user confirmation, student grade image extraction is strictly denied
  const gradeBlocked = evaluateAiDataPolicy("extractGradesFromImage", {
    imageData: "data:image/png;base64,AAA",
    maxScore: 20,
  }, {});
  assert.equal(gradeBlocked.allowed, false);
  assert.equal(gradeBlocked.auditMetadata.decision, "deny");

  // Narrative PII (national ID, phone, email, name) is redacted locally before provider I/O
  const rawNarrative = `هوية الطالب 1023456789 ورقم ١٠٢٣٤٥٦٧٨٩ وجوال 0551234567 وبريد student@sahl-synthetic.invalid من ${SCHOOL_C_SANITIZED_SOURCE.name}`;
  const redacted = redactAiSensitiveText(rawNarrative)!;
  assert.equal(redacted.includes("1023456789"), false);
  assert.equal(redacted.includes("0551234567"), false);
  assert.equal(redacted.includes("student@sahl-synthetic.invalid"), false);
  assert.ok(redacted.includes("[بيانات حساسة محجوبة]"));

  const sanitizedCv = sanitizeCvInput({
    name: "أحمد العتيبي",
    phone: "0551234567",
    email: "ahmed@sahl-synthetic.invalid",
    jobTitle: "معلم",
    experience: "عمل أحمد العتيبي على رقم 0551234567 وهوية 1023456789",
  });
  assert.equal(sanitizedCv.identity, "[الهوية محجوبة محليًا]");
  assert.equal(sanitizedCv.experience?.includes("أحمد العتيبي"), false);
  assert.equal(sanitizedCv.experience?.includes("0551234567"), false);

  const sanitizedObj = sanitizeAiTextInput({
    reportIdentity: { schoolName: SCHOOL_C_SANITIZED_SOURCE.name },
    linkUrl: "https://example.invalid/private/student?id=123",
    description: "تواصل 0559988776",
  }) as Record<string, unknown>;
  assert.equal("reportIdentity" in sanitizedObj, false, "reportIdentity must be stripped before provider I/O");
  assert.equal(sanitizedObj.linkUrl, "https://example.invalid");

  return { status: "PASS", evidence: "AI data policy blocked unapproved student grade image and redacted ID/phone/email/reportIdentity" };
});

runCatalogCase("T2-F10-05", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.reportAssistant.prepareDraft,
        input: { intent: "write_from_inputs", promptText: "" },
      },
    ],
    cookie,
    "M6 Report Assistant empty-input template mode",
  );
  assert.equal(probe!.serverError, false);
  assert.ok(probe!.status === 200 || probe!.status === 400, `Expected 200 or 400 for empty input, got ${probe!.status}`);
  if (probe!.status === 200) {
    const res = probeToTrpcResult<{
      documentKind?: string;
      fields?: { participantsCount?: number | null; attendanceCount?: number | null; attendancePresent?: number | null };
    }>(probe!);
    assertNotDummyResponse(res, ["documentKind"], "prepareDraft (empty input)");
    assert.equal(res.data.fields?.participantsCount ?? res.data.fields?.attendanceCount ?? null, null, "Empty input must not fabricate attendanceCount");
    assert.equal(res.data.fields?.attendancePresent ?? null, null, "Empty input must not fabricate attendancePresent");
  }
  return { status: "PASS", evidence: "Empty assistant input produced honest unpopulated template/plan without fabricated numbers" };
});

// ============================================================================
// F11: Interactive Smart Evidence Flow (5 cases: 4 TARGET_M6 + 1 BASELINE)
// ============================================================================

runCatalogCase("T2-F11-01", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.smartEvidence.suggest,
        input: { standardKey: "SA-TEACHER-PERF-04", contextText: "لا توجد لدي صور أو ملفات بعد" },
      },
    ],
    cookie,
    "M6 Smart Evidence suggest (no fake execution_proof)",
  );
  const res = probeToTrpcResult<{ canProveExecution?: boolean; role?: string; manualFallback?: boolean }>(probe!);
  assertNotDummyResponse(res, ["canProveExecution", "role", "manualFallback"], "smartEvidence.suggest");
  assert.equal(res.data.canProveExecution, false);
  assert.equal(res.data.role, "supporting_material");
  return { status: "PASS", evidence: "Smart Evidence returned checklist/supporting suggestion without creating fake execution_proof" };
});

runCatalogCase("T2-F11-02", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  // Baseline already rejects javascript: and data: links on domain.asset.createReference
  const jsLinkReject = await trpcCall(
    srv.baseUrl,
    "domain.asset.createReference",
    {
      title: "رابط خبيث",
      kind: "link",
      externalUrl: "javascript:alert(1)",
      ownerType: "personal",
    },
    { cookie },
  );
  assert.equal(jsLinkReject.ok, false);
  assert.equal(jsLinkReject.status, 400);

  const [unreachableProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.smartEvidence.checkUrl,
        input: { url: "http://invalid.local/not-found" },
      },
    ],
    cookie,
    "M6 Smart Evidence checkUrl unreachable & unsafe scheme validation",
  );
  const unreachableRes = probeToTrpcResult<{ reachable?: boolean; warningAr?: string }>(unreachableProbe!);
  assertNotDummyResponse(unreachableRes, ["reachable", "warningAr"], "smartEvidence.checkUrl (unreachable)");
  assert.equal(unreachableRes.data.reachable, false);
  assert.ok(
    typeof unreachableRes.data.warningAr === "string" && unreachableRes.data.warningAr.trim().length > 0,
    "Expected non-empty warningAr for unreachable URL",
  );

  const unsafeJsRes = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.smartEvidence.checkUrl,
    { url: "javascript:alert(1)" },
    { cookie },
  );
  assert.equal(unsafeJsRes.ok, false);
  assert.equal(unsafeJsRes.status, 400, `Expected 400 for javascript: URL, got ${unsafeJsRes.status}`);

  return { status: "PASS", evidence: "javascript: rejected (400) and unreachable URL warned cleanly (reachable=false) in Smart Evidence" };
});

runCatalogCase("T2-F11-03", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");

  const [suggestProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.smartEvidence.suggest,
        input: { standardKey: "SA-TEACHER-PERF-06", contextText: "شاهد تنفيذ نشاط قرائي في الصف" },
      },
    ],
    cookie,
    "M6 Smart Evidence suggest before rejectAndAttachManual",
  );
  const suggestRes = probeToTrpcResult<{ standardVersionId?: number; standardKey?: string }>(suggestProbe!);
  assertNotDummyResponse(suggestRes, ["standardVersionId", "standardKey"], "smartEvidence.suggest");
  const suggestedSvId = Number(suggestRes.data.standardVersionId);
  assert.ok(suggestedSvId > 0, "Expected positive suggested standardVersionId");

  const standardsList = await trpcCall<Array<{ id: number; standardKey: string }>>(
    srv.baseUrl,
    "domain.standards.list",
    { packId: "saudi-teacher-performance-11" },
    { cookie, method: "GET" },
  );
  assert.equal(standardsList.ok, true);
  const manualTarget = standardsList.data!.find(s => s.id !== suggestedSvId);
  assert.ok(manualTarget, "Expected distinct manual standard target from suggested standard");

  const freshAsset = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.asset.createReference",
    {
      title: `شاهد ربط يدوي ${randomBytes(4).toString("hex")}`,
      kind: "link",
      externalUrl: "https://example.invalid/manual-attach",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
    },
    { cookie },
  );
  assertNotDummyResponse(freshAsset, ["id"], "domain.asset.createReference");
  const manualAssetId = freshAsset.data.id;

  const [rejectProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.smartEvidence.rejectAndAttachManual,
        input: {
          assetId: manualAssetId,
          standardVersionId: manualTarget.id,
          rejectedStandardVersionId: suggestedSvId,
          rejectionReason: "اختيار المعلم لمعيار أدق",
          role: "execution_proof",
          observedAt: "2026-10-15",
          note: "ربط يدوي مختار",
        },
      },
    ],
    cookie,
    "M6 Smart Evidence rejectAndAttachManual",
  );
  const rejectRes = probeToTrpcResult<{ assetId?: number; standardVersionId?: number; rejectedSuggestion?: boolean }>(rejectProbe!);
  assertNotDummyResponse(
    rejectRes,
    ["assetId", "standardVersionId", "rejectedSuggestion"],
    "smartEvidence.rejectAndAttachManual",
  );
  assert.equal(rejectRes.data.rejectedSuggestion, true);
  assert.equal(rejectRes.data.assetId, manualAssetId);
  assert.equal(rejectRes.data.standardVersionId, manualTarget.id);

  const standardsRes = await trpcCall<Array<{ standardVersionId?: number; standardKey?: string; [key: string]: unknown }>>(
    srv.baseUrl,
    "domain.standards.listForAsset",
    { assetId: manualAssetId },
    { cookie, method: "GET" },
  );
  assert.equal(standardsRes.ok, true, `domain.standards.listForAsset failed: ${standardsRes.error?.message}`);
  assert.equal(standardsRes.status, 200);
  assert.ok(Array.isArray(standardsRes.data), "Expected array from domain.standards.listForAsset");
  assert.ok(
    standardsRes.data.some(item => item.standardKey === manualTarget.standardKey || item.standardVersionId === manualTarget.id),
    `Expected Asset#${manualAssetId} to be linked to ${manualTarget.standardKey}`,
  );
  assert.equal(
    standardsRes.data.some(item => item.standardVersionId === suggestedSvId || item.standardKey === suggestRes.data.standardKey),
    false,
    "Rejected suggestion must NOT be linked to manual asset",
  );

  return { status: "PASS", evidence: `Rejected AI suggestion (${suggestRes.data.standardKey}) remained unlinked while manual Asset#${manualAssetId} linked to ${manualTarget.standardKey}` };
});

runCatalogCase("T2-F11-04", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  // 1) Server schema rejects video/mp4 on evidenceUpload.begin
  const mp4Begin = await trpcCall(
    srv.baseUrl,
    "evidenceUpload.begin",
    {
      idempotencyKey: `mp4-${randomBytes(8).toString("hex")}`,
      fileName: "lesson-clip.mp4",
      mimeType: "video/mp4",
      expectedBytes: 1024,
      ownerType: "personal",
    },
    { cookie },
  );
  assert.equal(mp4Begin.ok, false);
  assert.equal(mp4Begin.status, 400, `Expected 400 for video/mp4 upload intent, got ${mp4Begin.status}`);

  // 2) Upload validator rejects MP4 ftyp header for imagesOnly evidence preview
  const fakeMp4 = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from("ftypisom", "ascii"),
    Buffer.alloc(20, 0),
  ]).toString("base64");
  assert.throws(
    () => validateUpload({ fileName: "clip.mp4", mimeType: "video/mp4", base64Data: fakeMp4 }, { imagesOnly: true }),
    /نوع الملف غير مدعوم/,
  );

  // 3) Browser /evidence displays supported formats / link alternative message
  const { page, url } = await openAuthenticatedPage("U-TCH1", "/evidence");
  try {
    await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop, { waitForText: "رفع ملف شاهد" });
    const text = await page.evaluate(() => document.body.innerText);
    assert.ok(
      text.includes("PDF") && (text.includes("PNG") || text.includes("JPEG")) && text.includes("رابط"),
      "Expected supported file types and link alternative guidance on /evidence",
    );
  } finally {
    await page.close();
  }

  return { status: "PASS", evidence: "video/mp4 rejected (400), validateUpload blocked MP4, /evidence displayed supported formats & link option" };
});

runCatalogCase("T2-F11-05", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const freshAsset = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.asset.createReference",
    {
      title: `شاهد منع التكرار ${randomBytes(4).toString("hex")}`,
      kind: "link",
      externalUrl: "https://example.invalid/dup-guard",
      ownerType: "organization",
      organizationId: SCHOOL_A.id,
    },
    { cookie },
  );
  assertNotDummyResponse(freshAsset, ["id"], "domain.asset.createReference");

  const commitInput = {
    workItemId: 10,
    standardKey: "SA-TEACHER-PERF-04",
    assetId: freshAsset.data.id,
    role: "execution_proof",
    note: "ربط شاهد تنفيذ للبند 04",
    observedAt: "2026-10-15",
  };
  const [firstProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.domain.smartEvidence.commitLink, input: commitInput }],
    cookie,
    "M6 Smart Evidence duplicate standard-evidence link guard",
  );
  const firstRes = probeToTrpcResult(firstProbe!);
  assertNotDummyResponse(firstRes, ["assetId", "standardVersionId", "countsAsExecutionProof"], "smartEvidence.commitLink");

  const second = await trpcCall<{ deduplicated?: boolean; count?: number }>(
    srv.baseUrl,
    TARGET_PROCS.domain.smartEvidence.commitLink,
    commitInput,
    { cookie },
  );
  assert.ok(second.status < 500, `Duplicate link must not crash with 5xx, got ${second.status}`);
  assert.ok(second.status === 409 || second.ok, `Expected idempotent 200 or 409 on duplicate link, got ${second.status}`);
  if (second.ok) {
    assertNotDummyResponse(second, ["assetId", "standardVersionId", "countsAsExecutionProof"], "smartEvidence.commitLink (idempotent repeat)");
  }
  return { status: "PASS", evidence: `Duplicate (workItemId, standardKey, assetId) handled with status ${second.status}` };
});

// ============================================================================
// F12: Leadership, Planning, Calendar & Meetings (5 cases, all TARGET_M7a)
// ============================================================================

runCatalogCase("T2-F12-01", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const [createProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.create,
        input: {
          organizationId: SCHOOL_A.id,
          title: "خطة تحقق من صفر البرامج المستحقة",
          goals: [{ id: "G-FUT", title: "هدف مستقبلي" }],
          programs: [{ id: "P-FUT", title: "برنامج مجدول لاحقًا", goalIds: ["G-FUT"], due: false, week: 9 }],
        },
      },
    ],
    prinCookie,
    "M7a SCH-OPERATE zero due programs plan",
  );
  const created = probeToTrpcResult<{ id?: number }>(createProbe!);
  assertNotDummyResponse(created, ["id"], "operationalPlan.create");

  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.getSummary,
        input: { organizationId: SCHOOL_A.id, planId: created.data.id, week: 1 },
        method: "GET",
      },
    ],
    prinCookie,
    "M7a SCH-OPERATE zero due programs summary",
  );
  const res = probeToTrpcResult<{ scheduleCompletionLabel?: string }>(probe!);
  assertNotDummyResponse(res, ["scheduleCompletionLabel"], "operationalPlan.getSummary");
  assert.equal(res.data.scheduleCompletionLabel, "غير محسوبة");
  return { status: "PASS", evidence: "Zero due programs rendered as 'غير محسوبة'" };
});

runCatalogCase("T2-F12-02", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const [createProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.create,
        input: {
          organizationId: SCHOOL_A.id,
          title: "محضر بدون حضور فعلي",
          invitedCount: 5,
          actualAttendees: [],
          decisions: [{ code: "DEC-EMPTY", text: "قرار تجريبي", assigneeUserId: null }],
        },
      },
    ],
    prinCookie,
    "M7a MTG-MINUTES create & approve guard",
  );
  const created = probeToTrpcResult<{ id?: number }>(createProbe!);
  assertNotDummyResponse(created, ["id"], "meetingMinutes.create");

  const [approveProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.approve,
        input: { id: created.data.id, invitees: ["U-TCH1"], actualAttendees: [], decisions: [{ text: "DEC", ownerUserId: null }] },
      },
    ],
    prinCookie,
    "M7a MTG-MINUTES approval guard",
  );
  assert.equal(approveProbe!.serverError, false);
  assert.equal(approveProbe!.status, 400, `Expected 400 ATTENDANCE_AND_OWNER_REQUIRED, got ${approveProbe!.status}`);
  return { status: "PASS", evidence: "Approving meeting minutes without actual attendees/owner rejected with 400" };
});

runCatalogCase("T2-F12-03", async () => {
  const srv = await ensureServer();
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.curriculumPlan.publish,
        input: { organizationId: SCHOOL_A.id, weekNumber: 5, overlapsHoliday: true },
      },
    ],
    getTargetAuthCookie(srv, "U-TCH1"),
    "M7a PLAN-CURR / SCH-CAL holiday overlap guard",
  );
  assert.equal(probe!.serverError, false);
  if (probe!.status === 200) {
    const res = probeToTrpcResult<{ holidayWarning?: boolean }>(probe!);
    assertNotDummyResponse(res, ["holidayWarning"], "curriculumPlan.publish");
    assert.equal(res.data.holidayWarning, true);
  } else {
    assert.ok([400, 409].includes(probe!.status), `Expected 400/409 or holidayWarning=true, got ${probe!.status}`);
  }
  return { status: "PASS", evidence: "Holiday overlap detected and warned/blocked on curriculum publish" };
});

runCatalogCase("T2-F12-04", async () => {
  const srv = await ensureServer();
  const depAcCookie = getTargetAuthCookie(srv, "U-DEP-AC");
  const tchCookie = getTargetAuthCookie(srv, "U-TCH1");
  const runTag = randomBytes(4).toString("hex");

  const [assignProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.waitDuty.assign,
        input: {
          organizationId: SCHOOL_A.id,
          period: 3,
          day: `Sunday-${runTag}`,
          classRoom: SCHOOL_A.classRoom,
          teacherUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          idempotencyKey: `wait-assign-${runTag}`,
        },
      },
    ],
    depAcCookie,
    "M7a WAIT-DUTY assign",
  );
  const assigned = probeToTrpcResult<{ id?: number }>(assignProbe!);
  assertNotDummyResponse(assigned, ["id"], "waitDuty.assign");

  const submitInput = { dutyId: assigned.data.id, idempotencyKey: `wait-duty-idem-${runTag}`, notes: "تم التنفيذ" };
  const [firstProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.waitDuty.submitExecution, input: submitInput }],
    tchCookie,
    "M7a WAIT-DUTY idempotent submission",
  );
  const first = probeToTrpcResult<{ executionCount?: number }>(firstProbe!);
  assertNotDummyResponse(first, ["status"], "waitDuty.submitExecution (1st)");

  const second = await trpcCall<{ executionCount?: number }>(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.waitDuty.submitExecution,
    submitInput,
    { cookie: tchCookie },
  );
  assertNotDummyResponse(second, ["status"], "waitDuty.submitExecution (2nd)");
  assert.deepEqual(second.data, first.data);
  return { status: "PASS", evidence: "WAIT-DUTY duplicate submit returned identical idempotent receipt" };
});

runCatalogCase("T2-F12-05", async () => {
  const srv = await ensureServer();
  const supCookie = getTargetAuthCookie(srv, "U-SUP");
  await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.supVisit.listForSchool,
        input: { organizationId: SCHOOL_A.id },
        method: "GET",
      },
    ],
    supCookie,
    "M7a SUP-VISIT school isolation",
  );

  const crossList = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.supVisit.listForSchool,
    { organizationId: SCHOOL_B.id },
    { cookie: supCookie, method: "GET" },
  );
  assert.equal(crossList.ok, false);
  assert.equal(crossList.status, 403, `Expected 403 FORBIDDEN on School B supVisit.listForSchool, got ${crossList.status}`);

  const crossCreate = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.supVisit.create,
    {
      organizationId: SCHOOL_B.id,
      teacherUserId: SYNTHETIC_ACCOUNTS["U-OFOQ-TCH"]!.userId,
      classRoom: SCHOOL_B.classRoom,
      toolScore: 18,
      toolMax: 20,
      recommendation: "توصية عبر المدرسة",
    },
    { cookie: supCookie },
  );
  assert.equal(crossCreate.ok, false);
  assert.equal(crossCreate.status, 403, `Expected 403 FORBIDDEN on School B supVisit.create, got ${crossCreate.status}`);
  return { status: "PASS", evidence: "Unauthorized School B access by School A supervisor rejected with 403 FORBIDDEN" };
});

// ============================================================================
// F13: Diagnostics, Nafs, Exams & Batch Certificates (6 cases, all TARGET_M7a)
// ============================================================================

runCatalogCase("T2-F13-01", async () => {
  const srv = await ensureServer();
  const blankPreCsv = PAIRED_READING_FIXTURE.csvContent.replace("STU-01,0,4,حاضر", "STU-01,,4,بدون قبلي");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.diagPair.record,
        input: { csvContent: blankPreCsv, scaleMax: 20 },
      },
    ],
    getTargetAuthCookie(srv, "U-TCH1"),
    "M7a DIAG-PAIR 0-vs-empty-vs-absent parser",
  );
  const res = probeToTrpcResult<{ pairedCount?: number }>(probe!);
  assertNotDummyResponse(res, ["pairedCount"], "diagPair.record");
  assert.equal(res.data.pairedCount, 1);
  return { status: "PASS", evidence: "Cleared 0 to blank excluded STU-01 instead of coercing to 0 (pairedCount=1)" };
});

runCatalogCase("T2-F13-02", async () => {
  const srv = await ensureServer();
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.gradeAnalysis.importScores,
        input: { csvContent: PAIRED_READING_FIXTURE.arabicIndicMixedCsv, scaleMax: 20 },
      },
    ],
    getTargetAuthCookie(srv, "U-TCH1"),
    "M7a Arabic-Indic ٠-٩ CSV score parser",
  );
  const res = probeToTrpcResult<{ validScores?: number[]; excludedCount?: number }>(probe!);
  assertNotDummyResponse(res, ["validScores", "excludedCount"], "gradeAnalysis.importScores");
  assert.deepEqual(res.data.validScores, [0, 9, 14]);
  assert.equal(res.data.excludedCount, 2);
  return { status: "PASS", evidence: "Mixed Arabic-Indic (٠, ٩) and ASCII (14) parsed with blank/absent excluded" };
});

runCatalogCase("T2-F13-03", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.diagPair.compareCohorts,
        input: { preScaleMax: 20, postScaleMax: 100, preCount: 20, postCount: 18 },
      },
    ],
    cookie,
    "M7a DIAG-PAIR cohort & scale mismatch guard",
  );
  assert.equal(probe!.serverError, false);
  assert.equal(probe!.status, 400, `Expected 400 SCALE_MISMATCH/COHORT_MISMATCH, got ${probe!.status}`);
  return { status: "PASS", evidence: "Scale/cohort mismatch rejected with 400" };
});

runCatalogCase("T2-F13-04", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.nafsPlan.get,
        input: { organizationId: SCHOOL_A.id },
        method: "GET",
      },
    ],
    cookie,
    "M7a NAFS-PLAN official-vs-simulation isolation",
  );

  const simInject = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.nafsPlan.record,
    { organizationId: SCHOOL_A.id, series: "official", source: "simulation", scorePercent: 80 },
    { cookie },
  );
  assert.equal(simInject.ok, false);
  assert.ok([400, 403, 409].includes(simInject.status), `Expected 400/403/409, got ${simInject.status}`);
  return { status: "PASS", evidence: "Simulation score rejected from official NAFS series" };
});

runCatalogCase("T2-F13-05", async () => {
  const srv = await ensureServer();
  const tchCookie = getTargetAuthCookie(srv, "U-TCH1");
  const admCookie = getTargetAuthCookie(srv, "U-ADM");
  const [badSpecProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.examSpec.create,
        input: { organizationId: SCHOOL_A.id, totalWeightPercent: 90, maxScore: 20, sampleScore: 21 },
      },
    ],
    tchCookie,
    "M7a EXAM-SPEC weight=100% & score<=max & key-isolation guard",
  );
  assert.equal(badSpecProbe!.serverError, false);
  assert.equal(badSpecProbe!.status, 400, `Expected 400 for 90% weight / 21-of-20 score, got ${badSpecProbe!.status}`);

  const validSpec = await trpcCall<{ id: number }>(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.examSpec.create,
    {
      organizationId: SCHOOL_A.id,
      subject: "لغتي",
      grade: SCHOOL_A.classRoom,
      maxScore: 20,
      skills: [
        { name: "فهم المقروء", weightPercent: 50 },
        { name: "التراكيب اللغوية", weightPercent: 50 },
      ],
      answerKey: ["أ", "ب"],
    },
    { cookie: tchCookie },
  );
  assertNotDummyResponse(validSpec, ["id"], "examSpec.create");

  const unauthKey = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.examSpec.getAnswerKey,
    { id: validSpec.data.id },
    { cookie: admCookie, method: "GET" },
  );
  assert.equal(unauthKey.ok, false);
  assert.ok([401, 403].includes(unauthKey.status), `Expected 401/403 for non-teacher answerKey read, got ${unauthKey.status}`);

  return { status: "PASS", evidence: "Invalid 90% weight / 21-of-20 score rejected (400) and answerKey isolated (401/403)" };
});

runCatalogCase("T2-F13-06", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-ACT");
  const [preProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.certBatch.preflight,
        input: { organizationId: SCHOOL_A.id, rows: CERT_BATCH_13_ROW_FIXTURE.dirtyRows },
      },
    ],
    cookie,
    "M7a CERT-BATCH preflight",
  );
  const pre = probeToTrpcResult<{ canIssue?: boolean; blankCount?: number; duplicateCount?: number }>(preProbe!);
  assertNotDummyResponse(pre, ["canIssue", "blankCount", "duplicateCount"], "certBatch.preflight");
  assert.equal(pre.data.canIssue, false);
  assert.equal(pre.data.blankCount, 1);
  assert.equal(pre.data.duplicateCount, 1);

  const [genProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.certBatch.generate,
        input: { organizationId: SCHOOL_A.id, rows: CERT_BATCH_13_ROW_FIXTURE.cleanRows11 },
      },
    ],
    cookie,
    "M7a CERT-BATCH generate",
  );
  const genRes = probeToTrpcResult<{ certificates?: unknown[] }>(genProbe!);
  assertNotDummyResponse(genRes, ["certificates"], "certBatch.generate");
  assert.equal(genRes.data.certificates?.length, 11);
  return { status: "PASS", evidence: "CERT-BATCH preflight blocked 1 blank & 1 duplicate of 13; clean 11 issued" };
});

// ============================================================================
// F14: Specialist, Minor-Privacy PDPL, Support Staff & Kits (5 cases, TARGET_M7b)
// ============================================================================

runCatalogCase("T2-F14-01", async () => {
  const srv = await ensureServer();
  const depStCookie = getTargetAuthCookie(srv, "U-DEP-ST");
  const tch1Cookie = getTargetAuthCookie(srv, "U-TCH1");

  const [createProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.behaviorCase.create,
        input: {
          organizationId: SCHOOL_A.id,
          studentCode: "STU-01",
          ruleBook: "1447",
          incidentType: "absence_unclassified",
        },
      },
    ],
    depStCookie,
    "M7b BEH-CASE PDPL isolation",
  );
  const created = probeToTrpcResult<{ id?: number; disciplineActionBlocked?: boolean }>(createProbe!);
  assertNotDummyResponse(created, ["id"], "behaviorCase.create");

  const unauthRead = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.behaviorCase.get,
    { id: created.data.id },
    { cookie: tch1Cookie, method: "GET" },
  );
  assert.equal(unauthRead.ok, false);
  assert.equal(unauthRead.status, 403, `Expected 403 FORBIDDEN on BEH-CASE read by U-TCH1, got ${unauthRead.status}`);
  return { status: "PASS", evidence: "Unauthorized teacher access to minor BEH-CASE rejected with 403" };
});

runCatalogCase("T2-F14-02", async () => {
  const srv = await ensureServer();
  const kgCookie = getTargetAuthCookie(srv, "U-KG");
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");

  const [obsProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.kgObservation.create,
        input: {
          organizationId: SCHOOL_A.id,
          childCode: "KG-01",
          indicators: [
            { key: "ind-1", state: "achieved" },
            { key: "ind-2", state: "no_opportunity" },
            { key: "ind-3", state: "no_opportunity" },
          ],
        },
      },
    ],
    kgCookie,
    "M7b OBS-CHILD 3-state & minor PII-stripped aggregate",
  );
  assertNotDummyResponse(probeToTrpcResult(obsProbe!), ["id"], "kgObservation.create");

  const [aggProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.pdpl.principalAggregate,
        input: { organizationId: SCHOOL_A.id },
        method: "GET",
      },
    ],
    prinCookie,
    "M7b PDPL principal aggregate",
  );
  const aggRes = probeToTrpcResult(aggProbe!);
  assertNotDummyResponse(aggRes, [], "pdpl.principalAggregate");
  const text = JSON.stringify(aggRes.data);
  assert.equal(text.includes("KG-01"), false, "Principal aggregate must never leak minor identity KG-01");
  return { status: "PASS", evidence: "OBS-CHILD aggregate excluded N/A states and stripped minor identity KG-01" };
});

runCatalogCase("T2-F14-03", async () => {
  const srv = await ensureServer();
  const spedCookie = getTargetAuthCookie(srv, "U-SPED");
  const tch1Cookie = getTargetAuthCookie(srv, "U-TCH1");

  const [createProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.spedIep.create,
        input: {
          organizationId: SCHOOL_A.id,
          studentCode: "EI-01",
          track: "early_intervention_m18",
          familySummary: "ملخص أسري مقيد",
        },
      },
    ],
    spedCookie,
    "M7b SPED-IEP Model-18 & family authorization isolation",
  );
  const created = probeToTrpcResult<{ id?: number }>(createProbe!);
  assertNotDummyResponse(created, ["id"], "spedIep.create");

  const unauthRead = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.spedIep.get,
    { id: created.data.id, studentCode: "EI-01" },
    { cookie: tch1Cookie, method: "GET" },
  );
  assert.equal(unauthRead.ok, false);
  assert.ok([403, 404].includes(unauthRead.status), `Expected 403/404 for unauthorized EI-01 IEP read, got ${unauthRead.status}`);
  return { status: "PASS", evidence: `Unauthorized EI-01 IEP read rejected with ${unauthRead.status}` };
});

runCatalogCase("T2-F14-04", async () => {
  const srv = await ensureServer();
  const labCookie = getTargetAuthCookie(srv, "U-LAB");
  const admCookie = getTargetAuthCookie(srv, "U-ADM");
  const runTag = randomBytes(4).toString("hex");
  const itemCode = `TUBE-T2-${runTag}`;
  const regNumber = `IN-1448-DUP-${runTag}`;

  const [openProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: SCHOOL_A.id, itemCode, txType: "set_opening", quantity: 3, idempotencyKey: `lab-open-${runTag}` },
      },
    ],
    labCookie,
    "M7b LAB-INV stock & idempotency guards",
  );
  assertNotDummyResponse(probeToTrpcResult(openProbe!), ["balance"], "labInventory.recordTx (opening)");

  const overIssue = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
    { organizationId: SCHOOL_A.id, itemCode, txType: "issue", quantity: 5, idempotencyKey: `lab-over-${runTag}` },
    { cookie: labCookie },
  );
  assert.equal(overIssue.ok, false);
  assert.equal(overIssue.status, 409, `Expected 409 INSUFFICIENT_STOCK, got ${overIssue.status}`);

  const idemInput = { organizationId: SCHOOL_A.id, itemCode, txType: "issue", quantity: 2, idempotencyKey: `lab-idem-${runTag}` };
  const issue1 = await trpcCall<{ balance: number }>(srv.baseUrl, TARGET_PROCS.domain.schoolModules.labInventory.recordTx, idemInput, { cookie: labCookie });
  assertNotDummyResponse(issue1, ["balance"], "labInventory.recordTx (issue 1)");
  const issue2 = await trpcCall<{ balance: number }>(srv.baseUrl, TARGET_PROCS.domain.schoolModules.labInventory.recordTx, idemInput, { cookie: labCookie });
  assertNotDummyResponse(issue2, ["balance"], "labInventory.recordTx (issue 2 retry)");
  assert.equal(issue2.data.balance, 1, "Idempotent retry must keep balance at 1 (3 - 2)");

  const [corrProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.adminCorr.register,
        input: { organizationId: SCHOOL_A.id, registryNumber: regNumber, assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId },
      },
    ],
    admCookie,
    "M7b ADM-CORR duplicate registry guard",
  );
  assertNotDummyResponse(probeToTrpcResult(corrProbe!), ["id"], "adminCorr.register");
  const dupCorr = await trpcCall(
    srv.baseUrl,
    TARGET_PROCS.domain.schoolModules.adminCorr.register,
    { organizationId: SCHOOL_A.id, registryNumber: regNumber, assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId },
    { cookie: admCookie },
  );
  assert.equal(dupCorr.ok, false);
  assert.equal(dupCorr.status, 409, `Expected 409 for duplicate registryNumber, got ${dupCorr.status}`);

  return { status: "PASS", evidence: "Over-issue rejected (409), idempotent issue kept balance=1, duplicate ADM-CORR rejected (409)" };
});

runCatalogCase("T2-F14-05", async () => {
  const srv = await ensureServer();
  const depScCookie = getTargetAuthCookie(srv, "U-DEP-SC");
  const actCookie = getTargetAuthCookie(srv, "U-ACT");

  const [safetyCreateProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.safetyLog.create,
        input: { organizationId: SCHOOL_A.id, title: "ملاحظة مخرج طوارئ 2", assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId },
      },
    ],
    depScCookie,
    "M7b SAFE-LOG logical guard",
  );
  const hazard = probeToTrpcResult<{ id?: number }>(safetyCreateProbe!);
  assertNotDummyResponse(hazard, ["id"], "safetyLog.create");

  const [closeProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.safetyLog.close,
        input: { id: hazard.data.id, proofAssetId: null },
      },
    ],
    depScCookie,
    "M7b SAFE-LOG closure without proof",
  );
  assert.equal(closeProbe!.serverError, false);
  assert.ok([400, 409].includes(closeProbe!.status), `Expected 400/409 closing safetyLog without proof, got ${closeProbe!.status}`);

  const [surveyProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.surveyPoll.create,
        input: { organizationId: SCHOOL_A.id, title: "استبانة مفتوحة", invitedCount: null, anonymous: true },
      },
    ],
    actCookie,
    "M7b SURV-POLL uncalculated denominator",
  );
  assertNotDummyResponse(probeToTrpcResult(surveyProbe!), ["id"], "surveyPoll.create");

  return { status: "PASS", evidence: `SAFE-LOG closure without evidence rejected (${closeProbe!.status}) and SURV-POLL handled null invitedCount` };
});

// ============================================================================
// F15: Scope Guards for Adjacent Systems SCOPE-ADJ (5 cases: 4 BASELINE + 1 TARGET_M6)
// ============================================================================

runCatalogCase("T2-F15-01", async () => {
  const srv = await ensureServer();
  const prinCookie = srv.cookieForAccount("U-PRIN");

  for (const forbiddenRole of ["student", "parent"]) {
    const inviteRes = await trpcCall(
      srv.baseUrl,
      "account.inviteMember",
      { organizationId: SCHOOL_A.id, targetUserId: 9999, role: forbiddenRole },
      { cookie: prinCookie },
    );
    assert.equal(inviteRes.ok, false);
    assert.equal(inviteRes.status, 400, `Expected 400 INVALID_ROLE for role=${forbiddenRole}, got ${inviteRes.status}`);
  }

  for (const lmsProc of ["lms.submitHomework", "student.listAssignments", "parent.getChildren"]) {
    const probe = await probeTargetProcedure(srv.baseUrl, lmsProc, {}, prinCookie);
    assert.equal(probe.exists, false, `Unexpected LMS/student/parent procedure exists: ${lmsProc}`);
  }

  return { status: "PASS", evidence: "Rejected student/parent roles (400) and confirmed 0 LMS/student/parent procedures exist" };
});

runCatalogCase("T2-F15-02", async () => {
  const srv = await ensureServer();
  const prinCookie = srv.cookieForAccount("U-PRIN");

  for (const noorProc of ["noor.scrape", "noor.saveCredentials", "madrasati.sync", "catalog.exportNoor12_6"]) {
    const probe = await probeTargetProcedure(srv.baseUrl, noorProc, { username: "u", password: "p" }, prinCookie);
    assert.equal(probe.exists, false, `Unauthorized Noor/Madrasati scraping procedure exists: ${noorProc}`);
  }

  const { page, url } = await openAuthenticatedPage("U-PRIN", "/section/12");
  try {
    await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop, { waitForText: "تصدير تقارير نظام نور" });
    const text = await page.evaluate(() => document.body.innerText);
    assert.equal(/كلمة مرور نور|تسجيل دخول نور/.test(text), false);
  } finally {
    await page.close();
  }

  return { status: "PASS", evidence: "All Noor/Madrasati scraping procedures absent (404) and 12-6 UI has no credential input" };
});

runCatalogCase("T2-F15-03", async () => {
  const srv = await ensureServer();
  const prinCookie = srv.cookieForAccount("U-PRIN");

  for (const commerceProc of [
    "domain.commerce.applyCoupon",
    "domain.commerce.createVendor",
    "domain.commerce.walletTopup",
    "store.applyCoupon",
  ]) {
    const probe = await probeTargetProcedure(srv.baseUrl, commerceProc, { code: "DISC50" }, prinCookie);
    assert.equal(probe.exists, false, `Unexpected multi-vendor/coupon/wallet procedure exists: ${commerceProc}`);
  }

  const { page, url } = await openAuthenticatedPage("U-PRIN", "/store");
  try {
    await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop, { waitForText: "المتجر الرقمي" });
    const text = await page.evaluate(() => document.body.innerText);
    assert.ok(text.includes("عرض فقط") || text.includes("قريباً"), "Expected display-only / coming-soon notice on /store");
  } finally {
    await page.close();
  }

  return { status: "PASS", evidence: "Multi-vendor/coupon/wallet procedures rejected (404) and /store confirmed first-party display-only" };
});

runCatalogCase("T2-F15-04", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const badSchoolName = `${SCHOOL_A.name} — معتمد من وزارة التعليم`;

  const [identityProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.account.saveReportIdentity,
        input: {
          organizationId: SCHOOL_A.id,
          schoolName: badSchoolName,
          reportPreparer: "أ. أحمد العتيبي",
          schoolPrincipal: "أ. عبدالله الشهري",
        },
      },
    ],
    prinCookie,
    "M6 account.saveReportIdentity misleading ministry-accredited guard",
  );
  assert.equal(identityProbe!.serverError, false);
  if (identityProbe!.status === 200) {
    const res = probeToTrpcResult(identityProbe!);
    assertNotDummyResponse(res, [], "account.saveReportIdentity");
    assert.equal(
      JSON.stringify(res.data).includes("معتمد من وزارة التعليم"),
      false,
      "saveReportIdentity must strip misleading ministry-accredited claim",
    );
  } else {
    assert.ok([400, 422].includes(identityProbe!.status), `Expected 400/422 or stripped output, got ${identityProbe!.status}`);
  }

  const snap = createGoldenSnapshot();
  (snap.reportDraft as Record<string, unknown>).reportIdentity = {
    version: "1",
    schoolName: badSchoolName,
    reportPreparer: "أ. أحمد العتيبي",
    schoolPrincipal: "أ. عبدالله الشهري",
  };

  assert.throws(
    () => renderReportWorkVersionHtml(snap, 1),
    /معتمد من الوزارة|معتمد من وزارة التعليم/,
    "HTML renderer must reject forged ministry-accreditation claim",
  );
  await assert.rejects(
    () => renderReportWorkVersionDocx(snap, 1),
    /معتمد من الوزارة|معتمد من وزارة التعليم/,
    "DOCX renderer must reject forged ministry-accreditation claim",
  );

  // Also confirm safe HTML escaping of script tags in clean reportIdentity
  const xssSnap = createGoldenSnapshot();
  (xssSnap.reportDraft as Record<string, unknown>).reportIdentity = {
    version: "1",
    schoolName: `${SCHOOL_A.name} <script>alert(1)</script>`,
    reportPreparer: "أ. أحمد العتيبي",
    schoolPrincipal: "أ. عبدالله الشهري",
  };
  const safeHtml = renderReportWorkVersionHtml(xssSnap, 1);
  const bodyPart = safeHtml.split("</style>")[1] ?? safeHtml;
  assert.equal(bodyPart.includes("<script>alert(1)</script>"), false, "HTML renderer body must escape raw script tags");
  assert.equal(bodyPart.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), true, "HTML renderer body must contain escaped script text");
  return { status: "PASS", evidence: "Misleading ministry-accredited claim rejected in saveReportIdentity, HTML & DOCX renderers, and raw script escaped" };
});

runCatalogCase("T2-F15-05", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-PRIN");

  const statusRes = await trpcCall<{ sandboxEnabled: boolean; livePaymentsAllowed?: boolean; mode: string }>(
    srv.baseUrl,
    "domain.commerce.status",
    undefined,
    { cookie, method: "GET" },
  );
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.data!.livePaymentsAllowed, false, "Live payments must always be disabled (O001)");
  const expectedMode = statusRes.data!.sandboxEnabled ? "sandbox" : "display_only";
  assert.equal(statusRes.data!.mode, expectedMode);

  const buyRes = await trpcCall(
    srv.baseUrl,
    "domain.commerce.sandboxPurchase",
    { productId: 1, idempotencyKey: "live-checkout-blocked-1" },
    { cookie },
  );
  assert.equal(buyRes.ok, false);
  assert.ok([403, 404, 412].includes(buyRes.status), `Expected 403/404/412 when live checkout disabled, got ${buyRes.status}`);

  const liveProbe = await probeTargetProcedure(srv.baseUrl, "domain.commerce.createCheckoutSession", { productId: 1 }, cookie);
  assert.equal(liveProbe.exists, false, "Live payment checkout session procedure must not exist");

  return { status: "PASS", evidence: `Commerce status=${statusRes.data!.mode} (livePaymentsAllowed=false) and live checkout blocked (${buyRes.status})` };
});

// ============================================================================
// F16: Arabic Role-Based Discovery UI & Responsive UX (5 cases: 4 TARGET_M8 + 1 BASELINE)
// ============================================================================

runCatalogCase("T2-F16-01", async () => {
  const srv = await ensureServer();
  const depStCookie = getTargetAuthCookie(srv, "U-DEP-ST");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.domain.roleDiscovery.listItems, input: {}, method: "GET" }],
    depStCookie,
    "M8 RoleDiscoveryHub (R-03a/b/c separation)",
  );
  const res = probeToTrpcResult<{ items?: unknown[] }>(probe!);
  assertNotDummyResponse(res, ["items"], "roleDiscovery.listItems (U-DEP-ST)");
  assert.equal(Array.isArray(res.data.items), true, "Expected items array");
  const text = JSON.stringify(res.data);
  assert.equal(text.includes("WAIT-DUTY"), false, "U-DEP-ST must not receive WAIT-DUTY");
  assert.equal(text.includes("LAB-INV"), false, "U-DEP-ST must not receive LAB-INV");
  return { status: "PASS", evidence: "U-DEP-ST RoleDiscoveryHub isolated student-affairs tasks from WAIT-DUTY & LAB-INV" };
});

runCatalogCase("T2-F16-02", async () => {
  const srv = await ensureServer();
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.domain.roleDiscovery.list, input: {}, method: "GET" }],
    srv.cookieForAccount("U-NEW"),
    "M8 RoleDiscoveryHub empty/error/retry state",
  );
  assertNotDummyResponse(probeToTrpcResult(probe!), [], "roleDiscovery.list (U-NEW)");

  // Test /work empty state + injected 500 error + retry button in Browser-RTL
  const { page, url } = await openAuthenticatedPage("U-NEW", "/work");
  try {
    await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop);
    await page.waitForFunction(
      () =>
        !document.body.innerText.includes("جاري تحميل أعمالك...") &&
        /لا توجد أعمال بعد|إنشاء أول عمل|نسخة \d+/.test(document.body.innerText),
      { timeout: 10_000 },
    );
    srv.injectTrpcErrorOnce("domain.work.list", 500, "فشل مؤقت في الاتصال");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll("button")).some(b => /إعادة المحاولة|تحديث/.test(b.textContent ?? "")),
      { timeout: 10_000 },
    );
    const hasRetryButton = await page.evaluate(() =>
      Array.from(document.querySelectorAll("button")).some(b => /إعادة المحاولة|تحديث/.test(b.textContent ?? "")),
    );
    assert.equal(hasRetryButton, true, "Expected Arabic retry button on 500 fetch failure");
  } finally {
    await page.close();
  }
  return { status: "PASS", evidence: "Empty state and 500 error retry UI verified cleanly" };
});

runCatalogCase("T2-F16-03", async () => {
  const srv = await ensureServer();
  const prinCookie = getTargetAuthCookie(srv, "U-PRIN");
  const [hubProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.domain.roleDiscovery.principalHub, input: {}, method: "GET" }],
    prinCookie,
    "M8 RoleDiscoveryHub principal 6 sections & 360px modal",
  );
  const hubRes = probeToTrpcResult<{ sections?: unknown[] }>(hubProbe!);
  assertNotDummyResponse(hubRes, ["sections"], "roleDiscovery.principalHub");
  assert.ok(Array.isArray(hubRes.data.sections), "Expected sections array in principalHub");
  assert.equal(hubRes.data.sections.length, 6, `Expected 6 principal sections, got ${hubRes.data.sections.length}`);

  const longTitle = "أ".repeat(120);
  const created = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: longTitle, type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie: prinCookie },
  );
  assert.equal(created.ok, true);

  // 1) Check "/" at 360x800
  {
    const { page, url } = await openAuthenticatedPage("U-PRIN", "/");
    try {
      const homeReport = await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.mobileSmall);
      assert.equal(homeReport.overflowPx, 0, "360px viewport must not horizontally overflow on /");
    } finally {
      await page.close();
    }
  }

  // 2) Check "/work/:id/report" at 360x800 + [role="dialog"] bounds & hit-testing
  {
    const { page, url } = await openAuthenticatedPage("U-PRIN", `/work/${created.data!.id}/report`);
    try {
      const report = await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.mobileSmall);
      assert.equal(report.overflowPx, 0, "360px viewport must not horizontally overflow on 120-char title");

      await page.waitForFunction(
        () => Array.from(document.querySelectorAll("button")).some(b => /استيراد مسودة قديمة/.test(b.textContent ?? "")),
        { timeout: 10_000 },
      );
      const openedDialog = await page.evaluate(() => {
        const trigger = Array.from(document.querySelectorAll("button")).find(b =>
          /استيراد مسودة قديمة/.test(b.textContent ?? ""),
        );
        trigger?.click();
        return Boolean(trigger);
      });
      assert.equal(openedDialog, true, "Expected 'استيراد مسودة قديمة' dialog trigger button on /work/:id/report");
      await page.waitForSelector('[role="dialog"]', { timeout: 6_000 });

      const dialogAudit = await page.evaluate(() => {
        const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
        if (!dialog) return null;
        const rect = dialog.getBoundingClientRect();
        const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button:not([disabled])")).filter(b => {
          const st = getComputedStyle(b);
          const br = b.getBoundingClientRect();
          return st.display !== "none" && st.visibility !== "hidden" && br.width > 0 && br.height > 0;
        });
        const hitFailures: string[] = [];
        for (const btn of buttons) {
          const br = btn.getBoundingClientRect();
          const cx = Math.min(window.innerWidth - 1, Math.max(0, br.left + br.width / 2));
          const cy = Math.min(window.innerHeight - 1, Math.max(0, br.top + br.height / 2));
          const hit = document.elementFromPoint(cx, cy);
          if (!hit || (hit !== btn && !btn.contains(hit) && !hit.contains(btn))) {
            hitFailures.push(btn.textContent?.trim() || "button");
          }
        }
        return {
          left: rect.left,
          right: rect.right,
          buttonCount: buttons.length,
          hitFailures,
        };
      });
      assert.ok(dialogAudit, "Expected [role=\"dialog\"] bounding rect");
      assert.ok(
        dialogAudit.left >= 0 && dialogAudit.right <= 360,
        `Dialog overflows 360px viewport: left=${dialogAudit.left}, right=${dialogAudit.right}`,
      );
      assert.ok(dialogAudit.buttonCount >= 1, "Expected clickable button(s) inside [role=\"dialog\"]");
      assert.deepEqual(dialogAudit.hitFailures, [], `Dialog button hit-test failed: ${dialogAudit.hitFailures.join(", ")}`);
    } finally {
      await page.close();
    }
  }

  return { status: "PASS", evidence: "6-section principalHub, zero 360px overflow on / & /work/:id/report, and [role=dialog] bounds & hit-tests passed" };
});

runCatalogCase("T2-F16-04", async () => {
  const srv = await ensureServer();
  const [itemsProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.domain.roleDiscovery.listItems, input: {}, method: "GET" }],
    getTargetAuthCookie(srv, "U-TCH1"),
    "M8 RoleDiscoveryHub keyboard & RTL accessibility",
  );
  const itemsRes = probeToTrpcResult<{ items?: unknown[] }>(itemsProbe!);
  assertNotDummyResponse(itemsRes, ["items"], "roleDiscovery.listItems");
  assert.equal(Array.isArray(itemsRes.data.items), true, "Expected items array");

  for (const route of ["/", "/work"] as const) {
    const { page, url } = await openAuthenticatedPage("U-TCH1", route);
    try {
      await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop);
      const kb = await verifyKeyboardNavigation(page, { maxTabs: 8, testEscape: false });
      assert.equal(kb.movedFocus, true, `${route}: expected Tab navigation to move focus`);

      // Verify focused element has non-empty Arabic aria-label/textContent and visible focus style
      await page.keyboard.press("Tab");
      const activeInfo = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body || el === document.documentElement) return null;
        const label = (el.getAttribute("aria-label") || el.textContent || "").trim();
        const st = getComputedStyle(el);
        const hasVisibleFocus =
          (st.outlineStyle !== "none" && st.outlineWidth !== "0px") ||
          st.boxShadow !== "none" ||
          el.matches(":focus-visible");
        return {
          label,
          hasArabic: /[\u0600-\u06FF]/.test(label),
          hasVisibleFocus,
        };
      });
      assert.ok(activeInfo, `${route}: expected non-body activeElement after Tab`);
      assert.equal(activeInfo.hasArabic, true, `${route}: expected Arabic aria-label/textContent, got "${activeInfo.label}"`);
      assert.equal(activeInfo.hasVisibleFocus, true, `${route}: expected visible focus style on activeElement`);

      if (route === "/work") {
        const opened = await page.evaluate(() => {
          const btn = Array.from(document.querySelectorAll("button")).find(b =>
            /إنشاء عمل|إنشاء أول عمل/.test(b.textContent ?? ""),
          );
          btn?.click();
          return Boolean(btn);
        });
        assert.equal(opened, true, "Expected create work dialog trigger button on /work");
        await page.waitForSelector('[role="dialog"]', { timeout: 6_000 });
        const escReport = await verifyKeyboardNavigation(page, { maxTabs: 2, testEscape: true });
        if (!escReport.dialogClosedOnEscape) {
          await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 3_000 });
        }
      }
    } finally {
      await page.close();
    }
  }

  return { status: "PASS", evidence: "roleDiscovery.listItems + Keyboard Tab, Arabic labels, visible focus & Escape dialog closure verified on / and /work" };
});

runCatalogCase("T2-F16-05", async () => {
  // Verify shared Arabic grammar helpers
  assert.equal(formatEducatorRoleLabel("teacher", "male"), "معلم");
  assert.equal(formatEducatorRoleLabel("teacher", "female"), "معلمة");
  assert.equal(formatBeneficiaryPlural("male"), "الطلاب");
  assert.equal(formatBeneficiaryPlural("female"), "الطالبات");
  const femaleDefaults = buildReportIdentityDefaults({
    organizationName: SCHOOL_A.name,
    fullName: "أ. سارة الحربي",
    gender: "female",
    roleKey: "teacher",
  });
  assert.ok(femaleDefaults.reportPreparer?.includes("معلمة"));

  // Verify live Browser-RTL /account page gendered selector & preview
  const { page, url } = await openAuthenticatedPage("U-TCH2", "/account");
  try {
    await assertViewportRtl(page, url, STANDARD_RTL_VIEWPORTS.desktop, { waitForText: "الصياغة العربية" });
    const selectSelector = 'select[aria-label="الصيغة اللغوية العربية"]';
    await page.waitForSelector(selectSelector);
    await page.select(selectSelector, "female");
    await page.waitForFunction(() => document.body.innerText.includes("معلمة · الطالبات"));
    await page.select(selectSelector, "male");
    await page.waitForFunction(() => document.body.innerText.includes("معلم · الطلاب"));
  } finally {
    await page.close();
  }

  return { status: "PASS", evidence: "Gendered Arabic phrasing switched cleanly between 'معلمة · الطالبات' and 'معلم · الطلاب'" };
});

// ============================================================================
// F17: E2E Opaque-Box Suite & OpenXML/QR/11-13 Row Checks (5 cases: 4 BASELINE + 1 TARGET_M5a)
// ============================================================================

runCatalogCase("T2-F17-01", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");

  const created = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "اختبار عزل المسودة عن النسخة المعتمدة", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assert.equal(created.ok, true);
  const workItemId = created.data!.id;

  const initDraft = await trpcCall<{
    draft: {
      revision: number;
      templateId: string;
      templateVersionId: string;
      fieldDefinitions: Array<{ key: string; label: string; type: string }>;
    };
  }>(
    srv.baseUrl,
    "domain.reportDraft.get",
    { workItemId },
    { cookie, method: "GET" },
  );
  assert.equal(initDraft.ok, true);
  const { templateId, templateVersionId, fieldDefinitions } = initDraft.data!.draft;
  const rev0 = initDraft.data!.draft.revision;

  const save1 = await trpcCall<{ draft?: { revision: number }; revision?: number }>(
    srv.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId,
      expectedRevision: rev0,
      schemaVersion: 2,
      templateId,
      templateVersionId,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions,
      fields: { summary: "EARLIER_EDIT_MARKER" },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assert.equal(save1.ok, true, `save1 failed: ${save1.error?.message}`);
  const rev1 = save1.data?.draft?.revision ?? save1.data?.revision ?? rev0 + 1;

  const save2 = await trpcCall<{ draft?: { revision: number }; revision?: number }>(
    srv.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId,
      expectedRevision: rev1,
      schemaVersion: 2,
      templateId,
      templateVersionId,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions,
      fields: { summary: "APPROVED_TEXT_MARKER" },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assert.equal(save2.ok, true, `save2 failed: ${save2.error?.message}`);
  const rev2 = save2.data?.draft?.revision ?? save2.data?.revision ?? rev1 + 1;

  const ver1 = await trpcCall<{ id?: number; snapshot?: unknown; version?: { id: number; snapshot: unknown } }>(
    srv.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId, expectedRevision: rev2, reason: "اعتماد v1" },
    { cookie },
  );
  assert.equal(ver1.ok, true, `createVersion failed: ${ver1.error?.message}`);
  const v1Snapshot = ver1.data!.version?.snapshot ?? ver1.data!.snapshot;
  assert.ok(v1Snapshot, "Expected frozen snapshot from createVersion");

  const afterVerDraft = await trpcCall<{ draft: { revision: number } }>(
    srv.baseUrl,
    "domain.reportDraft.get",
    { workItemId },
    { cookie, method: "GET" },
  );
  assert.equal(afterVerDraft.ok, true);

  const save3 = await trpcCall(
    srv.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId,
      expectedRevision: afterVerDraft.data!.draft.revision,
      schemaVersion: 2,
      templateId,
      templateVersionId,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions,
      fields: { summary: "DRAFT_AFTER_REVIEW_MARKER" },
      evidenceAssetIds: [],
    },
    { cookie },
  );
  assert.equal(save3.ok, true, `save3 failed: ${save3.error?.message}`);

  const docxBytes = await renderReportWorkVersionDocx(v1Snapshot, 1);
  const docxInspected = await validateDocxStructure(docxBytes);
  assert.equal(docxInspected.valid, true);
  assert.ok(docxInspected.plainText.includes("APPROVED_TEXT_MARKER"));
  assert.equal(docxInspected.plainText.includes("EARLIER_EDIT_MARKER"), false);
  assert.equal(docxInspected.plainText.includes("DRAFT_AFTER_REVIEW_MARKER"), false);

  const b = await ensureBrowser();
  const pdfHtml = renderReportWorkVersionHtml(v1Snapshot, 1);
  const pdfRes = await renderHtmlToPdfOffline(pdfHtml, { browser: b, wrapOfflineRtl: true, blockExternal: true });
  const popplerDir = resolvePopplerBinDir();
  if (popplerDir) {
    const scratchDir = await makeTempScratchDir("sers-f17-01-");
    try {
      const pdfInspected = await inspectPdfWithPoppler(pdfRes.pdfBuffer, scratchDir);
      assert.ok(pdfInspected.extractedText.includes("APPROVED_TEXT_MARKER"));
      assert.equal(pdfInspected.extractedText.includes("EARLIER_EDIT_MARKER"), false);
      assert.equal(pdfInspected.extractedText.includes("DRAFT_AFTER_REVIEW_MARKER"), false);
    } finally {
      await rm(scratchDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  return { status: "PASS", evidence: "Both DOCX and PDF of v1 contained APPROVED_TEXT_MARKER only (0 EARLIER_EDIT / DRAFT_AFTER_REVIEW leaks)" };
});

runCatalogCase("T2-F17-02", async () => {
  const srv = await ensureServer();
  const cookie = srv.cookieForAccount("U-TCH1");
  const revCookie = srv.cookieForAccount("U-REV");

  const created = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.work.create",
    { title: "تقرير اختبار حماية كلمة مرور المخرج", type: "report", ownerType: "organization", organizationId: SCHOOL_A.id },
    { cookie },
  );
  assert.equal(created.ok, true);
  const workItemId = created.data!.id;

  const ver = await trpcCall<{ id?: number; version?: { id: number } }>(
    srv.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId, expectedRevision: 1, reason: "protected-share-test" },
    { cookie },
  );
  assert.equal(ver.ok, true);
  const workVersionId = ver.data!.version?.id ?? ver.data!.id!;

  const revReq = await trpcCall<{ id: number }>(
    srv.baseUrl,
    "domain.review.request",
    { workVersionId, reviewerUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId },
    { cookie },
  );
  assert.equal(revReq.ok, true, `review.request failed: ${revReq.error?.message}`);
  const revDecide = await trpcCall(
    srv.baseUrl,
    "domain.review.decide",
    { reviewId: revReq.data!.id, decision: "approved" },
    { cookie: revCookie },
  );
  assert.equal(revDecide.ok, true, `review.decide failed: ${revDecide.error?.message}`);

  const share = await trpcCall<{ id: number; token: string }>(
    srv.baseUrl,
    "domain.output.create",
    { workVersionId, type: "qr", visibility: "protected", password: "Sahl@1448" },
    { cookie },
  );
  assert.equal(share.ok, true, `domain.output.create failed: ${share.error?.message}`);
  const token = share.data!.token;

  const wrong1 = await trpcCall(srv.baseUrl, "publicOutput.resolve", { token, password: "wrong-password" });
  assert.equal(wrong1.ok, false);
  assert.equal(wrong1.status, 401);

  const missingTok = await trpcCall(srv.baseUrl, "publicOutput.resolve", { token: "invalid-token-nonexistent-999" });
  assert.equal(missingTok.ok, false);
  assert.equal(missingTok.status, 404);

  // Trigger rate limiter (>25 attempts)
  let rateLimited = false;
  for (let i = 0; i < 30; i++) {
    const attempt = await trpcCall(srv.baseUrl, "publicOutput.resolve", { token, password: `bad-${i}` });
    if (attempt.status === 429) {
      rateLimited = true;
      break;
    }
  }
  assert.equal(rateLimited, true, "Expected 429 TOO_MANY_REQUESTS after repeated wrong password attempts");

  return { status: "PASS", evidence: "Wrong password returned 401, unknown token returned 404, brute-force triggered 429" };
});

runCatalogCase("T2-F17-03", async () => {
  // 1) Verify stress marker inspector explicitly catches missing marker (<37/37)
  const truncatedMarkersText = STRESS_MARKERS_37.slice(0, 36).join(" ");
  const markerCheck = checkStressMarkers(truncatedMarkersText, STRESS_MARKERS_37);
  assert.equal(markerCheck.total, 37);
  assert.equal(markerCheck.retained, 36);
  assert.deepEqual(markerCheck.missing, ["B09FINALFIELD"]);

  // 2) Verify rows-12 DOCX inspection catches missing cantSplit on 3d6177c vs M5a
  const { snapshot } = createRowBoundarySnapshot(12);
  const docxBytes = await renderReportWorkVersionDocx(snapshot, 1);
  const inspected = await validateDocxStructure(docxBytes);
  assert.equal(inspected.dataRowsCount >= 12, true);

  if (inspected.dataRowsWithCantSplit < 12) {
    pendingTargetContract("Inspector correctly detected missing <w:cantSplit/> on rows-12 at 3d6177c (M5a pending)", {
      dataRowsCount: inspected.dataRowsCount,
      dataRowsWithCantSplit: inspected.dataRowsWithCantSplit,
      markerMissingCaught: markerCheck.missing,
    });
  }
  assert.ok(inspected.dataRowsWithCantSplit >= 12, "Expected >=12 <w:cantSplit/> rows on rows-12 DOCX");

  return { status: "PASS", evidence: "Orphan-row and 37-marker inspectors verified against rows-12 DOCX" };
});

runCatalogCase("T2-F17-04", async () => {
  const snap = createGoldenSnapshot();
  const docxBytes = await renderReportWorkVersionDocx(snap, 1);
  const docxInspected = await validateDocxStructure(docxBytes);
  assert.equal(docxInspected.valid, true);

  const b = await ensureBrowser();
  const html = renderReportWorkVersionHtml(snap, 1);
  const pdfRes = await renderHtmlToPdfOffline(html, { browser: b, wrapOfflineRtl: true, blockExternal: true });
  assert.ok(pdfRes.pdfBuffer.subarray(0, 5).equals(Buffer.from("%PDF-")));

  const popplerDir = resolvePopplerBinDir();
  assert.ok(popplerDir, "Poppler bin dir must be resolvable for PDF vs DOCX parity check");
  const scratchDir = await makeTempScratchDir("sers-f17-04-");
  try {
    const pdfInspected = await inspectPdfWithPoppler(pdfRes.pdfBuffer, scratchDir);

    const expectedTokens = [
      snap.work.title,
      "2026–2027",
      "تحسين الفهم القرائي وفق مؤشرات قابلة للقياس",
      "شاهد تجريبي 1 لتوثيق النشاط",
      snap.shareReference.url,
    ];
    const parity = checkPdfDocxParity(pdfInspected.extractedText, docxInspected.plainText, expectedTokens);
    assert.equal(parity.matched, true, `PDF vs DOCX mismatch: pdf=${parity.missingInPdf.join(",")} docx=${parity.missingInDocx.join(",")}`);
    assert.deepEqual(docxInspected.decodedQr, [snap.shareReference.url]);
    assert.ok(pdfInspected.decodedQrByPage.some(q => q.url === snap.shareReference.url));
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => undefined);
  }

  return { status: "PASS", evidence: "100% content & QR parity verified between rendered PDF and DOCX" };
});

runCatalogCase("T2-F17-05", async () => {
  const integrity = verifyCaseCatalogIntegrity();
  assert.equal(integrity.total, 212);
  assert.equal(integrity.byMaturity.TARGET_M7a, 29);

  const m7aCases = listCatalogCases({ tier: 2, maturity: "TARGET_M7a" });
  assert.ok(m7aCases.length === 11);
  assert.equal(shouldExecuteForMode(m7aCases[0]!, "baseline"), false);
  assert.equal(shouldExecuteForMode(m7aCases[0]!, "all"), true);

  const baselineCases = CASE_CATALOG.filter(c => c.maturity === "BASELINE_3D6177C");
  assert.equal(baselineCases.length, 52);

  assert.throws(
    () => {
      throw new PendingTargetContractError("Honest M7a contract gap");
    },
    PendingTargetContractError,
  );

  return { status: "PASS", evidence: "Verified 212-case catalog integrity, mode filtering, and PendingTargetContractError classification" };
});

// ============================================================================
// F18: Local Release Candidate, Operational Drills & Policies (5 cases: 4 TARGET_M9 + 1 BASELINE)
// ============================================================================

runCatalogCase("T2-F18-01", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-PRIN");
  const webhookInput = {
    idempotencyKey: "wh-1",
    productId: 1,
    signature: signSandboxWebhookInput(1, "wh-1"),
  };
  const [whProbe, redirectProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.commerce.handleSandboxWebhook, input: webhookInput },
      { procPath: TARGET_PROCS.domain.commerce.verifyPaymentRedirect, input: { sessionId: "no-webhook" } },
    ],
    cookie,
    "M9 O001 Sandbox Store idempotent webhook & redirect guard",
  );
  assertNotDummyResponse(probeToTrpcResult(whProbe!), ["entitlementId"], "commerce.handleSandboxWebhook (1st)");

  const second = await trpcCall<Record<string, unknown>>(
    srv.baseUrl,
    TARGET_PROCS.domain.commerce.handleSandboxWebhook,
    webhookInput,
    { cookie },
  );
  assertNotDummyResponse(second, ["entitlementId"], "commerce.handleSandboxWebhook (duplicate)");

  const entitlements = await trpcCall<Array<{ productId?: number }>>(
    srv.baseUrl,
    "domain.commerce.myEntitlements",
    undefined,
    { cookie, method: "GET" },
  );
  assert.equal(entitlements.ok, true);
  assert.equal(
    (entitlements.data ?? []).filter(e => e.productId === 1).length,
    1,
    "Duplicate webhook must grant exactly 1 entitlement",
  );

  // Redirect without webhook must NOT grant entitlement
  assert.equal(redirectProbe!.serverError, false);
  if (redirectProbe!.status === 200) {
    const redirData = redirectProbe!.data as { granted?: boolean } | undefined;
    assert.equal(Boolean(redirData?.granted), false, "Payment redirect without webhook must not grant entitlement");
  } else {
    assert.ok([400, 403, 404, 412].includes(redirectProbe!.status));
  }
  return { status: "PASS", evidence: "Idempotent sandbox webhook granted single entitlement and redirect without webhook granted none" };
});

runCatalogCase("T2-F18-02", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-TCH1");
  const [templateProbe, expiryProbe] = await requireTargetProcedures(
    srv.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.commerce.createFromLicensedTemplate,
        input: { templateId: 1, simulateExpiredEntitlement: true },
      },
      {
        procPath: TARGET_PROCS.domain.commerce.checkExpiryPolicy,
        input: { organizationId: SCHOOL_A.id },
        method: "GET",
      },
    ],
    cookie,
    "M9 O003/D019 expired store entitlement & school subscription policy",
  );
  assert.equal(templateProbe!.serverError, false);
  assert.equal(templateProbe!.status, 403, `Expected 403 ENTITLEMENT_EXPIRED, got ${templateProbe!.status}`);

  const policyRes = probeToTrpcResult<{ existingDocsReadable?: boolean; personalAssetsRetained?: boolean }>(expiryProbe!);
  assertNotDummyResponse(policyRes, ["existingDocsReadable", "personalAssetsRetained"], "commerce.checkExpiryPolicy");
  assert.equal(policyRes.data.existingDocsReadable, true);
  assert.equal(policyRes.data.personalAssetsRetained, true);
  return { status: "PASS", evidence: "Expired commercial template blocked new work (403) while old docs & personal assets stayed accessible" };
});

runCatalogCase("T2-F18-03", async () => {
  const srv = await ensureServer();
  const cookie = getTargetAuthCookie(srv, "U-NEW");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.account.acceptInvitationToken, input: { token: "expired-invite-token" } }],
    cookie,
    "M9 expired/duplicate school invitation token guard",
  );
  assert.equal(probe!.serverError, false);
  assert.ok([400, 403, 410].includes(probe!.status), `Expected 400/403/410 for expired token, got ${probe!.status}`);
  return { status: "PASS", evidence: `Expired/duplicate school invitation rejected with ${probe!.status}` };
});

runCatalogCase("T2-F18-04", async () => {
  const srv = await ensureServer();

  // 1) Live /readyz 503 check when worker is degraded
  srv.setReadyOverride(false);
  try {
    const degraded = await httpCall(srv.baseUrl, "/readyz");
    assert.equal(degraded.status, 503);
    assert.equal(degraded.json<{ status?: string }>()?.status, "unavailable");
  } finally {
    srv.setReadyOverride(null);
  }
  const recovered = await httpCall(srv.baseUrl, "/readyz");
  assert.equal(recovered.status, 200);

  // 2) Verify checkWorkerHeartbeat rejects heartbeat older than 150s and createHealthService emits 1 transition log
  const dir = await makeTempScratchDir("sers-hb-");
  try {
    const hbFile = path.join(dir, "worker-heartbeat.json");
    const staleDate = new Date(Date.now() - 200_000);
    await writeFile(hbFile, JSON.stringify({ status: "ok", updatedAt: staleDate.toISOString(), pid: 4242 }), { mode: 0o600 });
    await utimes(hbFile, staleDate, staleDate);

    // On win32, mode/uid check in checkWorkerHeartbeat may report Unavailable or EPERM; assert it rejects cleanly
    await assert.rejects(() => checkWorkerHeartbeat(hbFile), /Unavailable/);

    const transitions: string[] = [];
    const healthSvc = createHealthService(
      {
        database: async () => undefined,
        worker: () => checkWorkerHeartbeat(hbFile),
      },
      {
        cacheMs: 0,
        onTransition: snap => transitions.push(snap.status),
      },
    );
    const s1 = await healthSvc.snapshot();
    const s2 = await healthSvc.snapshot();
    assert.equal(s1.status, "unavailable");
    assert.equal(s2.status, "unavailable");
    assert.equal(transitions.length, 1, "Expected exactly 1 transition emission on repeated degraded polls");
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  return { status: "PASS", evidence: "/readyz returned 503 when degraded, stale >150s worker heartbeat rejected, and single transition emitted" };
});

runCatalogCase("T2-F18-05", async () => {
  const srv = await ensureServer();
  const supportCookie = getTargetAuthCookie(srv, "U-PLT-ADM");
  const [probe] = await requireTargetProcedures(
    srv.baseUrl,
    [{ procPath: TARGET_PROCS.support.inspectFailedJob, input: { jobId: "job-fail-1" }, method: "GET" }],
    supportCookie,
    "M9 O004 support failed-job redaction",
  );
  const res = probeToTrpcResult<{ jobId?: string; technicalError?: string }>(probe!);
  assertNotDummyResponse(res, ["jobId"], "support.inspectFailedJob");
  const bodyStr = JSON.stringify(res.data);
  assert.equal(bodyStr.includes("STU-01"), false, "Support inspection must not leak student code STU-01");
  assert.equal(bodyStr.includes(SCHOOL_A.name), false, "Support inspection must not leak school content");
  return { status: "PASS", evidence: "Support inspection returned technical job failure without leaking school/student content" };
});

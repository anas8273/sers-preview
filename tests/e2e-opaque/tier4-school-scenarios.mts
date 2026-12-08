import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import JSZip from "jszip";
import type { Browser, Page } from "puppeteer";
import {
  checkPdfDocxParity,
  checkStressMarkers,
  inspectPdfWithPoppler,
  resolvePopplerBinDir,
  validateDocxStructure,
} from "./harness/artifact-inspectors";
import {
  assertViewportRtl,
  launchIsolatedBrowser,
  renderHtmlToPdfOffline,
  STANDARD_RTL_VIEWPORTS,
} from "./harness/browser-rtl";
import {
  pendingTargetContract,
  runCatalogCase,
} from "./harness/case-registry";
import {
  signSandboxWebhookInput,
  startOpaqueServer,
  trpcCall,
  type OpaqueServerHandle,
  type TrpcCallResult,
} from "./harness/server-harness";
import {
  assertNotDummyResponse,
  requireTargetProcedures,
  TARGET_PROCS,
} from "./harness/target-contracts.js";
import {
  CERT_BATCH_13_ROW_FIXTURE,
  createGoldenSnapshot,
  createLongRtlSnapshot,
  createRowBoundarySnapshot,
  READING_WORKSHOP_FIXTURE,
  SCHOOL_A,
  SCHOOL_C_SANITIZED_SOURCE,
  STRESS_MARKERS_37,
  SYNTHETIC_ACCOUNTS,
} from "./harness/synthetic-universe";
import { REPORT_SCHEMA_VERSION } from "../../shared/report-projection";
import { getApplicableIndicators } from "../../shared/self-evaluation";
import { wrapWithFonts } from "../../server/pdf-renderer";
import { renderReportWorkVersionDocx } from "../../server/work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "../../server/work-version-report-renderer";

let server: OpaqueServerHandle;
let sharedBrowser: Browser | null = null;
let cachedSchoolAId: number | null = null;

function probeAsTrpcResult<T extends Record<string, unknown> = Record<string, unknown>>(
  entry: { status: number; data?: unknown; body?: unknown; code?: string },
): TrpcCallResult<T> {
  return {
    status: entry.status,
    ok: entry.status >= 200 && entry.status < 300,
    data: entry.data as T | undefined,
    error: entry.status >= 400 ? { code: entry.code, raw: entry.body } : undefined,
    rawBody: entry.body,
    headers: new Headers(),
  };
}

async function getSchoolAId(cookie: string): Promise<number> {
  if (cachedSchoolAId !== null) return cachedSchoolAId;
  const orgs = await trpcCall<Array<{ id: number; name: string }>>(
    server.baseUrl,
    "domain.organization.listMine",
    undefined,
    { method: "GET", cookie },
  );
  const found = orgs.ok ? orgs.data?.find(o => o.name === SCHOOL_A.name) : undefined;
  cachedSchoolAId = found?.id ?? SCHOOL_A.id;
  return cachedSchoolAId;
}

async function getSharedBrowser(): Promise<Browser> {
  if (sharedBrowser?.connected) return sharedBrowser;
  try {
    sharedBrowser = await launchIsolatedBrowser();
    return sharedBrowser;
  } catch {
    sharedBrowser = await launchIsolatedBrowser([], { pipe: true });
    return sharedBrowser;
  }
}

async function closeSharedBrowser(): Promise<void> {
  const b = sharedBrowser;
  sharedBrowser = null;
  if (!b) return;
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

async function withAuthenticatedPage(
  accountId: string,
  fn: (page: Page) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    throw new Error("Browser action aborted");
  }
  const browser = await getSharedBrowser();
  const context = await browser.createBrowserContext();
  const onAbort = () => {
    void context.close().catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const baseOrigin = new URL(server.baseUrl);
    await context.setCookie({
      name: server.cookieName,
      value: encodeURIComponent(accountId),
      domain: baseOrigin.hostname,
      path: "/",
    });
    const page = await context.newPage();
    await fn(page);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await context.close().catch(() => undefined);
  }
}

before(async () => {
  server = await startOpaqueServer();
});

after(async () => {
  await closeSharedBrowser();
  if (server) {
    await server.close();
  }
});

async function saveDraftWithTemplate(options: {
  workItemId: number;
  cookie: string;
  templateId: string;
  themeId?: string;
  fontFamily?: string;
  fields: Record<string, unknown>;
  reportIdentity?: Record<string, unknown>;
  evidenceAssetIds?: number[];
}): Promise<{
  revision: number;
  templateId: string;
  templateVersionId: string;
  fieldDefinitions: Array<Record<string, unknown>>;
}> {
  const draftGet = await trpcCall<{
    draft: {
      revision: number;
      templateId: string;
      templateVersionId: string;
      fieldDefinitions: Array<Record<string, unknown>>;
    };
  }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: options.workItemId },
    { method: "GET", cookie: options.cookie },
  );
  assert.equal(draftGet.ok, true, `reportDraft.get failed: ${draftGet.error?.message}`);
  let active = draftGet.data!.draft;

  if (active.templateId !== options.templateId) {
    if (active.revision === 0) {
      const initSave = await trpcCall<{ draft: { revision: number } }>(
        server.baseUrl,
        "domain.reportDraft.save",
        {
          workItemId: options.workItemId,
          expectedRevision: active.revision,
          schemaVersion: REPORT_SCHEMA_VERSION,
          templateId: active.templateId,
          templateVersionId: active.templateVersionId,
          themeId: options.themeId ?? "formal",
          fontFamily: options.fontFamily ?? "Cairo",
          fieldDefinitions: active.fieldDefinitions,
          fields: {},
          evidenceAssetIds: [],
        },
        { cookie: options.cookie },
      );
      assert.equal(initSave.ok, true, `reportDraft.save (init) failed: ${initSave.error?.message}`);
      active = { ...active, revision: initSave.data!.draft.revision };
    }

    const [switchProbe] = await requireTargetProcedures(
      server.baseUrl,
      [
        {
          procPath: TARGET_PROCS.domain.reportDraft.switchTemplate,
          input: {
            workItemId: options.workItemId,
            expectedRevision: active.revision,
            targetTemplateId: options.templateId,
            unmappedStrategy: "append_to_summary",
          },
        },
      ],
      options.cookie,
      `switchTemplate (${options.templateId})`,
    );
    const switchRes = probeAsTrpcResult<{ revision: number }>(switchProbe!);
    assert.equal(switchRes.ok, true, `reportDraft.switchTemplate failed: ${switchRes.error?.message}`);

    const afterSwitchGet = await trpcCall<{
      draft: {
        revision: number;
        templateId: string;
        templateVersionId: string;
        fieldDefinitions: Array<Record<string, unknown>>;
      };
    }>(
      server.baseUrl,
      "domain.reportDraft.get",
      { workItemId: options.workItemId },
      { method: "GET", cookie: options.cookie },
    );
    assert.equal(afterSwitchGet.ok, true, `reportDraft.get after switch failed: ${afterSwitchGet.error?.message}`);
    active = afterSwitchGet.data!.draft;
  }

  const saved = await trpcCall<{
    draft: {
      revision: number;
      templateId: string;
      templateVersionId: string;
      fieldDefinitions: Array<Record<string, unknown>>;
    };
  }>(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: options.workItemId,
      expectedRevision: active.revision,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: active.templateId,
      templateVersionId: active.templateVersionId,
      themeId: options.themeId ?? "formal",
      fontFamily: options.fontFamily ?? "Cairo",
      fieldDefinitions: active.fieldDefinitions,
      fields: options.fields,
      ...(options.reportIdentity ? { reportIdentity: options.reportIdentity } : {}),
      evidenceAssetIds: options.evidenceAssetIds ?? [],
    },
    { cookie: options.cookie },
  );
  assert.equal(saved.ok, true, `reportDraft.save failed: ${saved.error?.message}`);
  return saved.data!.draft;
}

// T4-S01: "نفّذنا ورشة قراءة" + 8/12 (66.7%) + School C without PII leak + "لم يُقَس" + Smart Evidence + v1 immutability [TARGET_M6]
runCatalogCase("T4-S01", async () => {
  const tchCookie = server.cookieForAccount("U-TCH1");
  const revCookie = server.cookieForAccount("U-REV");
  const orgId = await getSchoolAId(tchCookie);

  // 1) Create PRG-REPORT work as U-TCH1 with 8/12 (66.7%) and unmeasured learning impact
  const created = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    {
      title: "تقرير ورشة قراءة — الصف 6/أ",
      type: "report",
      ownerType: "organization",
      organizationId: orgId,
    },
    { cookie: tchCookie },
  );
  assert.equal(created.ok, true);
  const workId = created.data!.id;

  const caps = await trpcCall<{ enabled: boolean }>(
    server.baseUrl,
    "evidenceUpload.capabilities",
    undefined,
    { method: "GET", cookie: tchCookie },
  );
  const assetIds: number[] = [];
  for (const [idx, img] of Array.from(READING_WORKSHOP_FIXTURE.images.entries())) {
    const pngBytes = Buffer.from(img.pngBase64, "base64");
    if (caps.ok && caps.data?.enabled) {
      const begin = await trpcCall<{ uploadId: string; uploadUrl: string }>(
        server.baseUrl,
        "evidenceUpload.begin",
        {
          idempotencyKey: `t4s01_workshop_img_${idx + 1}_${Date.now()}`,
          fileName: img.filename,
          mimeType: "image/png",
          expectedBytes: pngBytes.length,
          ownerType: "organization",
          organizationId: orgId,
        },
        { cookie: tchCookie },
      );
      assert.equal(begin.ok, true);
      const putRes = await fetch(begin.data!.uploadUrl, {
        method: "PUT",
        headers: { "content-type": "application/octet-stream", cookie: tchCookie },
        body: pngBytes,
      });
      assert.equal(putRes.status, 200);
    }
    const refAsset = await trpcCall<{ id: number }>(
      server.baseUrl,
      "domain.asset.createReference",
      {
        title: `شاهد ${img.filename}`,
        kind: "text",
        text: `توثيق بصري لورشة القراءة (${img.filename})`,
        ownerType: "organization",
        organizationId: orgId,
      },
      { cookie: tchCookie },
    );
    assert.equal(refAsset.ok, true);
    const linkedAsset = await trpcCall(
      server.baseUrl,
      "domain.asset.linkToWork",
      {
        workItemId: workId,
        assetId: refAsset.data!.id,
        role: "execution_proof",
        caption: `شاهد توثيق ورشة القراءة (${img.filename})`,
        observedAt: "2026-10-20",
      },
      { cookie: tchCookie },
    );
    assert.equal(linkedAsset.ok, true, `T4-S01 linkToWork failed: ${linkedAsset.error?.message}`);
    assetIds.push(refAsset.data!.id);
  }

  const v1Text = `حضر ${READING_WORKSHOP_FIXTURE.attendancePresent} من أصل ${READING_WORKSHOP_FIXTURE.attendanceTarget} (${READING_WORKSHOP_FIXTURE.attendancePercent}%)`;
  const savedV1Draft = await saveDraftWithTemplate({
    workItemId: workId,
    cookie: tchCookie,
    templateId: "workshop-report",
    themeId: "formal",
    fontFamily: "Cairo",
    fields: {
      summary: `تقرير تنفيذ ورشة القراءة لمدرسة السهل. ${v1Text}.`,
      results: `نسبة الحضور الموثقة: ${READING_WORKSHOP_FIXTURE.attendancePresent}/${READING_WORKSHOP_FIXTURE.attendanceTarget} (${READING_WORKSHOP_FIXTURE.attendancePercent}%).`,
      impact: READING_WORKSHOP_FIXTURE.learningImpact,
    },
    reportIdentity: {
      version: "1",
      schoolName: SCHOOL_A.name,
      reportPreparer: SYNTHETIC_ACCOUNTS["U-TCH1"]!.name,
      schoolPrincipal: SYNTHETIC_ACCOUNTS["U-PRIN"]!.name,
    },
    evidenceAssetIds: assetIds,
  });

  const ver1 = await trpcCall<{
    version: { id: number; versionNumber: number; snapshot: Record<string, unknown> };
    draft?: { revision: number };
    reportRevision?: number;
  }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: workId, expectedRevision: savedV1Draft.revision, reason: "اعتماد ورشة القراءة v1" },
    { cookie: tchCookie },
  );
  assert.equal(ver1.ok, true, `T4-S01 createVersion failed: ${ver1.error?.message}`);
  const revAfterV1 = ver1.data!.reportRevision ?? ver1.data!.draft?.revision ?? savedV1Draft.revision;

  // 2) U-REV approves v1
  const reqRev = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.review.request",
    { workVersionId: ver1.data!.version.id, reviewerUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId },
    { cookie: tchCookie },
  );
  assert.equal(reqRev.ok, true);
  const decRev = await trpcCall<{ status: string }>(
    server.baseUrl,
    "domain.review.decide",
    { reviewId: reqRev.data!.id, decision: "approved", comment: "اعتماد v1" },
    { cookie: revCookie },
  );
  assert.equal(decRev.ok, true);
  assert.equal(decRev.data!.status, "approved");

  // 3) Edit draft v2 after approval and confirm v1 artifacts remain frozen
  const draftV2Marker = "DRAFT_V2_AFTER_V1_APPROVAL";
  const savedV2 = await trpcCall(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: workId,
      expectedRevision: revAfterV1,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: savedV1Draft.templateId,
      templateVersionId: savedV1Draft.templateVersionId,
      fieldDefinitions: savedV1Draft.fieldDefinitions,
      themeId: "formal",
      fontFamily: "Cairo",
      fields: { summary: `${draftV2Marker} تعديل مسودة لاحقة` },
      evidenceAssetIds: assetIds,
    },
    { cookie: tchCookie },
  );
  assert.equal(savedV2.ok, true, `T4-S01 savedV2 failed: ${savedV2.error?.message}`);

  const outV1 = await trpcCall<{ id: number; token: string }>(
    server.baseUrl,
    "domain.output.create",
    { workVersionId: ver1.data!.version.id, type: "link", visibility: "public" },
    { cookie: tchCookie },
  );
  assert.equal(outV1.ok, true, `T4-S01 output.create failed: ${outV1.error?.message}`);
  const shareUrl = `https://example.invalid/output/${outV1.data!.token}`;

  const v1Snap = structuredClone(ver1.data!.version.snapshot);
  v1Snap.shareReference = { url: shareUrl, label: "نسخة ورشة القراءة v1" };
  const docxV1 = await validateDocxStructure(await renderReportWorkVersionDocx(v1Snap, 1));
  assert.equal(docxV1.valid, true);
  assert.ok(docxV1.plainText.includes("66.7%"));
  assert.ok(docxV1.plainText.includes(READING_WORKSHOP_FIXTURE.learningImpact));
  assert.equal(docxV1.plainText.includes(draftV2Marker), false, "Approved v1 DOCX must not leak v2 draft edits");
  for (const forbidden of SCHOOL_C_SANITIZED_SOURCE.forbiddenLeakTokens) {
    assert.equal(docxV1.plainText.includes(forbidden), false, `Leaked School C token: ${forbidden}`);
  }
  assert.ok(docxV1.decodedQr.includes(shareUrl));

  const browser = await getSharedBrowser();
  const pdfV1 = await renderHtmlToPdfOffline(renderReportWorkVersionHtml(v1Snap, 1), {
    browser,
    wrapOfflineRtl: false,
    blockExternal: true,
  });
  assert.ok(pdfV1.pdfBuffer.subarray(0, 5).toString("ascii") === "%PDF-");

  // 4) M6 target contracts: Report Assistant (prepareDraft + inspireTemplate), pdfImport.extractProvenance, smartEvidence
  const [prepProbe, inspireProbe, pdfProbe, suggestProbe, commitProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.reportAssistant.prepareDraft,
        input: {
          intent: READING_WORKSHOP_FIXTURE.intent,
          promptText: READING_WORKSHOP_FIXTURE.promptText,
          pdfTextSnippet: READING_WORKSHOP_FIXTURE.attendancePdfSnippet,
          executionDate: "2026-10-20",
        },
      },
      {
        procPath: TARGET_PROCS.domain.reportAssistant.inspireTemplate,
        input: {
          referenceText: SCHOOL_C_SANITIZED_SOURCE.sampleDocumentText,
          targetTopic: "ورشة قراءة",
        },
      },
      {
        procPath: TARGET_PROCS.domain.pdfImport.extractProvenance,
        input: { snippet: READING_WORKSHOP_FIXTURE.attendancePdfSnippet },
      },
      {
        procPath: TARGET_PROCS.domain.smartEvidence.suggest,
        input: {
          standardKey: "04",
          contextText: "ورشة قراءة 6/أ مع شواهد الحضور",
          hasExecutionFile: true,
          observedAt: "2026-10-20",
        },
      },
      {
        procPath: TARGET_PROCS.domain.smartEvidence.commitLink,
        input: {
          workItemId: workId,
          standardKey: "04",
          assetId: assetIds[0],
          role: "execution_proof",
          note: "توثيق تنفيذ ورشة القراءة 6/أ",
          observedAt: "2026-10-20",
          allowUpdate: true,
        },
      },
    ],
    tchCookie,
    "T4-S01 (M6 Report Assistant + PDF Provenance + Smart Evidence)",
  );

  const prepRes = probeAsTrpcResult<{
    templateId: string;
    impactStatus: string;
    fields: { impact?: string; participantsCount?: number; results?: string };
    provenanceItems: Array<{ key?: string; formattedValue?: string; numerator?: number; denominator?: number; percent?: number }>;
  }>(prepProbe!);
  assertNotDummyResponse(
    prepRes,
    ["templateId", "fields", "impactStatus", "provenanceItems"],
    "T4-S01 reportAssistant.prepareDraft",
  );
  assert.equal(prepRes.data.templateId, "workshop-report");
  assert.equal(prepRes.data.impactStatus, "unmeasured");
  assert.equal(prepRes.data.fields.impact, READING_WORKSHOP_FIXTURE.learningImpact);
  const attMetric = prepRes.data.provenanceItems.find(
    m => (m.numerator === 8 && m.denominator === 12) || String(m.formattedValue).includes("8/12"),
  );
  assert.ok(attMetric, "prepareDraft provenanceItems must include 8/12 attendance metric");
  assert.ok(Math.abs(Number(attMetric.percent ?? 0) - 66.7) < 0.2);

  const inspireRes = probeAsTrpcResult<Record<string, unknown>>(inspireProbe!);
  assertNotDummyResponse(inspireRes, ["proposal", "structuralOutline"], "T4-S01 reportAssistant.inspireTemplate");
  const inspireJson = JSON.stringify(inspireRes.data);
  for (const forbidden of SCHOOL_C_SANITIZED_SOURCE.forbiddenLeakTokens) {
    assert.equal(inspireJson.includes(forbidden), false, `inspireTemplate leaked School C token: ${forbidden}`);
  }

  const pdfProvRes = probeAsTrpcResult<{
    provenanceTokens: Array<{ extractedValue?: string; value?: string; page: number; x: number; y: number; rawSnippet: string }>;
  }>(pdfProbe!);
  assertNotDummyResponse(pdfProvRes, ["provenanceTokens"], "T4-S01 pdfImport.extractProvenance");
  const tok812 = pdfProvRes.data.provenanceTokens.find(
    tok => String(tok.rawSnippet).includes("8") || tok.extractedValue === "8/12" || tok.value === "8/12",
  );
  assert.ok(tok812, "extractProvenance must extract 8/12 token");
  assert.equal(tok812.page, 1);
  assert.ok(Number.isFinite(tok812.x) && Number.isFinite(tok812.y));
  assert.ok(String(tok812.rawSnippet).length > 0);

  const suggestRes = probeAsTrpcResult<{
    standardKey: string;
    role: string;
    rationaleAr: string;
    canProveExecution: boolean;
    manualFallback: boolean;
  }>(suggestProbe!);
  assertNotDummyResponse(
    suggestRes,
    ["standardKey", "role", "rationaleAr", "canProveExecution", "manualFallback"],
    "T4-S01 smartEvidence.suggest",
  );
  assert.ok(
    suggestRes.data.standardKey === "04" || suggestRes.data.standardKey === "SA-TEACHER-PERF-04",
    `Unexpected standardKey: ${suggestRes.data.standardKey}`,
  );

  assertNotDummyResponse(
    probeAsTrpcResult(commitProbe!),
    ["assetId", "role", "verificationStatus"],
    "T4-S01 smartEvidence.commitLink",
  );
});

// T4-S02: Multi-role School across 2 Academic Years (1447هـ / 1448هـ) + WorkAssignment expiry + BR01 [TARGET_M8]
runCatalogCase("T4-S02", async t => {
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const orgId = await getSchoolAId(prinCookie);

  // 1) Academic years 1447 & 1448
  const yearsRes = await trpcCall<Array<{ id: number; label: string; terms: Array<{ id: number }> }>>(
    server.baseUrl,
    "account.academicYears",
    undefined,
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(yearsRes.ok, true);
  assert.ok(yearsRes.data!.length >= 1, "School A must expose academic years");

  // 2) Create 1447 report preserving old principal identity
  const targetYear = yearsRes.data!.find(y => y.label.includes("1447")) ?? yearsRes.data![0]!;
  const work1447 = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    {
      title: "تقرير أداء المعلمة 1447هـ",
      type: "report",
      ownerType: "organization",
      organizationId: orgId,
      academicYearId: targetYear.id,
      ...(targetYear.terms[0]?.id ? { academicTermId: targetYear.terms[0].id } : {}),
    },
    { cookie: tch2Cookie },
  );
  assert.equal(work1447.ok, true);
  const s1447Draft = await saveDraftWithTemplate({
    workItemId: work1447.data!.id,
    cookie: tch2Cookie,
    templateId: "program-report",
    themeId: "formal",
    fontFamily: "Cairo",
    fields: { summary: "أداء 1447هـ" },
    reportIdentity: { version: "1", schoolName: SCHOOL_A.name, schoolPrincipal: "أ. عبدالله الشهري — مدير 1447هـ" },
    evidenceAssetIds: [],
  });
  const v1447 = await trpcCall<{ version: { id: number; snapshot: Record<string, any> } }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: work1447.data!.id, expectedRevision: s1447Draft.revision, reason: "نسخة 1447هـ" },
    { cookie: tch2Cookie },
  );
  assert.equal(v1447.ok, true);
  assert.equal(v1447.data!.version.snapshot.reportDraft.reportIdentity.schoolPrincipal, "أ. عبدالله الشهري — مدير 1447هـ");

  // 3) BR01 self-review prohibition (creator/owner who is also eligible reviewer cannot review own WorkVersion)
  const ownWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "عمل المدير الذاتي", type: "report", ownerType: "organization", organizationId: orgId },
    { cookie: prinCookie },
  );
  assert.equal(ownWork.ok, true, `T4-S02 ownWork.create failed: ${ownWork.error?.message}`);
  const ownDraft = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: ownWork.data!.id },
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(ownDraft.ok, true);
  const ownVer = await trpcCall<{ version: { id: number } }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    { workItemId: ownWork.data!.id, expectedRevision: ownDraft.data!.draft.revision },
    { cookie: prinCookie },
  );
  assert.equal(ownVer.ok, true);
  const selfReview = await trpcCall(
    server.baseUrl,
    "domain.review.request",
    { workVersionId: ownVer.data!.version.id, reviewerUserId: SYNTHETIC_ACCOUNTS["U-PRIN"]!.userId },
    { cookie: prinCookie },
  );
  assert.equal(selfReview.ok, false, "BR01 must forbid creator from reviewing own WorkVersion");

  // 4) Active + expired ORD-ASSIGN & RoleDiscoveryHub
  const [activeAssignProbe, expiredAssignProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.assignment.create,
        input: {
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
          organizationId: orgId,
          rolePackId: "gifted-coordinator",
          startsAt: "2026-09-01",
          endsAt: "2026-12-25",
          decisionNumber: "DEC-1448-ACTIVE",
        },
      },
      {
        procPath: TARGET_PROCS.assignment.create,
        input: {
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
          organizationId: orgId,
          rolePackId: "gifted-coordinator",
          startsAt: "2025-09-01",
          endsAt: "2025-12-31",
          decisionNumber: "DEC-1447-EXPIRED",
        },
      },
    ],
    prinCookie,
    "T4-S02 assignment.create (active & expired)",
  );
  assertNotDummyResponse(probeAsTrpcResult(activeAssignProbe!), ["id", "status"], "T4-S02 active assignment");
  const expiredAssign = probeAsTrpcResult<{ id: number }>(expiredAssignProbe!);
  assertNotDummyResponse(expiredAssign, ["id"], "T4-S02 expired assignment");

  // Gifted write on expired assignment must fail with 403
  const [expiredCheckProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.assignment.assertActiveAssignment,
        input: { assignmentId: expiredAssign.data.id, rolePackId: "gifted-coordinator", organizationId: orgId },
      },
    ],
    tch2Cookie,
    "T4-S02 assignment.assertActiveAssignment",
  );
  assert.equal(expiredCheckProbe!.status, 403, "Expired gifted assignment write must fail with 403");

  // Teaching work continues normally
  const teachingWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "تقرير التدريس المستمر — أ. سارة", type: "report", ownerType: "organization", organizationId: orgId },
    { cookie: tch2Cookie },
  );
  assert.equal(teachingWork.ok, true);

  const [hubProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.roleDiscovery.listItems,
        method: "GET",
        input: { organizationId: orgId },
      },
    ],
    tch2Cookie,
    "T4-S02 roleDiscovery.listItems",
  );
  const hubRes = probeAsTrpcResult<{ items: Array<{ rolePackId?: string; denominatorBadge?: string }> }>(hubProbe!);
  assertNotDummyResponse(hubRes, ["items"], "T4-S02 roleDiscovery.listItems");
  assert.ok(hubRes.data.items.length >= 2, "RoleDiscovery must return both teaching and gifted role contexts");

  await withAuthenticatedPage(
    "U-TCH2",
    async page => {
      const homeRtl = await assertViewportRtl(page, `${server.baseUrl}/`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
      assert.equal(homeRtl.overflowPx, 0);
    },
    t.signal,
  );
});

// T4-S03: WAIT-DUTY (idempotent offline retry) + CERT-BATCH Excel preflight (13 dirty -> 11 clean certs) [TARGET_M7a]
runCatalogCase("T4-S03", async t => {
  const runTag = randomBytes(4).toString("hex");
  const depCookie = server.cookieForAccount("U-DEP-AC");
  const tchCookie = server.cookieForAccount("U-TCH1");
  const orgId = await getSchoolAId(depCookie);

  assert.equal(CERT_BATCH_13_ROW_FIXTURE.dirtyRows.length, 13);
  assert.equal(CERT_BATCH_13_ROW_FIXTURE.cleanRows11.length, 11);

  await withAuthenticatedPage(
    "U-TCH1",
    async page => {
      const certRtl = await assertViewportRtl(page, `${server.baseUrl}/certificates`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
      assert.equal(certRtl.overflowPx, 0);
    },
    t.signal,
  );

  const [assignProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.waitDuty.assign,
        input: {
          organizationId: orgId,
          period: 3,
          day: `Sunday-${runTag}`,
          classRoom: `${SCHOOL_A.classRoom}-${runTag}`,
          teacherUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          idempotencyKey: `t4s03-assign-${runTag}`,
        },
      },
    ],
    depCookie,
    "T4-S03 waitDuty.assign",
  );
  const dutyRes = probeAsTrpcResult<{ id: number | string }>(assignProbe!);
  assertNotDummyResponse(dutyRes, ["id"], "T4-S03 waitDuty.assign");

  const execKey = `t4s03-wait-period-3-${runTag}`;
  const [exec1Probe, exec2Probe, waitListProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.waitDuty.submitExecution,
        input: { dutyId: dutyRes.data.id, idempotencyKey: execKey, summary: "حصة انتظار 3" },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.waitDuty.submitExecution,
        input: { dutyId: dutyRes.data.id, idempotencyKey: execKey, summary: "حصة انتظار 3" },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.waitDuty.list,
        method: "GET",
        input: { organizationId: orgId, dutyId: dutyRes.data.id },
      },
    ],
    tchCookie,
    "T4-S03 waitDuty idempotent retry",
  );
  const exec1 = probeAsTrpcResult<{ reportId: number | string }>(exec1Probe!);
  const exec2 = probeAsTrpcResult<{ reportId: number | string }>(exec2Probe!);
  assertNotDummyResponse(exec1, ["reportId"], "T4-S03 submitExecution #1");
  assertNotDummyResponse(exec2, ["reportId"], "T4-S03 submitExecution #2");
  assert.equal(exec1.data.reportId, exec2.data.reportId, "Idempotent retry must return identical reportId");

  const waitList = probeAsTrpcResult<{ items: unknown[] }>(waitListProbe!);
  assertNotDummyResponse(waitList, ["items"], "T4-S03 waitDuty.list");
  assert.equal(waitList.data.items.length, 1, "Idempotent retry must produce exactly 1 waitDuty execution record");

  const [preflightProbe, genProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.certBatch.preflight,
        input: { organizationId: orgId, rows: CERT_BATCH_13_ROW_FIXTURE.dirtyRows },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.certBatch.generate,
        input: { organizationId: orgId, rows: CERT_BATCH_13_ROW_FIXTURE.cleanRows11 },
      },
    ],
    depCookie,
    "T4-S03 certBatch",
  );
  const preflight = probeAsTrpcResult<{ valid: boolean; blankCount: number; duplicateCount: number }>(preflightProbe!);
  assertNotDummyResponse(preflight, ["valid", "blankCount", "duplicateCount"], "T4-S03 certBatch.preflight");
  assert.equal(preflight.data.valid, false);
  assert.equal(preflight.data.blankCount, 1);
  assert.equal(preflight.data.duplicateCount, 1);

  const generated = probeAsTrpcResult<{ certificates: Array<{ outputToken?: string; qrUrl?: string; docxBase64?: string }> }>(genProbe!);
  assertNotDummyResponse(generated, ["certificates"], "T4-S03 certBatch.generate");
  assert.equal(generated.data.certificates.length, 11);
  const uniqueQrs = new Set(generated.data.certificates.map(c => c.outputToken ?? c.qrUrl).filter(Boolean));
  assert.equal(uniqueQrs.size, 11, "All 11 generated certificates must have unique QR tokens");

  if (generated.data.certificates[0]?.docxBase64) {
    const certDocx = await validateDocxStructure(Buffer.from(generated.data.certificates[0].docxBase64, "base64"));
    assert.equal(certDocx.valid, true, `Generated certificate DOCX invalid: ${certDocx.errors.join("; ")}`);
    assert.ok(certDocx.decodedQr.length >= 1, "Certificate DOCX must contain readable QR code");
  }
});

// T4-S04: LAB-INV (20 -> cancel -> idempotent 10 -> return 8 + 2 broken = 18) & LRC-INV (10) + XLSX ledger [TARGET_M7b]
runCatalogCase("T4-S04", async () => {
  const runTag = randomBytes(4).toString("hex");
  const labCookie = server.cookieForAccount("U-LAB");
  const lrcCookie = server.cookieForAccount("U-LRC");
  const depScCookie = server.cookieForAccount("U-DEP-SC");
  const orgId = await getSchoolAId(labCookie);
  const labItemCode = `TUBE-S04-${runTag}`;
  const lrcItemCode = `BOOK-S04-${runTag}`;

  const [labOpen, labRes, labCancel, labIss1, labIss2, labRet, labDmg] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labItemCode, txType: "set_opening", quantity: 20, idempotencyKey: `t4s04-open-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labItemCode, txType: "reserve", quantity: 5, idempotencyKey: `t4s04-reserve-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labItemCode, txType: "cancel_reserve", quantity: 5, idempotencyKey: `t4s04-cancel-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labItemCode, txType: "issue", quantity: 10, idempotencyKey: `t4s04-issue-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labItemCode, txType: "issue", quantity: 10, idempotencyKey: `t4s04-issue-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labItemCode, txType: "return", quantity: 8, idempotencyKey: `t4s04-return-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labItemCode, txType: "damaged", quantity: 2, idempotencyKey: `t4s04-damaged-${runTag}` },
      },
    ],
    labCookie,
    "T4-S04 labInventory",
  );
  assertNotDummyResponse(probeAsTrpcResult(labOpen!), ["balance"], "T4-S04 lab open");
  assertNotDummyResponse(probeAsTrpcResult(labRes!), ["balance"], "T4-S04 lab reserve");
  const labCancelRes = probeAsTrpcResult<{ balance: number }>(labCancel!);
  assertNotDummyResponse(labCancelRes, ["balance"], "T4-S04 lab cancel");
  assert.equal(labCancelRes.data.balance, 20, "Cancel reserve must restore balance to 20");
  const labIss1Res = probeAsTrpcResult<{ balance: number }>(labIss1!);
  assertNotDummyResponse(labIss1Res, ["balance"], "T4-S04 lab issue #1");
  assert.equal(labIss1Res.data.balance, 10);
  const labIss2Res = probeAsTrpcResult<{ balance: number }>(labIss2!);
  assertNotDummyResponse(labIss2Res, ["balance"], "T4-S04 lab issue #2");
  assert.equal(labIss2Res.data.balance, 10, "Idempotent issue(10) retry must keep balance at 10 (not 0)");
  assertNotDummyResponse(probeAsTrpcResult(labRet!), ["balance"], "T4-S04 lab return 8");
  const labFinal = probeAsTrpcResult<{ balance: number }>(labDmg!);
  assertNotDummyResponse(labFinal, ["balance"], "T4-S04 lab damaged 2");
  assert.equal(labFinal.data.balance, 18, "Lab final balance after return(8) + damaged(2) must equal 18");

  const [lrcOpen, lrcBorrow, lrcReturn] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
        input: { organizationId: orgId, itemCode: lrcItemCode, txType: "set_opening", quantity: 10, idempotencyKey: `t4s04-lrc-open-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
        input: { organizationId: orgId, itemCode: lrcItemCode, txType: "borrow", quantity: 3, idempotencyKey: `t4s04-lrc-borrow-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
        input: { organizationId: orgId, itemCode: lrcItemCode, txType: "return", quantity: 3, idempotencyKey: `t4s04-lrc-return-${runTag}` },
      },
    ],
    lrcCookie,
    "T4-S04 lrcInventory",
  );
  assertNotDummyResponse(probeAsTrpcResult(lrcOpen!), ["balance"], "T4-S04 lrc open");
  assertNotDummyResponse(probeAsTrpcResult(lrcBorrow!), ["balance"], "T4-S04 lrc borrow");
  const lrcFinal = probeAsTrpcResult<{ balance: number }>(lrcReturn!);
  assertNotDummyResponse(lrcFinal, ["balance"], "T4-S04 lrc return");
  assert.equal(lrcFinal.data.balance, 10);

  const [xlsxProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.export.xlsx, input: { source: "inventory-ledger", organizationId: orgId } }],
    depScCookie,
    "T4-S04 export.xlsx",
  );
  const xlsxRes = probeAsTrpcResult<{ base64: string }>(xlsxProbe!);
  assertNotDummyResponse(xlsxRes, ["base64"], "T4-S04 export.xlsx");
  const xlsxZip = await JSZip.loadAsync(Buffer.from(xlsxRes.data.base64, "base64"));
  const sheetXml = await xlsxZip.file("xl/worksheets/sheet1.xml")!.async("string");
  const sharedStringsXml = xlsxZip.file("xl/sharedStrings.xml")
    ? await xlsxZip.file("xl/sharedStrings.xml")!.async("string")
    : "";
  const xlsxText = `${sheetXml}\n${sharedStringsXml}`;
  assert.ok(xlsxText.includes(labItemCode) && xlsxText.includes(lrcItemCode) && xlsxText.includes("18") && xlsxText.includes("10"), "Inventory XLSX ledger must include lab=18 and lrc=10");
});

// T4-S05: KG (OBS-CHILD 3-state) & SPED-IEP (LD vs Model-18 EI-01) + PDPL isolation [TARGET_M7b]
runCatalogCase("T4-S05", async () => {
  const kgCookie = server.cookieForAccount("U-KG");
  const spedCookie = server.cookieForAccount("U-SPED");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tchCookie = server.cookieForAccount("U-TCH1");
  const orgId = await getSchoolAId(kgCookie);

  // Baseline work isolation check: personal work owned by U-KG cannot be read by U-TCH1
  const kgPersonal = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "ملاحظات KG-01 الخاصة", type: "report", ownerType: "personal" },
    { cookie: kgCookie },
  );
  assert.equal(kgPersonal.ok, true);
  const unauthRead = await trpcCall(server.baseUrl, "domain.work.get", { id: kgPersonal.data!.id }, { method: "GET", cookie: tchCookie });
  assert.equal(unauthRead.ok, false, "Personal minor observation draft must be inaccessible to unrelated teacher");

  const [obsProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.kgObservation.create,
        input: {
          organizationId: orgId,
          childCode: "KG-01",
          indicators: [
            { key: "obs-1", state: "achieved" },
            { key: "obs-2", state: "in_progress" },
            { key: "obs-3", state: "no_opportunity" },
          ],
        },
      },
    ],
    kgCookie,
    "T4-S05 kgObservation.create",
  );
  const obsRes = probeAsTrpcResult<{ id: number | string; progressPercent: number }>(obsProbe!);
  assertNotDummyResponse(obsRes, ["id", "progressPercent"], "T4-S05 kgObservation.create");
  assert.equal(obsRes.data.progressPercent, 50, "no_opportunity must be excluded from denominator (1/2 = 50%)");

  const [spedLdProbe, spedEiProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.spedIep.create,
        input: { organizationId: orgId, studentCode: "SP-01", track: "learning_disabilities" },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.spedIep.create,
        input: { organizationId: orgId, studentCode: "EI-01", track: "early_intervention", model18Fields: { familyGoals: "تأهيل مبكر" } },
      },
    ],
    spedCookie,
    "T4-S05 spedIep.create",
  );
  const ldRes = probeAsTrpcResult<{ id: number | string; model18Fields?: unknown }>(spedLdProbe!);
  const eiRes = probeAsTrpcResult<{ id: number | string; model18Fields?: unknown }>(spedEiProbe!);
  assertNotDummyResponse(ldRes, ["id"], "T4-S05 spedIep SP-01");
  assertNotDummyResponse(eiRes, ["id"], "T4-S05 spedIep EI-01");
  assert.equal(ldRes.data.model18Fields ?? null, null, "Model-18 fields must NOT appear on general LD student SP-01");
  assert.ok(Boolean(eiRes.data.model18Fields), "Model-18 fields must be scoped to early intervention EI-01");

  const [pdplProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.pdpl.principalAggregate, method: "GET", input: { organizationId: orgId } }],
    prinCookie,
    "T4-S05 pdpl.principalAggregate",
  );
  const pdplRes = probeAsTrpcResult<Record<string, unknown>>(pdplProbe!);
  assertNotDummyResponse(pdplRes, ["totalIncidents"], "T4-S05 pdpl.principalAggregate");
  const pdplJson = JSON.stringify(pdplRes.data);
  assert.equal(/KG-01|SP-01|EI-01|data:image|\/api\/evidence/.test(pdplJson), false, "Principal PDPL aggregate must contain zero minor IDs or photos");

  const unauthKg = await trpcCall(server.baseUrl, TARGET_PROCS.domain.schoolModules.kgObservation.get, { id: obsRes.data.id }, { method: "GET", cookie: tchCookie });
  const unauthSp = await trpcCall(server.baseUrl, TARGET_PROCS.domain.schoolModules.spedIep.get, { id: ldRes.data.id }, { method: "GET", cookie: tchCookie });
  assert.equal(unauthKg.status, 403, "U-TCH1 must receive 403 on KG-01");
  assert.equal(unauthSp.status, 403, "U-TCH1 must receive 403 on SP-01");
});

// T4-S06: Empty Account Onboarding -> School Invite -> O001 Sandbox Store -> O003 Expiry [TARGET_M9]
runCatalogCase("T4-S06", async () => {
  const runTag = randomBytes(4).toString("hex");
  const newCookie = server.cookieForAccount("U-NEW-S06");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const orgId = await getSchoolAId(prinCookie);

  // 1) Empty account starts with 0 schools and can still create personal work + personal asset
  const overview = await trpcCall<{ schools: unknown[] }>(
    server.baseUrl,
    "account.overview",
    undefined,
    { method: "GET", cookie: newCookie },
  );
  assert.equal(overview.ok, true);
  assert.equal(overview.data!.schools.length, 0);

  const personalWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "تقرير أ. ريم الشخصي قبل المدرسة", type: "report", ownerType: "personal" },
    { cookie: newCookie },
  );
  assert.equal(personalWork.ok, true);

  const personalAsset = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.asset.createReference",
    { title: "شاهد شخصي لأ. ريم", kind: "text", text: "إنجاز فردي", ownerType: "personal" },
    { cookie: newCookie },
  );
  assert.equal(personalAsset.ok, true);

  // 2) Store live checkout is blocked when O001 Sandbox is not active
  const storeStatus = await trpcCall<{ sandboxEnabled: boolean; livePaymentsAllowed?: boolean; mode: string }>(
    server.baseUrl,
    "domain.commerce.status",
    undefined,
    { method: "GET", cookie: newCookie },
  );
  assert.equal(storeStatus.ok, true);
  const blockedPurchase = await trpcCall(
    server.baseUrl,
    "domain.commerce.sandboxPurchase",
    { productId: 1, idempotencyKey: `t4s06-purchase-${runTag}` },
    { cookie: newCookie },
  );
  assert.equal(blockedPurchase.ok, false);

  if (!storeStatus.data!.sandboxEnabled) {
    pendingTargetContract("M9 target contracts pending: O001 Sandbox Store not yet active (sandboxEnabled !== true)", {
      storeStatus: storeStatus.data,
    });
  }
  assert.equal(storeStatus.data!.livePaymentsAllowed, false, "O001 must keep livePaymentsAllowed === false");

  // Invite U-NEW-S06 & accept token once (second use must reject 400/409/410)
  const invited = await trpcCall<{ id: number; status: string; invitationToken?: string }>(
    server.baseUrl,
    "account.inviteMember",
    { organizationId: orgId, targetUserId: SYNTHETIC_ACCOUNTS["U-NEW-S06"]!.userId, role: "member" },
    { cookie: prinCookie },
  );
  assertNotDummyResponse(invited, ["id", "status", "invitationToken"], "T4-S06 account.inviteMember");
  const inviteToken = invited.data.invitationToken!;

  const [acceptProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.account.acceptInvitationToken, input: { token: inviteToken, organizationId: orgId } }],
    newCookie,
    "T4-S06 account.acceptInvitationToken",
  );
  assertNotDummyResponse(probeAsTrpcResult(acceptProbe!), ["status"], "T4-S06 acceptInvitationToken");

  const reuseInvite = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.account.acceptInvitationToken,
    { token: inviteToken, organizationId: orgId },
    { cookie: newCookie },
  );
  assert.equal(reuseInvite.ok, false);
  assert.ok([400, 409, 410].includes(reuseInvite.status), `Reused invite token must fail 400/409/410, got ${reuseInvite.status}`);

  // Fresh runTag-scoped licensed template product + Idempotent O001 Sandbox Webhook (twice with identical idempotencyKey -> +1 entitlement)
  const createdProd = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.commerce.createProduct",
    { organizationId: orgId, title: `قالب مرخص S06-${runTag}`, productType: "template", priceSar: 0 },
    { cookie: prinCookie },
  );
  assert.equal(createdProd.ok, true, `T4-S06 createProduct failed: ${createdProd.error?.message}`);
  const prodId = createdProd.data!.id;

  const entitlementsBefore = await trpcCall<unknown[]>(
    server.baseUrl,
    "domain.commerce.myEntitlements",
    undefined,
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(entitlementsBefore.ok, true);
  const countBefore = entitlementsBefore.data!.length;

  const whKey = `t4s06-webhook-${runTag}`;
  const t4s06WhSig = signSandboxWebhookInput(prodId, whKey);
  const [wh1Probe, wh2Probe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.commerce.handleSandboxWebhook,
        input: { organizationId: orgId, idempotencyKey: whKey, productId: prodId, signature: t4s06WhSig },
      },
      {
        procPath: TARGET_PROCS.domain.commerce.handleSandboxWebhook,
        input: { organizationId: orgId, idempotencyKey: whKey, productId: prodId, signature: t4s06WhSig },
      },
    ],
    prinCookie,
    "T4-S06 handleSandboxWebhook",
  );
  assertNotDummyResponse(probeAsTrpcResult(wh1Probe!), ["entitlementId"], "T4-S06 webhook #1");
  assertNotDummyResponse(probeAsTrpcResult(wh2Probe!), ["entitlementId"], "T4-S06 webhook #2");

  const entitlementsAfter = await trpcCall<unknown[]>(
    server.baseUrl,
    "domain.commerce.myEntitlements",
    undefined,
    { method: "GET", cookie: prinCookie },
  );
  assert.equal(entitlementsAfter.ok, true);
  assert.equal(entitlementsAfter.data!.length, countBefore + 1, "Duplicate webhook idempotencyKey must grant exactly 1 entitlement");

  // Create doc from licensed template, then trigger O003 expiry policy
  const [createTplProbe, expiryProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.commerce.createFromLicensedTemplate,
        input: { organizationId: orgId, templateProductId: prodId, title: "وثيقة بقالب مرخص" },
      },
      {
        procPath: TARGET_PROCS.domain.commerce.checkExpiryPolicy,
        method: "GET",
        input: { organizationId: orgId, simulateExpiredO003: true },
      },
    ],
    newCookie,
    "T4-S06 licensed template + O003 expiry",
  );
  const licensedDoc = probeAsTrpcResult<{ workItemId: number }>(createTplProbe!);
  assertNotDummyResponse(licensedDoc, ["workItemId"], "T4-S06 createFromLicensedTemplate");
  const expiryRes = probeAsTrpcResult<{ expired: boolean }>(expiryProbe!);
  assertNotDummyResponse(expiryRes, ["expired"], "T4-S06 checkExpiryPolicy");
  assert.equal(expiryRes.data.expired, true);

  const createAfterExpiry = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.commerce.createFromLicensedTemplate,
    { organizationId: orgId, templateProductId: prodId, title: "إنشاء بعد الانتهاء", simulateExpiredEntitlement: true },
    { cookie: newCookie },
  );
  assert.equal(createAfterExpiry.ok, false);
  assert.equal(createAfterExpiry.status, 403, "Creating new work with expired commercial template must return 403");

  const oldDocRead = await trpcCall(server.baseUrl, "domain.work.get", { id: licensedDoc.data.workItemId }, { method: "GET", cookie: newCookie });
  const persWorkRead = await trpcCall(server.baseUrl, "domain.work.get", { id: personalWork.data!.id }, { method: "GET", cookie: newCookie });
  assert.equal(oldDocRead.ok, true, "Existing doc created before expiry must remain readable");
  assert.equal(persWorkRead.ok, true, "Personal work must remain owned by U-NEW-S06 after O003 expiry");
});

// T4-S07: Full Self-Evaluation Cycle (0/48 -> 1/48 -> 48/48 frozen export -> SE-IMPROVE -> DIAG-PAIR 116.7%) [TARGET_M7a]
runCatalogCase("T4-S07", async () => {
  const prinCookie = server.cookieForAccount("U-PRIN");
  const revCookie = server.cookieForAccount("U-REV");
  const orgId = await getSchoolAId(prinCookie);

  const govIndicators = getApplicableIndicators("government");
  assert.equal(govIndicators.length, 48);

  // Step 1: 0/48
  const cycle = await trpcCall<{ work: { id: number }; draft: { revision: number }; summary: { totalIndicators: number; ratedIndicators: number; overallReadinessPercent: number | null } }>(
    server.baseUrl,
    "domain.selfEvaluation.createCycle",
    { title: "دورة التقويم الذاتي 1448هـ — مدرسة السهل", ownerType: "organization", schoolCategory: "government", organizationId: orgId },
    { cookie: prinCookie },
  );
  assert.equal(cycle.ok, true);
  assert.equal(cycle.data!.summary.totalIndicators, 48);
  assert.equal(cycle.data!.summary.ratedIndicators, 0);
  assert.equal(cycle.data!.summary.overallReadinessPercent, null);

  // Step 2: 1/48 at level 4 must NOT produce an accreditation/excellence label
  const oneSave = await trpcCall<{ draft: { revision: number }; summary: { ratedIndicators: number; ratedAverageLevel: number | null; overallReadinessPercent: number | null; accreditationBandLabel: string | null } }>(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: cycle.data!.work.id,
      expectedRevision: cycle.data!.draft.revision,
      schoolCategory: "government",
      executiveSummary: "تقييم مؤشر أولي 1 من 48",
      assessments: {
        [govIndicators[0]!.key]: {
          indicatorKey: govIndicators[0]!.key,
          level: 4,
          rationale: "توثيق مؤشر واحد فقط لا يكفي لحكم التميز",
          evidenceAssetIds: [],
        },
      },
      improvementActions: [],
    },
    { cookie: prinCookie },
  );
  assert.equal(oneSave.ok, true);
  assert.equal(oneSave.data!.summary.ratedIndicators, 1);
  assert.equal(oneSave.data!.summary.ratedAverageLevel, 4);
  assert.equal(oneSave.data!.summary.overallReadinessPercent, null);
  assert.equal(oneSave.data!.summary.accreditationBandLabel, null);

  // Step 3: Complete all 48/48 indicators with gap on 2-1-1-9
  const gapKey = "2-1-1-9";
  const allAssessments: Record<string, { indicatorKey: string; level: 1 | 2 | 3 | 4; rationale: string; evidenceAssetIds: number[] }> = {};
  for (const ind of govIndicators) {
    allAssessments[ind.key] = {
      indicatorKey: ind.key,
      level: ind.key === gapKey ? 2 : 3,
      rationale: ind.key === gapKey ? "فجوة قراءة بنسبة 8/20 (40%) تتطلب تدخلاً علاجياً" : "تقييم مكتمل بمبرر نصي وشواهد",
      evidenceAssetIds: [],
    };
  }
  const fullSave = await trpcCall<{ draft: { revision: number }; summary: { ratedIndicators: number; completionPercent: number; overallReadinessPercent: number | null; accreditationBandLabel: string | null; gapIndicatorKeys: string[] } }>(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: cycle.data!.work.id,
      expectedRevision: oneSave.data!.draft.revision,
      schoolCategory: "government",
      executiveSummary: "اكتمال 48 من 48 مؤشراً لدورة 1448هـ",
      assessments: allAssessments,
      improvementActions: [
        {
          id: "imp-2119",
          indicatorKey: gapKey,
          goal: "رفع الإتقان من 8/20 إلى 14/20",
          action: "جلسات قراءة موجهة 6/أ",
          ownerName: SYNTHETIC_ACCOUNTS["U-TCH1"]!.name,
          dueDate: "2026-12-20",
          status: "planned",
          linkedWorkItemId: null,
        },
      ],
    },
    { cookie: prinCookie },
  );
  assert.equal(fullSave.ok, true);
  assert.equal(fullSave.data!.summary.ratedIndicators, 48);
  assert.equal(fullSave.data!.summary.completionPercent, 100);
  assert.equal(fullSave.data!.summary.overallReadinessPercent, null);
  assert.equal(fullSave.data!.summary.accreditationBandLabel, null);
  assert.ok(fullSave.data!.summary.gapIndicatorKeys.includes(gapKey));

  const [freezeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.selfEvaluation.freezeVersion, input: { workItemId: cycle.data!.work.id } }],
    prinCookie,
    "T4-S07 selfEvaluation.freezeVersion",
  );
  const freezeRes = probeAsTrpcResult<{ versionNumber: number; status: string; referenceStatus: string }>(freezeProbe!);
  assertNotDummyResponse(freezeRes, ["versionNumber", "status", "referenceStatus"], "T4-S07 freezeVersion");
  assert.equal(freezeRes.data.versionNumber, 1);
  assert.equal(freezeRes.data.status, "frozen");
  assert.equal(freezeRes.data.referenceStatus, "reference_unverified");

  // Mutating frozen v1 cycle via saveCycle must return 409
  const mutateFrozen = await trpcCall(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: cycle.data!.work.id,
      expectedRevision: fullSave.data!.draft.revision,
      schoolCategory: "government",
      executiveSummary: "محاولة تعديل بعد التجميد",
      assessments: allAssessments,
      improvementActions: [],
    },
    { cookie: prinCookie },
  );
  assert.equal(mutateFrozen.ok, false);
  assert.equal(mutateFrozen.status, 409, "Saving over frozen self-evaluation cycle v1 must return 409");

  const runTag = randomBytes(4).toString("hex");
  const [mtgProbe, assignProbe, diagProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.create,
        input: {
          organizationId: orgId,
          title: "اعتماد خطة تحسين 2-1-1-9",
          invitedCount: 4,
          attendees: ["U-PRIN", "U-DEP-AC", "U-TCH1"],
          decisionCode: `imp-2119-${runTag}`,
        },
      },
      {
        procPath: TARGET_PROCS.assignment.create,
        input: {
          organizationId: orgId,
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          rolePackId: "teacher-remedial",
          decisionNumber: `imp-2119-${runTag}`,
          startsAt: "2026-09-01",
          endsAt: "2026-12-25",
        },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.diagPair.record,
        input: {
          organizationId: orgId,
          indicatorKey: gapKey,
          baseline: { passed: 8, total: 20 },
          target: { passed: 14, total: 20 },
          postMeasure: { passed: 15, total: 20 },
        },
      },
    ],
    prinCookie,
    "T4-S07 MTG-MINUTES + ORD-ASSIGN + DIAG-PAIR",
  );
  assertNotDummyResponse(probeAsTrpcResult(mtgProbe!), ["id"], "T4-S07 meetingMinutes.create");
  assertNotDummyResponse(probeAsTrpcResult(assignProbe!), ["id", "status"], "T4-S07 assignment.create");
  assertNotDummyResponse(probeAsTrpcResult(diagProbe!), ["id"], "T4-S07 diagPair.record");

  const [closeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.selfEvaluation.approveActionClosure,
        input: { workItemId: cycle.data!.work.id, actionId: "imp-2119", postMeasurePassed: 15, postMeasureTotal: 20 },
      },
    ],
    revCookie,
    "T4-S07 selfEvaluation.approveActionClosure",
  );
  const closeRes = probeAsTrpcResult<{ status: string; attainmentPercent: number }>(closeProbe!);
  assertNotDummyResponse(closeRes, ["status", "attainmentPercent"], "T4-S07 approveActionClosure");
  assert.equal(closeRes.data.status, "closed");
  assert.ok(Math.abs(Number(closeRes.data.attainmentPercent) - 116.7) < 0.2);
});

// T4-S08: Output Acceptance Stress (0 Google Fonts, 37 markers, 11/12/13 row cantSplit, word-edited.docx, JSZip, jsQR, 360/390/1440px RTL) [TARGET_M5a + TARGET_M8]
runCatalogCase(
  "T4-S08",
  async t => {
    const browser = await getSharedBrowser();

    // 1) Offline wrapWithFonts check
    const serverWrappedHtml = wrapWithFonts('<div dir="rtl"><h1>فحص القبول للخطوط</h1></div>');
    const wrappedHasGoogleFonts = serverWrappedHtml.includes("fonts.googleapis.com") || serverWrappedHtml.includes("fonts.gstatic.com");
    let offlineWrappedPdf: Awaited<ReturnType<typeof renderHtmlToPdfOffline>> | undefined;
    if (!t.signal.aborted) {
      offlineWrappedPdf = await renderHtmlToPdfOffline('<div dir="rtl"><p>عينة القبول</p></div>', {
        browser,
        useServerWrapWithFonts: true,
        blockExternal: true,
      });
    }
    if (!offlineWrappedPdf) {
      throw new Error("T4-S08 aborted before wrapped PDF render");
    }
    assert.equal(offlineWrappedPdf.pdfBuffer.subarray(0, 5).toString("ascii"), "%PDF-");

    // 2) Long-RTL 37 stress markers in DOCX + PDF + Poppler parity
    const longSnap = createLongRtlSnapshot();
    const token37 = "T4S08_STRESS_37_MARKERS_TOKEN_01";
    const url37 = `https://example.invalid/output/${token37}`;
    longSnap.shareReference = { url: url37, label: "رابط القبول الطويل" };

    const longDocxBuf = await renderReportWorkVersionDocx(longSnap, 1);
    const longDocx = await validateDocxStructure(longDocxBuf);
    assert.equal(longDocx.valid, true);
    assert.ok(longDocx.decodedQr.includes(url37));
    const docxMarkers = checkStressMarkers(longDocx.plainText, STRESS_MARKERS_37);
    assert.equal(docxMarkers.retained, 37, `Missing DOCX markers: ${docxMarkers.missing.join(", ")}`);

    const longHtml = renderReportWorkVersionHtml(longSnap, 1);
    let longPdf: Awaited<ReturnType<typeof renderHtmlToPdfOffline>> | undefined;
    if (!t.signal.aborted) {
      longPdf = await renderHtmlToPdfOffline(longHtml, { browser, wrapOfflineRtl: false, blockExternal: true });
    }
    if (!longPdf) {
      throw new Error("T4-S08 aborted before long-RTL PDF render");
    }
    assert.equal(longPdf.externalRequests.length, 0);

    if (resolvePopplerBinDir()) {
      const scratch = await mkdtemp(path.join(os.tmpdir(), "sers-t4s08-"));
      try {
        const pdfInfo = await inspectPdfWithPoppler(longPdf.pdfBuffer, scratch);
        assert.equal(pdfInfo.allA4, true);
        const pdfMarkers = checkStressMarkers(pdfInfo.extractedText, STRESS_MARKERS_37);
        assert.equal(pdfMarkers.retained, 37, `Missing PDF markers: ${pdfMarkers.missing.join(", ")}`);
        const parity = checkPdfDocxParity(pdfInfo.extractedText, longDocx.plainText, [
          longSnap.work.title,
          ...STRESS_MARKERS_37,
          url37,
        ]);
        assert.equal(parity.matched, true, `PDF/DOCX parity mismatch: pdf=${parity.missingInPdf.join(",")}, docx=${parity.missingInDocx.join(",")}`);
      } finally {
        await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    // 3) Simulated Word edit (word-edited.docx) retaining QR and structure
    const goldenSnap = createGoldenSnapshot();
    goldenSnap.shareReference = { url: url37, label: "مرجع التحرير" };
    const goldenDocxBuf = await renderReportWorkVersionDocx(goldenSnap, 1);
    const zip = await JSZip.loadAsync(goldenDocxBuf);
    const xml = await zip.file("word/document.xml")!.async("string");
    zip.file("word/document.xml", xml.replace("تقرير ورشة القراءة السريعة", "تقرير محرر في Word"));
    const editedBuf = await zip.generateAsync({ type: "nodebuffer" });
    const editedCheck = await validateDocxStructure(editedBuf);
    assert.equal(editedCheck.valid, true);
    assert.ok(editedCheck.plainText.includes("تقرير محرر في Word"));
    assert.ok(editedCheck.decodedQr.includes(url37));

    // 4) 11 / 12 / 13 row boundary cantSplit check
    const rowChecks: Array<{ rows: 11 | 12 | 13; dataRows: number; cantSplit: number }> = [];
    for (const rowCount of [11, 12, 13] as const) {
      const { snapshot } = createRowBoundarySnapshot(rowCount);
      const docx = await validateDocxStructure(await renderReportWorkVersionDocx(snapshot, 1));
      assert.equal(docx.valid, true);
      rowChecks.push({ rows: rowCount, dataRows: docx.dataRowsCount, cantSplit: docx.dataRowsWithCantSplit });
    }

    // 5) Browser RTL viewports 360x800, 390x844, 1440x900
    await withAuthenticatedPage(
      "U-TCH1",
      async page => {
        for (const route of ["/", "/catalog", "/work"]) {
          for (const vp of [
            STANDARD_RTL_VIEWPORTS.mobileSmall,
            STANDARD_RTL_VIEWPORTS.mobileStandard,
            STANDARD_RTL_VIEWPORTS.desktop,
          ]) {
            const rep = await assertViewportRtl(page, `${server.baseUrl}${route}`, vp, {
              waitUntil: "domcontentloaded",
              minInteractiveElements: 1,
              timeoutMs: 20_000,
              signal: t.signal,
            });
            assert.equal(rep.overflowPx, 0);
          }
        }
      },
      t.signal,
    );

    const allRowsHaveCantSplit = rowChecks.every(r => r.cantSplit >= r.rows);
    if (wrappedHasGoogleFonts || offlineWrappedPdf.fontRequests.length > 0 || !allRowsHaveCantSplit) {
      pendingTargetContract(
        `M5a/M8 target contract pending: wrapWithFonts external Google Fonts (${offlineWrappedPdf.fontRequests.length}) & 11/12/13 cantSplit (${rowChecks.map(r => `${r.cantSplit}/${r.rows}`).join(", ")})`,
        { wrappedHasGoogleFonts, fontRequests: offlineWrappedPdf.fontRequests, rowChecks },
      );
    }
  },
  { timeoutMs: 180_000 },
);

// T4-S09: Daily Operations (BEH-CASE, Health Notice, ADM-CORR, SAFE-LOG, THOUGHT-PLAN, SCOPE-ADJ 12-6) [TARGET_M7b]
runCatalogCase("T4-S09", async () => {
  const runTag = randomBytes(4).toString("hex");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const depStCookie = server.cookieForAccount("U-DEP-ST");
  const hltCookie = server.cookieForAccount("U-HLT");
  const depScCookie = server.cookieForAccount("U-DEP-SC");
  const admCookie = server.cookieForAccount("U-ADM");
  const orgId = await getSchoolAId(prinCookie);

  // Baseline SCOPE-ADJ check: reject non-school student/parent roles
  const badRole = await trpcCall(
    server.baseUrl,
    "account.inviteMember",
    { organizationId: orgId, email: "student@sahl-synthetic.invalid", role: "student" },
    { cookie: prinCookie },
  );
  assert.equal(badRole.ok, false);
  assert.equal(badRole.status, 400);

  const [behProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.behaviorCase.create,
        input: { organizationId: orgId, studentCode: "STU-01", ruleBook: "1447", referralTo: "U-CSL" },
      },
    ],
    depStCookie,
    "T4-S09 behaviorCase.create",
  );
  assertNotDummyResponse(probeAsTrpcResult(behProbe!), ["id"], "T4-S09 behaviorCase.create");

  const [hltProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.healthNotice.create,
        input: { organizationId: orgId, studentCode: "STU-01", summary: "متابعة حالة صحية" },
      },
    ],
    hltCookie,
    "T4-S09 healthNotice.create",
  );
  assertNotDummyResponse(probeAsTrpcResult(hltProbe!), ["id"], "T4-S09 healthNotice.create");

  const [corrProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.adminCorr.register,
        input: { organizationId: orgId, registryNumber: `IN-1448-099-${runTag}`, assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId },
      },
    ],
    admCookie,
    "T4-S09 adminCorr.register",
  );
  assertNotDummyResponse(probeAsTrpcResult(corrProbe!), ["id"], "T4-S09 adminCorr.register");

  const [pdplProbe, scopeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.pdpl.principalAggregate, method: "GET", input: { organizationId: orgId } },
      { procPath: TARGET_PROCS.domain.scopeGuards.status, method: "GET" },
    ],
    prinCookie,
    "T4-S09 pdpl + scopeGuards",
  );
  const pdplRes = probeAsTrpcResult<Record<string, unknown>>(pdplProbe!);
  assertNotDummyResponse(pdplRes, ["totalIncidents"], "T4-S09 pdpl.principalAggregate");
  assert.equal(JSON.stringify(pdplRes.data).includes("STU-01"), false, "Principal PDPL aggregate must strip STU-01");

  const scopeRes = probeAsTrpcResult<{ excluded: string[]; card12_6: string }>(scopeProbe!);
  assertNotDummyResponse(scopeRes, ["excluded", "card12_6"], "T4-S09 scopeGuards.status");
  for (const adj of ["ADJ-01", "ADJ-02", "ADJ-03", "ADJ-04", "ADJ-05", "ADJ-06", "ADJ-07"]) {
    assert.ok(scopeRes.data.excluded.includes(adj));
  }
  assert.equal(scopeRes.data.card12_6, "blocked");

  const [safeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.safetyLog.create,
        input: { organizationId: orgId, finding: "إغلاق ممر الطوارئ", assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId },
      },
    ],
    depScCookie,
    "T4-S09 safetyLog.create",
  );
  const safeRes = probeAsTrpcResult<{ id: number | string }>(safeProbe!);
  assertNotDummyResponse(safeRes, ["id"], "T4-S09 safetyLog.create");

  // safetyLog.close without proof must fail 400/409
  const [closeNoProof] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.safetyLog.close, input: { id: safeRes.data.id } }],
    depScCookie,
    "T4-S09 safetyLog.close without proof",
  );
  assert.ok(closeNoProof!.status === 400 || closeNoProof!.status === 409);

  // safetyLog.close with proof -> 200; thoughtPlan.create -> 200
  const [closeWithProof, thoughtProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.safetyLog.close, input: { id: safeRes.data.id, proofAssetId: 90 } },
      { procPath: TARGET_PROCS.domain.schoolModules.thoughtPlan.create, input: { organizationId: orgId, title: "خطة الوعي الفكري 1448هـ" } },
    ],
    depScCookie,
    "T4-S09 safetyLog.close + thoughtPlan.create",
  );
  assertNotDummyResponse(probeAsTrpcResult(closeWithProof!), ["status"], "T4-S09 safetyLog.close with proof");
  assertNotDummyResponse(probeAsTrpcResult(thoughtProbe!), ["id"], "T4-S09 thoughtPlan.create");
});

// T4-S10: Distinguished Teacher RES-PLC + TRN-KIT + DEV-IND + SUP-VISIT + Selective 2/5 PORT-ACH [TARGET_M8]
runCatalogCase("T4-S10", async t => {
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const revCookie = server.cookieForAccount("U-REV");
  const supCookie = server.cookieForAccount("U-SUP");
  const tch1Cookie = server.cookieForAccount("U-TCH1");
  const orgId = await getSchoolAId(tch2Cookie);

  // Baseline PLC report creation & legacy portfolio check
  const plcReport = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "بحث درس الكسور — الصف 6/أ (3-9)", type: "report", ownerType: "organization", organizationId: orgId },
    { cookie: tch2Cookie },
  );
  assert.equal(plcReport.ok, true);

  await withAuthenticatedPage(
    "U-TCH2",
    async page => {
      const portRtl = await assertViewportRtl(page, `${server.baseUrl}/portfolio`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
      assert.equal(portRtl.overflowPx, 0);
    },
    t.signal,
  );

  const secretKey = "مفتاح إجابة المدرب";
  const [trnKitProbe, devCreateProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.trainingKit.create,
        input: { organizationId: orgId, title: "حقيبة الكسور", sessions: 3, answerKeys: [secretKey] },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.devInd.create,
        input: { organizationId: orgId, userId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId, standardKey: "11", title: "خطة تطوير المتميزة" },
      },
    ],
    tch2Cookie,
    "T4-S10 trainingKit + devInd",
  );

  const kitRes = probeAsTrpcResult<{ id: number | string }>(trnKitProbe!);
  assertNotDummyResponse(kitRes, ["id"], "T4-S10 trainingKit.create");

  const [learnerVarProbe, deckProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      { procPath: TARGET_PROCS.domain.schoolModules.trainingKit.exportVariant, input: { kitId: kitRes.data.id, variant: "TRN-LEARNER" } },
      { procPath: TARGET_PROCS.domain.export.pptx, input: { source: "training-kit", kitId: kitRes.data.id, variant: "TRN-DECK" } },
    ],
    tch2Cookie,
    "T4-S10 trainingKit variants",
  );
  const learnerRes = probeAsTrpcResult<Record<string, unknown>>(learnerVarProbe!);
  assertNotDummyResponse(learnerRes, ["variant"], "T4-S10 TRN-LEARNER");
  assert.equal(JSON.stringify(learnerRes.data).includes(secretKey), false, "TRN-LEARNER must exclude trainer answer key");

  const deckRes = probeAsTrpcResult<{ base64: string }>(deckProbe!);
  assertNotDummyResponse(deckRes, ["base64"], "T4-S10 export.pptx");
  const deckZip = await JSZip.loadAsync(Buffer.from(deckRes.data.base64, "base64"));
  const deckSlideNames = Object.keys(deckZip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name));
  let deckXml = "";
  for (const s of deckSlideNames) {
    deckXml += await deckZip.file(s)!.async("string");
  }
  assert.equal(deckXml.includes(secretKey), false, "PPTX deck must exclude trainer answer key");

  // DEV-IND approval by U-TCH2 & U-PRIN -> agreed_active
  const devRes = probeAsTrpcResult<{ id: number | string }>(devCreateProbe!);
  assertNotDummyResponse(devRes, ["id"], "T4-S10 devInd.create");

  await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.devInd.approve, input: { id: devRes.data.id } }],
    tch2Cookie,
    "T4-S10 devInd.approve (teacher)",
  );
  const [devPrinApp] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.devInd.approve, input: { id: devRes.data.id } }],
    prinCookie,
    "T4-S10 devInd.approve (principal)",
  );
  const devFinal = probeAsTrpcResult<{ status: string }>(devPrinApp!);
  assertNotDummyResponse(devFinal, ["status"], "T4-S10 devInd.approve (principal)");
  assert.equal(devFinal.data.status, "agreed_active");

  // SUP-VISIT must not change U-TCH2 official performanceEvidence score
  const [perfBeforeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.performanceEvidence.get, method: "GET", input: { organizationId: orgId } }],
    tch2Cookie,
    "T4-S10 performanceEvidence.get before visit",
  );
  const perfBefore = probeAsTrpcResult<{ estimate: number }>(perfBeforeProbe!);
  assertNotDummyResponse(perfBefore, ["estimate"], "T4-S10 performanceEvidence.get before");

  const [supVisitProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.supVisit.create,
        input: {
          organizationId: orgId,
          teacherUserId: SYNTHETIC_ACCOUNTS["U-TCH2"]!.userId,
          toolScore: 3,
          toolMax: 4,
          recommendation: "تعميم بحث الدرس",
        },
      },
    ],
    supCookie,
    "T4-S10 supVisit.create",
  );
  assertNotDummyResponse(probeAsTrpcResult(supVisitProbe!), ["id"], "T4-S10 supVisit.create");

  const perfAfter = await trpcCall<{ estimate: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.performanceEvidence.get,
    { organizationId: orgId },
    { method: "GET", cookie: tch2Cookie },
  );
  assertNotDummyResponse(perfAfter, ["estimate"], "T4-S10 performanceEvidence.get after");
  assert.equal(perfAfter.data.estimate, perfBefore.data.estimate, "SUP-VISIT must not alter U-TCH2 TCH-EVID score");

  // Selective 2/5 PORT-ACH ShareGrant resolution (zero private items) + empty template clone
  const portfolioWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "ملف إنجاز المعلمة المتميزة — 5 بنود", type: "portfolio", ownerType: "organization", organizationId: orgId },
    { cookie: tch2Cookie },
  );
  assert.equal(portfolioWork.ok, true, `T4-S10 portfolio work.create failed: ${portfolioWork.error?.message}`);

  const portfolioAssetIds: number[] = [];
  for (let i = 2; i <= 5; i++) {
    const assetRes = await trpcCall<{ id: number }>(
      server.baseUrl,
      "domain.asset.createReference",
      {
        title: `شاهد ملف الإنجاز ${i}`,
        kind: "text",
        text: `محتوى شاهد ملف الإنجاز رقم ${i}`,
        ownerType: "organization",
        organizationId: orgId,
      },
      { cookie: tch2Cookie },
    );
    assert.equal(assetRes.ok, true, `T4-S10 asset #${i} create failed: ${assetRes.error?.message}`);
    portfolioAssetIds.push(assetRes.data!.id);
  }

  const pfInit = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.portfolioDraft.get",
    { workItemId: portfolioWork.data!.id },
    { method: "GET", cookie: tch2Cookie },
  );
  assert.equal(pfInit.ok, true);

  const pfSaved = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.portfolioDraft.save",
    {
      workItemId: portfolioWork.data!.id,
      expectedRevision: pfInit.data!.draft.revision,
      introduction: "ملف إنجاز المعلمة المتميزة للعام ١٤٤٨هـ (بيانات خاصة داخلية)",
      entries: [
        { id: "item-1", sectionTitle: "مجتمعات التعلم المهنية", kind: "work", refId: plcReport.data!.id },
        { id: "item-2", sectionTitle: "شواهد التدريس المتميزة", kind: "asset", refId: portfolioAssetIds[0]! },
        { id: "item-3", sectionTitle: "التطوير المهني الخاص", kind: "asset", refId: portfolioAssetIds[1]! },
        { id: "item-4", sectionTitle: "مبادرات المدرسة الداخلية", kind: "asset", refId: portfolioAssetIds[2]! },
        { id: "item-5", sectionTitle: "سجلات متابعة خاصة", kind: "asset", refId: portfolioAssetIds[3]! },
      ],
    },
    { cookie: tch2Cookie },
  );
  assert.equal(pfSaved.ok, true, `T4-S10 portfolioDraft.save failed: ${pfSaved.error?.message}`);

  const pfVersion = await trpcCall<{ id: number; versionNumber: number }>(
    server.baseUrl,
    "domain.portfolioDraft.createVersion",
    { workItemId: portfolioWork.data!.id, expectedRevision: pfSaved.data!.draft.revision, reason: "نسخة ملف الإنجاز المعتمدة" },
    { cookie: tch2Cookie },
  );
  assert.equal(pfVersion.ok, true, `T4-S10 portfolioDraft.createVersion failed: ${pfVersion.error?.message}`);

  const pfRevReq = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.review.request",
    { workVersionId: pfVersion.data!.id, reviewerUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId },
    { cookie: tch2Cookie },
  );
  assert.equal(pfRevReq.ok, true, `T4-S10 portfolio review.request failed: ${pfRevReq.error?.message}`);
  const pfRevDec = await trpcCall<{ status: string }>(
    server.baseUrl,
    "domain.review.decide",
    { reviewId: pfRevReq.data!.id, decision: "approved", comment: "اعتماد نسخة ملف الإنجاز" },
    { cookie: revCookie },
  );
  assert.equal(pfRevDec.ok, true);
  assert.equal(pfRevDec.data!.status, "approved");

  const [shareGrantProbe, templateGrantProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.shareGrant.createPortfolioShare,
        input: {
          workItemId: portfolioWork.data!.id,
          workVersionId: pfVersion.data!.id,
          selectedItemIds: ["item-1", "item-2"],
          granteeUserId: SYNTHETIC_ACCOUNTS["U-SUP"]!.userId,
          purpose: "portfolio_item_read",
        },
      },
      {
        procPath: TARGET_PROCS.shareGrant.createPortfolioShare,
        input: {
          workItemId: portfolioWork.data!.id,
          workVersionId: pfVersion.data!.id,
          granteeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          purpose: "portfolio_template_clone",
        },
      },
    ],
    tch2Cookie,
    "T4-S10 shareGrant.createPortfolioShare (read + template)",
  );

  const shareRes = probeAsTrpcResult<{ token: string }>(shareGrantProbe!);
  assertNotDummyResponse(shareRes, ["token"], "T4-S10 shareGrant.createPortfolioShare");
  const templateGrantRes = probeAsTrpcResult<{ id: number; token: string }>(templateGrantProbe!);
  assertNotDummyResponse(templateGrantRes, ["id", "token"], "T4-S10 template shareGrant");

  const [resolveProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.shareGrant.resolve, method: "POST", input: { token: shareRes.data.token } }],
    supCookie,
    "T4-S10 shareGrant.resolve",
  );
  const resolved = probeAsTrpcResult<{ items: Array<{ id?: string }> }>(resolveProbe!);
  assertNotDummyResponse(resolved, ["items"], "T4-S10 shareGrant.resolve");
  assert.equal(resolved.data.items.length, 2, "Selective 2/5 portfolio ShareGrant must return strictly 2 shared items");
  const resolvedIds = resolved.data.items.map(item => item.id);
  assert.equal(resolvedIds.includes("item-3"), false);
  assert.equal(resolvedIds.includes("item-4"), false);
  assert.equal(resolvedIds.includes("item-5"), false);

  // Empty template clone for U-TCH1 (entries.length === 0, zero U-TCH2 content)
  const [cloneProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.shareGrant.clonePortfolioTemplate, input: { grantId: templateGrantRes.data.id } }],
    tch1Cookie,
    "T4-S10 shareGrant.clonePortfolioTemplate",
  );
  const cloned = probeAsTrpcResult<{ entries: unknown[]; templateSections: string[] }>(cloneProbe!);
  assertNotDummyResponse(cloned, ["entries", "templateSections"], "T4-S10 shareGrant.clonePortfolioTemplate");
  assert.equal(cloned.data.entries.length, 0, "Cloned portfolio template must have 0 entries");
  assert.equal(cloned.data.entries.length, 0);
  assert.equal(JSON.stringify(cloned.data).includes(SYNTHETIC_ACCOUNTS["U-TCH2"]!.name), false, "Cloned portfolio template must contain zero U-TCH2 content");
});

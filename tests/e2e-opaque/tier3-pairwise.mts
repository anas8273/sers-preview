import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import JSZip from "jszip";
import type { Browser, Page } from "puppeteer";
import {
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
  httpCall,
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
  createRowBoundarySnapshot,
  PAIRED_READING_FIXTURE,
  READING_WORKSHOP_FIXTURE,
  SCHOOL_A,
  SCHOOL_B,
  SYNTHETIC_ACCOUNTS,
} from "./harness/synthetic-universe";
import { mapLegacyReportToFields } from "../../shared/legacy-report-import";
import { parseLocalGradeCsv } from "../../shared/local-csv-helper";
import {
  applyTemplateSwitch,
  normalizeReportDraft,
  previewTemplateSwitch,
  REPORT_SCHEMA_VERSION,
  REPORT_TEMPLATE_DEFINITIONS,
} from "../../shared/report-projection";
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

async function createAndFreezeReport(
  accountId: string,
  title: string,
  fields: Record<string, string | number | string[]>,
  options: {
    templateId?: string;
    evidenceAssetIds?: number[];
    ownerType?: "organization" | "personal";
    organizationId?: number;
    academicYearId?: number;
    academicTermId?: number;
    reportIdentity?: Record<string, unknown>;
  } = {},
) {
  const cookie = server.cookieForAccount(accountId);
  const ownerType = options.ownerType ?? "organization";
  const orgId = ownerType === "organization" ? (options.organizationId ?? (await getSchoolAId(cookie))) : undefined;
  const created = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    {
      title,
      type: "report",
      ownerType,
      ...(ownerType === "organization" ? { organizationId: orgId } : {}),
      ...(options.academicYearId !== undefined ? { academicYearId: options.academicYearId } : {}),
      ...(options.academicTermId !== undefined ? { academicTermId: options.academicTermId } : {}),
    },
    { cookie },
  );
  assert.equal(created.ok, true, `domain.work.create failed: ${created.error?.message}`);
  const workId = created.data!.id;

  const draftRes = await trpcCall<{
    draft: {
      revision: number;
      templateId: string;
      templateVersionId: string;
      fieldDefinitions: Array<Record<string, unknown>>;
    };
  }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: workId },
    { method: "GET", cookie },
  );
  assert.equal(draftRes.ok, true);
  let activeDraft = draftRes.data!.draft;

  const firstSaved = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: workId,
      expectedRevision: activeDraft.revision,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: activeDraft.templateId,
      templateVersionId: activeDraft.templateVersionId,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions: activeDraft.fieldDefinitions,
      fields,
      ...(options.reportIdentity ? { reportIdentity: options.reportIdentity } : {}),
      evidenceAssetIds: options.evidenceAssetIds ?? [],
    },
    { cookie },
  );
  assert.equal(firstSaved.ok, true, `domain.reportDraft.save failed: ${firstSaved.error?.message}`);
  let currentRevision = firstSaved.data!.draft.revision;

  if (options.templateId && options.templateId !== activeDraft.templateId) {
    const [switchProbe] = await requireTargetProcedures(
      server.baseUrl,
      [
        {
          procPath: TARGET_PROCS.domain.reportDraft.switchTemplate,
          input: {
            workItemId: workId,
            expectedRevision: currentRevision,
            targetTemplateId: options.templateId,
            unmappedStrategy: "append_to_summary",
          },
        },
      ],
      cookie,
      "createAndFreezeReport switchTemplate",
    );
    const switchRes = probeAsTrpcResult<{ revision: number }>(switchProbe!);
    assert.equal(switchRes.ok, true, `domain.reportDraft.switchTemplate failed: ${switchRes.error?.message}`);

    const switchedGet = await trpcCall<{
      draft: {
        revision: number;
        templateId: string;
        templateVersionId: string;
        fieldDefinitions: Array<Record<string, unknown>>;
      };
    }>(
      server.baseUrl,
      "domain.reportDraft.get",
      { workItemId: workId },
      { method: "GET", cookie },
    );
    assert.equal(switchedGet.ok, true, `domain.reportDraft.get after switch failed: ${switchedGet.error?.message}`);
    activeDraft = switchedGet.data!.draft;

    const switchedSaved = await trpcCall<{ draft: { revision: number } }>(
      server.baseUrl,
      "domain.reportDraft.save",
      {
        workItemId: workId,
        expectedRevision: activeDraft.revision,
        schemaVersion: REPORT_SCHEMA_VERSION,
        templateId: activeDraft.templateId,
        templateVersionId: activeDraft.templateVersionId,
        themeId: "formal",
        fontFamily: "Cairo",
        fieldDefinitions: activeDraft.fieldDefinitions,
        fields,
        ...(options.reportIdentity ? { reportIdentity: options.reportIdentity } : {}),
        evidenceAssetIds: options.evidenceAssetIds ?? [],
      },
      { cookie },
    );
    assert.equal(switchedSaved.ok, true, `domain.reportDraft.save after switch failed: ${switchedSaved.error?.message}`);
    currentRevision = switchedSaved.data!.draft.revision;
  }

  const verRes = await trpcCall<{
    version: { id: number; versionNumber: number; snapshot: Record<string, unknown> };
    draft?: { revision: number };
    reportRevision?: number;
  }>(
    server.baseUrl,
    "domain.reportDraft.createVersion",
    {
      workItemId: workId,
      expectedRevision: currentRevision,
      reason: "إصدار اختباري",
    },
    { cookie },
  );
  assert.equal(verRes.ok, true, `createVersion failed: ${verRes.error?.message}`);

  return {
    workId,
    versionId: verRes.data!.version.id,
    versionNumber: verRes.data!.version.versionNumber,
    snapshot: verRes.data!.version.snapshot,
    draftRevision: verRes.data!.draft?.revision ?? verRes.data!.reportRevision ?? currentRevision,
    templateId: activeDraft.templateId,
    templateVersionId: activeDraft.templateVersionId,
    fieldDefinitions: activeDraft.fieldDefinitions,
  };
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

// T3-P01: PRG-REPORT -> TCH-EVID -> PORT-ACH (Used-in, ShareGrant, Smart Evidence) [TARGET_M6]
runCatalogCase("T3-P01", async t => {
  const cookie = server.cookieForAccount("U-TCH1");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const assetList = await trpcCall<Array<{ id: number; title: string }>>(
    server.baseUrl,
    "domain.asset.list",
    undefined,
    { method: "GET", cookie },
  );
  assert.equal(assetList.ok, true);
  assert.ok(assetList.data!.some(a => a.id === 90), "Expected Asset#90 seeded for School A");
  const initialAssetCount = assetList.data!.length;

  const prg = await createAndFreezeReport(
    "U-TCH1",
    "تقرير نادي القراءة 6/أ",
    { summary: "تنفيذ نادي القراءة للصف 6/أ مع توثيق الشواهد." },
    { evidenceAssetIds: [90] },
  );
  const linkPrg = await trpcCall(
    server.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: prg.workId, assetId: 90, role: "evidence" },
    { cookie },
  );
  assert.equal(linkPrg.ok, true);

  const tchEvidWork = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "ملف شواهد الأداء — البند 04", type: "report", ownerType: "organization", organizationId: await getSchoolAId(cookie) },
    { cookie },
  );
  assert.equal(tchEvidWork.ok, true);
  const linkTch = await trpcCall(
    server.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: tchEvidWork.data!.id, assetId: 90, role: "evidence" },
    { cookie },
  );
  assert.equal(linkTch.ok, true);

  const usage = await trpcCall<{ assetId: number; activeLinks: Array<{ workItemId: number; role: string }> }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: 90 },
    { method: "GET", cookie },
  );
  assert.equal(usage.ok, true);
  assert.ok(usage.data!.activeLinks.length >= 2, "Asset#90 should show multi-work Used-in without duplicating asset");

  await withAuthenticatedPage(
    "U-TCH1",
    async page => {
      const report = await assertViewportRtl(
        page,
        `${server.baseUrl}/evidence`,
        STANDARD_RTL_VIEWPORTS.desktop,
        { waitUntil: "domcontentloaded", minInteractiveElements: 1, signal: t.signal },
      );
      assert.equal(report.overflowPx, 0);
    },
    t.signal,
  );

  const [suggestProbe, commitProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.smartEvidence.suggest,
        input: { contextText: "نادي القراءة 6/أ", standardKey: "04" },
      },
      {
        procPath: TARGET_PROCS.domain.smartEvidence.commitLink,
        input: {
          workItemId: tchEvidWork.data!.id,
          standardKey: "04",
          assetId: 90,
          role: "execution_proof",
          note: "تنفيذ نادي القراءة للصف 6/أ",
          observedAt: "2026-10-15",
          allowUpdate: true,
        },
      },
    ],
    cookie,
    "T3-P01 (F06+F07+F10+F11)",
  );

  const [shareProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.shareGrant.createAssetPersonalReuse,
        input: {
          assetId: 90,
          granteeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          purpose: "personal_performance_reuse",
          piiStripped: true,
        },
      },
    ],
    prinCookie,
    "T3-P01 shareGrant.createAssetPersonalReuse",
  );

  const suggestRes = probeAsTrpcResult<{
    standardKey: string;
    rationaleAr: string;
    manualFallback: boolean;
    canProveExecution?: boolean;
    proofCreated?: boolean;
  }>(suggestProbe!);
  assertNotDummyResponse(suggestRes, ["standardKey", "rationaleAr", "manualFallback"], "T3-P01 smartEvidence.suggest");
  assert.notEqual(suggestRes.data.proofCreated, true, "Smart Evidence suggest must not fabricate execution proof");
  assert.equal(suggestRes.data.canProveExecution, false, "Suggest without observedAt must not claim execution proof");

  const commitRes = probeAsTrpcResult<{ assetId: number; role: string; verificationStatus: string }>(commitProbe!);
  assertNotDummyResponse(commitRes, ["assetId", "role", "verificationStatus"], "T3-P01 smartEvidence.commitLink");
  assert.equal(commitRes.data.role, "execution_proof");

  const shareRes = probeAsTrpcResult<{ id: number; piiStripped: boolean }>(shareProbe!);
  assertNotDummyResponse(shareRes, ["id", "piiStripped"], "T3-P01 shareGrant.createAssetPersonalReuse");
  assert.equal(shareRes.data.piiStripped, true);

  // Create personal copy of teacher's own report and personal PORT-ACH referencing ShareGrant-approved Asset#90
  const personalPrg = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.copyToPersonal",
    { id: prg.workId },
    { cookie },
  );
  assert.equal(personalPrg.ok, true, `domain.work.copyToPersonal failed: ${personalPrg.error?.message}`);

  const personalPort = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.work.create",
    { title: "ملف الإنجاز الشخصي — أ. أحمد", type: "portfolio", ownerType: "personal" },
    { cookie },
  );
  assert.equal(personalPort.ok, true);

  const portDraftGet = await trpcCall<{ draft: { revision: number } }>(
    server.baseUrl,
    "domain.portfolioDraft.get",
    { workItemId: personalPort.data!.id },
    { method: "GET", cookie },
  );
  assert.equal(portDraftGet.ok, true, `domain.portfolioDraft.get failed: ${portDraftGet.error?.message}`);

  const [portSaveProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.portfolioDraft.save,
        input: {
          workItemId: personalPort.data!.id,
          expectedRevision: portDraftGet.data!.draft.revision,
          introduction: "ملف الإنجاز الشخصي — أ. أحمد",
          entries: [
            { id: "e-asset-90", sectionTitle: "الشواهد", kind: "asset", refId: 90 },
            { id: "e-work-prg", sectionTitle: "الأعمال", kind: "work", refId: personalPrg.data!.id },
          ],
        },
      },
    ],
    cookie,
    "T3-P01 portfolioDraft.save",
  );
  assertNotDummyResponse(probeAsTrpcResult(portSaveProbe!), ["draft"], "T3-P01 portfolioDraft.save");

  const linkPort = await trpcCall(
    server.baseUrl,
    "domain.asset.linkToWork",
    { workItemId: personalPort.data!.id, assetId: 90, role: "supporting_material" },
    { cookie },
  );
  assert.equal(linkPort.ok, true, `linkToWork on personalPort via ShareGrant failed: ${linkPort.error?.message}`);

  const assetsAfter = await trpcCall<Array<{ id: number }>>(
    server.baseUrl,
    "domain.asset.list",
    undefined,
    { method: "GET", cookie },
  );
  assert.equal(assetsAfter.ok, true);
  assert.equal(assetsAfter.data!.length, initialAssetCount, "Asset#90 must not be duplicated across works");

  const usageAfter = await trpcCall<{ assetId: number; activeLinks: Array<{ workItemId: number; role: string }> }>(
    server.baseUrl,
    "domain.asset.usage",
    { id: 90 },
    { method: "GET", cookie },
  );
  assertNotDummyResponse(usageAfter, ["assetId", "activeLinks"], "T3-P01 asset.usage after PORT-ACH");
  assert.ok(usageAfter.data.activeLinks.length >= 3, `Expected Used-in >= 3, got ${usageAfter.data.activeLinks.length}`);
});

// T3-P02: SE-CYCLE -> ORD-ASSIGN -> SE-IMPROVE/PRG-REPORT -> DIAG-PAIR [TARGET_M7a]
runCatalogCase("T3-P02", async t => {
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tchCookie = server.cookieForAccount("U-TCH1");
  const revCookie = server.cookieForAccount("U-REV");
  const orgId = await getSchoolAId(prinCookie);

  const cycle = await trpcCall<{ work: { id: number }; draft: { revision: number }; summary: { totalIndicators: number; ratedIndicators: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.createCycle",
    { title: "تقويم السهل 1448هـ", ownerType: "organization", schoolCategory: "government", organizationId: orgId },
    { cookie: prinCookie },
  );
  assert.equal(cycle.ok, true);
  assert.equal(cycle.data!.summary.totalIndicators, 48);
  assert.equal(cycle.data!.summary.ratedIndicators, 0);

  const saved = await trpcCall<{ summary: { ratedIndicators: number; overallReadinessPercent: number | null; gapIndicatorKeys: string[] } }>(
    server.baseUrl,
    "domain.selfEvaluation.saveCycle",
    {
      workItemId: cycle.data!.work.id,
      expectedRevision: cycle.data!.draft.revision,
      schoolCategory: "government",
      executiveSummary: "رصد فجوة القراءة في 2-1-1-9",
      assessments: {
        "2-1-1-9": {
          indicatorKey: "2-1-1-9",
          level: 2,
          rationale: "متوسط إتقان القراءة 8 من 20 (40%) ويحتاج تدخلاً علاجياً",
          evidenceAssetIds: [],
        },
      },
      improvementActions: [
        {
          id: "act-reading-2119",
          indicatorKey: "2-1-1-9",
          goal: "رفع إتقان القراءة من 40% إلى 70%",
          action: "تنفيذ برنامج علاج القراءة للصف 6/أ",
          ownerName: SYNTHETIC_ACCOUNTS["U-TCH1"]!.name,
          dueDate: "2026-12-15",
          status: "planned",
          linkedWorkItemId: null,
        },
      ],
    },
    { cookie: prinCookie },
  );
  assert.equal(saved.ok, true);
  assert.equal(saved.data!.summary.ratedIndicators, 1);
  assert.equal(saved.data!.summary.overallReadinessPercent, null);
  assert.ok(saved.data!.summary.gapIndicatorKeys.includes("2-1-1-9"));

  await createAndFreezeReport("U-TCH1", "تقرير تنفيذ برنامج القراءة 6/أ", {
    summary: "نُفذ البرنامج العلاجي؛ لا يغلق الفجوة بدون قياس لاحق.",
    impact: "بانتظار القياس البعدي",
  });

  await withAuthenticatedPage(
    "U-PRIN",
    async page => {
      await assertViewportRtl(page, `${server.baseUrl}/self-evaluation`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
    },
    t.signal,
  );

  // 1) ORD-ASSIGN + SE-IMPROVE creation (must stay "planned") + freeze v1
  const [assignProbe, actionProbe, freezeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.assignment.create,
        input: {
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          organizationId: orgId,
          rolePackId: "teacher-remedial",
          scopeJson: { domainKey: "teaching_learning" },
          startsAt: "2026-09-01",
          endsAt: "2026-12-25",
          decisionNumber: "DEC-T3P02",
        },
      },
      {
        procPath: TARGET_PROCS.domain.selfEvaluation.createActionReport,
        input: {
          workItemId: cycle.data!.work.id,
          indicatorKey: "2-1-1-6",
          goal: "رفع إتقان القراءة من 40% إلى 70%",
          action: "برنامج القراءة العلاجي 6/أ",
          unit: "% إتقان القراءة",
          baseline: 8,
          baselineTotal: 20,
          target: 14,
          targetTotal: 20,
          ownerUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          dueDate: "2026-12-15",
        },
      },
      {
        procPath: TARGET_PROCS.domain.selfEvaluation.freezeVersion,
        input: { workItemId: cycle.data!.work.id },
      },
    ],
    prinCookie,
    "T3-P02 assignment + selfEvaluation",
  );

  const assignRes = probeAsTrpcResult<{ id: number; status: string }>(assignProbe!);
  assertNotDummyResponse(assignRes, ["id", "status"], "T3-P02 assignment.create");
  assert.equal(assignRes.data.status, "active");

  const actionRes = probeAsTrpcResult<{ id: string | number; status: string }>(actionProbe!);
  assertNotDummyResponse(actionRes, ["id", "status"], "T3-P02 createActionReport");
  assert.equal(actionRes.data.status, "planned", "Improvement action must remain planned until postMeasure + reviewer closure");

  const freezeRes = probeAsTrpcResult<{ versionNumber: number }>(freezeProbe!);
  assertNotDummyResponse(freezeRes, ["versionNumber"], "T3-P02 freezeVersion");
  assert.equal(freezeRes.data.versionNumber, 1);

  // 2) Record DIAG-PAIR post-measure (8/20 -> 14/20 target -> 15/20 post)
  const [diagProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.diagPair.record,
        input: {
          organizationId: orgId,
          indicatorKey: "2-1-1-6",
          baseline: { passed: 8, total: 20 },
          target: { passed: 14, total: 20 },
          postMeasure: { passed: 15, total: 20 },
        },
      },
    ],
    tchCookie,
    "T3-P02 diagPair.record",
  );
  assertNotDummyResponse(probeAsTrpcResult(diagProbe!), ["id"], "T3-P02 diagPair.record");

  // 3) Negative: U-TCH1 self-closure must fail 403
  const [selfCloseProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.selfEvaluation.approveActionClosure,
        input: {
          workItemId: cycle.data!.work.id,
          actionId: actionRes.data.id,
          postMeasurePassed: 15,
          postMeasureTotal: 20,
        },
      },
    ],
    tchCookie,
    "T3-P02 self-closure negative",
  );
  assert.equal(selfCloseProbe!.status, 403, "Owner/teacher must not self-approve improvement closure (403)");

  // 4) Reviewer U-REV approves closure -> 116.7% attainment, status === "closed", frozen v1 unchanged
  const [closeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.selfEvaluation.approveActionClosure,
        input: {
          workItemId: cycle.data!.work.id,
          actionId: actionRes.data.id,
          postMeasurePassed: 15,
          postMeasureTotal: 20,
        },
      },
    ],
    revCookie,
    "T3-P02 approveActionClosure",
  );
  const closeRes = probeAsTrpcResult<{ status: string; attainmentPercent: number }>(closeProbe!);
  assertNotDummyResponse(closeRes, ["status", "attainmentPercent"], "T3-P02 approveActionClosure");
  assert.equal(closeRes.data.status, "closed");
  assert.ok(Math.abs(Number(closeRes.data.attainmentPercent) - 116.7) < 0.2, `Expected 116.7% attainment, got ${closeRes.data.attainmentPercent}`);

  const cycleAfter = await trpcCall<{ summary: { ratedIndicators: number } }>(
    server.baseUrl,
    "domain.selfEvaluation.getCycle",
    { workItemId: cycle.data!.work.id },
    { method: "GET", cookie: prinCookie },
  );
  if (cycleAfter.ok && cycleAfter.data?.summary) {
    assert.equal(cycleAfter.data.summary.ratedIndicators, 1, "Frozen v1 cycle ratings must remain unchanged after improvement closure");
  }
});

// T3-P03: Legacy Import -> Template Switch + Rollback -> Freeze -> Review -> Export -> QR -> Revoke [TARGET_M5a]
runCatalogCase("T3-P03", async () => {
  const tchCookie = server.cookieForAccount("U-TCH1");
  const revCookie = server.cookieForAccount("U-REV");

  const workshopTemplate = REPORT_TEMPLATE_DEFINITIONS["workshop-report"]!;
  const legacyImported = mapLegacyReportToFields(
    {
      id: "legacy-10-fields",
      templateId: "workshop-report",
      title: "مسودة ورشة قديمة",
      data: {
        subject: "لغتي",
        class: "6/أ",
        semester: "الأول",
        year: "1448",
        teacherName: "أ. أحمد العتيبي",
        goals: "تنمية مهارات القراءة السريعة",
        activities: "تنفيذ مجموعات قراءة موجهة",
        strengths: "تفاعل 20 طالباً",
        challenges: "ضيق وقت الحصة",
        recommendations: "تمديد النشاط أسبوعياً",
      },
    },
    workshopTemplate.fields.map(f => f.key),
  );
  assert.equal(legacyImported.mappedFieldCount, 10);
  assert.ok(legacyImported.fields.summary?.includes("— مستورد من المسودة القديمة —"), "Unmapped legacy fields must be preserved in summary");

  // Verify template switch + rollback semantics on normalized draft
  const initialDraft = normalizeReportDraft({
    schemaVersion: REPORT_SCHEMA_VERSION,
    templateId: "workshop-report",
    templateVersionId: `${workshopTemplate.id}@${workshopTemplate.version}`,
    themeId: "formal",
    fontFamily: "Cairo",
    fields: legacyImported.fields,
    fieldDefinitions: workshopTemplate.fields,
    evidenceAssetIds: [],
  });
  const switchPreview = previewTemplateSwitch(initialDraft, "program-report");
  assert.ok(switchPreview.mappings.length >= 1);
  const switched = applyTemplateSwitch(initialDraft, "program-report", "append_to_summary");
  assert.equal(switched.templateId, "program-report");

  const created = await createAndFreezeReport("U-TCH1", "تقرير ورشة القراءة — استيراد وتثبيت", legacyImported.fields, {
    templateId: "workshop-report",
  });

  // Strict live server switchTemplate + rollbackTemplate contract (no mode bypass)
  const [switchProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.reportDraft.switchTemplate,
        input: {
          workItemId: created.workId,
          expectedRevision: created.draftRevision,
          targetTemplateId: "program-report",
          unmappedStrategy: "append_to_summary",
        },
      },
    ],
    tchCookie,
    "T3-P03 switchTemplate",
  );
  const switchRes = probeAsTrpcResult<{ revision: number; historyId: string; draft?: { templateId?: string } }>(switchProbe!);
  assert.equal(switchRes.status, 200, `switchTemplate must return HTTP 200, got ${switchRes.status}`);
  assertNotDummyResponse(switchRes, ["historyId"], "T3-P03 switchTemplate");

  const afterSwitchGet = await trpcCall<{ draft: { revision: number; templateId: string; fields: Record<string, unknown> } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: created.workId },
    { method: "GET", cookie: tchCookie },
  );
  assertNotDummyResponse(afterSwitchGet, ["draft"], "T3-P03 reportDraft.get after switch");
  assert.equal(afterSwitchGet.data.draft.templateId, "program-report");
  assert.ok(
    String(afterSwitchGet.data.draft.fields.summary ?? "").includes("— مستورد من المسودة القديمة —"),
    "Switched draft summary must preserve unmapped fields",
  );

  const [rollbackProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.reportDraft.rollbackTemplate,
        input: {
          workItemId: created.workId,
          expectedRevision: afterSwitchGet.data.draft.revision,
          historyId: switchRes.data.historyId,
        },
      },
    ],
    tchCookie,
    "T3-P03 rollbackTemplate",
  );
  const rollbackRes = probeAsTrpcResult<{ revision: number }>(rollbackProbe!);
  assert.equal(rollbackRes.status, 200, `rollbackTemplate must return HTTP 200, got ${rollbackRes.status}`);
  assertNotDummyResponse(rollbackRes, ["revision"], "T3-P03 rollbackTemplate");

  const afterRollbackGet = await trpcCall<{ draft: { revision: number; templateId: string } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: created.workId },
    { method: "GET", cookie: tchCookie },
  );
  assertNotDummyResponse(afterRollbackGet, ["draft"], "T3-P03 reportDraft.get after rollback");
  assert.equal(afterRollbackGet.data.draft.templateId, "workshop-report");

  // Request review & approve as U-REV
  const reqRev = await trpcCall<{ id: number }>(
    server.baseUrl,
    "domain.review.request",
    { workVersionId: created.versionId, reviewerUserId: SYNTHETIC_ACCOUNTS["U-REV"]!.userId },
    { cookie: tchCookie },
  );
  assert.equal(reqRev.ok, true);

  const decRev = await trpcCall<{ status: string }>(
    server.baseUrl,
    "domain.review.decide",
    { reviewId: reqRev.data!.id, decision: "approved", comment: "معتمد للتصدير" },
    { cookie: revCookie },
  );
  assert.equal(decRev.ok, true);
  assert.equal(decRev.data!.status, "approved");

  // Password-protected output share -> 401 -> 200 -> revoke -> 404
  const outRes = await trpcCall<{ id: number; token: string; url: string }>(
    server.baseUrl,
    "domain.output.create",
    { workVersionId: created.versionId, type: "link", visibility: "protected", password: "Pass-1448-Sahl" },
    { cookie: tchCookie },
  );
  assert.equal(outRes.ok, true);
  const token = outRes.data!.token;

  const noPass = await trpcCall(server.baseUrl, "publicOutput.resolve", { token });
  assert.equal(noPass.status, 401);

  const withPass = await trpcCall<{ versionNumber: number }>(
    server.baseUrl,
    "publicOutput.resolve",
    { token, password: "Pass-1448-Sahl" },
  );
  assert.equal(withPass.ok, true);
  assert.equal(withPass.data!.versionNumber, created.versionNumber);

  const revoked = await trpcCall(server.baseUrl, "domain.output.revoke", { id: outRes.data!.id }, { cookie: tchCookie });
  assert.equal(revoked.ok, true);

  const afterRevoke = await trpcCall(
    server.baseUrl,
    "publicOutput.resolve",
    { token, password: "Pass-1448-Sahl" },
  );
  assert.equal(afterRevoke.status, 404);

  // Render DOCX with rows-12 and verify OpenXML + jsQR + cantSplit
  const { snapshot: rows12Snap } = createRowBoundarySnapshot(12);
  const shareUrl = `https://example.invalid/output/${token}`;
  rows12Snap.shareReference = { url: shareUrl, label: "مرجع النسخة المعتمدة" };
  const docxBuf = await renderReportWorkVersionDocx(rows12Snap, 1);
  const docxCheck = await validateDocxStructure(docxBuf);
  assert.equal(docxCheck.valid, true, `DOCX invalid: ${docxCheck.errors.join("; ")}`);
  assert.ok(docxCheck.decodedQr.includes(shareUrl), "jsQR must decode the exact /output/:token URL");

  if (docxCheck.dataRowsWithCantSplit < 12) {
    pendingTargetContract(
      `M5a target contract pending: evidence table rows lack <w:cantSplit/> (${docxCheck.dataRowsWithCantSplit}/${docxCheck.dataRowsCount})`,
      { dataRowsCount: docxCheck.dataRowsCount, dataRowsWithCantSplit: docxCheck.dataRowsWithCantSplit, qrDecoded: docxCheck.decodedQr },
    );
  }
});

// T3-P04: WAIT-DUTY (R-03a) -> Teacher Report -> TCH-EVID (R-01) [TARGET_M7a]
runCatalogCase("T3-P04", async t => {
  const runTag = randomBytes(4).toString("hex");
  const depCookie = server.cookieForAccount("U-DEP-AC");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tchCookie = server.cookieForAccount("U-TCH1");
  const ofoqCookie = server.cookieForAccount("U-OFOQ-TCH");
  const orgId = await getSchoolAId(depCookie);

  const standards = await trpcCall<Array<{ id: number; standardKey: string }>>(
    server.baseUrl,
    "domain.standards.list",
    { activeOnly: true, packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(standards.ok, true);
  assert.equal(standards.data!.length, 11);
  const std01 = standards.data!.find(s => s.standardKey === "SA-TEACHER-PERF-01") ?? standards.data![0]!;

  await withAuthenticatedPage(
    "U-TCH1",
    async page => {
      await assertViewportRtl(page, `${server.baseUrl}/work`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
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
          day: `Sunday-P04-${runTag}`,
          classRoom: SCHOOL_A.classRoom,
          teacherUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
        },
      },
    ],
    depCookie,
    "T3-P04 waitDuty.assign",
  );
  const assignRes = probeAsTrpcResult<{ id: number | string }>(assignProbe!);
  assertNotDummyResponse(assignRes, ["id"], "T3-P04 waitDuty.assign");
  const dutyId = assignRes.data.id;

  const [submitProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.waitDuty.submitExecution,
        input: {
          dutyId,
          idempotencyKey: `t3p04-exec-${runTag}`,
          summary: "تنفيذ حصة انتظار 3 — الصف 6/أ",
          assetId: 90,
        },
      },
    ],
    tchCookie,
    "T3-P04 waitDuty.submitExecution",
  );
  const submitRes = probeAsTrpcResult<{ status: string }>(submitProbe!);
  assertNotDummyResponse(submitRes, ["status"], "T3-P04 waitDuty.submitExecution");
  assert.equal(submitRes.data.status, "submitted");

  const [getProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.waitDuty.get,
        method: "GET",
        input: { id: dutyId },
      },
    ],
    depCookie,
    "T3-P04 waitDuty.get",
  );
  const getRes = probeAsTrpcResult<{ id: number | string; summary?: string }>(getProbe!);
  assertNotDummyResponse(getRes, ["id"], "T3-P04 waitDuty.get");
  assert.equal(getRes.data.id, dutyId);
  assert.ok(JSON.stringify(getRes.data).includes("تنفيذ حصة انتظار 3"), "Deputy view must match teacher execution report (Single Source of Truth)");

  const shareForWait = await trpcCall<{ id: number }>(
    server.baseUrl,
    TARGET_PROCS.shareGrant.createAssetPersonalReuse,
    {
      assetId: 90,
      granteeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
      purpose: "personal_performance_reuse",
      piiStripped: true,
    },
    { cookie: prinCookie },
  );
  assert.equal(shareForWait.ok, true, `shareGrant for T3-P04 failed: ${shareForWait.error?.message}`);

  const linkedStd = await trpcCall(
    server.baseUrl,
    "domain.standards.linkAsset",
    { assetId: 90, standardVersionId: std01.id, note: `شاهد انتظار ${runTag}` },
    { cookie: tchCookie },
  );
  assert.equal(linkedStd.ok, true);

  const matrixAfter = await trpcCall<{ rows: Array<{ standardKey: string; status: string }> }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(matrixAfter.ok, true);
  const row01 = matrixAfter.data!.rows.find(r => r.standardKey === std01.standardKey);
  assert.ok(row01 && row01.status !== "missing", "Standard 01 must reflect linked evidence");

  const crossTenantWait = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.waitDuty.get,
    { id: dutyId },
    { method: "GET", cookie: ofoqCookie },
  );
  assert.equal(crossTenantWait.ok, false);
  assert.equal(crossTenantWait.status, 403, "Cross-tenant School B teacher must receive 403 on School A waitDuty");
});

// T3-P05: EXAM-SPEC + GRADE-ANALYZE + DIAG-PAIR + DIAG-PLAN + NAFS-PLAN [TARGET_M7a]
runCatalogCase("T3-P05", async () => {
  const tchCookie = server.cookieForAccount("U-TCH1");
  const actCookie = server.cookieForAccount("U-ACT");
  const orgId = await getSchoolAId(tchCookie);

  // Baseline CSV Arabic-Indic helper verification
  const parsed = parseLocalGradeCsv(PAIRED_READING_FIXTURE.arabicIndicMixedCsv.replace("studentCode,score\n", ""));
  assert.equal(parsed.rows.find(r => r.name === "STU-01")?.score, 0, "Arabic-Indic ٠ must parse as 0");
  assert.equal(parsed.rows.find(r => r.name === "STU-02")?.score, 9, "Arabic-Indic ٩ must parse as 9");
  assert.equal(parsed.rows.find(r => r.name === "STU-03")?.score, 14);
  assert.equal(parsed.rows.some(r => r.name === "STU-04"), false, "Empty grade row must be excluded");
  assert.equal(parsed.rows.some(r => r.name === "STU-05"), false, "Absent row must be excluded");

  const [examProbe, nafsProbe, diagProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.examSpec.create,
        input: {
          organizationId: orgId,
          subject: "لغتي",
          grade: "6/أ",
          maxScore: 20,
          skills: [
            { name: "الفهم القرائي", weightPercent: 40 },
            { name: "التراكيب اللغوية", weightPercent: 25 },
            { name: "الإملاء", weightPercent: 20 },
            { name: "التعبير", weightPercent: 15 },
          ],
          answerKey: ["KEY-SECRET-Q1", "KEY-SECRET-Q2", "KEY-SECRET-Q3", "KEY-SECRET-Q4"],
        },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.nafsPlan.record,
        input: { organizationId: orgId, officialScore: 42, simulationScore: 58 },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.diagPair.record,
        input: {
          organizationId: orgId,
          scaleMax: 20,
          rows: [
            { studentCode: "STU-01", preScore: 6, postScore: 14 },
            { studentCode: "STU-02", preScore: 18, postScore: 20 },
            { studentCode: "STU-03", preScore: 8, postScore: 9 },
          ],
        },
      },
    ],
    tchCookie,
    "T3-P05 examSpec + nafsPlan + diagPair",
  );

  const examRes = probeAsTrpcResult<{ id: number | string; examPaper: Record<string, unknown> }>(examProbe!);
  assertNotDummyResponse(examRes, ["id", "examPaper"], "T3-P05 examSpec.create");
  assert.equal(JSON.stringify(examRes.data.examPaper).includes("KEY-SECRET-Q1"), false, "examPaper must exclude answer key");

  const answerKeyUnauth = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.examSpec.getAnswerKey,
    { id: examRes.data.id },
    { method: "GET", cookie: actCookie },
  );
  assert.equal(answerKeyUnauth.ok, false);
  assert.equal(answerKeyUnauth.status, 403, "Answer key must be restricted to authorized teacher (403 for unrelated role)");

  const nafsRes = probeAsTrpcResult<{ officialScore: number; simulationScore: number }>(nafsProbe!);
  assertNotDummyResponse(nafsRes, ["officialScore", "simulationScore"], "T3-P05 nafsPlan.record");
  assert.equal(nafsRes.data.officialScore, 42);
  assert.equal(nafsRes.data.simulationScore, 58);

  const diagRes = probeAsTrpcResult<{ id: number | string }>(diagProbe!);
  assertNotDummyResponse(diagRes, ["id"], "T3-P05 diagPair.record");

  const [importProbe, planProbe, xlsxProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.gradeAnalysis.importScores,
        input: { organizationId: orgId, examId: examRes.data.id, csvContent: PAIRED_READING_FIXTURE.arabicIndicMixedCsv },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.diagPlan.generateFromScores,
        input: {
          organizationId: orgId,
          diagPairId: diagRes.data.id,
          maxScore: 20,
          scores: [
            { studentCode: "STU-01", score: 8 },
            { studentCode: "STU-02", score: 20 },
          ],
        },
      },
      {
        procPath: TARGET_PROCS.domain.export.xlsx,
        input: { source: "grade-analysis", organizationId: orgId, examId: examRes.data.id },
      },
    ],
    tchCookie,
    "T3-P05 gradeAnalysis + diagPlan + xlsx",
  );

  const importRes = probeAsTrpcResult<{ presentCount: number; rows: Array<{ studentCode: string; score: number }> }>(importProbe!);
  assertNotDummyResponse(importRes, ["presentCount", "rows"], "T3-P05 gradeAnalysis.importScores");
  assert.equal(importRes.data.presentCount, 3, "Empty and absent rows must be excluded leaving 3 present scores");
  assert.equal(importRes.data.rows.find(r => r.studentCode === "STU-01")?.score, 0);
  assert.equal(importRes.data.rows.find(r => r.studentCode === "STU-02")?.score, 9);
  assert.equal(importRes.data.rows.find(r => r.studentCode === "STU-03")?.score, 14);

  const planRes = probeAsTrpcResult<{ plans: Array<{ studentCode: string; track: string }> }>(planProbe!);
  assertNotDummyResponse(planRes, ["plans"], "T3-P05 diagPlan.generateFromScores");
  assert.equal(planRes.data.plans.find(p => p.studentCode === "STU-02")?.track, "enrichment");
  assert.equal(planRes.data.plans.find(p => p.studentCode === "STU-01")?.track, "remedial");

  const xlsxRes = probeAsTrpcResult<{ base64: string }>(xlsxProbe!);
  assertNotDummyResponse(xlsxRes, ["base64"], "T3-P05 export.xlsx");
  const xlsxBuf = Buffer.from(xlsxRes.data.base64, "base64");
  assert.equal(xlsxBuf.subarray(0, 2).toString("ascii"), "PK", "XLSX must start with PK ZIP header");
  const xlsxZip = await JSZip.loadAsync(xlsxBuf);
  assert.ok(xlsxZip.file("xl/worksheets/sheet1.xml"), "XLSX must contain xl/worksheets/sheet1.xml");
});

// T3-P06: GIFT-NOM + PRG-REPORT + CERT-BATCH [TARGET_M7b]
runCatalogCase("T3-P06", async () => {
  const actCookie = server.cookieForAccount("U-ACT");
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const orgId = await getSchoolAId(actCookie);

  const sharedPrg = await createAndFreezeReport("U-ACT", "أولمبياد القراءة — فعالية مشتركة", {
    summary: "فعالية مشتركة بين رائد النشاط ومنسقة الموهبة (4 مرشحين، 3 مشاركين، فائز واحد).",
  });
  const tch2Read = await trpcCall(server.baseUrl, "domain.work.get", { id: sharedPrg.workId }, { method: "GET", cookie: tch2Cookie });
  assert.equal(tch2Read.ok, true, "U-TCH2 in School A must access shared PRG-REPORT");

  assert.equal(CERT_BATCH_13_ROW_FIXTURE.dirtyRows.length, 13);
  assert.equal(CERT_BATCH_13_ROW_FIXTURE.cleanRows11.length, 11);

  const [giftProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.gifted.createNomination,
        input: {
          organizationId: orgId,
          workItemId: sharedPrg.workId,
          nominees: ["STU-01", "STU-02", "STU-03", "STU-04"],
          participants: ["STU-01", "STU-02", "STU-03"],
          winners: ["STU-01"],
        },
      },
    ],
    tch2Cookie,
    "T3-P06 gifted.createNomination",
  );
  const giftRes = probeAsTrpcResult<{ participationRate: number; winRate: number }>(giftProbe!);
  assertNotDummyResponse(giftRes, ["participationRate", "winRate"], "T3-P06 gifted.createNomination");
  assert.equal(giftRes.data.participationRate, 75);
  assert.ok(Math.abs(Number(giftRes.data.winRate) - 33.3) < 0.2, `Expected 33.3% winRate, got ${giftRes.data.winRate}`);

  // Absent nominee STU-04 cannot be assigned as winner (409)
  const absentWinnerRes = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.gifted.createNomination,
    {
      organizationId: orgId,
      workItemId: sharedPrg.workId,
      nominees: ["STU-01", "STU-02", "STU-03", "STU-04"],
      participants: ["STU-01", "STU-02", "STU-03"],
      winners: ["STU-04"],
    },
    { cookie: tch2Cookie },
  );
  assert.equal(absentWinnerRes.ok, false);
  assert.equal(absentWinnerRes.status, 409, "Assigning absent nominee as winner must fail with 409");

  const [preflightProbe, generateProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.certBatch.preflight,
        input: { organizationId: orgId, rows: CERT_BATCH_13_ROW_FIXTURE.dirtyRows },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.certBatch.generate,
        input: { organizationId: orgId, workItemId: sharedPrg.workId, rows: CERT_BATCH_13_ROW_FIXTURE.cleanRows11 },
      },
    ],
    actCookie,
    "T3-P06 certBatch",
  );

  const preflightRes = probeAsTrpcResult<{ blocked: boolean; blankRows: number; duplicateRows: number }>(preflightProbe!);
  assertNotDummyResponse(preflightRes, ["blocked", "blankRows", "duplicateRows"], "T3-P06 certBatch.preflight");
  assert.equal(preflightRes.data.blocked, true);
  assert.equal(preflightRes.data.blankRows, 1);
  assert.equal(preflightRes.data.duplicateRows, 1);

  const genRes = probeAsTrpcResult<{ certificates: Array<{ outputToken?: string; qrUrl?: string }> }>(generateProbe!);
  assertNotDummyResponse(genRes, ["certificates"], "T3-P06 certBatch.generate");
  assert.equal(genRes.data.certificates.length, 11);
  const qrTokens = new Set(genRes.data.certificates.map(c => c.outputToken ?? c.qrUrl).filter(Boolean));
  assert.equal(qrTokens.size, 11, "All 11 generated certificates must have unique QR tokens");
});

// T3-P07: MTG-MINUTES -> ORD-ASSIGN -> SCH-OPERATE [TARGET_M7a]
runCatalogCase("T3-P07", async t => {
  const prinCookie = server.cookieForAccount("U-PRIN");
  const orgId = await getSchoolAId(prinCookie);

  await withAuthenticatedPage(
    "U-PRIN",
    async page => {
      await assertViewportRtl(page, `${server.baseUrl}/work`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
    },
    t.signal,
  );

  const [mtgProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.create,
        input: {
          organizationId: orgId,
          title: "اجتماع لجنة التميز",
          invitedCount: 5,
          attendees: ["U-PRIN", "U-DEP-AC", "U-TCH1"],
          decisions: [
            {
              code: "DEC-01",
              text: "تنفيذ برنامج نادي القراءة",
              assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
              dueDate: "2026-12-15",
            },
          ],
        },
      },
    ],
    prinCookie,
    "T3-P07 meetingMinutes.create",
  );
  const mtgRes = probeAsTrpcResult<{ id: number | string; attendancePercent: number }>(mtgProbe!);
  assertNotDummyResponse(mtgRes, ["id", "attendancePercent"], "T3-P07 meetingMinutes.create");
  assert.equal(mtgRes.data.attendancePercent, 60);

  const [approveProbe, assignProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.approve,
        input: { id: mtgRes.data.id },
      },
      {
        procPath: TARGET_PROCS.assignment.create,
        input: {
          organizationId: orgId,
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          rolePackId: "teacher-general",
          decisionRef: "DEC-01",
          startsAt: "2026-09-01",
          endsAt: "2026-12-25",
        },
      },
    ],
    prinCookie,
    "T3-P07 approve + assignment.create",
  );
  assertNotDummyResponse(probeAsTrpcResult(approveProbe!), ["status"], "T3-P07 meetingMinutes.approve");
  const assignRes = probeAsTrpcResult<{ id: number | string; status: string }>(assignProbe!);
  assertNotDummyResponse(assignRes, ["id", "status"], "T3-P07 assignment.create");
  assert.equal(assignRes.data.status, "active");

  const [planProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.create,
        input: {
          organizationId: orgId,
          title: "الخطة التشغيلية المعزولة — T3-P07",
          goals: [
            { id: "G1", title: "رفع نواتج القراءة" },
            { id: "G2", title: "تعزيز الأنشطة اللاصفية" },
          ],
          programs: [],
        },
      },
    ],
    prinCookie,
    "T3-P07 operationalPlan.create",
  );
  const planRes = probeAsTrpcResult<{ id: number }>(planProbe!);
  assertNotDummyResponse(planRes, ["id"], "T3-P07 operationalPlan.create");

  const [linkProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.linkProgram,
        input: {
          planId: planRes.data.id,
          organizationId: orgId,
          programTitle: "نادي القراءة",
          goalIds: ["G1", "G2"],
          assignmentId: assignRes.data.id,
        },
      },
    ],
    prinCookie,
    "T3-P07 operationalPlan.linkProgram",
  );
  assertNotDummyResponse(probeAsTrpcResult(linkProbe!), ["id"], "T3-P07 operationalPlan.linkProgram");

  const [summaryProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.getSummary,
        method: "GET",
        input: { organizationId: orgId, planId: planRes.data.id },
      },
    ],
    prinCookie,
    "T3-P07 operationalPlan.getSummary",
  );
  const summaryRes = probeAsTrpcResult<{ uniqueProgramsCount: number }>(summaryProbe!);
  assertNotDummyResponse(summaryRes, ["uniqueProgramsCount"], "T3-P07 operationalPlan.getSummary");
  assert.equal(summaryRes.data.uniqueProgramsCount, 1, "Program serving 2 goals must be counted once (not 2)");
});

// T3-P08: OBS-CHILD / SPED-IEP / BEH-CASE -> PDPL Aggregate vs Restricted Export [TARGET_M7b]
runCatalogCase("T3-P08", async () => {
  const prinCookie = server.cookieForAccount("U-PRIN");
  const ofoqCookie = server.cookieForAccount("U-OFOQ-TCH");
  const depStCookie = server.cookieForAccount("U-DEP-ST");
  const kgCookie = server.cookieForAccount("U-KG");
  const spedCookie = server.cookieForAccount("U-SPED");
  const tchCookie = server.cookieForAccount("U-TCH1");
  const orgId = await getSchoolAId(prinCookie);

  // Baseline cross-tenant check on SCHOOL_A workId=10
  const crossTenant = await trpcCall(server.baseUrl, "domain.work.get", { id: 10 }, { method: "GET", cookie: ofoqCookie });
  assert.equal(crossTenant.ok, false);
  assert.ok([403, 404].includes(crossTenant.status), `Cross-tenant access to School A must fail with 403/404, got ${crossTenant.status}`);

  const [behProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.behaviorCase.create,
        input: { organizationId: orgId, studentCode: "STU-01", ruleBook: "1447", absenceType: "unexcused" },
      },
    ],
    depStCookie,
    "T3-P08 behaviorCase.create",
  );
  const behRes = probeAsTrpcResult<{ id: number | string }>(behProbe!);
  assertNotDummyResponse(behRes, ["id"], "T3-P08 behaviorCase.create");

  const [kgProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.kgObservation.create,
        input: { organizationId: orgId, childCode: "KG-01", indicators: [{ key: "obs-1", state: "achieved" }] },
      },
    ],
    kgCookie,
    "T3-P08 kgObservation.create",
  );
  const kgRes = probeAsTrpcResult<{ id: number | string }>(kgProbe!);
  assertNotDummyResponse(kgRes, ["id"], "T3-P08 kgObservation.create");

  const [spedProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.spedIep.create,
        input: { organizationId: orgId, studentCode: "SP-01", track: "learning_disabilities" },
      },
    ],
    spedCookie,
    "T3-P08 spedIep.create",
  );
  const spedRes = probeAsTrpcResult<{ id: number | string }>(spedProbe!);
  assertNotDummyResponse(spedRes, ["id"], "T3-P08 spedIep.create");

  const [pdplProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.pdpl.principalAggregate,
        method: "GET",
        input: { organizationId: orgId },
      },
    ],
    prinCookie,
    "T3-P08 pdpl.principalAggregate",
  );
  const pdplRes = probeAsTrpcResult<{ totalIncidents: number; uniqueStudents: number }>(pdplProbe!);
  assertNotDummyResponse(pdplRes, ["totalIncidents", "uniqueStudents"], "T3-P08 pdpl.principalAggregate");
  assert.ok(pdplRes.data.totalIncidents >= 1);
  assert.ok(pdplRes.data.uniqueStudents >= 1);
  assert.equal(/KG-01|SP-01|STU-01/.test(JSON.stringify(pdplRes.data)), false, "Principal PDPL aggregate must strip minor identifiers");

  const [famProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.kgObservation.exportFamilySummary,
        input: { organizationId: orgId, childCode: "KG-01" },
      },
    ],
    kgCookie,
    "T3-P08 kgObservation.exportFamilySummary",
  );
  const famRes = probeAsTrpcResult<Record<string, unknown>>(famProbe!);
  assertNotDummyResponse(famRes, ["childCode"], "T3-P08 kgObservation.exportFamilySummary");
  const famStr = JSON.stringify(famRes.data);
  assert.ok(famStr.includes("KG-01"), "Family summary must contain targeted child KG-01");
  assert.equal(/SP-01|STU-01/.test(famStr), false, "Family summary must not leak other minor records");

  // Unrelated teacher U-TCH1 must receive 403 on individual sensitive records
  const unauthBeh = await trpcCall(server.baseUrl, TARGET_PROCS.domain.schoolModules.behaviorCase.get, { id: behRes.data.id }, { method: "GET", cookie: tchCookie });
  const unauthSped = await trpcCall(server.baseUrl, TARGET_PROCS.domain.schoolModules.spedIep.get, { id: spedRes.data.id }, { method: "GET", cookie: tchCookie });
  const unauthKg = await trpcCall(server.baseUrl, TARGET_PROCS.domain.schoolModules.kgObservation.get, { id: kgRes.data.id }, { method: "GET", cookie: tchCookie });
  assert.equal(unauthBeh.status, 403, "U-TCH1 must receive 403 on behaviorCase.get");
  assert.equal(unauthSped.status, 403, "U-TCH1 must receive 403 on spedIep.get");
  assert.equal(unauthKg.status, 403, "U-TCH1 must receive 403 on kgObservation.get");
});

// T3-P09: Cold Renderer + DOCX cantSplit + JSZip + jsQR (rows-12, offline 0 external fonts) [TARGET_M5a]
runCatalogCase("T3-P09", async () => {
  const wrappedHtml = wrapWithFonts('<div dir="rtl"><h1>عينة التحقق من عزل الخطوط</h1></div>');
  const leaksGoogleFontsInServerWrapper = wrappedHtml.includes("fonts.googleapis.com") || wrappedHtml.includes("fonts.gstatic.com");

  const browser = await getSharedBrowser();
  const wrappedPdf = await renderHtmlToPdfOffline('<div dir="rtl"><p>فحص العارض البارد بدون إنترنت</p></div>', {
    browser,
    useServerWrapWithFonts: true,
    blockExternal: true,
  });
  assert.ok(wrappedPdf.pdfBuffer.subarray(0, 5).toString("ascii") === "%PDF-");

  // Also test genuine Poppler inspection on self-contained renderReportWorkVersionHtml (rows-12)
  const { snapshot: rows12Snap } = createRowBoundarySnapshot(12);
  const validToken = "T3P09_VALID_OUTPUT_TOKEN_123456";
  rows12Snap.shareReference = { url: `https://example.invalid/output/${validToken}`, label: "رابط التحقق" };

  const html = renderReportWorkVersionHtml(rows12Snap, 1);
  const offlinePdf = await renderHtmlToPdfOffline(html, { browser, wrapOfflineRtl: false, blockExternal: true });
  assert.equal(offlinePdf.externalRequests.length, 0, "Inline TTF report HTML must emit 0 external requests");

  if (resolvePopplerBinDir()) {
    const scratch = await mkdtemp(path.join(os.tmpdir(), "sers-t3p09-"));
    try {
      const pdfInfo = await inspectPdfWithPoppler(offlinePdf.pdfBuffer, scratch);
      assert.equal(pdfInfo.allA4, true, "All rendered PDF pages must be A4");
      assert.ok(pdfInfo.arabicLetters > 50, "PDF must contain real Arabic text");
      assert.ok(
        pdfInfo.decodedQrByPage.some(q => q.url === `https://example.invalid/output/${validToken}`),
        "Poppler+jsQR must decode QR from rendered PDF page",
      );
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  const docxBuf = await renderReportWorkVersionDocx(rows12Snap, 1);
  const docx = await validateDocxStructure(docxBuf);
  assert.equal(docx.valid, true);
  assert.ok(docx.decodedQr.includes(`https://example.invalid/output/${validToken}`));

  const healthRes = await httpCall(server.baseUrl, "/readyz");
  assert.equal(healthRes.status, 200);

  if (leaksGoogleFontsInServerWrapper || wrappedPdf.fontRequests.length > 0 || docx.dataRowsWithCantSplit < 12) {
    pendingTargetContract(
      `M5a target contract pending: wrapWithFonts external font refs (${wrappedPdf.fontRequests.length}) / DOCX cantSplit (${docx.dataRowsWithCantSplit}/12)`,
      {
        leaksGoogleFontsInServerWrapper,
        fontRequests: wrappedPdf.fontRequests,
        dataRowsCount: docx.dataRowsCount,
        dataRowsWithCantSplit: docx.dataRowsWithCantSplit,
      },
    );
  }
});

// T3-P10: Legacy /performance-evidence (1-1) + ShareGrant + verificationStatus + RoleDiscoveryHub [TARGET_M8]
runCatalogCase("T3-P10", async t => {
  const runTag = randomBytes(4).toString("hex");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const tchCookie = server.cookieForAccount("U-TCH1");
  const revCookie = server.cookieForAccount("U-REV");
  const orgId = await getSchoolAId(tchCookie);

  const matrix = await trpcCall<{ packId: string; totalStandards: number; rows: Array<Record<string, unknown>> }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(matrix.ok, true);
  assert.equal(matrix.data!.totalStandards, 11);

  const [shareProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.shareGrant.createAssetPersonalReuse,
        input: {
          assetId: 90,
          granteeUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          purpose: "personal_performance_reuse",
          piiStripped: true,
        },
      },
    ],
    prinCookie,
    "T3-P10 shareGrant.createAssetPersonalReuse",
  );

  const [hubProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.roleDiscovery.listItems,
        method: "GET",
        input: { organizationId: orgId },
      },
    ],
    tchCookie,
    "T3-P10 roleDiscovery.listItems",
  );

  const shareRes = probeAsTrpcResult<{ id: number | string; piiStripped: boolean }>(shareProbe!);
  assertNotDummyResponse(shareRes, ["id", "piiStripped"], "T3-P10 shareGrant.createAssetPersonalReuse");
  assert.equal(shareRes.data.piiStripped, true);

  const hubRes = probeAsTrpcResult<{ items: unknown[] }>(hubProbe!);
  assertNotDummyResponse(hubRes, ["items"], "T3-P10 roleDiscovery.listItems");
  assert.ok(Array.isArray(hubRes.data.items) && hubRes.data.items.length >= 1, "RoleDiscovery items must be non-empty");

  const standards = await trpcCall<Array<{ id: number; standardKey: string }>>(
    server.baseUrl,
    "domain.standards.list",
    { activeOnly: true, packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(standards.ok, true);
  const std04 = standards.data!.find(s => s.standardKey === "SA-TEACHER-PERF-04") ?? standards.data![0]!;
  const linkStd = await trpcCall(
    server.baseUrl,
    "domain.standards.linkAsset",
    { assetId: 90, standardVersionId: std04.id, note: `ربط للمراجعة T3-P10-${runTag}` },
    { cookie: tchCookie },
  );
  assert.equal(linkStd.ok, true);

  const matrixPending = await trpcCall<{ rows: Array<Record<string, unknown>> }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(matrixPending.ok, true);
  const row04Pending = matrixPending.data!.rows.find(r => r.standardKey === std04.standardKey);
  if (!row04Pending || !("verificationStatus" in row04Pending)) {
    pendingTargetContract("M5b target contract pending: verificationStatus missing on coverageMatrix rows", { row04Pending });
  }
  assert.equal(row04Pending.verificationStatus, "pending_review");

  const [verifyProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.standards.verifyAssetLink,
        input: {
          assetId: 90,
          standardKey: std04.standardKey,
          decision: "verified",
          observedAt: "2026-10-15",
          note: "تطبيق موثق",
        },
      },
    ],
    revCookie,
    "T3-P10 standards.verifyAssetLink",
  );
  const verifyRes = probeAsTrpcResult<{ verificationStatus: string }>(verifyProbe!);
  assertNotDummyResponse(verifyRes, ["verificationStatus"], "T3-P10 standards.verifyAssetLink");
  assert.equal(verifyRes.data.verificationStatus, "verified");

  const matrixVerified = await trpcCall<{ rows: Array<Record<string, unknown>> }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(matrixVerified.ok, true);
  const row04Verified = matrixVerified.data!.rows.find(r => r.standardKey === std04.standardKey);
  assert.equal(row04Verified?.verificationStatus, "verified");

  await withAuthenticatedPage(
    "U-TCH1",
    async page => {
      const r390 = await assertViewportRtl(page, `${server.baseUrl}/performance-evidence`, STANDARD_RTL_VIEWPORTS.mobileStandard, {
        waitUntil: "domcontentloaded",
        waitForText: "موثق تربوياً",
        minInteractiveElements: 1,
        signal: t.signal,
      });
      assert.equal(r390.overflowPx, 0);
    },
    t.signal,
  );
});

// T3-P11: Digital PDF Provenance + Assistant transfer_data + Smart Evidence [TARGET_M6]
runCatalogCase("T3-P11", async t => {
  const tchCookie = server.cookieForAccount("U-TCH1");
  const created = await createAndFreezeReport("U-TCH1", "تقرير منقول من PDF رقمي", {
    summary: READING_WORKSHOP_FIXTURE.attendancePdfSnippet,
  });

  await withAuthenticatedPage(
    "U-TCH1",
    async page => {
      await assertViewportRtl(page, `${server.baseUrl}/work/${created.workId}/report`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
    },
    t.signal,
  );

  const [pdfProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.pdfImport.extractProvenance,
        input: { snippet: READING_WORKSHOP_FIXTURE.attendancePdfSnippet },
      },
    ],
    tchCookie,
    "T3-P11 pdfImport.extractProvenance",
  );
  const pdfRes = probeAsTrpcResult<{
    requiresOcrFallback: boolean;
    provenanceTokens: Array<{ value?: string; page: number; x: number; y: number; rawSnippet: string }>;
  }>(pdfProbe!);
  assertNotDummyResponse(pdfRes, ["requiresOcrFallback", "provenanceTokens"], "T3-P11 pdfImport.extractProvenance");
  assert.equal(pdfRes.data.requiresOcrFallback, false);
  const tok812 = pdfRes.data.provenanceTokens.find(tok => String(tok.rawSnippet).includes("8") || tok.value === "8/12");
  assert.ok(tok812, "Extracted provenanceTokens must include 8/12 token");
  assert.equal(tok812.page, 1);
  assert.ok(Number.isFinite(tok812.x) && Number.isFinite(tok812.y));
  assert.ok(String(tok812.rawSnippet).includes("8"));

  const [transferProbe, commitProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.reportAssistant.transferData,
        input: { workItemId: created.workId, snippet: READING_WORKSHOP_FIXTURE.attendancePdfSnippet },
      },
      {
        procPath: TARGET_PROCS.domain.smartEvidence.commitLink,
        input: {
          workItemId: created.workId,
          standardKey: "04",
          assetId: 90,
          role: "execution_proof",
          note: "ربط الشاهد الذكي مع القيم المنقولة من PDF",
          observedAt: "2026-10-20",
          allowUpdate: true,
        },
      },
    ],
    tchCookie,
    "T3-P11 transferData + commitLink",
  );
  const transferRes = probeAsTrpcResult<{ requiresConfirmation: boolean; provenancePreserved?: boolean }>(transferProbe!);
  assertNotDummyResponse(transferRes, ["requiresConfirmation"], "T3-P11 reportAssistant.transferData");
  assert.equal(transferRes.data.requiresConfirmation, true);

  const commitRes = probeAsTrpcResult<{ assetId: number; role: string; verificationStatus: string }>(commitProbe!);
  assertNotDummyResponse(commitRes, ["assetId", "role", "verificationStatus"], "T3-P11 smartEvidence.commitLink");
});

// T3-P12: SCH-CAL Date Shift + PLAN-CURR Published vs Draft + Mobile 390px [TARGET_M8]
runCatalogCase("T3-P12", async t => {
  const tchCookie = server.cookieForAccount("U-TCH1");
  const depCookie = server.cookieForAccount("U-DEP-AC");
  const orgId = await getSchoolAId(tchCookie);

  const v1 = await createAndFreezeReport("U-TCH1", "توزيع منهج لغتي — 6/أ", {
    summary: "التوزيع المعتمد قبل تعديل الإجازة",
  });
  const saveV2Draft = await trpcCall(
    server.baseUrl,
    "domain.reportDraft.save",
    {
      workItemId: v1.workId,
      expectedRevision: v1.draftRevision,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: v1.templateId,
      templateVersionId: v1.templateVersionId,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions: v1.fieldDefinitions,
      fields: { summary: "مسودة محدثة بعد ترحيل الإجازة" },
      evidenceAssetIds: [],
    },
    { cookie: tchCookie },
  );
  assert.equal(saveV2Draft.ok, true);
  assert.equal(String((v1.snapshot.reportDraft as Record<string, any>).fields.summary), "التوزيع المعتمد قبل تعديل الإجازة");

  const [pubProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.curriculumPlan.publish,
        input: {
          organizationId: orgId,
          title: "توزيع منهج لغتي — 6/أ",
          weeks: [{ week: 4, date: "2026-10-05", topic: "وحدة القراءة" }],
        },
      },
    ],
    tchCookie,
    "T3-P12 curriculumPlan.publish",
  );
  const pubRes = probeAsTrpcResult<{ id: number; versionId: number }>(pubProbe!);
  assertNotDummyResponse(pubRes, ["versionId"], "T3-P12 curriculumPlan.publish");

  const [shiftProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.calendar.shiftHoliday,
        input: { organizationId: orgId, week: 4, newDate: "2026-10-12" },
      },
    ],
    depCookie,
    "T3-P12 calendar.shiftHoliday",
  );
  assertNotDummyResponse(probeAsTrpcResult(shiftProbe!), ["shiftedDraftCount"], "T3-P12 calendar.shiftHoliday");

  const [currGetProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.curriculumPlan.get,
        method: "GET",
        input: { id: pubRes.data.id, organizationId: orgId },
      },
    ],
    tchCookie,
    "T3-P12 curriculumPlan.get",
  );
  const currRes = probeAsTrpcResult<{
    publishedVersion: { weeks?: Array<{ week: number; date: string }> };
    openDraft: { weeks?: Array<{ week: number; date: string }>; shiftNotice?: string };
  }>(currGetProbe!);
  assertNotDummyResponse(currRes, ["publishedVersion", "openDraft"], "T3-P12 curriculumPlan.get");
  assert.equal(currRes.data.publishedVersion.weeks?.find(w => w.week === 4)?.date, "2026-10-05", "Published v1 date must remain unchanged");
  assert.equal(currRes.data.openDraft.weeks?.find(w => w.week === 4)?.date, "2026-10-12", "Open draft v2 must shift to 2026-10-12");

  await withAuthenticatedPage(
    "U-TCH1",
    async page => {
      const mobile = await assertViewportRtl(page, `${server.baseUrl}/work`, STANDARD_RTL_VIEWPORTS.mobileStandard, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
      assert.equal(mobile.overflowPx, 0);
    },
    t.signal,
  );
});

// T3-P13: DEV-IND + TCH-EVID Gap + SPED-IEP Isolation [TARGET_M7b]
runCatalogCase("T3-P13", async () => {
  const tchCookie = server.cookieForAccount("U-TCH1");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const spedCookie = server.cookieForAccount("U-SPED");
  const orgId = await getSchoolAId(tchCookie);

  const matrix = await trpcCall<{ rows: Array<{ standardKey: string; status: string }> }>(
    server.baseUrl,
    "domain.standards.coverageMatrix",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(matrix.ok, true);
  assert.ok(matrix.data!.rows.some(r => r.status === "missing"));

  const [devProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.devInd.create,
        input: {
          organizationId: orgId,
          userId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          standardKey: "11",
          title: "خطة تطوير البند 11",
        },
      },
    ],
    tchCookie,
    "T3-P13 devInd.create",
  );
  const devRes = probeAsTrpcResult<{ id: number | string; status: string }>(devProbe!);
  assertNotDummyResponse(devRes, ["id", "status"], "T3-P13 devInd.create");
  assert.equal(devRes.data.status, "proposed");

  const [tchAppProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.devInd.approve, input: { id: devRes.data.id } }],
    tchCookie,
    "T3-P13 devInd.approve (teacher)",
  );
  assertNotDummyResponse(probeAsTrpcResult(tchAppProbe!), ["status"], "T3-P13 devInd.approve (teacher)");

  const [prinAppProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.devInd.approve, input: { id: devRes.data.id } }],
    prinCookie,
    "T3-P13 devInd.approve (principal)",
  );
  const prinAppRes = probeAsTrpcResult<{ status: string }>(prinAppProbe!);
  assertNotDummyResponse(prinAppRes, ["status"], "T3-P13 devInd.approve (principal)");
  assert.equal(prinAppRes.data.status, "agreed_active");

  const [spedCreateProbe, spedListProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.spedIep.create,
        input: { organizationId: orgId, studentCode: "SP-01", track: "learning_disabilities" },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.spedIep.list,
        method: "GET",
        input: { organizationId: orgId },
      },
    ],
    spedCookie,
    "T3-P13 spedIep",
  );
  assertNotDummyResponse(probeAsTrpcResult(spedCreateProbe!), ["id"], "T3-P13 spedIep.create");
  const spedListRes = probeAsTrpcResult<{ items: unknown[] }>(spedListProbe!);
  assertNotDummyResponse(spedListRes, ["items"], "T3-P13 spedIep.list");
  assert.equal(JSON.stringify(spedListRes.data).includes("DEV-IND"), false, "spedIep.list must exclude DEV-IND");

  const [devListProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.devInd.list, method: "GET", input: { organizationId: orgId } }],
    tchCookie,
    "T3-P13 devInd.list",
  );
  const devListRes = probeAsTrpcResult<{ items: unknown[] }>(devListProbe!);
  assertNotDummyResponse(devListRes, ["items"], "T3-P13 devInd.list");
  assert.equal(JSON.stringify(devListRes.data).includes("SP-01"), false, "devInd.list must exclude SP-01");

  const unauthSpedList = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.spedIep.list,
    { organizationId: orgId },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(unauthSpedList.ok, false);
  assert.equal(unauthSpedList.status, 403, "U-TCH1 calling spedIep.list must receive 403");
});

// T3-P14: SUP-VISIT + ORD-ASSIGN + TCH-EVID Non-Contamination [TARGET_M7a]
runCatalogCase("T3-P14", async () => {
  const supCookie = server.cookieForAccount("U-SUP");
  const tchCookie = server.cookieForAccount("U-TCH1");
  const orgId = await getSchoolAId(tchCookie);

  const standards = await trpcCall<Array<{ weightPercent: number | null }>>(
    server.baseUrl,
    "domain.standards.list",
    { packId: "saudi-teacher-performance-11" },
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(standards.ok, true);
  const totalWeight = standards.data!.reduce((acc, s) => acc + (s.weightPercent ?? 0), 0);
  assert.equal(totalWeight, 100);

  const [perfBeforeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.performanceEvidence.get, method: "GET", input: { organizationId: orgId } }],
    tchCookie,
    "T3-P14 performanceEvidence.get baseline",
  );
  const perfBefore = probeAsTrpcResult<{ estimate: number }>(perfBeforeProbe!);
  assertNotDummyResponse(perfBefore, ["estimate"], "T3-P14 performanceEvidence.get baseline");
  const baselineEstimate = perfBefore.data.estimate;

  const [visitProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.supVisit.create,
        input: {
          organizationId: orgId,
          teacherUserId: SYNTHETIC_ACCOUNTS["U-TCH1"]!.userId,
          toolScore: 3,
          toolMax: 4,
          recommendation: "تنويع أنشطة القراءة",
        },
      },
    ],
    supCookie,
    "T3-P14 supVisit.create",
  );
  const visitRes = probeAsTrpcResult<{ id: number | string; visitScore: string }>(visitProbe!);
  assertNotDummyResponse(visitRes, ["id", "visitScore"], "T3-P14 supVisit.create");
  assert.equal(visitRes.data.visitScore, "3/4");

  const perfAfter = await trpcCall<{ estimate: number }>(
    server.baseUrl,
    TARGET_PROCS.domain.performanceEvidence.get,
    { organizationId: orgId },
    { method: "GET", cookie: tchCookie },
  );
  assertNotDummyResponse(perfAfter, ["estimate"], "T3-P14 performanceEvidence.get after visit");
  assert.equal(perfAfter.data.estimate, baselineEstimate, "Supervisory visit score must not contaminate official TCH-EVID estimate");

  const crossTenantVisit = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.supVisit.create,
    {
      organizationId: SCHOOL_B.id,
      teacherUserId: SYNTHETIC_ACCOUNTS["U-OFOQ-TCH"]!.userId,
      toolScore: 3,
      toolMax: 4,
      recommendation: "محاولة غير مصرح بها",
    },
    { cookie: supCookie },
  );
  assert.equal(crossTenantVisit.ok, false);
  assert.equal(crossTenantVisit.status, 403, "U-SUP targeting School B must return 403");
});

// T3-P15: SURV-POLL + PRG-REPORT (Satisfaction vs Learning Impact Separation) [TARGET_M7b]
runCatalogCase("T3-P15", async () => {
  const actCookie = server.cookieForAccount("U-ACT");
  const orgId = await getSchoolAId(actCookie);

  const prg = await createAndFreezeReport("U-ACT", "ورشة القراءة — استبانة رضا 80%", {
    summary: "نسبة الرضا: 80% (10/12 استجابة).",
    impact: "لم يُقَس بعد",
  });
  const docx = await validateDocxStructure(await renderReportWorkVersionDocx(prg.snapshot, 1));
  assert.ok(docx.plainText.includes("لم يُقَس بعد"), "Report must keep literal learning impact unmeasured notice");

  const [createProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.surveyPoll.create,
        input: { organizationId: orgId, title: "استبانة رضا ورشة القراءة", invitedCount: 12 },
      },
    ],
    actCookie,
    "T3-P15 surveyPoll.create",
  );
  const surveyRes = probeAsTrpcResult<{ id: number | string }>(createProbe!);
  assertNotDummyResponse(surveyRes, ["id"], "T3-P15 surveyPoll.create");

  const [respProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.surveyPoll.submitResponse,
        input: { surveyId: surveyRes.data.id, responsesCount: 10, satisfactionPercent: 80 },
      },
    ],
    actCookie,
    "T3-P15 surveyPoll.submitResponse",
  );
  assertNotDummyResponse(probeAsTrpcResult(respProbe!), ["responseCount"], "T3-P15 surveyPoll.submitResponse");

  const [linkProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.surveyPoll.linkToReport,
        input: { surveyId: surveyRes.data.id, workItemId: prg.workId },
      },
    ],
    actCookie,
    "T3-P15 surveyPoll.linkToReport",
  );
  const linkRes = probeAsTrpcResult<{ satisfactionPercent: number }>(linkProbe!);
  assertNotDummyResponse(linkRes, ["satisfactionPercent"], "T3-P15 surveyPoll.linkToReport");
  assert.equal(linkRes.data.satisfactionPercent, 80);

  const draftAfter = await trpcCall<{ draft: { fields: Record<string, unknown> } }>(
    server.baseUrl,
    "domain.reportDraft.get",
    { workItemId: prg.workId },
    { method: "GET", cookie: actCookie },
  );
  assertNotDummyResponse(draftAfter, ["draft"], "T3-P15 reportDraft.get after survey link");
  const draftStr = JSON.stringify(draftAfter.data.draft.fields);
  assert.ok(draftStr.includes("80%") || draftStr.includes("10/12"));
  assert.equal(draftAfter.data.draft.fields.impact, "لم يُقَس بعد", "Survey satisfaction must never overwrite learning impact");
});

// T3-P16: TRN-KIT (TRAINER/LEARNER/DECK) + PPTX/DOCX/PDF + PRG-REPORT [TARGET_M7b]
runCatalogCase("T3-P16", async () => {
  const tch2Cookie = server.cookieForAccount("U-TCH2");
  const orgId = await getSchoolAId(tch2Cookie);
  const secretKey = "إجابة سرية للمدرب";

  const [kitProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.trainingKit.create,
        input: { organizationId: orgId, title: "حقيبة ورشة القراءة", sessions: 3, answerKeys: [secretKey] },
      },
    ],
    tch2Cookie,
    "T3-P16 trainingKit.create",
  );
  const kitRes = probeAsTrpcResult<{ id: number | string; prgReportExecuted?: boolean }>(kitProbe!);
  assertNotDummyResponse(kitRes, ["id"], "T3-P16 trainingKit.create");
  assert.notEqual(kitRes.data.prgReportExecuted, true, "Training kit creation must not mark PRG-REPORT executed");

  const [trainerProbe, learnerProbe, pptxProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.trainingKit.exportVariant,
        input: { kitId: kitRes.data.id, variant: "TRN-TRAINER" },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.trainingKit.exportVariant,
        input: { kitId: kitRes.data.id, variant: "TRN-LEARNER" },
      },
      {
        procPath: TARGET_PROCS.domain.export.pptx,
        input: { source: "training-kit", kitId: kitRes.data.id, variant: "TRN-DECK" },
      },
    ],
    tch2Cookie,
    "T3-P16 trainingKit variants + pptx",
  );

  const trainerRes = probeAsTrpcResult<{ variant: string; base64: string }>(trainerProbe!);
  assertNotDummyResponse(trainerRes, ["variant", "base64"], "T3-P16 TRN-TRAINER");
  const trainerDocx = await validateDocxStructure(Buffer.from(trainerRes.data.base64, "base64"));
  assert.ok(trainerDocx.plainText.includes(secretKey), "TRN-TRAINER must include answer key");

  const learnerRes = probeAsTrpcResult<{ variant: string; base64: string }>(learnerProbe!);
  assertNotDummyResponse(learnerRes, ["variant", "base64"], "T3-P16 TRN-LEARNER");
  const learnerDocx = await validateDocxStructure(Buffer.from(learnerRes.data.base64, "base64"));
  assert.equal(learnerDocx.plainText.includes(secretKey), false, "TRN-LEARNER must omit trainer answer key");

  const pptxRes = probeAsTrpcResult<{ base64: string }>(pptxProbe!);
  assertNotDummyResponse(pptxRes, ["base64"], "T3-P16 export.pptx");
  const pptxZip = await JSZip.loadAsync(Buffer.from(pptxRes.data.base64, "base64"));
  const slideFiles = Object.keys(pptxZip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name));
  assert.ok(slideFiles.length >= 4, `Expected >= 4 PPTX slides (cover + 3 sessions), got ${slideFiles.length}`);
  let slideTextCombined = "";
  for (const slideName of slideFiles) {
    slideTextCombined += await pptxZip.file(slideName)!.async("string");
  }
  assert.ok(slideTextCombined.includes("حقيبة ورشة القراءة"), "PPTX slides must contain Arabic title");
  assert.equal(slideTextCombined.includes(secretKey), false, "PPTX slides must contain ZERO trainer answer key");
});

// T3-P17: LAB-INV & LRC-INV + SCH-OPERATE + XLSX Ledger [TARGET_M7b]
runCatalogCase("T3-P17", async () => {
  const runTag = randomBytes(4).toString("hex");
  const labCode = `TUBE-P17-${runTag}`;
  const lrcCode = `BOOK-P17-${runTag}`;
  const labCookie = server.cookieForAccount("U-LAB");
  const lrcCookie = server.cookieForAccount("U-LRC");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const orgId = await getSchoolAId(labCookie);

  const [labOpenProbe, labIssue1Probe, labIssue2Probe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labCode, txType: "set_opening", quantity: 20, idempotencyKey: `t3p17-lab-open-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labCode, txType: "issue", quantity: 5, idempotencyKey: `t3p17-lab-issue-5-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.labInventory.recordTx,
        input: { organizationId: orgId, itemCode: labCode, txType: "issue", quantity: 5, idempotencyKey: `t3p17-lab-issue-5-${runTag}` },
      },
    ],
    labCookie,
    "T3-P17 labInventory",
  );
  assertNotDummyResponse(probeAsTrpcResult(labOpenProbe!), ["balance"], "T3-P17 lab open");
  assertNotDummyResponse(probeAsTrpcResult(labIssue1Probe!), ["balance"], "T3-P17 lab issue #1");
  const labIssue2Res = probeAsTrpcResult<{ balance: number }>(labIssue2Probe!);
  assertNotDummyResponse(labIssue2Res, ["balance"], "T3-P17 lab issue #2 (idempotent)");
  assert.equal(labIssue2Res.data.balance, 15, "Idempotent issue(5) repeated must yield balance 15 (not 10)");

  const [lrcOpenProbe, lrcBorrowProbe, lrcReturnProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
        input: { organizationId: orgId, itemCode: lrcCode, txType: "set_opening", quantity: 10, idempotencyKey: `t3p17-lrc-open-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
        input: { organizationId: orgId, itemCode: lrcCode, txType: "borrow", quantity: 2, idempotencyKey: `t3p17-lrc-borrow-2-${runTag}` },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.lrcInventory.recordTx,
        input: { organizationId: orgId, itemCode: lrcCode, txType: "return", quantity: 2, idempotencyKey: `t3p17-lrc-return-2-${runTag}` },
      },
    ],
    lrcCookie,
    "T3-P17 lrcInventory",
  );
  assertNotDummyResponse(probeAsTrpcResult(lrcOpenProbe!), ["balance"], "T3-P17 lrc open");
  assertNotDummyResponse(probeAsTrpcResult(lrcBorrowProbe!), ["balance"], "T3-P17 lrc borrow");
  const lrcReturnRes = probeAsTrpcResult<{ balance: number }>(lrcReturnProbe!);
  assertNotDummyResponse(lrcReturnRes, ["balance"], "T3-P17 lrc return");
  assert.equal(lrcReturnRes.data.balance, 10);

  const [xlsxProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.export.xlsx, input: { source: "inventory-ledger", organizationId: orgId } }],
    labCookie,
    "T3-P17 export.xlsx",
  );
  const xlsxRes = probeAsTrpcResult<{ base64: string }>(xlsxProbe!);
  assertNotDummyResponse(xlsxRes, ["base64"], "T3-P17 export.xlsx");
  const xlsxZip = await JSZip.loadAsync(Buffer.from(xlsxRes.data.base64, "base64"));
  const sheetXml = await xlsxZip.file("xl/worksheets/sheet1.xml")!.async("string");
  assert.ok(sheetXml.includes("15") && sheetXml.includes("10"), "XLSX inventory ledger must contain lab=15 and lrc=10");

  const [opsProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.getSummary, method: "GET", input: { organizationId: orgId } }],
    prinCookie,
    "T3-P17 operationalPlan.getSummary",
  );
  const opsRes = probeAsTrpcResult<Record<string, unknown>>(opsProbe!);
  assertNotDummyResponse(opsRes, ["uniqueProgramsCount"], "T3-P17 operationalPlan.getSummary");
  const opsStr = JSON.stringify(opsRes.data);
  assert.ok(opsStr.includes("15") && opsStr.includes("10"), "SCH-OPERATE summary must reflect lab=15 and lrc=10 balances");
});

// T3-P18: ADM-CORR + MTG-MINUTES + ORD-ASSIGN [TARGET_M7b]
runCatalogCase("T3-P18", async () => {
  const runTag = randomBytes(4).toString("hex");
  const regNumber = `IN-1448-050-${runTag}`;
  const admCookie = server.cookieForAccount("U-ADM");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const depScCookie = server.cookieForAccount("U-DEP-SC");
  const tchCookie = server.cookieForAccount("U-TCH1");
  const orgId = await getSchoolAId(admCookie);

  const [corrProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.adminCorr.register,
        input: {
          organizationId: orgId,
          registryNumber: regNumber,
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId,
        },
      },
    ],
    admCookie,
    "T3-P18 adminCorr.register",
  );
  assertNotDummyResponse(probeAsTrpcResult(corrProbe!), ["id"], "T3-P18 adminCorr.register");

  // Duplicate registryNumber must fail with 409
  const dupCorr = await trpcCall(
    server.baseUrl,
    TARGET_PROCS.domain.schoolModules.adminCorr.register,
    {
      organizationId: orgId,
      registryNumber: regNumber,
      assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId,
    },
    { cookie: admCookie },
  );
  assert.equal(dupCorr.ok, false);
  assert.equal(dupCorr.status, 409, `Duplicate registryNumber ${regNumber} must fail with 409`);

  const [mtgProbe, assignProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.meetingMinutes.create,
        input: {
          organizationId: orgId,
          title: `إحالة معاملة ${regNumber}`,
          invitedCount: 3,
          attendees: ["U-PRIN", "U-DEP-SC"],
          decisionCode: "DEC-CORR-050",
        },
      },
      {
        procPath: TARGET_PROCS.assignment.create,
        input: {
          organizationId: orgId,
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId,
          rolePackId: "deputy-school-affairs",
          decisionRef: "DEC-CORR-050",
          startsAt: "2026-09-01",
          endsAt: "2026-12-25",
        },
      },
    ],
    prinCookie,
    "T3-P18 meetingMinutes + assignment",
  );
  assertNotDummyResponse(probeAsTrpcResult(mtgProbe!), ["id"], "T3-P18 meetingMinutes.create");
  assertNotDummyResponse(probeAsTrpcResult(assignProbe!), ["id", "status"], "T3-P18 assignment.create");

  const [ackProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.adminCorr.acknowledge,
        input: { organizationId: orgId, registryNumber: regNumber },
      },
    ],
    depScCookie,
    "T3-P18 adminCorr.acknowledge",
  );
  const ackRes = probeAsTrpcResult<{ status: string }>(ackProbe!);
  assertNotDummyResponse(ackRes, ["status"], "T3-P18 adminCorr.acknowledge");
  assert.equal(ackRes.data.status, "acknowledged");

  const [unauthProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.adminCorr.get,
        method: "GET",
        input: { registryNumber: regNumber },
      },
    ],
    tchCookie,
    "T3-P18 adminCorr.get unauthorized",
  );
  assert.equal(unauthProbe!.status, 403, "Unrelated teacher must receive 403 on adminCorr.get");
});

// T3-P19: SAFE-LOG / THOUGHT-PLAN + SCH-OPERATE + TCH-EVID [TARGET_M7b]
runCatalogCase("T3-P19", async t => {
  const depScCookie = server.cookieForAccount("U-DEP-SC");
  const prinCookie = server.cookieForAccount("U-PRIN");
  const orgId = await getSchoolAId(depScCookie);

  await withAuthenticatedPage(
    "U-DEP-SC",
    async page => {
      await assertViewportRtl(page, `${server.baseUrl}/evidence`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
    },
    t.signal,
  );

  const [safeCreateProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.safetyLog.create,
        input: {
          organizationId: orgId,
          finding: "فحص مخرج الطوارئ الشرقي",
          assigneeUserId: SYNTHETIC_ACCOUNTS["U-DEP-SC"]!.userId,
        },
      },
    ],
    depScCookie,
    "T3-P19 safetyLog.create",
  );
  const safeRes = probeAsTrpcResult<{ id: number | string; status: string }>(safeCreateProbe!);
  assertNotDummyResponse(safeRes, ["id", "status"], "T3-P19 safetyLog.create");
  assert.equal(safeRes.data.status, "open");

  // Negative: closing safetyLog without proofAssetId must fail 400 or 409
  const [closeNoProofProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.safetyLog.close, input: { id: safeRes.data.id } }],
    depScCookie,
    "T3-P19 safetyLog.close without proof",
  );
  assert.ok(
    closeNoProofProbe!.status === 400 || closeNoProofProbe!.status === 409,
    `Closing safetyLog without proofAssetId must return 400/409, got ${closeNoProofProbe!.status}`,
  );

  // Positive: close with proofAssetId: 90 -> status === "closed"
  const [closeWithProofProbe, thoughtProbe] = await requireTargetProcedures(
    server.baseUrl,
    [
      {
        procPath: TARGET_PROCS.domain.schoolModules.safetyLog.close,
        input: { id: safeRes.data.id, proofAssetId: 90 },
      },
      {
        procPath: TARGET_PROCS.domain.schoolModules.thoughtPlan.create,
        input: { organizationId: orgId, title: "فعالية الوعي الفكري" },
      },
    ],
    depScCookie,
    "T3-P19 safetyLog.close + thoughtPlan.create",
  );
  const closeRes = probeAsTrpcResult<{ status: string }>(closeWithProofProbe!);
  assertNotDummyResponse(closeRes, ["status"], "T3-P19 safetyLog.close with proof");
  assert.equal(closeRes.data.status, "closed");
  assertNotDummyResponse(probeAsTrpcResult(thoughtProbe!), ["id"], "T3-P19 thoughtPlan.create");

  const [opsProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.schoolModules.operationalPlan.getSummary, method: "GET", input: { organizationId: orgId } }],
    prinCookie,
    "T3-P19 operationalPlan.getSummary",
  );
  assertNotDummyResponse(probeAsTrpcResult(opsProbe!), ["safetyReadiness"], "T3-P19 operationalPlan.getSummary safetyReadiness");
});

// T3-P20: SCOPE-ADJ + 87-Card Catalog Badges + O001 Sandbox Store [TARGET_M9]
runCatalogCase("T3-P20", async t => {
  const tchCookie = server.cookieForAccount("U-TCH1");

  const commerceStatus = await trpcCall<{ sandboxEnabled: boolean; livePaymentsAllowed?: boolean; mode: string }>(
    server.baseUrl,
    "domain.commerce.status",
    undefined,
    { method: "GET", cookie: tchCookie },
  );
  assert.equal(commerceStatus.ok, true);

  const livePurchase = await trpcCall(
    server.baseUrl,
    "domain.commerce.sandboxPurchase",
    { productId: 1, idempotencyKey: "t3p20-live-guard" },
    { cookie: tchCookie },
  );
  assert.equal(livePurchase.ok, false, "Direct un-sandboxed purchase must be rejected");

  if (!commerceStatus.data!.sandboxEnabled) {
    pendingTargetContract("M9 target contract pending: O001 Sandbox Store not yet active (sandboxEnabled !== true)", {
      commerceStatus: commerceStatus.data,
    });
  }
  assert.equal(commerceStatus.data!.sandboxEnabled, true);
  assert.equal(commerceStatus.data!.livePaymentsAllowed, false, "O001 must keep livePaymentsAllowed === false");

  const [scopeProbe] = await requireTargetProcedures(
    server.baseUrl,
    [{ procPath: TARGET_PROCS.domain.scopeGuards.status, method: "GET" }],
    tchCookie,
    "T3-P20 scopeGuards.status",
  );
  const scopeRes = probeAsTrpcResult<{ excluded: string[]; card12_6: string }>(scopeProbe!);
  assertNotDummyResponse(scopeRes, ["excluded", "card12_6"], "T3-P20 scopeGuards.status");
  for (const adj of ["ADJ-01", "ADJ-02", "ADJ-03", "ADJ-04", "ADJ-05", "ADJ-06", "ADJ-07"]) {
    assert.ok(scopeRes.data.excluded.includes(adj), `scopeGuards.status must exclude ${adj}`);
  }
  assert.equal(scopeRes.data.card12_6, "blocked");

  await withAuthenticatedPage(
    "U-TCH1",
    async page => {
      const catReport = await assertViewportRtl(page, `${server.baseUrl}/catalog`, STANDARD_RTL_VIEWPORTS.desktop, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
      assert.equal(catReport.overflowPx, 0);

      const catalogAudit = await page.evaluate(() => {
        const cards = document.querySelectorAll("[data-card-id], [data-catalog-card]");
        const card12_6 = document.querySelector('[data-card-id="12-6"], [data-catalog-card="12-6"]');
        const card12_6ActiveBtn = card12_6?.querySelector("button:not([disabled]), a[href]");
        return {
          cardCount: cards.length,
          hasCard12_6: Boolean(card12_6),
          card12_6HasActiveButton: Boolean(card12_6ActiveBtn),
        };
      });
      assert.ok(catalogAudit.cardCount >= 87, `Expected >= 87 rendered catalog cards, got ${catalogAudit.cardCount}`);
      assert.equal(catalogAudit.hasCard12_6, true, "Card 12-6 must appear with blocked status");
      assert.equal(catalogAudit.card12_6HasActiveButton, false, "Card 12-6 must not expose an active launch button");

      const storeReport = await assertViewportRtl(page, `${server.baseUrl}/store`, STANDARD_RTL_VIEWPORTS.mobileStandard, {
        waitUntil: "domcontentloaded",
        minInteractiveElements: 1,
        signal: t.signal,
      });
      assert.equal(storeReport.overflowPx, 0);

      const liveCheckoutEnabled = await page.evaluate(() => {
        const liveBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-live-checkout], button[data-payment-mode="live"]'));
        return liveBtns.some(btn => !btn.disabled);
      });
      assert.equal(liveCheckoutEnabled, false, "Live card checkout must be disabled under O001");
    },
    t.signal,
  );
});

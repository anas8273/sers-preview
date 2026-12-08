import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import express from "express";
import puppeteer, { type Browser, type Page } from "puppeteer";
import superjson from "superjson";
import {
  computeSelfEvaluationSummary,
  normalizeSelfEvaluationDraft,
  SELF_EVALUATION_DOMAINS,
  SELF_EVALUATION_FRAMEWORK_ID,
  SELF_EVALUATION_FRAMEWORK_META,
  SELF_EVALUATION_INDICATORS,
  SELF_EVALUATION_LEVELS,
  SELF_EVALUATION_STANDARDS,
  type SelfEvaluationFrozenSnapshot,
} from "../../shared/self-evaluation";
import {
  REPORT_SCHEMA_VERSION,
  REPORT_TEMPLATE_DEFINITIONS,
} from "../../shared/report-projection";
import { renderReportWorkVersionHtml } from "../../server/work-version-report-renderer";

const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });
const trpcError = (path: string, code: "BAD_REQUEST" | "FORBIDDEN", message: string) => ({
  error: superjson.serialize({
    message,
    code: code === "BAD_REQUEST" ? -32600 : -32003,
    data: {
      code,
      httpStatus: code === "BAD_REQUEST" ? 400 : 403,
      path,
    },
  }),
});

async function clickButtonByText(page: Page, labelSubstring: string) {
  await page.waitForFunction(
    (needle: string) =>
      Array.from(document.querySelectorAll("button")).some(
        b => !b.disabled && (b.textContent ?? "").includes(needle),
      ),
    {},
    labelSubstring,
  );
  await page.evaluate((needle: string) => {
    const btn = Array.from(document.querySelectorAll("button")).find(
      b => !b.disabled && (b.textContent ?? "").includes(needle),
    );
    if (!btn) throw new Error(`Button not found or disabled: ${needle}`);
    btn.click();
  }, labelSubstring);
}

async function setInputValue(page: Page, selector: string, value: string) {
  await page.waitForSelector(selector);
  await page.evaluate(
    (sel: string, nextVal: string) => {
      const el = document.querySelector(sel) as
        | HTMLInputElement
        | HTMLTextAreaElement
        | null;
      if (!el) throw new Error(`Missing element: ${sel}`);
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter?.call(el, nextVal);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    },
    selector,
    value,
  );
}

test(
  "M5b browser journeys A & B (assignments, share grants, dedup, verification, SE closure & frozen export)",
  { timeout: 120_000 },
  async t => {
    const app = express();
    app.use(express.json({ limit: "4mb" }));

    const programTemplate = REPORT_TEMPLATE_DEFINITIONS["program-report"];
    let reportSaveCalls = 0;
    let reportCreateVersionCalls = 0;
    const linkToWorkCalls: Array<{ workItemId: number; assetId: number; role: string }> = [];
    let personalWorkAssets: Array<{
      id: number;
      title: string;
      kind: string;
      mimeType: string | null;
      role: string;
      rawRole: string;
      caption: string | null;
      observedAt: null;
      scanStatus: string;
      verificationStatus: string;
      verifiedByUserId: number | null;
      verifiedByName: string | null;
      verifiedAt: null;
      verificationNote: null;
      viaShareGrant: boolean;
    }> = [];
    let createdAssetRefCalls = 0;
    let portfolioDraftState = {
      schemaVersion: 1,
      revision: 1,
      introduction: "",
      entries: [] as Array<{
        id: string;
        sectionTitle: string;
        kind: "work" | "asset";
        refId: number;
        note?: string;
      }>,
    };

    let seDraft = normalizeSelfEvaluationDraft({
      revision: 1,
      schoolCategory: "government",
      executiveSummary: "",
      assessments: {
        "1-1-1-1": {
          indicatorKey: "1-1-1-1",
          level: 2,
          rationale: "فجوة أولية تحتاج إلى إجراء تحسين وقياس بعدي",
          evidenceAssetIds: [501],
        },
      },
      improvementActions: [],
    });
    let linkedReportCreated = false;
    let blockedClosureRejected = false;
    let approvedClosureCalled = false;
    let frozenVersionCalled = false;
    let frozenSnapshotHtml = "";

    app.all("/api/trpc/:paths", (req, res) => {
      const paths = req.params.paths.split(",");
      const batched = req.query.batch === "1";
      const rawInputs =
        req.method === "POST"
          ? req.body
          : JSON.parse(String(req.query.input ?? "null"));

      const results = paths.map((path, index) => {
        const input =
          batched && rawInputs && typeof rawInputs === "object"
            ? rawInputs[String(index)]
            : rawInputs;
        const parsed =
          input?.json !== undefined ? superjson.deserialize<any>(input) : input;

        if (path === "auth.me") {
          return ok({
            id: 1,
            openId: "m5b-browser-user",
            name: "قائد المدرسة",
            email: "principal@school.sa",
            role: "admin",
          });
        }
        if (path === "auth.browserStorageKey") {
          return ok({ key: "a".repeat(64), scope: "b".repeat(64) });
        }
        if (path === "domain.organization.listMine") {
          return ok([
            { id: 10, name: "مدرسة التميز", status: "active", role: "owner" },
          ]);
        }
        if (path === "account.academicYears") {
          return ok([]);
        }
        if (path === "domain.asset.list") {
          return ok([
            {
              id: 501,
              title: "شاهد تنفيذ الإجراء",
              kind: "text",
              ownerType: "organization",
              ownerOrganizationId: 10,
              verificationStatus: "pending_review",
              scanStatus: "not_applicable",
            },
            {
              id: 502,
              title: "شاهد القياس البعدي",
              kind: "text",
              ownerType: "organization",
              ownerOrganizationId: 10,
              verificationStatus: "verified",
              scanStatus: "not_applicable",
            },
          ]);
        }
        if (path === "shareGrant.listReusableForPersonal") {
          return ok([
            {
              grantId: 91,
              assetId: 601,
              title: "شاهد مبادرة مدرسية مأذون",
              sanitizedSummary: "مبادرة تطوير تعليمية خالية من بيانات الطلاب",
              kind: "file",
              mimeType: "application/pdf",
              scanStatus: "clean",
              organizationId: 10,
              organizationName: "مدرسة التميز",
              approvedByUserId: 1,
              approvedByName: "قائد المدرسة",
              approvedAt: new Date(),
              expiresAt: null,
              piiStripped: true,
              viaShareGrant: true,
            },
          ]);
        }
        if (path === "assignment.listMine") {
          return ok([
            {
              id: 71,
              organizationId: 10,
              assigneeUserId: 1,
              rolePackId: "teacher-general",
              rolePackTitleAr: "معلم / معلمة",
              title: "تكليف رياضيات — فصل 1",
              status: "revoked",
              effectiveStatus: "revoked",
              writable: false,
              startsAt: "2026-09-01T00:00:00Z",
              endsAt: "2027-01-30T00:00:00Z",
            },
          ]);
        }
        if (path === "domain.work.list") {
          return ok([
            {
              id: 200,
              title: "تقرير تكليف مسحوب",
              type: "report",
              ownerType: "organization",
              ownerOrganizationId: 10,
              assignmentId: 71,
              status: "draft",
              currentVersionNumber: 1,
              viewerCanWrite: false,
            },
            {
              id: 201,
              title: "ملف شواهد المعلم الشخصي",
              type: "report",
              ownerType: "personal",
              ownerOrganizationId: null,
              assignmentId: null,
              status: "draft",
              currentVersionNumber: 0,
              viewerCanWrite: true,
            },
            {
              id: 202,
              title: "ملف الإنجاز السحابي",
              type: "portfolio",
              ownerType: "personal",
              ownerOrganizationId: null,
              assignmentId: null,
              status: "draft",
              currentVersionNumber: 0,
              viewerCanWrite: true,
            },
          ]);
        }
        if (path === "domain.work.get") {
          const workId = Number(parsed?.id ?? 200);
          if (workId === 201) {
            return ok({
              id: 201,
              title: "ملف شواهد المعلم الشخصي",
              type: "report",
              ownerType: "personal",
              ownerUserId: 1,
              ownerOrganizationId: null,
              assignmentId: null,
              status: "draft",
              currentVersionNumber: 0,
              academicYearId: null,
              academicTermId: null,
              academicContext: null,
              viewerIsCreator: true,
              viewerCanWrite: true,
              linkedStandardsCount: 0,
              assignment: null,
              assets: personalWorkAssets,
            });
          }
          if (workId === 202) {
            return ok({
              id: 202,
              title: "ملف الإنجاز السحابي",
              type: "portfolio",
              ownerType: "personal",
              ownerUserId: 1,
              ownerOrganizationId: null,
              assignmentId: null,
              status: "draft",
              currentVersionNumber: 0,
              academicYearId: null,
              academicTermId: null,
              academicContext: null,
              viewerIsCreator: true,
              viewerCanWrite: true,
              linkedStandardsCount: 0,
              assignment: null,
              assets: [],
            });
          }
          return ok({
            id: 200,
            title: "تقرير تكليف مسحوب",
            type: "report",
            ownerType: "organization",
            ownerUserId: null,
            ownerOrganizationId: 10,
            assignmentId: 71,
            status: "draft",
            currentVersionNumber: 1,
            academicYearId: null,
            academicTermId: null,
            academicContext: null,
            viewerIsCreator: true,
            viewerCanWrite: false,
            linkedStandardsCount: 0,
            assignment: {
              id: 71,
              rolePackId: "teacher-general",
              rolePackTitleAr: "معلم / معلمة",
              title: "تكليف رياضيات — فصل 1",
              decisionRef: "ق-1447-12",
              assigneeUserId: 1,
              startsAt: new Date("2026-09-01T00:00:00Z"),
              endsAt: new Date("2027-01-30T00:00:00Z"),
              status: "revoked",
              effectiveStatus: "revoked",
              writable: false,
            },
            assets: [
              {
                id: 501,
                title: "شاهد تنفيذ الإجراء",
                kind: "text",
                mimeType: null,
                role: "execution_proof",
                rawRole: "execution_proof",
                caption: null,
                observedAt: null,
                scanStatus: "not_applicable",
                verificationStatus: "pending_review",
                verifiedByUserId: null,
                verifiedByName: null,
                verifiedAt: null,
                verificationNote: null,
              },
            ],
          });
        }
        if (path === "domain.asset.linkToWork") {
          linkToWorkCalls.push({
            workItemId: parsed.workItemId,
            assetId: parsed.assetId,
            role: parsed.role,
          });
          if (parsed.workItemId === 201 && parsed.assetId === 601) {
            personalWorkAssets = [
              {
                id: 601,
                title: "شاهد مبادرة مدرسية مأذون",
                kind: "file",
                mimeType: "application/pdf",
                role: parsed.role,
                rawRole: parsed.role,
                caption: null,
                observedAt: null,
                scanStatus: "clean",
                verificationStatus: "pending_review",
                verifiedByUserId: null,
                verifiedByName: null,
                verifiedAt: null,
                verificationNote: null,
                viaShareGrant: true,
              },
            ];
          }
          return ok({
            success: true,
            workItemId: parsed.workItemId,
            assetId: parsed.assetId,
            role: parsed.role,
            viaShareGrant: true,
          });
        }
        if (path === "domain.asset.createReference") {
          createdAssetRefCalls++;
          const newId = 700 + createdAssetRefCalls;
          return ok({
            id: newId,
            title: parsed.title,
            kind: parsed.kind,
            externalUrl: parsed.externalUrl ?? null,
            ownerType: parsed.ownerType ?? "personal",
          });
        }
        if (path === "domain.portfolioDraft.get") {
          return ok({
            draft: portfolioDraftState,
            resolvedEntries: [],
          });
        }
        if (path === "domain.portfolioDraft.save") {
          portfolioDraftState = {
            ...portfolioDraftState,
            revision: portfolioDraftState.revision + 1,
            introduction: parsed.introduction,
            entries: parsed.entries,
          };
          return ok({
            draft: portfolioDraftState,
            readiness: { status: "ready", score: 100, missing: [] },
          });
        }
        if (path === "reviewSupport.versions") {
          if (Number(parsed?.workItemId) === 200) {
            return ok([
              {
                id: 300,
                versionNumber: 1,
                reason: "نسخة تاريخية قبل السحب",
                createdAt: new Date("2026-10-01T00:00:00Z"),
                reportRevision: 1,
              },
            ]);
          }
          return ok([]);
        }
        if (
          path === "domain.review.list" ||
          path === "domain.output.listForWork" ||
          path === "reviewSupport.reviewers" ||
          path === "domain.reportDraft.templateHistory" ||
          path === "portfolio.list" ||
          path === "templates.list" ||
          path === "userThemes.list"
        ) {
          return ok([]);
        }
        if (path === "evidenceUpload.capabilities") {
          return ok({ enabled: false, maxBytes: 0 });
        }
        if (path === "domain.reportDraft.get") {
          return ok({
            work: {
              id: Number(parsed?.workItemId ?? 200),
              title:
                Number(parsed?.workItemId) === 401
                  ? "تقرير تنفيذ إجراء التحسين"
                  : "تقرير تكليف مسحوب",
              type: "report",
            },
            draft: {
              schemaVersion: REPORT_SCHEMA_VERSION,
              revision: 1,
              templateId: "program-report",
              templateVersionId: `${programTemplate.id}@${programTemplate.version}`,
              themeId: "formal",
              fontFamily: "Cairo",
              fields: { summary: "ملخص محفوظ من نسخة سابقة" },
              fieldDefinitions: programTemplate.fields,
              evidenceAssetIds: [],
              updatedAt: new Date().toISOString(),
            },
          });
        }
        if (path === "domain.reportDraft.save") {
          reportSaveCalls++;
          return trpcError(path, "FORBIDDEN", "التكليف مسحوب");
        }
        if (path === "domain.reportDraft.createVersion") {
          reportCreateVersionCalls++;
          return trpcError(path, "FORBIDDEN", "التكليف مسحوب");
        }
        if (path === "domain.selfEvaluation.framework") {
          return ok({
            frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
            meta: SELF_EVALUATION_FRAMEWORK_META,
            domains: SELF_EVALUATION_DOMAINS,
            standards: SELF_EVALUATION_STANDARDS,
            indicators: SELF_EVALUATION_INDICATORS,
            levels: SELF_EVALUATION_LEVELS,
          });
        }
        if (path === "domain.selfEvaluation.listCycles") {
          return ok([
            {
              id: 400,
              title: "دورة التقويم الذاتي ١٤٤٧",
              ownerType: "organization",
              ownerOrganizationId: 10,
              organizationName: "مدرسة التميز",
              status: "draft",
              summary: computeSelfEvaluationSummary(seDraft),
              updatedAt: new Date(),
            },
          ]);
        }
        if (path === "domain.selfEvaluation.getCycle") {
          return ok({
            work: {
              id: 400,
              title: "دورة التقويم الذاتي ١٤٤٧",
              ownerType: "organization",
              ownerOrganizationId: 10,
              status: "draft",
            },
            draft: seDraft,
            summary: computeSelfEvaluationSummary(seDraft),
            canEdit: true,
            canManageCommittee: true,
            editableDomain: "all",
            schoolMembers: [{ userId: 2, name: "أ. المعلم الأول", role: "member" }],
            schoolAssignments: [
              {
                id: 72,
                title: "تكليف منسق التحسين المدرسي",
                rolePackId: "teacher-general",
                assigneeUserId: 2,
                assigneeName: "أ. المعلم الأول",
                status: "active",
              },
            ],
            linkedWorks: linkedReportCreated
              ? [{ id: 401, title: "تقرير تحسين (1-1-1-1)", status: "draft" }]
              : [],
          });
        }
        if (path === "domain.selfEvaluation.saveCycle") {
          seDraft = normalizeSelfEvaluationDraft(
            { ...parsed, revision: seDraft.revision + 1 },
            { strictValidation: true },
          );
          return ok({
            draft: seDraft,
            summary: computeSelfEvaluationSummary(seDraft),
          });
        }
        if (path === "domain.selfEvaluation.createActionReport") {
          linkedReportCreated = true;
          seDraft = normalizeSelfEvaluationDraft({
            ...seDraft,
            revision: seDraft.revision + 1,
            improvementActions: seDraft.improvementActions.map(a =>
              a.id === parsed.actionId ? { ...a, linkedWorkItemId: 401 } : a,
            ),
          });
          return ok({
            reportWorkItemId: 401,
            draft: seDraft,
            summary: computeSelfEvaluationSummary(seDraft),
          });
        }
        if (path === "domain.selfEvaluation.approveActionClosure") {
          const target = seDraft.improvementActions.find(
            a => a.id === parsed.actionId,
          );
          if (
            !target ||
            target.postMeasure === null ||
            target.postMeasure === undefined ||
            !target.executionProofAssetId ||
            !target.postMeasureEvidenceAssetId
          ) {
            blockedClosureRejected = true;
            return trpcError(
              path,
              "BAD_REQUEST",
              "يلزم إدخال نتيجة القياس البعدي ودليلي التنفيذ والقياس البعدي قبل اعتماد إغلاق الإجراء",
            );
          }
          approvedClosureCalled = true;
          seDraft = normalizeSelfEvaluationDraft({
            ...seDraft,
            revision: seDraft.revision + 1,
            improvementActions: seDraft.improvementActions.map(a =>
              a.id === parsed.actionId
                ? {
                    ...a,
                    status: "closed",
                    closureApproval: {
                      approvedByUserId: 99,
                      approvedByName: "المراجع المعتمد",
                      approvedAt: new Date().toISOString(),
                      note: "تم اعتماد الأثر",
                    },
                  }
                : a,
            ),
          });
          return ok({
            draft: seDraft,
            summary: computeSelfEvaluationSummary(seDraft),
          });
        }
        if (path === "domain.selfEvaluation.freezeVersion") {
          frozenVersionCalled = true;
          const snapshot: SelfEvaluationFrozenSnapshot = {
            schemaVersion: 2,
            kind: "self_evaluation",
            frameworkMeta: SELF_EVALUATION_FRAMEWORK_META,
            work: {
              id: 400,
              title: "دورة التقويم الذاتي ١٤٤٧",
              ownerType: "organization",
              ownerUserId: null,
              ownerOrganizationId: 10,
            },
            academicContext: null,
            cycle: {
              schoolCategory: seDraft.schoolCategory,
              executiveSummary: seDraft.executiveSummary,
              committeeMembers: seDraft.committeeMembers,
              assessments: seDraft.assessments,
              improvementActions: seDraft.improvementActions,
              summary: computeSelfEvaluationSummary(seDraft),
            },
            evidenceAssets: [
              { id: 501, title: "شاهد تنفيذ الإجراء", kind: "text" },
              { id: 502, title: "شاهد القياس البعدي", kind: "text" },
            ],
            capturedAt: new Date().toISOString(),
          };
          frozenSnapshotHtml = renderReportWorkVersionHtml(snapshot, 1);
          return ok({
            id: 901,
            versionNumber: 1,
            cycleRevision: seDraft.revision,
          });
        }
        if (path === "domain.output.generatePrivatePdf") {
          return ok({
            type: "pdf",
            outputId: 801,
            workVersionId: 901,
            versionNumber: 1,
            filename: "se-cycle-v1.pdf",
            downloadUrl: "https://example.invalid/se-cycle-v1.pdf",
            reused: false,
          });
        }
        return ok(null);
      });
      res.json(batched ? results : results[0]);
    });

    app.use(express.static(resolve("dist/public")));
    app.use((_req, res) => res.sendFile(resolve("dist/public/index.html")));

    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(r => server.once("listening", r));
    const address = server.address();
    assert(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;

    const tempProfileDir = mkdtempSync(join(tmpdir(), "sers-m5b-chrome-"));
    let browser: Browser | undefined;
    try {
      browser = await puppeteer.launch({
        headless: true,
        userDataDir: tempProfileDir,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
      });
      const page = await browser.newPage();
      page.setDefaultTimeout(20_000);
      await page.setRequestInterception(true);
      page.on("request", req => {
        const url = req.url();
        if (url.startsWith(base) || url.startsWith("data:") || url.startsWith("blob:")) {
          void req.continue();
        } else {
          void req.abort();
        }
      });

      await t.test(
        "Journey A1: revoked WorkAssignment disables editing/save/freeze in WorkReportEditor while keeping historical version readable",
        async () => {
          await page.setViewport({ width: 360, height: 780 });
          await page.goto(`${base}/work/200/report`);
          await page.waitForFunction(() =>
            document.body.innerText.includes("التكليف المدرسي المرتبط بهذا العمل"),
          );
          await page.waitForFunction(() =>
            document.body.innerText.includes("نسخة 1 — نسخة تاريخية قبل السحب"),
          );

          const controlsDisabled = await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll("button"));
            const saveBtn = buttons.find(b => b.textContent?.includes("حفظ الآن"));
            const freezeBtn = buttons.find(b =>
              b.textContent?.includes("إنشاء نسخة ثابتة"),
            );
            const inputs = Array.from(
              document.querySelectorAll("textarea, input[name='schoolName']"),
            ) as Array<HTMLInputElement | HTMLTextAreaElement>;
            return {
              saveDisabled: Boolean(saveBtn?.disabled),
              freezeDisabled: Boolean(freezeBtn?.disabled),
              inputsDisabled: inputs.length > 0 && inputs.every(el => el.disabled),
            };
          });
          assert.equal(controlsDisabled.saveDisabled, true);
          assert.equal(controlsDisabled.freezeDisabled, true);
          assert.equal(controlsDisabled.inputsDisabled, true);
          assert.equal(reportSaveCalls, 0);
          assert.equal(reportCreateVersionCalls, 0);
        },
      );

      await t.test(
        "Journey A2: authorized ShareGrant reuse links school asset into personal work without fake verified badge",
        async () => {
          await page.setViewport({ width: 1280, height: 900 });
          await page.goto(`${base}/work/201`);
          await page.waitForFunction(() =>
            document.body.innerText.includes("ملف شواهد المعلم الشخصي"),
          );
          await page.waitForFunction(() =>
            Array.from(
              document.querySelectorAll("select[aria-label='اختر شاهدًا من المكتبة'] option"),
            ).some(o => o.textContent?.includes("شاهد مبادرة مدرسية مأذون")),
          );
          await page.select("select[aria-label='اختر شاهدًا من المكتبة']", "601");
          await page.select("select[aria-label='دور الشاهد']", "execution_proof");
          await clickButtonByText(page, "ربط الشاهد");

          await page.waitForFunction(() =>
            document.body.innerText.includes("منقول بإذن المدرسة · منزوع بيانات الطلاب"),
          );
          await page.waitForFunction(() =>
            document.body.innerText.includes("بانتظار التحقق البشري"),
          );
          const hasFakeVerified = await page.evaluate(() =>
            document.body.innerText.includes("شاهد أصلي موثّق"),
          );
          assert.equal(hasFakeVerified, false);
          assert.equal(linkToWorkCalls.length, 1);
          assert.equal(linkToWorkCalls[0]?.assetId, 601);
        },
      );

      await t.test(
        "Journey A3: PortfolioBuilder deduplicates identical evidence URLs on first cloud import pass",
        async () => {
          await page.setViewport({ width: 1280, height: 900 });
          await page.goto(`${base}/portfolio`, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() =>
            document.body.innerText.includes("ملف الإنجاز المهني"),
          );
          await clickButtonByText(page, "الشواهد والمرفقات");
          await clickButtonByText(page, "إضافة رابط");
          await clickButtonByText(page, "إضافة رابط");

          await page.waitForFunction(
            () =>
              document.querySelectorAll("input[placeholder='عنوان الشاهد']")
                .length === 2,
          );
          await page.evaluate(() => {
            const titles = Array.from(
              document.querySelectorAll("input[placeholder='عنوان الشاهد']"),
            ) as HTMLInputElement[];
            const urls = Array.from(
              document.querySelectorAll("input[placeholder='رابط الشاهد أو الملف']"),
            ) as HTMLInputElement[];
            const setter = Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value",
            )?.set;
            const pairs: Array<[HTMLInputElement, string]> = [
              [titles[0]!, "شاهد أول"],
              [urls[0]!, "https://example.com/shared-evidence.pdf"],
              [titles[1]!, "شاهد مكرر بنفس الرابط"],
              [urls[1]!, "https://example.com/shared-evidence.pdf"],
            ];
            for (const [el, val] of pairs) {
              setter?.call(el, val);
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
            }
          });

          await clickButtonByText(page, "المزامنة والنسخ السحابي");
          await page.waitForSelector("select[aria-label='اختر ملف إنجاز سحابي']");
          await page.select("select[aria-label='اختر ملف إنجاز سحابي']", "202");
          await clickButtonByText(page, "استيراد المسودة المحلية إلى الملف السحابي");
          await page.waitForFunction(() =>
            document.body.innerText.includes("تمت مزامنة"),
          );
          assert.equal(createdAssetRefCalls, 1);
        },
      );

      await t.test(
        "Journey B: SelfEvaluationPage interactive action -> report keeps planned -> blocked close -> post-measure closure -> freeze & SE-CYCLE export",
        async () => {
          await page.setViewport({ width: 1280, height: 900 });
          await page.goto(`${base}/self-evaluation`, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() =>
            document.body.innerText.includes("دورة التقويم الذاتي ١٤٤٧"),
          );

          // 1. Add improvement action under indicator 1-1-1-1
          await clickButtonByText(page, "+ إضافة إجراء لخطة التحسين");
          await page.waitForSelector(
            "input[placeholder='البرنامج أو المبادرة أو الإجراء التطبيقي...']",
          );
          await setInputValue(
            page,
            "input[placeholder='البرنامج أو المبادرة أو الإجراء التطبيقي...']",
            "ورشة القراءة التفاعلية",
          );
          await setInputValue(
            page,
            "input[placeholder='مثال: وكيل الشؤون التعليمية / لجنة التميز']",
            "أ. المعلم الأول",
          );
          await setInputValue(
            page,
            "input[placeholder='مثال: ٪ أو درجة']",
            "٪",
          );

          // Select ownerUserId=2, assignmentId=72, dueDate, baseline=60, target=85
          await page.evaluate(() => {
            const inputSetter = Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value",
            )?.set;
            const selectSetter = Object.getOwnPropertyDescriptor(
              HTMLSelectElement.prototype,
              "value",
            )?.set;
            const selects = Array.from(document.querySelectorAll("select"));
            const ownerSel = selects.find(s =>
              s.closest("label")?.textContent?.includes("حساب المسؤول"),
            );
            if (ownerSel) {
              selectSetter?.call(ownerSel, "2");
              ownerSel.dispatchEvent(new Event("change", { bubbles: true }));
            }
            const assignSel = document.querySelector(
              "select[aria-label='التكليف المدرسي المرتبط بالإجراء']",
            ) as HTMLSelectElement | null;
            if (assignSel) {
              selectSetter?.call(assignSel, "72");
              assignSel.dispatchEvent(new Event("change", { bubbles: true }));
            }

            const inputs = Array.from(document.querySelectorAll("input"));
            const dueInput = inputs.find(
              i => i.type === "date" && i.closest("label")?.textContent?.includes("تاريخ الاستحقاق"),
            );
            if (dueInput) {
              inputSetter?.call(dueInput, "2026-06-15");
              dueInput.dispatchEvent(new Event("input", { bubbles: true }));
              dueInput.dispatchEvent(new Event("change", { bubbles: true }));
            }
            const baselineInput = inputs.find(i =>
              i.closest("label")?.textContent?.includes("القياس القبلي"),
            );
            if (baselineInput) {
              inputSetter?.call(baselineInput, "60");
              baselineInput.dispatchEvent(new Event("input", { bubbles: true }));
              baselineInput.dispatchEvent(new Event("change", { bubbles: true }));
            }
            const targetInput = inputs.find(i =>
              i.closest("label")?.textContent?.includes("المستهدف"),
            );
            if (targetInput) {
              inputSetter?.call(targetInput, "85");
              targetInput.dispatchEvent(new Event("input", { bubbles: true }));
              targetInput.dispatchEvent(new Event("change", { bubbles: true }));
            }
          });

          // Save cycle
          await clickButtonByText(page, "حفظ التقييم وخطة التحسين");
          await page.waitForFunction(() =>
            document.body.innerText.includes("تم حفظ تقييم المؤشرات وخطة التحسين بنجاح"),
          );

          // 2. Create linked implementation report -> navigates to /work/401/report & keeps status "planned"
          await clickButtonByText(page, "إنشاء تقرير تنفيذ مرتبط في أعمالي");
          await page.waitForFunction(() =>
            window.location.pathname.includes("/work/401/report"),
          );
          assert.equal(linkedReportCreated, true);
          assert.equal(seDraft.improvementActions[0]?.status, "planned");

          // 3. Return to /self-evaluation & attempt premature closure -> must be rejected
          await page.goto(`${base}/self-evaluation`, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() =>
            document.body.innerText.includes("فتح تقرير التنفيذ المرتبط"),
          );
          await clickButtonByText(page, "اعتماد إغلاق الإجراء");
          await page.waitForFunction(() =>
            document.body.innerText.includes("يلزم إدخال نتيجة القياس البعدي"),
          );
          assert.equal(blockedClosureRejected, true);
          assert.equal(approvedClosureCalled, false);

          // 4. Fill postMeasure + execution proof + postMeasure evidence, save, then approve closure
          await page.evaluate(() => {
            const inputSetter = Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              "value",
            )?.set;
            const selectSetter = Object.getOwnPropertyDescriptor(
              HTMLSelectElement.prototype,
              "value",
            )?.set;
            const inputs = Array.from(document.querySelectorAll("input"));
            const postInput = inputs.find(i =>
              i.closest("label")?.textContent?.includes("القياس البعدي"),
            );
            if (postInput) {
              inputSetter?.call(postInput, "88");
              postInput.dispatchEvent(new Event("input", { bubbles: true }));
              postInput.dispatchEvent(new Event("change", { bubbles: true }));
            }
            const selects = Array.from(document.querySelectorAll("select"));
            const statusSel = selects.find(s =>
              s.closest("label")?.textContent?.includes("الحالة"),
            );
            if (statusSel) {
              selectSetter?.call(statusSel, "executed_pending_measure");
              statusSel.dispatchEvent(new Event("change", { bubbles: true }));
            }
            const execAssetSel = selects.find(s =>
              s.options[0]?.textContent?.includes("اختر شاهد التنفيذ"),
            );
            if (execAssetSel) {
              selectSetter?.call(execAssetSel, "501");
              execAssetSel.dispatchEvent(new Event("change", { bubbles: true }));
            }
            const postAssetSel = selects.find(s =>
              s.options[0]?.textContent?.includes("اختر شاهد القياس البعدي"),
            );
            if (postAssetSel) {
              selectSetter?.call(postAssetSel, "502");
              postAssetSel.dispatchEvent(new Event("change", { bubbles: true }));
            }
          });

          await clickButtonByText(page, "حفظ التقييم وخطة التحسين");
          await page.waitForFunction(() =>
            document.body.innerText.includes("تم حفظ تقييم المؤشرات وخطة التحسين بنجاح"),
          );

          await clickButtonByText(page, "اعتماد إغلاق الإجراء");
          await page.waitForFunction(() =>
            document.body.innerText.includes("مغلق ومعتمد (المراجع المعتمد)"),
          );
          assert.equal(approvedClosureCalled, true);

          // 5. Freeze and export SE-CYCLE PDF (1/48, reference_unverified)
          await clickButtonByText(page, "تجميد وتصدير PDF");
          await page.waitForFunction(() =>
            document.body.innerText.includes("تم تجميد النسخة 1 وتجهيز ملف PDF الرسمي"),
          );
          assert.equal(frozenVersionCalled, true);
          assert(frozenSnapshotHtml.includes("1 / 48"));
          assert(frozenSnapshotHtml.includes("reference_unverified"));
        },
      );
    } finally {
      await Promise.race([
        browser?.close().catch(() => undefined),
        new Promise<void>(r => setTimeout(r, 3000)),
      ]);
      try {
        browser?.process()?.kill("SIGKILL");
      } catch {
        // ignore if already exited
      }
      server.closeAllConnections();
      await Promise.race([
        new Promise<void>(r => server.close(() => r)),
        new Promise<void>(r => setTimeout(r, 1000)),
      ]);
      await new Promise<void>(r => setTimeout(r, 250));
      try {
        rmSync(tempProfileDir, { recursive: true, force: true });
      } catch {
        // Ignore transient Windows file lock if Chrome child is still exiting
      }
    }
  },
);

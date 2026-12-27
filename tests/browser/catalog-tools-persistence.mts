import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import express from "express";
import puppeteer, { type Page } from "puppeteer";
import superjson from "superjson";
import { applyTemplateSwitch, normalizeReportDraft, REPORT_SCHEMA_VERSION, REPORT_TEMPLATE_DEFINITIONS } from "../../shared/report-projection";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../../shared/saudi-standards-packs";
import { TEACHER_PERFORMANCE_MODEL } from "../../shared/teacher-performance-model";
import { wrapWithFonts } from "../../server/pdf-renderer";
import { renderReportWorkVersionHtml } from "../../server/work-version-report-renderer";
import { createGoldenWorkVersionSnapshot } from "../fixtures/work-version-golden";
import { decryptedRecords } from "./private-storage-helpers.mts";

const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });

test("M5a browser persistence: 4-1/6-1/8-1/13-1 reload, InstantReportLab 7-field forwarding, 1-1/2-1 Core sync, and 0 external font requests", { timeout: 120_000 }, async t => {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  const customTemplate = REPORT_TEMPLATE_DEFINITIONS.custom;
  let nextWorkId = 500;
  let nextAssetId = 900;
  const works = new Map<number, any>();
  const reportDrafts = new Map<number, any>();
  const portfolioDrafts = new Map<number, { introduction: string; entries: any[]; revision: number }>();
  const assets = new Map<number, any>();
  const linkedStandardIds = new Set<number>();
  let lastInstantDraftSave: any = null;
  let lastInstantSwitch: any = null;

  const teacherPerfSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
    s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
  );

  app.all("/api/trpc/:paths", async (req, res) => {
    const paths = req.params.paths.split(",");
    const batched = req.query.batch === "1";
    const rawInputs = req.method === "POST" ? req.body : JSON.parse(String(req.query.input ?? "null"));

    const responses = await Promise.all(
      paths.map(async (path, index) => {
        const serializedInput = batched ? rawInputs?.[index] : rawInputs;
        const input: any = serializedInput ? superjson.deserialize(serializedInput) : undefined;

        switch (path) {
          case "auth.me":
            return ok({ id: 1, name: "أ. نورة المعلمة", email: "noura@school.edu.sa", role: "user" });
          case "auth.browserStorageKey":
            return ok({ key: "e".repeat(64), scope: "f".repeat(64) });
          case "account.academicYears":
            return ok([]);
          case "domain.organization.listMine":
            return ok([]);
          case "domain.work.list":
            return ok(Array.from(works.values()));
          case "domain.work.create": {
            const id = ++nextWorkId;
            const work = {
              id,
              title: input.title,
              type: input.type,
              ownerType: input.ownerType ?? "personal",
              ownerUserId: 1,
              ownerOrganizationId: null,
              status: "draft",
              currentVersionNumber: 0,
              academicYearId: null,
              academicTermId: null,
              academicContext: null,
              metadata: null,
              viewerIsCreator: true,
              viewerCanWrite: true,
              assets: [],
            };
            works.set(id, work);
            return ok(work);
          }
          case "domain.work.get": {
            const w = works.get(input.id);
            return ok(w ?? null);
          }
          case "domain.reportDraft.get": {
            const work = works.get(input.workItemId);
            const draft = reportDrafts.get(input.workItemId) ?? {
              schemaVersion: REPORT_SCHEMA_VERSION,
              revision: 0,
              templateId: "custom",
              templateVersionId: `${customTemplate.id}@${customTemplate.version}`,
              themeId: "formal",
              fontFamily: "Cairo",
              fields: {},
              fieldDefinitions: customTemplate.fields,
              evidenceAssetIds: [],
              updatedAt: new Date().toISOString(),
            };
            return ok({ work, draft, blockId: work ? 1 : null });
          }
          case "domain.reportDraft.save": {
            const existing = reportDrafts.get(input.workItemId);
            const currentRev = existing?.revision ?? 0;
            assert.equal(input.expectedRevision, currentRev, `Expected revision ${currentRev} for work ${input.workItemId}`);
            const nextDraft = {
              ...input,
              revision: currentRev + 1,
              updatedAt: new Date().toISOString(),
            };
            reportDrafts.set(input.workItemId, nextDraft);
            lastInstantDraftSave = nextDraft;
            return ok({ revision: nextDraft.revision, updatedAt: nextDraft.updatedAt });
          }
          case "domain.reportDraft.switchTemplate": {
            const existing = reportDrafts.get(input.workItemId);
            assert(existing, "Existing draft required before switching template");
            assert.equal(input.expectedRevision, existing.revision);
            const normalized = normalizeReportDraft(existing, { allowLegacy: false });
            const switched = applyTemplateSwitch(normalized, input.targetTemplateId, input.unmappedStrategy);
            const nextDraft = {
              ...switched,
              revision: existing.revision + 1,
              updatedAt: new Date().toISOString(),
            };
            reportDrafts.set(input.workItemId, nextDraft);
            lastInstantSwitch = input;
            return ok({ revision: nextDraft.revision, updatedAt: nextDraft.updatedAt, historyId: "hist-1" });
          }
          case "domain.reportDraft.templateHistory":
            return ok([]);
          case "domain.portfolioDraft.get": {
            const draft = portfolioDrafts.get(input.workItemId) ?? {
              introduction: "",
              entries: [],
              revision: 0,
            };
            return ok({
              draft,
              resolvedEntries: draft.entries.map(e => ({
                kind: e.kind,
                refId: e.refId,
                title: assets.get(e.refId)?.title ?? `مرجع #${e.refId}`,
              })),
            });
          }
          case "domain.portfolioDraft.save": {
            const existing = portfolioDrafts.get(input.workItemId) ?? { introduction: "", entries: [], revision: 0 };
            assert.equal(input.expectedRevision, existing.revision);
            const next = {
              introduction: input.introduction ?? "",
              entries: input.entries ?? [],
              revision: existing.revision + 1,
            };
            portfolioDrafts.set(input.workItemId, next);
            return ok({ draft: next });
          }
          case "domain.asset.list":
            return ok(Array.from(assets.values()));
          case "domain.asset.createReference": {
            const id = ++nextAssetId;
            const asset = {
              id,
              title: input.title,
              kind: input.kind,
              ownerType: input.ownerType ?? "personal",
              ownerUserId: 1,
              ownerOrganizationId: null,
              externalUrl: input.externalUrl ?? null,
              metadata: input.text ? { text: input.text } : null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            };
            assets.set(id, asset);
            return ok(asset);
          }
          case "domain.asset.linkToWork": {
            const w = works.get(input.workItemId);
            const a = assets.get(input.assetId);
            if (w && a) w.assets.push({ id: a.id, title: a.title, kind: a.kind, mimeType: null, role: input.role, caption: input.caption ?? null });
            return ok({ linked: true });
          }
          case "domain.standards.list":
            return ok(
              teacherPerfSeeds.map((seed, idx) => ({
                id: 201 + idx,
                standardKey: seed.standardKey,
                version: seed.version,
                title: seed.title,
              })),
            );
          case "domain.standards.seedOfficialPacks":
            return ok({ seededCount: teacherPerfSeeds.length });
          case "domain.standards.linkAsset":
            linkedStandardIds.add(input.standardVersionId);
            return ok({ linked: true, assetId: input.assetId, standardVersionId: input.standardVersionId, version: TEACHER_PERFORMANCE_MODEL.version });
          case "domain.standards.coverageMatrix":
            return ok({
              totalStandards: teacherPerfSeeds.length,
              coveredStandards: linkedStandardIds.size,
              standardsWithFile: 0,
              coveragePercent: Math.round((linkedStandardIds.size / teacherPerfSeeds.length) * 100),
              weightedCoveragePercent: null,
              rows: teacherPerfSeeds.map((seed, idx) => ({
                standardVersionId: 201 + idx,
                standardKey: seed.standardKey,
                version: seed.version,
                title: seed.title,
                packId: seed.packId,
                weightPercent: seed.weightPercent ?? null,
                domainLabel: seed.domainLabel,
                status: linkedStandardIds.has(201 + idx) ? "supporting" : "missing",
                linkedAssets: [],
              })),
            });
          case "portfolio.create":
            return ok({ id: 88 });
          case "portfolio.update":
            return ok({ success: true });
          case "portfolio.list":
            return ok([]);
          case "templates.list":
            return ok([]);
          case "userThemes.list":
            return ok([]);
          case "reviewSupport.versions":
            return ok([]);
          case "domain.output.listForWork":
            return ok([]);
          case "evidenceUpload.capabilities":
            return ok({ enabled: false, maxBytes: 0 });
          default:
            return ok([]);
        }
      }),
    );

    res.json(batched ? responses : responses[0]);
  });

  app.use(express.static(resolve("dist/public")));
  app.get("*", (_req, res) => res.sendFile(resolve("dist/public/index.html")));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(done => server.once("listening", done));
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;

  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
  try {
    browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
    const page = await browser.newPage();
    page.setDefaultTimeout(25_000);
    await page.setRequestInterception(true);
    page.on("request", req => {
      const url = req.url();
      if (url.startsWith(base + "/") || url === base || url.startsWith("data:") || url.startsWith("blob:")) void req.continue();
      else void req.abort();
    });

    const pageErrors: string[] = [];
    page.on("pageerror", err => pageErrors.push(err.message));

    const visible = (text: string) => page.waitForFunction(val => document.body.innerText.includes(val), {}, text);
    const setInputValue = async (selector: string, value: string) => {
      const el = await page.waitForSelector(selector);
      assert(el, `Missing selector ${selector}`);
      await el.click({ clickCount: 3 });
      await el.type(value);
    };
    const clickButtonContaining = async (label: string) => {
      const handle = await page.waitForFunction(
        text =>
          Array.from(document.querySelectorAll("button")).find(
            b => b.textContent?.includes(text) && !b.disabled,
          ),
        {},
        label,
      );
      await handle.asElement()!.evaluate(el => el.scrollIntoView({ block: "center" }));
      await handle.asElement()!.click();
      await handle.dispose();
    };

    await t.test("CertificateBuilder (4-1) persists encrypted draft + language across reload and supports multi-save cloud update", async () => {
      await page.setViewport({ width: 1280, height: 800 });
      await page.goto(`${base}/certificates`, { waitUntil: "domcontentloaded" });
      await visible("شهادات الشكر والتقدير");
      await clickButtonContaining("English");
      await setInputValue('input[placeholder="الاسم الكامل"]', "أ. خالد الحربي");
      await setInputValue('input[placeholder="اسم المدرسة / الإدارة"]', "ابتدائية النور");
      await clickButtonContaining("حفظ المسودة");
      await visible("محفوظ تلقائيًا على هذا الجهاز");
      const records = await decryptedRecords(page);
      assert(records["sers:tool-draft:certificates:v1"]?.includes("خالد الحربي"), "Encrypted vault must store certificate draft");

      await page.reload({ waitUntil: "domcontentloaded" });
      await visible("شهادات الشكر والتقدير");
      const restoredName = await page.$eval('input[placeholder="الاسم الكامل"]', el => (el as HTMLInputElement).value);
      assert.equal(restoredName, "أ. خالد الحربي");
      await page.waitForSelector('[data-testid="save-location-badge"]');

      await clickButtonContaining("حفظ في أعمالي السحابية");
      await visible("متزامن في أعمالي");
      await setInputValue('input[placeholder="الاسم الكامل"]', "أ. خالد الحربي المحدث");
      await clickButtonContaining("تحديث النسخة في أعمالي");
      let savedDraft: any;
      for (let i = 0; i < 30; i++) {
        savedDraft = Array.from(reportDrafts.values()).find(d => d.fields?.summary?.includes("خالد الحربي المحدث"));
        if (savedDraft) break;
        await new Promise(r => setTimeout(r, 100));
      }
      assert(savedDraft && savedDraft.revision === 2, `Second cloud save must advance draft revision to 2, got ${savedDraft?.revision}`);
      assert.equal(savedDraft.reportIdentity?.schoolName, "ابتدائية النور");

      // Clear organization and re-save: stale schoolName must NOT stick on cloud update
      const orgInput = await page.waitForSelector('input[placeholder="اسم المدرسة / الإدارة"]');
      await orgInput!.focus();
      await page.keyboard.down("Control");
      await page.keyboard.press("KeyA");
      await page.keyboard.up("Control");
      await page.keyboard.press("Backspace");
      assert.equal(await orgInput!.evaluate(el => (el as HTMLInputElement).value), "");
      await clickButtonContaining("تحديث النسخة في أعمالي");
      let clearedDraft: any;
      for (let i = 0; i < 30; i++) {
        const candidate = reportDrafts.get(savedDraft.workItemId);
        if (candidate && candidate.revision >= 3) {
          clearedDraft = candidate;
          break;
        }
        await new Promise(r => setTimeout(r, 100));
      }
      assert.equal(clearedDraft?.revision, 3, "Third cloud save after clearing organization must advance revision to 3");
      assert.equal(clearedDraft?.reportIdentity?.schoolName, undefined, "Cleared organization must clear schoolName from reportIdentity");
    });

    await t.test("TreatmentPlan (6-1) persists plan info and students across reload", async () => {
      await page.goto(`${base}/treatment-plans`, { waitUntil: "domcontentloaded" });
      await visible("الخطط العلاجية والإثرائية");
      await setInputValue('input[placeholder="رياضيات"]', "الرياضيات");
      await setInputValue('input[placeholder="اسم الطالب"]', "طالب تجريبي ١");
      await clickButtonContaining("حفظ المسودة");
      const records = await decryptedRecords(page);
      assert(records["sers:tool-draft:treatment-plans:v1"]?.includes("طالب تجريبي ١"));

      await page.reload({ waitUntil: "domcontentloaded" });
      await visible("الخطط العلاجية والإثرائية");
      const restoredSubject = await page.$eval('input[placeholder="رياضيات"]', el => (el as HTMLInputElement).value);
      const restoredStudent = await page.$eval('input[placeholder="اسم الطالب"]', el => (el as HTMLInputElement).value);
      assert.equal(restoredSubject, "الرياضيات");
      assert.equal(restoredStudent, "طالب تجريبي ١");
    });

    await t.test("GradeAnalysis (8-1..4) persists subjectInfo and student scores across reload", async () => {
      await page.goto(`${base}/grade-analysis`, { waitUntil: "domcontentloaded" });
      await visible("تحليل النتائج والدرجات");
      await setInputValue('input[placeholder="رياضيات / علوم / لغة عربية"]', "العلوم");
      await setInputValue('input[placeholder="اسم الطالب..."]', "سلمان الدوسري");
      await setInputValue('tbody tr:first-child input[type="number"]', "95");
      await clickButtonContaining("حفظ المسودة");
      const records = await decryptedRecords(page);
      assert(records["sers:tool-draft:grade-analysis:v1"]?.includes("سلمان الدوسري"));

      await page.reload({ waitUntil: "domcontentloaded" });
      await visible("تحليل النتائج والدرجات");
      const restoredSubject = await page.$eval('input[placeholder="رياضيات / علوم / لغة عربية"]', el => (el as HTMLInputElement).value);
      const restoredStudent = await page.$eval('input[placeholder="اسم الطالب..."]', el => (el as HTMLInputElement).value);
      assert.equal(restoredSubject, "العلوم");
      assert.equal(restoredStudent, "سلمان الدوسري");
    });

    await t.test("CoverBuilder (13-1) persists cover formData across reload", async () => {
      await page.goto(`${base}/covers`, { waitUntil: "domcontentloaded" });
      await visible("أغلفة وفواصل");
      await setInputValue('input[placeholder="ملف إنجاز / خطة المادة..."]', "ملف التحصيل الدراسي");
      await clickButtonContaining("حفظ المسودة");
      const records = await decryptedRecords(page);
      assert(records["sers:tool-draft:covers:v1"]?.includes("ملف التحصيل الدراسي"));

      await page.reload({ waitUntil: "domcontentloaded" });
      await visible("أغلفة وفواصل");
      const restoredTitle = await page.$eval('input[placeholder="ملف إنجاز / خطة المادة..."]', el => (el as HTMLInputElement).value);
      assert.equal(restoredTitle, "ملف التحصيل الدراسي");
    });

    await t.test("InstantReportLab forwards all 7 fields from Home (360px RTL) -> WorkHub -> WorkReportEditor", async () => {
      await page.setViewport({ width: 360, height: 780 });
      await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
      await visible("عاين شكل تقريرك الرسمي");
      await clickButtonContaining("تقرير مبادرة");

      await page.evaluate(() => {
        const section = document.querySelector('section[aria-label="جرّب سيرس في 30 ثانية"]')!;
        const inputs = section.querySelectorAll("input[type='text']");
        const areas = section.querySelectorAll("textarea");
        const pairs: Array<[HTMLInputElement | HTMLTextAreaElement, string]> = [
          [inputs[0] as HTMLInputElement, "تقرير مبادرة القراءة المخصصة"],
          [inputs[1] as HTMLInputElement, "مدرسة البيان المتوسطة"],
          [inputs[2] as HTMLInputElement, "أ. ريم الشهري"],
          [areas[0] as HTMLTextAreaElement, "ملخص فوري منقول بالكامل إلى محرر التقرير."],
          [areas[1] as HTMLTextAreaElement, "أهداف فورية منقولة بالكامل."],
        ];
        for (const [el, val] of pairs) {
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!;
          setter.call(el, val);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      });

      await clickButtonContaining("ابدأ تقريرك الحقيقي وحفظ الشواهد");
      await visible("سيتم نقل القالب والملخص والأهداف وهوية التقرير");
      const dialogCreateHandle = await page.waitForFunction(() =>
        Array.from(document.querySelectorAll('[role="dialog"] button')).find(
          b => b.textContent?.trim() === "إنشاء" && !(b as HTMLButtonElement).disabled,
        ),
      );
      await dialogCreateHandle.asElement()!.click();
      await dialogCreateHandle.dispose();
      await page.waitForFunction(() => /\/work\/\d+\/report/.test(window.location.pathname));

      assert(lastInstantDraftSave, "reportDraft.save should be called on WorkHub create");
      assert.equal(lastInstantDraftSave.fields.summary, "ملخص فوري منقول بالكامل إلى محرر التقرير.");
      assert.equal(lastInstantDraftSave.fields.objectives, "أهداف فورية منقولة بالكامل.");
      assert.equal(lastInstantDraftSave.reportIdentity.schoolName, "مدرسة البيان المتوسطة");
      assert.equal(lastInstantDraftSave.reportIdentity.reportPreparer, "أ. ريم الشهري");
      assert.equal(lastInstantDraftSave.reportIdentity.ministryLogo, true);
      assert.equal(lastInstantSwitch?.targetTemplateId, "initiative-report");
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("textarea")).some(t => t.value.includes("ملخص فوري منقول بالكامل إلى محرر التقرير.")),
      );
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("textarea")).some(t => t.value.includes("أهداف فورية منقولة بالكامل.")),
      );
      await page.waitForFunction(() =>
        document.body.innerText.includes("مدرسة البيان المتوسطة") ||
        Array.from(document.querySelectorAll("input")).some(i => i.value.includes("مدرسة البيان المتوسطة")),
      );
    });

    await t.test("WorkHub clears cancelled prefill before Calendar Trigger creation", async () => {
      await page.setViewport({ width: 1280, height: 800 });
      const draftSavesBefore = reportDrafts.size;
      lastInstantDraftSave = null;
      await page.goto(
        `${base}/work?prefillTitle=${encodeURIComponent("عنوان ملغى")}&prefillSummary=${encodeURIComponent("ملخص ملغى لا يجب أن ينتقل")}&prefillTemplate=initiative-report&prefillMinistryLogo=1`,
        { waitUntil: "domcontentloaded" },
      );
      await visible("سيتم نقل القالب والملخص والأهداف وهوية التقرير");
      await clickButtonContaining("إلغاء");
      await page.waitForSelector('[role="dialog"]', { hidden: true });

      // Click a Calendar Trigger button to create a fresh report
      await clickButtonContaining("الأسبوع التمهيدي");
      await page.waitForSelector('[role="dialog"]');
      const hasPrefillNotice = await page.evaluate(() =>
        document.body.innerText.includes("سيتم نقل القالب والملخص والأهداف وهوية التقرير"),
      );
      assert.equal(hasPrefillNotice, false, "Cancelled prefill notice must not reappear on Calendar Trigger");

      const dialogCreateHandle = await page.waitForFunction(() =>
        Array.from(document.querySelectorAll('[role="dialog"] button')).find(
          b => b.textContent?.trim() === "إنشاء" && !(b as HTMLButtonElement).disabled,
        ),
      );
      await dialogCreateHandle.asElement()!.click();
      await dialogCreateHandle.dispose();
      await page.waitForFunction(() => /^\/work\/\d+$/.test(window.location.pathname));
      await new Promise(r => setTimeout(r, 200));
      assert.equal(lastInstantDraftSave, null, "Cancelled prefill must NOT trigger reportDraft.save on subsequent Calendar Trigger create");
      assert.equal(reportDrafts.size, draftSavesBefore, "No leaked prefill reportDraft should be created");
    });

    await t.test("PortfolioBuilder (2-1) persists privateLocalStorage across reload and syncs idempotently to domain.portfolioDraft", async () => {
      await page.setViewport({ width: 1280, height: 800 });
      await page.goto(`${base}/portfolio`, { waitUntil: "domcontentloaded" });
      await visible("ملف الإنجاز المهني");
      await setInputValue('input[placeholder="أدخل الاسم الرباعي"]', "أ. فهد القحطاني");
      await setInputValue('input[placeholder="example@email.com"]', "fahad@private.test");

      // Add an evidence link to test idempotent repeated cloud import
      await clickButtonContaining("الشواهد والمرفقات");
      await clickButtonContaining("إضافة رابط");
      await setInputValue('input[placeholder="عنوان الشاهد"]', "شاهد إنجاز موثق");
      await setInputValue('input[placeholder="رابط الشاهد أو الملف"]', "https://school.edu.sa/portfolio-proof-1");

      await clickButtonContaining("المزامنة والنسخ السحابي");
      await clickButtonContaining("إنشاء ملف إنجاز سحابي جديد");
      await visible("ملف الإنجاز المرجعي");
      await clickButtonContaining("استيراد المسودة المحلية إلى الملف السحابي");
      await visible("تمت مزامنة المسودة وربط 1 شاهد");

      const assetCountAfterFirstImport = assets.size;
      assert.equal(assetCountAfterFirstImport, 1, "First import should create exactly 1 asset");
      const syncedPortfolio = Array.from(portfolioDrafts.values()).at(-1);
      assert(syncedPortfolio, "Cloud portfolioDraft should be saved");
      assert(syncedPortfolio.introduction.includes("فهد القحطاني"));
      assert(!syncedPortfolio.introduction.includes("fahad@private.test"), "Email PII must stay excluded by default");
      assert.equal(syncedPortfolio.entries.length, 1, "First import should add 1 evidence entry");

      // Second import without reload must be idempotent (no duplicate asset or entry)
      await clickButtonContaining("استيراد المسودة المحلية إلى الملف السحابي");
      await visible("تمت مزامنة المقدمة والبيانات");
      assert.equal(assets.size, assetCountAfterFirstImport, "Second import must NOT create duplicate asset rows");
      assert.equal(Array.from(portfolioDrafts.values()).at(-1)?.entries.length, 1, "Second import must NOT duplicate entries");

      await page.reload({ waitUntil: "domcontentloaded" });
      await visible("مرتبط بملف الإنجاز السحابي");
      const restoredName = await page.$eval('input[placeholder="أدخل الاسم الرباعي"]', el => (el as HTMLInputElement).value);
      assert.equal(restoredName, "أ. فهد القحطاني");

      // Third import after reload must remain idempotent
      await clickButtonContaining("المزامنة والنسخ السحابي");
      await clickButtonContaining("استيراد المسودة المحلية إلى الملف السحابي");
      await visible("تمت مزامنة المقدمة والبيانات");
      assert.equal(assets.size, assetCountAfterFirstImport, "Post-reload import must NOT create duplicate asset rows");
      assert.equal(Array.from(portfolioDrafts.values()).at(-1)?.entries.length, 1, "Post-reload import must NOT duplicate entries");
    });

    await t.test("PerformanceEvidence (1-1) syncs moe-ed2 WorkItem + SmartEvidence non-blockingly", async () => {
      await page.setViewport({ width: 1280, height: 800 });
      await page.goto(`${base}/performance-evidence`, { waitUntil: "domcontentloaded" });
      await page.locator("::-p-text(معلم / معلمة)").click();
      await visible("التقدير الذاتي الموزون (moe-ed2");
      await page.locator("::-p-text(أداء الواجبات الوظيفية)").click();
      await page.locator("::-p-text(التقيد بالدوام الرسمي)").click();
      await clickButtonContaining("رابط");
      await setInputValue('input[placeholder="https://example.com"]', "https://school.edu.sa/attendance-proof");
      await clickButtonContaining("العودة للبنود");
      await clickButtonContaining("حفظ");
      await visible("تم حفظ البيانات والصور في السحابة ومزامنتها بنجاح!");
      await page.waitForFunction(() => document.body.innerText.includes("متزامن مع النواة السحابية"));
      assert(linkedStandardIds.has(201), "Teacher criterion 1 should link to SA-TEACHER-PERF-01");
    });

    await t.test("WorkVersion embedOnlyFonts HTML makes 0 external requests to fonts.googleapis.com or fonts.gstatic.com", async () => {
      const snapshot = createGoldenWorkVersionSnapshot();
      const html = wrapWithFonts(renderReportWorkVersionHtml(snapshot, 7), { embedOnlyFonts: true });
      assert.ok(!html.includes("fonts.googleapis.com"), "Wrapped WorkVersion HTML must not reference fonts.googleapis.com");
      assert.ok(!html.includes("fonts.gstatic.com"), "Wrapped WorkVersion HTML must not reference fonts.gstatic.com");

      const externalFontRequests: string[] = [];
      const isolatedPage: Page = await browser!.newPage();
      try {
        await isolatedPage.setJavaScriptEnabled(false);
        await isolatedPage.setRequestInterception(true);
        isolatedPage.on("request", req => {
          const url = req.url();
          if (url.includes("fonts.googleapis.com") || url.includes("fonts.gstatic.com")) {
            externalFontRequests.push(url);
            void req.abort();
            return;
          }
          if (url === "about:blank" || url.startsWith("data:") || url.startsWith("blob:")) {
            void req.continue();
          } else {
            void req.abort();
          }
        });
        await isolatedPage.setContent(html, { waitUntil: "load" });
        await isolatedPage.evaluate(() => document.fonts.ready);
        const pdf = await isolatedPage.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
        assert.ok(pdf.byteLength > 1000, "Expected non-empty golden PDF");
        assert.deepEqual(externalFontRequests, [], "Expected 0 network requests to Google Fonts");
      } finally {
        await isolatedPage.close();
      }
    });

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    await browser?.close();
    await new Promise<void>(done => server.close(() => done()));
  }
});

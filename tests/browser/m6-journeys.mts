import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import express from "express";
import { jsPDF } from "jspdf";
import JSZip from "jszip";
import { PNG } from "pngjs";
import puppeteer, { type Browser, type Page } from "puppeteer";
import QRCode from "qrcode";
import superjson from "superjson";
import {
  decodeQrPng,
  inspectNativeDocx,
  plainXml,
  validateDocxStructure,
} from "../../scripts/output-acceptance-helpers";
import {
  REPORT_SCHEMA_VERSION,
  REPORT_TEMPLATE_DEFINITIONS,
} from "../../shared/report-projection";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../../shared/saudi-standards-packs";
import {
  extractDigitalPdfProvenance,
} from "../../server/pdf-import-reader";
import { exportStructuredPptx } from "../../server/pptx-exporter";
import {
  inspireTemplateFromReference,
  prepareAssistantDraft,
} from "../../server/report-assistant-service";
import { renderReportWorkVersionDocx } from "../../server/work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "../../server/work-version-report-renderer";
import { exportStructuredXlsx } from "../../server/xlsx-exporter";

const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });

function tinyPngBuffer(fillValue: number): Buffer {
  const png = new PNG({ width: 6, height: 6 });
  png.data.fill(fillValue);
  return PNG.sync.write(png);
}

function buildDigitalPdfBase64(lines: string[][]): string {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  lines.forEach((pageLines, pageIndex) => {
    if (pageIndex > 0) doc.addPage();
    pageLines.forEach((line, lineIndex) => {
      doc.text(line, 60, 80 + lineIndex * 28);
    });
  });
  return Buffer.from(doc.output("arraybuffer")).toString("base64");
}

function buildScannedImagePdfBase64(): string {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  doc.addImage(`data:image/png;base64,${tinyPngBuffer(210).toString("base64")}`, "PNG", 40, 40, 120, 80);
  return Buffer.from(doc.output("arraybuffer")).toString("base64");
}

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

async function setElementValue(page: Page, selector: string, value: string) {
  await page.waitForSelector(selector);
  await page.evaluate(
    (sel: string, nextVal: string) => {
      const el = document.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement | null;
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
  "M6 browser E2E — Reading Workshop, Assistant 4 intents, Smart Evidence, XLSX/PPTX & M5b disabled guards",
  { timeout: 120_000 },
  async t => {
    const app = express();
    app.use(express.json({ limit: "8mb" }));

    const photo1 = tinyPngBuffer(110);
    const photo2 = tinyPngBuffer(220);

    const stdSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS
      .filter(s => s.packId === "saudi-teacher-performance-11")
      .map((s, idx) => ({
        id: 400 + idx + 1,
        standardKey: s.standardKey,
        version: s.version,
        title: s.title,
        data: { packId: s.packId, packTitle: s.packTitle, domainLabel: s.domainLabel, weightPercent: s.weightPercent },
        isActive: true,
      }));

    const libraryAssets = [
      {
        id: 101,
        title: "صورة ١ — عرض القراءة",
        kind: "file" as const,
        ownerType: "personal" as const,
        ownerOrganizationId: null,
        mimeType: "image/png",
        externalUrl: null,
        metadata: null,
        scanStatus: "clean" as const,
      },
      {
        id: 102,
        title: "صورة ٢ — مشاركة الطالبات",
        kind: "file" as const,
        ownerType: "personal" as const,
        ownerOrganizationId: null,
        mimeType: "image/png",
        externalUrl: null,
        metadata: null,
        scanStatus: "clean" as const,
      },
    ];

    type CreatedDraftSnapshot = {
      workId: number;
      title: string;
      templateId: string;
      fields: Record<string, unknown>;
      evidenceAssetIds: number[];
    };
    let createdWorkDraft: CreatedDraftSnapshot | null = null;
    const getCreatedWorkDraft = (): CreatedDraftSnapshot | null => createdWorkDraft;
    let supportingMaterialCreated = false;
    let smartEvidenceCommitted = false;
    let coveredStandardsCount = 0;

    app.all("/api/trpc/:paths", async (req, res) => {
      const paths = req.params.paths.split(",");
      const batched = req.query.batch === "1";
      const rawInputs =
        req.method === "POST"
          ? req.body
          : JSON.parse(String(req.query.input ?? "null"));

      const results = await Promise.all(
        paths.map(async (path, index) => {
          const rawEntry = batched ? rawInputs?.[String(index)] : rawInputs;
          const input =
            rawEntry && typeof rawEntry === "object" && "json" in rawEntry
              ? superjson.deserialize(rawEntry)
              : rawEntry;

          if (path === "auth.me") {
            return ok({ id: 1, openId: "m6-teacher", name: "معلمة القراءة", email: "t@sers.test", role: "user" });
          }
          if (path === "auth.browserStorageKey") {
            return ok({ key: "a".repeat(64), scope: "b".repeat(64) });
          }
          if (path === "evidenceUpload.capabilities") {
            return ok({ enabled: true, maxBytes: 16 * 1024 * 1024 });
          }
          if (path === "aiAccess.status") {
            return ok({ enabled: false, available: false, requiresSignIn: false, reason: "disabled", limits: {} });
          }
          if (path === "domain.organization.listMine") {
            return ok([{ id: 1, name: "الابتدائية الخامسة", role: "member" }]);
          }
          if (path === "shareGrant.listReusableForPersonal") {
            return ok([]);
          }
          if (path === "domain.asset.list") {
            return ok(libraryAssets);
          }
          if (path === "domain.standards.list") {
            return ok(stdSeeds);
          }
          if (path === "domain.standards.coverageMatrix") {
            return ok({
              packId: "saudi-teacher-performance-11",
              totalStandards: 11,
              coveredStandards: coveredStandardsCount,
              coveragePercent: Math.round((coveredStandardsCount / 11) * 100),
              standardsWithFile: 0,
              verifiedStandards: 0,
              verifiedCoveragePercent: 0,
              weightedCoveragePercent: 0,
              rows: stdSeeds.map(s => ({
                standardVersionId: s.id,
                standardKey: s.standardKey,
                title: s.title,
                domainLabel: s.data.domainLabel,
                weightPercent: s.data.weightPercent ?? null,
                status: s.standardKey === "SA-TEACHER-PERF-04" && smartEvidenceCommitted ? "file_linked" : "missing",
                linkedAssets:
                  s.standardKey === "SA-TEACHER-PERF-04" && smartEvidenceCommitted
                    ? [{ assetId: 101, title: "صورة ١ — عرض القراءة", kind: "file", scanStatus: "clean", verificationStatus: "pending_review", verifiedByName: null, viaShareGrant: false }]
                    : [],
              })),
            });
          }
          if (path === "domain.pdfImport.extractProvenance") {
            const buf = input?.pdfBase64 ? Buffer.from(input.pdfBase64, "base64") : undefined;
            const prov = await extractDigitalPdfProvenance({ buffer: buf, fileSizeBytes: buf?.byteLength, snippet: input?.snippet });
            return ok(prov);
          }
          if (path === "domain.reportAssistant.prepareDraft") {
            return ok(await prepareAssistantDraft(1, input));
          }
          if (path === "domain.reportAssistant.inspireTemplate") {
            return ok(await inspireTemplateFromReference(1, input));
          }
          if (path === "domain.reportAssistant.manualDraft") {
            const proposal = await prepareAssistantDraft(1, { ...input, manualFallback: true });
            createdWorkDraft = {
              workId: 701,
              title: input?.createWork?.title || "ورشة قراءة",
              templateId: proposal.templateId,
              fields: { ...proposal.fields, ...(input?.fieldsOverride ?? {}) },
              evidenceAssetIds: input?.evidenceAssetIds ?? [],
            };
            return ok({ proposal, applied: true, workItemId: 701, savedRevision: 1 });
          }
          if (path === "domain.smartEvidence.suggest") {
            return ok({
              standardVersionId: 404,
              standardKey: "SA-TEACHER-PERF-04",
              packId: "saudi-teacher-performance-11",
              role: "supporting_material",
              rationaleAr: "مادة مساندة مرتبطة ببند تنويع استراتيجيات التدريس؛ لا تثبت التنفيذ بعد.",
              missingParts: ["صورة تنفيذ", "تاريخ التنفيذ الفعلي", "التحقق البشري"],
              canProveExecution: false,
              manualFallback: true,
            });
          }
          if (path === "domain.smartEvidence.createSupportingMaterial") {
            supportingMaterialCreated = true;
            return ok({
              asset: { id: 199, title: input.title, kind: "text" },
              role: "supporting_material",
              countsAsExecutionProof: false,
              observedAt: null,
              verificationStatus: "pending_review",
            });
          }
          if (path === "domain.smartEvidence.checkUrl") {
            return ok({
              valid: false,
              reachable: false,
              status: "unreachable",
              normalizedUrl: input.url,
              warningAr: "تعذر الوصول إلى الرابط؛ النطاق محلي أو غير قابل للوصول العام.",
            });
          }
          if (path === "domain.smartEvidence.rejectAndAttachManual" || path === "domain.smartEvidence.commitLink") {
            smartEvidenceCommitted = true;
            coveredStandardsCount = 1;
            return ok({ linked: true, assetId: input.assetId, standardVersionId: input.standardVersionId, verificationStatus: "pending_review" });
          }
          if (path === "domain.work.list") {
            return ok(
              createdWorkDraft
                ? [{ id: 701, title: createdWorkDraft.title, type: "report", status: "draft", ownerType: "personal", currentVersionNumber: 0 }]
                : [],
            );
          }
          if (path === "domain.work.get") {
            if (input?.id === 702) {
              // Revoked assignment report for M5b regression check
              return ok({
                id: 702,
                title: "تقرير بتكليف منتهٍ",
                type: "report",
                status: "draft",
                ownerType: "organization",
                ownerOrganizationId: 1,
                currentVersionNumber: 1,
                viewerCanWrite: false,
                assignment: { id: 9, rolePackTitleAr: "معلم", effectiveStatus: "revoked", writable: false },
                assets: [],
              });
            }
            return ok({
              id: 701,
              title: createdWorkDraft?.title ?? "ورشة قراءة",
              type: "report",
              status: "draft",
              ownerType: "personal",
              ownerOrganizationId: null,
              currentVersionNumber: 0,
              viewerCanWrite: true,
              assignment: null,
              assets: libraryAssets.map(a => ({
                ...a,
                role: "execution_proof",
                rawRole: "execution_proof",
                caption: null,
                observedAt: null,
                verificationStatus: "pending_review",
                verifiedByUserId: null,
                verifiedByName: null,
                verifiedAt: null,
                verificationNote: null,
              })),
            });
          }
          if (path === "domain.reportDraft.get") {
            if (input?.workItemId === 702) {
              return ok({
                work: { id: 702, title: "تقرير بتكليف منتهٍ", status: "draft", ownerType: "organization", ownerOrganizationId: 1, currentVersionNumber: 1 },
                draft: {
                  schemaVersion: REPORT_SCHEMA_VERSION,
                  revision: 2,
                  templateId: "workshop-report",
                  templateVersionId: "workshop-report@1",
                  themeId: "classic",
                  fontFamily: "Cairo",
                  fieldDefinitions: [...REPORT_TEMPLATE_DEFINITIONS["workshop-report"].fields],
                  fields: { summary: "تقرير بتكليف منتهٍ", impact: "لم يُقَس" },
                  evidenceAssetIds: [],
                },
              });
            }
            return ok({
              work: { id: 701, title: createdWorkDraft?.title ?? "ورشة قراءة", status: "draft", ownerType: "personal", ownerOrganizationId: null, currentVersionNumber: 0 },
              draft: {
                schemaVersion: REPORT_SCHEMA_VERSION,
                revision: 1,
                templateId: createdWorkDraft?.templateId ?? "workshop-report",
                templateVersionId: `${createdWorkDraft?.templateId ?? "workshop-report"}@1`,
                themeId: "classic",
                fontFamily: "Cairo",
                fieldDefinitions: [...REPORT_TEMPLATE_DEFINITIONS[createdWorkDraft?.templateId ?? "workshop-report"]!.fields],
                fields: createdWorkDraft?.fields ?? { summary: "نفّذنا ورشة قراءة", impact: "لم يُقَس" },
                evidenceAssetIds: createdWorkDraft?.evidenceAssetIds ?? [102, 101],
              },
            });
          }
          if (path === "domain.reportDraft.templateHistory") {
            return ok(
              input?.workItemId === 702
                ? [{ historyId: "hist-1", fromTemplateId: "custom", fromTemplateLabel: "تقرير عام", switchedAt: "2026-11-20T10:00:00.000Z" }]
                : [],
            );
          }
          if (path === "domain.reportDraft.listVersions") return ok([]);
          if (path === "domain.review.listReviewers") return ok([]);
          return ok(null);
        }),
      );

      res.json(batched ? results : results[0]);
    });

    const distPublic = resolve("dist/public");
    app.use(express.static(distPublic));
    app.use((_req, res) => res.sendFile(join(distPublic, "index.html")));

    const server = await new Promise<ReturnType<typeof app.listen>>(resolveListen => {
      const s = app.listen(0, "127.0.0.1", () => resolveListen(s));
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const userDataDir = mkdtempSync(join(tmpdir(), "sers-m6-e2e-"));
    let browser: Browser | undefined;

    try {
      browser = await puppeteer.launch({
        headless: true,
        userDataDir,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      });
      const page = await browser.newPage();
      await page.setRequestInterception(true);
      page.on("request", req => {
        if (req.url().startsWith(baseUrl) || req.url().startsWith("data:") || req.url().startsWith("blob:")) {
          void req.continue();
        } else {
          void req.abort();
        }
      });

      // --- Scenario 1 & 2: /assistant Reading Workshop + Plan vs Execution + O007 + Photo Swap ---
      await page.setViewport({ width: 1280, height: 900 });
      await page.goto(`${baseUrl}/assistant`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() => document.body.innerText.includes("مساعد التقارير الذكي"));
      assert.ok(await page.evaluate(() => document.body.innerText.includes("المسار اليدوي المنظم مفعّل (O007)")));

      // Plan vs Execution check
      await setElementValue(page, "textarea", "نخطط لورشة قراءة الأسبوع القادم");
      await clickButtonByText(page, "تجهيز المسودة للمراجعة");
      await page.waitForFunction(() => document.body.innerText.includes("خطة ورشة"));

      // Execution + PDF provenance (8/12) + Reading Workshop
      await setElementValue(page, "textarea", "نفّذنا ورشة قراءة");
      const digitalPdfB64 = buildDigitalPdfBase64([["Attendance 8/12 students"]]);
      const digitalRes = await page.evaluate(async (b64: string) => {
        const res = await fetch("/api/trpc/domain.pdfImport.extractProvenance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ json: { pdfBase64: b64 } }),
        });
        return res.json();
      }, digitalPdfB64);
      const digitalParsed = superjson.deserialize(digitalRes.result.data) as {
        textRuns: number;
        requiresOcrFallback: boolean;
        metrics: Array<{ percent?: number; provenance: { page: number; x: number; y: number } }>;
      };
      assert.ok(digitalParsed.textRuns > 0);
      assert.equal(digitalParsed.requiresOcrFallback, false);
      assert.equal(digitalParsed.metrics[0]?.percent, 66.7);

      // Paste Arabic-Indic snippet via input and inspect provenance
      const snippetInput = 'input[placeholder*="حضر 8 من أصل 12"]';
      await setElementValue(page, snippetInput, "حضر ٨ من أصل ١٢ طالبة في ورشة القراءة");
      await clickButtonByText(page, "فحص النص والمصادر");
      await page.waitForFunction(() => document.body.innerText.includes("8/12 (66.7%)"));

      // Scanned PDF fallback check
      const scannedB64 = buildScannedImagePdfBase64();
      const scannedRes = await page.evaluate(async (b64: string) => {
        const r = await fetch("/api/trpc/domain.pdfImport.extractProvenance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ json: { pdfBase64: b64 } }),
        });
        return r.json();
      }, scannedB64);
      const scannedParsed = superjson.deserialize(scannedRes.result.data) as { textRuns: number; requiresOcrFallback: boolean };
      assert.equal(scannedParsed.textRuns, 0);
      assert.equal(scannedParsed.requiresOcrFallback, true);

      // Inspire template PII strip check
      await clickButtonByText(page, "استلهم قالبًا دون بيانات سابقة");
      await setElementValue(
        page,
        'textarea[placeholder*="مدرسة الرواد السابقة"]',
        "تقرير مدرسة الرواد السابقة، الطالبة رهف السالم، توقيع المديرة: نورة القحطاني",
      );
      await clickButtonByText(page, "تجهيز المسودة للمراجعة");
      await page.waitForFunction(() => document.body.innerText.includes("تجريد"));
      const assistantBodyText = await page.evaluate(() => document.body.innerText);
      assert.ok(!assistantBodyText.includes("نورة القحطاني"));

      // Switch back to write_from_inputs, enter execution prompt, select 2 photos, swap them, and confirm apply
      await clickButtonByText(page, "اكتب تقريرًا من هذه المدخلات");
      await setElementValue(page, "textarea", "نفّذنا ورشة قراءة");
      await clickButtonByText(page, "تجهيز المسودة للمراجعة");
      await page.waitForFunction(() => document.body.innerText.includes("تقرير ورشة"));

      // Select both photos (101 then 102) and swap -> [102, 101]
      const photoCheckboxes = await page.$$('section[aria-label="معاينة المسودة وتأكيد التطبيق"] input[type="checkbox"]');
      assert.ok(photoCheckboxes.length >= 2);
      await photoCheckboxes[0]!.click();
      await photoCheckboxes[1]!.click();
      await clickButtonByText(page, "تبديل موضع الصورتين");
      await clickButtonByText(page, "اعتماد وتطبيق في مسودة العمل");
      await page.waitForFunction(() => document.body.innerText.includes("تم اعتماد وتطبيق المسودة في العمل"));
      assert.deepEqual(getCreatedWorkDraft()?.evidenceAssetIds, [102, 101]);

      // Verify frozen v1 snapshot -> HTML, DOCX, QR, OpenXML edit, vs v2 draft isolation
      const v1Snapshot = {
        schemaVersion: REPORT_SCHEMA_VERSION,
        kind: "report",
        work: { title: "ورشة قراءة" },
        reportDraft: {
          schemaVersion: REPORT_SCHEMA_VERSION,
          templateId: "workshop-report",
          templateVersionId: "workshop-report@1",
          themeId: "classic",
          fontFamily: "Cairo",
          fieldDefinitions: [...REPORT_TEMPLATE_DEFINITIONS["workshop-report"].fields],
          fields: { summary: "ملخص النسخة الأولى الثابتة — 8/12 (66.7%)", impact: "لم يُقَس", workshopDate: "2026-11-18" },
          evidenceAssetIds: [102, 101],
        },
        assets: [
          { id: 101, title: "صورة ١", kind: "file", role: "execution_proof", scanStatus: "clean", verificationStatus: "verified", verifiedByName: "المراجع" },
          { id: 102, title: "صورة ٢", kind: "file", role: "execution_proof", scanStatus: "clean", verificationStatus: "verified", verifiedByName: "المراجع" },
        ],
        shareReference: { url: "https://sers.example/output/ABCDEFGHIJKLMNOPQRSTUV", label: "رابط التحقق" },
      };
      const v1Html = renderReportWorkVersionHtml(v1Snapshot, 1);
      assert.ok(v1Html.includes("66.7%"));
      assert.ok(v1Html.includes("لم يُقَس"));
      assert.ok(v1Html.indexOf("صورة ٢") < v1Html.indexOf("صورة ١"));
      const v1Docx = await renderReportWorkVersionDocx(v1Snapshot, 1);
      const docxCheck = await validateDocxStructure(v1Docx, { expectTableHeader: true, expectCantSplit: true });
      assert.equal(docxCheck.valid, true);
      const inspectedDocx = await inspectNativeDocx(v1Docx);
      assert.ok(inspectedDocx.decodedQr.includes("https://sers.example/output/ABCDEFGHIJKLMNOPQRSTUV"));
      assert.ok(inspectedDocx.text.indexOf("صورة ٢") < inspectedDocx.text.indexOf("صورة ١"));
      const qrPng = await QRCode.toBuffer("https://sers.example/output/ABCDEFGHIJKLMNOPQRSTUV", { type: "png", width: 200 });
      assert.equal(decodeQrPng(qrPng), "https://sers.example/output/ABCDEFGHIJKLMNOPQRSTUV");

      // Edit a table cell inside v1Docx via JSZip and verify structural validity
      const docxZip = await JSZip.loadAsync(v1Docx);
      const docXml = await docxZip.file("word/document.xml")!.async("string");
      docxZip.file("word/document.xml", docXml.replace("صورة ٢", "صورة ٢ المعدلة"));
      const editedDocx = await docxZip.generateAsync({ type: "nodebuffer" });
      assert.equal((await validateDocxStructure(editedDocx)).valid, true);

      // --- Scenario 3: Interactive Smart Evidence (/evidence) ---
      await page.goto(`${baseUrl}/evidence`, { waitUntil: "networkidle0" });
      await clickButtonByText(page, "أنشئ شاهدًا ذكيًا");
      await page.waitForFunction(() => document.body.innerText.includes("4 مسارات واضحة"));

      // Supporting material path -> coverage remains 0
      await clickButtonByText(page, "مادة مساندة ستُطبّق لاحقًا");
      await setElementValue(page, 'input[placeholder*="ورقة عمل كسور"]', "ورقة عمل كسور 6/أ");
      await setElementValue(page, 'textarea[placeholder*="ورقة العمل"]', "ورقة عمل تدريبية ستطبق لاحقًا");
      await clickButtonByText(page, "حفظ كمادة مساندة (غير تنفيذية)");
      await page.waitForFunction(() => document.body.innerText.includes("دون احتسابها إثبات تنفيذ"));
      assert.equal(supportingMaterialCreated, true);
      assert.equal(coveredStandardsCount, 0);

      // URL safety check path
      await clickButtonByText(page, "إرفاق ملف جديد أو رابط");
      await setElementValue(page, 'input[placeholder*="https://example.edu.sa"]', "http://invalid.local/not-found");
      await clickButtonByText(page, "فحص الرابط وإضافته للمكتبة");
      await page.waitForFunction(() => document.body.innerText.includes("تعذر الوصول إلى الرابط"));

      // Suggest -> Reject -> Manual attach
      await clickButtonByText(page, "اقتراح دليل ومبرر وصفي");
      await setElementValue(page, 'input[placeholder*="التعلم التعاوني"]', "لا توجد لدي صور أو ملفات بعد");
      await clickButtonByText(page, "تحليل السياق واقتراح الصياغة");
      await page.waitForFunction(() => document.body.innerText.includes("لا تثبت التنفيذ بعد"));
      await clickButtonByText(page, "رفض الاقتراح واختيار أصل آخر يدويًا");
      await page.select('select[aria-label="الأصل المختار للربط"]', "101");
      await clickButtonByText(page, "تأكيد الرفض وربط الأصل المختار يدويًا");
      await page.waitForFunction(() => document.body.innerText.includes("تم رفض الاقتراح الآلي"));
      assert.equal(smartEvidenceCommitted, true);

      // --- Scenario 4: XLSX (=CMD neutralized) & PPTX (TRN-DECK no trainerAnswerKey) ---
      const xlsxExport = await exportStructuredXlsx({
        title: "تقرير الدرجات",
        rows: [{ name: "طالبة", note: "=CMD|'calc'" }],
      });
      const xlsxZip = await JSZip.loadAsync(xlsxExport.buffer);
      const sheet1 = await xlsxZip.file("xl/worksheets/sheet1.xml")!.async("string");
      const sharedStrings = xlsxZip.file("xl/sharedStrings.xml") ? await xlsxZip.file("xl/sharedStrings.xml")!.async("string") : "";
      assert.ok(sheet1.includes('rightToLeft="1"'));
      assert.ok(!sheet1.includes("<f>"));
      assert.ok(plainXml(`${sheet1}\n${sharedStrings}`).includes("'=CMD|'calc'"));

      const pptxExport = await exportStructuredPptx({
        title: "عرض تدريبي",
        kind: "TRN-DECK",
        trainerAnswerKey: "DO_NOT_LEAK_KEY",
        slides: [
          { title: "شريحة المتدربين", bullets: ["محتوى التدريب"] },
          { title: "إجابات المدرب", bullets: ["DO_NOT_LEAK_SLIDE"], isAnswerKey: true },
        ],
      });
      const pptxZip = await JSZip.loadAsync(pptxExport.buffer);
      const slidesText = (
        await Promise.all(
          Object.keys(pptxZip.files)
            .filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f))
            .map(f => pptxZip.file(f)!.async("string")),
        )
      ).join("\n");
      assert.ok(!slidesText.includes("DO_NOT_LEAK_KEY"));
      assert.ok(!slidesText.includes("DO_NOT_LEAK_SLIDE"));

      // --- Scenario 5: M5b Regression in WorkReportEditor (assignmentBlocked disables استعادة) & Mobile 360px RTL ---
      await page.goto(`${baseUrl}/work/702/report`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() => document.body.innerText.includes("سجل القوالب"));
      const restoreBtnDisabled = await page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll("button")).find(b => b.textContent?.trim() === "استعادة");
        return btn ? btn.disabled : false;
      });
      assert.equal(restoreBtnDisabled, true, "Template history 'استعادة' button must be disabled when assignmentBlocked === true");

      await page.setViewport({ width: 360, height: 780 });
      await page.goto(`${baseUrl}/assistant`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() => document.body.innerText.includes("مساعد التقارير الذكي"));
      const overflow360 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      assert.equal(overflow360, false, "No horizontal overflow at 360px mobile viewport on /assistant");
    } finally {
      await browser?.close();
      rmSync(userDataDir, { recursive: true, force: true });
      server.close();
    }

    t.diagnostic("All 5 M6 browser E2E scenarios passed");
  },
);

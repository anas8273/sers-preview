import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import express, { type Request, type Response } from "express";
import JSZip from "jszip";
import puppeteer, { type Browser, type Page } from "puppeteer";
import superjson from "superjson";
import {
  inspectNativeDocx,
  validateDocxStructure,
} from "../../scripts/output-acceptance-helpers";
import {
  analyzeDiagnosticPair,
  preflightCertificateBatch,
  validateAndBuildExamSpec,
} from "../../shared/m7a-diagnostics-contracts";
import type { ModuleRecordFrozenSnapshot } from "../../shared/school-modules-contracts";
import { renderReportWorkVersionDocx } from "../../server/work-version-docx-renderer";
import { exportStructuredXlsx } from "../../server/xlsx-exporter";

const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });

async function clickButtonByText(page: Page, needle: string) {
  await page.waitForFunction(
    (txt: string) =>
      Array.from(document.querySelectorAll("button")).some(
        b => !b.disabled && (b.textContent ?? "").includes(txt),
      ),
    {},
    needle,
  );
  await page.evaluate((txt: string) => {
    const btn = Array.from(document.querySelectorAll("button")).find(
      b => !b.disabled && (b.textContent ?? "").includes(txt),
    );
    if (!btn) throw new Error(`Button not found: ${txt}`);
    btn.click();
  }, needle);
}

test(
  "M7a-2 browser E2E — DiagnosticsModulesPage, upgraded legacy tools, PerformanceEvidence 4.90 reload & O009, 360/390/1440px RTL, XLSX & DOCX/QR",
  { timeout: 150_000 },
  async () => {
    const app = express();
    app.use(express.json({ limit: "6mb" }));

    let nafsOfficial: number | null = null;
    let nafsSim: number | null = null;
    const savedRatings: Record<string, { score: number }> = { "std-1": { score: 4 } };
    for (let i = 2; i <= 11; i += 1) savedRatings[`std-${i}`] = { score: 5 };

    let lastXlsxBase64 = "";
    let lastCertDocxBase64 = "";
    let lastCertToken = "m7a2_browser_cert_qr_token_1234567890";

    const asyncHandler =
      (fn: (req: Request, res: Response) => Promise<void>) =>
      (req: Request, res: Response) => {
        fn(req, res).catch(err => {
          res.status(500).json({ error: String(err) });
        });
      };

    app.all(
      "/api/trpc/:paths",
      asyncHandler(async (req: Request, res: Response) => {
        const paths = String(req.params.paths).split(",");
        const batched = req.query.batch === "1";
        let rawInputs: Record<string, any> = {};
        if (req.method === "GET") {
          const q = req.query.input;
          if (typeof q === "string") rawInputs = JSON.parse(q);
        } else {
          rawInputs = req.body ?? {};
        }

        const results: unknown[] = [];
        for (let idx = 0; idx < paths.length; idx += 1) {
          const proc = paths[idx]!;
          const rawEntry = batched ? rawInputs?.[String(idx)] : rawInputs;
          const input =
            rawEntry && typeof rawEntry === "object" && "json" in rawEntry
              ? superjson.deserialize(rawEntry)
              : rawEntry;

          if (proc === "auth.me") {
            results.push(
              ok({
                id: 2001,
                openId: "m7a2-teacher",
                name: "أ. سارة العتيبي",
                email: "sara@sers.test",
                role: "user",
              }),
            );
            continue;
          }
          if (proc === "auth.browserStorageKey") {
            results.push(ok({ key: "a".repeat(64), scope: "b".repeat(64) }));
            continue;
          }
          if (proc === "domain.organization.listMine") {
            results.push(
              ok([{ id: 101, name: "مدرسة السهل التجريبية", role: "owner", status: "active" }]),
            );
            continue;
          }
          if (proc === "domain.performanceEvidence.get") {
            results.push(
              ok({
                packId: "saudi-teacher-performance-11",
                version: "moe-ed2",
                estimate: 4.9,
                rated: 11,
                total: 11,
                coveragePercent: 100,
                ratings: savedRatings,
                assetLinks: [],
                workItemId: 501,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.diagPair.analyze") {
            const analyzed = analyzeDiagnosticPair({
              scaleMax: input?.scaleMax ?? 20,
              csvContent: input?.csvContent,
              rows: input?.rows,
            });
            results.push(ok(analyzed));
            continue;
          }
          if (proc === "domain.schoolModules.diagPair.record") {
            const analyzed = analyzeDiagnosticPair({
              scaleMax: input?.scaleMax ?? 20,
              csvContent: input?.csvContent,
              rows: input?.rows,
            });
            results.push(ok({ id: 301, ...analyzed, workItemId: 601 }));
            continue;
          }
          if (proc === "domain.schoolModules.nafsPlan.get") {
            results.push(
              ok({
                officialPercent: nafsOfficial,
                simulationPercent: nafsSim,
                officialScore: nafsOfficial,
                simulationScore: nafsSim,
                statusLabel: nafsOfficial === null ? "لم تتوفر بيانات" : `${nafsOfficial}%`,
                records: [],
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.nafsPlan.record") {
            if (input?.series === "official") nafsOfficial = input.scorePercent;
            if (input?.series === "simulation") nafsSim = input.scorePercent;
            results.push(
              ok({
                id: 401,
                organizationId: 101,
                grade: input?.grade ?? null,
                subject: input?.subject ?? null,
                officialScore: nafsOfficial,
                simulationScore: nafsSim,
                officialPercent: nafsOfficial,
                simulationPercent: nafsSim,
                statusLabel: nafsOfficial === null ? "لم تتوفر بيانات" : `${nafsOfficial}%`,
                independentFromActivityPlan: true,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.examSpec.create") {
            const built = validateAndBuildExamSpec({
              title: input?.title,
              subject: input?.subject,
              grade: input?.grade,
              maxScore: input?.maxScore ?? 20,
              totalWeightPercent: input?.totalWeightPercent ?? 100,
              skills: input?.skills,
              questions: input?.questions,
              answerKey: input?.answerKey,
            });
            results.push(ok({ id: 501, organizationId: 101, ...built }));
            continue;
          }
          if (proc === "domain.schoolModules.examSpec.getAnswerKey") {
            results.push(ok({ id: 501, answerKey: "1:أ, 2:ب" }));
            continue;
          }
          if (proc === "domain.schoolModules.gradeAnalysis.importScores") {
            results.push(
              ok({
                analysisId: 601,
                presentCount: 2,
                absentCount: 1,
                excludedCount: 2,
                mean: 8,
                validScores: [0, 16],
                rows: [
                  { studentCode: "=CMD('calc')", score: 0 },
                  { studentCode: "S2", score: 16 },
                ],
              }),
            );
            continue;
          }
          if (proc === "domain.export.xlsx") {
            const exported = await exportStructuredXlsx({
              title: input?.title || "تحليل الدرجات",
              kind: input?.source || input?.kind || "grade-analysis",
              rows: input?.rows ?? [
                { studentCode: "=CMD('calc')", score: 0 },
                { studentCode: "S2", score: 16 },
              ],
            });
            lastXlsxBase64 = exported.base64;
            results.push(
              ok({
                base64: exported.base64,
                sha256: exported.sha256,
                filename: exported.filename,
                mimeType: exported.mimeType,
                sheetNames: exported.sheetNames,
                rowCount: exported.rowCount,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.certBatch.preflight") {
            results.push(ok(preflightCertificateBatch({ csvContent: input?.csvContent, rows: input?.rows })));
            continue;
          }
          if (proc === "domain.schoolModules.certBatch.generate") {
            const pre = preflightCertificateBatch({ csvContent: input?.csvContent, rows: input?.rows });
            const snap: ModuleRecordFrozenSnapshot = {
              schemaVersion: 1,
              kind: "module_record",
              moduleCode: "CERT-BATCH",
              moduleTitleAr: "شهادة شكر وتقدير",
              work: { id: 701, title: "شهادة تقدير", ownerType: "organization", ownerOrganizationId: 101 },
              sections: [{ title: "شهادة", paragraphs: [`تُمنح إلى: ${pre.cleanRows[0]?.name ?? "أ. سارة"}`] }],
              capturedAt: "2026-12-01T00:00:00Z",
              shareReference: { url: `https://sers.local/output/${lastCertToken}`, label: "رمز التحقق" },
            };
            const docx = await renderReportWorkVersionDocx(snap, 1);
            lastCertDocxBase64 = docx.toString("base64");
            results.push(
              ok({
                batchId: 701,
                certificates: pre.cleanRows.map((r, i) => ({
                  recipientName: r.name,
                  outputId: 800 + i,
                  outputToken: i === 0 ? lastCertToken : `${lastCertToken}_${i}`,
                  qrUrl: `https://sers.local/output/${i === 0 ? lastCertToken : `${lastCertToken}_${i}`}`,
                  docxBase64: lastCertDocxBase64,
                })),
              }),
            );
            continue;
          }
          if (proc === "domain.output.revoke") {
            results.push(ok({ success: true }));
            continue;
          }
          if (proc === "domain.schoolModules.devInd.list") {
            results.push(ok({ items: [] }));
            continue;
          }
          if (proc === "domain.schoolModules.supVisit.listForSchool") {
            results.push(ok({ items: [] }));
            continue;
          }
          if (proc === "domain.standards.coverageMatrix") {
            results.push(
              ok({
                totalStandards: 11,
                coveredStandards: 1,
                verifiedStandards: 0,
                standardsWithFile: 0,
                coveragePercent: 9,
                verifiedCoveragePercent: 0,
                weightedCoveragePercent: 10,
                rows: [],
              }),
            );
            continue;
          }
          if (proc === "domain.standards.list") {
            results.push(ok([]));
            continue;
          }
          if (proc === "shareGrant.listReusableForPersonal") {
            results.push(ok([]));
            continue;
          }
          if (proc === "userThemes.list" || proc === "pdfTemplates.list" || proc === "portfolio.list") {
            results.push(ok([]));
            continue;
          }
          if (proc === "aiAccess.status") {
            results.push(
              ok({
                available: false,
                requiresSignIn: false,
                dataPolicy: { operations: { extractGradesFromImage: { available: false } } },
              }),
            );
            continue;
          }
          results.push(ok({}));
        }

        res.json(batched ? results : results[0]);
      }),
    );

    const distPublic = resolve("dist/public");
    app.use(express.static(distPublic));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(join(distPublic, "index.html"));
    });

    const server = await new Promise<ReturnType<typeof app.listen>>(resolveServer => {
      const s = app.listen(0, "127.0.0.1", () => resolveServer(s));
    });
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const userDataDir = mkdtempSync(join(tmpdir(), "sers-m7a2-browser-"));
    let browser: Browser | undefined;

    try {
      browser = await puppeteer.launch({
        headless: true,
        userDataDir,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
      });
      const page = await browser.newPage();

      // 1. /modules/diagnostics at 1440px RTL
      await page.setViewport({ width: 1440, height: 900 });
      await page.goto(`${baseUrl}/modules/diagnostics`, { waitUntil: "networkidle0" });
      await page.waitForFunction(
        () => document.body.innerText.includes("القياس القبلي والبعدي المقترن"),
        { timeout: 15_000 },
      );

      await clickButtonByText(page, "معاينة التحليل المقترن");
      await page.waitForFunction(() => document.body.innerText.includes("المقترنون: 2"));

      // Nafs tab -> missing label
      await clickButtonByText(page, "تحليل نافس");
      await page.waitForFunction(() => document.body.innerText.includes("لم تتوفر بيانات"));

      // Exam & Grade Analysis tab -> XLSX RTL export + JSZip check
      await clickButtonByText(page, "المواصفات والدرجات");
      await clickButtonByText(page, "بناء جدول المواصفات وورقة الاختبار");
      await page.waitForFunction(() => document.body.innerText.includes("دليل الاختبارات 2025"));
      await clickButtonByText(page, "تحليل الدرجات وتصدير XLSX");
      await page.waitForFunction(() => document.body.innerText.includes("تم تحليل 2 درجة"));

      assert.ok(lastXlsxBase64.length > 0, "XLSX export must produce base64 bytes");
      const xlsxZip = await JSZip.loadAsync(Buffer.from(lastXlsxBase64, "base64"));
      const sheetXml = await xlsxZip.file("xl/worksheets/sheet1.xml")!.async("string");
      assert.ok(sheetXml.includes('rightToLeft="1"'), "XLSX sheet must be RTL");
      const sharedStrings = xlsxZip.file("xl/sharedStrings.xml")
        ? await xlsxZip.file("xl/sharedStrings.xml")!.async("string")
        : "";
      assert.ok(
        /('|&apos;)=CMD/.test(sheetXml + sharedStrings),
        "Formula injection must be neutralized",
      );

      // Cert batch tab -> DOCX + QR validation
      await clickButtonByText(page, "الشهادات الجماعية");
      await clickButtonByText(page, "فحص ما قبل الإصدار");
      await page.waitForFunction(() => document.body.innerText.includes("فحص ما قبل الإصدار ناجح"));
      await clickButtonByText(page, "إصدار الشهادات مع QR مستقل");
      await page.waitForFunction(() => document.body.innerText.includes("إبطال هذه الشهادة فقط"));

      assert.ok(lastCertDocxBase64.length > 0, "Cert DOCX must be generated");
      const certBuf = Buffer.from(lastCertDocxBase64, "base64");
      const certStructure = await validateDocxStructure(certBuf);
      assert.equal(certStructure.valid, true);
      const inspectedCert = await inspectNativeDocx(certBuf);
      assert.ok(inspectedCert.decodedQr.some(qr => qr?.includes(`/output/${lastCertToken}`) ?? false));

      // 360px & 390px mobile RTL checks on /modules/diagnostics
      for (const width of [360, 390]) {
        await page.setViewport({ width, height: 800 });
        const noOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 2,
        );
        assert.equal(noOverflow, true, `Mobile ${width}px must not overflow horizontally on /modules/diagnostics`);
      }

      // 2. /performance-evidence -> 4.90 reload hydration + O009 non-teacher disclaimer
      await page.setViewport({ width: 1440, height: 900 });
      await page.goto(`${baseUrl}/performance-evidence`, { waitUntil: "networkidle0" });
      await page.waitForFunction(
        () => document.body.innerText.includes("4.90 من 5") || document.body.innerText.includes("4.9 من 5"),
        { timeout: 15_000 },
      );

      // Go back to role selection screen to verify O009 badge on non-teacher role cards
      await clickButtonByText(page, "تغيير الوظيفة");
      await page.waitForFunction(() => document.body.innerText.includes("نموذج سيرس (O009)"));

      // 3. Visit upgraded legacy pages at 390px & 1440px RTL
      for (const routeCheck of [
        { path: "/grade-analysis", marker: "ADJ-02" },
        { path: "/treatment-plans", marker: "SPED-IEP" },
        { path: "/exams", marker: "دليل الاختبارات 2025" },
        { path: "/certificates", marker: "CERT-BATCH" },
      ]) {
        await page.setViewport({ width: 1440, height: 900 });
        await page.goto(`${baseUrl}${routeCheck.path}`, { waitUntil: "networkidle0" });
        await page.waitForFunction(
          (m: string) => document.body.innerText.includes(m),
          { timeout: 15_000 },
          routeCheck.marker,
        );
        await page.setViewport({ width: 390, height: 844 });
        const okOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 2,
        );
        assert.equal(okOverflow, true, `Mobile 390px overflow on ${routeCheck.path}`);
      }
    } finally {
      if (browser) await browser.close();
      server.close();
      rmSync(userDataDir, { recursive: true, force: true });
    }
  },
);

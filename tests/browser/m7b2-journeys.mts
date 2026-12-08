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
  buildTrainingKitDeckInput,
  buildTrainingKitSnapshot,
  computeInventoryTransition,
  computeSurveyMetrics,
  resolveSafetyEvidenceAssetId,
  stripSecretKeysDeep,
  SupportValidationError,
  type InventoryBalanceState,
} from "../../shared/m7b-support-contracts";
import { exportStructuredPptx } from "../../server/pptx-exporter";
import { renderReportWorkVersionDocx } from "../../server/work-version-docx-renderer";
import { exportStructuredXlsx } from "../../server/xlsx-exporter";

const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });

const errJson = (code: string, httpStatus: number, message: string) => ({
  error: superjson.serialize({
    message,
    code: httpStatus,
    data: { code, httpStatus },
  }),
});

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
  "M7b-2 browser E2E — SupportModulesPage (LAB-INV, LRC-INV, ADM-CORR, SURV-POLL, SAFE-LOG, TRN-KIT), 360/390/1440px RTL, XLSX/DOCX/PPTX",
  { timeout: 150_000 },
  async () => {
    const app = express();
    app.use(express.json({ limit: "6mb" }));

    const invBalances: Record<string, InventoryBalanceState> = {};
    const corrRows: Array<Record<string, unknown>> = [];
    let surveyResponsesCount = 0;
    let kitStored: {
      id: number;
      organizationId: number;
      title: string;
      sessions: number;
      activities: number;
      trainerAnswerKey?: string;
    } | null = null;
    let exportedXlsxBase64 = "";
    let exportedTrainerDocxBase64 = "";
    let exportedLearnerDocxBase64 = "";
    let exportedDeckPptxBase64 = "";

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
                id: 1020,
                openId: "sahl-open-u-dep-sc",
                name: "وكيل الشؤون المدرسية",
                email: "support@sers.test",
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
              ok([{ id: 101, name: "مدرسة السهل التجريبية", role: "admin", status: "active" }]),
            );
            continue;
          }
          if (
            proc === "domain.schoolModules.labInventory.getSummary" ||
            proc === "domain.schoolModules.lrcInventory.getSummary"
          ) {
            const mod = proc.includes("labInventory") ? "LAB-INV" : "LRC-INV";
            const items = Object.entries(invBalances)
              .filter(([k]) => k.startsWith(`${mod}:`))
              .map(([k, st]) => ({
                itemCode: k.split(":")[1],
                availableBalance: st.availableBalance,
              }));
            results.push(
              ok({
                organizationId: 101,
                moduleCode: mod,
                totalItemsCount: items.length,
                totalAvailableBalance: items.reduce((a, b) => a + b.availableBalance, 0),
                items,
              }),
            );
            continue;
          }
          if (
            proc === "domain.schoolModules.labInventory.recordTx" ||
            proc === "domain.schoolModules.lrcInventory.recordTx"
          ) {
            const mod = proc.includes("labInventory") ? "LAB-INV" : "LRC-INV";
            const key = `${mod}:${input.itemCode}`;
            const prev: InventoryBalanceState = invBalances[key] ?? {
              openingBalance: 0,
              restockedQuantity: 0,
              availableBalance: 0,
              reservedQuantity: 0,
              issuedOutQuantity: 0,
              damagedQuantity: 0,
            };
            const next = computeInventoryTransition(prev, input.txType, input.quantity);
            invBalances[key] = next;
            results.push(
              ok({
                itemId: 1,
                moduleCode: mod,
                itemCode: input.itemCode,
                balance: next.availableBalance,
                ...next,
              }),
            );
            continue;
          }
          if (proc === "domain.export.xlsx") {
            const xlsx = await exportStructuredXlsx({
              title: "سجل عهد المختبر والمصادر",
              kind: "inventory-ledger",
              columns: [
                { header: "رمز الصنف", key: "itemCode", width: 20 },
                { header: "الرصيد المتاح", key: "balance", width: 16 },
              ],
              rows: Object.entries(invBalances).map(([k, st]) => ({
                itemCode: k,
                balance: st.availableBalance,
              })),
            });
            exportedXlsxBase64 = xlsx.base64;
            results.push(
              ok({
                base64: xlsx.base64,
                sha256: xlsx.sha256,
                filename: xlsx.filename,
                mimeType: xlsx.mimeType,
                sheetNames: xlsx.sheetNames,
                rowCount: xlsx.rowCount,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.adminCorr.list") {
            results.push(ok({ items: corrRows }));
            continue;
          }
          if (proc === "domain.schoolModules.adminCorr.register") {
            const created = {
              id: corrRows.length + 1,
              registryNumber: input.registryNumber,
              subject: input.subject,
              status: "registered",
            };
            corrRows.push(created);
            results.push(ok(created));
            continue;
          }
          if (proc === "domain.schoolModules.adminCorr.acknowledge") {
            results.push(
              ok({
                id: input.id,
                status: input.archive ? "archived" : "acknowledged",
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.surveyPoll.create") {
            surveyResponsesCount = 0;
            results.push(
              ok({
                id: 501,
                pollId: 501,
                title: input.title,
                isAnonymous: input.anonymous ?? true,
                invitedCount: input.invitedCount ?? null,
                status: "published_open",
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.surveyPoll.submitResponse") {
            surveyResponsesCount += 1;
            results.push(
              ok({
                id: surveyResponsesCount,
                pollId: input.pollId,
                validResponseCount: surveyResponsesCount,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.surveyPoll.close") {
            const metrics = computeSurveyMetrics({
              invitedCount: 12,
              responses: Array.from({ length: surveyResponsesCount }, () => ({
                score: 5,
                isComplete: true,
              })),
            });
            results.push(
              ok({
                id: input.pollId,
                pollId: input.pollId,
                status: "closed_analyzed",
                validResponseCount: metrics.validResponseCount,
                responseRatePercent: metrics.responseRatePercent,
                responseRateLabel: metrics.responseRateLabel,
                respondentsAnonymous: true,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.safetyLog.list") {
            results.push(ok({ items: [] }));
            continue;
          }
          if (proc === "domain.schoolModules.safetyLog.getReadiness") {
            results.push(
              ok({
                openCount: 0,
                closedCount: 1,
                totalCount: 1,
                statusLabel: "مكتملة (1/1)",
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.safetyLog.create") {
            results.push(ok({ id: 701, status: "open", finding: input.finding }));
            continue;
          }
          if (proc === "domain.schoolModules.safetyLog.close") {
            try {
              const assetId = resolveSafetyEvidenceAssetId({
                proofAssetId: input.proofAssetId,
                evidenceAssetId: input.evidenceAssetId,
              });
              results.push(
                ok({
                  id: input.id,
                  status: "closed",
                  proofAssetId: assetId,
                  evidenceAssetId: assetId,
                }),
              );
            } catch (e) {
              if (e instanceof SupportValidationError) {
                results.push(errJson("BAD_REQUEST", 400, e.message));
              } else {
                throw e;
              }
            }
            continue;
          }
          if (proc === "domain.schoolModules.thoughtPlan.create") {
            results.push(
              ok({ id: 801, title: input.title, status: "planned" }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.trainingKit.create") {
            kitStored = {
              id: 901,
              organizationId: 101,
              title: input.title,
              sessions: input.sessions ?? 3,
              activities: input.activities ?? 4,
              trainerAnswerKey: input.trainerAnswerKey,
            };
            results.push(
              ok({
                id: 901,
                kitId: 901,
                title: input.title,
                prgReportExecuted: false,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.trainingKit.exportVariant") {
            assert.ok(kitStored);
            if (input.variant === "TRN-DECK") {
              const deck = buildTrainingKitDeckInput(kitStored);
              const pptx = await exportStructuredPptx(deck);
              exportedDeckPptxBase64 = pptx.base64;
              results.push(
                ok({
                  kitId: kitStored.id,
                  variant: "TRN-DECK",
                  filename: pptx.filename,
                  mimeType: pptx.mimeType,
                  base64: pptx.base64,
                  slideCount: pptx.slideCount,
                }),
              );
              continue;
            }
            const snap = buildTrainingKitSnapshot(kitStored, input.variant);
            const buf = await renderReportWorkVersionDocx(snap, 1);
            const b64 = buf.toString("base64");
            if (input.variant === "TRN-TRAINER") {
              exportedTrainerDocxBase64 = b64;
            } else {
              exportedLearnerDocxBase64 = b64;
            }
            const out = {
              kitId: kitStored.id,
              variant: input.variant,
              filename: `kit-${input.variant}.docx`,
              mimeType:
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              base64: b64,
            };
            results.push(
              ok(
                input.variant === "TRN-LEARNER"
                  ? stripSecretKeysDeep(out, [kitStored.trainerAnswerKey ?? ""])
                  : out,
              ),
            );
            continue;
          }

          results.push(ok(null));
        }

        res.json(batched ? results : results[0]);
      }),
    );

    const distPublic = resolve("dist/public");
    app.use(express.static(distPublic));
    app.use((_req, res) => {
      res.sendFile(join(distPublic, "index.html"));
    });

    const server = await new Promise<ReturnType<typeof app.listen>>(resolveListen => {
      const s = app.listen(0, "127.0.0.1", () => resolveListen(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const userDataDir = mkdtempSync(join(tmpdir(), "sers-m7b2-browser-"));
    let browser: Browser | undefined;

    try {
      browser = await puppeteer.launch({
        headless: true,
        userDataDir,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 1440, height: 900 });

      await page.goto(`${baseUrl}/modules/support`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() =>
        document.body.innerText.includes("وحدات الكادر المساند والعمليات والخدمات"),
      );
      const dir = await page.evaluate(() =>
        document.querySelector("[dir='rtl']")?.getAttribute("dir"),
      );
      assert.equal(dir, "rtl");

      // Tab 1: LAB-INV + XLSX export
      await clickButtonByText(page, "تسجيل حركة المختبر");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم تسجيل حركة المختبر — الرصيد المتاح: 20"),
      );
      await clickButtonByText(page, "تصدير سجل العهد XLSX");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم تصدير سجل العهد XLSX"),
      );
      const xlsxZip = await JSZip.loadAsync(Buffer.from(exportedXlsxBase64, "base64"));
      const sheetXml = await xlsxZip.file("xl/worksheets/sheet1.xml")!.async("string");
      assert.ok(sheetXml.includes('rightToLeft="1"'));
      assert.ok(sheetXml.includes("20"));

      // Tab 2: LRC-INV
      await clickButtonByText(page, "مصادر التعلم (LRC-INV)");
      await clickButtonByText(page, "تسجيل حركة المصادر");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم تسجيل حركة مصادر التعلم — الرصيد المتاح: 10"),
      );

      // Tab 3: ADM-CORR
      await clickButtonByText(page, "المعاملات الإدارية");
      await clickButtonByText(page, "قيد معاملة جديدة");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم قيد المعاملة (IN-1448-042) بنجاح"),
      );
      await clickButtonByText(page, "أرشفة المعاملة");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم استلام وأرشفة المعاملة الإدارية"),
      );

      // Tab 4: SURV-POLL
      await clickButtonByText(page, "الاستبانات المدرسية");
      await clickButtonByText(page, "إنشاء ونشر الاستبانة");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم إنشاء الاستبانة (#501) بنجاح"),
      );
      await clickButtonByText(page, "تسجيل استجابة");
      await clickButtonByText(page, "إغلاق الاستبانة وحساب النتائج");
      await page.waitForFunction(() =>
        document.body.innerText.includes("الاستجابات المعتمدة: 1"),
      );

      // Tab 5: SAFE-LOG & THOUGHT-PLAN
      await clickButtonByText(page, "الأمن والسلامة والتوعية");
      await clickButtonByText(page, "تسجيل ملاحظة سلامة");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم فتح سجل السلامة (#701)"),
      );
      const proofAssetInput = await page.$('input[placeholder="إلزامي عند الإغلاق"]');
      assert.ok(proofAssetInput, "Expected proofAssetId input on SAFE-LOG tab");
      await proofAssetInput.type("777");
      await clickButtonByText(page, "إغلاق الملاحظة بشاهد");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم إغلاق ملاحظة السلامة (#701) بشاهد #777."),
      );
      await clickButtonByText(page, "إنشاء خطة توعية");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم حفظ خطة التوعية الفكرية (#801)"),
      );

      // Tab 6: TRN-KIT 3 variants
      await clickButtonByText(page, "الحقائب التدريبية");
      await clickButtonByText(page, "إنشاء الحقيبة التدريبية");
      await page.waitForFunction(() =>
        document.body.innerText.includes("prgReportExecuted: false"),
      );
      await clickButtonByText(page, "تصدير نسخة المدرب (DOCX)");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم تصدير نسخة TRN-TRAINER"),
      );
      await clickButtonByText(page, "تصدير نسخة المتدرب (DOCX)");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم تصدير نسخة TRN-LEARNER"),
      );
      await clickButtonByText(page, "تصدير العرض التقديمي (PPTX)");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم تصدير نسخة TRN-DECK"),
      );

      // Verify TRN-TRAINER DOCX vs TRN-LEARNER DOCX vs TRN-DECK PPTX
      const trainerBuf = Buffer.from(exportedTrainerDocxBase64, "base64");
      const trainerCheck = await validateDocxStructure(trainerBuf);
      assert.equal(trainerCheck.valid, true);
      const trainerInspect = await inspectNativeDocx(trainerBuf);
      assert.ok(trainerInspect.text.includes("SECRET_KIT_KEY_1448"));

      const learnerBuf = Buffer.from(exportedLearnerDocxBase64, "base64");
      const learnerCheck = await validateDocxStructure(learnerBuf);
      assert.equal(learnerCheck.valid, true);
      const learnerInspect = await inspectNativeDocx(learnerBuf);
      assert.equal(learnerInspect.text.includes("SECRET_KIT_KEY_1448"), false);

      const pptxZip = await JSZip.loadAsync(Buffer.from(exportedDeckPptxBase64, "base64"));
      const slides = Object.keys(pptxZip.files).filter(f =>
        /^ppt\/slides\/slide\d+\.xml$/i.test(f),
      );
      assert.ok(slides.length >= 4);
      for (const s of slides) {
        const xml = await pptxZip.file(s)!.async("string");
        assert.equal(xml.includes("SECRET_KIT_KEY_1448"), false);
      }

      // Responsive 360px & 390px overflow checks
      for (const width of [360, 390]) {
        await page.setViewport({ width, height: 800 });
        const noOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 2,
        );
        assert.equal(
          noOverflow,
          true,
          `Mobile ${width}px must not overflow horizontally on /modules/support`,
        );
      }
    } finally {
      if (browser) await browser.close();
      await new Promise<void>(r => server.close(() => r()));
      rmSync(userDataDir, { recursive: true, force: true });
    }
  },
);

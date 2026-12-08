import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import express, { type Request, type Response } from "express";
import puppeteer, { type Browser, type Page } from "puppeteer";
import superjson from "superjson";
import {
  inspectNativeDocx,
  validateDocxStructure,
} from "../../scripts/output-acceptance-helpers";
import {
  buildSingleChildFamilySummary,
  buildSpedAiSuggestionDraft,
  computeChildObservationProgress,
  computeGiftedNominationMetrics,
  evaluateBehaviorCase1447,
  normalizeSpedIepInput,
  SpecialistConflictError,
  SpecialistValidationError,
} from "../../shared/m7b-specialist-contracts";
import type { ModuleRecordFrozenSnapshot } from "../../shared/school-modules-contracts";
import { renderReportWorkVersionDocx } from "../../server/work-version-docx-renderer";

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
  "M7b-1 browser E2E — SpecialistModulesPage (BEH-CASE, OBS-CHILD, SPED-IEP + Form 18 + AI approval, GIFT-NOM), TreatmentPlan link, 360/390/1440px RTL & DOCX",
  { timeout: 150_000 },
  async () => {
    const app = express();
    app.use(express.json({ limit: "6mb" }));

    let behCount = 0;
    const behStudents = new Set<string>();
    const kgRecords: Array<{
      id: number;
      organizationId: number;
      moduleCode: string;
      studentAliasCode: string;
      payloadJson: Record<string, unknown>;
    }> = [];
    const spedList: Array<Record<string, unknown>> = [];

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
                id: 1010,
                openId: "sahl-open-u-csl",
                name: "أ. منى الشهري",
                email: "specialist@sers.test",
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
          if (proc === "domain.reportDraft.get") {
            results.push(ok(null));
            continue;
          }
          if (proc === "domain.schoolModules.pdpl.principalAggregate") {
            results.push(
              ok({
                organizationId: 101,
                totalSchoolStudents: 320,
                incidentsCount: behCount,
                uniqueStudentsCount: behStudents.size,
                totalIncidents: behCount,
                uniqueStudents: behStudents.size,
                healthNoticesCount: 0,
                kgObservationsCount: kgRecords.length,
                spedCasesCount: spedList.length,
                pdplAnonymized: true,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.behaviorCase.create") {
            behCount += 1;
            behStudents.add(String(input.studentCode));
            const evalRes = evaluateBehaviorCase1447({
              ruleBook: input.ruleBook,
              incidentType: input.incidentType,
            });
            results.push(
              ok({
                id: behCount,
                organizationId: input.organizationId,
                moduleCode: "BEH-CASE",
                studentCode: input.studentCode,
                ruleBook: evalRes.ruleBook,
                incidentType: evalRes.incidentType,
                status: evalRes.status,
                disciplineActionBlocked: evalRes.disciplineActionBlocked,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.behaviorCase.logEvent") {
            results.push(
              ok({
                deduplicated: false,
                eventId: 1,
                recordId: input.recordId,
                eventType: input.eventType,
                status: "classified",
                disciplineActionBlocked: false,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.healthNotice.create") {
            results.push(
              ok({
                id: 50,
                organizationId: input.organizationId,
                moduleCode: "HEALTH-NOTICE",
                studentCode: input.studentCode,
                status: "active_confidential",
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.kgObservation.create") {
            const progress = computeChildObservationProgress(input.indicators);
            const recId = kgRecords.length + 1;
            kgRecords.push({
              id: recId,
              organizationId: input.organizationId,
              moduleCode: "OBS-CHILD",
              studentAliasCode: input.childCode,
              payloadJson: { indicators: progress.indicators },
            });
            results.push(
              ok({
                id: recId,
                organizationId: input.organizationId,
                moduleCode: "OBS-CHILD",
                childCode: input.childCode,
                ...progress,
                revision: 1,
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.kgObservation.exportFamilySummary") {
            results.push(
              ok(
                buildSingleChildFamilySummary({
                  organizationId: input.organizationId,
                  childCode: input.childCode,
                  records: kgRecords,
                }),
              ),
            );
            continue;
          }
          if (proc === "domain.schoolModules.spedIep.create") {
            try {
              const normalized = normalizeSpedIepInput({
                track: input.track,
                familySummary: input.familySummary,
                model18Fields: input.model18Fields,
              });
              const item = {
                id: spedList.length + 1,
                organizationId: input.organizationId,
                moduleCode: "SPED-IEP",
                studentCode: input.studentCode,
                track: normalized.track,
                familySummary: input.familySummary ?? null,
                model18Fields: normalized.model18Fields,
                isolatedFromDevInd: true,
              };
              spedList.push(item);
              results.push(ok(item));
            } catch (e) {
              if (e instanceof SpecialistValidationError) {
                results.push(errJson("BAD_REQUEST", 400, e.message));
              } else {
                throw e;
              }
            }
            continue;
          }
          if (proc === "domain.schoolModules.spedIep.list") {
            results.push(ok({ items: spedList }));
            continue;
          }
          if (proc === "domain.schoolModules.spedIep.suggestAiDraft") {
            const draft = buildSpedAiSuggestionDraft({
              track: "early_intervention_m18",
              focusArea: input.focusArea,
              goalsCount: input.goalsCount,
            });
            results.push(ok({ eventId: 91, recordId: input.recordId, ...draft }));
            continue;
          }
          if (proc === "domain.schoolModules.spedIep.approveAiDraft") {
            results.push(
              ok({
                recordId: input.recordId,
                eventId: input.eventId,
                approved: true,
                approvedBySpecialistUserId: 1010,
                status: "specialist_approved",
              }),
            );
            continue;
          }
          if (proc === "domain.schoolModules.gifted.createNomination") {
            try {
              const metrics = computeGiftedNominationMetrics({
                nominees: input.nominees,
                participants: input.participants ?? [],
                winners: input.winners ?? [],
              });
              results.push(
                ok({
                  id: 301,
                  organizationId: input.organizationId,
                  workItemId: input.workItemId ?? null,
                  opportunityKey: "opp-ui",
                  ...metrics,
                }),
              );
            } catch (e) {
              if (e instanceof SpecialistConflictError) {
                results.push(errJson("CONFLICT", 409, e.message));
              } else {
                throw e;
              }
            }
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

    const userDataDir = mkdtempSync(join(tmpdir(), "sers-m7b1-browser-"));
    let browser: Browser | undefined;

    try {
      browser = await puppeteer.launch({
        headless: true,
        userDataDir,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 1440, height: 900 });

      // 1. Navigate to /modules/specialist
      await page.goto(`${baseUrl}/modules/specialist`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() =>
        document.body.innerText.includes("حماية بيانات القاصرين (PDPL)"),
      );
      const dir = await page.evaluate(() => {
        const el = document.querySelector("[dir='rtl']");
        return el?.getAttribute("dir");
      });
      assert.equal(dir, "rtl");

      // Tab 1: BEH-CASE 1447H + PDPL Aggregate
      await clickButtonByText(page, "تسجيل الحالة السلوكية");
      await page.waitForFunction(() =>
        document.body.innerText.includes("الإجراء التأديبي محظور"),
      );
      await clickButtonByText(page, "تصنيف الغياب (بدون عذر)");
      await page.waitForFunction(() =>
        document.body.innerText.includes("تم تصنيف الغياب ورفع قيد الإجراء التأديبي"),
      );
      await page.waitForFunction(() =>
        document.body.innerText.includes("320"),
      );

      // Tab 2: OBS-CHILD 3-state & single-child summary
      await clickButtonByText(page, "ملاحظة رياض الأطفال");
      await clickButtonByText(page, "حفظ الملاحظة النمائية");
      await page.waitForFunction(() => document.body.innerText.includes("1/2 (50%)"));
      await clickButtonByText(page, "تصدير ملخص الأسرة (طفل واحد فقط)");
      await page.waitForFunction(() =>
        document.body.innerText.includes("ملخص متابعة الطفل (KG-01)"),
      );

      // Tab 3: SPED-IEP LD vs Model-18 + AI draft approval
      await clickButtonByText(page, "التربية الخاصة (SPED-IEP)");
      await page.waitForFunction(() =>
        document.body.innerText.includes("model18Fields = null"),
      );
      await clickButtonByText(page, "حفظ البرنامج التربوي الفردي");
      await page.waitForFunction(() =>
        document.body.innerText.includes("معزولاً عن DEV-IND"),
      );

      // Switch select to early_intervention_m18
      await page.select("select[aria-label='المسار التخصصي']", "early_intervention_m18");
      await page.waitForFunction(() =>
        document.body.innerText.includes("حقول نموذج 18 للتدخل المبكر (نشطة لهذا المسار فقط)"),
      );
      await clickButtonByText(page, "حفظ البرنامج التربوي الفردي");
      await clickButtonByText(page, "اقتراح أهداف بالذكاء الاصطناعي (مسودة)");
      await page.waitForFunction(() =>
        document.body.innerText.includes("بانتظار اعتماد المختص"),
      );
      await clickButtonByText(page, "اعتماد المختص");
      await page.waitForFunction(() =>
        document.body.innerText.includes("معتمد من المختص"),
      );

      // Tab 4: GIFT-NOM 3 stages
      await clickButtonByText(page, "رعاية الموهوبين (GIFT-NOM)");
      await clickButtonByText(page, "اعتماد المراحل وحساب النسب");
      await page.waitForFunction(() =>
        document.body.innerText.includes("75%") && document.body.innerText.includes("33.3%"),
      );

      // Responsive 360px & 390px checks
      for (const width of [360, 390]) {
        await page.setViewport({ width, height: 800 });
        const noOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 2,
        );
        assert.equal(
          noOverflow,
          true,
          `Mobile ${width}px must not overflow horizontally on /modules/specialist`,
        );
      }

      // 2. /treatment-plans -> link to /modules/specialist?tab=sped-iep
      await page.setViewport({ width: 1440, height: 900 });
      await page.goto(`${baseUrl}/treatment-plans`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() =>
        document.body.innerText.includes("فتح وحدة التربية الخاصة (SPED-IEP)"),
      );
      await clickButtonByText(page, "فتح وحدة التربية الخاصة (SPED-IEP)");
      await page.waitForFunction(() =>
        window.location.pathname === "/modules/specialist",
      );

      // 3. Verify DOCX RTL export artifact integrity
      const frozenSnapshot: ModuleRecordFrozenSnapshot = {
        schemaVersion: 1,
        kind: "module_record",
        moduleCode: "GIFT-NOM",
        moduleTitleAr: "سجل ورعاية الموهوبين",
        work: { id: 301, title: "أولمبياد الإبداع", ownerType: "organization", ownerOrganizationId: 101 },
        sections: [{ title: "نتائج المشاركة", items: ["المرشحون: 4", "المشاركون: 3 (75%)", "الفائزون: 1 (33.3%)"] }],
        capturedAt: new Date().toISOString(),
        shareReference: { url: "https://sers.local/output/m7b1_gift_qr_token_1234567890", label: "رمز التحقق" },
      };
      const docxBuf = await renderReportWorkVersionDocx(frozenSnapshot, 1);
      const docxCheck = await validateDocxStructure(docxBuf);
      assert.equal(docxCheck.valid, true);
      const inspected = await inspectNativeDocx(docxBuf);
      assert.ok(
        inspected.decodedQr.some(qr => qr?.includes("m7b1_gift_qr_token_1234567890") ?? false),
      );
    } finally {
      if (browser) await browser.close();
      await new Promise<void>(r => server.close(() => r()));
      rmSync(userDataDir, { recursive: true, force: true });
    }
  },
);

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
import type { ModuleRecordFrozenSnapshot } from "../../shared/school-modules-contracts";
import { renderReportWorkVersionDocx } from "../../server/work-version-docx-renderer";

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

async function setInputByLabel(page: Page, labelText: string, value: string) {
  await page.evaluate(
    (lbl: string, nextVal: string) => {
      const labels = Array.from(document.querySelectorAll("label"));
      const target = labels.find(l => (l.textContent ?? "").includes(lbl));
      const input = target?.querySelector("input, textarea") as
        | HTMLInputElement
        | HTMLTextAreaElement
        | null;
      if (!input) throw new Error(`Input for label not found: ${lbl}`);
      const proto =
        input instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter?.call(input, nextVal);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    labelText,
    value,
  );
}

test(
  "M7a-1 browser E2E — LeadershipOpsPage (360px/1440px RTL), Catalog 12-6 ADJ-07 block & module_record DOCX/QR",
  { timeout: 120_000 },
  async () => {
    const app = express();
    app.use(express.json({ limit: "4mb" }));

    let opSummary = {
      planId: 10,
      title: "الخطة التشغيلية للعام 1448هـ",
      dueProgramsCount: 0,
      executedProgramsCount: 0,
      uniqueProgramsCount: 0,
      completionPercent: null as number | null,
      scheduleCompletionLabel: "غير محسوبة",
      safetyReadiness: {
        openCount: 0,
        closedCount: 0,
        totalCount: 0,
        statusLabel: "لا توجد ملاحظات سلامة مفتوحة",
      },
    };
    let waitDutyStatus = "assigned";
    let currPublishedDate = "2026-10-18";
    let currDraftDate = "2026-10-18";
    let currNotice: string | null = null;
    let meetingVersions = 0;

    app.all("/api/trpc/:paths", (req: Request, res: Response) => {
      const paths = String(req.params.paths).split(",");
      const batched = req.query.batch === "1";
      let rawInputs: Record<string, any> = {};
      if (req.method === "GET") {
        const q = req.query.input;
        if (typeof q === "string") rawInputs = JSON.parse(q);
      } else {
        rawInputs = req.body ?? {};
      }

      const results = paths.map((proc: string, idx: number) => {
        const rawEntry = batched ? rawInputs?.[String(idx)] : rawInputs;
        const input =
          rawEntry && typeof rawEntry === "object" && "json" in rawEntry
            ? superjson.deserialize(rawEntry)
            : rawEntry;

        if (proc === "auth.me") {
          return ok({ id: 1007, openId: "m7a1-prin", name: "أ. عبدالله الشهري", email: "prin@sers.test", role: "user" });
        }
        if (proc === "auth.browserStorageKey") {
          return ok({ key: "a".repeat(64), scope: "b".repeat(64) });
        }
        if (proc === "domain.organization.listMine") {
          return ok([{ id: 101, name: "مدرسة السهل التجريبية", role: "owner", status: "active" }]);
        }
        if (proc === "domain.scopeGuards.status") {
          return ok({
            excluded: ["ADJ-01", "ADJ-02", "ADJ-03", "ADJ-04", "ADJ-05", "ADJ-06", "ADJ-07"],
            deferred: ["ADJ-05", "ADJ-06"],
            card12_6: "blocked",
            livePaymentsAllowed: false,
            boundaries: [],
          });
        }
        if (proc === "domain.roleDiscovery.principalHub") {
          return ok({
            organizationId: 101,
            sections: [
              { key: "self_evaluation", title: "التقويم الذاتي", route: "/self-evaluation", countLabel: "1/1", openCount: 0, totalCount: 1 },
              { key: "improvement_plan", title: "خطة التحسين", route: "/self-evaluation#improvement", countLabel: "1/2", openCount: 1, totalCount: 2 },
              { key: "operational_plan", title: "الخطة التشغيلية", route: "/modules/leadership?tab=operate", countLabel: "1/1", openCount: 1, totalCount: 1 },
              { key: "assignments", title: "التكليفات", route: "/account", countLabel: "2/2", openCount: 2, totalCount: 2 },
              { key: "committees_minutes", title: "اللجان والمحاضر", route: "/modules/leadership?tab=minutes", countLabel: "1/1", openCount: 0, totalCount: 1 },
              { key: "execution_followup", title: "متابعة التنفيذ", route: "/reviews", countLabel: "1/3", openCount: 1, totalCount: 3 },
            ],
          });
        }
        if (proc === "domain.roleDiscovery.list") {
          return ok({
            groups: [
              {
                rolePackId: "principal",
                titleAr: "مدير / مديرة المدرسة",
                assignmentId: null,
                items: [
                  {
                    id: "module:10",
                    sourceKind: "module_record",
                    assignment: null,
                    rolePackId: "principal",
                    workType: "module_record",
                    moduleCode: "SCH-OPERATE",
                    title: "الخطة التشغيلية للعام 1448هـ",
                    titleAr: "الخطة التشغيلية للعام 1448هـ",
                    route: "/modules/leadership?tab=operate",
                    routePath: "/modules/leadership?tab=operate",
                    dueDate: null,
                    status: "draft",
                    denominatorBadge: "2/3",
                    priorityRank: 1,
                  },
                ],
              },
            ],
          });
        }
        if (proc === "domain.schoolModules.operationalPlan.getSummary") {
          return ok(opSummary);
        }
        if (proc === "domain.schoolModules.operationalPlan.linkProgram") {
          opSummary = {
            ...opSummary,
            uniqueProgramsCount: 1,
            dueProgramsCount: 1,
            executedProgramsCount: 0,
            completionPercent: 0,
            scheduleCompletionLabel: "0%",
          };
          return ok({ id: 10, ...opSummary });
        }
        if (proc === "domain.schoolModules.meetingMinutes.create") {
          return ok({
            id: 21,
            title: input.title,
            attendancePercent: 60,
            decisions: [],
            schoolName: "مدرسة السهل التجريبية",
          });
        }
        if (proc === "domain.schoolModules.meetingMinutes.approve") {
          meetingVersions += 1;
          return ok({ id: 21, versionNumber: meetingVersions, status: "approved", attendancePercent: 60, title: "اجتماع لجنة التميز والجودة" });
        }
        if (proc === "domain.schoolModules.meetingMinutes.get") {
          return ok({
            id: 21,
            title: "اجتماع لجنة التميز والجودة",
            attendancePercent: 60,
            frozenVersions: meetingVersions > 0 ? [{ versionNumber: 1 }] : [],
          });
        }
        if (proc === "domain.schoolModules.curriculumPlan.publish") {
          currPublishedDate = "2026-10-18";
          currDraftDate = "2026-10-18";
          return ok({ id: 31, versionId: 101, publishedVersionId: 101, openDraftId: 32, holidayWarning: true });
        }
        if (proc === "domain.schoolModules.calendar.shiftHoliday") {
          currDraftDate = input.newDate || "2026-10-25";
          currNotice = `تم ترحيل موعد الأسبوع 5 إلى ${currDraftDate} في المسودة المفتوحة`;
          return ok({ shiftedDraftCount: 1, preservedPublishedVersionCount: 1 });
        }
        if (proc === "domain.schoolModules.curriculumPlan.get") {
          return ok({
            id: 31,
            title: "توزيع منهج لغتي",
            publishedVersion: { id: 101, versionNumber: 1, weeks: [{ week: 5, date: currPublishedDate }] },
            openDraft: { id: 32, weeks: [{ week: 5, date: currDraftDate }], calendarChangeNotice: currNotice, shiftNotice: currNotice },
          });
        }
        if (proc === "domain.schoolModules.waitDuty.list") {
          return ok({
            items: [{ id: 41, day: "Sunday", period: 3, classRoom: "6/أ", status: waitDutyStatus }],
          });
        }
        if (proc === "domain.schoolModules.waitDuty.submitExecution") {
          waitDutyStatus = "submitted";
          return ok({ id: 1, reportId: 501, dutyId: 41, status: "submitted", executionCount: 1, activityTitle: input.activityTitle || "نشاط", summary: "تم" });
        }
        return ok({});
      });

      res.json(batched ? results : results[0]);
    });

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
    const userDataDir = mkdtempSync(join(tmpdir(), "sers-m7a1-browser-"));
    let browser: Browser | undefined;

    try {
      browser = await puppeteer.launch({
        headless: true,
        userDataDir,
        args: ["--no-sandbox", "--disable-setuid-sandbox"],
      });
      const page = await browser.newPage();
      await page.setViewport({ width: 1440, height: 900 });
      await page.goto(`${baseUrl}/modules/leadership`, { waitUntil: "networkidle0" });
      await page.waitForFunction(
        () => document.body.innerText.includes("مداخل قيادة المدرسة الستة"),
        { timeout: 15_000 },
      );

      // Verify 6 explicit Arabic principal entries & ADJ-01..07
      const hubText = await page.evaluate(() => ({
        dir: document.documentElement.getAttribute("dir") || getComputedStyle(document.body).direction,
        text: document.body.innerText,
      }));
      assert.equal(hubText.dir, "rtl");
      for (const label of ["التقويم الذاتي", "خطة التحسين", "الخطة التشغيلية", "التكليفات", "اللجان والمحاضر", "متابعة التنفيذ"]) {
        assert.ok(hubText.text.includes(label), `Missing principal entry: ${label}`);
      }
      assert.ok(hubText.text.includes("ADJ-07"));

      // Operational plan tab
      await clickButtonByText(page, "الخطة التشغيلية");
      await page.waitForFunction(() => document.body.innerText.includes("غير محسوبة"));
      await setInputByLabel(page, "اسم البرنامج", "نادي القراءة");
      await clickButtonByText(page, "ربط برنامج بالأهداف");
      await page.waitForFunction(() => document.body.innerText.includes("عدد البرامج الفريدة: 1"));

      // Calendar tab: publish + shiftHoliday
      await clickButtonByText(page, "التقويم والمناهج");
      await clickButtonByText(page, "نشر نسخة ثابتة وفتح مسودة");
      await page.waitForFunction(() => document.body.innerText.includes("النسخة المنشورة (ثابتة)"));
      await clickButtonByText(page, "ترحيل إجازة للمسودات المفتوحة");
      await page.waitForFunction(() => document.body.innerText.includes("2026-10-25"));

      // Wait duty tab
      await clickButtonByText(page, "سجل الانتظار");
      await clickButtonByText(page, "توثيق التنفيذ");
      await page.waitForFunction(() => document.body.innerText.includes("تم التوثيق"));

      // 360px mobile viewport RTL overflow check
      await page.setViewport({ width: 360, height: 800 });
      const mobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 2,
      );
      assert.equal(mobileOverflow, true, "Mobile 360px viewport must not overflow horizontally");

      // Catalog 12-6 blocked check
      await page.setViewport({ width: 1440, height: 900 });
      await page.goto(`${baseUrl}/catalog`, { waitUntil: "networkidle0" });
      await page.waitForFunction(() => document.body.innerText.includes("تصدير تقارير نظام نور"));
      const card12_6State = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll("article"));
        const target = cards.find(c => (c.textContent ?? "").includes("تصدير تقارير نظام نور"));
        if (!target) return null;
        return {
          text: target.textContent ?? "",
          hasActiveButton: Array.from(target.querySelectorAll("button")).some(b => !b.disabled),
        };
      });
      if (!card12_6State) throw new Error("Catalog card 12-6 must exist");
      assert.equal(card12_6State.hasActiveButton, false, "Card 12-6 must never render an active button");
      assert.ok(card12_6State.text.includes("ADJ-07"));

      // module_record DOCX + QR verification
      const snap: ModuleRecordFrozenSnapshot = {
        schemaVersion: 1,
        kind: "module_record",
        moduleCode: "SCH-OPERATE",
        moduleTitleAr: "الخطة التشغيلية السنوية",
        work: { id: 10, title: "خطة 1448هـ", ownerType: "organization", ownerOrganizationId: 101 },
        denominatorSummary: { label: "الإنجاز", numerator: 2, denominator: 3, badge: "2/3", percent: 66.7 },
        sections: [{ title: "الأهداف", items: ["رفع القراءة"] }],
        tables: [{ title: "البرامج", headers: ["البرنامج", "الحالة"], rows: [["نادي القراءة", "منفذ"]] }],
        capturedAt: "2026-12-01T00:00:00Z",
        shareReference: { url: "https://sers.local/output/m7a1_browser_qr_token_1234567890", label: "رمز التحقق" },
      };
      const docx = await renderReportWorkVersionDocx(snap, 1);
      const structure = await validateDocxStructure(docx, { expectCantSplit: true, expectTableHeader: true });
      assert.equal(structure.valid, true);
      const inspected = await inspectNativeDocx(docx);
      assert.ok(inspected.decodedQr.includes("https://sers.local/output/m7a1_browser_qr_token_1234567890"));
    } finally {
      if (browser) await browser.close();
      server.close();
      rmSync(userDataDir, { recursive: true, force: true });
    }
  },
);

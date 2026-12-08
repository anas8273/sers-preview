import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import express, { type Request, type Response } from "express";
import type { Browser, Page } from "puppeteer";
import superjson from "superjson";
import { launchLoopbackBrowser } from "./loopback-browser.mts";
import { TEAM_PACK_LIST } from "../../shared/role-pack-registry";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../../shared/saudi-standards-packs";
import { TEACHER_PERFORMANCE_MODEL } from "../../shared/teacher-performance-model";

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
  "M8-1 browser E2E — RoleDiscoveryHub on /, /discovery, /reports/assistant, /catalog (87 M8 badges), /account (ORD-ASSIGN + saveReportIdentity), /performance-evidence (موثق تربوياً)",
  { timeout: 180_000 },
  async () => {
    const app = express();
    app.use(express.json({ limit: "6mb" }));

    let savedReportIdentityPayload: Record<string, unknown> | null = null;
    let createdAssignmentPayload: Record<string, unknown> | null = null;
    const assignmentsList: Array<Record<string, unknown>> = [];

    const orgList = [
      {
        id: 101,
        name: "مدرسة السهل التجريبية",
        status: "active",
        role: "owner",
        reportIdentity: {
          version: "1",
          schoolName: "مدرسة السهل التجريبية",
          schoolPrincipal: "أ. عبدالله الشهري",
          ministryLogo: true,
        },
        educationOffice: "تعليم السهل",
      },
    ];

    const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
    );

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
        for (let idx = 0; idx < paths.length; idx++) {
          const procPath = paths[idx]!;
          const rawEntry = batched ? rawInputs[String(idx)] : rawInputs;
          const input =
            rawEntry && typeof rawEntry === "object" && "json" in rawEntry
              ? superjson.deserialize(rawEntry)
              : rawEntry;

          if (procPath === "auth.me") {
            results.push(
              ok({
                id: 1007,
                openId: "sahl-open-u-prin",
                name: "أ. عبدالله الشهري",
                email: "prin@sahl.test",
                role: "user",
              }),
            );
          } else if (procPath === "auth.browserStorageKey") {
            results.push(ok({ key: "a".repeat(64), scope: "b".repeat(64) }));
          } else if (procPath === "account.overview") {
            results.push(
              ok({
                user: { id: 1007, name: "أ. عبدالله الشهري", email: "prin@sahl.test" },
                schools: [
                  {
                    id: 101,
                    name: "مدرسة السهل التجريبية",
                    role: "owner",
                    status: "active",
                    membershipId: 1,
                    reportIdentity: orgList[0]!.reportIdentity,
                    educationOffice: "تعليم السهل",
                  },
                ],
              }),
            );
          } else if (procPath === "account.academicYears") {
            results.push(ok([]));
          } else if (procPath === "account.members") {
            results.push(
              ok([
                {
                  id: 1,
                  userId: 1007,
                  name: "أ. عبدالله الشهري",
                  role: "owner",
                  status: "active",
                  invitationAccepted: true,
                },
                {
                  id: 2,
                  userId: 1002,
                  name: "أ. سارة الحربي",
                  role: "member",
                  status: "active",
                  invitationAccepted: true,
                },
              ]),
            );
          } else if (procPath === "account.saveReportIdentity") {
            savedReportIdentityPayload = input as Record<string, unknown>;
            results.push(
              ok({
                organizationId: 101,
                schoolName: String((input as any)?.schoolName ?? "مدرسة السهل التجريبية"),
                schoolPrincipal: String((input as any)?.schoolPrincipal ?? "أ. عبدالله الشهري"),
                reportPreparer: "",
                educationOffice: String((input as any)?.educationOffice ?? "تعليم السهل"),
                ministryLogo: Boolean((input as any)?.ministryLogo),
                reportIdentity: {
                  version: "1",
                  schoolName: String((input as any)?.schoolName ?? "مدرسة السهل التجريبية"),
                  schoolPrincipal: String((input as any)?.schoolPrincipal ?? "أ. عبدالله الشهري"),
                },
              }),
            );
          } else if (procPath === "assignment.listByOrg" || procPath === "assignment.listMine") {
            results.push(ok(assignmentsList));
          } else if (procPath === "assignment.create") {
            createdAssignmentPayload = input as Record<string, unknown>;
            const created = {
              id: assignmentsList.length + 1,
              organizationId: 101,
              organizationName: "مدرسة السهل التجريبية",
              assigneeUserId: Number((input as any)?.assigneeUserId ?? 1002),
              assigneeName: "أ. سارة الحربي",
              rolePackId: String((input as any)?.rolePackId ?? "gifted-coordinator"),
              rolePackTitleAr: "منسق / منسقة الموهبة",
              title: String((input as any)?.title ?? "تكليف الموهبة"),
              decisionNumber: String((input as any)?.decisionNumber ?? "DEC-1448-12"),
              startsAt: "2026-09-01",
              endsAt: "2026-12-25",
              status: "active",
              effectiveStatus: "active",
            };
            assignmentsList.push(created);
            results.push(ok(created));
          } else if (procPath === "domain.organization.listMine") {
            results.push(ok(orgList));
          } else if (procPath === "domain.roleDiscovery.principalHub") {
            results.push(
              ok({
                organizationId: 101,
                sections: [
                  { key: "self_evaluation", title: "التقويم الذاتي", route: "/self-evaluation", countLabel: "1/2", openCount: 1, totalCount: 2 },
                  { key: "improvement_plan", title: "خطة التحسين", route: "/self-evaluation#improvement", countLabel: "2/4", openCount: 2, totalCount: 4 },
                  { key: "operational_plan", title: "الخطة التشغيلية", route: "/modules/leadership?tab=operate", countLabel: "1/1", openCount: 1, totalCount: 1 },
                  { key: "assignments", title: "التكليفات", route: "/account", countLabel: "2/3", openCount: 2, totalCount: 3 },
                  { key: "committees_minutes", title: "اللجان والمحاضر", route: "/modules/leadership?tab=minutes", countLabel: "1/2", openCount: 1, totalCount: 2 },
                  { key: "execution_followup", title: "متابعة التنفيذ", route: "/reviews", countLabel: "3/5", openCount: 3, totalCount: 5 },
                ],
              }),
            );
          } else if (procPath === "domain.roleDiscovery.list") {
            results.push(
              ok({
                groups: [
                  {
                    rolePackId: "principal",
                    titleAr: "مدير / مديرة المدرسة",
                    assignmentId: null,
                    standardsStatus: {
                      referenceStatus: "reference_unverified",
                      sourceNoteAr: "نموذج سيرس — غير موثق بإصدار رسمي مؤرخ (O009)",
                      version: "unverified-o009",
                    },
                    items: [
                      {
                        id: "work:101",
                        sourceKind: "work_item",
                        assignment: null,
                        rolePackId: "principal",
                        workType: "report",
                        moduleCode: "SCH-OPERATE",
                        title: "الخطة التشغيلية للمدرسة",
                        titleAr: "الخطة التشغيلية للمدرسة",
                        route: "/modules/leadership?tab=operate",
                        routePath: "/modules/leadership?tab=operate",
                        dueDate: null,
                        status: "draft",
                        denominatorBadge: "1/2",
                        priorityRank: 1,
                      },
                    ],
                  },
                ],
              }),
            );
          } else if (procPath === "domain.roleDiscovery.teams") {
            results.push(
              ok({
                teams: TEAM_PACK_LIST.map(t => ({
                  teamId: t.id,
                  code: t.code,
                  titleAr: t.titleAr,
                  descriptionAr: t.descriptionAr,
                  route: t.route,
                  organizationId: 101,
                  organizationName: "مدرسة السهل التجريبية",
                  isLead: true,
                  ownerBoundaryAr: t.ownerBoundaryAr,
                  moduleCodes: [...t.moduleCodes],
                  itemCount: 2,
                  openCount: 1,
                  denominatorBadge: "1/2",
                  ...(t.id === "team-safety-awareness"
                    ? { pdplAggregateNote: "تُعرض الإجماليات المجمعة فقط وفق ضوابط PDPL دون كشف أي حالات سرية للقاصرين." }
                    : {}),
                  items: [],
                })),
              }),
            );
          } else if (procPath === "domain.schoolModules.pdpl.principalAggregate") {
            results.push(
              ok({
                organizationId: 101,
                totalSchoolStudents: 320,
                incidentsCount: 2,
                uniqueStudentsCount: 2,
                totalIncidents: 2,
                uniqueStudents: 2,
                healthNoticesCount: 1,
                kgObservationsCount: 3,
                spedCasesCount: 1,
                pdplAnonymized: true,
              }),
            );
          } else if (procPath === "domain.standards.coverageMatrix") {
            results.push(
              ok({
                totalStandards: 11,
                coveredStandards: 1,
                verifiedStandards: 1,
                standardsWithFile: 1,
                coveragePercent: 9,
                verifiedCoveragePercent: 9,
                weightedCoveragePercent: 10,
                rows: teacherSeeds.map((seed, idx) => ({
                  standardVersionId: idx + 1,
                  standardKey: seed.standardKey,
                  version: seed.version,
                  title: seed.title,
                  packId: seed.packId,
                  weightPercent: seed.weightPercent,
                  domainLabel: seed.domainLabel,
                  status: seed.standardKey === "04" ? "verified_proof" : "missing",
                  verificationStatus: seed.standardKey === "04" ? "verified" : "pending_review",
                  linkedAssets:
                    seed.standardKey === "04"
                      ? [
                          {
                            assetId: 90,
                            title: "شاهد استراتيجيات التدريس",
                            kind: "file",
                            isFile: true,
                            note: null,
                            verificationStatus: "verified",
                          },
                        ]
                      : [],
                })),
              }),
            );
          } else if (procPath === "domain.performanceEvidence.get") {
            results.push(ok({ ratings: {}, workItemId: null }));
          } else if (procPath === "domain.standards.list") {
            results.push(ok([]));
          } else if (procPath === "aiAccess.status") {
            results.push(ok({ available: false, reason: "mock", dataPolicy: { operations: {} } }));
          } else if (procPath === "domain.asset.list" || procPath === "domain.work.list" || procPath === "shareGrant.listReusableForPersonal" || procPath === "userThemes.list" || procPath === "templates.list") {
            results.push(ok([]));
          } else {
            results.push(ok(null));
          }
        }

        res.json(batched ? results : results[0]);
      }),
    );

    app.use(express.static(resolve("dist/public")));
    app.get("*", (_req, res) => res.sendFile(resolve("dist/public/index.html")));

    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(r => server.once("listening", r));
    const addr = server.address();
    assert(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}`;

    let browser: Browser | undefined;
    try {
      browser = await launchLoopbackBrowser();
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      page.on("pageerror", err => pageErrors.push(err.message));
      page.setDefaultTimeout(20_000);
      await page.setViewport({ width: 1440, height: 900 });

      // 1. `/` authenticated RoleDiscoveryHub
      await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => {
        const text = document.body.innerText;
        return (
          text.includes("مداخل قيادة المدرسة الستة") &&
          text.includes("T-05") &&
          text.includes("بيانات مجمّعة — محمية بضوابط PDPL")
        );
      });
      const homeCheck = await page.evaluate(() => {
        const text = document.body.innerText;
        const articles = document.querySelectorAll("article").length;
        const principalLabels = [
          "التقويم الذاتي",
          "خطة التحسين",
          "الخطة التشغيلية",
          "التكليفات",
          "اللجان والمحاضر",
          "متابعة التنفيذ",
        ];
        const teamCodes = ["T-01", "T-02", "T-03", "T-04", "T-05"];
        return {
          articles,
          hasSlash: text.includes("/"),
          hasAllPrincipal: principalLabels.every(l => text.includes(l)),
          hasAllTeams: teamCodes.every(c => text.includes(c)),
          hasPdpl: text.includes("بيانات مجمّعة — محمية بضوابط PDPL"),
        };
      });
      assert(homeCheck.articles < 87, `Expected < 87 articles on /, got ${homeCheck.articles}`);
      assert.equal(homeCheck.hasSlash, true);
      assert.equal(homeCheck.hasAllPrincipal, true);
      assert.equal(homeCheck.hasAllTeams, true);
      assert.equal(homeCheck.hasPdpl, true);

      // 2. `/discovery`
      await page.goto(`${base}/discovery`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("لوحة اكتشاف الأعمال والأدوار"));
      const discRtl = await page.evaluate(() => document.querySelector("[dir='rtl']") !== null);
      assert.equal(discRtl, true);

      // 3. `/reports/assistant` (not 404 + auto-fills schoolName)
      await page.goto(`${base}/reports/assistant`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("مساعد التقارير الذكي"));
      await page.waitForFunction(
        () =>
          Array.from(document.querySelectorAll("input")).some(
            el => (el as HTMLInputElement).value === "مدرسة السهل التجريبية",
          ),
      );
      const assistantText = await page.evaluate(() => document.body.innerText);
      assert.equal(assistantText.includes("الصفحة غير موجودة"), false);

      // 4. `/catalog` (87 cards, 5 exact M8 badges, 0 enabled buttons on blocked/excluded/O001, 12-6 ADJ-07)
      await page.goto(`${base}/catalog`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.querySelectorAll("article").length === 87);
      const catalogStats = await page.evaluate(() => {
        const expectedBadges = [
          "سحابي محفوظ",
          "أداة محلية",
          "متجر قادم - يتطلب قرار O001",
          "مخطط",
          "مستبعد",
        ];
        const nonExecBadges = ["متجر قادم - يتطلب قرار O001", "مخطط", "مستبعد"];
        const articles = Array.from(document.querySelectorAll("article"));
        let unmatched = 0;
        let fakeButtons = 0;
        const foundBadges = new Set<string>();
        for (const art of articles) {
          const text = art.innerText;
          const matched = expectedBadges.filter(b => text.includes(b));
          if (matched.length === 0) unmatched += 1;
          for (const b of matched) foundBadges.add(b);
          if (nonExecBadges.some(b => text.includes(b))) {
            const enabledBtns = art.querySelectorAll("button:not([disabled])").length;
            fakeButtons += enabledBtns;
          }
        }
        const card12_6 = document.querySelector('[data-card-id="12-6"]')?.textContent ?? "";
        return {
          count: articles.length,
          unmatched,
          fakeButtons,
          foundBadges: Array.from(foundBadges),
          card12_6,
        };
      });
      assert.equal(catalogStats.count, 87);
      assert.equal(catalogStats.unmatched, 0);
      assert.equal(catalogStats.fakeButtons, 0);
      assert.equal(catalogStats.foundBadges.length, 5);
      assert(catalogStats.card12_6.includes("مستبعد"));
      assert(catalogStats.card12_6.includes("ADJ-07"));

      // 5. `/account` (ORD-ASSIGN + saveReportIdentity + intact SchoolMembers إيقاف)
      await page.goto(`${base}/account`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("الهوية الرسمية للتقارير والوثائق المدرسية"));
      await page.waitForFunction(() => document.body.innerText.includes("التكليفات المدرسية المستقلة (ORD-ASSIGN)"));
      await clickButtonByText(page, "حفظ هوية المدرسة");
      await page.waitForFunction(() => document.body.innerText.includes("تم حفظ هوية المدرسة الرسمية"));
      assert(savedReportIdentityPayload !== null);
      assert.equal((savedReportIdentityPayload as any).organizationId, 101);

      await clickButtonByText(page, "إصدار تكليف مدرسي");
      await page.waitForFunction(() => document.body.innerText.includes("DEC-1448-12"));
      assert(createdAssignmentPayload !== null);
      assert.equal((createdAssignmentPayload as any).organizationId, 101);

      const hasMemberSuspend = await page.evaluate(() => {
        const card = Array.from(document.querySelectorAll("div")).find(
          el => el.classList.contains("rounded-xl") && el.innerText.includes("معرّف 1002 ·"),
        );
        return Array.from(card?.querySelectorAll("button") ?? []).some(
          b => b.textContent?.trim() === "إيقاف",
        );
      });
      assert.equal(hasMemberSuspend, true);

      // 6. `/performance-evidence` ("موثق تربوياً" on select card)
      await page.setViewport({ width: 390, height: 844 });
      await page.goto(`${base}/performance-evidence`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("موثق تربوياً"));
      assert.deepEqual(pageErrors, []);
    } finally {
      await browser?.close();
      server.closeAllConnections();
      await new Promise<void>(r => server.close(() => r()));
    }
  },
);

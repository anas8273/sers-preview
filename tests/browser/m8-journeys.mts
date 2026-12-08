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
import {
  REPORT_SCHEMA_VERSION,
  REPORT_TEMPLATE_DEFINITIONS,
} from "../../shared/report-projection";
import {
  computeSelfEvaluationSummary,
  normalizeSelfEvaluationDraft,
  SELF_EVALUATION_DOMAINS,
  SELF_EVALUATION_FRAMEWORK_ID,
  SELF_EVALUATION_FRAMEWORK_META,
  SELF_EVALUATION_INDICATORS,
  SELF_EVALUATION_LEVELS,
  SELF_EVALUATION_STANDARDS,
} from "../../shared/self-evaluation";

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
  "M8 cumulative browser E2E — 360/390/1440px RTL & hit-testing, <main> & tablist & keyboard nav, SelfEvaluation offline/409, CertificateBuilder 409, Modules 409 & empty-school, WorkHub 500 retry",
  { timeout: 240_000 },
  async () => {
    const app = express();
    app.use(express.json({ limit: "6mb" }));

    let emptyOrgsMode = false;
    let workListFail500 = false;
    let seConflictOnSave = false;
    let certConflictOnNextSave = false;
    let diagConflictOnNextRecord = false;
    let certCloudRevision = 0;

    const longArabicTitle =
      "تقرير مبادرة تطوير المهارات القرائية والكتابية والانضباط المدرسي المتكامل للعام الدراسي ١٤٤٨هـ — نسخة تحقق التمدد الأفقي الطويل جداً بلا مسافات_طويلة_لاختبار_الالتفاف";

    let seDraft = normalizeSelfEvaluationDraft({
      revision: 1,
      schoolCategory: "government",
      executiveSummary: "ملخص تنفيذي مبدئي",
      assessments: {
        "1-1-1-1": {
          indicatorKey: "1-1-1-1",
          level: 2,
          rationale: "تقييم مبدئي قبل التعديل المحلي",
          evidenceAssetIds: [],
        },
      },
      improvementActions: [],
    });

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

    const assignmentsList: Array<Record<string, unknown>> = [];
    const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
    );
    const programTemplate = REPORT_TEMPLATE_DEFINITIONS["program-report"];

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
                schools: emptyOrgsMode
                  ? []
                  : [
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
                { id: 1, userId: 1007, name: "أ. عبدالله الشهري", role: "owner", status: "active", invitationAccepted: true },
                { id: 2, userId: 1002, name: "أ. سارة الحربي", role: "member", status: "active", invitationAccepted: true },
              ]),
            );
          } else if (procPath === "account.saveReportIdentity") {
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
          } else if (procPath === "domain.organization.listMine") {
            results.push(ok(emptyOrgsMode ? [] : orgList));
          } else if (procPath === "domain.work.list") {
            if (workListFail500) {
              res.status(500).json(errJson("INTERNAL_SERVER_ERROR", 500, "فشل الاتصال مؤقتاً"));
              return;
            }
            results.push(
              ok([
                {
                  id: 201,
                  title: longArabicTitle,
                  type: "report",
                  ownerType: "organization",
                  ownerOrganizationId: 101,
                  assignmentId: null,
                  status: "draft",
                  currentVersionNumber: 1,
                  viewerCanWrite: true,
                },
              ]),
            );
          } else if (procPath === "domain.work.get") {
            results.push(
              ok({
                id: 201,
                title: longArabicTitle,
                type: "report",
                ownerType: "organization",
                ownerOrganizationId: 101,
                status: "draft",
                currentVersionNumber: 1,
                viewerCanWrite: true,
                assets: [],
              }),
            );
          } else if (procPath === "domain.work.create") {
            results.push(ok({ id: 505, title: (input as any)?.title ?? "عمل جديد", type: "report" }));
          } else if (procPath === "domain.reportDraft.get") {
            const wid = Number((input as any)?.workItemId ?? 201);
            results.push(
              ok({
                work: { id: wid, title: longArabicTitle, type: "report" },
                draft: {
                  schemaVersion: REPORT_SCHEMA_VERSION,
                  revision: wid === 505 ? certCloudRevision : 1,
                  templateId: wid === 505 ? "custom" : "program-report",
                  templateVersionId: `${programTemplate.id}@${programTemplate.version}`,
                  themeId: "formal",
                  fontFamily: "Cairo",
                  fields: { summary: "ملخص التقرير" },
                  fieldDefinitions: programTemplate.fields,
                  evidenceAssetIds: [],
                  reportIdentity: orgList[0]!.reportIdentity,
                  updatedAt: new Date().toISOString(),
                },
              }),
            );
          } else if (procPath === "domain.reportDraft.save") {
            if (certConflictOnNextSave) {
              results.push(
                errJson("CONFLICT", 409, "تختلف مراجعة الخادم عن مسودتك المحلية في أعمالي السحابية (409)."),
              );
            } else {
              certCloudRevision += 1;
              results.push(
                ok({
                  revision: certCloudRevision,
                  updatedAt: new Date().toISOString(),
                  draft: { revision: certCloudRevision },
                }),
              );
            }
          } else if (procPath === "domain.selfEvaluation.framework") {
            results.push(
              ok({
                frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
                meta: SELF_EVALUATION_FRAMEWORK_META,
                domains: SELF_EVALUATION_DOMAINS,
                standards: SELF_EVALUATION_STANDARDS,
                indicators: SELF_EVALUATION_INDICATORS,
                levels: SELF_EVALUATION_LEVELS,
              }),
            );
          } else if (procPath === "domain.selfEvaluation.listCycles") {
            results.push(
              ok([
                {
                  id: 400,
                  title: "دورة التقويم الذاتي ١٤٤٨",
                  ownerType: "organization",
                  ownerOrganizationId: 101,
                  organizationName: "مدرسة السهل التجريبية",
                  status: "draft",
                  summary: computeSelfEvaluationSummary(seDraft),
                  updatedAt: new Date(),
                },
              ]),
            );
          } else if (procPath === "domain.selfEvaluation.getCycle") {
            results.push(
              ok({
                work: {
                  id: 400,
                  title: "دورة التقويم الذاتي ١٤٤٨",
                  ownerType: "organization",
                  ownerOrganizationId: 101,
                  status: "draft",
                },
                draft: seDraft,
                summary: computeSelfEvaluationSummary(seDraft),
                canEdit: true,
                canManageCommittee: true,
                editableDomain: "all",
                schoolMembers: [{ userId: 1002, name: "أ. سارة الحربي", role: "member" }],
                schoolAssignments: [],
                linkedWorks: [],
              }),
            );
          } else if (procPath === "domain.selfEvaluation.saveCycle") {
            if (seConflictOnSave) {
              results.push(
                errJson("CONFLICT", 409, "توجد مراجعة أحدث لدورة التقويم الذاتي على الخادم (409)."),
              );
            } else {
              seDraft = normalizeSelfEvaluationDraft({ ...input, revision: seDraft.revision + 1 });
              results.push(ok({ draft: seDraft, summary: computeSelfEvaluationSummary(seDraft) }));
            }
          } else if (procPath === "domain.roleDiscovery.principalHub") {
            results.push(
              ok({
                organizationId: emptyOrgsMode ? null : 101,
                sections: emptyOrgsMode
                  ? []
                  : [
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
                groups: emptyOrgsMode
                  ? []
                  : [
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
                teams: emptyOrgsMode
                  ? []
                  : TEAM_PACK_LIST.map(t => ({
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
          } else if (procPath === "domain.schoolModules.diagPair.record") {
            if (diagConflictOnNextRecord) {
              results.push(
                errJson("CONFLICT", 409, "تعارض في حفظ القياس المقترن مع سجل الخادم (409)."),
              );
            } else {
              results.push(ok({ id: 1, pairedCount: 2, excluded: [] }));
            }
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
                  linkedAssets: [],
                })),
              }),
            );
          } else if (procPath === "domain.performanceEvidence.get") {
            results.push(ok({ ratings: {}, workItemId: null }));
          } else if (procPath === "aiAccess.status") {
            results.push(ok({ available: false, reason: "mock", dataPolicy: { operations: {} } }));
          } else if (procPath === "reviewSupport.versions") {
            const wid = Number((input as any)?.workItemId ?? 0);
            results.push(
              ok(
                wid === 201
                  ? [
                      {
                        id: 901,
                        workItemId: 201,
                        versionNumber: 1,
                        reportRevision: 1,
                        status: "approved",
                        reason: "اعتماد رسمي",
                        createdAt: new Date(),
                      },
                    ]
                  : [],
              ),
            );
          } else if (procPath === "shareOutput.create") {
            results.push(
              ok({
                id: 701,
                token: "qr-print-test-token-12345678",
                type: (input as any)?.type ?? "link",
                visibility: (input as any)?.visibility ?? "public",
                expiresAt: null,
              }),
            );
          } else if (
            procPath === "domain.asset.list" ||
            procPath === "domain.review.list" ||
            procPath === "notification.list" ||
            procPath === "shareGrant.listReusableForPersonal" ||
            procPath === "userThemes.list" ||
            procPath === "templates.list" ||
            procPath === "domain.schoolModules.devInd.list" ||
            procPath === "domain.schoolModules.supVisit.listForSchool" ||
            procPath === "domain.schoolModules.spedIep.list" ||
            procPath === "domain.schoolModules.waitDuty.list" ||
            procPath === "reviewSupport.reviewers" ||
            procPath === "domain.reportDraft.templateHistory" ||
            procPath === "domain.output.listForWork" ||
            procPath === "portfolio.list"
          ) {
            results.push(ok([]));
          } else if (
            procPath === "domain.schoolModules.labInventory.getSummary" ||
            procPath === "domain.schoolModules.lrcInventory.getSummary"
          ) {
            results.push(ok({ items: [], transactions: [] }));
          } else if (
            procPath === "domain.schoolModules.adminCorr.list" ||
            procPath === "domain.schoolModules.safetyLog.list"
          ) {
            results.push(ok({ items: [] }));
          } else if (procPath === "domain.schoolModules.safetyLog.getReadiness") {
            results.push(ok({ openCount: 0, closedCount: 0, totalCount: 0 }));
          } else if (procPath === "domain.schoolModules.operationalPlan.getSummary") {
            results.push(ok({ plans: [], uniqueProgramsCount: 0, scheduleCompletionLabel: "غير محسوبة" }));
          } else if (procPath === "domain.schoolModules.nafsPlan.get") {
            results.push(ok({ officialPercent: null, simulationPercent: null }));
          } else if (procPath === "evidenceUpload.capabilities") {
            results.push(ok({ enabled: false, maxBytes: 0 }));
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
      page.on("dialog", d => {
        if (d.type() === "beforeunload") void d.accept();
        else void d.dismiss();
      });
      page.setDefaultTimeout(25_000);

      // 1. Multi-viewport RTL, overflow, <main>, role="tablist" & elementFromPoint hit-testing (360, 390, 1440)
      const sweepRoutes = [
        "/",
        "/discovery",
        "/work",
        "/evidence",
        "/self-evaluation",
        "/reports/assistant",
        "/catalog",
        "/performance-evidence",
        "/portfolio",
        "/account",
        "/notifications",
        "/reviews",
        "/modules/leadership",
        "/modules/diagnostics",
        "/modules/specialist",
        "/modules/support",
      ];
      const viewports = [
        { width: 360, height: 800 },
        { width: 390, height: 844 },
        { width: 1440, height: 900 },
      ];

      for (const vp of viewports) {
        await page.setViewport(vp);
        for (const route of sweepRoutes) {
          await page.goto(`${base}${route}`, { waitUntil: "domcontentloaded" });
          await page.waitForSelector("main");
          await page.waitForFunction(() => document.body.innerText.trim().length > 20);

          const layout = await page.evaluate((currentRoute: string) => {
            const mains = document.querySelectorAll("main");
            const main = mains[0] as HTMLElement | undefined;
            const direction = getComputedStyle(main ?? document.body).direction;
            const scrollWidth = document.documentElement.scrollWidth;
            const innerWidth = window.innerWidth;
            const bodyText = document.body.innerText;
            const isModuleRoute = currentRoute.startsWith("/modules/");
            const hasTablist = isModuleRoute
              ? Boolean(document.querySelector('[role="tablist"]') && document.querySelector('[role="tab"][aria-selected]'))
              : true;

            // Hit-testing interactive controls inside <main>
            let hitPassCount = 0;
            let hitChecked = 0;
            const hitFailures: string[] = [];
            if (main) {
              const candidates = Array.from(
                main.querySelectorAll("a[href], button:not([disabled]), input:not([type='hidden']), select, textarea, [role='tab']"),
              ) as HTMLElement[];
              for (const el of candidates) {
                const rect = el.getBoundingClientRect();
                if (rect.width < 8 || rect.height < 8) continue;
                const style = getComputedStyle(el);
                if (style.visibility === "hidden" || style.display === "none") continue;
                el.scrollIntoView({ block: "center", inline: "nearest" });
                const r = el.getBoundingClientRect();
                if (r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth) continue;
                const cx = Math.min(window.innerWidth - 2, Math.max(2, r.left + r.width / 2));
                const cy = Math.min(window.innerHeight - 2, Math.max(2, r.top + r.height / 2));
                const hit = document.elementFromPoint(cx, cy);
                hitChecked += 1;
                if (hit && (el.contains(hit) || hit.contains(el))) {
                  hitPassCount += 1;
                } else {
                  hitFailures.push(`${el.tagName}:${(el.textContent ?? "").trim().slice(0, 30)} -> ${hit?.tagName}.${hit?.className}`);
                }
                if (hitChecked >= 8) break;
              }
            }

            return {
              mainCount: mains.length,
              direction,
              scrollWidth,
              innerWidth,
              has404: bodyText.includes("الصفحة غير موجودة"),
              hasTablist,
              hitChecked,
              hitPassCount,
              hitFailures,
            };
          }, route);

          assert.equal(layout.mainCount, 1, `Expected 1 <main> on ${route} @ ${vp.width}px, got ${layout.mainCount}`);
          assert.equal(layout.direction, "rtl", `Expected RTL direction on ${route} @ ${vp.width}px`);
          assert(
            layout.scrollWidth <= layout.innerWidth + 1,
            `Horizontal overflow on ${route} @ ${vp.width}px: scrollWidth=${layout.scrollWidth} > innerWidth=${layout.innerWidth}`,
          );
          assert.equal(layout.has404, false, `Unexpected 404 on ${route}`);
          assert.equal(layout.hasTablist, true, `Missing role=tablist/tab on ${route}`);
          if (vp.width <= 390 && layout.hitChecked > 0) {
            assert.equal(
              layout.hitFailures.length,
              0,
              `Hit-test failed on ${route} @ ${vp.width}px: ${layout.hitFailures.join("; ")}`,
            );
          }
        }
      }

      // 2. WorkReportEditor 120-char Arabic title + LegacyReportImportDialog bounds at 360x800 (T2-F16-03)
      await page.setViewport({ width: 360, height: 800 });
      await page.goto(`${base}/work/201/report`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("استيراد مسودة قديمة"));
      const editorOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      assert(editorOverflow.scrollWidth <= editorOverflow.innerWidth + 1);
      await clickButtonByText(page, "استيراد مسودة قديمة");
      await page.waitForSelector('[role="dialog"]');
      const dialogBounds = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
        const rect = dlg.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          width: rect.width,
          innerWidth: window.innerWidth,
        };
      });
      assert(dialogBounds.left >= 0 && dialogBounds.right <= dialogBounds.innerWidth + 1);
      assert(dialogBounds.width <= dialogBounds.innerWidth);
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));

      // 2b. PrintQrCardDialog bounds & button hit-testing on /work/201/report at 360x800 & 390x844 (T2-F16-03)
      for (const mobileVp of [
        { width: 360, height: 800 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewport(mobileVp);
        await page.goto(`${base}/work/201/report`, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.body.innerText.includes("مشاركة النسخة"));
        await clickButtonByText(page, "مشاركة النسخة");
        await clickButtonByText(page, "إنشاء الرابط");
        await clickButtonByText(page, "بطاقة QR للطباعة");
        await page.waitForSelector('[role="dialog"]');
        await page.waitForFunction(() => {
          const dlg = document.querySelector('[role="dialog"]');
          if (!dlg) return false;
          const printBtn = Array.from(dlg.querySelectorAll("button")).find(b =>
            (b.textContent ?? "").includes("طباعة بطاقة QR (A4)"),
          );
          return Boolean(printBtn && !printBtn.disabled);
        });

        const qrDialogAudit = await page.evaluate(() => {
          const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
          const rect = dlg.getBoundingClientRect();
          const iw = window.innerWidth;
          const ih = window.innerHeight;
          const buttons = Array.from(dlg.querySelectorAll("button")) as HTMLButtonElement[];
          const buttonAudits = buttons
            .filter(b => {
              if (b.disabled) return false;
              const st = getComputedStyle(b);
              if (st.display === "none" || st.visibility === "hidden") return false;
              const r = b.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            })
            .map(b => {
              const r = b.getBoundingClientRect();
              const cx = Math.min(iw - 1, Math.max(1, r.left + r.width / 2));
              const cy = Math.min(ih - 1, Math.max(1, r.top + r.height / 2));
              const hit = document.elementFromPoint(cx, cy);
              const hitOk = Boolean(hit && (b.contains(hit) || hit.contains(b)));
              const inBounds =
                r.left >= 0 &&
                r.right <= iw + 1 &&
                r.top >= 0 &&
                r.bottom <= ih + 1;
              return {
                label: (b.textContent ?? "").trim() || b.getAttribute("aria-label") || "button",
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
                inBounds,
                hitOk,
                hitTag: hit ? `${hit.tagName}.${hit.className}` : "null",
              };
            });
          return {
            rect: {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
            },
            scrollWidth: dlg.scrollWidth,
            clientWidth: dlg.clientWidth,
            innerWidth: iw,
            innerHeight: ih,
            buttonAudits,
          };
        });

        assert(
          qrDialogAudit.rect.left >= 0 && qrDialogAudit.rect.right <= qrDialogAudit.innerWidth + 1,
          `PrintQrCardDialog horizontal bounds failed @ ${mobileVp.width}x${mobileVp.height}: ${JSON.stringify(qrDialogAudit.rect)}`,
        );
        assert(
          qrDialogAudit.rect.top >= 0 && qrDialogAudit.rect.bottom <= qrDialogAudit.innerHeight + 1,
          `PrintQrCardDialog vertical bounds failed @ ${mobileVp.width}x${mobileVp.height}: ${JSON.stringify(qrDialogAudit.rect)}`,
        );
        assert(
          qrDialogAudit.scrollWidth <= qrDialogAudit.clientWidth,
          `PrintQrCardDialog horizontal scroll overflow @ ${mobileVp.width}x${mobileVp.height}: scrollWidth=${qrDialogAudit.scrollWidth} > clientWidth=${qrDialogAudit.clientWidth}`,
        );
        assert(
          qrDialogAudit.buttonAudits.length >= 3,
          `Expected >= 3 visible enabled buttons inside PrintQrCardDialog @ ${mobileVp.width}x${mobileVp.height}, got ${qrDialogAudit.buttonAudits.length}`,
        );
        for (const btn of qrDialogAudit.buttonAudits) {
          assert(
            btn.inBounds,
            `PrintQrCardDialog button out of viewport @ ${mobileVp.width}x${mobileVp.height}: ${JSON.stringify(btn)}`,
          );
          assert(
            btn.hitOk,
            `PrintQrCardDialog button elementFromPoint failed @ ${mobileVp.width}x${mobileVp.height}: ${JSON.stringify(btn)}`,
          );
        }

        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
      }

      // 3. Keyboard navigation & Escape on / and /work at 1440x900 (T2-F16-04)
      await page.setViewport({ width: 1440, height: 900 });
      for (const kbRoute of ["/", "/work"]) {
        await page.goto(`${base}${kbRoute}`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("main");
        const focusSnapshots: Array<string> = [];
        for (let i = 0; i < 8; i++) {
          await page.keyboard.press("Tab");
          const id = await page.evaluate(() => {
            const el = document.activeElement;
            return el ? `${el.tagName}:${el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 20) || ""}` : "";
          });
          focusSnapshots.push(id);
        }
        const uniqueFocused = new Set(focusSnapshots.filter(Boolean));
        assert(uniqueFocused.size >= 2, `Expected Tab to move focus across elements on ${kbRoute}`);

        await page.keyboard.press("Tab");
        const tab9 = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el) return null;
          const st = getComputedStyle(el);
          const label = el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || "";
          return {
            hasArabic: /[\u0600-\u06FF]/.test(label),
            hasVisibleFocus:
              el.matches(":focus-visible") ||
              (st.outlineStyle !== "none" && st.outlineWidth !== "0px") ||
              st.boxShadow !== "none",
          };
        });
        assert(tab9 && tab9.hasArabic, `Expected Arabic activeElement on Tab #9 for ${kbRoute}`);
        assert(tab9 && tab9.hasVisibleFocus, `Expected visible focus indicator on Tab #9 for ${kbRoute}`);
      }
      await clickButtonByText(page, "إنشاء أول عمل").catch(() => clickButtonByText(page, "إنشاء عمل"));
      await page.waitForSelector('[role="dialog"]');
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));

      // 4. SelfEvaluationPage Offline Draft Persistence & 409 Conflict Recovery
      await page.goto(`${base}/self-evaluation`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("حفظ التقييم وخطة التحسين"));

      const execSelector = 'textarea[placeholder*="الملخص"]';
      const fallbackExecSel = "textarea";
      const targetTextarea = (await page.$(execSelector)) ? execSelector : fallbackExecSel;
      await setInputValue(page, targetTextarea, "تعديل محلي محفوظ أثناء انقطاع الاتصال");
      await page.waitForFunction(
        () => document.querySelector('[data-private-storage-pending="false"]') !== null,
      );

      await page.setOfflineMode(true);
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await page.waitForFunction(() => document.body.innerText.includes("غير متصل بالخادم"));

      await page.setOfflineMode(false);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await page.goto(`${base}/self-evaluation`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("textarea")).some(
          el => (el as HTMLTextAreaElement).value.includes("تعديل محلي محفوظ أثناء انقطاع الاتصال"),
        ),
      );
      const saveBtnEnabled = await page.evaluate(() => {
        const btn = Array.from(document.querySelectorAll("button")).find(b =>
          (b.textContent ?? "").includes("حفظ التقييم وخطة التحسين"),
        );
        return Boolean(btn && !btn.disabled);
      });
      assert.equal(saveBtnEnabled, true, "Save button must stay enabled after encrypted reload restore");

      // Trigger 409 CONFLICT on saveCycle
      seConflictOnSave = true;
      await clickButtonByText(page, "حفظ التقييم وخطة التحسين");
      await page.waitForFunction(() => {
        const alertEl = document.querySelector('[role="alert"]');
        const txt = alertEl?.textContent ?? "";
        return txt.includes("نسخ تعديلاتي المحلية") || document.body.innerText.includes("اعتماد نسخة الخادم");
      });
      // Verify local edit was NOT wiped
      const stillHasLocalEdit = await page.evaluate(() =>
        Array.from(document.querySelectorAll("textarea")).some(
          el => (el as HTMLTextAreaElement).value.includes("تعديل محلي محفوظ أثناء انقطاع الاتصال"),
        ),
      );
      assert.equal(stillHasLocalEdit, true);

      seConflictOnSave = false;
      seDraft = normalizeSelfEvaluationDraft({ ...seDraft, revision: 2, executiveSummary: "نسخة الخادم المحدثة" });
      await clickButtonByText(page, "اعتماد نسخة الخادم");
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("textarea")).some(
          el => (el as HTMLTextAreaElement).value.includes("نسخة الخادم المحدثة"),
        ),
      );

      // 5. Legacy Tool (CertificateBuilder) 409 Conflict Recovery
      await page.goto(`${base}/certificates`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("شهادات الشكر والتقدير"));
      await setInputValue(page, 'input[placeholder*="اسم"]', "أ. فهد العتيبي").catch(async () => {
        await page.evaluate(() => {
          const inp = document.querySelector("aside input[type='text']") as HTMLInputElement | null;
          if (!inp) throw new Error("Missing certificate input");
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(inp, "أ. فهد العتيبي");
          inp.dispatchEvent(new Event("input", { bubbles: true }));
        });
      });
      await clickButtonByText(page, "حفظ في أعمالي السحابية");
      await page.waitForFunction(() => document.body.innerText.includes("تحديث النسخة في أعمالي"));

      certConflictOnNextSave = true;
      await clickButtonByText(page, "تحديث النسخة في أعمالي");
      await page.waitForFunction(() => document.body.innerText.includes("تحديث المراجعة من الخادم"));
      const keptRecipient = await page.evaluate(() =>
        Array.from(document.querySelectorAll("input")).some(i => i.value.includes("أ. فهد العتيبي")),
      );
      assert.equal(keptRecipient, true, "Local recipient name must be preserved on 409 conflict");

      certConflictOnNextSave = false;
      certCloudRevision = 2;
      await clickButtonByText(page, "تحديث المراجعة من الخادم");
      await page.waitForFunction(() => !document.body.innerText.includes("تحديث المراجعة من الخادم"));
      await clickButtonByText(page, "تحديث النسخة في أعمالي");
      await page.waitForFunction(() => !document.body.innerText.includes("تعارض في المراجعة"));

      // 6. Modules/* 409 Conflict Recovery
      await page.goto(`${base}/modules/diagnostics`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("حفظ سجل القياس المقترن"));
      diagConflictOnNextRecord = true;
      await clickButtonByText(page, "حفظ سجل القياس المقترن");
      await page.waitForFunction(() => {
        const alertEl = document.querySelector('[data-testid="conflict-recovery-alert"]');
        return Boolean(alertEl && alertEl.textContent?.includes("تحديث من الخادم"));
      });
      diagConflictOnNextRecord = false;
      await clickButtonByText(page, "تحديث من الخادم");
      await page.waitForFunction(() => !document.querySelector('[data-testid="conflict-recovery-alert"]'));

      // 7. Empty States (orgs.length === 0 across all 4 Modules/* + WorkHub 500 retry)
      emptyOrgsMode = true;
      for (const modRoute of [
        "/modules/leadership",
        "/modules/diagnostics",
        "/modules/specialist",
        "/modules/support",
      ]) {
        await page.goto(`${base}${modRoute}`, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => {
          const text = document.body.innerText;
          const accountLink = document.querySelector('a[href="/account"]');
          return text.includes("لا توجد مدرسة مرتبطة بحسابك حاليًا") && Boolean(accountLink);
        });
      }
      emptyOrgsMode = false;

      workListFail500 = true;
      await page.goto(`${base}/work`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.body.innerText.includes("إعادة المحاولة"));
      workListFail500 = false;

      // 8. Cumulative M8-1 Assertions (/, /catalog, /reports/assistant)
      await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(
        () =>
          document.body.innerText.includes("مداخل قيادة المدرسة الستة") &&
          document.body.innerText.includes("T-05") &&
          document.querySelectorAll("article").length < 87,
      );

      await page.goto(`${base}/catalog`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => document.querySelectorAll("article").length === 87);

      await page.goto(`${base}/reports/assistant`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll("input")).some(
          el => (el as HTMLInputElement).value === "مدرسة السهل التجريبية",
        ),
      );

      assert.deepEqual(pageErrors, []);
    } finally {
      await browser?.close();
      server.closeAllConnections();
      await new Promise<void>(r => server.close(() => r()));
    }
  },
);

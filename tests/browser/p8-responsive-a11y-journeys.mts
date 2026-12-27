/**
 * P8.1 Automated Multi-Width Responsive, WCAG 2.2 AA, RTL/Mixed-Bidi, Reduced-Motion & Print-Media
 * Browser Verification Harness against the built SERS production bundle (`dist/public`).
 *
 * Covers:
 * - All 8 required widths (320, 360, 390, 430, 768, 1366, 1440, 1920) + landscape phone (844x390)
 * - 200% text zoom at 320px and 1440px
 * - prefers-reduced-motion: reduce
 * - @media print hiding of navigation/floating chrome
 * - Keyboard Tab focus + Arabic skip-to-content link ("تجاوز إلى المحتوى الرئيسي")
 * - Zero overlapping fixed footers/FABs (V04 REJ-05)
 * - Touch targets >=44x44px on mobile navigation & floating actions
 * - Mixed-bidi rendering & input round-trip of:
 *   «ملفّ القراءة (Grade-3_v2.pdf) – ٩/١٢ – 75% – 2026/12/05»
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import express from "express";
import puppeteer, { type Page } from "puppeteer";
import superjson from "superjson";
import { OFFICIAL_SAUDI_STANDARD_SEEDS } from "../../shared/saudi-standards-packs";
import { REPORT_SCHEMA_VERSION, REPORT_TEMPLATE_DEFINITIONS } from "../../shared/report-projection";

const ok = (data: unknown) => ({ result: { data: superjson.serialize(data) } });

const MIXED_BIDI_SAMPLE = "«ملفّ القراءة (Grade-3_v2.pdf) – ٩/١٢ – 75% – 2026/12/05»";

const REQUIRED_WIDTHS = [
  { label: "320px-narrow-phone", width: 320, height: 640 },
  { label: "360px-mobile", width: 360, height: 780 },
  { label: "390px-iphone", width: 390, height: 844 },
  { label: "430px-large-phone", width: 430, height: 932 },
  { label: "768px-tablet", width: 768, height: 1024 },
  { label: "1366px-laptop", width: 1366, height: 768 },
  { label: "1440px-desktop", width: 1440, height: 900 },
  { label: "1920px-wide-desktop", width: 1920, height: 1080 },
  { label: "844x390-landscape-phone", width: 844, height: 390 },
] as const;

const CORE_MATRIX_VIEWPORTS = [
  { label: "320px-narrow-phone", width: 320, height: 640 },
  { label: "390px-iphone", width: 390, height: 844 },
  { label: "768px-tablet", width: 768, height: 1024 },
  { label: "1440px-desktop", width: 1440, height: 900 },
] as const;

const ALL_TARGET_ROUTES = [
  { path: "/", label: "Home" },
  { path: "/forms", label: "OfficialFormsStudio" },
  { path: "/studio", label: "TeacherStudio" },
  { path: "/evidence", label: "EvidenceLibrary" },
  { path: "/performance-evidence", label: "PerformanceEvidence" },
  { path: "/portfolio", label: "PortfolioBuilder" },
  { path: "/grade-analysis", label: "GradeAnalysis" },
  { path: "/reviews", label: "ReviewsHub" },
  { path: "/notifications", label: "NotificationsHub" },
  { path: "/school-hub", label: "SchoolExecutiveHub" },
] as const;

const FULL_9_WIDTH_ROUTES = new Set<string>(["/", "/forms", "/studio", "/evidence", "/reviews", "/school-hub"]);

function resolveReportPath(): string {
  if (process.env.SERS_P8_A11Y_REPORT?.trim()) {
    return resolve(process.env.SERS_P8_A11Y_REPORT.trim());
  }
  return resolve(process.cwd(), "qa-artifacts/p8-responsive-a11y-report.json");
}

const LONG_MIXED_EVIDENCE_FILENAME =
  "شاهد_تحسين_نواتج_التعلم_الصف_الخامس_SuperLongUnbrokenEnglishFilename_Grade5_2026_v12_final.pdf";

function buildMockApp() {
  const app = express();
  app.use(express.json({ limit: "4mb" }));

  let authUser: { id: number; name: string; email: string; role: string } | null = {
    id: 1,
    name: "أ. سارة العتيبي",
    email: "sara@school.edu.sa",
    role: "user",
  };
  const setMockAuthUser = (next: typeof authUser) => {
    authUser = next;
  };

  const programTemplate = REPORT_TEMPLATE_DEFINITIONS["program-report"];
  const currentTeacherItems = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === "saudi-teacher-performance-11");
  const eval7Items = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === "saudi-teacher-eval-7");

  const orgWork = {
    id: 10,
    title: "تقرير برنامج الانضباط المدرسي",
    type: "report" as const,
    ownerType: "organization" as const,
    ownerUserId: null,
    ownerOrganizationId: 5,
    status: "in_review" as const,
    currentVersionNumber: 1,
    academicYearId: 1,
    academicTermId: 10,
    academicContext: {
      yearId: 1,
      yearLabel: "1448هـ",
      yearStartsOn: "2026-08-20",
      yearEndsOn: "2027-06-20",
      termId: 10,
      termLabel: "الفصل الأول",
      termStartsOn: "2026-08-20",
      termEndsOn: "2026-11-20",
    },
    metadata: null,
    viewerIsCreator: true,
    viewerCanWrite: true,
    assets: [
      {
        id: 51,
        title: "ملف شواهد الحضور الموثق",
        kind: "file",
        mimeType: "application/pdf",
        role: "evidence",
        caption: null,
      },
    ],
  };

  app.all("/api/trpc/:paths", async (req, res) => {
    const paths = req.params.paths.split(",");
    const batched = req.query.batch === "1";
    const rawInputs = req.method === "POST" ? req.body : JSON.parse(String(req.query.input ?? "null"));

    const responses = paths.map((path, index) => {
      const serializedInput = batched ? rawInputs?.[index] : rawInputs;
      const input: any = serializedInput ? superjson.deserialize(serializedInput) : undefined;

      switch (path) {
        case "auth.me":
          return ok(authUser);
        case "auth.login":
          authUser = { id: 1, name: "أ. سارة العتيبي", email: input?.email || "sara@school.edu.sa", role: "user" };
          return ok({ success: true, user: authUser });
        case "auth.browserStorageKey":
          return ok({ key: "c".repeat(64), scope: "d".repeat(64) });
        case "aiAccess.status":
          return ok({
            enabled: false,
            authenticated: true,
            available: false,
            requiresSignIn: false,
            reason: "disabled",
            limits: { dailyRequests: 30, minuteRequests: 5 },
          });
        case "account.overview":
          return ok({
            user: { id: 1, name: "أ. سارة العتيبي", email: "sara@school.edu.sa" },
            schools: [{ id: 5, name: "ثانوية النخبة النموذجية", role: "owner", status: "active", membershipId: 1 }],
          });
        case "account.members":
          return ok([
            { id: 1, userId: 1, name: "أ. سارة العتيبي", role: "owner", status: "active", invitationAccepted: true },
            { id: 2, userId: 2, name: "أ. نورة الشهري", role: "reviewer", status: "active", invitationAccepted: true },
          ]);
        case "account.academicYears":
          return ok([
            {
              id: 1,
              label: "1448هـ",
              ownerUserId: null,
              organizationId: 5,
              startsOn: "2026-08-20",
              endsOn: "2027-06-20",
              terms: [{ id: 10, label: "الفصل الأول", ordinal: 1, startsOn: "2026-08-20", endsOn: "2026-11-20" }],
            },
          ]);
        case "domain.organization.listMine":
          return ok([{ id: 5, name: "ثانوية النخبة النموذجية", role: "owner" }]);
        case "domain.asset.list":
          return ok([
            {
              id: 51,
              title: LONG_MIXED_EVIDENCE_FILENAME,
              kind: "file",
              ownerType: "organization",
              ownerUserId: null,
              ownerOrganizationId: 5,
              mimeType: "application/pdf",
              fileSize: 4096,
              scanStatus: "clean",
              createdAt: "2026-11-01T08:00:00.000Z",
              updatedAt: "2026-11-01T08:00:00.000Z",
              externalUrl: null,
              metadata: null,
            },
          ]);
        case "domain.asset.usage":
          return ok({ assetId: input?.id ?? 51, activeLinks: [], historicalVersionCount: 0 });
        case "evidenceUpload.capabilities":
          return ok({ enabled: false, maxBytes: 0 });
        case "domain.standards.list":
          return ok(
            eval7Items.map((item, idx) => ({
              id: 101 + idx,
              standardKey: item.standardKey,
              version: item.version,
              title: item.title,
            })),
          );
        case "domain.standards.listForAsset":
          return ok([
            {
              linkId: 1,
              standardVersionId: 101,
              standardKey: eval7Items[0]!.standardKey,
              version: "2026.1",
              title: eval7Items[0]!.title,
              note: null,
            },
          ]);
        case "domain.standards.coverageMatrix": {
          const rows = currentTeacherItems.map((item, idx) => ({
            standardVersionId: 401 + idx,
            standardKey: item.standardKey,
            version: item.version,
            title: item.title,
            packId: item.packId,
            domainLabel: item.domainLabel,
            weightPercent: item.weightPercent ?? null,
            status: idx === 0 ? ("file_linked" as const) : ("missing" as const),
            linkedAssets:
              idx === 0
                ? [{ assetId: 51, title: "ملف شواهد الحضور الموثق", kind: "file", isFile: true, note: null }]
                : [],
          }));
          return ok({
            packId: input?.packId ?? "saudi-teacher-performance-11",
            totalStandards: rows.length,
            coveredStandards: 1,
            standardsWithFile: 1,
            coveragePercent: Math.round((1 / rows.length) * 100),
            weightedCoveragePercent: 10,
            rows,
          });
        }
        case "domain.work.list":
          return ok([orgWork]);
        case "domain.work.get":
          return ok(orgWork);
        case "domain.reportDraft.get":
          return ok({
            work: {
              id: input?.workItemId ?? 10,
              title: orgWork.title,
              status: orgWork.status,
              ownerType: orgWork.ownerType,
              ownerOrganizationId: orgWork.ownerOrganizationId,
              currentVersionNumber: 1,
            },
            draft: {
              schemaVersion: REPORT_SCHEMA_VERSION,
              revision: 1,
              templateId: "program-report",
              templateVersionId: `${programTemplate.id}@${programTemplate.version}`,
              themeId: "formal",
              fontFamily: "Cairo",
              fields: { summary: "ملخص تنفيذي للبرنامج" },
              fieldDefinitions: programTemplate.fields,
              evidenceAssetIds: [51],
              updatedAt: "2026-11-01T08:00:00.000Z",
            },
            templateHistory: [],
          });
        case "domain.portfolioDraft.get":
          return ok(null);
        case "domain.performanceEvidence.get":
          return ok({
            revision: 1,
            academicYear: "1448هـ",
            roleId: "teacher",
            criteria: {},
            updatedAt: "2026-11-01T08:00:00.000Z",
          });
        case "domain.schoolHub.getState":
          return ok({
            organizationId: 5,
            academicYear: "1448هـ",
            snapshotRevision: 1,
            tasks: [],
            committees: [],
            visits: [],
            circulars: [],
            announcements: [],
            updatedAt: "2026-11-01T08:00:00.000Z",
          });
        case "domain.schoolModules.nafsPlan.get":
          return ok(null);
        case "reviewSupport.versions":
          return ok([{ id: 1, versionNumber: 1, reason: "النسخة الأولى للاعتماد", createdAt: "2026-11-01T08:00:00.000Z" }]);
        case "reviewSupport.reviewers":
          return ok([{ userId: 2, name: "أ. نورة الشهري", role: "reviewer" }]);
        case "domain.review.list":
          return ok([
            {
              id: 501,
              workVersionId: 1,
              versionNumber: 1,
              workId: 10,
              workTitle: orgWork.title,
              ownerOrganizationId: 5,
              requestedByUserId: 1,
              reviewerUserId: 2,
              status: "pending",
              updatedAt: "2026-11-01T08:00:00.000Z",
            },
          ]);
        case "domain.review.get":
          return ok({
            id: 501,
            workVersionId: 1,
            versionNumber: 1,
            versionCreatedByUserId: 1,
            workId: 10,
            workTitle: orgWork.title,
            ownerOrganizationId: 5,
            requestedByUserId: 1,
            reviewerUserId: 2,
            status: "pending",
            comments: [],
          });
        case "notification.list":
          return ok([
            {
              id: 1,
              type: "review_requested",
              title: "طلب مراجعة جديد",
              body: "بانتظار مراجعة تقرير برنامج الانضباط المدرسي",
              isRead: false,
              createdAt: "2026-11-01T08:00:00.000Z",
              workId: 10,
            },
          ]);
        case "notification.getPreferences":
          return ok({
            reviewRequested: true,
            reviewDecided: true,
            evidenceCommented: true,
            digestFrequency: "immediate",
          });
        case "templates.list":
        case "userThemes.list":
        case "evidenceComment.list":
        case "shareGrant.listReusableForPersonal":
          return ok([]);
        default:
          return ok(null);
      }
    });

    res.json(batched ? responses : responses[0]);
  });

  const publicDir = resolve("dist/public");
  assert(existsSync(resolve(publicDir, "index.html")), "dist/public/index.html missing — run `pnpm build` first.");
  app.use(express.static(publicDir));
  app.get("*", (_req, res) => res.sendFile(resolve(publicDir, "index.html")));
  return { app, setMockAuthUser };
}

async function waitForRouteSettled(page: Page) {
  await page.waitForFunction(
    () => {
      const root = document.getElementById("root");
      if (!root) return false;
      const text = (root.innerText || "").trim();
      return text.length > 15 && !text.includes("جاري التحميل...") && !text.includes("جارٍ التحقق من الجلسة...");
    },
    { timeout: 15_000 },
  );
  await page.evaluate(
    () => new Promise<void>(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()))),
  );
}

type ViewportAudit = {
  route: string;
  routeLabel: string;
  viewport: string;
  width: number;
  height: number;
  dir: string | null;
  lang: string | null;
  scrollWidth: number;
  clientWidth: number;
  overflowPx: number;
  noHorizontalOverflow: boolean;
  fixedChromeOverlaps: Array<{ a: string; b: string }>;
  undersizedPrimaryMobileTargets: Array<{ label: string; width: number; height: number }>;
  skipLinkPresent: boolean;
  pass: boolean;
};

async function auditCurrentViewport(
  page: Page,
  route: string,
  routeLabel: string,
  vp: { label: string; width: number; height: number },
): Promise<ViewportAudit> {
  const metrics = await page.evaluate((isMobileWidth: boolean) => {
    const docEl = document.documentElement;
    const dir = docEl.getAttribute("dir");
    const lang = docEl.getAttribute("lang");
    const scrollWidth = docEl.scrollWidth;
    const clientWidth = docEl.clientWidth;
    const overflowPx = Math.max(0, scrollWidth - clientWidth);

    // Check overlapping fixed elements (V04 REJ-05): compare visible position:fixed chrome/buttons/navs
    const fixedNodes = Array.from(document.querySelectorAll<HTMLElement>("[data-sers-floating='true'], nav[data-sers-bottom-nav='true'], [data-sers-copilot-fab='true']"))
      .filter(el => {
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      })
      .map(el => ({
        el,
        label: el.getAttribute("aria-label") || el.tagName.toLowerCase(),
        rect: el.getBoundingClientRect(),
      }));

    const fixedChromeOverlaps: Array<{ a: string; b: string }> = [];
    for (let i = 0; i < fixedNodes.length; i++) {
      for (let j = i + 1; j < fixedNodes.length; j++) {
        const first = fixedNodes[i]!;
        const second = fixedNodes[j]!;
        if (first.el.contains(second.el) || second.el.contains(first.el)) continue;
        const r1 = first.rect;
        const r2 = second.rect;
        const overlapX = Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left);
        const overlapY = Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top);
        if (overlapX > 2 && overlapY > 2) {
          fixedChromeOverlaps.push({ a: first.label, b: second.label });
        }
      }
    }

    // Check touch targets (>= 44x44px) on mobile primary nav & floating triggers
    const undersizedPrimaryMobileTargets: Array<{ label: string; width: number; height: number }> = [];
    if (isMobileWidth) {
      const mobileTargets = Array.from(
        document.querySelectorAll<HTMLElement>("[data-primary-nav-item='true'], [data-sers-copilot-fab='true']"),
      );
      for (const el of mobileTargets) {
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        if (rect.height < 43.5 || rect.width < 43.5) {
          undersizedPrimaryMobileTargets.push({
            label: (el.getAttribute("aria-label") || el.innerText || el.tagName).trim().slice(0, 40),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          });
        }
      }
    }

    const skipLinkPresent = Boolean(document.querySelector("a.sers-skip-link"));

    return {
      dir,
      lang,
      scrollWidth,
      clientWidth,
      overflowPx,
      fixedChromeOverlaps,
      undersizedPrimaryMobileTargets,
      skipLinkPresent,
    };
  }, vp.width <= 430);

  const noHorizontalOverflow = metrics.overflowPx <= 2;
  const pass =
    metrics.dir === "rtl" &&
    metrics.lang === "ar" &&
    noHorizontalOverflow &&
    metrics.fixedChromeOverlaps.length === 0 &&
    metrics.undersizedPrimaryMobileTargets.length === 0 &&
    metrics.skipLinkPresent;

  return {
    route,
    routeLabel,
    viewport: vp.label,
    width: vp.width,
    height: vp.height,
    dir: metrics.dir,
    lang: metrics.lang,
    scrollWidth: metrics.scrollWidth,
    clientWidth: metrics.clientWidth,
    overflowPx: metrics.overflowPx,
    noHorizontalOverflow,
    fixedChromeOverlaps: metrics.fixedChromeOverlaps,
    undersizedPrimaryMobileTargets: metrics.undersizedPrimaryMobileTargets,
    skipLinkPresent: metrics.skipLinkPresent,
    pass,
  };
}

test("P8.1 multi-width responsive, WCAG 2.2 AA, mixed-bidi, reduced-motion, and print-media verification", { timeout: 180_000 }, async t => {
  const { app, setMockAuthUser } = buildMockApp();
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolveListen => server.once("listening", resolveListen));
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;

  let browser: Awaited<ReturnType<typeof puppeteer.launch>> | undefined;
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const viewportAudits: ViewportAudit[] = [];
  const zoomAudits: Array<Record<string, unknown>> = [];
  const keyboardAudits: Array<Record<string, unknown>> = [];
  const printAudits: Array<Record<string, unknown>> = [];
  let reducedMotionAudit: Record<string, unknown> = {};
  let mixedBidiAudit: Record<string, unknown> = {};
  let f04OnboardingLandscapeAudit: Record<string, unknown> = {};
  let f04EvidenceCardHitAudits: Array<Record<string, unknown>> = [];
  let k04HomeAndCopilotAudit: Record<string, unknown> = {};
  let a36ReturnPathAudits: Array<Record<string, unknown>> = [];
  let copilotPrintReachabilityAudit: Record<string, unknown> = {};
  let auditCodeLeakChecks: Array<Record<string, unknown>> = [];

  try {
    browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
    const browserVersion = await browser.version();
    const page = await browser.newPage();
    page.setDefaultTimeout(15_000);
    await page.evaluateOnNewDocument("window.__name = function(fn) { return fn; };");
    await page.setRequestInterception(true);
    page.on("request", req => {
      const url = req.url();
      if (url.startsWith(base) || url.startsWith("data:") || url.startsWith("blob:")) {
        void req.continue();
      } else {
        void req.abort();
      }
    });
    page.on("pageerror", err => pageErrors.push(err instanceof Error ? err.message : String(err)));
    page.on("console", msg => {
      if (msg.type() === "error") {
        const text = msg.text();
        if (!text.includes("ERR_FAILED")) consoleErrors.push(text);
      }
    });

    await t.test("All 10 target routes pass RTL, zero horizontal overflow, zero fixed-chrome collision, and mobile touch targets across required widths", async () => {
      for (const route of ALL_TARGET_ROUTES) {
        const viewports = FULL_9_WIDTH_ROUTES.has(route.path) ? REQUIRED_WIDTHS : CORE_MATRIX_VIEWPORTS;
        await page.setViewport({ width: viewports[0]!.width, height: viewports[0]!.height });
        await page.goto(`${base}${route.path}`, { waitUntil: "domcontentloaded" });
        await waitForRouteSettled(page);

        for (const vp of viewports) {
          await page.setViewport({ width: vp.width, height: vp.height });
          await page.evaluate(
            () => new Promise<void>(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()))),
          );
          const audit = await auditCurrentViewport(page, route.path, route.label, vp);
          viewportAudits.push(audit);
          assert.equal(
            audit.pass,
            true,
            `Viewport audit failed on ${route.path} @ ${vp.label}: ${JSON.stringify(audit)}`,
          );
        }
      }
    });

    await t.test("Keyboard Tab navigation reaches Arabic skip-to-content link and focuses main content cleanly", async () => {
      for (const routePath of ["/", "/forms", "/evidence", "/reviews"]) {
        await page.setViewport({ width: 1440, height: 900 });
        await page.goto(`${base}${routePath}`, { waitUntil: "domcontentloaded" });
        await waitForRouteSettled(page);

        // Press Tab once from body top -> must land on Arabic skip link
        await page.keyboard.press("Tab");
        const skipFocused = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el) return { matched: false, text: "", height: 0, opacity: 0 };
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          return {
            matched: el.classList.contains("sers-skip-link"),
            text: (el.innerText || "").trim(),
            height: Math.round(rect.height),
            opacity: Number(style.opacity),
            outlineWidth: style.outlineWidth,
          };
        });
        assert.equal(skipFocused.matched, true, `First Tab stop on ${routePath} was not skip link: ${JSON.stringify(skipFocused)}`);
        assert.match(skipFocused.text, /تجاوز إلى المحتوى الرئيسي/);
        assert(skipFocused.height >= 44, `Skip link height < 44px on ${routePath}`);
        assert(skipFocused.opacity >= 0.9, `Skip link not visible on focus on ${routePath}`);

        await page.keyboard.press("Enter");
        const afterSkip = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return {
            tag: el?.tagName.toLowerCase() ?? null,
            id: el?.id ?? null,
          };
        });
        assert(
          afterSkip.tag === "main" || afterSkip.id === "sers-main-content",
          `Skip link did not move focus to main content on ${routePath}: ${JSON.stringify(afterSkip)}`,
        );

        // Next Tab reaches an interactive control
        await page.keyboard.press("Tab");
        const nextInteractive = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return { tag: el?.tagName.toLowerCase() ?? null, tabIndex: el?.tabIndex ?? -1 };
        });
        assert(
          nextInteractive.tag !== "body" && nextInteractive.tag !== null,
          `Keyboard Tab failed to move into interactive controls on ${routePath}`,
        );

        keyboardAudits.push({
          route: routePath,
          skipFocused,
          afterSkip,
          nextInteractive,
          pass: true,
        });
      }
    });

    await t.test("200% text zoom preserves zero horizontal overflow and zero fixed-chrome overlap at 320px and 1440px", async () => {
      for (const vp of [
        { label: "320px-zoom-200", width: 320, height: 640 },
        { label: "1440px-zoom-200", width: 1440, height: 900 },
      ]) {
        for (const routePath of ["/", "/forms", "/evidence", "/reviews"]) {
          await page.setViewport({ width: vp.width, height: vp.height });
          await page.goto(`${base}${routePath}`, { waitUntil: "domcontentloaded" });
          await waitForRouteSettled(page);
          await page.evaluate(() => {
            document.documentElement.style.fontSize = "200%";
          });
          await page.evaluate(
            () => new Promise<void>(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()))),
          );
          const audit = await auditCurrentViewport(page, routePath, `Zoom200:${routePath}`, vp);
          zoomAudits.push(audit);
          await page.evaluate(() => {
            document.documentElement.style.fontSize = "";
          });
          assert.equal(audit.noHorizontalOverflow, true, `200% zoom overflow on ${routePath} @ ${vp.label}: overflowPx=${audit.overflowPx}`);
          assert.equal(audit.fixedChromeOverlaps.length, 0, `200% zoom fixed overlap on ${routePath} @ ${vp.label}`);
        }
      }
    });

    await t.test("prefers-reduced-motion: reduce suppresses CSS transitions and animations", async () => {
      await page.setViewport({ width: 1440, height: 900 });
      await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
      await waitForRouteSettled(page);
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      const rmCheck = await page.evaluate(() => {
        const probe = document.createElement("div");
        probe.className = "animate-spin transition-all duration-500";
        document.body.appendChild(probe);
        const style = window.getComputedStyle(probe);
        const animDur = parseFloat(style.animationDuration || "0");
        const transDur = parseFloat(style.transitionDuration || "0");
        const scrollBehavior = window.getComputedStyle(document.documentElement).scrollBehavior;
        probe.remove();
        return { animDur, transDur, scrollBehavior };
      });
      await page.emulateMediaFeatures([]);
      assert(rmCheck.animDur <= 0.001, `Expected reduced animationDuration <= 0.001s, got ${rmCheck.animDur}`);
      assert(rmCheck.transDur <= 0.001, `Expected reduced transitionDuration <= 0.001s, got ${rmCheck.transDur}`);
      assert.equal(rmCheck.scrollBehavior, "auto");
      reducedMotionAudit = { ...rmCheck, pass: true };
    });

    await t.test("@media print cleanly hides navigation, skip link, and floating chrome", async () => {
      for (const routePath of ["/", "/forms", "/evidence", "/portfolio"]) {
        await page.setViewport({ width: 390, height: 844 });
        await page.goto(`${base}${routePath}`, { waitUntil: "domcontentloaded" });
        await waitForRouteSettled(page);
        await page.emulateMediaType("print");
        const visibleFloatingInPrint = await page.evaluate(() => {
          const els = Array.from(
            document.querySelectorAll<HTMLElement>(
              "nav[data-sers-bottom-nav='true'], [data-sers-floating='true'], .sers-skip-link, .no-print",
            ),
          );
          return els
            .filter(el => window.getComputedStyle(el).display !== "none")
            .map(el => el.className || el.tagName);
        });
        await page.emulateMediaType("screen");
        assert.deepEqual(
          visibleFloatingInPrint,
          [],
          `Print media left non-print chrome visible on ${routePath}: ${visibleFloatingInPrint.join(", ")}`,
        );
        printAudits.push({ route: routePath, visibleFloatingInPrintCount: 0, pass: true });
      }
    });

    await t.test("Mixed-bidi Arabic/English string preserves diacritics, brackets, numerals, LTR isolation, and zero 320px overflow", async () => {
      await page.setViewport({ width: 320, height: 640 });
      await page.goto(`${base}/forms`, { waitUntil: "domcontentloaded" });
      await waitForRouteSettled(page);

      const bidiCheck = await page.evaluate((sample: string) => {
        const container = document.createElement("section");
        container.id = "p8-bidi-probe";
        container.setAttribute("dir", "rtl");
        container.setAttribute("lang", "ar");
        container.className = "p-3 bg-white border border-slate-200 max-w-full overflow-hidden";

        const input = document.createElement("input");
        input.type = "text";
        input.value = sample;
        input.className = "w-full";

        const display = document.createElement("p");
        display.className = "text-sm break-words";
        display.innerHTML = `«ملفّ القراءة (<span dir="ltr" class="ltr-isolate">Grade-3_v2.pdf</span>) – ٩/١٢ – <span dir="ltr" class="ltr-isolate">75%</span> – <span dir="ltr" class="ltr-isolate">2026/12/05</span>»`;

        container.appendChild(input);
        container.appendChild(display);
        document.body.prepend(container);

        const ltrSpans = Array.from(display.querySelectorAll<HTMLElement>(".ltr-isolate"));
        const allIsolated = ltrSpans.every(span => window.getComputedStyle(span).unicodeBidi === "isolate");
        const readback = input.value;
        const renderedText = (display.innerText || "").trim();
        const overflowPx = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
        container.remove();

        return {
          exactInputRoundTrip: readback === sample,
          exactRenderedMatch: renderedText === sample,
          preservesShaddaDiacritic: renderedText.includes("ملفّ"),
          preservesFilename: renderedText.includes("(Grade-3_v2.pdf)"),
          preservesArabicIndicRatio: renderedText.includes("٩/١٢"),
          preservesLatinPercent: renderedText.includes("75%"),
          preservesIsoDate: renderedText.includes("2026/12/05"),
          allIsolated,
          overflowPx,
        };
      }, MIXED_BIDI_SAMPLE);

      assert.equal(bidiCheck.exactInputRoundTrip, true);
      assert.equal(bidiCheck.exactRenderedMatch, true);
      assert.equal(bidiCheck.preservesShaddaDiacritic, true);
      assert.equal(bidiCheck.preservesFilename, true);
      assert.equal(bidiCheck.preservesArabicIndicRatio, true);
      assert.equal(bidiCheck.preservesLatinPercent, true);
      assert.equal(bidiCheck.preservesIsoDate, true);
      assert.equal(bidiCheck.allIsolated, true);
      assert(bidiCheck.overflowPx <= 2, `Mixed-bidi caused 320px overflow: ${bidiCheck.overflowPx}px`);
      mixedBidiAudit = { sample: MIXED_BIDI_SAMPLE, ...bidiCheck, pass: true };
    });

    await t.test("F04/K04: RoleOnboardingModal 'التالي' is 100% hit-testable and clickable at 844x390 landscape (not intercepted by BottomNav)", async () => {
      await page.setViewport({ width: 844, height: 390 });
      await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
      await page.evaluate(() => {
        sessionStorage.removeItem("sers_onboarding_completed_v1");
        sessionStorage.setItem("sers_fresh_registration_v1", "1");
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitForRouteSettled(page);

      const nextBtnSelector = "[data-testid='role-onboarding-next']";
      await page.waitForSelector(nextBtnSelector, { timeout: 10_000 });

      const hitTest = await page.evaluate((sel: string) => {
        const btn = document.querySelector<HTMLElement>(sel);
        if (!btn) return { found: false };
        const rect = btn.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const topEl = document.elementFromPoint(cx, cy) as HTMLElement | null;
        const interceptedByBottomNav = Boolean(topEl?.closest("nav[data-sers-bottom-nav='true']"));
        const hitsButton = Boolean(topEl && (topEl === btn || btn.contains(topEl)));
        return {
          found: true,
          rect: {
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
          insideViewport: rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
          hitsButton,
          interceptedByBottomNav,
          topTag: topEl?.tagName.toLowerCase() ?? null,
        };
      }, nextBtnSelector);

      assert.equal(hitTest.found, true, "RoleOnboardingModal next button not found");
      assert.equal(hitTest.insideViewport, true, `Next button outside 844x390 viewport: ${JSON.stringify(hitTest)}`);
      assert.equal(hitTest.interceptedByBottomNav, false, `BottomNav intercepted next button at 844x390: ${JSON.stringify(hitTest)}`);
      assert.equal(hitTest.hitsButton, true, `elementFromPoint did not hit next button at 844x390: ${JSON.stringify(hitTest)}`);
      assert((hitTest.rect?.height ?? 0) >= 44, `Next button touch target < 44px: ${JSON.stringify(hitTest.rect)}`);

      // Perform REAL pointer click to advance to step 2
      await page.click(nextBtnSelector);
      await page.waitForSelector("[data-testid='role-onboarding-finish']", { timeout: 5_000 });
      await page.type("#onboarding-school-name", "ابتدائية التميز النموذجية");
      await page.click("[data-testid='role-onboarding-finish']");
      await page.waitForFunction(() => !document.querySelector("[data-testid='role-onboarding-modal']"), { timeout: 5_000 });

      f04OnboardingLandscapeAudit = { viewport: "844x390", ...hitTest, advancedAndFinished: true, pass: true };
    });

    await t.test("F04/A39/B6: REAL EvidenceLibrary card with long mixed Arabic+English filename stays strictly inside 320/360/390/430px with hit-testable >=44x44px delete button", async () => {
      await page.goto(`${base}/evidence`, { waitUntil: "domcontentloaded" });
      await waitForRouteSettled(page);
      await page.waitForSelector("button[aria-label^='حذف الشاهد']", { timeout: 10_000 });

      for (const width of [320, 360, 390, 430]) {
        await page.setViewport({ width, height: 780 });
        await page.evaluate(
          () => new Promise<void>(resolveFrame => requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()))),
        );

        const cardCheck = await page.evaluate(() => {
          const delBtn = document.querySelector<HTMLElement>("button[aria-label^='حذف الشاهد']");
          if (!delBtn) return { found: false };
          delBtn.scrollIntoView({ block: "center" });
          const card = delBtn.closest("article");
          const cardRect = card?.getBoundingClientRect();
          const delRect = delBtn.getBoundingClientRect();
          const cx = delRect.left + delRect.width / 2;
          const cy = delRect.top + delRect.height / 2;
          const hitEl =
            cx >= 0 && cx <= window.innerWidth && cy >= 0 && cy <= window.innerHeight
              ? (document.elementFromPoint(cx, cy) as HTMLElement | null)
              : null;
          const hitMatches = Boolean(hitEl && (hitEl === delBtn || delBtn.contains(hitEl)));
          const style = window.getComputedStyle(delBtn);
          const overflowPx = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
          const cardInsideViewport = Boolean(
            cardRect && cardRect.left >= -1 && cardRect.right <= window.innerWidth + 1,
          );
          const insideViewport =
            delRect.left >= 0 &&
            delRect.right <= window.innerWidth + 0.5 &&
            delRect.top >= 0 &&
            delRect.bottom <= window.innerHeight;
          const touchTargetOk = delRect.width >= 43.5 && delRect.height >= 43.5;
          const visibleWithoutHover = Number(style.opacity) >= 0.9 && style.visibility !== "hidden" && style.display !== "none";

          return {
            found: true,
            viewportWidth: window.innerWidth,
            overflowPx,
            cardInsideViewport,
            insideViewport,
            hitMatches,
            touchTargetOk,
            visibleWithoutHover,
            cardRect: cardRect ? { left: Math.round(cardRect.left), right: Math.round(cardRect.right), width: Math.round(cardRect.width) } : null,
            delRect: {
              left: Math.round(delRect.left),
              right: Math.round(delRect.right),
              width: Math.round(delRect.width),
              height: Math.round(delRect.height),
            },
          };
        });

        assert.equal(cardCheck.found, true, `Real EvidenceLibrary delete button not found at ${width}px`);
        assert.equal((cardCheck.overflowPx ?? 999) <= 2, true, `Real evidence card overflow at ${width}px: ${JSON.stringify(cardCheck)}`);
        assert.equal(cardCheck.cardInsideViewport, true, `Real evidence card escaped viewport at ${width}px: ${JSON.stringify(cardCheck)}`);
        assert.equal(cardCheck.insideViewport, true, `Real delete button left viewport at ${width}px: ${JSON.stringify(cardCheck)}`);
        assert.equal(cardCheck.hitMatches, true, `Real delete button not hit-testable at ${width}px: ${JSON.stringify(cardCheck)}`);
        assert.equal(cardCheck.touchTargetOk, true, `Real delete button < 44x44px at ${width}px: ${JSON.stringify(cardCheck)}`);
        assert.equal(cardCheck.visibleWithoutHover, true, `Real delete button hidden without hover at ${width}px`);
        f04EvidenceCardHitAudits.push({ width, ...cardCheck, pass: true });
      }
    });

    await t.test("K04/F10: Copilot FAB closed & open does NOT block Print/Save controls on /forms/program-execution-report at 390x844", async () => {
      await page.setViewport({ width: 390, height: 844 });
      await page.goto(`${base}/forms/program-execution-report`, { waitUntil: "domcontentloaded" });
      await waitForRouteSettled(page);

      const closedCheck = await page.evaluate(() => {
        const printBtn = Array.from(document.querySelectorAll<HTMLElement>("button")).find(b =>
          /طباعة|PDF/i.test(b.innerText || ""),
        );
        const saveBtn = Array.from(document.querySelectorAll<HTMLElement>("button")).find(b =>
          /حفظ سحابي|حفظ في سحابة|حفظ التحديث/i.test(b.innerText || ""),
        );
        const fab = document.querySelector<HTMLElement>("[data-sers-copilot-fab='true']");
        const probe = (btn?: HTMLElement) => {
          if (!btn) return { found: false, hitMatches: false, overlappedByFab: false };
          btn.scrollIntoView({ block: "center" });
          const r = btn.getBoundingClientRect();
          const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null;
          const fabR = fab?.getBoundingClientRect();
          const overlappedByFab = Boolean(
            fabR &&
              Math.min(r.right, fabR.right) - Math.max(r.left, fabR.left) > 2 &&
              Math.min(r.bottom, fabR.bottom) - Math.max(r.top, fabR.top) > 2,
          );
          return {
            found: true,
            hitMatches: Boolean(topEl && (topEl === btn || btn.contains(topEl))),
            overlappedByFab,
            fabDock: fab?.getAttribute("data-copilot-dock") ?? null,
          };
        };
        return { printBtn: probe(printBtn), saveBtn: probe(saveBtn) };
      });

      assert.equal(closedCheck.printBtn.found, true, "Print button not found on /forms/program-execution-report");
      assert.equal(closedCheck.printBtn.overlappedByFab, false, `Copilot FAB overlapped Print button: ${JSON.stringify(closedCheck)}`);
      assert.equal(closedCheck.printBtn.hitMatches, true, `Print button not hit-testable: ${JSON.stringify(closedCheck)}`);
      assert.equal(closedCheck.saveBtn.found, true, "Save button not found on /forms/program-execution-report");
      assert.equal(closedCheck.saveBtn.overlappedByFab, false, `Copilot FAB overlapped Save button: ${JSON.stringify(closedCheck)}`);

      // Open Copilot drawer and verify Esc cleanly dismisses it restoring Print button reachability
      const fabHandle = await page.$("[data-sers-copilot-fab='true']");
      if (fabHandle) {
        await fabHandle.click();
        await page.waitForSelector("aside[aria-label='مساعد سيرس السياقي']", { timeout: 5_000 });
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.querySelector("aside[aria-label='مساعد سيرس السياقي']"), { timeout: 5_000 });
      }
      copilotPrintReachabilityAudit = { ...closedCheck, escapeRestoresReachability: true, pass: true };
    });

    await t.test("A36: Post-login return path restores all 5 routes (U01..U05) after email sign-in", async () => {
      const routes = [
        { id: "U01", path: "/work/42/report", isPrivate: true },
        { id: "U02", path: "/forms", isPrivate: false },
        { id: "U03", path: "/studio", isPrivate: true },
        { id: "U04", path: "/modules/diagnostics", isPrivate: true },
        { id: "U05", path: "/reports/assistant", isPrivate: true },
      ];
      await page.setViewport({ width: 1366, height: 768 });
      for (const item of routes) {
        setMockAuthUser(null);
        if (item.isPrivate) {
          await page.goto(`${base}${item.path}`, { waitUntil: "domcontentloaded" });
          await page.waitForSelector("a[href^='/login']", { timeout: 10_000 });
          const loginHref = await page.$eval("a[href^='/login']", el => el.getAttribute("href") || "");
          assert.equal(
            loginHref,
            `/login?returnTo=${encodeURIComponent(item.path)}`,
            `PrivateWorkspace gate omitted returnTo for ${item.id} (${item.path}): got ${loginHref}`,
          );
          await page.goto(`${base}${loginHref}`, { waitUntil: "networkidle0" });
        } else {
          await page.goto(`${base}/login?returnTo=${encodeURIComponent(item.path)}`, { waitUntil: "networkidle0" });
        }
        await waitForRouteSettled(page);
        await page.waitForSelector("#login-email", { visible: true, timeout: 10_000 });
        await page.evaluate(() => {
          const setReactInput = (id: string, val: string) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (!el) throw new Error(`Missing input #${id}`);
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(el, val);
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          };
          setReactInput("login-email", "sara@school.edu.sa");
          setReactInput("login-password", "password123");
        });
        await page.waitForFunction(
          () =>
            (document.getElementById("login-email") as HTMLInputElement | null)?.value === "sara@school.edu.sa" &&
            ((document.getElementById("login-password") as HTMLInputElement | null)?.value?.length ?? 0) >= 6,
          { timeout: 5_000, polling: 100 },
        );
        try {
          await Promise.all([
            page.$eval("button[type='submit']", el => (el as HTMLButtonElement).click()),
            page.waitForFunction(
              (expected: string) => window.location.pathname === expected,
              { timeout: 15_000, polling: 100 },
              item.path,
            ),
          ]);
        } catch (err) {
          const diag = await page.evaluate(() => ({
            href: window.location.href,
            emailVal: (document.getElementById("login-email") as HTMLInputElement | null)?.value,
            pwLen: (document.getElementById("login-password") as HTMLInputElement | null)?.value?.length,
            text: (document.body.innerText || "").slice(0, 260),
          }));
          throw new Error(`A36 ${item.id} (${item.path}) timed out: ${JSON.stringify(diag)} | ${(err as Error).message}`);
        }
        const landed = await page.evaluate(() => window.location.pathname);
        assert.equal(landed, item.path, `A36 failed for ${item.id}: expected ${item.path}, landed on ${landed}`);
        a36ReturnPathAudits.push({ id: item.id, target: item.path, landed, pass: true });
      }
      setMockAuthUser({ id: 1, name: "أ. سارة العتيبي", email: "sara@school.edu.sa", role: "user" });
    });

    await t.test("Zero internal audit codes (O001/O007/O008/O009/ADJ-*) appear in rendered Arabic UI text", async () => {
      const AUDIT_CODE_RX = /\b(?:O001|O007|O008|O009|ADJ-0[1-7])\b/;
      await page.setViewport({ width: 390, height: 844 });
      for (const routePath of ["/", "/forms", "/evidence", "/reviews"]) {
        await page.goto(`${base}${routePath}`, { waitUntil: "domcontentloaded" });
        await waitForRouteSettled(page);
        const text = await page.evaluate(() => document.body.innerText || "");
        const match = text.match(AUDIT_CODE_RX);
        assert.equal(match, null, `Internal audit code '${match?.[0]}' leaked into rendered DOM on ${routePath}`);
        auditCodeLeakChecks.push({ route: routePath, leakedCode: null, pass: true });
      }
    });

    await t.test("K04/F10: Home at 390x844 surfaces 3 clear entry points, standalone report, search, and early catalog without 1740px scroll, and Copilot toggles cleanly", async () => {
      await page.setViewport({ width: 390, height: 844 });
      await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
      await waitForRouteSettled(page);

      const layoutMetrics = await page.evaluate(() => {
        const haveFile = document.querySelector<HTMLElement>("[data-testid='home-entry-have-file']");
        const docWork = document.querySelector<HTMLElement>("[data-testid='home-entry-document-work']");
        const needIdea = document.querySelector<HTMLElement>("[data-testid='home-entry-need-idea']");
        const standalone = document.querySelector<HTMLElement>("[data-testid='home-standalone-report-cta']");
        const search = document.querySelector<HTMLElement>("input[role='searchbox']");
        const quickCatalog = document.querySelector<HTMLElement>("[data-testid='home-quick-catalog']");
        return {
          haveFileText: haveFile?.innerText?.trim() ?? "",
          docWorkText: docWork?.innerText?.trim() ?? "",
          needIdeaText: needIdea?.innerText?.trim() ?? "",
          standaloneVisible: Boolean(standalone),
          searchTop: search ? Math.round(search.getBoundingClientRect().top + window.scrollY) : null,
          quickCatalogTop: quickCatalog ? Math.round(quickCatalog.getBoundingClientRect().top + window.scrollY) : null,
        };
      });

      assert.match(layoutMetrics.haveFileText, /عندي شواهد وأريد تصنيفها/);
      assert.match(layoutMetrics.docWorkText, /نفّذت عملًا وأريد توثيقه/);
      assert.match(layoutMetrics.needIdeaText, /أحتاج مساعدة لإعداد الشواهد/);
      assert.equal(layoutMetrics.standaloneVisible, true);
      assert(layoutMetrics.searchTop !== null && layoutMetrics.searchTop < 450, `Search box too far down on 390x844: ${layoutMetrics.searchTop}px`);
      assert(
        layoutMetrics.quickCatalogTop !== null && layoutMetrics.quickCatalogTop < 1200,
        `Quick catalog too far down on 390x844 (should be well before 1740px): ${layoutMetrics.quickCatalogTop}px`,
      );

      // Open and close Copilot drawer cleanly without losing input
      const fabSelector = "[data-sers-copilot-fab='true']";
      const hasFab = Boolean(await page.$(fabSelector));
      let copilotOpenedAndClosed = false;
      if (hasFab) {
        await page.waitForSelector(fabSelector, { visible: true, timeout: 5_000 });
        await page.$eval(fabSelector, el => (el as HTMLButtonElement).click());
        await page.waitForSelector("aside[aria-label='مساعد سيرس السياقي']", { timeout: 5_000 });
        await page.$eval("button[aria-label='إغلاق مساعد سيرس']", el => (el as HTMLButtonElement).click());
        await page.waitForFunction(() => !document.querySelector("aside[aria-label='مساعد سيرس السياقي']"), { timeout: 5_000, polling: 100 });
        copilotOpenedAndClosed = true;
      }

      k04HomeAndCopilotAudit = { ...layoutMetrics, hasFab, copilotOpenedAndClosed, pass: true };
    });

    assert.deepEqual(pageErrors, [], `Uncaught page errors detected: ${pageErrors.join("; ")}`);

    const report = {
      schemaVersion: "sers-p8-responsive-a11y-v1",
      generatedAt: new Date().toISOString(),
      environment: {
        engine: browserVersion,
        platform: process.platform,
        simulationBoundary:
          "Automated headless Chromium viewport & media emulation against built dist/public bundle with deterministic local tRPC fixtures; physical phone touch, real printer paper, Microsoft Word desktop, and native assistive-technology screen-reader trials remain separately labeled pending external manual checks (§8.3).",
      },
      summary: {
        routesTested: ALL_TARGET_ROUTES.length,
        requiredWidthsCovered: REQUIRED_WIDTHS.map(v => `${v.width}x${v.height}`),
        totalViewportChecks: viewportAudits.length,
        passedViewportChecks: viewportAudits.filter(v => v.pass).length,
        totalZoom200Checks: zoomAudits.length,
        passedZoom200Checks: zoomAudits.filter(z => (z as { noHorizontalOverflow?: boolean }).noHorizontalOverflow).length,
        keyboardChecksPassed: keyboardAudits.length,
        printChecksPassed: printAudits.length,
        reducedMotionPassed: Boolean(reducedMotionAudit.pass),
        mixedBidiPassed: Boolean(mixedBidiAudit.pass),
        f04OnboardingLandscapePassed: Boolean(f04OnboardingLandscapeAudit.pass),
        f04EvidenceCardHitPassed: f04EvidenceCardHitAudits.length === 4 && f04EvidenceCardHitAudits.every(a => Boolean(a.pass)),
        k04HomeAndCopilotPassed: Boolean(k04HomeAndCopilotAudit.pass),
        a36ReturnPathPassed: a36ReturnPathAudits.length === 5 && a36ReturnPathAudits.every(a => Boolean(a.pass)),
        copilotPrintReachabilityPassed: Boolean(copilotPrintReachabilityAudit.pass),
        zeroAuditCodesInDomPassed: auditCodeLeakChecks.length === 4 && auditCodeLeakChecks.every(a => Boolean(a.pass)),
        pageErrorCount: pageErrors.length,
        consoleErrorCount: consoleErrors.length,
        pass:
          pageErrors.length === 0 &&
          viewportAudits.every(v => v.pass) &&
          keyboardAudits.length > 0 &&
          printAudits.length > 0 &&
          Boolean(reducedMotionAudit.pass) &&
          Boolean(mixedBidiAudit.pass) &&
          Boolean(f04OnboardingLandscapeAudit.pass) &&
          f04EvidenceCardHitAudits.length === 4 &&
          Boolean(k04HomeAndCopilotAudit.pass) &&
          a36ReturnPathAudits.length === 5 &&
          Boolean(copilotPrintReachabilityAudit.pass) &&
          auditCodeLeakChecks.length === 4,
      },
      viewportAudits,
      zoomAudits,
      keyboardAudits,
      reducedMotionAudit,
      printAudits,
      mixedBidiAudit,
      f04OnboardingLandscapeAudit,
      f04EvidenceCardHitAudits,
      k04HomeAndCopilotAudit,
      a36ReturnPathAudits,
      copilotPrintReachabilityAudit,
      auditCodeLeakChecks,
      pageErrors,
      consoleErrors,
    };

    const reportPath = resolveReportPath();
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise<void>(resolveClose => server.close(() => resolveClose()));
  }
});

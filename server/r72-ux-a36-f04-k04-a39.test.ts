import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPrivateGateAuthLinks } from "../client/src/components/PrivateWorkspace";
import { readSafeReturnToFromSearch } from "../client/src/pages/LoginPage";
import { FONT_OPTIONS as SELECTOR_FONTS } from "../client/src/components/TemplateSelector";
import {
  USER_FACING_CATALOG_META,
  resolveUserFacingCatalogBoundaryNote,
  resolveUserFacingSectionStatus,
  stripInternalAuditCodes,
} from "../shared/catalog-status";
import { sections } from "../client/src/lib/data";

const readRepo = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), "utf8");

const stripComments = (src: string) =>
  src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("R7.2 Wave 1 UX, Auth Return-Path (A36), Mobile/RTL (F04/K04/B6) & A11y (A39)", () => {
  it("A36: preserves and restores safe returnTo across all 5 U01..U05 routes while rejecting open redirects", () => {
    const uRoutes = [
      "/work/42/report",
      "/forms",
      "/studio",
      "/modules/diagnostics",
      "/reports/assistant",
    ];

    for (const target of uRoutes) {
      const links = buildPrivateGateAuthLinks(target);
      expect(links.returnTo).toBe(target);
      expect(links.loginHref).toBe(`/login?returnTo=${encodeURIComponent(target)}`);
      expect(links.registerHref).toBe(`/register?returnTo=${encodeURIComponent(target)}`);
      expect(links.oauthHref).toBe(`/api/oauth/start?returnTo=${encodeURIComponent(target)}`);
      expect(readSafeReturnToFromSearch(`?returnTo=${encodeURIComponent(target)}`)).toBe(target);
    }

    // Negative open-redirect controls
    for (const evil of [
      "https://evil.example/phish",
      "//evil.example/steal",
      "/login",
      "/work/../admin",
      "/work/42?extra=1",
    ]) {
      expect(buildPrivateGateAuthLinks(evil).loginHref).toBe("/login");
      expect(readSafeReturnToFromSearch(`?returnTo=${encodeURIComponent(evil)}`)).toBe("/");
    }

    // Verify LoginPage and RegisterPage actually navigate(returnTo) instead of hardcoding navigate('/')
    const loginSrc = readRepo("client/src/pages/LoginPage.tsx");
    const registerSrc = readRepo("client/src/pages/RegisterPage.tsx");
    expect(loginSrc).toContain("navigate(returnTo)");
    expect(loginSrc).toContain("getLoginUrl(returnTo)");
    expect(registerSrc).toContain("navigate(returnTo)");
    expect(registerSrc).toContain("readSafeReturnToFromSearch");
  });

  it("F10 / Zero Audit Codes: stripInternalAuditCodes and owned Wave 1 UI files leak zero O0xx/ADJ-xx/Axx codes", () => {
    expect(stripInternalAuditCodes("تنبيه حوكمة (O008): اعتماد داخلي")).toBe("تنبيه حوكمة: اعتماد داخلي");
    expect(stripInternalAuditCodes("نموذج سيرس — غير موثق بإصدار رسمي مؤرخ (O009)")).toBe(
      "نموذج سيرس — غير موثق بإصدار رسمي مؤرخ",
    );
    expect(stripInternalAuditCodes("فحص كفاية المختبر (دليل الأداء ص 40 — A57)")).toBe(
      "فحص كفاية المختبر (دليل الأداء ص 40)",
    );
    expect(USER_FACING_CATALOG_META.store_pending_o001.label).not.toMatch(/O001/);
    expect(USER_FACING_CATALOG_META.excluded.description).not.toMatch(/ADJ-/);
    expect(resolveUserFacingCatalogBoundaryNote("12-6")).not.toMatch(/ADJ-/);

    for (const sec of sections) {
      const badge = resolveUserFacingSectionStatus(sec, Boolean(sec.route));
      expect(badge.label).not.toMatch(/\b(?:O001|O007|O008|O009|ADJ-\d+)\b/);
    }

    const wave1UiFiles = [
      "client/src/pages/Home.tsx",
      "client/src/pages/LoginPage.tsx",
      "client/src/pages/RegisterPage.tsx",
      "client/src/components/PrivateWorkspace.tsx",
      "client/src/components/RoleOnboardingModal.tsx",
      "client/src/components/BottomNav.tsx",
      "client/src/components/AppSidebar.tsx",
      "client/src/components/SersCopilotDrawer.tsx",
      "client/src/components/ReportShareActions.tsx",
      "client/src/components/RoleDiscoveryHubPanel.tsx",
      "client/src/components/EtecReportImporterCard.tsx",
      "client/src/components/TemplateSelector.tsx",
    ];
    for (const file of wave1UiFiles) {
      const clean = stripComments(readRepo(file));
      expect(clean, `Audit code leaked in ${file}`).not.toMatch(
        /\b(?:O001|O007|O008|O009|ADJ-0[1-7])\b/,
      );
    }
  });

  it("Removes mock counters (+500), fake setTimeout 2FA, and hardcoded sample school defaults", () => {
    const loginSrc = readRepo("client/src/pages/LoginPage.tsx");
    expect(loginSrc).not.toContain("+500 مستخدم نشط");
    expect(loginSrc).not.toContain("handleVerify2FA");
    expect(loginSrc).not.toContain("setTimeout(r, 800)");

    const etecSrc = readRepo("client/src/components/EtecReportImporterCard.tsx");
    expect(etecSrc).not.toContain('"مدرسة التميز النموذجية"');
  });

  it("A39 / B6: Bundles all offered Arabic UI fonts with real @font-face and fixes RTL date input direction", () => {
    const css = readRepo("client/src/index.css");
    expect(css).toContain("font-family: 'Cairo'");
    expect(css).toContain("font-family: 'Tajawal'");
    expect(css).toContain("font-family: 'Noto Kufi Arabic'");
    expect(css).toContain('input[type="date"]');
    expect(css).toContain("direction: ltr");
    expect(css).toContain("text-align: right;");

    // No unbundled Amiri option in TemplateSelector or TemplateManager
    expect(SELECTOR_FONTS.map(f => f.id)).toEqual(["Cairo", "Tajawal", "Noto Kufi Arabic"]);
    const tmSrc = readRepo("client/src/pages/TemplateManager.tsx");
    expect(tmSrc).not.toContain('value: "Amiri"');
    expect(tmSrc).not.toContain("confirm(");
  });

  it("A39 / F04 / K04: Dialogs/drawers implement keyboard Tab focus trapping and Copilot uses clean Arabic header", () => {
    for (const file of [
      "client/src/components/RoleOnboardingModal.tsx",
      "client/src/components/BottomNav.tsx",
      "client/src/components/AppSidebar.tsx",
      "client/src/components/SersCopilotDrawer.tsx",
    ]) {
      const src = readRepo(file);
      expect(src, `${file} must trap Tab focus`).toContain('event.key === "Tab"');
      expect(src, `${file} must close on Escape`).toContain('event.key === "Escape"');
    }

    const copilotSrc = readRepo("client/src/components/SersCopilotDrawer.tsx");
    expect(copilotSrc).not.toContain("(SERS Copilot)");
    expect(copilotSrc).toContain("hasMobileTopHeaderLane");

    const p8Harness = readRepo("tests/browser/p8-responsive-a11y-journeys.mts");
    expect(p8Harness).not.toContain("f04-evidence-card-probe");
    expect(p8Harness).toContain("A36: Post-login return path restores all 5 routes (U01..U05)");
    expect(p8Harness).toContain("REAL EvidenceLibrary card with long mixed Arabic+English filename");
  });
});

describe("R7.2 Wave 2A UX, Mobile Density (F10), Deep-Link Auth Return (P3.2) & A11y (A39)", () => {
  it("P3.2 / A36: preserves safe allowlisted query-param deep links while rejecting secret/hostile params", () => {
    const safeDeepLinks = [
      "/evidence?assetId=51",
      "/reviews?reviewId=501",
      "/modules/leadership?assignmentId=77",
      "/forms/program-execution-report?workId=42",
      "/evidence?criterion=std-1&tab=library",
      "/work?tab=reports&filter=recent",
    ];
    for (const target of safeDeepLinks) {
      const links = buildPrivateGateAuthLinks(target);
      expect(links.returnTo).toBe(target);
      expect(links.loginHref).toBe(`/login?returnTo=${encodeURIComponent(target)}`);
      expect(readSafeReturnToFromSearch(`?returnTo=${encodeURIComponent(target)}`)).toBe(target);
    }

    const rejectedDeepLinks = [
      "/work/123/report?token=secret",
      "/forms?next=https://evil.example",
      "/evidence?assetId=0",
      "/evidence?assetId=51&assetId=52",
      "/evidence?tab=https://evil.example",
      "/work/42?extra=1",
      "/reviews?reviewId=501#frag",
      "/evidence?a=1&b=2&c=3&d=4&e=5",
    ];
    for (const bad of rejectedDeepLinks) {
      expect(buildPrivateGateAuthLinks(bad).returnTo).toBe("/");
      expect(readSafeReturnToFromSearch(`?returnTo=${encodeURIComponent(bad)}`)).toBe("/");
    }
  });

  it("F10 / Zero Audit Codes: CatalogPage and SectionPage use clean user-facing metadata with 0 O0xx/ADJ codes", () => {
    for (const file of [
      "client/src/pages/CatalogPage.tsx",
      "client/src/pages/SectionPage.tsx",
    ]) {
      const src = readRepo(file);
      expect(src).toContain("USER_FACING_CATALOG_META");
      expect(src).toContain("resolveUserFacingCatalogBoundaryNote");
      expect(src).toContain("stripInternalAuditCodes");
      const clean = stripComments(src);
      expect(clean, `Audit code leaked in ${file}`).not.toMatch(
        /\b(?:O001|O007|O008|O009|ADJ-0[1-7])\b/,
      );
    }
  });

  it("F10: OfficialFormsStudioPage provides compact mobile filter drawer and clean single-row mobile editor toolbar", () => {
    const src = readRepo("client/src/pages/OfficialFormsStudioPage.tsx");
    expect(src).toContain('data-testid="forms-advanced-filters-toggle"');
    expect(src).toContain('data-testid="forms-editor-more-actions"');
    expect(src).toContain('data-testid="forms-catalog-grid"');
    // Preserve reports-eng P2.1 & A58 & A12 contracts
    expect(src).toContain('data-testid="official-partial-restore-banner"');
    expect(src).toContain('data-testid="demo-mode-banner"');
    expect(src).toContain("buildAuthorizedEvidenceAssetUrl");
  });

  it("A39 / K04: PortfolioBuilder uses unified AppSidebar, collapsible readiness summary, and explicit personal-info htmlFor labels", () => {
    const src = readRepo("client/src/pages/PortfolioBuilder.tsx");
    expect(src).toContain("<AppSidebar currentPath={location} />");
    expect(src).toContain("lg:mr-72");
    expect(src).toContain('data-testid="portfolio-readiness-summary"');
    expect(src).toContain('data-testid="portfolio-readiness-toggle"');
    expect(src).toContain("htmlFor={`portfolio-personal-${field.key}`}");
    expect(src).toContain("id={`portfolio-personal-${field.key}`}");
    // Preserve reports-eng independent QR grants & fullscreen aria-label
    expect(src).toContain('data-testid="criterion-independent-grants-panel"');
    expect(src).toContain('aria-label="الخروج من ملء الشاشة"');
  });

  it("A39 / F04: GradeAnalysis enforces >=44x44px student delete target and explicit labels while preserving <5 small-group redaction", () => {
    const src = readRepo("client/src/pages/GradeAnalysis.tsx");
    expect(src).toContain("<AppSidebar currentPath={location} />");
    expect(src).toContain('aria-label="حذف الطالب"');
    expect(src).toContain("min-h-11 min-w-11 h-11 w-11");
    expect(src).toContain("htmlFor={`grade-subject-${field.key}`}");
    expect(src).toContain('htmlFor="grade-subject-maxScore"');
    expect(src).toContain("aria-label={`اسم الطالب رقم ${index + 1}`}");
    expect(src).toContain("aria-label={`درجة الطالب رقم ${index + 1}`}");
    expect(src).toContain('id="grade-diag-pair-csv"');
    expect(src).toContain('aria-label="نوع سلسلة نافس"');
    // Preserve reports-eng <5 small-group redaction sidebar
    expect(src).toContain('data-testid="grade-quick-stats-sidebar"');
    expect(src).toContain('data-testid="quick-stats-small-group-notice"');
  });
});

describe("R7.2 Wave 2B Polish — PerformanceEvidence & EvidenceLibrary", () => {
  it("K04 / A39 / B6: PerformanceEvidence has unified AppSidebar, RTL date inputs, explicit labels, and zero audit codes", () => {
    const src = readRepo("client/src/pages/PerformanceEvidence.tsx");
    expect(src).toContain('<AppSidebar currentPath="/performance-evidence" />');
    expect(src).toContain('data-testid="perf-quick-starts-above-fold"');
    expect(src).toContain('dir="ltr"');
    expect(src).toContain("dir={field.type === 'date' ? 'ltr' : undefined}");
    expect(src).toContain("htmlFor={`perf-personal-${field.key}`}");
    expect(src).toContain('role="searchbox"');
    // Preserve @ai-content-eng & @evidence-eng Wave 2 wiring
    expect(src).toContain('data-testid="ai-field-diff-review"');
    expect(src).toContain("runClientClassificationBatch");
    expect(src).toContain("mergeOutboxOperations");
    const clean = stripComments(src);
    expect(clean).not.toMatch(/\b(?:O001|O007|O008|O009|ADJ-0[1-7])\b/);
    expect(clean).not.toContain("(A52)");
  });

  it("F04 / A39: EvidenceLibrary prevents long mixed-bidi filename overflow and labels all inputs", () => {
    const src = readRepo("client/src/pages/EvidenceLibrary.tsx");
    expect(src).toContain("overflow-x-hidden");
    expect(src).toContain("break-words [overflow-wrap:anywhere]");
    expect(src).toContain("min-h-11 min-w-11 shrink-0");
    expect(src).toContain('aria-label="ملاحظة ربط الشاهد بالمعيار"');
    expect(src).toContain("requestedAssetId");
    const clean = stripComments(src);
    expect(clean).not.toMatch(/\b(?:O001|O007|O008|O009|ADJ-0[1-7])\b/);
  });
});

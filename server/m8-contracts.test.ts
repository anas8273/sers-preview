import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CATALOG_HONEST_META,
  CATALOG_HONEST_STATUSES,
  resolveCatalogCardStatus,
} from "../shared/catalog-status";
import { getServiceEntryRoute, sections } from "../client/src/lib/data";
import { TEAM_PACK_LIST } from "../shared/role-pack-registry";
import { getRoleStandardPackStatus } from "../shared/role-standards-catalog";

const readClient = (relPath: string) =>
  readFileSync(resolve("client/src", relPath), "utf8");

describe("M8 cumulative contracts — responsive RTL, a11y, offline/409 recovery, empty states & M8-1 parity", () => {
  it("enforces SelfEvaluationPage encrypted privateLocalStorage backup, online/offline tracking, 409 CONFLICT recovery & explicit-save dirty gating", () => {
    const src = readClient("pages/SelfEvaluationPage.tsx");
    expect(src).toContain("privateLocalStorage");
    expect(src).toContain("sers:self-evaluation:");
    expect(src).toContain("navigator.onLine");
    expect(src).toContain("isTrpcConflictError");
    expect(src).toContain("ConflictRecoveryAlert");
    expect(src).toContain("copyLocalEdits");
    expect(src).toContain("reloadFromServer");
    expect(src).toContain("حفظ التقييم وخطة التحسين");
    expect(src).toContain("!canEdit || !dirty || conflictState || saveCycleMutation.isPending");
    expect(src).not.toContain("setTimeout(() => handleSave");
    expect(src).toContain("focus-visible:ring-2");

    const alertSrc = readClient("components/ConflictRecoveryAlert.tsx");
    expect(alertSrc).toContain("نسخ تعديلاتي المحلية");
    expect(alertSrc).toContain("اعتماد نسخة الخادم");
    expect(alertSrc).toContain('role="alert"');
  });

  it("enforces cloudRevision tracking & 409 CONFLICT recovery across all 4 legacy tools while keeping catalog-tools-persistence substrings verbatim", () => {
    const bannerSrc = readClient("components/ToolPersistenceBanner.tsx");
    expect(bannerSrc).toContain("ConflictRecoveryAlert");
    expect(bannerSrc).toContain("تحديث المراجعة من الخادم (مع إبقاء تعديلاتي)");

    const toolFiles = [
      "pages/CertificateBuilder.tsx",
      "pages/GradeAnalysis.tsx",
      "pages/TreatmentPlan.tsx",
      "pages/CoverBuilder.tsx",
    ];
    for (const file of toolFiles) {
      const src = readClient(file);
      expect(src).toContain("utils.domain.reportDraft.get.fetch");
      expect(src).toContain("expectedRevision: existingDraft?.draft.revision ?? 0");
      expect(src).toContain("cloudRevision");
      expect(src).toContain("isTrpcConflictError");
      expect(src).toContain("cloudConflictMessage");
    }
  });

  it("enforces ConflictRecoveryAlert, empty-school /account callout, orgsQuery.error retry, mr-12 lg:mr-0 clearance & role=tablist on all 4 Modules/* pages", () => {
    const moduleFiles = [
      "pages/Modules/LeadershipOpsPage.tsx",
      "pages/Modules/DiagnosticsModulesPage.tsx",
      "pages/Modules/SpecialistModulesPage.tsx",
      "pages/Modules/SupportModulesPage.tsx",
    ];
    for (const file of moduleFiles) {
      const src = readClient(file);
      expect(src).toContain("ConflictRecoveryAlert");
      expect(src).toContain("isTrpcConflictError");
      expect(src).toContain('reloadLabel="تحديث من الخادم"');
      expect(src).toContain("orgs.length === 0");
      expect(src).toContain('href="/account"');
      expect(src).toContain("orgsQuery.error");
      expect(src).toContain("إعادة المحاولة");
      expect(src).toContain("mr-12 min-w-0 lg:mr-0");
      expect(src).toContain('role="tablist"');
      expect(src).toContain('role="tab"');
      expect(src).toContain("aria-selected");
    }
  });

  it("enforces mobile header clearance, dialog width bounds, <main> landmarks on all 16 legacy pages, Arabic aria-labels & :focus-visible rules", () => {
    // 7 AppSidebar pages missing mr-12 lg:mr-0 previously
    for (const file of [
      "pages/AccountHub.tsx",
      "pages/NotificationsHub.tsx",
      "pages/ReviewsHub.tsx",
    ]) {
      expect(readClient(file)).toContain("mr-12");
      expect(readClient(file)).toContain("lg:mr-0");
    }

    // Dialog width guards
    const manusDialog = readClient("components/ManusDialog.tsx");
    expect(manusDialog).toContain("max-w-[calc(100vw-2rem)]");
    expect(manusDialog).not.toMatch(/(?:^|\s)w-\[400px\]/);

    expect(readClient("components/LegacyReportImportDialog.tsx")).toContain("sm:max-w-xl");
    expect(readClient("components/TemplateSwitchDialog.tsx")).toContain("sm:max-w-xl");
    const printQrDialog = readClient("components/PrintQrCardDialog.tsx");
    expect(printQrDialog).toContain("sm:max-w-2xl");
    expect(printQrDialog).toContain("max-h-[calc(100dvh-2rem)]");
    expect(printQrDialog).toContain("overflow-y-auto");
    expect(printQrDialog).toContain("overflow-x-hidden");
    expect(printQrDialog).toContain("min-w-0");

    // Overflow fixes
    expect(readClient("pages/ReportAssistantPage.tsx")).toContain("w-full min-w-0");
    expect(readClient("pages/ExamBuilder.tsx")).toContain("flex-wrap items-center gap-2");
    expect(readClient("pages/SchoolRadio.tsx")).toContain("flex-wrap items-center gap-2");
    expect(readClient("pages/Modules/SupportModulesPage.tsx")).toContain("w-full min-w-0 flex-1");
    expect(readClient("pages/CertificateBuilder.tsx")).toContain("overflow-x-hidden");
    expect(readClient("pages/WorkDetail.tsx")).toContain("<main");

    // 16 previously missing <main> pages
    const mainPages = [
      "pages/ExamBuilder.tsx",
      "pages/GradeAnalysis.tsx",
      "pages/TreatmentPlan.tsx",
      "pages/PerformanceEvidence.tsx",
      "pages/PortfolioBuilder.tsx",
      "pages/SchoolRadio.tsx",
      "pages/SmartCV.tsx",
      "pages/Store.tsx",
      "pages/SectionPage.tsx",
      "pages/SharedPortfolio.tsx",
      "pages/SharedTemplate.tsx",
      "pages/TemplateManager.tsx",
      "pages/UserDashboard.tsx",
      "pages/ReportCenter.tsx",
      "pages/LoginPage.tsx",
      "pages/RegisterPage.tsx",
    ];
    for (const file of mainPages) {
      expect(readClient(file)).toContain("<main");
    }

    // Icon-only Arabic aria-labels
    expect(readClient("pages/Store.tsx")).toContain('aria-label="مسح البحث"');
    expect(readClient("pages/UserDashboard.tsx")).toContain('aria-label="العودة للرئيسية"');
    expect(readClient("pages/GradeAnalysis.tsx")).toContain('aria-label="حذف الطالب"');
    expect(readClient("pages/SmartCV.tsx")).toContain('aria-label="العودة للمحرر"');
    expect(readClient("pages/PortfolioBuilder.tsx")).toContain('aria-label="الخروج من ملء الشاشة"');
    expect(readClient("pages/TemplateManager.tsx")).toContain('aria-label="نسخ القالب"');
    expect(readClient("pages/SchoolRadio.tsx")).toContain('aria-label="تعديل البرنامج"');
    expect(readClient("pages/ExamBuilder.tsx")).toContain('aria-label="تعديل الاختبار"');

    // Global :focus-visible + focus-visible rings on inputs
    const indexCss = readClient("index.css");
    expect(indexCss).toContain(":focus-visible");
    expect(indexCss).toContain("outline: 2px solid var(--ring)");
    expect(readClient("pages/Home.tsx")).toContain("focus-visible:ring-2");
    expect(readClient("components/InstantReportLab.tsx")).toContain("focus-visible:ring-2");
    expect(readClient("pages/CatalogPage.tsx")).toContain("focus-visible:ring-2");
    expect(readClient("pages/ReviewsHub.tsx")).toContain("focus-visible:ring-2");
    expect(readClient("pages/EvidenceLibrary.tsx")).toContain("focus-visible:ring-2");
    expect(readClient("pages/SharedOnlineExam.tsx")).toContain("focus-visible:ring-2");
  });

  it("preserves WorkHub 500 retry, AccountHub suspend button, and M8-1 core contracts", () => {
    const workHub = readClient("pages/WorkHub.tsx");
    expect(workHub).toContain("إعادة المحاولة");
    expect(readClient("pages/AccountHub.tsx")).toContain("إيقاف");

    // M8-1 cumulative assertions
    const entries = sections.flatMap(section =>
      section.services.map(service => ({ section, service })),
    );
    expect(entries).toHaveLength(87);
    const seen = new Set(
      entries.map(({ section, service }) =>
        resolveCatalogCardStatus(section.id, service, Boolean(getServiceEntryRoute(section, service))),
      ),
    );
    expect(seen).toEqual(new Set(CATALOG_HONEST_STATUSES));
    expect(Object.keys(CATALOG_HONEST_META)).toHaveLength(5);
    expect(TEAM_PACK_LIST.map(t => t.code)).toEqual(["T-01", "T-02", "T-03", "T-04", "T-05"]);
    expect(getRoleStandardPackStatus("principal").sourceNoteAr).toContain("O009");

    const appTsx = readClient("App.tsx");
    expect(appTsx).toContain('path={"/discovery"}');
    expect(appTsx).toContain('path={"/reports/assistant"}');
  });
});

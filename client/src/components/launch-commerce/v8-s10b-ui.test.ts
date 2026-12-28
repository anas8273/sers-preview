import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { describe, expect, it } from "vitest";
import {
  BILLING_GRACE_DAYS,
  CRYPTO_SHRED_CONFIRM_PHRASE,
  RAG_STORE_KINDS_4,
  SETUP_WIZARD_STEP_IDS_6,
} from "@shared/launch-commerce-contracts";
import { CHECKOUT_CONSENTS } from "@shared/pricing-plans-2026";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../WorkspaceShell";
import { BillingPortalView } from "./BillingPortalView";
import { SchoolSetupWizardView } from "./SchoolSetupWizardView";
import { AiKnowledgeGovernanceView } from "./AiKnowledgeGovernanceView";
import {
  extractCommerceErrorMessage,
  formatCommerceCount,
  formatCommerceNumber,
  formatSarAmount,
  formatVatBreakdownAr,
  RAG_STORE_METADATA_MAP,
} from "./launch-commerce-formatters";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S10B_UI_FILES = [
  "client/src/components/launch-commerce/launch-commerce-ui-types.ts",
  "client/src/components/launch-commerce/launch-commerce-formatters.ts",
  "client/src/components/launch-commerce/BillingPortalView.tsx",
  "client/src/components/launch-commerce/SchoolSetupWizardView.tsx",
  "client/src/components/launch-commerce/AiKnowledgeGovernanceView.tsx",
  "client/src/pages/BillingPortalPage.tsx",
  "client/src/pages/SchoolSetupWizardPage.tsx",
  "client/src/pages/AiKnowledgeGovernancePage.tsx",
] as const;

const S10B_WORKSPACE_PAGES = [
  "client/src/pages/BillingPortalPage.tsx",
  "client/src/pages/SchoolSetupWizardPage.tsx",
  "client/src/pages/AiKnowledgeGovernancePage.tsx",
] as const;

describe("v8.1-S10b COMMERCE-UI — Formatters, Plural Inflection (١٢٣ ⇄ 123) & Halala-Exact VAT", () => {
  it("formats Arabic plural counts, SAR amounts, halala-exact 15% VAT breakdown, and error messages", () => {
    expect(formatCommerceCount(1, "day", "arabic_indic")).toBe("يوم واحد");
    expect(formatCommerceCount(2, "day", "arabic_indic")).toBe("يومان");
    expect(formatCommerceCount(21, "day", "arabic_indic")).toBe("٢١ يومًا");
    expect(formatCommerceCount(30, "minute", "western")).toBe("30 دقيقةً");
    expect(formatCommerceCount(6, "step", "arabic_indic")).toBe("٦ خطوات");
    expect(formatCommerceNumber(1495, "arabic_indic")).toBe("١٤٩٥");

    const vat = formatVatBreakdownAr(149, "western");
    expect(vat.raw.netSar + vat.raw.vatSar).toBeCloseTo(149, 2);
    expect(vat.totalLabel).toBe("149.00 ر.س");
    expect(formatSarAmount(37.25, "arabic_indic")).toContain("ر.س");

    expect(extractCommerceErrorMessage({ message: "PDPL_EGRESS_VIOLATION" })).toContain("PDPL");
    expect(extractCommerceErrorMessage({ message: "FORBIDDEN" })).toContain("مالك المدرسة");
  });
});

describe("v8.1-S10b COMMERCE-UI — SSR Rendering Across All 3 Pages", () => {
  it("Page 1 (/billing — BillingPortalView): renders 21-day grace banner, Permanent Faris Read-Only Archive, Moyasar/Tamara/PO checkout + 3 legal consents & ZATCA PDF table", () => {
    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/billing" },
        createElement(BillingPortalView, {
          numeralMode: "arabic_indic",
          overview: {
            planId: "pro",
            planNameAr: "المعلم المحترف",
            status: "grace_21d",
            expiresAtIso: "2026-12-20T00:00:00.000Z",
            graceEndsAtIso: "2027-01-10T00:00:00.000Z",
            graceDaysRemaining: 13,
            graceTotalDays: BILLING_GRACE_DAYS,
            farisArchiveReadOnlyAlwaysAccessible: true,
            aiCreditsIncluded: 600,
            aiCreditsUsed: 120,
            providerReadiness: {
              moyasarConfigured: true,
              tamaraConfigured: true,
              bankPoEnabled: true,
              zatcaMode: "phase2_ubl_sandbox",
            },
            invoices: [
              {
                id: 42,
                invoiceNumber: "SERS-INV-2026-000042",
                issuedAtIso: "2026-12-01T10:00:00.000Z",
                planId: "pro",
                planNameAr: "المعلم المحترف",
                provider: "moyasar",
                zatcaMode: "phase2_ubl_sandbox",
                netSar: 129.57,
                vatSar: 19.43,
                totalSar: 149,
                status: "paid",
                icv: 42,
                hasPhase1TlvQr: true,
                hasPhase2UblXml: true,
              },
            ],
          },
          farisArchive: {
            alwaysAccessible: true,
            readOnlyMode: true,
            noticeAr: "أرشيف شواهد فارس متاح للقراءة والتنزيل دائمًا بلا إغلاق.",
            totalItemsCount: 1,
            items: [
              {
                id: 901,
                titleAr: "شاهد أداء وظيفي — التطوير المهني 1448هـ",
                standardCode: "STD-02",
                issuedAtIso: "2026-11-15T08:00:00.000Z",
                verifyCode12: "FARS-1448-9001",
                outputKind: "شهادة أداء A4 PDF",
              },
            ],
          },
          onInitiateCheckout: () => {},
          onExportInvoicePdf: () => {},
        }),
      ),
    );

    expect(html).toContain('data-testid="billing-subscription-card"');
    expect(html).toContain('data-testid="billing-grace-banner"');
    expect(html).toContain('data-testid="faris-permanent-archive-panel"');
    expect(html).toContain("أرشيف شواهد فارس الدائم (متاح للقراءة دائمًا بلا إغلاق)");
    expect(html).toContain('data-testid="faris-archive-item-901"');
    expect(html).toContain('data-testid="billing-provider-moyasar"');
    expect(html).toContain('data-testid="billing-provider-tamara"');
    expect(html).toContain('data-testid="billing-provider-bank_po"');
    for (const consent of CHECKOUT_CONSENTS) {
      expect(html).toContain(`data-testid="billing-consent-${consent.key}"`);
    }
    expect(html).toContain('data-testid="zatca-invoices-table"');
    expect(html).toContain('data-testid="zatca-badge-phase1-42"');
    expect(html).toContain('data-testid="zatca-badge-phase2-42"');
    expect(html).toContain("Phase 1 TLV QR");
    expect(html).toContain("Phase 2 UBL Sandbox");
    expect(html).toContain('data-testid="export-invoice-pdf-42"');
  });

  it("Page 2 (/account/setup-wizard — SchoolSetupWizardView): renders 6-step RTL stepper, live progress %, remaining minutes & quick-start links", () => {
    const html = renderToStaticMarkup(
      createElement(
        WouterRouter,
        { ssrPath: "/account/setup-wizard" },
        createElement(SchoolSetupWizardView, {
          numeralMode: "arabic_indic",
          state: {
            organizationId: 10,
            organizationNameAr: "مدرسة الدرعية النموذجية",
            completedSteps: ["school_profile", "roles_structure"],
            completionPercent: 33,
            estimatedMinutesRemaining: 20,
            totalEstimatedMinutes: 30,
            schoolStage: "elementary",
            complexModeEnabled: false,
            schoolGenderMode: "boys",
            calendarRegion: "general_sa",
            cityId: "riyadh",
          },
          onCompleteStep: () => {},
          onBootstrapQuickStart: () => {},
        }),
      ),
    );

    expect(html).toContain('data-testid="setup-wizard-progress-card"');
    expect(html).toContain('data-testid="setup-wizard-percent-badge"');
    expect(html).toContain('data-testid="setup-wizard-remaining-minutes"');
    expect(html).toContain('role="progressbar"');
    expect(SETUP_WIZARD_STEP_IDS_6).toHaveLength(6);
    for (const stepId of SETUP_WIZARD_STEP_IDS_6) {
      expect(html).toContain(`data-testid="setup-wizard-step-btn-${stepId}"`);
    }
    // First incomplete step is timing_adhan -> links directly to /support/timing
    expect(html).toContain('data-testid="setup-wizard-launch-timing_adhan"');
    expect(html).toContain('href="/support/timing"');
    expect(html).toContain('data-testid="complete-step-btn-timing_adhan"');
  });

  it("Page 3 (/support/ai-knowledge — AiKnowledgeGovernanceView): renders all 4 keyboard-accessible tabs, 4 Drive RAG stores, PDPL redaction, S-04/S-05 policies, S-06 export & S-03 Crypto-Shredding modal", () => {
    const baseProps = {
      numeralMode: "arabic_indic" as const,
      isOrgOwner: true,
      stores: RAG_STORE_KINDS_4.map((kind) => ({
        kind,
        titleAr: RAG_STORE_METADATA_MAP[kind].titleAr,
        descriptionAr: RAG_STORE_METADATA_MAP[kind].descriptionAr,
        scopeLabelAr: RAG_STORE_METADATA_MAP[kind].scopeLabelAr,
        documentCount: 2,
      })),
      documents: [
        {
          id: 5,
          storeKind: "moe_regulations_1448" as const,
          titleAr: "الدليل الإرشادي للأداء الوظيفي 1448هـ",
          sourceLabel: "وزارة التعليم",
          contentHash: "abc123",
          redactionsCount: 3,
          faceBlurApplied: true,
          chunkCount: 4,
          createdAtIso: "2026-12-28T09:00:00.000Z",
        },
      ],
      activeStoreKind: "moe_regulations_1448" as const,
      onActiveStoreKindChange: () => {},
      policies: {
        organizationId: 10,
        aiProcessingOptOut: true,
        aiOptOutReasonAr: "تفضيل العمل المحلي",
        vacationModeEnabled: true,
        vacationStartDateIso: "2027-01-01",
        vacationEndDateIso: "2027-01-14",
        vacationLabelAr: "إجازة منتصف الفصل الدراسي",
        pauseNonCriticalReminders: true,
        pauseSlaEscalations: true,
        vacationCurrentlyActive: false,
        vaultKeyVersion: 2,
        vaultShreddedAtIso: null,
      },
      shredEvents: [
        {
          id: 1,
          receiptCode: "SHRED-2026-0001",
          previousKeyVersion: 1,
          shreddedRowsCount: 14,
          affectedAliasIdsCount: 14,
          reasonAr: "إتلاف نهاية العام الدراسي",
          destructionCertificateHash: "a".repeat(64),
          executedAtIso: "2026-12-20T12:00:00.000Z",
        },
      ],
      onTabChange: () => {},
      onIngestDocument: () => {},
      onDeleteDocument: () => {},
      onQueryRag: () => {},
      onPreviewRedaction: () => {},
      onUpdatePolicies: () => {},
      onExportTenantBundle: () => {},
      onExecuteCryptoShred: () => {},
    };

    // Tab 1: 4 Drive RAG stores + citation search
    const tab1Html = renderToStaticMarkup(
      createElement(AiKnowledgeGovernanceView, {
        ...baseProps,
        activeTab: "rag-stores",
        queryResult: {
          queryText: "معايير الأداء",
          answerAr: "تتألف معايير الأداء الوظيفي من 11 معيارًا موزونًا.",
          engineMode: "deterministic_local",
          egressClean: true,
          aiOptOutActive: true,
          citations: [
            {
              documentId: 5,
              storeKind: "moe_regulations_1448",
              titleAr: "الدليل الإرشادي للأداء الوظيفي 1448هـ",
              sourceLabel: "وزارة التعليم",
              snippetAr: "توثيق الشواهد وفق نظام فارس.",
              score: 0.94,
            },
          ],
        },
      }),
    );
    expect(tab1Html).toContain('role="tablist"');
    expect(tab1Html).toContain('data-testid="rag-4-stores-grid"');
    for (const storeKind of RAG_STORE_KINDS_4) {
      expect(tab1Html).toContain(`data-testid="rag-store-card-${storeKind}"`);
    }
    expect(tab1Html).toContain('data-testid="rag-query-result"');
    expect(tab1Html).toContain('data-testid="rag-citation-5"');

    // Tab 2: Live PDPL Redaction & Face-Blur Preview
    const tab2Html = renderToStaticMarkup(
      createElement(AiKnowledgeGovernanceView, {
        ...baseProps,
        activeTab: "pdpl-redaction",
        redactionPreview: {
          redactedText: "رقم الهوية [REDACTED_NATIONAL_ID] والجوال [REDACTED_SAUDI_MOBILE]",
          redactionsCount: 2,
          categories: { national_id: 1, saudi_mobile: 1 },
          egressClean: true,
          faceBlurApplied: true,
          blurredFacesCount: 1,
        },
      }),
    );
    expect(tab2Html).toContain('data-testid="pdpl-redaction-preview-form"');
    expect(tab2Html).toContain('data-testid="pdpl-redaction-result"');
    expect(tab2Html).toContain("[REDACTED_NATIONAL_ID]");

    // Tab 3: S-04 AI Opt-Out + S-05 Vacation Mode
    const tab3Html = renderToStaticMarkup(
      createElement(AiKnowledgeGovernanceView, {
        ...baseProps,
        activeTab: "governance-policies",
      }),
    );
    expect(tab3Html).toContain('data-testid="policy-ai-opt-out-card"');
    expect(tab3Html).toContain('data-testid="toggle-ai-opt-out"');
    expect(tab3Html).toContain('data-testid="policy-vacation-mode-card"');
    expect(tab3Html).toContain('data-testid="toggle-vacation-mode"');

    // Tab 4: S-06 Tenant Export + S-03 Crypto-Shredding Native <dialog> Modal
    const tab4Html = renderToStaticMarkup(
      createElement(AiKnowledgeGovernanceView, {
        ...baseProps,
        activeTab: "portability-shred",
      }),
    );
    expect(tab4Html).toContain('data-testid="tenant-portability-export-card"');
    expect(tab4Html).toContain('data-testid="export-tenant-json-btn"');
    expect(tab4Html).toContain('data-testid="export-tenant-csv-btn"');
    expect(tab4Html).toContain('data-testid="crypto-shred-danger-card"');
    expect(tab4Html).toContain('data-testid="crypto-shred-modal"');
    expect(tab4Html).toContain(CRYPTO_SHRED_CONFIRM_PHRASE);
    expect(tab4Html).toContain('data-testid="crypto-shred-event-1"');
  });
});

describe("v8.1-S10b ROUTES & HYGIENE — Exact 7+3 Nav Preservation, Private Boundaries, Mobile-Safe Hero & Compliance", () => {
  it("preserves exact 7+3 WorkspaceShell nav counts and maps /billing -> store, /account/setup-wizard -> account, /support/ai-knowledge -> school-hub", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);

    expect(resolveActiveWorkspaceNavId("/billing")).toBe("store");
    expect(resolveActiveWorkspaceNavId("/account/setup-wizard")).toBe("account");
    expect(resolveActiveWorkspaceNavId("/support/ai-knowledge")).toBe("school-hub");

    expect(shouldHideWorkspaceShell("/billing")).toBe(false);
    expect(shouldHideWorkspaceShell("/account/setup-wizard")).toBe(false);
    expect(shouldHideWorkspaceShell("/support/ai-knowledge")).toBe(false);
  });

  it("keeps /billing, /account/setup-wizard, and /support/ai-knowledge strictly PRIVATE in PrivateWorkspace", () => {
    expect(isPrivateWorkspacePath("/billing")).toBe(true);
    expect(isPrivateWorkspacePath("/account/setup-wizard")).toBe(true);
    expect(isPrivateWorkspacePath("/support/ai-knowledge")).toBe(true);
  });

  it("registers all 3 S10b routes in App.tsx & manus-routes.json and exposes direct cards on AccountHub.tsx", () => {
    const appSrc = readRepo("client/src/App.tsx");
    const manifest = JSON.parse(readRepo("client/public/manus-routes.json")) as {
      routes: Array<{ path: string; title?: string }>;
    };

    const requiredRoutes = ["/billing", "/account/setup-wizard", "/support/ai-knowledge"];
    for (const routePath of requiredRoutes) {
      expect(appSrc, `App.tsx missing route ${routePath}`).toContain(`<Route path={"${routePath}"}`);
      const entry = manifest.routes.find((r) => r.path === routePath);
      expect(entry, `manus-routes.json missing ${routePath}`).toBeDefined();
      expect(entry?.title, `manus-routes.json missing Arabic title for ${routePath}`).toMatch(
        /[\u0600-\u06FF]/,
      );
    }

    const accountHubSrc = readRepo("client/src/pages/AccountHub.tsx");
    expect(accountHubSrc).toContain('href="/billing"');
    expect(accountHubSrc).toContain('href="/account/setup-wizard"');
    expect(accountHubSrc).toContain('href="/support/ai-knowledge"');
  });

  it("enforces mobile-safe hero layout & strict SERS hygiene across all S10b Commerce UI files", () => {
    for (const pagePath of S10B_WORKSPACE_PAGES) {
      const pageSrc = readRepo(pagePath);
      expect(pageSrc, `${pagePath} missing pt-16`).toContain("pt-16");
      expect(pageSrc, `${pagePath} missing lg:pt-6`).toContain("lg:pt-6");
      expect(pageSrc, `${pagePath} missing flex-col`).toContain("flex-col");
      expect(pageSrc, `${pagePath} missing md:flex-row`).toContain("md:flex-row");
      expect(pageSrc, `${pagePath} missing min-w-0`).toContain("min-w-0");
      expect(pageSrc, `${pagePath} missing overflow-x-hidden`).toContain("overflow-x-hidden");
    }

    for (const relPath of S10B_UI_FILES) {
      const content = readRepo(relPath);
      expect(content, `${relPath} must not contain deprecated title`).not.toMatch(/قائد(?:ة)?\s+مدرسة/);
      expect(content, `${relPath} must not contain banned brand`).not.toMatch(/إبلاس|إي بلس/);
      expect(content, `${relPath} must not access raw localStorage`).not.toMatch(/\blocalStorage\b/);
      expect(content, `${relPath} must not access raw sessionStorage`).not.toMatch(/\bsessionStorage\b/);
      expect(content, `${relPath} must not use window.alert/confirm/prompt`).not.toMatch(
        /\bwindow\.(alert|confirm|prompt)\b/,
      );
      expect(content, `${relPath} must not contain dead href="#"`).not.toContain('href="#"');
    }
  });

  it("always forwards organizationId: activeOrgId on RAG queries and ingests so org-wide S-04 AI Opt-Out cannot be bypassed", () => {
    const aiGovPageSrc = readRepo("client/src/pages/AiKnowledgeGovernancePage.tsx");
    expect(aiGovPageSrc).toMatch(/queryRagMut\.mutateAsync\(\{[\s\S]*?organizationId:\s*activeOrgId,/);
    expect(aiGovPageSrc).toMatch(/ingestDocMut\.mutateAsync\(\{[\s\S]*?organizationId:\s*activeOrgId,/);
    expect(aiGovPageSrc).not.toContain(
      'filteredStores.includes("school_operational_templates")\n            ? activeOrgId',
    );
  });
});

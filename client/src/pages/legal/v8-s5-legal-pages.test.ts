import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router as WouterRouter } from "wouter";
import { beforeAll, describe, expect, it } from "vitest";
import { REFUND_POLICY_2026, CHECKOUT_CONSENTS } from "@shared/pricing-plans-2026";
import FaqPage, { FAQ_GROUPS } from "../Faq";
import { CONTACT_TOPICS, validateContactForm } from "../Contact";
import { LEGAL_LAST_UPDATED_ISO, LEGAL_NAV, OWNER_PLACEHOLDERS, REFUND_POLICY, ownerValue } from "./legal-meta";
import {
  CONSENT_COOKIE_NAME,
  applyAnalyticsConsent,
  parseConsent,
  readConsentFromCookieString,
  serializeConsent,
} from "../../components/CookieConsentBanner";
import LegalFooterLinks, { FOOTER_DISCOVERY_LINKS, shouldShowLegalChrome } from "../../components/LegalFooterLinks";
import { isPrivateWorkspacePath } from "../../components/PrivateWorkspace";
import { SUPPORT_TICKET_CATEGORIES } from "../../../../server/v8-ops-router";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");
const render = (C: ComponentType, ssrPath = "/legal") =>
  renderToStaticMarkup(createElement(WouterRouter, { ssrPath }, createElement(C)));

// Classic JSX runtime in vitest: legal pages build JSX at module scope, so expose
// React globally before importing them dynamically.
(globalThis as unknown as { React: typeof React }).React = React;
let PrivacyPolicyPage: ComponentType;
let TermsPage: ComponentType;
let RefundPolicyPage: ComponentType;
let DataProcessingAgreementPage: ComponentType;
const LEGAL_PATHS = ["/legal/privacy", "/legal/terms", "/legal/refund", "/legal/dpa"] as const;
const pageFor = (path: (typeof LEGAL_PATHS)[number]): ComponentType =>
  ({ "/legal/privacy": PrivacyPolicyPage, "/legal/terms": TermsPage, "/legal/refund": RefundPolicyPage, "/legal/dpa": DataProcessingAgreementPage })[path];

beforeAll(async () => {
  PrivacyPolicyPage = (await import("./PrivacyPolicyPage")).default;
  TermsPage = (await import("./TermsPage")).default;
  RefundPolicyPage = (await import("./RefundPolicyPage")).default;
  DataProcessingAgreementPage = (await import("./DataProcessingAgreementPage")).default;
});

describe("v8.0-S5 LEGAL-PAGES — routes & wiring", () => {
  const app = read("client/src/App.tsx");
  const manifest = JSON.parse(read("client/public/manus-routes.json")) as { routes: Array<{ path: string; title?: string }> };

  it("registers all 6 legal/support routes in App.tsx and the route manifest with Arabic titles", () => {
    for (const path of ["/legal/privacy", "/legal/terms", "/legal/refund", "/legal/dpa", "/contact", "/faq"]) {
      expect(app).toContain(`<Route path={"${path}"}`);
      const entry = manifest.routes.find(r => r.path === path);
      expect(entry?.title, path).toMatch(/[\u0600-\u06FF]/);
    }
    expect(LEGAL_NAV.map(n => n.path)).toEqual(["/legal/privacy", "/legal/terms", "/legal/refund", "/legal/dpa", "/contact", "/faq"]);
  });

  it("keeps legal, contact, FAQ, demo and pricing pages public (no sign-in gate)", () => {
    for (const path of ["/legal", "/legal/privacy", "/legal/terms", "/legal/refund", "/legal/dpa", "/contact", "/faq", "/demo", "/pricing", "/school-quote", "/school-quote/verify"]) {
      expect(isPrivateWorkspacePath(path), path).toBe(false);
    }
    expect(isPrivateWorkspacePath("/account")).toBe(true);
    expect(isPrivateWorkspacePath("/account/privacy")).toBe(true);
  });

  it("registers teammate S5 routes (demo, pricing, privacy center, school quote) with verify before base path", () => {
    for (const path of ["/demo", "/pricing", "/account/privacy", "/school-quote/verify", "/school-quote"]) {
      expect(app).toContain(`<Route path={"${path}"}`);
      expect(manifest.routes.find(r => r.path === path)?.title, path).toMatch(/[\u0600-\u06FF]/);
    }
    expect(app.indexOf('"/school-quote/verify"')).toBeLessThan(app.indexOf('"/school-quote"}'));
    expect(app.indexOf('"/account/privacy"')).toBeLessThan(app.indexOf('"/account"}'));
  });

  it("hides footer + cookie banner on immersive public artifacts only", () => {
    for (const path of ["/output/abc", "/verify", "/verify/ABC123", "/exam/t", "/shared-exam/x", "/share/t", "/shared-template/t"]) {
      expect(shouldShowLegalChrome(path), path).toBe(false);
    }
    for (const path of ["/", "/store", "/legal/terms", "/faq", "/work", "/legal/refund#digital-exception"]) {
      expect(shouldShowLegalChrome(path), path).toBe(true);
    }
  });

  it("no longer injects analytics unconditionally from index.html", () => {
    const html = read("client/index.html");
    expect(html).not.toContain("VITE_ANALYTICS_ENDPOINT");
    expect(html).not.toContain("umami");
  });

  it("exposes direct entry links to /account/privacy from AccountHub and /demo, /pricing, /school-quote from Home and Footer (M1)", () => {
    const accountSrc = read("client/src/pages/AccountHub.tsx");
    expect(accountSrc).toContain('data-testid="account-privacy-center-card"');
    expect(accountSrc).toContain('href="/account/privacy"');

    const homeSrc = read("client/src/pages/Home.tsx");
    expect(homeSrc).toContain('data-testid="home-s5-discovery-strip"');
    expect(homeSrc).toContain('href="/demo"');
    expect(homeSrc).toContain("جرّب المنصة بلا تسجيل");
    expect(homeSrc).toContain('href="/pricing"');
    expect(homeSrc).toContain('href="/school-quote"');
    expect(homeSrc).toContain("نموذجًا");
    expect(homeSrc).toContain("49–52 مؤشرًا");

    expect(FOOTER_DISCOVERY_LINKS.map(item => item.path)).toEqual(["/demo", "/pricing", "/school-quote"]);
    const footerHtml = render(LegalFooterLinks, "/");
    for (const path of ["/demo", "/pricing", "/school-quote", "/legal/privacy", "/legal/terms", "/legal/refund", "/legal/dpa", "/contact", "/faq"]) {
      expect(footerHtml, path).toContain(`href="${path}"`);
    }
  });
});

describe("v8.0-S5 LEGAL-PAGES — content, a11y & print", () => {
  it.each(LEGAL_PATHS)("%s renders RTL Arabic with one h1, last-updated <time>, ToC anchors and print button", path => {
    const html = render(pageFor(path), path);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('lang="ar"');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain(`<time dateTime="${LEGAL_LAST_UPDATED_ISO}"`);
    expect(html).toContain('aria-label="محتويات الصفحة"');
    expect(html).toContain("طباعة الصفحة");
    expect(html).toMatch(/class="[^"]*print:hidden/);
    // every ToC anchor targets an existing section heading id
    const anchors = [...html.matchAll(/href="#([a-z-]+)"/g)].map(m => m[1]);
    expect(anchors.length).toBeGreaterThan(3);
    for (const id of anchors) expect(html).toContain(`id="${id}"`);
    // owner placeholders are visibly marked, never presented as facts
    expect(html).toContain("data-owner-placeholder=");
    expect(html).not.toMatch(/قائدة? مدرسة/);
    expect(html).not.toMatch(/إبلاس|إي بلس/);
  });

  it("marks every unfilled owner field (CR, VAT, address…) as a placeholder", () => {
    for (const key of Object.keys(OWNER_PLACEHOLDERS) as Array<keyof typeof OWNER_PLACEHOLDERS>) {
      const v = ownerValue(key);
      if (OWNER_PLACEHOLDERS[key].value === null) {
        expect(v.isPlaceholder).toBe(true);
        expect(v.text).toContain("يستكمله المالك");
      }
    }
    const footer = read("client/src/components/LegalFooterLinks.tsx");
    for (const field of ["commercialRegistration", "vatNumber", "legalEntityName"]) expect(footer).toContain(`field="${field}"`);
  });

  it("refund page derives numbers from the shared checkout policy and exposes #digital-exception", () => {
    const html = render(RefundPolicyPage);
    expect(REFUND_POLICY.generalWithdrawalDays).toBe(REFUND_POLICY_2026.coolingOffDays);
    expect(REFUND_POLICY.aiUsageThresholdPercent).toBe(10);
    expect(REFUND_POLICY.paidExportsThreshold).toBe(3);
    expect(html).toContain('id="digital-exception"');
    expect(html).toContain("7 أيام");
    expect(html).toContain("14 يومًا");
    expect(html).toContain("10%");
    expect(html).toContain("3 مستندات مدفوعة");
    expect(html).toContain("م/143");
    // every checkout consent link resolves to a real legal route/anchor
    for (const c of CHECKOUT_CONSENTS) {
      const [path, hash] = c.href.split("#");
      expect(LEGAL_NAV.some(n => n.path === path)).toBe(true);
      if (hash) expect(html).toContain(`id="${hash}"`);
    }
  });

  it("terms are governed by Saudi law, VAT-inclusive, 30-day notice and independent of the Ministry", () => {
    const html = render(TermsPage);
    expect(html).toContain("أنظمة المملكة العربية السعودية");
    expect(html).toContain("المحاكم السعودية");
    expect(html).toContain("15%");
    expect(html).toContain("30 يومًا");
    expect(html).toContain("ليست تابعة لوزارة التعليم");
    expect(html).not.toMatch(/تحكيم إلزامي|القانون الأجنبي/);
  });

  it("privacy lists the 5 PDPL rights, retention table with headers, and 30-day response", () => {
    const html = render(PrivacyPolicyPage);
    for (const right of ["الحق في العلم", "الحق في الوصول", "الحق في تصحيح", "الحق في طلب إتلاف", "الحق في سحب"]) expect(html).toContain(right);
    expect(html).toContain("<caption");
    expect(html).toContain('scope="col"');
    expect(html).toContain('id="cookies"');
    expect(html).toContain("30 يومًا");
  });

  it("DPA states school=controller, SERS=processor, 72h breach notice and 30-day return/destroy", () => {
    const html = render(DataProcessingAgreementPage);
    expect(html).toContain("جهة التحكم");
    expect(html).toContain("جهة المعالجة");
    expect(html).toContain("72 ساعة");
    expect(html).toContain("خلال 30 يومًا");
  });

  it("FAQ uses an accessible accordion: button triggers with aria-expanded/aria-controls, grouped by headings", () => {
    const html = render(FaqPage);
    const total = FAQ_GROUPS.reduce((n, g) => n + g.items.length, 0);
    expect(total).toBeGreaterThanOrEqual(10);
    expect(html.match(/<button[^>]*aria-expanded="false"/g)?.length).toBe(total);
    expect(html.match(/aria-controls="/g)?.length).toBe(total);
    expect(html.match(/<h2\b/g)?.length).toBe(FAQ_GROUPS.length);
    expect(html).not.toMatch(/و(PDF|Word|Excel|QR)/);
  });
});

describe("v8.0-S5 LEGAL-PAGES — contact form (no fake submit)", () => {
  it("wires to the real supportTickets.create mutation with valid server categories", () => {
    const src = read("client/src/pages/Contact.tsx");
    expect(src).toContain("trpc.supportTickets.create.useMutation");
    expect(src).not.toMatch(/setTimeout\(|toast\.success\(/);
    for (const t of CONTACT_TOPICS) expect(SUPPORT_TICKET_CATEGORIES as readonly string[]).toContain(t.value);
  });

  it("validates with the same bounds as the server schema", () => {
    expect(validateContactForm({ subject: "abc", message: "short" })).toEqual({
      subject: expect.any(String),
      message: expect.any(String),
    });
    expect(validateContactForm({ subject: "استفسار", message: "أرغب في معرفة تفاصيل باقة المدرسة." })).toEqual({});
    expect(validateContactForm({ subject: "x".repeat(256), message: "y".repeat(4001) })).toEqual({
      subject: expect.any(String),
      message: expect.any(String),
    });
  });

  it("labels every field and announces results via role=status/alert", () => {
    const src = read("client/src/pages/Contact.tsx");
    expect(src.match(/htmlFor=\{ids\./g)?.length).toBe(3);
    expect(src).toContain('role="status"');
    expect(src).toContain('role="alert"');
    expect(src).toContain("aria-invalid");
  });
});

describe("v8.0-S5 LEGAL-PAGES — cookie consent (no tracking before consent)", () => {
  it("round-trips the consent cookie and rejects malformed/old versions", () => {
    const consent = { version: 1, essential: true as const, analytics: true, decidedAt: "2026-12-28T10:00:00.000Z" };
    const raw = serializeConsent(consent);
    expect(parseConsent(raw)).toEqual(consent);
    expect(readConsentFromCookieString(`foo=1; ${CONSENT_COOKIE_NAME}=${raw}; bar=2`)).toEqual(consent);
    expect(parseConsent(encodeURIComponent("v0|a1|2026-12-28T10:00:00.000Z"))).toBeNull();
    expect(parseConsent("garbage")).toBeNull();
    expect(readConsentFromCookieString("foo=1")).toBeNull();
  });

  it("never injects analytics without explicit analytics consent", () => {
    const appended: Array<{ id: string }> = [];
    const fakeDoc = {
      getElementById: (id: string) => appended.find(s => s.id === id) ?? null,
      createElement: () => ({ id: "", defer: false, src: "", dataset: {} as Record<string, string> }),
      body: { appendChild: (el: { id: string }) => appended.push(el) },
    };
    const g = globalThis as unknown as { document?: unknown };
    const prev = g.document;
    g.document = fakeDoc;
    try {
      const env = { endpoint: "https://a.example", websiteId: "site" };
      expect(applyAnalyticsConsent(null, env)).toBe(false);
      expect(applyAnalyticsConsent({ version: 1, essential: true, analytics: false, decidedAt: "x" }, env)).toBe(false);
      expect(appended).toHaveLength(0);
      expect(applyAnalyticsConsent({ version: 1, essential: true, analytics: true, decidedAt: "x" }, env)).toBe(true);
      expect(appended).toHaveLength(1);
    } finally {
      g.document = prev;
    }
  });

  it("banner offers equal-weight reject and accept, labelled region, and essential is locked on", () => {
    const src = read("client/src/components/CookieConsentBanner.tsx");
    expect(src).toContain("الضرورية فقط");
    expect(src).toContain("قبول الكل");
    expect(src).toContain('role="region"');
    expect(src).toContain("aria-labelledby={titleId}");
    expect(src).toMatch(/checked disabled/);
    expect(src).not.toMatch(/localStorage\./);
  });
});

import { readFileSync } from "node:fs";
import path from "node:path";
import React, { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

(globalThis as unknown as { React: typeof React }).React = React;
import {
  canSubmitCheckout,
  emptyCheckoutConsents,
  toggleCheckoutConsent,
} from "./checkout-consent-state";
import { formatPricingNumber, formatPricingText, formatSar, formatStorage } from "./pricing-format";

const mockCatalogState: {
  data: { plans: Array<{ id: string; available: boolean }>; flags: { topUps: boolean } } | undefined;
} = { data: undefined };

vi.mock("wouter", () => ({
  useLocation: () => ["/store", vi.fn()] as const,
}));

vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: false, user: null }),
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogContent: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogDescription: ({ children }: { children?: ReactNode }) => createElement("p", null, children),
  DialogFooter: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogHeader: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogTitle: ({ children }: { children?: ReactNode }) => createElement("h2", null, children),
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    commercePlans: {
      catalog: { useQuery: () => ({ data: mockCatalogState.data, error: null, isLoading: false }) },
      confirmCheckout: {
        useMutation: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, data: undefined, error: null }),
      },
    },
  },
}));

import { getPricingPlan } from "@shared/pricing-plans-2026";
import { PricingPlanCard } from "./PricingPlanCard";
import { PricingPlansSection } from "./PricingPlansSection";

const root = path.resolve(import.meta.dirname, "..", "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

describe("v8.0-S5 store: numeral toggle (١٢٣ ⇄ 123)", () => {
  it("formats prices with grouping in both numeral modes", () => {
    expect(formatPricingNumber(1495, "western")).toBe("1,495");
    expect(formatPricingNumber(1495, "arabic_indic")).toBe("١٬٤٩٥");
    expect(formatPricingNumber(37.25, "arabic_indic")).toBe("٣٧٫٢٥");
    expect(formatSar(149, "arabic_indic")).toBe("١٤٩ ر.س");
    expect(formatSar(3450, "western")).toBe("3,450 ر.س");
  });

  it("keeps Latin codes like A4 intact when localizing feature copy", () => {
    expect(formatPricingText("37 نموذجاً A4", "arabic_indic")).toBe("٣٧ نموذجاً A4");
    expect(formatStorage(5 * 1024, "arabic_indic")).toBe("٥ غيغابايت");
    expect(formatStorage(200, "western")).toBe("200 ميغابايت");
  });

  it("formats primary price, semesterPriceSar, and taglineAr with active numeralMode in PricingPlanCard", () => {
    const proHtml = renderToStaticMarkup(
      createElement(PricingPlanCard, {
        plan: getPricingPlan("pro"),
        numeralMode: "arabic_indic",
        onStartFree: () => undefined,
        onCheckout: () => undefined,
        onRequestQuote: () => undefined,
      }),
    );
    expect(proHtml).toContain("١٤٩ ر.س");
    expect(proHtml).toContain("٨٩ ر.س");
    expect(proHtml).not.toContain("89 ر.س");

    const schoolHtml = renderToStaticMarkup(
      createElement(PricingPlanCard, {
        plan: getPricingPlan("school_full_ops_40"),
        numeralMode: "arabic_indic",
        onStartFree: () => undefined,
        onCheckout: () => undefined,
        onRequestQuote: () => undefined,
      }),
    );
    expect(schoolHtml).toContain("١٬٤٩٥ ر.س");
    expect(schoolHtml).toContain("حتى ٤٠ كادراً");
  });
});

describe("v8.0-S5 store: client consent gating", () => {
  it("blocks submit until all three consents are checked and while pending", () => {
    let state = emptyCheckoutConsents();
    expect(canSubmitCheckout(state, false)).toBe(false);
    state = toggleCheckoutConsent(state, "terms", true);
    state = toggleCheckoutConsent(state, "refund", true);
    expect(canSubmitCheckout(state, false)).toBe(false);
    state = toggleCheckoutConsent(state, "digital_exception", true);
    expect(canSubmitCheckout(state, false)).toBe(true);
    expect(canSubmitCheckout(state, true)).toBe(false);
    expect(canSubmitCheckout(toggleCheckoutConsent(state, "terms", false), false)).toBe(false);
  });
});

describe("v8.0-S5 store: no legacy prices or dead buttons", () => {
  const store = read("client/src/pages/Store.tsx");
  const card = read("client/src/components/store/PricingPlanCard.tsx");
  const section = read("client/src/components/store/PricingPlansSection.tsx");

  it("removes the legacy 69/299 tiers and preview-only disabled CTAs", () => {
    expect(store).not.toMatch(/69 ر\.س|299 ر\.س|معلم بلس|المدرسة الشاملة/);
    expect(store).not.toMatch(/معاينة فقط — الدفع غير مفعّل/);
    expect(store).not.toMatch(/قريباً — للعرض فقط/);
    expect(store).toContain("PricingPlansSection");
  });

  it("hardcodes no plan prices outside the shared source", () => {
    for (const src of [store, card, section]) {
      expect(src).not.toMatch(/\b(149|219|690|1495|2300|3450)\b/);
    }
  });

  it("renders TOP_UP_PACKS_2026 only when catalogQuery.data?.flags.topUps is true", () => {
    mockCatalogState.data = undefined;
    const htmlUndefined = renderToStaticMarkup(createElement(PricingPlansSection, { basePath: "/store" }));
    expect(htmlUndefined).not.toContain('data-testid="pricing-top-ups"');
    expect(htmlUndefined).not.toContain("حزم شحن النقاط");

    mockCatalogState.data = { plans: [], flags: { topUps: false } };
    const htmlFalse = renderToStaticMarkup(createElement(PricingPlansSection, { basePath: "/store" }));
    expect(htmlFalse).not.toContain('data-testid="pricing-top-ups"');
    expect(htmlFalse).not.toContain("حزم شحن النقاط");

    mockCatalogState.data = { plans: [], flags: { topUps: true } };
    const htmlTrue = renderToStaticMarkup(createElement(PricingPlansSection, { basePath: "/store" }));
    expect(htmlTrue).toContain('data-testid="pricing-top-ups"');
    expect(htmlTrue).toContain("حزم شحن النقاط");
    expect(htmlTrue).toContain("باقة خفيفة");
    expect(htmlTrue).toContain("باقة متوسطة");
    expect(htmlTrue).toContain("باقة مدرسية");
  });

  it("every button declares type=button and has a real handler", () => {
    for (const src of [store, card, section, read("client/src/components/store/CheckoutConsentDialog.tsx")]) {
      const buttons = src.match(/<button[\s\S]*?>/g) ?? [];
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) {
        expect(b).toContain('type="button"');
        expect(b).toMatch(/onClick=\{/);
        expect(b).not.toMatch(/onClick=\{\(\) => \{\s*\}\}/);
      }
    }
  });
});

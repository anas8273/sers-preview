import { describe, expect, it } from "vitest";
import {
  CHECKOUT_CONSENTS,
  evaluateRefundEligibility,
  getPlansByAudience,
  getPricingPlan,
  isPricingPlanId,
  PRICING_PLAN_IDS,
  PRICING_PLANS_2026,
  splitVatInclusive,
  validateCheckoutConsents,
} from "../shared/pricing-plans-2026";
import {
  assertUniqueSeedKeys,
  COMMERCE_FEATURE_FLAG_SEEDS,
  COMMERCE_FLAG_KEYS,
  decideCheckoutGate,
  planFlagKey,
} from "./v8-commerce-plans";

const ALL_CONSENTS = { terms: true, refund: true, digital_exception: true } as const;

describe("v8.0-S5 pricing source of truth (shared/pricing-plans-2026)", () => {
  it("exposes exactly the 7 approved VAT-inclusive plans in order", () => {
    expect(PRICING_PLANS_2026.map(p => p.priceSar)).toEqual([0, 149, 219, 690, 1495, 2300, 3450]);
    expect(PRICING_PLANS_2026.map(p => p.id)).toEqual([...PRICING_PLAN_IDS]);
  });

  it("never reintroduces the legacy loss-making 69/299 prices or «غير محدود» AI promises", () => {
    for (const plan of PRICING_PLANS_2026) {
      expect([69, 299]).not.toContain(plan.priceSar);
      for (const feature of plan.featuresAr) {
        if (feature.includes("غير محدود")) expect(feature).not.toMatch(/ذكي|استوديو|نقاط|نقطة/);
      }
    }
  });

  it("uses per_user for individual plans and per_school for institutional plans", () => {
    for (const plan of getPlansByAudience("individual")) expect(plan.billingUnit).toBe("per_user");
    for (const plan of getPlansByAudience("school")) {
      expect(plan.billingUnit).toBe("per_school");
      expect(plan.acceptsPurchaseOrder).toBe(true);
      expect(plan.ctaKind).toBe("quote");
    }
    expect(getPricingPlan("free").billingPeriod).toBe("forever");
    expect(PRICING_PLANS_2026.filter(p => p.priceSar > 0).every(p => p.billingPeriod === "annual")).toBe(true);
  });

  it("carries the approved quotas (seats, AI credits)", () => {
    expect(getPricingPlan("free").aiCreditsPerYear).toBe(25);
    expect(getPricingPlan("pro").aiCreditsPerYear).toBe(600);
    expect(getPricingPlan("creator").aiCreditsPerYear).toBe(1500);
    expect(getPricingPlan("school_leadership").maxSeats).toBe(8);
    expect(getPricingPlan("school_full_ops_40").maxSeats).toBe(40);
    expect(getPricingPlan("school_full_ops_80").aiCreditsPerYear).toBe(18000);
    expect(getPricingPlan("complex_150").maxSeats).toBe(150);
  });

  it("never uses the deprecated «قائد مدرسة» title in any plan copy", () => {
    const copy = JSON.stringify(PRICING_PLANS_2026);
    expect(copy).not.toMatch(/قائد(ة)? (ال)?مدرسة/);
  });

  it("splits VAT halala-exactly (net + vat === total)", () => {
    expect(splitVatInclusive(690)).toEqual({ totalSar: 690, netSar: 600, vatSar: 90 });
    expect(splitVatInclusive(3450)).toEqual({ totalSar: 3450, netSar: 3000, vatSar: 450 });
    for (const plan of PRICING_PLANS_2026) {
      const v = splitVatInclusive(plan.priceSar);
      expect(Math.round((v.netSar + v.vatSar) * 100)).toBe(Math.round(plan.priceSar * 100));
    }
    expect(() => splitVatInclusive(-1)).toThrow();
  });

  it("validates plan ids", () => {
    expect(isPricingPlanId("pro")).toBe(true);
    expect(isPricingPlanId("teacher-plus")).toBe(false);
    expect(isPricingPlanId(undefined)).toBe(false);
  });
});

describe("v8.0-S5 digital-content refund exception", () => {
  const base = { aiCreditsUsed: 0, aiCreditsIncluded: 600, paidExports: 0, daysSincePurchase: 1 };

  it("is eligible within 7 days with ≤10% AI usage and <3 exports", () => {
    expect(evaluateRefundEligibility(base)).toEqual({ eligible: true, reason: "eligible" });
    expect(evaluateRefundEligibility({ ...base, aiCreditsUsed: 60, paidExports: 2 }).eligible).toBe(true);
  });

  it("voids refund after >10% AI usage", () => {
    expect(evaluateRefundEligibility({ ...base, aiCreditsUsed: 61 })).toEqual({
      eligible: false,
      reason: "ai_usage_exceeded",
    });
  });

  it("voids refund at 3 paid exports", () => {
    expect(evaluateRefundEligibility({ ...base, paidExports: 3 }).reason).toBe("exports_exceeded");
  });

  it("voids refund after the 7-day cooling-off window", () => {
    expect(evaluateRefundEligibility({ ...base, daysSincePurchase: 8 }).reason).toBe("cooling_off_expired");
  });
});

describe("v8.0-S5 checkout consent gating", () => {
  it("requires all three consents linked to /legal/*", () => {
    expect(CHECKOUT_CONSENTS.map(c => c.key)).toEqual(["terms", "refund", "digital_exception"]);
    for (const c of CHECKOUT_CONSENTS) expect(c.href.startsWith("/legal/")).toBe(true);
    expect(validateCheckoutConsents(undefined)).toEqual({
      ok: false,
      missing: ["terms", "refund", "digital_exception"],
    });
    expect(validateCheckoutConsents({ terms: true, refund: true }).missing).toEqual(["digital_exception"]);
    expect(validateCheckoutConsents(ALL_CONSENTS).ok).toBe(true);
  });

  it("server gate rejects missing consents with an Arabic BAD_REQUEST", () => {
    expect(() =>
      decideCheckoutGate({
        planId: "pro",
        consents: { terms: true, refund: true, digital_exception: false },
        checkoutLive: false,
        planEnabled: true,
      }),
    ).toThrow(/الاستثناء الرقمي/);
  });

  it("server gate rejects the free plan and disabled plans", () => {
    expect(() =>
      decideCheckoutGate({ planId: "free", consents: ALL_CONSENTS, checkoutLive: true, planEnabled: true }),
    ).toThrow(/المجانية/);
    expect(() =>
      decideCheckoutGate({ planId: "pro", consents: ALL_CONSENTS, checkoutLive: true, planEnabled: false }),
    ).toThrow(/غير متاحة/);
  });

  it("routes school plans to the quote flow and individual plans by live-checkout flag", () => {
    expect(
      decideCheckoutGate({ planId: "school_full_ops_40", consents: ALL_CONSENTS, checkoutLive: false, planEnabled: true }),
    ).toMatchObject({ nextStep: "quote", nextHref: "/school-quote?plan=school_full_ops_40" });
    expect(
      decideCheckoutGate({ planId: "pro", consents: ALL_CONSENTS, checkoutLive: false, planEnabled: true }).nextStep,
    ).toBe("payment_pending_launch");
    expect(
      decideCheckoutGate({ planId: "creator", consents: ALL_CONSENTS, checkoutLive: true, planEnabled: true }).nextStep,
    ).toBe("payment");
  });
});

describe("v8.0-S5 commerce feature_flags seeds", () => {
  it("has unique keys, one per plan plus the commerce switches", () => {
    expect(() => assertUniqueSeedKeys()).not.toThrow();
    const keys = COMMERCE_FEATURE_FLAG_SEEDS.map(s => s.flagKey);
    for (const id of PRICING_PLAN_IDS) expect(keys).toContain(planFlagKey(id));
    for (const key of Object.values(COMMERCE_FLAG_KEYS)) expect(keys).toContain(key);
    expect(() =>
      assertUniqueSeedKeys([COMMERCE_FEATURE_FLAG_SEEDS[0], COMMERCE_FEATURE_FLAG_SEEDS[0]]),
    ).toThrow(/Duplicate/);
  });

  it("keeps live checkout OFF by default and keys valid for the super-admin flag editor", () => {
    const live = COMMERCE_FEATURE_FLAG_SEEDS.find(s => s.flagKey === COMMERCE_FLAG_KEYS.checkoutLive);
    expect(live?.enabledGlobally).toBe(false);
    for (const seed of COMMERCE_FEATURE_FLAG_SEEDS) {
      expect(seed.flagKey).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
      expect(seed.flagKey.length).toBeLessThanOrEqual(128);
      expect(seed.rolloutPercent).toBeGreaterThanOrEqual(0);
      expect(seed.rolloutPercent).toBeLessThanOrEqual(100);
    }
  });
});

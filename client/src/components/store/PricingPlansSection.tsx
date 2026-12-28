import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Building2, Coins, GraduationCap, RotateCcw, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  isPricingPlanId,
  PRICING_PLANS_2026,
  REFUND_POLICY_2026,
  TOP_UP_PACKS_2026,
  type PricingAudience,
  type PricingPlan2026,
} from "@shared/pricing-plans-2026";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { CheckoutConsentDialog } from "./CheckoutConsentDialog";
import { NumeralModeToggle } from "./NumeralModeToggle";
import { PricingPlanCard } from "./PricingPlanCard";
import { formatPricingNumber, formatPricingText, formatSar } from "./pricing-format";

export const SCHOOL_QUOTE_ROUTE = "/school-quote";

interface PricingPlansSectionProps {
  /** المسار الحالي للعودة إليه بعد تسجيل الدخول (مثل `/pricing` أو `/store`). */
  basePath: string;
  headingLevel?: "h1" | "h2";
}

export function PricingPlansSection({ basePath, headingLevel = "h2" }: PricingPlansSectionProps) {
  const [, navigate] = useLocation();
  const { isAuthenticated } = useAuth();
  const [audience, setAudience] = useState<PricingAudience>("individual");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("western");
  const [checkoutPlan, setCheckoutPlan] = useState<PricingPlan2026 | null>(null);

  const catalogQuery = trpc.commercePlans.catalog.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const availability = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const plan of catalogQuery.data?.plans ?? []) map.set(plan.id, plan.available);
    return map;
  }, [catalogQuery.data]);

  // يعيد فتح نافذة الاشتراك بعد العودة من تسجيل الدخول (`?plan=pro`).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const planParam = new URLSearchParams(window.location.search).get("plan");
    if (!isPricingPlanId(planParam)) return;
    const plan = PRICING_PLANS_2026.find(p => p.id === planParam);
    if (!plan || plan.priceSar <= 0) return;
    setAudience(plan.audience);
    setCheckoutPlan(plan);
  }, []);

  const plans = PRICING_PLANS_2026.filter(p => p.audience === audience);
  const topUpsEnabled = catalogQuery.data?.flags.topUps === true;
  const Heading = headingLevel;

  return (
    <section aria-labelledby="sers-pricing-heading" className="rounded-3xl border border-[#B7CEB8]/70 bg-white shadow-sm">
      <div className="rounded-t-3xl bg-gradient-to-l from-[#063330] to-[#0B4F4A] px-5 py-6 text-white sm:px-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/40 bg-white/5 px-3 py-1 text-[11px] font-bold text-[#F3D98B]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {formatPricingText("جميع الأسعار شاملة ضريبة القيمة المضافة 15%", numeralMode)}
            </p>
            <Heading id="sers-pricing-heading" className="text-2xl font-black sm:text-3xl" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              {formatPricingText("باقات منصة سيرس 2026", numeralMode)}
            </Heading>
            <p className="mt-1 max-w-2xl text-sm text-white/80">
              نقاط ذكية شفافة بلا وعود «غير محدود»، وأرشيف دائم لأعمالك حتى بعد انتهاء الاشتراك.
            </p>
          </div>
          <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
        </div>

        <div role="group" aria-label="فئة الباقات" className="mt-5 inline-flex rounded-2xl border border-white/15 bg-white/5 p-1">
          {([
            { id: "individual", label: "للمعلمين والمختصين", Icon: GraduationCap },
            { id: "school", label: "للمدارس والمجمّعات", Icon: Building2 },
          ] as const).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={audience === id}
              onClick={() => setAudience(id)}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-4 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] ${
                audience === id ? "bg-[#D4AF37] text-[#1A1404]" : "text-white/80 hover:bg-white/10"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-5 sm:p-8">
        <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 ${plans.length >= 4 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
          {plans.map(plan => (
            <PricingPlanCard
              key={plan.id}
              plan={plan}
              numeralMode={numeralMode}
              available={availability.get(plan.id) ?? true}
              onStartFree={() => navigate(isAuthenticated ? "/" : "/register")}
              onCheckout={setCheckoutPlan}
              onRequestQuote={p => navigate(`${SCHOOL_QUOTE_ROUTE}?plan=${p.id}`)}
            />
          ))}
        </div>

        <div className={`mt-6 grid grid-cols-1 gap-4 ${topUpsEnabled ? "lg:grid-cols-2" : ""}`}>
          {topUpsEnabled && (
            <div data-testid="pricing-top-ups" className="rounded-2xl border border-[#B7CEB8]/70 bg-[#F6F9F4] p-4">
              <h3 className="flex items-center gap-2 text-sm font-black text-[#063330]">
                <Coins className="h-4 w-4 text-[#735208]" aria-hidden="true" /> حزم شحن النقاط
              </h3>
              <p className="mt-1 text-xs text-[#2D4541]">لا تنتهي طوال العام الدراسي، وتُضاف إلى أي باقة مدفوعة.</p>
              <ul className="mt-3 grid grid-cols-3 gap-2 text-center">
                {TOP_UP_PACKS_2026.map(pack => (
                  <li key={pack.id} className="rounded-xl border border-[#B7CEB8]/60 bg-white p-2">
                    <p className="text-[11px] font-bold text-[#0C1F1D]">{pack.nameAr}</p>
                    <p className="text-[11px] text-[#2D4541]">{formatPricingNumber(pack.credits, numeralMode)} نقطة</p>
                    <p className="text-sm font-black text-[#063330]">{formatSar(pack.priceSar, numeralMode)}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div id="refund-summary" className="rounded-2xl border border-[#D4AF37]/40 bg-[#FFFBEB] p-4 text-xs leading-6 text-[#3F2E05]">
            <h3 className="flex items-center gap-2 text-sm font-black text-[#3F2E05]">
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> الاسترداد والاستثناء الرقمي
            </h3>
            <p className="mt-1">
              للاشتراكات الفردية: إلغاء خلال {formatPricingNumber(REFUND_POLICY_2026.coolingOffDays, numeralMode)} أيام وإعادة المبلغ خلال{" "}
              {formatPricingNumber(REFUND_POLICY_2026.refundProcessingDays, numeralMode)} يوماً، ما لم يُستهلك أكثر من{" "}
              {formatPricingNumber(Math.round(REFUND_POLICY_2026.digitalExceptionAiUsageRatio * 100), numeralMode)}% من النقاط الذكية أو
              تُصدَّر {formatPricingNumber(REFUND_POLICY_2026.digitalExceptionPaidExports, numeralMode)} مستندات مدفوعة. اشتراكات المدارس
              تخضع لعرض السعر المعتمد والعقد.
            </p>
            <p className="mt-2 flex flex-wrap gap-3 font-bold">
              <a href="/legal/refund" className="text-[#735208] underline underline-offset-2 hover:text-[#063330]">سياسة الإلغاء والاسترداد</a>
              <a href="/legal/terms" className="text-[#735208] underline underline-offset-2 hover:text-[#063330]">شروط الاستخدام</a>
            </p>
          </div>
        </div>
      </div>

      <CheckoutConsentDialog
        plan={checkoutPlan}
        numeralMode={numeralMode}
        onClose={() => setCheckoutPlan(null)}
        returnPath={checkoutPlan ? `${basePath}?plan=${checkoutPlan.id}` : basePath}
      />
    </section>
  );
}

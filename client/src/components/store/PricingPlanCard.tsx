import type { NumeralMode } from "@shared/arabic-plural";
import type { PricingPlan2026 } from "@shared/pricing-plans-2026";
import { Building2, Check, Crown, FileText, GraduationCap, Sparkles } from "lucide-react";
import {
  billingLabel,
  formatPricingNumber,
  formatPricingText,
  formatSar,
  formatStorage,
  seatsLabel,
} from "./pricing-format";

const PLAN_ICONS: Record<PricingPlan2026["id"], typeof Crown> = {
  free: GraduationCap,
  pro: Sparkles,
  creator: Crown,
  school_leadership: Building2,
  school_full_ops_40: Building2,
  school_full_ops_80: Building2,
  complex_150: Building2,
};

interface PricingPlanCardProps {
  plan: PricingPlan2026;
  numeralMode: NumeralMode;
  available?: boolean;
  onStartFree: () => void;
  onCheckout: (plan: PricingPlan2026) => void;
  onRequestQuote: (plan: PricingPlan2026) => void;
}

export function PricingPlanCard({
  plan,
  numeralMode,
  available = true,
  onStartFree,
  onCheckout,
  onRequestQuote,
}: PricingPlanCardProps) {
  const Icon = PLAN_ICONS[plan.id];
  const highlight = Boolean(plan.highlight);
  return (
    <article
      data-testid={`pricing-plan-${plan.id}`}
      aria-labelledby={`plan-title-${plan.id}`}
      className={`relative flex flex-col justify-between rounded-3xl border bg-white p-5 transition hover:-translate-y-0.5 hover:shadow-lg ${
        highlight ? "border-[#D4AF37] shadow-md ring-1 ring-[#D4AF37]/40" : "border-[#B7CEB8]/70 shadow-sm"
      }`}
    >
      {highlight && (
        <div className="absolute inset-x-6 top-0 h-1 rounded-b-full bg-gradient-to-l from-[#D4AF37] via-[#F3D98B] to-[#D4AF37]" aria-hidden="true" />
      )}
      <div>
        <div className="mb-3 flex items-start justify-between gap-2">
          <div
            className={`flex h-11 w-11 items-center justify-center rounded-2xl ${
              highlight ? "bg-[#063330] text-[#D4AF37]" : "bg-[#F6F9F4] text-[#0B4F4A]"
            }`}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
          {plan.badgeAr && (
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                highlight ? "bg-[#D4AF37] text-[#1A1404]" : "bg-[#0B4F4A]/10 text-[#0B4F4A]"
              }`}
            >
              {plan.badgeAr}
            </span>
          )}
        </div>

        <h3 id={`plan-title-${plan.id}`} className="text-lg font-black text-[#0C1F1D]" style={{ fontFamily: "'Tajawal', sans-serif" }}>
          {formatPricingText(plan.nameAr, numeralMode)}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-[#2D4541]">{formatPricingText(plan.taglineAr, numeralMode)}</p>

        <div className="mt-4 border-b border-[#B7CEB8]/50 pb-4">
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-black text-[#063330]">
              {plan.priceSar === 0 ? "مجاناً" : formatSar(plan.priceSar, numeralMode)}
            </span>
          </div>
          <p className="mt-1 text-[11px] font-semibold text-[#735208]">
            {billingLabel(plan)}
            {plan.priceSar > 0 && " · شامل ضريبة القيمة المضافة"}
          </p>
          {plan.semesterPriceSar !== undefined && (
            <p className="mt-1 text-[11px] text-[#2D4541]">
              أو {formatSar(plan.semesterPriceSar, numeralMode)} للفصل الدراسي
            </p>
          )}
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-[#F6F9F4] px-1.5 py-2">
              <dt className="text-[10px] text-[#2D4541]">المقاعد</dt>
              <dd className="text-[11px] font-bold text-[#0C1F1D]">{seatsLabel(plan, numeralMode)}</dd>
            </div>
            <div className="rounded-xl bg-[#F6F9F4] px-1.5 py-2">
              <dt className="text-[10px] text-[#2D4541]">النقاط الذكية</dt>
              <dd className="text-[11px] font-bold text-[#0C1F1D]">{formatPricingNumber(plan.aiCreditsPerYear, numeralMode)}</dd>
            </div>
            <div className="rounded-xl bg-[#F6F9F4] px-1.5 py-2">
              <dt className="text-[10px] text-[#2D4541]">التخزين</dt>
              <dd className="text-[11px] font-bold text-[#0C1F1D]">{formatStorage(plan.storageMb, numeralMode)}</dd>
            </div>
          </dl>
        </div>

        <ul className="mt-4 space-y-2.5">
          {plan.featuresAr.map(feature => (
            <li key={feature} className="flex items-start gap-2 text-xs leading-5 text-[#0C1F1D]">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0B4F4A]" aria-hidden="true" />
              <span>{formatPricingText(feature, numeralMode)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-5 space-y-2 border-t border-[#B7CEB8]/50 pt-4">
        {!available ? (
          <p className="rounded-xl bg-[#F6F9F4] px-3 py-2.5 text-center text-xs font-bold text-[#2D4541]">
            الباقة غير متاحة للاشتراك حالياً
          </p>
        ) : plan.ctaKind === "signup" ? (
          <button
            type="button"
            onClick={onStartFree}
            className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-[#0B4F4A] bg-white px-3 py-2.5 text-sm font-bold text-[#0B4F4A] hover:bg-[#F6F9F4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
          >
            ابدأ مجاناً بلا بطاقة
          </button>
        ) : plan.ctaKind === "quote" ? (
          <>
            <button
              type="button"
              onClick={() => onRequestQuote(plan)}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#063330] px-3 py-2.5 text-sm font-bold text-white hover:bg-[#0B4F4A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              <FileText className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              اطلب عرض سعر فوري
            </button>
            <button
              type="button"
              onClick={() => onCheckout(plan)}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#B7CEB8] bg-white px-3 py-2 text-xs font-bold text-[#0B4F4A] hover:bg-[#F6F9F4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              اشترك إلكترونياً
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => onCheckout(plan)}
            className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] ${
              highlight
                ? "bg-gradient-to-l from-[#B8912A] to-[#D4AF37] text-[#1A1404] hover:brightness-105"
                : "bg-[#063330] text-white hover:bg-[#0B4F4A]"
            }`}
          >
            اشترك الآن
          </button>
        )}
      </div>
    </article>
  );
}

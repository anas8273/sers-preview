/**
 * أدوات عرض الأسعار في المتجر وصفحة الباقات مع احترام مفتاح الأرقام (١٢٣ ⇄ 123).
 * الأرقام نفسها تأتي حصراً من `@shared/pricing-plans-2026`.
 */
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  PRICING_CURRENCY_LABEL_AR,
  type PricingPlan2026,
} from "@shared/pricing-plans-2026";

const ARABIC_THOUSANDS_SEPARATOR = "\u066C"; // ٬
const ARABIC_DECIMAL_SEPARATOR = "\u066B"; // ٫

/** تنسيق رقم مع فواصل الآلاف وفق نمط الأرقام المختار. */
export function formatPricingNumber(value: number, mode: NumeralMode): string {
  const hasFraction = Math.round(value * 100) % 100 !== 0;
  const western = value.toLocaleString("en-US", {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  });
  if (mode === "western") return western;
  const localizedSeparators = western
    .replace(/,/g, ARABIC_THOUSANDS_SEPARATOR)
    .replace(/\./g, ARABIC_DECIMAL_SEPARATOR);
  return formatNumeralString(localizedSeparators, "arabic_indic", { smartPreserve: false });
}

export function formatSar(value: number, mode: NumeralMode): string {
  return `${formatPricingNumber(value, mode)} ${PRICING_CURRENCY_LABEL_AR}`;
}

/** تحويل الأرقام داخل نص عربي حر (مزايا الباقات) مع حماية الرموز اللاتينية مثل A4 وPDF. */
export function formatPricingText(text: string, mode: NumeralMode): string {
  return formatNumeralString(text, mode, { smartPreserve: true });
}

export function formatStorage(storageMb: number, mode: NumeralMode): string {
  if (storageMb >= 1024) {
    return `${formatPricingNumber(Math.round(storageMb / 1024), mode)} غيغابايت`;
  }
  return `${formatPricingNumber(storageMb, mode)} ميغابايت`;
}

export function billingLabel(plan: PricingPlan2026): string {
  if (plan.billingPeriod === "forever") return "مجانية للأبد";
  return plan.billingUnit === "per_school" ? "سنوياً للمدرسة كاملة" : "سنوياً للمستخدم";
}

export function seatsLabel(plan: PricingPlan2026, mode: NumeralMode): string {
  if (plan.billingUnit === "per_user") return "مستخدم واحد";
  return `حتى ${formatPricingNumber(plan.maxSeats, mode)} مقعداً`;
}

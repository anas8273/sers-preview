/**
 * حالة موافقات صفحة الدفع (منطق خالص قابل للاختبار) — المصدر: `@shared/pricing-plans-2026`.
 */
import {
  CHECKOUT_CONSENT_KEYS,
  validateCheckoutConsents,
  type CheckoutConsentKey,
} from "@shared/pricing-plans-2026";

export type CheckoutConsentFlags = Record<CheckoutConsentKey, boolean>;

export function emptyCheckoutConsents(): CheckoutConsentFlags {
  return Object.fromEntries(CHECKOUT_CONSENT_KEYS.map(key => [key, false])) as CheckoutConsentFlags;
}

export function toggleCheckoutConsent(
  state: CheckoutConsentFlags,
  key: CheckoutConsentKey,
  checked: boolean,
): CheckoutConsentFlags {
  return { ...state, [key]: checked };
}

/** زر المتابعة لا يُفعَّل إلا باكتمال الموافقات الثلاث وعدم وجود طلب جارٍ. */
export function canSubmitCheckout(state: CheckoutConsentFlags, pending: boolean): boolean {
  return !pending && validateCheckoutConsents(state).ok;
}

/**
 * SERS v8.0-S5 — Legal pages shared metadata (single source of truth).
 *
 * Owner placeholders (CR number, VAT number, national address, NDGP
 * registration, DPO contact) are intentionally explicit so that nothing is
 * presented to users as a verified legal fact until the owner completes it.
 */

import { REFUND_POLICY_2026 } from "@shared/pricing-plans-2026";

export const LEGAL_LAST_UPDATED_ISO = "2026-12-28";
export const LEGAL_LAST_UPDATED_AR = "28 ديسمبر 2026م";
export const LEGAL_POLICY_VERSION = "v8.0-S5";

/** Visible marker used in every unfilled owner field. */
export const OWNER_PLACEHOLDER_PREFIX = "يستكمله المالك";

export type OwnerPlaceholderKey =
  | "legalEntityName"
  | "commercialRegistration"
  | "vatNumber"
  | "nationalAddress"
  | "ndgpRegistration"
  | "dpoEmail"
  | "supportEmail"
  | "hostingRegion";

export interface OwnerPlaceholder {
  key: OwnerPlaceholderKey;
  labelAr: string;
  /** null = not yet provided by the owner. */
  value: string | null;
}

export const OWNER_PLACEHOLDERS: Record<OwnerPlaceholderKey, OwnerPlaceholder> = {
  legalEntityName: { key: "legalEntityName", labelAr: "الاسم النظامي للمنشأة", value: null },
  commercialRegistration: { key: "commercialRegistration", labelAr: "رقم السجل التجاري", value: null },
  vatNumber: { key: "vatNumber", labelAr: "الرقم الضريبي (15 خانة)", value: null },
  nationalAddress: { key: "nationalAddress", labelAr: "العنوان الوطني", value: null },
  ndgpRegistration: { key: "ndgpRegistration", labelAr: "رقم التسجيل لدى المنصة الوطنية لحوكمة البيانات", value: null },
  dpoEmail: { key: "dpoEmail", labelAr: "بريد مسؤول حماية البيانات الشخصية", value: null },
  supportEmail: { key: "supportEmail", labelAr: "بريد الدعم والشكاوى", value: null },
  hostingRegion: { key: "hostingRegion", labelAr: "موقع استضافة البيانات", value: null },
};

export function ownerValue(key: OwnerPlaceholderKey): { text: string; isPlaceholder: boolean } {
  const entry = OWNER_PLACEHOLDERS[key];
  if (entry.value && entry.value.trim()) return { text: entry.value.trim(), isPlaceholder: false };
  return { text: `[${OWNER_PLACEHOLDER_PREFIX}: ${entry.labelAr}]`, isPlaceholder: true };
}

/** Refund / cancellation policy constants (shared with tests and checkout copy). */
export const REFUND_POLICY = {
  generalWithdrawalDays: REFUND_POLICY_2026.coolingOffDays,
  /** Statutory/contractual extended window (e.g. annual school contracts / approved quotes). */
  extendedWithdrawalDays: 14,
  refundProcessingDays: REFUND_POLICY_2026.refundProcessingDays,
  aiUsageThresholdPercent: Math.round(REFUND_POLICY_2026.digitalExceptionAiUsageRatio * 100),
  paidExportsThreshold: REFUND_POLICY_2026.digitalExceptionPaidExports,
  orderCorrectionHours: REFUND_POLICY_2026.orderCorrectionHours,
} as const;

export interface LegalNavItem {
  path: string;
  titleAr: string;
}

export const LEGAL_NAV: readonly LegalNavItem[] = [
  { path: "/legal/privacy", titleAr: "سياسة الخصوصية" },
  { path: "/legal/terms", titleAr: "الشروط والأحكام" },
  { path: "/legal/refund", titleAr: "سياسة الإلغاء والاسترجاع" },
  { path: "/legal/dpa", titleAr: "اتفاقية معالجة البيانات للمدارس" },
  { path: "/contact", titleAr: "تواصل معنا" },
  { path: "/faq", titleAr: "الأسئلة الشائعة" },
] as const;

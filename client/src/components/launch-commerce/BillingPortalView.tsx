/**
 * SERS v8.1-S10b — Pure SSR-Safe Billing Portal View (`/billing`)
 *
 * - Active Subscription Card + 21-Day Grace Period Banner
 * - Prominent «أرشيف شواهد فارس الدائم (متاح للقراءة دائمًا بلا إغلاق)» Panel
 * - Checkout Provider Selector (Moyasar / Tamara 4 installments / School PO)
 *   enforcing all 3 required consents from `shared/pricing-plans-2026.ts`
 * - Accessible ZATCA Tax Invoices Table (`Phase 1 TLV QR` + `Phase 2 UBL Sandbox`)
 *   with 1-click A4 Tax Invoice PDF download
 */
import { useId, useMemo, useState, type FormEvent } from "react";
import { Link } from "wouter";
import {
  Archive,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileCheck2,
  Landmark,
  LockOpen,
  QrCode,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CHECKOUT_CONSENTS,
  PRICING_PLANS_2026,
  validateCheckoutConsents,
  type CheckoutConsentKey,
  type CheckoutConsentState,
  type PricingAudience,
  type PricingPlanId,
} from "@shared/pricing-plans-2026";
import {
  BILLING_GRACE_PERIOD_DAYS,
  formatCommerceCount,
  formatCommerceNumber,
  formatCommerceText,
  formatSarAmount,
  formatVatBreakdownAr,
  getPaymentProviderLabelAr,
  getSubscriptionStatusMeta,
  getZatcaModeBadgeMeta,
} from "./launch-commerce-formatters";
import type {
  BillingPaymentProvider,
  BillingSubscriptionOverviewView,
  CheckoutIntentFeedbackView,
  FarisPermanentArchiveView,
} from "./launch-commerce-ui-types";

export interface BillingPortalViewProps {
  overview: BillingSubscriptionOverviewView;
  farisArchive: FarisPermanentArchiveView;
  numeralMode: NumeralMode;
  isInitiatingCheckout?: boolean;
  exportingInvoiceId?: number | null;
  checkoutFeedback?: CheckoutIntentFeedbackView | null;
  onInitiateCheckout: (input: {
    planId: PricingPlanId;
    provider: BillingPaymentProvider;
    consents: Record<CheckoutConsentKey, true>;
    buyerNameAr?: string;
    buyerVatNumber?: string;
    poDocumentRef?: string;
  }) => void | Promise<void>;
  onExportInvoicePdf: (invoiceId: number) => void | Promise<void>;
}

const PAID_PLANS = PRICING_PLANS_2026.filter((p) => p.priceSar > 0);

const PROVIDERS: readonly {
  id: BillingPaymentProvider;
  titleAr: string;
  subtitleAr: string;
  badgeAr: string;
  Icon: typeof CreditCard;
}[] = [
  {
    id: "moyasar",
    titleAr: "ميسّر (Moyasar)",
    subtitleAr: "مدى · Visa · MasterCard · Apple Pay مع تفعيل فوري وفاتورة ضريبية.",
    badgeAr: "دفع إلكتروني فوري",
    Icon: CreditCard,
  },
  {
    id: "tamara",
    titleAr: "تمارا (Tamara)",
    subtitleAr: "تقسيط ميسّر على 4 دفعات شهرية دون فوائد للباقات المؤهلة.",
    badgeAr: "4 دفعات شهرية",
    Icon: Wallet,
  },
  {
    id: "bank_po",
    titleAr: "أمر شراء / تحويل بنكي للمدارس (PO)",
    subtitleAr: "مخصص للمدارس والمجمّعات التعليمية مع رقم مرجعي وفاتورة منشآت معتمدة.",
    badgeAr: "للمدارس والجهات",
    Icon: Landmark,
  },
];

export function BillingPortalView({
  overview,
  farisArchive,
  numeralMode,
  isInitiatingCheckout = false,
  exportingInvoiceId = null,
  checkoutFeedback = null,
  onInitiateCheckout,
  onExportInvoicePdf,
}: BillingPortalViewProps) {
  const invoicesCaptionId = useId();
  const [audience, setAudience] = useState<PricingAudience>("individual");
  const [selectedPlanId, setSelectedPlanId] = useState<PricingPlanId>("pro");
  const [provider, setProvider] = useState<BillingPaymentProvider>("moyasar");
  const [consents, setConsents] = useState<CheckoutConsentState>({
    terms: false,
    refund: false,
    digital_exception: false,
  });
  const [buyerNameAr, setBuyerNameAr] = useState("");
  const [buyerVatNumber, setBuyerVatNumber] = useState("");
  const [poDocumentRef, setPoDocumentRef] = useState("");

  const visiblePlans = useMemo(
    () => PAID_PLANS.filter((p) => p.audience === audience),
    [audience],
  );

  const selectedPlan = useMemo(
    () => PAID_PLANS.find((p) => p.id === selectedPlanId) ?? visiblePlans[0] ?? PAID_PLANS[0]!,
    [selectedPlanId, visiblePlans],
  );

  const vatSummary = useMemo(
    () => formatVatBreakdownAr(selectedPlan.priceSar, numeralMode),
    [selectedPlan.priceSar, numeralMode],
  );

  const consentValidation = validateCheckoutConsents(consents);
  const statusMeta = getSubscriptionStatusMeta(overview.status);
  const zatcaOverviewMeta = getZatcaModeBadgeMeta(overview.providerReadiness.zatcaMode);

  const handleAudienceChange = (next: PricingAudience) => {
    setAudience(next);
    const firstInAudience = PAID_PLANS.find((p) => p.audience === next);
    if (firstInAudience) {
      setSelectedPlanId(firstInAudience.id);
      if (next === "school" && provider === "moyasar") {
        setProvider("bank_po");
      } else if (next === "individual" && provider === "bank_po") {
        setProvider("moyasar");
      }
    }
  };

  const handleConsentToggle = (key: CheckoutConsentKey) => {
    setConsents((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSubmitCheckout = async (event: FormEvent) => {
    event.preventDefault();
    if (!consentValidation.ok) return;
    await onInitiateCheckout({
      planId: selectedPlan.id,
      provider,
      consents: {
        terms: true,
        refund: true,
        digital_exception: true,
      },
      buyerNameAr: buyerNameAr.trim() || undefined,
      buyerVatNumber: buyerVatNumber.trim() || undefined,
      poDocumentRef: poDocumentRef.trim() || undefined,
    });
  };

  return (
    <div className="space-y-6" data-testid="billing-portal-view">
      {/* 1. Active Subscription & 21-Day Grace Period Banner */}
      <section
        aria-labelledby="billing-subscription-heading"
        data-testid="billing-subscription-card"
        className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="billing-status-badge"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold ${statusMeta.badgeClass}`}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {formatCommerceText(statusMeta.labelAr, numeralMode)}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${zatcaOverviewMeta.badgeClass}`}
              >
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                {formatCommerceText(zatcaOverviewMeta.labelAr, numeralMode)}
              </span>
            </div>

            <h2
              id="billing-subscription-heading"
              className="text-xl font-black text-[#063330]"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              الباقة الحالية: {formatCommerceText(overview.planNameAr, numeralMode)}
            </h2>

            <div className="flex flex-wrap gap-4 text-xs text-[#2D4541]">
              <span>
                رصيد النقاط الذكية:{" "}
                <strong className="text-[#063330]">
                  {formatCommerceNumber(
                    Math.max(0, overview.aiCreditsIncluded - overview.aiCreditsUsed),
                    numeralMode,
                  )}{" "}
                  / {formatCommerceNumber(overview.aiCreditsIncluded, numeralMode)}
                </strong>
              </span>
              {overview.expiresAtIso && (
                <span>
                  نهاية الفترة الحالية:{" "}
                  <strong className="text-[#063330]">
                    {formatCommerceText(overview.expiresAtIso.slice(0, 10), numeralMode)}
                  </strong>
                </span>
              )}
              <span>
                الفواتير الصادرة:{" "}
                <strong className="text-[#063330]">
                  {formatCommerceCount(overview.invoices.length, "invoice", numeralMode)}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 md:shrink-0">
            <Link
              href="/school-quote"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#C8A24B] bg-[#FFFBEB] px-4 py-2 text-xs font-extrabold text-[#3F2E05] transition hover:bg-[#FEF3C7]"
            >
              <Building2 className="h-4 w-4" aria-hidden="true" />
              إصدار عرض سعر رسمي للمدرسة
            </Link>
            <Link
              href="/store"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-100"
            >
              استعراض كل الباقات
            </Link>
          </div>
        </div>

        {/* 21-Day Grace Period Banner */}
        <div
          data-testid="billing-grace-banner"
          role={overview.status === "grace_21d" ? "alert" : "status"}
          className={`mt-5 rounded-2xl border p-4 text-xs leading-6 ${
            overview.status === "grace_21d"
              ? "border-amber-300 bg-amber-50 text-amber-950"
              : "border-[#B7CEB8]/70 bg-[#F6F9F4] text-[#0C1F1D]"
          }`}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <Clock
                className={`mt-0.5 h-5 w-5 shrink-0 ${
                  overview.status === "grace_21d" ? "text-amber-700" : "text-[#0D5C46]"
                }`}
                aria-hidden="true"
              />
              <div>
                <p className="font-extrabold">
                  {overview.status === "grace_21d"
                    ? `اشتراكك داخل مهلة السماح (${formatCommerceCount(overview.graceDaysRemaining, "day", numeralMode)} متبقية من أصل ${formatCommerceCount(overview.graceTotalDays || BILLING_GRACE_PERIOD_DAYS, "day", numeralMode)})`
                    : `ضمان مهلة السماح ${formatCommerceCount(overview.graceTotalDays || BILLING_GRACE_PERIOD_DAYS, "day", numeralMode)} عند انتهاء الاشتراك`}
                </p>
                <p className="mt-0.5 text-[11px] opacity-90">
                  {overview.status === "grace_21d" && overview.graceEndsAtIso
                    ? `تستمر صلاحية الوصول وتصدير أعمالك خلال مهلة السماح حتى ${formatCommerceText(overview.graceEndsAtIso.slice(0, 10), numeralMode)}، وبعدها يبقى أرشيف شواهد فارس متاحًا للقراءة والتنزيل دائمًا بلا أي إغلاق.`
                    : "عند انتهاء أي اشتراك مدفوع يمنحك سيرس مهلة سماح 21 يومًا كاملة لتجديد الباقة دون فقدان أي ملف أو شاهد."}
                </p>
              </div>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#0D5C46]/25 bg-white px-3 py-1 text-[11px] font-extrabold text-[#063330]">
              <LockOpen className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
              لا إغلاق للبيانات
            </span>
          </div>
        </div>
      </section>

      {/* 2. Prominent Permanent Read-Only Faris Evidence Archive Panel */}
      <section
        aria-labelledby="faris-permanent-archive-heading"
        data-testid="faris-permanent-archive-panel"
        className="rounded-3xl border-2 border-[#C8A24B]/60 bg-gradient-to-l from-[#FFFDF7] via-white to-[#F4FBF7] p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#063330] px-3 py-1 text-[11px] font-extrabold text-[#F3DFA2]">
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                مضمون مدى الحياة · صفر احتجاز للبيانات
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-900">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {farisArchive.alwaysAccessible ? "مفتوح للقراءة دائمًا" : "مفعّل"}
              </span>
            </div>
            <h2
              id="faris-permanent-archive-heading"
              className="mt-2 text-lg font-black text-[#063330] sm:text-xl"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              أرشيف شواهد فارس الدائم (متاح للقراءة دائمًا بلا إغلاق)
            </h2>
            <p className="mt-1 text-xs leading-6 text-[#2D4541]">
              {formatCommerceText(
                farisArchive.noticeAr ||
                  "حتى في حال انتهاء الاشتراك أو إلغائه، تبقى جميع شواهدك ومخرجاتك الموثقة لنظام فارس متاحة للقراءة والتحقق والتنزيل إلى الأبد دون أي رسوم احتجاز.",
                numeralMode,
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 md:shrink-0">
            <span className="rounded-xl border border-[#C8A24B]/50 bg-[#FFFBEB] px-3.5 py-2 text-xs font-extrabold text-[#3F2E05]">
              {formatCommerceCount(farisArchive.totalItemsCount, "evidence", numeralMode)}
            </span>
            <Link
              href="/evidence"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#094736]"
            >
              فتح مكتبة الشواهد
            </Link>
          </div>
        </div>

        {farisArchive.items.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-[#B7CEB8] bg-white/80 p-4 text-xs text-[#2D4541]">
            لا توجد شواهد فارس مؤرشفة بعد. فور إصدار أي شاهد أو شهادة أداء سيظهر هنا تلقائيًا برمز تحقق دائم.
          </div>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {farisArchive.items.map((item) => (
              <article
                key={String(item.id)}
                data-testid={`faris-archive-item-${item.id}`}
                className="flex flex-col justify-between rounded-2xl border border-[#B7CEB8]/70 bg-white p-4 shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-extrabold text-emerald-900">
                      {item.standardCode}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500" dir="ltr">
                      {item.verifyCode12}
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-extrabold text-[#063330]">{item.titleAr}</h3>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {item.outputKind} · {formatCommerceText(item.issuedAtIso.slice(0, 10), numeralMode)}
                  </p>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px]">
                  <span className="font-bold text-[#0D5C46]">متاح للقراءة دائمًا</span>
                  <Link
                    href={`/verify/${encodeURIComponent(item.verifyCode12)}`}
                    className="font-extrabold text-[#735208] underline underline-offset-2 hover:text-[#063330]"
                  >
                    التحقق والعرض
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* 3. Checkout Provider Selector (Moyasar / Tamara / School PO) + 3 Required Consents */}
      <section
        aria-labelledby="billing-checkout-heading"
        data-testid="billing-checkout-section"
        className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2
              id="billing-checkout-heading"
              className="flex items-center gap-2 text-xl font-black text-[#063330]"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              <Sparkles className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
              الترقية والدفع الإلكتروني أو أمر الشراء المدرسي
            </h2>
            <p className="mt-1 text-xs text-[#2D4541]">
              جميع الأسعار شاملة ضريبة القيمة المضافة 15% بدقة الهللة، مع إصدار فوري لفاتورة ضريبية متوافقة مع هيئة الزكاة والضريبة والجمارك.
            </p>
          </div>

          <div
            role="group"
            aria-label="فئة الباقة للدفع"
            className="inline-flex rounded-xl border border-[#B7CEB8] bg-[#F6F9F4] p-1"
          >
            <button
              type="button"
              aria-pressed={audience === "individual"}
              onClick={() => handleAudienceChange("individual")}
              className={`min-h-10 rounded-lg px-3.5 text-xs font-extrabold transition ${
                audience === "individual"
                  ? "bg-[#063330] text-white"
                  : "text-[#2D4541] hover:bg-white"
              }`}
            >
              باقات المعلمين والمختصين
            </button>
            <button
              type="button"
              aria-pressed={audience === "school"}
              onClick={() => handleAudienceChange("school")}
              className={`min-h-10 rounded-lg px-3.5 text-xs font-extrabold transition ${
                audience === "school"
                  ? "bg-[#063330] text-white"
                  : "text-[#2D4541] hover:bg-white"
              }`}
            >
              باقات المدارس والمجمّعات
            </button>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmitCheckout(e)} className="mt-5 space-y-5">
          {/* Plan Picker */}
          <fieldset>
            <legend className="mb-2.5 text-xs font-extrabold text-[#063330]">
              ١. اختر الباقة المناسبة (أسعار 2026 المعتمدة شاملة الضريبة)
            </legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {visiblePlans.map((plan) => {
                const isSelected = selectedPlan.id === plan.id;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    data-testid={`billing-plan-option-${plan.id}`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedPlanId(plan.id)}
                    className={`flex flex-col justify-between rounded-2xl border p-4 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                      isSelected
                        ? "border-[#0D5C46] bg-[#F4FBF7] ring-2 ring-[#0D5C46]/20"
                        : "border-slate-200 bg-white hover:border-[#B7CEB8]"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-black text-[#063330]">{plan.nameAr}</span>
                        {plan.badgeAr && (
                          <span className="rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-bold text-[#735208]">
                            {plan.badgeAr}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] leading-5 text-slate-600">{plan.audienceAr}</p>
                    </div>
                    <div className="mt-3 border-t border-slate-100 pt-2.5">
                      <p className="text-lg font-black text-[#063330]">
                        {formatSarAmount(plan.priceSar, numeralMode, 0)}
                        <span className="mr-1 text-[11px] font-semibold text-slate-500">/ سنويًا</span>
                      </p>
                      {plan.installmentOf4Sar && (
                        <p className="mt-0.5 text-[11px] font-bold text-[#735208]">
                          أو 4 دفعات × {formatSarAmount(plan.installmentOf4Sar, numeralMode)} عبر تمارا
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Provider Selector */}
          <fieldset>
            <legend className="mb-2.5 text-xs font-extrabold text-[#063330]">
              ٢. اختر وسيلة الدفع (Moyasar / Tamara / أمر شراء للمدارس)
            </legend>
            <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="وسيلة الدفع">
              {PROVIDERS.map(({ id, titleAr, subtitleAr, badgeAr, Icon }) => {
                const isSelected = provider === id;
                const tamaraDisabled = id === "tamara" && !selectedPlan.installmentOf4Sar;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={tamaraDisabled}
                    data-testid={`billing-provider-${id}`}
                    onClick={() => setProvider(id)}
                    className={`flex flex-col justify-between rounded-2xl border p-4 text-right transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] disabled:cursor-not-allowed disabled:opacity-50 ${
                      isSelected
                        ? "border-[#0D5C46] bg-[#F4FBF7] ring-2 ring-[#0D5C46]/20"
                        : "border-slate-200 bg-white hover:border-[#B7CEB8]"
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-sm font-black text-[#063330]">
                          <Icon className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                          {titleAr}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                          {formatCommerceText(badgeAr, numeralMode)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-6 text-slate-600">
                        {formatCommerceText(subtitleAr, numeralMode)}
                      </p>
                    </div>
                    {id === "tamara" && selectedPlan.installmentOf4Sar && (
                      <p className="mt-2 rounded-lg bg-[#FFFBEB] px-2.5 py-1 text-[11px] font-extrabold text-[#3F2E05]">
                        قيمة الدفعة الواحدة: {formatSarAmount(selectedPlan.installmentOf4Sar, numeralMode)}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Optional School / PO Billing Details */}
          {provider === "bank_po" && (
            <div
              data-testid="billing-po-details-fields"
              className="grid gap-3 rounded-2xl border border-[#C8A24B]/40 bg-[#FFFDF7] p-4 sm:grid-cols-3"
            >
              <label className="text-xs font-bold text-[#063330]">
                اسم المدرسة / الجهة التعليمية
                <input
                  type="text"
                  value={buyerNameAr}
                  onChange={(e) => setBuyerNameAr(e.target.value)}
                  placeholder="مثال: مدرسة الدرعية الثانوية"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </label>
              <label className="text-xs font-bold text-[#063330]">
                الرقم الضريبي للجهة (اختياري — 15 رقمًا)
                <input
                  type="text"
                  dir="ltr"
                  value={buyerVatNumber}
                  onChange={(e) => setBuyerVatNumber(e.target.value)}
                  placeholder="300000000000003"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </label>
              <label className="text-xs font-bold text-[#063330]">
                رقم أمر الشراء أو مرجع التحويل (PO)
                <input
                  type="text"
                  dir="ltr"
                  value={poDocumentRef}
                  onChange={(e) => setPoDocumentRef(e.target.value)}
                  placeholder="PO-1448-001"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </label>
            </div>
          )}

          {/* Live Halala-Exact VAT Summary */}
          <div
            data-testid="billing-vat-summary"
            className="grid gap-3 rounded-2xl border border-[#B7CEB8]/70 bg-[#F6F9F4] p-4 text-xs sm:grid-cols-3"
          >
            <div>
              <p className="text-[#2D4541]">المبلغ الصافي قبل الضريبة</p>
              <p className="mt-1 text-base font-black text-[#063330]">{vatSummary.netLabel}</p>
            </div>
            <div>
              <p className="text-[#2D4541]">ضريبة القيمة المضافة ({formatCommerceNumber(15, numeralMode)}%)</p>
              <p className="mt-1 text-base font-black text-[#735208]">{vatSummary.vatLabel}</p>
            </div>
            <div>
              <p className="text-[#2D4541]">الإجمالي المستحق شامل الضريبة</p>
              <p className="mt-1 text-base font-black text-[#0D5C46]">{vatSummary.totalLabel}</p>
            </div>
          </div>

          {/* 3 Mandatory Legal Consents (`shared/pricing-plans-2026.ts`) */}
          <fieldset
            data-testid="billing-legal-consents"
            className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
          >
            <legend className="px-1 text-xs font-extrabold text-[#063330]">
              ٣. الموافقات النظامية الإلزامية قبل إتمام الطلب ({formatCommerceNumber(CHECKOUT_CONSENTS.length, numeralMode)} موافقات)
            </legend>
            {CHECKOUT_CONSENTS.map((consent) => (
              <label
                key={consent.key}
                className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-transparent bg-white p-3 text-xs leading-6 text-slate-800 hover:border-[#B7CEB8]"
              >
                <input
                  type="checkbox"
                  data-testid={`billing-consent-${consent.key}`}
                  checked={consents[consent.key] === true}
                  onChange={() => handleConsentToggle(consent.key)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-[#0D5C46] focus:ring-[#0D5C46]"
                />
                <span>
                  {formatCommerceText(consent.labelAr, numeralMode)}{" "}
                  <Link
                    href={consent.href}
                    className="font-bold text-[#0D5C46] underline underline-offset-2"
                  >
                    ({consent.linkLabelAr})
                  </Link>
                </span>
              </label>
            ))}
          </fieldset>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[#2D4541]">
              {consentValidation.ok
                ? "جميع الموافقات النظامية مكتملة؛ يمكنك إنشاء طلب الدفع الآن."
                : "يُرجى تأكيد الموافقات الثلاث أعلاه لتفعيل زر إتمام الاشتراك."}
            </p>
            <button
              type="submit"
              data-testid="billing-submit-checkout-btn"
              disabled={!consentValidation.ok || isInitiatingCheckout}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-6 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-[#094736] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileCheck2 className="h-4 w-4" aria-hidden="true" />
              {isInitiatingCheckout
                ? "جارٍ تجهيز الطلب..."
                : `متابعة الدفع عبر ${getPaymentProviderLabelAr(provider)}`}
            </button>
          </div>
        </form>

        {checkoutFeedback && (
          <div
            role="status"
            data-testid="billing-checkout-feedback"
            className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs leading-6 text-emerald-950"
          >
            <p className="font-extrabold">
              تم إنشاء طلب الدفع بنجاح — المرجع:{" "}
              <span className="font-mono" dir="ltr">
                {checkoutFeedback.referenceCode}
              </span>
            </p>
            <p className="mt-1">
              الباقة: <strong>{checkoutFeedback.planNameAr}</strong> · الإجمالي:{" "}
              <strong>{formatSarAmount(checkoutFeedback.totalSar, numeralMode)}</strong> · الحالة:{" "}
              <strong>{checkoutFeedback.statusLabelAr}</strong>
            </p>
            <p className="mt-1">{formatCommerceText(checkoutFeedback.instructionsAr, numeralMode)}</p>
          </div>
        )}
      </section>

      {/* 4. Accessible ZATCA Tax Invoices Table (`Phase 1 TLV QR` + `Phase 2 UBL Sandbox`) */}
      <section
        aria-labelledby={invoicesCaptionId}
        className="rounded-3xl border border-[#B7CEB8]/80 bg-white p-5 shadow-sm sm:p-6"
      >
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2
              id={invoicesCaptionId}
              className="text-xl font-black text-[#063330]"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              الفواتير الضريبية المتوافقة مع ZATCA
            </h2>
            <p className="mt-1 text-xs text-[#2D4541]">
              دعم مزدوج للمرحلة الأولى (Phase 1 TLV QR) والمرحلة الثانية التجريبية (Phase 2 UBL 2.1 Sandbox) مع تنزيل فوري لفاتورة A4 PDF.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6F9F4] px-3 py-1 text-xs font-extrabold text-[#063330]">
            {formatCommerceCount(overview.invoices.length, "invoice", numeralMode)}
          </span>
        </div>

        {overview.invoices.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center text-xs text-slate-600">
            لا توجد فواتير ضريبية صادرة بعد. عند إتمام أول اشتراك أو اعتماد أمر شراء مدرسي ستظهر الفاتورة هنا جاهزة للتنزيل بصيغة A4 PDF.
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={invoicesCaptionId}
            className="overflow-x-auto rounded-2xl border border-slate-200"
          >
            <table
              data-testid="zatca-invoices-table"
              className="w-full min-w-[680px] border-collapse text-right text-xs"
            >
              <caption className="sr-only">جدول الفواتير الضريبية الصادرة المتوافقة مع ZATCA</caption>
              <thead className="bg-[#063330] text-white">
                <tr>
                  <th scope="col" className="px-4 py-3 font-extrabold">رقم الفاتورة</th>
                  <th scope="col" className="px-4 py-3 font-extrabold">الباقة والوسيلة</th>
                  <th scope="col" className="px-4 py-3 font-extrabold">التاريخ</th>
                  <th scope="col" className="px-4 py-3 font-extrabold">التوافق الضريبي ZATCA</th>
                  <th scope="col" className="px-4 py-3 font-extrabold">الإجمالي (شامل VAT)</th>
                  <th scope="col" className="px-4 py-3 font-extrabold">تنزيل A4 PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {overview.invoices.map((inv) => {
                  const isExporting = exportingInvoiceId === inv.id;
                  return (
                    <tr key={inv.id} data-testid={`zatca-invoice-row-${inv.id}`} className="hover:bg-[#F6F9F4]/60">
                      <th scope="row" className="whitespace-nowrap px-4 py-3 font-mono font-bold text-[#063330]" dir="ltr">
                        {inv.invoiceNumber}
                      </th>
                      <td className="px-4 py-3">
                        <p className="font-bold text-slate-900">{inv.planNameAr}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {formatCommerceText(getPaymentProviderLabelAr(inv.provider), numeralMode)}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">
                        {formatCommerceText(inv.issuedAtIso.slice(0, 10), numeralMode)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {inv.hasPhase1TlvQr && (
                            <span
                              data-testid={`zatca-badge-phase1-${inv.id}`}
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-900"
                            >
                              <QrCode className="h-3 w-3" aria-hidden="true" />
                              Phase 1 TLV QR
                            </span>
                          )}
                          {(inv.hasPhase2UblXml || inv.zatcaMode === "phase2_ubl_sandbox") && (
                            <span
                              data-testid={`zatca-badge-phase2-${inv.id}`}
                              className="inline-flex items-center gap-1 rounded-full border border-[#C8A24B]/70 bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-extrabold text-[#3F2E05]"
                            >
                              Phase 2 UBL Sandbox
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <p className="font-black text-[#063330]">
                          {formatSarAmount(inv.totalSar, numeralMode)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          صافي {formatSarAmount(inv.netSar, numeralMode)} · ضريبة {formatSarAmount(inv.vatSar, numeralMode)}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <button
                          type="button"
                          data-testid={`export-invoice-pdf-${inv.id}`}
                          disabled={isExporting}
                          onClick={() => void onExportInvoicePdf(inv.id)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#094736] disabled:opacity-50"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          {isExporting ? "جارٍ التصدير..." : "فاتورة PDF"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

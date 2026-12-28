/**
 * SERS v8.1-S10b — Billing Portal, Dual-Mode ZATCA Invoices, 21-Day Grace Period
 * & Permanent Read-Only Faris Evidence Archive (`/billing`)
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Building2, CreditCard, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { getPricingPlan, type CheckoutConsentKey, type PricingPlanId } from "@shared/pricing-plans-2026";
import { BILLING_GRACE_DAYS } from "@shared/launch-commerce-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { BillingPortalView } from "@/components/launch-commerce/BillingPortalView";
import {
  extractCommerceErrorMessage,
  triggerCommerceDownload,
} from "@/components/launch-commerce/launch-commerce-formatters";
import type {
  BillingPaymentProvider,
  BillingSubscriptionOverviewView,
  CheckoutIntentFeedbackView,
  FarisArchiveItemView,
  FarisPermanentArchiveView,
} from "@/components/launch-commerce/launch-commerce-ui-types";

export default function BillingPortalPage() {
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [exportingInvoiceId, setExportingInvoiceId] = useState<number | null>(null);
  const [checkoutFeedback, setCheckoutFeedback] = useState<CheckoutIntentFeedbackView | null>(null);

  useEffect(() => {
    document.title = "بوابة الفوترة والاشتراكات وفواتير ZATCA وأرشيف فارس الدائم | منصة سيرس SERS";
  }, []);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId;
  const activeScopeLabel = activeOrgId
    ? orgs.find((o) => o.id === activeOrgId)?.name ?? "المدرسة"
    : "الحساب الشخصي";

  const overviewQuery = trpc.billing.getSubscriptionOverview.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { retry: false, refetchOnWindowFocus: false },
  );

  const farisArchiveQuery = trpc.billing.getFarisPermanentArchive.useQuery(
    activeOrgId ? { organizationId: activeOrgId } : undefined,
    { retry: false, refetchOnWindowFocus: false },
  );

  const initiateCheckoutMut = trpc.billing.initiateCheckout.useMutation();
  const exportInvoicePdfMut = trpc.billing.exportInvoicePdf.useMutation();

  const overviewView: BillingSubscriptionOverviewView = useMemo(() => {
    const data = overviewQuery.data;
    if (!data) {
      return {
        planId: "free",
        planNameAr: "سيرس البداية",
        status: "trial",
        expiresAtIso: null,
        graceEndsAtIso: null,
        graceDaysRemaining: 0,
        graceTotalDays: BILLING_GRACE_DAYS,
        farisArchiveReadOnlyAlwaysAccessible: true,
        aiCreditsIncluded: 25,
        aiCreditsUsed: 0,
        providerReadiness: {
          moyasarConfigured: true,
          tamaraConfigured: true,
          bankPoEnabled: true,
          zatcaMode: "phase1_tlv_qr",
        },
        invoices: [],
      };
    }

    const moyasarReady = data.providers.find((p) => p.provider === "moyasar")?.ready ?? true;
    const tamaraReady = data.providers.find((p) => p.provider === "tamara")?.ready ?? true;
    const bankPoReady = data.providers.find((p) => p.provider === "bank_po")?.ready ?? true;

    return {
      planId: data.activePlan.id,
      planNameAr: data.activePlan.nameAr,
      status: data.lifecycle.effectiveStatus,
      expiresAtIso: data.subscription?.currentPeriodEndAtIso ?? null,
      graceEndsAtIso: data.lifecycle.graceEndsAtIso,
      graceDaysRemaining: data.lifecycle.graceDaysRemaining,
      graceTotalDays: data.graceDaysPolicy,
      farisArchiveReadOnlyAlwaysAccessible: data.farisArchiveReadOnlyAlwaysAccessible,
      aiCreditsIncluded: data.activePlan.aiCreditsPerYear,
      aiCreditsUsed: 0,
      providerReadiness: {
        moyasarConfigured: moyasarReady,
        tamaraConfigured: tamaraReady,
        bankPoEnabled: bankPoReady,
        zatcaMode: data.zatcaConfig.defaultMode,
      },
      invoices: data.invoices.map((inv) => ({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        issuedAtIso: inv.issuedAtIso,
        planId: inv.planId,
        planNameAr: inv.planNameAr,
        provider: inv.provider,
        zatcaMode: inv.zatcaMode,
        netSar: inv.netSar,
        vatSar: inv.vatSar,
        totalSar: inv.totalSar,
        status: "paid",
        icv: inv.icv,
        hasPhase1TlvQr: Boolean(inv.tlvQrBase64),
        hasPhase2UblXml: inv.zatcaMode === "phase2_ubl_sandbox" || Boolean(inv.invoiceXmlHash),
      })),
    };
  }, [overviewQuery.data]);

  const farisArchiveView: FarisPermanentArchiveView = useMemo(() => {
    const data = farisArchiveQuery.data;
    if (!data) {
      return {
        alwaysAccessible: true,
        readOnlyMode: false,
        noticeAr:
          "أرشيف شواهد فارس الدائم متاح دائمًا للقراءة والتنزيل بلا إغلاق حتى بعد انتهاء الاشتراك أو إلغائه.",
        totalItemsCount: 0,
        items: [],
      };
    }

    const items: FarisArchiveItemView[] = [
      ...data.evidenceItems.map((e) => ({
        id: `ev-${e.id}`,
        titleAr: e.titleAr,
        standardCode: e.sourceModuleCode || "FARIS",
        issuedAtIso: e.createdAtIso,
        verifyCode12: `EV-${String(e.id).padStart(6, "0")}`,
        outputKind: "شاهد أداء موثّق",
      })),
      ...data.workItems.map((w) => ({
        id: `wk-${w.id}`,
        titleAr: w.title,
        standardCode: w.type || "WORK",
        issuedAtIso: w.updatedAtIso,
        verifyCode12: `WK-${String(w.id).padStart(6, "0")}`,
        outputKind: `عمل موثّق (إصدار ${w.currentVersionNumber})`,
      })),
      ...data.portfolios.map((p) => ({
        id: `pf-${p.id}`,
        titleAr: p.jobTitle || "ملف الإنجاز المهني",
        standardCode: "PORTFOLIO",
        issuedAtIso: p.updatedAtIso,
        verifyCode12: `PF-${String(p.id).padStart(6, "0")}`,
        outputKind: "ملف إنجاز دائم",
      })),
    ].slice(0, 12);

    return {
      alwaysAccessible: data.alwaysAccessible,
      readOnlyMode: data.readOnlyMode,
      noticeAr: data.guaranteeNoticeAr,
      totalItemsCount: data.summary.totalArchivedArtifacts,
      items,
    };
  }, [farisArchiveQuery.data]);

  const handleInitiateCheckout = async (input: {
    planId: PricingPlanId;
    provider: BillingPaymentProvider;
    consents: Record<CheckoutConsentKey, true>;
    buyerNameAr?: string;
    buyerVatNumber?: string;
    poDocumentRef?: string;
  }) => {
    const plan = getPricingPlan(input.planId);
    const resolvedOrgId =
      plan.audience === "school"
        ? activeOrgId ?? orgs[0]?.id
        : activeOrgId;

    if (plan.audience === "school" && !resolvedOrgId) {
      toast.error("يُرجى اختيار المدرسة أولًا أو إنشاء مساحة مدرسة في صفحة الحساب قبل طلب باقة مدرسية.");
      return;
    }

    try {
      const res = await initiateCheckoutMut.mutateAsync({
        planId: input.planId,
        provider: input.provider,
        billingPeriod: "annual",
        organizationId: resolvedOrgId,
        buyerNameAr: input.buyerNameAr,
        buyerVatNumber: input.buyerVatNumber,
        poDocumentRef: input.poDocumentRef,
        consents: input.consents,
      });

      const instructionsAr =
        res.bankPoInstructions?.instructionsAr ??
        (res.tamaraInstallments
          ? `تم إنشاء خطة تمارا على 4 دفعات × ${res.tamaraInstallments.perInstallmentSar} ر.س (الوضع: ${res.tamaraInstallments.mode}).`
          : `تم تجهيز طلب الدفع عبر ميسّر (مدى / Visa / Apple Pay) برقم مرجعي ${res.providerCheckoutRef}.`);

      setCheckoutFeedback({
        provider: res.provider,
        referenceCode: res.providerCheckoutRef,
        planNameAr: res.planNameAr,
        totalSar: res.totalSar,
        installmentOf4Sar: res.tamaraInstallments?.perInstallmentSar ?? null,
        statusLabelAr:
          res.provider === "bank_po" ? "بانتظار اعتماد أمر الشراء" : "جاهز لإتمام الدفع",
        instructionsAr,
      });
      toast.success(`تم إنشاء طلب الاشتراك بنجاح — المرجع: ${res.providerCheckoutRef}`);
      await overviewQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    }
  };

  const handleExportInvoicePdf = async (invoiceId: number) => {
    setExportingInvoiceId(invoiceId);
    try {
      const res = await exportInvoicePdfMut.mutateAsync({ invoiceId });
      triggerCommerceDownload(res.base64, res.filename, res.mimeType, true);
      toast.success(`تم توليد وتنزيل الفاتورة الضريبية ${res.invoiceNumber} (A4 PDF) بنجاح.`);
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    } finally {
      setExportingInvoiceId(null);
    }
  };

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="billing-portal-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#063330] via-[#0B4F4A] to-[#0D5C46] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                  الفوترة والاشتراكات · Moyasar · Tamara · PO
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  ZATCA Phase 1 + 2 · مهلة 21 يومًا · أرشيف فارس الدائم
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                بوابة الفوترة والفواتير الضريبية — {activeScopeLabel}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                أدر اشتراكك، واستعرض أرشيف شواهد فارس المتاح دائمًا للقراءة بلا إغلاق، وقم بالترقية عبر ميسّر أو تمارا أو أمر الشراء المدرسي مع تنزيل فوري لفواتير ZATCA A4 PDF.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              {orgs.length > 0 && (
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                  <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  <select
                    aria-label="نطاق الفوترة"
                    value={activeOrgId ?? ""}
                    onChange={(e) => setSelectedOrgId(Number(e.target.value) || undefined)}
                    className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                  >
                    <option value="">حسابي الشخصي</option>
                    {orgs.map((org) => (
                      <option key={org.id} value={org.id}>
                        مدرسة: {org.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        </header>

        <BillingPortalView
          overview={overviewView}
          farisArchive={farisArchiveView}
          numeralMode={numeralMode}
          isInitiatingCheckout={initiateCheckoutMut.isPending}
          exportingInvoiceId={exportingInvoiceId}
          checkoutFeedback={checkoutFeedback}
          onInitiateCheckout={handleInitiateCheckout}
          onExportInvoicePdf={handleExportInvoicePdf}
        />
      </div>
    </main>
  );
}

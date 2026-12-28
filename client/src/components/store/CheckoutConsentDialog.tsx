import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { CheckCircle2, Loader2, Lock, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CHECKOUT_CONSENTS,
  splitVatInclusive,
  type PricingPlan2026,
} from "@shared/pricing-plans-2026";
import { useAuth } from "@/_core/hooks/useAuth";
import { getStandaloneLoginUrl } from "@/const";
import { trpc } from "@/lib/trpc";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  canSubmitCheckout,
  emptyCheckoutConsents,
  toggleCheckoutConsent,
  type CheckoutConsentFlags,
} from "./checkout-consent-state";
import { formatPricingText, formatSar } from "./pricing-format";

interface CheckoutConsentDialogProps {
  plan: PricingPlan2026 | null;
  numeralMode: NumeralMode;
  onClose: () => void;
  /** مسار العودة بعد تسجيل الدخول. */
  returnPath: string;
}

export function CheckoutConsentDialog({ plan, numeralMode, onClose, returnPath }: CheckoutConsentDialogProps) {
  const [, navigate] = useLocation();
  const { isAuthenticated } = useAuth();
  const [consents, setConsents] = useState<CheckoutConsentFlags>(emptyCheckoutConsents);
  const confirmMutation = trpc.commercePlans.confirmCheckout.useMutation();

  useEffect(() => {
    setConsents(emptyCheckoutConsents());
    confirmMutation.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id]);

  if (!plan) return null;

  const vat = splitVatInclusive(plan.priceSar);
  const result = confirmMutation.data;
  const canSubmit = canSubmitCheckout(consents, confirmMutation.isPending);

  const submit = () => {
    if (!canSubmit) return;
    confirmMutation.mutate(
      { planId: plan.id, consents },
      {
        onSuccess: data => {
          if (data.nextHref) navigate(data.nextHref);
        },
      },
    );
  };

  return (
    <Dialog open={Boolean(plan)} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" className="max-w-lg text-right">
        <DialogHeader className="text-right">
          <DialogTitle className="text-[#063330]" style={{ fontFamily: "'Tajawal', sans-serif" }}>
            الاشتراك في باقة «{formatPricingText(plan.nameAr, numeralMode)}»
          </DialogTitle>
          <DialogDescription>
            راجع تفاصيل السعر ووافق على الشروط الثلاثة الإلزامية قبل المتابعة.
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-3 gap-2 rounded-2xl border border-[#B7CEB8] bg-[#F6F9F4] p-3 text-center text-xs">
          <div>
            <dt className="text-[#2D4541]">قبل الضريبة</dt>
            <dd className="font-bold text-[#0C1F1D]">{formatSar(vat.netSar, numeralMode)}</dd>
          </div>
          <div>
            <dt className="text-[#2D4541]">ضريبة القيمة المضافة</dt>
            <dd className="font-bold text-[#0C1F1D]">{formatSar(vat.vatSar, numeralMode)}</dd>
          </div>
          <div>
            <dt className="text-[#2D4541]">الإجمالي</dt>
            <dd className="font-black text-[#063330]">{formatSar(vat.totalSar, numeralMode)}</dd>
          </div>
        </dl>

        {result ? (
          <div role="status" className="rounded-2xl border border-[#0B4F4A]/30 bg-[#0B4F4A]/5 p-4 text-sm leading-7 text-[#0C1F1D]">
            <p className="flex items-center gap-2 font-bold text-[#0B4F4A]">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> تم تسجيل موافقتك
            </p>
            <p className="mt-1">{result.messageAr}</p>
          </div>
        ) : !isAuthenticated ? (
          <div className="rounded-2xl border border-[#D4AF37]/50 bg-[#FFFBEB] p-4 text-sm leading-7 text-[#3F2E05]">
            <p className="flex items-center gap-2 font-bold">
              <Lock className="h-4 w-4" aria-hidden="true" /> سجّل الدخول لإتمام الاشتراك
            </p>
            <p className="mt-1 text-xs">تُحفظ موافقتك مؤرخة باسم حسابك وفق نظام التجارة الإلكترونية.</p>
          </div>
        ) : (
          <fieldset className="space-y-3">
            <legend className="mb-1 text-xs font-bold text-[#2D4541]">الموافقات الإلزامية</legend>
            {CHECKOUT_CONSENTS.map(consent => {
              const id = `checkout-consent-${consent.key}`;
              return (
                <div key={consent.key} className="flex items-start gap-2.5 rounded-xl border border-[#B7CEB8]/70 bg-white p-3">
                  <Checkbox
                    id={id}
                    checked={consents[consent.key]}
                    onCheckedChange={checked => setConsents(prev => toggleCheckoutConsent(prev, consent.key, checked === true))}
                    aria-required="true"
                    className="mt-1 data-[state=checked]:border-[#0B4F4A] data-[state=checked]:bg-[#0B4F4A]"
                  />
                  <label htmlFor={id} className="text-xs leading-6 text-[#0C1F1D]">
                    {formatPricingText(consent.labelAr, numeralMode)}{" "}
                    <a
                      href={consent.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-[#735208] underline underline-offset-2 hover:text-[#063330]"
                    >
                      قراءة {consent.linkLabelAr}
                    </a>
                  </label>
                </div>
              );
            })}
          </fieldset>
        )}

        {confirmMutation.error && (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-800">
            {confirmMutation.error.message}
          </p>
        )}

        <DialogFooter className="gap-2 sm:justify-start">
          {result ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#063330] px-4 text-sm font-bold text-white hover:bg-[#0B4F4A]"
            >
              تم
            </button>
          ) : !isAuthenticated ? (
            <button
              type="button"
              onClick={() => navigate(getStandaloneLoginUrl(returnPath))}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#063330] px-4 text-sm font-bold text-white hover:bg-[#0B4F4A]"
            >
              تسجيل الدخول والمتابعة
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              aria-disabled={!canSubmit}
              data-testid="checkout-submit"
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-l from-[#B8912A] to-[#D4AF37] px-4 text-sm font-bold text-[#1A1404] hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {confirmMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              )}
              تأكيد الموافقة والمتابعة
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#B7CEB8] px-4 text-sm font-bold text-[#2D4541] hover:bg-[#F6F9F4]"
          >
            إغلاق
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

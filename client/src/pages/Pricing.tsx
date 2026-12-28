/*
 * صفحة الباقات العامة `/pricing` — SERS v8.0-S5.
 * الأسعار من المصدر الوحيد `shared/pricing-plans-2026.ts`؛ لا أرقام مكتوبة يدوياً هنا.
 */
import { useLocation } from "wouter";
import { Archive, FileText, ShieldCheck, Sparkles } from "lucide-react";
import { PricingPlansSection, SCHOOL_QUOTE_ROUTE } from "@/components/store/PricingPlansSection";

const TRUST_POINTS = [
  {
    Icon: ShieldCheck,
    title: "خصوصية البيانات أولاً",
    body: "تشفير السجلات الحساسة وعزلها، وتصدير بياناتك أو حذفها في أي وقت.",
  },
  {
    Icon: Archive,
    title: "أرشيف دائم بلا احتجاز",
    body: "عند انتهاء الاشتراك تبقى ملفاتك وشواهدك متاحة للتنزيل والطباعة مجاناً.",
  },
  {
    Icon: Sparkles,
    title: "نقاط ذكية شفافة",
    body: "كل عملية ذكاء اصطناعي بعدد نقاط معلن مسبقاً، واسترداد تلقائي للنقاط عند أي خلل تقني.",
  },
] as const;

export default function Pricing() {
  const [, navigate] = useLocation();
  return (
    <div className="min-h-screen bg-[#F6F9F4] pb-24 lg:pb-10" dir="rtl">
      <main className="mx-auto max-w-7xl space-y-6 px-4 pt-16 pb-6 sm:px-6 lg:py-6">
        <PricingPlansSection basePath="/pricing" headingLevel="h1" />

        <section aria-label="لماذا سيرس" className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {TRUST_POINTS.map(({ Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-[#B7CEB8]/70 bg-white p-5 shadow-sm">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-[#063330] text-[#D4AF37]">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-sm font-black text-[#063330]">{title}</h2>
              <p className="mt-1 text-xs leading-6 text-[#2D4541]">{body}</p>
            </div>
          ))}
        </section>

        <section
          aria-label="عرض سعر للمدارس"
          className="flex flex-col gap-4 rounded-3xl border border-[#D4AF37]/50 bg-gradient-to-l from-[#063330] to-[#0B4F4A] p-6 text-white md:flex-row md:items-center md:justify-between"
        >
          <div>
            <h2 className="text-lg font-black" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              مدرسة حكومية أو أهلية؟ احصل على عرض سعر رسمي فوراً
            </h2>
            <p className="mt-1 text-sm text-white/80">
              عرض سعر بصيغة PDF يوضّح الضريبة، صالح 30 يوماً، ويقبل الحوالة البنكية أو أمر الشراء.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => navigate(SCHOOL_QUOTE_ROUTE)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#D4AF37] px-4 text-sm font-bold text-[#1A1404] hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              اطلب عرض السعر
            </button>
            <button
              type="button"
              onClick={() => navigate("/faq")}
              className="inline-flex min-h-11 items-center rounded-xl border border-white/30 px-4 text-sm font-bold text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              الأسئلة الشائعة
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}

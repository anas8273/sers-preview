import { useEffect } from "react";
import { Link } from "wouter";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { LegalSidebarNav } from "./legal/LegalPageLayout";
import { REFUND_POLICY } from "./legal/legal-meta";

export interface FaqEntry {
  id: string;
  question: string;
  answer: string;
}

export interface FaqGroup {
  id: string;
  title: string;
  items: FaqEntry[];
}

export const FAQ_GROUPS: readonly FaqGroup[] = [
  {
    id: "general",
    title: "عن المنصة",
    items: [
      {
        id: "what-is-sers",
        question: "ما منصة سيرس؟",
        answer: "منصة سعودية لإعداد التقارير والنماذج الرسمية والشواهد التعليمية بصيغ قابلة للطباعة والتصدير، تخدم المعلمين ومديري المدارس والوكلاء والموجهين الطلابيين.",
      },
      {
        id: "ministry",
        question: "هل المنصة تابعة لوزارة التعليم؟",
        answer: "لا. سيرس منصة تقنية مستقلة ليست تابعة لوزارة التعليم ولا تمثلها، وتعرض النماذج الرسمية مرجعًا تنظيميًا يساعدك، ويبقى اعتمادها من صلاحية الجهة المختصة.",
      },
      {
        id: "try",
        question: "هل يمكنني تجربة المنصة قبل الاشتراك؟",
        answer: "نعم، تتوفر نسخة تجريبية حية دون تسجيل ببيانات مدرسة افتراضية، إضافة إلى باقة مجانية دائمة بعد إنشاء الحساب.",
      },
    ],
  },
  {
    id: "billing",
    title: "الأسعار والاشتراكات",
    items: [
      {
        id: "vat",
        question: "هل الأسعار شاملة ضريبة القيمة المضافة؟",
        answer: "نعم، جميع الأسعار المعلنة بالريال السعودي وشاملة ضريبة القيمة المضافة بنسبة 15%، دون أي رسوم إضافية على وسيلة الدفع.",
      },
      {
        id: "refund",
        question: "هل يمكنني إلغاء الاشتراك واسترداد المبلغ؟",
        answer: `نعم، خلال ${REFUND_POLICY.generalWithdrawalDays} أيام من الشراء دون إبداء أسباب (و${REFUND_POLICY.extendedWithdrawalDays} يومًا حيث ينطبق)، ويُعاد المبلغ خلال ${REFUND_POLICY.refundProcessingDays} يومًا لوسيلة الدفع الأصلية، ما لم تتجاوز ${REFUND_POLICY.aiUsageThresholdPercent}% من نقاط الذكاء الاصطناعي أو تصدّر ${REFUND_POLICY.paidExportsThreshold} مستندات مدفوعة بعد موافقتك الصريحة على ذلك عند الدفع.`,
      },
      {
        id: "school-quote",
        question: "كيف تحصل المدرسة على عرض سعر رسمي؟",
        answer: "يمكن لمدير المدرسة إصدار عرض سعر فوري بصيغة PDF من صفحة الباقات بعد إدخال بيانات المدرسة وعدد المنسوبين، ويتضمن تفصيل ضريبة القيمة المضافة ومدة صلاحية العرض.",
      },
    ],
  },
  {
    id: "privacy",
    title: "الخصوصية وحماية البيانات",
    items: [
      {
        id: "student-data",
        question: "كيف تُحمى بيانات الطلاب؟",
        answer: "تُعامل المدرسة بوصفها جهة التحكم والمنصة جهة معالجة وفق اتفاقية معالجة البيانات، مع عزل بيانات كل مدرسة وتشفير البيانات الحساسة والإشعار بأي تسرب خلال 72 ساعة.",
      },
      {
        id: "ai-training",
        question: "هل تُستخدم بياناتي في تدريب الذكاء الاصطناعي؟",
        answer: "لا. نستخدم خدمات ذكاء اصطناعي مدفوعة بعقود تمنع التدريب على بيانات المستخدمين، مع تنقيح البيانات الشخصية المباشرة قبل الإرسال قدر الإمكان.",
      },
      {
        id: "export-delete",
        question: "هل يمكنني تصدير بياناتي أو حذف حسابي؟",
        answer: "نعم، من صفحة خصوصية الحساب يمكنك تصدير نسخة من بياناتك أو طلب حذف الحساب مع مهلة 30 يومًا للتراجع.",
      },
    ],
  },
  {
    id: "support",
    title: "الدعم الفني",
    items: [
      {
        id: "contact",
        question: "كيف أتواصل مع الدعم الفني؟",
        answer: "من صفحة «تواصل معنا» بعد تسجيل الدخول، وستحصل على رقم تذكرة تتابع حالتها من صفحة الحالة والدعم.",
      },
      {
        id: "print",
        question: "هل المخرجات مناسبة للطباعة الرسمية؟",
        answer: "نعم، تُصدَّر المستندات بمقاس A4 باتجاه عربي من اليمين إلى اليسار، بصيغ PDF و Word و Excel و PowerPoint.",
      },
    ],
  },
];

export default function FaqPage() {
  useEffect(() => {
    document.title = "الأسئلة الشائعة | سيرس";
  }, []);

  return (
    <main dir="rtl" lang="ar" data-legal-page="/faq" className="min-h-screen bg-[#F8FAFC] px-4 pt-16 pb-24 text-slate-800 lg:py-8" style={{ fontFamily: "'Tajawal', sans-serif" }}>
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[240px_1fr]">
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <LegalSidebarNav current="/faq" />
        </aside>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm md:p-10">
          <h1 className="text-2xl font-extrabold text-slate-900 md:text-3xl">الأسئلة الشائعة</h1>
          <p className="mt-3 leading-8 text-slate-600">
            إجابات مختصرة عن أكثر الأسئلة تكرارًا. لم تجد إجابتك؟ <Link href="/contact" className="text-[#0D5C46] underline">تواصل معنا</Link>.
          </p>
          <div className="mt-8 space-y-8">
            {FAQ_GROUPS.map(group => (
              <section key={group.id} aria-labelledby={`faq-${group.id}`}>
                <h2 id={`faq-${group.id}`} className="mb-2 text-lg font-bold text-[#0D5C46]">{group.title}</h2>
                <Accordion type="multiple" className="rounded-xl border border-slate-200 px-4">
                  {group.items.map(item => (
                    <AccordionItem key={item.id} value={item.id} id={`faq-item-${item.id}`}>
                      <AccordionTrigger className="text-right text-base font-semibold text-slate-900">{item.question}</AccordionTrigger>
                      <AccordionContent className="leading-8 text-slate-700">{item.answer}</AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              </section>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}

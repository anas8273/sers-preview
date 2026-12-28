import { useEffect, useId, useState, type FormEvent } from "react";
import { Link } from "wouter";
import { CheckCircle2, LifeBuoy, LogIn, Mail, Send } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { buildPrivateGateAuthLinks } from "@/components/PrivateWorkspace";
import { LegalSidebarNav, OwnerField } from "./legal/LegalPageLayout";

/**
 * Contact topics mapped 1:1 onto the existing `supportTickets.create`
 * categories (server/v8-ops-router.ts). No fake submit: every message becomes
 * a real ticket with a ticket number the user can follow on /status.
 */
export const CONTACT_TOPICS = [
  { value: "general", labelAr: "استفسار عام أو اشتراك مدرسة" },
  { value: "technical", labelAr: "دعم فني" },
  { value: "billing", labelAr: "الفوترة والاشتراك" },
  { value: "account", labelAr: "الحساب وحماية البيانات" },
  { value: "exports", labelAr: "التصدير والطباعة" },
] as const;

export type ContactTopic = (typeof CONTACT_TOPICS)[number]["value"];

export interface ContactFormErrors {
  subject?: string;
  message?: string;
}

export function validateContactForm(input: { subject: string; message: string }): ContactFormErrors {
  const errors: ContactFormErrors = {};
  const subject = input.subject.trim();
  const message = input.message.trim();
  if (subject.length < 4) errors.subject = "يرجى كتابة عنوان واضح (4 أحرف على الأقل).";
  else if (subject.length > 255) errors.subject = "العنوان طويل جدًا (255 حرفًا كحد أقصى).";
  if (message.length < 10) errors.message = "يرجى توضيح تفاصيل رسالتك (10 أحرف على الأقل).";
  else if (message.length > 4000) errors.message = "الرسالة طويلة جدًا (4000 حرف كحد أقصى).";
  return errors;
}

export default function ContactPage() {
  const { isAuthenticated, loading } = useAuth();
  const ids = { subject: useId(), message: useId(), topic: useId(), subjectErr: useId(), messageErr: useId() };
  const [topic, setTopic] = useState<ContactTopic>("general");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<ContactFormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [ticketNumber, setTicketNumber] = useState<string | null>(null);
  const authLinks = buildPrivateGateAuthLinks("/contact");

  useEffect(() => {
    document.title = "تواصل معنا | سيرس";
  }, []);

  const createTicket = trpc.supportTickets.create.useMutation({
    onSuccess: created => {
      setTicketNumber(created.ticketNumber);
      setSubject("");
      setMessage("");
      setServerError(null);
    },
    onError: err => setServerError(err.message || "تعذّر إرسال رسالتك، يرجى المحاولة مرة أخرى."),
  });

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateContactForm({ subject, message });
    setErrors(nextErrors);
    setTicketNumber(null);
    if (nextErrors.subject || nextErrors.message) return;
    createTicket.mutate({ subjectAr: subject.trim(), descriptionAr: message.trim(), category: topic, priority: "normal" });
  };

  const fieldClass =
    "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0D5C46] aria-[invalid=true]:border-red-600";

  return (
    <main dir="rtl" lang="ar" data-legal-page="/contact" className="min-h-screen bg-[#F8FAFC] px-4 pt-16 pb-24 text-slate-800 lg:py-8" style={{ fontFamily: "'Tajawal', sans-serif" }}>
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[240px_1fr]">
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <LegalSidebarNav current="/contact" />
        </aside>
        <div className="space-y-6">
          <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm md:p-8">
            <h1 className="text-2xl font-extrabold text-slate-900 md:text-3xl">تواصل معنا</h1>
            <p className="mt-3 leading-8 text-slate-600">
              تصل رسالتك إلى فريق الدعم مباشرة بوصفها تذكرة دعم برقم مرجعي، ويمكنك متابعة حالتها من صفحة <Link href="/status" className="text-[#0D5C46] underline">الحالة والدعم</Link>.
            </p>
            <ul className="mt-4 space-y-1 text-sm text-slate-600">
              <li className="flex items-center gap-2"><Mail className="h-4 w-4" aria-hidden="true" /> البريد الإلكتروني: <OwnerField field="supportEmail" /></li>
              <li>العنوان الوطني: <OwnerField field="nationalAddress" /></li>
            </ul>
          </header>

          <section aria-labelledby="contact-form-title" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm md:p-8">
            <h2 id="contact-form-title" className="mb-4 flex items-center gap-2 text-xl font-bold text-slate-900">
              <LifeBuoy className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              نموذج التواصل
            </h2>

            {loading ? (
              <p role="status" className="text-slate-600">جاري التحقق من الحساب...</p>
            ) : !isAuthenticated ? (
              <div data-contact-auth-required="true" className="rounded-xl bg-emerald-50 p-5">
                <p className="leading-8 text-slate-700">
                  لحماية بياناتك ومنع الرسائل المزعجة، يتطلب إرسال الرسالة تسجيل الدخول حتى نرد عليك عبر حسابك. ويمكنك أيضًا مراسلتنا مباشرة على البريد الموضح أعلاه.
                </p>
                <div className="mt-4 flex flex-wrap gap-3">
                  <a href={authLinks.loginHref} className="inline-flex items-center gap-2 rounded-lg bg-[#0D5C46] px-4 py-2 font-bold text-white hover:bg-[#0a4a38] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D5C46]">
                    <LogIn className="h-4 w-4" aria-hidden="true" />
                    تسجيل الدخول للمتابعة
                  </a>
                  <a href={authLinks.registerHref} className="inline-flex items-center rounded-lg border border-[#0D5C46] px-4 py-2 font-bold text-[#0D5C46] hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0D5C46]">
                    إنشاء حساب مجاني
                  </a>
                </div>
              </div>
            ) : (
              <form noValidate onSubmit={onSubmit} className="space-y-4" aria-describedby={serverError ? "contact-server-error" : undefined}>
                <div>
                  <label htmlFor={ids.topic} className="mb-1 block font-semibold">نوع الطلب</label>
                  <select id={ids.topic} value={topic} onChange={e => setTopic(e.target.value as ContactTopic)} className={fieldClass}>
                    {CONTACT_TOPICS.map(t => (
                      <option key={t.value} value={t.value}>{t.labelAr}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={ids.subject} className="mb-1 block font-semibold">عنوان الرسالة</label>
                  <input
                    id={ids.subject}
                    value={subject}
                    onChange={e => setSubject(e.target.value)}
                    maxLength={255}
                    required
                    aria-required="true"
                    aria-invalid={errors.subject ? true : undefined}
                    aria-describedby={errors.subject ? ids.subjectErr : undefined}
                    className={fieldClass}
                  />
                  {errors.subject && <p id={ids.subjectErr} className="mt-1 text-sm text-red-700">{errors.subject}</p>}
                </div>
                <div>
                  <label htmlFor={ids.message} className="mb-1 block font-semibold">تفاصيل الرسالة</label>
                  <textarea
                    id={ids.message}
                    value={message}
                    onChange={e => setMessage(e.target.value)}
                    rows={6}
                    maxLength={4000}
                    required
                    aria-required="true"
                    aria-invalid={errors.message ? true : undefined}
                    aria-describedby={errors.message ? ids.messageErr : undefined}
                    className={fieldClass}
                  />
                  {errors.message && <p id={ids.messageErr} className="mt-1 text-sm text-red-700">{errors.message}</p>}
                </div>
                {serverError && <p id="contact-server-error" role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{serverError}</p>}
                <div aria-live="polite">
                  {ticketNumber && (
                    <p role="status" data-contact-ticket={ticketNumber} className="flex items-center gap-2 rounded-lg bg-emerald-50 p-3 font-semibold text-emerald-900">
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      تم استلام رسالتك برقم التذكرة {ticketNumber}، وسيرد فريق الدعم عليك في أقرب وقت.
                    </p>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={createTicket.isPending}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0D5C46] px-5 py-2.5 font-bold text-white hover:bg-[#0a4a38] disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D5C46]"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {createTicket.isPending ? "جاري الإرسال..." : "إرسال الرسالة"}
                </button>
              </form>
            )}
          </section>

          <p className="text-sm text-slate-600">
            للأسئلة المتكررة راجع <Link href="/faq" className="text-[#0D5C46] underline">الأسئلة الشائعة</Link>.
          </p>
        </div>
      </div>
    </main>
  );
}

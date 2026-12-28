import type { ReactNode } from "react";
import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { Printer, Scale } from "lucide-react";
import {
  LEGAL_LAST_UPDATED_AR,
  LEGAL_LAST_UPDATED_ISO,
  LEGAL_NAV,
  LEGAL_POLICY_VERSION,
  ownerValue,
  type OwnerPlaceholderKey,
} from "./legal-meta";

/** Inline owner field: renders the real value or a clearly marked placeholder. */
export function OwnerField({ field }: { field: OwnerPlaceholderKey }) {
  const { text, isPlaceholder } = ownerValue(field);
  if (!isPlaceholder) return <span>{text}</span>;
  return (
    <mark
      data-owner-placeholder={field}
      className="rounded bg-amber-100 px-1 font-semibold text-amber-900 print:bg-transparent print:underline"
    >
      {text}
    </mark>
  );
}

export interface LegalSection {
  id: string;
  title: string;
  body: ReactNode;
}

export interface LegalPageLayoutProps {
  title: string;
  summary: string;
  sections: LegalSection[];
  children?: ReactNode;
}

export function LegalSidebarNav({ current }: { current: string }) {
  return (
    <nav aria-label="الصفحات القانونية" className="no-print print:hidden">
      <ul className="flex flex-wrap gap-2 lg:flex-col">
        {LEGAL_NAV.map(item => {
          const active = item.path === current;
          return (
            <li key={item.path}>
              <Link
                href={item.path}
                aria-current={active ? "page" : undefined}
                className={`block rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D5C46] ${
                  active ? "bg-[#0D5C46] text-white" : "bg-white text-slate-700 hover:bg-emerald-50"
                }`}
              >
                {item.titleAr}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default function LegalPageLayout({ title, summary, sections, children }: LegalPageLayoutProps) {
  const [location] = useLocation();
  useEffect(() => {
    if (typeof document !== "undefined") document.title = `${title} | سيرس`;
  }, [title]);

  return (
    <main
      dir="rtl"
      lang="ar"
      data-legal-page={location}
      className="min-h-screen bg-[#F8FAFC] px-4 pt-16 pb-24 text-slate-800 lg:py-8 print:bg-white print:p-0"
      style={{ fontFamily: "'Tajawal', sans-serif" }}
    >
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[240px_1fr]">
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <LegalSidebarNav current={location} />
        </aside>
        <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm print:border-0 print:p-0 print:shadow-none md:p-10">
          <header className="mb-8 border-b border-slate-200 pb-6">
            <div className="mb-3 flex items-center gap-2 text-[#0D5C46]">
              <Scale className="h-5 w-5" aria-hidden="true" />
              <span className="text-sm font-bold">المركز القانوني لمنصة سيرس</span>
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 md:text-3xl">{title}</h1>
            <p className="mt-3 leading-8 text-slate-600">{summary}</p>
            <div className="mt-4 flex flex-wrap items-center gap-4 text-sm text-slate-600">
              <p>
                آخر تحديث: <time dateTime={LEGAL_LAST_UPDATED_ISO}>{LEGAL_LAST_UPDATED_AR}</time>
              </p>
              <p>الإصدار: {LEGAL_POLICY_VERSION}</p>
              <button
                type="button"
                onClick={() => window.print()}
                className="no-print inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0D5C46] print:hidden"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                طباعة الصفحة
              </button>
            </div>
          </header>

          <nav aria-label="محتويات الصفحة" className="mb-8 rounded-xl bg-slate-50 p-4 print:hidden">
            <h2 className="mb-2 text-sm font-bold text-slate-700">المحتويات</h2>
            <ol className="list-decimal space-y-1 pr-5 text-sm">
              {sections.map(section => (
                <li key={section.id}>
                  <a href={`#${section.id}`} className="text-[#0D5C46] underline-offset-4 hover:underline">
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="space-y-8 leading-8">
            {sections.map((section, index) => (
              <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="break-inside-avoid-page scroll-mt-6">
                <h2 id={`${section.id}-title`} className="mb-3 text-xl font-bold text-slate-900">
                  {index + 1}. {section.title}
                </h2>
                <div className="space-y-3 text-[15px] text-slate-700 [&_li]:mb-1 [&_ul]:list-disc [&_ul]:pr-6">{section.body}</div>
              </section>
            ))}
          </div>
          {children}
        </article>
      </div>
    </main>
  );
}

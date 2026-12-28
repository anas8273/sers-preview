import { Link } from "wouter";
import { openCookieSettings } from "./CookieConsentBanner";
import { LEGAL_NAV } from "@/pages/legal/legal-meta";
import { OwnerField } from "@/pages/legal/LegalPageLayout";

/**
 * Legal footer + cookie banner are hidden on immersive/public-artifact routes
 * (shared outputs, QR verification, student exams, shared read-only views).
 */
export function shouldShowLegalChrome(pathname: string): boolean {
  const path = (pathname.split(/[?#]/)[0] || "/").replace(/\/+$/, "") || "/";
  if (path === "/verify" || path.startsWith("/verify/")) return false;
  return !/^\/(output|share|shared-exam|exam|online-exam|shared-template)(\/|$)/.test(path);
}

export const FOOTER_DISCOVERY_LINKS = [
  { path: "/demo", titleAr: "جرّب المنصة بلا تسجيل" },
  { path: "/pricing", titleAr: "الباقات والأسعار" },
  { path: "/school-quote", titleAr: "عرض سعر فوري للمدارس" },
] as const;

/**
 * Saudi trust footer with legal links (S5). Owner placeholders stay visibly
 * marked until the CR / VAT / address are provided.
 */
export default function LegalFooterLinks() {
  const year = new Date().getFullYear();
  return (
    <footer
      dir="rtl"
      lang="ar"
      data-legal-footer="true"
      className="no-print mt-10 border-t border-slate-200 bg-white px-4 py-6 text-sm text-slate-600 print:hidden"
      style={{ fontFamily: "'Tajawal', sans-serif" }}
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <nav aria-label="روابط المنصة والباقات">
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {FOOTER_DISCOVERY_LINKS.map(item => (
              <li key={item.path}>
                <Link
                  href={item.path}
                  className="font-bold text-[#0D5C46] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0D5C46]"
                >
                  {item.titleAr}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="روابط قانونية">
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {LEGAL_NAV.map(item => (
              <li key={item.path}>
                <Link href={item.path} className="font-semibold text-slate-700 underline-offset-4 hover:text-[#0D5C46] hover:underline">
                  {item.titleAr}
                </Link>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={openCookieSettings}
                className="font-semibold text-slate-700 underline-offset-4 hover:text-[#0D5C46] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0D5C46]"
              >
                إعدادات ملفات تعريف الارتباط
              </button>
            </li>
          </ul>
        </nav>
        <p className="leading-7">
          © {year} <OwnerField field="legalEntityName" /> — سجل تجاري: <OwnerField field="commercialRegistration" /> — الرقم الضريبي: <OwnerField field="vatNumber" />
        </p>
        <p className="text-xs text-slate-500">سيرس منصة تقنية مستقلة وليست تابعة لوزارة التعليم. الأسعار شاملة ضريبة القيمة المضافة.</p>
      </div>
    </footer>
  );
}

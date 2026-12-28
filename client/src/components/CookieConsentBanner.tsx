import { useCallback, useEffect, useId, useState } from "react";
import { useLocation } from "wouter";
import { Cookie } from "lucide-react";

/**
 * SERS v8.0-S5 — PDPL-friendly cookie consent.
 *
 * - Essential cookies (session/security) are always on and need no consent.
 * - Analytics is OFF by default; the analytics script is injected ONLY after
 *   explicit consent (no tracking before consent).
 * - The choice is persisted in a first-party essential cookie (no
 *   localStorage, so it is readable before any private storage scope opens).
 */

export const CONSENT_COOKIE_NAME = "sers_cookie_consent";
export const CONSENT_VERSION = 1;
export const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 365; // 12 months
export const OPEN_COOKIE_SETTINGS_EVENT = "sers:open-cookie-settings";
export const ANALYTICS_SCRIPT_ID = "sers-analytics-script";

export interface CookieConsent {
  version: number;
  essential: true;
  analytics: boolean;
  decidedAt: string;
}

export function serializeConsent(consent: CookieConsent): string {
  return encodeURIComponent(`v${consent.version}|a${consent.analytics ? 1 : 0}|${consent.decidedAt}`);
}

export function parseConsent(raw: string | null | undefined): CookieConsent | null {
  if (!raw) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const match = /^v(\d+)\|a([01])\|(.+)$/.exec(decoded);
  if (!match) return null;
  const version = Number(match[1]);
  if (version !== CONSENT_VERSION) return null; // re-ask on policy version change
  const decidedAt = match[3];
  if (Number.isNaN(Date.parse(decidedAt))) return null;
  return { version, essential: true, analytics: match[2] === "1", decidedAt };
}

export function readConsentFromCookieString(cookieString: string): CookieConsent | null {
  for (const part of cookieString.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === CONSENT_COOKIE_NAME) return parseConsent(rest.join("="));
  }
  return null;
}

export function readStoredConsent(): CookieConsent | null {
  if (typeof document === "undefined") return null;
  return readConsentFromCookieString(document.cookie);
}

export function persistConsent(analytics: boolean, now: Date = new Date()): CookieConsent {
  const consent: CookieConsent = { version: CONSENT_VERSION, essential: true, analytics, decidedAt: now.toISOString() };
  if (typeof document !== "undefined") {
    const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${CONSENT_COOKIE_NAME}=${serializeConsent(consent)}; path=/; max-age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
  }
  return consent;
}

export function hasAnalyticsConsent(consent: CookieConsent | null): boolean {
  return consent?.analytics === true;
}

interface AnalyticsEnv {
  endpoint?: string;
  websiteId?: string;
}

function readAnalyticsEnv(): AnalyticsEnv {
  return {
    endpoint: (import.meta.env.VITE_ANALYTICS_ENDPOINT as string | undefined)?.trim(),
    websiteId: (import.meta.env.VITE_ANALYTICS_WEBSITE_ID as string | undefined)?.trim(),
  };
}

/** Injects the analytics script only when consent is granted. Returns true when injected/present. */
export function applyAnalyticsConsent(consent: CookieConsent | null, env: AnalyticsEnv = readAnalyticsEnv()): boolean {
  if (typeof document === "undefined") return false;
  const existing = document.getElementById(ANALYTICS_SCRIPT_ID);
  if (!hasAnalyticsConsent(consent)) {
    existing?.remove();
    return false;
  }
  if (!env.endpoint || !env.websiteId) return false;
  if (existing) return true;
  const script = document.createElement("script");
  script.id = ANALYTICS_SCRIPT_ID;
  script.defer = true;
  script.src = `${env.endpoint.replace(/\/$/, "")}/umami`;
  script.dataset.websiteId = env.websiteId;
  document.body.appendChild(script);
  return true;
}

export function openCookieSettings() {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_COOKIE_SETTINGS_EVENT));
}

/**
 * Deep interactive document/evidence editors where an unsolicited fixed bottom
 * banner would obscure bottom action controls (especially on 360-390px mobile).
 * Analytics stays OFF until explicit consent, and users can still open cookie
 * settings anytime from the footer.
 */
export function isDeferredCookieBannerRoute(pathname: string): boolean {
  const clean = (pathname || "/").split(/[?#]/)[0]?.replace(/\/+$/, "") || "/";
  return (
    /^\/work\/\d+(\/|$)/.test(clean) ||
    clean === "/performance-evidence" ||
    clean === "/reports/legacy"
  );
}

export default function CookieConsentBanner() {
  const [location] = useLocation();
  const [consent, setConsent] = useState<CookieConsent | null>(() => readStoredConsent());
  const [open, setOpen] = useState<boolean>(() => readStoredConsent() === null);
  const [explicitOpen, setExplicitOpen] = useState(false);
  const [customize, setCustomize] = useState(false);
  const [analyticsChoice, setAnalyticsChoice] = useState<boolean>(() => hasAnalyticsConsent(readStoredConsent()));
  const titleId = useId();
  const descId = useId();
  const analyticsId = useId();

  useEffect(() => {
    applyAnalyticsConsent(consent);
  }, [consent]);

  useEffect(() => {
    const reopen = () => {
      setAnalyticsChoice(hasAnalyticsConsent(readStoredConsent()));
      setCustomize(true);
      setExplicitOpen(true);
      setOpen(true);
    };
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen);
  }, []);

  const decide = useCallback((analytics: boolean) => {
    setConsent(persistConsent(analytics));
    setAnalyticsChoice(analytics);
    setOpen(false);
    setExplicitOpen(false);
    setCustomize(false);
  }, []);

  if (!open || (!explicitOpen && isDeferredCookieBannerRoute(location))) return null;

  const btn =
    "rounded-lg px-4 py-2 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D5C46]";

  return (
    <section
      role="region"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-cookie-consent-banner="true"
      dir="rtl"
      lang="ar"
      className="no-print fixed inset-x-0 bottom-0 z-[90] border-t border-slate-200 bg-white/95 p-4 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur print:hidden"
      style={{ fontFamily: "'Tajawal', sans-serif" }}
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <h2 id={titleId} className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Cookie className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            ملفات تعريف الارتباط
          </h2>
          <p id={descId} className="mt-1 text-sm leading-7 text-slate-700">
            نستخدم ملفات ضرورية فقط لتسجيل الدخول والأمان. ولن نفعّل أدوات القياس التحليلي إلا بموافقتك، ولا نستخدم أي تتبع إعلاني. التفاصيل في{" "}
            <a href="/legal/privacy#cookies" className="text-[#0D5C46] underline">سياسة الخصوصية</a>.
          </p>
          {customize && (
            <fieldset className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
              <legend className="sr-only">تخصيص ملفات تعريف الارتباط</legend>
              <label className="flex items-start gap-2 text-slate-600">
                <input type="checkbox" checked disabled aria-describedby={`${analyticsId}-ess`} className="mt-1" />
                <span id={`${analyticsId}-ess`}>
                  <strong className="text-slate-800">الضرورية</strong> — لازمة لتشغيل المنصة وحماية الحساب، ولا يمكن تعطيلها.
                </span>
              </label>
              <label htmlFor={analyticsId} className="flex items-start gap-2 text-slate-700">
                <input
                  id={analyticsId}
                  type="checkbox"
                  checked={analyticsChoice}
                  onChange={e => setAnalyticsChoice(e.target.checked)}
                  className="mt-1"
                />
                <span>
                  <strong className="text-slate-800">التحليلية</strong> — إحصاءات استخدام مجمّعة لتحسين الخدمة.
                </span>
              </label>
            </fieldset>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {customize ? (
            <button type="button" onClick={() => decide(analyticsChoice)} className={`${btn} bg-[#0D5C46] text-white hover:bg-[#0a4a38]`}>
              حفظ الاختيار
            </button>
          ) : (
            <button type="button" onClick={() => setCustomize(true)} className={`${btn} border border-slate-300 text-slate-700 hover:bg-slate-50`}>
              تخصيص
            </button>
          )}
          <button type="button" onClick={() => decide(false)} className={`${btn} border border-[#0D5C46] text-[#0D5C46] hover:bg-emerald-50`}>
            الضرورية فقط
          </button>
          <button type="button" onClick={() => decide(true)} className={`${btn} border border-[#0D5C46] text-[#0D5C46] hover:bg-emerald-50`}>
            قبول الكل
          </button>
        </div>
      </div>
    </section>
  );
}

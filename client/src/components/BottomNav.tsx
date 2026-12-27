import { useLocation } from "wouter";
import { useEffect, useRef, useState } from "react";
import { Home, Compass, BriefcaseBusiness, Library, CheckSquare, ClipboardCheck, ShoppingBag, Bell, UserRound, MoreHorizontal, X, Wrench, Sparkles } from "lucide-react";
import { PRODUCT_NAV_ITEMS, isProductRouteActive } from "@/config/productNavigation";

const iconMap = {
  home: Home,
  discovery: Compass,
  work: BriefcaseBusiness,
  assistant: Sparkles,
  evidence: Library,
  evaluation: ClipboardCheck,
  reviews: CheckSquare,
  store: ShoppingBag,
  notifications: Bell,
  account: UserRound,
  catalog: Wrench,
};

const primaryPaths = ["/", "/work", "/evidence", "/reviews"];

export default function BottomNav() {
  const [location, navigate] = useLocation();
  const [showMore, setShowMore] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const closeMoreButtonRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const wasMoreOpenRef = useRef(false);
  const hideOnPaths = ["/admin", "/shared-template", "/share/", "/exam/", "/login", "/register", "/reset-password"];

  useEffect(() => {
    if (showMore) closeMoreButtonRef.current?.focus();
    else if (wasMoreOpenRef.current) moreButtonRef.current?.focus();
    wasMoreOpenRef.current = showMore;
  }, [showMore]);

  useEffect(() => {
    if (!showMore) return;
    const focusableSelector = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowMore(false);
        return;
      }
      if (event.key === "Tab" && moreMenuRef.current) {
        const focusables = Array.from(moreMenuRef.current.querySelectorAll<HTMLElement>(focusableSelector));
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showMore]);

  if (hideOnPaths.some((p) => location.startsWith(p))) return null;

  const primary = PRODUCT_NAV_ITEMS.filter((item) => primaryPaths.includes(item.path));
  const more = PRODUCT_NAV_ITEMS.filter((item) => !primaryPaths.includes(item.path));

  return (
    <>
      {showMore && <div className="fixed inset-0 bg-slate-950/30 backdrop-blur-sm z-[46] lg:hidden" aria-hidden="true" onClick={() => setShowMore(false)} />}
      {showMore && (
        <div
          id="sers-more-menu"
          ref={moreMenuRef}
          role="dialog"
          aria-modal="true"
          aria-label="قائمة المزيد"
          className="fixed bottom-[68px] left-0 right-0 z-[47] lg:hidden px-3 pb-2"
          dir="rtl"
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-slate-900">مساحة SERS</p>
                <p className="text-[11px] text-slate-600 mt-0.5">انتقل حسب المهمة، لا حسب الأداة</p>
              </div>
              <button ref={closeMoreButtonRef} type="button" onClick={() => setShowMore(false)} className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg hover:bg-slate-100" aria-label="إغلاق المزيد"><X className="w-5 h-5 text-slate-600" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2 p-3">
              {more.map((item) => {
                const Icon = iconMap[item.icon];
                const active = isProductRouteActive(location, item.path, item.aliases);
                return (
                  <button key={item.path} type="button" onClick={() => { navigate(item.path); setShowMore(false); }} aria-current={active ? "page" : undefined} className={`flex min-h-11 flex-col items-center justify-center gap-1.5 p-3 rounded-xl text-center transition-colors ${active ? "bg-teal-50 text-teal-800" : "text-slate-700 hover:bg-slate-50"}`}>
                    <Icon className="w-5 h-5" />
                    <span className="text-[11px] font-bold leading-tight">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <nav
        aria-label="التنقل السريع"
        data-sers-bottom-nav="true"
        data-sers-floating="true"
        className="no-print fixed bottom-0 left-0 right-0 z-[45] lg:hidden bg-white/95 backdrop-blur-md border-t border-slate-200 safe-area-bottom"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        dir="rtl"
      >
        <div className="flex items-center justify-around h-[60px] px-1">
          {primary.map((item) => {
            const Icon = iconMap[item.icon];
            const active = isProductRouteActive(location, item.path, item.aliases);
            return (
              <button
                key={item.path}
                type="button"
                data-primary-nav-item="true"
                onClick={() => { navigate(item.path); setShowMore(false); }}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 min-w-[44px] flex-col items-center justify-center gap-0.5 flex-1 h-full relative transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 ${active ? "text-teal-700" : "text-slate-600"}`}
              >
                {active && <div className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-teal-600 rounded-full" />}
                <Icon className="w-5 h-5" strokeWidth={active ? 2.5 : 2} />
                <span className={`text-[11px] leading-none ${active ? "font-bold" : "font-medium"}`}>{item.label}</span>
              </button>
            );
          })}
          <button
            ref={moreButtonRef}
            type="button"
            data-primary-nav-item="true"
            onClick={() => setShowMore((v) => !v)}
            aria-expanded={showMore}
            aria-controls="sers-more-menu"
            className={`flex min-h-11 min-w-[44px] flex-col items-center justify-center gap-0.5 flex-1 h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 ${showMore ? "text-teal-700" : "text-slate-600"}`}
          >
            <MoreHorizontal className="w-5 h-5" />
            <span className="text-[11px] leading-none font-medium">المزيد</span>
          </button>
        </div>
      </nav>
    </>
  );
}

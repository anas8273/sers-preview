import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  Award,
  Bell,
  BookOpen,
  BriefcaseBusiness,
  CheckSquare,
  ChevronDown,
  ClipboardCheck,
  Compass,
  FileText,
  FolderOpen,
  HeartPulse,
  Home,
  Library,
  Medal,
  Menu,
  Radio,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  UserCircle,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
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

interface AppSidebarProps {
  currentPath?: string;
}

const interactiveToolLinks = [
  { label: "شواهد الأداء الوظيفي", path: "/performance-evidence", icon: Award },
  { label: "صانع الشهادات", path: "/certificates", icon: Medal },
  { label: "ملف الإنجاز التفاعلي", path: "/portfolio", icon: FolderOpen },
  { label: "تحليل النتائج", path: "/grade-analysis", icon: TrendingUp },
  { label: "الخطط العلاجية", path: "/treatment-plans", icon: HeartPulse },
  { label: "منصة الاختبارات", path: "/exams", icon: ClipboardCheck },
  { label: "الإذاعة المدرسية", path: "/school-radio", icon: Radio },
  { label: "السيرة الذاتية الذكية", path: "/smart-cv", icon: UserCircle },
  { label: "الأغلفة والفواصل", path: "/covers", icon: BookOpen },
  { label: "تقارير هذا الجهاز", path: "/reports/legacy", icon: FileText },
];

export default function AppSidebar({ currentPath }: AppSidebarProps) {
  const [location, navigate] = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(true);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const wasOpenRef = useRef(false);
  const path = currentPath ?? location;
  const go = (target: string) => {
    navigate(target);
    setSidebarOpen(false);
  };

  useEffect(() => {
    if (sidebarOpen) closeButtonRef.current?.focus();
    else if (wasOpenRef.current) menuButtonRef.current?.focus();
    wasOpenRef.current = sidebarOpen;
  }, [sidebarOpen]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const focusableSelector = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSidebarOpen(false);
        return;
      }
      if (event.key === "Tab" && sidebarRef.current) {
        const focusables = Array.from(sidebarRef.current.querySelectorAll<HTMLElement>(focusableSelector)).filter(
          el => el.offsetParent !== null,
        );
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
  }, [sidebarOpen]);

  const sidebarContent = (
    <div className="flex flex-col h-full" dir="rtl">
      <div className="p-4 border-b border-slate-100">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-700 to-emerald-700 flex items-center justify-center shadow-lg shadow-teal-700/20">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-950 leading-none" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              SERS
            </h1>
            <p className="text-[11px] text-slate-600 mt-1 truncate">مساحة السجلات التعليمية الذكية</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="mr-auto lg:hidden min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg hover:bg-slate-100"
            aria-label="إغلاق القائمة"
          >
            <X className="w-5 h-5 text-slate-600" />
          </button>
        </div>
      </div>

      <div className="px-4 pt-4 pb-2">
        <p className="text-[11px] font-bold tracking-wide text-slate-600">مساحة العمل السحابية</p>
        <p className="text-xs text-slate-600 mt-1 leading-5">ابدأ بالنتيجة أو اختر أداتك التفاعلية مباشرة.</p>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 pb-4" aria-label="التنقل الرئيسي">
        {PRODUCT_NAV_ITEMS.map(item => {
          const Icon = iconMap[item.icon];
          const active = isProductRouteActive(path, item.path, item.aliases);
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => go(item.path)}
              aria-current={active ? "page" : undefined}
              className={`w-full flex items-start gap-3 px-3 py-2.5 rounded-xl text-sm transition-colors mb-1 ${
                active ? "bg-teal-50 text-teal-900" : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Icon className={`w-4.5 h-4.5 mt-0.5 shrink-0 ${active ? "text-teal-700" : "text-slate-500"}`} />
              <span className="min-w-0 flex-1 text-right">
                <span className={`block truncate ${active ? "font-bold" : "font-semibold"}`}>{item.label}</span>
                <span className="block text-[11px] text-slate-600 mt-0.5 leading-4 line-clamp-1">{item.description}</span>
              </span>
              {active && <span className="w-1.5 h-1.5 rounded-full bg-teal-600 mt-1.5 shrink-0" />}
            </button>
          );
        })}

        <div className="mt-4 pt-3 border-t border-slate-100">
          <button
            type="button"
            aria-expanded={toolsExpanded}
            onClick={() => setToolsExpanded(v => !v)}
            className="w-full min-h-11 flex items-center justify-between px-3 py-2 text-xs font-bold text-slate-700 hover:text-teal-800 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <span className="inline-flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-teal-700" />
              الأدوات التفاعلية السريعة
            </span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${toolsExpanded ? "rotate-180" : ""}`} />
          </button>

          {toolsExpanded && (
            <div className="mt-1 space-y-0.5">
              {interactiveToolLinks.map(item => {
                const ToolIcon = item.icon;
                const active = path === item.path || path.startsWith(`${item.path}/`);
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => go(item.path)}
                    aria-current={active ? "page" : undefined}
                    className={`w-full min-h-11 flex items-center gap-2.5 text-right px-3 py-2 rounded-lg text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      active ? "bg-teal-50 font-bold text-teal-900" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <ToolIcon className={`w-3.5 h-3.5 shrink-0 ${active ? "text-teal-700" : "text-slate-400"}`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </nav>

      <div className="p-3 border-t border-slate-100 bg-slate-50/60">
        <p className="text-[11px] text-slate-600 leading-4">رحلة عملك: شاهد ← عمل ← نسخة ← مراجعة ← مخرج</p>
      </div>
    </div>
  );

  return (
    <>
      <button
        ref={menuButtonRef}
        type="button"
        onClick={() => setSidebarOpen(true)}
        aria-expanded={sidebarOpen}
        aria-controls="sers-sidebar"
        className="no-print fixed top-2.5 right-3 z-50 lg:hidden min-h-11 min-w-11 inline-flex items-center justify-center bg-white/95 rounded-lg shadow-sm border border-slate-200"
        aria-label="فتح القائمة"
      >
        <Menu className="w-5 h-5 text-slate-700" />
      </button>
      {sidebarOpen && (
        <div
          className="no-print fixed inset-0 bg-slate-950/30 backdrop-blur-sm z-[70] lg:hidden"
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        id="sers-sidebar"
        ref={sidebarRef}
        aria-label="قائمة SERS"
        className={`no-print fixed top-0 right-0 h-full w-72 bg-white border-l border-slate-200 z-[75] transition-transform duration-300 overflow-hidden ${
          sidebarOpen ? "translate-x-0" : "translate-x-full lg:translate-x-0"
        }`}
      >
        {sidebarContent}
      </aside>
    </>
  );
}

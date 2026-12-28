import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  Activity,
  Award,
  Bell,
  BriefcaseBusiness,
  Building2,
  CheckSquare,
  Compass,
  FileSpreadsheet,
  Home,
  Menu,
  MoreHorizontal,
  Search,
  ShieldCheck,
  ShoppingBag,
  UserRound,
  X,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useUserStore } from "@/stores/userStore";
import { GuidedTour, useRememberedTour } from "@/components/tours/GuidedTour";
import {
  isWorkspaceTourAutoEligibleRoute,
  resolveWorkspaceTourRole,
  WORKSPACE_ROLE_TOURS,
} from "@/components/tours/role-tours";
import DarkModeToggle from "@/components/DarkModeToggle";

export type WorkspacePrimaryNavId =
  | "home"
  | "work"
  | "official-forms"
  | "evidence"
  | "school-hub"
  | "reviews"
  | "store";

export type WorkspaceUtilityNavId = "notifications" | "account" | "status";

export type WorkspaceNavId = WorkspacePrimaryNavId | WorkspaceUtilityNavId;

export interface WorkspaceNavItem<TId extends WorkspaceNavId = WorkspaceNavId> {
  readonly id: TId;
  readonly label: string;
  readonly shortLabel: string;
  readonly path: string;
  readonly description: string;
  readonly aliases: readonly string[];
  readonly section: TId extends WorkspacePrimaryNavId ? "primary" : "utility";
}

/**
 * Luxury Saudi RTL 7 Primary Workspaces (Sprint v8.0-S4).
 * Consolidates the legacy 12-item sidebar into 7 clear task-based destinations.
 */
export const WORKSPACE_PRIMARY_NAV_7: readonly WorkspaceNavItem<WorkspacePrimaryNavId>[] = [
  {
    id: "home",
    label: "الرئيسية",
    shortLabel: "الرئيسية",
    path: "/",
    description: "الصفحة الرئيسية والملخص اليومي",
    aliases: ["/"],
    section: "primary",
  },
  {
    id: "work",
    label: "أعمالي وتقاريري",
    shortLabel: "أعمالي",
    path: "/work",
    description: "سجل الأعمال والتقارير المحفوظة",
    aliases: [
      "/work",
      "/reports",
      "/assistant",
      "/reports/assistant",
      "/reports/legacy",
      "/audit-log",
    ],
    section: "primary",
  },
  {
    id: "official-forms",
    label: "النماذج والاستوديو",
    shortLabel: "النماذج",
    path: "/official-forms",
    description: "النماذج الرسمية واستوديو المعلم",
    aliases: [
      "/official-forms",
      "/forms",
      "/studio",
      "/teaching",
      "/tools",
      "/tools/pdf-audit",
      "/edu-tools",
      "/catalog",
      "/certificates",
      "/covers",
      "/treatment-plans",
      "/grade-analysis",
      "/exams",
      "/school-radio",
      "/smart-cv",
      "/section",
      "/discovery",
    ],
    section: "primary",
  },
  {
    id: "evidence",
    label: "الشواهد والإنجاز",
    shortLabel: "الشواهد",
    path: "/evidence",
    description: "مكتبة الشواهد وبطاقة الأداء",
    aliases: ["/evidence", "/performance-evidence", "/portfolio"],
    section: "primary",
  },
  {
    id: "school-hub",
    label: "المدرسة والتقويم",
    shortLabel: "المدرسة",
    path: "/school-hub",
    description: "إدارة المدرسة والتقويم واللجان",
    aliases: [
      "/school-hub",
      "/self-evaluation",
      "/modules/leadership",
      "/modules/diagnostics",
      "/modules/specialist",
      "/modules/support",
      "/modules",
      "/support",
    ],
    section: "primary",
  },
  {
    id: "reviews",
    label: "المراجعات والاعتمادات",
    shortLabel: "المراجعات",
    path: "/reviews",
    description: "صندوق المراجعة للنسخ الرسمية",
    aliases: ["/reviews"],
    section: "primary",
  },
  {
    id: "store",
    label: "المتجر والباقات",
    shortLabel: "المتجر",
    path: "/store",
    description: "حزم القوالب وباقات المنصة",
    aliases: ["/store", "/pricing", "/school-quote", "/billing"],
    section: "primary",
  },
] as const;

/**
 * 3 Utility Footer Destinations (Sprint v8.0-S4).
 */
export const WORKSPACE_UTILITY_NAV_3: readonly WorkspaceNavItem<WorkspaceUtilityNavId>[] = [
  {
    id: "notifications",
    label: "الإشعارات",
    shortLabel: "الإشعارات",
    path: "/notifications",
    description: "التنبيهات والمهام الواردة",
    aliases: ["/notifications"],
    section: "utility",
  },
  {
    id: "account",
    label: "الحساب والمدرسة",
    shortLabel: "الحساب",
    path: "/account",
    description: "الهوية والعضويات والمدرسة",
    aliases: ["/account", "/account/setup-wizard", "/admin", "/super-admin"],
    section: "utility",
  },
  {
    id: "status",
    label: "الحالة والدعم",
    shortLabel: "الدعم",
    path: "/status",
    description: "حالة المنصة وتذاكر الدعم الفني",
    aliases: ["/status"],
    section: "utility",
  },
] as const;

export const WORKSPACE_ALL_NAV_10: readonly WorkspaceNavItem[] = [
  ...WORKSPACE_PRIMARY_NAV_7,
  ...WORKSPACE_UTILITY_NAV_3,
];

function normalizeRoutePath(pathname: string): string {
  const withoutHash = pathname.split("#")[0] ?? "/";
  const withoutQuery = withoutHash.split("?")[0] ?? "/";
  if (!withoutQuery || withoutQuery === "/") return "/";
  const trimmed = withoutQuery.replace(/\/+$/, "");
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  if (prefix === "/") return pathname === "/";
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Deterministically maps all 46+ application routes and sub-routes
 * to their parent workspace nav ID in the 7+3 architecture.
 */
export function resolveActiveWorkspaceNavId(pathname: string): WorkspaceNavId {
  const normalized = normalizeRoutePath(pathname);
  if (normalized === "/") return "home";

  // Match longest prefix across all 10 workspaces so specific sub-routes
  // (e.g. /reports/assistant, /forms/:slug, /modules/leadership) resolve cleanly.
  let bestId: WorkspaceNavId | null = null;
  let bestLength = -1;

  for (const item of WORKSPACE_ALL_NAV_10) {
    for (const alias of item.aliases) {
      if (alias === "/") continue;
      if (matchesPrefix(normalized, alias) && alias.length > bestLength) {
        bestId = item.id;
        bestLength = alias.length;
      }
    }
  }

  return bestId ?? "home";
}

/**
 * Exam / assessment routes where Ctrl+K / Cmd+K quick-search MUST be suppressed
 * to avoid interrupting student exam sessions.
 */
export function isCommandPaletteBlockedRoute(pathname: string): boolean {
  const normalized = normalizeRoutePath(pathname);
  return (
    normalized === "/exam" ||
    normalized.startsWith("/exam/") ||
    normalized === "/shared-exam" ||
    normalized.startsWith("/shared-exam/") ||
    normalized === "/online-exam" ||
    normalized.startsWith("/online-exam/")
  );
}

/**
 * Routes where the full workspace navigation shell is intentionally hidden
 * (public document outputs, QR verification portal, shared read-only views,
 * student online exams, auth screens, and legacy standalone admin console).
 */
export function shouldHideWorkspaceShell(pathname: string): boolean {
  const normalized = normalizeRoutePath(pathname);
  return (
    normalized === "/output" ||
    normalized.startsWith("/output/") ||
    normalized === "/verify" ||
    normalized.startsWith("/verify/") ||
    normalized === "/share" ||
    normalized.startsWith("/share/") ||
    normalized === "/shared-template" ||
    normalized.startsWith("/shared-template/") ||
    normalized === "/p" ||
    normalized.startsWith("/p/") ||
    normalized === "/p/exam-seat" ||
    normalized.startsWith("/p/exam-seat/") ||
    normalized === "/kiosk" ||
    normalized.startsWith("/kiosk/") ||
    isCommandPaletteBlockedRoute(normalized) ||
    normalized === "/login" ||
    normalized === "/register" ||
    normalized === "/reset-password" ||
    normalized === "/admin" ||
    normalized.startsWith("/admin/")
  );
}

const WORKSPACE_ICON_MAP: Record<WorkspaceNavId, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  home: Home,
  work: BriefcaseBusiness,
  "official-forms": FileSpreadsheet,
  evidence: Award,
  "school-hub": Building2,
  reviews: CheckSquare,
  store: ShoppingBag,
  notifications: Bell,
  account: UserRound,
  status: Activity,
};

const MOBILE_BOTTOM_PRIMARY_IDS: readonly WorkspacePrimaryNavId[] = [
  "home",
  "work",
  "evidence",
  "reviews",
];

interface WorkspaceShellProps {
  children: ReactNode;
}

export default function WorkspaceShell({ children }: WorkspaceShellProps) {
  const [location, navigate] = useLocation();
  const { user } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeDrawerButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const wasDrawerOpenRef = useRef(false);

  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const closeMoreButtonRef = useRef<HTMLButtonElement>(null);
  const moreSheetRef = useRef<HTMLDivElement>(null);
  const wasMoreOpenRef = useRef(false);

  const touchStartXRef = useRef<number | null>(null);
  const workspaceContentRef = useRef<HTMLDivElement>(null);
  const moreMenuId = useId();

  const hidden = shouldHideWorkspaceShell(location);
  const activeNavId = resolveActiveWorkspaceNavId(location);
  const searchBlocked = isCommandPaletteBlockedRoute(location);
  const jobTitle = useUserStore((s) => s.profile.jobTitle);
  const workspaceTourRole = resolveWorkspaceTourRole(jobTitle, user?.role);
  const workspaceTour = WORKSPACE_ROLE_TOURS[workspaceTourRole];
  const tourAutoEligible =
    Boolean(user) && !hidden && !searchBlocked && isWorkspaceTourAutoEligibleRoute(location);
  const {
    open: workspaceTourOpen,
    close: closeWorkspaceTour,
    replay: replayWorkspaceTour,
  } = useRememberedTour(workspaceTour, user?.id, tourAutoEligible);
  const startQuickTour = () => {
    setDrawerOpen(false);
    setMoreOpen(false);
    replayWorkspaceTour();
  };

  // Strip duplicate id="sers-sidebar" from hidden legacy per-page <AppSidebar> nodes
  // so exactly ONE #sers-sidebar exists in the DOM (preserving SersCopilotDrawer lookup).
  useEffect(() => {
    if (hidden) return;
    const container = workspaceContentRef.current;
    if (!container) return;

    const stripLegacySidebarIds = () => {
      container.querySelectorAll<HTMLElement>("aside#sers-sidebar").forEach((el) => {
        el.setAttribute("data-legacy-sers-sidebar", "true");
        el.setAttribute("aria-hidden", "true");
        el.setAttribute("inert", "");
        el.removeAttribute("id");
      });
      container
        .querySelectorAll<HTMLElement>('button[aria-controls="sers-sidebar"]')
        .forEach((btn) => {
          btn.setAttribute("data-legacy-sers-sidebar-trigger", "true");
          btn.setAttribute("aria-hidden", "true");
          btn.setAttribute("tabindex", "-1");
          btn.removeAttribute("aria-controls");
        });
    };

    stripLegacySidebarIds();
    const observer = new MutationObserver(stripLegacySidebarIds);
    observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [hidden, location]);

  // Close overlays automatically on route transitions
  useEffect(() => {
    setDrawerOpen(false);
    setMoreOpen(false);
  }, [location]);

  // Focus management for mobile slide-over drawer (Modern Web Guidance: navigation-drawer)
  useEffect(() => {
    if (hidden) return;
    if (drawerOpen) {
      closeDrawerButtonRef.current?.focus({ preventScroll: true });
    } else if (wasDrawerOpenRef.current) {
      menuButtonRef.current?.focus({ preventScroll: true });
    }
    wasDrawerOpenRef.current = drawerOpen;
  }, [drawerOpen, hidden]);

  // Keyboard Escape + Tab focus containment for mobile slide-over drawer
  useEffect(() => {
    if (hidden || !drawerOpen) return;
    const focusableSelector =
      'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        return;
      }
      if (event.key === "Tab" && sidebarRef.current) {
        const focusables = Array.from(
          sidebarRef.current.querySelectorAll<HTMLElement>(focusableSelector),
        ).filter((el) => el.offsetParent !== null);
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
  }, [drawerOpen, hidden]);

  // Focus management & Escape/Tab containment for mobile "المزيد" bottom sheet
  useEffect(() => {
    if (hidden) return;
    if (moreOpen) {
      closeMoreButtonRef.current?.focus({ preventScroll: true });
    } else if (wasMoreOpenRef.current) {
      moreButtonRef.current?.focus({ preventScroll: true });
    }
    wasMoreOpenRef.current = moreOpen;
  }, [moreOpen, hidden]);

  useEffect(() => {
    if (hidden || !moreOpen) return;
    const focusableSelector =
      'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMoreOpen(false);
        return;
      }
      if (event.key === "Tab" && moreSheetRef.current) {
        const focusables = Array.from(
          moreSheetRef.current.querySelectorAll<HTMLElement>(focusableSelector),
        ).filter((el) => el.offsetParent !== null);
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
  }, [moreOpen, hidden]);

  if (hidden) {
    return <>{children}</>;
  }

  const go = (targetPath: string) => {
    navigate(targetPath);
    setDrawerOpen(false);
    setMoreOpen(false);
  };

  const openCommandPalette = () => {
    if (searchBlocked) return;
    setDrawerOpen(false);
    setMoreOpen(false);
    window.dispatchEvent(new CustomEvent("sers:open-command-palette"));
  };

  const handleDrawerTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleDrawerTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    if (touchStartXRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    // In RTL, drawer slides in from the right edge: swiping right (+64px) dismisses it.
    if (endX - touchStartXRef.current > 64) {
      setDrawerOpen(false);
    }
    touchStartXRef.current = null;
  };

  const bottomPrimaryItems = WORKSPACE_PRIMARY_NAV_7.filter((item) =>
    MOBILE_BOTTOM_PRIMARY_IDS.includes(item.id),
  );
  const morePrimaryItems = WORKSPACE_PRIMARY_NAV_7.filter(
    (item) => !MOBILE_BOTTOM_PRIMARY_IDS.includes(item.id),
  );

  const isAdmin = user?.role === "admin";
  const isSuperAdminRoute =
    normalizeRoutePath(location) === "/super-admin" ||
    normalizeRoutePath(location).startsWith("/super-admin/");

  return (
    <div dir="rtl" data-sers-workspace-shell="true" className="min-h-screen min-w-0">
      {/*
        Scoped compatibility stylesheet:
        1. Hides legacy per-page <AppSidebar> instances inside routed children so
           WorkspaceShell is the single 7+3 navigation source of truth without
           duplicating fixed sidebars or mobile triggers.
        2. Automatically reserves 18rem (w-72) right clearance on desktop (>=1024px)
           ONLY for pages that do not already declare `.lg:mr-72`.
      */}
      <style>{`
        [data-sers-workspace-content="true"] aside#sers-sidebar,
        [data-sers-workspace-content="true"] aside[data-legacy-sers-sidebar="true"],
        [data-sers-workspace-content="true"] button[aria-controls="sers-sidebar"],
        [data-sers-workspace-content="true"] button[data-legacy-sers-sidebar-trigger="true"] {
          display: none !important;
        }
        @media (min-width: 1024px) {
          [data-sers-workspace-content="true"]:not(:has(.lg\\:mr-72)) {
            margin-inline-start: 18rem;
          }
        }
      `}</style>

      {/* Mobile Drawer Trigger (fixed top-right, matches reserved mr-12 lg:mr-0 mobile header lane) */}
      <button
        ref={menuButtonRef}
        type="button"
        onClick={() => setDrawerOpen(true)}
        aria-expanded={drawerOpen}
        aria-controls="sers-sidebar"
        aria-label="فتح قائمة التنقل"
        data-testid="workspace-mobile-drawer-trigger"
        className="no-print fixed top-2.5 right-3 z-50 lg:hidden inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-slate-200/90 bg-white/95 text-slate-800 shadow-sm backdrop-blur-sm transition-colors hover:border-[#0D5C46]/40 hover:bg-[#0D5C46]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:border-emerald-800/70 dark:bg-[#09201D]/95 dark:text-[#F6F4EC] dark:hover:border-[#E2BE62]/60 dark:hover:bg-[#10302C] dark:focus-visible:ring-[#E2BE62]"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>

      {/* Mobile Drawer Backdrop */}
      {drawerOpen && (
        <div
          className="no-print fixed inset-0 z-[70] bg-slate-950/40 backdrop-blur-[2px] lg:hidden dark:bg-black/60"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      {/* Luxury Saudi RTL 7+3 Navigation Sidebar / Mobile Slide-Over Drawer */}
      <aside
        id="sers-sidebar"
        ref={sidebarRef}
        dir="rtl"
        role={drawerOpen ? "dialog" : undefined}
        aria-modal={drawerOpen ? true : undefined}
        aria-label="قائمة مساحات عمل سيرس"
        data-testid="workspace-shell-sidebar"
        onTouchStart={handleDrawerTouchStart}
        onTouchEnd={handleDrawerTouchEnd}
        style={{ touchAction: "pan-y" }}
        className={`no-print fixed top-0 right-0 z-[75] flex h-[100svh] w-72 max-w-[min(18rem,82dvw)] flex-col overflow-hidden border-l border-slate-200/90 bg-gradient-to-b from-white via-[#FCFEFD] to-[#F7FAF8] shadow-2xl transition-transform duration-300 ease-out lg:translate-x-0 lg:shadow-none dark:border-emerald-900/70 dark:from-[#0A2421] dark:via-[#081E1B] dark:to-[#061715] ${
          drawerOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        {/* Brand Header */}
        <div className="shrink-0 border-b border-slate-200/80 px-4 py-3.5 dark:border-emerald-900/70">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => go("/")}
              className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:focus-visible:ring-[#E2BE62]"
            >
              <img
                src="/sers-logo.svg"
                alt="شعار سيرس"
                width={38}
                height={38}
                className="h-9.5 w-9.5 shrink-0 rounded-xl border border-[#0D5C46]/15 bg-[#0D5C46]/5 object-contain shadow-xs transition-transform group-hover:scale-[1.03] dark:border-[#E2BE62]/30 dark:bg-[#0D2B27]"
              />
              <span className="min-w-0 flex-1">
                <span
                  className="flex items-center gap-1.5 text-base font-black tracking-tight text-slate-950 leading-none dark:text-[#F6F4EC]"
                  style={{ fontFamily: "'Tajawal', sans-serif" }}
                >
                  <span>سيرس</span>
                  <span
                    dir="ltr"
                    className="rounded-md bg-[#0D5C46]/10 px-1.5 py-0.5 text-[10px] font-extrabold text-[#0D5C46] dark:bg-[#E2BE62]/15 dark:text-[#E2BE62]"
                  >
                    SERS
                  </span>
                </span>
                <span className="mt-1 block truncate text-[11px] font-medium text-slate-600 dark:text-emerald-200/75">
                  منظومة السجلات التعليمية الذكية
                </span>
              </span>
            </button>

            <button
              ref={closeDrawerButtonRef}
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="إغلاق قائمة التنقل"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] lg:hidden dark:text-emerald-100/80 dark:hover:bg-[#10302C] dark:hover:text-[#F6F4EC] dark:focus-visible:ring-[#E2BE62]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Accessible Ctrl+K Quick-Search Trigger */}
          {!searchBlocked && (
            <button
              type="button"
              onClick={openCommandPalette}
              data-testid="workspace-quick-search-trigger"
              aria-label="بحث سريع في المنصة (Ctrl+K)"
              className="mt-3 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-slate-50/90 px-3 py-2 text-xs text-slate-700 transition-all hover:border-[#0D5C46]/40 hover:bg-white hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:border-emerald-800/70 dark:bg-[#0D2724] dark:text-emerald-100/90 dark:hover:border-[#E2BE62]/50 dark:hover:bg-[#12332F] dark:hover:text-[#F6F4EC] dark:focus-visible:ring-[#E2BE62]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Search className="h-4 w-4 shrink-0 text-[#0D5C46] dark:text-[#28B48F]" aria-hidden="true" />
                <span className="truncate font-semibold">بحث سريع في المنصة...</span>
              </span>
              <kbd
                dir="ltr"
                className="shrink-0 rounded-md border border-slate-300/90 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 shadow-2xs dark:border-emerald-700/70 dark:bg-[#071A18] dark:text-[#E2BE62]"
              >
                Ctrl+K
              </kbd>
            </button>
          )}

          {/* Accessible RTL Diriyah Night Dark Mode Switcher */}
          <DarkModeToggle className="mt-2" />

          {Boolean(user) && !searchBlocked && (
            <button
              type="button"
              onClick={startQuickTour}
              data-testid="workspace-tour-trigger"
              aria-label="جولة سريعة في المنصة (٣٠ ثانية)"
              className="mt-2 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-amber-200/90 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 transition-all hover:border-amber-300 hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:border-[#E2BE62]/40 dark:bg-[#E2BE62]/10 dark:text-[#F6E8BE] dark:hover:border-[#E2BE62]/70 dark:hover:bg-[#E2BE62]/15 dark:focus-visible:ring-[#E2BE62]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Compass className="h-4 w-4 shrink-0 text-[#0D5C46] dark:text-[#E2BE62]" aria-hidden="true" />
                <span className="truncate font-bold">جولة سريعة</span>
              </span>
              <span className="shrink-0 rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-[#071A18] dark:text-[#E2BE62]">
                ٣٠ث
              </span>
            </button>
          )}
        </div>

        {/* 7 Primary Workspaces */}
        <nav
          aria-label="مساحات العمل الرئيسية"
          data-testid="workspace-primary-nav"
          className="flex-1 overflow-y-auto px-3 py-3"
        >
          <p className="mb-2 px-2 text-[11px] font-bold tracking-wide text-slate-500 dark:text-emerald-200/70">
            مساحات العمل (7)
          </p>
          <ul className="space-y-1">
            {WORKSPACE_PRIMARY_NAV_7.map((item) => {
              const Icon = WORKSPACE_ICON_MAP[item.id];
              const active = activeNavId === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => go(item.path)}
                    aria-current={active ? "page" : undefined}
                    data-testid={`workspace-nav-${item.id}`}
                    className={`group relative flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:focus-visible:ring-[#E2BE62] ${
                      active
                        ? "bg-[#0D5C46]/[0.09] text-[#083D2E] ring-1 ring-[#0D5C46]/20 dark:bg-[#28B48F]/15 dark:text-[#F6F4EC] dark:ring-[#28B48F]/35"
                        : "text-slate-700 hover:bg-slate-100/80 hover:text-slate-950 dark:text-emerald-100/85 dark:hover:bg-[#10302C] dark:hover:text-[#F6F4EC]"
                    }`}
                  >
                    {/* Non-color active indicator bar (WCAG 1.4.1, >=3:1 contrast) */}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2 right-0 w-1 rounded-l-full bg-[#0D5C46] dark:bg-[#E2BE62]"
                      />
                    )}
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
                        active
                          ? "bg-[#0D5C46] text-white shadow-xs dark:bg-[#28B48F] dark:text-[#051412]"
                          : "bg-slate-100/90 text-slate-600 group-hover:bg-[#0D5C46]/10 group-hover:text-[#0D5C46] dark:bg-[#0E2A26] dark:text-emerald-200/80 dark:group-hover:bg-[#28B48F]/20 dark:group-hover:text-[#E2BE62]"
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-sm leading-tight ${
                          active
                            ? "font-extrabold text-[#083D2E] dark:text-[#F6F4EC]"
                            : "font-semibold text-slate-800 dark:text-emerald-50/90"
                        }`}
                      >
                        {item.label}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] leading-4 text-slate-600 dark:text-emerald-200/70">
                        {item.description}
                      </span>
                    </span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full bg-[#C8A24A] ring-2 ring-[#0D5C46]/25 dark:bg-[#E2BE62] dark:ring-[#E2BE62]/30"
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* 3 Utility Footer Destinations */}
        <div className="shrink-0 border-t border-slate-200/80 bg-slate-50/75 px-3 py-2.5 dark:border-emerald-900/70 dark:bg-[#071A18]/90">
          <nav aria-label="الروابط المساندة والحساب" data-testid="workspace-utility-nav">
            <ul className="space-y-0.5">
              {WORKSPACE_UTILITY_NAV_3.map((item) => {
                const Icon = WORKSPACE_ICON_MAP[item.id];
                const active = activeNavId === item.id && !isSuperAdminRoute;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => go(item.path)}
                      aria-current={active ? "page" : undefined}
                      data-testid={`workspace-utility-${item.id}`}
                      className={`relative flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-right text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:focus-visible:ring-[#E2BE62] ${
                        active
                          ? "bg-[#0D5C46]/10 font-bold text-[#083D2E] ring-1 ring-[#0D5C46]/20 dark:bg-[#28B48F]/15 dark:text-[#F6F4EC] dark:ring-[#28B48F]/35"
                          : "font-semibold text-slate-700 hover:bg-white hover:text-slate-950 dark:text-emerald-100/80 dark:hover:bg-[#10302C] dark:hover:text-[#F6F4EC]"
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-2 right-0 w-1 rounded-l-full bg-[#0D5C46] dark:bg-[#E2BE62]"
                        />
                      )}
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active
                            ? "text-[#0D5C46] dark:text-[#E2BE62]"
                            : "text-slate-500 dark:text-emerald-300/70"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}

              {isAdmin && (
                <li>
                  <button
                    type="button"
                    onClick={() => go("/super-admin")}
                    aria-current={isSuperAdminRoute ? "page" : undefined}
                    data-testid="workspace-utility-super-admin"
                    className={`relative mt-1 flex min-h-11 w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-right text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:focus-visible:ring-[#E2BE62] ${
                      isSuperAdminRoute
                        ? "border-[#C8A24A] bg-[#C8A24A]/15 text-[#083D2E] dark:border-[#E2BE62] dark:bg-[#E2BE62]/20 dark:text-[#F6F4EC]"
                        : "border-amber-200/80 bg-amber-50/70 text-amber-950 hover:bg-amber-100/70 dark:border-[#E2BE62]/40 dark:bg-[#E2BE62]/10 dark:text-[#F6E8BE] dark:hover:bg-[#E2BE62]/20"
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[#0D5C46] dark:text-[#E2BE62]" aria-hidden="true" />
                    <span className="truncate">لوحة الإدارة العليا</span>
                  </button>
                </li>
              )}
            </ul>
          </nav>
        </div>
      </aside>

      {/* Main Routed Workspace Content (marked inert while mobile drawer/more sheet is open) */}
      <div
        ref={workspaceContentRef}
        data-sers-workspace-content="true"
        className="min-w-0"
        {...(drawerOpen || moreOpen ? ({ inert: "" } as Record<string, unknown>) : {})}
      >
        {children}
      </div>

      {/* Mobile "المزيد" Sheet (remaining workspaces + 3 utilities + quick search + dark mode) */}
      {moreOpen && (
        <div
          className="no-print fixed inset-0 z-[46] bg-slate-950/35 backdrop-blur-xs lg:hidden dark:bg-black/60"
          aria-hidden="true"
          onClick={() => setMoreOpen(false)}
        />
      )}
      {moreOpen && (
        <div
          id={moreMenuId}
          ref={moreSheetRef}
          role="dialog"
          aria-modal="true"
          aria-label="المزيد من المساحات والأدوات"
          dir="rtl"
          className="no-print fixed right-0 bottom-[68px] left-0 z-[47] px-3 pb-2 lg:hidden"
        >
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-emerald-900/70 dark:bg-[#09201D]">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-emerald-900/60">
              <div>
                <p className="text-xs font-extrabold text-slate-900 dark:text-[#F6F4EC]">مساحات سيرس</p>
                <p className="mt-0.5 text-[11px] text-slate-600 dark:text-emerald-200/75">انتقل سريعًا بين المساحات والدعم</p>
              </div>
              <button
                ref={closeMoreButtonRef}
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="إغلاق قائمة المزيد"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:text-emerald-100/80 dark:hover:bg-[#10302C] dark:focus-visible:ring-[#E2BE62]"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="border-b border-slate-100 px-3 py-2.5 dark:border-emerald-900/60">
              <DarkModeToggle
                variant="segmented"
                testId="workspace-mobile-dark-mode-toggle"
              />
            </div>

            {!searchBlocked && (
              <div className="border-b border-slate-100 px-3 py-2.5 dark:border-emerald-900/60">
                <button
                  type="button"
                  onClick={openCommandPalette}
                  className="flex min-h-11 w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:border-emerald-800/70 dark:bg-[#0D2724] dark:text-[#F6F4EC] dark:hover:bg-[#12332F] dark:focus-visible:ring-[#E2BE62]"
                >
                  <span className="flex items-center gap-2">
                    <Search className="h-4 w-4 text-[#0D5C46] dark:text-[#28B48F]" aria-hidden="true" />
                    <span>البحث السريع في النماذج والأعمال</span>
                  </span>
                  <kbd dir="ltr" className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] dark:border-emerald-700/70 dark:bg-[#071A18] dark:text-[#E2BE62]">
                    Ctrl+K
                  </kbd>
                </button>
                {Boolean(user) && (
                  <button
                    type="button"
                    onClick={startQuickTour}
                    data-testid="workspace-mobile-tour-trigger"
                    className="mt-2 flex min-h-11 w-full items-center justify-between rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:border-[#E2BE62]/40 dark:bg-[#E2BE62]/10 dark:text-[#F6E8BE] dark:hover:bg-[#E2BE62]/20 dark:focus-visible:ring-[#E2BE62]"
                  >
                    <span className="flex items-center gap-2">
                      <Compass className="h-4 w-4 text-[#0D5C46] dark:text-[#E2BE62]" aria-hidden="true" />
                      <span>جولة سريعة في المنصة</span>
                    </span>
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-[#071A18] dark:text-[#E2BE62]">
                      ٣٠ث
                    </span>
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 p-3">
              {[...morePrimaryItems, ...WORKSPACE_UTILITY_NAV_3].map((item) => {
                const Icon = WORKSPACE_ICON_MAP[item.id];
                const active = activeNavId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => go(item.path)}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 flex-col items-center justify-center gap-1.5 rounded-xl p-2.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] dark:focus-visible:ring-[#E2BE62] ${
                      active
                        ? "bg-[#0D5C46]/10 font-extrabold text-[#083D2E] ring-1 ring-[#0D5C46]/25 dark:bg-[#28B48F]/15 dark:text-[#F6F4EC] dark:ring-[#28B48F]/40"
                        : "font-semibold text-slate-700 hover:bg-slate-50 dark:text-emerald-100/85 dark:hover:bg-[#10302C]"
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    <span className="text-[11px] leading-tight">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Compact Mobile Bottom Navigation Bar (<1024px) */}
      <nav
        aria-label="التنقل السريع"
        data-sers-bottom-nav="true"
        data-sers-floating="true"
        dir="rtl"
        className="no-print fixed right-0 bottom-0 left-0 z-[45] border-t border-slate-200/90 bg-white/95 backdrop-blur-md lg:hidden dark:border-emerald-900/70 dark:bg-[#081C1A]/95"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="flex h-[60px] items-center justify-around px-1">
          {bottomPrimaryItems.map((item) => {
            const Icon = WORKSPACE_ICON_MAP[item.id];
            const active = activeNavId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-primary-nav-item="true"
                onClick={() => go(item.path)}
                aria-current={active ? "page" : undefined}
                className={`relative flex h-full min-h-11 min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0D5C46] dark:focus-visible:ring-[#E2BE62] ${
                  active
                    ? "text-[#0D5C46] dark:text-[#28B48F]"
                    : "text-slate-600 dark:text-emerald-200/70"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-[#0D5C46] dark:bg-[#E2BE62]"
                  />
                )}
                <Icon className="h-5 w-5" strokeWidth={active ? 2.5 : 2} aria-hidden="true" />
                <span className={`text-[11px] leading-none ${active ? "font-extrabold" : "font-medium"}`}>
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
          <button
            ref={moreButtonRef}
            type="button"
            data-primary-nav-item="true"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            aria-controls={moreMenuId}
            className={`flex h-full min-h-11 min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0D5C46] dark:focus-visible:ring-[#E2BE62] ${
              moreOpen
                ? "text-[#0D5C46] dark:text-[#E2BE62]"
                : "text-slate-600 dark:text-emerald-200/70"
            }`}
          >
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
            <span className="text-[11px] leading-none font-medium">المزيد</span>
          </button>
        </div>
      </nav>

      {workspaceTourOpen && Boolean(user) && !hidden && !searchBlocked ? (
        <GuidedTour
          key={workspaceTour.id}
          tour={workspaceTour}
          userScope={user?.id}
          onClose={closeWorkspaceTour}
        />
      ) : null}
    </div>
  );
}

import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Sparkles, X, Send, Loader2, ArrowUpLeft } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { useUserStore } from "@/stores/userStore";
import { Button } from "@/components/ui/button";

export type CopilotDockPosition = "bottom-left" | "bottom-right" | "top-left";

export type RectLike = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export function rectsOverlap(a: RectLike, b: RectLike, pad = 4): boolean {
  return (
    a.left - pad < b.right &&
    a.right + pad > b.left &&
    a.top - pad < b.bottom &&
    a.bottom + pad > b.top
  );
}

export function detectVisibleDesktopRightSidebarWidth(params: {
  innerWidth: number;
  clientWidth?: number;
  sidebarRect: { left: number; right: number; width: number } | null;
}): number {
  if (params.innerWidth < 1024 || !params.sidebarRect || params.sidebarRect.width <= 0) {
    return 0;
  }
  const layoutVw =
    typeof params.clientWidth === "number" && params.clientWidth > 0
      ? params.clientWidth
      : params.innerWidth;
  if (params.sidebarRect.left < layoutVw && params.sidebarRect.right >= layoutVw - 24) {
    return Math.ceil(params.sidebarRect.width);
  }
  return 0;
}

/**
 * K04 / F10: Chooses a non-overlapping corner for the floating assistant trigger
 * so it NEVER intercepts print/export/save buttons while scrolling on mobile or desktop.
 */
export function pickNonOverlappingCopilotDock(
  viewport: { width: number; height: number },
  protectedRects: readonly RectLike[],
  fabSize: { width: number; height: number } = { width: 124, height: 44 },
  options?: { rightSidebarWidth?: number; isDesktop?: boolean },
): CopilotDockPosition {
  const isDesktop = options?.isDesktop ?? viewport.width >= 1024;
  const bottomOffset = isDesktop ? 24 : 76;
  const edgeOffset = 12;
  const desktopSidebarInset =
    isDesktop && (options?.rightSidebarWidth ?? 0) > 0
      ? Math.max(Math.ceil(options!.rightSidebarWidth!) + 16, 304)
      : edgeOffset;

  const candidates: Array<{ pos: CopilotDockPosition; rect: RectLike }> = [
    {
      pos: "bottom-left",
      rect: {
        left: edgeOffset,
        right: edgeOffset + fabSize.width,
        top: viewport.height - bottomOffset - fabSize.height,
        bottom: viewport.height - bottomOffset,
      },
    },
    {
      pos: "top-left",
      rect: {
        left: edgeOffset,
        right: edgeOffset + fabSize.width,
        top: isDesktop ? 64 : 10,
        bottom: (isDesktop ? 64 : 10) + fabSize.height,
      },
    },
    {
      pos: "bottom-right",
      rect: {
        left: Math.max(edgeOffset, viewport.width - desktopSidebarInset - fabSize.width),
        right: Math.max(edgeOffset + fabSize.width, viewport.width - desktopSidebarInset),
        top: viewport.height - bottomOffset - fabSize.height,
        bottom: viewport.height - bottomOffset,
      },
    },
  ];

  for (const candidate of candidates) {
    const hits = protectedRects.some(target => rectsOverlap(candidate.rect, target));
    if (!hits) return candidate.pos;
  }
  return "top-left";
}

const PRINT_OR_EXPORT_ACTION_RE =
  /طباعة|PDF|Word|تصدير|حفظ|حذف|مشاركة|اعتماد|المساعد الذكي|المفضلة|إضافة|رفع|إنشاء|التالي/i;

const ARABIC_ROUTE_LABELS: ReadonlyArray<[RegExp, string]> = [
  [/^\/$/, "الصفحة الرئيسية"],
  [/^\/forms/, "النماذج والتقارير الرسمية"],
  [/^\/evidence/, "مكتبة الشواهد والأصول"],
  [/^\/performance-evidence/, "شواهد الأداء الوظيفي"],
  [/^\/portfolio/, "ملف الإنجاز المهني"],
  [/^\/studio/, "استوديو المعلم"],
  [/^\/grade-analysis/, "تحليل النتائج والدرجات"],
  [/^\/school-hub/, "مركز إدارة المدرسة"],
  [/^\/reviews/, "المراجعات والاعتمادات"],
  [/^\/work/, "أعمالي"],
  [/^\/self-evaluation/, "التقويم الذاتي المدرسي"],
  [/^\/notifications/, "الإشعارات والتنبيهات"],
  [/^\/discovery/, "لوحة الأدوار"],
  [/^\/catalog/, "مكتبة الأدوات"],
  [/^\/account/, "الحساب والمدرسة"],
];

function formatArabicRouteLabel(path: string): string {
  for (const [pattern, label] of ARABIC_ROUTE_LABELS) {
    if (pattern.test(path)) return label;
  }
  return "مساحة العمل";
}

export default function SersCopilotDrawer() {
  const [location, navigate] = useLocation();
  const { isAuthenticated } = useAuth();
  const roleTitle = useUserStore(s => s.profile.jobTitle || "معلم");
  const [open, setOpen] = useState(false);
  const [dock, setDock] = useState<CopilotDockPosition>("bottom-left");
  const [hasDesktopSidebar, setHasDesktopSidebar] = useState(false);
  const [question, setQuestion] = useState("");
  const [reply, setReply] = useState<{ answer?: string; actionSteps?: string[]; suggestedRoutes?: Array<{ label: string; path: string }> } | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const wasOpenRef = useRef(false);

  const copilotMut = trpc.studio.copilotAssist.useMutation();

  useEffect(() => {
    if (open) {
      closeRef.current?.focus();
    } else if (wasOpenRef.current) {
      triggerRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }
      if (event.key === "Tab" && drawerRef.current) {
        const focusables = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(focusableSelector)).filter(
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
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // Avoid overlapping fixed report PDF/Share action buttons on /work/:id/report
  const isReportEditorPath = /^\/work\/\d+\/report(?:\/|$)/.test(location);
  const isHidden =
    !isAuthenticated ||
    location.startsWith("/output/") ||
    location === "/login" ||
    location === "/register" ||
    isReportEditorPath;

  useEffect(() => {
    if (isHidden || open || typeof window === "undefined") return;
    let rafId = 0;

    const evaluateDock = () => {
      rafId = 0;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // On mobile screens (<1024px) where AppSidebar reserves a 64px top strip,
      // check ALL visible interactive buttons, form controls, and primary cards so
      // the floating pill NEVER covers any Print/Save/Delete button, input, or card.
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>(
          "[data-sers-print-action='true'], [data-testid^='home-catalog-item-'], button, a[href], input:not([type='hidden']):not(.sr-only), textarea, select",
        ),
      );
      const protectedRects: RectLike[] = [];
      for (const el of candidates) {
        if (el.dataset.sersCopilotFab === "true" || el.closest("[data-sers-floating='true']")) {
          continue;
        }
        const tag = el.tagName.toLowerCase();
        const isFormControl = tag === "input" || tag === "textarea" || tag === "select";
        const isCatalogCard = Boolean(el.dataset.testid?.startsWith("home-catalog-item-"));
        const label = `${el.getAttribute("aria-label") || ""} ${el.innerText || ""}`;
        if (
          !isFormControl &&
          !isCatalogCard &&
          el.dataset.sersPrintAction !== "true" &&
          !PRINT_OR_EXPORT_ACTION_RE.test(label)
        ) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1 || rect.bottom < 0 || rect.top > vh) {
          continue;
        }
        protectedRects.push({
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        });
      }
      const fabRect = triggerRef.current?.getBoundingClientRect();
      const sidebarEl = document.getElementById("sers-sidebar");
      const hasMobileTopHeaderLane = vw < 1024 && Boolean(sidebarEl);
      if (hasMobileTopHeaderLane) {
        setHasDesktopSidebar(false);
        // Dedicated 64px mobile header lane (top-2.5 left-3 opposite hamburger at top-2.5 right-3)
        // keeps the FAB 100% clear of every card, button, and input while scrolling.
        setDock(prev => (prev === "top-left" ? prev : "top-left"));
        return;
      }
      const layoutVw = document.documentElement.clientWidth || vw;
      const sidebarRect = vw >= 1024 && sidebarEl ? sidebarEl.getBoundingClientRect() : null;
      const desktopSidebarWidth = detectVisibleDesktopRightSidebarWidth({
        innerWidth: vw,
        clientWidth: layoutVw,
        sidebarRect,
      });
      setHasDesktopSidebar(desktopSidebarWidth > 0);
      if (desktopSidebarWidth > 0 && sidebarRect) {
        protectedRects.push({
          left: sidebarRect.left,
          right: sidebarRect.right,
          top: sidebarRect.top,
          bottom: sidebarRect.bottom,
        });
      }
      const nextDock = pickNonOverlappingCopilotDock(
        { width: layoutVw, height: vh },
        protectedRects,
        fabRect && fabRect.width > 10
          ? { width: fabRect.width, height: fabRect.height }
          : { width: 124, height: 44 },
        { rightSidebarWidth: desktopSidebarWidth, isDesktop: vw >= 1024 },
      );
      setDock(prev => (prev === nextDock ? prev : nextDock));
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(evaluateDock);
    };

    schedule();
    const observer = new MutationObserver(schedule);
    const mainRoot = document.getElementById("sers-main-content") ?? document.body;
    observer.observe(mainRoot, { childList: true, subtree: true });
    const t1 = window.setTimeout(schedule, 150);
    const t2 = window.setTimeout(schedule, 500);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [isHidden, open, location]);

  if (isHidden) {
    return null;
  }

  const dockPositionClass =
    dock === "top-left"
      ? "top-2.5 left-3 bottom-auto lg:top-auto lg:bottom-5 lg:left-5"
      : dock === "bottom-right"
        ? hasDesktopSidebar
          ? "bottom-20 right-3 left-auto lg:bottom-6 lg:right-[19rem]"
          : "bottom-20 right-3 left-auto lg:bottom-6"
        : "bottom-20 left-3 lg:bottom-5 lg:left-5";

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setErrorMsg("");
    try {
      const res = await copilotMut.mutateAsync({
        roleTitle,
        currentPath: location,
        question: question.trim(),
      });
      setReply(res.reply as any);
    } catch (err: any) {
      setErrorMsg(err?.message || "المساعد الذكي غير متاح حالياً");
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-sers-floating="true"
        data-sers-copilot-fab="true"
        data-copilot-dock={dock}
        onClick={() => setOpen(true)}
        aria-label="افتح مساعد سيرس الذكي"
        aria-expanded={open}
        className={`no-print fixed z-[45] inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-full bg-teal-700 px-3.5 py-2 text-xs font-bold text-white shadow-lg transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 ${dockPositionClass}`}
      >
        <Sparkles className="h-4 w-4 shrink-0" />
        <span>مساعد سيرس</span>
      </button>

      {open && (
        <>
          <div
            className="no-print fixed inset-0 z-[69] bg-slate-950/30 backdrop-blur-[1px]"
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <aside
            ref={drawerRef}
            dir="rtl"
            role="dialog"
            aria-modal="true"
            aria-label="مساعد سيرس السياقي"
            data-sers-floating="true"
            className="no-print fixed inset-y-0 left-0 z-[70] flex w-full max-w-md flex-col border-r border-slate-200 bg-white shadow-2xl"
          >
          <div className="flex items-center justify-between border-b border-slate-200 bg-teal-700 px-4 py-3.5 text-white">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="h-5 w-5 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-black truncate">مساعد سيرس السياقي</h2>
                <p className="text-[11px] text-teal-100 truncate">الدور: {roleTitle} · القسم: {formatArabicRouteLabel(location)}</p>
              </div>
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={() => setOpen(false)}
              aria-label="إغلاق مساعد سيرس"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              اسألني عن شواهد الأداء الوظيفي، تحضير الدروس، تقويم ETEC، أو اطلب توجيهك للأداة الأنسب داخل المنصة.
            </div>

            {errorMsg && (
              <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                {errorMsg}
              </div>
            )}

            {reply && (
              <div className="space-y-3 rounded-2xl border border-teal-200 bg-teal-50/40 p-4 text-sm">
                <p className="leading-7 text-slate-900">{reply.answer}</p>
                {Array.isArray(reply.actionSteps) && reply.actionSteps.length > 0 && (
                  <ul className="list-disc space-y-1 pr-5 text-xs text-slate-700">
                    {reply.actionSteps.map((st, idx) => <li key={idx}>{st}</li>)}
                  </ul>
                )}
                {Array.isArray(reply.suggestedRoutes) && reply.suggestedRoutes.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {reply.suggestedRoutes.map((r, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => { setOpen(false); navigate(r.path); }}
                        className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800"
                      >
                        <span>{r.label}</span>
                        <ArrowUpLeft className="h-3.5 w-3.5" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <form onSubmit={ask} className="border-t border-slate-200 p-3">
            <div className="flex gap-2">
              <input
                value={question}
                onChange={e => setQuestion(e.target.value)}
                aria-label="سؤالك لمساعد سيرس"
                placeholder="اكتب سؤالك هنا..."
                className="min-h-11 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
              />
              <Button
                type="submit"
                aria-label="إرسال السؤال"
                className="min-h-11 min-w-11"
                disabled={copilotMut.isPending || !question.trim()}
              >
                {copilotMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
          </form>
          </aside>
        </>
      )}
    </>
  );
}

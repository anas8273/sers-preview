import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  Activity,
  Award,
  BookOpen,
  Building2,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  FolderCheck,
  HeartHandshake,
  Loader2,
  LogIn,
  Search,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Wrench,
  X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { isCommandPaletteBlockedRoute } from "@/components/WorkspaceShell";

export { isCommandPaletteBlockedRoute };

const BIDI_MARKS_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const ARABIC_TASHKEEL_AND_TATWEEL_RE =
  /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7-\u06E8\u06EA-\u06ED]/g;
const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_INDIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/**
 * Client-side Arabic normalization mirroring `search.global` so instant fallback
 * filtering matches Alef variants, Taa Marbuta, Alef Maqsura, diacritics, and digits.
 */
export function normalizeArabicCommandQuery(input: string): string {
  if (typeof input !== "string" || !input) return "";
  return input
    .normalize("NFKC")
    .replace(BIDI_MARKS_RE, "")
    .replace(ARABIC_TASHKEEL_AND_TATWEEL_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[٠-٩]/g, (ch) => String(ARABIC_INDIC_DIGITS.indexOf(ch)))
    .replace(/[۰-۹]/g, (ch) => String(EXTENDED_ARABIC_INDIC_DIGITS.indexOf(ch)))
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export type PaletteItemKind = "work_item" | "smart_doc" | "official_form" | "route";

export interface PaletteResultItem {
  id: string;
  kind: PaletteItemKind;
  titleAr: string;
  subtitleAr: string;
  route: string;
  badgeAr: string;
}

const FALLBACK_QUICK_ITEMS: readonly PaletteResultItem[] = [
  {
    id: "quick:studio",
    kind: "route",
    titleAr: "استوديو المعلم الذكي (تحضير، أوراق عمل، PPTX، صوت)",
    subtitleAr: "إعداد الدروس وأوراق العمل والعروض التعليمية",
    route: "/studio",
    badgeAr: "الأدوات الذكية",
  },
  {
    id: "quick:school-hub",
    kind: "route",
    titleAr: "مركز إدارة المدرسة التنفيذي (التعاميم، اللجان الـ 12، الاستئذان)",
    subtitleAr: "إدارة اللجان والتعاميم والتشغيل المدرسي اليومي",
    route: "/school-hub",
    badgeAr: "إدارة المدرسة",
  },
  {
    id: "quick:official-forms",
    kind: "route",
    titleAr: "النماذج والاستوديو الرسمي (75 وثيقة ذكية)",
    subtitleAr: "النماذج الرسمية A4 والتقارير بالترويسة والختم",
    route: "/official-forms",
    badgeAr: "النماذج الرسمية",
  },
  {
    id: "quick:assistant",
    kind: "route",
    titleAr: "مساعد التقارير الذكي",
    subtitleAr: "إنشاء مسودة تقرير احترافي انطلاقًا من مدخلاتك",
    route: "/assistant",
    badgeAr: "الأدوات الذكية",
  },
  {
    id: "quick:self-evaluation",
    kind: "route",
    titleAr: "التقويم الذاتي المدرسي وخطط التحسين (ETEC)",
    subtitleAr: "مؤشرات هيئة تقويم التعليم ورفع التقرير الخارجي",
    route: "/self-evaluation",
    badgeAr: "التقويم الذاتي",
  },
  {
    id: "quick:work",
    kind: "route",
    titleAr: "أعمالي وتقاريري وسحابة النسخ الرسمية",
    subtitleAr: "جميع التقارير والملفات والنسخ المعتمدة",
    route: "/work",
    badgeAr: "الأعمال",
  },
  {
    id: "quick:evidence",
    kind: "route",
    titleAr: "مكتبة الشواهد وبطاقة الأداء الوظيفي",
    subtitleAr: "توثيق الشواهد وربطها بمعايير وزارة التعليم",
    route: "/evidence",
    badgeAr: "الشواهد",
  },
  {
    id: "quick:portfolio",
    kind: "route",
    titleAr: "ملف الإنجاز التفاعلي (QR + PIN)",
    subtitleAr: "بناء ملف إنجاز إلكتروني قابل للطباعة والمشاركة",
    route: "/portfolio",
    badgeAr: "الشواهد",
  },
  {
    id: "quick:leadership",
    kind: "route",
    titleAr: "القيادة المدرسية وجداول الانتظار والمناوبة",
    subtitleAr: "وحدات القيادة والإشراف والتشغيل المدرسي",
    route: "/modules/leadership",
    badgeAr: "الأدوار الـ 14",
  },
  {
    id: "quick:diagnostics",
    kind: "route",
    titleAr: "التشخيص ونافس والاختبارات والشهادات",
    subtitleAr: "تحليل النتائج والخطط العلاجية والاختبارات",
    route: "/modules/diagnostics",
    badgeAr: "الأدوار الـ 14",
  },
  {
    id: "quick:specialist",
    kind: "route",
    titleAr: "التوجيه الطلابي والتربية الخاصة والطفولة والموهبة",
    subtitleAr: "سجلات التوجيه الطلابي والتخصصات المساندة",
    route: "/modules/specialist",
    badgeAr: "الأدوار الـ 14",
  },
  {
    id: "quick:support",
    kind: "route",
    titleAr: "المختبر ومصادر التعلم والتدريب والاتصالات الإدارية",
    subtitleAr: "وحدات الكادر المساند والخدمات المدرسية",
    route: "/modules/support",
    badgeAr: "الأدوار الـ 14",
  },
  {
    id: "quick:status",
    kind: "route",
    titleAr: "حالة المنصة والدعم الفني",
    subtitleAr: "متابعة جاهزية الخدمات وفتح تذاكر الدعم الفني",
    route: "/status",
    badgeAr: "الدعم",
  },
  {
    id: "quick:login",
    kind: "route",
    titleAr: "تسجيل الدخول المستقل",
    subtitleAr: "الدخول إلى مساحة العمل السحابية",
    route: "/login",
    badgeAr: "الحساب",
  },
  {
    id: "quick:register",
    kind: "route",
    titleAr: "إنشاء حساب جديد مجانًا",
    subtitleAr: "تسجيل حساب جديد للمعلمين والقيادات المدرسية",
    route: "/register",
    badgeAr: "الحساب",
  },
];

const KIND_SECTION_ORDER: readonly PaletteItemKind[] = [
  "work_item",
  "smart_doc",
  "official_form",
  "route",
];

const KIND_SECTION_TITLES: Record<PaletteItemKind, string> = {
  work_item: "أعمالي وتقاريري المحفوظة",
  smart_doc: "الوثائق الذكية (75 وثيقة)",
  official_form: "النماذج الرسمية A4",
  route: "مساحات العمل والأدوات",
};

function iconForResult(item: PaletteResultItem) {
  if (item.kind === "work_item") return FolderCheck;
  if (item.kind === "smart_doc") return Sparkles;
  if (item.kind === "official_form") return FileSpreadsheet;
  if (item.route.startsWith("/school-hub") || item.route.startsWith("/modules/leadership")) {
    return Building2;
  }
  if (item.route.startsWith("/self-evaluation")) return ShieldCheck;
  if (item.route.startsWith("/evidence") || item.route.startsWith("/performance-evidence")) {
    return Award;
  }
  if (item.route.startsWith("/portfolio")) return BookOpen;
  if (item.route.startsWith("/modules/diagnostics")) return ClipboardCheck;
  if (item.route.startsWith("/modules/specialist")) return HeartHandshake;
  if (item.route.startsWith("/modules/support")) return Wrench;
  if (item.route.startsWith("/status")) return Activity;
  if (item.route === "/login") return LogIn;
  if (item.route === "/register") return UserPlus;
  return FileText;
}

export default function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [location, navigate] = useLocation();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const listboxId = useId();
  const titleId = useId();
  const blocked = isCommandPaletteBlockedRoute(location);

  // Immediately close palette if user enters a blocked exam route
  useEffect(() => {
    if (blocked && open) {
      setOpen(false);
    }
  }, [blocked, open]);

  // 200ms debounce before querying `trpc.search.global`
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Global Ctrl+K / Cmd+K shortcut + custom open event (strictly blocked on exam routes!)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (isCommandPaletteBlockedRoute(location)) {
          return;
        }
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    const onCustomOpen = () => {
      if (isCommandPaletteBlockedRoute(location)) {
        return;
      }
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("sers:open-command-palette", onCustomOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("sers:open-command-palette", onCustomOpen);
    };
  }, [location]);

  // Synchronize native <dialog> showModal() / close() lifecycle (Modern Web Guidance: dialog)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !blocked) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
      setActiveIndex(0);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else if (dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [open, blocked]);

  const searchQuery = trpc.search.global.useQuery(
    { query: debouncedQuery, limit: 24 },
    {
      enabled: open && !blocked,
      placeholderData: (prev) => prev,
      staleTime: 15_000,
    },
  );

  // Instant normalized client fallback when server search hasn't returned yet or failed
  const fallbackItems = useMemo(() => {
    const normalized = normalizeArabicCommandQuery(query);
    if (!normalized) return FALLBACK_QUICK_ITEMS;
    const tokens = normalized.split(" ").filter(Boolean);
    return FALLBACK_QUICK_ITEMS.filter((item) => {
      const hay = normalizeArabicCommandQuery(
        `${item.titleAr} ${item.subtitleAr} ${item.badgeAr} ${item.route}`,
      );
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [query]);

  const items: readonly PaletteResultItem[] = useMemo(() => {
    if (searchQuery.data && Array.isArray(searchQuery.data.items)) {
      return searchQuery.data.items;
    }
    return fallbackItems;
  }, [searchQuery.data, fallbackItems]);

  const groupedSections = useMemo(() => {
    const map = new Map<PaletteItemKind, PaletteResultItem[]>();
    for (const item of items) {
      const bucket = map.get(item.kind) ?? [];
      bucket.push(item);
      map.set(item.kind, bucket);
    }
    const sections: Array<{
      kind: PaletteItemKind;
      title: string;
      items: Array<{ item: PaletteResultItem; flatIndex: number }>;
    }> = [];
    let flatIndex = 0;
    for (const kind of KIND_SECTION_ORDER) {
      const bucket = map.get(kind);
      if (!bucket || bucket.length === 0) continue;
      sections.push({
        kind,
        title: KIND_SECTION_TITLES[kind],
        items: bucket.map((item) => ({ item, flatIndex: flatIndex++ })),
      });
    }
    return sections;
  }, [items]);

  const flatItems = useMemo(
    () => groupedSections.flatMap((section) => section.items.map((entry) => entry.item)),
    [groupedSections],
  );

  // Clamp active highlight index whenever results change
  useEffect(() => {
    if (flatItems.length === 0) {
      setActiveIndex(0);
    } else if (activeIndex >= flatItems.length) {
      setActiveIndex(0);
    }
  }, [flatItems.length, activeIndex]);

  // Keep highlighted option scrolled into view during keyboard navigation
  useEffect(() => {
    if (!open || flatItems.length === 0) return;
    const activeOption = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${activeIndex}"]`,
    );
    activeOption?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, open, flatItems.length]);

  const closePalette = () => {
    setOpen(false);
    setQuery("");
    setDebouncedQuery("");
    setActiveIndex(0);
  };

  const selectItem = (item: PaletteResultItem) => {
    closePalette();
    navigate(item.route);
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatItems.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
      return;
    }
    if (event.key === "Home") {
      if (flatItems.length > 0) {
        event.preventDefault();
        setActiveIndex(0);
      }
      return;
    }
    if (event.key === "End") {
      if (flatItems.length > 0) {
        event.preventDefault();
        setActiveIndex(flatItems.length - 1);
      }
      return;
    }
    if (event.key === "Enter") {
      const selected = flatItems[activeIndex];
      if (selected) {
        event.preventDefault();
        selectItem(selected);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closePalette();
    }
  };

  const pointerDownOutsideRef = useRef(false);

  const isPointOutsideDialog = (clientX: number, clientY: number): boolean => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  };

  const handleDialogPointerDown = (event: React.PointerEvent<HTMLDialogElement>) => {
    pointerDownOutsideRef.current = isPointOutsideDialog(event.clientX, event.clientY);
  };

  const handleDialogPointerUp = (event: React.PointerEvent<HTMLDialogElement>) => {
    if (
      pointerDownOutsideRef.current &&
      isPointOutsideDialog(event.clientX, event.clientY)
    ) {
      closePalette();
    }
    pointerDownOutsideRef.current = false;
  };

  if (blocked) return null;

  const activeItem = flatItems[activeIndex];
  const activeOptionId = activeItem ? `${listboxId}-opt-${activeIndex}` : undefined;
  const isInitialLoading = searchQuery.isLoading && !searchQuery.data && Boolean(debouncedQuery);

  return (
    <dialog
      ref={dialogRef}
      dir="rtl"
      aria-labelledby={titleId}
      data-testid="command-palette-dialog"
      {...({ closedby: "any" } as Record<string, unknown>)}
      onCancel={(event) => {
        event.preventDefault();
        closePalette();
      }}
      onClose={() => {
        if (open) {
          closePalette();
        }
      }}
      onPointerDown={handleDialogPointerDown}
      onPointerUp={handleDialogPointerUp}
      className="no-print m-auto mt-16 w-[min(42rem,calc(100vw-2rem))] max-w-none overflow-hidden rounded-2xl border border-slate-200/90 bg-white p-0 text-right shadow-2xl backdrop:bg-slate-950/50 backdrop:backdrop-blur-xs open:flex open:flex-col"
      style={{ overscrollBehavior: "contain" }}
    >
      {open && (
        <div className="flex flex-col" onClick={(e) => e.stopPropagation()}>
          <h2 id={titleId} className="sr-only">
            البحث السريع في منصة سيرس
          </h2>

          {/* Search Combobox Input Row */}
          <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5">
            {searchQuery.isFetching ? (
              <Loader2 className="h-4.5 w-4.5 shrink-0 animate-spin text-[#0D5C46]" aria-hidden="true" />
            ) : (
              <Search className="h-4.5 w-4.5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
            )}

            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleInputKeyDown}
              role="combobox"
              aria-label="ابحث في الوثائق والنماذج والأعمال والمساحات"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-activedescendant={activeOptionId}
              data-testid="command-palette-input"
              placeholder="ابحث عن نموذج رسمي، وثيقة ذكية، تقرير محفوظ، أو مساحة عمل..."
              className="min-h-11 w-full bg-transparent text-sm font-medium text-slate-900 outline-none placeholder:text-slate-500"
            />

            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setDebouncedQuery("");
                  setActiveIndex(0);
                  inputRef.current?.focus();
                }}
                aria-label="مسح نص البحث"
                className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={closePalette}
              aria-label="إغلاق البحث السريع"
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Polite debounced result-count live region */}
          <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {!searchQuery.isFetching &&
              (flatItems.length === 0
                ? "لا توجد نتائج مطابقة"
                : `تم العثور على ${flatItems.length} نتيجة`)}
          </div>

          {/* Results Listbox */}
          <div
            id={listboxId}
            ref={listRef}
            role="listbox"
            aria-label="نتائج البحث السريع"
            className="max-h-[min(26rem,62dvh)] overflow-y-auto p-2.5"
          >
            {isInitialLoading ? (
              <div className="space-y-2 p-2" aria-busy="true">
                {[1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className="h-12 w-full animate-pulse rounded-xl bg-slate-100"
                  />
                ))}
              </div>
            ) : flatItems.length === 0 ? (
              <div className="px-4 py-10 text-center">
                <p className="text-sm font-bold text-slate-800">لا توجد نتائج مطابقة لبحثك</p>
                <p className="mt-1 text-xs text-slate-600">
                  جرّب كلمات مفتاحية عربية مثل: «شهادة»، «إقرار»، «التقويم الذاتي»، أو «تقرير».
                </p>
              </div>
            ) : (
              groupedSections.map((section) => (
                <div key={section.kind} role="group" aria-label={section.title} className="mb-2 last:mb-0">
                  <div className="px-2.5 py-1.5 text-[11px] font-extrabold tracking-wide text-slate-500">
                    {section.title}
                  </div>
                  <div className="space-y-0.5">
                    {section.items.map(({ item, flatIndex }) => {
                      const Icon = iconForResult(item);
                      const isSelected = flatIndex === activeIndex;
                      return (
                        <button
                          key={item.id}
                          id={`${listboxId}-opt-${flatIndex}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          data-palette-index={flatIndex}
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={() => selectItem(item)}
                          className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
                            isSelected
                              ? "bg-[#0D5C46]/10 text-[#083D2E] ring-1 ring-[#0D5C46]/20"
                              : "text-slate-800 hover:bg-slate-50"
                          }`}
                        >
                          <span
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                              isSelected
                                ? "bg-[#0D5C46] text-white"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold leading-snug">
                              {item.titleAr}
                            </span>
                            {item.subtitleAr && (
                              <span className="mt-0.5 block truncate text-xs text-slate-600">
                                {item.subtitleAr}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 rounded-lg border border-slate-200/90 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-700">
                            {item.badgeAr}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Keyboard Navigation Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/90 px-4 py-2 text-[11px] text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <kbd dir="ltr" className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px]">
                  ↑↓
                </kbd>
                <span>للتنقل</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd dir="ltr" className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px]">
                  Enter
                </kbd>
                <span>للفتح</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd dir="ltr" className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px]">
                  Esc
                </kbd>
                <span>للإغلاق</span>
              </span>
            </div>
            <span className="font-semibold text-[#0D5C46]">
              بحث عربي موحّد (75 وثيقة + النماذج + أعمالك)
            </span>
          </div>
        </div>
      )}
    </dialog>
  );
}

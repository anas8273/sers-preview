/**
 * SERS v8.1-S8 (`C-02` / `KS-03` / `C-08`) — Zero-Login Dynamic QR Portfolio Viewer
 * Features:
 *   - 3 switchable view modes (`تنفيذي | معرض بطاقات | خط زمني`)
 *   - Live QR scan counter badge
 *   - YouTube QR video section
 *   - Cumulative multi-year badge
 *   - `١٢٣ ⇄ 123` numeral mode toggle
 *   - Mobile-safe hero stacking & crisp print view
 */
import { useMemo, useState } from "react";
import {
  Award,
  Building2,
  CalendarRange,
  CheckCircle2,
  Clock,
  Eye,
  LayoutGrid,
  Layers,
  ListChecks,
  Printer,
  QrCode,
  ShieldCheck,
  Youtube,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { generateQRDataURL } from "@/lib/qr-utils";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  buildPublicPortfolioUrl,
  buildYouTubeCanonicalUrl,
  formatToolkitCount,
  formatToolkitNumber,
  formatToolkitPercent,
  formatToolkitText,
  parseYouTubeVideoId,
} from "./toolkit-formatters";
import type { PortfolioShareViewMode, PublicPortfolioShareData } from "./toolkit-ui-types";

export const PORTFOLIO_VIEW_MODES: readonly {
  id: PortfolioShareViewMode;
  labelAr: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "executive", labelAr: "تنفيذي", icon: ListChecks },
  { id: "gallery", labelAr: "معرض بطاقات", icon: LayoutGrid },
  { id: "timeline", labelAr: "خط زمني", icon: Clock },
] as const;

export interface PublicPortfolioViewerProps {
  data: PublicPortfolioShareData;
  initialViewMode?: PortfolioShareViewMode;
  initialNumeralMode?: NumeralMode;
}

export function PublicPortfolioViewer({
  data,
  initialViewMode,
  initialNumeralMode = "arabic_indic",
}: PublicPortfolioViewerProps) {
  const [viewMode, setViewMode] = useState<PortfolioShareViewMode>(
    initialViewMode ?? data.defaultViewMode ?? "executive",
  );
  const [numeralMode, setNumeralMode] = useState<NumeralMode>(initialNumeralMode);

  const shareUrl = useMemo(() => buildPublicPortfolioUrl(data.token), [data.token]);
  const portfolioQr = useMemo(() => {
    try {
      return generateQRDataURL(shareUrl, 4);
    } catch {
      return null;
    }
  }, [shareUrl]);

  const youtubeCanonical = useMemo(
    () => (data.youtubeUrl ? buildYouTubeCanonicalUrl(data.youtubeUrl) : null),
    [data.youtubeUrl],
  );
  const youtubeVideoId = useMemo(
    () => (data.youtubeUrl ? parseYouTubeVideoId(data.youtubeUrl) : null),
    [data.youtubeUrl],
  );
  const youtubeQr = useMemo(() => {
    if (!youtubeCanonical) return null;
    try {
      return generateQRDataURL(youtubeCanonical, 4);
    } catch {
      return null;
    }
  }, [youtubeCanonical]);

  const groupedByYear = useMemo(() => {
    const map = new Map<string, typeof data.evidences>();
    for (const ev of data.evidences) {
      const yr = ev.academicYearLabel || "1448هـ";
      const list = map.get(yr) ?? [];
      list.push(ev);
      map.set(yr, list);
    }
    return Array.from(map.entries());
  }, [data.evidences]);

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="public-portfolio-share-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-16 pt-16 sm:px-6 lg:pt-6 print:bg-white print:p-0"
    >
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6 print:rounded-none print:border print:shadow-none">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  ملف إنجاز موثّق عبر QR • بدون تسجيل دخول
                </span>
                <span
                  data-testid="public-portfolio-scan-badge"
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/60 px-3 py-1 text-xs font-black text-emerald-100"
                >
                  <Eye className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                  عدّاد المسحات الحي: {formatToolkitCount(data.scanCount, "scan", numeralMode)}
                </span>
                {data.isCumulativeMultiYear && (
                  <span
                    data-testid="public-portfolio-cumulative-badge"
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#C8A24B] px-3 py-1 text-xs font-black text-[#1A1404]"
                  >
                    <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    ملف تراكمي ({formatToolkitCount(data.yearsIncluded.length, "year", numeralMode)})
                  </span>
                )}
              </div>

              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                {formatToolkitText(data.titleAr, numeralMode)}
              </h1>

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold text-emerald-100">
                <span>{data.ownerNameAr}</span>
                <span>• {data.roleTitleAr}</span>
                <span className="inline-flex items-center gap-1">
                  <Building2 className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                  {data.schoolNameAr}
                </span>
                {data.educationDirectorateAr && <span>• {data.educationDirectorateAr}</span>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0 print:hidden">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              <button
                type="button"
                data-testid="public-portfolio-print-btn"
                onClick={() => {
                  if (typeof window !== "undefined") window.print();
                }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 text-xs font-black text-white transition hover:bg-white/20"
              >
                <Printer className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                طباعة / حفظ PDF
              </button>
            </div>
          </div>

          {/* Summary KPI strip */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4">
            <div className="rounded-2xl bg-white/10 p-3">
              <p className="text-[11px] font-bold text-emerald-100">مؤشر الجاهزية العام</p>
              <p className="mt-1 text-lg font-black text-[#F3DFA2]">
                {formatToolkitPercent(data.overallScorePercent, numeralMode)}
              </p>
            </div>
            <div className="rounded-2xl bg-white/10 p-3">
              <p className="text-[11px] font-bold text-emerald-100">المعايير المغطاة</p>
              <p className="mt-1 text-lg font-black text-white">
                {formatToolkitNumber(data.standardsCoveredCount, numeralMode)} /{" "}
                {formatToolkitNumber(data.standardsTotalCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-2xl bg-white/10 p-3">
              <p className="text-[11px] font-bold text-emerald-100">إجمالي الشواهد</p>
              <p className="mt-1 text-lg font-black text-white">
                {formatToolkitCount(data.evidences.length, "evidence", numeralMode)}
              </p>
            </div>
            <div className="rounded-2xl bg-white/10 p-3">
              <p className="text-[11px] font-bold text-emerald-100">الأعوام المشمولة</p>
              <p className="mt-1 text-xs font-black text-[#F3DFA2]">
                {formatToolkitText(data.yearsIncluded.join(" • ") || "1448هـ", numeralMode)}
              </p>
            </div>
          </div>
        </header>

        {/* View Mode Switcher Bar (تنفيذي | معرض بطاقات | خط زمني) */}
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs sm:flex-row sm:items-center sm:justify-between print:hidden">
          <div
            role="tablist"
            aria-label="طرق عرض ملف الإنجاز"
            className="flex flex-wrap gap-1.5"
          >
            {PORTFOLIO_VIEW_MODES.map((m) => {
              const Icon = m.icon;
              const isSelected = viewMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`portfolio-view-tab-${m.id}`}
                  onClick={() => setViewMode(m.id)}
                  className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-4 text-xs font-black transition ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs"
                      : "bg-slate-50 text-slate-700 hover:bg-emerald-50 hover:text-[#0D5C46]"
                  }`}
                >
                  <Icon className={`h-4 w-4 ${isSelected ? "text-[#F3DFA2]" : "text-slate-500"}`} aria-hidden="true" />
                  <span>{m.labelAr}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
            <QrCode className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
            <span>عرض تفاعلي حي قابل للطباعة</span>
          </div>
        </div>

        {/* View Mode 1: Executive (تنفيذي) */}
        {viewMode === "executive" && (
          <section
            data-testid="portfolio-view-executive"
            aria-label="العرض التنفيذي لملف الإنجاز"
            className="space-y-4"
          >
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
              <h2 className="text-base font-black text-slate-950">
                الملخص التنفيذي للشواهد والمعايير المعتمدة
              </h2>
              <div className="mt-3 divide-y divide-slate-100">
                {data.evidences.map((ev, idx) => (
                  <div
                    key={ev.id}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#0D5C46] px-2 text-[11px] font-black text-white">
                          {formatToolkitNumber(idx + 1, numeralMode)}
                        </span>
                        <h3 className="text-sm font-black text-slate-950">
                          {formatToolkitText(ev.titleAr, numeralMode)}
                        </h3>
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                          {ev.standardTitleAr}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-6 text-slate-700">
                        {formatToolkitText(ev.summaryAr, numeralMode)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
                      <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-amber-900">
                        {formatToolkitText(ev.academicYearLabel, numeralMode)}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-[#0D5C46]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        موثّق
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* View Mode 2: Cards Gallery (معرض بطاقات) */}
        {viewMode === "gallery" && (
          <section
            data-testid="portfolio-view-gallery"
            aria-label="معرض بطاقات الشواهد"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            {data.evidences.map((ev) => (
              <article
                key={ev.id}
                className="flex flex-col justify-between rounded-2xl border border-[#C8A24B]/35 bg-white p-4 shadow-xs"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-[#0D5C46]">
                      <Award className="h-3 w-3 text-[#C8A24B]" aria-hidden="true" />
                      {ev.categoryAr}
                    </span>
                    <span className="text-[11px] font-bold text-slate-500">
                      {formatToolkitText(ev.academicYearLabel, numeralMode)}
                    </span>
                  </div>
                  <h3 className="mt-2.5 text-sm font-black text-slate-950">
                    {formatToolkitText(ev.titleAr, numeralMode)}
                  </h3>
                  <p className="mt-1 text-[11px] font-bold text-[#0D5C46]">{ev.standardTitleAr}</p>
                  <p className="mt-2 text-xs leading-6 text-slate-700">
                    {formatToolkitText(ev.summaryAr, numeralMode)}
                  </p>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] font-bold text-slate-500">
                  <span>{formatToolkitText(ev.dateLabelAr, numeralMode)}</span>
                  {ev.verifiedCode && (
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-700">
                      {ev.verifiedCode}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </section>
        )}

        {/* View Mode 3: Timeline (خط زمني) */}
        {viewMode === "timeline" && (
          <section
            data-testid="portfolio-view-timeline"
            aria-label="الخط الزمني التراكمي للشواهد"
            className="space-y-4"
          >
            {groupedByYear.map(([yearLabel, items]) => (
              <div
                key={yearLabel}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
              >
                <div className="mb-3 flex items-center gap-2">
                  <CalendarRange className="h-4 w-4 text-[#C8A24B]" aria-hidden="true" />
                  <h2 className="text-sm font-black text-[#0D5C46]">
                    العام الدراسي {formatToolkitText(yearLabel, numeralMode)} —{" "}
                    {formatToolkitCount(items.length, "evidence", numeralMode)}
                  </h2>
                </div>
                <ol className="space-y-3 border-r-2 border-[#C8A24B]/60 pr-4">
                  {items.map((ev) => (
                    <li key={ev.id} className="relative rounded-xl border border-slate-200 bg-[#F8FAF9] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-black text-slate-950">
                          {formatToolkitText(ev.titleAr, numeralMode)}
                        </h3>
                        <span className="text-[11px] font-bold text-slate-500">
                          {formatToolkitText(ev.dateLabelAr, numeralMode)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] font-bold text-[#0D5C46]">{ev.standardTitleAr}</p>
                      <p className="mt-1 text-xs leading-6 text-slate-700">
                        {formatToolkitText(ev.summaryAr, numeralMode)}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </section>
        )}

        {/* YouTube Video QR + Dynamic Portfolio QR Footer */}
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {youtubeCanonical && (
            <div
              data-testid="public-portfolio-youtube-qr-section"
              className="flex items-center gap-4 rounded-2xl border border-rose-200 bg-white p-4 shadow-xs"
            >
              {youtubeQr && (
                <img
                  src={youtubeQr}
                  alt="رمز QR لفيديو ملف الإنجاز على يوتيوب"
                  className="h-24 w-24 shrink-0 rounded-xl border border-slate-200 p-1"
                />
              )}
              <div className="min-w-0 space-y-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-black text-rose-700">
                  <Youtube className="h-3.5 w-3.5" aria-hidden="true" />
                  فيديو تعريفي عبر QR (YouTube)
                </span>
                <h3 className="text-sm font-black text-slate-950">
                  {data.youtubeTitleAr || "عرض مرئي للمبادرات والشواهد"}
                </h3>
                <a
                  href={youtubeCanonical}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block truncate text-xs font-bold text-[#0D5C46] underline"
                  dir="ltr"
                >
                  {youtubeCanonical}
                </a>
                {youtubeVideoId && (
                  <p className="text-[11px] text-slate-500">
                    معرّف الفيديو: <span dir="ltr">{youtubeVideoId}</span>
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center gap-4 rounded-2xl border border-[#C8A24B]/40 bg-white p-4 shadow-xs">
            {portfolioQr && (
              <img
                src={portfolioQr}
                alt="رمز QR لملف الإنجاز التفاعلي"
                className="h-24 w-24 shrink-0 rounded-xl border border-slate-200 p-1"
              />
            )}
            <div className="min-w-0 space-y-1">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-black text-[#0D5C46]">
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                التحقق الديناميكي السريع
              </span>
              <h3 className="text-sm font-black text-slate-950">امسح الرمز للعودة للملف الحي</h3>
              <p className="text-xs leading-5 text-slate-600">
                يُحدَّث عدّاد المسحات تلقائيًا مع كل زيارة، ويصلح للطباعة على غلاف ملف الإنجاز الورقي.
              </p>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

/**
 * SERS v8.1-S8 (`KS-11`) — 100% FREE Zero-Login Saudi Viral Educator Tools Hub (`/tools`)
 * All 7 Interactive Free Tools in Crisp RTL Keyboard-Accessible Tabs:
 *   1. حاسبة الغياب 10% (لوائح التعليم السعودية)
 *   2. مطوية 6 أعمدة (وجهين) + تصدير PDF
 *   3. بطاقة «صباح الخير» (C-03)
 *   4. مولّد QR ورابط YouTube
 *   5. محوّل التاريخ الهجري ⇄ الميلادي (أم القرى)
 *   6. حاسبة النسبة الموزونة (الثانوية + القدرات + التحصيلي)
 *   7. منسّق أسماء الشهادات الجماعي
 * Plus Diriyah Emerald/Gold CTA strip to `/demo` & `/store`.
 */
import { useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowLeftRight,
  BookOpen,
  Calculator,
  CalendarDays,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  GraduationCap,
  Percent,
  QrCode,
  Sparkles,
  Store,
  Sun,
  Users,
  Youtube,
} from "lucide-react";
import { toast } from "sonner";
import { shortenSaudiName, type NumeralMode } from "@shared/arabic-plural";
import {
  calculateAttendance10Pct,
  calculateWeightedScore,
  convertGregorianToHijri,
  convertHijriToGregorian,
  createDefaultBrochure6Col,
  extractYouTubeVideoId,
  HIJRI_MONTH_NAMES_AR,
  normalizeYouTubeUrl,
  sanitizeCertificateNamesBatch,
  SAUDI_WEIGHTED_SCORE_PRESETS,
  type Brochure6ColDocument,
} from "@shared/teacher-toolkit-2026";
import { generateQRDataURL } from "@/lib/qr-utils";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { WhatsappCardsTab } from "./WhatsappCardsTab";
import {
  buildBrochure6PrintableHtml,
  downloadTextFile,
  formatToolkitCount,
  formatToolkitNumber,
  formatToolkitPercent,
  formatToolkitText,
  hasBrochureDiagnosticTerm,
  openPrintableHtmlWindow,
} from "./toolkit-formatters";
import type { ViralToolTabId } from "./toolkit-ui-types";

export interface ViralToolTabDef {
  readonly id: ViralToolTabId;
  readonly labelAr: string;
  readonly shortLabelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const VIRAL_TOOLS_TABS: readonly ViralToolTabDef[] = [
  { id: "absence-10", labelAr: "١. حاسبة الغياب 10%", shortLabelAr: "حاسبة 10%", icon: Percent },
  { id: "brochure-6", labelAr: "٢. مطوية 6 أعمدة (وجهين)", shortLabelAr: "مطوية 6 أعمدة", icon: BookOpen },
  { id: "good-morning", labelAr: "٣. بطاقة «صباح الخير»", shortLabelAr: "صباح الخير", icon: Sun },
  { id: "qr-youtube", labelAr: "٤. مولّد QR ورابط YouTube", shortLabelAr: "QR و YouTube", icon: QrCode },
  { id: "hijri-converter", labelAr: "٥. محوّل الهجري ⇄ الميلادي", shortLabelAr: "الهجري ⇄ الميلادي", icon: CalendarDays },
  { id: "weighted-ratio", labelAr: "٦. حاسبة النسبة الموزونة", shortLabelAr: "النسبة الموزونة", icon: GraduationCap },
  { id: "bulk-names", labelAr: "٧. منسّق أسماء الشهادات", shortLabelAr: "منسّق الأسماء", icon: Users },
] as const;

export interface ViralToolsHubContentProps {
  initialTool?: ViralToolTabId;
  initialNumeralMode?: NumeralMode;
  isExportingBrochurePdf?: boolean;
  onExportBrochurePdf?: (doc: Brochure6ColDocument) => void;
}

export function ViralToolsHubContent({
  initialTool = "absence-10",
  initialNumeralMode = "arabic_indic",
  isExportingBrochurePdf = false,
  onExportBrochurePdf,
}: ViralToolsHubContentProps) {
  const [, navigate] = useLocation();
  const [activeTool, setActiveTool] = useState<ViralToolTabId>(initialTool);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>(initialNumeralMode);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // ── Tool 1: 10% Absence Calculator ──
  const [totalSchoolDays, setTotalSchoolDays] = useState<number>(180);
  const [unexcusedAbsences, setUnexcusedAbsences] = useState<number>(7);
  const [excusedAbsences, setExcusedAbsences] = useState<number>(2);
  const absenceResult = useMemo(
    () =>
      calculateAttendance10Pct({
        totalSchoolDays,
        unexcusedAbsences,
        excusedAbsences,
      }),
    [totalSchoolDays, unexcusedAbsences, excusedAbsences],
  );

  // ── Tool 2: 6-Column Double-Sided Brochure ──
  const [brochureDoc, setBrochureDoc] = useState<Brochure6ColDocument>(() =>
    createDefaultBrochure6Col({
      titleAr: "مطوية الانضباط المدرسي والتفوق الدراسي",
      schoolName: "مدرسة الدرعية النموذجية",
      academicYear: "1448هـ",
    }),
  );

  function updateBrochurePanel(panelNumber: 1 | 2 | 3 | 4 | 5 | 6, field: "headingAr" | "bodyAr", value: string) {
    setBrochureDoc((prev) => ({
      ...prev,
      panels: prev.panels.map((p) => (p.panelNumber === panelNumber ? { ...p, [field]: value } : p)),
    }));
  }

  function handleExportBrochure() {
    if (hasBrochureDiagnosticTerm(brochureDoc)) {
      toast.error(
        "تنبيه PDPL: المطويات العامة مخصصة للتوعية التربوية غير التشخيصية فقط — يُرجى إزالة أي تشخيص طبي قبل التصدير.",
      );
      return;
    }
    if (onExportBrochurePdf) {
      onExportBrochurePdf({ ...brochureDoc, numeralMode });
      return;
    }
    const p = brochureDoc.panels;
    const html = buildBrochure6PrintableHtml({
      titleAr: brochureDoc.titleAr,
      subtitleAr: brochureDoc.subtitleAr ?? "",
      schoolNameAr: brochureDoc.schoolName,
      authorNameAr: brochureDoc.authorName ?? "فريق التوجيه والنشاط",
      themeColor: "#0D5C46",
      accentColor: "#C8A24B",
      panels: {
        frontCoverBody: p[0]?.bodyAr ?? "",
        backCoverContact: p[1]?.bodyAr ?? "",
        innerFlapSummary: p[2]?.bodyAr ?? "",
        insideCol1Title: p[3]?.headingAr ?? "",
        insideCol1Body: p[3]?.bodyAr ?? "",
        insideCol2Title: p[4]?.headingAr ?? "",
        insideCol2Body: p[4]?.bodyAr ?? "",
        insideCol3Title: p[5]?.headingAr ?? "",
        insideCol3Body: p[5]?.bodyAr ?? "",
      },
    });
    openPrintableHtmlWindow(html);
  }

  // ── Tool 4: QR & YouTube Link Generator ──
  const [qrInputText, setQrInputText] = useState<string>("https://youtu.be/dQw4w9WgXcQ");
  const [qrTitleAr, setQrTitleAr] = useState<string>("شرح الدرس التفاعلي — امسح الرمز للمشاهدة");
  const detectedYoutubeId = useMemo(() => extractYouTubeVideoId(qrInputText), [qrInputText]);
  const normalizedYoutubeUrl = useMemo(() => normalizeYouTubeUrl(qrInputText), [qrInputText]);
  const qrImageSrc = useMemo(() => {
    const payload = (normalizedYoutubeUrl || qrInputText).trim();
    if (!payload) return null;
    try {
      return generateQRDataURL(payload, 6);
    } catch {
      return null;
    }
  }, [qrInputText, normalizedYoutubeUrl]);

  // ── Tool 5: Hijri ⇄ Gregorian Converter ──
  const [gregIsoInput, setGregIsoInput] = useState<string>("2026-12-28");
  const [hijriYearInput, setHijriYearInput] = useState<number>(1448);
  const [hijriMonthInput, setHijriMonthInput] = useState<number>(7);
  const [hijriDayInput, setHijriDayInput] = useState<number>(19);
  const [hijriOffset, setHijriOffset] = useState<number>(0);

  const gToHResult = useMemo(() => {
    try {
      return convertGregorianToHijri(gregIsoInput, hijriOffset);
    } catch {
      return null;
    }
  }, [gregIsoInput, hijriOffset]);

  const hToGResult = useMemo(() => {
    try {
      return convertHijriToGregorian(hijriYearInput, hijriMonthInput, hijriDayInput, hijriOffset);
    } catch {
      return null;
    }
  }, [hijriYearInput, hijriMonthInput, hijriDayInput, hijriOffset]);

  // ── Tool 6: Weighted Ratio Calculator ──
  const [hsScore, setHsScore] = useState<number>(97.5);
  const [qudratScore, setQudratScore] = useState<number>(91);
  const [tahsiliScore, setTahsiliScore] = useState<number>(89);
  const [weightHs, setWeightHs] = useState<number>(30);
  const [weightQudrat, setWeightQudrat] = useState<number>(30);
  const [weightTahsili, setWeightTahsili] = useState<number>(40);

  const weightedResult = useMemo(
    () =>
      calculateWeightedScore({
        highSchoolScore: hsScore,
        qudratScore,
        tahsiliScore,
        weights: { highSchool: weightHs, qudrat: weightQudrat, tahsili: weightTahsili },
      }),
    [hsScore, qudratScore, tahsiliScore, weightHs, weightQudrat, weightTahsili],
  );

  // ── Tool 7: Bulk Certificate Names Formatter ──
  const [bulkRawText, setBulkRawText] = useState<string>(
    "1- أ. عبد الرحمن بن محمد بن عبدالله القحطاني\n2. د/ سارة   خالد   العتيبي\n3- الأستاذ عبد الرحمن بن محمد بن عبدالله القحطاني\n4- الطالب/ فيصل بن فهد بن سعد الدوسري",
  );
  const [bulkShortenMode, setBulkShortenMode] = useState<"full" | "3" | "4">("full");
  const [bulkDedup, setBulkDedup] = useState<boolean>(true);
  const [bulkStandardizeHonorifics, setBulkStandardizeHonorifics] = useState<boolean>(true);

  const bulkResult = useMemo(() => {
    const base = sanitizeCertificateNamesBatch(bulkRawText, {
      deduplicate: bulkDedup,
      standardizeHonorifics: bulkStandardizeHonorifics,
    });
    const finalNames = base.cleanedNames.map((name) => {
      if (bulkShortenMode === "3") return shortenSaudiName(name, 3);
      if (bulkShortenMode === "4") return shortenSaudiName(name, 4);
      return name;
    });
    return { ...base, finalNames };
  }, [bulkRawText, bulkDedup, bulkStandardizeHonorifics, bulkShortenMode]);

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, idx: number) {
    let nextIdx: number | null = null;
    if (e.key === "ArrowLeft") nextIdx = (idx + 1) % VIRAL_TOOLS_TABS.length;
    else if (e.key === "ArrowRight") nextIdx = (idx - 1 + VIRAL_TOOLS_TABS.length) % VIRAL_TOOLS_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = VIRAL_TOOLS_TABS.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      setActiveTool(VIRAL_TOOLS_TABS[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    }
  }

  const absenceTone =
    absenceResult.status === "critical_10pct_deprivation"
      ? "border-rose-300 bg-rose-50 text-rose-950"
      : absenceResult.status === "warning_5pct"
        ? "border-amber-300 bg-amber-50 text-amber-950"
        : absenceResult.status === "warning_3pct"
          ? "border-yellow-300 bg-yellow-50 text-yellow-950"
          : "border-emerald-300 bg-emerald-50 text-[#0D5C46]";

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="public-viral-tools-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  مجاني ١٠٠% بدون تسجيل دخول (KS-11)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/55 px-3 py-1 text-xs font-bold text-emerald-100">
                  <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                  {formatToolkitCount(7, "tool", numeralMode)} تعليمية سعودية فورية
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                مركز الأدوات التعليمية المجانية للمعلمين والطلاب وأولياء الأمور
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                حاسبة الغياب {formatToolkitPercent(10, numeralMode)} وفق لوائح وزارة التعليم، مصمم المطويات {formatToolkitNumber(6, numeralMode)} أعمدة وجهين مع تصدير PDF، بطاقات «صباح الخير»، مولّد QR ويوتيوب، محوّل التاريخ الهجري أم القرى، حاسبة النسبة الموزونة، ومنسّق أسماء الشهادات الجماعي — كلها مجانية فورًا بلا حساب.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
            </div>
          </div>
        </header>

        {/* 7 Keyboard-Accessible Tabs */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="الأدوات التعليمية السبع المجانية"
            className="flex flex-wrap gap-1.5"
          >
            {VIRAL_TOOLS_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isSelected = activeTool === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`viral-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`viral-tab-${tab.id}`}
                  onClick={() => setActiveTool(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-[#0D5C46]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${isSelected ? "text-[#F3DFA2]" : "text-slate-500"}`}
                    aria-hidden="true"
                  />
                  <span>{formatToolkitText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tool Panel */}
        <div
          role="tabpanel"
          aria-labelledby={`viral-tab-${activeTool}`}
          className="min-w-0"
        >
          {/* 1. 10% Absence Calculator */}
          {activeTool === "absence-10" && (
            <section
              data-testid="viral-panel-absence-10"
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div>
                <h2 className="text-lg font-black text-slate-950">
                  حاسبة الغياب النظامي {formatToolkitPercent(10, numeralMode)} (لوائح وزارة التعليم السعودية)
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  احسب نسبة الغياب بدون عذر فورًا، واعرف الأيام المتبقية قبل الإنذار الأول (٣%)، الإنذار الثاني (٥%)، وحد الحرمان النظامي (١٠%).
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block space-y-1">
                  <span className="text-xs font-extrabold text-slate-800">
                    إجمالي الأيام الدراسية (العام 180 أو الفصل 90)
                  </span>
                  <input
                    type="number"
                    min={10}
                    max={250}
                    value={totalSchoolDays}
                    onChange={(e) => setTotalSchoolDays(Math.max(1, Number(e.target.value) || 180))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-extrabold text-slate-800">أيام الغياب بدون عذر</span>
                  <input
                    type="number"
                    min={0}
                    max={totalSchoolDays}
                    value={unexcusedAbsences}
                    onChange={(e) => setUnexcusedAbsences(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-extrabold text-slate-800">أيام الغياب بعذر (للمتابعة)</span>
                  <input
                    type="number"
                    min={0}
                    max={totalSchoolDays}
                    value={excusedAbsences}
                    onChange={(e) => setExcusedAbsences(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  { label: "عام دراسي كامل (180 يومًا)", days: 180 },
                  { label: "فصل دراسي واحد (90 يومًا)", days: 90 },
                ].map((preset) => (
                  <button
                    key={preset.days}
                    type="button"
                    onClick={() => setTotalSchoolDays(preset.days)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-emerald-300"
                  >
                    {formatToolkitText(preset.label, numeralMode)}
                  </button>
                ))}
              </div>

              <div className={`rounded-2xl border p-4 ${absenceTone}`} role="status">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-black">{formatToolkitText(absenceResult.statusLabelAr, numeralMode)}</p>
                  <span
                    data-testid="absence-10-percent-value"
                    className="rounded-xl bg-white/80 px-3 py-1 text-base font-black"
                  >
                    {formatToolkitPercent(absenceResult.absencePercent, numeralMode, 2)}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-6">
                  {formatToolkitText(absenceResult.actionGuidanceAr, numeralMode)}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-3">
                  <p className="text-[11px] font-bold text-slate-600">الحد النظامي ١٠%</p>
                  <p className="mt-1 text-base font-black text-slate-950">
                    {formatToolkitCount(absenceResult.thresholds.deprivation10PctDays, "day", numeralMode)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    المتبقي قبله: {formatToolkitCount(absenceResult.remainingDaysBefore.deprivation10Pct, "day", numeralMode)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-3">
                  <p className="text-[11px] font-bold text-slate-600">الإنذار الثاني ٥%</p>
                  <p className="mt-1 text-base font-black text-amber-800">
                    {formatToolkitCount(absenceResult.thresholds.warning5PctDays, "day", numeralMode)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    المتبقي قبله: {formatToolkitCount(absenceResult.remainingDaysBefore.warning5Pct, "day", numeralMode)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-[#F8FAF9] p-3">
                  <p className="text-[11px] font-bold text-slate-600">نسبة المواظبة والحضور</p>
                  <p className="mt-1 text-base font-black text-[#0D5C46]">
                    {formatToolkitPercent(absenceResult.attendancePercent, numeralMode, 2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    إنذار أول ٣%: {formatToolkitCount(absenceResult.thresholds.warning3PctDays, "day", numeralMode)}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* 2. 6-Column Double-Sided Brochure */}
          {activeTool === "brochure-6" && (
            <section
              data-testid="viral-panel-brochure-6"
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-black text-slate-950">
                    مصمّم مطوية {formatToolkitNumber(6, numeralMode)} أعمدة (وجهين A4 أفقي) + تصدير PDF
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    حرّر الأعمدة الستة (الوجه الخارجي ٣ أعمدة + الوجه الداخلي ٣ أعمدة) ثم صدّر نسخة جاهزة للطباعة على الوجهين.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="brochure-6-export-pdf-btn"
                  disabled={isExportingBrochurePdf}
                  onClick={handleExportBrochure}
                  className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38] disabled:opacity-60"
                >
                  <Download className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  {isExportingBrochurePdf ? "جارٍ توليد ملف PDF..." : "تصدير المطوية PDF (وجهين)"}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-extrabold text-slate-800">عنوان المطوية الرئيسي</span>
                  <input
                    type="text"
                    value={brochureDoc.titleAr}
                    onChange={(e) => setBrochureDoc((prev) => ({ ...prev, titleAr: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-extrabold text-slate-800">اسم المدرسة</span>
                  <input
                    type="text"
                    value={brochureDoc.schoolName}
                    onChange={(e) => setBrochureDoc((prev) => ({ ...prev, schoolName: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </label>
              </div>

              {(["outer", "inner"] as const).map((face) => (
                <div key={face} className="space-y-2">
                  <h3 className="text-xs font-black text-[#0D5C46]">
                    {face === "outer"
                      ? "الوجه الأول (الخارجي — ٣ أعمدة: الغلاف الأمامي | الغلاف الخلفي | الطية التعريفية)"
                      : "الوجه الثاني (الداخلي — ٣ أعمدة المحتوى الرئيس)"}
                  </h3>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {brochureDoc.panels
                      .filter((p) => p.face === face)
                      .map((panel) => (
                        <div
                          key={panel.panelNumber}
                          className="space-y-2 rounded-2xl border border-[#C8A24B]/40 bg-[#F8FAF9] p-3.5"
                        >
                          <span className="inline-block rounded-full bg-[#0D5C46] px-2.5 py-0.5 text-[10px] font-black text-white">
                            {formatToolkitText(panel.slotLabelAr, numeralMode)}
                          </span>
                          <input
                            type="text"
                            value={panel.headingAr}
                            onChange={(e) => updateBrochurePanel(panel.panelNumber, "headingAr", e.target.value)}
                            aria-label={`عنوان ${panel.slotLabelAr}`}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900"
                          />
                          <textarea
                            rows={3}
                            value={panel.bodyAr}
                            onChange={(e) => updateBrochurePanel(panel.panelNumber, "bodyAr", e.target.value)}
                            aria-label={`محتوى ${panel.slotLabelAr}`}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs leading-5 text-slate-800"
                          />
                        </div>
                      ))}
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* 3. Good Morning Card (C-03) */}
          {activeTool === "good-morning" && (
            <div data-testid="viral-panel-good-morning">
              <WhatsappCardsTab
                defaultCategory="good_morning"
                numeralMode={numeralMode}
                compactMode
              />
            </div>
          )}

          {/* 4. QR & YouTube Generator */}
          {activeTool === "qr-youtube" && (
            <section
              data-testid="viral-panel-qr-youtube"
              className="grid grid-cols-1 gap-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:grid-cols-12"
            >
              <div className="space-y-3 lg:col-span-7">
                <h2 className="text-lg font-black text-slate-950">
                  مولّد رمز QR عربي (UTF-8) وروابط YouTube التعليمية
                </h2>
                <p className="text-xs leading-6 text-slate-600">
                  الصق أي رابط YouTube أو رابط نموذج أو نص عربي ليتم تحويله فورًا إلى رمز QR نقي بدعم كامل للغة العربية (UTF-8).
                </p>
                <label className="block space-y-1">
                  <span className="text-xs font-extrabold text-slate-800">الرابط أو النص أو رابط فيديو YouTube</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={qrInputText}
                    onChange={(e) => setQrInputText(e.target.value)}
                    placeholder="https://youtu.be/..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-left text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-extrabold text-slate-800">عنوان توضيحي أسفل الرمز</span>
                  <input
                    type="text"
                    value={qrTitleAr}
                    onChange={(e) => setQrTitleAr(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>
                {detectedYoutubeId && normalizedYoutubeUrl && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs font-bold text-rose-900">
                    <Youtube className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
                    <span>تم التعرف على فيديو YouTube صالح: </span>
                    <span dir="ltr" className="font-mono text-[11px]">{detectedYoutubeId}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-col items-center justify-center rounded-2xl border border-[#C8A24B]/40 bg-[#F8FAF9] p-5 lg:col-span-5">
                {qrImageSrc ? (
                  <>
                    <img
                      src={qrImageSrc}
                      alt={`رمز QR لـ ${qrTitleAr}`}
                      className="h-48 w-48 rounded-xl border border-slate-200 bg-white p-2 shadow-xs"
                    />
                    <p className="mt-3 text-center text-xs font-black text-slate-900">{qrTitleAr}</p>
                    <a
                      href={qrImageSrc}
                      download="sers-qr-code.gif"
                      className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
                    >
                      <Download className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                      تنزيل رمز QR
                    </a>
                  </>
                ) : (
                  <p className="text-xs font-bold text-slate-500">أدخل رابطًا أو نصًا لتوليد رمز QR.</p>
                )}
              </div>
            </section>
          )}

          {/* 5. Hijri <-> Gregorian Converter */}
          {activeTool === "hijri-converter" && (
            <section
              data-testid="viral-panel-hijri-converter"
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-black text-slate-950">
                    محوّل التاريخ الهجري ⇄ الميلادي (تقويم أم القرى الرسمي)
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    تحويل ثنائي دقيق بين التقويمين مع دعم إزاحة اليوم الهجري (من -2 إلى +2) للخطابات والقرارات المدرسية.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-[#F8FAF9] px-3 py-2 text-xs font-bold text-slate-700">
                  <span>إزاحة اليوم:</span>
                  <select
                    value={hijriOffset}
                    onChange={(e) => setHijriOffset(Number(e.target.value) || 0)}
                    className="bg-transparent font-black text-[#0D5C46] focus:outline-none"
                  >
                    {[-2, -1, 0, 1, 2].map((off) => (
                      <option key={off} value={off}>
                        {off > 0 ? `+${off}` : off}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Gregorian -> Hijri */}
                <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
                  <div className="flex items-center gap-2 text-sm font-black text-[#0D5C46]">
                    <ArrowLeftRight className="h-4 w-4 text-[#C8A24B]" aria-hidden="true" />
                    من ميلادي إلى هجري
                  </div>
                  <input
                    type="date"
                    value={gregIsoInput}
                    onChange={(e) => setGregIsoInput(e.target.value)}
                    aria-label="التاريخ الميلادي"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                  {gToHResult && (
                    <div className="rounded-xl border border-emerald-200 bg-white p-3.5">
                      <p className="text-[11px] font-bold text-slate-500">التاريخ الهجري المقابل (أم القرى)</p>
                      <p className="mt-1 text-base font-black text-[#0D5C46]">
                        {gToHResult.weekdayAr}، {formatToolkitText(gToHResult.formattedAr, numeralMode)}
                      </p>
                    </div>
                  )}
                </div>

                {/* Hijri -> Gregorian */}
                <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
                  <div className="flex items-center gap-2 text-sm font-black text-amber-950">
                    <ArrowLeftRight className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
                    من هجري إلى ميلادي
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-bold text-slate-700">اليوم</span>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={hijriDayInput}
                        onChange={(e) => setHijriDayInput(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                        className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-900"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-bold text-slate-700">الشهر الهجري</span>
                      <select
                        value={hijriMonthInput}
                        onChange={(e) => setHijriMonthInput(Number(e.target.value) || 1)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-2 py-2 text-xs font-bold text-slate-900"
                      >
                        {HIJRI_MONTH_NAMES_AR.map((mName, idx) => (
                          <option key={mName} value={idx + 1}>
                            {mName}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-bold text-slate-700">السنة</span>
                      <input
                        type="number"
                        min={1350}
                        max={1500}
                        value={hijriYearInput}
                        onChange={(e) => setHijriYearInput(Number(e.target.value) || 1448)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold text-slate-900"
                      />
                    </label>
                  </div>
                  {hToGResult && (
                    <div className="rounded-xl border border-amber-200 bg-white p-3.5">
                      <p className="text-[11px] font-bold text-slate-500">التاريخ الميلادي المقابل</p>
                      <p className="mt-1 text-base font-black text-slate-950">
                        {hToGResult.weekdayAr}، {formatToolkitText(hToGResult.formattedAr, numeralMode)}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 6. Weighted Ratio Calculator */}
          {activeTool === "weighted-ratio" && (
            <section
              data-testid="viral-panel-weighted-ratio"
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div>
                <h2 className="text-lg font-black text-slate-950">
                  حاسبة النسبة الموزونة للقبول الجامعي (الثانوية + القدرات + التحصيلي)
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  اختر مسار الجامعة السعودية أو خصّص الأوزان يدويًا لمعرفة نسبتك الموزونة الفورية.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {SAUDI_WEIGHTED_SCORE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setWeightHs(preset.weights.highSchool);
                      setWeightQudrat(preset.weights.qudrat);
                      setWeightTahsili(preset.weights.tahsili);
                    }}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 hover:border-[#0D5C46] hover:bg-emerald-50"
                  >
                    {formatToolkitText(preset.labelAr, numeralMode)}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-2 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-extrabold text-slate-800">نسبة الثانوية العامة (%)</span>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      value={hsScore}
                      onChange={(e) => setHsScore(Number(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">الوزن (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={weightHs}
                      onChange={(e) => setWeightHs(Number(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-[#0D5C46]"
                    />
                  </label>
                </div>

                <div className="space-y-2 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-extrabold text-slate-800">درجة القدرات العامة</span>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={100}
                      value={qudratScore}
                      onChange={(e) => setQudratScore(Number(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">الوزن (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={weightQudrat}
                      onChange={(e) => setWeightQudrat(Number(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-[#0D5C46]"
                    />
                  </label>
                </div>

                <div className="space-y-2 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-extrabold text-slate-800">درجة التحصيلي</span>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={100}
                      value={tahsiliScore}
                      onChange={(e) => setTahsiliScore(Number(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-900"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">الوزن (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={weightTahsili}
                      onChange={(e) => setWeightTahsili(Number(e.target.value) || 0)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-[#0D5C46]"
                    />
                  </label>
                </div>
              </div>

              <div className="rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-4 text-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-emerald-100">النسبة الموزونة النهائية</p>
                    <p className="mt-1 text-xs font-bold text-[#F3DFA2]">{weightedResult.gradeBandAr}</p>
                  </div>
                  <span
                    data-testid="weighted-ratio-score"
                    className="rounded-2xl bg-white/15 px-4 py-2 text-2xl font-black text-[#F3DFA2]"
                  >
                    {formatToolkitPercent(weightedResult.weightedScore, numeralMode, 2)}
                  </span>
                </div>
                {!weightedResult.weightsValid && (
                  <p className="mt-2 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-100">
                    تنبيه: مجموع الأوزان الحالية يساوي {formatToolkitNumber(weightedResult.weightsSum, numeralMode)}% (يُفضّل أن يكون ١٠٠%).
                  </p>
                )}
              </div>
            </section>
          )}

          {/* 7. Bulk Certificate Names Formatter */}
          {activeTool === "bulk-names" && (
            <section
              data-testid="viral-panel-bulk-names"
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-lg font-black text-slate-950">
                    منسّق أسماء الشهادات الجماعي (تنظيف، إزالة التكرار، توحيد الألقاب، والاختصار الثلاثي/الرباعي)
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    الصق قائمة الأسماء من نظام نور أو واتساب لتنظيفها فورًا قبل طباعة الشهادات الجماعية.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(bulkResult.finalNames.join("\n"));
                      toast.success("تم نسخ القائمة المنسقة بنجاح.");
                    }}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                    نسخ القائمة
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      downloadTextFile(
                        `\uFEFFالاسم المنسق\n${bulkResult.finalNames.join("\n")}`,
                        "sers-certificate-names.csv",
                        "text/csv;charset=utf-8",
                      );
                      toast.success("تم تنزيل ملف الأسماء CSV.");
                    }}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                    تنزيل CSV
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-700">اختصار الأسماء المركّبة:</span>
                  {(
                    [
                      { id: "full", label: "الاسم الكامل" },
                      { id: "3", label: "ثلاثي" },
                      { id: "4", label: "رباعي" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={bulkShortenMode === opt.id}
                      onClick={() => setBulkShortenMode(opt.id)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                        bulkShortenMode === opt.id
                          ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                          : "border-slate-200 bg-slate-50 text-slate-700"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={bulkDedup}
                    onChange={(e) => setBulkDedup(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                  />
                  إزالة الأسماء المكررة
                </label>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={bulkStandardizeHonorifics}
                    onChange={(e) => setBulkStandardizeHonorifics(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0D5C46]"
                  />
                  توحيد الألقاب (الأستاذ/الدكتور/الطالب)
                </label>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="text-xs font-extrabold text-slate-800">
                    القائمة الأصلية (اسم في كل سطر)
                  </span>
                  <textarea
                    rows={7}
                    value={bulkRawText}
                    onChange={(e) => setBulkRawText(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 p-3 text-xs leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </label>

                <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black text-[#0D5C46]">
                    <span>
                      النتيجة المنسقة ({formatToolkitCount(bulkResult.finalNames.length, "name", numeralMode)})
                    </span>
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                      مكرر مُستبعد: {formatToolkitNumber(bulkResult.totalDuplicatesRemoved, numeralMode)}
                    </span>
                  </div>
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                    {bulkResult.finalNames.map((name, idx) => (
                      <li
                        key={`${name}-${idx}`}
                        className="flex items-center gap-2 rounded-lg border border-emerald-100 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
                        <span>{name}</span>
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => navigate("/certificates")}
                    className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#C8A24B] bg-[#FFFDF7] px-3 text-xs font-black text-[#6E5111] hover:bg-amber-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    متابعة إصدار الشهادات الجماعية في منشئ الشهادات
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>

        {/* Luxury Conversion CTA Strip to /demo & /store */}
        <section
          data-testid="viral-tools-cta-strip"
          aria-label="جرّب المنصة الكاملة أو اطّلع على الباقات"
          className="rounded-3xl border border-[#C8A24B]/50 bg-gradient-to-l from-[#0D5C46] via-[#0B523F] to-[#083C2E] p-5 text-white shadow-sm sm:p-6"
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                اكتشف منظومة سيرس SERS الكاملة للمعلم والمدرسة
              </span>
              <h2 className="mt-2 text-lg font-black sm:text-xl">
                هل أعجبتك الأدوات المجانية؟ جرّب أكثر من ١١٤ وثيقة ذكية وتصحيح OMR وملف الإنجاز الحي الآن
              </h2>
              <p className="mt-1 text-xs leading-6 text-emerald-100">
                تبدأ باقة المعلم الفردي بسعر اقتصادي شامل الضريبة مع حفظ سحابي وتصدير فوري بصيغ PDF و Word و PowerPoint و Excel.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <Link
                href="/demo"
                data-testid="viral-cta-demo-link"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#D4AF37] px-5 text-xs font-black text-[#1A1404] transition hover:bg-[#e1be4d]"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                جرّب العرض التفاعلي الحي (/demo)
              </Link>
              <Link
                href="/store"
                data-testid="viral-cta-store-link"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 text-xs font-black text-white transition hover:bg-white/20"
              >
                <Store className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                باقات المعلمين والمدارس (/store)
              </Link>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

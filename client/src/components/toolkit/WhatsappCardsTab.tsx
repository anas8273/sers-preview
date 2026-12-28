/**
 * SERS v8.1-S8 (`M-05` + `C-03`) — Zero-Cost WhatsApp Cards & «صباح الخير» School Cards Builder
 * Features live luxury SVG preview, PNG download, 1-click copy text, and direct `wa.me` share link.
 * Reused in both TeacherToolkitPage (Tab 3) and PublicViralToolsPage (Tool #3).
 */
import { useMemo, useState } from "react";
import { Copy, Download, MessageCircle, Palette, Sparkles, Sun } from "lucide-react";
import { toast } from "sonner";
import type { NumeralMode } from "@shared/arabic-plural";
import { formatSaudiHijriDate } from "@shared/saudi-calendar-2026";
import { containsDiagnosticTerm } from "@shared/teacher-toolkit-2026";
import {
  buildLuxuryCardSvgMarkup,
  buildWhatsAppShareUrl,
  downloadSvgMarkupAsPng,
  formatToolkitText,
  LUXURY_CARD_THEMES,
  type LuxuryCardThemeId,
} from "./toolkit-formatters";

export interface CardPresetTemplate {
  id: string;
  category: "good_morning" | "parent_thanks" | "reminder" | "excellence";
  badgeAr: string;
  headlineAr: string;
  bodyAr: string;
}

export const WHATSAPP_CARD_PRESETS: readonly CardPresetTemplate[] = [
  {
    id: "gm-1",
    category: "good_morning",
    badgeAr: "صباح الخير المدرسي",
    headlineAr: "صباحٌ يفيض همّةً وإنجازًا",
    bodyAr:
      "صباح الخير لأبطالنا المبدعين ولأسرهم الكريمة؛ يوم دراسي جديد نخطّ فيه معًا خطوات التميز والانضباط.",
  },
  {
    id: "gm-2",
    category: "good_morning",
    badgeAr: "إشراقة صباحية",
    headlineAr: "صباح العلم والبركة",
    bodyAr:
      "نسأل الله لكم صباحًا عامرًا بالتوفيق والنشاط؛ حضوركم المبكر يصنع الفارق في تحصيلكم الدراسي.",
  },
  {
    id: "pt-1",
    category: "parent_thanks",
    badgeAr: "شكر لولي الأمر",
    headlineAr: "شكرًا لشراكتكم الفاعلة",
    bodyAr:
      "نتقدم بخالص الشكر والتقدير لولي الأمر الكريم على متابعته المستمرة التي انعكست إيجابًا على تميز نجله.",
  },
  {
    id: "ex-1",
    category: "excellence",
    badgeAr: "وسام التميز الصفي",
    headlineAr: "تهنئة بالتفوق والانضباط",
    bodyAr:
      "نبارك لطالبنا المتميز تفوقه في المشاركة والواجبات هذا الأسبوع، ونتمنى له دوام الارتقاء والنجاح.",
  },
  {
    id: "rm-1",
    category: "reminder",
    badgeAr: "تذكير مدرسي مهم",
    headlineAr: "تذكير بالاختبار القصير غدًا",
    bodyAr:
      "نذكّر أبناءنا الطلاب بمراجعة الوحدة المقررة استعدادًا للتقويم القصير غدًا، مع خالص الدعوات بالتوفيق.",
  },
] as const;

export interface WhatsappCardsTabProps {
  defaultSchoolNameAr?: string;
  defaultSenderNameAr?: string;
  defaultCategory?: CardPresetTemplate["category"];
  numeralMode: NumeralMode;
  compactMode?: boolean;
}

export function WhatsappCardsTab({
  defaultSchoolNameAr = "مدرسة الدرعية النموذجية",
  defaultSenderNameAr = "معلم/ة المادة",
  defaultCategory = "good_morning",
  numeralMode,
  compactMode = false,
}: WhatsappCardsTabProps) {
  const initialPreset =
    WHATSAPP_CARD_PRESETS.find((p) => p.category === defaultCategory) ?? WHATSAPP_CARD_PRESETS[0];

  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [badgeAr, setBadgeAr] = useState<string>(initialPreset.badgeAr);
  const [headlineAr, setHeadlineAr] = useState<string>(initialPreset.headlineAr);
  const [bodyAr, setBodyAr] = useState<string>(initialPreset.bodyAr);
  const [schoolNameAr, setSchoolNameAr] = useState<string>(defaultSchoolNameAr);
  const [senderAr, setSenderAr] = useState<string>(defaultSenderNameAr);
  const [recipientPhone, setRecipientPhone] = useState<string>("");
  const [themeId, setThemeId] = useState<LuxuryCardThemeId>("diriyah_emerald");
  const [downloadingPng, setDownloadingPng] = useState<boolean>(false);

  const todayHijri = useMemo(() => {
    try {
      return formatToolkitText(formatSaudiHijriDate(new Date()), numeralMode);
    } catch {
      return formatToolkitText("١٤٤٨هـ", numeralMode);
    }
  }, [numeralMode]);

  const svgMarkup = useMemo(
    () =>
      buildLuxuryCardSvgMarkup({
        badgeAr: formatToolkitText(badgeAr, numeralMode),
        headlineAr: formatToolkitText(headlineAr, numeralMode),
        bodyAr: formatToolkitText(bodyAr, numeralMode),
        senderAr: formatToolkitText(senderAr, numeralMode),
        schoolNameAr: formatToolkitText(schoolNameAr, numeralMode),
        dateLabelAr: todayHijri,
        themeId,
      }),
    [badgeAr, headlineAr, bodyAr, senderAr, schoolNameAr, todayHijri, themeId, numeralMode],
  );

  const whatsappMessageText = useMemo(() => {
    return [
      `✨ *${headlineAr}*`,
      bodyAr,
      `— ${senderAr} | ${schoolNameAr}`,
      `📅 ${todayHijri}`,
    ].join("\n\n");
  }, [headlineAr, bodyAr, senderAr, schoolNameAr, todayHijri]);

  const hasDiagnosticWarning = useMemo(
    () => containsDiagnosticTerm(`${badgeAr} ${headlineAr} ${bodyAr}`),
    [badgeAr, headlineAr, bodyAr],
  );

  const whatsappUrl = useMemo(
    () => buildWhatsAppShareUrl(whatsappMessageText, recipientPhone),
    [whatsappMessageText, recipientPhone],
  );

  function applyPreset(preset: CardPresetTemplate) {
    setSelectedPresetId(preset.id);
    setBadgeAr(preset.badgeAr);
    setHeadlineAr(preset.headlineAr);
    setBodyAr(preset.bodyAr);
  }

  async function handleCopyText() {
    try {
      await navigator.clipboard.writeText(whatsappMessageText);
      toast.success("تم نسخ نص بطاقة واتساب بنجاح.");
    } catch {
      toast.error("تعذر النسخ التلقائي — يمكنك تحديد النص ونسخه يدويًا.");
    }
  }

  async function handleDownloadPng() {
    setDownloadingPng(true);
    try {
      const ok = await downloadSvgMarkupAsPng(svgMarkup, `sers-card-${selectedPresetId}.png`);
      if (ok) {
        toast.success("تم تنزيل البطاقة بصيغة PNG عالية الدقة جاهزة لواتساب.");
      } else {
        toast.error("تعذر تحويل البطاقة إلى PNG في هذا المتصفح.");
      }
    } catch {
      toast.error("تعذر تنزيل الصورة PNG.");
    } finally {
      setDownloadingPng(false);
    }
  }

  return (
    <section
      data-testid="whatsapp-cards-tab"
      aria-label="بطاقات واتساب وصباح الخير"
      className="space-y-5"
    >
      {!compactMode && (
        <div className="rounded-2xl border border-[#C8A24B]/35 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
              <Sun className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
              بطاقات واتساب وصباح الخير المدرسية (M-05 + C-03)
            </span>
            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900">
              صفر تكلفة إضافية • تنزيل PNG فوري
            </span>
          </div>
          <h2 className="mt-2 text-lg font-black text-slate-950">
            صمّم بطاقة «صباح الخير» أو بطاقة تواصل لولي الأمر خلال ثوانٍ وأرسلها عبر واتساب
          </h2>
        </div>
      )}

      {/* Preset templates */}
      <div className="flex flex-wrap gap-2">
        {WHATSAPP_CARD_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => applyPreset(preset)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
              selectedPresetId === preset.id
                ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                : "border-slate-200 bg-white text-slate-700 hover:border-emerald-300"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
            <span>{preset.badgeAr}</span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Controls */}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-5">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
              <Palette className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
              الثيم البصري للبطاقة
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {LUXURY_CARD_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={themeId === t.id}
                  onClick={() => setThemeId(t.id)}
                  className={`min-h-9 rounded-xl border px-2.5 text-xs font-bold transition ${
                    themeId === t.id
                      ? "border-[#C8A24B] bg-[#0D5C46] text-white"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50"
                  }`}
                >
                  {t.labelAr}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">الشارة العلوية</span>
            <input
              type="text"
              value={badgeAr}
              onChange={(e) => setBadgeAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">العنوان الرئيسي</span>
            <input
              type="text"
              value={headlineAr}
              onChange={(e) => setHeadlineAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">نص الرسالة التحفيزية</span>
            <textarea
              rows={3}
              value={bodyAr}
              onChange={(e) => setBodyAr(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-extrabold text-slate-800">اسم المدرسة</span>
              <input
                type="text"
                value={schoolNameAr}
                onChange={(e) => setSchoolNameAr(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-extrabold text-slate-800">المُرسل / التوقيع</span>
              <input
                type="text"
                value={senderAr}
                onChange={(e) => setSenderAr(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-extrabold text-slate-800">
              رقم جوال ولي الأمر / المستلم (اختياري لفتح واتساب مباشرة)
            </span>
            <input
              type="tel"
              dir="ltr"
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.target.value)}
              placeholder="05XXXXXXXX"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>
        </div>

        {/* Live SVG Preview + Actions */}
        <div className="space-y-4 rounded-2xl border border-[#C8A24B]/40 bg-white p-4 shadow-xs lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-950">المعاينة الحية للبطاقة (SVG فائق الدقة)</h3>
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
              ٨٠٠ × ٥٠٠
            </span>
          </div>

          <div
            data-testid="whatsapp-card-svg-preview"
            role="img"
            aria-label={`معاينة بطاقة ${headlineAr}`}
            className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-sm [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />

          {hasDiagnosticWarning && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs font-bold text-rose-900"
            >
              تنبيه PDPL: بطاقات واتساب العامة مخصصة للتواصل التربوي غير التشخيصي فقط — يُرجى إزالة أي تشخيص طبي قبل المشاركة.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="whatsapp-card-download-png-btn"
              disabled={downloadingPng || hasDiagnosticWarning}
              onClick={() => void handleDownloadPng()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Download className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {downloadingPng ? "جارٍ التصدير..." : "تنزيل صورة PNG"}
            </button>

            <button
              type="button"
              data-testid="whatsapp-card-copy-btn"
              disabled={hasDiagnosticWarning}
              onClick={() => void handleCopyText()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-800 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <Copy className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              نسخ النص بنقرة واحدة
            </button>

            {hasDiagnosticWarning ? (
              <span className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-200 px-4 text-xs font-bold text-slate-500">
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                المشاركة متوقفة (PDPL)
              </span>
            ) : (
              <a
                data-testid="whatsapp-card-wa-link"
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#1E7E45] px-4 text-xs font-black text-white transition hover:bg-[#176536]"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                مشاركة فورية عبر واتساب
              </a>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * SERS v8.1-S8 (`C-05` + `C-02` + `C-08`) — Voice-to-Grade Dictation & Barcode Lookup
 * + Dynamic QR Portfolio Share Builder (3 views, YouTube QR, phone WhatsApp share,
 * cumulative multi-year toggle, live scan counter).
 */
import { useMemo, useRef, useState } from "react";
import {
  Barcode,
  Copy,
  Eye,
  ExternalLink,
  Layers,
  MessageCircle,
  Mic,
  MicOff,
  QrCode,
  Send,
  Share2,
  Youtube,
} from "lucide-react";
import { toast } from "sonner";
import type { NumeralMode } from "@shared/arabic-plural";
import { generateQRDataURL } from "@/lib/qr-utils";
import VoiceGradeReader from "@/components/VoiceGradeReader";
import {
  buildPublicPortfolioUrl,
  buildWhatsAppShareUrl,
  buildYouTubeCanonicalUrl,
  formatToolkitCount,
  formatToolkitNumber,
  formatToolkitText,
  normalizeArabicSearch,
  parseSpokenArabicGrade,
} from "./toolkit-formatters";
import type {
  PortfolioShareLinkView,
  PortfolioShareViewMode,
  VoiceGradeLedgerRow,
} from "./toolkit-ui-types";

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const DEFAULT_VOICE_LEDGER: readonly VoiceGradeLedgerRow[] = [
  { id: "v-1", barcode: "1001", studentNameAr: "عبدالله محمد العتيبي", score: 19, maxScore: 20 },
  { id: "v-2", barcode: "1002", studentNameAr: "فيصل خالد الدوسري", score: 17.5, maxScore: 20 },
  { id: "v-3", barcode: "1003", studentNameAr: "سلمان فهد القحطاني", score: 16, maxScore: 20 },
  { id: "v-4", barcode: "1004", studentNameAr: "نواف سعد الغامدي", score: null, maxScore: 20 },
] as const;

export interface CreatePortfolioShareInput {
  titleAr: string;
  ownerDisplayName: string;
  ownerRoleAr: string;
  schoolName: string;
  defaultViewMode: PortfolioShareViewMode;
  isCumulativeMultiYear: boolean;
  academicYears: string[];
  youtubeVideoUrl?: string;
  youtubeVideoTitleAr?: string;
  recipientPhone?: string;
}

export interface VoiceAndShareTabProps {
  shareLinks: PortfolioShareLinkView[];
  defaultOwnerNameAr: string;
  defaultSchoolNameAr: string;
  numeralMode: NumeralMode;
  isCreatingShare?: boolean;
  onCreateShareLink: (input: CreatePortfolioShareInput) => void;
}

const VIEW_MODE_LABELS: Record<PortfolioShareViewMode, string> = {
  executive: "عرض تنفيذي",
  gallery: "معرض بطاقات",
  timeline: "خط زمني",
};

export function VoiceAndShareTab({
  shareLinks,
  defaultOwnerNameAr,
  defaultSchoolNameAr,
  numeralMode,
  isCreatingShare = false,
  onCreateShareLink,
}: VoiceAndShareTabProps) {
  // Section A: Voice-to-Grade Dictation & Barcode Lookup (C-05)
  const [ledger, setLedger] = useState<VoiceGradeLedgerRow[]>(() =>
    DEFAULT_VOICE_LEDGER.map((r) => ({ ...r })),
  );
  const [dictationInput, setDictationInput] = useState<string>("");
  const [barcodeLookup, setBarcodeLookup] = useState<string>("");
  const [isListening, setIsListening] = useState<boolean>(false);
  const [lastParsedSummary, setLastParsedSummary] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  // Section B: Dynamic QR Portfolio Share Builder (C-02 / C-08)
  const [shareTitleAr, setShareTitleAr] = useState<string>("ملف الإنجاز المهني المعتمد — 1448هـ");
  const [ownerNameAr, setOwnerNameAr] = useState<string>(defaultOwnerNameAr);
  const [ownerRoleAr, setOwnerRoleAr] = useState<string>("معلم");
  const [schoolNameAr, setSchoolNameAr] = useState<string>(defaultSchoolNameAr);
  const [defaultViewMode, setDefaultViewMode] = useState<PortfolioShareViewMode>("executive");
  const [isCumulativeMultiYear, setIsCumulativeMultiYear] = useState<boolean>(true);
  const [selectedYearsText, setSelectedYearsText] = useState<string>("1446هـ، 1447هـ، 1448هـ");
  const [youtubeVideoUrl, setYoutubeVideoUrl] = useState<string>("");
  const [youtubeVideoTitleAr, setYoutubeVideoTitleAr] = useState<string>(
    "فيديو تعريفي لأبرز المبادرات الصفية",
  );
  const [recipientPhone, setRecipientPhone] = useState<string>("");

  const previewParsed = useMemo(() => {
    if (!dictationInput.trim()) return null;
    return parseSpokenArabicGrade(dictationInput);
  }, [dictationInput]);

  const matchedBarcodeStudent = useMemo(() => {
    const q = normalizeArabicSearch(barcodeLookup);
    if (!q) return null;
    return (
      ledger.find(
        (r) =>
          normalizeArabicSearch(r.barcode) === q ||
          normalizeArabicSearch(r.studentNameAr).includes(q),
      ) ?? null
    );
  }, [barcodeLookup, ledger]);

  function applySpokenEntry(rawText: string) {
    const parsed = parseSpokenArabicGrade(rawText);
    if (parsed.score === null) {
      toast.error("لم يتم التعرف على درجة رقمية — مثال: «نواف الغامدي ١٨ من ٢٠».");
      return;
    }

    const qName = normalizeArabicSearch(parsed.studentQuery);
    const qBarcode = parsed.barcode ? normalizeArabicSearch(parsed.barcode) : "";
    let matchedIdx = -1;

    if (qBarcode) {
      matchedIdx = ledger.findIndex((r) => normalizeArabicSearch(r.barcode) === qBarcode);
    }
    if (matchedIdx === -1 && qName) {
      matchedIdx = ledger.findIndex((r) => normalizeArabicSearch(r.studentNameAr).includes(qName));
    }

    if (matchedIdx !== -1) {
      const target = ledger[matchedIdx];
      setLedger((prev) =>
        prev.map((row, idx) =>
          idx === matchedIdx
            ? {
                ...row,
                score: parsed.score,
                maxScore: parsed.maxScore ?? row.maxScore,
                lastTranscriptAr: parsed.rawTranscript,
              }
            : row,
        ),
      );
      setLastParsedSummary(
        `تم رصد ${formatToolkitNumber(parsed.score, numeralMode)} للطالب ${target.studentNameAr} (باركود ${target.barcode}).`,
      );
      toast.success(`تم رصد الدرجة للطالب ${target.studentNameAr}.`);
    } else {
      const newRow: VoiceGradeLedgerRow = {
        id: `v-${Date.now()}`,
        barcode: parsed.barcode ?? String(1001 + ledger.length),
        studentNameAr: parsed.studentQuery || `طالب رقم ${1001 + ledger.length}`,
        score: parsed.score,
        maxScore: parsed.maxScore ?? 20,
        lastTranscriptAr: parsed.rawTranscript,
      };
      setLedger((prev) => [...prev, newRow]);
      setLastParsedSummary(
        `تمت إضافة ${newRow.studentNameAr} ورصد الدرجة ${formatToolkitNumber(parsed.score, numeralMode)}.`,
      );
      toast.success(`تمت إضافة ورصد درجة ${newRow.studentNameAr}.`);
    }
    setDictationInput("");
  }

  function handleToggleSpeechDictation() {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      toast.info("المتصفح لا يدعم الإملاء الصوتي المباشر — استخدم الإدخال اليدوي/لوحة المفاتيح أدناه.");
      return;
    }
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = "ar-SA";
      rec.continuous = false;
      rec.interimResults = false;
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript ?? "";
        if (transcript) {
          setDictationInput(transcript);
          applySpokenEntry(transcript);
        }
      };
      rec.onerror = () => {
        setIsListening(false);
      };
      rec.onend = () => {
        setIsListening(false);
      };
      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      toast.error("تعذر تشغيل الميكروفون — استخدم مربع الإدخال اليدوي البديل.");
    }
  }

  function handleSubmitShare(e: React.FormEvent) {
    e.preventDefault();
    const years = selectedYearsText
      .split(/[،,\n]+/)
      .map((y) => y.trim())
      .filter(Boolean);
    onCreateShareLink({
      titleAr: shareTitleAr.trim() || "ملف الإنجاز المهني",
      ownerDisplayName: ownerNameAr.trim() || defaultOwnerNameAr,
      ownerRoleAr: ownerRoleAr.trim() || "معلم",
      schoolName: schoolNameAr.trim() || defaultSchoolNameAr,
      defaultViewMode,
      isCumulativeMultiYear,
      academicYears: years.length > 0 ? years : ["1448هـ"],
      youtubeVideoUrl: youtubeVideoUrl.trim() || undefined,
      youtubeVideoTitleAr: youtubeVideoTitleAr.trim() || undefined,
      recipientPhone: recipientPhone.trim() || undefined,
    });
  }

  const latestShare = shareLinks[0] ?? null;
  const latestShareUrl = latestShare ? buildPublicPortfolioUrl(latestShare.token) : null;
  const latestQrDataUrl = useMemo(() => {
    if (!latestShareUrl) return null;
    try {
      return generateQRDataURL(latestShareUrl, 5);
    } catch {
      return null;
    }
  }, [latestShareUrl]);

  const canonicalYouTubePreview = useMemo(
    () => buildYouTubeCanonicalUrl(youtubeVideoUrl),
    [youtubeVideoUrl],
  );
  const youtubeQrDataUrl = useMemo(() => {
    if (!canonicalYouTubePreview) return null;
    try {
      return generateQRDataURL(canonicalYouTubePreview, 4);
    } catch {
      return null;
    }
  }, [canonicalYouTubePreview]);

  return (
    <section
      data-testid="voice-share-tab"
      aria-label="المراجع الصوتي للدرجات ومشاركة الملف الديناميكي"
      className="space-y-6"
    >
      {/* SECTION A: Voice-to-Grade Dictation & Barcode Lookup (C-05) */}
      <div
        data-testid="voice-grade-section"
        className="space-y-4 rounded-2xl border border-[#C8A24B]/40 bg-white p-4 shadow-xs sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
              <Mic className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
              المراجع الصوتي للدرجات والباركود (C-05)
            </span>
            <h2 className="mt-2 text-lg font-black text-slate-950">
              إملاء صوتي فوري للدرجات + بديل لوحة المفاتيح + استعلام الباركود والقراءة العكسية
            </h2>
          </div>

          <button
            type="button"
            data-testid="voice-dictation-toggle-btn"
            onClick={handleToggleSpeechDictation}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              isListening
                ? "bg-rose-600 text-white hover:bg-rose-700"
                : "bg-[#0D5C46] text-white hover:bg-[#0A4A38]"
            }`}
          >
            {isListening ? (
              <>
                <MicOff className="h-4 w-4" aria-hidden="true" />
                إيقاف الاستماع الصوتي
              </>
            ) : (
              <>
                <Mic className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {speechSupported ? "ابدأ الإملاء الصوتي (ar-SA)" : "وضع الإدخال اليدوي البديل"}
              </>
            )}
          </button>
        </div>

        {/* Dictation / Keyboard fallback input + Barcode lookup */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="space-y-2 rounded-xl border border-slate-200 bg-[#F8FAF9] p-3 lg:col-span-7">
            <label className="block text-xs font-extrabold text-slate-800">
              جملة الإملاء الصوتي أو الإدخال السريع بلوحة المفاتيح (مثال: «نواف الغامدي ١٨ من ٢٠» أو «1002 ثمانية عشر ونصف»)
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                data-testid="voice-grade-manual-input"
                value={dictationInput}
                onChange={(e) => setDictationInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && dictationInput.trim()) {
                    e.preventDefault();
                    applySpokenEntry(dictationInput);
                  }
                }}
                placeholder="انطق أو اكتب: عبدالله العتيبي 19 من 20"
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
              />
              <button
                type="button"
                data-testid="voice-grade-apply-btn"
                onClick={() => applySpokenEntry(dictationInput)}
                className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
              >
                <Send className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                تحليل ورصد فوري
              </button>
            </div>

            {previewParsed && (
              <div
                aria-live="polite"
                className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-[11px] font-bold text-[#0D5C46]"
              >
                <span>المعاينة الفورية:</span>
                <span>الطالب: {previewParsed.studentQuery || "—"}</span>
                {previewParsed.barcode && <span>• باركود: {previewParsed.barcode}</span>}
                <span>
                  • الدرجة:{" "}
                  {previewParsed.score !== null
                    ? formatToolkitNumber(previewParsed.score, numeralMode)
                    : "غير محددة"}
                </span>
              </div>
            )}

            {lastParsedSummary && (
              <p className="text-xs font-bold text-emerald-800" role="status">
                {lastParsedSummary}
              </p>
            )}
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-[#F8FAF9] p-3 lg:col-span-5">
            <label className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
              <Barcode className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              الاستعلام الفوري بالباركود أو رقم الطالب
            </label>
            <input
              type="text"
              data-testid="voice-barcode-lookup-input"
              value={barcodeLookup}
              onChange={(e) => setBarcodeLookup(e.target.value)}
              placeholder="امسح الباركود أو اكتب 1001..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
            {barcodeLookup.trim() ? (
              matchedBarcodeStudent ? (
                <div className="rounded-xl border border-emerald-200 bg-white p-2.5 text-xs">
                  <p className="font-black text-[#0D5C46]">{matchedBarcodeStudent.studentNameAr}</p>
                  <p className="mt-0.5 text-slate-600">
                    باركود: {formatToolkitNumber(matchedBarcodeStudent.barcode, numeralMode)} • الدرجة:{" "}
                    <strong>
                      {matchedBarcodeStudent.score !== null
                        ? `${formatToolkitNumber(matchedBarcodeStudent.score, numeralMode)} / ${formatToolkitNumber(matchedBarcodeStudent.maxScore, numeralMode)}`
                        : "لم تُرصد بعد"}
                    </strong>
                  </p>
                </div>
              ) : (
                <p className="text-[11px] font-bold text-amber-800">
                  لا يوجد طالب مطابق لهذا الباركود في السجل الحالي.
                </p>
              )
            ) : (
              <p className="text-[11px] text-slate-500">
                يدعم قارئ الباركود USB/Bluetooth للتحقق السريع قبل الاعتماد في نظام نور.
              </p>
            )}
          </div>
        </div>

        {/* Grade Ledger Cards */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {ledger.map((row) => (
            <div
              key={row.id}
              className="rounded-xl border border-slate-200 bg-white p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-black text-slate-700">
                  #{formatToolkitNumber(row.barcode, numeralMode)}
                </span>
                <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-xs font-black text-[#0D5C46]">
                  {row.score !== null
                    ? `${formatToolkitNumber(row.score, numeralMode)} / ${formatToolkitNumber(row.maxScore, numeralMode)}`
                    : "—"}
                </span>
              </div>
              <p className="mt-2 text-xs font-black text-slate-900">{row.studentNameAr}</p>
            </div>
          ))}
        </div>

        {/* Integrated Read-back Verification (VoiceGradeReader) */}
        <VoiceGradeReader
          rows={ledger.map((r) => ({ id: r.id, label: r.studentNameAr, score: r.score }))}
          maxScore={20}
          title="المراجعة الصوتية العكسية للتدقيق (ar-SA)"
        />
      </div>

      {/* SECTION B: Dynamic QR Portfolio Share Builder (C-02 / C-08 / KS-03) */}
      <div
        data-testid="portfolio-share-builder-section"
        className="space-y-4 rounded-2xl border border-[#C8A24B]/40 bg-white p-4 shadow-xs sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-extrabold text-[#0D5C46]">
            <QrCode className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
            مشاركة ملف الإنجاز الديناميكي عبر QR ورقم الجوال (C-02 / C-08 / KS-03)
          </span>
        </div>
        <h2 className="text-lg font-black text-slate-950">
          أنشئ رابطًا ورمز QR حيًا بـ 3 طرق عرض، فيديو YouTube QR، ملف تراكمي لعدة أعوام، وعدّاد مسحات مباشر
        </h2>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form onSubmit={handleSubmitShare} className="space-y-3 lg:col-span-7">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-extrabold text-slate-800">عنوان ملف الإنجاز</span>
                <input
                  type="text"
                  value={shareTitleAr}
                  onChange={(e) => setShareTitleAr(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-extrabold text-slate-800">اسم صاحب الملف</span>
                <input
                  type="text"
                  value={ownerNameAr}
                  onChange={(e) => setOwnerNameAr(e.target.value)}
                  required
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-extrabold text-slate-800">الصفة الوظيفية</span>
                <input
                  type="text"
                  value={ownerRoleAr}
                  onChange={(e) => setOwnerRoleAr(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-extrabold text-slate-800">المدرسة</span>
                <input
                  type="text"
                  value={schoolNameAr}
                  onChange={(e) => setSchoolNameAr(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </label>
            </div>

            {/* 3 View Modes selector */}
            <div className="space-y-1.5">
              <span className="text-xs font-extrabold text-slate-800">
                طريقة العرض الافتراضية للمُقيّم (قابلة للتبديل في صفحة العرض)
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(["executive", "gallery", "timeline"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={defaultViewMode === mode}
                    onClick={() => setDefaultViewMode(mode)}
                    className={`min-h-10 rounded-xl border px-2 text-xs font-black transition ${
                      defaultViewMode === mode
                        ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300"
                    }`}
                  >
                    {VIEW_MODE_LABELS[mode]}
                  </button>
                ))}
              </div>
            </div>

            {/* Cumulative multi-year toggle */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-2">
              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-black text-[#0D5C46]">
                <input
                  type="checkbox"
                  checked={isCumulativeMultiYear}
                  onChange={(e) => setIsCumulativeMultiYear(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#0D5C46] focus:ring-[#0D5C46]"
                />
                <Layers className="h-4 w-4 text-[#C8A24B]" aria-hidden="true" />
                تفعيل وضع الملف التراكمي لعدة أعوام دراسية
              </label>
              {isCumulativeMultiYear && (
                <input
                  type="text"
                  value={selectedYearsText}
                  onChange={(e) => setSelectedYearsText(e.target.value)}
                  aria-label="الأعوام الدراسية المشمولة"
                  placeholder="1446هـ، 1447هـ، 1448هـ"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              )}
            </div>

            {/* YouTube Video QR + WhatsApp Phone Share */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="inline-flex items-center gap-1 text-xs font-extrabold text-slate-800">
                  <Youtube className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                  رابط فيديو YouTube (يُحوَّل لـ QR)
                </span>
                <input
                  type="url"
                  dir="ltr"
                  value={youtubeVideoUrl}
                  onChange={(e) => setYoutubeVideoUrl(e.target.value)}
                  placeholder="https://youtu.be/dQw4w9WgXcQ"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-extrabold text-slate-800">عنوان الفيديو التعريفي</span>
                <input
                  type="text"
                  value={youtubeVideoTitleAr}
                  onChange={(e) => setYoutubeVideoTitleAr(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-extrabold text-slate-800">
                رقم جوال المشرف أو مدير المدرسة للمشاركة المباشرة عبر واتساب (اختياري)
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

            <button
              type="submit"
              data-testid="create-portfolio-share-btn"
              disabled={isCreatingShare}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <Share2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isCreatingShare ? "جارٍ إصدار رابط QR الديناميكي..." : "إصدار رابط ورمز QR ديناميكي للملف"}
            </button>
          </form>

          {/* Live QR & Scan Counter Panel */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-[#F8FAF9] p-4 lg:col-span-5">
            {latestShare && latestShareUrl ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-900">أحدث رابط مشاركة نشط</span>
                  <span
                    data-testid="share-live-scan-counter"
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-black text-[#0D5C46]"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    {formatToolkitCount(latestShare.scanCount, "scan", numeralMode)}
                  </span>
                </div>

                {latestQrDataUrl && (
                  <div className="flex flex-col items-center rounded-2xl border border-[#C8A24B]/40 bg-white p-4">
                    <img
                      src={latestQrDataUrl}
                      alt={`رمز QR لملف ${latestShare.titleAr}`}
                      className="h-40 w-40 rounded-lg"
                    />
                    <p className="mt-2 text-center text-xs font-black text-slate-900">
                      {latestShare.titleAr}
                    </p>
                    <p className="mt-0.5 text-center text-[11px] text-slate-600">
                      {VIEW_MODE_LABELS[latestShare.defaultViewMode]}
                      {latestShare.isCumulativeMultiYear ? " • تراكمي متعدد الأعوام" : ""}
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <a
                    href={latestShareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                    فتح صفحة العرض
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(latestShareUrl);
                      toast.success("تم نسخ رابط ملف الإنجاز.");
                    }}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                    نسخ
                  </button>
                  <a
                    href={buildWhatsAppShareUrl(
                      `السلام عليكم ورحمة الله وبركاته،\nأشارككم رابط ملف الإنجاز المهني (${latestShare.titleAr}):\n${latestShareUrl}`,
                      recipientPhone,
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#1E7E45] px-3 text-xs font-black text-white hover:bg-[#176536]"
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    واتساب
                  </a>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center">
                <QrCode className="mx-auto h-10 w-10 text-[#0D5C46]/70" aria-hidden="true" />
                <p className="mt-2 text-xs font-black text-slate-900">
                  لم يُصدر رابط مشاركة ديناميكي بعد
                </p>
                <p className="mt-1 text-[11px] leading-5 text-slate-600">
                  اضغط على «إصدار رابط ورمز QR ديناميكي» لتوليد رابط عام بدون تسجيل دخول وعدّاد مسحات حي.
                </p>
              </div>
            )}

            {youtubeQrDataUrl && canonicalYouTubePreview && (
              <div className="flex items-center gap-3 rounded-xl border border-rose-200 bg-white p-3">
                <img
                  src={youtubeQrDataUrl}
                  alt="رمز QR لفيديو يوتيوب"
                  className="h-16 w-16 shrink-0 rounded-lg border border-slate-200"
                />
                <div className="min-w-0">
                  <p className="text-xs font-black text-slate-900">QR فيديو YouTube جاهز</p>
                  <p className="truncate text-[11px] text-slate-600" dir="ltr">
                    {canonicalYouTubePreview}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

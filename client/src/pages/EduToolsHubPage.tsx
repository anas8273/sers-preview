import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useLocation } from "wouter";
import QRCode from "qrcode";
import {
  Box,
  Brain,
  Calculator,
  CalendarDays,
  Contact,
  Download,
  ImageDown,
  Landmark,
  QrCode,
  Sparkles,
  Wand2,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import AppSidebar from "@/components/AppSidebar";

type ToolTabId =
  | "qr"
  | "vcard"
  | "weighted"
  | "retirement"
  | "compress"
  | "calendar"
  | "learning-styles";

const TOOL_TABS: ReadonlyArray<{
  id: ToolTabId;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "qr", label: "صانع رمز QR", desc: "للروابط والشواهد", icon: QrCode },
  { id: "vcard", label: "بطاقة تواصل vCard", desc: "باركود حفظ جهة الاتصال", icon: Contact },
  { id: "weighted", label: "النسبة الموزونة والمعدل", desc: "القبول الجامعي والمعدل", icon: Calculator },
  { id: "retirement", label: "حاسبة التقاعد للمعلم", desc: "سنوات الخدمة والمعاش", icon: Landmark },
  { id: "compress", label: "ضاغط صور الشواهد", desc: "ضغط وتحويل محلي آمن", icon: ImageDown },
  { id: "calendar", label: "التقويم الدراسي", desc: "الأسابيع والمناسبات", icon: CalendarDays },
  { id: "learning-styles", label: "مقياس أنماط التعلم", desc: "بصري / سمعي / حركي", icon: Brain },
] as const;

const ACADEMIC_MILESTONES = [
  { term: "الفصل الدراسي الأول", period: "صفر – جمادى الأولى", highlights: "بداية العام الدراسي، اختبارات التشخيص، اليوم الوطني 95، إجازة مطولة، اختبارات نهاية الفصل الأول." },
  { term: "الفصل الدراسي الثاني", period: "جمادى الآخرة – شعبان", highlights: "انطلاق الفصل الثاني، تفعيل يوم التأسيس، اختبارات نافس التجريبية، إجازة يوم التأسيس، اختبارات الفصل الثاني." },
  { term: "الفصل الدراسي الثالث", period: "رمضان – ذو الحجة", highlights: "الدراسة في رمضان، إجازة عيد الفطر، اختبارات نافس الوطنية، إجازة عيد الأضحى، الاختبارات النهائية وإغلاق التقويم الذاتي." },
] as const;

const VAK_QUESTIONS: ReadonlyArray<{
  id: number;
  question: string;
  visual: string;
  auditory: string;
  kinesthetic: string;
}> = [
  {
    id: 1,
    question: "عندما أتعلم درساً جديداً، أفهمه بشكل أسرع عندما:",
    visual: "أشاهد رسوماً وخرائط مفاهيمية وألواناً واضحة",
    auditory: "أستمع لشرح المعلم والمناقشة الصفية",
    kinesthetic: "أطبّق تجربة عملية أو نشاطاً بيدي",
  },
  {
    id: 2,
    question: "أثناء المذاكرة للاختبار، أفضل غالباً:",
    visual: "تظليل الملخصات ومراجعة الجداول والصور",
    auditory: "قراءة المعلومات بصوت مسموع أو شرحها لزميلي",
    kinesthetic: "كتابة الملاحظات وحل تدريبات وأمثلة عملية",
  },
  {
    id: 3,
    question: "في الأنشطة الصفية والمجموعات، أستمتع أكثر بـ:",
    visual: "تصميم العرض التقديمي أو الملصق البصري",
    auditory: "التحدث وتقديم عرض المجموعة أمام الصف",
    kinesthetic: "بناء النموذج العملي أو تنفيذ التجربة",
  },
  {
    id: 4,
    question: "عندما أتذكر معلومة مهمة، أتذكر عادةً:",
    visual: "شكل الصفحة ومكان المعلومة والصور المصاحبة",
    auditory: "صوت المعلم أو الجملة التي سمعتها",
    kinesthetic: "الموقف والنشاط الذي قمت به أثناء التعلم",
  },
  {
    id: 5,
    question: "في وقت الفراغ، أميل أكثر إلى:",
    visual: "القراءة المصورة أو مشاهدة مقاطع تعليمية",
    auditory: "الاستماع للبودكاست أو القصص الصوتية",
    kinesthetic: "الرياضة والألعاب التركيبية والأعمال اليدوية",
  },
] as const;

function downloadDataUrl(dataUrl: string, filename: string) {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export default function EduToolsHubPage() {
  const [location, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<ToolTabId>("qr");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const tab = new URLSearchParams(window.location.search).get("tab") as ToolTabId | null;
    if (tab && TOOL_TABS.some(t => t.id === tab)) {
      setActiveTab(tab);
    }
  }, [location]);

  // 1. QR Tool State
  const [qrInput, setQrInput] = useState("https://sers.edu.sa/forms");
  const [qrColor, setQrColor] = useState("#0F766E");
  const [qrSize, setQrSize] = useState(280);
  const [qrPngUrl, setQrPngUrl] = useState("");

  useEffect(() => {
    let active = true;
    if (!qrInput.trim()) {
      setQrPngUrl("");
      return;
    }
    QRCode.toDataURL(qrInput.trim(), {
      width: qrSize,
      margin: 2,
      color: { dark: qrColor, light: "#FFFFFF" },
      errorCorrectionLevel: "M",
    })
      .then(url => {
        if (active) setQrPngUrl(url);
      })
      .catch(() => {
        if (active) setQrPngUrl("");
      });
    return () => {
      active = false;
    };
  }, [qrInput, qrColor, qrSize]);

  // 2. vCard QR State
  const [vcName, setVcName] = useState("");
  const [vcTitle, setVcTitle] = useState("معلم / تربوي");
  const [vcOrg, setVcOrg] = useState("وزارة التعليم");
  const [vcPhone, setVcPhone] = useState("");
  const [vcEmail, setVcEmail] = useState("");
  const [vcQrUrl, setVcQrUrl] = useState("");

  const vCardText = useMemo(() => {
    if (!vcName.trim() && !vcPhone.trim() && !vcEmail.trim()) return "";
    return [
      "BEGIN:VCARD",
      "VERSION:3.0",
      `FN:${vcName.trim()}`,
      `TITLE:${vcTitle.trim()}`,
      `ORG:${vcOrg.trim()}`,
      vcPhone.trim() ? `TEL;TYPE=CELL:${vcPhone.trim()}` : "",
      vcEmail.trim() ? `EMAIL:${vcEmail.trim()}` : "",
      "END:VCARD",
    ]
      .filter(Boolean)
      .join("\n");
  }, [vcName, vcTitle, vcOrg, vcPhone, vcEmail]);

  useEffect(() => {
    let active = true;
    if (!vCardText) {
      setVcQrUrl("");
      return;
    }
    QRCode.toDataURL(vCardText, { width: 260, margin: 2, errorCorrectionLevel: "M" })
      .then(url => {
        if (active) setVcQrUrl(url);
      })
      .catch(() => {
        if (active) setVcQrUrl("");
      });
    return () => {
      active = false;
    };
  }, [vCardText]);

  // 3. Weighted Percentage & GPA
  const [highSchool, setHighSchool] = useState("96");
  const [qudurat, setQudurat] = useState("88");
  const [tahsili, setTahsili] = useState("85");
  const [wHigh, setWHigh] = useState("30");
  const [wQud, setWQud] = useState("30");
  const [wTah, setWTah] = useState("40");

  const weightedResult = useMemo(() => {
    const hs = Number(highSchool) || 0;
    const q = Number(qudurat) || 0;
    const t = Number(tahsili) || 0;
    const wh = Number(wHigh) || 0;
    const wq = Number(wQud) || 0;
    const wt = Number(wTah) || 0;
    const totalWeight = wh + wq + wt;
    if (totalWeight <= 0) return { score: 0, totalWeight: 0 };
    const score = (hs * wh + q * wq + t * wt) / totalWeight;
    return { score: Math.round(score * 100) / 100, totalWeight };
  }, [highSchool, qudurat, tahsili, wHigh, wQud, wTah]);

  // 4. Saudi Teacher Retirement Calculator
  const [basicSalary, setBasicSalary] = useState("13500");
  const [serviceYears, setServiceYears] = useState("25");
  const [retirementReason, setRetirementReason] = useState<"early" | "regular">("early");

  const retirementCalc = useMemo(() => {
    const salary = Math.max(0, Number(basicSalary) || 0);
    const years = Math.max(0, Math.min(40, Number(serviceYears) || 0));
    const eligibleEarly = years >= 20;
    const eligibleRegular = years >= 25;
    // Saudi Civil Pension formula: (Basic Salary * Service Years) / 40 (capped at 100% of basic salary)
    const estimatedPension = Math.min(salary, Math.round((salary * years) / 40));
    const endOfServiceGratuity = years >= 10 ? Math.round((years >= 30 ? 3000 : years >= 20 ? 2000 : 1000) * years) : 0;
    return {
      salary,
      years,
      eligibleEarly,
      eligibleRegular,
      estimatedPension,
      endOfServiceGratuity,
    };
  }, [basicSalary, serviceYears]);

  // 5. Local Image Compressor
  const [compressQuality, setCompressQuality] = useState(0.75);
  const [compressFormat, setCompressFormat] = useState<"image/jpeg" | "image/webp">("image/jpeg");
  const [compressedResult, setCompressedResult] = useState<{
    name: string;
    originalKb: number;
    compressedKb: number;
    dataUrl: string;
  } | null>(null);

  const handleCompressFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1400;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL(compressFormat, compressQuality);
        const approxBytes = Math.round((dataUrl.length * 3) / 4);
        setCompressedResult({
          name: file.name.replace(/\.[^.]+$/, "") + (compressFormat === "image/webp" ? ".webp" : ".jpg"),
          originalKb: Math.max(1, Math.round(file.size / 1024)),
          compressedKb: Math.max(1, Math.round(approxBytes / 1024)),
          dataUrl,
        });
        toast.success("تم ضغط الصورة محلياً داخل متصفحك بنجاح");
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    event.target.value = "";
  };

  // 7. Learning Styles VAK Quiz
  const [vakAnswers, setVakAnswers] = useState<Record<number, "visual" | "auditory" | "kinesthetic">>({});
  const vakSummary = useMemo(() => {
    const counts = { visual: 0, auditory: 0, kinesthetic: 0 };
    Object.values(vakAnswers).forEach(v => {
      counts[v] += 1;
    });
    const total = counts.visual + counts.auditory + counts.kinesthetic;
    let dominant: "visual" | "auditory" | "kinesthetic" | null = null;
    if (total > 0) {
      dominant = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null) as
        | "visual"
        | "auditory"
        | "kinesthetic";
    }
    return { counts, total, dominant };
  }, [vakAnswers]);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />

      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl space-y-6 px-4 pt-16 pb-6 sm:px-6 sm:pt-16 sm:pb-8 lg:py-8">
          {/* Header Banner */}
          <section className="rounded-3xl bg-gradient-to-l from-slate-900 via-teal-900 to-emerald-900 p-6 text-white shadow-lg sm:p-8">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-teal-50">
                  <Wrench className="h-3.5 w-3.5 text-amber-300" />
                  حزمة الأدوات الإلكترونية التعليمية (محلية 100% بلا خوادم خارجية)
                </span>
                <h1
                  className="mt-3 text-2xl font-black sm:text-3xl"
                  style={{ fontFamily: "'Tajawal', sans-serif" }}
                >
                  أدوات المعلم والمدرسة السريعة
                </h1>
                <p className="mt-2 max-w-2xl text-sm text-teal-50/90">
                  7 أدوات عملية يومية تعمل فورياً داخل متصفحك بخصوصية تامة: صانع QR للشواهد، بطاقة vCard، حاسبة النسبة الموزونة، حاسبة التقاعد، ضغط صور الشواهد، التقويم الدراسي، ومقياس أنماط التعلم.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate("/forms")}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-300 px-4 py-2.5 text-xs font-black text-slate-950 hover:bg-amber-200 sm:text-sm"
              >
                <Sparkles className="h-4 w-4" />
                النماذج والتقارير الرسمية A4
              </button>
            </div>
          </section>

          {/* SERS-3D Interactive Classroom Lab Hub Card (v8.3-S15) */}
          <section className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46]/10 via-white to-amber-50/60 p-4 shadow-sm sm:p-5 dark:border-[#C8A24B]/40 dark:from-[#0D5C46]/30 dark:via-slate-900 dark:to-slate-900">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46] text-[#F3DFA2] shadow-xs">
                  <Box className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-full bg-[#0D5C46]/15 px-2.5 py-0.5 text-[11px] font-black text-[#0D5C46] dark:bg-[#0D5C46]/40 dark:text-[#F3DFA2]">
                      جديد — معمل SERS-3D
                    </span>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      ٨ مجسمات تعليمية · وضع البروجيكتور · شواهد D007
                    </span>
                  </div>
                  <h2 className="mt-1 text-base font-black text-slate-900 dark:text-white">
                    المعمل التعليمي ثلاثي الأبعاد التفاعلي (SERS 3D Lab)
                  </h2>
                  <p className="mt-0.5 text-xs leading-6 text-slate-600 dark:text-slate-300">
                    مجسمات تعليمية تفاعلية للمناهج السعودية (أحياء، كيمياء، فيزياء، فلك، علوم الأرض، هندسة) مع تفكيك المجسم ومقطع عرضي وبطاقة خروج وتوثيق شواهد الأداء.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate("/teaching/3d-lab")}
                data-testid="hub-card-3d-lab"
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B]"
              >
                <Box className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                فتح المعمل ثلاثي الأبعاد
              </button>
            </div>
          </section>

          {/* Gemini Media Studio Hub Card (v8.3-S16) */}
          <section className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46]/10 via-white to-amber-50/60 p-4 shadow-sm sm:p-5 dark:border-[#C8A24B]/40 dark:from-[#0D5C46]/30 dark:via-slate-900 dark:to-slate-900">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46] text-[#F3DFA2] shadow-xs">
                  <Wand2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-full bg-[#0D5C46]/15 px-2.5 py-0.5 text-[11px] font-black text-[#0D5C46] dark:bg-[#0D5C46]/40 dark:text-[#F3DFA2]">
                      جديد — استوديو الوسائط الذكية
                    </span>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      إنفوجرافيك SVG · فيديو ١٠ ثوانٍ · شرح صوتي · تفريغ الحصة · مكتبة مجانية ٠ نقاط
                    </span>
                  </div>
                  <h2 className="mt-1 text-base font-black text-slate-900 dark:text-white">
                    استوديو الوسائط التعليمية الذكي (Gemini Media Studio)
                  </h2>
                  <p className="mt-0.5 text-xs leading-6 text-slate-600 dark:text-slate-300">
                    أنتج إنفوجرافيك طبقي قابل للتحرير ومقاطع شرح كرتونية وشروحًا صوتية عربية وتفريغًا للحصص مع حماية خصوصية PDPL واسترداد ذري فوري للنقاط ومكتبة مجانية مشتركة بـ ٠ نقاط.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate("/teaching/media-studio")}
                data-testid="hub-card-media-studio"
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 py-2.5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B]"
              >
                <Wand2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                فتح استوديو الوسائط الذكية
              </button>
            </div>
          </section>

          {/* Tool Selector Tabs */}
          <nav className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7" aria-label="أدوات المعلم">
            {TOOL_TABS.map(tab => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border p-3 text-center transition ${
                    active
                      ? "border-teal-700 bg-teal-700 text-white shadow-sm"
                      : "border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:bg-teal-50/40"
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  <span className="text-xs font-extrabold">{tab.label}</span>
                  <span className={`text-[10px] ${active ? "text-teal-100" : "text-slate-500"}`}>
                    {tab.desc}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Active Tool Panel */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            {activeTab === "qr" && (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="space-y-4">
                  <h2 className="text-lg font-black text-slate-900">صانع رمز QR للروابط والشواهد</h2>
                  <p className="text-xs text-slate-600">
                    حوّل رابط ملف Google Drive أو OneDrive أو رابط ملف إنجازك إلى رمز QR عالي الدقة يُولّد محلياً بالكامل داخل متصفحك.
                  </p>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700">الرابط أو النص</span>
                    <input
                      type="text"
                      dir="ltr"
                      value={qrInput}
                      onChange={e => setQrInput(e.target.value)}
                      placeholder="https://drive.google.com/..."
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-teal-500"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-xs font-bold text-slate-700">لون الرمز</span>
                      <input
                        type="color"
                        value={qrColor}
                        onChange={e => setQrColor(e.target.value)}
                        className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-slate-200 p-1"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-bold text-slate-700">الدقة ({qrSize}px)</span>
                      <input
                        type="range"
                        min={180}
                        max={512}
                        step={32}
                        value={qrSize}
                        onChange={e => setQrSize(Number(e.target.value))}
                        className="mt-3 w-full"
                      />
                    </label>
                  </div>
                </div>
                <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6">
                  {qrPngUrl ? (
                    <>
                      <img src={qrPngUrl} alt="رمز QR" className="h-56 w-56 rounded-xl bg-white p-2 shadow-sm" />
                      <button
                        type="button"
                        onClick={() => downloadDataUrl(qrPngUrl, "sers-evidence-qr.png")}
                        className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800"
                      >
                        <Download className="h-4 w-4" />
                        تحميل صورة PNG جاهزة للطباعة
                      </button>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500">أدخل رابطاً لتوليد رمز QR فوراً</p>
                  )}
                </div>
              </div>
            )}

            {activeTab === "vcard" && (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="space-y-3">
                  <h2 className="text-lg font-black text-slate-900">صانع بطاقة التواصل الرقمية (vCard QR)</h2>
                  <p className="text-xs text-slate-600">
                    يمكّن أولياء الأمور أو الزوار من مسح الرمز وحفظ بيانات التواصل الخاصة بالمعلم أو إدارة المدرسة في جوالاتهم بضغطة واحدة.
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="text-xs font-bold text-slate-700">الاسم الكامل</span>
                      <input
                        type="text"
                        value={vcName}
                        onChange={e => setVcName(e.target.value)}
                        placeholder="أ. محمد العتيبي"
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-bold text-slate-700">المسمى الوظيفي</span>
                      <input
                        type="text"
                        value={vcTitle}
                        onChange={e => setVcTitle(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-bold text-slate-700">المدرسة / الجهة</span>
                      <input
                        type="text"
                        value={vcOrg}
                        onChange={e => setVcOrg(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-bold text-slate-700">رقم الجوال / الهاتف</span>
                      <input
                        type="tel"
                        dir="ltr"
                        value={vcPhone}
                        onChange={e => setVcPhone(e.target.value)}
                        placeholder="+9665XXXXXXXX"
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700">البريد الإلكتروني الرسمي</span>
                    <input
                      type="email"
                      dir="ltr"
                      value={vcEmail}
                      onChange={e => setVcEmail(e.target.value)}
                      placeholder="name@school.edu.sa"
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                </div>
                <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6">
                  {vcQrUrl ? (
                    <>
                      <img src={vcQrUrl} alt="vCard QR" className="h-52 w-52 rounded-xl bg-white p-2 shadow-sm" />
                      <button
                        type="button"
                        onClick={() => downloadDataUrl(vcQrUrl, "sers-vcard-qr.png")}
                        className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                      >
                        <Download className="h-4 w-4" />
                        تحميل باركود البطاقة PNG
                      </button>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500">أدخل الاسم أو رقم التواصل لتوليد بطاقة vCard QR</p>
                  )}
                </div>
              </div>
            )}

            {activeTab === "weighted" && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">حاسبة النسبة الموزونة للقبول الجامعي</h2>
                  <p className="text-xs text-slate-600">
                    احسب النسبة الموزونة بدقة مع إمكانية تعديل الأوزان النسبية لكل جامعة سعودية (الافتراضي: 30% ثانوي + 30% قدرات + 40% تحصيلي).
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="rounded-2xl border border-slate-200 p-4">
                    <label className="block text-xs font-bold text-slate-700">معدل الثانوية العامة (%)</label>
                    <input type="number" min={0} max={100} value={highSchool} onChange={e => setHighSchool(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold" />
                    <label className="mt-2 block text-[11px] text-slate-500">الوزن النسبي (%)</label>
                    <input type="number" min={0} max={100} value={wHigh} onChange={e => setWHigh(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs" />
                  </div>
                  <div className="rounded-2xl border border-slate-200 p-4">
                    <label className="block text-xs font-bold text-slate-700">درجة اختبار القدرات (%)</label>
                    <input type="number" min={0} max={100} value={qudurat} onChange={e => setQudurat(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold" />
                    <label className="mt-2 block text-[11px] text-slate-500">الوزن النسبي (%)</label>
                    <input type="number" min={0} max={100} value={wQud} onChange={e => setWQud(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs" />
                  </div>
                  <div className="rounded-2xl border border-slate-200 p-4">
                    <label className="block text-xs font-bold text-slate-700">درجة الاختبار التحصيلي (%)</label>
                    <input type="number" min={0} max={100} value={tahsili} onChange={e => setTahsili(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold" />
                    <label className="mt-2 block text-[11px] text-slate-500">الوزن النسبي (%)</label>
                    <input type="number" min={0} max={100} value={wTah} onChange={e => setWTah(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs" />
                  </div>
                </div>
                <div className="flex flex-col items-center justify-between gap-3 rounded-2xl bg-teal-50 p-5 sm:flex-row">
                  <div>
                    <p className="text-xs font-bold text-teal-800">النسبة الموزونة المحسوبة</p>
                    <p className="text-xs text-slate-600">مجموع الأوزان الحالية: {weightedResult.totalWeight}%</p>
                  </div>
                  <div className="text-3xl font-black text-teal-900">{weightedResult.score}%</div>
                </div>
              </div>
            )}

            {activeTab === "retirement" && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">حاسبة التقاعد وسنوات الخدمة للمعلم السعودي (تقديرية)</h2>
                  <p className="text-xs text-slate-600">
                    حساب استرشادي لمعاش التقاعد المدني ومكافأة نهاية الخدمة التعليمية بناءً على آخر راتب أساسي وسنوات الخدمة الصافية.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700">آخر راتب أساسي (ريال)</span>
                    <input type="number" min={0} value={basicSalary} onChange={e => setBasicSalary(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold" />
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700">عدد سنوات الخدمة (1 – 40)</span>
                    <input type="number" min={1} max={40} value={serviceYears} onChange={e => setServiceYears(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold" />
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700">نوع التقاعد</span>
                    <select
                      value={retirementReason}
                      onChange={e => setRetirementReason(e.target.value as "early" | "regular")}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold"
                    >
                      <option value="early">تقاعد مبكر (20 سنة فأكثر)</option>
                      <option value="regular">تقاعد نظامي / خدمة مكتملة</option>
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-teal-200 bg-teal-50 p-4">
                    <p className="text-xs font-bold text-teal-800">المعاش التقاعدي التقديري الشهري</p>
                    <p className="mt-1 text-2xl font-black text-teal-950">
                      {retirementCalc.estimatedPension.toLocaleString("en-US")} ريال
                    </p>
                  </div>
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                    <p className="text-xs font-bold text-emerald-800">مكافأة نهاية الخدمة الاسترشادية</p>
                    <p className="mt-1 text-2xl font-black text-emerald-950">
                      {retirementCalc.endOfServiceGratuity.toLocaleString("en-US")} ريال
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                    <p className="text-xs font-bold text-slate-700">حالة الأهلية الاسترشادية</p>
                    <p className="mt-1 text-sm font-extrabold text-slate-900">
                      {retirementReason === "early"
                        ? retirementCalc.eligibleEarly
                          ? "مؤهل للتقاعد المبكر (≥ 20 سنة)"
                          : "يتطلب 20 سنة خدمة فأكثر"
                        : retirementCalc.eligibleRegular
                          ? "مؤهل للخدمة الكاملة (≥ 25 سنة)"
                          : "أقل من 25 سنة خدمة"}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "compress" && (
              <div className="space-y-4">
                <h2 className="text-lg font-black text-slate-900">ضاغط ومحول صور الشواهد محلياً</h2>
                <p className="text-xs text-slate-600">
                  قلّل حجم صور الشواهد قبل إرفاقها في التقارير أو منصة مدرستي — تتم المعالجة بالكامل داخل متصفحك دون رفع الصور لأي خادم.
                </p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700">الصيغة الناتجة</span>
                    <select
                      value={compressFormat}
                      onChange={e => setCompressFormat(e.target.value as "image/jpeg" | "image/webp")}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold"
                    >
                      <option value="image/jpeg">JPEG (الأوسع توافقاً مع PDF وWord)</option>
                      <option value="image/webp">WebP (أصغر حجماً)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700">
                      جودة الضغط ({Math.round(compressQuality * 100)}%)
                    </span>
                    <input
                      type="range"
                      min={0.35}
                      max={0.95}
                      step={0.05}
                      value={compressQuality}
                      onChange={e => setCompressQuality(Number(e.target.value))}
                      className="mt-3 w-full"
                    />
                  </label>
                  <div className="flex items-end">
                    <label className="inline-flex min-h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800">
                      <ImageDown className="h-4 w-4" />
                      اختر صورة لضغطها
                      <input type="file" accept="image/*" onChange={handleCompressFile} className="hidden" />
                    </label>
                  </div>
                </div>

                {compressedResult && (
                  <div className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 sm:flex-row">
                    <div className="flex items-center gap-3">
                      <img src={compressedResult.dataUrl} alt="صورة مضغوطة" className="h-16 w-20 rounded-lg object-cover" />
                      <div>
                        <p className="text-xs font-extrabold text-slate-900">{compressedResult.name}</p>
                        <p className="text-xs text-emerald-800">
                          الحجم الأصلي: {compressedResult.originalKb} KB ← بعد الضغط: {compressedResult.compressedKb} KB
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadDataUrl(compressedResult.dataUrl, compressedResult.name)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                    >
                      <Download className="h-4 w-4" />
                      تحميل الصورة المضغوطة
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTab === "calendar" && (
              <div className="space-y-4">
                <h2 className="text-lg font-black text-slate-900">التقويم الدراسي التفاعلي والمناسبات التربوية</h2>
                <p className="text-xs text-slate-600">
                  مرجع سريع لمحطات الفصول الدراسية الثلاثة والمناسبات الوطنية والاختبارات المركزية لربطها مباشرة بنماذج التوثيق.
                </p>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {ACADEMIC_MILESTONES.map(m => (
                    <article key={m.term} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <span className="rounded-full bg-teal-100 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                        {m.period}
                      </span>
                      <h3 className="mt-2 text-base font-extrabold text-slate-900">{m.term}</h3>
                      <p className="mt-1.5 text-xs leading-6 text-slate-600">{m.highlights}</p>
                    </article>
                  ))}
                </div>
              </div>
            )}

            {activeTab === "learning-styles" && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-black text-slate-900">مقياس أنماط التعلم السريع (بصري / سمعي / حركي)</h2>
                  <p className="text-xs text-slate-600">
                    أداة تشخيصية سريعة تساعد المعلم والموجه الطلابي على تحديد نمط التعلم الغالب لدى الطالب واقتراح استراتيجيات التدريس الأنسب.
                  </p>
                </div>
                <div className="space-y-3">
                  {VAK_QUESTIONS.map(q => (
                    <div key={q.id} className="rounded-2xl border border-slate-200 p-4">
                      <p className="text-xs font-extrabold text-slate-900">
                        {q.id}. {q.question}
                      </p>
                      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {(
                          [
                            ["visual", q.visual, "بصري"],
                            ["auditory", q.auditory, "سمعي"],
                            ["kinesthetic", q.kinesthetic, "حركي"],
                          ] as const
                        ).map(([styleKey, text, badge]) => (
                          <button
                            key={styleKey}
                            type="button"
                            onClick={() => setVakAnswers(prev => ({ ...prev, [q.id]: styleKey }))}
                            className={`rounded-xl border p-2.5 text-right text-xs transition ${
                              vakAnswers[q.id] === styleKey
                                ? "border-teal-700 bg-teal-50 font-bold text-teal-900"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span className="mb-1 block text-[10px] font-bold text-teal-700">{badge}</span>
                            {text}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                {vakSummary.total > 0 && (
                  <div className="rounded-2xl border border-teal-200 bg-teal-50 p-4">
                    <p className="text-sm font-black text-teal-950">
                      النمط الغالب:{" "}
                      {vakSummary.dominant === "visual"
                        ? "المتعلم البصري (يفضّل الخرائط المفاهيمية والرسوم والألوان)"
                        : vakSummary.dominant === "auditory"
                          ? "المتعلم السمعي (يفضّل المناقشة الصفية والتلخيص الصوتي)"
                          : "المتعلم الحركي (يفضّل التجارب العملية والأنشطة التطبيقية)"}
                    </p>
                    <p className="mt-1 text-xs text-teal-800">
                      بصري: {vakSummary.counts.visual} · سمعي: {vakSummary.counts.auditory} · حركي:{" "}
                      {vakSummary.counts.kinesthetic} (من أصل {VAK_QUESTIONS.length} عبارات)
                    </p>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

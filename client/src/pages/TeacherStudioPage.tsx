import React, { useRef, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import QRCode from "qrcode";
import { trpc } from "@/lib/trpc";
import { useUserStore } from "@/stores/userStore";
import { adaptNafsQuestionsToOnlineExam } from "@shared/nafs-exam-adapter";
import {
  Sparkles, BookOpen, Layers, Presentation, ClipboardCheck, Mic, Square,
  Copy, Download, Save, Upload, GraduationCap, CheckCircle2, AlertTriangle, Loader2, ArrowRight,
  FileText, QrCode, ExternalLink, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";

type StudioTab = "lesson" | "worksheet" | "slides" | "nafs" | "voice" | "training";

function downloadBase64File(base64: string, filename: string, mimeType: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("تعذر قراءة الملف"));
    reader.readAsDataURL(file);
  });
}

export default function TeacherStudioPage() {
  const [, navigate] = useLocation();
  const profile = useUserStore(s => s.profile);
  const personalInfo = useUserStore(s => s.personalInfo);
  const schoolDisplayName = personalInfo.department?.split("\n").pop()?.trim() || undefined;
  const [tab, setTab] = useState<StudioTab>("lesson");

  // Shared basic fields
  const [subject, setSubject] = useState(profile.specialization || "الرياضيات");
  const [grade, setGrade] = useState("الصف الخامس الابتدائي");
  const [stage, setStage] = useState<"ابتدائي" | "متوسط" | "ثانوي" | "رياض أطفال">("ابتدائي");
  const [topic, setTopic] = useState("");
  const [framework, setFramework] = useState<"5e" | "bloom" | "active" | "kg-weekly">("5e");
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [notes, setNotes] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState<string | undefined>();
  const [pdfDataUrl, setPdfDataUrl] = useState<string | undefined>();
  const [pdfFileName, setPdfFileName] = useState<string | undefined>();
  const [publishedCapsule, setPublishedCapsule] = useState<{
    token: string;
    url: string;
    qrDataUrl: string;
    questionCount: number;
  } | null>(null);

  // Slides / NAFS / Voice / Training specific
  const [slideCount, setSlideCount] = useState(7);
  const [examType, setExamType] = useState<"nafs" | "timss" | "diagnostic" | "unit">("nafs");
  const [questionCount, setQuestionCount] = useState(6);
  const [sourceText, setSourceText] = useState("");
  const [transcriptText, setTranscriptText] = useState("");
  const [criterionHint, setCriterionHint] = useState("توظيف استراتيجيات التعلم النشط");
  const [audioDataUrl, setAudioDataUrl] = useState<string | undefined>();
  const [isRecording, setIsRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const [trnTitle, setTrnTitle] = useState("");
  const [trnAudience, setTrnAudience] = useState("معلمو ومعلمات المدرسة");
  const [trnHours, setTrnHours] = useState(4);

  // Outputs
  const [lessonResult, setLessonResult] = useState<Record<string, any> | null>(null);
  const [worksheetResult, setWorksheetResult] = useState<Record<string, any> | null>(null);
  const [slidesResult, setSlidesResult] = useState<{ title: string; subtitle: string; slides: Array<{ title: string; bullets: string[]; notes?: string }>; pptxBase64: string; filename: string; slideCount: number } | null>(null);
  const [nafsResult, setNafsResult] = useState<Record<string, any> | null>(null);
  const [voiceResult, setVoiceResult] = useState<Record<string, any> | null>(null);
  const [trnResult, setTrnResult] = useState<{ kit: Record<string, any>; pptxBase64: string; filename: string; slideCount: number } | null>(null);

  const lessonMut = trpc.studio.generateLessonPlan.useMutation();
  const worksheetMut = trpc.studio.generateWorksheet.useMutation();
  const slidesMut = trpc.studio.generateSlides.useMutation();
  const nafsMut = trpc.studio.generateNafsDrill.useMutation();
  const voiceMut = trpc.studio.voiceToEvidence.useMutation();
  const trnMut = trpc.studio.generateTrainingKit.useMutation();
  const exportDocxMut = trpc.studio.exportDocx.useMutation();
  const createWorkMut = trpc.domain.work.create.useMutation();
  const saveReportDraftMut = trpc.domain.reportDraft.save.useMutation();
  const createOnlineExamMut = trpc.onlineExam.create.useMutation();
  const trpcUtils = trpc.useUtils();

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      toast.error("يُسمح بصور PNG أو JPEG أو WebP فقط");
      return;
    }
    if (file.size > 2_800_000) {
      toast.error("حجم الصورة يتجاوز 2.8 ميجابايت");
      return;
    }
    const dataUrl = await readFileAsDataUrl(file);
    if ((pdfDataUrl?.length ?? 0) + dataUrl.length > 8_500_000) {
      toast.error("إجمالي حجم ملف PDF والصورة معاً يتجاوز الحد المسموح (8.5 ميجابايت بعد الترميز)");
      return;
    }
    setImageDataUrl(dataUrl);
    toast.success("تم إرفاق صورة صفحة الدرس بنجاح");
  };

  const handlePdfPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast.error("يُسمح بملفات PDF فقط");
      return;
    }
    if (file.size > 6_000_000) {
      toast.error("حجم ملف PDF يتجاوز 6 ميجابايت");
      return;
    }
    const dataUrl = await readFileAsDataUrl(file);
    if (!dataUrl.startsWith("data:application/pdf;base64,")) {
      toast.error("تعذر قراءة ملف PDF بصيغة صالحة");
      return;
    }
    if (dataUrl.length + (imageDataUrl?.length ?? 0) > 8_500_000) {
      toast.error("إجمالي حجم ملف PDF والصورة معاً يتجاوز الحد المسموح (8.5 ميجابايت بعد الترميز)");
      return;
    }
    setPdfDataUrl(dataUrl);
    setPdfFileName(file.name);
    toast.success(`تم إرفاق ملف الكتاب (${file.name}) بنجاح`);
  };

  const handleExportStudioDocx = async (payload: {
    title: string;
    subtitle?: string;
    sections: Array<{ heading: string; paragraphs?: string[]; bullets?: string[] }>;
  }) => {
    try {
      const safeTitle = (payload.title || "مستند استوديو سيرس").trim().slice(0, 200) || "مستند استوديو سيرس";
      const safeSections = payload.sections
        .filter(s => s.heading.trim())
        .slice(0, 30)
        .map(s => ({
          heading: s.heading.trim().slice(0, 200),
          paragraphs: s.paragraphs?.map(p => String(p ?? "").slice(0, 3950)).filter(Boolean).slice(0, 40),
          bullets: s.bullets?.map(b => String(b ?? "").slice(0, 1450)).filter(Boolean).slice(0, 60),
        }));
      const res = await exportDocxMut.mutateAsync({
        title: safeTitle,
        subtitle: payload.subtitle?.trim().slice(0, 300) || undefined,
        schoolName: schoolDisplayName,
        author: profile.fullName || undefined,
        sections: safeSections.length > 0 ? safeSections : [{ heading: "المحتوى", paragraphs: [safeTitle] }],
      });
      downloadBase64File(res.base64, res.filename, res.mimeType);
      toast.success("تم تصدير ملف Word (.docx) العربي بنجاح");
    } catch (err: any) {
      toast.error("تعذر تصدير ملف Word", { description: err?.message || "تحقق من تسجيل الدخول" });
    }
  };

  const handlePublishNafsCapsule = async () => {
    if (!nafsResult) return;
    const adapted = adaptNafsQuestionsToOnlineExam(nafsResult.questions);
    if (adapted.length === 0) {
      toast.error("لا توجد أسئلة صالحة للنشر التفاعلي");
      return;
    }
    try {
      const created = await createOnlineExamMut.mutateAsync({
        title: String(nafsResult.title ?? `كبسولة تدريب: ${topic}`).slice(0, 255),
        subject: subject.trim() || "مادة دراسية",
        grade: grade.trim() || "صف دراسي",
        semester: "الفصل الدراسي الحالي",
        duration: `${Math.max(10, adapted.length * 2)} دقيقة`,
        themeId: "teal",
        fontFamily: "Cairo",
        questions: adapted,
      });
      const token = String(created?.token ?? "");
      if (!token) throw new Error("لم يتم استلام رابط الكبسولة");
      const url = `${window.location.origin}/exam/${token}`;
      const qrDataUrl = await QRCode.toDataURL(url, { width: 240, margin: 1 });
      setPublishedCapsule({ token, url, qrDataUrl, questionCount: adapted.length });
      toast.success("تم نشر كبسولة التدريب التفاعلية للطلاب مع رمز QR");
    } catch (err: any) {
      toast.error("تعذر نشر كبسولة التدريب", { description: err?.message || "تحقق من تسجيل الدخول" });
    }
  };

  const toggleRecording = async () => {
    if (isRecording) {
      recorderRef.current?.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = ev => { if (ev.data.size > 0) chunksRef.current.push(ev.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const reader = new FileReader();
        reader.onload = () => {
          setAudioDataUrl(String(reader.result ?? ""));
          toast.success("تم حفظ التسجيل الصوتي — اضغط توليد التقرير الآن");
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      toast.info("بدأ التسجيل الصوتي — تحدث بطبيعية عن المبادرة أو الحصة");
    } catch {
      toast.error("تعذر الوصول للميكروفون؛ يمكنك كتابة الإملاء النصي مباشرة");
    }
  };

  const saveToCloudWork = async (title: string, summary: string, category: "report" | "evidence" | "plan" = "report", implementationText?: string) => {
    try {
      const workType = category === "evidence" ? "portfolio" : "report";
      const created = await createWorkMut.mutateAsync({
        type: workType,
        title: title.slice(0, 180),
      });
      if (workType === "report" && created?.id) {
        let expectedRevision = 0;
        try {
          const existing = await trpcUtils.domain.reportDraft.get.fetch({ workItemId: created.id });
          if (typeof existing?.draft?.revision === "number") {
            expectedRevision = existing.draft.revision;
          }
        } catch {
          expectedRevision = 0;
        }
        const safeSummary = (summary || title).slice(0, 19_500);
        const safeImpl = (implementationText || "").slice(0, 19_500);
        await saveReportDraftMut.mutateAsync({
          workItemId: created.id,
          expectedRevision,
          templateId: "custom",
          themeId: "classic",
          fontFamily: "Cairo",
          fields: {
            summary: safeSummary,
            ...(safeImpl ? { implementation: safeImpl } : {}),
          },
          evidenceAssetIds: [],
        });
      }
      toast.success("تم الحفظ في سحابة أعمالك الرسمية بكامل المحتوى", created?.id ? {
        action: { label: "فتح العمل", onClick: () => navigate(`/work/${created.id}`) },
      } : undefined);
    } catch (err: any) {
      toast.error("تعذر الحفظ السحابي", { description: err?.message || "تحقق من تسجيل الدخول" });
    }
  };

  const tabs: Array<{ id: StudioTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "lesson", label: "محضّر الدروس (بلوم/5E)", icon: BookOpen },
    { id: "worksheet", label: "أوراق عمل متمايزة", icon: Layers },
    { id: "slides", label: "عروض PPTX ذكية", icon: Presentation },
    { id: "nafs", label: "نافس / TIMSS", icon: ClipboardCheck },
    { id: "voice", label: "توثيق صوتي (30 ثانية)", icon: Mic },
    { id: "training", label: "حقيبة تدريبية TRN-KIT", icon: GraduationCap },
  ];

  return (
    <main dir="rtl" className="min-h-screen bg-slate-50 pb-24">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
                <Sparkles className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-xl font-black text-slate-950 sm:text-2xl" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                  استوديو المعلم والمدرب الذكي (SERS AI Studio)
                </h1>
                <p className="text-xs text-slate-600 sm:text-sm">
                  تحضير الدروس • أوراق عمل بـ 3 مستويات • عروض PPTX عربية • نافس • توثيق صوتي مانع للهلوسة
                </p>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={() => navigate("/")}>
              <ArrowRight className="ml-1.5 h-4 w-4" />
              العودة للرئيسية
            </Button>
          </div>

          <nav className="mt-4 flex flex-wrap gap-2" aria-label="أدوات الاستوديو">
            {tabs.map(item => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                    active
                      ? "bg-teal-700 text-white shadow-sm"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {/* Shared Lesson Context Bar for Lesson/Worksheet/Slides/NAFS */}
        {["lesson", "worksheet", "slides", "nafs"].includes(tab) && (
          <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">المادة الدراسية</label>
                <input value={subject} onChange={e => setSubject(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="مثال: الرياضيات" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">الصف الدراسي</label>
                <input value={grade} onChange={e => setGrade(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="مثال: الخامس الابتدائي" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">المرحلة</label>
                <select
                  value={stage}
                  onChange={e => {
                    const next = e.target.value as "ابتدائي" | "متوسط" | "ثانوي" | "رياض أطفال";
                    setStage(next);
                    if (next === "رياض أطفال") setFramework("kg-weekly");
                    else if (framework === "kg-weekly") setFramework("5e");
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="ابتدائي">ابتدائي</option>
                  <option value="متوسط">متوسط</option>
                  <option value="ثانوي">ثانوي</option>
                  <option value="رياض أطفال">رياض أطفال</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">عنوان الدرس / المهارة</label>
                <input value={topic} onChange={e => setTopic(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="مثال: الكسور المتكافئة" />
              </div>
            </div>

            {/* Shared PDF + Image Attachment Bar across all 4 tabs */}
            <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <label className="flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-teal-400 bg-white px-3 text-xs font-bold text-teal-800 hover:bg-teal-50">
                  <FileText className="h-4 w-4 shrink-0" />
                  <span className="truncate">{pdfDataUrl ? `مرفق PDF: ${pdfFileName || "ملف الكتاب"} ✓` : "رفع PDF صفحة / وحدة من الكتاب (اختياري)"}</span>
                  <input type="file" accept="application/pdf,.pdf" onChange={handlePdfPick} className="hidden" />
                </label>
                {pdfDataUrl && (
                  <button type="button" onClick={() => { setPdfDataUrl(undefined); setPdfFileName(undefined); }} className="rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:text-rose-600" aria-label="إزالة ملف PDF">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label className="flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-teal-400 bg-white px-3 text-xs font-bold text-teal-800 hover:bg-teal-50">
                  <Upload className="h-4 w-4 shrink-0" />
                  <span>{imageDataUrl ? "تم إرفاق صورة صفحة الدرس ✓" : "رفع صورة صفحة الكتاب / مسألة (اختياري)"}</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImagePick} className="hidden" />
                </label>
                {imageDataUrl && (
                  <button type="button" onClick={() => setImageDataUrl(undefined)} className="rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:text-rose-600" aria-label="إزالة الصورة">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {tab === "lesson" && (
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">نموذج التحضير</label>
                  <select value={framework} onChange={e => setFramework(e.target.value as any)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                    <option value="5e">دورة التعلم الخماسية (5E)</option>
                    <option value="bloom">تصنيف بلوم المعرفي</option>
                    <option value="active">التعلم النشط والتمايز</option>
                    {stage === "رياض أطفال" && <option value="kg-weekly">خطة وحدة أسبوعية لرياض الأطفال</option>}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">مدة الحصة (دقيقة)</label>
                  <input type="number" min={15} max={180} value={durationMinutes} onChange={e => setDurationMinutes(Number(e.target.value) || 45)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">ملاحظات أو أهداف إضافية (اختياري)</label>
                  <input value={notes} onChange={e => setNotes(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="مثال: التركيز على مهارات التفكير العليا..." />
                </div>
              </div>
            )}

            {tab === "slides" && (
              <div className="mt-4 flex flex-wrap items-end gap-4">
                <div className="w-44">
                  <label className="mb-1 block text-xs font-bold text-slate-700">عدد الشرائح (4–15)</label>
                  <input type="number" min={4} max={15} value={slideCount} onChange={e => setSlideCount(Math.min(15, Math.max(4, Number(e.target.value) || 7)))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
                </div>
                <p className="text-xs text-slate-500">يتم تصدير العرض تلقائياً كملف PowerPoint (.pptx) عربي RTL جاهز للعرض في الفصل.</p>
              </div>
            )}

            {tab === "nafs" && (
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">نوع الاختبار</label>
                  <select value={examType} onChange={e => setExamType(e.target.value as any)} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
                    <option value="nafs">اختبار نافس الوطني</option>
                    <option value="timss">اختبار TIMSS الدولي</option>
                    <option value="diagnostic">تشخيصي قبلي للفاقد</option>
                    <option value="unit">اختبار وحدة شامل</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">عدد الأسئلة (3–20)</label>
                  <input type="number" min={3} max={20} value={questionCount} onChange={e => setQuestionCount(Math.min(20, Math.max(3, Number(e.target.value) || 6)))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-bold text-slate-700">نص مرجعي إضافي (اختياري)</label>
                  <textarea value={sourceText} onChange={e => setSourceText(e.target.value)} rows={2} className="w-full rounded-xl border border-slate-300 p-2.5 text-sm" placeholder="الصق فقرة من الدرس أو نواتج التعلم المستهدفة..." />
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              {tab === "lesson" && (
                <Button
                  disabled={lessonMut.isPending || !topic.trim()}
                  onClick={async () => {
                    try {
                      const res = await lessonMut.mutateAsync({ subject, grade, stage, topic, framework, durationMinutes, notes: notes || undefined, imageDataUrl, pdfDataUrl });
                      setLessonResult(res.plan);
                      toast.success("تم إعداد تحضير الدرس بنجاح");
                    } catch (err: any) { toast.error(err?.message || "تعذر توليد التحضير"); }
                  }}
                >
                  {lessonMut.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <Sparkles className="ml-2 h-4 w-4" />}
                  توليد تحضير الدرس + صيغة مدرستي
                </Button>
              )}
              {tab === "worksheet" && (
                <Button
                  disabled={worksheetMut.isPending || !topic.trim()}
                  onClick={async () => {
                    try {
                      const res = await worksheetMut.mutateAsync({ subject, grade, topic, objective: notes || undefined, imageDataUrl, pdfDataUrl });
                      setWorksheetResult(res.worksheet);
                      toast.success("تم توليد ورقة العمل المتمايزة (3 مستويات)");
                    } catch (err: any) { toast.error(err?.message || "تعذر توليد ورقة العمل"); }
                  }}
                >
                  {worksheetMut.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <Layers className="ml-2 h-4 w-4" />}
                  توليد ورقة عمل بـ 3 مستويات
                </Button>
              )}
              {tab === "slides" && (
                <Button
                  disabled={slidesMut.isPending || !topic.trim()}
                  onClick={async () => {
                    try {
                      const res = await slidesMut.mutateAsync({ subject, grade, topic, slideCount, schoolName: schoolDisplayName, presenter: profile.fullName || undefined, imageDataUrl, pdfDataUrl });
                      setSlidesResult(res);
                      toast.success(`تم إنشاء عرض PowerPoint من ${res.slideCount} شرائح`);
                    } catch (err: any) { toast.error(err?.message || "تعذر توليد العرض التقديمي"); }
                  }}
                >
                  {slidesMut.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <Presentation className="ml-2 h-4 w-4" />}
                  توليد وتحميل عرض PPTX
                </Button>
              )}
              {tab === "nafs" && (
                <Button
                  disabled={nafsMut.isPending || !topic.trim()}
                  onClick={async () => {
                    try {
                      setPublishedCapsule(null);
                      const res = await nafsMut.mutateAsync({ subject, grade, topic, examType, questionCount, sourceText: sourceText || undefined, imageDataUrl, pdfDataUrl });
                      setNafsResult(res.drill);
                      toast.success("تم توليد الاختبار وجدول المواصفات");
                    } catch (err: any) { toast.error(err?.message || "تعذر توليد الاختبار"); }
                  }}
                >
                  {nafsMut.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <ClipboardCheck className="ml-2 h-4 w-4" />}
                  توليد اختبار + نموذج إجابة
                </Button>
              )}
            </div>
          </section>
        )}

        {/* Voice-to-Evidence Anti-Hallucination Tab */}
        {tab === "voice" && (
          <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <div>
                <strong>حماية ضد الهلوسة والاختلاق:</strong> لا يقوم النظام باختلاق أي تاريخ أو عدد مستفيدين أو أسماء لم تذكرها؛ أي معلومة غير مذكورة تُوسم تلقائياً بـ <code>[غير مذكور — يُكمَل يدوياً]</code>.
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">المعيار أو المجال المستهدف (اختياري)</label>
                <input value={criterionHint} onChange={e => setCriterionHint(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div className="flex items-end gap-2">
                <Button type="button" variant={isRecording ? "destructive" : "outline"} onClick={toggleRecording} className="w-full">
                  {isRecording ? <Square className="ml-2 h-4 w-4" /> : <Mic className="ml-2 h-4 w-4" />}
                  {isRecording ? "إيقاف التسجيل الصوتي" : audioDataUrl ? "إعادة التسجيل الصوتي ✓" : "بدء تسجيل صوتي (30 ثانية)"}
                </Button>
              </div>
            </div>
            <div className="mt-4">
              <label className="mb-1 block text-xs font-bold text-slate-700">أو اكتب/ألصق الإملاء الصوتي السريع</label>
              <textarea
                value={transcriptText}
                onChange={e => setTranscriptText(e.target.value)}
                rows={4}
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
                placeholder="مثال: نفذت اليوم الاثنين درساً تطبيقياً في الكسور المتكافئة للصف الخامس بحضور 24 طالباً باستخدام استراتيجية فكر زاوج شارك..."
              />
            </div>
            <div className="mt-4">
              <Button
                disabled={voiceMut.isPending || (!transcriptText.trim() && !audioDataUrl)}
                onClick={async () => {
                  try {
                    const res = await voiceMut.mutateAsync({
                      roleTitle: profile.jobTitle || "معلم",
                      criterionHint: criterionHint || undefined,
                      transcriptText: transcriptText.trim() || undefined,
                      audioDataUrl,
                    });
                    setVoiceResult(res.evidenceReport);
                    toast.success("تم توليد بطاقة التقرير والشاهد بنجاح");
                  } catch (err: any) { toast.error(err?.message || "تعذر توليد التقرير الصوتي"); }
                }}
              >
                {voiceMut.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <Sparkles className="ml-2 h-4 w-4" />}
                تحويل إلى تقرير وشاهد رسمي
              </Button>
            </div>
          </section>
        )}

        {/* Training Kit Tab */}
        {tab === "training" && (
          <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">عنوان الحقيبة التدريبية</label>
                <input value={trnTitle} onChange={e => setTrnTitle(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="مثال: توظيف التقويم التكويني الرقمي" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">الفئة المستهدفة</label>
                <input value={trnAudience} onChange={e => setTrnAudience(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-700">عدد الساعات</label>
                <input type="number" min={1} max={30} value={trnHours} onChange={e => setTrnHours(Number(e.target.value) || 4)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="mt-4">
              <Button
                disabled={trnMut.isPending || !trnTitle.trim()}
                onClick={async () => {
                  try {
                    const res = await trnMut.mutateAsync({
                      title: trnTitle,
                      targetAudience: trnAudience,
                      durationHours: trnHours,
                      schoolName: schoolDisplayName,
                      presenter: profile.fullName || undefined,
                    });
                    setTrnResult(res);
                    toast.success("تم إعداد الحقيبة التدريبية + عرض PPTX");
                  } catch (err: any) { toast.error(err?.message || "تعذر إعداد الحقيبة"); }
                }}
              >
                {trnMut.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <GraduationCap className="ml-2 h-4 w-4" />}
                توليد الحقيبة التدريبية (دليل مدرب + متدرب + PPTX)
              </Button>
            </div>
          </section>
        )}

        {/* Result Renderers */}
        {tab === "lesson" && lessonResult && (
          <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <h2 className="text-lg font-black text-slate-900">{String(lessonResult.title ?? topic)}</h2>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    navigator.clipboard.writeText(String(lessonResult.madrasatiFormattedText ?? JSON.stringify(lessonResult, null, 2)));
                    toast.success("تم النسخ بصيغة مهيّأة لمنصة مدرستي");
                  }}
                >
                  <Copy className="ml-1.5 h-4 w-4" />
                  نسخ مهيّأ لمدرستي
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={exportDocxMut.isPending}
                  onClick={() =>
                    handleExportStudioDocx({
                      title: String(lessonResult.title ?? topic),
                      subtitle: `${subject} — ${grade} (${stage})`,
                      sections: [
                        ...(lessonResult.warmup ? [{ heading: "التهيئة", paragraphs: [String(lessonResult.warmup)] }] : []),
                        ...(Array.isArray(lessonResult.objectives)
                          ? [{ heading: "الأهداف التعليمية", bullets: lessonResult.objectives.map((o: any) => `${String(o.text ?? o)}${o.bloomLevel ? ` (${o.bloomLevel})` : ""}`) }]
                          : []),
                        ...(Array.isArray(lessonResult.stages)
                          ? [{ heading: "مراحل تنفيذ الدرس", bullets: lessonResult.stages.map((st: any) => `${st.name} (${st.durationMinutes ?? ""} د) — المعلم: ${st.teacherRole ?? ""} | الطالب: ${st.studentRole ?? ""}`) }]
                          : []),
                        ...(lessonResult.homework ? [{ heading: "الواجب المنزلي", paragraphs: [String(lessonResult.homework)] }] : []),
                      ],
                    })
                  }
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  تصدير Word (.docx)
                </Button>
                <Button size="sm" onClick={() => saveToCloudWork(`تحضير درس: ${lessonResult.title ?? topic}`, String(lessonResult.warmup ?? lessonResult.title ?? topic), "plan", String(lessonResult.madrasatiFormattedText ?? JSON.stringify(lessonResult, null, 2)))}>
                  <Save className="ml-1.5 h-4 w-4" />
                  حفظ في سحابة أعمالي
                </Button>
              </div>
            </div>
            {lessonResult.warmup && (
              <div className="rounded-xl bg-amber-50 p-3.5 text-sm text-amber-950">
                <strong>التهيئة:</strong> {String(lessonResult.warmup)}
              </div>
            )}
            {Array.isArray(lessonResult.objectives) && (
              <div>
                <h3 className="mb-2 text-sm font-bold text-slate-800">الأهداف التعليمية ومستويات بلوم</h3>
                <ul className="space-y-1.5 text-sm">
                  {lessonResult.objectives.map((o: any, i: number) => (
                    <li key={i} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                      <span>{String(o.text ?? o)}</span>
                      {o.bloomLevel && <span className="rounded-full bg-teal-100 px-2.5 py-0.5 text-xs font-bold text-teal-800">{String(o.bloomLevel)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {Array.isArray(lessonResult.stages) && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {lessonResult.stages.map((st: any, i: number) => (
                  <div key={i} className="rounded-xl border border-slate-200 p-3.5 text-sm">
                    <div className="mb-1 flex items-center justify-between font-bold text-teal-800">
                      <span>{String(st.name)}</span>
                      <span className="text-xs text-slate-500">{String(st.durationMinutes ?? "")} د</span>
                    </div>
                    <p className="text-xs text-slate-700"><strong>المعلم:</strong> {String(st.teacherRole ?? "")}</p>
                    <p className="mt-1 text-xs text-slate-700"><strong>الطالب:</strong> {String(st.studentRole ?? "")}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === "worksheet" && worksheetResult && (
          <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <h2 className="text-lg font-black text-slate-900">{String(worksheetResult.title ?? topic)}</h2>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={exportDocxMut.isPending}
                  onClick={() =>
                    handleExportStudioDocx({
                      title: String(worksheetResult.title ?? topic),
                      subtitle: `ورقة عمل متمايزة — ${subject} — ${grade}`,
                      sections: (["remedial", "standard", "enrichment"] as const)
                        .map(k => worksheetResult.levels?.[k])
                        .filter(Boolean)
                        .map((lvl: any) => ({
                          heading: String(lvl.label ?? "مستوى"),
                          paragraphs: lvl.instructions ? [String(lvl.instructions)] : [],
                          bullets: Array.isArray(lvl.questions)
                            ? lvl.questions.map((item: any, idx: number) => `${idx + 1}. ${String(item.q ?? item)}${item.answer ? ` — الإجابة: ${item.answer}` : ""}`)
                            : [],
                        })),
                    })
                  }
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  تصدير Word (.docx)
                </Button>
                <Button size="sm" variant="outline" onClick={() => window.print()}>طباعة ورقة العمل</Button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {(["remedial", "standard", "enrichment"] as const).map(levelKey => {
                const lvl = worksheetResult.levels?.[levelKey];
                if (!lvl) return null;
                return (
                  <div key={levelKey} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <h3 className="mb-2 text-sm font-black text-teal-800">{String(lvl.label ?? levelKey)}</h3>
                    <p className="mb-3 text-xs text-slate-600">{String(lvl.instructions ?? "")}</p>
                    <ol className="list-decimal space-y-2 pr-4 text-xs text-slate-800">
                      {Array.isArray(lvl.questions) && lvl.questions.map((item: any, idx: number) => (
                        <li key={idx}>
                          <p className="font-semibold">{String(item.q ?? item)}</p>
                          {item.answer && <p className="mt-0.5 text-emerald-700">الإجابة: {String(item.answer)}</p>}
                        </li>
                      ))}
                    </ol>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {tab === "slides" && slidesResult && (
          <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-lg font-black text-slate-900">{slidesResult.title}</h2>
                <p className="text-xs text-slate-600">{slidesResult.subtitle} — {slidesResult.slideCount} شرائح</p>
              </div>
              <Button
                onClick={() => downloadBase64File(slidesResult.pptxBase64, slidesResult.filename, "application/vnd.openxmlformats-officedocument.presentationml.presentation")}
              >
                <Download className="ml-1.5 h-4 w-4" />
                تحميل ملف PowerPoint (.pptx)
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {slidesResult.slides.map((sl, i) => (
                <div key={i} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="mb-2 text-xs font-bold text-teal-700">شريحة {i + 1}</div>
                  <h3 className="mb-2 text-sm font-black text-slate-900">{sl.title}</h3>
                  <ul className="list-disc space-y-1 pr-4 text-xs text-slate-700">
                    {sl.bullets.map((b, bi) => <li key={bi}>{b}</li>)}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === "nafs" && nafsResult && (
          <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <h2 className="text-lg font-black text-slate-900">{String(nafsResult.title ?? topic)}</h2>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  className="bg-emerald-700 hover:bg-emerald-800 text-white"
                  disabled={createOnlineExamMut.isPending}
                  onClick={handlePublishNafsCapsule}
                >
                  {createOnlineExamMut.isPending ? <Loader2 className="ml-1.5 h-4 w-4 animate-spin" /> : <QrCode className="ml-1.5 h-4 w-4" />}
                  نشر كبسولة تدريب تفاعلية للطلاب (رابط + QR)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={exportDocxMut.isPending}
                  onClick={() =>
                    handleExportStudioDocx({
                      title: String(nafsResult.title ?? topic),
                      subtitle: `${subject} — ${grade}`,
                      sections: [
                        ...(nafsResult.instructions ? [{ heading: "تعليمات الاختبار", paragraphs: [String(nafsResult.instructions)] }] : []),
                        {
                          heading: "الأسئلة ونموذج الإجابة",
                          bullets: Array.isArray(nafsResult.questions)
                            ? nafsResult.questions.map((q: any, idx: number) => `س${q.number ?? idx + 1}: ${String(q.stem ?? "")}${Array.isArray(q.options) && q.options.length ? ` | الخيارات: ${q.options.join(" / ")}` : ""} — الإجابة: ${String(q.correctAnswer ?? "")}`)
                            : [],
                        },
                      ],
                    })
                  }
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  تصدير Word (.docx)
                </Button>
                <Button size="sm" onClick={() => saveToCloudWork(`اختبار ${nafsResult.title ?? topic}`, String(nafsResult.instructions ?? nafsResult.title ?? topic), "report", JSON.stringify(nafsResult.questions ?? [], null, 2))}>
                  <Save className="ml-1.5 h-4 w-4" />
                  حفظ في أعمالي
                </Button>
              </div>
            </div>
            {publishedCapsule && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-300 bg-emerald-50/80 p-4">
                <div className="space-y-2 flex-1 min-w-[220px]">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-3 py-0.5 text-xs font-bold text-white">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    كبسولة التدريب التفاعلية منشورة ({publishedCapsule.questionCount} أسئلة)
                  </div>
                  <p className="text-xs text-emerald-950">شارك الرابط أو رمز QR مع الطلاب للتدرب المباشر والتصحيح الآلي الفوري دون تسجيل حساب للطالب:</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 break-all" dir="ltr">{publishedCapsule.url}</code>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        navigator.clipboard.writeText(publishedCapsule.url);
                        toast.success("تم نسخ رابط الكبسولة التفاعلية");
                      }}
                    >
                      <Copy className="ml-1.5 h-3.5 w-3.5" />
                      نسخ الرابط
                    </Button>
                    <a
                      href={publishedCapsule.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      معاينة صفحة الطالب
                    </a>
                  </div>
                </div>
                <img src={publishedCapsule.qrDataUrl} alt="رمز QR لكبسولة التدريب" className="h-32 w-32 rounded-xl border border-emerald-200 bg-white p-1.5 shadow-sm" />
              </div>
            )}
            {Array.isArray(nafsResult.questions) && (
              <div className="space-y-3">
                {nafsResult.questions.map((q: any, i: number) => (
                  <div key={i} className="rounded-xl border border-slate-200 p-4 text-sm">
                    <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
                      <span>سؤال {q.number ?? i + 1} • {String(q.cognitiveLevel ?? "")}</span>
                      <span>{String(q.marks ?? 1)} درجة</span>
                    </div>
                    <p className="font-bold text-slate-900">{String(q.stem ?? "")}</p>
                    {Array.isArray(q.options) && q.options.length > 0 && (
                      <ul className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-xs">
                        {q.options.map((opt: any, oi: number) => (
                          <li key={oi} className="rounded-lg bg-slate-50 px-2.5 py-1.5">{String(opt)}</li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-2 text-xs font-bold text-emerald-700">الإجابة الصحيحة: {String(q.correctAnswer ?? "")}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === "voice" && voiceResult && (
          <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-lg font-black text-slate-900">{String(voiceResult.title ?? "بطاقة تقرير وشاهد")}</h2>
                <p className="text-xs text-teal-700">المعيار المقترح: {String(voiceResult.suggestedCriterion ?? criterionHint)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={exportDocxMut.isPending}
                  onClick={() =>
                    handleExportStudioDocx({
                      title: String(voiceResult.title ?? "بطاقة تقرير وشاهد"),
                      subtitle: `المعيار: ${String(voiceResult.suggestedCriterion ?? criterionHint)}`,
                      sections: [
                        { heading: "ملخص التقرير والشاهد", paragraphs: [String(voiceResult.summary ?? "")] },
                        {
                          heading: "بيانات التوثيق",
                          bullets: [
                            `تاريخ التنفيذ: ${String(voiceResult.executionDate ?? "[غير مذكور — يُكمَل يدوياً]")}`,
                            `عدد المستفيدين: ${String(voiceResult.beneficiariesCount ?? "[غير مذكور — يُكمَل يدوياً]")}`,
                            ...(voiceResult.impactEvidence ? [`شاهد الأثر: ${String(voiceResult.impactEvidence)}`] : []),
                          ],
                        },
                        ...(Array.isArray(voiceResult.objectives) && voiceResult.objectives.length
                          ? [{ heading: "الأهداف", bullets: voiceResult.objectives.map(String) }]
                          : []),
                      ],
                    })
                  }
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  تصدير Word (.docx)
                </Button>
                <Button size="sm" onClick={() => saveToCloudWork(String(voiceResult.title ?? "شاهد صوتي"), String(voiceResult.summary ?? ""), "report", String(voiceResult.impactEvidence ?? voiceResult.transcript ?? ""))}>
                  <Save className="ml-1.5 h-4 w-4" />
                  حفظ كشاهد سحابي
                </Button>
              </div>
            </div>
            <p className="text-sm leading-7 text-slate-800">{String(voiceResult.summary ?? "")}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-xl bg-slate-50 p-3"><strong>تاريخ التنفيذ:</strong> {String(voiceResult.executionDate ?? "[غير مذكور — يُكمَل يدوياً]")}</div>
              <div className="rounded-xl bg-slate-50 p-3"><strong>عدد المستفيدين:</strong> {String(voiceResult.beneficiariesCount ?? "[غير مذكور — يُكمَل يدوياً]")}</div>
            </div>
            {Array.isArray(voiceResult.missingFields) && voiceResult.missingFields.length > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div><strong>حقول تحتاج إكمالاً يدوياً:</strong> {voiceResult.missingFields.join("، ")}</div>
              </div>
            )}
          </section>
        )}

        {tab === "training" && trnResult && (
          <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-lg font-black text-slate-900">{String(trnResult.kit.title ?? trnTitle)}</h2>
                <p className="text-xs text-slate-600">{String(trnResult.kit.generalGoal ?? "")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={exportDocxMut.isPending}
                  onClick={() =>
                    handleExportStudioDocx({
                      title: String(trnResult.kit.title ?? trnTitle),
                      subtitle: `حقيبة تدريبية — ${trnAudience} (${trnHours} ساعات)`,
                      sections: [
                        ...(trnResult.kit.generalGoal ? [{ heading: "الهدف العام", paragraphs: [String(trnResult.kit.generalGoal)] }] : []),
                        ...(Array.isArray(trnResult.kit.detailedObjectives)
                          ? [{ heading: "الأهداف التفصيلية", bullets: trnResult.kit.detailedObjectives.map(String) }]
                          : []),
                        ...(Array.isArray(trnResult.kit.sessions)
                          ? trnResult.kit.sessions.map((s: any, idx: number) => ({
                              heading: `الجلسة ${s.number ?? idx + 1}: ${String(s.title ?? "")}`,
                              paragraphs: s.trainerNotes ? [`إرشادات المدرب: ${String(s.trainerNotes)}`] : [],
                              bullets: Array.isArray(s.activities) ? s.activities.map(String) : [],
                            }))
                          : []),
                      ],
                    })
                  }
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  تصدير Word (.docx)
                </Button>
                <Button onClick={() => downloadBase64File(trnResult.pptxBase64, trnResult.filename, "application/vnd.openxmlformats-officedocument.presentationml.presentation")}>
                  <Download className="ml-1.5 h-4 w-4" />
                  تحميل عرض الحقيبة (.pptx)
                </Button>
              </div>
            </div>
            {Array.isArray(trnResult.kit.sessions) && (
              <div className="space-y-3">
                {trnResult.kit.sessions.map((s: any, i: number) => (
                  <div key={i} className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
                    <h3 className="mb-1 text-sm font-bold text-teal-800">الجلسة {s.number ?? i + 1}: {String(s.title ?? "")}</h3>
                    <p className="text-slate-700"><strong>إرشادات المدرب:</strong> {String(s.trainerNotes ?? "")}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}

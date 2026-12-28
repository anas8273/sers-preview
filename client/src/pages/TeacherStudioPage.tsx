import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import QRCode from "qrcode";
import { trpc } from "@/lib/trpc";
import { useUserStore } from "@/stores/userStore";
import { resolveTruthfulAiBadge } from "@/lib/ai-classification-client";
import { adaptNafsQuestionsWithValidation } from "@shared/nafs-exam-adapter";
import {
  Sparkles, BookOpen, Layers, Presentation, ClipboardCheck, Mic, Square,
  Copy, Download, Save, Upload, GraduationCap, CheckCircle2, AlertTriangle, Loader2, ArrowRight,
  FileText, QrCode, ExternalLink, X, Eye, EyeOff, RotateCcw, RefreshCw, Gamepad2,
} from "lucide-react";
import { Button } from "@/components/ui/button";

type StudioTab = "lesson" | "worksheet" | "slides" | "nafs" | "voice" | "training";

function normalizeNafsRawQuestionsForValidation(rawQuestions: unknown): unknown {
  if (!Array.isArray(rawQuestions)) return rawQuestions;
  // N01: Normalize Arabic/European decimal comma ("٢,٥" -> "2.5") before adapter resolution
  return rawQuestions.map(item => {
    if (!item || typeof item !== "object") return item;
    const rec = item as Record<string, unknown>;
    const normDecimalComma = (v: unknown) =>
      typeof v === "string" ? v.replace(/([\d٠-٩])[,،]([\d٠-٩])/g, "$1.$2") : v;
    return {
      ...rec,
      correctAnswer: normDecimalComma(rec.correctAnswer),
      options: Array.isArray(rec.options) ? rec.options.map(normDecimalComma) : rec.options,
    };
  });
}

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
  const [learnerNeedsProfile, setLearnerNeedsProfile] = useState<
    "remedial_reading" | "visual_scaffolding" | "gifted_extension" | "mixed_ability" | "kinesthetic_applied"
  >("mixed_ability");
  const [learnerNeedsDescriptionAr, setLearnerNeedsDescriptionAr] = useState(
    "تفاوت مستويات الإتقان داخل الصف والحاجة لسقالات تعلم متدرجة",
  );
  const [worksheetObjective, setWorksheetObjective] = useState("");
  const [showTeacherKeyPreview, setShowTeacherKeyPreview] = useState(false);
  const [nafsValidationErrors, setNafsValidationErrors] = useState<Array<{ index: number; id: string; reason: string }>>([]);
  const [recomputingQuestionNo, setRecomputingQuestionNo] = useState<number | null>(null);
  const [savedStudioWorkId, setSavedStudioWorkId] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    const raw = new URLSearchParams(window.location.search).get("workId");
    const num = raw ? Number(raw) : NaN;
    return Number.isInteger(num) && num > 0 ? num : null;
  });

  // Outputs
  const [lessonResult, setLessonResult] = useState<Record<string, any> | null>(null);
  const [worksheetResult, setWorksheetResult] = useState<Record<string, any> | null>(null);
  const [differentiatedBundle, setDifferentiatedBundle] = useState<{
    teacherKeyExportBlocked?: boolean;
    teacherKeyBlockReasonAr?: string | null;
    pack: {
      title: string;
      subject: string;
      grade: string;
      objective: string;
      differentiationRationaleAr: string;
      scaffoldingStepsAr: string[];
      followUpPlanAr: string[];
      curriculumAlignmentNoteAr: string;
      questions: Array<{
        questionId?: string;
        number: number;
        revision?: number;
        promptHash?: string;
        answerKeyStatus?: "verified" | "recomputed_auto" | "stale_requires_verification";
        invalidationReasonAr?: string | null;
        tier: string;
        promptAr: string;
        studentHintAr: string;
        correctAnswerAr: string;
        solutionStepsAr: string;
        rubricAr?: string;
        teacherNoteAr: string;
      }>;
      studentSlides: Array<{ slideNumber: number; title: string; bullets: string[]; studentNavigationCueAr: string }>;
      evidenceContract: { role: "supporting_material"; countsAsExecutionProof: false; noticeAr: string };
      retrievedReferences?: Array<{ id: string; titleAr: string; source: string; version: string }>;
    };
    studentWorksheetDocx: { base64: string; filename: string; mimeType: string; containsAnswers: false };
    teacherAnswerKeyDocx: { blocked?: boolean; blockReasonAr?: string | null; base64: string; filename: string; mimeType: string; containsAnswers: boolean };
    studentSlidesPptx: { base64: string; filename: string; mimeType: string; slideCount: number; containsTeacherKeyOrNotes: false };
  } | null>(null);
  const [previousQuestionEdit, setPreviousQuestionEdit] = useState<{
    number: number;
    promptAr: string;
    correctAnswerAr: string;
    solutionStepsAr: string;
    studentHintAr: string;
    rubricAr?: string;
    teacherNoteAr: string;
    answerKeyStatus?: "verified" | "recomputed_auto" | "stale_requires_verification";
  } | null>(null);
  const [verifiedAnswerDrafts, setVerifiedAnswerDrafts] = useState<
    Record<number, { correctAnswerAr: string; solutionStepsAr: string; humanVerified: boolean }>
  >({});
  const [bundleEditedDirty, setBundleEditedDirty] = useState(false);
  const [slidesResult, setSlidesResult] = useState<{ title: string; subtitle: string; slides: Array<{ title: string; bullets: string[]; notes?: string }>; pptxBase64: string; filename: string; slideCount: number } | null>(null);
  const [nafsResult, setNafsResult] = useState<Record<string, any> | null>(null);
  const [voiceResult, setVoiceResult] = useState<Record<string, any> | null>(null);
  const [trnResult, setTrnResult] = useState<{ kit: Record<string, any>; pptxBase64: string; filename: string; slideCount: number } | null>(null);

  const aiStatusQuery = trpc.aiAccess.status.useQuery(undefined, { retry: false });
  const studioAiBadge = resolveTruthfulAiBadge(aiStatusQuery.data);
  const lessonMut = trpc.studio.generateLessonPlan.useMutation();
  const worksheetMut = trpc.studio.generateWorksheet.useMutation();
  const differentiatedPackMut = trpc.studio.generateDifferentiatedPack.useMutation();
  const recomputeKeyMut = trpc.studio.recomputeQuestionKey.useMutation();
  const slidesMut = trpc.studio.generateSlides.useMutation();
  const nafsMut = trpc.studio.generateNafsDrill.useMutation();
  const voiceMut = trpc.studio.voiceToEvidence.useMutation();
  const trnMut = trpc.studio.generateTrainingKit.useMutation();
  const exportDocxMut = trpc.studio.exportDocx.useMutation();
  const createWorkMut = trpc.domain.work.create.useMutation();
  const createReferenceAssetMut = trpc.domain.asset.createReference.useMutation();
  const linkAssetToWorkMut = trpc.domain.asset.linkToWork.useMutation();
  const saveReportDraftMut = trpc.domain.reportDraft.save.useMutation();
  const createOnlineExamMut = trpc.onlineExam.create.useMutation();
  const trpcUtils = trpc.useUtils();
  const hydratedDraftRef = useRef<number | null>(null);

  // K02: Rehydrate saved Studio differentiated pack from cloud draft when opened via ?workId=...
  const savedDraftQuery = trpc.domain.reportDraft.get.useQuery(
    { workItemId: savedStudioWorkId ?? 0 },
    { enabled: Boolean(savedStudioWorkId), retry: false, refetchOnWindowFocus: false },
  );
  useEffect(() => {
    const workId = savedStudioWorkId;
    const fields = savedDraftQuery.data?.draft?.fields as Record<string, unknown> | undefined;
    if (!workId || !fields || hydratedDraftRef.current === workId) return;
    const rawPack = typeof fields.studioPackJson === "string" ? fields.studioPackJson : "";
    if (!rawPack) return;
    try {
      const parsed = JSON.parse(rawPack) as {
        pack?: NonNullable<typeof differentiatedBundle>["pack"];
        learnerNeedsProfile?: typeof learnerNeedsProfile;
        learnerNeedsDescriptionAr?: string;
      };
      if (parsed?.pack && Array.isArray(parsed.pack.questions)) {
        hydratedDraftRef.current = workId;
        setTab("worksheet");
        setTopic(parsed.pack.title || "");
        setSubject(parsed.pack.subject || subject);
        setGrade(parsed.pack.grade || grade);
        setWorksheetObjective(parsed.pack.objective || "");
        if (parsed.learnerNeedsProfile) setLearnerNeedsProfile(parsed.learnerNeedsProfile);
        if (parsed.learnerNeedsDescriptionAr) setLearnerNeedsDescriptionAr(parsed.learnerNeedsDescriptionAr);
        const hasStale = parsed.pack.questions.some(q => q.answerKeyStatus === "stale_requires_verification");
        setDifferentiatedBundle({
          teacherKeyExportBlocked: hasStale,
          teacherKeyBlockReasonAr: hasStale ? "توجد أسئلة معدّلة في المسودة المحفوظة تحتاج إعادة حساب أو تحقق المعلم." : null,
          pack: parsed.pack,
          studentWorksheetDocx: { base64: "", filename: "", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", containsAnswers: false },
          teacherAnswerKeyDocx: { blocked: hasStale, blockReasonAr: null, base64: "", filename: "", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", containsAnswers: !hasStale },
          studentSlidesPptx: { base64: "", filename: "", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", slideCount: parsed.pack.studentSlides?.length ?? 6, containsTeacherKeyOrNotes: false },
        });
        setBundleEditedDirty(true);
        toast.info("تمت استعادة حزمة الاستوديو المحفوظة — يمكنك تعديل الأسئلة وإعادة الحساب قبل التصدير.");
      }
    } catch {
      // Ignore malformed legacy draft JSON
    }
  }, [savedStudioWorkId, savedDraftQuery.data, subject, grade]);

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

  const handleRecomputeSingleQuestion = async (questionNumber: number, promptAr: string) => {
    const trimmed = promptAr.trim();
    if (!trimmed) {
      toast.error("أدخل نص السؤال أولًا قبل إعادة الحساب.");
      return;
    }
    setRecomputingQuestionNo(questionNumber);
    try {
      const res = await recomputeKeyMut.mutateAsync({ promptAr: trimmed });
      if (res.recomputed) {
        setDifferentiatedBundle(curr => {
          if (!curr) return null;
          const nextQuestions = curr.pack.questions.map(q =>
            q.number === questionNumber
              ? {
                  ...q,
                  promptAr: trimmed,
                  answerKeyStatus: "recomputed_auto" as const,
                  invalidationReasonAr: null,
                  correctAnswerAr: res.correctAnswerAr,
                  solutionStepsAr: res.solutionStepsAr,
                  studentHintAr: res.studentHintAr,
                  rubricAr: res.rubricAr,
                  teacherNoteAr: res.teacherNoteAr,
                }
              : q,
          );
          const remainingStale = nextQuestions.filter(q => q.answerKeyStatus === "stale_requires_verification");
          return {
            ...curr,
            teacherKeyExportBlocked: remainingStale.length > 0,
            teacherKeyBlockReasonAr:
              remainingStale.length > 0
                ? `توجد أسئلة أخرى (${remainingStale.map(q => q.number).join("، ")}) بانتظار التحقق.`
                : null,
            pack: { ...curr.pack, questions: nextQuestions },
          };
        });
        setBundleEditedDirty(true);
        toast.success(`أُعيد حساب مفتاح السؤال ${questionNumber} تلقائيًا: ${res.correctAnswerAr}`);
      } else {
        toast.info(res.messageAr);
      }
    } catch (err: any) {
      toast.error(err?.message || "تعذر إعادة حساب المفتاح");
    } finally {
      setRecomputingQuestionNo(null);
    }
  };

  const downloadDifferentiatedArtifact = async (
    kind: "studentWorksheetDocx" | "teacherAnswerKeyDocx" | "studentSlidesPptx",
  ) => {
    if (!differentiatedBundle) return;
    let activeBundle = differentiatedBundle;
    if (bundleEditedDirty || !differentiatedBundle[kind].base64) {
      try {
        const refreshed = await differentiatedPackMut.mutateAsync({
          title: differentiatedBundle.pack.title,
          subject: differentiatedBundle.pack.subject || subject.trim() || "مادة دراسية",
          grade: differentiatedBundle.pack.grade || grade.trim() || "صف دراسي",
          stage,
          role: profile.jobTitle || "معلم",
          objective: differentiatedBundle.pack.objective,
          learnerNeedsProfile,
          learnerNeedsDescriptionAr: learnerNeedsDescriptionAr.trim() || "تفاوت مستويات المتعلمين",
          schoolName: schoolDisplayName,
          presenter: profile.fullName || undefined,
          questionOverrides: differentiatedBundle.pack.questions.map(q => {
            const draft = verifiedAnswerDrafts[q.number];
            return {
              questionId: q.questionId,
              number: q.number,
              promptAr: q.promptAr.trim() || `سؤال ${q.number}`,
              ...(draft?.humanVerified && draft.correctAnswerAr.trim()
                ? {
                    verifiedAnswer: {
                      correctAnswerAr: draft.correctAnswerAr.trim(),
                      solutionStepsAr: draft.solutionStepsAr.trim() || "تم التحقق البشري من الحل.",
                      humanVerified: true as const,
                    },
                  }
                : {}),
            };
          }),
        });
        setDifferentiatedBundle(refreshed);
        setBundleEditedDirty(false);
        activeBundle = refreshed;
      } catch (err: any) {
        toast.error(err?.message || "تعذر تحديث ملفات التصدير بعد التعديل");
        return;
      }
    }
    if (kind === "teacherAnswerKeyDocx" && (activeBundle.teacherKeyExportBlocked || activeBundle.teacherAnswerKeyDocx.blocked)) {
      toast.error(
        activeBundle.teacherKeyBlockReasonAr ||
          activeBundle.teacherAnswerKeyDocx.blockReasonAr ||
          "تم حجب تصدير دليل المعلم لأن أحد الأسئلة المعدّلة يحتاج تأكيد مفتاح إجابته أولًا.",
      );
      return;
    }
    const target = activeBundle[kind];
    if (!target.base64) {
      toast.error("الملف المطلوب غير جاهز للتصدير بعد.");
      return;
    }
    downloadBase64File(target.base64, target.filename, target.mimeType);
  };

  const handlePublishNafsCapsule = async () => {
    if (!nafsResult) return;
    const validation = adaptNafsQuestionsWithValidation(
      normalizeNafsRawQuestionsForValidation(nafsResult.questions),
    );
    const extraMissingFillBlanks = validation.questions
      .map((q, idx) =>
        q.type === "fill-blank" && !q.correctAnswer?.trim()
          ? { index: idx, id: q.id, reason: `السؤال (${idx + 1}) من نوع إكمال الفراغ يفتقر إلى مفتاح إجابة محدد.` }
          : null,
      )
      .filter((x): x is { index: number; id: string; reason: string } => x !== null);
    const allErrors = [...validation.invalidQuestions, ...extraMissingFillBlanks];
    if (allErrors.length > 0) {
      setNafsValidationErrors(allErrors);
      toast.error(`لا يمكن نشر الكبسولة قبل مراجعة (${allErrors.length}) سؤال بمفتاح إجابة ناقص أو ملتبس.`);
      return;
    }
    setNafsValidationErrors([]);
    const adapted = validation.gradableQuestions;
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

  const saveToCloudWork = async (
    title: string,
    summary: string,
    category: "report" | "evidence" | "plan" = "report",
    implementationText?: string,
    structuredPackPayload?: Record<string, unknown>,
  ) => {
    try {
      const workType = category === "evidence" ? "portfolio" : "report";
      const targetWorkId =
        savedStudioWorkId && workType === "report"
          ? savedStudioWorkId
          : (await createWorkMut.mutateAsync({
              type: workType,
              title: title.slice(0, 180),
            }))?.id;
      if (targetWorkId && workType === "report") {
        setSavedStudioWorkId(targetWorkId);
      }
      // A25: Always persist Studio output as a durable supporting_material asset (NEVER execution_proof),
      // linked explicitly to the work so generating or printing NEVER auto-upgrades to execution credit.
      const supportingAssetText = [
        "[مادة تعليمية مساندة — قبل التطبيق الفعلي | countsAsExecutionProof=false]",
        `العنوان: ${title}`,
        summary,
        implementationText || "",
      ]
        .filter(Boolean)
        .join("\n\n")
        .slice(0, 9_500);
      let linkedAssetId: number | undefined;
      let assetLinkWarning: string | null = null;
      try {
        const asset = await createReferenceAssetMut.mutateAsync({
          title: `مادة مساندة: ${title}`.slice(0, 250),
          kind: "text",
          text: supportingAssetText,
          ownerType: "personal",
        });
        if (asset?.id && targetWorkId) {
          await linkAssetToWorkMut.mutateAsync({
            workItemId: targetWorkId,
            assetId: asset.id,
            role: "supporting_material",
            caption: "مادة تعليمية مساندة من الاستوديو — لا تُحتسب شاهد تنفيذ حتى توثيق التطبيق الفعلي.",
          });
          linkedAssetId = asset.id;
        }
      } catch (assetErr: any) {
        assetLinkWarning = assetErr?.message || "تعذر ربط أصل المادة المساندة تلقائيًا؛ تحقق من قائمة الأدلة بعد الحفظ.";
      }
      if (workType === "report" && targetWorkId) {
        let expectedRevision = 0;
        try {
          const existing = await trpcUtils.domain.reportDraft.get.fetch({ workItemId: targetWorkId });
          if (typeof existing?.draft?.revision === "number") {
            expectedRevision = existing.draft.revision;
          }
        } catch {
          expectedRevision = 0;
        }
        const safeSummary = (summary || title).slice(0, 19_500);
        const safeImpl = (implementationText || "").slice(0, 19_500);
        const studioPackJson = structuredPackPayload
          ? JSON.stringify(structuredPackPayload).slice(0, 19_500)
          : undefined;
        await saveReportDraftMut.mutateAsync({
          workItemId: targetWorkId,
          expectedRevision,
          templateId: "custom",
          themeId: "classic",
          fontFamily: "Cairo",
          fields: {
            summary: safeSummary,
            ...(safeImpl ? { implementation: safeImpl } : {}),
            ...(studioPackJson ? { studioPackJson } : {}),
          },
          evidenceAssetIds: linkedAssetId ? [linkedAssetId] : [],
        });
      }
      if (assetLinkWarning) {
        toast.warning("حُفظت المسودة، لكن تعذر ربط أصل المادة المساندة", { description: assetLinkWarning });
      } else {
        toast.success("تم الحفظ في سحابة أعمالك بصفة «مادة مساندة» (لا تُحتسب تنفيذًا تلقائيًا)", targetWorkId ? {
          action: { label: "فتح العمل", onClick: () => navigate(`/work/${targetWorkId}`) },
        } : undefined);
      }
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
    <main dir="rtl" className="min-h-screen min-w-0 overflow-x-clip bg-slate-50 pt-14 pb-24 lg:pt-0">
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
            <div className="flex items-center gap-2">
              <span
                data-testid="studio-ai-provider-status"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                  studioAiBadge.available
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                {studioAiBadge.labelAr}
              </span>
              <Button variant="outline" size="sm" className="min-h-11 px-3.5" onClick={() => navigate("/")}>
                <ArrowRight className="ml-1.5 h-4 w-4" />
                العودة للرئيسية
              </Button>
            </div>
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
                  className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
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
        {/* v8.1-S6 + v8.2-S14 Teaching Suite Discovery Cards */}
        <section
          data-testid="studio-s6-teaching-discovery"
          aria-label="أدوات التدريس والتصحيح والألعاب التفاعلية"
          className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 print:hidden"
        >
          <a
            href="/teaching/play"
            data-testid="studio-open-sers-play-card"
            onClick={(e) => {
              e.preventDefault();
              navigate("/teaching/play");
            }}
            className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#C8A24B]/60 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#063330] p-4 text-white shadow-sm transition hover:border-[#F3DFA2] hover:shadow-md"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-[#F3DFA2]/50 bg-[#F3DFA2]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#F3DFA2]">
                  SERS-PLAY · v8.2-S14
                </span>
                <Gamepad2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              </div>
              <h2 className="mt-2 text-sm font-black text-white">
                الألعاب التعليمية والسبورة بـ QR ومعامل PhET
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-emerald-50/90">
                ٦ ألعاب تفاعلية، تحدي نافس والكتاب التفاعلي، سبورة QR بلا دخول، تصدير PPTX مزدوج وتوثيق شاهد D007.
              </p>
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#F3DFA2] group-hover:underline">
              فتح استوديو SERS-PLAY
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>

          <a
            href="/teaching/omr"
            onClick={(e) => {
              e.preventDefault();
              navigate("/teaching/omr");
            }}
            className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#0B4F4A]/25 bg-gradient-to-l from-[#063330] to-[#0B4F4A] p-4 text-white shadow-sm transition hover:shadow-md"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-[#D4AF37]/45 bg-[#D4AF37]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#F7E39C]">
                  SERS-OMR · محلي 100%
                </span>
                <QrCode className="h-4 w-4 text-[#D4AF37]" aria-hidden="true" />
              </div>
              <h2 className="mt-2 text-sm font-black text-white">
                التصحيح الآلي بالكاميرا وتحليل الفقرات
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-emerald-50/90">
                أوراق تظليل RTL مع مسح محلي بلا رفع صور، مراجعة HITL، تحليل KS-10، ومساعد المقالي.
              </p>
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#F7E39C] group-hover:underline">
              فتح استوديو التصحيح
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>

          <a
            href="/teaching/qudrat"
            onClick={(e) => {
              e.preventDefault();
              navigate("/teaching/qudrat");
            }}
            className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#B7CEB8] bg-white p-4 shadow-sm transition hover:border-[#0B4F4A] hover:shadow-md"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
                  قياس · M-11
                </span>
                <GraduationCap className="h-4 w-4 text-[#0B4F4A]" aria-hidden="true" />
              </div>
              <h2 className="mt-2 text-sm font-black text-[#063330]">
                خطط القدرات والتحصيلي الذكية
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#2D4541]">
                خريطة فجوات المهارات الكمية واللفظية والتحصيلية وخطة أسبوعية تفاعلية قابلة للطباعة PDF.
              </p>
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#0B4F4A] group-hover:underline">
              فتح خطط القدرات والتحصيلي
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>

          <a
            href="/teaching/class-tools"
            onClick={(e) => {
              e.preventDefault();
              navigate("/teaching/class-tools");
            }}
            className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#D4AF37]/40 bg-[#FFFDF7] p-4 shadow-sm transition hover:border-[#735208] hover:shadow-md"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-[#D4AF37]/40 bg-[#FDF8E7] px-2.5 py-0.5 text-[11px] font-bold text-[#735208]">
                  بلا إنترنت · M-14
                </span>
                <Sparkles className="h-4 w-4 text-[#735208]" aria-hidden="true" />
              </div>
              <h2 className="mt-2 text-sm font-black text-[#063330]">
                أدوات الحصة للسبورة الذكية
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#2D4541]">
                عجلة الاختيار العادل، مؤقّت الحصة، موزّع المجموعات التعاونية، لوحة النقاط وبطاقة الخروج.
              </p>
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#735208] group-hover:underline">
              فتح أدوات الحصة التفاعلية
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>
        </section>

        {/* v8.1-S8 Daily Toolkit, 7 Free Teacher Tools, PE-SPORTS & v8.2-S12 Smart Classroom Seating Discovery */}
        <section
          data-testid="studio-s8-discovery"
          aria-label="حقيبة المعلم اليومية ومقاعد الفصل والأدوات المجانية والتربية البدنية"
          className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 print:hidden"
        >
          <a
            href="/teaching/toolkit"
            onClick={(e) => {
              e.preventDefault();
              navigate("/teaching/toolkit");
            }}
            className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#0D5C46]/25 bg-white p-4 shadow-sm transition hover:border-[#0D5C46] hover:shadow-md"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                  حقيبة المعلم اليومية · M-02 / M-03
                </span>
                <BookOpen className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              </div>
              <h2 className="mt-2 text-sm font-black text-slate-950">
                الخطة الأسبوعية وكشف المتابعة والرخصة المهنية
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                خطة أسبوعية A4، كشف متابعة، بطاقات واتساب، بنك ١٢٠+ عبارة، المراجع الصوتي وملف QR التفاعلي.
              </p>
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#0D5C46] group-hover:underline">
              فتح حقيبة المعلم اليومية
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>

          <a
            href="/teaching/seating"
            data-testid="studio-open-seating-card"
            onClick={(e) => {
              e.preventDefault();
              navigate("/teaching/seating");
            }}
            className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#0D5C46]/30 bg-gradient-to-l from-emerald-50/70 to-[#FFFDF7] p-4 shadow-sm transition hover:border-[#0D5C46] hover:shadow-md"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                  مقاعد الفصل الذكية · M-04
                </span>
                <Sparkles className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              </div>
              <h2 className="mt-2 text-sm font-black text-slate-950">
                مخطط مقاعد الفصل الذكي (صفوف / مجموعات / U)
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-700">
                توزيع ذكي يحترم أولوية الصف الأمامي وأزواج الفصل التشغيلي بدون أي بيانات طبية مع تصدير PDF جاهز للطباعة.
              </p>
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#0D5C46] group-hover:underline">
              فتح مخطط المقاعد الذكي
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>

          <a
            href="/tools"
            onClick={(e) => {
              e.preventDefault();
              navigate("/tools");
            }}
            className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#FFFDF7] to-amber-50/60 p-4 shadow-sm transition hover:border-[#C8A24B] hover:shadow-md"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-[#C8A24B]/50 bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#7A5710]">
                  مجانية ١٠٠% بلا تسجيل · KS-11
                </span>
                <Sparkles className="h-4 w-4 text-[#9A6E14]" aria-hidden="true" />
              </div>
              <h2 className="mt-2 text-sm font-black text-slate-950">
                7 أدوات مجانية للمعلمين
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-700">
                حاسبة الغياب ١٠%، مطوية ٦ أعمدة PDF، بطاقة صباح الخير، مولّد QR، محوّل هجري والنسبة الموزونة.
              </p>
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#7A5710] group-hover:underline">
              افتح الأدوات المجانية الآن
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>

          <a
            href="/support/pe-sports"
            onClick={(e) => {
              e.preventDefault();
              navigate("/support/pe-sports");
            }}
            className="group flex min-w-0 flex-col justify-between rounded-2xl border border-emerald-200 bg-gradient-to-l from-emerald-50/70 to-white p-4 shadow-sm transition hover:border-[#0D5C46] hover:shadow-md"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                  PE-SPORTS · ١٠ وثائق حية
                </span>
                <ClipboardCheck className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
              </div>
              <h2 className="mt-2 text-sm font-black text-slate-950">
                منظومة التربية البدنية والرياضة المدرسية
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-700">
                الدوري المدرسي، قفل الإعفاء الطبي بالأدوار الآمنة، اللياقة بلا تنمر، ربط إصابات الملعب وعهدة PE-INV.
              </p>
            </div>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#0D5C46] group-hover:underline">
              فتح بوابة التربية البدنية
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </a>
        </section>

        <aside className="mb-5 flex items-start gap-3 rounded-2xl border border-teal-200 bg-teal-50/80 p-3.5 text-xs text-teal-950 print:hidden">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
          <div className="space-y-1">
            <p className="font-bold">
              فصل المادة المساندة عن شاهد التنفيذ، وفصل ملفات الطالب عن دليل المعلم:
            </p>
            <p className="leading-5 text-teal-900">
              كل ورقة عمل أو عرض تقديمي يُنشأ هنا يُحفظ بصفة «مادة مساندة» فقط ولا يُرقّى تلقائيًا إلى تنفيذ فعلي بمجرد الطباعة؛ كما تُصدَّر ورقة الطالب وعرض الطلاب دون أي إجابات أو ملاحظات للمعلم.
              {aiStatusQuery.data && !aiStatusQuery.data.available && (
                <span className="mr-1 font-bold text-amber-900"> (المساعد التلقائي غير مفعّل حاليًا — الحزمة المنظمة القابلة للتعديل اليدوي تعمل بالكامل بدون اتصال بالمزود.)</span>
              )}
            </p>
          </div>
        </aside>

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
                <label className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-teal-400 bg-white px-3 text-xs font-bold text-teal-800 hover:bg-teal-50">
                  <FileText className="h-4 w-4 shrink-0" />
                  <span className="truncate">{pdfDataUrl ? `مرفق PDF: ${pdfFileName || "ملف الكتاب"} ✓` : "رفع PDF صفحة / وحدة من الكتاب (اختياري)"}</span>
                  <input type="file" accept="application/pdf,.pdf" onChange={handlePdfPick} className="hidden" />
                </label>
                {pdfDataUrl && (
                  <button type="button" onClick={() => { setPdfDataUrl(undefined); setPdfFileName(undefined); }} className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:text-rose-600" aria-label="إزالة ملف PDF">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-teal-400 bg-white px-3 text-xs font-bold text-teal-800 hover:bg-teal-50">
                  <Upload className="h-4 w-4 shrink-0" />
                  <span>{imageDataUrl ? "تم إرفاق صورة صفحة الدرس ✓" : "رفع صورة صفحة الكتاب / مسألة (اختياري)"}</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImagePick} className="hidden" />
                </label>
                {imageDataUrl && (
                  <button type="button" onClick={() => setImageDataUrl(undefined)} className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:text-rose-600" aria-label="إزالة الصورة">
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

            {tab === "worksheet" && (
              <div className="mt-4 grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">ملف حاجة المتعلمين (التمايز البيداغوجي)</label>
                  <select
                    value={learnerNeedsProfile}
                    onChange={e => setLearnerNeedsProfile(e.target.value as typeof learnerNeedsProfile)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="mixed_ability">صف متعدد المستويات (تأسيسي / متوسط / إثرائي)</option>
                    <option value="remedial_reading">دعم الفهم القرائي وتجزئة المهام</option>
                    <option value="visual_scaffolding">سقالات بصرية ومنظمات تخطيطية</option>
                    <option value="gifted_extension">إثراء وتوسّع استدلالي للمتقدمين</option>
                    <option value="kinesthetic_applied">تطبيق عملي ومحطات تعلم حركية</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700">الهدف التعليمي للدرس (يظهر في ورقة الطالب والشريحة 2)</label>
                  <input
                    value={worksheetObjective}
                    onChange={e => setWorksheetObjective(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    placeholder="مثال: حساب مساحة المستطيل بمعلومية طوله وعرضه بكتابة الوحدة المربعة"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-bold text-slate-700">وصف حاجة الصف وسياق المتعلمين</label>
                  <input
                    value={learnerNeedsDescriptionAr}
                    onChange={e => setLearnerNeedsDescriptionAr(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    placeholder="مثال: طلاب يحتاجون تفكيك قراءة الأبعاد وتمييز الطول والعرض قبل الحساب"
                  />
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              {tab === "lesson" && (
                <Button
                  className="min-h-11"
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
                <>
                  <Button
                    className="min-h-11"
                    disabled={differentiatedPackMut.isPending || !topic.trim()}
                    onClick={async () => {
                      try {
                        setPreviousQuestionEdit(null);
                        const res = await differentiatedPackMut.mutateAsync({
                          title: topic.trim(),
                          subject: subject.trim() || "مادة دراسية",
                          grade: grade.trim() || "صف دراسي",
                          stage,
                          role: profile.jobTitle || "معلم",
                          objective: worksheetObjective.trim() || notes.trim() || `إتقان مهارة ${topic.trim()} وتطبيقها بدقة`,
                          learnerNeedsProfile,
                          learnerNeedsDescriptionAr: learnerNeedsDescriptionAr.trim() || "تفاوت مستويات المتعلمين",
                          schoolName: schoolDisplayName,
                          presenter: profile.fullName || undefined,
                        });
                        setDifferentiatedBundle(res);
                        setBundleEditedDirty(false);
                        setShowTeacherKeyPreview(false);
                        toast.success("تم إنشاء الحزمة المتمايزة المفصولة (ورقة طالب + مفتاح معلم مستقل + عرض PPTX)");
                      } catch (err: any) { toast.error(err?.message || "تعذر إنشاء الحزمة التعليمية"); }
                    }}
                  >
                    {differentiatedPackMut.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <Layers className="ml-2 h-4 w-4" />}
                    إنشاء حزمة متمايزة (ورقة طالب + مفتاح معلم + PPTX)
                  </Button>
                  <Button
                    variant="outline"
                    className="min-h-11"
                    disabled={worksheetMut.isPending || !topic.trim()}
                    onClick={async () => {
                      try {
                        const res = await worksheetMut.mutateAsync({ subject, grade, topic, role: profile.jobTitle || "معلم", objective: worksheetObjective.trim() || notes || undefined, imageDataUrl, pdfDataUrl });
                        setWorksheetResult(res.worksheet);
                        setShowTeacherKeyPreview(false);
                        toast.success("تم توليد ورقة العمل المتمايزة (3 مستويات)");
                      } catch (err: any) { toast.error(err?.message || "تعذر توليد ورقة العمل"); }
                    }}
                  >
                    {worksheetMut.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <Sparkles className="ml-2 h-4 w-4" />}
                    توليد إضافي بالمساعد الذكي
                  </Button>
                </>
              )}
              {tab === "slides" && (
                <Button
                  className="min-h-11"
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
                  className="min-h-11"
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
                <Button type="button" variant={isRecording ? "destructive" : "outline"} onClick={toggleRecording} className="min-h-11 w-full">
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
                className="min-h-11"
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
                className="min-h-11"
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

        {tab === "worksheet" && differentiatedBundle && (
          <section className="mb-6 rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-lg font-black text-slate-900">{differentiatedBundle.pack.title}</h2>
                <p className="text-xs text-slate-600">{differentiatedBundle.pack.differentiationRationaleAr}</p>
                {Array.isArray(differentiatedBundle.pack.retrievedReferences) && differentiatedBundle.pack.retrievedReferences.length > 0 && (
                  <p className="mt-1 text-[11px] font-medium text-teal-800" data-testid="studio-retrieved-references">
                    المراجع المعتمدة المسترجعة:{" "}
                    {differentiatedBundle.pack.retrievedReferences.map(ref => `${ref.titleAr} (${ref.version})`).join(" • ")}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2 print:hidden">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={differentiatedPackMut.isPending}
                  onClick={() => void downloadDifferentiatedArtifact("studentWorksheetDocx")}
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  ورقة الطالب فقط (.docx بدون إجابات)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={differentiatedPackMut.isPending}
                  onClick={() => void downloadDifferentiatedArtifact("teacherAnswerKeyDocx")}
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  دليل ومفتاح المعلم المستقل (.docx)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={differentiatedPackMut.isPending}
                  onClick={() => void downloadDifferentiatedArtifact("studentSlidesPptx")}
                >
                  <Presentation className="ml-1.5 h-4 w-4" />
                  عرض الطلاب القابل للتعديل (.pptx · {differentiatedBundle.studentSlidesPptx.slideCount} شرائح)
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
                    saveToCloudWork(
                      `مادة مساندة: ${differentiatedBundle.pack.title}`,
                      `${differentiatedBundle.pack.objective}\n${differentiatedBundle.pack.differentiationRationaleAr}`,
                      "plan",
                      differentiatedBundle.pack.questions.map(q => `${q.number}. ${q.promptAr}`).join("\n"),
                      {
                        pack: differentiatedBundle.pack,
                        learnerNeedsProfile,
                        learnerNeedsDescriptionAr,
                      },
                    )
                  }
                >
                  <Save className="ml-1.5 h-4 w-4" />
                  حفظ كمادة مساندة
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 print:hidden">
              <span>{differentiatedBundle.pack.evidenceContract.noticeAr}</span>
              <div className="flex items-center gap-2">
                {previousQuestionEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const prev = previousQuestionEdit;
                      setDifferentiatedBundle(curr => {
                        if (!curr) return null;
                        const restoredQuestions = curr.pack.questions.map(q =>
                          q.number === prev.number
                            ? {
                                ...q,
                                promptAr: prev.promptAr,
                                correctAnswerAr: prev.correctAnswerAr,
                                solutionStepsAr: prev.solutionStepsAr,
                                studentHintAr: prev.studentHintAr,
                                rubricAr: prev.rubricAr,
                                teacherNoteAr: prev.teacherNoteAr,
                                answerKeyStatus: prev.answerKeyStatus ?? "verified",
                                invalidationReasonAr: null,
                              }
                            : q,
                        );
                        const remainingStale = restoredQuestions.filter(
                          q => q.answerKeyStatus === "stale_requires_verification",
                        );
                        return {
                          ...curr,
                          teacherKeyExportBlocked: remainingStale.length > 0,
                          teacherKeyBlockReasonAr:
                            remainingStale.length > 0
                              ? `توجد أسئلة (${remainingStale.map(q => q.number).join("، ")}) بانتظار التحقق.`
                              : null,
                          pack: {
                            ...curr.pack,
                            questions: restoredQuestions,
                          },
                        };
                      });
                      setPreviousQuestionEdit(null);
                      setBundleEditedDirty(true);
                      toast.info("تم التراجع عن تعديل السؤال واستعادة حالة المفتاح");
                    }}
                  >
                    <RotateCcw className="ml-1 h-3.5 w-3.5" />
                    تراجع عن آخر تعديل
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowTeacherKeyPreview(v => !v)}
                >
                  {showTeacherKeyPreview ? <EyeOff className="ml-1 h-3.5 w-3.5" /> : <Eye className="ml-1 h-3.5 w-3.5" />}
                  {showTeacherKeyPreview ? "إخفاء مفتاح المعلم" : "معاينة مفتاح المعلم (للمعلم فقط)"}
                </Button>
              </div>
            </div>
            <div className="space-y-3">
              {differentiatedBundle.pack.questions.map(q => {
                const isStale = q.answerKeyStatus === "stale_requires_verification";
                const draft = verifiedAnswerDrafts[q.number] ?? {
                  correctAnswerAr: q.correctAnswerAr,
                  solutionStepsAr: q.solutionStepsAr,
                  humanVerified: false,
                };
                return (
                <div key={q.questionId ?? q.number} className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-black text-teal-800">سؤال {q.number} · {q.tier}</span>
                    {isStale ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-bold text-red-800">
                        <AlertTriangle className="h-3 w-3" />
                        تم إبطال المفتاح القديم — يتطلب إعادة حساب أو تحقق المعلم
                      </span>
                    ) : q.answerKeyStatus === "recomputed_auto" ? (
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                        أُعيد حساب المفتاح تلقائيًا بعد التعديل
                      </span>
                    ) : null}
                  </div>
                  <textarea
                    value={q.promptAr}
                    onChange={e => {
                      const nextPrompt = e.target.value;
                      if (!previousQuestionEdit || previousQuestionEdit.number !== q.number) {
                        setPreviousQuestionEdit({
                          number: q.number,
                          promptAr: q.promptAr,
                          correctAnswerAr: q.correctAnswerAr,
                          solutionStepsAr: q.solutionStepsAr,
                          studentHintAr: q.studentHintAr,
                          rubricAr: q.rubricAr,
                          teacherNoteAr: q.teacherNoteAr,
                          answerKeyStatus: q.answerKeyStatus,
                        });
                      }
                      // F02/K02: Immediately invalidate stale answer key, solution, hint, and rubric in preview!
                      setDifferentiatedBundle(curr =>
                        curr
                          ? {
                              ...curr,
                              teacherKeyExportBlocked: true,
                              teacherKeyBlockReasonAr: `تم تعديل السؤال رقم (${q.number}) وأُبطل مفتاح الإجابة القديم؛ أعد الحساب أو اعتمد الإجابة الجديدة قبل تصدير دليل المعلم.`,
                              pack: {
                                ...curr.pack,
                                questions: curr.pack.questions.map(item =>
                                  item.number === q.number
                                    ? {
                                        ...item,
                                        promptAr: nextPrompt,
                                        answerKeyStatus: "stale_requires_verification" as const,
                                        invalidationReasonAr:
                                          "تم تعديل نص السؤال؛ أُبطل مفتاح الإجابة والحل والتلميح ومعيار التصحيح القديم حتى إعادة الحساب أو التحقق البشري.",
                                        studentHintAr: "اقرأ نص السؤال المعدّل بتركيز وحدّد المعطيات المطلوبة قبل الحل.",
                                        correctAnswerAr: "",
                                        solutionStepsAr: "",
                                        rubricAr: "",
                                        teacherNoteAr: "",
                                      }
                                    : item,
                                ),
                              },
                            }
                          : null,
                      );
                      setVerifiedAnswerDrafts(prev => ({
                        ...prev,
                        [q.number]: { correctAnswerAr: "", solutionStepsAr: "", humanVerified: false },
                      }));
                      setBundleEditedDirty(true);
                    }}
                    rows={2}
                    aria-label={`تحرير نص السؤال ${q.number}`}
                    className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs font-semibold text-slate-900"
                  />
                  <p className="text-slate-600">{q.studentHintAr}</p>
                  {isStale && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950 space-y-2 print:hidden">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-bold">
                          {q.invalidationReasonAr || "تم إبطال مفتاح الإجابة القديم بعد تعديل السؤال؛ لن يُصدّر أي مفتاح قديم."}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={recomputingQuestionNo === q.number}
                          onClick={() => void handleRecomputeSingleQuestion(q.number, q.promptAr)}
                          className="min-h-9 gap-1 border-teal-400 bg-white text-teal-900 hover:bg-teal-50 text-xs"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${recomputingQuestionNo === q.number ? "animate-spin" : ""}`} />
                          إعادة حساب المفتاح آليًا
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={draft.correctAnswerAr}
                          onChange={e =>
                            setVerifiedAnswerDrafts(prev => ({
                              ...prev,
                              [q.number]: { ...draft, correctAnswerAr: e.target.value },
                            }))
                          }
                          placeholder="أدخل الإجابة الصحيحة الجديدة (أو اضغط تحديث لإعادة الحساب الآلي للمسائل الرياضية)..."
                          className="rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          value={draft.solutionStepsAr}
                          onChange={e =>
                            setVerifiedAnswerDrafts(prev => ({
                              ...prev,
                              [q.number]: { ...draft, solutionStepsAr: e.target.value },
                            }))
                          }
                          placeholder="خطوات الحل المختصرة..."
                          className="rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <label className="flex items-center gap-2 text-[11px] font-bold">
                        <input
                          type="checkbox"
                          checked={draft.humanVerified}
                          onChange={e =>
                            setVerifiedAnswerDrafts(prev => ({
                              ...prev,
                              [q.number]: { ...draft, humanVerified: e.target.checked },
                            }))
                          }
                        />
                        أؤكد مراجعة واعتماد مفتاح الإجابة المحدّث لهذا السؤال
                      </label>
                    </div>
                  )}
                  {showTeacherKeyPreview && !isStale && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-950 print:hidden">
                      <p className="font-bold">نموذج إجابة المعلم (لا يظهر في ورقة الطالب أو الطباعة): {q.correctAnswerAr}</p>
                      <p className="mt-1 text-[11px]">{q.solutionStepsAr}</p>
                      {q.rubricAr && <p className="mt-1 text-[11px] text-emerald-900">معيار التصحيح: {q.rubricAr}</p>}
                      <p className="mt-1 text-[11px] text-emerald-800">ملاحظة المعلم: {q.teacherNoteAr}</p>
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          </section>
        )}

        {tab === "worksheet" && worksheetResult && (
          <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <h2 className="text-lg font-black text-slate-900">{String(worksheetResult.title ?? topic)}</h2>
              <div className="flex flex-wrap gap-2 print:hidden">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={exportDocxMut.isPending}
                  onClick={() =>
                    handleExportStudioDocx({
                      title: `ورقة عمل الطالب: ${String(worksheetResult.title ?? topic)}`,
                      subtitle: `نسخة الطالب (بدون إجابات) — ${subject} — ${grade}`,
                      sections: (["remedial", "standard", "enrichment"] as const)
                        .map(k => worksheetResult.levels?.[k])
                        .filter(Boolean)
                        .map((lvl: any) => ({
                          heading: String(lvl.label ?? "مستوى"),
                          paragraphs: lvl.instructions ? [String(lvl.instructions)] : [],
                          bullets: Array.isArray(lvl.questions)
                            ? lvl.questions.map((item: any, idx: number) => `${idx + 1}. ${String(item.q ?? item)}`)
                            : [],
                        })),
                    })
                  }
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  تصدير ورقة الطالب (.docx بدون إجابات)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={exportDocxMut.isPending}
                  onClick={() =>
                    handleExportStudioDocx({
                      title: `نموذج إجابة المعلم: ${String(worksheetResult.title ?? topic)}`,
                      subtitle: `نسخة المعلم المستقلة — ${subject} — ${grade}`,
                      sections: (["remedial", "standard", "enrichment"] as const)
                        .map(k => worksheetResult.levels?.[k])
                        .filter(Boolean)
                        .map((lvl: any) => ({
                          heading: `إجابات ${String(lvl.label ?? "المستوى")}`,
                          bullets: Array.isArray(lvl.questions)
                            ? lvl.questions.map((item: any, idx: number) => `${idx + 1}. ${String(item.q ?? item)} — الإجابة: ${String(item.answer ?? "—")}`)
                            : [],
                        })),
                    })
                  }
                >
                  <FileText className="ml-1.5 h-4 w-4" />
                  تصدير مفتاح المعلم المستقل (.docx)
                </Button>
                <Button size="sm" variant="outline" onClick={() => setShowTeacherKeyPreview(v => !v)}>
                  {showTeacherKeyPreview ? "إخفاء الإجابات" : "عرض إجابات المعلم"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => window.print()}>طباعة ورقة الطالب</Button>
                <Button
                  size="sm"
                  onClick={() =>
                    saveToCloudWork(
                      `ورقة عمل: ${String(worksheetResult.title ?? topic)}`,
                      `ورقة عمل متمايزة لمادة ${subject} (${grade}) — مادة مساندة قبل التطبيق.`,
                      "plan",
                    )
                  }
                >
                  <Save className="ml-1.5 h-4 w-4" />
                  حفظ كمادة مساندة
                </Button>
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
                          {showTeacherKeyPreview && item.answer && (
                            <p className="mt-0.5 text-emerald-700 print:hidden">إجابة المعلم: {String(item.answer)}</p>
                          )}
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
            {nafsValidationErrors.length > 0 && (
              <div role="alert" data-testid="nafs-validation-errors" className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-950 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" />
                  تم إيقاف نشر الكبسولة لحين استكمال مفاتيح الإجابة التالية:
                </p>
                <ul className="list-disc pr-5 space-y-0.5">
                  {nafsValidationErrors.map(err => (
                    <li key={err.id}>سؤال {err.index + 1}: {err.reason}</li>
                  ))}
                </ul>
              </div>
            )}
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

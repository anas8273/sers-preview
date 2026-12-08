/*
 * تحليل النتائج والدرجات - صفحة تفاعلية كاملة
 * الهوية البصرية الكاملة: ترويسة رسمية + مربع عنوان بإطار أخضر + جداول بترويسة متدرجة + فوتر منحني
 * المستخدم يدخل بيانات المادة والطلاب → رسوم بيانية تلقائية → تقرير → تصدير PDF
 */
import { useState, useMemo, useEffect, useRef } from "react";
import { ArrowLeft, Download, Printer, Plus, Trash2, BarChart3, PieChart, TrendingUp, Users, Eye, Upload, ScanLine, Loader2, CheckCircle2, AlertCircle, FileImage, FileSpreadsheet, Undo2 } from "lucide-react";
import { useLocation } from "wouter";
import { exportToPDF, printElement } from "@/lib/pdf-export";
import { OfficialHeader } from "@/components/OfficialHeader";
import { ToolPersistenceBanner } from "@/components/ToolPersistenceBanner";
import VoiceGradeReader from "@/components/VoiceGradeReader";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { clearToolDraft, loadToolDraft, mergeUpdatedReportIdentity, saveToolDraftDurably, saveToolDraftSync, toMutableFieldDefinitions } from "@/lib/tool-draft-storage";
import { useAuth } from "@/_core/hooks/useAuth";
import { resolveAutoFillIdentity } from "@/lib/report-identity-autofill";
import { trpc } from "@/lib/trpc";
import { aiFailureMessage } from "@/lib/ai-feedback";
import { REPORT_TEMPLATE_DEFINITIONS } from "@shared/report-projection";
import { toast } from "sonner";
import { LOCAL_GRADE_CSV_MAX_BYTES, parseLocalGradeCsv } from "@shared/local-csv-helper";

const GRADE_ANALYSIS_DRAFT_KEY = "sers:tool-draft:grade-analysis:v1";

interface Student {
  id: string;
  name: string;
  score: number | null;
}

const AI_DATA_POLICY_VERSION = "ai-data-minimization-v1";

function normalizeMaxScore(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 100;
}

export default function GradeAnalysis() {
  const [, navigate] = useLocation();
  const [isExporting, setIsExporting] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [isScanningSheet, setIsScanningSheet] = useState(false);
  const [scanNote, setScanNote] = useState("");
  const [scanPhase, setScanPhase] = useState<"idle" | "analyzing" | "success" | "error">("idle");
  const [scanFileName, setScanFileName] = useState("");
  const [lastImportedIds, setLastImportedIds] = useState<string[]>([]);
  const [isDragActive, setIsDragActive] = useState(false);
  const [gradePrivacyAcknowledged, setGradePrivacyAcknowledged] = useState(false);
  const [voiceActiveIndex, setVoiceActiveIndex] = useState<number | null>(null);
  const extractGradesMutation = trpc.genAI.extractGradesFromImage.useMutation();
  const aiAccess = trpc.aiAccess.status.useQuery(undefined, { retry: false, staleTime: 30_000 });
  const gradePolicy = aiAccess.data?.dataPolicy?.operations.extractGradesFromImage;

  const [subjectInfo, setSubjectInfo] = useState({
    subject: "",
    teacher: "",
    grade: "",
    section: "",
    semester: "الأول",
    year: "1446-1447",
    maxScore: 100,
    school: "",
    department: "",
  });

  const [students, setStudents] = useState<Student[]>([
    { id: "1", name: "", score: null },
    { id: "2", name: "", score: null },
    { id: "3", name: "", score: null },
    { id: "4", name: "", score: null },
    { id: "5", name: "", score: null },
  ]);
  const [cloudWorkId, setCloudWorkId] = useState<number | null>(null);
  const [cloudRevision, setCloudRevision] = useState<number | null>(null);
  const [cloudConflictMessage, setCloudConflictMessage] = useState<string | null>(null);
  const [copiedLocalConflict, setCopiedLocalConflict] = useState(false);
  const [copyLocalConflictError, setCopyLocalConflictError] = useState(false);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const hydratedRef = useRef(false);

  const utils = trpc.useUtils();
  const { isAuthenticated } = useAuth();
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const didAutoFillRef = useRef(false);
  const activeOrgId = orgsQuery.data?.[0]?.id;
  const createWorkMutation = trpc.domain.work.create.useMutation();
  const saveReportDraftMutation = trpc.domain.reportDraft.save.useMutation();
  const exportXlsxMutation = trpc.domain.export.xlsx.useMutation();
  const analyzeDiagPairMutation = trpc.domain.schoolModules.diagPair.analyze.useMutation();
  const recordDiagPairMutation = trpc.domain.schoolModules.diagPair.record.useMutation();
  const recordNafsMutation = trpc.domain.schoolModules.nafsPlan.record.useMutation();
  const nafsPlanQuery = trpc.domain.schoolModules.nafsPlan.get.useQuery(
    { organizationId: activeOrgId ?? 0, grade: subjectInfo.grade || undefined, subject: subjectInfo.subject || undefined },
    { enabled: Boolean(activeOrgId), retry: false },
  );

  const [diagPanelOpen, setDiagPanelOpen] = useState(false);
  const [diagPairCsv, setDiagPairCsv] = useState("studentCode,preScore,postScore,note\nS1,٠,4,\nS2,6,10,\nS3,,8,\nS4,5,غائب,");
  const [diagPairSummary, setDiagPairSummary] = useState<any>(null);
  const [nafsSeries, setNafsSeries] = useState<"official" | "simulation">("official");
  const [nafsScorePercent, setNafsScorePercent] = useState(55);

  const handleExportXlsx = async () => {
    const validRows = students
      .filter(s => s.name.trim() || s.score !== null)
      .map(s => ({
        studentCode: s.name.trim() || `طالب-${s.id}`,
        score: s.score ?? "",
      }));
    if (validRows.length === 0) {
      toast.error("أدخل طالبًا واحدًا على الأقل قبل تصدير Excel");
      return;
    }
    try {
      const res = await exportXlsxMutation.mutateAsync({
        source: "grade-analysis",
        organizationId: activeOrgId,
        title: subjectInfo.subject.trim() ? `تحليل نتائج ${subjectInfo.subject}` : "تحليل الدرجات",
        columns: [
          { header: "الطالب", key: "studentCode", width: 28 },
          { header: "الدرجة", key: "score", width: 16 },
        ],
        rows: validRows,
      });
      const bytes = Uint8Array.from(atob(res.base64), c => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: res.mimeType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = res.filename;
      link.click();
      URL.revokeObjectURL(url);
      toast.success("تم تصدير ملف Excel (RTL) بنجاح");
    } catch (e: any) {
      toast.error(e?.message || "تعذر تصدير Excel");
    }
  };

  const handleAnalyzeDiagPair = async (persist: boolean) => {
    try {
      const res = persist
        ? await recordDiagPairMutation.mutateAsync({
            organizationId: activeOrgId,
            scaleMax: subjectInfo.maxScore,
            csvContent: diagPairCsv,
            subject: subjectInfo.subject || undefined,
            grade: subjectInfo.grade || undefined,
          })
        : await analyzeDiagPairMutation.mutateAsync({
            organizationId: activeOrgId,
            scaleMax: subjectInfo.maxScore,
            csvContent: diagPairCsv,
          });
      setDiagPairSummary(res);
      toast.success(persist ? "تم حفظ القياس القبلي والبعدي" : "تم تحليل القياس المقترن");
    } catch (e: any) {
      toast.error(e?.message || "تعذر تحليل القياس المقترن");
    }
  };

  const handleRecordNafs = async () => {
    if (!activeOrgId) {
      toast.error("اختر أو أنشئ مدرسة أولاً لحفظ بيانات نافس");
      return;
    }
    try {
      const res = await recordNafsMutation.mutateAsync({
        organizationId: activeOrgId,
        series: nafsSeries,
        scorePercent: nafsScorePercent,
        grade: subjectInfo.grade || undefined,
        subject: subjectInfo.subject || undefined,
      });
      toast.success(`تم حفظ سلسلة نافس (${res.statusLabel})`);
      await nafsPlanQuery.refetch();
    } catch (e: any) {
      toast.error(e?.message || "تعذر تسجيل نتيجة نافس");
    }
  };

  const currentDraftPayload = useMemo(() => ({
    subjectInfo,
    students,
    cloudWorkId,
    cloudRevision,
  }), [subjectInfo, students, cloudWorkId, cloudRevision]);

  useEffect(() => {
    const stored = loadToolDraft<typeof currentDraftPayload>(GRADE_ANALYSIS_DRAFT_KEY);
    if (stored?.draft) {
      if (stored.draft.subjectInfo) {
        setSubjectInfo(prev => ({
          ...prev,
          ...stored.draft.subjectInfo,
          maxScore: normalizeMaxScore(Number(stored.draft.subjectInfo.maxScore)),
        }));
      }
      if (Array.isArray(stored.draft.students) && stored.draft.students.length > 0) {
        setStudents(stored.draft.students);
      }
      if (typeof stored.draft.cloudWorkId === "number") {
        setCloudWorkId(stored.draft.cloudWorkId);
      }
      if (typeof stored.draft.cloudRevision === "number") {
        setCloudRevision(stored.draft.cloudRevision);
      }
      setLastSavedAt(stored.updatedAt);
    }
    hydratedRef.current = true;
  }, []);

  useEffect(() => {
    if (!hydratedRef.current || didAutoFillRef.current) return;
    if (isAuthenticated && orgsQuery.isLoading) return;
    didAutoFillRef.current = true;
    const primaryOrg = Array.isArray(orgsQuery.data) ? orgsQuery.data[0] : undefined;
    const patch = resolveAutoFillIdentity({
      org: primaryOrg ?? null,
      current: {
        schoolName: subjectInfo.school,
        reportPreparer: subjectInfo.teacher,
      },
    });
    if (!patch.schoolName && !patch.reportPreparer) return;
    setSubjectInfo(prev => ({
      ...prev,
      ...(prev.school.trim() ? {} : patch.schoolName ? { school: patch.schoolName } : {}),
      ...(prev.teacher.trim() ? {} : patch.reportPreparer ? { teacher: patch.reportPreparer } : {}),
    }));
  }, [isAuthenticated, orgsQuery.data, orgsQuery.isLoading, subjectInfo.school, subjectInfo.teacher]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const saved = saveToolDraftSync(GRADE_ANALYSIS_DRAFT_KEY, currentDraftPayload);
    if (saved) setLastSavedAt(saved.updatedAt);
  }, [currentDraftPayload]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (!hydratedRef.current) return;
      void saveToolDraftDurably(GRADE_ANALYSIS_DRAFT_KEY, currentDraftPayload);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [currentDraftPayload]);

  const handleSaveLocal = async () => {
    const saved = await saveToolDraftDurably(GRADE_ANALYSIS_DRAFT_KEY, currentDraftPayload);
    if (saved) {
      setLastSavedAt(saved.updatedAt);
      toast.success("تم حفظ مسودة تحليل الدرجات محليًا (مشفر)");
    } else {
      toast.error("تعذر الحفظ المحلي الآن");
    }
  };

  const handleResetDraft = () => {
    clearToolDraft(GRADE_ANALYSIS_DRAFT_KEY);
    setCloudWorkId(null);
    setCloudRevision(null);
    setCloudConflictMessage(null);
    setLastSavedAt(null);
    setSubjectInfo({
      subject: "",
      teacher: "",
      grade: "",
      section: "",
      semester: "الأول",
      year: "1446-1447",
      maxScore: 100,
      school: "",
      department: "",
    });
    setStudents([
      { id: "1", name: "", score: null },
      { id: "2", name: "", score: null },
      { id: "3", name: "", score: null },
      { id: "4", name: "", score: null },
      { id: "5", name: "", score: null },
    ]);
    setLastImportedIds([]);
    setScanNote("");
    toast.info("تم مسح مسودة تحليل الدرجات");
  };

  const addStudent = () => {
    setStudents((prev) => [...prev, { id: `${Date.now()}`, name: "", score: null }]);
  };

  const removeStudent = (id: string) => {
    setStudents((prev) => prev.filter((s) => s.id !== id));
  };

  const updateStudent = (id: string, field: keyof Student, value: string | number | null) => {
    const maxScore = normalizeMaxScore(subjectInfo.maxScore);
    const normalizedValue = field === "score" && value !== null
      ? Math.min(Math.max(Number(value) || 0, 0), maxScore)
      : value;
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, [field]: normalizedValue } : s)));
  };

  // الإحصائيات
  const stats = useMemo(() => {
    const validStudents = students.filter((s): s is Student & { score: number } => s.name.trim() !== "" && s.score !== null);
    if (validStudents.length === 0) return null;

    const scores = validStudents.map((s) => s.score);
    const max = normalizeMaxScore(subjectInfo.maxScore);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    const highest = Math.max(...scores);
    const lowest = Math.min(...scores);

    const excellent = validStudents.filter((s) => (s.score / max) * 100 >= 90).length;
    const veryGood = validStudents.filter((s) => { const p = (s.score / max) * 100; return p >= 80 && p < 90; }).length;
    const good = validStudents.filter((s) => { const p = (s.score / max) * 100; return p >= 70 && p < 80; }).length;
    const pass = validStudents.filter((s) => { const p = (s.score / max) * 100; return p >= 60 && p < 70; }).length;
    const fail = validStudents.filter((s) => (s.score / max) * 100 < 60).length;

    return {
      total: validStudents.length,
      avg: avg.toFixed(1),
      avgPct: ((avg / max) * 100).toFixed(1),
      highest,
      lowest,
      excellent,
      veryGood,
      good,
      pass,
      fail,
      needsSupport: fail,
      passRate: (((validStudents.length - fail) / validStudents.length) * 100).toFixed(1),
      students: validStudents,
    };
  }, [students, subjectInfo.maxScore]);

  const handleSaveCloudSummary = async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const saved = await saveToolDraftDurably(GRADE_ANALYSIS_DRAFT_KEY, currentDraftPayload);
      if (saved) setLastSavedAt(saved.updatedAt);
      toast.info("غير متصل — تم حفظ المسودة محليًا بانتظار المزامنة السحابية");
      return;
    }
    setIsSavingCloud(true);
    setCloudConflictMessage(null);
    try {
      const customTemplate = REPORT_TEMPLATE_DEFINITIONS.custom;
      const workTitle = `تحليل نتائج ${subjectInfo.subject.trim() || "مادة دراسية"}${subjectInfo.grade.trim() ? ` — ${subjectInfo.grade.trim()}` : ""}`.slice(0, 255);
      let targetWorkId = cloudWorkId;
      if (!targetWorkId) {
        const created = await createWorkMutation.mutateAsync({
          title: workTitle,
          type: "report",
          ownerType: "personal",
        });
        targetWorkId = created?.id ?? null;
      }
      if (!targetWorkId) {
        toast.error("تعذر إنشاء سجل التحليل في أعمالي");
        return;
      }
      const aggregateSummary = stats
        ? [
            `تحليل إحصائي مجمّع (دون أسماء طلاب لحماية الخصوصية)`,
            subjectInfo.subject ? `المادة: ${subjectInfo.subject}` : "",
            subjectInfo.grade ? `الصف: ${subjectInfo.grade} ${subjectInfo.section ? `(${subjectInfo.section})` : ""}` : "",
            `العدد الكلي المقيم: ${stats.total} طالب/ـة من الدرجة العظمى ${normalizeMaxScore(subjectInfo.maxScore)}`,
            `المتوسط الحسابي: ${stats.avg} (${stats.avgPct}%)`,
            `نسبة النجاح: ${stats.passRate}% | أعلى درجة: ${stats.highest} | أقل درجة: ${stats.lowest}`,
            `التوزيع: ممتاز (${stats.excellent}) · جيد جداً (${stats.veryGood}) · جيد (${stats.good}) · مقبول (${stats.pass}) · بحاجة دعم (${stats.fail})`,
          ].filter(Boolean).join("\n")
        : `مسودة تحليل درجات (${subjectInfo.subject || "مادة غير محددة"}) — لم تُكتمل درجات الطلاب بعد.`;
      const existingDraft = cloudWorkId
        ? await utils.domain.reportDraft.get.fetch({ workItemId: targetWorkId }).catch(() => null)
        : null;
      const activeTemplateId = existingDraft?.draft.templateId ?? "custom";
      const activeTemplateVersionId = existingDraft?.draft.templateVersionId ?? `${customTemplate.id}@${customTemplate.version}`;
      const activeFieldDefs = toMutableFieldDefinitions(
        existingDraft?.draft.fieldDefinitions?.length
          ? existingDraft.draft.fieldDefinitions
          : customTemplate.fields,
      );
      const savePayload = {
        workItemId: targetWorkId,
        expectedRevision: existingDraft?.draft.revision ?? 0,
        schemaVersion: 2 as const,
        templateId: activeTemplateId,
        templateVersionId: activeTemplateVersionId,
        themeId: existingDraft?.draft.themeId ?? "formal",
        fontFamily: existingDraft?.draft.fontFamily ?? "Cairo",
        fieldDefinitions: activeFieldDefs,
        fields: { ...(existingDraft?.draft.fields ?? {}), summary: aggregateSummary },
        reportIdentity: mergeUpdatedReportIdentity(existingDraft?.draft.reportIdentity, {
          schoolName: subjectInfo.school,
          reportPreparer: subjectInfo.teacher,
        }),
        evidenceAssetIds: existingDraft?.draft.evidenceAssetIds ?? [],
      };
      if (cloudRevision !== null) {
        savePayload.expectedRevision = cloudRevision;
      }
      const savedCloud = await saveReportDraftMutation.mutateAsync(savePayload);
      const nextRevision = typeof savedCloud?.revision === "number" ? savedCloud.revision : savePayload.expectedRevision + 1;
      setCloudWorkId(targetWorkId);
      setCloudRevision(nextRevision);
      setCloudConflictMessage(null);
      const saved = await saveToolDraftDurably(GRADE_ANALYSIS_DRAFT_KEY, {
        ...currentDraftPayload,
        cloudWorkId: targetWorkId,
        cloudRevision: nextRevision,
      });
      if (saved) setLastSavedAt(saved.updatedAt);
      toast.success(`تم حفظ الإحصاءات المجمّعة في أعمالي (#${targetWorkId})`);
    } catch (error) {
      if (isTrpcConflictError(error)) {
        setCloudConflictMessage(
          extractConflictMessage(
            error,
            "تختلف مراجعة الخادم عن مسودتك المحلية في أعمالي السحابية. انسخ تعديلاتك المحلية أو حدّث مراجعة الخادم قبل إعادة الحفظ.",
          ),
        );
        toast.error("تعارض في المراجعة (409) — تم الاحتفاظ بتعديلاتك المحلية");
      } else {
        toast.error("تعذر الحفظ في أعمالي السحابية");
      }
    } finally {
      setIsSavingCloud(false);
    }
  };

  const handleCopyLocalConflict = async () => {
    setCopyLocalConflictError(false);
    const payload = [
      subjectInfo.subject ? `المادة: ${subjectInfo.subject}` : "",
      subjectInfo.grade ? `الصف: ${subjectInfo.grade}` : "",
      subjectInfo.school ? `المدرسة: ${subjectInfo.school}` : "",
      subjectInfo.teacher ? `المعلم: ${subjectInfo.teacher}` : "",
      `عدد الطلاب: ${students.filter(s => s.name.trim() || s.score !== null).length}`,
    ].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(payload || JSON.stringify(currentDraftPayload, null, 2));
      setCopiedLocalConflict(true);
      window.setTimeout(() => setCopiedLocalConflict(false), 2500);
    } catch {
      setCopyLocalConflictError(true);
    }
  };

  const handleReloadServerRevision = async () => {
    if (!cloudWorkId) return;
    setIsReloadingConflict(true);
    try {
      const fresh = await utils.domain.reportDraft.get.fetch({ workItemId: cloudWorkId });
      const freshRev = fresh?.draft?.revision;
      if (typeof freshRev === "number") {
        setCloudRevision(freshRev);
        const saved = await saveToolDraftDurably(GRADE_ANALYSIS_DRAFT_KEY, {
          ...currentDraftPayload,
          cloudRevision: freshRev,
        });
        if (saved) setLastSavedAt(saved.updatedAt);
      }
      setCloudConflictMessage(null);
      toast.success("تم تحديث مراجعة الخادم مع الاحتفاظ بتعديلاتك المحلية — يمكنك إعادة الحفظ الآن.");
    } catch {
      toast.error("تعذر تحديث المراجعة من الخادم");
    } finally {
      setIsReloadingConflict(false);
    }
  };

  const getGradeColor = (score: number) => {
    const pct = (score / normalizeMaxScore(subjectInfo.maxScore)) * 100;
    if (pct >= 90) return "#059669";
    if (pct >= 80) return "#1a5f3f";
    if (pct >= 70) return "#d97706";
    if (pct >= 60) return "#ea580c";
    return "#dc2626";
  };

  const getGradeLabel = (score: number) => {
    const pct = (score / normalizeMaxScore(subjectInfo.maxScore)) * 100;
    if (pct >= 90) return "ممتاز";
    if (pct >= 80) return "جيد جداً";
    if (pct >= 70) return "جيد";
    if (pct >= 60) return "مقبول";
    return "راسب";
  };

  const handleExportPDF = async () => {
    setIsExporting(true);
    await exportToPDF("analysis-report", `تحليل_نتائج_${subjectInfo.subject || "مادة"}.pdf`);
    setIsExporting(false);
  };

  const processGradeSheet = async (file: File) => {
    if (!file) return;
    if (!gradePolicy?.available) {
      toast.info("استيراد الصورة متوقف افتراضيًا؛ استخدم الإدخال الرقمي أو CSV اليدوي حتى يعتمد المشغل سياسة البيانات.");
      return;
    }
    if (!gradePrivacyAcknowledged) {
      toast.info("أكد غرض معالجة كشف الدرجات والمعلومات التي سترسل قبل المتابعة.");
      return;
    }
    if (!["image/png", "image/jpeg"].includes(file.type)) {
      toast.error("اختر صورة لكشف الدرجات بصيغة PNG أو JPG.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("حجم الصورة كبير. اختر صورة لا تتجاوز 5 ميغابايت.");
      return;
    }

    setIsScanningSheet(true);
    setScanPhase("analyzing");
    setScanFileName(file.name);
    setScanNote("");
    try {
      const imageData = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("تعذر قراءة الصورة"));
        reader.onerror = () => reject(new Error("تعذر قراءة الصورة"));
        reader.readAsDataURL(file);
      });
      const result = await extractGradesMutation.mutateAsync({
        imageData,
        maxScore: normalizeMaxScore(subjectInfo.maxScore),
        privacyConfirmation: { policyVersion: AI_DATA_POLICY_VERSION, purpose: gradePolicy.purpose, acknowledged: true },
      });
      if (!result.success || result.students.length === 0) {
        throw new Error(result.unreadableNote || "لم يتم العثور على صفوف درجات واضحة.");
      }
      const imported = result.students.map((student: { name: string; score: number }, index: number) => ({
        id: `scan-${Date.now()}-${index}`,
        name: student.name,
        score: Math.min(Math.max(student.score, 0), normalizeMaxScore(subjectInfo.maxScore)),
      }));
      setStudents((previous) => [...previous.filter((student) => student.name.trim() || student.score !== null), ...imported]);
      setLastImportedIds(imported.map((student: Student) => student.id));
      setScanPhase("success");
      setScanNote(result.unreadableNote || `تمت إضافة ${imported.length} طالباً من الصورة. راجع النتائج قبل الاعتماد.`);
      toast.success(`تم استخراج درجات ${imported.length} طالباً. راجعها قبل الحفظ.`);
    } catch (error) {
      const message = aiFailureMessage(error);
      setScanPhase("error");
      setLastImportedIds([]);
      setScanNote(message);
      toast.error(message);
    } finally {
      setIsScanningSheet(false);
    }
  };

  const handleGradeSheetUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void processGradeSheet(file);
  };

  const handleCsvUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      if (file.size > LOCAL_GRADE_CSV_MAX_BYTES) {
        throw new Error(`حجم CSV كبير. اختر ملفًا لا يتجاوز ${LOCAL_GRADE_CSV_MAX_BYTES / 1_000_000} ميغابايت.`);
      }
      const parsed = parseLocalGradeCsv(await file.text());
      const imported = parsed.rows.map((student, index) => ({
        id: `csv-${Date.now()}-${index}`,
        name: student.name,
        score: Math.min(Math.max(student.score, 0), normalizeMaxScore(subjectInfo.maxScore)),
      }));
      if (!imported.length) throw new Error("لم نجد صفوفًا بصيغة اسم,درجة");
      setStudents((previous) => [...previous.filter((student) => student.name.trim() || student.score !== null), ...imported]);
      setLastImportedIds(imported.map((student) => student.id));
      setScanPhase("success");
      setScanNote(`تمت إضافة ${imported.length} صفًا من CSV محليًا دون إرسالها إلى مزود AI.${parsed.warnings.length ? ` تحذيرات: ${parsed.warnings.join(" ")}` : ""}`);
      toast.success(`تم استيراد ${imported.length} صفًا من CSV.`);
    } catch (error) {
      setScanPhase("error");
      setScanNote(error instanceof Error ? error.message : "تعذر قراءة ملف CSV");
      toast.error("تعذر قراءة CSV. استخدم الصيغة: اسم الطالب,الدرجة");
    }
  };

  const undoLastImport = () => {
    if (!lastImportedIds.length) return;
    setStudents((previous) => previous.filter((student) => !lastImportedIds.includes(student.id)));
    setScanNote(`تمت إزالة ${lastImportedIds.length} صفاً مستورداً. يمكنك اختيار صورة أخرى أو إدخال الدرجات يدوياً.`);
    setLastImportedIds([]);
    setScanPhase("idle");
    toast.info("تم التراجع عن آخر استيراد.");
  };

  // ألوان الهوية البصرية
  const C = {
    tealDark: "#1a3a5c",
    teal: "#1a5f3f",
    green: "#2ea87a",
    greenLight: "#7ECDC0",
    separator: "#5bb784",
    bg: "#f0f4f8",
    border: "#1a3a5c20",
  };

  return (
    <div className="min-h-screen pb-20 lg:pb-0 bg-[#F8FAFC] p-4 md:p-6" dir="rtl">
      <main className="max-w-6xl mx-auto">
        <button type="button" onClick={() => navigate("/")} className="flex items-center gap-2 text-gray-500 hover:text-gray-700 mb-6">
          <ArrowLeft className="w-4 h-4" />
          <span className="text-sm">العودة للرئيسية</span>
        </button>

        <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-black text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              تحليل النتائج والدرجات
            </h1>
            <p className="text-sm text-gray-500">أدخل بيانات المادة والدرجات → تحليل تلقائي مع رسوم بيانية</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDiagPanelOpen(v => !v)}
              className="rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-800 hover:bg-teal-100"
            >
              {diagPanelOpen ? "إخفاء القياس المقترن ونافس" : "القياس القبلي/البعدي ونافس"}
            </button>
            <button
              type="button"
              onClick={() => void handleExportXlsx()}
              disabled={exportXlsxMutation.isPending}
              className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              <FileSpreadsheet className="w-4 h-4" />
              تصدير Excel (RTL)
            </button>
            {stats && (
              <button
                onClick={() => setShowReport(!showReport)}
                className="flex items-center gap-2 text-white px-5 py-2.5 rounded-lg text-sm font-bold shadow-lg hover:shadow-xl transition-all"
                style={{ backgroundColor: C.teal }}
              >
                {showReport ? <ArrowLeft className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                {showReport ? "العودة للإدخال" : "معاينة التقرير"}
              </button>
            )}
          </div>
        </div>

        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
          تنبيه النطاق (ADJ-02 / ADJ-07): تحليل الدرجات مخصص لكشوف CSV/XLSX المستوردة بمراجعة بشرية، ولا يرتبط مباشرة بنظام نور أو مدرستي.
        </div>

        {diagPanelOpen && (
          <div className="mb-6 grid gap-4 rounded-xl border border-teal-200 bg-white p-5 shadow-sm lg:grid-cols-2">
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-teal-900">القياس القبلي والبعدي المقترن (DIAG-PAIR)</h2>
              <p className="text-xs text-slate-600">0/٠ درجة صالحة، بينما يُستبعد الغائب والفراغ من المتوسط.</p>
              <textarea
                rows={4}
                value={diagPairCsv}
                onChange={e => setDiagPairCsv(e.target.value)}
                dir="ltr"
                className="w-full rounded-lg border border-slate-200 p-2 font-mono text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleAnalyzeDiagPair(false)}
                  className="rounded-lg border border-teal-700 px-3 py-1.5 text-xs font-bold text-teal-800"
                >
                  تحليل المقترنين
                </button>
                <button
                  type="button"
                  onClick={() => void handleAnalyzeDiagPair(true)}
                  className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white"
                >
                  حفظ القياس المقترن
                </button>
              </div>
              {diagPairSummary && (
                <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-800">
                  المقترنون: {diagPairSummary.pairedCount} · القبلي: {diagPairSummary.preMean} · البعدي: {diagPairSummary.postMean} · الفرق: {diagPairSummary.delta} · المستبعدون: {diagPairSummary.excluded?.length ?? 0}
                </p>
              )}
            </div>
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-teal-900">بطاقة نافس (NAFS-PLAN) — فصل الرسمي عن المحاكاة</h2>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={nafsSeries}
                  onChange={e => setNafsSeries(e.target.value as "official" | "simulation")}
                  className="rounded-lg border border-slate-200 px-2 py-2 text-xs"
                >
                  <option value="official">نتيجة نافس الرسمية</option>
                  <option value="simulation">اختبار محاكاة تدريبي</option>
                </select>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={nafsScorePercent}
                  onChange={e => setNafsScorePercent(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 px-2 py-2 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleRecordNafs()}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white"
              >
                تسجيل نتيجة نافس
              </button>
              <p className="rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                الرسمي: {nafsPlanQuery.data?.officialPercent !== null && nafsPlanQuery.data?.officialPercent !== undefined ? `${nafsPlanQuery.data.officialPercent}%` : "لم تتوفر بيانات"} · المحاكاة: {nafsPlanQuery.data?.simulationPercent !== null && nafsPlanQuery.data?.simulationPercent !== undefined ? `${nafsPlanQuery.data.simulationPercent}%` : "لم يُسجل"}
              </p>
            </div>
          </div>
        )}

        <div className="mb-5">
          <ToolPersistenceBanner
            lastSavedAt={lastSavedAt}
            cloudWorkId={cloudWorkId}
            isSavingCloud={isSavingCloud}
            onSaveLocal={() => void handleSaveLocal()}
            onSaveCloud={() => void handleSaveCloudSummary()}
            onResetDraft={handleResetDraft}
            cloudLabel="حفظ الإحصاءات المجمّعة في أعمالي"
            cloudConflict={cloudConflictMessage ? {
              message: cloudConflictMessage,
              copiedLocal: copiedLocalConflict,
              copyError: copyLocalConflictError,
              isReloading: isReloadingConflict,
              onCopyLocal: () => void handleCopyLocalConflict(),
              onReloadServerRevision: () => void handleReloadServerRevision(),
            } : null}
          />
        </div>

        {!showReport ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* بيانات المادة */}
            <div className="min-w-0 bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
              <h2 className="font-bold text-gray-800 mb-4 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                <div className="w-1.5 h-5 rounded-full" style={{ backgroundColor: C.teal }} />
                بيانات المادة
              </h2>
              <div className="space-y-3">
                {[
                  { key: "subject", label: "المادة", placeholder: "رياضيات / علوم / لغة عربية" },
                  { key: "teacher", label: "المعلم", placeholder: "اسم المعلم" },
                  { key: "grade", label: "الصف", placeholder: "الصف الأول المتوسط" },
                  { key: "section", label: "الشعبة", placeholder: "أ / ب / ج" },
                  { key: "school", label: "المدرسة", placeholder: "اسم المدرسة" },
                  { key: "department", label: "إدارة التعليم", placeholder: "إدارة تعليم الرياض" },
                  { key: "semester", label: "الفصل", placeholder: "الأول" },
                  { key: "year", label: "العام", placeholder: "1446-1447" },
                ].map((field) => (
                  <div key={field.key}>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{field.label}</label>
                    <input
                      type="text"
                      value={(subjectInfo as any)[field.key]}
                      onChange={(e) => setSubjectInfo((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:border-teal-400"
                      style={{ "--tw-ring-color": C.teal + "30" } as any}
                    />
                  </div>
                ))}
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">الدرجة العظمى</label>
                  <input
                    type="number"
                    value={subjectInfo.maxScore}
                    min={1}
                    onChange={(e) => setSubjectInfo((prev) => ({ ...prev, maxScore: normalizeMaxScore(Number(e.target.value)) }))}
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:border-teal-400"
                  />
                </div>
              </div>

              {/* إحصائيات سريعة */}
              {stats && (
                <div className="mt-5 pt-5 border-t border-gray-100">
                  <h3 className="font-bold text-gray-800 mb-3 text-sm flex items-center gap-2">
                    <div className="w-1.5 h-4 rounded-full" style={{ backgroundColor: C.green }} />
                    إحصائيات سريعة
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg p-3 text-center" style={{ backgroundColor: C.teal + "10" }}>
                      <div className="text-lg font-black" style={{ color: C.teal }}>{stats.avgPct}%</div>
                      <div className="text-[10px]" style={{ color: C.tealDark }}>المتوسط</div>
                    </div>
                    <div className="rounded-lg p-3 text-center" style={{ backgroundColor: C.green + "10" }}>
                      <div className="text-lg font-black" style={{ color: C.green }}>{stats.passRate}%</div>
                      <div className="text-[10px]" style={{ color: C.tealDark }}>نسبة النجاح</div>
                    </div>
                    <div className="rounded-lg p-3 text-center" style={{ backgroundColor: "#05966910" }}>
                      <div className="text-lg font-black" style={{ color: "#059669" }}>{stats.highest}</div>
                      <div className="text-[10px] text-gray-600">أعلى درجة</div>
                    </div>
                    <div className="rounded-lg p-3 text-center" style={{ backgroundColor: "#dc262610" }}>
                      <div className="text-lg font-black text-red-600">{stats.needsSupport}</div>
                      <div className="text-[10px] text-gray-600">بحاجة دعم</div>
                    </div>
                  </div>

                  {/* توزيع التقديرات */}
                  <div className="mt-4">
                    <h4 className="text-xs font-bold text-gray-600 mb-2">توزيع التقديرات</h4>
                    {[
                      { label: "ممتاز (90+)", count: stats.excellent, color: "#059669", total: stats.total },
                      { label: "جيد جداً (80-89)", count: stats.veryGood, color: C.teal, total: stats.total },
                      { label: "جيد (70-79)", count: stats.good, color: "#d97706", total: stats.total },
                      { label: "مقبول (60-69)", count: stats.pass, color: "#ea580c", total: stats.total },
                      { label: "راسب (<60)", count: stats.fail, color: "#dc2626", total: stats.total },
                    ].map((item) => (
                      <div key={item.label} className="flex items-center gap-2 mb-1.5">
                        <div className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
                        <span className="text-[11px] text-gray-600 flex-1">{item.label}</span>
                        <span className="text-[11px] font-bold" style={{ color: item.color }}>{item.count}</span>
                        <div className="w-16 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                          <div className="h-full rounded-full" style={{ width: `${(item.count / item.total) * 100}%`, backgroundColor: item.color }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* جدول الطلاب */}
            <div className="min-w-0 lg:col-span-2 bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-bold text-gray-800 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                  <div className="w-1.5 h-5 rounded-full" style={{ backgroundColor: C.teal }} />
                  درجات الطلاب ({students.length})
                </h2>
                <div className="flex items-center gap-2">
                  <label className={`flex cursor-pointer items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${isScanningSheet || !gradePolicy?.available || !gradePrivacyAcknowledged ? "cursor-not-allowed border-gray-200 bg-gray-50 text-gray-400" : "border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100"}`}>
                    <input type="file" accept="image/png,image/jpeg" className="sr-only" disabled={isScanningSheet || !gradePolicy?.available || !gradePrivacyAcknowledged} onChange={handleGradeSheetUpload} />
                    {isScanningSheet ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanLine className="h-4 w-4" />}
                    {isScanningSheet ? "جاري قراءة الصورة..." : gradePolicy?.available ? "استيراد من صورة" : "الصورة متوقفة بالسياسة"}
                  </label>
                  <label className="flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100">
                    <input type="file" accept=".csv,text/csv" className="sr-only" onChange={handleCsvUpload} />
                    <FileSpreadsheet className="h-4 w-4" /> CSV يدوي
                  </label>
                  <button type="button" onClick={addStudent} className="flex items-center gap-1 text-sm font-medium" style={{ color: C.teal }}>
                    <Plus className="w-4 h-4" />
                    إضافة طالب
                  </button>
                </div>
              </div>

              <div
                className={`mb-4 rounded-xl border-2 border-dashed p-4 transition-colors ${isDragActive ? "border-teal-500 bg-teal-50" : scanPhase === "error" ? "border-red-200 bg-red-50" : scanPhase === "success" ? "border-emerald-200 bg-emerald-50" : "border-blue-100 bg-blue-50"}`}
                onDragOver={(event) => { event.preventDefault(); if (!isScanningSheet) setIsDragActive(true); }}
                onDragLeave={() => setIsDragActive(false)}
                onDrop={(event) => { event.preventDefault(); setIsDragActive(false); const file = event.dataTransfer.files?.[0]; if (file && !isScanningSheet) void processGradeSheet(file); }}
              >
                <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-5 text-amber-900">
                  {!gradePolicy?.available ? (
                    <p><strong>بوابة الخصوصية:</strong> لا نضمن تنقيح أسماء الطلاب من الصورة، لذلك يبقى إرسال كشف الطلاب إلى AI محجوبًا حتى يعتمد المشغل سياسة versioned للمصدر والغرض والمزود والمنطقة والاحتفاظ. الإدخال الرقمي وCSV اليدوي متاحان الآن.</p>
                  ) : (
                    <label className="flex items-start gap-2">
                      <input type="checkbox" checked={gradePrivacyAcknowledged} onChange={(event) => setGradePrivacyAcknowledged(event.target.checked)} className="mt-1 h-3.5 w-3.5 accent-amber-600" />
                      <span><strong>تأكيد قبل الإرسال:</strong> الغرض هو {gradePolicy.purpose}، وستُرسل فقط {gradePolicy.fieldsSent.join(" و")}. لا يُعد هذا إثبات امتثال SDAIA أو سلطة مستأجر حقيقية؛ راجع الصفوف بعد الاستخراج.</span>
                    </label>
                  )}
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-2 text-[11px] leading-5">
                    {scanPhase === "analyzing" ? <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-teal-600" /> : scanPhase === "success" ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : scanPhase === "error" ? <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" /> : <FileImage className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />}
                    <div><p className="font-bold text-gray-800">{scanPhase === "analyzing" ? "نحلل الصورة ونستخرج الصفوف..." : scanPhase === "success" ? "اكتمل الاستيراد — راجع الصفوف المظللة ثم صححها عند الحاجة." : scanPhase === "error" ? "تعذر قراءة الصورة كما ينبغي." : "اسحب صورة كشف الدرجات هنا أو اخترها من جهازك."}</p><p className="mt-0.5 text-gray-600">{scanNote || "الصيغ المدعومة PNG وJPG حتى 5 ميغابايت. لن تُستبدل الدرجات المدخلة مسبقاً."}</p>{scanFileName && <p className="mt-1 text-[10px] text-gray-500">الملف الأخير: {scanFileName}</p>}</div>
                  </div>
                  {lastImportedIds.length > 0 && <button type="button" onClick={undoLastImport} className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs font-bold text-amber-700 hover:bg-amber-50"><Undo2 className="h-3.5 w-3.5" />التراجع عن الاستيراد</button>}
                </div>
                {isScanningSheet && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-teal-100"><div className="h-full w-2/3 animate-pulse rounded-full bg-teal-600" /></div>}
              </div>

              <div className="mb-4">
                <VoiceGradeReader
                  rows={students.map((s, idx) => ({
                    id: s.id,
                    label: s.name.trim() || `الطالب رقم ${idx + 1}`,
                    score: s.score,
                  }))}
                  maxScore={normalizeMaxScore(subjectInfo.maxScore)}
                  activeIndex={voiceActiveIndex}
                  onActiveIndexChange={setVoiceActiveIndex}
                  showRowStrip={false}
                />
              </div>

              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-sm">
                  <thead>
                    <tr style={{ background: `linear-gradient(to left, ${C.tealDark}, ${C.teal})` }}>
                      <th className="p-2.5 text-right text-xs font-bold text-white w-10">م</th>
                      <th className="p-2.5 text-right text-xs font-bold text-white">اسم الطالب</th>
                      <th className="p-2.5 text-center text-xs font-bold text-white w-24">الدرجة</th>
                      <th className="p-2.5 text-center text-xs font-bold text-white w-16">النسبة</th>
                      <th className="p-2.5 text-center text-xs font-bold text-white w-20">التقدير</th>
                      <th className="p-2.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((student, index) => {
                      const maxScore = normalizeMaxScore(subjectInfo.maxScore);
                      const pct = student.score !== null ? ((student.score / maxScore) * 100) : 0;
                      return (
                        <tr
                          key={student.id}
                          className={`border-b border-gray-100 hover:bg-gray-50 transition-colors ${
                            voiceActiveIndex === index
                              ? "bg-teal-100/80 ring-2 ring-inset ring-teal-500"
                              : lastImportedIds.includes(student.id)
                                ? "bg-emerald-50/70"
                                : index % 2 === 1
                                  ? "bg-gray-50/50"
                                  : ""
                          }`}
                        >
                          <td className="p-2 text-center text-gray-500 font-medium">{index + 1}</td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={student.name}
                              onChange={(e) => updateStudent(student.id, "name", e.target.value)}
                              placeholder="اسم الطالب..."
                              className="w-full px-2 py-1.5 rounded border border-gray-200 text-sm focus:outline-none focus:ring-1 focus:border-teal-400"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              value={student.score ?? ""}
                              onChange={(e) => updateStudent(student.id, "score", e.target.value === "" ? null : Number(e.target.value))}
                              placeholder="0"
                              min={0}
                              max={maxScore}
                              className="w-full px-2 py-1.5 rounded border border-gray-200 text-sm text-center focus:outline-none focus:ring-1 focus:border-teal-400"
                            />
                          </td>
                          <td className="p-2 text-center">
                            {student.score !== null && (
                              <span className="text-xs font-bold" style={{ color: getGradeColor(student.score) }}>
                                {pct.toFixed(0)}%
                              </span>
                            )}
                          </td>
                          <td className="p-2 text-center">
                            {student.score !== null && (
                              <span
                                className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold text-white"
                                style={{ backgroundColor: getGradeColor(student.score) }}
                              >
                                {getGradeLabel(student.score)}
                              </span>
                            )}
                          </td>
                          <td className="p-2">
                            {students.length > 1 && (
                              <button type="button" aria-label="حذف الطالب" onClick={() => removeStudent(student.id)} className="text-red-400 hover:text-red-600">
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex gap-3">
                <button type="button" onClick={addStudent} className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 bg-gray-50 px-4 py-2 rounded-lg border border-gray-200">
                  <Plus className="w-4 h-4" />
                  إضافة 1 طالب
                </button>
                <button
                  onClick={() => {
                    const newStudents = Array.from({ length: 5 }, (_, i) => ({
                      id: `${Date.now()}-${i}`,
                      name: "",
                      score: null,
                    }));
                    setStudents((prev) => [...prev, ...newStudents]);
                  }}
                  className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 bg-gray-50 px-4 py-2 rounded-lg border border-gray-200"
                >
                  <Plus className="w-4 h-4" />
                  إضافة 5 طلاب
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* ═══════════ التقرير الكامل بالهوية البصرية ═══════════ */
          <div>
            <div className="flex gap-3 mb-4 flex-wrap">
              <button type="button" onClick={() => setShowReport(false)} className="flex items-center gap-2 bg-white text-gray-700 px-4 py-2 rounded-lg text-sm border border-gray-200 shadow-sm">
                <ArrowLeft className="w-4 h-4" />
                العودة للإدخال
              </button>
              <button type="button" onClick={handleExportPDF} disabled={isExporting} className="flex items-center gap-2 text-white px-5 py-2 rounded-lg text-sm font-bold shadow-lg disabled:opacity-50" style={{ backgroundColor: C.teal }}>
                <Download className="w-4 h-4" />
                {isExporting ? "جاري التصدير..." : "تحميل PDF"}
              </button>
              <button type="button" onClick={() => printElement("analysis-report")} className="flex items-center gap-2 bg-white text-gray-700 px-4 py-2 rounded-lg text-sm border border-gray-200 shadow-sm">
                <Printer className="w-4 h-4" />
                طباعة
              </button>
            </div>

            <div id="analysis-report" className="bg-white rounded-xl shadow-lg overflow-hidden" style={{ fontFamily: "'Cairo', 'Tajawal', sans-serif" }}>
              {/* ── شريط علوي بتدرج ── */}
              <div style={{ height: '5px', background: `linear-gradient(to left, ${C.tealDark}, ${C.teal}, ${C.green})` }} />

              {/* ── الترويسة الرسمية ── */}
              <OfficialHeader
                deptLines={[
                  "المملكة العربية السعودية",
                  "وزارة التعليم",
                  subjectInfo.department ? `الإدارة العامة للتعليم بـ ${subjectInfo.department}` : "الإدارة العامة للتعليم بـ ................",
                ]}
                schoolName={subjectInfo.school || undefined}
                logoUrl="https://d2xsxph8kpxj0f.cloudfront.net/310519663047121386/h34s4aPNVyHXdtjgZ7eNNf/moe-logo_b9fec681.png"
                variant="full"
                accentColor={C.teal}
                headerBg={`linear-gradient(135deg, ${C.tealDark} 0%, ${C.teal} 50%, ${C.green} 100%)`}
                headerText="#ffffff"
                borderColor={C.tealDark}
              />

              {/* ── مربع العنوان بإطار أخضر ── */}
              <div style={{ padding: '16px 28px 8px', textAlign: 'center' }}>
                <div style={{
                  border: `2px solid ${C.greenLight}`,
                  borderRadius: '16px',
                  padding: '10px 24px',
                  display: 'inline-block',
                  background: `${C.greenLight}08`,
                }}>
                  <h1 style={{ fontSize: '18px', fontWeight: 900, color: C.tealDark, fontFamily: "'Tajawal', sans-serif", margin: 0 }}>
                    تقرير تحليل نتائج الطلاب
                  </h1>
                </div>
                <div style={{ marginTop: '6px', fontSize: '12px', color: '#666' }}>
                  {subjectInfo.subject || "المادة"} - {subjectInfo.grade || "الصف"} ({subjectInfo.section || "الشعبة"})
                </div>
              </div>

              {/* ── بيانات المادة في حقول fieldset ── */}
              <div style={{ padding: '0 28px 8px' }}>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    { label: "المعلم/ة", value: subjectInfo.teacher },
                    { label: "المادة", value: subjectInfo.subject },
                    { label: "الصف", value: subjectInfo.grade },
                    { label: "الشعبة", value: subjectInfo.section },
                    { label: "العام الدراسي", value: subjectInfo.year },
                    { label: "الفصل الدراسي", value: subjectInfo.semester },
                    { label: "الدرجة العظمى", value: String(subjectInfo.maxScore) },
                    { label: "عدد الطلاب", value: stats ? String(stats.total) : "0" },
                  ].map((item) => (
                    <div key={item.label} style={{
                      border: `1px solid ${C.teal}25`,
                      borderRadius: '8px',
                      overflow: 'hidden',
                    }}>
                      <div style={{
                        backgroundColor: C.teal,
                        color: '#fff',
                        padding: '3px 8px',
                        fontSize: '9px',
                        fontWeight: 700,
                      }}>
                        {item.label}
                      </div>
                      <div style={{
                        padding: '5px 8px',
                        fontSize: '11px',
                        fontWeight: 600,
                        color: '#333',
                        minHeight: '24px',
                      }}>
                        {item.value || "---"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {stats && (
                <div style={{ padding: '0 28px 20px' }}>
                  {/* ── الإحصائيات ── */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" style={{
                    marginBottom: '16px',
                    marginTop: '8px',
                  }}>
                    {[
                      { label: "عدد الطلاب", value: stats.total, color: C.tealDark },
                      { label: "المتوسط", value: `${stats.avg} (${stats.avgPct}%)`, color: C.teal },
                      { label: "أعلى درجة", value: stats.highest, color: "#059669" },
                      { label: "أدنى درجة", value: stats.lowest, color: "#dc2626" },
                      { label: "نسبة النجاح", value: `${stats.passRate}%`, color: C.green },
                    ].map((item) => (
                      <div key={item.label} style={{
                        border: `1px solid ${item.color}20`,
                        borderRadius: '10px',
                        padding: '10px 8px',
                        textAlign: 'center',
                        backgroundColor: `${item.color}08`,
                      }}>
                        <div style={{ fontSize: '16px', fontWeight: 900, color: item.color }}>{item.value}</div>
                        <div style={{ fontSize: '9px', color: '#666', marginTop: '2px' }}>{item.label}</div>
                      </div>
                    ))}
                  </div>

                  {/* ── رسم بياني شريطي ── */}
                  <div style={{ marginBottom: '16px' }}>
                    <div style={{
                      fontSize: '12px',
                      fontWeight: 800,
                      color: C.tealDark,
                      marginBottom: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}>
                      <div style={{ width: '4px', height: '14px', borderRadius: '2px', backgroundColor: C.teal }} />
                      توزيع التقديرات
                    </div>
                    <div className="overflow-x-auto rounded-[10px] border border-gray-100" role="region" aria-label="رسم توزيع التقديرات" tabIndex={0}>
                    <div className="min-w-[420px]" style={{
                      display: 'flex',
                      alignItems: 'flex-end',
                      gap: '16px',
                      justifyContent: 'center',
                      height: '140px',
                      padding: '8px 0',
                      backgroundColor: '#fafafa',
                      borderRadius: '10px',
                      border: '1px solid #f0f0f0',
                    }}>
                      {[
                        { label: "ممتاز", count: stats.excellent, color: "#059669" },
                        { label: "جيد جداً", count: stats.veryGood, color: C.teal },
                        { label: "جيد", count: stats.good, color: "#d97706" },
                        { label: "مقبول", count: stats.pass, color: "#ea580c" },
                        { label: "راسب", count: stats.fail, color: "#dc2626" },
                      ].map((item) => {
                        const maxCount = Math.max(stats.excellent, stats.veryGood, stats.good, stats.pass, stats.fail, 1);
                        const height = (item.count / maxCount) * 100;
                        return (
                          <div key={item.label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 800, color: item.color }}>{item.count}</span>
                            <div
                              style={{
                                width: '40px',
                                height: `${Math.max(height, 4)}px`,
                                borderRadius: '6px 6px 0 0',
                                backgroundColor: item.color,
                                transition: 'height 0.3s ease',
                              }}
                            />
                            <span style={{ fontSize: '9px', color: '#666' }}>{item.label}</span>
                          </div>
                        );
                      })}
                    </div>
                    </div>
                  </div>

                  {/* ── جدول النتائج التفصيلي ── */}
                  <div style={{
                    fontSize: '12px',
                    fontWeight: 800,
                    color: C.tealDark,
                    marginBottom: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}>
                    <div style={{ width: '4px', height: '14px', borderRadius: '2px', backgroundColor: C.teal }} />
                    تفاصيل الدرجات
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-transparent" role="region" aria-label="جدول تفاصيل درجات الطلاب" tabIndex={0}>
                  <table className="min-w-[650px]" style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse', borderRadius: '8px', overflow: 'hidden' }}>
                    <thead>
                      <tr style={{ background: `linear-gradient(to left, ${C.tealDark}, ${C.teal})`, color: '#fff' }}>
                        <th style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, fontSize: '10px' }}>م</th>
                        <th style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, fontSize: '10px' }}>اسم الطالب</th>
                        <th style={{ padding: '8px 6px', textAlign: 'center', fontWeight: 700, fontSize: '10px' }}>الدرجة</th>
                        <th style={{ padding: '8px 6px', textAlign: 'center', fontWeight: 700, fontSize: '10px' }}>من {subjectInfo.maxScore}</th>
                        <th style={{ padding: '8px 6px', textAlign: 'center', fontWeight: 700, fontSize: '10px' }}>النسبة</th>
                        <th style={{ padding: '8px 6px', textAlign: 'center', fontWeight: 700, fontSize: '10px' }}>التقدير</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.students.sort((a, b) => b.score - a.score).map((student, index) => (
                        <tr key={student.id} style={{ backgroundColor: index % 2 === 0 ? '#fff' : '#f8fffe' }}>
                          <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, textAlign: 'center', fontWeight: 700, color: C.teal }}>{index + 1}</td>
                          <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, fontWeight: 600 }}>{student.name}</td>
                          <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, textAlign: 'center', fontWeight: 800 }}>{student.score}</td>
                          <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, textAlign: 'center', color: '#999' }}>{subjectInfo.maxScore}</td>
                          <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, textAlign: 'center', fontWeight: 700, color: getGradeColor(student.score) }}>
                            {((student.score / normalizeMaxScore(subjectInfo.maxScore)) * 100).toFixed(0)}%
                          </td>
                          <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, textAlign: 'center' }}>
                            <span style={{
                              display: 'inline-block',
                              padding: '2px 10px',
                              borderRadius: '20px',
                              fontSize: '9px',
                              fontWeight: 800,
                              color: '#fff',
                              backgroundColor: getGradeColor(student.score),
                            }}>
                              {getGradeLabel(student.score)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>

                  {/* ── التوقيعات ── */}
                  <div className="grid grid-cols-1 gap-6 pt-5 mt-4 border-t sm:grid-cols-2" style={{
                    paddingTop: '20px',
                    marginTop: '16px',
                    borderTop: `1px solid ${C.teal}15`,
                  }}>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#333', marginBottom: '4px' }}>
                        معلم المادة: {subjectInfo.teacher || '...............'}
                      </div>
                      <div style={{ borderTop: `2.5px dotted ${C.teal}60`, width: '160px', margin: '4px auto 0' }} />
                      <div style={{ fontSize: '9px', color: '#999', marginTop: '4px' }}>التوقيع</div>
                    </div>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: '11px', fontWeight: 700, color: '#333', marginBottom: '4px' }}>
                        مدير/ة المدرسة: ...............
                      </div>
                      <div style={{ borderTop: `2.5px dotted ${C.teal}60`, width: '160px', margin: '4px auto 0' }} />
                      <div style={{ fontSize: '9px', color: '#999', marginTop: '4px' }}>التوقيع</div>
                    </div>
                  </div>
                </div>
              )}

              {/* ── الفوتر المنحني ── */}
              <div style={{ marginTop: '16px' }}>
                <svg viewBox="0 0 800 40" preserveAspectRatio="none" style={{ width: '100%', height: '20px', display: 'block' }}>
                  <defs>
                    <linearGradient id="gradeFooterGrad" x1="0" y1="0" x2="1" y2="0">
                      <stop offset="0%" stopColor={C.green} />
                      <stop offset="50%" stopColor={C.teal} />
                      <stop offset="100%" stopColor={C.tealDark} />
                    </linearGradient>
                  </defs>
                  <path d="M0,40 L0,28 C150,6 400,0 800,14 L800,40 Z" fill="url(#gradeFooterGrad)" />
                </svg>
                <div style={{
                  background: `linear-gradient(to left, ${C.tealDark}, ${C.teal}, ${C.green})`,
                  padding: '4px 28px 8px',
                  fontSize: '10px',
                  color: '#fff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: '-1px',
                }}>
                  <span style={{ fontWeight: 700 }}>SERS - نظام السجلات التعليمية الذكي</span>
                  <span style={{ opacity: 0.85 }}>تم إنشاء هذا التقرير تلقائياً</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

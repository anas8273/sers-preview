/*
 * الخطط العلاجية والإثرائية - صفحة تفاعلية كاملة
 * الهوية البصرية: ترويسة رسمية + مربع عنوان + جداول بترويسة متدرجة + فوتر منحني
 * تنسيق مختلف: حقول ملونة حسب نوع الخطة + بطاقات طلاب + جدول تفصيلي
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, Printer, Plus, Trash2, Eye } from "lucide-react";
import { useLocation } from "wouter";
import { exportToPDF, printElement } from "@/lib/pdf-export";
import { OfficialHeader } from "@/components/OfficialHeader";
import { ToolPersistenceBanner } from "@/components/ToolPersistenceBanner";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { clearToolDraft, loadToolDraft, mergeUpdatedReportIdentity, saveToolDraftDurably, saveToolDraftSync, toMutableFieldDefinitions } from "@/lib/tool-draft-storage";
import { useAuth } from "@/_core/hooks/useAuth";
import { resolveAutoFillIdentity } from "@/lib/report-identity-autofill";
import { trpc } from "@/lib/trpc";
import { REPORT_TEMPLATE_DEFINITIONS } from "@shared/report-projection";
import { toast } from "sonner";

const TREATMENT_PLAN_DRAFT_KEY = "sers:tool-draft:treatment-plans:v1";

const PLAN_TYPES = [
  { id: "remedial_individual", title: "خطة علاجية فردية", color: "#DC2626", icon: "🔴" },
  { id: "remedial_group", title: "خطة علاجية جماعية", color: "#EA580C", icon: "🟠" },
  { id: "enrichment_individual", title: "خطة إثرائية فردية", color: "#16A34A", icon: "🟢" },
  { id: "enrichment_group", title: "خطة إثرائية جماعية", color: "#0D9488", icon: "🔵" },
  { id: "iep", title: "خطة تربوية فردية (IEP)", color: "#7C3AED", icon: "🟣" },
  { id: "learning_loss", title: "خطة الفاقد التعليمي", color: "#2563EB", icon: "📘" },
];

interface PlanStudent {
  id: string;
  name: string;
  weakness: string;
  activities: string;
  evaluation: string;
  notes: string;
}

// ألوان الهوية البصرية
const C = {
  tealDark: "#1a3a5c",
  teal: "#1a5f3f",
  green: "#2ea87a",
  greenLight: "#7ECDC0",
  separator: "#5bb784",
};

export default function TreatmentPlan() {
  const [, navigate] = useLocation();
  const [selectedType, setSelectedType] = useState(PLAN_TYPES[0]);
  const [showPreview, setShowPreview] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [cloudWorkId, setCloudWorkId] = useState<number | null>(null);
  const [cloudRevision, setCloudRevision] = useState<number | null>(null);
  const [cloudConflictMessage, setCloudConflictMessage] = useState<string | null>(null);
  const [copiedLocalConflict, setCopiedLocalConflict] = useState(false);
  const [copyLocalConflictError, setCopyLocalConflictError] = useState(false);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const hydratedRef = useRef(false);

  const [info, setInfo] = useState({
    subject: "",
    teacher: "",
    grade: "",
    school: "",
    department: "",
    year: "1446-1447",
    semester: "الأول",
    skill: "",
    objective: "",
    duration: "",
    tools: "",
  });

  const [students, setStudents] = useState<PlanStudent[]>([
    { id: "1", name: "", weakness: "", activities: "", evaluation: "", notes: "" },
  ]);

  const utils = trpc.useUtils();
  const { isAuthenticated } = useAuth();
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const didAutoFillRef = useRef(false);
  const activeOrgId = orgsQuery.data?.[0]?.id;
  const createWorkMutation = trpc.domain.work.create.useMutation();
  const saveReportDraftMutation = trpc.domain.reportDraft.save.useMutation();
  const createDiagPlanMutation = trpc.domain.schoolModules.diagPlan.create.useMutation();
  const [diagPlanScaleMax, setDiagPlanScaleMax] = useState(20);
  const [diagPlanScoresInput, setDiagPlanScoresInput] = useState("S1:6, S2:8, S3:20");
  const [diagPlanResult, setDiagPlanResult] = useState<any>(null);

  const handleGenerateServerDiagPlan = async () => {
    if (!activeOrgId) {
      toast.error("تحتاج إلى عضوية مدرسة لإنشاء خطة تشخيصية خادمية");
      return;
    }
    const parsedStudents = diagPlanScoresInput
      .split(/[،,\n]/)
      .map(s => s.trim())
      .filter(Boolean)
      .map(entry => {
        const [studentCode, rawScore] = entry.split(":");
        return {
          studentCode: (studentCode || "S1").trim(),
          score: Number((rawScore || "0").trim()),
        };
      });
    try {
      const res = await createDiagPlanMutation.mutateAsync({
        organizationId: activeOrgId,
        title: `${selectedType.title}${info.subject ? ` — ${info.subject}` : ""}`,
        scaleMax: diagPlanScaleMax,
        students: parsedStudents,
        plannedSessions: 2,
      });
      setDiagPlanResult(res);
      toast.success(`تم حفظ خطة DIAG-PLAN (#${res.id})`);
    } catch (e: any) {
      toast.error(e?.message || "تعذر إنشاء الخطة التشخيصية");
    }
  };

  const currentDraftPayload = useMemo(() => ({
    selectedTypeId: selectedType.id,
    info,
    students,
    cloudWorkId,
    cloudRevision,
  }), [selectedType.id, info, students, cloudWorkId, cloudRevision]);

  useEffect(() => {
    const stored = loadToolDraft<typeof currentDraftPayload>(TREATMENT_PLAN_DRAFT_KEY);
    if (stored?.draft) {
      const planType = PLAN_TYPES.find(item => item.id === stored.draft.selectedTypeId);
      if (planType) setSelectedType(planType);
      if (stored.draft.info) setInfo(prev => ({ ...prev, ...stored.draft.info }));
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
        schoolName: info.school,
        reportPreparer: info.teacher,
      },
    });
    if (!patch.schoolName && !patch.reportPreparer) return;
    setInfo(prev => ({
      ...prev,
      ...(prev.school.trim() ? {} : patch.schoolName ? { school: patch.schoolName } : {}),
      ...(prev.teacher.trim() ? {} : patch.reportPreparer ? { teacher: patch.reportPreparer } : {}),
    }));
  }, [isAuthenticated, orgsQuery.data, orgsQuery.isLoading, info.school, info.teacher]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const saved = saveToolDraftSync(TREATMENT_PLAN_DRAFT_KEY, currentDraftPayload);
    if (saved) setLastSavedAt(saved.updatedAt);
  }, [currentDraftPayload]);

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (!hydratedRef.current) return;
      void saveToolDraftDurably(TREATMENT_PLAN_DRAFT_KEY, currentDraftPayload);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [currentDraftPayload]);

  const handleSaveLocal = async () => {
    const saved = await saveToolDraftDurably(TREATMENT_PLAN_DRAFT_KEY, currentDraftPayload);
    if (saved) {
      setLastSavedAt(saved.updatedAt);
      toast.success("تم حفظ مسودة الخطة محليًا (مشفر)");
    } else {
      toast.error("تعذر الحفظ المحلي الآن");
    }
  };

  const handleSaveCloud = async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const saved = await saveToolDraftDurably(TREATMENT_PLAN_DRAFT_KEY, currentDraftPayload);
      if (saved) setLastSavedAt(saved.updatedAt);
      toast.info("غير متصل — تم حفظ المسودة محليًا بانتظار المزامنة السحابية");
      return;
    }
    setIsSavingCloud(true);
    setCloudConflictMessage(null);
    try {
      const customTemplate = REPORT_TEMPLATE_DEFINITIONS.custom;
      const workTitle = `${selectedType.title}${info.subject.trim() ? ` — ${info.subject.trim()}` : ""}`.slice(0, 255);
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
        toast.error("تعذر إنشاء سجل الخطة في أعمالي");
        return;
      }
      const studentCount = students.filter(s => s.name.trim()).length;
      const summaryLines = [
        `نوع الخطة: ${selectedType.title}`,
        info.subject ? `المادة: ${info.subject}` : "",
        info.grade ? `الصف: ${info.grade}` : "",
        info.skill ? `المهارة المستهدفة: ${info.skill}` : "",
        info.duration ? `المدة: ${info.duration}` : "",
        info.tools ? `الوسائل والأدوات: ${info.tools}` : "",
        `عدد الطلاب المشمولين: ${studentCount} (تبقى الأسماء الفردية محفوظة محليًا لحماية الخصوصية)`,
      ].filter(Boolean).join("\n");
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
        fields: {
          ...(existingDraft?.draft.fields ?? {}),
          summary: summaryLines,
          ...(info.objective.trim() ? { objectives: info.objective.trim() } : {}),
        },
        reportIdentity: mergeUpdatedReportIdentity(existingDraft?.draft.reportIdentity, {
          schoolName: info.school,
          reportPreparer: info.teacher,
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
      const saved = await saveToolDraftDurably(TREATMENT_PLAN_DRAFT_KEY, {
        ...currentDraftPayload,
        cloudWorkId: targetWorkId,
        cloudRevision: nextRevision,
      });
      if (saved) setLastSavedAt(saved.updatedAt);
      toast.success(`تم حفظ ملخص الخطة في أعمالي (#${targetWorkId})`);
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
      `نوع الخطة: ${selectedType.title}`,
      info.subject ? `المادة: ${info.subject}` : "",
      info.grade ? `الصف: ${info.grade}` : "",
      info.skill ? `المهارة المستهدفة: ${info.skill}` : "",
      info.objective ? `الهدف: ${info.objective}` : "",
      info.school ? `المدرسة: ${info.school}` : "",
      info.teacher ? `المعلم: ${info.teacher}` : "",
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
        const saved = await saveToolDraftDurably(TREATMENT_PLAN_DRAFT_KEY, {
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

  const handleResetDraft = () => {
    clearToolDraft(TREATMENT_PLAN_DRAFT_KEY);
    setSelectedType(PLAN_TYPES[0]);
    setCloudWorkId(null);
    setCloudRevision(null);
    setCloudConflictMessage(null);
    setLastSavedAt(null);
    setInfo({
      subject: "",
      teacher: "",
      grade: "",
      school: "",
      department: "",
      year: "1446-1447",
      semester: "الأول",
      skill: "",
      objective: "",
      duration: "",
      tools: "",
    });
    setStudents([{ id: "1", name: "", weakness: "", activities: "", evaluation: "", notes: "" }]);
    toast.info("تم مسح مسودة الخطة");
  };

  const addStudent = () => {
    setStudents((prev) => [...prev, { id: `${Date.now()}`, name: "", weakness: "", activities: "", evaluation: "", notes: "" }]);
  };

  const removeStudent = (id: string) => {
    setStudents((prev) => prev.filter((s) => s.id !== id));
  };

  const updateStudent = (id: string, field: keyof PlanStudent, value: string) => {
    setStudents((prev) => prev.map((s) => (s.id === id ? { ...s, [field]: value } : s)));
  };

  const handleExportPDF = async () => {
    setIsExporting(true);
    await exportToPDF("plan-preview", `${selectedType.title}_${info.subject || "خطة"}.pdf`);
    setIsExporting(false);
  };

  const validStudents = students.filter((s) => s.name.trim());
  const completion = useMemo(() => {
    const planFields = [info.subject, info.teacher, info.grade, info.school, info.skill, info.objective];
    const studentFields = students.flatMap((student) => [student.name, student.weakness, student.activities, student.evaluation]);
    const total = planFields.length + studentFields.length;
    const completed = [...planFields, ...studentFields].filter((value) => value.trim() !== "").length;
    return {
      completed,
      total,
      percentage: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  }, [info, students]);

  if (showPreview) {
    return (
      <div className="min-h-screen pb-20 lg:pb-0 bg-gray-100 p-4 md:p-6" dir="rtl">
        <main className="max-w-4xl mx-auto">
          <div className="flex gap-3 mb-4 flex-wrap">
            <button type="button" onClick={() => setShowPreview(false)} className="flex items-center gap-2 bg-white text-gray-700 px-4 py-2 rounded-lg text-sm border border-gray-200 shadow-sm">
              <ArrowLeft className="w-4 h-4" />
              تعديل
            </button>
            <button type="button" onClick={handleExportPDF} disabled={isExporting} className="flex items-center gap-2 text-white px-5 py-2 rounded-lg text-sm font-bold shadow-lg disabled:opacity-50" style={{ backgroundColor: C.teal }}>
              <Download className="w-4 h-4" />
              {isExporting ? "جاري..." : "تحميل PDF"}
            </button>
            <button type="button" onClick={() => printElement("plan-preview")} className="flex items-center gap-2 bg-white text-gray-700 px-4 py-2 rounded-lg text-sm border border-gray-200 shadow-sm">
              <Printer className="w-4 h-4" />
              طباعة
            </button>
          </div>

          <div id="plan-preview" className="bg-white rounded-xl shadow-lg overflow-hidden" style={{ fontFamily: "'Cairo', 'Tajawal', sans-serif" }}>
            {/* شريط علوي بتدرج */}
            <div style={{ height: '5px', background: `linear-gradient(to left, ${C.tealDark}, ${C.teal}, ${C.green})` }} />

            {/* الترويسة الرسمية */}
            <OfficialHeader
              deptLines={[
                "المملكة العربية السعودية",
                "وزارة التعليم",
                info.department ? `الإدارة العامة للتعليم بـ ${info.department}` : "الإدارة العامة للتعليم بـ ................",
              ]}
              schoolName={info.school || undefined}
              logoUrl="https://d2xsxph8kpxj0f.cloudfront.net/310519663047121386/h34s4aPNVyHXdtjgZ7eNNf/moe-logo_b9fec681.png"
              variant="full"
              accentColor={C.teal}
              headerBg={`linear-gradient(135deg, ${C.tealDark} 0%, ${C.teal} 50%, ${C.green} 100%)`}
              headerText="#ffffff"
              borderColor={C.tealDark}
            />

            {/* مربع العنوان بإطار أخضر + شريط لون نوع الخطة */}
            <div style={{ padding: '16px 28px 8px', textAlign: 'center' }}>
              <div style={{
                border: `2px solid ${C.greenLight}`,
                borderRadius: '16px',
                padding: '10px 24px',
                display: 'inline-block',
                background: `${C.greenLight}08`,
                position: 'relative',
              }}>
                <div style={{
                  position: 'absolute',
                  top: '-1px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  width: '60px',
                  height: '4px',
                  borderRadius: '0 0 4px 4px',
                  backgroundColor: selectedType.color,
                }} />
                <h1 style={{ fontSize: '18px', fontWeight: 900, color: C.tealDark, fontFamily: "'Tajawal', sans-serif", margin: 0 }}>
                  {selectedType.title}
                </h1>
              </div>
              <div style={{ marginTop: '6px', fontSize: '12px', color: '#666' }}>
                {info.subject || "المادة"} - {info.grade || "الصف"}
              </div>
            </div>

            {/* بيانات الخطة في حقول fieldset */}
            <div style={{ padding: '0 28px 12px' }}>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: "المعلم/ة", value: info.teacher },
                  { label: "المادة", value: info.subject },
                  { label: "الصف", value: info.grade },
                  { label: "المدرسة", value: info.school },
                  { label: "العام الدراسي", value: info.year },
                  { label: "الفصل الدراسي", value: info.semester },
                  { label: "المدة", value: info.duration },
                  { label: "الأدوات", value: info.tools },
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

              {/* المهارة والهدف - عرض كامل */}
              <div className="grid grid-cols-1 gap-2 mt-2 sm:grid-cols-2">
                {[
                  { label: "المهارة المستهدفة", value: info.skill },
                  { label: "الهدف", value: info.objective },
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

            {/* جدول الطلاب */}
            <div style={{ padding: '0 28px' }}>
              <div style={{
                fontSize: '12px',
                fontWeight: 800,
                color: C.tealDark,
                marginBottom: '8px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}>
                <div style={{ width: '4px', height: '14px', borderRadius: '2px', backgroundColor: selectedType.color }} />
                بيانات الطلاب ({validStudents.length})
              </div>

              <div className="overflow-x-auto rounded-lg border border-transparent" role="region" aria-label="جدول بيانات الطلاب" tabIndex={0}>
              <table className="min-w-[720px]" style={{ width: '100%', fontSize: '11px', borderCollapse: 'collapse', borderRadius: '8px', overflow: 'hidden' }}>
                <thead>
                  <tr style={{ background: `linear-gradient(to left, ${C.tealDark}, ${C.teal})`, color: '#fff' }}>
                    <th style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, fontSize: '10px', width: '30px' }}>م</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, fontSize: '10px' }}>الطالب</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, fontSize: '10px' }}>نقاط الضعف / القوة</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, fontSize: '10px' }}>الأنشطة والإجراءات</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, fontSize: '10px' }}>التقييم</th>
                    <th style={{ padding: '8px 6px', textAlign: 'right', fontWeight: 700, fontSize: '10px' }}>ملاحظات</th>
                  </tr>
                </thead>
                <tbody>
                  {(validStudents.length > 0 ? validStudents : students).map((student, index) => (
                    <tr key={student.id} style={{ backgroundColor: index % 2 === 0 ? '#fff' : '#f8fffe' }}>
                      <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, textAlign: 'center', fontWeight: 700, color: selectedType.color }}>{index + 1}</td>
                      <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, fontWeight: 600 }}>{student.name || "---"}</td>
                      <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, fontSize: '10px' }}>{student.weakness || "---"}</td>
                      <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, fontSize: '10px' }}>{student.activities || "---"}</td>
                      <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, fontSize: '10px' }}>{student.evaluation || "---"}</td>
                      <td style={{ padding: '6px', border: `1px solid ${C.teal}15`, fontSize: '10px' }}>{student.notes || "---"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>

              {/* التوقيعات */}
              <div className="grid grid-cols-1 gap-6 pt-5 mt-4 border-t sm:grid-cols-2" style={{
                paddingTop: '20px',
                marginTop: '16px',
                borderTop: `1px solid ${C.teal}15`,
              }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: '#333', marginBottom: '4px' }}>
                    التنفيذ: أ/ {info.teacher || '...............'}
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

            {/* الفوتر المنحني */}
            <div style={{ marginTop: '16px' }}>
              <svg viewBox="0 0 800 40" preserveAspectRatio="none" style={{ width: '100%', height: '20px', display: 'block' }}>
                <defs>
                  <linearGradient id="planFooterGrad" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor={C.green} />
                    <stop offset="50%" stopColor={C.teal} />
                    <stop offset="100%" stopColor={C.tealDark} />
                  </linearGradient>
                </defs>
                <path d="M0,40 L0,28 C150,6 400,0 800,14 L800,40 Z" fill="url(#planFooterGrad)" />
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
                <span style={{ opacity: 0.85 }}>{info.school || ''}</span>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-20 lg:pb-0 bg-[#F8FAFC] p-4 md:p-6" dir="rtl">
      <main className="max-w-5xl mx-auto">
        <button type="button" onClick={() => navigate("/")} className="flex items-center gap-2 text-gray-500 hover:text-gray-700 mb-6">
          <ArrowLeft className="w-4 h-4" />
          <span className="text-sm">العودة للرئيسية</span>
        </button>

        <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-black text-gray-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>الخطط العلاجية والإثرائية</h1>
            <p className="text-sm text-gray-500">اختر النوع → أدخل البيانات → معاينة وتصدير</p>
          </div>
          <button type="button" onClick={() => setShowPreview(true)} className="flex items-center gap-2 text-white px-5 py-2.5 rounded-lg text-sm font-bold shadow-lg" style={{ backgroundColor: C.teal }}>
            <Eye className="w-4 h-4" />
            معاينة وتصدير
          </button>
        </div>

        <div className="mb-5">
          <ToolPersistenceBanner
            lastSavedAt={lastSavedAt}
            cloudWorkId={cloudWorkId}
            isSavingCloud={isSavingCloud}
            onSaveLocal={() => void handleSaveLocal()}
            onSaveCloud={() => void handleSaveCloud()}
            onResetDraft={handleResetDraft}
            cloudLabel="حفظ الملخص في أعمالي"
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

        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
          <span>
            تنبيه العزل: هذا المسار مخصص للخطط العلاجية والإثرائية التشخيصية (DIAG-PLAN)؛ ويُحفظ البرنامج التربوي الفردي للتربية الخاصة (SPED-IEP) وخطط التطوير الفردية للموظفين (DEV-IND) في مسارات وسجلات منفصلة تمامًا.
          </span>
          <button
            type="button"
            onClick={() => navigate("/modules/specialist?tab=sped-iep")}
            className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-bold text-amber-950 hover:bg-amber-100"
          >
            فتح وحدة التربية الخاصة (SPED-IEP)
          </button>
        </div>

        <section className="mb-6 rounded-xl border border-teal-200 bg-white p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-black text-teal-900">توليد مسارات العلاج (&lt;50%) والإثراء (100%) عبر النواة</h2>
              <p className="text-xs text-slate-600">تبقى الخطة مفتوحة حتى توثيق الجلسات والقياس البعدي (postMeasureRecorded).</p>
            </div>
            <button
              type="button"
              onClick={() => void handleGenerateServerDiagPlan()}
              disabled={createDiagPlanMutation.isPending}
              className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
            >
              إنشاء خطة DIAG-PLAN خادمية
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold text-slate-700">
              الدرجة العظمى
              <input
                type="number"
                min={1}
                value={diagPlanScaleMax}
                onChange={e => setDiagPlanScaleMax(Number(e.target.value) || 20)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              />
            </label>
            <label className="text-xs font-bold text-slate-700 sm:col-span-2">
              درجات الطلاب (مثال: S1:6, S2:8, S3:20)
              <input
                value={diagPlanScoresInput}
                onChange={e => setDiagPlanScoresInput(e.target.value)}
                dir="ltr"
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              />
            </label>
          </div>
          {diagPlanResult && (
            <div className="rounded-lg bg-slate-50 p-3 text-xs">
              <p className="font-bold text-slate-800">
                الحالة: {diagPlanResult.status} · علاجي: {diagPlanResult.remedialStudents.join("، ") || "لا يوجد"} · إثرائي: {diagPlanResult.enrichmentActivities.length}
              </p>
            </div>
          )}
        </section>

        <section className="mb-6 rounded-xl border border-teal-100 bg-gradient-to-l from-teal-50 to-white p-4 shadow-sm" aria-label="مؤشر جاهزية الخطة">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-slate-800">جاهزية الخطة</h2>
              <p className="mt-1 text-xs text-slate-500">أكملت {completion.completed} من {completion.total} من بيانات الخطة والطلاب الأساسية.</p>
            </div>
            <span className="rounded-full bg-white px-3 py-1 text-sm font-black text-teal-700 shadow-sm">{completion.percentage}%</span>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-teal-100" role="progressbar" aria-valuenow={completion.percentage} aria-valuemin={0} aria-valuemax={100} aria-label="نسبة جاهزية الخطة">
            <div className="h-full rounded-full bg-teal-600 transition-[width]" style={{ width: `${completion.percentage}%` }} />
          </div>
          <p className="mt-2 text-[11px] font-medium text-teal-700">{completion.percentage === 100 ? "الخطة جاهزة للمعاينة والتصدير." : "أكمل الحقول الأساسية وبيانات الطالب لرفع مستوى الجاهزية."}</p>
        </section>

        {/* نوع الخطة */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
          {PLAN_TYPES.map((type) => (
            <button
              key={type.id}
              onClick={() => setSelectedType(type)}
              className={`p-3 rounded-xl text-center transition-all border-2 ${
                selectedType.id === type.id ? "shadow-md" : "border-gray-200 hover:border-gray-300"
              }`}
              style={selectedType.id === type.id ? { borderColor: type.color, backgroundColor: type.color + "10" } : {}}
            >
              <div className="text-xl mb-1">{type.icon}</div>
              <div className="text-xs font-bold" style={{ color: selectedType.id === type.id ? type.color : "#6B7280" }}>{type.title}</div>
            </button>
          ))}
        </div>

        {/* البيانات */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 mb-6 shadow-sm">
          <h2 className="font-bold text-gray-800 mb-4 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
            <div className="w-1.5 h-5 rounded-full" style={{ backgroundColor: C.teal }} />
            بيانات الخطة
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { key: "subject", label: "المادة", placeholder: "رياضيات" },
              { key: "teacher", label: "المعلم", placeholder: "اسم المعلم" },
              { key: "grade", label: "الصف", placeholder: "الأول المتوسط" },
              { key: "school", label: "المدرسة", placeholder: "اسم المدرسة" },
              { key: "department", label: "إدارة التعليم", placeholder: "إدارة تعليم الرياض" },
              { key: "year", label: "العام", placeholder: "1446-1447" },
              { key: "semester", label: "الفصل", placeholder: "الأول" },
              { key: "skill", label: "المهارة المستهدفة", placeholder: "جمع الكسور..." },
              { key: "objective", label: "الهدف", placeholder: "أن يتمكن الطالب من..." },
              { key: "duration", label: "المدة", placeholder: "أسبوعين" },
              { key: "tools", label: "الأدوات والوسائل", placeholder: "أوراق عمل، سبورة..." },
            ].map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-gray-600 mb-1">{field.label}</label>
                <input
                  type="text"
                  value={(info as any)[field.key]}
                  onChange={(e) => setInfo((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  placeholder={field.placeholder}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:border-teal-400"
                />
              </div>
            ))}
          </div>
        </div>

        {/* الطلاب */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-bold text-gray-800 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              <div className="w-1.5 h-5 rounded-full" style={{ backgroundColor: selectedType.color }} />
              بيانات الطلاب ({students.length})
            </h2>
            <button type="button" onClick={addStudent} className="flex items-center gap-1 text-sm font-medium" style={{ color: selectedType.color }}>
              <Plus className="w-4 h-4" />
              إضافة طالب
            </button>
          </div>

          <div className="space-y-3">
            {students.map((student, index) => (
              <div key={student.id} className="bg-gray-50 rounded-lg p-4 border border-gray-100">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-bold flex items-center gap-2" style={{ color: selectedType.color }}>
                    <div className="w-6 h-6 rounded-full flex items-center justify-center text-white text-xs font-bold" style={{ backgroundColor: selectedType.color }}>
                      {index + 1}
                    </div>
                    الطالب {index + 1}
                  </span>
                  {students.length > 1 && (
                    <button type="button" aria-label="حذف الطالب" onClick={() => removeStudent(student.id)} className="text-red-400 hover:text-red-600">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    { key: "name", label: "الاسم", placeholder: "اسم الطالب" },
                    { key: "weakness", label: "نقاط الضعف / القوة", placeholder: "لا يستطيع جمع الكسور..." },
                    { key: "activities", label: "الأنشطة والإجراءات", placeholder: "تدريبات إضافية..." },
                    { key: "evaluation", label: "التقييم", placeholder: "اختبار قصير / ملاحظة..." },
                    { key: "notes", label: "ملاحظات", placeholder: "ملاحظات إضافية..." },
                  ].map((field) => (
                    <div key={field.key}>
                      <label className="block text-[10px] font-medium text-gray-500 mb-1">{field.label}</label>
                      <input
                        type="text"
                        value={(student as any)[field.key]}
                        onChange={(e) => updateStudent(student.id, field.key as keyof PlanStudent, e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-1 focus:border-teal-400"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}

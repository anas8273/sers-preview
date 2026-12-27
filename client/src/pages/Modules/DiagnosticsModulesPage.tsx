import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowRight,
  Award,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  GraduationCap,
  HeartPulse,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import AppSidebar from "@/components/AppSidebar";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { trpc } from "@/lib/trpc";

type TabId =
  | "diag-pair"
  | "diag-plan"
  | "nafs-plan"
  | "exam-grade"
  | "cert-batch"
  | "dev-sup"
  | "followup-sheet";

function readInitialTab(): TabId {
  if (typeof window === "undefined") return "diag-pair";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (
    tab === "diag-pair" ||
    tab === "diag-plan" ||
    tab === "nafs-plan" ||
    tab === "exam-grade" ||
    tab === "cert-batch" ||
    tab === "dev-sup" ||
    tab === "followup-sheet"
  ) {
    return tab;
  }
  return "diag-pair";
}

function downloadBase64File(base64: string, filename: string, mimeType: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const ROLE_LABELS_AR: Record<string, string> = {
  owner: "مدير المدرسة",
  admin: "وكيل / إداري",
  reviewer: "مراجع",
  member: "معلم / عضو",
};

export default function DiagnosticsModulesPage() {
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<TabId>(readInitialTab);
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);

  // DIAG-PAIR state
  const [diagScaleMax, setDiagScaleMax] = useState(20);
  const [diagCsv, setDiagCsv] = useState(
    "studentCode,preScore,postScore,note\nS1,٠,4,\nS2,6,10,\nS3,,8,\nS4,5,غائب,",
  );
  const [diagResult, setDiagResult] = useState<any>(null);
  const [diagMessage, setDiagMessage] = useState<string | null>(null);

  // DIAG-PLAN state
  const [planScaleMax, setPlanScaleMax] = useState(20);
  const [planScoresText, setPlanScoresText] = useState("S1:6\nS2:8\nS3:20");
  const [planResult, setPlanResult] = useState<any>(null);
  const [planMessage, setPlanMessage] = useState<string | null>(null);

  // NAFS-PLAN state
  const [nafsGrade, setNafsGrade] = useState("السادس الابتدائي");
  const [nafsSubject, setNafsSubject] = useState("العلوم");
  const [nafsSeries, setNafsSeries] = useState<"official" | "simulation">("official");
  const [nafsPercent, setNafsPercent] = useState(42);
  const [nafsMessage, setNafsMessage] = useState<string | null>(null);

  // EXAM-SPEC & GRADE-ANALYZE state
  const [examSubject, setExamSubject] = useState("لغتي");
  const [examGrade, setExamGrade] = useState("السادس الابتدائي");
  const [examMaxScore, setExamMaxScore] = useState(20);
  const [examAnswerKey, setExamAnswerKey] = useState("1:أ, 2:ب");
  const [createdExam, setCreatedExam] = useState<any>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [gradeCsv, setGradeCsv] = useState("S1,٠\nS2,١٦\nS3,\nS4,غائب");
  const [gradeSummary, setGradeSummary] = useState<any>(null);
  const [examMessage, setExamMessage] = useState<string | null>(null);

  // CERT-BATCH state
  const [certCsv, setCertCsv] = useState(
    "name,title,date\nأ. سارة العتيبي,شهادة شكر وتقدير,2026-12-01\nأ. نورة الشهري,شهادة تميز,2026-12-01",
  );
  const [preflightResult, setPreflightResult] = useState<any>(null);
  const [issuedCerts, setIssuedCerts] = useState<any[]>([]);
  const [certMessage, setCertMessage] = useState<string | null>(null);

  // DEV-IND & SUP-VISIT state
  const [devUserId, setDevUserId] = useState<number>(0);
  const [devManualMode, setDevManualMode] = useState(false);
  const [devStandardKey, setDevStandardKey] = useState("SA-TEACHER-PERF-04");
  const [devTitle, setDevTitle] = useState("خطة تطوير استراتيجيات التقويم");
  const [devMessage, setDevMessage] = useState<string | null>(null);

  const [supTeacherId, setSupTeacherId] = useState<number>(0);
  const [supManualMode, setSupManualMode] = useState(false);
  const [supClassRoom, setSupClassRoom] = useState("6/أ");
  const [supScore, setSupScore] = useState(18);
  const [supMax, setSupMax] = useState(20);
  const [supRec, setSupRec] = useState("تنويع أسئلة التقويم البنائي");
  const [supMessage, setSupMessage] = useState<string | null>(null);

  // P1-6: Printable Saudi MoE Classroom Follow-Up Sheet Generator (ADJ-02 compliant)
  const [fuSubject, setFuSubject] = useState("الرياضيات");
  const [fuClassRoom, setFuClassRoom] = useState("السادس / أ");
  const [fuWeekLabel, setFuWeekLabel] = useState("الأسبوع الرابع — الفصل الأول");
  const [fuTeacherName, setFuTeacherName] = useState("معلم المادة");
  const [fuStudentsRaw, setFuStudentsRaw] = useState("STU-01\nSTU-02\nSTU-03\nSTU-04\nSTU-05\nSTU-06");
  const fuStudentList = useMemo(
    () => fuStudentsRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean),
    [fuStudentsRaw],
  );

  const handlePrintFollowUpSheet = () => {
    if (typeof window === "undefined") return;
    const win = window.open("", "_blank");
    if (!win) return;
    win.opener = null;
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rowsHtml = fuStudentList
      .map(
        (st, idx) =>
          `<tr><td>${idx + 1}</td><td>${esc(st)}</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`,
      )
      .join("");
    win.document.open();
    win.document.write(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8" /><title>سجل المتابعة اليومي — ${esc(fuSubject)}</title>
<style>
@page { size: A4 landscape; margin: 12mm; }
body { font-family: 'Tajawal', Tahoma, Arial, sans-serif; direction: rtl; color: #0f172a; margin: 0; padding: 14px; }
h1 { margin: 0 0 6px; font-size: 18px; color: #0f766e; }
.meta { font-size: 12px; color: #334155; margin-bottom: 12px; display: flex; gap: 18px; flex-wrap: wrap; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th, td { border: 1px solid #94a3b8; padding: 7px 8px; text-align: center; }
th { background: #f0fdfa; color: #115e59; font-weight: 700; }
td:nth-child(2) { text-align: right; font-weight: 600; min-width: 140px; }
.footer { margin-top: 16px; display: flex; justify-content: space-between; font-size: 11px; color: #475569; }
</style></head><body>
<h1>سجل المتابعة اليومي للمعلم (وزارة التعليم)</h1>
<div class="meta">
  <span>المادة: <strong>${esc(fuSubject)}</strong></span>
  <span>الصف / الفصل: <strong>${esc(fuClassRoom)}</strong></span>
  <span>الأسبوع: <strong>${esc(fuWeekLabel)}</strong></span>
  <span>المعلم: <strong>${esc(fuTeacherName)}</strong></span>
</div>
<table>
  <thead>
    <tr>
      <th>م</th>
      <th>الرمز الطلابي / الاسم</th>
      <th>الحضور والانضباط</th>
      <th>المشاركة الصفية</th>
      <th>الواجبات المنزلية</th>
      <th>المهام الأدائية</th>
      <th>المجموع</th>
      <th>ملاحظات المعلم</th>
    </tr>
  </thead>
  <tbody>${rowsHtml}</tbody>
</table>
<div class="footer"><span>توقيع المعلم: ________________</span><span>اعتماد وكيل الشؤون التعليمية: ________________</span></div>
<script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 180); });</script>
</body></html>`);
    win.document.close();
  };

  const handleExportFollowUpCsv = () => {
    const header = "م,الرمز الطلابي,الحضور,المشاركة,الواجبات,المهام الأدائية,المجموع,ملاحظات";
    const lines = fuStudentList.map((st, idx) => `${idx + 1},"${st.replace(/"/g, '""')}",,,,,,`);
    const csv = "\uFEFF" + [header, ...lines].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `followup-sheet-${fuSubject.slice(0, 20)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const [conflictState, setConflictState] = useState<{
    message: string;
    reload: () => Promise<void>;
  } | null>(null);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const orgs = orgsQuery.data ?? [];
  // X005 / A14: Require explicit school selection when user belongs to multiple schools (never blindly auto-select orgs[0])
  const needsSchoolSelection = orgs.length > 1 && selectedOrgId === undefined;
  const activeOrgId = selectedOrgId ?? (orgs.length === 1 ? orgs[0]?.id : undefined);

  const orgMembersQuery = trpc.account.members.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );
  const reviewersQuery = trpc.reviewSupport.reviewers.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );
  const orgMembers = useMemo(() => {
    const map = new Map<number, { userId: number; name: string; role: string }>();
    for (const m of orgMembersQuery.data ?? []) {
      if (m.status === "active") {
        map.set(m.userId, { userId: m.userId, name: m.name || `عضو #${m.userId}`, role: m.role });
      }
    }
    for (const r of reviewersQuery.data ?? []) {
      if (!map.has(r.userId)) {
        map.set(r.userId, { userId: r.userId, name: r.name || `عضو #${r.userId}`, role: r.role });
      }
    }
    return Array.from(map.values());
  }, [orgMembersQuery.data, reviewersQuery.data]);

  const nafsQuery = trpc.domain.schoolModules.nafsPlan.get.useQuery(
    { organizationId: activeOrgId ?? 0, grade: nafsGrade, subject: nafsSubject },
    { enabled: Boolean(activeOrgId), retry: false },
  );
  const devListQuery = trpc.domain.schoolModules.devInd.list.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );
  const supListQuery = trpc.domain.schoolModules.supVisit.listForSchool.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );

  const analyzeDiagMut = trpc.domain.schoolModules.diagPair.analyze.useMutation();
  const recordDiagMut = trpc.domain.schoolModules.diagPair.record.useMutation();
  const createDiagPlanMut = trpc.domain.schoolModules.diagPlan.create.useMutation();
  const recordNafsMut = trpc.domain.schoolModules.nafsPlan.record.useMutation();
  const createExamSpecMut = trpc.domain.schoolModules.examSpec.create.useMutation();
  const utils = trpc.useUtils();
  const importGradesMut = trpc.domain.schoolModules.gradeAnalysis.importScores.useMutation();
  const exportXlsxMut = trpc.domain.export.xlsx.useMutation();
  const preflightCertMut = trpc.domain.schoolModules.certBatch.preflight.useMutation();
  const generateCertMut = trpc.domain.schoolModules.certBatch.generate.useMutation();
  const revokeOutputMut = trpc.domain.output.revoke.useMutation();
  const createDevIndMut = trpc.domain.schoolModules.devInd.create.useMutation();
  const approveDevIndMut = trpc.domain.schoolModules.devInd.approve.useMutation();
  const createSupVisitMut = trpc.domain.schoolModules.supVisit.create.useMutation();

  const tabItems = useMemo(
    () => [
      { id: "diag-pair" as const, label: "القياس القبلي والبعدي", icon: TrendingUp },
      { id: "diag-plan" as const, label: "العلاج والإثراء", icon: HeartPulse },
      { id: "nafs-plan" as const, label: "تحليل نافس", icon: BarChart3 },
      { id: "exam-grade" as const, label: "المواصفات والدرجات", icon: ClipboardCheck },
      { id: "cert-batch" as const, label: "الشهادات الجماعية", icon: Award },
      { id: "dev-sup" as const, label: "التطوير والزيارات", icon: GraduationCap },
      { id: "followup-sheet" as const, label: "سجل المتابعة اليومي", icon: FileSpreadsheet },
    ],
    [],
  );

  const handleModuleMutationError = (
    err: unknown,
    setMsg: (m: string) => void,
    fallback: string,
    reload: () => Promise<void>,
  ) => {
    if (isTrpcConflictError(err)) {
      const msg = extractConflictMessage(err);
      setConflictState({ message: msg, reload });
      setMsg(msg);
      return;
    }
    setMsg((err as { message?: string } | null)?.message || fallback);
  };

  const handleAnalyzeDiag = async (persist: boolean) => {
    setDiagMessage(null);
    setConflictState(null);
    try {
      const res = persist
        ? await recordDiagMut.mutateAsync({
            organizationId: activeOrgId,
            scaleMax: diagScaleMax,
            csvContent: diagCsv,
            title: "تحليل قياس قبلي وبعدي",
          })
        : await analyzeDiagMut.mutateAsync({
            organizationId: activeOrgId,
            scaleMax: diagScaleMax,
            csvContent: diagCsv,
          });
      setDiagResult(res);
      setDiagMessage(
        persist
          ? `تم حفظ القياس المقترن (#${(res as any).id}) — المقترنون: ${res.pairedCount}`
          : `تم التحليل: المقترنون ${res.pairedCount} · المستبعدون ${res.excluded?.length ?? 0}`,
      );
    } catch (e: any) {
      handleModuleMutationError(e, setDiagMessage, "تعذر تحليل القياس المقترن", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleCreateDiagPlan = async () => {
    if (!activeOrgId) return;
    setPlanMessage(null);
    setConflictState(null);
    try {
      const students = planScoresText
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => {
          const [studentCode, rawScore] = line.split(/[:,،]/);
          return {
            studentCode: (studentCode || "S1").trim(),
            score: Number((rawScore || "0").trim()),
          };
        });
      const res = await createDiagPlanMut.mutateAsync({
        organizationId: activeOrgId,
        scaleMax: planScaleMax,
        students,
        plannedSessions: 2,
      });
      setPlanResult(res);
      setPlanMessage(
        `تم إنشاء الخطة (#${res.id}) — علاجي: ${res.remedialStudents.length} · إثرائي: ${res.enrichmentActivities.length}`,
      );
    } catch (e: any) {
      handleModuleMutationError(e, setPlanMessage, "تعذر إنشاء خطة العلاج والإثراء", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleRecordNafs = async () => {
    if (!activeOrgId) return;
    setNafsMessage(null);
    setConflictState(null);
    try {
      const res = await recordNafsMut.mutateAsync({
        organizationId: activeOrgId,
        series: nafsSeries,
        scorePercent: nafsPercent,
        grade: nafsGrade,
        subject: nafsSubject,
      });
      setNafsMessage(
        `تم تسجيل سلسلة (${nafsSeries === "official" ? "رسمي" : "محاكاة"}) — الحالة: ${res.statusLabel}`,
      );
      await nafsQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setNafsMessage, "تعذر حفظ بيانات نافس", async () => {
        await nafsQuery.refetch();
      });
    }
  };

  const handleCreateExamSpec = async () => {
    if (!activeOrgId) return;
    setExamMessage(null);
    setConflictState(null);
    setRevealedKey(null);
    try {
      const res = await createExamSpecMut.mutateAsync({
        organizationId: activeOrgId,
        subject: examSubject,
        grade: examGrade,
        maxScore: examMaxScore,
        totalWeightPercent: 100,
        skills: [
          { name: "الفهم القرائي", weightPercent: 50, questionCount: 2, maxPoints: examMaxScore / 2 },
          { name: "التحليل والاستنتاج", weightPercent: 50, questionCount: 2, maxPoints: examMaxScore / 2 },
        ],
        questions: [
          { text: "سؤال الفهم", points: examMaxScore / 2 },
          { text: "سؤال التحليل", points: examMaxScore / 2 },
        ],
        answerKey: examAnswerKey,
      });
      setCreatedExam(res);
      setExamMessage(`تم بناء جدول المواصفات (#${res.id}) وورقة الاختبار مع عزل مفتاح التصحيح`);
    } catch (e: any) {
      handleModuleMutationError(e, setExamMessage, "تعذر إنشاء جدول المواصفات", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleRevealAnswerKey = async () => {
    if (!createdExam?.id) return;
    try {
      const res = await utils.domain.schoolModules.examSpec.getAnswerKey.fetch({
        id: createdExam.id,
      });
      setRevealedKey(
        typeof res.answerKey === "string" ? res.answerKey : JSON.stringify(res.answerKey),
      );
    } catch (e: any) {
      setExamMessage(e?.message || "غير مخول لعرض مفتاح التصحيح");
    }
  };

  const handleImportAndExportGrades = async () => {
    setExamMessage(null);
    setConflictState(null);
    try {
      const imported = await importGradesMut.mutateAsync({
        organizationId: activeOrgId,
        examId: createdExam?.id,
        scaleMax: examMaxScore,
        csvContent: gradeCsv,
      });
      setGradeSummary(imported);
      const xlsx = await exportXlsxMut.mutateAsync({
        source: "grade-analysis",
        organizationId: activeOrgId,
        examId: createdExam?.id,
        rows: imported.rows,
      });
      downloadBase64File(xlsx.base64, xlsx.filename, xlsx.mimeType);
      setExamMessage(
        `تم تحليل ${imported.presentCount} درجة (مستبعد: ${imported.excludedCount}) وتصدير ملف Excel بنجاح`,
      );
    } catch (e: any) {
      handleModuleMutationError(e, setExamMessage, "تعذر استيراد أو تصدير الدرجات", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handlePreflightCerts = async () => {
    if (!activeOrgId) return;
    setCertMessage(null);
    setConflictState(null);
    try {
      const res = await preflightCertMut.mutateAsync({
        organizationId: activeOrgId,
        csvContent: certCsv,
      });
      setPreflightResult(res);
      setCertMessage(
        res.canIssue
          ? `فحص ما قبل الإصدار ناجح: ${res.cleanCount} شهادة جاهزة للإصدار`
          : `فحص ما قبل الإصدار أوقف الإصدار (${res.errors.length} ملاحظات)`,
      );
    } catch (e: any) {
      handleModuleMutationError(e, setCertMessage, "تعذر فحص كشف الشهادات", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleGenerateCerts = async () => {
    if (!activeOrgId) return;
    setCertMessage(null);
    setConflictState(null);
    try {
      const res = await generateCertMut.mutateAsync({
        organizationId: activeOrgId,
        title: "دفعة شهادات المدرسة",
        csvContent: certCsv,
      });
      setIssuedCerts(res.certificates);
      setCertMessage(`تم إصدار ${res.certificates.length} شهادة بملفات DOCX ورموز QR مستقلة`);
    } catch (e: any) {
      handleModuleMutationError(e, setCertMessage, "تعذر إصدار دفعة الشهادات", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleRevokeCert = async (outputId: number) => {
    setConflictState(null);
    try {
      await revokeOutputMut.mutateAsync({ id: outputId });
      setIssuedCerts(prev =>
        prev.map(c => (c.outputId === outputId ? { ...c, revoked: true } : c)),
      );
      setCertMessage(`تم إبطال رمز التحقق للشهادة (#${outputId}) فقط مع بقاء الشهادات الأخرى نشطة`);
    } catch (e: any) {
      handleModuleMutationError(e, setCertMessage, "تعذر إبطال الشهادة", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleCreateDevInd = async () => {
    if (!activeOrgId || !devUserId) return;
    setDevMessage(null);
    setConflictState(null);
    try {
      const res = await createDevIndMut.mutateAsync({
        organizationId: activeOrgId,
        userId: devUserId,
        standardKey: devStandardKey,
        title: devTitle,
      });
      setDevMessage(`تم اقتراح خطة التطوير الفردية (#${res.id}) — الحالة: ${res.status}`);
      await devListQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setDevMessage, "تعذر إنشاء خطة التطوير", async () => {
        await devListQuery.refetch();
      });
    }
  };

  const handleApproveDevInd = async (id: number) => {
    setDevMessage(null);
    setConflictState(null);
    try {
      const res = await approveDevIndMut.mutateAsync({ id });
      setDevMessage(`تم تحديث الموافقة (#${res.id}) — الحالة: ${res.status}`);
      await devListQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setDevMessage, "تعذر اعتماد خطة التطوير", async () => {
        await devListQuery.refetch();
      });
    }
  };

  const handleCreateSupVisit = async () => {
    if (!activeOrgId || !supTeacherId) return;
    setSupMessage(null);
    setConflictState(null);
    try {
      const res = await createSupVisitMut.mutateAsync({
        organizationId: activeOrgId,
        teacherUserId: supTeacherId,
        classRoom: supClassRoom,
        toolScore: supScore,
        toolMax: supMax,
        recommendation: supRec,
      });
      setSupMessage(
        `تم توثيق الزيارة الإشرافية (#${res.id}) بدرجة ${res.visitScore} (منفصلة تمامًا عن التقييم الرسمي)`,
      );
      await supListQuery.refetch();
    } catch (e: any) {
      handleModuleMutationError(e, setSupMessage, "تعذر تسجيل الزيارة الإشرافية", async () => {
        await supListQuery.refetch();
      });
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900" dir="rtl">
      <AppSidebar />
      <main className="lg:mr-72">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="mr-12 min-w-0 lg:mr-0">
              <button
                type="button"
                onClick={() => navigate("/")}
                className="mb-2 inline-flex min-h-10 items-center gap-1.5 text-xs font-bold text-teal-700 hover:underline"
              >
                <ArrowRight className="h-4 w-4" /> العودة للرئيسية
              </button>
              <h1
                className="text-xl font-black sm:text-2xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                وحدات التشخيص والاختبارات والشهادات والتطوير المهني
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                القياس المقترن (DIAG-PAIR) · العلاج والإثراء · نافس · جدول المواصفات · الشهادات الجماعية · التطوير الفردي والزيارات الإشرافية
              </p>
            </div>
            {orgs.length > 0 && (
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                <span>المدرسة:</span>
                <select
                  value={activeOrgId ?? ""}
                  onChange={e => setSelectedOrgId(Number(e.target.value) || undefined)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                >
                  {orgs.length > 1 && <option value="">اختر المدرسة أولًا...</option>}
                  {orgs.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {needsSchoolSelection && (
            <section
              role="status"
              aria-label="يلزم اختيار المدرسة"
              className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
            >
              <p className="font-bold">لديك عضوية نشطة في أكثر من مدرسة — يرجى اختيار المدرسة صراحةً أولًا</p>
              <p className="mt-1">لا يتم اختيار أول مدرسة تلقائيًا لمنع تداخل السجلات بين المدارس.</p>
            </section>
          )}

          <nav role="tablist" className="mb-6 flex flex-wrap gap-2" aria-label="أقسام التشخيص والاختبارات">
            {tabItems.map(tab => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setConflictState(null);
                    setActiveTab(tab.id);
                  }}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                    selected
                      ? "border-teal-700 bg-teal-700 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:border-teal-300"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {orgsQuery.error && (
            <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
              <span>تعذر تحميل بيانات المدارس.</span>
              <button
                type="button"
                onClick={() => void orgsQuery.refetch()}
                className="min-h-10 rounded-lg border border-red-300 bg-white px-3 py-1.5 font-bold text-red-800 hover:bg-red-100"
              >
                إعادة المحاولة
              </button>
            </div>
          )}

          {!orgsQuery.isLoading && !orgsQuery.error && orgs.length === 0 && (
            <section
              role="status"
              aria-label="لا توجد مدرسة مرتبطة"
              className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
            >
              <p className="font-bold">لا توجد مدرسة مرتبطة بحسابك حاليًا</p>
              <p className="mt-1">
                تتطلب هذه الوحدات مساحة عمل مدرسية نشطة. أنشئ مدرسة أو انضم إلى مدرسة لتفعيل الحفظ والمزامنة المدرسية.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href="/account"
                  className="inline-flex min-h-10 items-center rounded-xl bg-teal-700 px-3.5 py-2 font-bold text-white hover:bg-teal-800"
                >
                  إنشاء أو الانضمام إلى مدرسة من الحساب
                </Link>
                <Link
                  href="/work"
                  className="inline-flex min-h-10 items-center rounded-xl border border-amber-300 bg-white px-3.5 py-2 font-bold text-amber-950 hover:bg-amber-100"
                >
                  الانتقال إلى أعمالي الشخصية
                </Link>
              </div>
            </section>
          )}

          {conflictState && (
            <ConflictRecoveryAlert
              className="mb-5"
              message={conflictState.message}
              reloadLabel="تحديث من الخادم"
              isReloading={isReloadingConflict}
              onReload={async () => {
                setIsReloadingConflict(true);
                try {
                  await conflictState.reload();
                  setConflictState(null);
                } finally {
                  setIsReloadingConflict(false);
                }
              }}
              onDismiss={() => setConflictState(null)}
            />
          )}

          {activeTab === "diag-pair" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold">القياس القبلي والبعدي المقترن (DIAG-PAIR)</h2>
              <p className="text-xs text-slate-600">
                يُحتسب الصفر (0 أو ٠) كدرجة صالحة، بينما يُستبعد الغائب والفراغ من متوسط المقترنين مع الإفصاح الكامل في الملحق.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-xs font-bold text-slate-700">
                  الدرجة العظمى
                  <input
                    type="number"
                    min={1}
                    value={diagScaleMax}
                    onChange={e => setDiagScaleMax(Number(e.target.value) || 20)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">بيانات الدرجات (ملف CSV أو لصق مباشر)</span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-dashed border-teal-500 bg-teal-50/50 px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>استيراد ملف CSV من الجهاز</span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => setDiagCsv(String(reader.result ?? ""));
                      reader.readAsText(file, "utf-8");
                    }}
                  />
                </label>
              </div>
              <label className="block text-xs font-bold text-slate-700">
                <textarea
                  rows={5}
                  value={diagCsv}
                  onChange={e => setDiagCsv(e.target.value)}
                  dir="ltr"
                  className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-mono text-xs"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleAnalyzeDiag(false)}
                  className="min-h-10 rounded-xl border border-teal-700 px-4 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50"
                >
                  معاينة التحليل المقترن
                </button>
                <button
                  type="button"
                  onClick={() => void handleAnalyzeDiag(true)}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  حفظ سجل القياس المقترن
                </button>
              </div>
              {diagResult && (
                <div className="rounded-xl bg-slate-50 p-4 text-xs space-y-3">
                  <div className="flex flex-wrap gap-3 font-bold">
                    <span>المقترنون: {diagResult.pairedCount}</span>
                    <span>متوسط القبلي: {diagResult.preMean}</span>
                    <span>متوسط البعدي: {diagResult.postMean}</span>
                    <span>الفرق: {diagResult.delta >= 0 ? `+${diagResult.delta}` : diagResult.delta}</span>
                  </div>
                  <div className="h-48 w-full rounded-xl bg-white p-2 border border-slate-200" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={[{ name: "متوسط القياس", pre: Number(diagResult.preMean ?? 0), post: Number(diagResult.postMean ?? 0) }]}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" />
                        <YAxis domain={[0, diagScaleMax]} />
                        <Tooltip />
                        <Bar dataKey="pre" name="القبلي" fill="#94a3b8" radius={[6, 6, 0, 0]} />
                        <Bar dataKey="post" name="البعدي" fill="#0f766e" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  {(diagResult.excluded ?? []).length > 0 && (
                    <ul className="list-disc pr-5 text-slate-600">
                      {diagResult.excluded.map((ex: any, i: number) => (
                        <li key={i}>
                          {ex.studentCode}: {ex.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {diagMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {diagMessage}
                </p>
              )}
            </section>
          )}

          {activeTab === "diag-plan" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold">الخطط العلاجية والإثرائية (DIAG-PLAN)</h2>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                تنبيه العزل: هذا المسار خاص بخطط الفاقد والإثراء (DIAG-PLAN) ومفصول تمامًا عن البرنامج التربوي الفردي للتربية الخاصة (SPED-IEP).
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-slate-700">
                  الدرجة العظمى
                  <input
                    type="number"
                    min={1}
                    value={planScaleMax}
                    onChange={e => setPlanScaleMax(Number(e.target.value) || 20)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الدرجات (studentCode:score)
                  <textarea
                    rows={4}
                    value={planScoresText}
                    onChange={e => setPlanScoresText(e.target.value)}
                    dir="ltr"
                    className="mt-1 w-full rounded-xl border border-slate-200 p-2 font-mono text-xs"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={!activeOrgId}
                onClick={() => void handleCreateDiagPlan()}
                className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                توليد خطة العلاج (&lt;50%) والإثراء (100%)
              </button>
              {planResult && (
                <div className="grid gap-3 sm:grid-cols-2 text-xs">
                  <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                    <p className="font-bold text-rose-900">المسار العلاجي ({planResult.remedialStudents.length})</p>
                    <p className="mt-1">{planResult.remedialStudents.join("، ") || "لا يوجد"}</p>
                  </div>
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                    <p className="font-bold text-emerald-900">
                      المسار الإثرائي القابل للتنفيذ ({planResult.enrichmentActivities.length})
                    </p>
                    {planResult.enrichmentActivities.map((a: any) => (
                      <p key={a.studentCode} className="mt-1">
                        {a.studentCode}: {a.title}
                      </p>
                    ))}
                  </div>
                </div>
              )}
              {planMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {planMessage}
                </p>
              )}
            </section>
          )}

          {activeTab === "nafs-plan" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold">بطاقة نافس وخطة التدخل (NAFS-PLAN)</h2>
              <p className="text-xs text-slate-600">
                تُفصل السلسلة الرسمية عن اختبارات المحاكاة التدريبية، وتظهر حالة «لم تتوفر بيانات» عند غياب القياس الرسمي دون اختلاق 0%.
              </p>
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="text-xs font-bold text-slate-700">
                  الصف
                  <input
                    value={nafsGrade}
                    onChange={e => setNafsGrade(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  المجال
                  <input
                    value={nafsSubject}
                    onChange={e => setNafsSubject(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  السلسلة
                  <select
                    value={nafsSeries}
                    onChange={e => setNafsSeries(e.target.value as "official" | "simulation")}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  >
                    <option value="official">نتيجة نافس الرسمية</option>
                    <option value="simulation">اختبار محاكاة تدريبي</option>
                  </select>
                </label>
                <label className="text-xs font-bold text-slate-700">
                  نسبة الإتقان (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={nafsPercent}
                    onChange={e => setNafsPercent(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={!activeOrgId}
                onClick={() => void handleRecordNafs()}
                className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                تسجيل نتيجة نافس
              </button>
              {nafsQuery.data && (
                <div className="grid gap-3 sm:grid-cols-3 text-xs">
                  <div className="rounded-xl bg-slate-50 p-3">
                    <span className="text-slate-500">خط الأساس الرسمي:</span>
                    <p className="mt-1 text-sm font-bold text-slate-900">
                      {nafsQuery.data.officialPercent !== null
                        ? `${nafsQuery.data.officialPercent}%`
                        : nafsQuery.data.statusLabel}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <span className="text-slate-500">الاختبار المحاكي:</span>
                    <p className="mt-1 text-sm font-bold text-teal-800">
                      {nafsQuery.data.simulationPercent !== null
                        ? `${nafsQuery.data.simulationPercent}%`
                        : "لم يُسجل"}
                    </p>
                  </div>
                </div>
              )}
              {nafsMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {nafsMessage}
                </p>
              )}
            </section>
          )}

          {activeTab === "exam-grade" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold">جدول المواصفات وتحليل الدرجات (EXAM-SPEC & GRADE-ANALYZE)</h2>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                ضبط دليل الاختبارات 2025: مجموع الأوزان = 100%، ومجموع درجات الأسئلة يطابق الدرجة الكلية، ومفتاح الإجابة معزول عن ورقة الطالب.
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="text-xs font-bold text-slate-700">
                  المادة
                  <input
                    value={examSubject}
                    onChange={e => setExamSubject(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الصف
                  <input
                    value={examGrade}
                    onChange={e => setExamGrade(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الدرجة الكلية
                  <input
                    type="number"
                    min={1}
                    value={examMaxScore}
                    onChange={e => setExamMaxScore(Number(e.target.value) || 20)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  مفتاح الإجابة (معزول)
                  <input
                    value={examAnswerKey}
                    onChange={e => setExamAnswerKey(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!activeOrgId}
                  onClick={() => void handleCreateExamSpec()}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  بناء جدول المواصفات وورقة الاختبار
                </button>
                {createdExam && (
                  <button
                    type="button"
                    onClick={() => void handleRevealAnswerKey()}
                    className="min-h-10 rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                  >
                    عرض مفتاح التصحيح (للمخولين)
                  </button>
                )}
              </div>
              {createdExam && (
                <pre className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-xs text-slate-800">
                  {createdExam.examPaper}
                </pre>
              )}
              {revealedKey && (
                <p className="rounded-xl bg-emerald-50 p-3 text-xs font-bold text-emerald-900">
                  مفتاح الإجابة: {revealedKey}
                </p>
              )}
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <label className="block text-xs font-bold text-slate-700">
                  استيراد درجات الطلاب (CSV — يدعم الصفر العربي ٠ والغياب والفراغ)
                  <textarea
                    rows={4}
                    value={gradeCsv}
                    onChange={e => setGradeCsv(e.target.value)}
                    dir="ltr"
                    className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-mono text-xs"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void handleImportAndExportGrades()}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-teal-700 px-4 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  تحليل الدرجات وتصدير XLSX (RTL)
                </button>
                {gradeSummary && (
                  <p className="text-xs text-slate-700">
                    الحضور الصالح: {gradeSummary.presentCount} · الغياب: {gradeSummary.absentCount} · المستبعد: {gradeSummary.excludedCount} · المتوسط: {gradeSummary.mean ?? "—"}
                  </p>
                )}
              </div>
              {examMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {examMessage}
                </p>
              )}
            </section>
          )}

          {activeTab === "cert-batch" && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-bold">التوليد الجماعي للشهادات (CERT-BATCH)</h2>
              <label className="block text-xs font-bold text-slate-700">
                كشف المستلمين (CSV: name,title,date)
                <textarea
                  rows={5}
                  value={certCsv}
                  onChange={e => setCertCsv(e.target.value)}
                  dir="ltr"
                  className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-mono text-xs"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!activeOrgId}
                  onClick={() => void handlePreflightCerts()}
                  className="min-h-10 rounded-xl border border-teal-700 px-4 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50"
                >
                  فحص ما قبل الإصدار (Preflight)
                </button>
                <button
                  type="button"
                  disabled={!activeOrgId}
                  onClick={() => void handleGenerateCerts()}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  إصدار الشهادات مع QR مستقل
                </button>
              </div>
              {preflightResult && (
                <div className="rounded-xl bg-slate-50 p-3 text-xs space-y-1">
                  <p className="font-bold">
                    صالح للإصدار: {preflightResult.canIssue ? "نعم" : "لا"} · الصفوف السليمة: {preflightResult.cleanCount} · الفارغ: {preflightResult.blankCount} · المكرر: {preflightResult.duplicateCount}
                  </p>
                  {preflightResult.errors?.map((err: any, i: number) => (
                    <p key={i} className="text-rose-700">
                      صف {err.rowNumber}: {err.reason}
                    </p>
                  ))}
                </div>
              )}
              {issuedCerts.length > 0 && (
                <div className="space-y-2">
                  {issuedCerts.map(cert => (
                    <div
                      key={cert.outputId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-bold">{cert.recipientName}</span>
                        <span className="mx-2 text-slate-400">·</span>
                        <span dir="ltr" className="text-slate-600">{cert.outputToken}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {cert.revoked ? (
                          <span className="font-bold text-rose-700">ملغاة</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleRevokeCert(cert.outputId)}
                            className="rounded-lg border border-rose-300 px-2.5 py-1 text-rose-700 hover:bg-rose-50"
                          >
                            إبطال هذه الشهادة فقط
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {certMessage && (
                <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                  {certMessage}
                </p>
              )}
            </section>
          )}

          {activeTab === "dev-sup" && (
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-base font-bold">خطة التطوير الفردية للموظف (DEV-IND)</h2>
                <p className="text-xs text-slate-600">
                  تعتمد باتفاق الموظف ومديره ومفصولة تمامًا عن الخطط التربوية للطلاب (SPED-IEP).
                </p>
                <div className="grid gap-3">
                  <label className="text-xs font-bold text-slate-700">
                    الموظف المستهدف
                    {orgMembers.length > 0 && !devManualMode ? (
                      <select
                        aria-label="الموظف المستهدف"
                        value={devUserId ? String(devUserId) : ""}
                        onChange={e => {
                          if (e.target.value === "__manual__") {
                            setDevManualMode(true);
                            return;
                          }
                          setDevUserId(Number(e.target.value) || 0);
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal"
                      >
                        <option value="">اختر الموظف من منسوبي المدرسة...</option>
                        {orgMembers.map(member => (
                          <option key={member.userId} value={member.userId}>
                            {member.name} ({ROLE_LABELS_AR[member.role] ?? member.role}) — #{member.userId}
                          </option>
                        ))}
                        <option value="__manual__">إدخال معرف رقمي يدويًا...</option>
                      </select>
                    ) : (
                      <div className="mt-1 space-y-1">
                        <input
                          type="number"
                          min={1}
                          value={devUserId || ""}
                          onChange={e => setDevUserId(Number(e.target.value) || 0)}
                          placeholder="userId"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                        />
                        {orgMembers.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setDevManualMode(false)}
                            className="text-[11px] font-bold text-teal-700 hover:underline"
                          >
                            العودة إلى قائمة منسوبي المدرسة
                          </button>
                        )}
                      </div>
                    )}
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    عنوان الهدف التطويري
                    <input
                      value={devTitle}
                      onChange={e => setDevTitle(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    عنصر الأداء المرتبط
                    <input
                      value={devStandardKey}
                      onChange={e => setDevStandardKey(e.target.value)}
                      dir="ltr"
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!activeOrgId || !devUserId}
                  onClick={() => void handleCreateDevInd()}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  اقتراح خطة تطوير فردية
                </button>
                <div className="space-y-2">
                  {(devListQuery.data?.items ?? []).map(item => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <span>
                        <strong>{item.title}</strong> ({item.status})
                      </span>
                      {item.status === "proposed" && (
                        <button
                          type="button"
                          onClick={() => void handleApproveDevInd(item.id)}
                          className="rounded-lg border border-teal-700 px-2.5 py-1 font-bold text-teal-800"
                        >
                          اعتماد الاتفاق
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {devMessage && (
                  <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                    {devMessage}
                  </p>
                )}
              </section>

              <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="text-base font-bold">الزيارة الإشرافية (SUP-VISIT)</h2>
                <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>الزيارة الإشرافية دعم وتغذية راجعة ولا تدخل في درجة الأداء الوظيفي الرسمية.</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-bold text-slate-700">
                    المعلم المُزار
                    {orgMembers.length > 0 && !supManualMode ? (
                      <select
                        aria-label="المعلم المُزار"
                        value={supTeacherId ? String(supTeacherId) : ""}
                        onChange={e => {
                          if (e.target.value === "__manual__") {
                            setSupManualMode(true);
                            return;
                          }
                          setSupTeacherId(Number(e.target.value) || 0);
                        }}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-normal"
                      >
                        <option value="">اختر المعلم من منسوبي المدرسة...</option>
                        {orgMembers.map(member => (
                          <option key={member.userId} value={member.userId}>
                            {member.name} ({ROLE_LABELS_AR[member.role] ?? member.role}) — #{member.userId}
                          </option>
                        ))}
                        <option value="__manual__">إدخال معرف رقمي يدويًا...</option>
                      </select>
                    ) : (
                      <div className="mt-1 space-y-1">
                        <input
                          type="number"
                          min={1}
                          value={supTeacherId || ""}
                          onChange={e => setSupTeacherId(Number(e.target.value) || 0)}
                          placeholder="userId"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                        />
                        {orgMembers.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSupManualMode(false)}
                            className="text-[11px] font-bold text-teal-700 hover:underline"
                          >
                            العودة إلى قائمة منسوبي المدرسة
                          </button>
                        )}
                      </div>
                    )}
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    الفصل
                    <input
                      value={supClassRoom}
                      onChange={e => setSupClassRoom(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    درجة الأداة
                    <input
                      type="number"
                      min={0}
                      value={supScore}
                      onChange={e => setSupScore(Number(e.target.value) || 0)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    الدرجة العظمى
                    <input
                      type="number"
                      min={1}
                      value={supMax}
                      onChange={e => setSupMax(Number(e.target.value) || 20)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                </div>
                <label className="block text-xs font-bold text-slate-700">
                  توصية المتابعة
                  <input
                    value={supRec}
                    onChange={e => setSupRec(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </label>
                <button
                  type="button"
                  disabled={!activeOrgId || !supTeacherId}
                  onClick={() => void handleCreateSupVisit()}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  تسجيل زيارة إشرافية
                </button>
                <div className="space-y-2">
                  {(supListQuery.data?.items ?? []).map(v => (
                    <div
                      key={v.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <span>
                        فصل {v.classRoom || "—"} · درجة الأداة: {v.visitScore}
                      </span>
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                        <CheckCircle2 className="h-3.5 w-3.5" /> معزولة عن التقييم الرسمي
                      </span>
                    </div>
                  ))}
                </div>
                {supMessage && (
                  <p role="status" className="rounded-xl bg-teal-50 p-3 text-xs font-semibold text-teal-900">
                    {supMessage}
                  </p>
                )}
              </section>
            </div>
          )}

          {activeTab === "followup-sheet" && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-black text-slate-900">مولّد سجل المتابعة اليومي للمعلم (وزارة التعليم)</h2>
                  <p className="text-xs text-slate-500">
                    يولّد كشف متابعة صفي جاهز للطباعة A4 أفقياً وتصدير CSV (الحضور، المشاركة، الواجبات، المهام الأدائية) محلياً دون سحب بيانات من نظام نور.
                  </p>
                </div>
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-bold text-emerald-800">
                  كشف متابعة صفي جاهز للطباعة
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="text-xs font-bold text-slate-700">
                  المادة الدراسية
                  <input value={fuSubject} onChange={e => setFuSubject(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الصف / الفصل
                  <input value={fuClassRoom} onChange={e => setFuClassRoom(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الأسبوع / الفترة
                  <input value={fuWeekLabel} onChange={e => setFuWeekLabel(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  اسم المعلم
                  <input value={fuTeacherName} onChange={e => setFuTeacherName(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs" />
                </label>
              </div>

              <label className="block text-xs font-bold text-slate-700">
                قائمة الرموز الطلابية / الأسماء (سطر لكل طالب — {fuStudentList.length} طالب)
                <textarea
                  rows={5}
                  value={fuStudentsRaw}
                  onChange={e => setFuStudentsRaw(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 p-3 text-xs font-mono"
                />
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={fuStudentList.length === 0}
                  onClick={handlePrintFollowUpSheet}
                  className="min-h-10 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  طباعة كشف المتابعة اليومي (A4 أفقي)
                </button>
                <button
                  type="button"
                  disabled={fuStudentList.length === 0}
                  onClick={handleExportFollowUpCsv}
                  className="min-h-10 rounded-xl border border-teal-700 bg-white px-4 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                >
                  تصدير كشف المتابعة (CSV لـ Excel)
                </button>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

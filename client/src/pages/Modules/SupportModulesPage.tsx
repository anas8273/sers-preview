import { useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowRight,
  BookOpen,
  ClipboardCheck,
  FileSpreadsheet,
  FlaskConical,
  Mail,
  Presentation,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import AppSidebar from "@/components/AppSidebar";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { trpc } from "@/lib/trpc";
import type { InventoryTxType, TrainingKitVariant } from "@shared/m7b-support-contracts";

type SupportTabId =
  | "lab-inv"
  | "lrc-inv"
  | "adm-corr"
  | "surv-poll"
  | "safe-log"
  | "trn-kit";

function readInitialTab(): SupportTabId {
  if (typeof window === "undefined") return "lab-inv";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "lab-inv" || tab === "lab") return "lab-inv";
  if (tab === "lrc-inv" || tab === "lrc") return "lrc-inv";
  if (tab === "adm-corr" || tab === "corr") return "adm-corr";
  if (tab === "surv-poll" || tab === "survey") return "surv-poll";
  if (tab === "safe-log" || tab === "thought-plan" || tab === "safety") return "safe-log";
  if (tab === "trn-kit" || tab === "training") return "trn-kit";
  return "lab-inv";
}

function triggerBase64Download(base64: string, filename: string, mimeType: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function SupportModulesPage() {
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<SupportTabId>(readInitialTab);
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);

  // LAB-INV state
  const [labItemCode, setLabItemCode] = useState("TUBE-01");
  const [labItemName, setLabItemName] = useState("أنابيب اختبار زجاجية");
  const [labTxType, setLabTxType] = useState<InventoryTxType>("set_opening");
  const [labQuantity, setLabQuantity] = useState("20");
  const [labResult, setLabResult] = useState<any>(null);
  const [labMessage, setLabMessage] = useState<string | null>(null);

  // LRC-INV state
  const [lrcItemCode, setLrcItemCode] = useState("BOOK-01");
  const [lrcItemName, setLrcItemName] = useState("موسوعة العلوم المدرسية");
  const [lrcTxType, setLrcTxType] = useState<InventoryTxType>("set_opening");
  const [lrcQuantity, setLrcQuantity] = useState("10");
  const [lrcResult, setLrcResult] = useState<any>(null);
  const [lrcMessage, setLrcMessage] = useState<string | null>(null);

  // ADM-CORR state
  const [corrRegNum, setCorrRegNum] = useState("IN-1448-042");
  const [corrSubject, setCorrSubject] = useState("تعميم إداري عاجل للمتابعة");
  const [corrConfidential, setCorrConfidential] = useState(false);
  const [corrCreated, setCorrCreated] = useState<any>(null);
  const [corrMessage, setCorrMessage] = useState<string | null>(null);

  // SURV-POLL state
  const [surveyTitle, setSurveyTitle] = useState("استبانة رضا المستفيدين الفصلية");
  const [surveyInvitedCount, setSurveyInvitedCount] = useState("12");
  const [surveyAnonymous, setSurveyAnonymous] = useState(true);
  const [surveyToken, setSurveyToken] = useState("resp-1");
  const [surveyScore, setSurveyScore] = useState("5");
  const [surveyCreated, setSurveyCreated] = useState<any>(null);
  const [surveyClosed, setSurveyClosed] = useState<any>(null);
  const [surveyWorkItemId, setSurveyWorkItemId] = useState("");
  const [surveyMessage, setSurveyMessage] = useState<string | null>(null);

  // SAFE-LOG & THOUGHT-PLAN state
  const [safeFinding, setSafeFinding] = useState("ملاحظة فحص طفايات الحريق والمخارج");
  const [safeAssetId, setSafeAssetId] = useState("");
  const [safeCreated, setSafeCreated] = useState<any>(null);
  const [safeMessage, setSafeMessage] = useState<string | null>(null);
  const [thoughtTitle, setThoughtTitle] = useState("برنامج تعزيز الانتماء والوعي الفكري");
  const [thoughtMessage, setThoughtMessage] = useState<string | null>(null);

  // TRN-KIT state
  const [kitTitle, setKitTitle] = useState("حقيبة ورشة القراءة النشطة");
  const [kitSessions, setKitSessions] = useState("3");
  const [kitActivities, setKitActivities] = useState("4");
  const [kitAnswerKey, setKitAnswerKey] = useState("SECRET_KIT_KEY_1448");
  const [kitCreated, setKitCreated] = useState<any>(null);
  const [kitExportInfo, setKitExportInfo] = useState<any>(null);
  const [kitMessage, setKitMessage] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<{
    message: string;
    reload: () => Promise<void>;
  } | null>(null);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId ?? orgs[0]?.id;

  const labSummaryQuery = trpc.domain.schoolModules.labInventory.getSummary.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "lab-inv", retry: false },
  );
  const lrcSummaryQuery = trpc.domain.schoolModules.lrcInventory.getSummary.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "lrc-inv", retry: false },
  );
  const corrListQuery = trpc.domain.schoolModules.adminCorr.list.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "adm-corr", retry: false },
  );
  const safetyListQuery = trpc.domain.schoolModules.safetyLog.list.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "safe-log", retry: false },
  );
  const safetyReadinessQuery = trpc.domain.schoolModules.safetyLog.getReadiness.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "safe-log", retry: false },
  );

  const labTxMutation = trpc.domain.schoolModules.labInventory.recordTx.useMutation();
  const exportLedgerXlsxMutation = trpc.domain.export.xlsx.useMutation();
  const lrcTxMutation = trpc.domain.schoolModules.lrcInventory.recordTx.useMutation();
  const corrRegisterMutation = trpc.domain.schoolModules.adminCorr.register.useMutation();
  const corrAckMutation = trpc.domain.schoolModules.adminCorr.acknowledge.useMutation();
  const surveyCreateMutation = trpc.domain.schoolModules.surveyPoll.create.useMutation();
  const surveySubmitMutation =
    trpc.domain.schoolModules.surveyPoll.submitResponse.useMutation();
  const surveyCloseMutation = trpc.domain.schoolModules.surveyPoll.close.useMutation();
  const surveyLinkMutation =
    trpc.domain.schoolModules.surveyPoll.linkToReport.useMutation();
  const safeCreateMutation = trpc.domain.schoolModules.safetyLog.create.useMutation();
  const safeCloseMutation = trpc.domain.schoolModules.safetyLog.close.useMutation();
  const thoughtCreateMutation = trpc.domain.schoolModules.thoughtPlan.create.useMutation();
  const kitCreateMutation = trpc.domain.schoolModules.trainingKit.create.useMutation();
  const kitExportMutation =
    trpc.domain.schoolModules.trainingKit.exportVariant.useMutation();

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

  const handleLabTx = async () => {
    if (!activeOrgId) return;
    setLabMessage(null);
    setConflictState(null);
    try {
      const qty = Math.max(0, Number(labQuantity) || 0);
      const res = await labTxMutation.mutateAsync({
        organizationId: activeOrgId,
        itemCode: labItemCode,
        itemName: labItemName,
        txType: labTxType,
        quantity: qty,
      });
      setLabResult(res);
      setLabMessage(`تم تسجيل حركة المختبر — الرصيد المتاح: ${res.balance}`);
      await labSummaryQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setLabMessage, "تعذر تسجيل حركة المختبر.", async () => {
        await labSummaryQuery.refetch();
      });
    }
  };

  const handleExportInventoryXlsx = async () => {
    if (!activeOrgId) return;
    setLabMessage(null);
    setConflictState(null);
    try {
      const res = await exportLedgerXlsxMutation.mutateAsync({
        source: "inventory-ledger",
        organizationId: activeOrgId,
      });
      triggerBase64Download(res.base64, res.filename, res.mimeType);
      setLabMessage(`تم تصدير سجل العهد XLSX (${res.rowCount} صف).`);
    } catch (err: any) {
      handleModuleMutationError(err, setLabMessage, "تعذر تصدير سجل العهد.", async () => {
        await labSummaryQuery.refetch();
      });
    }
  };

  const handleLrcTx = async () => {
    if (!activeOrgId) return;
    setLrcMessage(null);
    setConflictState(null);
    try {
      const qty = Math.max(0, Number(lrcQuantity) || 0);
      const res = await lrcTxMutation.mutateAsync({
        organizationId: activeOrgId,
        itemCode: lrcItemCode,
        itemName: lrcItemName,
        txType: lrcTxType,
        quantity: qty,
      });
      setLrcResult(res);
      setLrcMessage(`تم تسجيل حركة مصادر التعلم — الرصيد المتاح: ${res.balance}`);
      await lrcSummaryQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setLrcMessage, "تعذر تسجيل حركة مصادر التعلم.", async () => {
        await lrcSummaryQuery.refetch();
      });
    }
  };

  const handleRegisterCorr = async () => {
    if (!activeOrgId) return;
    setCorrMessage(null);
    setConflictState(null);
    try {
      const res = await corrRegisterMutation.mutateAsync({
        organizationId: activeOrgId,
        registryNumber: corrRegNum,
        subject: corrSubject,
        isConfidentialLeave: corrConfidential,
      });
      setCorrCreated(res);
      setCorrMessage(`تم قيد المعاملة (${res.registryNumber}) بنجاح.`);
      await corrListQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setCorrMessage, "تعذر قيد المعاملة الإدارية.", async () => {
        await corrListQuery.refetch();
      });
    }
  };

  const handleAckCorr = async (archive: boolean) => {
    if (!corrCreated?.id) return;
    setCorrMessage(null);
    setConflictState(null);
    try {
      const res = await corrAckMutation.mutateAsync({
        id: corrCreated.id,
        archive,
      });
      setCorrCreated((prev: any) => ({ ...prev, status: res.status }));
      setCorrMessage(
        res.status === "archived"
          ? "تم استلام وأرشفة المعاملة الإدارية."
          : "تم اعتماد استلام المعاملة الإدارية.",
      );
      await corrListQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setCorrMessage, "تعذر تحديث حالة المعاملة.", async () => {
        await corrListQuery.refetch();
      });
    }
  };

  const handleCreateSurvey = async () => {
    if (!activeOrgId) return;
    setSurveyMessage(null);
    setConflictState(null);
    try {
      const parsedInvited = Number(surveyInvitedCount);
      const res = await surveyCreateMutation.mutateAsync({
        organizationId: activeOrgId,
        title: surveyTitle,
        anonymous: surveyAnonymous,
        invitedCount:
          Number.isInteger(parsedInvited) && parsedInvited > 0 ? parsedInvited : null,
      });
      setSurveyCreated(res);
      setSurveyClosed(null);
      setSurveyMessage(`تم إنشاء الاستبانة (#${res.id}) بنجاح.`);
    } catch (err: any) {
      handleModuleMutationError(err, setSurveyMessage, "تعذر إنشاء الاستبانة.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleSubmitSurveyResponse = async () => {
    if (!surveyCreated?.id) return;
    setSurveyMessage(null);
    setConflictState(null);
    try {
      const res = await surveySubmitMutation.mutateAsync({
        pollId: surveyCreated.id,
        respondentToken: surveyToken,
        score: Number(surveyScore) || 5,
      });
      setSurveyMessage(`تم تسجيل الاستجابة — إجمالي المعتمد: ${res.validResponseCount}`);
    } catch (err: any) {
      handleModuleMutationError(err, setSurveyMessage, "تعذر إرسال الاستجابة.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleCloseSurvey = async () => {
    if (!surveyCreated?.id) return;
    setSurveyMessage(null);
    setConflictState(null);
    try {
      const res = await surveyCloseMutation.mutateAsync({ pollId: surveyCreated.id });
      setSurveyClosed(res);
      setSurveyMessage(
        `تم إغلاق الاستبانة — الاستجابات المعتمدة: ${res.validResponseCount} (${res.responseRateLabel}).`,
      );
    } catch (err: any) {
      handleModuleMutationError(err, setSurveyMessage, "تعذر إغلاق الاستبانة.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleLinkSurveyToReport = async () => {
    if (!surveyCreated?.id) return;
    const wId = Number(surveyWorkItemId);
    if (!Number.isInteger(wId) || wId <= 0) {
      setSurveyMessage("أدخل معرف تقرير صالح للربط.");
      return;
    }
    setSurveyMessage(null);
    setConflictState(null);
    try {
      const res = await surveyLinkMutation.mutateAsync({
        surveyId: surveyCreated.id,
        workItemId: wId,
      });
      setSurveyMessage(
        `تم ربط النتائج بحقل التقرير (${res.linkedField}) دون المساس بحقل الأثر.`,
      );
    } catch (err: any) {
      handleModuleMutationError(err, setSurveyMessage, "تعذر ربط الاستبانة بالتقرير.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleCreateSafetyLog = async () => {
    if (!activeOrgId) return;
    setSafeMessage(null);
    setConflictState(null);
    try {
      const res = await safeCreateMutation.mutateAsync({
        organizationId: activeOrgId,
        finding: safeFinding,
      });
      setSafeCreated(res);
      setSafeMessage(`تم فتح سجل السلامة (#${res.id}).`);
      await safetyListQuery.refetch();
      await safetyReadinessQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setSafeMessage, "تعذر تسجيل ملاحظة السلامة.", async () => {
        await Promise.all([safetyListQuery.refetch(), safetyReadinessQuery.refetch()]);
      });
    }
  };

  const handleCloseSafetyLog = async () => {
    if (!safeCreated?.id) return;
    setSafeMessage(null);
    setConflictState(null);
    try {
      const parsedAsset = Number(safeAssetId);
      const res = await safeCloseMutation.mutateAsync({
        id: safeCreated.id,
        proofAssetId: Number.isInteger(parsedAsset) && parsedAsset > 0 ? parsedAsset : null,
      });
      setSafeCreated((prev: any) => ({ ...prev, status: res.status }));
      setSafeMessage(`تم إغلاق ملاحظة السلامة (#${res.id}) بشاهد #${res.proofAssetId}.`);
      await safetyListQuery.refetch();
      await safetyReadinessQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setSafeMessage, "تعذر إغلاق ملاحظة السلامة.", async () => {
        await Promise.all([safetyListQuery.refetch(), safetyReadinessQuery.refetch()]);
      });
    }
  };

  const handleCreateThoughtPlan = async () => {
    if (!activeOrgId) return;
    setThoughtMessage(null);
    setConflictState(null);
    try {
      const res = await thoughtCreateMutation.mutateAsync({
        organizationId: activeOrgId,
        title: thoughtTitle,
      });
      setThoughtMessage(`تم حفظ خطة التوعية الفكرية (#${res.id}) بنجاح.`);
    } catch (err: any) {
      handleModuleMutationError(err, setThoughtMessage, "تعذر إنشاء خطة التوعية الفكرية.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleCreateKit = async () => {
    if (!activeOrgId) return;
    setKitMessage(null);
    setConflictState(null);
    try {
      const res = await kitCreateMutation.mutateAsync({
        organizationId: activeOrgId,
        title: kitTitle,
        sessions: Math.max(1, Number(kitSessions) || 3),
        activities: Math.max(1, Number(kitActivities) || 4),
        trainerAnswerKey: kitAnswerKey || undefined,
      });
      setKitCreated(res);
      setKitExportInfo(null);
      setKitMessage(
        `تم إنشاء الحقيبة التدريبية (#${res.id}) من مصدر واحد (prgReportExecuted: ${String(res.prgReportExecuted)}).`,
      );
    } catch (err: any) {
      handleModuleMutationError(err, setKitMessage, "تعذر إنشاء الحقيبة التدريبية.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleExportKitVariant = async (variant: TrainingKitVariant) => {
    if (!kitCreated?.id) return;
    setKitMessage(null);
    setConflictState(null);
    try {
      const res = await kitExportMutation.mutateAsync({
        kitId: kitCreated.id,
        variant,
      });
      setKitExportInfo(res);
      triggerBase64Download(res.base64, res.filename, res.mimeType);
      setKitMessage(`تم تصدير نسخة ${variant} بنجاح (${res.filename}).`);
    } catch (err: any) {
      handleModuleMutationError(err, setKitMessage, "تعذر تصدير النسخة.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const tabs: Array<{ id: SupportTabId; label: string; icon: any }> = [
    { id: "lab-inv", label: "عهد المختبر (LAB-INV)", icon: FlaskConical },
    { id: "lrc-inv", label: "مصادر التعلم (LRC-INV)", icon: BookOpen },
    { id: "adm-corr", label: "المعاملات الإدارية", icon: Mail },
    { id: "surv-poll", label: "الاستبانات المدرسية", icon: ClipboardCheck },
    { id: "safe-log", label: "الأمن والسلامة والتوعية", icon: ShieldCheck },
    { id: "trn-kit", label: "الحقائب التدريبية", icon: Presentation },
  ];

  return (
    <div dir="rtl" className="min-h-screen bg-[#F8FAFC] text-slate-900 overflow-x-hidden">
      <AppSidebar />
      <main className="lg:mr-72 min-w-0">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="mr-12 min-w-0 lg:mr-0">
              <button
                type="button"
                onClick={() => navigate("/")}
                className="mb-2 inline-flex items-center gap-1.5 text-xs font-bold text-teal-700 hover:text-teal-900"
              >
                <ArrowRight className="h-4 w-4" />
                العودة إلى لوحة العمل
              </button>
              <h1
                className="text-xl sm:text-2xl font-black text-slate-900"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                وحدات الكادر المساند والعمليات والخدمات
              </h1>
              <p className="text-xs sm:text-sm text-slate-600">
                LAB-INV · LRC-INV · ADM-CORR · SURV-POLL · SAFE-LOG · TRN-KIT
              </p>
            </div>

            {orgs.length > 0 && (
              <label className="text-xs font-bold text-slate-700">
                المدرسة
                <select
                  value={activeOrgId ?? ""}
                  onChange={e => setSelectedOrgId(Number(e.target.value) || undefined)}
                  className="mt-1 block w-full sm:w-56 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                >
                  {orgs.map(o => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <nav role="tablist" aria-label="أقسام وحدات الكادر المساند" className="flex flex-wrap gap-2">
            {tabs.map(t => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setConflictState(null);
                    setActiveTab(t.id);
                  }}
                  className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold transition ${
                    active
                      ? "bg-teal-700 text-white shadow-sm"
                      : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          {orgsQuery.error && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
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
              className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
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

          {activeTab === "lab-inv" && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-black text-slate-900">
                  جرد وعهد المختبر (LAB-INV)
                </h2>
                <button
                  type="button"
                  onClick={handleExportInventoryXlsx}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-700 px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  تصدير سجل العهد XLSX
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="text-xs font-bold text-slate-700">
                  رمز الصنف
                  <input
                    value={labItemCode}
                    onChange={e => setLabItemCode(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  اسم الصنف
                  <input
                    value={labItemName}
                    onChange={e => setLabItemName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  نوع الحركة
                  <select
                    aria-label="نوع حركة المختبر"
                    value={labTxType}
                    onChange={e => setLabTxType(e.target.value as InventoryTxType)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="set_opening">رصيد افتتاحي (set_opening)</option>
                    <option value="restock">توريد / تزويد (restock)</option>
                    <option value="reserve">حجز (reserve)</option>
                    <option value="cancel_reserve">إلغاء حجز (cancel_reserve)</option>
                    <option value="issue">صرف (issue)</option>
                    <option value="return">إرجاع (return)</option>
                    <option value="broken">تلف / كسر (broken)</option>
                  </select>
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الكمية
                  <input
                    type="number"
                    value={labQuantity}
                    onChange={e => setLabQuantity(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleLabTx}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  تسجيل حركة المختبر
                </button>
              </div>
              {labMessage && (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                  {labMessage}
                </p>
              )}
              {labResult && (
                <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950">
                  الرصيد المتاح: <strong>{labResult.balance}</strong> · المصروف:{" "}
                  <strong>{labResult.issuedOutQuantity}</strong> · المحجوز:{" "}
                  <strong>{labResult.reservedQuantity}</strong> · التالف:{" "}
                  <strong>{labResult.damagedQuantity}</strong>
                </div>
              )}
              {labSummaryQuery.data && (
                <div className="text-xs text-slate-600">
                  إجمالي أصناف المختبر: {labSummaryQuery.data.totalItemsCount} · إجمالي الرصيد
                  المتاح: {labSummaryQuery.data.totalAvailableBalance}
                </div>
              )}
            </section>
          )}

          {activeTab === "lrc-inv" && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <h2 className="text-base font-black text-slate-900">
                جرد وإعارة مصادر التعلم (LRC-INV)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="text-xs font-bold text-slate-700">
                  رمز المصدر
                  <input
                    value={lrcItemCode}
                    onChange={e => setLrcItemCode(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  اسم المصدر
                  <input
                    value={lrcItemName}
                    onChange={e => setLrcItemName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  نوع الحركة
                  <select
                    aria-label="نوع حركة مصادر التعلم"
                    value={lrcTxType}
                    onChange={e => setLrcTxType(e.target.value as InventoryTxType)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="set_opening">رصيد افتتاحي (set_opening)</option>
                    <option value="borrow">إعارة (borrow)</option>
                    <option value="return">إرجاع (return)</option>
                    <option value="damaged">تلف (damaged)</option>
                  </select>
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الكمية
                  <input
                    type="number"
                    value={lrcQuantity}
                    onChange={e => setLrcQuantity(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={handleLrcTx}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
              >
                تسجيل حركة المصادر
              </button>
              {lrcMessage && (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                  {lrcMessage}
                </p>
              )}
              {lrcResult && (
                <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950">
                  الرصيد المتاح: <strong>{lrcResult.balance}</strong> · المعار:{" "}
                  <strong>{lrcResult.issuedOutQuantity}</strong>
                </div>
              )}
              {lrcSummaryQuery.data && (
                <div className="text-xs text-slate-600">
                  إجمالي أصول مصادر التعلم: {lrcSummaryQuery.data.totalItemsCount} · المتاح:{" "}
                  {lrcSummaryQuery.data.totalAvailableBalance}
                </div>
              )}
            </section>
          )}

          {activeTab === "adm-corr" && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <h2 className="text-base font-black text-slate-900">
                سجل المعاملات الإدارية (ADM-CORR)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-bold text-slate-700">
                  رقم القيد
                  <input
                    value={corrRegNum}
                    onChange={e => setCorrRegNum(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الموضوع
                  <input
                    value={corrSubject}
                    onChange={e => setCorrSubject(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={corrConfidential}
                  onChange={e => setCorrConfidential(e.target.checked)}
                />
                معاملة إجازة / سرية مقيدة النطاق
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleRegisterCorr}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  قيد معاملة جديدة
                </button>
                {corrCreated?.id && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleAckCorr(false)}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                    >
                      اعتماد الاستلام
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAckCorr(true)}
                      className="rounded-lg border border-teal-700 px-3 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50"
                    >
                      أرشفة المعاملة
                    </button>
                  </>
                )}
              </div>
              {corrMessage && (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                  {corrMessage}
                </p>
              )}
              {corrListQuery.data && (
                <div className="text-xs text-slate-600">
                  المعاملات المصرح بالاطلاع عليها: {corrListQuery.data.items.length}
                </div>
              )}
            </section>
          )}

          {activeTab === "surv-poll" && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <h2 className="text-base font-black text-slate-900">
                الاستبانات المدرسية المجهولة (SURV-POLL)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="text-xs font-bold text-slate-700">
                  عنوان الاستبانة
                  <input
                    value={surveyTitle}
                    onChange={e => setSurveyTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  عدد المدعوين (اختياري)
                  <input
                    value={surveyInvitedCount}
                    onChange={e => setSurveyInvitedCount(e.target.value)}
                    placeholder="اتركه فارغاً لغير محسوبة"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="flex items-end gap-2 pb-2 text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={surveyAnonymous}
                    onChange={e => setSurveyAnonymous(e.target.checked)}
                  />
                  استبانة مجهولة الهوية (تجريد المعرفات)
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCreateSurvey}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  إنشاء ونشر الاستبانة
                </button>
              </div>

              {surveyCreated?.id && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="text-xs font-bold text-slate-700">
                      رمز الاستجابة
                      <input
                        value={surveyToken}
                        onChange={e => setSurveyToken(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      التقييم (1–5)
                      <input
                        type="number"
                        value={surveyScore}
                        onChange={e => setSurveyScore(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      معرف التقرير للربط
                      <input
                        value={surveyWorkItemId}
                        onChange={e => setSurveyWorkItemId(e.target.value)}
                        placeholder="مثال: 101"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleSubmitSurveyResponse}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                    >
                      تسجيل استجابة
                    </button>
                    <button
                      type="button"
                      onClick={handleCloseSurvey}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                    >
                      إغلاق الاستبانة وحساب النتائج
                    </button>
                    <button
                      type="button"
                      onClick={handleLinkSurveyToReport}
                      className="rounded-lg border border-teal-700 bg-white px-3 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50"
                    >
                      ربط النتائج بالتقرير
                    </button>
                  </div>
                </div>
              )}

              {surveyMessage && (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                  {surveyMessage}
                </p>
              )}
              {surveyClosed && (
                <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950">
                  الاستجابات المعتمدة: <strong>{surveyClosed.validResponseCount}</strong> · نسبة
                  الاستجابة: <strong>{surveyClosed.responseRateLabel}</strong> · مجهولة:{" "}
                  <strong>{surveyClosed.respondentsAnonymous ? "نعم" : "لا"}</strong>
                </div>
              )}
            </section>
          )}

          {activeTab === "safe-log" && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-black text-slate-900">
                  سجل الأمن والسلامة والتوعية الفكرية (SAFE-LOG & THOUGHT-PLAN)
                </h2>
                {safetyReadinessQuery.data && (
                  <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
                    {safetyReadinessQuery.data.statusLabel}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-bold text-slate-700">
                  وصف ملاحظة السلامة
                  <input
                    value={safeFinding}
                    onChange={e => setSafeFinding(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  معرف شاهد الإغلاق (proofAssetId)
                  <input
                    value={safeAssetId}
                    onChange={e => setSafeAssetId(e.target.value)}
                    placeholder="إلزامي عند الإغلاق"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCreateSafetyLog}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  تسجيل ملاحظة سلامة
                </button>
                {safeCreated?.id && (
                  <button
                    type="button"
                    onClick={handleCloseSafetyLog}
                    className="rounded-lg border border-teal-700 px-3 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50"
                  >
                    إغلاق الملاحظة بشاهد
                  </button>
                )}
              </div>
              {safeMessage && (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                  {safeMessage}
                </p>
              )}

              <hr className="border-slate-200" />
              <div className="space-y-2">
                <h3 className="text-sm font-black text-slate-800">
                  برامج التوعية الفكرية والوقائية (THOUGHT-PLAN)
                </h3>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={thoughtTitle}
                    onChange={e => setThoughtTitle(e.target.value)}
                    className="w-full min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs sm:min-w-[200px]"
                  />
                  <button
                    type="button"
                    onClick={handleCreateThoughtPlan}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-slate-900"
                  >
                    إنشاء خطة توعية
                  </button>
                </div>
                {thoughtMessage && (
                  <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                    {thoughtMessage}
                  </p>
                )}
              </div>
            </section>
          )}

          {activeTab === "trn-kit" && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-teal-700" />
                <h2 className="text-base font-black text-slate-900">
                  الحقائب التدريبية والورش — 3 مخرجات من مصدر واحد (TRN-KIT)
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="text-xs font-bold text-slate-700">
                  عنوان الحقيبة
                  <input
                    value={kitTitle}
                    onChange={e => setKitTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  عدد الجلسات
                  <input
                    type="number"
                    value={kitSessions}
                    onChange={e => setKitSessions(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  عدد الأنشطة
                  <input
                    type="number"
                    value={kitActivities}
                    onChange={e => setKitActivities(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  مفتاح إجابات المدرب السري
                  <input
                    value={kitAnswerKey}
                    onChange={e => setKitAnswerKey(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCreateKit}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                >
                  إنشاء الحقيبة التدريبية
                </button>
                {kitCreated?.id && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleExportKitVariant("TRN-TRAINER")}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                    >
                      تصدير نسخة المدرب (DOCX)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportKitVariant("TRN-LEARNER")}
                      className="rounded-lg border border-teal-700 px-3 py-2 text-xs font-bold text-teal-800 hover:bg-teal-50"
                    >
                      تصدير نسخة المتدرب (DOCX)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportKitVariant("TRN-DECK")}
                      className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
                    >
                      تصدير العرض التقديمي (PPTX)
                    </button>
                  </>
                )}
              </div>
              {kitMessage && (
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                  {kitMessage}
                </p>
              )}
              {kitExportInfo && (
                <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950">
                  المخرج: <strong>{kitExportInfo.variant}</strong> · الملف:{" "}
                  <strong>{kitExportInfo.filename}</strong>
                  {kitExportInfo.slideCount ? ` · الشرائح: ${kitExportInfo.slideCount}` : ""}
                </div>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

import { useState } from "react";
import { Link, useLocation } from "wouter";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Baby,
  CheckCircle2,
  HeartPulse,
  Lock,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from "lucide-react";
import AppSidebar from "@/components/AppSidebar";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";
import { extractConflictMessage, isTrpcConflictError } from "@/lib/conflict-recovery";
import { trpc } from "@/lib/trpc";
import {
  isEarlyInterventionTrack,
  type ObsChildInputState,
  type SpedTrack,
} from "@shared/m7b-specialist-contracts";

type TabId = "beh-case" | "obs-child" | "sped-iep" | "gift-nom";

function readInitialTab(): TabId {
  if (typeof window === "undefined") return "beh-case";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "beh-case" || tab === "behavior") return "beh-case";
  if (tab === "obs-child" || tab === "kg") return "obs-child";
  if (tab === "sped-iep" || tab === "sped") return "sped-iep";
  if (tab === "gift-nom" || tab === "gifted") return "gift-nom";
  return "beh-case";
}

function parseCodeList(raw: string): string[] {
  return raw
    .split(/[،,\n]/)
    .map(item => item.trim())
    .filter(Boolean);
}

export default function SpecialistModulesPage() {
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<TabId>(readInitialTab);
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);

  // BEH-CASE & HEALTH-NOTICE state
  const [behStudentCode, setBehStudentCode] = useState("STU-01");
  const [behIncidentType, setBehIncidentType] = useState("absence_unclassified");
  const [behReferralTo, setBehReferralTo] = useState("U-CSL");
  const [behSummary, setBehSummary] = useState("");
  const [behResult, setBehResult] = useState<any>(null);
  const [behMessage, setBehMessage] = useState<string | null>(null);

  const [healthStudentCode, setHealthStudentCode] = useState("STU-01");
  const [healthNote, setHealthNote] = useState("متابعة صحية سرية");
  const [healthMessage, setHealthMessage] = useState<string | null>(null);

  // OBS-CHILD state (3 states)
  const [kgChildCode, setKgChildCode] = useState("KG-01");
  const [kgIndicators, setKgIndicators] = useState<
    Array<{ code: string; title: string; state: ObsChildInputState }>
  >([
    { code: "KG-IND-1", title: "التعبير اللغوي التلقائي", state: "achieved" },
    { code: "KG-IND-2", title: "التآزر الحركي الدقيق", state: "not_shown" },
    { code: "KG-IND-3", title: "العمل التعاوني بالمجموعات", state: "no_opportunity" },
  ]);
  const [kgResult, setKgResult] = useState<any>(null);
  const [kgFamilySummary, setKgFamilySummary] = useState<any>(null);
  const [kgMessage, setKgMessage] = useState<string | null>(null);

  // SPED-IEP state
  const [spedStudentCode, setSpedStudentCode] = useState("SP-01");
  const [spedTrack, setSpedTrack] = useState<SpedTrack>("learning_disabilities");
  const [spedFamilySummary, setSpedFamilySummary] = useState("ملخص خطة الطالب الفردية");
  const [spedModel18Goals, setSpedModel18Goals] = useState("تطوير المهارات النمائية المبكرة");
  const [spedCreated, setSpedCreated] = useState<any>(null);
  const [spedAiDraft, setSpedAiDraft] = useState<any>(null);
  const [spedMessage, setSpedMessage] = useState<string | null>(null);

  // GIFT-NOM state
  const [giftTitle, setGiftTitle] = useState("أولمبياد الإبداع والعلوم");
  const [giftWorkItemId, setGiftWorkItemId] = useState<string>("");
  const [giftNomineesRaw, setGiftNomineesRaw] = useState("STU-01, STU-02, STU-03, STU-04");
  const [giftParticipantsRaw, setGiftParticipantsRaw] = useState("STU-01, STU-02, STU-03");
  const [giftWinnersRaw, setGiftWinnersRaw] = useState("STU-01");
  const [giftResult, setGiftResult] = useState<any>(null);
  const [giftMessage, setGiftMessage] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<{
    message: string;
    reload: () => Promise<void>;
  } | null>(null);
  const [isReloadingConflict, setIsReloadingConflict] = useState(false);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, { retry: false });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId ?? orgs[0]?.id;

  const principalAggQuery = trpc.domain.schoolModules.pdpl.principalAggregate.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId), retry: false },
  );

  const spedListQuery = trpc.domain.schoolModules.spedIep.list.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: Boolean(activeOrgId) && activeTab === "sped-iep", retry: false },
  );

  const createBehMutation = trpc.domain.schoolModules.behaviorCase.create.useMutation();
  const logBehEventMutation = trpc.domain.schoolModules.behaviorCase.logEvent.useMutation();
  const createHealthMutation = trpc.domain.schoolModules.healthNotice.create.useMutation();
  const createKgMutation = trpc.domain.schoolModules.kgObservation.create.useMutation();
  const exportKgFamilyMutation =
    trpc.domain.schoolModules.kgObservation.exportFamilySummary.useMutation();
  const createSpedMutation = trpc.domain.schoolModules.spedIep.create.useMutation();
  const suggestAiMutation = trpc.domain.schoolModules.spedIep.suggestAiDraft.useMutation();
  const approveAiMutation = trpc.domain.schoolModules.spedIep.approveAiDraft.useMutation();
  const createGiftedMutation = trpc.domain.schoolModules.gifted.createNomination.useMutation();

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

  const handleCreateBehaviorCase = async () => {
    if (!activeOrgId) return;
    setBehMessage(null);
    setConflictState(null);
    try {
      const res = await createBehMutation.mutateAsync({
        organizationId: activeOrgId,
        studentCode: behStudentCode,
        ruleBook: "1447",
        incidentType: behIncidentType,
        referralTo: behReferralTo || undefined,
        summary: behSummary || undefined,
      });
      setBehResult(res);
      setBehMessage(
        res.disciplineActionBlocked
          ? "تم توثيق الحالة مع حظر الإجراء التأديبي (قواعد 1447هـ) لحين تصنيف الغياب."
          : `تم تسجيل الحالة السلوكية (#${res.id}) بنجاح.`,
      );
      await principalAggQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setBehMessage, "تعذر تسجيل الحالة السلوكية.", async () => {
        await principalAggQuery.refetch();
      });
    }
  };

  const handleClassifyAbsence = async (classification: "excused" | "unexcused") => {
    if (!behResult?.id) return;
    setBehMessage(null);
    setConflictState(null);
    try {
      const res = await logBehEventMutation.mutateAsync({
        recordId: behResult.id,
        eventType: "classify_absence",
        idempotencyKey: `ui-classify-${behResult.id}-${classification}`,
        classification,
      });
      setBehResult((prev: any) => ({
        ...prev,
        status: res.status,
        disciplineActionBlocked: res.disciplineActionBlocked,
      }));
      setBehMessage("تم تصنيف الغياب ورفع قيد الإجراء التأديبي.");
    } catch (err: any) {
      handleModuleMutationError(err, setBehMessage, "تعذر تصنيف الغياب.", async () => {
        await principalAggQuery.refetch();
      });
    }
  };

  const handleCreateHealthNotice = async () => {
    if (!activeOrgId) return;
    setHealthMessage(null);
    setConflictState(null);
    try {
      const res = await createHealthMutation.mutateAsync({
        organizationId: activeOrgId,
        studentCode: healthStudentCode,
        note: healthNote,
      });
      setHealthMessage(`تم حفظ الإشعار الصحي السري (#${res.id}) في نطاق الاختصاص.`);
      await principalAggQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setHealthMessage, "تعذر حفظ الإشعار الصحي.", async () => {
        await principalAggQuery.refetch();
      });
    }
  };

  const handleCreateKgObservation = async () => {
    if (!activeOrgId) return;
    setKgMessage(null);
    setConflictState(null);
    try {
      const res = await createKgMutation.mutateAsync({
        organizationId: activeOrgId,
        childCode: kgChildCode,
        indicators: kgIndicators,
      });
      setKgResult(res);
      setKgMessage(`تم تسجيل بطاقة ملاحظة الطفل (${res.statusLabel}).`);
    } catch (err: any) {
      handleModuleMutationError(err, setKgMessage, "تعذر حفظ بطاقة الملاحظة.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const handleExportKgFamilySummary = async () => {
    if (!activeOrgId) return;
    setKgMessage(null);
    setConflictState(null);
    try {
      const res = await exportKgFamilyMutation.mutateAsync({
        organizationId: activeOrgId,
        childCode: kgChildCode,
      });
      setKgFamilySummary(res);
      setKgMessage(`تم إعداد ملخص الأسرة المنفرد للطفل (${res.childCode}) دون كشف أي أطفال آخرين.`);
    } catch (err: any) {
      handleModuleMutationError(err, setKgMessage, "تعذر إعداد ملخص الأسرة.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const showModel18 = isEarlyInterventionTrack(spedTrack);

  const handleCreateSpedIep = async () => {
    if (!activeOrgId) return;
    setSpedMessage(null);
    setConflictState(null);
    try {
      const res = await createSpedMutation.mutateAsync({
        organizationId: activeOrgId,
        studentCode: spedStudentCode,
        track: spedTrack,
        familySummary: spedFamilySummary,
        model18Fields: showModel18
          ? { pathway: "model_18", familyGoals: spedModel18Goals }
          : null,
      });
      setSpedCreated(res);
      setSpedAiDraft(null);
      setSpedMessage(`تم إنشاء البرنامج التربوي الفردي (#${res.id}) معزولاً عن DEV-IND.`);
      await spedListQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setSpedMessage, "تعذر إنشاء البرنامج التربوي الفردي.", async () => {
        await spedListQuery.refetch();
      });
    }
  };

  const handleSuggestSpedAi = async () => {
    if (!spedCreated?.id) return;
    setSpedMessage(null);
    setConflictState(null);
    try {
      const draft = await suggestAiMutation.mutateAsync({
        recordId: spedCreated.id,
        focusArea: spedFamilySummary,
        goalsCount: 3,
      });
      setSpedAiDraft(draft);
      setSpedMessage("تم توليد مسودة مقترحة بالذكاء الاصطناعي — بانتظار اعتماد المختص.");
    } catch (err: any) {
      handleModuleMutationError(err, setSpedMessage, "تعذر اقتراح مسودة الذكاء الاصطناعي.", async () => {
        await spedListQuery.refetch();
      });
    }
  };

  const handleApproveSpedAi = async () => {
    if (!spedCreated?.id || !spedAiDraft?.eventId) return;
    setSpedMessage(null);
    setConflictState(null);
    try {
      const res = await approveAiMutation.mutateAsync({
        recordId: spedCreated.id,
        eventId: spedAiDraft.eventId,
      });
      setSpedAiDraft((prev: any) => ({
        ...prev,
        approvedBySpecialistUserId: res.approvedBySpecialistUserId,
      }));
      setSpedMessage("تم اعتماد المسودة من المختص وتطبيق الأهداف على الملف.");
      await spedListQuery.refetch();
    } catch (err: any) {
      handleModuleMutationError(err, setSpedMessage, "تعذر اعتماد المسودة.", async () => {
        await spedListQuery.refetch();
      });
    }
  };

  const handleCreateGiftedNomination = async () => {
    if (!activeOrgId) return;
    setGiftMessage(null);
    setConflictState(null);
    try {
      const parsedWorkId = Number(giftWorkItemId);
      const res = await createGiftedMutation.mutateAsync({
        organizationId: activeOrgId,
        opportunityTitle: giftTitle || undefined,
        workItemId:
          Number.isInteger(parsedWorkId) && parsedWorkId > 0
            ? parsedWorkId
            : undefined,
        nominees: parseCodeList(giftNomineesRaw),
        participants: parseCodeList(giftParticipantsRaw),
        winners: parseCodeList(giftWinnersRaw),
      });
      setGiftResult(res);
      setGiftMessage(
        `تم حفظ الترشيح — نسبة المشاركة ${res.participationPercent}% ونسبة الفوز ${res.winPercent}%.`,
      );
    } catch (err: any) {
      handleModuleMutationError(err, setGiftMessage, "تعذر تسجيل ترشيح الموهوبين.", async () => {
        await orgsQuery.refetch();
      });
    }
  };

  const tabs: Array<{ id: TabId; label: string; icon: any }> = [
    { id: "beh-case", label: "التوجيه السلوكي والصحة", icon: ShieldAlert },
    { id: "obs-child", label: "ملاحظة رياض الأطفال", icon: Baby },
    { id: "sped-iep", label: "التربية الخاصة (SPED-IEP)", icon: UserCheck },
    { id: "gift-nom", label: "رعاية الموهوبين (GIFT-NOM)", icon: Award },
  ];

  return (
    <div dir="rtl" className="min-h-screen bg-[#F8FAFC] text-slate-900">
      <AppSidebar />
      <main className="lg:mr-72">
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
                وحدات المختصين ورعاية القاصرين والموهوبين
              </h1>
              <p className="text-xs sm:text-sm text-slate-600">
                BEH-CASE (1447هـ) · OBS-CHILD (3 حالات) · SPED-IEP ونموذج 18 · GIFT-NOM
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

          {/* PDPL Confidentiality Banner */}
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
          >
            <Lock className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              <span className="font-black">حماية بيانات القاصرين (PDPL): </span>
              تُحفظ سجلات الطلاب الفردية في نطاق الاختصاص فقط، ويُحظر نشرها كرابط عام أو نسخها كملف شخصي أو كشف هويات الطلاب في تقارير القيادة الإجمالية.
            </div>
          </div>

          {/* Responsive Tab Navigation */}
          <nav
            role="tablist"
            aria-label="أقسام وحدات المختصين"
            className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
          >
            {tabs.map(t => {
              const Icon = t.icon;
              const isActive = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    setConflictState(null);
                    setActiveTab(t.id);
                  }}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                    isActive
                      ? "bg-teal-700 text-white shadow-sm"
                      : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {t.label}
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

          {/* TAB 1: BEH-CASE & HEALTH-NOTICE + PDPL Aggregate */}
          {activeTab === "beh-case" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-black text-slate-900">
                      سجل السلوك والحالات الفردية (قواعد 1447هـ)
                    </h2>
                    <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                      BEH-CASE
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="text-xs font-bold text-slate-700">
                      رمز الطالب المشفر
                      <input
                        value={behStudentCode}
                        onChange={e => setBehStudentCode(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      نوع الواقعة
                      <select
                        value={behIncidentType}
                        onChange={e => setBehIncidentType(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      >
                        <option value="absence_unclassified">غياب غير مصنف (1447هـ)</option>
                        <option value="absence_unexcused">غياب بدون عذر</option>
                        <option value="behavior_note">ملاحظة سلوكية</option>
                      </select>
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      التحويل إلى مختص
                      <input
                        value={behReferralTo}
                        onChange={e => setBehReferralTo(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      موجز الحالة (داخلي سري)
                      <input
                        value={behSummary}
                        onChange={e => setBehSummary(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCreateBehaviorCase()}
                      disabled={createBehMutation.isPending || !activeOrgId}
                      className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      تسجيل الحالة السلوكية
                    </button>
                    {behResult?.disciplineActionBlocked && (
                      <button
                        type="button"
                        onClick={() => void handleClassifyAbsence("unexcused")}
                        disabled={logBehEventMutation.isPending}
                        className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
                      >
                        تصنيف الغياب (بدون عذر)
                      </button>
                    )}
                  </div>
                  {behResult?.disciplineActionBlocked && (
                    <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-900">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      قواعد 1447هـ: الإجراء التأديبي محظور حتى يُصنَّف الغياب (بعذر/بدون عذر).
                    </div>
                  )}
                  {behMessage && (
                    <p role="status" className="text-xs font-bold text-teal-800">
                      {behMessage}
                    </p>
                  )}
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-black text-slate-900">
                      المتابعة الصحية السرية
                    </h2>
                    <HeartPulse className="h-4 w-4 text-rose-600" />
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <label className="text-xs font-bold text-slate-700">
                      رمز الطالب
                      <input
                        value={healthStudentCode}
                        onChange={e => setHealthStudentCode(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700">
                      ملاحظة صحية سرية
                      <textarea
                        rows={2}
                        value={healthNote}
                        onChange={e => setHealthNote(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCreateHealthNotice()}
                    disabled={createHealthMutation.isPending || !activeOrgId}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-slate-900 disabled:opacity-50"
                  >
                    حفظ الإشعار الصحي السري
                  </button>
                  {healthMessage && (
                    <p role="status" className="text-xs font-bold text-slate-800">
                      {healthMessage}
                    </p>
                  )}
                </section>
              </div>

              {/* Principal Anonymized PDPL Aggregate */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-black text-slate-900">
                    ملخص القيادة المجمع (PDPL منزوع الهوية)
                  </h2>
                  <span className="text-[11px] font-bold text-slate-500">
                    لا يحتوي على رموز طلاب أو تفاصيل صحية
                  </span>
                </div>
                {principalAggQuery.data ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">إجمالي طلاب المدرسة</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.totalSchoolStudents}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">الحالات السلوكية</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.incidentsCount}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">الطلاب المتفردون</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.uniqueStudentsCount}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">ملاحظات الطفولة</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.kgObservationsCount}
                      </p>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-3">
                      <p className="text-[11px] text-slate-500">حالات التربية الخاصة</p>
                      <p className="text-lg font-black text-slate-900">
                        {principalAggQuery.data.spedCasesCount}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    الإحصاء الإجمالي متاح للقيادة والمختصين المصرح لهم في المدرسة.
                  </p>
                )}
              </section>
            </div>
          )}

          {/* TAB 2: OBS-CHILD (3-state Kindergarten Observation) */}
          {activeTab === "obs-child" && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    بطاقة ملاحظة الطفل النمائية (3 حالات)
                  </h2>
                  <p className="text-xs text-slate-600">
                    تُستبعد حالة «لم تتح فرصة الملاحظة» من البسط والمقام تلقائياً.
                  </p>
                </div>
                <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-800">
                  OBS-CHILD
                </span>
              </div>

              <label className="block max-w-xs text-xs font-bold text-slate-700">
                رمز الطفل
                <input
                  value={kgChildCode}
                  onChange={e => setKgChildCode(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </label>

              <div className="space-y-2">
                {kgIndicators.map((ind, idx) => (
                  <div
                    key={ind.code}
                    className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <span className="text-xs font-bold text-slate-800">{ind.title}</span>
                    <select
                      aria-label={ind.title}
                      value={ind.state}
                      onChange={e => {
                        const nextState = e.target.value as ObsChildInputState;
                        setKgIndicators(prev =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, state: nextState } : item,
                          ),
                        );
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                    >
                      <option value="achieved">متحققة (ضمن المقام والبسط)</option>
                      <option value="not_shown">لم يظهر بعد (ضمن المقام)</option>
                      <option value="no_opportunity">لم تتح فرصة الملاحظة (مستبعدة)</option>
                    </select>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCreateKgObservation()}
                  disabled={createKgMutation.isPending || !activeOrgId}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  حفظ الملاحظة النمائية
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportKgFamilySummary()}
                  disabled={exportKgFamilyMutation.isPending || !activeOrgId}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  تصدير ملخص الأسرة (طفل واحد فقط)
                </button>
              </div>

              {kgResult && (
                <div className="rounded-lg bg-slate-50 p-3 text-xs space-y-1">
                  <p className="font-black text-slate-900">
                    النتيجة: {kgResult.statusLabel} (المتحقق: {kgResult.achievedCount} / المقام الفعلي: {kgResult.denominator})
                  </p>
                </div>
              )}

              {kgFamilySummary && (
                <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-950">
                  <p className="font-bold">{kgFamilySummary.summaryText}</p>
                </div>
              )}

              {kgMessage && (
                <p role="status" className="text-xs font-bold text-teal-800">
                  {kgMessage}
                </p>
              )}
            </section>
          )}

          {/* TAB 3: SPED-IEP & Model-18 + AI Draft Approval */}
          {activeTab === "sped-iep" && (
            <div className="space-y-5">
              <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-black text-slate-900">
                      البرنامج التربوي الفردي (SPED-IEP) والتدخل المبكر (نموذج 18)
                    </h2>
                    <p className="text-xs text-slate-600">
                      معزول كلياً عن خطط التطوير الفردية للموظفين (DEV-IND).
                    </p>
                  </div>
                  <span className="rounded-full bg-purple-50 px-2.5 py-0.5 text-[11px] font-bold text-purple-800">
                    SPED-IEP
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-xs font-bold text-slate-700">
                    رمز الطالب
                    <input
                      value={spedStudentCode}
                      onChange={e => setSpedStudentCode(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="text-xs font-bold text-slate-700">
                    المسار التخصصي
                    <select
                      aria-label="المسار التخصصي"
                      value={spedTrack}
                      onChange={e => setSpedTrack(e.target.value as SpedTrack)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    >
                      <option value="learning_disabilities">صعوبات التعلم (بدون نموذج 18)</option>
                      <option value="early_intervention_m18">التدخل المبكر — نموذج 18</option>
                      <option value="early_intervention">التدخل المبكر</option>
                      <option value="iep">برنامج تربوي فردي (IEP)</option>
                      <option value="beh_train">التدريب السلوكي (BEH-TRAIN)</option>
                    </select>
                  </label>
                </div>

                <label className="block text-xs font-bold text-slate-700">
                  ملخص الأسرة والأهداف التربوية
                  <textarea
                    rows={2}
                    value={spedFamilySummary}
                    onChange={e => setSpedFamilySummary(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>

                {showModel18 ? (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
                    <p className="text-xs font-black text-indigo-950">
                      حقول نموذج 18 للتدخل المبكر (نشطة لهذا المسار فقط)
                    </p>
                    <label className="block text-xs font-bold text-indigo-900">
                      أهداف الأسرة — نموذج 18
                      <input
                        value={spedModel18Goals}
                        onChange={e => setSpedModel18Goals(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs"
                      />
                    </label>
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    مسار صعوبات التعلم / التعليم الفردي: حقول نموذج 18 معطلة ومستبعدة (`model18Fields = null`).
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCreateSpedIep()}
                    disabled={createSpedMutation.isPending || !activeOrgId}
                    className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    حفظ البرنامج التربوي الفردي
                  </button>
                  {spedCreated?.id && (
                    <button
                      type="button"
                      onClick={() => void handleSuggestSpedAi()}
                      disabled={suggestAiMutation.isPending}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 px-3.5 py-2 text-xs font-bold text-purple-900 hover:bg-purple-100"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      اقتراح أهداف بالذكاء الاصطناعي (مسودة)
                    </button>
                  )}
                </div>

                {spedAiDraft && (
                  <div className="rounded-lg border border-purple-200 bg-purple-50/70 p-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-black text-purple-950">
                        {spedAiDraft.approvedBySpecialistUserId
                          ? "معتمد من المختص"
                          : "مسودة مقترحة بالذكاء الاصطناعي — بانتظار اعتماد المختص"}
                      </span>
                      {!spedAiDraft.approvedBySpecialistUserId && (
                        <button
                          type="button"
                          onClick={() => void handleApproveSpedAi()}
                          disabled={approveAiMutation.isPending}
                          className="inline-flex items-center gap-1 rounded-lg bg-purple-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-purple-800"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          اعتماد المختص
                        </button>
                      )}
                    </div>
                    <ul className="list-disc pr-5 space-y-1 text-purple-900">
                      {(spedAiDraft.suggestedGoals ?? []).map((g: string) => (
                        <li key={g}>{g}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {spedMessage && (
                  <p role="status" className="text-xs font-bold text-teal-800">
                    {spedMessage}
                  </p>
                )}
              </section>

              {spedListQuery.data?.items && spedListQuery.data.items.length > 0 && (
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
                  <h3 className="text-xs font-black text-slate-900">
                    سجلات التربية الخاصة المسجلة (معزولة عن DEV-IND)
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {spedListQuery.data.items.map((item: any) => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-slate-200 p-3 text-xs space-y-1"
                      >
                        <p className="font-bold text-slate-900">
                          {item.studentCode} — {item.track}
                        </p>
                        <p className="text-slate-600">
                          نموذج 18: {item.model18Fields ? "مفعل" : "غير مطبق (null)"}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* TAB 4: GIFT-NOM */}
          {activeTab === "gift-nom" && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    سجل ورعاية الموهوبين (3 مراحل مستقلة)
                  </h2>
                  <p className="text-xs text-slate-600">
                    الترشيح ← المشاركة الفعلية ← الفوز، مع منع اعتماد فائز غير مشارك (409).
                  </p>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  GIFT-NOM
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-slate-700">
                  عنوان الفرصة / المسابقة
                  <input
                    value={giftTitle}
                    onChange={e => setGiftTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  معرف تقرير البرنامج المشترك (PRG-REPORT اختياري)
                  <input
                    value={giftWorkItemId}
                    onChange={e => setGiftWorkItemId(e.target.value)}
                    placeholder="مثال: 101"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs font-bold text-slate-700">
                  المرشحون (Stage 1)
                  <textarea
                    rows={2}
                    value={giftNomineesRaw}
                    onChange={e => setGiftNomineesRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  المشاركون فعلياً (Stage 2)
                  <textarea
                    rows={2}
                    value={giftParticipantsRaw}
                    onChange={e => setGiftParticipantsRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
                <label className="text-xs font-bold text-slate-700">
                  الفائزون (Stage 3)
                  <textarea
                    rows={2}
                    value={giftWinnersRaw}
                    onChange={e => setGiftWinnersRaw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() => void handleCreateGiftedNomination()}
                disabled={createGiftedMutation.isPending || !activeOrgId}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                اعتماد المراحل وحساب النسب
              </button>

              {giftResult && (
                <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-4">
                  <div>
                    <span className="text-slate-500">المرشحون: </span>
                    <strong>{giftResult.nomineesCount}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">المشاركون: </span>
                    <strong>{giftResult.participantsCount}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">نسبة المشاركة: </span>
                    <strong>{giftResult.participationPercent}%</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">نسبة الفوز: </span>
                    <strong>{giftResult.winPercent}%</strong>
                  </div>
                </div>
              )}

              {giftMessage && (
                <p role="status" className="text-xs font-bold text-teal-800">
                  {giftMessage}
                </p>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

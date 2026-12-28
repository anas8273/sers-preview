/**
 * SERS v8.1-S10a (`C-07` + `C-12`) — Classroom Visit 25-Criteria & Appeal Channel Page (`/teaching/class-visit`)
 *
 * Wired to `trpc.visitReadiness.*` + integrated `VoiceFormFillDrawer` (`C-12`).
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Building2, ClipboardCheck, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { VoiceFormFillDrawer } from "@/components/launch-ops/VoiceFormFillDrawer";
import {
  ClassVisitStudioView,
  buildDefaultCriteriaScores,
  type ClassVisitDraftForm,
  type ClassVisitTabId,
  type SchoolMemberOption,
} from "@/components/launch-ops/ClassVisitStudioView";
import {
  extractLaunchOpsErrorInfo,
  formatLaunchOpsNumber,
  triggerLaunchOpsBase64Download,
} from "@/components/launch-ops/launch-ops-formatters";
import type { ClassroomVisitView } from "@/components/launch-ops/launch-ops-ui-types";

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function ClassVisitPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<ClassVisitTabId>("builder");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exportingVisitId, setExportingVisitId] = useState<number | null>(null);
  const [acknowledgingVisitId, setAcknowledgingVisitId] = useState<number | null>(null);
  const [submittingAppealVisitId, setSubmittingAppealVisitId] = useState<number | null>(null);
  const [resolvingAppealId, setResolvingAppealId] = useState<number | null>(null);

  const [draft, setDraft] = useState<ClassVisitDraftForm>(() => ({
    teacherUserId: 0,
    subjectAr: "الرياضيات",
    gradeLabelAr: "الرابع الابتدائي — أ",
    lessonTitleAr: "الكسور المتكافئة وتطبيقاتها اليومية",
    visitDateIso: getTodayIso(),
    periodIndex: 2,
    visitType: "planned",
    criteriaScores: buildDefaultCriteriaScores(4),
    strengthsAr: "",
    improvementAreasAr: "",
    recommendationsAr: "",
  }));

  useEffect(() => {
    document.title = "استمارة الزيارة الصفية (25 معيارًا) وقناة التظلّم | منصة سيرس SERS";
  }, []);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const needsSchoolSelection = orgs.length > 1 && selectedOrgId === undefined;
  const activeOrgId = selectedOrgId ?? (orgs.length === 1 ? orgs[0]?.id : undefined);
  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name ?? "المدرسة";
  const hasOrg = Boolean(activeOrgId);

  const membersQuery = trpc.account.members.useQuery(
    { organizationId: activeOrgId! },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const visitsQuery = trpc.visitReadiness.listClassroomVisits.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const createVisitMut = trpc.visitReadiness.createClassroomVisit.useMutation();
  const ackVisitMut = trpc.visitReadiness.acknowledgeClassroomVisit.useMutation();
  const submitAppealMut = trpc.visitReadiness.submitVisitAppeal.useMutation();
  const resolveAppealMut = trpc.visitReadiness.resolveVisitAppeal.useMutation();
  const exportPdfMut = trpc.visitReadiness.exportClassroomVisitPdf.useMutation();

  const memberOptions: SchoolMemberOption[] = useMemo(
    () =>
      (membersQuery.data ?? [])
        .filter((m) => m.status === "active")
        .map((m) => ({
          userId: m.userId,
          nameAr: m.name || `عضو #${m.userId}`,
          role: m.role,
        })),
    [membersQuery.data],
  );

  const isOrgLeader = visitsQuery.data?.viewerScope === "organization";

  const visitViews: ClassroomVisitView[] = useMemo(
    () =>
      (visitsQuery.data?.visits ?? []).map((v) => ({
        id: v.id,
        teacherUserId: v.teacherUserId,
        observerUserId: v.observerUserId,
        teacherNameAr: v.teacherNameAr,
        observerNameAr: v.observerNameAr,
        subjectAr: v.subjectAr,
        gradeLabelAr: v.gradeLabelAr,
        lessonTitleAr: v.lessonTitleAr,
        visitDateIso: v.visitDateIso,
        periodIndex: v.periodIndex,
        visitType: v.visitType,
        criteriaScores: v.criteriaScoresJson,
        domainAverages: v.domainAveragesJson,
        weightedScore100: v.weightedScore100,
        performanceTierAr: v.performanceTierAr,
        strengthsAr: v.strengthsAr,
        improvementAreasAr: v.improvementAreasAr,
        recommendationsAr: v.recommendationsAr,
        status: v.status,
        acknowledgedByTeacherAtIso: v.acknowledgedByTeacherAt
          ? v.acknowledgedByTeacherAt instanceof Date
            ? v.acknowledgedByTeacherAt.toISOString()
            : String(v.acknowledgedByTeacherAt)
          : null,
        teacherAckNoteAr: v.teacherAckNoteAr,
        appealDeadlineIso: v.appealDeadlineIso,
        verifyCode12: v.verifyCode12,
        activeAppeal: v.activeAppeal
          ? {
              id: v.activeAppeal.id,
              observationId: v.activeAppeal.observationId,
              disputedCriteriaCodes: v.activeAppeal.disputedCriteriaCodesJson ?? [],
              reasonAr: v.activeAppeal.reasonAr,
              supportingEvidenceNoteAr: v.activeAppeal.supportingEvidenceNoteAr,
              status: v.activeAppeal.status,
              resolutionNoteAr: v.activeAppeal.resolutionNoteAr,
              adjustedWeightedScore100: v.activeAppeal.adjustedWeightedScore100,
              slaDueDateIso: v.activeAppeal.slaDueDateIso,
              createdAtIso:
                v.activeAppeal.createdAt instanceof Date
                  ? v.activeAppeal.createdAt.toISOString()
                  : String(v.activeAppeal.createdAt),
            }
          : null,
        canAcknowledge: user?.id === v.teacherUserId,
        canSubmitAppeal: user?.id === v.teacherUserId,
        canResolveAppeal: isOrgLeader,
      })),
    [isOrgLeader, user?.id, visitsQuery.data],
  );

  const handleVoiceApply = (confirmedValues: Record<string, string>) => {
    setDraft((prev) => ({
      ...prev,
      subjectAr: confirmedValues.subjectName || prev.subjectAr,
      gradeLabelAr: confirmedValues.gradeClass || prev.gradeLabelAr,
      lessonTitleAr: confirmedValues.lessonTitle || prev.lessonTitleAr,
      visitDateIso:
        confirmedValues.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(confirmedValues.dateIso)
          ? confirmedValues.dateIso
          : prev.visitDateIso,
      strengthsAr: confirmedValues.strengthsAr || confirmedValues.strategyAr || prev.strengthsAr,
      recommendationsAr: confirmedValues.recommendationsAr || prev.recommendationsAr,
    }));
    toast.success("تم تعبئة حقول الزيارة الصفية بعد تأكيدك الصريح.");
  };

  const handleCreateVisit = async (form: ClassVisitDraftForm) => {
    if (!activeOrgId) {
      toast.error("يُرجى اختيار المدرسة أولًا.");
      return;
    }
    setErrorMessage(null);
    try {
      const res = await createVisitMut.mutateAsync({
        organizationId: activeOrgId,
        teacherUserId: form.teacherUserId,
        subjectAr: form.subjectAr.trim(),
        gradeLabelAr: form.gradeLabelAr.trim(),
        lessonTitleAr: form.lessonTitleAr.trim(),
        visitDateIso: form.visitDateIso,
        periodIndex: form.periodIndex,
        visitType: form.visitType,
        criteriaScores: form.criteriaScores,
        strengthsAr: form.strengthsAr.trim() || undefined,
        improvementAreasAr: form.improvementAreasAr.trim() || undefined,
        recommendationsAr: form.recommendationsAr.trim() || undefined,
      });
      toast.success(
        `تم اعتماد الزيارة الصفية بنجاح — الدرجة الموزونة: ${res.scoreResult.weightedScore100}/100.`,
      );
      setActiveTab("visits-log");
      await visitsQuery.refetch();
    } catch (err: unknown) {
      const info = extractLaunchOpsErrorInfo(err);
      setErrorMessage(info.messageAr);
      toast.error(info.messageAr);
    }
  };

  const handleExportVisitPdf = async (observationId: number) => {
    if (!activeOrgId) return;
    setExportingVisitId(observationId);
    try {
      const res = await exportPdfMut.mutateAsync({
        organizationId: activeOrgId,
        observationId,
        numeralMode,
      });
      triggerLaunchOpsBase64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success("تم توليد وتنزيل استمارة الزيارة الصفية PDF بنجاح.");
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    } finally {
      setExportingVisitId(null);
    }
  };

  const handleAcknowledgeVisit = async (input: {
    observationId: number;
    teacherAckNoteAr?: string;
  }) => {
    if (!activeOrgId) return;
    setAcknowledgingVisitId(input.observationId);
    try {
      await ackVisitMut.mutateAsync({
        organizationId: activeOrgId,
        observationId: input.observationId,
        teacherAckNoteAr: input.teacherAckNoteAr,
      });
      toast.success("تم تسجيل اطلاع المعلم على استمارة الزيارة الصفية.");
      await visitsQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    } finally {
      setAcknowledgingVisitId(null);
    }
  };

  const handleSubmitAppeal = async (input: {
    observationId: number;
    disputedCriteriaCodes: string[];
    reasonAr: string;
    supportingEvidenceNoteAr?: string;
  }) => {
    if (!activeOrgId) return;
    setSubmittingAppealVisitId(input.observationId);
    setErrorMessage(null);
    try {
      await submitAppealMut.mutateAsync({
        organizationId: activeOrgId,
        observationId: input.observationId,
        disputedCriteriaCodes: input.disputedCriteriaCodes,
        reasonAr: input.reasonAr,
        supportingEvidenceNoteAr: input.supportingEvidenceNoteAr,
      });
      toast.success("تم إرسال التظلّم الرسمي بنجاح (مهلة البت 5 أيام عمل سعودية).");
      await visitsQuery.refetch();
    } catch (err: unknown) {
      const info = extractLaunchOpsErrorInfo(err);
      setErrorMessage(info.messageAr);
      toast.error(info.messageAr);
    } finally {
      setSubmittingAppealVisitId(null);
    }
  };

  const handleResolveAppeal = async (input: {
    appealId: number;
    decision: "upheld" | "partially_upheld" | "dismissed";
    resolutionNoteAr: string;
    adjustedWeightedScore100?: number;
  }) => {
    if (!activeOrgId) return;
    setResolvingAppealId(input.appealId);
    try {
      await resolveAppealMut.mutateAsync({
        organizationId: activeOrgId,
        appealId: input.appealId,
        decision: input.decision,
        resolutionNoteAr: input.resolutionNoteAr,
        adjustedWeightedScore100: input.adjustedWeightedScore100,
      });
      toast.success("تم اعتماد قرار البت في التظلّم وتحديث الاستمارة.");
      await visitsQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    } finally {
      setResolvingAppealId(null);
    }
  };

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="class-visit-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  الزيارة الصفية الموحدة (25 معيارًا) وقناة التظلّم (C-07)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  5 مجالات × 5 معايير · تعبئة صوتية C-12 · مهلة تظلّم 5 أيام عمل
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                استمارة الزيارة الصفية والملاحظة الميدانية — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                تقييم موضوعي عبر 25 معيارًا بحساب فوري للدرجة الموزونة من{" "}
                {formatLaunchOpsNumber(100, numeralMode)}، مدمج مع التعبئة الصوتية الآمنة وإقرار المعلم وقناة التظلّم النظامية وتصدير PDF معتمد.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              {orgs.length > 0 && (
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                  <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  <select
                    aria-label="اختيار المدرسة"
                    value={activeOrgId ?? ""}
                    onChange={(e) => setSelectedOrgId(Number(e.target.value) || undefined)}
                    className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                  >
                    {orgs.length > 1 && <option value="">اختر المدرسة...</option>}
                    {orgs.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          <nav
            aria-label="روابط سريعة"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/visit-readiness"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              محاكاة يوم الزيارة (ETEC)
            </Link>
            <Link
              href="/support/paperless"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              مدرسة بلا ورق (KS-06)
            </Link>
            <Link
              href="/tools/pdf-audit"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              فحص PDF قديم (C-03)
            </Link>
          </nav>
        </header>

        {needsSchoolSelection && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-bold text-amber-950"
          >
            لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه.
          </section>
        )}

        <ClassVisitStudioView
          activeTab={activeTab}
          onTabChange={setActiveTab}
          numeralMode={numeralMode}
          members={memberOptions}
          draft={draft}
          onDraftChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
          visits={visitViews}
          voiceFillSlot={
            <VoiceFormFillDrawer
              defaultRoleId="deputy-academic"
              numeralMode={numeralMode}
              triggerLabelAr="التعبئة الصوتية للزيارة (C-12)"
              onApplyConfirmedFields={handleVoiceApply}
            />
          }
          conflictOrErrorMessage={errorMessage}
          onDismissError={() => setErrorMessage(null)}
          isSubmittingVisit={createVisitMut.isPending}
          exportingVisitId={exportingVisitId}
          acknowledgingVisitId={acknowledgingVisitId}
          submittingAppealVisitId={submittingAppealVisitId}
          resolvingAppealId={resolvingAppealId}
          onCreateVisit={handleCreateVisit}
          onExportVisitPdf={handleExportVisitPdf}
          onAcknowledgeVisit={handleAcknowledgeVisit}
          onSubmitAppeal={handleSubmitAppeal}
          onResolveAppeal={handleResolveAppeal}
        />
      </div>
    </main>
  );
}

/**
 * SERS v8.2-S13 — Specialists Deepening & 136/136 Smart Docs Studio (`/support/specialists-v2`)
 *
 * 5 Keyboard-Accessible Single-Row Scrollable RTL Tabs (ArrowLeft / ArrowRight / Home / End):
 *   1. السلوك والمواظبة (100+100) والإنذار المبكر (KS-13)
 *   2. التربية الخاصة وبنك أهداف SPED-IEP ونقل الملف (KS-13)
 *   3. رياض الأطفال (OBS-CHILD SELS — 7 مجالات + تعارض 409)
 *   4. رعاية الموهوبين المتقدمة (GIFT-NOM)
 *   5. اكتمال الـ 136 وثيقة ذكية (100%!)
 *
 * Wired strictly to `trpc.specialistDeep.*` with zero `unknown as Record` casts,
 * luxury Diriyah Emerald/Gold RTL UI, `١٢٣ ⇄ 123` toggle, and mobile-safe hero
 * (`pt-16 lg:pt-6` + `flex-col md:flex-row` + `overflow-x-hidden`).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Award,
  Baby,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  SPED_IEP_GOAL_BANK,
  computeKgSelsProgress,
  evaluateEarlyWarningRiskKS13,
  type GiftedAwardLevel,
  type GiftedCarePlanPayload,
  type GiftedWorkflowStatus,
} from "@shared/specialist-deepening-contracts";
import { SMART_DOCUMENTS_CATALOG_BATCH1 } from "@shared/smart-documents-catalog";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  BehCaseEarlyWarningTab,
  type ClassifyAbsencePayload,
  type CreateBehCasePayload,
  type RecordCompensationPayload,
} from "@/components/specialists-v2/BehCaseEarlyWarningTab";
import {
  SpedIepGoalBankTab,
  type CreateSpedPlanPayload,
  type HandoverSpedPlanPayload,
  type UpdateSpedGoalProgressPayload,
} from "@/components/specialists-v2/SpedIepGoalBankTab";
import {
  KgSelsObservationTab,
  type CreateKgObservationPayload,
  type UpdateKgObservationPayload,
} from "@/components/specialists-v2/KgSelsObservationTab";
import {
  GiftedCareWorkflowTab,
  type CreateGiftedCarePlanPayload,
  type TransitionGiftedStatusPayload,
} from "@/components/specialists-v2/GiftedCareWorkflowTab";
import { SmartDocs136MilestoneTab } from "@/components/specialists-v2/SmartDocs136MilestoneTab";
import {
  extractSpecialistS13Error,
  formatS13Number,
  formatS13Text,
  type ExtractedSpecialistS13Error,
} from "@/components/specialists-v2/specialists-v2-formatters";
import type {
  ActiveTeacherOptionView,
  BehCaseRecordView,
  EarlyWarningStudentSummaryView,
  GiftedNominationCareView,
  KgChildObservationView,
  SpecialistsDeepTabId,
  SpedIepHandoverView,
  SpedIepPlanView,
} from "@/components/specialists-v2/specialists-v2-ui-types";

export interface SpecialistsDeepTabDef {
  readonly id: SpecialistsDeepTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const SPECIALISTS_DEEP_TABS: readonly SpecialistsDeepTabDef[] = [
  {
    id: "behavior-early-warning",
    labelAr: "السلوك والمواظبة (100+100) والإنذار المبكر",
    icon: ShieldAlert,
  },
  {
    id: "sped-iep-bank",
    labelAr: "التربية الخاصة وبنك أهداف SPED-IEP ونقل الملف",
    icon: UserCheck,
  },
  {
    id: "kg-sels",
    labelAr: "رياض الأطفال (OBS-CHILD SELS)",
    icon: Baby,
  },
  {
    id: "gifted-care",
    labelAr: "رعاية الموهوبين المتقدمة (GIFT-NOM)",
    icon: Award,
  },
  {
    id: "smart-docs-136",
    labelAr: "اكتمال الـ 136 وثيقة ذكية (100%!)",
    icon: FileSpreadsheet,
  },
] as const;

function readInitialSpecialistsTab(): SpecialistsDeepTabId {
  if (typeof window === "undefined") return "behavior-early-warning";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (
    tab === "behavior-early-warning" ||
    tab === "sped-iep-bank" ||
    tab === "kg-sels" ||
    tab === "gifted-care" ||
    tab === "smart-docs-136"
  ) {
    return tab;
  }
  return "behavior-early-warning";
}

function toIsoDateString(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function parseCarePlan(raw: Record<string, unknown> | null | undefined): GiftedCarePlanPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const talentDomainAr = typeof raw.talentDomainAr === "string" ? raw.talentDomainAr : null;
  const mentorNameAr = typeof raw.mentorNameAr === "string" ? raw.mentorNameAr : null;
  const enrichmentProgramAr =
    typeof raw.enrichmentProgramAr === "string" ? raw.enrichmentProgramAr : null;
  if (!talentDomainAr || !mentorNameAr || !enrichmentProgramAr) return null;
  const milestonesAr = Array.isArray(raw.milestonesAr)
    ? raw.milestonesAr.filter((m): m is string => typeof m === "string")
    : [];
  return {
    talentDomainAr,
    mentorNameAr,
    enrichmentProgramAr,
    projectTitleAr: typeof raw.projectTitleAr === "string" ? raw.projectTitleAr : undefined,
    milestonesAr,
    impactSummaryAr: typeof raw.impactSummaryAr === "string" ? raw.impactSummaryAr : undefined,
    updatedAtIso:
      typeof raw.updatedAtIso === "string" ? raw.updatedAtIso : new Date().toISOString(),
  };
}

function parseAwardLevel(
  raw: Record<string, unknown> | null | undefined,
): GiftedAwardLevel | null {
  if (!raw || typeof raw !== "object") return null;
  const val = raw.awardLevel;
  if (
    val === "participation_only" ||
    val === "school_winner" ||
    val === "region_winner" ||
    val === "national_finalist" ||
    val === "national_winner" ||
    val === "international_medal"
  ) {
    return val;
  }
  return null;
}

export default function SpecialistsDeepPage() {
  const [activeTab, setActiveTab] = useState<SpecialistsDeepTabId>(readInitialSpecialistsTab);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);

  const [behAlert, setBehAlert] = useState<ExtractedSpecialistS13Error | null>(null);
  const [spedAlert, setSpedAlert] = useState<ExtractedSpecialistS13Error | null>(null);
  const [kgConflictAlert, setKgConflictAlert] = useState<ExtractedSpecialistS13Error | null>(null);
  const [giftedAlert, setGiftedAlert] = useState<ExtractedSpecialistS13Error | null>(null);
  const [isReloadingKg, setIsReloadingKg] = useState(false);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title =
      "منظومة التخصصات المتقدمة (100+100 · SPED-IEP · SELS · الموهوبون · 136/136 وثيقة ذكية) | منصة سيرس SERS";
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

  // ── Live tRPC Queries (`trpc.specialistDeep.*`) ──
  const behListQuery = trpc.specialistDeep.behCase.list.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );
  const phenomenaQuery = trpc.specialistDeep.behCase.earlyWarningAndPhenomenaMap.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );
  const spedPlansQuery = trpc.specialistDeep.spedIep.listPlans.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );
  const spedHandoversQuery = trpc.specialistDeep.spedIep.listHandovers.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );
  const kgListQuery = trpc.specialistDeep.kgObservation.list.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );
  const giftedListQuery = trpc.specialistDeep.giftedCare.listNominations.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  // ── Strongly-Typed View Projections (ZERO unknown-as-Record casts!) ──
  const behCases: BehCaseRecordView[] = useMemo(() => {
    const rows = behListQuery.data?.records ?? [];
    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      studentAliasId: r.studentAliasId,
      gradeCode: r.gradeCode,
      gradeLabelAr: r.gradeLabelAr,
      academicTerm: r.academicTerm,
      track: r.track,
      caseKind: r.caseKind,
      violationDegree: r.violationDegree ?? null,
      phenomenonCategory: r.phenomenonCategory,
      absenceClassification: r.absenceClassification ?? null,
      incidentDateIso: r.incidentDateIso,
      weekdayIndex: r.weekdayIndex,
      periodSlot: r.periodSlot,
      deductedPoints: r.deductedPoints,
      compensatedPoints: r.compensatedPoints,
      excellenceBonusPoints: r.excellenceBonusPoints,
      status: r.status,
      summaryAr: r.summaryAr,
      compensationLog: Array.isArray(r.compensationHistoryJson)
        ? r.compensationHistoryJson
        : [],
      createdAtIso: toIsoDateString(r.createdAt),
    }));
  }, [behListQuery.data]);

  const earlyWarnings: EarlyWarningStudentSummaryView[] = useMemo(() => {
    const scores = behListQuery.data?.studentScores ?? [];
    return scores.map((s) => {
      const studentRecords = behCases.filter((c) => c.studentAliasId === s.studentAliasId);
      const assessment = evaluateEarlyWarningRiskKS13({
        behaviorNet: s.score.behaviorNet,
        attendanceNet: s.score.attendanceNet,
        unexcusedAbsencesCount: studentRecords.filter(
          (r) => r.absenceClassification === "unexcused",
        ).length,
        highSeverityCount: studentRecords.filter((r) => (r.violationDegree ?? 0) >= 3).length,
        totalOpenCasesCount: s.openCasesCount,
        unclassifiedAbsencesCount: s.unclassifiedAbsencesCount,
      });
      return {
        studentAliasId: s.studentAliasId,
        gradeCode: studentRecords[0]?.gradeCode ?? "G",
        gradeLabelAr: s.gradeLabelAr,
        score: s.score,
        riskScore100: assessment.riskScore100,
        riskLevel: assessment.riskLevel,
        riskLabelAr: assessment.riskLabelAr,
        triggersAr: assessment.triggersAr,
        recommendedInterventionsAr: assessment.recommendedInterventionsAr,
      };
    });
  }, [behListQuery.data, behCases]);

  const activeTeachers: ActiveTeacherOptionView[] = useMemo(() => {
    const list = spedPlansQuery.data?.orgActiveTeachers ?? [];
    return list.map((m) => ({
      userId: m.userId,
      nameAr: m.name,
      roleAr: m.role,
    }));
  }, [spedPlansQuery.data]);

  const spedPlans: SpedIepPlanView[] = useMemo(() => {
    const teacherNameById = new Map(activeTeachers.map((t) => [t.userId, t.nameAr]));
    const rows = spedPlansQuery.data?.plans ?? [];
    return rows.map((p) => ({
      id: p.id,
      organizationId: p.organizationId,
      studentAliasId: p.studentAliasId,
      gradeLabelAr: p.gradeLabelAr,
      academicYear: p.academicYear,
      supportCategory: p.supportCategory,
      guardianConsentStatus: p.guardianConsentStatus,
      status: p.status,
      assignedTeacherUserId: p.assignedTeacherUserId,
      assignedTeacherNameAr: teacherNameById.get(p.assignedTeacherUserId) ?? null,
      overallMasteryPercent: p.overallMasteryPercent,
      goals: Array.isArray(p.goalsJson) ? p.goalsJson : [],
      accommodationsAr: Array.isArray(p.accommodationsJson) ? p.accommodationsJson : [],
      notesAr: p.baselineSummaryAr ?? null,
      updatedAtIso: toIsoDateString(p.updatedAt),
    }));
  }, [spedPlansQuery.data, activeTeachers]);

  const spedHandovers: SpedIepHandoverView[] = useMemo(() => {
    const planAliasById = new Map(spedPlans.map((p) => [p.id, p.studentAliasId]));
    const rows = spedHandoversQuery.data?.handovers ?? [];
    return rows.map((h) => ({
      id: h.id,
      planId: h.iepPlanId,
      studentAliasId: planAliasById.get(h.iepPlanId) ?? null,
      fromTeacherUserId: h.fromTeacherUserId,
      fromTeacherNameAr: h.fromTeacherName,
      toTeacherUserId: h.toTeacherUserId,
      toTeacherNameAr: h.toTeacherName,
      handoverSummaryAr: h.handoverSummaryAr,
      continuityChecklist: h.reasonAr ? [h.reasonAr] : [],
      status: h.status,
      handedOverAtIso: toIsoDateString(h.createdAt),
    }));
  }, [spedHandoversQuery.data, spedPlans]);

  const kgObservations: KgChildObservationView[] = useMemo(() => {
    const rows = kgListQuery.data?.observations ?? [];
    return rows.map((o) => {
      const indicators = Array.isArray(o.indicatorsJson) ? o.indicatorsJson : [];
      return {
        id: o.id,
        organizationId: o.organizationId,
        childAliasId: o.childAliasId,
        kgLevel: o.kgLevel,
        academicTerm: o.academicTerm,
        observationDateIso: o.observationDateIso,
        revision: o.revision,
        indicators,
        progress: computeKgSelsProgress(indicators),
        teacherSummaryAr: o.familySummaryNoteAr ?? null,
        updatedAtIso: toIsoDateString(o.updatedAt),
      };
    });
  }, [kgListQuery.data]);

  const giftedRecords: GiftedNominationCareView[] = useMemo(() => {
    const rows = giftedListQuery.data?.nominations ?? [];
    return rows.map((n) => ({
      id: n.id,
      organizationId: n.organizationId,
      studentAliasId: n.studentCode,
      gradeLabelAr: "مسار الموهوبين",
      opportunityKey: n.opportunityKey,
      opportunityTitleAr: n.opportunityTitle,
      status: n.nominationStatus as GiftedWorkflowStatus,
      awardLevel: parseAwardLevel(n.resultEventJson),
      carePlan: parseCarePlan(n.carePlanJson),
      updatedAtIso: toIsoDateString(n.updatedAt),
    }));
  }, [giftedListQuery.data]);

  // ── Live Mutations ──
  const createBehMut = trpc.specialistDeep.behCase.create.useMutation();
  const compBehMut = trpc.specialistDeep.behCase.recordCompensation.useMutation();
  const classifyAbsMut = trpc.specialistDeep.behCase.classifyAbsence.useMutation();
  const createSpedMut = trpc.specialistDeep.spedIep.createPlan.useMutation();
  const updateGoalMut = trpc.specialistDeep.spedIep.updateGoalProgress.useMutation();
  const handoverSpedMut = trpc.specialistDeep.spedIep.handoverPlanToTeacher.useMutation();
  const createKgMut = trpc.specialistDeep.kgObservation.create.useMutation();
  const updateKgMut = trpc.specialistDeep.kgObservation.updateWithRevision.useMutation();
  const createGiftedNomMut = trpc.specialistDeep.giftedCare.createNomination.useMutation();
  const createGiftedCareMut = trpc.specialistDeep.giftedCare.createCarePlan.useMutation();
  const transitionGiftedMut = trpc.specialistDeep.giftedCare.transitionNominationStatus.useMutation();

  function selectTabWithScroll(nextIndex: number) {
    const nextTab = SPECIALISTS_DEEP_TABS[nextIndex];
    if (!nextTab) return;
    setActiveTab(nextTab.id);
    const btn = tabButtonRefs.current[nextIndex];
    btn?.focus();
    btn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    const total = SPECIALISTS_DEEP_TABS.length;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      selectTabWithScroll((currentIndex + 1) % total);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      selectTabWithScroll((currentIndex - 1 + total) % total);
    } else if (e.key === "Home") {
      e.preventDefault();
      selectTabWithScroll(0);
    } else if (e.key === "End") {
      e.preventDefault();
      selectTabWithScroll(total - 1);
    }
  }

  async function handleCreateBehCase(payload: CreateBehCasePayload) {
    if (!activeOrgId) return;
    setBehAlert(null);
    try {
      await createBehMut.mutateAsync({
        organizationId: activeOrgId,
        studentAliasId: payload.studentAliasId,
        gradeCode: payload.gradeCode,
        gradeLabelAr: payload.gradeLabelAr,
        academicTerm: payload.academicTerm,
        track: payload.track,
        caseKind: payload.caseKind,
        violationDegree: payload.violationDegree,
        phenomenonCategory: payload.phenomenonCategory,
        absenceClassification: payload.absenceClassification,
        incidentDateIso: payload.incidentDateIso,
        weekdayIndex: payload.weekdayIndex,
        periodSlot: payload.periodSlot,
        deductedPoints: payload.deductedPoints,
        summaryAr: payload.summaryAr,
      });
      await Promise.all([behListQuery.refetch(), phenomenaQuery.refetch()]);
      toast.success("تم تسجيل الحالة في سجل 100+100 بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setBehAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleRecordCompensation(payload: RecordCompensationPayload) {
    if (!activeOrgId) return;
    setBehAlert(null);
    try {
      await compBehMut.mutateAsync({
        organizationId: activeOrgId,
        caseId: payload.caseId,
        compensationPoints: payload.points,
        programTitleAr: payload.programTitleAr,
        noteAr: payload.noteAr,
      });
      await Promise.all([behListQuery.refetch(), phenomenaQuery.refetch()]);
      toast.success("تم اعتماد نقاط التعويض السلوكي بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setBehAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleClassifyAbsence(payload: ClassifyAbsencePayload) {
    if (!activeOrgId) return;
    setBehAlert(null);
    try {
      await classifyAbsMut.mutateAsync({
        organizationId: activeOrgId,
        caseId: payload.caseId,
        classification: payload.classification,
        noteAr: payload.noteAr,
      });
      await Promise.all([behListQuery.refetch(), phenomenaQuery.refetch()]);
      toast.success("تم تصنيف حالة الغياب وفق لائحة 1447هـ.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setBehAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleCreateSpedPlan(payload: CreateSpedPlanPayload) {
    if (!activeOrgId) return;
    setSpedAlert(null);
    try {
      const bankByCode = new Map(SPED_IEP_GOAL_BANK.map((g) => [g.goalCode, g]));
      const goals = payload.goalCodes.map((code) => {
        const found = bankByCode.get(code) ?? SPED_IEP_GOAL_BANK[0];
        return {
          goalCode: found.goalCode,
          domainAr: found.domainAr,
          smartGoalAr: found.smartGoalAr,
          masteryCriterionPct: found.defaultMasteryPct,
          currentProgressPct: 0,
          status: "not_started" as const,
        };
      });
      const accommodations = Array.from(
        new Set(
          payload.goalCodes.flatMap((code) => bankByCode.get(code)?.suggestedAccommodationsAr ?? []),
        ),
      );
      await createSpedMut.mutateAsync({
        organizationId: activeOrgId,
        studentAliasId: payload.studentAliasId,
        gradeLabelAr: payload.gradeLabelAr,
        academicYear: payload.academicYear,
        supportCategory: payload.supportCategory,
        planTitleAr: `الخطة التربوية الفردية — ${payload.studentAliasId}`,
        baselineSummaryAr:
          payload.notesAr ??
          "تقييم قبلي شامل لأداء الطالب وتحديد التكييفات الصفية الداعمة دون تشخيص طبي.",
        goals,
        accommodations,
      });
      await spedPlansQuery.refetch();
      toast.success("تم إنشاء الخطة التربوية الفردية (SPED-IEP) بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setSpedAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleUpdateSpedGoal(payload: UpdateSpedGoalProgressPayload) {
    if (!activeOrgId) return;
    setSpedAlert(null);
    try {
      await updateGoalMut.mutateAsync({
        organizationId: activeOrgId,
        planId: payload.planId,
        goalCode: payload.goalCode,
        currentProgressPct: payload.currentProgressPct,
        status: payload.status,
        sessionNoteAr: payload.lastSessionNoteAr,
      });
      await spedPlansQuery.refetch();
      toast.success("تم تحديث نسبة إتقان الهدف بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setSpedAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleHandoverSpedPlan(payload: HandoverSpedPlanPayload) {
    if (!activeOrgId) return;
    setSpedAlert(null);
    try {
      await handoverSpedMut.mutateAsync({
        organizationId: activeOrgId,
        planId: payload.planId,
        toTeacherUserId: payload.toTeacherUserId,
        reasonAr:
          payload.continuityChecklist.join(" · ") || "نقل ملف الخطة لضمان الاستمرارية التربوية",
        handoverSummaryAr: payload.handoverSummaryAr,
      });
      await Promise.all([spedPlansQuery.refetch(), spedHandoversQuery.refetch()]);
      toast.success("تم نقل ملف الخطة التربوية الفردية (IEP) وتوثيقه في سجل التدقيق.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setSpedAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleCreateKgObservation(payload: CreateKgObservationPayload) {
    if (!activeOrgId) return;
    setKgConflictAlert(null);
    try {
      await createKgMut.mutateAsync({
        organizationId: activeOrgId,
        childAliasId: payload.childAliasId,
        kgLevel: payload.kgLevel,
        academicTerm: payload.academicTerm,
        unitTitleAr: "وحدة الأركان والتعلم المبكر (SELS)",
        observationDateIso: payload.observationDateIso,
        indicators: payload.indicators,
        familySummaryNoteAr: payload.teacherSummaryAr,
      });
      await kgListQuery.refetch();
      toast.success("تم حفظ بطاقة الملاحظة النمائية (OBS-CHILD SELS) بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setKgConflictAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleUpdateKgObservation(payload: UpdateKgObservationPayload) {
    if (!activeOrgId) return;
    setKgConflictAlert(null);
    try {
      await updateKgMut.mutateAsync({
        organizationId: activeOrgId,
        observationId: payload.observationId,
        expectedRevision: payload.expectedRevision,
        indicators: payload.indicators,
        familySummaryNoteAr: payload.teacherSummaryAr,
      });
      await kgListQuery.refetch();
      toast.success("تم تحديث الملاحظة النمائية ورفع رقم الإصدار بأمان.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setKgConflictAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleCreateGiftedCarePlan(payload: CreateGiftedCarePlanPayload) {
    if (!activeOrgId) return;
    setGiftedAlert(null);
    try {
      const nom = await createGiftedNomMut.mutateAsync({
        organizationId: activeOrgId,
        opportunityKey: payload.opportunityKey,
        opportunityTitle: payload.opportunityTitleAr,
        studentCode: payload.studentAliasId,
      });
      await createGiftedCareMut.mutateAsync({
        organizationId: activeOrgId,
        nominationId: nom.nomination.id,
        talentDomainAr: payload.talentDomainAr,
        mentorNameAr: payload.mentorNameAr,
        enrichmentProgramAr: payload.enrichmentProgramAr,
        projectTitleAr: payload.projectTitleAr,
        milestonesAr: payload.milestonesAr,
      });
      await giftedListQuery.refetch();
      toast.success("تم حفظ الترشيح وخطة الرعاية الإثرائية بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setGiftedAlert(info);
      toast.error(info.titleAr);
    }
  }

  async function handleTransitionGiftedStatus(payload: TransitionGiftedStatusPayload) {
    if (!activeOrgId) return;
    setGiftedAlert(null);
    try {
      await transitionGiftedMut.mutateAsync({
        organizationId: activeOrgId,
        nominationId: payload.recordId,
        nextStatus: payload.nextStatus,
        awardLevel: payload.awardLevel,
      });
      await giftedListQuery.refetch();
      toast.success("تم تحديث مرحلة الموهوب بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setGiftedAlert(info);
      toast.error(info.titleAr);
    }
  }

  const liveDocsCount = SMART_DOCUMENTS_CATALOG_BATCH1.length;

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="specialists-deep-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  منظومة التخصصات المتقدمة — SERS v8.2-S13
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                  {formatS13Number(liveDocsCount, numeralMode)} / {formatS13Number(136, numeralMode)} وثيقة ذكية حية (100%)
                </span>
              </div>

              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                التوجيه الطلابي والتربية الخاصة والطفولة المبكرة والموهوبون — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                {formatS13Text(
                  "دفتر السلوك والمواظبة 100+100 والإنذار المبكر وخريطة الظواهر المجهولة (KS-13)، بنك أهداف SPED-IEP ونقل الملف بين المعلمين، رياض الأطفال SELS بقفل التزامن 409، ورعاية الموهوبين المتقدمة.",
                  numeralMode,
                )}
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
                    onChange={(e) => {
                      setSelectedOrgId(Number(e.target.value) || undefined);
                      setBehAlert(null);
                      setSpedAlert(null);
                      setKgConflictAlert(null);
                      setGiftedAlert(null);
                    }}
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

          {/* Live Hero KPI Ribbon */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4">
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">حالات السلوك 100+100</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatS13Number(behCases.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">خطط SPED-IEP النشطة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatS13Number(spedPlans.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">ملاحظات SELS للطفولة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatS13Number(kgObservations.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">الوثائق الذكية الحية</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatS13Number(liveDocsCount, numeralMode)} / {formatS13Number(136, numeralMode)}
              </p>
            </div>
          </div>

          <nav
            aria-label="روابط سريعة للتخصصات والنشاط وسفير الثقافة"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/activity-culture"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#F3DFA2] px-3 text-[#0A4A38] transition hover:bg-[#f7e8b9]"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              النشاط الطلابي (10%) والتطوع (40س) وسفير الثقافة
            </Link>
            <Link
              href="/modules/specialist"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              وحدات المختصين الأساسية
            </Link>
            <Link
              href="/official-forms"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              مكتبة الوثائق الذكية ({formatS13Number(liveDocsCount, numeralMode)})
            </Link>
          </nav>
        </header>

        {needsSchoolSelection && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-black text-amber-950"
          >
            لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه لعزل سجلات المختصين والقاصرين وفق PDPL.
          </section>
        )}

        {!orgsQuery.isLoading && orgs.length === 0 && (
          <section
            role="status"
            className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-700"
          >
            <p className="font-bold text-slate-950">لا توجد مدرسة مرتبطة بحسابك حاليًا.</p>
            <p className="mt-1 text-xs text-slate-600">
              يمكنك إنشاء مدرستك أو قبول دعوة العضوية من{" "}
              <Link href="/account" className="font-bold text-[#0D5C46] underline">
                صفحة الحساب والمدرسة
              </Link>
              .
            </p>
          </section>
        )}

        {/* 5 Keyboard-Accessible Single-Row Scrollable RTL Tabs (WCAG 1.4.1 non-color underline) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="أقسام منظومة التخصصات المتقدمة"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {SPECIALISTS_DEEP_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`specialists-deep-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`specialists-deep-tab-${tab.id}`}
                  onClick={() => selectTabWithScroll(idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`relative inline-flex min-h-11 shrink-0 [scroll-snap-align:start] items-center gap-2 rounded-xl px-3.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs after:absolute after:inset-x-2 after:bottom-0 after:border-b-[3px] after:border-[#F3DFA2]"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-[#0D5C46]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${isSelected ? "text-[#F3DFA2]" : "text-slate-500"}`}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">{formatS13Text(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`specialists-deep-panel-${activeTab}`}
          aria-labelledby={`specialists-deep-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "behavior-early-warning" && (
            <BehCaseEarlyWarningTab
              cases={behCases}
              earlyWarnings={earlyWarnings}
              phenomenaMap={phenomenaQuery.data?.phenomenaMap ?? null}
              errorAlert={behAlert}
              numeralMode={numeralMode}
              isCreating={createBehMut.isPending}
              isCompensating={compBehMut.isPending}
              isClassifying={classifyAbsMut.isPending}
              onCreateCase={handleCreateBehCase}
              onRecordCompensation={handleRecordCompensation}
              onClassifyAbsence={handleClassifyAbsence}
              onDismissAlert={() => setBehAlert(null)}
            />
          )}

          {activeTab === "sped-iep-bank" && (
            <SpedIepGoalBankTab
              plans={spedPlans}
              handovers={spedHandovers}
              activeTeachers={activeTeachers}
              errorAlert={spedAlert}
              numeralMode={numeralMode}
              isCreatingPlan={createSpedMut.isPending}
              isUpdatingGoal={updateGoalMut.isPending}
              isHandingOver={handoverSpedMut.isPending}
              onCreatePlan={handleCreateSpedPlan}
              onUpdateGoalProgress={handleUpdateSpedGoal}
              onHandoverPlan={handleHandoverSpedPlan}
              onDismissAlert={() => setSpedAlert(null)}
            />
          )}

          {activeTab === "kg-sels" && (
            <KgSelsObservationTab
              observations={kgObservations}
              conflictAlert={kgConflictAlert}
              numeralMode={numeralMode}
              isCreating={createKgMut.isPending}
              isUpdating={updateKgMut.isPending}
              isReloadingConflict={isReloadingKg}
              onCreateObservation={handleCreateKgObservation}
              onUpdateObservation={handleUpdateKgObservation}
              onReloadFromServer={async () => {
                setIsReloadingKg(true);
                try {
                  await kgListQuery.refetch();
                  setKgConflictAlert(null);
                } finally {
                  setIsReloadingKg(false);
                }
              }}
              onDismissConflict={() => setKgConflictAlert(null)}
            />
          )}

          {activeTab === "gifted-care" && (
            <GiftedCareWorkflowTab
              records={giftedRecords}
              errorAlert={giftedAlert}
              numeralMode={numeralMode}
              isCreating={createGiftedNomMut.isPending || createGiftedCareMut.isPending}
              isTransitioning={transitionGiftedMut.isPending}
              onCreateCarePlan={handleCreateGiftedCarePlan}
              onTransitionStatus={handleTransitionGiftedStatus}
              onDismissAlert={() => setGiftedAlert(null)}
            />
          )}

          {activeTab === "smart-docs-136" && (
            <SmartDocs136MilestoneTab numeralMode={numeralMode} />
          )}
        </div>
      </div>
    </main>
  );
}

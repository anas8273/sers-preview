/**
 * SERS v8.1-S7 (`SCH-HEALTH`) — Complete Luxury Saudi RTL School Health Workspace (`/support/health`)
 *
 * 7 Keyboard-Accessible Tabs (RTL ArrowLeft / ArrowRight / Home / End):
 *   1. نظرة عامة والأنماط (PDPL) — Anonymized KPIs, 7d/72h pattern alerts, expiring HLT-INV, overdue 3d PHC
 *   2. حملة الـ 16 حالة QR والشارات — QR campaign builder, poster PDF, zero-diagnosis safety badges, audited clinical vault
 *   3. العيادة وإحالات المركز الصحي — Clinic visit log (`medicationConsentVerified`), 3-day SLA PHC referrals
 *   4. المقصف (م ن 107) والتصعيد — Interactive 32-item MoE `م ن 107`, live score %, automatic `SAFE-LOG` escalation & PDF
 *   5. جرد العيادة (HLT-INV) — Batch expiry tracking, visual lock & `409 CONFLICT` handler, restock/dispense
 *   6. الخطة المشتركة 1448هـ (KS-07) — 25 named programs, Vaccination QR & consents, 5 Committee Minutes, 1-click 11s PDF
 *   7. الوثائق الـ 14 وشواهد المعايير الـ 14 — Direct launch links to all 14 live SERS-HLT-* docs + 14 ETEC standards table
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Activity,
  Award,
  Building2,
  ClipboardList,
  HeartPulse,
  Package,
  QrCode,
  ShieldCheck,
  Stethoscope,
  UtensilsCrossed,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type {
  CanteenChecklistEntry,
  ClinicVisitComplaint,
  ClinicVisitDisposition,
  ClinicVisitSeverity,
  ClinicVisitSourceModule,
  HealthCommitteeMinuteCode,
  HealthConditionId,
  HealthQrCampaignType,
  JointPlanProgramStatus,
  PhcReferralStatus,
} from "@shared/school-health-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { isTrpcConflictError, extractConflictMessage } from "@/lib/conflict-recovery";
import { HealthOverviewTab } from "@/components/health/HealthOverviewTab";
import { HealthIntakeBadgesTab } from "@/components/health/HealthIntakeBadgesTab";
import { HealthClinicReferralsTab } from "@/components/health/HealthClinicReferralsTab";
import { HealthCanteenTab } from "@/components/health/HealthCanteenTab";
import { HealthInventoryTab } from "@/components/health/HealthInventoryTab";
import { HealthJointPlanTab } from "@/components/health/HealthJointPlanTab";
import { HealthDocsStandardsTab } from "@/components/health/HealthDocsStandardsTab";
import {
  downloadHealthPdfBase64,
  formatHealthNumber,
  formatHealthText,
} from "@/components/health/health-formatters";
import type {
  CanteenInspectionView,
  ClinicVisitView,
  ClinicalCaseView,
  CommitteeMinuteView,
  HealthInventoryItemView,
  HealthOverviewView,
  HealthQrCampaignView,
  HealthStandardReadinessView,
  JointPlanProgramView,
  PhcReferralView,
  RevealedIdentityView,
  SafetyBadgeView,
  SchoolHealthTabId,
  VaccinationConsentView,
} from "@/components/health/health-ui-types";

export interface SchoolHealthTabDef {
  readonly id: SchoolHealthTabId;
  readonly labelAr: string;
  readonly shortLabelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const SCHOOL_HEALTH_TABS: readonly SchoolHealthTabDef[] = [
  {
    id: "overview",
    labelAr: "نظرة عامة والأنماط (PDPL)",
    shortLabelAr: "نظرة عامة",
    icon: Activity,
  },
  {
    id: "intake-badges",
    labelAr: "حملة الـ 16 حالة QR والشارات",
    shortLabelAr: "الـ 16 حالة والشارات",
    icon: QrCode,
  },
  {
    id: "clinic-referrals",
    labelAr: "العيادة وإحالات المركز الصحي",
    shortLabelAr: "العيادة والإحالات",
    icon: Stethoscope,
  },
  {
    id: "canteen",
    labelAr: "المقصف (م ن 107) والتصعيد",
    shortLabelAr: "المقصف م ن 107",
    icon: UtensilsCrossed,
  },
  {
    id: "inventory",
    labelAr: "جرد العيادة (HLT-INV)",
    shortLabelAr: "جرد العيادة",
    icon: Package,
  },
  {
    id: "joint-plan",
    labelAr: "الخطة المشتركة 1448هـ (KS-07)",
    shortLabelAr: "الخطة 1448هـ",
    icon: ClipboardList,
  },
  {
    id: "docs-standards",
    labelAr: "الوثائق الـ 14 وشواهد المعايير الـ 14",
    shortLabelAr: "الوثائق والمعايير",
    icon: Award,
  },
] as const;

const ACADEMIC_YEAR_LABEL = "1448هـ";

export default function SchoolHealthPage() {
  const [activeTab, setActiveTab] = useState<SchoolHealthTabId>("overview");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [revealedIdentities, setRevealedIdentities] = useState<
    Record<number, RevealedIdentityView>
  >({});
  const [expiryConflictError, setExpiryConflictError] = useState<string | null>(null);
  const [downloadingPosterCampaignId, setDownloadingPosterCampaignId] = useState<number | null>(null);
  const [downloadingInspectionId, setDownloadingInspectionId] = useState<number | null>(null);
  const [downloadingMinuteCode, setDownloadingMinuteCode] = useState<string | null>(null);
  const [revealingAliasId, setRevealingAliasId] = useState<number | null>(null);
  const [savingProgramCode, setSavingProgramCode] = useState<string | null>(null);
  const [busyInventoryItemId, setBusyInventoryItemId] = useState<number | null>(null);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title = "منظومة الصحة المدرسية والعيادة (SCH-HEALTH) | منصة سيرس SERS";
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

  // Live Queries
  const overviewQuery = trpc.schoolHealth.overview.useQuery(
    { organizationId: activeOrgId ?? 0, academicYearLabel: ACADEMIC_YEAR_LABEL },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const campaignsQuery = trpc.schoolHealth.listQrCampaigns.useQuery(
    { organizationId: activeOrgId ?? 0 },
    {
      enabled: hasOrg && (activeTab === "intake-badges" || activeTab === "joint-plan"),
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const safetyBadgesQuery = trpc.schoolHealth.listSafetyBadges.useQuery(
    { organizationId: activeOrgId ?? 0 },
    {
      enabled: hasOrg && activeTab === "intake-badges",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const clinicalCasesQuery = trpc.schoolHealth.listClinicalCases.useQuery(
    { organizationId: activeOrgId ?? 0 },
    {
      enabled: hasOrg && activeTab === "intake-badges",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const aliasesQuery = trpc.schoolHealth.listStudentAliases.useQuery(
    { organizationId: activeOrgId ?? 0 },
    {
      enabled: hasOrg && activeTab === "clinic-referrals",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const clinicVisitsQuery = trpc.schoolHealth.listClinicVisits.useQuery(
    { organizationId: activeOrgId ?? 0, limit: 50 },
    {
      enabled: hasOrg && activeTab === "clinic-referrals",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const phcReferralsQuery = trpc.schoolHealth.listPhcReferrals.useQuery(
    { organizationId: activeOrgId ?? 0 },
    {
      enabled: hasOrg && activeTab === "clinic-referrals",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const canteenQuery = trpc.schoolHealth.listCanteenInspections.useQuery(
    { organizationId: activeOrgId ?? 0, limit: 30 },
    {
      enabled: hasOrg && activeTab === "canteen",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const inventoryQuery = trpc.schoolHealth.listInventory.useQuery(
    { organizationId: activeOrgId ?? 0 },
    {
      enabled: hasOrg && activeTab === "inventory",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const jointPlanQuery = trpc.schoolHealth.listJointPlan.useQuery(
    { organizationId: activeOrgId ?? 0, academicYearLabel: ACADEMIC_YEAR_LABEL },
    {
      enabled: hasOrg && activeTab === "joint-plan",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const vaccinationConsentsQuery = trpc.schoolHealth.listVaccinationConsents.useQuery(
    { organizationId: activeOrgId ?? 0 },
    {
      enabled: hasOrg && activeTab === "joint-plan",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const committeeMinutesQuery = trpc.schoolHealth.listCommitteeMinutes.useQuery(
    { organizationId: activeOrgId ?? 0, academicYearLabel: ACADEMIC_YEAR_LABEL },
    {
      enabled: hasOrg && activeTab === "joint-plan",
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  // Mutations
  const createCampaignMut = trpc.schoolHealth.createQrCampaign.useMutation();
  const revealIdentityMut = trpc.schoolHealth.revealStudentIdentity.useMutation();
  const logClinicVisitMut = trpc.schoolHealth.logClinicVisit.useMutation();
  const createPhcReferralMut = trpc.schoolHealth.createPhcReferral.useMutation();
  const updatePhcReferralMut = trpc.schoolHealth.updatePhcReferralStatus.useMutation();
  const submitCanteenMut = trpc.schoolHealth.submitCanteenInspection.useMutation();
  const addInventoryMut = trpc.schoolHealth.addInventoryItem.useMutation();
  const restockInventoryMut = trpc.schoolHealth.restockInventory.useMutation();
  const dispenseInventoryMut = trpc.schoolHealth.dispenseInventory.useMutation();
  const seedJointPlanMut = trpc.schoolHealth.seedJointPlan25.useMutation();
  const updateJointPlanMut = trpc.schoolHealth.updateJointPlanProgram.useMutation();
  const saveMinuteMut = trpc.schoolHealth.saveCommitteeMinute.useMutation();
  const exportKs07PdfMut = trpc.schoolHealth.exportElevenSecondReportPdf.useMutation();
  const exportCanteenPdfMut = trpc.schoolHealth.exportCanteen107Pdf.useMutation();
  const exportMinutePdfMut = trpc.schoolHealth.exportCommitteeMinutePdf.useMutation();
  const exportQrPosterPdfMut = trpc.schoolHealth.exportQrPosterPdf.useMutation();

  // Normalized View Models
  const overviewView: HealthOverviewView = useMemo(() => {
    const data = overviewQuery.data;
    const s = data?.summary;
    return {
      organizationName: data?.schoolName ?? activeOrgName,
      totalStudentAliases: s?.totalStudentAliases ?? 0,
      activeSafetyBadgesCount: s?.activeSafetyBadgesCount ?? 0,
      peExemptionBadgesCount: (s?.peExemptionCount ?? 0) + (s?.peModifiedCount ?? 0),
      clinicVisitsLast7Days: s?.clinicVisitsLast7DaysCount ?? 0,
      clinicVisitsTotal: s?.clinicVisitsTotalCount ?? 0,
      activePatternAlertsCount: s?.activePatternAlertsCount ?? 0,
      overduePhcReferralsCount: s?.overduePhcReferralsCount ?? 0,
      openPhcReferralsCount: Math.max(
        0,
        (s?.totalPhcReferralsCount ?? 0) - (s?.closedOrRepliedPhcCount ?? 0),
      ),
      latestCanteenScorePercent: s?.canteenLatestScorePercent ?? null,
      canteenEscalatedCount: s?.canteenEscalatedCount ?? 0,
      expiringInventoryCount: s?.expiringInventorySoonCount ?? 0,
      expiredInventoryCount: s?.expiredInventoryCount ?? 0,
      jointPlanCompletedCount: s?.jointPlanCompletedCount ?? 0,
      jointPlanTotalCount: s?.jointPlanTotal ?? 25,
      vaccinationConsentsCount: s?.vaccinationConsentsCount ?? 0,
      committeeMinutesApprovedCount: s?.committeeMinutesApprovedCount ?? 0,
      standardsReadyCount: s?.standardsReadyCount ?? 0,
      standardsTotalCount: s?.standardsTotal ?? 14,
      patternAlerts: (data?.activeAlerts ?? []).map((a) => ({
        id: a.id,
        alertType:
          a.category === "infectious_cluster"
            ? "CLUSTER_ALERT_INFECTIOUS"
            : a.category === "canteen_escalation"
              ? "CANTEEN_ESCALATION"
              : a.category === "inventory_expiry"
                ? "EXPIRING_INVENTORY"
                : a.category === "phc_overdue"
                  ? "OVERDUE_PHC"
                  : "PATTERN_ALERT_MEDICAL",
        severity: a.severity,
        titleAr: a.titleAr,
        messageAr: a.summaryAr,
      })),
      anonymousCanteenNotices: data?.anonymousCanteenNotices ?? [],
    };
  }, [overviewQuery.data, activeOrgName]);

  const campaignViews: HealthQrCampaignView[] = useMemo(
    () =>
      (campaignsQuery.data ?? []).map((c) => ({
        id: c.id,
        title: c.titleAr,
        campaignType: c.campaignType,
        publicToken: c.publicToken,
        isActive: c.isActive && !c.isExpired,
        expiresAt: c.expiresAt ? new Date(c.expiresAt).toISOString() : null,
        submissionsCount: c.submissionsCount,
        createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
      })),
    [campaignsQuery.data],
  );

  const safetyBadgeViews: SafetyBadgeView[] = useMemo(
    () =>
      (safetyBadgesQuery.data ?? []).map((b) => ({
        id: b.id,
        studentAliasId: b.studentAliasId,
        studentAliasCode: b.aliasCode,
        grade: b.grade,
        section: b.section,
        sourceModuleCode: b.sourceModuleCode,
        badgeCategory: b.badgeCategory,
        safeActionGuidanceAr: b.safeActionGuidanceAr,
        peExemptionLevel: b.peExemptionLevel,
        isActive: b.isActive,
      })),
    [safetyBadgesQuery.data],
  );

  const clinicalCaseViews: ClinicalCaseView[] = useMemo(
    () =>
      (clinicalCasesQuery.data ?? []).map((c) => ({
        id: c.id,
        studentAliasId: c.studentAliasId,
        studentAliasCode: c.aliasCode,
        grade: c.grade,
        section: c.section,
        conditionCodes: (c.conditionCodesJson ?? []) as HealthConditionId[],
        severity: c.severity,
        triageStatus: c.triageStatus,
        emergencyProtocolText: c.emergencyProtocolAr ?? null,
        medicationName: c.medicationNameAr ?? null,
        hasMedicationAtSchool: c.hasMedicationAtSchool,
        requestsPeExemption: c.requestsPeExemption,
        createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
      })),
    [clinicalCasesQuery.data],
  );

  const canAccessClinicalVault = !clinicalCasesQuery.isError;

  const aliasOptions = useMemo(
    () =>
      (aliasesQuery.data ?? []).map((a) => ({
        id: a.id,
        studentAliasCode: a.aliasCode,
        grade: a.grade,
        section: a.section,
      })),
    [aliasesQuery.data],
  );

  const clinicVisitViews: ClinicVisitView[] = useMemo(
    () =>
      (clinicVisitsQuery.data ?? []).map((v) => ({
        id: v.id,
        studentAliasId: v.studentAliasId,
        studentAliasCode: v.aliasCode,
        grade: v.grade,
        section: v.section,
        sourceModule: v.sourceModule,
        complaintCategory: v.complaintCategory,
        severity: v.severity,
        firstAidAction: v.firstAidActionAr ?? "ملاحظة وإسعاف أولي",
        medicationDispensed: v.medicationDispensedAr ?? null,
        medicationConsentVerified: v.medicationConsentVerified,
        disposition: v.disposition,
        guardianNotified: Boolean(v.guardianNotifiedAt),
        triggeredAlerts: Array.isArray(v.triggeredAlertsJson) ? v.triggeredAlertsJson : [],
        visitedAt: v.visitedAt ? new Date(v.visitedAt).toISOString() : new Date().toISOString(),
      })),
    [clinicVisitsQuery.data],
  );

  const phcReferralViews: PhcReferralView[] = useMemo(
    () =>
      (phcReferralsQuery.data ?? []).map((r) => ({
        id: r.id,
        referralCode: r.referralCode,
        studentAliasId: r.studentAliasId,
        studentAliasCode: r.aliasCode,
        clinicVisitId: r.clinicVisitId ?? null,
        phcCenterName: r.phcCenterNameAr,
        reasonSummary: r.reasonSummaryAr,
        issuedAt: r.issuedAt ? new Date(r.issuedAt).toISOString() : new Date().toISOString(),
        dueFollowUpAt: r.dueFollowUpAt
          ? new Date(r.dueFollowUpAt).toISOString()
          : new Date().toISOString(),
        status: r.status,
        isOverdue: r.isOverdue,
        phcReplySummary: r.feedbackSummaryAr ?? null,
        resultedInPeExemption: r.resultedInPeExemption,
      })),
    [phcReferralsQuery.data],
  );

  const canteenInspectionViews: CanteenInspectionView[] = useMemo(
    () =>
      (canteenQuery.data?.inspections ?? []).map((insp) => ({
        id: insp.id,
        inspectionDate: insp.inspectionDate,
        operatorName: insp.operatorNameAr ?? "مشغل المقصف المدرسي",
        scorePercent: insp.scorePercent,
        criticalFailuresCount: insp.criticalFailuresCount,
        consecutiveFailCount: insp.consecutiveFailCount,
        escalationStatus: insp.escalationStatus,
        linkedSafeLogRecordId: insp.linkedSafeLogRecordId ?? null,
        operatorAcknowledged: insp.operatorAcknowledged,
        checklistItems: Array.isArray(insp.checklistItemsJson) ? insp.checklistItemsJson : [],
        createdAt: insp.createdAt
          ? new Date(insp.createdAt).toISOString()
          : new Date().toISOString(),
      })),
    [canteenQuery.data],
  );

  const inventoryViews: HealthInventoryItemView[] = useMemo(
    () =>
      (inventoryQuery.data ?? []).map((item) => ({
        id: item.id,
        itemNameAr: item.itemNameAr,
        skuCode: item.itemCode,
        unitLabelAr: item.unitAr,
        totalQty: item.totalQty,
        minStockThreshold: item.minStockThreshold,
        locationLabel: item.locationLabelAr ?? null,
        nearestExpiryDate: item.nearestExpiryIso ?? null,
        batches: Array.isArray(item.batchesJson) ? item.batchesJson : [],
        hasExpiredBatch: item.isExpired,
        hasExpiringSoonBatch: item.isExpiringSoon,
      })),
    [inventoryQuery.data],
  );

  const jointPlanViews: JointPlanProgramView[] = useMemo(
    () =>
      (jointPlanQuery.data?.programs ?? []).map((p) => ({
        id: p.id,
        programCode: p.programCode,
        ordinal: p.ordinal,
        titleAr: p.titleAr,
        domainAr: p.domainAr,
        targetGroupAr: p.targetGroupAr,
        recommendedTerm: p.termLabel,
        status: p.status,
        targetBeneficiaries: p.targetCount,
        reachedBeneficiaries: p.reachedCount,
        preScorePercent: p.preScorePercent ?? null,
        postScorePercent: p.postScorePercent ?? null,
        impactNotesAr: p.impactSummaryAr ?? null,
        linkedStandardCodes: Array.isArray(p.linkedStandardsJson) ? p.linkedStandardsJson : [],
      })),
    [jointPlanQuery.data],
  );

  const vaccinationConsentViews: VaccinationConsentView[] = useMemo(
    () =>
      (vaccinationConsentsQuery.data?.consents ?? []).map((c) => ({
        id: c.id,
        campaignId: c.campaignId,
        studentAliasCode: c.aliasCode,
        grade: c.grade,
        section: c.section,
        vaccineNameAr: c.vaccineNameAr,
        decision: c.decision,
        guardianNotesAr: c.guardianNoteAr ?? null,
        submittedAt: c.submittedAt
          ? new Date(c.submittedAt).toISOString()
          : new Date().toISOString(),
      })),
    [vaccinationConsentsQuery.data],
  );

  const committeeMinuteViews: CommitteeMinuteView[] = useMemo(
    () =>
      (committeeMinutesQuery.data?.minutes ?? []).map((m) => ({
        id: m.id,
        minuteCode: m.minuteCode as HealthCommitteeMinuteCode,
        titleAr: m.titleAr,
        meetingDate: m.meetingDate,
        status: m.status,
        attendees: Array.isArray(m.attendeesJson) ? m.attendeesJson : [],
        agendaItems: Array.isArray(m.agendaItemsJson) ? m.agendaItemsJson : [],
        decisions: Array.isArray(m.decisionsJson) ? m.decisionsJson : [],
        verifyCode: m.verifyCode ?? null,
      })),
    [committeeMinutesQuery.data],
  );

  const standardsReadinessViews: HealthStandardReadinessView[] = useMemo(
    () =>
      (overviewQuery.data?.standardsReadiness ?? []).map((st) => ({
        ordinal: st.ordinal,
        standardCode: st.standardCode,
        titleAr: st.titleAr,
        weightPct: st.weightPct,
        etecIndicatorCodes: st.etecIndicatorCodes,
        smartDocCodes: st.smartDocCodes,
        automatedEvidenceSourceAr: st.automatedEvidenceSourceAr,
        isHealthSpecialized: st.isHealthSpecialized,
        evidenceCount: st.evidenceCount,
        readinessStatus: st.isReady ? "ready" : "pending",
      })),
    [overviewQuery.data],
  );

  // Handlers
  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) {
    let nextIdx: number | null = null;
    if (e.key === "ArrowLeft") nextIdx = (currentIdx + 1) % SCHOOL_HEALTH_TABS.length;
    else if (e.key === "ArrowRight")
      nextIdx = (currentIdx - 1 + SCHOOL_HEALTH_TABS.length) % SCHOOL_HEALTH_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = SCHOOL_HEALTH_TABS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const target = SCHOOL_HEALTH_TABS[nextIdx]!;
      setActiveTab(target.id);
      tabButtonRefs.current[nextIdx]?.focus();
    }
  }

  async function handleExportElevenSecondReport() {
    if (!activeOrgId) return;
    try {
      const res = await exportKs07PdfMut.mutateAsync({
        organizationId: activeOrgId,
        academicYearLabel: ACADEMIC_YEAR_LABEL,
      });
      downloadHealthPdfBase64(res.pdfBase64, res.filename);
      toast.success(
        `تم توليد تقرير الصحة الشامل PDF خلال ${(res.elapsedMs / 1000).toFixed(2)} ثانية (خالي تمامًا من التشخيصات وفق PDPL).`,
      );
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر توليد تقرير الصحة الشامل.");
    }
  }

  async function handleCreateCampaign(input: {
    title: string;
    campaignType: HealthQrCampaignType;
    expiresInDays: number;
  }) {
    if (!activeOrgId) return;
    try {
      await createCampaignMut.mutateAsync({
        organizationId: activeOrgId,
        campaignType: input.campaignType,
        titleAr: input.title,
        academicYearLabel: ACADEMIC_YEAR_LABEL,
        expiresInDays: input.expiresInDays,
      });
      toast.success("تم إنشاء حملة QR بنجاح.");
      await Promise.all([campaignsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إنشاء حملة QR.");
    }
  }

  async function handleDownloadQrPosterPdf(campaignId: number) {
    if (!activeOrgId) return;
    setDownloadingPosterCampaignId(campaignId);
    try {
      const res = await exportQrPosterPdfMut.mutateAsync({
        organizationId: activeOrgId,
        campaignId,
        baseOrigin:
          typeof window !== "undefined" && window.location?.origin
            ? window.location.origin
            : undefined,
      });
      downloadHealthPdfBase64(res.pdfBase64, res.filename);
      toast.success("تم تنزيل ملصق رمز QR للطباعة بصيغة PDF.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تنزيل ملصق QR.");
    } finally {
      setDownloadingPosterCampaignId(null);
    }
  }

  function handleCopyLink(url: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
      toast.success("تم نسخ رابط ولي الأمر إلى الحافظة.");
    }
  }

  async function handleRevealIdentity(studentAliasId: number, reasonAr: string) {
    if (!activeOrgId) return;
    setRevealingAliasId(studentAliasId);
    try {
      const res = await revealIdentityMut.mutateAsync({
        organizationId: activeOrgId,
        studentAliasId,
        reason: reasonAr,
      });
      setRevealedIdentities((prev) => ({
        ...prev,
        [studentAliasId]: {
          studentAliasId: res.studentAliasId,
          studentAliasCode: res.aliasCode,
          studentFullName: res.payload.studentFullName,
          guardianPhone: res.payload.guardianPhone,
          guardianName: res.payload.guardianName,
          emergencyContactPhone: res.payload.emergencyContactPhone,
          revealedAtIso: new Date().toISOString(),
        },
      }));
      toast.success("تم فك تشفير الهوية الطارئة وتوثيق الوصول في سجل التدقيق الأمني.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر كشف الهوية من الخزنة.");
    } finally {
      setRevealingAliasId(null);
    }
  }

  async function handleLogClinicVisit(input: {
    studentAliasId: number;
    sourceModule: ClinicVisitSourceModule;
    complaintCategory: ClinicVisitComplaint;
    severity: ClinicVisitSeverity;
    firstAidAction: string;
    medicationDispensed?: string;
    medicationConsentVerified: boolean;
    disposition: ClinicVisitDisposition;
    guardianNotified: boolean;
  }) {
    if (!activeOrgId) return;
    try {
      const res = await logClinicVisitMut.mutateAsync({
        organizationId: activeOrgId,
        studentAliasId: input.studentAliasId,
        sourceModule: input.sourceModule,
        complaintCategory: input.complaintCategory,
        severity: input.severity,
        firstAidActionAr: input.firstAidAction,
        medicationDispensedAr: input.medicationDispensed,
        medicationConsentVerified: input.medicationConsentVerified,
        disposition: input.disposition,
        guardianNotified: input.guardianNotified,
      });
      if (res.triggeredAlerts.length > 0) {
        toast.warning(`تم تسجيل الزيارة مع رصد ${res.triggeredAlerts.length} تنبيه نمط صحي تلقائي.`);
      } else {
        toast.success("تم تسجيل زيارة العيادة بنجاح.");
      }
      await Promise.all([clinicVisitsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تسجيل زيارة العيادة.");
    }
  }

  async function handleCreatePhcReferral(input: {
    studentAliasId: number;
    clinicVisitId?: number;
    phcCenterName: string;
    reasonSummary: string;
  }) {
    if (!activeOrgId) return;
    try {
      await createPhcReferralMut.mutateAsync({
        organizationId: activeOrgId,
        studentAliasId: input.studentAliasId,
        clinicVisitId: input.clinicVisitId,
        phcCenterNameAr: input.phcCenterName,
        reasonSummaryAr: input.reasonSummary,
      });
      toast.success("تم إصدار إحالة المركز الصحي وتفعيل مؤقت الـ 3 أيام عمل.");
      await Promise.all([phcReferralsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إصدار إحالة المركز الصحي.");
    }
  }

  async function handleUpdatePhcReferralStatus(input: {
    referralId: number;
    status: PhcReferralStatus;
    phcReplySummary?: string;
    resultedInPeExemption?: boolean;
  }) {
    if (!activeOrgId) return;
    try {
      await updatePhcReferralMut.mutateAsync({
        organizationId: activeOrgId,
        referralId: input.referralId,
        status: input.status,
        feedbackSummaryAr: input.phcReplySummary,
        resultedInPeExemption: input.resultedInPeExemption,
      });
      toast.success("تم تحديث حالة إحالة المركز الصحي.");
      await Promise.all([phcReferralsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تحديث حالة الإحالة.");
    }
  }

  async function handleSubmitCanteenInspection(input: {
    inspectionDate: string;
    operatorName: string;
    operatorAcknowledged: boolean;
    checklistItems: CanteenChecklistEntry[];
  }) {
    if (!activeOrgId) return;
    try {
      const res = await submitCanteenMut.mutateAsync({
        organizationId: activeOrgId,
        inspectionDate: input.inspectionDate,
        operatorNameAr: input.operatorName,
        operatorAcknowledged: input.operatorAcknowledged,
        checklistItems: input.checklistItems,
      });
      if (res.linkedSafeLogRecordId) {
        toast.warning(
          `تم اعتماد الجولة (${res.scorePercent}%) وتصعيدها تلقائيًا إلى سجل SAFE-LOG #${res.linkedSafeLogRecordId}.`,
        );
      } else {
        toast.success(`تم اعتماد جولة المقصف (م ن 107) بنسبة التزام ${res.scorePercent}%.`);
      }
      await Promise.all([canteenQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ جولة فحص المقصف.");
    }
  }

  async function handleDownloadCanteenPdf(inspectionId: number) {
    if (!activeOrgId) return;
    setDownloadingInspectionId(inspectionId);
    try {
      const res = await exportCanteenPdfMut.mutateAsync({
        organizationId: activeOrgId,
        inspectionId,
      });
      downloadHealthPdfBase64(res.pdfBase64, res.filename);
      toast.success("تم تنزيل تقرير فحص المقصف (م ن 107) بصيغة PDF.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تنزيل تقرير المقصف PDF.");
    } finally {
      setDownloadingInspectionId(null);
    }
  }

  async function handleAddInventoryItem(input: {
    itemNameAr: string;
    skuCode: string;
    unitLabelAr: string;
    minStockThreshold: number;
    locationLabel?: string;
    initialBatchNo: string;
    initialQty: number;
    initialExpiryDate: string;
  }) {
    if (!activeOrgId) return;
    try {
      await addInventoryMut.mutateAsync({
        organizationId: activeOrgId,
        itemCode: input.skuCode,
        itemNameAr: input.itemNameAr,
        unitAr: input.unitLabelAr,
        locationLabelAr: input.locationLabel || "العيادة المدرسية",
        minStockThreshold: input.minStockThreshold,
        batches: [
          {
            batchNo: input.initialBatchNo,
            qty: input.initialQty,
            expiryDate: input.initialExpiryDate,
          },
        ],
      });
      toast.success("تمت إضافة الصنف إلى جرد العيادة (HLT-INV).");
      await Promise.all([inventoryQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إضافة الصنف للجرد.");
    }
  }

  async function handleRestockInventory(input: {
    itemId: number;
    batchNo: string;
    qty: number;
    expiryDate: string;
  }) {
    if (!activeOrgId) return;
    setBusyInventoryItemId(input.itemId);
    try {
      await restockInventoryMut.mutateAsync({
        organizationId: activeOrgId,
        inventoryItemId: input.itemId,
        batchNo: input.batchNo,
        qty: input.qty,
        expiryDate: input.expiryDate,
        mode: "restock",
      });
      toast.success("تم توريد الدفعة الجديدة إلى جرد العيادة.");
      await Promise.all([inventoryQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر توريد الدفعة.");
    } finally {
      setBusyInventoryItemId(null);
    }
  }

  async function handleDisposeExpiredBatch(input: {
    itemId: number;
    batchNo: string;
    qty: number;
    expiryDate: string;
  }) {
    if (!activeOrgId) return;
    setBusyInventoryItemId(input.itemId);
    setExpiryConflictError(null);
    try {
      await restockInventoryMut.mutateAsync({
        organizationId: activeOrgId,
        inventoryItemId: input.itemId,
        batchNo: input.batchNo,
        qty: Math.max(1, input.qty),
        expiryDate: input.expiryDate,
        mode: "expired_disposal",
        noteAr: "إتلاف آمن لدفعة منتهية الصلاحية عبر لوحة جرد العيادة",
      });
      toast.success("تم توثيق إتلاف الدفعة المنتهية وعزلها بأمان من جرد العيادة.");
      await Promise.all([inventoryQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر توثيق إتلاف الدفعة المنتهية.");
    } finally {
      setBusyInventoryItemId(null);
    }
  }

  async function handleDispenseInventory(input: {
    itemId: number;
    batchNo: string;
    qty: number;
    reasonAr?: string;
  }) {
    if (!activeOrgId) return;
    setBusyInventoryItemId(input.itemId);
    setExpiryConflictError(null);
    try {
      await dispenseInventoryMut.mutateAsync({
        organizationId: activeOrgId,
        inventoryItemId: input.itemId,
        batchNo: input.batchNo,
        qty: input.qty,
        noteAr: input.reasonAr,
      });
      toast.success("تم صرف المستلزم الإسعافي من الجرد بنجاح.");
      await Promise.all([inventoryQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      if (isTrpcConflictError(err)) {
        const msg = extractConflictMessage(err);
        setExpiryConflictError(msg);
        toast.error(msg);
      } else {
        toast.error(err instanceof Error ? err.message : "تعذر الصرف من الجرد.");
      }
    } finally {
      setBusyInventoryItemId(null);
    }
  }

  async function handleSeedJointPlan25() {
    if (!activeOrgId) return;
    try {
      await seedJointPlanMut.mutateAsync({
        organizationId: activeOrgId,
        academicYearLabel: ACADEMIC_YEAR_LABEL,
      });
      toast.success("تمت تهيئة الـ 25 برنامجًا للخطة المشتركة 1448هـ بنجاح.");
      await Promise.all([jointPlanQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تهيئة برامج الخطة المشتركة.");
    }
  }

  async function handleUpdateProgram(input: {
    programCode: string;
    status: JointPlanProgramStatus;
    targetBeneficiaries: number;
    reachedBeneficiaries: number;
    preScorePercent?: number | null;
    postScorePercent?: number | null;
    impactNotesAr?: string | null;
  }) {
    if (!activeOrgId) return;
    setSavingProgramCode(input.programCode);
    try {
      // Ensure seeded if the program does not exist in DB yet
      let targetProgram = (jointPlanQuery.data?.programs ?? []).find(
        (p) => p.programCode === input.programCode,
      );
      if (!targetProgram) {
        const seeded = await seedJointPlanMut.mutateAsync({
          organizationId: activeOrgId,
          academicYearLabel: ACADEMIC_YEAR_LABEL,
        });
        targetProgram = seeded.programs.find((p) => p.programCode === input.programCode);
      }
      if (!targetProgram) return;

      await updateJointPlanMut.mutateAsync({
        organizationId: activeOrgId,
        programId: targetProgram.id,
        status: input.status,
        targetCount: input.targetBeneficiaries,
        reachedCount: input.reachedBeneficiaries,
        preScorePercent: input.preScorePercent ?? null,
        postScorePercent: input.postScorePercent ?? null,
        impactSummaryAr: input.impactNotesAr ?? null,
      });
      toast.success(`تم حفظ تحديث البرنامج ${input.programCode}.`);
      await Promise.all([jointPlanQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تحديث البرنامج.");
    } finally {
      setSavingProgramCode(null);
    }
  }

  async function handleSaveCommitteeMinute(minute: CommitteeMinuteView) {
    if (!activeOrgId) return;
    try {
      await saveMinuteMut.mutateAsync({
        organizationId: activeOrgId,
        academicYearLabel: ACADEMIC_YEAR_LABEL,
        minuteCode: minute.minuteCode,
        titleAr: minute.titleAr,
        meetingDate: minute.meetingDate,
        locationAr: "مقر المدرسة",
        attendees: minute.attendees,
        agendaItems: minute.agendaItems,
        decisions: minute.decisions,
        status: minute.status,
      });
      toast.success(`تم حفظ محضر لجنة الصحة المدرسية (${minute.minuteCode}).`);
      await Promise.all([committeeMinutesQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ المحضر.");
    }
  }

  async function handleDownloadCommitteeMinutePdf(minuteCode: HealthCommitteeMinuteCode) {
    if (!activeOrgId) return;
    const saved = committeeMinuteViews.find((m) => m.minuteCode === minuteCode);
    if (!saved?.id) {
      toast.error("احفظ المحضر أولًا لتوليد نسخته الرسمية PDF.");
      return;
    }
    setDownloadingMinuteCode(minuteCode);
    try {
      const res = await exportMinutePdfMut.mutateAsync({
        organizationId: activeOrgId,
        minuteId: saved.id,
      });
      downloadHealthPdfBase64(res.pdfBase64, res.filename);
      toast.success(`تم تنزيل المحضر الرسمي (${minuteCode}) بصيغة PDF.`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تنزيل المحضر PDF.");
    } finally {
      setDownloadingMinuteCode(null);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="school-health-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <HeartPulse className="h-3.5 w-3.5" aria-hidden="true" />
                  منظومة الصحة المدرسية الكاملة (SCH-HEALTH)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  حماية PDPL — صفر تسريب تشخيص
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                بوابة الموجه الصحي والعيادة المدرسية — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                حملة الـ {formatHealthNumber(16, numeralMode)} حالة عبر رمز QR، شارات السلامة الوقائية غير التشخيصية، سجل العيادة وإحالات المركز الصحي، فحص المقصف (م ن 107) والتصعيد الآلي لـ SAFE-LOG، جرد العيادة (HLT-INV)، والخطة المشتركة 1448هـ ({formatHealthNumber(25, numeralMode)} برنامجًا).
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
            aria-label="روابط سريعة لوحدات المدرسة"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/modules/specialist"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              وحدات المختصين ورعاية القاصرين
            </Link>
            <Link
              href="/school-hub"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              مركز إدارة المدرسة التنفيذي
            </Link>
            <Link
              href="/official-forms"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              استوديو الوثائق الذكية
            </Link>
          </nav>
        </header>

        {/* Explicit Multi-School Selection Guard */}
        {needsSchoolSelection && (
          <section
            role="status"
            aria-label="يلزم اختيار المدرسة"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs leading-6 text-amber-950"
          >
            <p className="font-black">
              لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه لعزل البيانات الصحية وفق PDPL.
            </p>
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

        {/* 7 Keyboard-Accessible Tabs */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="أقسام منظومة الصحة المدرسية"
            className="flex flex-wrap gap-1.5"
          >
            {SCHOOL_HEALTH_TABS.map((tab, idx) => {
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
                  id={`health-tab-${tab.id}`}
                  aria-selected={isSelected}
                  aria-controls={`health-panel-${tab.id}`}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`health-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B] ${
                    isSelected
                      ? "bg-[#0D5C46] text-white shadow-xs"
                      : "text-slate-700 hover:bg-emerald-50/70 hover:text-[#0D5C46]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${isSelected ? "text-[#F3DFA2]" : "text-slate-500"}`}
                    aria-hidden="true"
                  />
                  <span>{formatHealthText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`health-panel-${activeTab}`}
          aria-labelledby={`health-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "overview" && (
            <HealthOverviewTab
              overview={overviewView}
              numeralMode={numeralMode}
              isExportingReport={exportKs07PdfMut.isPending}
              onNavigateTab={setActiveTab}
              onExportElevenSecondReport={() => void handleExportElevenSecondReport()}
            />
          )}

          {activeTab === "intake-badges" && (
            <HealthIntakeBadgesTab
              campaigns={campaignViews}
              safetyBadges={safetyBadgeViews}
              clinicalCases={clinicalCaseViews}
              canAccessClinicalVault={canAccessClinicalVault}
              revealedIdentities={revealedIdentities}
              numeralMode={numeralMode}
              isCreatingCampaign={createCampaignMut.isPending}
              downloadingPosterCampaignId={downloadingPosterCampaignId}
              revealingAliasId={revealingAliasId}
              onCreateCampaign={handleCreateCampaign}
              onDownloadQrPosterPdf={handleDownloadQrPosterPdf}
              onCopyLink={handleCopyLink}
              onRevealIdentity={handleRevealIdentity}
            />
          )}

          {activeTab === "clinic-referrals" && (
            <HealthClinicReferralsTab
              studentAliases={aliasOptions}
              visits={clinicVisitViews}
              referrals={phcReferralViews}
              numeralMode={numeralMode}
              isLoggingVisit={logClinicVisitMut.isPending}
              isCreatingReferral={createPhcReferralMut.isPending}
              updatingReferralId={
                updatePhcReferralMut.isPending
                  ? (updatePhcReferralMut.variables?.referralId ?? null)
                  : null
              }
              onLogClinicVisit={handleLogClinicVisit}
              onCreatePhcReferral={handleCreatePhcReferral}
              onUpdatePhcReferralStatus={handleUpdatePhcReferralStatus}
            />
          )}

          {activeTab === "canteen" && (
            <HealthCanteenTab
              inspections={canteenInspectionViews}
              numeralMode={numeralMode}
              isSubmitting={submitCanteenMut.isPending}
              downloadingInspectionId={downloadingInspectionId}
              onSubmitInspection={handleSubmitCanteenInspection}
              onDownloadCanteenPdf={handleDownloadCanteenPdf}
            />
          )}

          {activeTab === "inventory" && (
            <HealthInventoryTab
              items={inventoryViews}
              numeralMode={numeralMode}
              expiryConflictError={expiryConflictError}
              isAddingItem={addInventoryMut.isPending}
              busyItemId={busyInventoryItemId}
              onDismissConflictError={() => setExpiryConflictError(null)}
              onAddItem={handleAddInventoryItem}
              onRestockItem={handleRestockInventory}
              onDispenseItem={handleDispenseInventory}
              onDisposeExpiredBatch={handleDisposeExpiredBatch}
            />
          )}

          {activeTab === "joint-plan" && (
            <HealthJointPlanTab
              programs={jointPlanViews}
              vaccinationCampaigns={campaignViews.filter(
                (c) => c.campaignType === "vaccination_consent",
              )}
              vaccinationConsents={vaccinationConsentViews}
              committeeMinutes={committeeMinuteViews}
              numeralMode={numeralMode}
              isExportingReport={exportKs07PdfMut.isPending}
              isSeedingPrograms={seedJointPlanMut.isPending}
              savingProgramCode={savingProgramCode}
              isSavingMinute={saveMinuteMut.isPending}
              downloadingMinuteCode={downloadingMinuteCode}
              onExportElevenSecondReport={handleExportElevenSecondReport}
              onSeedJointPlan25={handleSeedJointPlan25}
              onUpdateProgram={handleUpdateProgram}
              onCreateVaccinationCampaign={() =>
                handleCreateCampaign({
                  title: "حملة موافقات التطعيم المدرسي — العام الدراسي 1448هـ",
                  campaignType: "vaccination_consent",
                  expiresInDays: 45,
                })
              }
              onDownloadQrPosterPdf={handleDownloadQrPosterPdf}
              onCopyLink={handleCopyLink}
              onSaveCommitteeMinute={handleSaveCommitteeMinute}
              onDownloadCommitteeMinutePdf={handleDownloadCommitteeMinutePdf}
            />
          )}

          {activeTab === "docs-standards" && (
            <HealthDocsStandardsTab
              standardsReadiness={standardsReadinessViews}
              numeralMode={numeralMode}
            />
          )}
        </div>
      </div>
    </main>
  );
}

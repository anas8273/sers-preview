/**
 * SERS v8.1-S8 (`PE-SPORTS`) — Complete Luxury Saudi RTL PE & School Sports Studio (`/support/pe-sports`)
 *
 * 5 Keyboard-Accessible Tabs (RTL ArrowLeft / ArrowRight / Home / End):
 *   1. الدوري المدرسي والفرق — Tournaments, teams, matches (`409` court/referee conflicts), weather postponement,
 *      deterministic tie-breaker standings, and roster builder with `409 PE_MEDICAL_EXEMPTION_BLOCKED` ->
 *      1-click Safe Participatory Role assignment (`حكم مساعد`, `مسجل نتائج`, `مصوّر/إعلامي البطولة`, `منسق الإحماء واللوجستيات`)
 *   2. اللياقة البدنية (بلا تنمر LOG-10) — Pre/post class improvement metrics, automatic `excluded_medical_exemption`
 *      badge, prominent `403 FORBIDDEN` Zero Body-Shaming shield (BMI never shown in class rankings/exports)
 *   3. إصابات الملعب والربط الفوري — Field injury log with instant `health_clinic_visits` + `SAFE-LOG` confirmation
 *   4. عهدة الأدوات الرياضية (PE-INV) — Equipment custody, condition, and damage/loss audit log
 *   5. الوثائق الـ 10 وشواهد التربية البدنية — Direct launch links to all 10 live SERS-SUP-* docs & PE standards
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Activity,
  Award,
  Building2,
  HeartPulse,
  Package,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  computeClassFitnessSummary,
  type PeEquipmentCategory,
  type PeEquipmentStatus,
  type PeFieldInjurySeverity,
  type PeFieldInjuryType,
  type PeFitnessMetricKey,
  type PeParticipationMode,
  type PePeriodSlot,
  type PeSafeRoleId,
  type PeSportType,
  type PeTournamentFormat,
  type PeWeatherPostponeReason,
} from "@shared/pe-sports-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { PeTournamentsTab } from "@/components/pe/PeTournamentsTab";
import { PeFitnessTab } from "@/components/pe/PeFitnessTab";
import { PeInjuriesTab } from "@/components/pe/PeInjuriesTab";
import { PeEquipmentTab } from "@/components/pe/PeEquipmentTab";
import { PeDocsStandardsTab } from "@/components/pe/PeDocsStandardsTab";
import {
  extractPeExemptionBlockFromError,
  extractPeScheduleConflictMessage,
  formatPeNumber,
  formatPeText,
  isPeBmiForbiddenError,
} from "@/components/pe/pe-formatters";
import type {
  PeClassFitnessView,
  PeEquipmentItemView,
  PeExemptionConflictState,
  PeFieldInjuryView,
  PeMatchView,
  PeRosterMemberView,
  PeSportsTabId,
  PeStandardReadinessView,
  PeStudentAliasOption,
  PeTeamView,
  PeTournamentView,
} from "@/components/pe/pe-ui-types";

export interface PeSportsTabDef {
  readonly id: PeSportsTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const PE_SPORTS_TABS: readonly PeSportsTabDef[] = [
  {
    id: "tournaments",
    labelAr: "الدوري المدرسي والفرق",
    icon: Trophy,
  },
  {
    id: "fitness",
    labelAr: "اللياقة البدنية (بلا تنمر LOG-10)",
    icon: Activity,
  },
  {
    id: "injuries",
    labelAr: "إصابات الملعب والربط الفوري",
    icon: HeartPulse,
  },
  {
    id: "equipment",
    labelAr: "عهدة الأدوات الرياضية (PE-INV)",
    icon: Package,
  },
  {
    id: "docs-standards",
    labelAr: "الوثائق الـ 10 وشواهد التربية البدنية",
    icon: Award,
  },
] as const;

const ACADEMIC_YEAR_LABEL = "1448هـ";

function parseGradeSectionFilter(raw: string): { grade?: string; section?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  const parts = trimmed.split(/[-—/]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { grade: parts[0], section: parts[1] };
  }
  return { grade: trimmed };
}

export default function PeSportsPage() {
  const [activeTab, setActiveTab] = useState<PeSportsTabId>("tournaments");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [selectedTournamentId, setSelectedTournamentId] = useState<number | null>(null);
  const [exemptionConflict, setExemptionConflict] = useState<PeExemptionConflictState | null>(null);
  const [scheduleConflictMessage, setScheduleConflictMessage] = useState<string | null>(null);

  // Fitness tab filters
  const [fitnessGradeSection, setFitnessGradeSection] = useState<string>("");
  const [fitnessMetricKey, setFitnessMetricKey] =
    useState<Exclude<PeFitnessMetricKey, "bmi_private_health">>("sprint_50m");
  const [bmiForbiddenError, setBmiForbiddenError] = useState<string | null>(null);

  // Injuries live confirmation state
  const [lastReportedInjury, setLastReportedInjury] = useState<PeFieldInjuryView | null>(null);

  // Equipment busy indicator
  const [updatingEquipmentId, setUpdatingEquipmentId] = useState<number | null>(null);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title = "منظومة التربية البدنية والرياضة المدرسية (PE-SPORTS) | منصة سيرس SERS";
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
  const overviewQuery = trpc.peSports.overview.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const tournamentsQuery = trpc.peSports.listTournaments.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: hasOrg && activeTab === "tournaments", retry: false, refetchOnWindowFocus: false },
  );

  const parsedFilter = useMemo(
    () => parseGradeSectionFilter(fitnessGradeSection),
    [fitnessGradeSection],
  );

  const fitnessSummaryQuery = trpc.peSports.getClassFitnessSummary.useQuery(
    {
      organizationId: activeOrgId ?? 0,
      metricKey: fitnessMetricKey,
      ...(parsedFilter.grade ? { grade: parsedFilter.grade } : {}),
      ...(parsedFilter.section ? { section: parsedFilter.section } : {}),
      includeBmi: false,
      requestMode: "class_summary",
    },
    { enabled: hasOrg && activeTab === "fitness", retry: false, refetchOnWindowFocus: false },
  );

  useEffect(() => {
    if (fitnessSummaryQuery.error && isPeBmiForbiddenError(fitnessSummaryQuery.error)) {
      setBmiForbiddenError(fitnessSummaryQuery.error.message);
    }
  }, [fitnessSummaryQuery.error]);

  const injuriesQuery = trpc.peSports.listFieldInjuries.useQuery(
    { organizationId: activeOrgId ?? 0, limit: 50 },
    { enabled: hasOrg && activeTab === "injuries", retry: false, refetchOnWindowFocus: false },
  );

  const equipmentQuery = trpc.peSports.listEquipment.useQuery(
    { organizationId: activeOrgId ?? 0 },
    { enabled: hasOrg && activeTab === "equipment", retry: false, refetchOnWindowFocus: false },
  );

  // Mutations
  const createTournamentMut = trpc.peSports.createTournament.useMutation();
  const createTeamMut = trpc.peSports.createTeam.useMutation();
  const registerRosterMut = trpc.peSports.registerRosterMember.useMutation();
  const scheduleMatchMut = trpc.peSports.scheduleMatch.useMutation();
  const recordResultMut = trpc.peSports.recordMatchResult.useMutation();
  const postponeWeatherMut = trpc.peSports.postponeMatchesForWeather.useMutation();
  const recordFitnessMut = trpc.peSports.recordFitnessMeasurement.useMutation();
  const reportInjuryMut = trpc.peSports.reportFieldInjury.useMutation();
  const addEquipmentMut = trpc.peSports.addEquipmentItem.useMutation();
  const updateEquipmentMut = trpc.peSports.updateEquipmentStatus.useMutation();

  // Normalized View Models
  const studentAliasOptions: PeStudentAliasOption[] = useMemo(
    () =>
      (overviewQuery.data?.studentAliases ?? []).map((a) => ({
        id: a.id,
        studentAliasCode: a.aliasCode,
        grade: a.grade,
        section: a.section,
        hasPeExemption: a.peExemptionLevel !== "none",
        peExemptionLevel: a.peExemptionLevel,
      })),
    [overviewQuery.data?.studentAliases],
  );

  const rawTournaments = tournamentsQuery.data ?? [];
  const activeTournamentRecord = useMemo(() => {
    if (rawTournaments.length === 0) return null;
    if (selectedTournamentId) {
      const found = rawTournaments.find((t) => t.id === selectedTournamentId);
      if (found) return found;
    }
    return rawTournaments[0] ?? null;
  }, [rawTournaments, selectedTournamentId]);

  const tournamentViews: PeTournamentView[] = useMemo(
    () =>
      rawTournaments.map((t) => ({
        id: t.id,
        titleAr: t.titleAr,
        sportType: t.sportType,
        format: t.format,
        status: t.status,
        academicYearLabel: t.academicYearLabel,
        startDateIso: t.createdAt ? new Date(t.createdAt).toISOString().slice(0, 10) : null,
        teamsCount: t.teams.length,
        matchesCount: t.matches.length,
        safeRoleMembersCount: t.roster.filter((r) => r.participationMode === "safe_role").length,
      })),
    [rawTournaments],
  );

  const teamViews: PeTeamView[] = useMemo(() => {
    if (!activeTournamentRecord) return [];
    return activeTournamentRecord.teams.map((tm) => {
      const members = activeTournamentRecord.roster.filter((r) => r.teamId === tm.id);
      return {
        id: tm.id,
        tournamentId: tm.tournamentId,
        teamNameAr: tm.teamNameAr,
        gradeSection: tm.gradeSection,
        groupLabel: tm.groupLabel ?? null,
        status: tm.status,
        fairPlayDeductions: tm.fairPlayDeductions,
        rosterCount: members.length,
        safeRoleCount: members.filter((r) => r.participationMode === "safe_role").length,
      };
    });
  }, [activeTournamentRecord]);

  const rosterViews: PeRosterMemberView[] = useMemo(() => {
    if (!activeTournamentRecord) return [];
    return activeTournamentRecord.roster.map((r) => ({
      id: r.id,
      tournamentId: r.tournamentId,
      teamId: r.teamId,
      studentAliasId: r.studentAliasId,
      studentAliasCode: r.aliasCode,
      gradeSectionAr: `${r.grade} - ${r.section}`,
      participationMode: r.participationMode,
      safeRoleId: r.safeRoleId ?? null,
      safeRoleAr: r.safeRoleAr ?? null,
      jerseyNumber: r.jerseyNumber ?? null,
      createdAtIso: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
    }));
  }, [activeTournamentRecord]);

  const matchViews: PeMatchView[] = useMemo(() => {
    if (!activeTournamentRecord) return [];
    const teamNameById = new Map(activeTournamentRecord.teams.map((tm) => [tm.id, tm.teamNameAr]));
    return activeTournamentRecord.matches.map((m) => ({
      id: m.id,
      tournamentId: m.tournamentId,
      homeTeamId: m.homeTeamId,
      awayTeamId: m.awayTeamId,
      homeTeamNameAr: teamNameById.get(m.homeTeamId) ?? `فريق #${m.homeTeamId}`,
      awayTeamNameAr: teamNameById.get(m.awayTeamId) ?? `فريق #${m.awayTeamId}`,
      courtLabel: m.courtLabel,
      scheduledDate: m.scheduledDate,
      scheduledPeriodSlot: (m.scheduledPeriodSlot as PePeriodSlot) ?? "P1",
      refereeUserId: m.refereeUserId ?? null,
      refereeNameAr: null,
      status: m.status,
      homeScore: m.homeScore ?? null,
      awayScore: m.awayScore ?? null,
      postponementReason: m.weatherPostponeReason ?? null,
    }));
  }, [activeTournamentRecord]);

  const standingsViews = activeTournamentRecord?.standings ?? [];

  const classFitnessView: PeClassFitnessView = useMemo(() => {
    const data = fitnessSummaryQuery.data;
    if (!data) {
      return {
        gradeSectionAr: fitnessGradeSection || "جميع الشعب",
        summary: computeClassFitnessSummary(fitnessMetricKey, []),
        records: [],
      };
    }
    return {
      gradeSectionAr: fitnessGradeSection || "جميع الشعب",
      summary: data.summary,
      records: data.entries.map((entry) => ({
        id: entry.id,
        studentAliasId: entry.studentAliasId,
        studentAliasCode: entry.aliasCode,
        gradeSectionAr: `${entry.grade} - ${entry.section}`,
        metricKey: entry.metricKey,
        preValue: entry.preValue ?? null,
        postValue: entry.postValue ?? null,
        exclusionReason: entry.exclusionReason,
        privacyClass: entry.privacyClass,
        measuredAtIso: entry.updatedAt
          ? new Date(entry.updatedAt).toISOString()
          : new Date().toISOString(),
      })),
    };
  }, [fitnessSummaryQuery.data, fitnessGradeSection, fitnessMetricKey]);

  const injuryViews: PeFieldInjuryView[] = useMemo(
    () =>
      (injuriesQuery.data ?? []).map((inj) => ({
        id: inj.id,
        studentAliasId: inj.studentAliasId,
        studentAliasCode: inj.studentAliasCode,
        gradeSectionAr: `${inj.grade} - ${inj.section}`,
        injuryType: inj.injuryType,
        severity: inj.severity,
        courtLocationAr: inj.courtLabel,
        courtHazardFlag: inj.courtHazardFlag,
        firstAidSummaryAr:
          inj.firstAidTakenAr ?? "تم تقديم الإسعاف الأولي الميداني والتحويل للعيادة المدرسية.",
        linkedClinicVisitId: inj.linkedClinicVisitId ?? null,
        linkedSafeLogRecordId: inj.linkedSafeLogRecordId ?? null,
        principalNotified: Boolean(inj.linkedSafeLogRecordId || inj.linkedClinicVisitId),
        healthCounselorNotified: Boolean(inj.linkedClinicVisitId),
        occurredAtIso: inj.occurredAt
          ? new Date(inj.occurredAt).toISOString()
          : new Date().toISOString(),
      })),
    [injuriesQuery.data],
  );

  const equipmentViews: PeEquipmentItemView[] = useMemo(
    () =>
      (equipmentQuery.data?.items ?? []).map((item) => ({
        id: item.id,
        itemCode: item.itemCode,
        itemNameAr: item.nameAr,
        category: item.category,
        quantityTotal: item.quantityTotal,
        quantityAvailable: item.quantityAvailable,
        minStockThreshold: item.minThreshold,
        conditionStatus: item.status,
        storageLocationAr: item.storageLocationAr ?? "مستودع التربية البدنية",
        custodianNameAr: null,
        lastAuditNoteAr: item.lastAuditNoteAr ?? null,
        updatedAtIso: item.updatedAt
          ? new Date(item.updatedAt).toISOString()
          : new Date().toISOString(),
      })),
    [equipmentQuery.data],
  );

  const standardsReadinessViews: PeStandardReadinessView[] = useMemo(
    () =>
      (overviewQuery.data?.standardsReadiness ?? []).map((s) => ({
        standardCode: s.standardCode,
        titleAr: s.titleAr,
        weightPercent: s.weightPercent,
        evidenceSourceAr: s.evidenceSourceAr,
        linkedDocCodes: s.linkedDocCodes,
        evidenceCount: s.evidenceCount,
        isReady: s.isReady,
      })),
    [overviewQuery.data?.standardsReadiness],
  );

  const kpis = overviewQuery.data?.kpis;

  // Keyboard Navigation for RTL Tabs (ArrowLeft moves forward in RTL, ArrowRight moves backward)
  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) {
    let nextIdx: number | null = null;
    if (e.key === "ArrowLeft") nextIdx = (currentIdx + 1) % PE_SPORTS_TABS.length;
    else if (e.key === "ArrowRight")
      nextIdx = (currentIdx - 1 + PE_SPORTS_TABS.length) % PE_SPORTS_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = PE_SPORTS_TABS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const target = PE_SPORTS_TABS[nextIdx]!;
      setActiveTab(target.id);
      const btn = tabButtonRefs.current[nextIdx];
      btn?.focus();
      btn?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }

  // Action Handlers
  async function handleCreateTournament(input: {
    titleAr: string;
    sportType: PeSportType;
    format: PeTournamentFormat;
  }) {
    if (!activeOrgId) return;
    try {
      const created = await createTournamentMut.mutateAsync({
        organizationId: activeOrgId,
        titleAr: input.titleAr,
        sportType: input.sportType,
        format: input.format,
        academicYearLabel: ACADEMIC_YEAR_LABEL,
      });
      setSelectedTournamentId(created.id);
      toast.success("تم إنشاء البطولة الرياضية بنجاح.");
      await Promise.all([tournamentsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إنشاء البطولة.");
    }
  }

  async function handleCreateTeam(input: {
    tournamentId: number;
    teamNameAr: string;
    gradeSection: string;
    groupLabel?: string;
  }) {
    if (!activeOrgId) return;
    try {
      await createTeamMut.mutateAsync({
        organizationId: activeOrgId,
        tournamentId: input.tournamentId,
        teamNameAr: input.teamNameAr,
        gradeSection: input.gradeSection,
        groupLabel: input.groupLabel,
      });
      toast.success("تمت إضافة الفريق إلى البطولة.");
      await Promise.all([tournamentsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إضافة الفريق.");
    }
  }

  async function handleRegisterRosterMember(input: {
    tournamentId: number;
    teamId: number;
    studentAliasId: number;
    studentAliasCode: string;
    participationMode: PeParticipationMode;
    safeRoleId?: PeSafeRoleId;
    safeRoleAr?: string;
    jerseyNumber?: number;
  }) {
    if (!activeOrgId) return;
    setExemptionConflict(null);
    try {
      const res = await registerRosterMut.mutateAsync({
        organizationId: activeOrgId,
        tournamentId: input.tournamentId,
        teamId: input.teamId,
        studentAliasId: input.studentAliasId,
        participationMode: input.participationMode,
        safeRoleId: input.safeRoleId,
        safeRoleAr: input.safeRoleAr,
        jerseyNumber: input.jerseyNumber,
      });
      if (res.participationMode === "safe_role") {
        toast.success(`تم إشراك الطالب (${input.studentAliasCode}) في الدور الآمن: ${res.safeRoleAr}.`);
      } else {
        toast.success(`تم تسجيل الطالب (${input.studentAliasCode}) في قائمة الفريق بنجاح.`);
      }
      await Promise.all([tournamentsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      const blockPayload = extractPeExemptionBlockFromError(err, {
        studentAliasId: input.studentAliasId,
        studentAliasCode: input.studentAliasCode,
      });
      if (blockPayload) {
        setExemptionConflict({
          tournamentId: input.tournamentId,
          teamId: input.teamId,
          studentAliasId: input.studentAliasId,
          payload: blockPayload,
        });
        toast.warning("يوجد إعفاء طبي ساري — يمكنك إشراك الطالب فورًا في دور تشاركي آمن بنقرة واحدة.");
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر تسجيل الطالب في القائمة.");
    }
  }

  async function handleAssignSafeRoleFromConflict(roleId: PeSafeRoleId, roleLabelAr: string) {
    if (!activeOrgId || !exemptionConflict) return;
    await handleRegisterRosterMember({
      tournamentId: exemptionConflict.tournamentId,
      teamId: exemptionConflict.teamId,
      studentAliasId: exemptionConflict.studentAliasId,
      studentAliasCode: exemptionConflict.payload.studentAliasCode,
      participationMode: "safe_role",
      safeRoleId: roleId,
      safeRoleAr: roleLabelAr,
    });
  }

  async function handleScheduleMatch(input: {
    tournamentId: number;
    homeTeamId: number;
    awayTeamId: number;
    courtLabel: string;
    scheduledDate: string;
    scheduledPeriodSlot: PePeriodSlot;
    refereeUserId?: number;
  }) {
    if (!activeOrgId) return;
    setScheduleConflictMessage(null);
    try {
      await scheduleMatchMut.mutateAsync({
        organizationId: activeOrgId,
        tournamentId: input.tournamentId,
        homeTeamId: input.homeTeamId,
        awayTeamId: input.awayTeamId,
        courtLabel: input.courtLabel,
        scheduledDate: input.scheduledDate,
        scheduledPeriodSlot: input.scheduledPeriodSlot,
        refereeUserId: input.refereeUserId,
      });
      toast.success("تمت جدولة المباراة بنجاح دون تعارض في الملعب أو الحكم.");
      await Promise.all([tournamentsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      const conflictMsg = extractPeScheduleConflictMessage(err);
      if (conflictMsg) {
        setScheduleConflictMessage(conflictMsg);
        toast.error(conflictMsg);
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر جدولة المباراة.");
    }
  }

  async function handleRecordMatchResult(input: {
    matchId: number;
    homeScore: number;
    awayScore: number;
    status: "completed" | "forfeited";
  }) {
    if (!activeOrgId) return;
    try {
      await recordResultMut.mutateAsync({
        organizationId: activeOrgId,
        matchId: input.matchId,
        homeScore: input.homeScore,
        awayScore: input.awayScore,
        status: input.status,
      });
      toast.success("تم اعتماد نتيجة المباراة وتحديث جدول الترتيب العام.");
      await Promise.all([tournamentsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ نتيجة المباراة.");
    }
  }

  async function handlePostponeWeather(input: {
    tournamentId: number;
    fromDate: string;
    reason: PeWeatherPostponeReason;
    shiftSchoolDays: number;
  }) {
    if (!activeOrgId) return;
    try {
      const res = await postponeWeatherMut.mutateAsync({
        organizationId: activeOrgId,
        tournamentId: input.tournamentId,
        affectedDate: input.fromDate,
        reason: input.reason,
        shiftSchoolDays: input.shiftSchoolDays,
      });
      if (res.postponedCount === 0) {
        toast.info("لا توجد مباريات مجدولة في التاريخ المحدد لتأجيلها.");
      } else {
        toast.success(`تم ترحيل ${res.postponedCount} مباراة لأقرب يوم دراسي متاح بسبب الطقس.`);
      }
      await Promise.all([tournamentsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تنفيذ تأجيل الطقس.");
    }
  }

  async function handleRecordFitnessMeasurement(input: {
    studentAliasId: number;
    gradeSectionAr: string;
    metricKey: Exclude<PeFitnessMetricKey, "bmi_private_health">;
    preValue: number | null;
    postValue: number | null;
  }) {
    if (!activeOrgId) return;
    setBmiForbiddenError(null);
    try {
      const res = await recordFitnessMut.mutateAsync({
        organizationId: activeOrgId,
        studentAliasId: input.studentAliasId,
        metricKey: input.metricKey,
        preValue: input.preValue,
        postValue: input.postValue,
      });
      if (res.autoExcludedForMedicalExemption) {
        toast.info(
          `تم وسم الطالب (${res.studentAliasCode}) تلقائيًا بـ excluded_medical_exemption لحمايته من رصد الصفر وحماية متوسط الفصل.`,
        );
      } else {
        toast.success("تم حفظ قياس اللياقة البدنية بنجاح.");
      }
      await Promise.all([fitnessSummaryQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      if (isPeBmiForbiddenError(err)) {
        const msg = err instanceof Error ? err.message : "حظر 403 لعرض مؤشر كتلة الجسم جماعيًا.";
        setBmiForbiddenError(msg);
        toast.error(msg);
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر حفظ قياس اللياقة.");
    }
  }

  async function handleReportInjury(input: {
    studentAliasId: number;
    injuryType: PeFieldInjuryType;
    severity: PeFieldInjurySeverity;
    courtLocationAr: string;
    courtHazardFlag: boolean;
    firstAidSummaryAr: string;
  }) {
    if (!activeOrgId) return;
    try {
      const res = await reportInjuryMut.mutateAsync({
        organizationId: activeOrgId,
        studentAliasId: input.studentAliasId,
        courtLabel: input.courtLocationAr,
        injuryType: input.injuryType,
        severity: input.severity,
        courtHazardFlag: input.courtHazardFlag,
        firstAidTakenAr: input.firstAidSummaryAr,
        hazardDescriptionAr: input.courtHazardFlag
          ? `خلل أو خطر مرصود في ${input.courtLocationAr}`
          : undefined,
      });
      const studentOpt = studentAliasOptions.find((s) => s.id === input.studentAliasId);
      setLastReportedInjury({
        id: res.id,
        studentAliasId: res.studentAliasId,
        studentAliasCode: res.studentAliasCode,
        gradeSectionAr: studentOpt ? `${studentOpt.grade} - ${studentOpt.section}` : "—",
        injuryType: res.injuryType,
        severity: res.severity,
        courtLocationAr: res.courtLabel,
        courtHazardFlag: res.courtHazardFlag,
        firstAidSummaryAr: res.firstAidTakenAr ?? input.firstAidSummaryAr,
        linkedClinicVisitId: res.linkedClinicVisitId,
        linkedSafeLogRecordId: res.linkedSafeLogRecordId,
        principalNotified: res.notificationsSentCount > 0,
        healthCounselorNotified: res.notificationsSentCount > 0,
        occurredAtIso: res.occurredAt
          ? new Date(res.occurredAt).toISOString()
          : new Date().toISOString(),
      });
      toast.success(
        res.linkedSafeLogRecordId
          ? `تم إنشاء زيارة العيادة #${res.linkedClinicVisitId} وتصعيد بلاغ SAFE-LOG #${res.linkedSafeLogRecordId} فوريًا.`
          : `تم إنشاء زيارة العيادة #${res.linkedClinicVisitId} بنجاح.`,
      );
      await Promise.all([injuriesQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر توثيق إصابة الملعب.");
    }
  }

  async function handleAddEquipmentItem(input: {
    itemCode: string;
    itemNameAr: string;
    category: PeEquipmentCategory;
    quantityTotal: number;
    minStockThreshold: number;
    storageLocationAr: string;
    custodianNameAr?: string;
  }) {
    if (!activeOrgId) return;
    try {
      await addEquipmentMut.mutateAsync({
        organizationId: activeOrgId,
        itemCode: input.itemCode,
        nameAr: input.itemNameAr,
        category: input.category,
        quantityTotal: input.quantityTotal,
        minThreshold: input.minStockThreshold,
        storageLocationAr: input.storageLocationAr,
        noteAr: input.custodianNameAr ? `أمين العهدة: ${input.custodianNameAr}` : undefined,
      });
      toast.success("تمت إضافة الأداة الرياضية إلى سجل العهدة (PE-INV).");
      await Promise.all([equipmentQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إضافة الصنف للعهدة.");
    }
  }

  async function handleUpdateEquipmentStatus(input: {
    equipmentId: number;
    conditionStatus: PeEquipmentStatus;
    quantityAvailable?: number;
    auditNoteAr?: string;
  }) {
    if (!activeOrgId) return;
    setUpdatingEquipmentId(input.equipmentId);
    try {
      await updateEquipmentMut.mutateAsync({
        organizationId: activeOrgId,
        equipmentId: input.equipmentId,
        status: input.conditionStatus,
        quantityAvailable: input.quantityAvailable,
        noteAr: input.auditNoteAr,
      });
      toast.success("تم تحديث حالة العهدة وتوثيق التغيير في سجل التدقيق.");
      await Promise.all([equipmentQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تحديث حالة العهدة.");
    } finally {
      setUpdatingEquipmentId(null);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="pe-sports-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                  منظومة التربية البدنية والرياضة المدرسية (PE-SPORTS)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  دمج آمن PDPL · حظر تنمر BMI 403
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                بوابة التربية البدنية والدوري المدرسي — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                الدوري المدرسي والفرق مع قفل الإعفاء الطبي الحي والأدوار التشاركية الآمنة، اختبارات اللياقة البدنية بلا تنمر (LOG-10)، الربط الفوري لإصابات الملعب بالعيادة وسجل SAFE-LOG، عهدة الأدوات الرياضية (PE-INV)، والوثائق الـ {formatPeNumber(10, numeralMode)} الحية.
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

          {/* Compact Live KPI Ribbon */}
          {kpis && (
            <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-5">
              <div className="rounded-xl bg-white/10 px-3 py-2">
                <p className="text-[11px] text-emerald-100">البطولات النشطة</p>
                <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                  {formatPeNumber(kpis.activeTournamentsCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-xl bg-white/10 px-3 py-2">
                <p className="text-[11px] text-emerald-100">دمج الأدوار الآمنة</p>
                <p className="text-lg font-black text-white tabular-nums">
                  {formatPeNumber(kpis.safeRoleInclusionsCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-xl bg-white/10 px-3 py-2">
                <p className="text-[11px] text-emerald-100">إصابات محوّلة للعيادة</p>
                <p className="text-lg font-black text-white tabular-nums">
                  {formatPeNumber(kpis.clinicRoutedCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-xl bg-white/10 px-3 py-2">
                <p className="text-[11px] text-emerald-100">عهدة الأدوات PE-INV</p>
                <p className="text-lg font-black text-white tabular-nums">
                  {formatPeNumber(kpis.equipmentTotalItems, numeralMode)}
                </p>
              </div>
              <div className="col-span-2 rounded-xl bg-white/10 px-3 py-2 sm:col-span-1">
                <p className="text-[11px] text-emerald-100">الوثائق الحية SUP</p>
                <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                  {formatPeNumber(kpis.livePeSupportDocsCount, numeralMode)}
                </p>
              </div>
            </div>
          )}

          <nav
            aria-label="روابط سريعة لوحدات المدرسة المساندة"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/health"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              بوابة الصحة المدرسية والعيادة (SCH-HEALTH)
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
              لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه لعزل بيانات التربية البدنية وشارات الإعفاء وفق PDPL.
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

        {/* 5 Keyboard-Accessible Single-Row Scrollable Tabs (WCAG 1.4.1 non-color underline + emerald fill) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="أقسام منظومة التربية البدنية والرياضة المدرسية"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {PE_SPORTS_TABS.map((tab, idx) => {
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
                  id={`pe-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`pe-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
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
                  <span className="whitespace-nowrap">{formatPeText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`pe-panel-${activeTab}`}
          aria-labelledby={`pe-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "tournaments" && (
            <PeTournamentsTab
              tournaments={tournamentViews}
              selectedTournamentId={activeTournamentRecord?.id ?? null}
              teams={teamViews}
              roster={rosterViews}
              matches={matchViews}
              standings={standingsViews}
              studentAliases={studentAliasOptions}
              numeralMode={numeralMode}
              exemptionConflict={exemptionConflict}
              scheduleConflictMessage={scheduleConflictMessage}
              isCreatingTournament={createTournamentMut.isPending}
              isCreatingTeam={createTeamMut.isPending}
              isRegisteringRoster={registerRosterMut.isPending}
              isSchedulingMatch={scheduleMatchMut.isPending}
              isRecordingResult={recordResultMut.isPending}
              isPostponingWeather={postponeWeatherMut.isPending}
              onSelectTournament={setSelectedTournamentId}
              onCreateTournament={handleCreateTournament}
              onCreateTeam={handleCreateTeam}
              onRegisterRosterMember={handleRegisterRosterMember}
              onAssignSafeRoleFromConflict={handleAssignSafeRoleFromConflict}
              onDismissExemptionConflict={() => setExemptionConflict(null)}
              onScheduleMatch={handleScheduleMatch}
              onDismissScheduleConflict={() => setScheduleConflictMessage(null)}
              onRecordMatchResult={handleRecordMatchResult}
              onPostponeWeather={handlePostponeWeather}
            />
          )}

          {activeTab === "fitness" && (
            <PeFitnessTab
              selectedGradeSection={fitnessGradeSection}
              selectedMetricKey={fitnessMetricKey}
              classFitness={classFitnessView}
              studentAliases={studentAliasOptions}
              numeralMode={numeralMode}
              bmiForbiddenError={bmiForbiddenError}
              isRecordingMeasurement={recordFitnessMut.isPending}
              onChangeGradeSection={setFitnessGradeSection}
              onChangeMetricKey={(next) => {
                setBmiForbiddenError(null);
                setFitnessMetricKey(next);
              }}
              onRecordMeasurement={handleRecordFitnessMeasurement}
            />
          )}

          {activeTab === "injuries" && (
            <PeInjuriesTab
              injuries={injuryViews}
              lastReportedInjury={lastReportedInjury}
              studentAliases={studentAliasOptions}
              numeralMode={numeralMode}
              isReportingInjury={reportInjuryMut.isPending}
              onReportInjury={handleReportInjury}
            />
          )}

          {activeTab === "equipment" && (
            <PeEquipmentTab
              items={equipmentViews}
              numeralMode={numeralMode}
              isAddingItem={addEquipmentMut.isPending}
              updatingItemId={updatingEquipmentId}
              onAddEquipmentItem={handleAddEquipmentItem}
              onUpdateEquipmentStatus={handleUpdateEquipmentStatus}
            />
          )}

          {activeTab === "docs-standards" && (
            <PeDocsStandardsTab
              standardsReadiness={standardsReadinessViews}
              numeralMode={numeralMode}
            />
          )}
        </div>
      </div>
    </main>
  );
}

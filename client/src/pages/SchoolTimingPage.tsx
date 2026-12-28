/**
 * SERS v8.1-S9 (`SCH-TIMING` Mode A) — Complete Luxury Saudi RTL School Timing,
 * Fair Waiting, Bell/Adhan Kiosk, Duties & SAFE-DRILL Studio (`/support/timing`).
 *
 * 7 Keyboard-Accessible Single-Row Scrollable RTL Tabs (ArrowLeft / ArrowRight / Home / End):
 *   1. الجدول وشهادة العدالة (`/100`) — Self-serve `aSc XML`, `العرف 7 .mdb`, `Excel` import, 3-stage Complex Mode (`KS-09`), Fairness Certificate `/100` & PDF export
 *   2. الانتظار العادل (25 حصة) والاستئذان — Morning absence / Huduri CSV import -> global solver, 3-tier escalation badges, 9:00 AM early-exit auto-cascade, 0 SAR WhatsApp slips & Faris reminder (`KS-10`)
 *   3. الجرس وأذان المدينة والشاشة (`/kiosk`) — Winter/Summer/Ramadan/Exam profiles, 15 Saudi cities Adhan (`KS-10`), kiosk token generator & preview
 *   4. المناوبات والإخلاء (`SAFE-DRILL`) — MySQL duty rosters + live emergency evacuation drill launcher & `SAFE-LOG` linked log
 *   5. متابعة الإقامات (`KS-09`) — Non-Saudi staff Iqama dashboard with 90/60/30-day & expired alerts (masked last-4 only)
 *   6. خطة الفصل وتصويت المنسوبين QR (`C-06`) — Staff QR poll builder, `/p/staff-vote/:token` link/QR copy, live tally & consolidated term plan PDF
 *   7. الوثائق الذكية (114 حية) — Launch links to all 21 newly live `ADM`/`SAF`/`TIM` docs + «114 وثيقة ذكية حية» milestone panel
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Award,
  Bell,
  Building2,
  Clock,
  FileSpreadsheet,
  IdCard,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type {
  BellPeriodItem,
  BellScheduleMode,
  ComplexStageKey,
  DutyKind,
  ImportSourceKind,
  IqamaStatus,
  SafeDrillType,
  SaudiCityId,
  StaffPollCategory,
  TimetableImportPayload,
  WaitingReasonCode,
} from "@shared/sch-timing-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { TimingFairnessTab } from "@/components/timing/TimingFairnessTab";
import { TimingWaitingTab } from "@/components/timing/TimingWaitingTab";
import { TimingBellKioskTab } from "@/components/timing/TimingBellKioskTab";
import { TimingDutiesDrillTab } from "@/components/timing/TimingDutiesDrillTab";
import { TimingIqamaTab } from "@/components/timing/TimingIqamaTab";
import { TimingTermPlanVoteTab } from "@/components/timing/TimingTermPlanVoteTab";
import { TimingSmartDocsTab } from "@/components/timing/TimingSmartDocsTab";
import {
  extractWaitingSlotConflictMessage,
  formatTimingNumber,
  formatTimingText,
  isIqamaAdminForbiddenError,
  isMdbFallbackError,
  triggerTimingBase64Download,
} from "@/components/timing/timing-formatters";
import type {
  TimingAbsenceView,
  TimingBellProfileView,
  TimingDutyRosterView,
  TimingKioskDisplayView,
  TimingSafeDrillView,
  TimingStaffIqamaView,
  TimingStaffPollView,
  TimingTabId,
  TimingTimetableView,
  TimingWaitingAssignmentView,
} from "@/components/timing/timing-ui-types";

export interface TimingTabDef {
  readonly id: TimingTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const SCHOOL_TIMING_TABS: readonly TimingTabDef[] = [
  { id: "fairness", labelAr: "الجدول وشهادة العدالة (/100)", icon: Award },
  { id: "waiting", labelAr: "الانتظار العادل (25 حصة) والاستئذان", icon: Users },
  { id: "bell-kiosk", labelAr: "الجرس وأذان المدينة والشاشة (/kiosk)", icon: Bell },
  { id: "duties-drill", labelAr: "المناوبات والإخلاء (SAFE-DRILL)", icon: ShieldAlert },
  { id: "iqama", labelAr: "متابعة الإقامات (KS-09)", icon: IdCard },
  { id: "term-vote", labelAr: "خطة الفصل وتصويت المنسوبين QR (C-06)", icon: QrCode },
  { id: "smart-docs", labelAr: "الوثائق الذكية (114 حية)", icon: FileSpreadsheet },
] as const;

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function buildDemoStructuredTimetable(
  titleAr: string,
  sourceKind: ImportSourceKind,
  stageKey: ComplexStageKey,
  complexStagesEnabled: ComplexStageKey[],
): TimetableImportPayload {
  const teachers = [
    { key: "saad", nameAr: "أ. سعد القحطاني", subjectPrimaryAr: "رياضيات", weeklyQuota: 20 },
    { key: "khalid", nameAr: "أ. خالد الدوسري", subjectPrimaryAr: "علوم", weeklyQuota: 20 },
    { key: "fahad", nameAr: "أ. فهد العتيبي", subjectPrimaryAr: "لغتي", weeklyQuota: 20 },
    { key: "abdullah", nameAr: "أ. عبدالله الغامدي", subjectPrimaryAr: "دراسات إسلامية", weeklyQuota: 20 },
    { key: "salem", nameAr: "أ. سالم الحربي", subjectPrimaryAr: "لغة إنجليزية", weeklyQuota: 20 },
  ];
  const classes = [
    { key: "c1", labelAr: "4/أ", gradeLevel: 4, stageKey },
    { key: "c2", labelAr: "4/ب", gradeLevel: 4, stageKey },
    { key: "c3", labelAr: "5/أ", gradeLevel: 5, stageKey },
    { key: "c4", labelAr: "5/ب", gradeLevel: 5, stageKey },
  ];
  const subjects = [
    { key: "math", nameAr: "رياضيات" },
    { key: "sci", nameAr: "علوم" },
    { key: "ar", nameAr: "لغتي" },
    { key: "isl", nameAr: "دراسات إسلامية" },
    { key: "en", nameAr: "لغة إنجليزية" },
  ];
  const slots: TimetableImportPayload["slots"] = [];
  for (let day = 0; day < 5; day++) {
    for (let p = 1; p <= 5; p++) {
      for (let ci = 0; ci < classes.length; ci++) {
        const ti = (day + p + ci) % teachers.length;
        const teacher = teachers[ti]!;
        const cls = classes[ci]!;
        slots.push({
          dayOfWeek: day,
          periodIndex: p,
          teacherKey: teacher.key,
          teacherName: teacher.nameAr,
          classLabel: cls.labelAr,
          subjectName: teacher.subjectPrimaryAr ?? "مادة دراسية",
          stageKey,
        });
      }
    }
  }
  return {
    sourceKind,
    titleAr,
    stageKey,
    complexStagesEnabled,
    daysPerWeek: 5,
    periodsPerDay: 7,
    teachers,
    classes,
    subjects,
    slots,
    warnings: [],
  };
}

function readInitialTab(): TimingTabId {
  if (typeof window === "undefined") return "fairness";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (
    tab === "fairness" ||
    tab === "waiting" ||
    tab === "bell-kiosk" ||
    tab === "duties-drill" ||
    tab === "iqama" ||
    tab === "term-vote" ||
    tab === "smart-docs"
  ) {
    return tab;
  }
  return "fairness";
}

export default function SchoolTimingPage() {
  const [activeTab, setActiveTab] = useState<TimingTabId>(readInitialTab);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [dateIso, setDateIso] = useState<string>(getTodayIso);
  const [selectedTimetableId, setSelectedTimetableId] = useState<number | null>(null);
  const [mdbFallbackMessage, setMdbFallbackMessage] = useState<string | null>(null);
  const [waitingConflictMessage, setWaitingConflictMessage] = useState<string | null>(null);
  const [iqamaForbiddenMessage, setIqamaForbiddenMessage] = useState<string | null>(null);
  const [deletingDutyId, setDeletingDutyId] = useState<number | null>(null);
  const [updatingIqamaId, setUpdatingIqamaId] = useState<number | null>(null);
  const [closingPollId, setClosingPollId] = useState<number | null>(null);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title = "منظومة الجداول والانتظار العادل والجرس والمناوبات (SCH-TIMING) | منصة سيرس SERS";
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
  const overviewQuery = trpc.schTiming.overview.useQuery(
    { organizationId: activeOrgId, dateIso },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const timetablesQuery = trpc.schTiming.listTimetables.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg && activeTab === "fairness", retry: false, refetchOnWindowFocus: false },
  );

  const waitingBoardQuery = trpc.schTiming.listWaitingBoard.useQuery(
    { organizationId: activeOrgId, dateIso },
    { enabled: hasOrg && activeTab === "waiting", retry: false, refetchOnWindowFocus: false },
  );

  const bellProfilesQuery = trpc.schTiming.listBellProfiles.useQuery(
    { organizationId: activeOrgId, dateIso },
    { enabled: hasOrg && activeTab === "bell-kiosk", retry: false, refetchOnWindowFocus: false },
  );

  const kiosksQuery = trpc.schTiming.listKiosks.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg && activeTab === "bell-kiosk", retry: false, refetchOnWindowFocus: false },
  );

  const dutiesQuery = trpc.schTiming.listDuties.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg && activeTab === "duties-drill", retry: false, refetchOnWindowFocus: false },
  );

  const drillsQuery = trpc.schTiming.listSafeDrills.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg && activeTab === "duties-drill", retry: false, refetchOnWindowFocus: false },
  );

  const iqamasQuery = trpc.schTiming.listIqamas.useQuery(
    { organizationId: activeOrgId, referenceDateIso: dateIso },
    { enabled: hasOrg && activeTab === "iqama", retry: false, refetchOnWindowFocus: false },
  );

  useEffect(() => {
    if (iqamasQuery.error && isIqamaAdminForbiddenError(iqamasQuery.error)) {
      setIqamaForbiddenMessage(iqamasQuery.error.message);
    } else if (!iqamasQuery.error) {
      setIqamaForbiddenMessage(null);
    }
  }, [iqamasQuery.error]);

  const pollsQuery = trpc.schTiming.listStaffPolls.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg && activeTab === "term-vote", retry: false, refetchOnWindowFocus: false },
  );

  // Mutations
  const importTimetableMut = trpc.schTiming.importTimetable.useMutation();
  const exportFairnessPdfMut = trpc.schTiming.exportFairnessCertificatePdf.useMutation();
  const reportAbsenceMut = trpc.schTiming.reportAbsenceAndSolveWaiting.useMutation();
  const importHuduriCsvMut = trpc.schTiming.importHuduriAbsencesCsv.useMutation();
  const earlyExitMut = trpc.schTiming.recordEarlyExitPermission.useMutation();
  const saveBellProfileMut = trpc.schTiming.saveBellProfile.useMutation();
  const activateBellProfileMut = trpc.schTiming.activateBellProfile.useMutation();
  const createOrRotateKioskMut = trpc.schTiming.createOrRotateKiosk.useMutation();
  const saveDutyMut = trpc.schTiming.saveDuty.useMutation();
  const deleteDutyMut = trpc.schTiming.deleteDuty.useMutation();
  const triggerDrillMut = trpc.schTiming.triggerSafeDrill.useMutation();
  const completeDrillMut = trpc.schTiming.completeSafeDrill.useMutation();
  const saveIqamaMut = trpc.schTiming.saveIqama.useMutation();
  const updateIqamaStatusMut = trpc.schTiming.updateIqamaStatus.useMutation();
  const createPollMut = trpc.schTiming.createStaffPoll.useMutation();
  const closePollMut = trpc.schTiming.closeStaffPoll.useMutation();
  const exportTermPlanPdfMut = trpc.schTiming.exportConsolidatedTermPlanPdf.useMutation();

  // Normalized View Models
  const timetableViews: TimingTimetableView[] = useMemo(
    () =>
      (timetablesQuery.data ?? []).map((t) => ({
        id: t.id,
        titleAr: t.titleAr,
        sourceKind: t.sourceKind,
        stageKey: t.stageKey,
        complexStagesEnabled: t.complexStagesEnabled,
        isActive: t.isActive,
        fairnessScore: t.fairnessScore,
        fairnessGradeAr: t.fairnessGradeAr,
        teacherCount: t.teacherCount,
        classCount: t.classCount,
        slotCount: t.slotCount,
        createdAtIso: t.createdAtIso,
        fairnessReport: t.fairnessReport
          ? {
              totalScore: t.fairnessReport.totalScore,
              gradeTier: t.fairnessReport.gradeTier,
              gradeLabelAr: t.fairnessReport.gradeLabelAr,
              dimensions: t.fairnessReport.dimensions,
              recommendationsAr: t.fairnessReport.recommendationsAr,
              teacherCount: t.fairnessReport.teacherCount,
              totalSlots: t.fairnessReport.totalSlots,
            }
          : null,
      })),
    [timetablesQuery.data],
  );

  const waitingAssignmentViews: TimingWaitingAssignmentView[] = useMemo(
    () =>
      (waitingBoardQuery.data?.assignments ?? []).map((a) => ({
        id: a.id,
        dateIso: a.dateIso,
        periodIndex: a.periodIndex,
        classLabel: a.classLabel,
        subjectName: a.subjectName,
        absentTeacherName: a.absentTeacherName,
        assignedTeacherName: a.assignedTeacherName,
        escalationTier: a.escalationTier,
        status: a.status,
        waitingReasonCode: a.waitingReasonCode,
        waitingReasonAr: a.waitingReasonAr,
        fairnessCost: a.fairnessCost,
        whatsappSlipText: a.whatsappSlipText,
        whatsappShareUrl: a.whatsappShareUrl,
        mergedWithClassLabel: a.mergedWithClassLabel,
        escalationNoteAr: a.escalationNoteAr,
      })),
    [waitingBoardQuery.data?.assignments],
  );

  const absenceViews: TimingAbsenceView[] = useMemo(
    () =>
      (waitingBoardQuery.data?.absences ?? []).map((a) => ({
        id: a.id,
        dateIso: a.dateIso,
        teacherName: a.teacherName,
        eventType: a.eventType,
        source: a.source,
        effectiveFromTime: a.effectiveFromTime,
        waitingReasonCode: a.waitingReasonCode,
        reasonAr: a.reasonAr,
        farisReminderNotified: a.farisReminderNotified,
        affectedPeriodsCount: a.affectedPeriodsCount,
      })),
    [waitingBoardQuery.data?.absences],
  );

  const bellProfileViews: TimingBellProfileView[] = useMemo(
    () =>
      (bellProfilesQuery.data?.profiles ?? []).map((p) => ({
        id: p.id,
        nameAr: p.nameAr,
        mode: p.mode,
        stageKey: p.stageKey,
        complexStagesEnabled: p.complexStagesEnabled,
        cityId: p.cityId,
        cityNameAr: p.cityNameAr,
        dhuhrTime: p.dhuhrTime,
        asrTime: p.asrTime,
        isActive: p.isActive,
        periods: p.periods,
      })),
    [bellProfilesQuery.data?.profiles],
  );

  const kioskViews: TimingKioskDisplayView[] = useMemo(
    () =>
      (kiosksQuery.data ?? []).map((k) => ({
        id: k.id,
        displayNameAr: k.displayNameAr,
        token: k.token,
        isActive: k.isActive,
        tickerMessagesAr: k.tickerMessagesAr,
        complexStagesEnabled: k.complexStagesEnabled,
        lastSeenAtIso: k.lastSeenAtIso,
      })),
    [kiosksQuery.data],
  );

  const dutyViews: TimingDutyRosterView[] = useMemo(
    () =>
      (dutiesQuery.data ?? []).map((d) => ({
        id: d.id,
        dayOfWeek: d.dayOfWeek,
        dayLabelAr: d.dayLabelAr,
        dutyKind: d.dutyKind,
        dutyKindLabelAr: d.dutyKindLabelAr,
        staffName: d.staffName,
        zoneLabelAr: d.zoneLabelAr,
        stageKey: d.stageKey,
        notesAr: d.notesAr,
      })),
    [dutiesQuery.data],
  );

  const drillViews: TimingSafeDrillView[] = useMemo(
    () =>
      (drillsQuery.data ?? []).map((d) => ({
        id: d.id,
        drillType: d.drillType,
        drillTypeLabelAr: d.drillTypeLabelAr,
        status: d.status,
        assemblyPointAr: d.assemblyPointAr,
        instructionsAr: d.instructionsAr,
        startedAtIso: d.startedAtIso,
        completedAtIso: d.completedAtIso,
        durationSeconds: d.durationSeconds,
        participantsCount: d.participantsCount,
        notesAr: d.notesAr,
        linkedSafeLogRecordId: d.linkedSafeLogRecordId,
      })),
    [drillsQuery.data],
  );

  const iqamaViews: TimingStaffIqamaView[] = useMemo(
    () =>
      (iqamasQuery.data?.items ?? []).map((i) => ({
        id: i.id,
        staffNameAr: i.staffNameAr,
        jobTitleAr: i.jobTitleAr,
        nationalityAr: i.nationalityAr,
        iqamaLast4: i.iqamaLast4,
        expiryDateIso: i.expiryDateIso,
        daysRemaining: i.daysRemaining,
        alertLevel: i.alertLevel,
        alertLabelAr: i.alertLabelAr,
        status: i.status,
        notesAr: i.notesAr,
      })),
    [iqamasQuery.data?.items],
  );

  const pollViews: TimingStaffPollView[] = useMemo(
    () =>
      (pollsQuery.data ?? []).map((p) => ({
        id: p.id,
        titleAr: p.titleAr,
        descriptionAr: p.descriptionAr,
        category: p.category,
        token: p.token,
        status: p.status,
        totalVotes: p.totalVotes,
        closesAtIso: p.closesAtIso,
        createdAtIso: p.createdAtIso,
        options: p.options,
      })),
    [pollsQuery.data],
  );

  const kpis = overviewQuery.data?.kpis ?? null;

  // RTL Keyboard Navigation for 7 Tabs (`ArrowLeft` moves forward in RTL, `ArrowRight` moves backward)
  const selectTabWithScroll = (nextIndex: number) => {
    const nextTab = SCHOOL_TIMING_TABS[nextIndex];
    if (!nextTab) return;
    setActiveTab(nextTab.id);
    const btn = tabButtonRefs.current[nextIndex];
    if (btn) {
      btn.focus();
      btn.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    const total = SCHOOL_TIMING_TABS.length;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      selectTabWithScroll((currentIdx + 1) % total);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      selectTabWithScroll((currentIdx - 1 + total) % total);
    } else if (e.key === "Home") {
      e.preventDefault();
      selectTabWithScroll(0);
    } else if (e.key === "End") {
      e.preventDefault();
      selectTabWithScroll(total - 1);
    }
  };

  // Mutation Handlers
  async function handleImportTimetable(input: {
    titleAr: string;
    sourceKind: ImportSourceKind;
    stageKey: ComplexStageKey;
    complexStagesEnabled: ComplexStageKey[];
    fileBase64?: string;
    useSampleData?: boolean;
  }) {
    if (!activeOrgId) return;
    setMdbFallbackMessage(null);
    try {
      const res = await importTimetableMut.mutateAsync({
        organizationId: activeOrgId,
        sourceKind: input.useSampleData ? "json" : input.sourceKind,
        titleAr: input.titleAr,
        stageKey: input.stageKey,
        complexStagesEnabled: input.complexStagesEnabled,
        ...(input.fileBase64 ? { fileBase64: input.fileBase64 } : {}),
        ...(input.useSampleData
          ? {
              structuredPayload: buildDemoStructuredTimetable(
                input.titleAr,
                input.sourceKind,
                input.stageKey,
                input.complexStagesEnabled,
              ),
            }
          : {}),
        activate: true,
      });
      setSelectedTimetableId(res.timetable.id);
      toast.success(
        `تم استيراد الجدول بنجاح — شهادة العدالة: ${res.fairnessReport.totalScore}/100 (${res.fairnessReport.gradeLabelAr}).`,
      );
      await Promise.all([timetablesQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      if (isMdbFallbackError(err)) {
        const msg = err instanceof Error ? err.message : "تعذر قراءة ملف .mdb — يرجى التصدير إلى Excel.";
        setMdbFallbackMessage(msg);
        toast.warning(msg);
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر استيراد الجدول المدرسي.");
    }
  }

  async function handleExportFairnessPdf(timetableId: number) {
    if (!activeOrgId) return;
    try {
      const res = await exportFairnessPdfMut.mutateAsync({
        organizationId: activeOrgId,
        timetableId,
        numeralMode,
      });
      triggerTimingBase64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success("تم توليد وتنزيل شهادة عدالة الجدول PDF بنجاح.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر توليد شهادة العدالة PDF.");
    }
  }

  async function handleReportAbsenceAndSolve(input: {
    dateIso: string;
    teacherName: string;
    waitingReasonCode: WaitingReasonCode;
    reasonNoteAr?: string;
    includeFarisLeaveReminder: boolean;
  }) {
    if (!activeOrgId) return;
    setWaitingConflictMessage(null);
    try {
      const res = await reportAbsenceMut.mutateAsync({
        organizationId: activeOrgId,
        dateIso: input.dateIso,
        absences: [
          {
            teacherName: input.teacherName,
            eventType: "full_day_absence",
            source: "manual",
            waitingReasonCode: input.waitingReasonCode,
            reasonAr: input.reasonNoteAr,
          },
        ],
        includeFarisLeaveReminder: input.includeFarisLeaveReminder,
      });
      toast.success(
        `تم رصد الغياب وتوزيع ${res.summary.coveredCount} حصة انتظار (مستوى ١: ${res.summary.tier1Count} · مستوى ٢: ${res.summary.tier2Count} · مستوى ٣: ${res.summary.tier3Count}).`,
      );
      await Promise.all([waitingBoardQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      const conflict = extractWaitingSlotConflictMessage(err);
      if (conflict) {
        setWaitingConflictMessage(conflict);
        toast.warning(conflict);
        await waitingBoardQuery.refetch();
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر توزيع حصص الانتظار.");
    }
  }

  async function handleImportHuduriCsv(input: { dateIso: string; csvText: string }) {
    if (!activeOrgId) return;
    setWaitingConflictMessage(null);
    try {
      const res = await importHuduriCsvMut.mutateAsync({
        organizationId: activeOrgId,
        dateIso: input.dateIso,
        csvText: input.csvText,
        autoSolveWaiting: true,
      });
      toast.success(
        `تم استيراد ${res.parsedCount} صف غياب من حضوري CSV وتوزيع ${res.persistedAssignments.length} حصة انتظار.`,
      );
      await Promise.all([waitingBoardQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر استيراد ملف حضوري CSV.");
    }
  }

  async function handleTriggerEarlyExitCascade(input: {
    dateIso: string;
    teacherName: string;
    effectiveFromTime: string;
    reasonAr: string;
  }) {
    if (!activeOrgId) return;
    setWaitingConflictMessage(null);
    try {
      const res = await earlyExitMut.mutateAsync({
        organizationId: activeOrgId,
        dateIso: input.dateIso,
        teacherName: input.teacherName,
        effectiveFromTime: input.effectiveFromTime,
        reasonAr: input.reasonAr,
      });
      toast.success(
        `تم تفعيل استئذان ${input.effectiveFromTime} وإعادة توزيع ${res.reassignedWaitingSlots.length + res.newlyCoveredOwnSlots.length} حصة متأثرة تلقائيًا.`,
      );
      await Promise.all([waitingBoardQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      const conflict = extractWaitingSlotConflictMessage(err);
      if (conflict) {
        setWaitingConflictMessage(conflict);
        toast.warning(conflict);
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر تنفيذ استئذان الخروج المبكر.");
    }
  }

  async function handleSaveBellProfile(input: {
    nameAr: string;
    mode: BellScheduleMode;
    stageKey: ComplexStageKey;
    complexStagesEnabled: ComplexStageKey[];
    cityId: SaudiCityId;
    periods: BellPeriodItem[];
    activateImmediately: boolean;
  }) {
    if (!activeOrgId) return;
    try {
      await saveBellProfileMut.mutateAsync({
        organizationId: activeOrgId,
        nameAr: input.nameAr,
        mode: input.mode,
        stageKey: input.stageKey,
        complexStagesEnabled: input.complexStagesEnabled,
        cityId: input.cityId,
        adhanEnabled: true,
        periods: input.periods,
        isActive: input.activateImmediately,
      });
      toast.success("تم حفظ وتفعيل ملف الجرس وأذان المدينة بنجاح.");
      await Promise.all([bellProfilesQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ ملف الجرس.");
    }
  }

  async function handleActivateBellProfile(profileId: number) {
    if (!activeOrgId) return;
    try {
      await activateBellProfileMut.mutateAsync({ organizationId: activeOrgId, profileId });
      toast.success("تم تفعيل ملف الجرس المختار وبثه لشاشات الكشك.");
      await Promise.all([bellProfilesQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تفعيل ملف الجرس.");
    }
  }

  async function handleCreateOrRotateKiosk(input: {
    displayNameAr: string;
    tickerMessagesAr: string[];
    rotateToken?: boolean;
    kioskId?: number;
  }) {
    if (!activeOrgId) return;
    try {
      await createOrRotateKioskMut.mutateAsync({
        organizationId: activeOrgId,
        kioskId: input.kioskId,
        displayNameAr: input.displayNameAr,
        tickerMessagesAr: input.tickerMessagesAr,
        rotateToken: Boolean(input.rotateToken),
      });
      toast.success(
        input.rotateToken
          ? "تم تدوير رمز شاشة الكشك بنجاح."
          : "تم إنشاء رابط شاشة الكشك (/kiosk/:token) بنجاح.",
      );
      await kiosksQuery.refetch();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ شاشة الكشك.");
    }
  }

  async function handleSaveDuty(input: {
    dayOfWeek: number;
    dutyKind: DutyKind;
    staffName: string;
    zoneLabelAr: string;
    stageKey: ComplexStageKey;
    notesAr?: string;
  }) {
    if (!activeOrgId) return;
    try {
      await saveDutyMut.mutateAsync({
        organizationId: activeOrgId,
        dayOfWeek: input.dayOfWeek,
        dutyKind: input.dutyKind,
        staffName: input.staffName,
        zoneLabelAr: input.zoneLabelAr,
        stageKey: input.stageKey,
        notesAr: input.notesAr,
      });
      toast.success("تم حفظ المناوبة في قاعدة البيانات وربطها بالانتظار العادل.");
      await Promise.all([dutiesQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ المناوبة.");
    }
  }

  async function handleDeleteDuty(dutyId: number) {
    if (!activeOrgId) return;
    setDeletingDutyId(dutyId);
    try {
      await deleteDutyMut.mutateAsync({ organizationId: activeOrgId, dutyId });
      toast.success("تم حذف المناوبة.");
      await Promise.all([dutiesQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حذف المناوبة.");
    } finally {
      setDeletingDutyId(null);
    }
  }

  async function handleTriggerSafeDrill(input: {
    drillType: SafeDrillType;
    assemblyPointAr: string;
    instructionsAr: string;
  }) {
    if (!activeOrgId) return;
    try {
      await triggerDrillMut.mutateAsync({
        organizationId: activeOrgId,
        drillType: input.drillType,
        assemblyPointAr: input.assemblyPointAr,
        instructionsAr: input.instructionsAr,
      });
      toast.warning("تم إطلاق تجربة الإخلاء الحية (SAFE-DRILL) وتفعيل تنبيه الطوارئ على شاشات الكشك.");
      await Promise.all([drillsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إطلاق تجربة الإخلاء.");
    }
  }

  async function handleCompleteSafeDrill(input: {
    drillId: number;
    durationSeconds: number;
    participantsCount: number;
    notesAr: string;
  }) {
    if (!activeOrgId) return;
    try {
      const res = await completeDrillMut.mutateAsync({
        organizationId: activeOrgId,
        drillId: input.drillId,
        durationSeconds: input.durationSeconds,
        participantsCount: input.participantsCount,
        notesAr: input.notesAr,
      });
      toast.success(
        res.linkedSafeLogRecordId
          ? `تم إنهاء تجربة الإخلاء وتوثيقها تلقائيًا في سجل SAFE-LOG #${res.linkedSafeLogRecordId}.`
          : "تم إنهاء وتوثيق تجربة الإخلاء بنجاح.",
      );
      await Promise.all([drillsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إنهاء تجربة الإخلاء.");
    }
  }

  async function handleSaveIqama(input: {
    staffNameAr: string;
    jobTitleAr: string;
    nationalityAr: string;
    iqamaLast4: string;
    expiryDateIso: string;
    notesAr?: string;
  }) {
    if (!activeOrgId) return;
    setIqamaForbiddenMessage(null);
    try {
      await saveIqamaMut.mutateAsync({
        organizationId: activeOrgId,
        staffNameAr: input.staffNameAr,
        jobTitleAr: input.jobTitleAr,
        nationalityAr: input.nationalityAr,
        iqamaLast4: input.iqamaLast4,
        expiryDateIso: input.expiryDateIso,
        notesAr: input.notesAr,
      });
      toast.success("تم حفظ سجل الإقامة (مقنّع آخر ٤ أرقام وفق PDPL).");
      await Promise.all([iqamasQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      if (isIqamaAdminForbiddenError(err)) {
        const msg = err instanceof Error ? err.message : "الوصول محصور لمدير المدرسة أو الوكيل.";
        setIqamaForbiddenMessage(msg);
        toast.error(msg);
        return;
      }
      toast.error(err instanceof Error ? err.message : "تعذر حفظ سجل الإقامة.");
    }
  }

  async function handleUpdateIqamaStatus(input: { iqamaId: number; status: IqamaStatus }) {
    if (!activeOrgId) return;
    setUpdatingIqamaId(input.iqamaId);
    try {
      await updateIqamaStatusMut.mutateAsync({
        organizationId: activeOrgId,
        iqamaId: input.iqamaId,
        status: input.status,
      });
      toast.success("تم تحديث حالة تجديد الإقامة.");
      await Promise.all([iqamasQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تحديث حالة الإقامة.");
    } finally {
      setUpdatingIqamaId(null);
    }
  }

  async function handleCreatePoll(input: {
    titleAr: string;
    descriptionAr?: string;
    category: StaffPollCategory;
    options: Array<{ id: string; labelAr: string }>;
  }) {
    if (!activeOrgId) return;
    try {
      await createPollMut.mutateAsync({
        organizationId: activeOrgId,
        titleAr: input.titleAr,
        descriptionAr: input.descriptionAr,
        category: input.category,
        options: input.options,
      });
      toast.success("تم إنشاء استطلاع المنسوبين وتوليد رابط ورمز QR بنجاح.");
      await Promise.all([pollsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إنشاء الاستطلاع.");
    }
  }

  async function handleClosePoll(pollId: number) {
    if (!activeOrgId) return;
    setClosingPollId(pollId);
    try {
      await closePollMut.mutateAsync({ organizationId: activeOrgId, pollId });
      toast.success("تم إغلاق التصويت واعتماد نتائجه.");
      await Promise.all([pollsQuery.refetch(), overviewQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إغلاق التصويت.");
    } finally {
      setClosingPollId(null);
    }
  }

  async function handleExportTermPlanPdf() {
    if (!activeOrgId) return;
    try {
      const res = await exportTermPlanPdfMut.mutateAsync({
        organizationId: activeOrgId,
        termLabelAr: "الفصل الدراسي الأول",
        academicYear: "1448هـ",
        numeralMode,
      });
      triggerTimingBase64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success("تم توليد وتنزيل خطة الفصل الدراسي المجمّعة PDF بنجاح.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تصدير خطة الفصل PDF.");
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="school-timing-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  منظومة التوقيت والانتظار العادل والجرس (SCH-TIMING)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  LOG-15 ذرّي · Offline Kiosk · ١١٤ وثيقة حية
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                مركز الجداول والانتظار العادل والجرس الذكي — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                استيراد ذاتي لجداول aSc والعرف 7 وإكسل مع شهادة العدالة من {formatTimingNumber(100, numeralMode)}، محرك انتظار {formatTimingNumber(25, numeralMode)} حصة بتصعيد 3 مستويات واستئذان 9:00 ص، أذان 15 مدينة سعودية وشاشة الكشك بلا إنترنت، المناوبات وتجارب SAFE-DRILL، متابعة الإقامات، وتصويت المنسوبين QR.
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
                <p className="text-[11px] text-emerald-100">عدالة الجدول / ١٠٠</p>
                <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                  {kpis.activeFairnessScore != null
                    ? `${formatTimingNumber(kpis.activeFairnessScore, numeralMode)}/100`
                    : "—"}
                </p>
              </div>
              <div className="rounded-xl bg-white/10 px-3 py-2">
                <p className="text-[11px] text-emerald-100">انتظار اليوم</p>
                <p className="text-lg font-black text-white tabular-nums">
                  {formatTimingNumber(kpis.todayWaitingCount, numeralMode)}
                </p>
              </div>
              <div className="rounded-xl bg-white/10 px-3 py-2">
                <p className="text-[11px] text-emerald-100">الجرس والمدينة</p>
                <p className="truncate text-sm font-black text-white">
                  {kpis.activeCityNameAr}
                </p>
              </div>
              <div className="rounded-xl bg-white/10 px-3 py-2">
                <p className="text-[11px] text-emerald-100">إقامات تنبيه</p>
                <p className="text-lg font-black text-white tabular-nums">
                  {formatTimingNumber(kpis.expiringIqamasCount, numeralMode)}
                </p>
              </div>
              <div className="col-span-2 rounded-xl bg-white/10 px-3 py-2 sm:col-span-1">
                <p className="text-[11px] text-emerald-100">وثائق ذكية حية</p>
                <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                  {formatTimingNumber(kpis.liveSmartDocsCount, numeralMode)}
                </p>
              </div>
            </div>
          )}

          <nav
            aria-label="روابط سريعة لوحدات المدرسة المساندة"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/timetable-solver"
              data-testid="timing-open-solver-cta"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#F3DFA2]/60 bg-[#C8A24B] px-3.5 text-[#082C21] font-black shadow-xs transition hover:bg-[#D9B664]"
            >
              المولد الخوارزمي للمسارات الـ {formatTimingNumber(5, numeralMode)}
            </Link>
            <Link
              href="/support/exam-proctor"
              data-testid="timing-open-exam-proctor-cta"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#F3DFA2]/45 bg-white/15 px-3.5 text-[#F3DFA2] font-black transition hover:bg-white/25"
            >
              لجان الاختبارات والملاحظة ({formatTimingNumber(23, numeralMode)} نموذجًا)
            </Link>
            <Link
              href="/support/year-rollover"
              data-testid="timing-open-year-rollover-cta"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 text-emerald-50 font-bold transition hover:bg-white/20"
            >
              ترحيل العام الدراسي وحفظ الأرشيف (M-06)
            </Link>
            <Link
              href="/modules/support?tab=safe-log"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              سجل الأمن والسلامة (SAFE-LOG)
            </Link>
            <Link
              href="/support/health"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              الصحة المدرسية (SCH-HEALTH)
            </Link>
            <Link
              href="/support/pe-sports"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              التربية البدنية (PE-SPORTS)
            </Link>
            <Link
              href="/official-forms"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              استوديو الوثائق الذكية ({formatTimingNumber(114, numeralMode)})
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
              لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه لعزل الجداول والانتظار وسجلات الإقامات.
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

        {/* 7 Keyboard-Accessible Single-Row Scrollable RTL Tabs (WCAG 1.4.1 non-color underline + emerald fill) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="أقسام منظومة التوقيت المدرسي والانتظار العادل"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {SCHOOL_TIMING_TABS.map((tab, idx) => {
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
                  id={`timing-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`timing-tab-${tab.id}`}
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
                  <span className="whitespace-nowrap">{formatTimingText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`timing-panel-${activeTab}`}
          aria-labelledby={`timing-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "fairness" && (
            <TimingFairnessTab
              timetables={timetableViews}
              selectedTimetableId={selectedTimetableId}
              numeralMode={numeralMode}
              mdbFallbackMessage={mdbFallbackMessage}
              isImporting={importTimetableMut.isPending}
              isExportingPdf={exportFairnessPdfMut.isPending}
              onSelectTimetable={setSelectedTimetableId}
              onImportTimetable={handleImportTimetable}
              onExportFairnessPdf={handleExportFairnessPdf}
              onDismissMdbFallback={() => setMdbFallbackMessage(null)}
            />
          )}

          {activeTab === "waiting" && (
            <TimingWaitingTab
              dateIso={dateIso}
              assignments={waitingAssignmentViews}
              absences={absenceViews}
              numeralMode={numeralMode}
              conflictMessage={waitingConflictMessage}
              isSolving={reportAbsenceMut.isPending}
              isImportingCsv={importHuduriCsvMut.isPending}
              isRecordingEarlyExit={earlyExitMut.isPending}
              onChangeDateIso={setDateIso}
              onReportAbsenceAndSolve={handleReportAbsenceAndSolve}
              onImportHuduriCsv={handleImportHuduriCsv}
              onTriggerEarlyExitCascade={handleTriggerEarlyExitCascade}
              onDismissConflict={() => setWaitingConflictMessage(null)}
            />
          )}

          {activeTab === "bell-kiosk" && (
            <TimingBellKioskTab
              bellProfiles={bellProfileViews}
              kiosks={kioskViews}
              dateIso={dateIso}
              numeralMode={numeralMode}
              isSavingProfile={saveBellProfileMut.isPending}
              isActivatingProfile={activateBellProfileMut.isPending}
              isCreatingKiosk={createOrRotateKioskMut.isPending}
              onSaveBellProfile={handleSaveBellProfile}
              onActivateBellProfile={handleActivateBellProfile}
              onCreateOrRotateKiosk={handleCreateOrRotateKiosk}
            />
          )}

          {activeTab === "duties-drill" && (
            <TimingDutiesDrillTab
              duties={dutyViews}
              drills={drillViews}
              numeralMode={numeralMode}
              isSavingDuty={saveDutyMut.isPending}
              isDeletingDutyId={deletingDutyId}
              isTriggeringDrill={triggerDrillMut.isPending}
              isCompletingDrill={completeDrillMut.isPending}
              onSaveDuty={handleSaveDuty}
              onDeleteDuty={handleDeleteDuty}
              onTriggerSafeDrill={handleTriggerSafeDrill}
              onCompleteSafeDrill={handleCompleteSafeDrill}
            />
          )}

          {activeTab === "iqama" && (
            <TimingIqamaTab
              iqamas={iqamaViews}
              numeralMode={numeralMode}
              adminForbiddenMessage={iqamaForbiddenMessage}
              isSavingIqama={saveIqamaMut.isPending}
              updatingIqamaId={updatingIqamaId}
              onSaveIqama={handleSaveIqama}
              onUpdateIqamaStatus={handleUpdateIqamaStatus}
            />
          )}

          {activeTab === "term-vote" && (
            <TimingTermPlanVoteTab
              polls={pollViews}
              numeralMode={numeralMode}
              isCreatingPoll={createPollMut.isPending}
              closingPollId={closingPollId}
              isExportingTermPlanPdf={exportTermPlanPdfMut.isPending}
              onCreatePoll={handleCreatePoll}
              onClosePoll={handleClosePoll}
              onExportConsolidatedTermPlanPdf={handleExportTermPlanPdf}
            />
          )}

          {activeTab === "smart-docs" && (
            <TimingSmartDocsTab numeralMode={numeralMode} />
          )}
        </div>
      </div>
    </main>
  );
}

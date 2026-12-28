/**
 * SERS v8.2-S13 — Activity Ceiling (10%), 40h Volunteering, School Radio &
 * Cultural Ambassador «حيّاك / نهتم بك» + 13 Partnership Forms (`/support/activity-culture`)
 *
 * 4 Keyboard-Accessible Single-Row Scrollable RTL Tabs (ArrowLeft / ArrowRight / Home / End):
 *   1. النشاط الطلابي وسقف الـ 10% (ACT-CLUB)
 *   2. التطوع المدرسي (40 ساعة — حد 6/8 ساعات)
 *   3. الإذاعة المدرسية (act_radio_episodes + PDF A4)
 *   4. سفير الثقافة «حيّاك / نهتم بك» والشراكة الـ 13 نموذجًا (KS-12)
 *
 * Wired strictly to `trpc.activityCulture.*` with zero `unknown as Record` casts,
 * luxury Diriyah Emerald/Gold RTL UI, `١٢٣ ⇄ 123` toggle, and mobile-safe hero
 * (`pt-16 lg:pt-6` + `flex-col md:flex-row` + `overflow-x-hidden`).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Building2,
  Handshake,
  HeartHandshake,
  Radio,
  ShieldCheck,
  Sparkles,
  Trophy,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
  type PartnershipFormCode,
  type RadioEpisodeStatus,
} from "@shared/specialist-deepening-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  ActClubCeilingTab,
  type LogClubSessionPayload,
} from "@/components/specialists-v2/ActClubCeilingTab";
import {
  Volunteer40hTab,
  type LogVolunteerHoursPayload,
} from "@/components/specialists-v2/Volunteer40hTab";
import {
  SchoolRadioBuilderTab,
  type SaveRadioEpisodePayload,
} from "@/components/specialists-v2/SchoolRadioBuilderTab";
import {
  CulturalAmbassador13FormsTab,
  type CreatePartnershipRecordPayload,
} from "@/components/specialists-v2/CulturalAmbassador13FormsTab";
import {
  extractSpecialistS13Error,
  formatS13Number,
  formatS13Text,
  resolveActivityCeiling409Alternatives,
  triggerS13Base64Download,
  type ExtractedSpecialistS13Error,
} from "@/components/specialists-v2/specialists-v2-formatters";
import type {
  ActClubCeilingConflictAlert,
  ActClubCeilingSummaryView,
  ActClubSessionView,
  ActivityCultureTabId,
  PartnershipRecordView,
  RadioEpisodeView,
  VolunteerLogView,
} from "@/components/specialists-v2/specialists-v2-ui-types";

export interface ActivityCultureTabDef {
  readonly id: ActivityCultureTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const ACTIVITY_CULTURE_TABS: readonly ActivityCultureTabDef[] = [
  {
    id: "act-club-ceiling",
    labelAr: "النشاط الطلابي وسقف الـ 10% (ACT-CLUB)",
    icon: Trophy,
  },
  {
    id: "volunteer-40h",
    labelAr: "التطوع المدرسي (40 ساعة — حد 6/8 ساعات)",
    icon: HeartHandshake,
  },
  {
    id: "school-radio",
    labelAr: "الإذاعة المدرسية (PDF A4)",
    icon: Radio,
  },
  {
    id: "partnership-13",
    labelAr: "سفير الثقافة «حيّاك / نهتم بك» والشراكة (13 نموذجًا)",
    icon: Handshake,
  },
] as const;

function readInitialActivityTab(): ActivityCultureTabId {
  if (typeof window === "undefined") return "act-club-ceiling";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (
    tab === "act-club-ceiling" ||
    tab === "volunteer-40h" ||
    tab === "school-radio" ||
    tab === "partnership-13"
  ) {
    return tab;
  }
  return "act-club-ceiling";
}

export default function ActivityCulturePage() {
  const [activeTab, setActiveTab] = useState<ActivityCultureTabId>(readInitialActivityTab);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);

  const [clubGradeFilter, setClubGradeFilter] = useState("G10");
  const [clubTermFilter, setClubTermFilter] = useState("1448-T2");
  const [volunteerStudentFilter, setVolunteerStudentFilter] = useState("");

  const [ceilingConflict, setCeilingConflict] = useState<ActClubCeilingConflictAlert | null>(null);
  const [volunteerError, setVolunteerError] = useState<ExtractedSpecialistS13Error | null>(null);
  const [radioConflict, setRadioConflict] = useState<ExtractedSpecialistS13Error | null>(null);
  const [isReloadingRadio, setIsReloadingRadio] = useState(false);
  const [downloadingEpisodeId, setDownloadingEpisodeId] = useState<number | null>(null);
  const [downloadingFormCode, setDownloadingFormCode] = useState<PartnershipFormCode | null>(null);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title =
      "النشاط الطلابي (10%) والتطوع (40 ساعة) والإذاعة المدرسية وسفير الثقافة «حيّاك / نهتم بك» | منصة سيرس SERS";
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

  // ── Live tRPC Queries (`trpc.activityCulture.*`) ──
  const clubQuery = trpc.activityCulture.listClubSessionsWithCeiling.useQuery(
    {
      organizationId: activeOrgId,
      gradeCode: clubGradeFilter || undefined,
      academicTerm: clubTermFilter || undefined,
    },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const volunteerQuery = trpc.activityCulture.listStudentVolunteerProgress.useQuery(
    {
      organizationId: activeOrgId,
      studentAliasId: volunteerStudentFilter.trim() || undefined,
    },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const radioQuery = trpc.activityCulture.listRadioEpisodes.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const partnershipQuery = trpc.activityCulture.listPartnershipRecords.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  // ── Strongly-Typed View Projections (ZERO unknown-as-Record casts!) ──
  const clubSessions: ActClubSessionView[] = useMemo(() => {
    const list = clubQuery.data?.sessions ?? [];
    return list.map((s) => ({
      id: s.id,
      organizationId: s.organizationId,
      gradeCode: s.gradeCode,
      gradeLabelAr: s.gradeLabelAr,
      academicTerm: s.academicTerm,
      clubNameAr: s.clubNameAr,
      clubDomain: s.clubDomain,
      activityTitleAr: s.activityTitleAr,
      sessionDateIso: s.sessionDateIso,
      scheduledSlot: s.scheduledSlot,
      periodsConsumed: s.periodsConsumed,
      termQuotaPeriods: s.termQuotaPeriods,
      participantsCount: s.participantsCount,
      notesAr: s.notesAr,
      createdAtIso: s.createdAtIso,
    }));
  }, [clubQuery.data]);

  const ceilingSummary: ActClubCeilingSummaryView | null = useMemo(() => {
    const first = clubQuery.data?.ceilingsByGradeTerm[0];
    if (!first) return null;
    return {
      gradeCode: first.gradeCode,
      academicTerm: first.academicTerm,
      termQuotaPeriods: first.termQuotaPeriods,
      ceilingPercent: first.ceilingPercent,
      maxAllowedPeriods: first.maxAllowedPeriods,
      consumedPeriods: first.consumedPeriods,
      remainingPeriods: first.remainingPeriods,
      utilizationPercent: first.utilizationPercent,
      exceeded: first.isAtLimit,
    };
  }, [clubQuery.data]);

  const volunteerLogs: VolunteerLogView[] = useMemo(() => {
    const list = volunteerQuery.data?.logs ?? [];
    return list.map((l) => ({
      id: l.id,
      organizationId: l.organizationId,
      studentAliasId: l.studentAliasId,
      studentGradeLabelAr: l.studentGradeLabelAr,
      academicYear: l.academicYear,
      opportunityTitleAr: l.opportunityTitleAr,
      category: l.category,
      activityDateIso: l.activityDateIso,
      dayType: l.dayType,
      startMinutes: l.startMinutes,
      endMinutes: l.endMinutes,
      hoursDecimal: l.hoursDecimal,
      verificationStatus: l.verificationStatus,
      externalPlatformRef: l.externalPlatformRef,
      notesAr: l.notesAr,
      createdAtIso: l.createdAtIso,
    }));
  }, [volunteerQuery.data]);

  const activeVolunteerProgress = useMemo(() => {
    const students = volunteerQuery.data?.students ?? [];
    if (volunteerStudentFilter.trim()) {
      const exact = students.find((s) => s.studentAliasId === volunteerStudentFilter.trim());
      if (exact) return exact.progress;
    }
    return students[0]?.progress ?? null;
  }, [volunteerQuery.data, volunteerStudentFilter]);

  const radioEpisodes: RadioEpisodeView[] = useMemo(() => {
    const list = radioQuery.data?.episodes ?? [];
    return list.map((ep) => ({
      id: ep.id,
      organizationId: ep.organizationId,
      titleAr: ep.titleAr,
      episodeDateIso: ep.episodeDateIso,
      themeTopicAr: ep.themeTopicAr,
      linkedModuleCode: ep.linkedModuleCode,
      gradeScopeAr: ep.gradeScopeAr,
      supervisorNameAr: ep.supervisorNameAr,
      segments: ep.segments,
      readinessScore: ep.readinessScore,
      status: ep.status,
      revision: ep.revision,
      updatedAtIso: ep.updatedAtIso,
    }));
  }, [radioQuery.data]);

  const partnershipRecords: PartnershipRecordView[] = useMemo(() => {
    const list = partnershipQuery.data?.records ?? [];
    return list.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      formCode: r.formCode,
      programTrack: r.programTrack,
      titleAr: r.titleAr,
      academicYear: r.academicYear,
      eventDateIso: r.eventDateIso,
      partnerNameAr: r.partnerNameAr,
      ambassadorNameAr: r.ambassadorNameAr,
      beneficiariesCount: r.beneficiariesCount,
      summaryAr: r.summaryAr,
      formFields: r.formFields,
      status: r.status,
      createdAtIso: r.createdAtIso,
    }));
  }, [partnershipQuery.data]);

  // ── Live Mutations ──
  const logClubMut = trpc.activityCulture.logClubActivitySession.useMutation();
  const logVolMut = trpc.activityCulture.logVolunteerHours.useMutation();
  const saveRadioMut = trpc.activityCulture.saveRadioEpisode.useMutation();
  const statusRadioMut = trpc.activityCulture.updateRadioStatus.useMutation();
  const exportRadioPdfMut = trpc.activityCulture.exportRadioScriptPdf.useMutation();
  const createPartnershipMut = trpc.activityCulture.createPartnershipRecord.useMutation();
  const exportPartnershipPdfMut = trpc.activityCulture.exportPartnershipFormPdf.useMutation();

  function selectTabWithScroll(nextIndex: number) {
    const nextTab = ACTIVITY_CULTURE_TABS[nextIndex];
    if (!nextTab) return;
    setActiveTab(nextTab.id);
    const btn = tabButtonRefs.current[nextIndex];
    btn?.focus();
    btn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    const total = ACTIVITY_CULTURE_TABS.length;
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

  async function handleLogClubSession(payload: LogClubSessionPayload) {
    if (!activeOrgId) return;
    setCeilingConflict(null);
    try {
      await logClubMut.mutateAsync({
        organizationId: activeOrgId,
        ...payload,
      });
      await clubQuery.refetch();
      toast.success("تم تسجيل فعالية النادي الطلابي ضمن سقف الـ 10% بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      if (
        info.kind === "activity_ceiling_10pct_409" ||
        info.messageAr.includes(ACTIVITY_CEILING_10PCT_EXCEEDED_CODE)
      ) {
        const alternatives = resolveActivityCeiling409Alternatives({
          termQuotaPeriods: payload.termQuotaPeriods,
          consumedPeriodsBefore: ceilingSummary?.consumedPeriods ?? null,
          requestedPeriods: Math.max(payload.periodsConsumed, 1),
        });
        setCeilingConflict({
          messageAr: info.messageAr,
          alternatives,
        });
        void clubQuery.refetch();
      }
      toast.error(info.titleAr);
    }
  }

  async function handleLogVolunteerHours(payload: LogVolunteerHoursPayload) {
    if (!activeOrgId) return;
    setVolunteerError(null);
    try {
      await logVolMut.mutateAsync({
        organizationId: activeOrgId,
        ...payload,
      });
      await volunteerQuery.refetch();
      toast.success("تم اعتماد ساعات التطوع وتحديث مؤشر الـ 40 ساعة بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setVolunteerError(info);
      toast.error(info.titleAr);
    }
  }

  async function handleSaveRadioEpisode(payload: SaveRadioEpisodePayload) {
    if (!activeOrgId) return;
    setRadioConflict(null);
    try {
      await saveRadioMut.mutateAsync({
        organizationId: activeOrgId,
        id: payload.episodeId,
        expectedRevision: payload.expectedRevision,
        titleAr: payload.titleAr,
        episodeDateIso: payload.episodeDateIso,
        themeTopicAr: payload.themeTopicAr,
        gradeScopeAr: payload.gradeScopeAr,
        supervisorNameAr: payload.supervisorNameAr,
        segments: payload.segments,
        status: payload.status,
      });
      await radioQuery.refetch();
      toast.success("تم حفظ الحلقة الإذاعية بنجاح.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setRadioConflict(info);
      toast.error(info.titleAr);
    }
  }

  async function handleUpdateRadioStatus(episodeId: number, status: RadioEpisodeStatus) {
    if (!activeOrgId) return;
    setRadioConflict(null);
    const current = radioEpisodes.find((ep) => ep.id === episodeId);
    try {
      await statusRadioMut.mutateAsync({
        organizationId: activeOrgId,
        id: episodeId,
        status,
        expectedRevision: current?.revision,
      });
      await radioQuery.refetch();
      toast.success("تم تحديث حالة الحلقة الإذاعية.");
    } catch (err) {
      const info = extractSpecialistS13Error(err);
      setRadioConflict(info);
      toast.error(info.titleAr);
    }
  }

  async function handleExportRadioPdf(episodeId: number) {
    if (!activeOrgId) return;
    setDownloadingEpisodeId(episodeId);
    try {
      const res = await exportRadioPdfMut.mutateAsync({
        organizationId: activeOrgId,
        id: episodeId,
        numeralMode,
      });
      triggerS13Base64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success("تم تصدير نص الإذاعة المدرسية A4 PDF بنجاح.");
    } catch (err) {
      toast.error(extractSpecialistS13Error(err).messageAr);
    } finally {
      setDownloadingEpisodeId(null);
    }
  }

  async function handleCreatePartnershipRecord(payload: CreatePartnershipRecordPayload) {
    if (!activeOrgId) return;
    try {
      await createPartnershipMut.mutateAsync({
        organizationId: activeOrgId,
        ...payload,
      });
      await partnershipQuery.refetch();
      toast.success(`تم حفظ سجل النموذج ${payload.formCode} بنجاح.`);
    } catch (err) {
      toast.error(extractSpecialistS13Error(err).messageAr);
    }
  }

  async function handleExportPartnershipPdf(params: {
    formCode: PartnershipFormCode;
    recordId?: number;
  }) {
    if (!activeOrgId) return;
    setDownloadingFormCode(params.formCode);
    try {
      const res = await exportPartnershipPdfMut.mutateAsync({
        organizationId: activeOrgId,
        formCode: params.formCode,
        recordId: params.recordId,
        numeralMode,
      });
      triggerS13Base64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success(`تم تنزيل النموذج ${res.formCode} كملف A4 PDF بنجاح.`);
    } catch (err) {
      toast.error(extractSpecialistS13Error(err).messageAr);
    } finally {
      setDownloadingFormCode(null);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="activity-culture-page"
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
                  النشاط الطلابي وسفير الثقافة المؤسسية — SERS v8.2-S13
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                  سقف 10% · تطوع 40 ساعة · إذاعة A4 · 13 نموذج شراكة KS-12
                </span>
              </div>

              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                النشاط الطلابي والتطوع والإذاعة وسفير الثقافة «حيّاك / نهتم بك» — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                {formatS13Text(
                  "حراسة آلية لسقف 10% من زمن الحصص ببديلين عمليين، متابعة 40 ساعة تطوع للتخرج الثانوي بحد 6/8 ساعات ومنع التداخل الزمني، منشئ الإذاعة المدرسية PDF، وحزمة الـ 13 نموذجًا لسفير الثقافة والشراكة المجتمعية.",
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
                      setCeilingConflict(null);
                      setVolunteerError(null);
                      setRadioConflict(null);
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
              <p className="text-[11px] text-emerald-100">فعاليات الأندية</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatS13Number(clubSessions.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">ساعات التطوع الموثّقة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatS13Number(volunteerQuery.data?.summary.totalVerifiedHours ?? 0, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">حلقات الإذاعة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatS13Number(radioEpisodes.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">نماذج الشراكة والثقافة</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatS13Number(13, numeralMode)} نموذجًا
              </p>
            </div>
          </div>

          <nav
            aria-label="روابط سريعة للتخصصات والنماذج"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/specialists-v2"
              className="inline-flex min-h-9 items-center rounded-lg bg-[#F3DFA2] px-3 text-[#0A4A38] transition hover:bg-[#f7e8b9]"
            >
              التخصصات المتقدمة واكتمال 136/136 وثيقة ذكية
            </Link>
            <Link
              href="/modules/specialist"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              وحدات المختصين الأساسية
            </Link>
          </nav>
        </header>

        {needsSchoolSelection && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-black text-amber-950"
          >
            لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه لعزل سجلات النشاط والتطوع والشراكة.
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

        {/* 4 Keyboard-Accessible Single-Row Scrollable RTL Tabs (WCAG 1.4.1 non-color underline) */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="أقسام منظومة النشاط والتطوع والإذاعة وسفير الثقافة"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {ACTIVITY_CULTURE_TABS.map((tab, idx) => {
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
                  id={`activity-culture-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`activity-culture-tab-${tab.id}`}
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
          id={`activity-culture-panel-${activeTab}`}
          aria-labelledby={`activity-culture-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "act-club-ceiling" && (
            <ActClubCeilingTab
              sessions={clubSessions}
              ceilingSummary={ceilingSummary}
              ceilingConflict={ceilingConflict}
              numeralMode={numeralMode}
              isLogging={logClubMut.isPending}
              onFilterChange={(g, t) => {
                setClubGradeFilter(g);
                setClubTermFilter(t);
              }}
              onLogSession={handleLogClubSession}
              onDismissConflict={() => setCeilingConflict(null)}
            />
          )}

          {activeTab === "volunteer-40h" && (
            <Volunteer40hTab
              studentAliasFilter={volunteerStudentFilter}
              logs={volunteerLogs}
              progress={activeVolunteerProgress}
              errorAlert={volunteerError}
              numeralMode={numeralMode}
              isLogging={logVolMut.isPending}
              onChangeStudentFilter={setVolunteerStudentFilter}
              onLogVolunteerHours={handleLogVolunteerHours}
              onDismissAlert={() => setVolunteerError(null)}
            />
          )}

          {activeTab === "school-radio" && (
            <SchoolRadioBuilderTab
              episodes={radioEpisodes}
              conflictAlert={radioConflict}
              downloadingEpisodeId={downloadingEpisodeId}
              numeralMode={numeralMode}
              isSaving={saveRadioMut.isPending}
              isUpdatingStatus={statusRadioMut.isPending}
              isReloadingConflict={isReloadingRadio}
              onSaveEpisode={handleSaveRadioEpisode}
              onUpdateStatus={handleUpdateRadioStatus}
              onExportScriptPdf={handleExportRadioPdf}
              onReloadFromServer={async () => {
                setIsReloadingRadio(true);
                try {
                  await radioQuery.refetch();
                  setRadioConflict(null);
                } finally {
                  setIsReloadingRadio(false);
                }
              }}
              onDismissConflict={() => setRadioConflict(null)}
            />
          )}

          {activeTab === "partnership-13" && (
            <CulturalAmbassador13FormsTab
              records={partnershipRecords}
              downloadingFormCode={downloadingFormCode}
              numeralMode={numeralMode}
              isCreating={createPartnershipMut.isPending}
              onCreateRecord={handleCreatePartnershipRecord}
              onExportFormPdf={handleExportPartnershipPdf}
            />
          )}
        </div>
      </div>
    </main>
  );
}

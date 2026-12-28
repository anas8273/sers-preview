/**
 * SERS v8.1-S8 — Teacher Daily Toolkit & Dynamic Portfolio Share Workspace (`/teaching/toolkit`)
 *
 * 6 Keyboard-Accessible Tabs (RTL ArrowLeft / ArrowRight / Home / End):
 *   1. الخطة الأسبوعية (`M-02`): weekly subject/homework/goals editor, cloud save, printable RTL A4 PDF.
 *   2. كشف المتابعة (`M-03`): class roster quick-mark participation/homework/skills sheet + RTL PDF export.
 *   3. بطاقات واتساب وصباح الخير (`M-05` + `C-03`): zero-cost WhatsApp card builder + «صباح الخير» school cards.
 *   4. بنك 120+ عبارة شهادة وتدريب (`C-01`): instant Arabic search & category filter + 1-click copy / CertificateBuilder.
 *   5. الرخصة المهنية (`M-13`): ETEC Professional License PD hours progress ring, standards checklist, renewal readiness.
 *   6. المراجع الصوتي للدرجات والباركود (`C-05`) ومشاركة الملف (`C-02`/`C-08`): Web Speech dictation + Dynamic QR Share.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Award,
  BookOpenCheck,
  Briefcase,
  CalendarDays,
  ClipboardCheck,
  MessageCircle,
  Mic,
  Sparkles,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  CERTIFICATE_PHRASE_BANK_2026,
  DEFAULT_TRACKING_COLUMNS,
  PHRASE_BANK_CATEGORIES,
  PROFESSIONAL_LICENSE_DOMAINS,
  PROFESSIONAL_LICENSE_STANDARDS,
  PROFESSIONAL_LICENSE_TIERS,
} from "@shared/teacher-toolkit-2026";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { WeeklyPlanTab, DEFAULT_WEEKLY_DAYS } from "@/components/toolkit/WeeklyPlanTab";
import { TrackingSheetTab } from "@/components/toolkit/TrackingSheetTab";
import { WhatsappCardsTab } from "@/components/toolkit/WhatsappCardsTab";
import { PhraseBankTab } from "@/components/toolkit/PhraseBankTab";
import { LicenseTrackerTab } from "@/components/toolkit/LicenseTrackerTab";
import {
  VoiceAndShareTab,
  type CreatePortfolioShareInput,
} from "@/components/toolkit/VoiceAndShareTab";
import {
  downloadToolkitPdfBase64,
  formatToolkitNumber,
  formatToolkitText,
} from "@/components/toolkit/toolkit-formatters";
import type {
  CertificatePhraseItemView,
  LicenseTrackerView,
  PortfolioShareLinkView,
  TeacherToolkitTabId,
  TrackingMarkLevel,
  TrackingSheetView,
  WeeklyPlanDayRow,
  WeeklyPlanView,
} from "@/components/toolkit/toolkit-ui-types";

export interface TeacherToolkitTabDef {
  readonly id: TeacherToolkitTabId;
  readonly labelAr: string;
  readonly shortLabelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const TEACHER_TOOLKIT_TABS: readonly TeacherToolkitTabDef[] = [
  { id: "weekly-plan", labelAr: "الخطة الأسبوعية (M-02)", shortLabelAr: "الخطة الأسبوعية", icon: CalendarDays },
  { id: "tracking-sheet", labelAr: "كشف المتابعة (M-03)", shortLabelAr: "كشف المتابعة", icon: ClipboardCheck },
  { id: "whatsapp-cards", labelAr: "بطاقات واتساب وصباح الخير", shortLabelAr: "بطاقات واتساب", icon: MessageCircle },
  { id: "phrase-bank", labelAr: "بنك 126 عبارة شهادة وتدريب", shortLabelAr: "بنك العبارات", icon: BookOpenCheck },
  { id: "license-tracker", labelAr: "الرخصة المهنية (M-13)", shortLabelAr: "الرخصة المهنية", icon: Award },
  { id: "voice-share", labelAr: "المراجع الصوتي ومشاركة QR", shortLabelAr: "الصوتي و QR", icon: Mic },
] as const;

const AUDIENCE_LABELS: Record<"student" | "teacher" | "parent" | "general", string> = {
  student: "للطلاب والطالبات",
  teacher: "للمعلمين والمنسوبين",
  parent: "لأولياء الأمور",
  general: "عام للمجتمع المدرسي",
};

function levelToScore10(level: TrackingMarkLevel): number | "absent" {
  if (level === "excellent") return 10;
  if (level === "good") return 8;
  if (level === "needs_support") return 5;
  return "absent";
}

function score10ToLevel(val: number | "absent" | "excused" | null | undefined): TrackingMarkLevel {
  if (val === "absent" || val === "excused") return "absent";
  if (typeof val !== "number") return "good";
  if (val >= 9) return "excellent";
  if (val >= 7) return "good";
  return "needs_support";
}

export default function TeacherToolkitPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<TeacherToolkitTabId>("weekly-plan");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title = "حقيبة المعلم اليومية ومشاركة الملف (S8) | منصة سيرس SERS";
  }, []);

  const teacherNameAr = user?.name?.trim() || "المعلم / المعلمة";
  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const activeOrg = orgsQuery.data?.[0];
  const schoolNameAr = activeOrg?.name || "مدرسة الدرعية النموذجية";

  // Live Queries
  const weeklyPlansQuery = trpc.teacherToolkit.weeklyPlans.list.useQuery(undefined, {
    enabled: activeTab === "weekly-plan",
    retry: false,
    refetchOnWindowFocus: false,
  });

  const trackingSheetsQuery = trpc.teacherToolkit.trackingSheets.list.useQuery(undefined, {
    enabled: activeTab === "tracking-sheet",
    retry: false,
    refetchOnWindowFocus: false,
  });

  const licenseQuery = trpc.teacherToolkit.license.getProgress.useQuery(undefined, {
    enabled: activeTab === "license-tracker",
    retry: false,
    refetchOnWindowFocus: false,
  });

  const shareLinksQuery = trpc.teacherToolkit.portfolioShare.list.useQuery(undefined, {
    enabled: activeTab === "voice-share",
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Mutations
  const saveWeeklyPlanMut = trpc.teacherToolkit.weeklyPlans.save.useMutation();
  const exportWeeklyPlanPdfMut = trpc.teacherToolkit.weeklyPlans.exportPdf.useMutation();
  const saveTrackingSheetMut = trpc.teacherToolkit.trackingSheets.save.useMutation();
  const exportTrackingPdfMut = trpc.teacherToolkit.trackingSheets.exportPdf.useMutation();
  const saveLicenseMut = trpc.teacherToolkit.license.saveProgress.useMutation();
  const createShareMut = trpc.teacherToolkit.portfolioShare.create.useMutation();

  // Canonical 126 Saudi phrases from shared/teacher-toolkit-2026.ts
  const phraseBankViews: CertificatePhraseItemView[] = useMemo(() => {
    const catLabels = new Map(PHRASE_BANK_CATEGORIES.map((c) => [c.id, c.labelAr]));
    return CERTIFICATE_PHRASE_BANK_2026.map((entry) => ({
      id: entry.id,
      categoryId: entry.category,
      categoryLabelAr: catLabels.get(entry.category) ?? entry.category,
      audienceLabelAr: AUDIENCE_LABELS[entry.audience],
      titleAr: entry.titleAr,
      bodyAr: entry.bodyAr,
      tags: entry.tags,
    }));
  }, []);

  // Normalized View Models
  const savedWeeklyPlans: WeeklyPlanView[] = useMemo(
    () =>
      (weeklyPlansQuery.data?.items ?? []).map((item) => ({
        id: item.id,
        titleAr: item.titleAr,
        subjectAr: item.subjectAr,
        gradeSectionAr: item.sectionAr ? `${item.gradeAr} — ${item.sectionAr}` : item.gradeAr,
        weekNumber: item.weekNumber,
        termLabelAr: item.academicTerm ?? "الفصل الدراسي 1448هـ",
        hijriRangeAr: item.hijriDateRange ?? "1448هـ",
        days: (item.daysJson ?? []).map((d, idx) => ({
          dayKey: (["sun", "mon", "tue", "wed", "thu"][idx] ?? "sun") as WeeklyPlanDayRow["dayKey"],
          dayLabelAr: d.dayLabelAr || DEFAULT_WEEKLY_DAYS[idx]?.dayLabelAr || "الأحد",
          lessonTopicAr: d.lessonTitle ?? "",
          goalsAr: d.learningObjectives ?? "",
          homeworkAr: d.homework ?? "",
          notesAr: d.notes ?? d.classActivities ?? "",
        })),
        updatedAtIso: item.updatedAt ? new Date(item.updatedAt).toISOString() : undefined,
      })),
    [weeklyPlansQuery.data],
  );

  const savedTrackingSheets: TrackingSheetView[] = useMemo(
    () =>
      (trackingSheetsQuery.data?.items ?? []).map((sheet) => ({
        id: sheet.id,
        titleAr: sheet.titleAr,
        subjectAr: sheet.subjectAr,
        gradeSectionAr: sheet.sectionAr ? `${sheet.gradeAr} — ${sheet.sectionAr}` : sheet.gradeAr,
        weekLabelAr: sheet.academicTerm ?? "الفصل الدراسي 1448هـ",
        students: (sheet.rowsJson ?? []).map((row, idx) => {
          const participation = score10ToLevel(row.scores?.participation);
          const homework = score10ToLevel(row.scores?.homework);
          const skills = score10ToLevel(row.scores?.skills);
          const rawScore =
            typeof row.scores?.participation === "number"
              ? Math.min(10, row.scores.participation)
              : 8;
          return {
            id: `${sheet.id}-${idx}`,
            studentCode: row.studentCode,
            studentNameAr: row.studentName,
            participation,
            homework,
            skills,
            score: rawScore,
            noteAr: row.notes ?? "",
          };
        }),
        updatedAtIso: sheet.updatedAt ? new Date(sheet.updatedAt).toISOString() : undefined,
      })),
    [trackingSheetsQuery.data],
  );

  const licenseTrackerView: LicenseTrackerView = useMemo(() => {
    const progress = licenseQuery.data?.progress;
    const domainTitles = new Map(PROFESSIONAL_LICENSE_DOMAINS.map((d) => [d.code, d.titleAr]));
    const completedSet = new Set(progress?.completedStandards ?? ["PL-01", "PL-02", "PL-03", "PL-04"]);
    const tier = progress?.licenseTier ?? "practitioner";
    const tierSpec = PROFESSIONAL_LICENSE_TIERS[tier];

    return {
      tier,
      licenseNumber: progress?.licenseNumber ?? "ETEC-1448-00412",
      issueDateIso: progress?.issueDate ?? "2024-09-01",
      expiryDateIso: progress?.expiryDate ?? "2029-09-01",
      targetHours: progress?.targetPdHours ?? tierSpec.recommendedPdHours,
      completedHours: progress?.completedPdHours ?? 35,
      standards: PROFESSIONAL_LICENSE_STANDARDS.map((std) => ({
        code: std.code,
        titleAr: std.titleAr,
        domainAr: domainTitles.get(std.domainCode) ?? std.domainCode,
        completed: completedSet.has(std.code),
      })),
      activities: (progress?.pdEntries ?? [
        {
          id: "pd-seed-1",
          titleAr: "استراتيجيات التقويم التكويني ونواتج التعلم (نافس)",
          providerAr: "المعهد الوطني للتطوير المهني التعليمي",
          hours: 20,
          domainCode: "PL-D3",
          completedDate: "2026-10-15",
        },
        {
          id: "pd-seed-2",
          titleAr: "توظيف الأدوات الرقمية في التمايز الصفي",
          providerAr: "إدارة التدريب التربوي",
          hours: 15,
          domainCode: "PL-D2",
          completedDate: "2026-11-22",
        },
      ]).map((e) => ({
        id: e.id,
        titleAr: e.titleAr,
        providerAr: e.providerAr,
        hours: e.hours,
        completedDateIso: e.completedDate,
      })),
    };
  }, [licenseQuery.data]);

  const shareLinkViews: PortfolioShareLinkView[] = useMemo(
    () =>
      (shareLinksQuery.data?.items ?? [])
        .filter((i) => !i.isRevoked)
        .map((item) => ({
          id: item.id,
          token: item.shareToken,
          titleAr: item.titleAr,
          ownerNameAr: item.ownerDisplayName,
          roleTitleAr: item.ownerRoleAr ?? "معلم",
          schoolNameAr: item.schoolName ?? schoolNameAr,
          defaultViewMode: item.defaultViewMode,
          youtubeUrl: item.youtubeVideoUrl,
          isCumulativeMultiYear: item.isCumulativeMultiYear,
          yearsIncluded: item.academicYears,
          scanCount: item.qrScanCount,
          isActive: !item.isRevoked,
          createdAtIso: item.createdAt ? new Date(item.createdAt).toISOString() : new Date().toISOString(),
        })),
    [shareLinksQuery.data, schoolNameAr],
  );

  // Handlers
  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, idx: number) {
    let nextIdx: number | null = null;
    if (e.key === "ArrowLeft") nextIdx = (idx + 1) % TEACHER_TOOLKIT_TABS.length;
    else if (e.key === "ArrowRight") nextIdx = (idx - 1 + TEACHER_TOOLKIT_TABS.length) % TEACHER_TOOLKIT_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = TEACHER_TOOLKIT_TABS.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      setActiveTab(TEACHER_TOOLKIT_TABS[nextIdx].id);
      tabButtonRefs.current[nextIdx]?.focus();
    }
  }

  async function handleSaveWeeklyPlan(
    plan: Omit<WeeklyPlanView, "id" | "updatedAtIso"> & { id?: number | string },
  ) {
    try {
      const [gradePart, sectionPart] = plan.gradeSectionAr.split("—").map((s) => s.trim());
      await saveWeeklyPlanMut.mutateAsync({
        planId: typeof plan.id === "number" ? plan.id : undefined,
        organizationId: activeOrg?.id ?? null,
        titleAr: plan.titleAr,
        subjectAr: plan.subjectAr,
        gradeAr: gradePart || plan.gradeSectionAr,
        sectionAr: sectionPart || null,
        schoolName: schoolNameAr,
        weekNumber: plan.weekNumber,
        academicTerm: plan.termLabelAr,
        academicYear: "1448هـ",
        hijriDateRange: plan.hijriRangeAr,
        days: plan.days.map((d) => ({
          dayKey: d.dayKey,
          dayLabelAr: d.dayLabelAr,
          lessonTitle: d.lessonTopicAr,
          learningObjectives: d.goalsAr,
          classActivities: d.notesAr || "أنشطة تعلم نشط",
          homework: d.homeworkAr,
          notes: d.notesAr,
        })),
      });
      toast.success("تم حفظ الخطة الأسبوعية سحابيًا بنجاح.");
      await weeklyPlansQuery.refetch();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ الخطة الأسبوعية.");
    }
  }

  async function handleExportWeeklyPlanPdf(plan: WeeklyPlanView) {
    try {
      const [gradePart, sectionPart] = plan.gradeSectionAr.split("—").map((s) => s.trim());
      const res = await exportWeeklyPlanPdfMut.mutateAsync({
        planId: typeof plan.id === "number" ? plan.id : undefined,
        draft:
          typeof plan.id === "number"
            ? undefined
            : {
                titleAr: plan.titleAr,
                subjectAr: plan.subjectAr,
                gradeAr: gradePart || plan.gradeSectionAr,
                sectionAr: sectionPart || null,
                schoolName: schoolNameAr,
                weekNumber: plan.weekNumber,
                academicTerm: plan.termLabelAr,
                academicYear: "1448هـ",
                hijriDateRange: plan.hijriRangeAr,
                days: plan.days.map((d) => ({
                  dayKey: d.dayKey,
                  dayLabelAr: d.dayLabelAr,
                  lessonTitle: d.lessonTopicAr,
                  learningObjectives: d.goalsAr,
                  classActivities: d.notesAr || "أنشطة تعلم نشط",
                  homework: d.homeworkAr,
                  notes: d.notesAr,
                })),
              },
        teacherName: teacherNameAr,
        numeralMode,
      });
      downloadToolkitPdfBase64(res.pdfBase64, res.filename);
      toast.success("تم تنزيل الخطة الأسبوعية بصيغة A4 PDF.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تصدير الخطة الأسبوعية PDF.");
    }
  }

  async function handleSaveTrackingSheet(
    sheet: Omit<TrackingSheetView, "id" | "updatedAtIso"> & { id?: number | string },
  ) {
    try {
      const [gradePart, sectionPart] = sheet.gradeSectionAr.split("—").map((s) => s.trim());
      await saveTrackingSheetMut.mutateAsync({
        sheetId: typeof sheet.id === "number" ? sheet.id : undefined,
        organizationId: activeOrg?.id ?? null,
        titleAr: sheet.titleAr,
        subjectAr: sheet.subjectAr,
        gradeAr: gradePart || sheet.gradeSectionAr,
        sectionAr: sectionPart || null,
        schoolName: schoolNameAr,
        academicTerm: sheet.weekLabelAr,
        academicYear: "1448هـ",
        columns: [...DEFAULT_TRACKING_COLUMNS.slice(0, 3)],
        rows: sheet.students.map((st) => ({
          studentCode: st.studentCode,
          studentName: st.studentNameAr,
          scores: {
            participation: levelToScore10(st.participation),
            homework: levelToScore10(st.homework),
            skills: levelToScore10(st.skills),
          },
          notes: st.noteAr,
        })),
      });
      toast.success("تم حفظ كشف المتابعة الصفية سحابيًا.");
      await trackingSheetsQuery.refetch();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ كشف المتابعة.");
    }
  }

  async function handleExportTrackingSheetPdf(sheet: TrackingSheetView) {
    try {
      const [gradePart, sectionPart] = sheet.gradeSectionAr.split("—").map((s) => s.trim());
      const res = await exportTrackingPdfMut.mutateAsync({
        sheetId: typeof sheet.id === "number" ? sheet.id : undefined,
        draft:
          typeof sheet.id === "number"
            ? undefined
            : {
                titleAr: sheet.titleAr,
                subjectAr: sheet.subjectAr,
                gradeAr: gradePart || sheet.gradeSectionAr,
                sectionAr: sectionPart || null,
                schoolName: schoolNameAr,
                academicTerm: sheet.weekLabelAr,
                academicYear: "1448هـ",
                columns: [...DEFAULT_TRACKING_COLUMNS.slice(0, 3)],
                rows: sheet.students.map((st) => ({
                  studentCode: st.studentCode,
                  studentName: st.studentNameAr,
                  scores: {
                    participation: levelToScore10(st.participation),
                    homework: levelToScore10(st.homework),
                    skills: levelToScore10(st.skills),
                  },
                  notes: st.noteAr,
                })),
              },
        teacherName: teacherNameAr,
        numeralMode,
      });
      downloadToolkitPdfBase64(res.pdfBase64, res.filename);
      toast.success("تم تنزيل كشف المتابعة بصيغة PDF.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر تصدير كشف المتابعة PDF.");
    }
  }

  async function handleSaveLicense(tracker: LicenseTrackerView) {
    try {
      await saveLicenseMut.mutateAsync({
        licenseTier: tracker.tier,
        licenseNumber: tracker.licenseNumber,
        issueDate: tracker.issueDateIso,
        expiryDate: tracker.expiryDateIso,
        targetPdHours: tracker.targetHours,
        completedPdHours: tracker.completedHours,
        completedStandards: tracker.standards.filter((s) => s.completed).map((s) => s.code),
        pdEntries: tracker.activities.map((a) => ({
          id: a.id,
          titleAr: a.titleAr,
          providerAr: a.providerAr,
          hours: a.hours,
          domainCode: "PL-D2" as const,
          completedDate: a.completedDateIso,
        })),
      });
      toast.success("تم حفظ ملف الرخصة المهنية وساعات التطوير بنجاح.");
      await licenseQuery.refetch();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ بيانات الرخصة المهنية.");
    }
  }

  async function handleCreatePortfolioShare(input: CreatePortfolioShareInput) {
    try {
      await createShareMut.mutateAsync({
        titleAr: input.titleAr,
        ownerDisplayName: input.ownerDisplayName,
        ownerRoleAr: input.ownerRoleAr,
        schoolName: input.schoolName,
        defaultViewMode: input.defaultViewMode,
        isCumulativeMultiYear: input.isCumulativeMultiYear,
        academicYears: input.academicYears,
        youtubeVideoUrl: input.youtubeVideoUrl ?? null,
        youtubeVideoTitleAr: input.youtubeVideoTitleAr ?? null,
        recipientPhone: input.recipientPhone ?? null,
        baseOrigin: typeof window !== "undefined" ? window.location.origin : undefined,
        snapshot: {
          summaryAr: `ملف الإنجاز المهني التراكمي للأستاذ/ة ${input.ownerDisplayName} في ${input.schoolName}.`,
          themeId: "diriyah-emerald",
          stats: [
            { labelAr: "الأعوام المشمولة", value: String(input.academicYears.length) },
            { labelAr: "الحالة", value: "موثّق" },
          ],
          highlights: [
            {
              id: "hl-1",
              titleAr: "تطبيق استراتيجيات التعلم النشط والتقويم التكويني",
              categoryAr: "أداء تدريسي",
              descriptionAr: "توثيق خطط أسبوعية وكشوف متابعة رقمية ورفع نواتج التعلم في اختبارات نافس.",
              academicYear: input.academicYears[0] ?? "1448هـ",
              dateLabelAr: "الفصل الأول 1448هـ",
              standardCode: "ETEC-07",
            },
            {
              id: "hl-2",
              titleAr: "الشراكة الفاعلة مع أولياء الأمور عبر بطاقات التواصل",
              categoryAr: "شراكة أسرية",
              descriptionAr: "تفعيل بطاقات التقدير والمتابعة الأسبوعية لتعزيز انضباط الطلاب وحضورهم.",
              academicYear: input.academicYears[0] ?? "1448هـ",
              dateLabelAr: "الفصل الأول 1448هـ",
              standardCode: "ETEC-03",
            },
          ],
          milestones: input.academicYears.map((yr, idx) => ({
            id: `ms-${idx + 1}`,
            dateLabelAr: yr,
            academicYear: yr,
            titleAr: `توثيق شواهد الأداء الوظيفي للعام ${yr}`,
            summaryAr: "استكمال الشواهد التدريسية والأنشطة والتطوير المهني المعتمد.",
          })),
        },
      });
      toast.success("تم إصدار رابط ورمز QR الديناميكي لملف الإنجاز بنجاح!");
      await shareLinksQuery.refetch();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "تعذر إصدار رابط المشاركة الديناميكي.");
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="teacher-toolkit-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Briefcase className="h-3.5 w-3.5" aria-hidden="true" />
                  حقيبة المعلم اليومية ومشاركة الإنجاز (v8.1-S8)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {formatToolkitNumber(6, numeralMode)} أدوات يومية سحابية متكاملة
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                حقيبة المعلم اليومية — {schoolNameAr}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                الخطة الأسبوعية وكشف المتابعة بـ PDF عربي A4، بطاقات واتساب و«صباح الخير» المجانية، بنك{" "}
                {formatToolkitNumber(CERTIFICATE_PHRASE_BANK_2026.length, numeralMode)} عبارة شهادة وتدريب، متابع ساعات الرخصة المهنية (ETEC)، المراجع الصوتي للدرجات والباركود، ومشاركة ملف الإنجاز الديناميكي عبر QR.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
            </div>
          </div>

          <nav
            aria-label="روابط سريعة لأدوات المعلم"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/tools"
              className="inline-flex min-h-9 items-center rounded-lg bg-[#D4AF37] px-3 text-[#1A1404] transition hover:bg-[#e1be4d]"
            >
              ٧ أدوات مجانية عامة (/tools)
            </Link>
            <Link
              href="/certificates"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              منشئ الشهادات الفاخرة
            </Link>
            <Link
              href="/portfolio"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              استوديو ملف الإنجاز
            </Link>
          </nav>
        </header>

        {/* 6 Keyboard-Accessible Tabs */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="أقسام حقيبة المعلم اليومية"
            className="flex flex-wrap gap-1.5"
          >
            {TEACHER_TOOLKIT_TABS.map((tab, idx) => {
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
                  id={`toolkit-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`toolkit-tab-${tab.id}`}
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
                  <span>{formatToolkitText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`toolkit-panel-${activeTab}`}
          aria-labelledby={`toolkit-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "weekly-plan" && (
            <WeeklyPlanTab
              savedPlans={savedWeeklyPlans}
              schoolNameAr={schoolNameAr}
              teacherNameAr={teacherNameAr}
              numeralMode={numeralMode}
              isSaving={saveWeeklyPlanMut.isPending}
              isExportingPdf={exportWeeklyPlanPdfMut.isPending}
              onSavePlan={(plan) => void handleSaveWeeklyPlan(plan)}
              onExportPdf={(plan) => void handleExportWeeklyPlanPdf(plan)}
            />
          )}

          {activeTab === "tracking-sheet" && (
            <TrackingSheetTab
              savedSheets={savedTrackingSheets}
              schoolNameAr={schoolNameAr}
              teacherNameAr={teacherNameAr}
              numeralMode={numeralMode}
              isSaving={saveTrackingSheetMut.isPending}
              isExportingPdf={exportTrackingPdfMut.isPending}
              onSaveSheet={(sheet) => void handleSaveTrackingSheet(sheet)}
              onExportPdf={(sheet) => void handleExportTrackingSheetPdf(sheet)}
            />
          )}

          {activeTab === "whatsapp-cards" && (
            <WhatsappCardsTab
              defaultSchoolNameAr={schoolNameAr}
              defaultSenderNameAr={teacherNameAr}
              numeralMode={numeralMode}
            />
          )}

          {activeTab === "phrase-bank" && (
            <PhraseBankTab phrases={phraseBankViews} numeralMode={numeralMode} />
          )}

          {activeTab === "license-tracker" && (
            <LicenseTrackerTab
              initialTracker={licenseTrackerView}
              numeralMode={numeralMode}
              isSaving={saveLicenseMut.isPending}
              onSaveTracker={(tracker) => void handleSaveLicense(tracker)}
            />
          )}

          {activeTab === "voice-share" && (
            <VoiceAndShareTab
              shareLinks={shareLinkViews}
              defaultOwnerNameAr={teacherNameAr}
              defaultSchoolNameAr={schoolNameAr}
              numeralMode={numeralMode}
              isCreatingShare={createShareMut.isPending}
              onCreateShareLink={(input) => void handleCreatePortfolioShare(input)}
            />
          )}
        </div>
      </div>
    </main>
  );
}

/**
 * SERS v8.2-S12 — EXAM-PROCTOR Studio (`/support/exam-proctor`)
 *
 * 5 Keyboard-Accessible Single-Row Scrollable RTL Tabs (ArrowLeft / ArrowRight / Home / End):
 *   1. اللجان وتوزيع المقاعد المتداخل
 *   2. جدول الملاحظة (قفل المادة والأقارب 2026)
 *   3. حزمة الـ 23 نموذجًا PDF (`EXM-01..23`)
 *   4. بوابة رقم الجلوس العام (`KS-14`)
 *   5. إقرارات صلة القرابة 2026
 *
 * Wired live to `trpc.examProctor.*` with luxury Diriyah Emerald/Gold RTL UI,
 * `١٢٣ ⇄ 123` toggle, and mobile-safe hero (`pt-16 lg:pt-6` + `flex-col md:flex-row`).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  Building2,
  FileText,
  Grid3X3,
  Lock,
  QrCode,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type {
  ExamFormCode,
  ExamStudentSeatInput,
} from "@shared/exam-proctor-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  ExamCommitteesSeatsTab,
  type CreateExamSessionPayload,
  type SaveExamCommitteePayload,
} from "@/components/exam-proctor/ExamCommitteesSeatsTab";
import {
  ExamProctorScheduleTab,
  type AssignProctorPayload,
  type AutoAssignProctorsPayload,
} from "@/components/exam-proctor/ExamProctorScheduleTab";
import { ExamFormsPack23Tab } from "@/components/exam-proctor/ExamFormsPack23Tab";
import { ExamPublicPortalTab } from "@/components/exam-proctor/ExamPublicPortalTab";
import {
  ExamKinship2026Tab,
  type SaveKinshipDeclarationPayload,
} from "@/components/exam-proctor/ExamKinship2026Tab";
import {
  extractExamS12Error,
  formatExamNumber,
  formatExamText,
  triggerExamProctorBase64Download,
  type ExtractedExamS12Error,
} from "@/components/exam-proctor/exam-proctor-formatters";
import type {
  ExamCommitteeView,
  ExamKinshipDeclarationView,
  ExamProctorAssignmentView,
  ExamProctorTabId,
  ExamSeatAssignmentView,
  ExamSessionView,
} from "@/components/exam-proctor/exam-proctor-ui-types";

export interface ExamProctorTabDef {
  readonly id: ExamProctorTabId;
  readonly labelAr: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

export const EXAM_PROCTOR_TABS: readonly ExamProctorTabDef[] = [
  { id: "committees", labelAr: "اللجان وتوزيع المقاعد المتداخل", icon: Grid3X3 },
  { id: "proctoring", labelAr: "جدول الملاحظة (قفل المادة والأقارب 2026)", icon: UserCheck },
  { id: "forms-23", labelAr: "حزمة الـ 23 نموذجًا PDF (EXM-01..23)", icon: FileText },
  { id: "public-seat", labelAr: "بوابة رقم الجلوس العام (KS-14)", icon: QrCode },
  { id: "kinship-2026", labelAr: "إقرارات صلة القرابة 2026", icon: Lock },
] as const;

function readInitialExamTab(): ExamProctorTabId {
  if (typeof window === "undefined") return "committees";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (
    tab === "committees" ||
    tab === "proctoring" ||
    tab === "forms-23" ||
    tab === "public-seat" ||
    tab === "kinship-2026"
  ) {
    return tab;
  }
  return "committees";
}

export default function ExamProctorPage() {
  const [activeTab, setActiveTab] = useState<ExamProctorTabId>(readInitialExamTab);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [adjacentSameGradeCount, setAdjacentSameGradeCount] = useState<number | null>(null);
  const [proctorConflictAlert, setProctorConflictAlert] = useState<ExtractedExamS12Error | null>(
    null,
  );
  const [autoAssignSummary, setAutoAssignSummary] = useState<{
    assignedCount: number;
    unfilledCount: number;
    maxLoadSpread: number;
  } | null>(null);
  const [downloadingFormCode, setDownloadingFormCode] = useState<ExamFormCode | null>(null);
  const [deletingKinshipId, setDeletingKinshipId] = useState<number | null>(null);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    document.title =
      "منظومة لجان الاختبارات والملاحظة وتوزيع المقاعد المتداخل (23 نموذجًا PDF) | منصة سيرس SERS";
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

  const sessionsQuery = trpc.examProctor.listSessions.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const rawSessions = sessionsQuery.data?.sessions ?? [];

  const sessions: ExamSessionView[] = useMemo(() => {
    return rawSessions.map((s) => ({
      id: s.id,
      organizationId: s.organizationId,
      titleAr: s.titleAr,
      academicYear: s.academicYear,
      termLabelAr: s.termLabelAr,
      startDateIso: s.startDateIso ?? null,
      endDateIso: s.endDateIso ?? null,
      status: s.status,
      publicSeatLookupToken: s.publicLookupToken ?? null,
      publicSeatLookupEnabled: s.publicLookupEnabled,
      notesAr: s.notesAr ?? null,
      committeesCount: s.committeesCount,
      seatsCount: s.seatsCount,
      proctorsCount: s.proctorsCount,
      createdAtIso: s.createdAtIso,
    }));
  }, [rawSessions]);

  const effectiveSessionId = selectedSessionId ?? sessions[0]?.id ?? null;
  const activeSession = sessions.find((s) => s.id === effectiveSessionId) ?? null;

  const activeRawSession = useMemo(() => {
    return rawSessions.find((s) => s.id === effectiveSessionId);
  }, [rawSessions, effectiveSessionId]);

  const committees: ExamCommitteeView[] = useMemo(() => {
    const rawList = activeRawSession?.committees ?? [];
    return rawList.map((c) => ({
      id: c.id,
      sessionId: c.sessionId,
      committeeNumber: c.committeeNumber,
      nameAr: c.nameAr,
      roomLabelAr: c.roomLabelAr ?? null,
      floorNumber: c.floorNumber,
      maxSeats: c.maxSeats,
      columnsCount: c.columnsCount,
    }));
  }, [activeRawSession]);

  const seats: ExamSeatAssignmentView[] = useMemo(() => {
    const rawList = activeRawSession?.seats ?? [];
    return rawList.map((seat) => ({
      id: seat.id,
      committeeId: seat.committeeId,
      committeeNumber: seat.committeeNumber ?? undefined,
      committeeNameAr: seat.committeeNameAr ?? undefined,
      studentCode: seat.studentCode,
      studentNameAr: seat.studentNameAr,
      gradeCode: seat.gradeCode,
      gradeLabelAr: seat.gradeLabelAr,
      sectionLabelAr: seat.sectionLabelAr ?? null,
      seatNumber: seat.seatNumber,
      rowIndex: seat.rowIndex,
      columnIndex: seat.columnIndex,
    }));
  }, [activeRawSession]);

  const proctorsQuery = trpc.examProctor.listProctorAssignments.useQuery(
    { organizationId: activeOrgId, sessionId: effectiveSessionId! },
    {
      enabled: hasOrg && effectiveSessionId != null && effectiveSessionId > 0,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const proctorAssignments: ExamProctorAssignmentView[] = useMemo(() => {
    const committeeNames = new Map(committees.map((c) => [c.id, c.nameAr]));
    const rawList = proctorsQuery.data?.assignments ?? [];
    return rawList.map((a) => ({
      id: a.id,
      sessionId: a.sessionId,
      committeeId: a.committeeId,
      committeeNumber: a.committeeNumber ?? undefined,
      committeeNameAr: a.committeeNameAr ?? committeeNames.get(a.committeeId),
      examDateIso: a.examDateIso,
      periodIndex: a.periodIndex,
      subjectNameAr: a.subjectNameAr,
      proctorKey: a.proctorKey,
      proctorNameAr: a.proctorNameAr,
      proctorSubjects: a.proctorSubjects,
      role: a.role,
    }));
  }, [proctorsQuery.data, committees]);

  const kinshipQuery = trpc.examProctor.listKinshipDeclarations.useQuery(
    { organizationId: activeOrgId, sessionId: effectiveSessionId ?? undefined },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const kinshipAdminForbiddenMessage = useMemo(() => {
    if (!kinshipQuery.error) return null;
    const info = extractExamS12Error(kinshipQuery.error);
    return info.kind === "admin_forbidden_403" ? info.messageAr : null;
  }, [kinshipQuery.error]);

  const kinshipDeclarations: ExamKinshipDeclarationView[] = useMemo(() => {
    const rawList = kinshipQuery.data?.declarations ?? [];
    return rawList.map((d) => ({
      id: d.id,
      organizationId: d.organizationId,
      sessionId: d.sessionId ?? null,
      proctorKey: d.proctorKey,
      proctorNameAr: d.proctorNameAr,
      studentCode: d.studentCode,
      studentNameAr: d.studentNameAr,
      relationCode: d.relationCode,
      notesAr: d.notesAr ?? null,
      isActive: d.isActive,
      createdAtIso: d.createdAtIso,
    }));
  }, [kinshipQuery.data]);

  // Live Mutations
  const createSessionMut = trpc.examProctor.createSession.useMutation();
  const addCommitteeMut = trpc.examProctor.addCommittee.useMutation();
  const allocateSeatsMut = trpc.examProctor.allocateSeatsInterleaved.useMutation();
  const assignProctorMut = trpc.examProctor.assignProctor.useMutation();
  const autoAssignProctorsMut = trpc.examProctor.autoAssignProctorsFair.useMutation();
  const saveKinshipMut = trpc.examProctor.saveKinshipDeclaration.useMutation();
  const deleteKinshipMut = trpc.examProctor.deleteKinshipDeclaration.useMutation();
  const exportFormPdfMut = trpc.examProctor.exportExamFormPdf.useMutation();

  function selectTabWithScroll(index: number) {
    const target = EXAM_PROCTOR_TABS[index];
    if (!target) return;
    setActiveTab(target.id);
    const btn = tabButtonRefs.current[index];
    if (btn && typeof btn.scrollIntoView === "function") {
      btn.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    const total = EXAM_PROCTOR_TABS.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowLeft") {
      nextIndex = (currentIndex + 1) % total;
    } else if (e.key === "ArrowRight") {
      nextIndex = (currentIndex - 1 + total) % total;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = total - 1;
    }
    if (nextIndex !== null) {
      e.preventDefault();
      selectTabWithScroll(nextIndex);
      tabButtonRefs.current[nextIndex]?.focus();
    }
  }

  async function handleCreateSession(payload: CreateExamSessionPayload) {
    if (!activeOrgId) return;
    try {
      const res = await createSessionMut.mutateAsync({
        organizationId: activeOrgId,
        titleAr: payload.titleAr,
        academicYear: payload.academicYear,
        termLabelAr: payload.termLabelAr,
        startDateIso: payload.startDateIso ?? "2026-12-28",
        endDateIso: payload.endDateIso ?? "2027-01-07",
        status: "active",
        publicLookupEnabled: true,
      });
      setSelectedSessionId(res.session.id);
      await sessionsQuery.refetch();
      toast.success("تم إنشاء دورة الاختبارات وتوليد رابط بوابة رقم الجلوس.");
    } catch (err) {
      toast.error(extractExamS12Error(err).messageAr);
    }
  }

  async function handleSaveCommittee(payload: SaveExamCommitteePayload) {
    if (!activeOrgId || !effectiveSessionId) return;
    try {
      await addCommitteeMut.mutateAsync({
        organizationId: activeOrgId,
        sessionId: effectiveSessionId,
        committeeNumber: payload.committeeNumber,
        nameAr: payload.nameAr,
        roomLabelAr: payload.roomLabelAr ?? `قاعة ${payload.committeeNumber}`,
        floorNumber: payload.floorNumber,
        maxSeats: payload.maxSeats,
        columnsCount: payload.columnsCount,
      });
      await sessionsQuery.refetch();
      toast.success("تمت إضافة لجنة الاختبار بنجاح.");
    } catch (err) {
      toast.error(extractExamS12Error(err).messageAr);
    }
  }

  async function handleRunInterleavedAllocation(students: ExamStudentSeatInput[]) {
    if (!activeOrgId || !effectiveSessionId) return;
    try {
      const res = await allocateSeatsMut.mutateAsync({
        organizationId: activeOrgId,
        sessionId: effectiveSessionId,
        replaceExisting: true,
        students: students.map((s) => ({
          studentCode: s.studentCode,
          studentNameAr: s.studentNameAr,
          gradeCode: s.gradeCode,
          gradeLabelAr: s.gradeLabelAr,
          sectionLabelAr: s.sectionLabelAr ?? undefined,
          preferredSeatNumber: s.preferredSeatNumber ?? undefined,
        })),
      });
      setAdjacentSameGradeCount(res.adjacentSameGradeCount);
      await sessionsQuery.refetch();
      toast.success(
        `تم توزيع ${formatExamNumber(res.totalAssigned, numeralMode)} طالبًا متداخلًا بنجاح (تجاور نفس الصف: ${formatExamNumber(res.adjacentSameGradeCount, numeralMode)}).`,
      );
    } catch (err) {
      toast.error(extractExamS12Error(err).messageAr);
    }
  }

  async function handleAssignProctor(payload: AssignProctorPayload) {
    if (!activeOrgId || !effectiveSessionId) return;
    setProctorConflictAlert(null);
    try {
      await assignProctorMut.mutateAsync({
        organizationId: activeOrgId,
        sessionId: effectiveSessionId,
        committeeId: payload.committeeId,
        examDateIso: payload.examDateIso,
        periodIndex: payload.periodIndex,
        subjectNameAr: payload.subjectNameAr,
        proctorKey: payload.proctorKey,
        proctorNameAr: payload.proctorNameAr,
        proctorSubjects: payload.proctorSubjects,
        role: payload.role,
      });
      await proctorsQuery.refetch();
      toast.success("تم اعتماد تكليف الملاحظ بنجاح دون أي تعارض.");
    } catch (err) {
      const extracted = extractExamS12Error(err);
      setProctorConflictAlert(extracted);
      toast.error(extracted.titleAr);
    }
  }

  async function handleAutoAssignProctors(payload: AutoAssignProctorsPayload) {
    if (!activeOrgId || !effectiveSessionId) return;
    setProctorConflictAlert(null);
    try {
      const res = await autoAssignProctorsMut.mutateAsync({
        organizationId: activeOrgId,
        sessionId: effectiveSessionId,
        replaceExisting: false,
        candidates: payload.candidates.map((c) => ({
          proctorKey: c.proctorKey,
          proctorNameAr: c.proctorNameAr,
          teachingSubjects: [...c.teachingSubjects],
          isControlCommitteeMember: c.isControlCommitteeMember,
        })),
        scheduleSlots: [
          {
            examDateIso: payload.examDateIso,
            periodIndex: payload.periodIndex,
            subjectNameAr: payload.subjectNameAr,
            proctorsRequired: payload.proctorsRequired,
          },
        ],
      });
      setAutoAssignSummary({
        assignedCount: res.createdCount,
        unfilledCount: res.unfilledSlots.length,
        maxLoadSpread: res.maxLoadSpread,
      });
      await proctorsQuery.refetch();
      toast.success("اكتمل التوزيع الآلي العادل للملاحظين بدون أي تعارض.");
    } catch (err) {
      const extracted = extractExamS12Error(err);
      setProctorConflictAlert(extracted);
      toast.error(extracted.messageAr);
    }
  }

  async function handleDownloadFormPdf(formCode: ExamFormCode, committeeId?: number) {
    if (!activeOrgId || !effectiveSessionId) return;
    setDownloadingFormCode(formCode);
    try {
      const res = await exportFormPdfMut.mutateAsync({
        organizationId: activeOrgId,
        sessionId: effectiveSessionId,
        formCode,
        committeeId,
        numeralMode,
      });
      triggerExamProctorBase64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success(`تم تنزيل النموذج ${res.formCode} بنجاح.`);
    } catch (err) {
      toast.error(extractExamS12Error(err).messageAr);
    } finally {
      setDownloadingFormCode(null);
    }
  }

  async function handleSaveKinship(payload: SaveKinshipDeclarationPayload) {
    if (!activeOrgId) return;
    try {
      await saveKinshipMut.mutateAsync({
        organizationId: activeOrgId,
        sessionId: effectiveSessionId ?? undefined,
        proctorKey: payload.proctorKey,
        proctorNameAr: payload.proctorNameAr,
        studentCode: payload.studentCode,
        studentNameAr: payload.studentNameAr,
        relationCode: payload.relationCode,
        notesAr: payload.notesAr,
        isActive: true,
      });
      await kinshipQuery.refetch();
      toast.success("تم تسجيل إقرار صلة القرابة وتفعيل قفل 2026 بنجاح.");
    } catch (err) {
      toast.error(extractExamS12Error(err).messageAr);
    }
  }

  async function handleDeleteKinship(declarationId: number) {
    if (!activeOrgId) return;
    setDeletingKinshipId(declarationId);
    try {
      await deleteKinshipMut.mutateAsync({
        organizationId: activeOrgId,
        declarationId,
      });
      await kinshipQuery.refetch();
      toast.success("تم حذف الإقرار.");
    } catch (err) {
      toast.error(extractExamS12Error(err).messageAr);
    } finally {
      setDeletingKinshipId(null);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="exam-proctor-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  منظومة لجان الاختبارات والملاحظة (EXAM-PROCTOR)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  قفل المادة والأقارب 2026 · {formatExamNumber(23, numeralMode)} نموذجًا PDF · KS-14
                </span>
              </div>

              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                لجان الاختبارات والملاحظة وتوزيع المقاعد المتداخل — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                توزيع مقاعد متداخل بين الصفوف بنقرة واحدة، جدول ملاحظة محروس بقفل المادة وقفل صلة القرابة 2026، حزمة الـ{" "}
                {formatExamNumber(23, numeralMode)} نموذجًا رسميًا (EXM-01..23)، وبوابة الاستعلام العام عن رقم الجلوس عبر QR بدون تسجيل دخول.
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
                      setSelectedSessionId(null);
                      setProctorConflictAlert(null);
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
              <p className="text-[11px] text-emerald-100">اللجان المجهّزة</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatExamNumber(committees.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">المقاعد المتداخلة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatExamNumber(seats.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">تكليفات الملاحظة</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatExamNumber(proctorAssignments.length, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">إقرارات القرابة 2026</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatExamNumber(kinshipDeclarations.length, numeralMode)}
              </p>
            </div>
          </div>

          <nav
            aria-label="روابط سريعة لمنظومة المدرسة والاختبارات"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/timing"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/15 px-3 text-[#F3DFA2] transition hover:bg-white/25"
            >
              منظومة التوقيت والانتظار العادل (SCH-TIMING)
            </Link>
            <Link
              href="/support/year-rollover"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              ترحيل العام الدراسي وحفظ الأرشيف (M-06)
            </Link>
            <Link
              href="/teaching/seating"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              مخطط مقاعد الفصل الذكي (M-04)
            </Link>
          </nav>
        </header>

        {needsSchoolSelection && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-black text-amber-950"
          >
            لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه لعزل لجان الاختبارات وإقرارات القرابة.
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
            aria-label="أقسام منظومة لجان الاختبارات والملاحظة"
            className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scroll-snap-type:inline_proximity]"
          >
            {EXAM_PROCTOR_TABS.map((tab, idx) => {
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
                  id={`exam-proctor-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`exam-proctor-tab-${tab.id}`}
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
                  <span className="whitespace-nowrap">{formatExamText(tab.labelAr, numeralMode)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tab Panel */}
        <div
          role="tabpanel"
          id={`exam-proctor-panel-${activeTab}`}
          aria-labelledby={`exam-proctor-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "committees" && (
            <ExamCommitteesSeatsTab
              sessions={sessions}
              activeSession={activeSession}
              committees={committees}
              seats={seats}
              adjacentSameGradeCount={adjacentSameGradeCount}
              numeralMode={numeralMode}
              isCreatingSession={createSessionMut.isPending}
              isSavingCommittee={addCommitteeMut.isPending}
              isAllocatingSeats={allocateSeatsMut.isPending}
              onSelectSession={(id) => {
                setSelectedSessionId(id);
                setAdjacentSameGradeCount(null);
              }}
              onCreateSession={handleCreateSession}
              onSaveCommittee={handleSaveCommittee}
              onRunInterleavedAllocation={handleRunInterleavedAllocation}
            />
          )}

          {activeTab === "proctoring" && (
            <ExamProctorScheduleTab
              sessionId={effectiveSessionId}
              committees={committees}
              assignments={proctorAssignments}
              kinshipDeclarationsCount={kinshipDeclarations.filter((k) => k.isActive).length}
              conflictAlert={proctorConflictAlert}
              autoAssignSummary={autoAssignSummary}
              numeralMode={numeralMode}
              isAssigning={assignProctorMut.isPending}
              isAutoAssigning={autoAssignProctorsMut.isPending}
              onAssignProctor={handleAssignProctor}
              onAutoAssignProctors={handleAutoAssignProctors}
              onDismissAlert={() => setProctorConflictAlert(null)}
            />
          )}

          {activeTab === "forms-23" && (
            <ExamFormsPack23Tab
              sessionId={effectiveSessionId}
              committees={committees}
              numeralMode={numeralMode}
              downloadingFormCode={downloadingFormCode}
              onDownloadFormPdf={handleDownloadFormPdf}
            />
          )}

          {activeTab === "public-seat" && (
            <ExamPublicPortalTab
              activeSession={activeSession}
              seatsCount={seats.length}
              committeesCount={committees.length}
              numeralMode={numeralMode}
            />
          )}

          {activeTab === "kinship-2026" && (
            <ExamKinship2026Tab
              declarations={kinshipDeclarations}
              adminForbiddenMessage={kinshipAdminForbiddenMessage}
              numeralMode={numeralMode}
              isSaving={saveKinshipMut.isPending}
              deletingId={deletingKinshipId}
              onSaveDeclaration={handleSaveKinship}
              onDeleteDeclaration={handleDeleteKinship}
            />
          )}
        </div>
      </div>
    </main>
  );
}

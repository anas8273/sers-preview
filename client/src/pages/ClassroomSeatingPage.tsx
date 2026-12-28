/**
 * SERS v8.2-S12 (`M-04`) — Smart Classroom Seating Charts Page (`/teaching/seating`)
 *
 * Interactive visual desk grid (rows / clusters / U-shape), front-row operational priority,
 * separation-pair manager, 1-click smart arrange, PDPL zero-medical-diagnosis protection,
 * save/load/delete plans, and live A4 PDF export wired to `trpc.seatingRollover.*`.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Building2, Grid2X2, ShieldCheck, Sparkles } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { arrangeClassroomSeating } from "@shared/exam-proctor-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  ClassroomSeatingView,
  SAMPLE_CLASSROOM_STUDENTS,
  type SeatingDraftState,
} from "@/components/exam-proctor/ClassroomSeatingView";
import {
  extractExamS12Error,
  formatExamNumber,
  triggerExamProctorBase64Download,
} from "@/components/exam-proctor/exam-proctor-formatters";
import type { ClassroomSeatingPlanView } from "@/components/exam-proctor/exam-proctor-ui-types";

function buildInitialDraft(): SeatingDraftState {
  const initialStudents = [...SAMPLE_CLASSROOM_STUDENTS];
  const initialPairs: Array<[string, string]> = [["s3", "s4"]];
  const arranged = arrangeClassroomSeating({
    layoutMode: "rows",
    rowsCount: 3,
    colsCount: 4,
    students: initialStudents,
    separationPairs: initialPairs,
  });
  return {
    titleAr: "مخطط مقاعد الصف الأول ثانوي (أ)",
    classNameAr: "الأول ثانوي — أ",
    academicYear: "1448هـ",
    layoutMode: "rows",
    rowsCount: 3,
    colsCount: 4,
    students: initialStudents,
    separationPairs: initialPairs,
    seats: arranged.seats,
    metrics: arranged.metrics,
    notesAr: "",
  };
}

export default function ClassroomSeatingPage() {
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [draft, setDraft] = useState<SeatingDraftState>(buildInitialDraft);
  const [serverErrorMessage, setServerErrorMessage] = useState<string | null>(null);
  const [deletingPlanId, setDeletingPlanId] = useState<number | null>(null);

  useEffect(() => {
    document.title = "مخطط مقاعد الفصل الذكي (M-04) | منصة سيرس SERS";
  }, []);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId ?? (orgs.length === 1 ? orgs[0]?.id : undefined);
  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name ?? "فصلي الدراسي";

  const plansQuery = trpc.seatingRollover.listSeatingPlans.useQuery(
    { organizationId: activeOrgId, limit: 30 },
    { retry: false, refetchOnWindowFocus: false },
  );

  const savedPlans: ClassroomSeatingPlanView[] = useMemo(() => {
    const raw = plansQuery.data?.plans ?? [];
    return raw.map((p) => ({
      id: p.id,
      organizationId: p.organizationId ?? null,
      titleAr: p.titleAr,
      classNameAr: p.classNameAr,
      academicYear: p.academicYear,
      layoutMode: p.layoutMode,
      rowsCount: p.rowsCount,
      colsCount: p.colsCount,
      students: p.students,
      separationPairs: p.separationPairs,
      seats: p.seats,
      metrics: p.metrics ?? null,
      notesAr: p.notesAr ?? null,
      updatedAtIso: p.updatedAt,
    }));
  }, [plansQuery.data]);

  const arrangeMut = trpc.seatingRollover.autoArrangeSeating.useMutation();
  const saveMut = trpc.seatingRollover.saveSeatingPlan.useMutation();
  const deleteMut = trpc.seatingRollover.deleteSeatingPlan.useMutation();
  const exportPdfMut = trpc.seatingRollover.exportSeatingChartPdf.useMutation();

  async function handleAutoArrange() {
    setServerErrorMessage(null);
    try {
      const res = await arrangeMut.mutateAsync({
        layoutMode: draft.layoutMode,
        rowsCount: draft.rowsCount,
        colsCount: draft.colsCount,
        students: draft.students.map((s) => ({
          studentKey: s.studentKey,
          displayNameAr: s.displayNameAr,
          frontRowPriority: Boolean(s.frontRowPriority),
          operationalNoteAr: s.operationalNoteAr ?? null,
        })),
        separationPairs: draft.separationPairs,
        titleAr: draft.titleAr,
        notesAr: draft.notesAr || undefined,
      });
      setDraft((prev) => ({
        ...prev,
        seats: res.seats,
        metrics: res.metrics,
      }));
      toast.success("تم الترتيب الذكي للمقاعد مع احترام أولوية الصف الأمامي وأزواج الفصل.");
    } catch (err) {
      const extracted = extractExamS12Error(err);
      setServerErrorMessage(extracted.messageAr);
      toast.error(extracted.titleAr);
    }
  }

  async function handleSavePlan() {
    setServerErrorMessage(null);
    try {
      const res = await saveMut.mutateAsync({
        id: draft.planId,
        organizationId: activeOrgId,
        titleAr: draft.titleAr.trim() || "مخطط مقاعد الفصل",
        classNameAr: draft.classNameAr.trim() || "الصف الدراسي",
        academicYear: draft.academicYear.trim() || "1448هـ",
        layoutMode: draft.layoutMode,
        rowsCount: draft.rowsCount,
        colsCount: draft.colsCount,
        students: draft.students.map((s) => ({
          studentKey: s.studentKey,
          displayNameAr: s.displayNameAr,
          frontRowPriority: Boolean(s.frontRowPriority),
          operationalNoteAr: s.operationalNoteAr ?? null,
        })),
        separationPairs: draft.separationPairs,
        seats: draft.seats,
        metrics: draft.metrics ?? undefined,
        notesAr: draft.notesAr.trim() || undefined,
      });
      const savedId = res.plan.id;
      if (savedId > 0) {
        setDraft((prev) => ({ ...prev, planId: savedId }));
      }
      await plansQuery.refetch();
      toast.success("تم حفظ مخطط مقاعد الفصل بنجاح.");
    } catch (err) {
      const extracted = extractExamS12Error(err);
      setServerErrorMessage(extracted.messageAr);
      toast.error(extracted.titleAr);
    }
  }

  async function handleDeletePlan(planId: number) {
    setDeletingPlanId(planId);
    try {
      await deleteMut.mutateAsync({ id: planId });
      if (draft.planId === planId) {
        setDraft((prev) => ({ ...prev, planId: undefined }));
      }
      await plansQuery.refetch();
      toast.success("تم حذف مخطط المقاعد.");
    } catch (err) {
      toast.error(extractExamS12Error(err).messageAr);
    } finally {
      setDeletingPlanId(null);
    }
  }

  async function handleExportPdf(planId?: number) {
    setServerErrorMessage(null);
    try {
      const res = await exportPdfMut.mutateAsync({
        planId,
        titleAr: draft.titleAr,
        classNameAr: draft.classNameAr,
        academicYear: draft.academicYear,
        layoutMode: draft.layoutMode,
        rowsCount: draft.rowsCount,
        colsCount: draft.colsCount,
        seats: draft.seats,
        separationPairs: draft.separationPairs,
        metrics: draft.metrics ?? undefined,
        notesAr: draft.notesAr || undefined,
        schoolNameAr: activeOrgName,
        numeralMode,
      });
      triggerExamProctorBase64Download(res.base64, res.filename, res.mimeType);
      toast.success("تم تصدير مخطط المقاعد بصيغة PDF (A4) بنجاح.");
    } catch (err) {
      const extracted = extractExamS12Error(err);
      setServerErrorMessage(extracted.messageAr);
      toast.error(extracted.titleAr);
    }
  }

  function handleLoadPlan(plan: ClassroomSeatingPlanView) {
    setServerErrorMessage(null);
    setDraft({
      planId: plan.id,
      titleAr: plan.titleAr,
      classNameAr: plan.classNameAr,
      academicYear: plan.academicYear,
      layoutMode: plan.layoutMode,
      rowsCount: plan.rowsCount,
      colsCount: plan.colsCount,
      students: [...plan.students],
      separationPairs: plan.separationPairs.map(([a, b]) => [a, b]),
      seats: [...plan.seats],
      metrics: plan.metrics,
      notesAr: plan.notesAr ?? "",
    });
    toast.success(`تم فتح مخطط «${plan.titleAr}».`);
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="classroom-seating-page"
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
                  مخطط مقاعد الفصل الذكي (M-04)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  صفوف · مجموعات · حرف U · خصوصية PDPL تامة
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                مخطط مقاعد الفصل الذكي — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                رتّب طلاب فصلك في {formatExamNumber(3, numeralMode)} أنماط بصرية تفاعلية مع احترام أولوية الصف الأمامي وأزواج الفصل التشغيلي، وتبديل فوري بالنقر، وتصدير PDF جاهز للطباعة.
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
                    <option value="">حسابي الشخصي</option>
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
            aria-label="روابط سريعة لاستوديو المعلم والاختبارات"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/studio"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-[#F3DFA2] transition hover:bg-white/25"
            >
              <Grid2X2 className="h-3.5 w-3.5" aria-hidden="true" />
              العودة إلى استوديو المعلم الذكي
            </Link>
            <Link
              href="/support/exam-proctor"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              لجان الاختبارات وتوزيع المقاعد المتداخل
            </Link>
          </nav>
        </header>

        <ClassroomSeatingView
          draft={draft}
          savedPlans={savedPlans}
          numeralMode={numeralMode}
          serverErrorMessage={serverErrorMessage}
          isArranging={arrangeMut.isPending}
          isSaving={saveMut.isPending}
          isExportingPdf={exportPdfMut.isPending}
          deletingPlanId={deletingPlanId}
          onChangeDraft={setDraft}
          onAutoArrange={() => void handleAutoArrange()}
          onSavePlan={() => void handleSavePlan()}
          onLoadPlan={handleLoadPlan}
          onDeletePlan={(id) => void handleDeletePlan(id)}
          onExportPdf={(planId) => void handleExportPdf(planId)}
        />
      </div>
    </main>
  );
}

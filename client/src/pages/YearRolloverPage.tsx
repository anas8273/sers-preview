/**
 * SERS v8.2-S12 (`M-06`) — Non-Destructive Academic Year Rollover Page (`/support/year-rollover`)
 *
 * Dry-Run live preview KPIs, prominent 100% Non-Destructive Faris/ETEC Archive guarantee,
 * guarded native `<dialog>` confirmation (`ترحيل العام الدراسي وحفظ الأرشيف`), and historical log
 * wired live to `trpc.seatingRollover.*`.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Archive, Building2, ShieldCheck, Sparkles } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  YearRolloverView,
  type ExecuteYearRolloverPayload,
} from "@/components/exam-proctor/YearRolloverView";
import {
  extractExamS12Error,
  formatExamNumber,
  type ExtractedExamS12Error,
} from "@/components/exam-proctor/exam-proctor-formatters";
import type {
  YearRolloverPreviewView,
  YearRolloverRecordView,
} from "@/components/exam-proctor/exam-proctor-ui-types";

export default function YearRolloverPage() {
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [sourceAcademicYear, setSourceAcademicYear] = useState("1448هـ");
  const [targetAcademicYear, setTargetAcademicYear] = useState("1449هـ");
  const [errorAlert, setErrorAlert] = useState<ExtractedExamS12Error | null>(null);
  const [latestReceipt, setLatestReceipt] = useState<YearRolloverRecordView | null>(null);

  useEffect(() => {
    document.title =
      "محرك ترحيل العام الدراسي وحفظ أرشيف فارس وتقويم التعليم (M-06) | منصة سيرس SERS";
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

  const previewQuery = trpc.seatingRollover.previewYearRollover.useQuery(
    {
      organizationId: activeOrgId!,
      sourceAcademicYear,
      targetAcademicYear,
    },
    {
      enabled: hasOrg && Boolean(sourceAcademicYear.trim()) && Boolean(targetAcademicYear.trim()),
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const historyQuery = trpc.seatingRollover.listYearRollovers.useQuery(
    { organizationId: activeOrgId!, limit: 25 },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const executeMut = trpc.seatingRollover.executeYearRollover.useMutation();

  useEffect(() => {
    if (previewQuery.error) {
      setErrorAlert(extractExamS12Error(previewQuery.error));
    } else if (!executeMut.error) {
      setErrorAlert(null);
    }
  }, [previewQuery.error, executeMut.error]);

  const preview: YearRolloverPreviewView | null = useMemo(() => {
    const data = previewQuery.data;
    if (!data) return null;
    return {
      organizationId: data.organizationId,
      organizationNameAr: data.organizationName,
      sourceAcademicYear: data.sourceAcademicYear,
      targetAcademicYear: data.targetAcademicYear,
      alreadyRolledOver: data.alreadyExecuted,
      existingReceiptCode: data.existingReceiptCode ?? null,
      preservedArchive: data.preservedArchiveCounts,
      carriedOver: data.carriedOverSnapshot,
      nonDestructiveGuaranteeAr: data.nonDestructiveGuaranteeAr,
    };
  }, [previewQuery.data]);

  const history: YearRolloverRecordView[] = useMemo(() => {
    const raw = historyQuery.data?.rollovers ?? [];
    return raw.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      sourceAcademicYear: r.sourceAcademicYear,
      targetAcademicYear: r.targetAcademicYear,
      status: r.status,
      resetOperationalDrafts: r.resetOperationalDrafts,
      preservedArchive: r.preservedArchiveCounts,
      carriedOver: r.carriedOverSnapshot,
      integrityHashSha256: r.integrityHashSha256,
      receiptCode: r.receiptCode,
      notesAr: r.notesAr ?? null,
      executedAtIso: r.executedAt,
    }));
  }, [historyQuery.data]);

  async function handleExecuteRollover(payload: ExecuteYearRolloverPayload): Promise<boolean> {
    if (!activeOrgId) return false;
    setErrorAlert(null);
    try {
      const res = await executeMut.mutateAsync({
        organizationId: activeOrgId,
        sourceAcademicYear: payload.sourceAcademicYear,
        targetAcademicYear: payload.targetAcademicYear,
        confirmPhrase: payload.confirmationPhrase,
        resetOperationalDrafts: payload.resetOperationalDrafts,
        notesAr: payload.notesAr,
      });
      const rec = res.rollover;
      setLatestReceipt({
        id: rec.id,
        organizationId: rec.organizationId,
        sourceAcademicYear: rec.sourceAcademicYear,
        targetAcademicYear: rec.targetAcademicYear,
        status: rec.status,
        resetOperationalDrafts: rec.resetOperationalDrafts,
        preservedArchive: rec.preservedArchiveCounts,
        carriedOver: rec.carriedOverSnapshot,
        integrityHashSha256: rec.integrityHashSha256,
        receiptCode: rec.receiptCode,
        notesAr: rec.notesAr ?? null,
        executedAtIso: rec.executedAt,
      });
      await Promise.all([previewQuery.refetch(), historyQuery.refetch()]);
      toast.success("تم ترحيل العام الدراسي وحفظ الأرشيف بنسبة ١٠٠٪ بنجاح.");
      return true;
    } catch (err) {
      const extracted = extractExamS12Error(err);
      setErrorAlert(extracted);
      toast.error(extracted.titleAr);
      return false;
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="year-rollover-page"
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
                  محرك ترحيل العام الدراسي (M-06)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  حفظ أرشيف فارس وتقويم التعليم {formatExamNumber(100, numeralMode)}٪ بلا حذف
                </span>
              </div>

              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                ترحيل العام الدراسي وحفظ الأرشيف — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                معاينة جافة فورية للسجلات المحمية، ضمان عدم حذف أي ملف إنجاز أو شاهد أو معيار تاريخي، وتأكيد مزدوج عبر نافذة حوار نظامية مع إصدار إيصال وبصمة SHA-256 غير قابلة للتعديل.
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
                      setLatestReceipt(null);
                      setErrorAlert(null);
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

          <nav
            aria-label="روابط سريعة لمنظومة المدرسة"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/timing"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-[#F3DFA2] transition hover:bg-white/25"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              منظومة التوقيت والجداول (SCH-TIMING)
            </Link>
            <Link
              href="/support/exam-proctor"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              لجان الاختبارات والملاحظة (EXAM-PROCTOR)
            </Link>
            <Link
              href="/school-hub"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              مركز إدارة المدرسة التنفيذي
            </Link>
          </nav>
        </header>

        {needsSchoolSelection && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-black text-amber-950"
          >
            لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه قبل تشغيل المعاينة الجافة أو الترحيل.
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

        <YearRolloverView
          sourceAcademicYear={sourceAcademicYear}
          targetAcademicYear={targetAcademicYear}
          preview={preview}
          history={history}
          errorAlert={errorAlert}
          latestReceipt={latestReceipt}
          numeralMode={numeralMode}
          isLoadingPreview={previewQuery.isFetching}
          isExecuting={executeMut.isPending}
          onChangeYears={(src, tgt) => {
            setSourceAcademicYear(src);
            setTargetAcademicYear(tgt);
            setLatestReceipt(null);
          }}
          onRefreshPreview={() => void previewQuery.refetch()}
          onExecuteRollover={handleExecuteRollover}
        />
      </div>
    </main>
  );
}

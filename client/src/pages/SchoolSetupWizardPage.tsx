/**
 * SERS v8.1-S10b — 30-Minute School Setup Wizard Page (`/account/setup-wizard`)
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Building2, Rocket, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { SchoolSetupWizardView } from "@/components/launch-commerce/SchoolSetupWizardView";
import { extractCommerceErrorMessage } from "@/components/launch-commerce/launch-commerce-formatters";
import type {
  SetupWizardStateView,
  SetupWizardStepId,
} from "@/components/launch-commerce/launch-commerce-ui-types";

export default function SchoolSetupWizardPage() {
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [completingStepId, setCompletingStepId] = useState<SetupWizardStepId | null>(null);

  useEffect(() => {
    document.title = "معالج تأسيس المدرسة في 30 دقيقة | منصة سيرس SERS";
  }, []);

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const orgs = orgsQuery.data ?? [];
  const activeOrgId = selectedOrgId ?? orgs[0]?.id;
  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name ?? "المدرسة";

  const wizardQuery = trpc.enterpriseOps.getSetupWizardState.useQuery(
    { organizationId: activeOrgId! },
    { enabled: Boolean(activeOrgId), retry: false, refetchOnWindowFocus: false },
  );

  const completeStepMut = trpc.enterpriseOps.completeSetupWizardStep.useMutation();
  const bootstrapMut = trpc.enterpriseOps.bootstrapSchoolQuickStart.useMutation();

  const wizardStateView: SetupWizardStateView = useMemo(() => {
    const d = wizardQuery.data;
    if (!d) {
      return {
        organizationId: activeOrgId ?? 0,
        organizationNameAr: activeOrgName,
        completedSteps: [],
        completionPercent: 0,
        estimatedMinutesRemaining: 30,
        totalEstimatedMinutes: 30,
        schoolStage: "primary",
        complexModeEnabled: false,
        schoolGenderMode: "boys",
        calendarRegion: "general_kingdom",
        cityId: "riyadh",
      };
    }

    return {
      organizationId: d.organizationId,
      organizationNameAr: d.organizationName,
      completedSteps: [...d.completedStepIds],
      completionPercent: d.completionPercent,
      estimatedMinutesRemaining: d.estimatedMinutesRemaining,
      totalEstimatedMinutes: d.totalEstimatedMinutes,
      schoolStage: d.schoolStage ?? "primary",
      complexModeEnabled: d.complexModeEnabled,
      schoolGenderMode: d.schoolGenderMode ?? "boys",
      calendarRegion: d.calendarRegion ?? "general_kingdom",
      cityId: d.cityId ?? "riyadh",
      startedAtIso: d.startedAt,
      completedAtIso: d.completedAt,
    };
  }, [wizardQuery.data, activeOrgId, activeOrgName]);

  const handleCompleteStep = async (input: {
    stepId: SetupWizardStepId;
    noteAr?: string;
  }) => {
    if (!activeOrgId) {
      toast.error("يُرجى إنشاء أو اختيار مدرسة أولًا من صفحة الحساب.");
      return;
    }
    setCompletingStepId(input.stepId);
    try {
      await completeStepMut.mutateAsync({
        organizationId: activeOrgId,
        stepId: input.stepId,
        completed: true,
        notes: input.noteAr ? { noteAr: input.noteAr } : undefined,
      });
      toast.success("تم حفظ إنجاز الخطوة وتحديث نسبة جاهزية المدرسة.");
      await wizardQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    } finally {
      setCompletingStepId(null);
    }
  };

  const handleBootstrapQuickStart = async (input: {
    schoolStage: string;
    complexModeEnabled: boolean;
    schoolGenderMode: string;
    calendarRegion: string;
    cityId: string;
  }) => {
    if (!activeOrgId) {
      toast.error("يُرجى اختيار المدرسة أولًا.");
      return;
    }
    try {
      await bootstrapMut.mutateAsync({
        organizationId: activeOrgId,
        schoolStage: input.schoolStage as "kg" | "primary" | "intermediate" | "secondary" | "complex",
        complexModeEnabled: input.complexModeEnabled,
        schoolGenderMode: input.schoolGenderMode as "boys" | "girls" | "early_childhood",
        calendarRegion: input.calendarRegion as
          | "general_kingdom"
          | "western_makkah_madinah_jeddah_taif",
        cityId: input.cityId,
      });
      toast.success("تم حفظ التهيئة السريعة للمدرسة وإنجاز خطوتي ملف المدرسة وسياسة PDPL.");
      await wizardQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractCommerceErrorMessage(err));
    }
  };

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="school-setup-wizard-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#063330] via-[#0B4F4A] to-[#0D5C46] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                  معالج تأسيس المدرسة في 30 دقيقة · 6 خطوات
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  التوقيت · الصحة QR · الأدوار · PDPL · ETEC
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                معالج تأسيس المدرسة الذكي — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                دليل تشغيلي مرشد لمدير المدرسة ومديرة المدرسة لتجهيز كامل منظومة سيرس خلال 30 دقيقة عبر 6 خطوات مترابطة تحفظ التقدم لحظيًا.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              {orgs.length > 0 && (
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white">
                  <Building2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  <select
                    aria-label="اختيار المدرسة لمعالج التأسيس"
                    value={activeOrgId ?? ""}
                    onChange={(e) => setSelectedOrgId(Number(e.target.value) || undefined)}
                    className="bg-transparent text-xs font-bold text-white focus:outline-none [&>option]:text-slate-900"
                  >
                    {orgs.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
        </header>

        {orgs.length === 0 && !orgsQuery.isLoading ? (
          <section className="rounded-3xl border border-[#C8A24B]/50 bg-white p-6 text-center shadow-sm">
            <h2 className="text-lg font-black text-[#063330]">أنشئ مساحة مدرستك أولًا للبدء</h2>
            <p className="mt-2 text-xs leading-6 text-slate-600">
              لا توجد مدرسة نشطة مرتبطة بحسابك حاليًا. أنشئ مساحة المدرسة من صفحة الحساب والمدرسة ثم عُد لإكمال خطوات التأسيس الست.
            </p>
            <Link
              href="/account"
              className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-[#0D5C46] px-5 py-2.5 text-xs font-extrabold text-white transition hover:bg-[#094736]"
            >
              الانتقال إلى صفحة الحساب والمدرسة
            </Link>
          </section>
        ) : (
          <SchoolSetupWizardView
            state={wizardStateView}
            numeralMode={numeralMode}
            completingStepId={completingStepId}
            isBootstrapping={bootstrapMut.isPending}
            onCompleteStep={handleCompleteStep}
            onBootstrapQuickStart={handleBootstrapQuickStart}
          />
        )}
      </div>
    </main>
  );
}

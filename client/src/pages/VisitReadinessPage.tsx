/**
 * SERS v8.1-S10a (`KS-08` / `C-13`) — Visit Readiness & AI Day Simulation Page (`/support/visit-readiness`)
 *
 * Luxury Diriyah Emerald/Gold RTL workspace wired to `trpc.visitReadiness.*`:
 * - AI Visit Day Simulation launcher (49/50/52 readiness score, interview Q&A, 7-day action plan)
 * - 11 ETEC Readiness Booklets cards with live PDF download
 * - Evaluator (`/p/evaluator/:token`) & Free Supervisor (`/p/supervisor/:token`) QR portal manager
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Award, Building2, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  ETEC_READINESS_BOOKLETS_BY_ID,
  type EtecReadinessBookletId,
  type ReviewerPortalKind,
  type VisitSimulationActionDay,
  type VisitSimulationDomainScore,
  type VisitSimulationGapFlag,
  type VisitSimulationInterviewQa,
  type VisitSimulationTrack,
} from "@shared/launch-ops-contracts";
import { trpc } from "@/lib/trpc";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  VisitReadinessStudioView,
  type VisitReadinessTabId,
} from "@/components/launch-ops/VisitReadinessStudioView";
import {
  extractLaunchOpsErrorInfo,
  formatLaunchOpsNumber,
  triggerLaunchOpsBase64Download,
} from "@/components/launch-ops/launch-ops-formatters";
import type {
  ReadinessBookletView,
  ReviewerPortalTokenView,
  VisitSimulationView,
} from "@/components/launch-ops/launch-ops-ui-types";

export default function VisitReadinessPage() {
  const [activeTab, setActiveTab] = useState<VisitReadinessTabId>("simulation");
  const [trackKey, setTrackKey] = useState<VisitSimulationTrack>("public_49");
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [selectedOrgId, setSelectedOrgId] = useState<number | undefined>(undefined);
  const [exportingBookletId, setExportingBookletId] = useState<EtecReadinessBookletId | null>(null);
  const [revokingTokenId, setRevokingTokenId] = useState<number | null>(null);

  useEffect(() => {
    document.title = "محاكاة يوم الزيارة و11 كتيب جاهزية وبوابة المقوّم والمشرف | منصة سيرس SERS";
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

  const simsQuery = trpc.visitReadiness.listVisitSimulations.useQuery(
    { organizationId: activeOrgId, limit: 10 },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const bookletsQuery = trpc.visitReadiness.getReadinessBooklets.useQuery(
    { organizationId: activeOrgId, trackKey },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const tokensQuery = trpc.visitReadiness.listReviewerPortalTokens.useQuery(
    { organizationId: activeOrgId },
    { enabled: hasOrg, retry: false, refetchOnWindowFocus: false },
  );

  const runSimMut = trpc.visitReadiness.runVisitSimulation.useMutation();
  const exportBookletMut = trpc.visitReadiness.exportReadinessBookletPdf.useMutation();
  const createTokenMut = trpc.visitReadiness.createReviewerPortalToken.useMutation();
  const revokeTokenMut = trpc.visitReadiness.revokeReviewerPortalToken.useMutation();

  const simulationViews: VisitSimulationView[] = useMemo(() => {
    return (simsQuery.data?.runs ?? []).map((row) => {
      const snap = (row.readinessSnapshotJson ?? {}) as {
        domainScores?: VisitSimulationDomainScore[];
      };
      return {
        id: row.id,
        trackKey: row.trackKey,
        overallScore100: row.overallScore100,
        etecLevel: row.etecLevel,
        etecLevelLabelAr: row.etecLevelLabelAr,
        compliance8Score: row.compliance8Score,
        aiEngineMode: row.aiEngineMode,
        aiModelUsed: row.aiModelUsed,
        domainScores: Array.isArray(snap.domainScores) ? snap.domainScores : [],
        interviewQa: (row.interviewQaJson ?? []) as unknown as VisitSimulationInterviewQa[],
        redFlags: (row.redFlagsJson ?? []) as unknown as VisitSimulationGapFlag[],
        actionPlan7Days: (row.actionPlan7DaysJson ?? []) as unknown as VisitSimulationActionDay[],
        createdAtIso:
          row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
      };
    });
  }, [simsQuery.data]);

  const bookletViews: ReadinessBookletView[] = useMemo(() => {
    return (bookletsQuery.data?.booklets ?? []).map((b) => {
      const def = ETEC_READINESS_BOOKLETS_BY_ID[b.id];
      const totalItems = b.checklistReadiness.length || def?.checklistItemsAr.length || 4;
      const verifiedItems = b.checklistReadiness.filter((i) => i.completed).length;
      return {
        id: b.id,
        order: b.order,
        code: b.code,
        titleAr: b.titleAr,
        domainAr: b.domainAr,
        ownerRoleAr: b.ownerRoleAr,
        etecIndicatorCount: b.etecIndicatorCount,
        descriptionAr: def?.descriptionAr ?? b.domainAr,
        progressPercent: b.progressPercent,
        verifiedItemsCount: verifiedItems,
        totalItemsCount: totalItems,
        statusLabelAr: b.statusAr,
        smartDocCodes: def?.smartDocCodes ?? [],
      };
    });
  }, [bookletsQuery.data]);

  const tokenViews: ReviewerPortalTokenView[] = useMemo(() => {
    return (tokensQuery.data?.tokens ?? []).map((t) => ({
      id: t.id,
      portalKind: t.portalKind,
      token: t.token,
      titleAr: t.titleAr,
      reviewerNameAr: t.reviewerNameAr,
      reviewerAffiliationAr: t.reviewerAffiliationAr,
      status: t.effectiveStatus,
      accessCount: t.accessCount,
      expiresAtIso:
        t.expiresAt instanceof Date ? t.expiresAt.toISOString() : String(t.expiresAt),
      lastAccessedAtIso: t.lastAccessedAt
        ? t.lastAccessedAt instanceof Date
          ? t.lastAccessedAt.toISOString()
          : String(t.lastAccessedAt)
        : null,
      createdAtIso:
        t.createdAt instanceof Date ? t.createdAt.toISOString() : String(t.createdAt),
    }));
  }, [tokensQuery.data]);

  const handleRunSimulation = async (input: { trackKey: VisitSimulationTrack; useAi: boolean }) => {
    if (!activeOrgId) {
      toast.error("يُرجى اختيار المدرسة أولًا.");
      return;
    }
    try {
      const res = await runSimMut.mutateAsync({
        organizationId: activeOrgId,
        trackKey: input.trackKey,
        useAi: input.useAi,
      });
      toast.success(
        `اكتملت محاكاة يوم الزيارة — درجة الجاهزية: ${res.run.overallScore100}/100 (${res.run.etecLevelLabelAr}).`,
      );
      await Promise.all([simsQuery.refetch(), bookletsQuery.refetch()]);
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    }
  };

  const handleExportBookletPdf = async (bookletId: EtecReadinessBookletId) => {
    if (!activeOrgId) return;
    setExportingBookletId(bookletId);
    try {
      const res = await exportBookletMut.mutateAsync({
        organizationId: activeOrgId,
        bookletId,
        trackKey,
        numeralMode,
      });
      triggerLaunchOpsBase64Download(res.pdfBase64, res.filename, res.mimeType);
      toast.success(`تم تنزيل ${res.booklet.titleAr} بصيغة PDF بنجاح.`);
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    } finally {
      setExportingBookletId(null);
    }
  };

  const handleCreatePortalToken = async (input: {
    portalKind: ReviewerPortalKind;
    titleAr: string;
    reviewerNameAr?: string;
    reviewerAffiliationAr?: string;
    expiresInHours: number;
  }) => {
    if (!activeOrgId) return;
    try {
      const res = await createTokenMut.mutateAsync({
        organizationId: activeOrgId,
        portalKind: input.portalKind,
        titleAr: input.titleAr,
        reviewerNameAr: input.reviewerNameAr,
        reviewerAffiliationAr: input.reviewerAffiliationAr,
        expiresInHours: input.expiresInHours,
      });
      toast.success(`تم إصدار رابط وباركود ${res.portalKindLabelAr} بنجاح.`);
      await tokensQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    }
  };

  const handleRevokePortalToken = async (tokenId: number) => {
    if (!activeOrgId) return;
    setRevokingTokenId(tokenId);
    try {
      await revokeTokenMut.mutateAsync({ organizationId: activeOrgId, tokenId });
      toast.success("تم إلغاء رابط البوابة فورًا ومنع الوصول إليه.");
      await tokensQuery.refetch();
    } catch (err: unknown) {
      toast.error(extractLaunchOpsErrorInfo(err).messageAr);
    } finally {
      setRevokingTokenId(null);
    }
  };

  const overallScore = bookletsQuery.data?.overallScore100 ?? simulationViews[0]?.overallScore100 ?? 0;
  const activeTokensCount = tokenViews.filter((t) => t.status === "active").length;

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="visit-readiness-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Award className="h-3.5 w-3.5" aria-hidden="true" />
                  جاهزية يوم الزيارة — محاكاة AI و 11 كتيبًا (KS-08 / C-13)
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  ETEC 2026 (49/50/52) · باركود المقوّم · بوابة المشرف المجانية
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                مركز محاكاة يوم الزيارة والجاهزية المؤسسية — {activeOrgName}
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                شغّل محاكاة شاملة ليوم التقويم الخارجي، نزّل كتيبات الجاهزية الـ 11 بصيغة PDF حية، وأصدر روابط باركود آمنة للقراءة فقط لمقوّم هيئة تقويم التعليم والمشرف التربوي.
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
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-4 sm:grid-cols-4">
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">جاهزية الزيارة / 100</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatLaunchOpsNumber(overallScore, numeralMode)} / {formatLaunchOpsNumber(100, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">كتيبات الجاهزية</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatLaunchOpsNumber(11, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">الامتثال-8</p>
              <p className="text-lg font-black text-white tabular-nums">
                {formatLaunchOpsNumber(bookletsQuery.data?.compliance8Percent ?? 0, numeralMode)}%
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3 py-2">
              <p className="text-[11px] text-emerald-100">بوابات نشطة للمراجعة</p>
              <p className="text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatLaunchOpsNumber(activeTokensCount, numeralMode)}
              </p>
            </div>
          </div>

          <nav
            aria-label="روابط سريعة لوحدات الإطلاق"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/support/paperless"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              مدرسة بلا ورق (KS-06)
            </Link>
            <Link
              href="/teaching/class-visit"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              الزيارة الصفية (25 معيارًا)
            </Link>
            <Link
              href="/self-evaluation"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              التقويم الذاتي المدرسي
            </Link>
          </nav>
        </header>

        {needsSchoolSelection && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-bold text-amber-950"
          >
            لديك عضوية في أكثر من مدرسة — يُرجى اختيار المدرسة صراحةً من القائمة أعلاه.
          </section>
        )}

        <VisitReadinessStudioView
          activeTab={activeTab}
          onTabChange={setActiveTab}
          trackKey={trackKey}
          onTrackKeyChange={setTrackKey}
          numeralMode={numeralMode}
          latestSimulation={simulationViews[0] ?? null}
          simulationHistory={simulationViews}
          booklets={bookletViews}
          portalTokens={tokenViews}
          isRunningSimulation={runSimMut.isPending}
          exportingBookletId={exportingBookletId}
          isCreatingPortalToken={createTokenMut.isPending}
          revokingTokenId={revokingTokenId}
          onRunSimulation={handleRunSimulation}
          onExportBookletPdf={handleExportBookletPdf}
          onCreatePortalToken={handleCreatePortalToken}
          onRevokePortalToken={handleRevokePortalToken}
        />
      </div>
    </main>
  );
}

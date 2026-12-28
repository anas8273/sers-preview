/**
 * SERS v8.1-S10a (`KS-08` / `C-13`) — Standalone Public Reviewer Portal Page
 *
 * Serves BOTH:
 *   - `/p/evaluator/:token` (ETEC External Evaluator Barcode Portal)
 *   - `/p/supervisor/:token` (Free MoE Supervisor Read-Only Portal)
 *
 * Zero login required, zero student PII, zero sidebar chrome.
 */
import { useEffect, useState } from "react";
import { useRoute } from "wouter";
import type { NumeralMode } from "@shared/arabic-plural";
import { ETEC_READINESS_BOOKLETS_BY_ID } from "@shared/launch-ops-contracts";
import { trpc } from "@/lib/trpc";
import { PublicReviewerPortalDashboard } from "@/components/launch-ops/PublicReviewerPortalView";
import { extractLaunchOpsErrorInfo } from "@/components/launch-ops/launch-ops-formatters";

export default function PublicReviewerPortalPage() {
  const [isEvaluator, evaluatorParams] = useRoute("/p/evaluator/:token");
  const [isSupervisor, supervisorParams] = useRoute("/p/supervisor/:token");
  const token = (isEvaluator ? evaluatorParams?.token : supervisorParams?.token) ?? "";
  const expectedPortalKind = isEvaluator
    ? ("etec_evaluator" as const)
    : isSupervisor
      ? ("moe_supervisor" as const)
      : undefined;

  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");

  useEffect(() => {
    document.title = isEvaluator
      ? "بوابة المقوّم الخارجي للجاهزية المؤسسية (ETEC) | منصة سيرس SERS"
      : "بوابة المشرف التربوي المجانية (قراءة فقط) | منصة سيرس SERS";
  }, [isEvaluator]);

  const portalQuery = trpc.visitReadiness.getPublicReviewerPortal.useQuery(
    { token, expectedPortalKind },
    { enabled: token.length >= 12, retry: false, refetchOnWindowFocus: false },
  );

  if (portalQuery.isLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-[#0D5C46]" />
          <p className="text-sm font-bold text-slate-700">
            جارٍ تحميل لوحة الجاهزية المؤسسية للقراءة فقط...
          </p>
        </div>
      </main>
    );
  }

  if (portalQuery.isError || !portalQuery.data) {
    return (
      <main
        dir="rtl"
        lang="ar"
        data-testid="public-reviewer-portal-unavailable"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="w-full max-w-md space-y-3 rounded-3xl border border-amber-300 bg-white p-6 text-center shadow-xs">
          <h1 className="text-lg font-black text-slate-950">رابط بوابة المراجعة غير متاح</h1>
          <p className="text-xs leading-6 text-slate-600">
            {portalQuery.error
              ? extractLaunchOpsErrorInfo(portalQuery.error).messageAr
              : "الرابط غير صحيح أو انتهت صلاحيته أو تم إلغاؤه من قِبل مدير المدرسة."}
          </p>
        </div>
      </main>
    );
  }

  const d = portalQuery.data;
  const totalVerifiedEvidence = d.booklets.reduce((sum, b) => sum + (b.liveEvidenceCount ?? 0), 0);

  return (
    <PublicReviewerPortalDashboard
      portal={{
        portalKind: d.portalKind,
        titleAr: d.titleAr,
        schoolNameAr: d.school.nameAr,
        reviewerNameAr: d.reviewerNameAr,
        reviewerAffiliationAr: d.reviewerAffiliationAr,
        expiresAtIso:
          d.expiresAt instanceof Date ? d.expiresAt.toISOString() : String(d.expiresAt),
        accessCount: d.accessCount,
        overallReadinessScore100: d.readinessOverview.overallScore100,
        etecLevel: d.readinessOverview.etecLevel5,
        etecLevelLabelAr: d.readinessOverview.etecLevelLabelAr,
        compliance8Score: Math.round(d.compliance8Summary.compliancePercent),
        verifiedEvidenceCount: totalVerifiedEvidence,
        approvedPlansCount:
          d.healthAndSafetyOperationalSummary.jointHealthProgramsCount +
          d.healthAndSafetyOperationalSummary.healthCommitteeMinutesCount +
          d.healthAndSafetyOperationalSummary.completedSafeDrillsCount,
        classroomVisitsCount: d.classroomObservationSummary.totalVisits,
        paperlessSignedCount: d.healthAndSafetyOperationalSummary.paperlessSignedCount,
        booklets: d.booklets.map((b) => {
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
        }),
      }}
      numeralMode={numeralMode}
      onNumeralModeChange={setNumeralMode}
    />
  );
}

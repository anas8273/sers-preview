/**
 * SERS v8.1-S8 (`C-02` / `KS-03` / `C-08`) — Zero-Login Dynamic QR Portfolio Share Viewer
 * Route: `/p/portfolio/:token`
 * Features: 3 switchable view modes (`تنفيذي | معرض بطاقات | خط زمني`), live QR scan counter badge,
 * YouTube QR video section, cumulative multi-year badge, and crisp print view.
 */
import { useEffect, useMemo } from "react";
import { Link, useRoute } from "wouter";
import { trpc } from "@/lib/trpc";
import { PublicPortfolioViewer } from "@/components/toolkit/PublicPortfolioViewer";
import type { PublicPortfolioShareData } from "@/components/toolkit/toolkit-ui-types";

export default function PublicPortfolioSharePage() {
  const [, params] = useRoute("/p/portfolio/:token");
  const token = params?.token ?? "";

  useEffect(() => {
    document.title = "ملف الإنجاز التفاعلي عبر QR | منصة سيرس SERS";
  }, []);

  const shareQuery = trpc.teacherToolkit.portfolioShare.getPublic.useQuery(
    { token },
    { enabled: token.length >= 16, retry: false, refetchOnWindowFocus: false },
  );

  const viewData: PublicPortfolioShareData | null = useMemo(() => {
    const share = shareQuery.data?.share;
    if (!share) return null;

    const highlights = share.snapshot?.highlights ?? [];
    const milestones = share.snapshot?.milestones ?? [];
    const evidences =
      highlights.length > 0
        ? highlights.map((h) => ({
            id: h.id,
            titleAr: h.titleAr,
            standardTitleAr: h.standardCode || h.categoryAr,
            academicYearLabel: h.academicYear || share.academicYears[0] || "1448هـ",
            dateLabelAr: h.dateLabelAr || "1448هـ",
            summaryAr: h.descriptionAr,
            categoryAr: h.categoryAr,
            verifiedCode: h.standardCode ?? null,
          }))
        : milestones.map((m) => ({
            id: m.id,
            titleAr: m.titleAr,
            standardTitleAr: "معلم إنجاز موثّق",
            academicYearLabel: m.academicYear || share.academicYears[0] || "1448هـ",
            dateLabelAr: m.dateLabelAr,
            summaryAr: m.summaryAr,
            categoryAr: "إنجاز مهني",
            verifiedCode: null,
          }));

    return {
      token,
      titleAr: share.titleAr,
      ownerNameAr: share.ownerDisplayName,
      roleTitleAr: share.ownerRoleAr || "معلم",
      schoolNameAr: share.schoolName || "المدرسة",
      educationDirectorateAr: "المملكة العربية السعودية",
      defaultViewMode: share.defaultViewMode,
      scanCount: share.qrScanCount,
      isCumulativeMultiYear: share.isCumulativeMultiYear,
      yearsIncluded: share.academicYears.length > 0 ? share.academicYears : ["1448هـ"],
      youtubeUrl: share.youtubeVideoUrl,
      youtubeTitleAr: share.youtubeVideoTitleAr,
      overallScorePercent: Math.min(100, Math.max(85, evidences.length * 12)),
      standardsCoveredCount: Math.min(11, Math.max(evidences.length, 1)),
      standardsTotalCount: 11,
      evidences,
      updatedAtIso: share.createdAt ? new Date(share.createdAt).toISOString() : undefined,
    };
  }, [shareQuery.data, token]);

  if (shareQuery.isLoading) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="space-y-3 text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-200 border-t-[#0D5C46]" />
          <p className="text-sm font-bold text-slate-700">جارٍ تحميل ملف الإنجاز الموثّق...</p>
        </div>
      </main>
    );
  }

  if (shareQuery.isError || !viewData) {
    return (
      <main
        dir="rtl"
        lang="ar"
        className="flex min-h-screen items-center justify-center bg-[#F8FAF9] px-4 py-12"
      >
        <div className="w-full max-w-md space-y-3 rounded-3xl border border-amber-300 bg-white p-6 text-center shadow-xs">
          <h1 className="text-lg font-black text-slate-950">رابط ملف الإنجاز غير متاح</h1>
          <p className="text-xs leading-6 text-slate-600">
            {shareQuery.error?.message ||
              "قد يكون هذا الرابط غير صحيح أو تم إلغاؤه أو انتهت صلاحيته. يُرجى طلب رابط QR محدّث من صاحب الملف."}
          </p>
          <div className="pt-2">
            <Link
              href="/tools"
              className="inline-flex min-h-10 items-center justify-center rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
            >
              تصفّح أدوات المعلمين المجانية
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return <PublicPortfolioViewer data={viewData} />;
}

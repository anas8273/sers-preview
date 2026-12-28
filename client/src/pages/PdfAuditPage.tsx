/**
 * SERS v8.1-S10a (`C-03`) — Public Zero-Login Legacy PDF AI Audit Page (`/tools/pdf-audit`)
 *
 * Wired to `trpc.voiceAudit.auditLegacyPdf` (`publicProcedure`) and optional
 * authenticated history via `trpc.voiceAudit.listMyPdfAudits`.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { FileSearch2, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import { PdfAuditStudioView } from "@/components/launch-ops/PdfAuditStudioView";
import {
  extractLaunchOpsErrorInfo,
  formatLaunchOpsNumber,
} from "@/components/launch-ops/launch-ops-formatters";
import type {
  LegacyPdfAuditHistoryItem,
  LegacyPdfAuditResultView,
} from "@/components/launch-ops/launch-ops-ui-types";

export default function PdfAuditPage() {
  const { user } = useAuth();
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("arabic_indic");
  const [result, setResult] = useState<LegacyPdfAuditResultView | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    document.title = "فحص ملفات PDF القديمة بالذكاء الاصطناعي (ETEC و PDPL) | منصة سيرس SERS";
  }, []);

  const historyQuery = trpc.voiceAudit.listMyPdfAudits.useQuery(
    { limit: 12 },
    { enabled: Boolean(user), retry: false, refetchOnWindowFocus: false },
  );

  const auditMut = trpc.voiceAudit.auditLegacyPdf.useMutation();

  const historyItems: LegacyPdfAuditHistoryItem[] = useMemo(
    () =>
      (historyQuery.data?.audits ?? []).map((a) => ({
        id: a.id,
        fileNameLabel: a.fileNameLabel,
        sourceKind: a.sourceKind,
        readinessScore: a.readinessScore,
        readinessTier: a.readinessTier,
        issueCount: a.issueCount,
        criticalIssueCount: a.criticalIssueCount,
        hasLegacyTerminology: a.hasLegacyTerminology,
        hasPdplRisk: a.hasPdplRisk,
        createdAtIso:
          a.createdAt instanceof Date ? a.createdAt.toISOString() : String(a.createdAt),
      })),
    [historyQuery.data],
  );

  const handleRunAudit = async (input: {
    sourceKind: "pdf_upload" | "pasted_text";
    fileName?: string;
    pdfBase64?: string;
    pastedText?: string;
  }) => {
    setErrorMessage(null);
    try {
      const res = await auditMut.mutateAsync({
        sourceKind: input.sourceKind,
        fileName: input.fileName,
        pdfBase64: input.pdfBase64,
        pastedText: input.pastedText,
      });
      setResult({
        fileNameLabel: res.fileNameLabel,
        sourceKind: res.sourceKind,
        readinessScore: res.readinessScore,
        readinessTier: res.readinessTier,
        readinessTierLabelAr: res.readinessTierLabelAr,
        extractedCharCount: res.extractedCharCount,
        pageCountEstimate: res.pageCountEstimate,
        hasLegacyTerminology: res.hasLegacyTerminology,
        hasPdplRisk: res.hasPdplRisk,
        usedAiEnhancement: res.usedAiEnhancement,
        summaryAr: res.executiveSummaryAr,
        issues: res.issues.map((i) => ({
          code: i.code,
          titleAr: i.titleAr,
          category: i.category,
          severity: i.severity,
          deductionPoints: i.deductionPoints,
          descriptionAr: i.detailAr || i.descriptionAr,
          remediationAr: i.remediationAr,
        })),
        upgradedTemplateRecommendations: res.upgradedTemplateRecommendations.map((r) => ({
          code: r.code,
          titleAr: r.titleAr,
          reasonAr: r.reasonAr,
          launchPath: r.upgradeRoute,
        })),
      });
      toast.success(`اكتمل الفحص — درجة التوافق: ${res.readinessScore}/100.`);
      if (user) {
        void historyQuery.refetch();
      }
    } catch (err: unknown) {
      const info = extractLaunchOpsErrorInfo(err);
      setErrorMessage(info.messageAr);
      toast.error(info.messageAr);
    }
  };

  return (
    <main
      dir="rtl"
      lang="ar"
      data-testid="pdf-audit-page"
      className="min-h-screen overflow-x-hidden bg-[#F8FAF9] px-4 pb-20 pt-16 sm:px-6 lg:pt-6"
    >
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Luxury Diriyah Emerald/Gold Mobile-Safe Hero */}
        <header className="rounded-3xl border border-[#C8A24B]/40 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <FileSearch2 className="h-3.5 w-3.5" aria-hidden="true" />
                  فحص ملفات PDF القديمة بالذكاء الاصطناعي (C-03) — مجاني بلا تسجيل
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  تدقيق وزارة التعليم · ETEC 2026 · PDPL · 114 وثيقة ذكية
                </span>
              </div>
              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                المدقق الذكي لوثائق المدرسة القديمة ({formatLaunchOpsNumber(100, numeralMode)} نقطة)
              </h1>
              <p className="mt-1.5 max-w-3xl text-sm leading-7 text-emerald-50/90">
                ارفع أي ملف PDF مدرسي قديم أو الصق نصه لتحصل فورًا على درجة التوافق النظامي، وكشف المسميات القديمة وحقول التوثيق المفقودة ومخاطر الخصوصية، مع روابط ترقية فورية إلى قوالب SERS الحية.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
            </div>
          </div>

          <nav
            aria-label="روابط سريعة للأدوات العامة"
            className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold"
          >
            <Link
              href="/official-forms"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              استوديو الوثائق الذكية (114 وثيقة)
            </Link>
            <Link
              href="/tools"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              7 أدوات مجانية للمعلمين
            </Link>
            <Link
              href="/support/visit-readiness"
              className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
            >
              محاكاة يوم الزيارة (ETEC)
            </Link>
          </nav>
        </header>

        <PdfAuditStudioView
          numeralMode={numeralMode}
          result={result}
          history={historyItems}
          isAuditing={auditMut.isPending}
          errorMessage={errorMessage}
          onRunAudit={handleRunAudit}
        />
      </div>
    </main>
  );
}

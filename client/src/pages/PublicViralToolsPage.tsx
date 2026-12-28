/**
 * SERS v8.1-S8 (`KS-11`) — 100% FREE Zero-Login Saudi Viral Educator Hub (`/tools`)
 * Wraps `ViralToolsHubContent` and wires live server-side 6-column A4 double-sided PDF export
 * via `trpc.teacherToolkit.viralTools.exportBrochure6ColPdf`.
 * Strictly respects server PDPL (`NON_DIAGNOSTIC_CARD_BLOCKED`), validation (`BAD_REQUEST`),
 * and rate-limit (`TOO_MANY_REQUESTS`) rejections — never bypasses them with client print.
 */
import { useEffect } from "react";
import { toast } from "sonner";
import type { Brochure6ColDocument } from "@shared/teacher-toolkit-2026";
import { trpc } from "@/lib/trpc";
import { ViralToolsHubContent } from "@/components/toolkit/ViralToolsHubContent";
import {
  buildBrochure6PrintableHtml,
  downloadToolkitPdfBase64,
  hasBrochureDiagnosticTerm,
  openPrintableHtmlWindow,
  shouldFallbackToClientBrochurePrint,
} from "@/components/toolkit/toolkit-formatters";

export default function PublicViralToolsPage() {
  useEffect(() => {
    document.title = "7 أدوات مجانية للمعلمين والطلاب (KS-11) | منصة سيرس SERS";
  }, []);

  const exportBrochurePdfMut = trpc.teacherToolkit.viralTools.exportBrochure6ColPdf.useMutation();

  async function handleExportBrochurePdf(doc: Brochure6ColDocument) {
    if (hasBrochureDiagnosticTerm(doc)) {
      toast.error(
        "تنبيه PDPL: المطويات العامة مخصصة للتوعية التربوية غير التشخيصية فقط — يُرجى إزالة أي تشخيص طبي قبل التصدير.",
      );
      return;
    }

    try {
      const res = await exportBrochurePdfMut.mutateAsync({ brochure: doc });
      downloadToolkitPdfBase64(res.pdfBase64, res.filename);
      toast.success("تم توليد وتنزيل المطوية (6 أعمدة — وجهين) بصيغة PDF بنجاح.");
    } catch (err: unknown) {
      if (!shouldFallbackToClientBrochurePrint(err, doc)) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : "تعذر تصدير المطوية حاليًا بسبب ضوابط التحقق أو الحد المؤقت للتصدير.";
        toast.error(message);
        return;
      }

      // Network/transport outage fallback only (already guarded by non-diagnostic PDPL check)
      const p = doc.panels;
      openPrintableHtmlWindow(
        buildBrochure6PrintableHtml({
          titleAr: doc.titleAr,
          subtitleAr: doc.subtitleAr ?? "",
          schoolNameAr: doc.schoolName,
          authorNameAr: doc.authorName ?? "فريق التوجيه والنشاط",
          themeColor: "#0D5C46",
          accentColor: "#C8A24B",
          panels: {
            frontCoverBody: p[0]?.bodyAr ?? "",
            backCoverContact: p[1]?.bodyAr ?? "",
            innerFlapSummary: p[2]?.bodyAr ?? "",
            insideCol1Title: p[3]?.headingAr ?? "",
            insideCol1Body: p[3]?.bodyAr ?? "",
            insideCol2Title: p[4]?.headingAr ?? "",
            insideCol2Body: p[4]?.bodyAr ?? "",
            insideCol3Title: p[5]?.headingAr ?? "",
            insideCol3Body: p[5]?.bodyAr ?? "",
          },
        }),
      );
      toast.info("تم فتح نافذة الطباعة وحفظ PDF الفوري للمطوية (6 أعمدة — وجهين).");
    }
  }

  return (
    <ViralToolsHubContent
      isExportingBrochurePdf={exportBrochurePdfMut.isPending}
      onExportBrochurePdf={(doc) => void handleExportBrochurePdf(doc)}
    />
  );
}

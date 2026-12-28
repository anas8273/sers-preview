import {
  BarChart3,
  Cloud,
  CloudOff,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Loader2,
  Presentation,
  RefreshCw,
  SlidersHorizontal,
  UploadCloud,
} from "lucide-react";
import { Link } from "wouter";

export type PeExportOrientation = "portrait" | "landscape";

export interface PeSyncStatusInput {
  isOnline: boolean;
  isSaving: boolean;
  isSyncing: boolean;
  pendingCount: number;
  coreWorkId: number | null;
}

export interface PeSyncStatusMeta {
  state: "offline" | "saving" | "syncing" | "pending" | "synced" | "local_draft";
  labelAr: string;
  detailAr: string;
  badgeClass: string;
  dotClass: string;
}

export function resolvePeSyncStatusMeta(input: PeSyncStatusInput): PeSyncStatusMeta {
  if (!input.isOnline) {
    return {
      state: "offline",
      labelAr: "غير متصل — محفوظ محليًا",
      detailAr: "بياناتك وشواهدك محفوظة مشفّرًا على هذا الجهاز وستتزامن عند عودة الاتصال.",
      badgeClass: "border-red-200 bg-red-50 text-red-800",
      dotClass: "bg-red-500",
    };
  }
  if (input.isSaving) {
    return {
      state: "saving",
      labelAr: "جاري الحفظ والمزامنة...",
      detailAr: "يتم الآن رفع البيانات والشواهد إلى السحابة.",
      badgeClass: "border-amber-200 bg-amber-50 text-amber-900",
      dotClass: "bg-amber-500 motion-safe:animate-pulse",
    };
  }
  if (input.isSyncing) {
    return {
      state: "syncing",
      labelAr: "جاري مزامنة الشواهد...",
      detailAr: "تحديث ربط الشواهد في النواة السحابية.",
      badgeClass: "border-amber-200 bg-amber-50 text-amber-900",
      dotClass: "bg-amber-500 motion-safe:animate-pulse",
    };
  }
  if (input.pendingCount > 0) {
    return {
      state: "pending",
      labelAr: `بانتظار المزامنة (${input.pendingCount})`,
      detailAr: `يوجد ${input.pendingCount} عنصر بانتظار المزامنة السحابية.`,
      badgeClass: "border-orange-200 bg-orange-50 text-orange-900",
      dotClass: "bg-orange-500",
    };
  }
  if (input.coreWorkId) {
    return {
      state: "synced",
      labelAr: `متزامن مع النواة السحابية (عمل #${input.coreWorkId})`,
      detailAr: "جميع التعديلات والشواهد المرفوعة مربوطة بسجلك السحابي.",
      badgeClass: "border-emerald-200 bg-emerald-50 text-[#0D5C46]",
      dotClass: "bg-[#0D5C46]",
    };
  }
  return {
    state: "local_draft",
    labelAr: "مسودة محلية مشفّرة — جاهزة للمزامنة",
    detailAr: "اضغط على زر المزامنة السحابية أو الحفظ لربط الملف بنواة أعمالي.",
    badgeClass: "border-slate-200 bg-slate-50 text-slate-700",
    dotClass: "bg-slate-400",
  };
}

export interface PeQuickActionsPanelProps {
  isOnline: boolean;
  isSaving: boolean;
  isSyncing: boolean;
  pendingCount: number;
  coreWorkId: number | null;
  exportOrientation: PeExportOrientation;
  onChangeOrientation: (next: PeExportOrientation) => void;
  onSyncCloud: () => void;
  onExportPdf: () => void;
  onExportDocx: () => void;
  onExportPptx: () => void;
  onTriggerSmartUpload: () => void;
  onOpenCoverageReport: () => void;
  onOpenFinalReview: () => void;
  isExportingPdf?: boolean;
  isExportingDocx?: boolean;
  isExportingPptx?: boolean;
  isSmartUploading?: boolean;
}

export default function PeQuickActionsPanel({
  isOnline,
  isSaving,
  isSyncing,
  pendingCount,
  coreWorkId,
  exportOrientation,
  onChangeOrientation,
  onSyncCloud,
  onExportPdf,
  onExportDocx,
  onExportPptx,
  onTriggerSmartUpload,
  onOpenCoverageReport,
  onOpenFinalReview,
  isExportingPdf = false,
  isExportingDocx = false,
  isExportingPptx = false,
  isSmartUploading = false,
}: PeQuickActionsPanelProps) {
  const syncMeta = resolvePeSyncStatusMeta({
    isOnline,
    isSaving,
    isSyncing,
    pendingCount,
    coreWorkId,
  });

  return (
    <section
      aria-label="لوحة الإجراءات السريعة والمزامنة وتصدير الملفات"
      data-testid="pe-quick-actions-panel"
      className="mb-4 rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-xs sm:p-4"
    >
      {/* Top Row: Cloud Sync Status + Orientation Toggle */}
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            data-testid="pe-sync-status-pill"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${syncMeta.badgeClass}`}
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${syncMeta.dotClass}`} aria-hidden="true" />
            {syncMeta.state === "offline" ? (
              <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : syncMeta.state === "synced" ? (
              <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <HardDrive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{syncMeta.labelAr}</span>
          </span>

          <button
            type="button"
            data-testid="pe-sync-now-btn"
            disabled={isSaving || isSyncing}
            onClick={onSyncCloud}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#0D5C46]/30 bg-emerald-50/70 px-3 py-1.5 text-xs font-bold text-[#0D5C46] transition hover:bg-emerald-100/70 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
          >
            {isSaving || isSyncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            مزامنة سحابية
          </button>

          {coreWorkId ? (
            <Link
              href={`/work/${coreWorkId}/report`}
              className="inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold text-[#0D5C46] hover:bg-emerald-50 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
            >
              فتح في أعمالي
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </Link>
          ) : null}
        </div>

        {/* Export Orientation Toggle (Portrait / Landscape) */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600">
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            اتجاه التصدير:
          </span>
          <div
            role="group"
            aria-label="اتجاه صفحة التصدير"
            className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5"
          >
            <button
              type="button"
              data-testid="pe-orientation-portrait"
              aria-pressed={exportOrientation === "portrait"}
              onClick={() => onChangeOrientation("portrait")}
              className={`min-h-9 rounded-lg px-3 py-1 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
                exportOrientation === "portrait"
                  ? "bg-[#0D5C46] text-white shadow-xs"
                  : "text-slate-700 hover:bg-white"
              }`}
            >
              عمودي A4
            </button>
            <button
              type="button"
              data-testid="pe-orientation-landscape"
              aria-pressed={exportOrientation === "landscape"}
              onClick={() => onChangeOrientation("landscape")}
              className={`min-h-9 rounded-lg px-3 py-1 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
                exportOrientation === "landscape"
                  ? "bg-[#0D5C46] text-white shadow-xs"
                  : "text-slate-700 hover:bg-white"
              }`}
            >
              أفقي A4
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Row: PDF / DOCX / PPTX Exporters + Quick Evidence Actions */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="pe-export-pdf-btn"
            disabled={isExportingPdf}
            onClick={onExportPdf}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#094534] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
          >
            {isExportingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>تصدير PDF</span>
            <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold">
              {exportOrientation === "landscape" ? "أفقي" : "عمودي"}
            </span>
          </button>

          <button
            type="button"
            data-testid="pe-export-docx-btn"
            disabled={isExportingDocx}
            onClick={onExportDocx}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50/70 px-3.5 py-2 text-xs font-bold text-sky-900 transition hover:bg-sky-100/80 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
          >
            {isExportingDocx ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            تصدير DOCX
          </button>

          <button
            type="button"
            data-testid="pe-export-pptx-btn"
            disabled={isExportingPptx}
            onClick={onExportPptx}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50/70 px-3.5 py-2 text-xs font-bold text-amber-950 transition hover:bg-amber-100/80 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
          >
            {isExportingPptx ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Presentation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            تصدير PPTX
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="pe-quick-upload-btn"
            disabled={isSmartUploading}
            onClick={onTriggerSmartUpload}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-violet-300 bg-violet-50/70 px-3 py-2 text-xs font-bold text-violet-900 transition hover:bg-violet-100/80 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
          >
            {isSmartUploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <UploadCloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            إرفاق شواهد سريعة
          </button>

          <button
            type="button"
            onClick={onOpenCoverageReport}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
          >
            <BarChart3 className="h-3.5 w-3.5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
            تقرير التغطية
          </button>

          <button
            type="button"
            onClick={onOpenFinalReview}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
            المعاينة النهائية
          </button>
        </div>
      </div>
    </section>
  );
}

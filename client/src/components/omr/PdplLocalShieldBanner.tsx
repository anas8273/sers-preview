import type { NumeralMode } from "@shared/arabic-plural";
import { ShieldCheck, Wifi, WifiOff, CloudOff, Lock } from "lucide-react";
import { OMR_PDPL_LOCAL_ONLY_NOTICE_AR } from "@shared/omr-contracts";
import { formatOmrCount, formatOmrText } from "./omr-formatters";

interface PdplLocalShieldBannerProps {
  numeralMode: NumeralMode;
  isOnline: boolean;
  pendingQueueCount: number;
  compact?: boolean;
}

/**
 * Prominent PDPL zero-cloud-image-upload compliance shield for SERS-OMR.
 * Always renders the exact guaranteed statement: «معالجة محلية 100% — لا تُرفع أي صور للسحابة».
 */
export function PdplLocalShieldBanner({
  numeralMode,
  isOnline,
  pendingQueueCount,
  compact = false,
}: PdplLocalShieldBannerProps) {
  return (
    <aside
      data-testid="omr-pdpl-shield-banner"
      aria-label="درع حماية البيانات الشخصية والمعالجة المحلية"
      className={`rounded-2xl border border-[#0B4F4A]/25 bg-gradient-to-l from-[#063330] via-[#0B4F4A] to-[#0E5D57] text-white shadow-sm ${
        compact ? "px-4 py-3" : "px-4 py-3.5 sm:px-5 sm:py-4"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 text-[#F3D77E]">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-sm font-black text-white">
              <span>{OMR_PDPL_LOCAL_ONLY_NOTICE_AR}</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-2 py-0.5 text-[11px] font-bold text-[#F7E39C]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                PDPL
              </span>
            </p>
            {!compact && (
              <p className="mt-1 text-xs leading-relaxed text-emerald-50/90">
                {formatOmrText(
                  "تُعالج الكاميرا وصور أوراق التظليل داخل متصفحك (WebWorker محلي) وتُحفظ الإجابات المهيكلة فقط بدون أي صورة خام — ومخصص للاختبارات التشخيصية والتكوينية فقط وفق دليل الاختبارات 2025م.",
                  numeralMode,
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="omr-connectivity-badge"
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
              isOnline
                ? "border-emerald-300/40 bg-emerald-400/15 text-emerald-50"
                : "border-amber-300/50 bg-amber-400/20 text-amber-100"
            }`}
          >
            {isOnline ? (
              <>
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                متصل (مزامنة JSON آمنة)
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                وضع غير متصل (IndexedDB نشط)
              </>
            )}
          </span>

          {pendingQueueCount > 0 && (
            <span
              data-testid="omr-pending-queue-pill"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/50 bg-[#D4AF37]/20 px-3 py-1 text-xs font-bold text-[#FBE8A6]"
            >
              <CloudOff className="h-3.5 w-3.5" aria-hidden="true" />
              {formatOmrCount(pendingQueueCount, "queued", numeralMode)}
            </span>
          )}
        </div>
      </div>
    </aside>
  );
}

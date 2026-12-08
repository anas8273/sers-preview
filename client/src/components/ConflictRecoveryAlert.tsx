import { AlertTriangle, Check, Copy, RefreshCw, X } from "lucide-react";

type ConflictRecoveryAlertProps = {
  title?: string;
  message: string;
  onReload: () => void | Promise<void>;
  reloadLabel?: string;
  isReloading?: boolean;
  onCopyLocal?: () => void | Promise<void>;
  copiedLocal?: boolean;
  copyLocalError?: boolean;
  onDismiss?: () => void;
  className?: string;
};

export function ConflictRecoveryAlert({
  title = "تعارض في المراجعة المحفوظة (409)",
  message,
  onReload,
  reloadLabel = "اعتماد نسخة الخادم",
  isReloading = false,
  onCopyLocal,
  copiedLocal = false,
  copyLocalError = false,
  onDismiss,
  className = "",
}: ConflictRecoveryAlertProps) {
  return (
    <div
      role="alert"
      dir="rtl"
      data-testid="conflict-recovery-alert"
      className={`flex max-w-full flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 lg:flex-row lg:items-center lg:justify-between ${className}`.trim()}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-bold text-amber-950">{title}</p>
          <p className="mt-1 text-xs leading-6 text-amber-900 [overflow-wrap:anywhere]">{message}</p>
          {copiedLocal && (
            <p role="status" className="mt-1 text-xs font-bold text-emerald-800">
              تم نسخ تعديلاتك المحلية إلى الحافظة.
            </p>
          )}
          {copyLocalError && (
            <p role="alert" className="mt-1 text-xs font-bold text-red-700">
              تعذّر النسخ التلقائي. يمكنك نسخ النص يدويًا من الحقول أدناه قبل التحديث من الخادم.
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onCopyLocal && (
          <button
            type="button"
            onClick={() => void onCopyLocal()}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-amber-400 bg-white px-4 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100"
          >
            {copiedLocal ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            نسخ تعديلاتي المحلية
          </button>
        )}
        <button
          type="button"
          disabled={isReloading}
          onClick={() => void onReload()}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-900 px-4 py-2 text-xs font-bold text-white hover:bg-amber-950 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${isReloading ? "animate-spin" : ""}`} />
          {reloadLabel}
        </button>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="إغلاق تنبيه التعارض"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

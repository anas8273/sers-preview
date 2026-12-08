import { useEffect, useState } from "react";
import { Cloud, HardDrive, Loader2, RotateCcw, Save, ExternalLink, WifiOff } from "lucide-react";
import { Link } from "wouter";
import { ConflictRecoveryAlert } from "@/components/ConflictRecoveryAlert";

export type ToolCloudConflictState = {
  message: string;
  copiedLocal?: boolean;
  copyError?: boolean;
  isReloading?: boolean;
  onCopyLocal: () => void;
  onReloadServerRevision: () => void;
};

type ToolPersistenceBannerProps = {
  lastSavedAt: string | null;
  cloudWorkId?: number | null;
  isSavingCloud?: boolean;
  onSaveLocal: () => void;
  onSaveCloud?: () => void;
  onResetDraft: () => void;
  cloudLabel?: string;
  compact?: boolean;
  cloudConflict?: ToolCloudConflictState | null;
};

export function ToolPersistenceBanner({
  lastSavedAt,
  cloudWorkId,
  isSavingCloud = false,
  onSaveLocal,
  onSaveCloud,
  onResetDraft,
  cloudLabel = "حفظ في أعمالي السحابية",
  compact = false,
  cloudConflict = null,
}: ToolPersistenceBannerProps) {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [offlineSaveAttempted, setOfflineSaveAttempted] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => {
      setIsOnline(true);
      setOfflineSaveAttempted(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const formattedTime = lastSavedAt
    ? new Date(lastSavedAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })
    : null;

  const handleCloudClick = () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setIsOnline(false);
      setOfflineSaveAttempted(true);
    }
    onSaveCloud?.();
  };

  return (
    <div
      data-testid="tool-persistence-banner"
      className={`rounded-xl border border-teal-200 bg-teal-50/70 ${compact ? "p-3" : "p-3.5"} text-xs text-slate-800`}
      dir="rtl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-teal-900">
          {cloudWorkId ? (
            <Cloud className="h-4 w-4 shrink-0 text-teal-700" />
          ) : (
            <HardDrive className="h-4 w-4 shrink-0 text-teal-700" />
          )}
          <span data-testid="save-location-badge">
            {cloudWorkId
              ? `محفوظ محليًا (مشفر) + متزامن في أعمالي (#${cloudWorkId})`
              : lastSavedAt
                ? `محفوظ تلقائيًا على هذا الجهاز (مشفر${formattedTime ? ` · ${formattedTime}` : ""})`
                : "حفظ محلي مشفر في هذا المتصفح"}
          </span>
        </div>
        {cloudWorkId ? (
          <Link
            href={`/work/${cloudWorkId}/report`}
            className="inline-flex items-center gap-1 font-bold text-teal-800 underline underline-offset-4 hover:text-teal-950"
          >
            فتح في أعمالي <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        ) : null}
      </div>

      <div className="mt-2.5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onSaveLocal}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-teal-900 hover:bg-teal-100/70"
        >
          <Save className="h-3.5 w-3.5" />
          حفظ المسودة
        </button>

        {onSaveCloud ? (
          <button
            type="button"
            disabled={isSavingCloud}
            onClick={handleCloudClick}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-teal-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {isSavingCloud ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
            {cloudWorkId ? "تحديث النسخة في أعمالي" : cloudLabel}
          </button>
        ) : null}

        <button
          type="button"
          onClick={onResetDraft}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          مسح المسودة
        </button>
      </div>

      {!isOnline ? (
        <div
          role="status"
          data-testid="tool-offline-banner"
          className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-900"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700" />
          <span>
            {offlineSaveAttempted
              ? "غير متصل — الحفظ المحلي متاح؛ تعذر المزامنة السحابية وبانتظار المزامنة عند عودة الاتصال"
              : "غير متصل — الحفظ المحلي متاح؛ تعذر المزامنة السحابية"}
          </span>
        </div>
      ) : null}

      {cloudConflict ? (
        <ConflictRecoveryAlert
          className="mt-3"
          message={cloudConflict.message}
          onCopyLocal={cloudConflict.onCopyLocal}
          copiedLocal={cloudConflict.copiedLocal}
          copyLocalError={cloudConflict.copyError}
          onReload={cloudConflict.onReloadServerRevision}
          isReloading={cloudConflict.isReloading}
          reloadLabel="تحديث المراجعة من الخادم (مع إبقاء تعديلاتي)"
        />
      ) : null}
    </div>
  );
}

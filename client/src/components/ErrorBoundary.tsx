import {
  attemptPwaChunkReload,
  isChunkLoadError,
  resetPwaChunkReloadGuard,
} from "@/lib/pwa-recovery";
import { cn } from "@/lib/utils";
import { AlertTriangle, ArrowRight, Home, RefreshCw, RotateCcw } from "lucide-react";
import { Component, ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  showDetails: boolean;
  isChunkError: boolean;
  autoRecovering: boolean;
}

class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      showDetails: false,
      isChunkError: false,
      autoRecovering: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return {
      hasError: true,
      error,
      isChunkError: isChunkLoadError(error),
      autoRecovering: false,
    };
  }

  componentDidCatch(error: Error) {
    if (isChunkLoadError(error)) {
      const triggered = attemptPwaChunkReload();
      if (triggered) {
        this.setState({ autoRecovering: true });
      }
    }
  }

  private handleManualReload = () => {
    resetPwaChunkReloadGuard();
    try {
      if (
        typeof navigator !== "undefined" &&
        "serviceWorker" in navigator &&
        typeof navigator.serviceWorker?.getRegistration === "function"
      ) {
        void navigator.serviceWorker
          .getRegistration()
          .then((reg) => reg?.update())
          .catch(() => {});
      }
    } catch {
      // Best-effort service worker refresh.
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      const { isChunkError, autoRecovering, error, showDetails } = this.state;

      return (
        <div
          className="flex items-center justify-center min-h-screen p-4 bg-gradient-to-b from-[#F8FAF9] to-muted/40 dark:from-background dark:to-muted/30"
          dir="rtl"
          lang="ar"
          role="alert"
        >
          <div className="flex flex-col items-center w-full max-w-md text-center rounded-2xl border border-border/70 bg-card p-6 sm:p-8 shadow-sm">
            <div
              className={cn(
                "w-16 h-16 rounded-2xl flex items-center justify-center mb-5",
                isChunkError
                  ? "bg-[#0D5C46]/10 text-[#0D5C46]"
                  : "bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-400"
              )}
            >
              {isChunkError ? (
                <RefreshCw
                  className={cn("w-8 h-8", autoRecovering && "animate-spin")}
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle className="w-8 h-8" aria-hidden="true" />
              )}
            </div>

            <h2
              className="text-xl font-black text-foreground mb-2"
              style={{ fontFamily: "'Tajawal', 'Cairo', sans-serif" }}
            >
              {isChunkError
                ? autoRecovering
                  ? "جارٍ تحديث منظومة سيرس تلقائياً..."
                  : "يتوفر تحديث جديد لمنظومة سيرس"
                : this.props.fallbackTitle || "حدث خطأ غير متوقع"}
            </h2>

            <p className="text-sm text-muted-foreground mb-6 leading-relaxed">
              {isChunkError
                ? autoRecovering
                  ? "اكتشف النظام إصداراً أحدث للمنصة وجارٍ إعادة تحميل الملفات المحدثة تلقائياً."
                  : "تم نشر إصدار أحدث من المنصة أثناء تصفحك. أعد تحميل الصفحة للحصول على أحدث الملفات دون فقدان بياناتك المحفوظة."
                : "نعتذر عن هذا الخطأ. يمكنك إعادة تحميل الصفحة أو العودة للرئيسية."}
            </p>

            <div className="flex flex-col sm:flex-row gap-3 w-full">
              <button
                type="button"
                onClick={this.handleManualReload}
                className={cn(
                  "flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl flex-1",
                  isChunkError
                    ? "bg-[#0D5C46] text-white hover:bg-[#0A4A38]"
                    : "bg-primary text-primary-foreground hover:opacity-90",
                  "font-bold text-sm cursor-pointer transition-colors shadow-sm"
                )}
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                {isChunkError ? "تحديث الصفحة الآن" : "إعادة تحميل"}
              </button>
              <button
                type="button"
                onClick={() => {
                  window.location.href = "/";
                }}
                className={cn(
                  "flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl flex-1",
                  "bg-muted text-foreground font-bold text-sm",
                  "hover:bg-muted/80 cursor-pointer transition-colors border border-border/50"
                )}
              >
                <Home className="w-4 h-4" aria-hidden="true" />
                الرئيسية
              </button>
            </div>

            {error && (
              <div className="mt-6 w-full">
                <button
                  type="button"
                  onClick={() =>
                    this.setState((prev) => ({
                      ...prev,
                      showDetails: !prev.showDetails,
                    }))
                  }
                  className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 mx-auto transition-colors cursor-pointer"
                >
                  <ArrowRight
                    className={cn(
                      "w-3 h-3 transition-transform",
                      showDetails && "rotate-90"
                    )}
                    aria-hidden="true"
                  />
                  {showDetails ? "إخفاء التفاصيل" : "عرض التفاصيل التقنية"}
                </button>
                {showDetails && (
                  <div
                    className="mt-3 p-3 w-full rounded-xl bg-muted/50 border border-border/50 overflow-auto max-h-40 text-left"
                    dir="ltr"
                  >
                    <pre className="text-[10px] text-muted-foreground whitespace-pre-wrap break-words leading-relaxed">
                      {error.message}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;

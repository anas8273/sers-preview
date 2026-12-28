import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Clock, Loader2, LogOut, MonitorSmartphone, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { broadcastAuthChange, privateLocalStorage } from "@/lib/private-browser-storage";
import { trpc } from "@/lib/trpc";
import { resetUserStoreForAuthTransition } from "@/stores/userStore";

export const SHARED_DEVICE_IDLE_MS = 15 * 60 * 1000; // 15 minutes idle auto-lock
export const SHARED_DEVICE_HARD_CAP_MS = 2 * 60 * 60 * 1000; // 2 hours absolute hard cap
export const SHARED_DEVICE_WARNING_THRESHOLD_MS = 2 * 60 * 1000; // Warn when <= 2 minutes remain
export const SHARED_DEVICE_SESSION_KEY = "sers:shared-device-mode:v1";

export interface SharedDeviceSessionState {
  enabled: boolean;
  userId: number;
  startedAtMs: number;
  lastActivityAtMs: number;
  idleTimeoutMs: number;
  hardCapMs: number;
}

export type SharedDeviceExpiryReason = "idle_timeout" | "hard_cap" | null;

export interface SharedDeviceSessionEvaluation {
  enabled: boolean;
  expired: boolean;
  reason: SharedDeviceExpiryReason;
  idleRemainingMs: number;
  hardCapRemainingMs: number;
  effectiveRemainingMs: number;
  warningActive: boolean;
}

export function createSharedDeviceSessionState(
  userId: number,
  nowMs: number = Date.now(),
  options?: { idleTimeoutMs?: number; hardCapMs?: number },
): SharedDeviceSessionState {
  return {
    enabled: true,
    userId,
    startedAtMs: nowMs,
    lastActivityAtMs: nowMs,
    idleTimeoutMs: options?.idleTimeoutMs ?? SHARED_DEVICE_IDLE_MS,
    hardCapMs: options?.hardCapMs ?? SHARED_DEVICE_HARD_CAP_MS,
  };
}

/**
 * Extends ONLY the 15-minute idle timer on user activity; NEVER extends the 2-hour absolute hard cap.
 */
export function touchSharedDeviceActivity(
  state: SharedDeviceSessionState,
  nowMs: number = Date.now(),
): SharedDeviceSessionState {
  if (!state.enabled) return state;
  const nextActivity = Math.max(state.lastActivityAtMs, nowMs);
  return {
    ...state,
    lastActivityAtMs: nextActivity,
  };
}

export function evaluateSharedDeviceSession(
  state: SharedDeviceSessionState | null,
  nowMs: number = Date.now(),
): SharedDeviceSessionEvaluation {
  if (!state || !state.enabled) {
    return {
      enabled: false,
      expired: false,
      reason: null,
      idleRemainingMs: SHARED_DEVICE_IDLE_MS,
      hardCapRemainingMs: SHARED_DEVICE_HARD_CAP_MS,
      effectiveRemainingMs: SHARED_DEVICE_IDLE_MS,
      warningActive: false,
    };
  }

  const idleElapsed = Math.max(0, nowMs - state.lastActivityAtMs);
  const hardElapsed = Math.max(0, nowMs - state.startedAtMs);
  const idleRemainingMs = Math.max(0, state.idleTimeoutMs - idleElapsed);
  const hardCapRemainingMs = Math.max(0, state.hardCapMs - hardElapsed);
  const effectiveRemainingMs = Math.min(idleRemainingMs, hardCapRemainingMs);

  let reason: SharedDeviceExpiryReason = null;
  if (hardCapRemainingMs <= 0) {
    reason = "hard_cap";
  } else if (idleRemainingMs <= 0) {
    reason = "idle_timeout";
  }

  return {
    enabled: true,
    expired: reason !== null,
    reason,
    idleRemainingMs,
    hardCapRemainingMs,
    effectiveRemainingMs,
    warningActive: reason === null && effectiveRemainingMs <= SHARED_DEVICE_WARNING_THRESHOLD_MS,
  };
}

export function formatSharedDeviceCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Reads shared-device state exclusively from `window.sessionStorage` (never raw `localStorage`).
 */
export function readSharedDeviceSessionFromStorage(userId: number): SharedDeviceSessionState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SHARED_DEVICE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SharedDeviceSessionState>;
    if (
      parsed.enabled !== true ||
      parsed.userId !== userId ||
      typeof parsed.startedAtMs !== "number" ||
      typeof parsed.lastActivityAtMs !== "number"
    ) {
      return null;
    }
    return {
      enabled: true,
      userId: parsed.userId,
      startedAtMs: parsed.startedAtMs,
      lastActivityAtMs: parsed.lastActivityAtMs,
      idleTimeoutMs:
        typeof parsed.idleTimeoutMs === "number" && parsed.idleTimeoutMs > 0
          ? parsed.idleTimeoutMs
          : SHARED_DEVICE_IDLE_MS,
      hardCapMs:
        typeof parsed.hardCapMs === "number" && parsed.hardCapMs > 0
          ? parsed.hardCapMs
          : SHARED_DEVICE_HARD_CAP_MS,
    };
  } catch {
    return null;
  }
}

export function writeSharedDeviceSessionToStorage(state: SharedDeviceSessionState | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!state || !state.enabled) {
      window.sessionStorage.removeItem(SHARED_DEVICE_SESSION_KEY);
    } else {
      window.sessionStorage.setItem(SHARED_DEVICE_SESSION_KEY, JSON.stringify(state));
    }
  } catch {
    // Session storage may be restricted in hardened browser policies.
  }
}

/**
 * Purges ephemeral browser session artifacts and locks the encrypted vault immediately
 * without writing any raw auth tokens into localStorage.
 */
export function clearSharedDeviceClientArtifacts(): void {
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(SHARED_DEVICE_SESSION_KEY);
      window.sessionStorage.clear();
    } catch {
      // Ignore storage quota / security restrictions.
    }
  }
  try {
    resetUserStoreForAuthTransition();
  } catch {
    // Best-effort memory scrub.
  }
  try {
    privateLocalStorage.lock();
  } catch {
    // Vault may already be locked.
  }
  try {
    broadcastAuthChange();
  } catch {
    // BroadcastChannel may be unavailable.
  }
}

interface SharedDeviceSessionBannerProps {
  userId: number;
  onLogout: () => Promise<void>;
}

export default function SharedDeviceSessionBanner({
  userId,
  onLogout,
}: SharedDeviceSessionBannerProps) {
  const [sessionState, setSessionState] = useState<SharedDeviceSessionState | null>(() =>
    readSharedDeviceSessionFromStorage(userId),
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmLogoutAllOpen, setConfirmLogoutAllOpen] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const autoLogoutTriggeredRef = useRef(false);
  const lastTouchRef = useRef(0);

  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const revokeAllSessionsMutation = trpc.auth.revokeAllSessions.useMutation();
  const evaluation = evaluateSharedDeviceSession(sessionState, nowMs);

  const triggerCleanupAndLogout = useCallback(
    async (reason: SharedDeviceExpiryReason | "manual_all") => {
      setActionError(null);
      setSigningOutAll(true);
      try {
        if (reason === "manual_all") {
          await revokeAllSessionsMutation.mutateAsync({
            reason: "shared_device_manual_logout_all",
          });
          // All DB sessions are already revoked and the cookie cleared by auth.revokeAllSessions;
          // complete client teardown directly without issuing a redundant auth.logout request.
          await queryClient.cancelQueries();
          queryClient.clear();
          utils.auth.me.setData(undefined, null);
          clearSharedDeviceClientArtifacts();
          setSessionState(null);
          if (typeof window !== "undefined") {
            window.location.replace("/account");
          }
          return;
        }
        clearSharedDeviceClientArtifacts();
        setSessionState(null);
        await onLogout();
      } catch (err: any) {
        autoLogoutTriggeredRef.current = false;
        const msg =
          err?.message ||
          "تعذر إتمام تسجيل الخروج من جميع الأجهزة الآن. أعد المحاولة قبل مغادرة الجهاز المشترك.";
        setActionError(msg);
        toast.error(msg);
      } finally {
        setSigningOutAll(false);
      }
    },
    [onLogout, queryClient, revokeAllSessionsMutation, utils.auth.me],
  );

  useEffect(() => {
    setSessionState(readSharedDeviceSessionFromStorage(userId));
    autoLogoutTriggeredRef.current = false;
  }, [userId]);

  useEffect(() => {
    if (!sessionState?.enabled) return;

    const handleActivity = () => {
      const current = Date.now();
      if (current - lastTouchRef.current < 5_000) return;
      lastTouchRef.current = current;
      setSessionState(prev => {
        if (!prev?.enabled) return prev;
        const updated = touchSharedDeviceActivity(prev, current);
        writeSharedDeviceSessionToStorage(updated);
        return updated;
      });
    };

    window.addEventListener("pointerdown", handleActivity, { passive: true });
    window.addEventListener("keydown", handleActivity, { passive: true });
    window.addEventListener("touchstart", handleActivity, { passive: true });
    window.addEventListener("scroll", handleActivity, { passive: true });

    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);

    return () => {
      window.removeEventListener("pointerdown", handleActivity);
      window.removeEventListener("keydown", handleActivity);
      window.removeEventListener("touchstart", handleActivity);
      window.removeEventListener("scroll", handleActivity);
      window.clearInterval(interval);
    };
  }, [sessionState?.enabled]);

  useEffect(() => {
    if (!evaluation.enabled || !evaluation.expired || autoLogoutTriggeredRef.current) return;
    autoLogoutTriggeredRef.current = true;
    toast.warning(
      evaluation.reason === "hard_cap"
        ? "انتهى الحد الأقصى لجلسة الجهاز المشترك (ساعتان) — جارٍ إنهاء الجلسة وتنظيف البيانات تلقائيًا."
        : "تم رصد خمول لمدة 15 دقيقة على الجهاز المشترك — جارٍ قفل الجلسة وتنظيف البيانات تلقائيًا.",
    );
    void triggerCleanupAndLogout(evaluation.reason);
  }, [evaluation.enabled, evaluation.expired, evaluation.reason, triggerCleanupAndLogout]);

  const handleToggleSharedMode = () => {
    setActionError(null);
    if (sessionState?.enabled) {
      writeSharedDeviceSessionToStorage(null);
      setSessionState(null);
      autoLogoutTriggeredRef.current = false;
      toast.info("تم إيقاف وضع الجهاز المشترك لهذه النافذة.");
    } else {
      const next = createSharedDeviceSessionState(userId, Date.now());
      writeSharedDeviceSessionToStorage(next);
      setSessionState(next);
      setNowMs(next.startedAtMs);
      autoLogoutTriggeredRef.current = false;
      toast.success("تم تفعيل وضع الجهاز المشترك: قفل خمول 15 دقيقة وحد أقصى ساعتان.");
    }
  };

  return (
    <section
      aria-label="وضع أمان الجهاز المشترك"
      data-testid="shared-device-session-banner"
      className={`rounded-2xl border p-5 transition-colors ${
        evaluation.warningActive
          ? "border-amber-300 bg-amber-50"
          : evaluation.enabled
            ? "border-teal-300 bg-teal-50/70"
            : "border-slate-200 bg-white"
      }`}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              evaluation.warningActive
                ? "bg-amber-100 text-amber-800"
                : evaluation.enabled
                  ? "bg-teal-700 text-white"
                  : "bg-slate-100 text-slate-700"
            }`}
          >
            {evaluation.warningActive ? (
              <ShieldAlert className="h-5 w-5" />
            ) : evaluation.enabled ? (
              <ShieldCheck className="h-5 w-5" />
            ) : (
              <MonitorSmartphone className="h-5 w-5" />
            )}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-black text-slate-950">وضع الجهاز المشترك للمدرسة</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  evaluation.enabled
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {evaluation.enabled ? "مفعّل (جلسة مؤقتة)" : "غير مفعّل"}
              </span>
            </div>
            <p className="mt-1 text-xs leading-6 text-slate-600">
              مخصص لأجهزة معامل المدرسة ومكاتب المعلمين المشتركة: يحفظ حالة الأمان في{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">sessionStorage</code> فقط، ويقفل الجلسة تلقائيًا بعد{" "}
              <strong>15 دقيقة خمول</strong> وبحد أقصى <strong>ساعتين</strong> مع مسح البيانات المؤقتة.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleToggleSharedMode}
            disabled={signingOutAll}
            className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${
              evaluation.enabled
                ? "border border-teal-300 bg-white text-teal-900 hover:bg-teal-100"
                : "bg-teal-700 text-white hover:bg-teal-800"
            }`}
          >
            <MonitorSmartphone className="h-4 w-4" />
            {evaluation.enabled ? "إيقاف وضع الجهاز المشترك" : "تفعيل وضع الجهاز المشترك"}
          </button>

          <button
            type="button"
            disabled={signingOutAll}
            onClick={() => setConfirmLogoutAllOpen(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-800 hover:bg-red-100 disabled:opacity-50"
          >
            {signingOutAll ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            تسجيل الخروج من جميع الأجهزة
          </button>
        </div>
      </div>

      {evaluation.enabled && (
        <div
          role={evaluation.warningActive ? "alert" : "status"}
          aria-live={evaluation.warningActive ? "assertive" : "polite"}
          className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2"
        >
          <div className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
              <Clock className="h-4 w-4 text-teal-700" />
              العدّ التنازلي لقفل الخمول (15 د)
            </span>
            <strong className="font-mono text-sm font-black text-slate-950">
              <bdi dir="ltr">{formatSharedDeviceCountdown(evaluation.idleRemainingMs)}</bdi>
            </strong>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
              <ShieldCheck className="h-4 w-4 text-amber-700" />
              الحد الأقصى للجلسة (ساعتان)
            </span>
            <strong className="font-mono text-sm font-black text-slate-950">
              <bdi dir="ltr">{formatSharedDeviceCountdown(evaluation.hardCapRemainingMs)}</bdi>
            </strong>
          </div>
        </div>
      )}

      {evaluation.warningActive && (
        <p role="alert" className="mt-3 text-xs font-bold text-amber-950">
          تنبيه: ستنتهي جلسة الجهاز المشترك تلقائيًا خلال أقل من دقيقتين وسيتم مسح الجلسة المؤقتة وقفل الخزنة.
        </p>
      )}

      {actionError && (
        <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-800">
          {actionError}
        </p>
      )}

      <AlertDialog open={confirmLogoutAllOpen} onOpenChange={setConfirmLogoutAllOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader className="text-right sm:text-right">
            <AlertDialogTitle>تسجيل الخروج من جميع الأجهزة</AlertDialogTitle>
            <AlertDialogDescription>
              سيؤدي هذا الإجراء إلى إنهاء جلستك الحالية وجميع الجلسات المفتوحة على الأجهزة المشتركة، وقفل الخزنة المشفرة ومسح بيانات الجلسة المؤقتة فورًا.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:justify-start gap-2">
            <AlertDialogAction
              onClick={() => {
                setConfirmLogoutAllOpen(false);
                void triggerCleanupAndLogout("manual_all");
              }}
              className="bg-red-700 text-white hover:bg-red-800"
            >
              تأكيد تسجيل الخروج من جميع الأجهزة
            </AlertDialogAction>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/**
 * ResetPasswordPage — صفحة إعادة تعيين كلمة المرور (A28)
 * - Public route (/reset-password?token=...)
 * - Consumes single-use TTL-bounded reset token via trpc.auth.resetPassword
 * - RTL Arabic, WCAG 2.2 AA labels, >=44px touch targets, zero overflow
 */
import React, { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";

function readTokenFromSearch(search: string): string {
  try {
    const params = new URLSearchParams(search);
    return (params.get("token") ?? "").trim();
  } catch {
    return "";
  }
}

export default function ResetPasswordPage() {
  const [, navigate] = useLocation();
  const initialToken = useMemo(
    () => readTokenFromSearch(typeof window !== "undefined" ? window.location.search : ""),
    [],
  );

  const [token] = useState(initialToken);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const resetMutation = trpc.auth.resetPassword.useMutation();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!token || token.length < 16) {
      setErrorMessage("رابط إعادة تعيين كلمة المرور غير مكتمل أو غير صالح. يرجى طلب رابط جديد.");
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      setErrorMessage("كلمة المرور الجديدة يجب أن تكون بين 6 و128 حرفاً.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage("كلمتا المرور غير متطابقتين.");
      return;
    }

    try {
      const result = await resetMutation.mutateAsync({
        token,
        newPassword,
      });
      toast.success(result.message);
      setDone(true);
    } catch (err: unknown) {
      const msg =
        err && typeof err === "object" && "message" in err && typeof err.message === "string"
          ? err.message
          : "تعذر تحديث كلمة المرور؛ ربما انتهت صلاحية الرابط أو استُخدم مسبقاً.";
      setErrorMessage(msg);
      toast.error(msg);
    }
  };

  return (
    <main
      dir="rtl"
      className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-gradient-to-br from-teal-50 via-white to-cyan-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950"
    >
      <div className="w-full max-w-[440px]">
        <div className="text-center mb-6">
          <div className="w-14 h-14 bg-gradient-to-br from-teal-500 to-cyan-600 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-lg shadow-teal-500/25">
            <GraduationCap className="w-7 h-7 text-white" />
          </div>
          <h1
            className="text-xl font-black text-gray-900 dark:text-white"
            style={{ fontFamily: "'Tajawal', sans-serif" }}
          >
            إعادة تعيين كلمة المرور
          </h1>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
            نظام السجلات التعليمية الذكي — SERS
          </p>
        </div>

        <div className="bg-white dark:bg-gray-800/60 rounded-3xl shadow-xl border border-gray-100 dark:border-gray-700/60 p-6 sm:p-8">
          {done ? (
            <div className="text-center space-y-4">
              <div className="w-16 h-16 bg-green-100 dark:bg-green-900/30 rounded-2xl flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8 text-green-600 dark:text-green-400" />
              </div>
              <h2
                className="text-lg font-black text-gray-900 dark:text-white"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                تم تحديث كلمة المرور بنجاح
              </h2>
              <p className="text-sm text-gray-600 dark:text-gray-300">
                تم إبطال رابط إعادة التعيين بعد استخدامه، ويمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.
              </p>
              <Button
                type="button"
                onClick={() => navigate("/login")}
                className="min-h-11 w-full bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-bold"
              >
                الانتقال لتسجيل الدخول
              </Button>
            </div>
          ) : !token ? (
            <div className="text-center space-y-4">
              <div className="w-14 h-14 bg-amber-100 dark:bg-amber-900/30 rounded-2xl flex items-center justify-center mx-auto">
                <AlertCircle className="w-7 h-7 text-amber-600 dark:text-amber-400" />
              </div>
              <div role="alert" className="text-sm text-gray-700 dark:text-gray-200 leading-6">
                لم يُعثر على رمز إعادة التعيين في الرابط. يرجى فتح الرابط الكامل من البريد الإلكتروني أو طلب رابط جديد.
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate("/login")}
                className="min-h-11 w-full rounded-xl gap-2"
              >
                <ArrowRight className="w-4 h-4" />
                العودة لصفحة تسجيل الدخول
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex items-center gap-2 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-teal-200/70 dark:border-teal-800 px-3 py-2.5 text-xs text-teal-900 dark:text-teal-200">
                <KeyRound className="w-4 h-4 shrink-0 text-teal-700 dark:text-teal-400" />
                <span>اختر كلمة مرور جديدة قوية (6 أحرف على الأقل). يُستخدم هذا الرابط مرة واحدة فقط.</span>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-800 px-3 py-2.5 text-xs text-red-800 dark:text-red-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="reset-new-password"
                  className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1.5"
                >
                  كلمة المرور الجديدة
                </label>
                <div className="relative">
                  <Lock className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    id="reset-new-password"
                    type={showPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    minLength={6}
                    maxLength={128}
                    required
                    autoComplete="new-password"
                    dir="ltr"
                    placeholder="••••••••"
                    className="min-h-11 w-full pr-10 pl-12 py-2.5 border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700/50 rounded-xl text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "إخفاء كلمة المرور الجديدة" : "إظهار كلمة المرور الجديدة"}
                    onClick={() => setShowPassword(v => !v)}
                    className="absolute left-1 top-1/2 -translate-y-1/2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-500 hover:text-gray-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reset-confirm-password"
                  className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1.5"
                >
                  تأكيد كلمة المرور الجديدة
                </label>
                <div className="relative">
                  <Lock className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    id="reset-confirm-password"
                    type={showConfirm ? "text" : "password"}
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    minLength={6}
                    maxLength={128}
                    required
                    autoComplete="new-password"
                    dir="ltr"
                    placeholder="••••••••"
                    className="min-h-11 w-full pr-10 pl-12 py-2.5 border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700/50 rounded-xl text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500"
                  />
                  <button
                    type="button"
                    aria-label={showConfirm ? "إخفاء تأكيد كلمة المرور" : "إظهار تأكيد كلمة المرور"}
                    onClick={() => setShowConfirm(v => !v)}
                    className="absolute left-1 top-1/2 -translate-y-1/2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-500 hover:text-gray-700"
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                disabled={resetMutation.isPending}
                className="min-h-11 w-full bg-gradient-to-l from-teal-600 to-teal-700 hover:from-teal-700 hover:to-teal-800 text-white rounded-xl font-bold gap-2"
              >
                {resetMutation.isPending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <KeyRound className="w-4 h-4" />
                )}
                حفظ كلمة المرور الجديدة
              </Button>

              <button
                type="button"
                onClick={() => navigate("/login")}
                className="min-h-11 w-full inline-flex items-center justify-center gap-1.5 text-xs text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                العودة لتسجيل الدخول
              </button>
            </form>
          )}
        </div>

        <div className="flex items-center justify-center gap-1.5 mt-4 text-[11px] text-gray-500">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>رمز إعادة التعيين محمي بتجزئة SHA-256 وصالح لاستخدام واحد فقط</span>
        </div>
      </div>
    </main>
  );
}

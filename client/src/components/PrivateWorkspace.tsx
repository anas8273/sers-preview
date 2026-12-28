import { useQueryClient } from "@tanstack/react-query";
import { clearPrivateQueryCache } from "@/lib/private-query-cache";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { getLoginUrl } from "@/const";
import { safeAuthReturnPath } from "@shared/auth-return-path";
import { onRemoteAuthChange, privateLocalStorage } from "@/lib/private-browser-storage";
import { resetUserStoreForAuthTransition, useUserStore } from "@/stores/userStore";

export function buildPrivateGateAuthLinks(currentPath: string) {
  const returnTo = safeAuthReturnPath(currentPath);
  const query = returnTo === "/" ? "" : `?returnTo=${encodeURIComponent(returnTo)}`;
  return {
    returnTo,
    loginHref: `/login${query}`,
    registerHref: `/register${query}`,
    oauthHref: getLoginUrl(returnTo),
  };
}

export function isPrivateWorkspacePath(path: string) {
  return !(
    path === "/" ||
    path === "/store" ||
    path === "/pricing" ||
    path === "/login" ||
    path === "/register" ||
    path === "/reset-password" ||
    path === "/404" ||
    path === "/forms" ||
    path.startsWith("/forms/") ||
    path === "/official-forms" ||
    path.startsWith("/official-forms/") ||
    path === "/status" ||
    path.startsWith("/status/") ||
    path === "/edu-tools" ||
    path === "/school-hub" ||
    path === "/legal" ||
    path.startsWith("/legal/") ||
    path === "/contact" ||
    path === "/faq" ||
    path === "/demo" ||
    path === "/school-quote" ||
    path.startsWith("/school-quote/") ||
    path === "/teaching" ||
    (path.startsWith("/teaching/") &&
      path !== "/teaching/toolkit" &&
      !path.startsWith("/teaching/toolkit/") &&
      path !== "/teaching/class-visit" &&
      !path.startsWith("/teaching/class-visit/") &&
      path !== "/teaching/seating" &&
      !path.startsWith("/teaching/seating/") &&
      path !== "/teaching/play" &&
      !path.startsWith("/teaching/play/")) ||
    path === "/p/health-intake" ||
    path.startsWith("/p/health-intake/") ||
    path === "/p/vaccination" ||
    path.startsWith("/p/vaccination/") ||
    path === "/tools" ||
    path === "/tools/pdf-audit" ||
    path.startsWith("/tools/") ||
    path === "/p/portfolio" ||
    path.startsWith("/p/portfolio/") ||
    path === "/kiosk" ||
    path.startsWith("/kiosk/") ||
    path === "/p/staff-vote" ||
    path.startsWith("/p/staff-vote/") ||
    path === "/p/action" ||
    path.startsWith("/p/action/") ||
    path === "/p/evaluator" ||
    path.startsWith("/p/evaluator/") ||
    path === "/p/supervisor" ||
    path.startsWith("/p/supervisor/") ||
    path === "/p/exam-seat" ||
    path.startsWith("/p/exam-seat/") ||
    path === "/p/board" ||
    path.startsWith("/p/board/") ||
    path === "/p/family" ||
    path.startsWith("/p/family/") ||
    path === "/p/student" ||
    path.startsWith("/p/student/") ||
    /^\/(output|share|exam|shared-template)\//.test(path)
  );
}

function StorageNotice() {
  const [, update] = useState(0);
  useEffect(() => {
    const changed = () => update(n => n + 1);
    window.addEventListener("sers-private-storage-change", changed);
    const leaving = (event: BeforeUnloadEvent) => { if (privateLocalStorage.hasPendingWrites) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", leaving);
    return () => { window.removeEventListener("sers-private-storage-change", changed); window.removeEventListener("beforeunload", leaving); };
  }, []);
  if (!privateLocalStorage.hasWriteError) return <span hidden data-private-storage-pending={String(privateLocalStorage.hasPendingWrites)} />;
  return <div role="alert" data-private-storage-error="true" dir="rtl" className="fixed bottom-0 inset-x-0 z-[100] bg-amber-100 p-4 text-amber-950">تعذر حفظ النسخة المحلية. أبق الصفحة مفتوحة لحماية تعديلاتك. <button className="underline font-bold" onClick={() => void privateLocalStorage.retry().catch(() => {})}>إعادة الحفظ</button></div>;
}

function AuthenticatedWorkspace({ children, required, currentPath }: { children: ReactNode; required: boolean; currentPath: string }) {
  const { user, loading, error, refresh } = useAuth();
  const queryClient = useQueryClient();
  const previousUser = useRef<number | null | undefined>(undefined);
  const [cacheEpoch, setCacheEpoch] = useState(0);
  const [ready, setReady] = useState<number | null>(null);
  const [storageError, setStorageError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setReady(null); setStorageError("");
    // Clear the previous actor synchronously; never let Zustand's readable
    // state survive while the next actor's scope is being opened.
    resetUserStoreForAuthTransition();
    privateLocalStorage.lock();
    void (async () => {
      // Do not cancel public queries during the first anonymous/auth lookup.
      // Only a previously established account can leave private query data.
      if (typeof previousUser.current === "number" && previousUser.current !== user?.id) {
        await clearPrivateQueryCache(queryClient);
        if (cancelled) return;
        setCacheEpoch(epoch => epoch + 1);
      }
      if (cancelled) return;
      previousUser.current = user?.id ?? null;
      if (!user) return;
      // Fetch outside QueryCache: the raw key must not become cached app state.
      const response = await fetch("/api/trpc/auth.browserStorageKey", { credentials: "include", cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("تعذر فتح مساحة العمل؛ تحقق من الاتصال وسجّل الدخول مجددًا عند الحاجة.");
      const body = await response.json();
      if (cancelled) return;
      await privateLocalStorage.unlock(body.result?.data?.json);
      if (cancelled) return;
      await useUserStore.persist.rehydrate();
      if (!cancelled) setReady(user.id);
    })().catch(error => { if (!cancelled) setStorageError(error instanceof Error ? error.message : "تعذر فتح مساحة العمل"); });
    return () => { cancelled = true; controller.abort(); resetUserStoreForAuthTransition(); privateLocalStorage.lock(); };
  }, [user?.id, attempt, queryClient]);
  if (typeof previousUser.current === "number" && previousUser.current !== user?.id) return <div dir="rtl" className="p-10 text-center">جارٍ تبديل الحساب...</div>;
  if (!required) return <div key={cacheEpoch}>{children}</div>;
  if (loading) return <div dir="rtl" className="p-10 text-center">جارٍ التحقق من الجلسة...</div>;
  if (error) return <div dir="rtl" className="p-10 text-center" role="alert">تعذر التحقق من الجلسة. <button onClick={() => void refresh()} className="underline">إعادة المحاولة</button></div>;
  if (!user) {
    const authLinks = buildPrivateGateAuthLinks(currentPath);
    return (
      <main dir="rtl" className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm flex flex-col items-center gap-4">
          <span className="inline-flex items-center rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">
            منصة سيرس SERS
          </span>
          <h1 className="text-2xl font-black text-slate-950" style={{ fontFamily: "'Tajawal', sans-serif" }}>
            مساحة عملك الخاصة
          </h1>
          <p className="text-sm leading-7 text-slate-600">
            سجّل الدخول للوصول إلى تقاريرك وشواهدك وأدواتك المحفوظة بأمان، وسنعيدك مباشرة إلى الصفحة التي كنت تعمل عليها.
          </p>
          <div className="mt-2 flex w-full flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:justify-center">
            <a
              href={authLinks.loginHref}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-teal-700 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
            >
              تسجيل الدخول
            </a>
            <a
              href={authLinks.registerHref}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-teal-200 bg-teal-50 px-5 py-3 text-sm font-bold text-teal-800 transition hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
            >
              إنشاء حساب مجاني
            </a>
            <a
              href={authLinks.oauthHref}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-bold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
            >
              الدخول الموحّد (OAuth)
            </a>
            <a
              href="/"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-bold text-slate-700 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2"
            >
              العودة للرئيسية
            </a>
          </div>
        </div>
      </main>
    );
  }
  if (ready !== user.id) return <div dir="rtl" className="p-10 text-center">{storageError ? <><p role="alert">{storageError}</p><button type="button" className="min-h-11 underline px-2" onClick={() => setAttempt(n => n + 1)}>إعادة المحاولة</button> · <a href={getLoginUrl(safeAuthReturnPath(currentPath))} className="min-h-11 inline-flex items-center underline px-2">تسجيل الدخول مجددًا</a></> : "جارٍ فتح بياناتك الخاصة..."}</div>;
  return <div key={user.id}><StorageNotice />{children}</div>;
}

export default function PrivateWorkspace({ children }: { children: ReactNode }) {
  const [path] = useLocation();
  const queryClient = useQueryClient();
  const [suspended, setSuspended] = useState<"saving" | "blocked" | null>(null);
  const resetting = useRef(false);
  const retryRecovery = async () => {
    setSuspended("saving");
    try {
      await privateLocalStorage.retryEncryptedRecovery();
      await clearPrivateQueryCache(queryClient);
      window.location.reload();
    } catch { setSuspended("blocked"); }
  };
  useEffect(() => {
    // Show only the neutral recovery screen after private children unmount.
    if (suspended) document.documentElement.style.visibility = "";
  }, [suspended]);
  useEffect(() => {
    const reset = () => {
      if (resetting.current) return;
      resetting.current = true;
      document.documentElement.style.visibility = "hidden";
      // This immediately invalidates the readable key and records. The old
      // account can only contribute ciphertext to the bounded recovery buffer.
      resetUserStoreForAuthTransition();
      const preservation = privateLocalStorage.suspendForAuthChange();
      setSuspended("saving");
      void Promise.all([preservation, clearPrivateQueryCache(queryClient)])
        .then(() => window.location.reload()).catch(() => setSuspended("blocked"));
    };
    const off = onRemoteAuthChange(reset);
    const restore = (event: PageTransitionEvent) => { if (event.persisted) reset(); };
    // Covers a session invalidation discovered by the auth query before a
    // cross-tab broadcast arrives; lock() already sealed pending autosaves.
    const recovery = () => { if (privateLocalStorage.hasEncryptedRecovery) reset(); };
    const leaving = (event: BeforeUnloadEvent) => { if (privateLocalStorage.hasEncryptedRecovery) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("pageshow", restore);
    window.addEventListener("sers-private-storage-change", recovery);
    window.addEventListener("beforeunload", leaving);
    recovery();
    return () => { off(); window.removeEventListener("pageshow", restore); window.removeEventListener("sers-private-storage-change", recovery); window.removeEventListener("beforeunload", leaving); };
  }, [queryClient]);
  if (suspended) return <main dir="rtl" data-private-recovery={suspended} className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-50 p-8 text-center">
    <h1 className="text-2xl font-bold">أُغلقت مساحة العمل بعد تغيّر الجلسة</h1>
    {suspended === "saving" ? <p role="status">جارٍ حفظ التعديلات المشفّرة قبل متابعة الدخول...</p> : <>
      <p role="alert" className="max-w-xl">لم يكتمل حفظ التعديلات على الجهاز. النسخة المشفّرة المتبقية مؤقتة في هذا التبويب؛ قد تُفقد إذا أغلقته أو أعدت تحميله قبل نجاح الحفظ.</p>
      {privateLocalStorage.recoveryIncomplete && <p role="alert" className="max-w-xl text-red-800">تعذر الاحتفاظ ببعض التعديلات غير المحفوظة قبل قفل الجلسة. قد تُفقد هذه التعديلات؛ تبقى النسخة المحفوظة سابقًا إن وُجدت.</p>}
      <button className="rounded-xl bg-teal-700 px-6 py-3 font-bold text-white" onClick={() => void retryRecovery()}>إعادة حفظ النسخة المشفّرة</button>
      {privateLocalStorage.canAcknowledgeRecoveryLoss && <button className="underline text-red-800" onClick={() => { privateLocalStorage.acknowledgeRecoveryLoss(); window.location.reload(); }}>أفهم فقد التعديلات غير المحفوظة، متابعة الدخول</button>}
    </>}
  </main>;
  const currentPathWithQuery =
    typeof window !== "undefined" && window.location.search
      ? `${path}${window.location.search}`
      : path;
  return <AuthenticatedWorkspace required={isPrivateWorkspacePath(path)} currentPath={currentPathWithQuery}>{children}</AuthenticatedWorkspace>;
}

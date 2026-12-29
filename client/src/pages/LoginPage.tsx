/**
 * LoginPage — صفحة تسجيل الدخول
 * - tRPC backend integration (auth.login / auth.forgotPassword)
 * - Safe returnTo restoration (A36) across email, OAuth, and register links
 * - WCAG 2.2 AA labels, 44px touch targets, reduced-motion compliant
 */
import React, { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { toast } from 'sonner';
import { useAuth } from '@/_core/hooks/useAuth';
import { trpc } from '@/lib/trpc';
import { getLoginUrl } from '@/const';
import { safeAuthReturnPath } from '@shared/auth-return-path';
import {
  GraduationCap, Mail, Lock, Eye, EyeOff, Loader2, LogIn,
  ArrowRight, Sparkles, ShieldCheck, KeyRound, Fingerprint,
  CheckCircle2, LayoutDashboard, Home, UserCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

type AuthView = 'login' | 'forgot' | 'reset-sent' | 'admin-choice';

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLength));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isValidBase64Url(value: string): boolean {
  return value.length > 0 && value.length % 4 !== 1 && /^[A-Za-z0-9_-]+$/.test(value);
}

export function readSafeReturnToFromSearch(search: string): string {
  try {
    const params = new URLSearchParams(search);
    return safeAuthReturnPath(params.get('returnTo'));
  } catch {
    return '/';
  }
}

export default function LoginPage() {
  const [, navigate] = useLocation();
  const { isAuthenticated, loading: authLoading, refresh } = useAuth();
  const [view, setView] = useState<AuthView>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [adminUserName, setAdminUserName] = useState('');

  const returnTo = readSafeReturnToFromSearch(
    typeof window !== 'undefined' ? window.location.search : '',
  );
  const registerHref =
    returnTo === '/' ? '/register' : `/register?returnTo=${encodeURIComponent(returnTo)}`;

  // tRPC mutations
  const loginMutation = trpc.auth.login.useMutation();
  // v8.0-S5 dead-button sweep: social buttons render only when OAuth is really configured.
  const providersQuery = trpc.auth.providers.useQuery(undefined, { retry: false, staleTime: 5 * 60_000 });
  const oauthAvailable = providersQuery.data?.oauth === true;
  const forgotMutation = trpc.auth.forgotPassword.useMutation();
  const beginPasskeyAuth = trpc.nationalScale.passkeys.beginAuthentication.useMutation();
  const finishPasskeyAuth = trpc.nationalScale.passkeys.finishAuthentication.useMutation();

  // Redirect if already authenticated (preserving validated returnTo — A36)
  useEffect(() => {
    if (!authLoading && isAuthenticated && view !== 'admin-choice') {
      navigate(returnTo);
    }
  }, [authLoading, isAuthenticated, navigate, returnTo, view]);

  if (authLoading) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-teal-50 via-white to-cyan-50 dark:from-gray-950 dark:via-gray-900 dark:to-gray-950">
        <div className="text-center">
          <div className="w-10 h-10 border-4 border-teal-200 dark:border-teal-800 border-t-teal-600 rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-gray-500 dark:text-gray-400 animate-pulse" style={{ fontFamily: "'Tajawal', sans-serif" }}>جاري التحقق...</p>
        </div>
      </main>
    );
  }
  if (isAuthenticated && view !== 'admin-choice') return null;

  // ─── Social Login Handler ─────────────────────────────
  const handleSocialLogin = () => {
    window.location.href = getLoginUrl(returnTo);
  };

  // ─── Email Login Handler (REAL tRPC call) ─────────────
  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) { toast.error('يرجى إدخال البريد الإلكتروني'); return; }
    if (!password.trim()) { toast.error('يرجى إدخال كلمة المرور'); return; }
    if (password.length < 6) { toast.error('كلمة المرور يجب أن تكون 6 أحرف على الأقل'); return; }

    setLoading(true);
    try {
      const result = await loginMutation.mutateAsync({ email: email.trim(), password, rememberMe });

      if (!result.success) {
        toast.error(result.error || 'فشل تسجيل الدخول');
        setLoading(false);
        return;
      }

      // Login successful — check role
      toast.success('تم تسجيل الدخول بنجاح');

      if (result.user?.role === 'admin' && returnTo === '/') {
        // Admin user with no specific task returnTo — show choice modal
        setAdminUserName(result.user.name || 'المدير');
        setView('admin-choice');
        setLoading(false);
      } else {
        // Regular user (or admin returning to a specific task) — restore validated returnTo (A36)
        await refresh();
        navigate(returnTo);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Failed query') || msg.includes('ECONNREFUSED')) {
        toast.error('خطأ في قاعدة البيانات', { description: 'تأكد من تشغيل قاعدة البيانات وإعادة تشغيل الخادم' });
      } else {
        toast.error('فشل تسجيل الدخول', { description: msg || 'حاول مرة أخرى' });
      }
      setLoading(false);
    }
  };

  // ─── Passkey (WebAuthn) Sign-In Handler ───────────────
  const handlePasskeyLogin = async () => {
    if (passkeyLoading || loading) return;
    if (typeof window === 'undefined') {
      toast.error('المتصفح الحالي لا يدعم الدخول بمفاتيح المرور (WebAuthn).');
      return;
    }
    if (!window.isSecureContext) {
      toast.error('يتطلب الدخول بمفتاح المرور اتصالاً آمناً (HTTPS أو localhost).');
      return;
    }
    if (typeof window.PublicKeyCredential === 'undefined' || !navigator.credentials?.get) {
      toast.error('المتصفح الحالي لا يدعم الدخول بمفاتيح المرور (WebAuthn).');
      return;
    }

    setPasskeyLoading(true);
    try {
      const trimmedEmail = email.trim();
      const challengeDto = await beginPasskeyAuth.mutateAsync(
        trimmedEmail ? { email: trimmedEmail } : undefined,
      );

      const publicKeyOptions: PublicKeyCredentialRequestOptions = {
        challenge: base64UrlToBytes(challengeDto.challenge),
        rpId: challengeDto.rpId,
        timeout: challengeDto.timeoutMs,
        userVerification: 'preferred',
        allowCredentials: challengeDto.allowCredentialIds
          .filter(isValidBase64Url)
          .map((id) => ({
            type: 'public-key',
            id: base64UrlToBytes(id),
          })),
      };

      let credential: Credential | null = null;
      try {
        credential = await navigator.credentials.get({ publicKey: publicKeyOptions });
      } catch (webauthnErr: unknown) {
        if (webauthnErr instanceof DOMException) {
          if (webauthnErr.name === 'NotAllowedError') {
            toast.error('تم إلغاء التحقق أو لا يوجد مفتاح مرور مسجّل على هذا الجهاز لهذا الحساب.');
            return;
          }
          if (webauthnErr.name === 'AbortError') {
            toast.error('تم إيقاف عملية تسجيل الدخول بمفتاح المرور.');
            return;
          }
          if (webauthnErr.name === 'SecurityError') {
            toast.error('يتطلب الدخول بمفتاح المرور اتصالاً آمناً (HTTPS أو localhost).');
            return;
          }
        }
        toast.error('تعذّر التحقق من مفتاح المرور عبر الجهاز.');
        return;
      }

      if (
        !(credential instanceof PublicKeyCredential) ||
        !(credential.response instanceof AuthenticatorAssertionResponse)
      ) {
        toast.error('لم يُرجع المتصفح توقيع مفتاح مرور صالحاً.');
        return;
      }

      const assertion = credential.response;
      const result = await finishPasskeyAuth.mutateAsync({
        challenge: challengeDto.challenge,
        credentialId: bytesToBase64Url(new Uint8Array(credential.rawId)),
        clientDataJsonBase64Url: bytesToBase64Url(new Uint8Array(assertion.clientDataJSON)),
        authenticatorDataBase64Url: bytesToBase64Url(new Uint8Array(assertion.authenticatorData)),
        signatureBase64Url: bytesToBase64Url(new Uint8Array(assertion.signature)),
      });

      toast.success('تم تسجيل الدخول بمفتاح المرور بنجاح');
      if (result.user.role === 'admin' && returnTo === '/') {
        setAdminUserName(result.user.name || 'المدير');
        setView('admin-choice');
      } else {
        await refresh();
        navigate(returnTo);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      toast.error('تعذّر تسجيل الدخول بمفتاح المرور', {
        description: msg || 'تأكد من تسجيل مفتاح مرور في صفحة أمان الحساب أولاً.',
      });
    } finally {
      setPasskeyLoading(false);
    }
  };

  // ─── Forgot Password Handler (REAL tRPC call) ─────────
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) { toast.error('يرجى إدخال البريد الإلكتروني'); return; }
    setLoading(true);
    try {
      const result = await forgotMutation.mutateAsync({ email: email.trim() });
      toast.success(result.message);
      setView('reset-sent');
    } catch {
      toast.error('فشل إرسال رابط إعادة التعيين');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex" dir="rtl">
      {/* ═══ Left Branding Panel ═══ */}
      <div className="hidden lg:flex lg:w-[45%] bg-gradient-to-br from-teal-600 via-teal-700 to-cyan-800 dark:from-teal-900 dark:via-gray-900 dark:to-gray-950 relative overflow-hidden flex-col items-center justify-center p-12">
        <div className="absolute top-10 left-10 w-64 h-64 rounded-full bg-teal-400/30 blur-3xl" style={{ animation: 'float 8s ease-in-out infinite' }} />
        <div className="absolute bottom-20 right-20 w-48 h-48 rounded-full bg-cyan-300/20 blur-3xl" style={{ animation: 'float 6s ease-in-out infinite reverse' }} />
        <div className="absolute top-1/2 left-1/3 w-32 h-32 rounded-full bg-white/10 blur-2xl" style={{ animation: 'pulse 4s ease-in-out infinite' }} />

        <div className="absolute inset-0 opacity-[0.04]">
          <svg className="w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
            <defs><pattern id="authGrid" x="0" y="0" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.5" fill="#fff" /></pattern></defs>
            <rect width="100" height="100" fill="url(#authGrid)" />
          </svg>
        </div>

        <div className="relative z-10 text-center text-white max-w-md">
          <div className="w-20 h-20 bg-white/15 backdrop-blur-xl rounded-3xl flex items-center justify-center mx-auto mb-6 shadow-2xl" style={{ animation: 'bounceIn 0.6s ease-out' }}>
            <GraduationCap className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-3xl font-black mb-3" style={{ fontFamily: "'Tajawal', sans-serif", animation: 'fadeInUp 0.6s ease-out 0.1s both' }}>
            نظام السجلات التعليمية الذكي
          </h1>
          <p className="text-lg text-teal-100 mb-8" style={{ animation: 'fadeInUp 0.6s ease-out 0.2s both' }}>SERS — Smart Educational Records System</p>

          <div className="space-y-3 text-right" style={{ animation: 'fadeInUp 0.6s ease-out 0.3s both' }}>
            {[
              { icon: Sparkles, text: 'توثيق شواهد الأداء الوظيفي', desc: 'ربط مباشر بمعايير الدور الوظيفي' },
              { icon: ShieldCheck, text: 'تصدير PDF وWord رسمي A4', desc: 'تنسيق عربي RTL مع رمز تحقق' },
              { icon: GraduationCap, text: 'أدوار المدرسة السعودية الموثّقة', desc: 'معلم، مدير، وكيل، موجه، وتخصصات المدرسة' },
              { icon: KeyRound, text: 'حماية الجلسة وخصوصية البيانات', desc: 'عزل مساحة العمل والنسخ المعتمدة' },
            ].map(({ icon: Icon, text, desc }, i) => (
              <div key={i} className="flex items-center gap-3 bg-white/[0.08] hover:bg-white/[0.12] backdrop-blur rounded-xl px-4 py-3 transition-all" style={{ animation: `fadeInRight 0.4s ease-out ${0.4 + i * 0.1}s both` }}>
                <div className="w-9 h-9 bg-white/10 rounded-lg flex items-center justify-center shrink-0"><Icon className="w-5 h-5 text-teal-200" /></div>
                <div className="min-w-0">
                  <span className="text-sm font-medium text-white block">{text}</span>
                  <span className="text-[11px] text-teal-100/80">{desc}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-8 flex items-center justify-center gap-2 text-xs text-teal-100/90" style={{ animation: 'fadeInUp 0.6s ease-out 0.8s both' }}>
            <ShieldCheck className="w-4 h-4 text-teal-200 shrink-0" />
            <span>مساحة عمل تعليمية خاصة تضع خصوصية الطلاب والمدرسة أولًا</span>
          </div>
        </div>
      </div>

      {/* ═══ Right Form Panel ═══ */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 bg-gradient-to-br from-gray-50 to-white dark:from-gray-950 dark:to-gray-900 overflow-y-auto">
        <div className="w-full max-w-[420px] my-4" style={{ animation: 'fadeInUp 0.5s ease-out' }}>
          {/* Mobile Logo */}
          <div className="lg:hidden text-center mb-6">
            <div className="w-14 h-14 bg-gradient-to-br from-teal-500 to-cyan-600 rounded-2xl flex items-center justify-center mx-auto mb-2 shadow-xl shadow-teal-500/25">
              <GraduationCap className="w-7 h-7 text-white" />
            </div>
            <h1 className="text-lg font-black text-gray-800 dark:text-white" style={{ fontFamily: "'Tajawal', sans-serif" }}>SERS</h1>
          </div>

          {/* ═══ LOGIN VIEW ═══ */}
          {view === 'login' && (
            <div className="bg-white dark:bg-gray-800/50 rounded-3xl shadow-2xl shadow-gray-200/50 dark:shadow-black/20 border border-gray-100 dark:border-gray-700/50 p-6 sm:p-8 backdrop-blur-sm" style={{ animation: 'fadeInUp 0.4s ease-out' }}>
              <div className="text-center mb-6">
                <h2 className="text-xl font-black text-gray-900 dark:text-white" style={{ fontFamily: "'Tajawal', sans-serif" }}>مرحباً بك 👋</h2>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">سجّل دخولك للوصول إلى جميع الخدمات</p>
              </div>

              {/* Email Login Form */}
              <form onSubmit={handleEmailLogin} className="space-y-4 mb-5">
                <div className="group">
                  <label htmlFor="login-email" className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5" style={{ fontFamily: "'Tajawal', sans-serif" }}>البريد الإلكتروني</label>
                  <div className="relative">
                    <Mail className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-teal-500 transition-colors" />
                    <input id="login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="example@email.com" className="min-h-11 w-full pr-10 pl-4 py-3 border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700/50 rounded-xl text-sm text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500 transition-all" dir="ltr" autoComplete="email webauthn" />
                  </div>
                </div>

                <div className="group">
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="login-password" className="text-xs font-medium text-gray-600 dark:text-gray-400" style={{ fontFamily: "'Tajawal', sans-serif" }}>كلمة المرور</label>
                    <button type="button" onClick={() => setView('forgot')} className="inline-flex min-h-11 items-center px-1 text-xs text-teal-700 dark:text-teal-400 hover:text-teal-800 font-medium transition-colors">نسيت كلمة المرور؟</button>
                  </div>
                  <div className="relative">
                    <Lock className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-teal-500 transition-colors" />
                    <input id="login-password" type={showPassword ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className="min-h-11 w-full pr-10 pl-12 py-3 border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700/50 rounded-xl text-sm text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500 transition-all" dir="ltr" autoComplete="current-password" />
                    <button
                      type="button"
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute left-1 top-1/2 -translate-y-1/2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input type="checkbox" id="remember" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-teal-600 focus:ring-teal-500/30 cursor-pointer" />
                  <label htmlFor="remember" className="text-xs text-gray-600 dark:text-gray-400 cursor-pointer">تذكرني لمدة 30 يوم</label>
                </div>

                <Button type="submit" disabled={loading || passkeyLoading} className="min-h-11 w-full py-3 bg-gradient-to-l from-teal-600 to-teal-700 hover:from-teal-700 hover:to-teal-800 text-white rounded-xl gap-2 text-sm font-bold shadow-lg shadow-teal-600/25 transition-all active:scale-[0.98]">
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                  تسجيل الدخول
                </Button>
              </form>

              {/* Passkey (WebAuthn FIDO2) Secondary Diriyah Button */}
              <div className="mb-4">
                <button
                  type="button"
                  data-testid="login-passkey-btn"
                  disabled={loading || passkeyLoading}
                  onClick={() => void handlePasskeyLogin()}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#C8A24B]/70 bg-gradient-to-l from-[#FFFDF7] to-[#F4FBF7] px-4 py-2.5 text-xs font-extrabold text-[#063330] shadow-2xs transition hover:border-[#0D5C46] hover:bg-emerald-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] disabled:opacity-60 dark:border-amber-600/50 dark:from-slate-800 dark:to-emerald-950/50 dark:text-[#F3DFA2] dark:hover:bg-emerald-950/80"
                >
                  {passkeyLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <Fingerprint className="h-4 w-4 shrink-0 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                  )}
                  <span>تسجيل الدخول بمفتاح المرور (Passkey)</span>
                </button>
              </div>

              {oauthAvailable ? (<>
              {/* Divider */}
              <div className="flex items-center gap-3 mb-4">
                <div className="flex-1 h-px bg-gray-200 dark:bg-gray-700" />
                <span className="text-[11px] text-gray-500 dark:text-gray-400 font-medium px-2">أو تسجيل الدخول عبر</span>
                <div className="flex-1 h-px bg-gray-200 dark:bg-gray-700" />
              </div>

              {/* Social Login Buttons — at bottom */}
              <div className="grid grid-cols-3 gap-2 mb-4">
                {[
                  { name: 'Google', icon: (
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="w-5 h-5"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18A10.96 10.96 0 001 12c0 1.77.42 3.44 1.18 4.93l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
                  ), bg: 'bg-white dark:bg-gray-700 hover:bg-gray-50 dark:hover:bg-gray-600 border border-gray-200 dark:border-gray-600' },
                  { name: 'GitHub', icon: (
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="w-5 h-5 fill-current text-white"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>
                  ), bg: 'bg-gray-900 dark:bg-gray-800 hover:bg-gray-800 dark:hover:bg-gray-700 text-white' },
                  { name: 'Microsoft', icon: (
                    <svg viewBox="0 0 24 24" aria-hidden="true" className="w-5 h-5"><rect x="1" y="1" width="10" height="10" fill="#F25022"/><rect x="13" y="1" width="10" height="10" fill="#7FBA00"/><rect x="1" y="13" width="10" height="10" fill="#00A4EF"/><rect x="13" y="13" width="10" height="10" fill="#FFB900"/></svg>
                  ), bg: 'bg-white dark:bg-gray-700 hover:bg-gray-50 dark:hover:bg-gray-600 border border-gray-200 dark:border-gray-600' },
                ].map(({ name, icon, bg }) => (
                  <button key={name} type="button" onClick={handleSocialLogin} disabled={loading}
                    aria-label={`تسجيل الدخول عبر ${name}`}
                    className={`min-h-11 flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-medium transition-all active:scale-95 ${bg}`}
                    title={`تسجيل الدخول عبر ${name}`}>
                    {icon}
                    <span className="hidden sm:inline">{name}</span>
                  </button>
                ))}
              </div>
              </>) : null}

              {/* Register & Guest */}
              <p className="text-center text-xs text-gray-600 dark:text-gray-400 mt-4" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                ليس لديك حساب؟{' '}
                <button type="button" onClick={() => navigate(registerHref)} className="inline-flex min-h-11 items-center px-1 text-teal-700 dark:text-teal-400 hover:text-teal-800 font-bold transition-colors">إنشاء حساب مجاني</button>
              </p>
              <p className="text-center text-xs text-gray-600 dark:text-gray-400" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                تريد الاستكشاف أولًا؟{' '}
                <button type="button" onClick={() => navigate('/demo')} className="inline-flex min-h-11 items-center px-1 text-amber-700 dark:text-amber-400 hover:text-amber-800 font-bold transition-colors">جرّب النسخة التجريبية بلا تسجيل</button>
              </p>
              <button type="button" onClick={() => navigate('/')} className="min-h-11 flex items-center justify-center gap-1.5 mx-auto mt-1 px-3 text-xs text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 transition-colors">
                <Home className="w-3.5 h-3.5" />
                العودة للصفحة الرئيسية
              </button>
            </div>
          )}

          {/* ═══ ADMIN CHOICE VIEW ═══ */}
          {view === 'admin-choice' && (
            <div className="bg-white dark:bg-gray-800/50 rounded-3xl shadow-2xl shadow-gray-200/50 dark:shadow-black/20 border border-gray-100 dark:border-gray-700/50 p-6 sm:p-8 backdrop-blur-sm text-center" style={{ animation: 'fadeInUp 0.4s ease-out' }}>
              <div className="w-16 h-16 bg-gradient-to-br from-teal-100 to-cyan-100 dark:from-teal-900/50 dark:to-cyan-900/50 rounded-2xl flex items-center justify-center mx-auto mb-4" style={{ animation: 'bounceIn 0.5s ease-out' }}>
                <ShieldCheck className="w-8 h-8 text-teal-600 dark:text-teal-400" />
              </div>
              <h2 className="text-xl font-black text-gray-900 dark:text-white mb-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                مرحباً {adminUserName} 👋
              </h2>
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">لديك صلاحيات <span className="text-teal-600 dark:text-teal-400 font-bold">مدير النظام</span></p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mb-6">اختر الوجهة:</p>

              <div className="space-y-3">
                <button
                  onClick={async () => { await refresh(); navigate('/admin'); }}
                  className="w-full flex items-center gap-3 p-4 bg-gradient-to-l from-teal-50 to-cyan-50 dark:from-teal-900/30 dark:to-cyan-900/30 border-2 border-teal-200 dark:border-teal-700 rounded-2xl hover:border-teal-400 dark:hover:border-teal-500 transition-all group active:scale-[0.98]"
                >
                  <div className="w-12 h-12 bg-teal-600 rounded-xl flex items-center justify-center shrink-0 shadow-lg shadow-teal-600/25 group-hover:scale-105 transition-transform">
                    <LayoutDashboard className="w-6 h-6 text-white" />
                  </div>
                  <div className="text-right">
                    <h3 className="font-bold text-gray-900 dark:text-white text-sm" style={{ fontFamily: "'Tajawal', sans-serif" }}>لوحة تحكم الإدارة</h3>
                    <p className="text-[10px] text-gray-500 dark:text-gray-400">إدارة القوالب والمستخدمين والمحتوى</p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-gray-400 mr-auto group-hover:-translate-x-1 transition-transform" />
                </button>

                <button
                  type="button"
                  onClick={async () => { await refresh(); navigate(returnTo); }}
                  className="w-full flex items-center gap-3 p-4 bg-white dark:bg-gray-800 border-2 border-gray-200 dark:border-gray-700 rounded-2xl hover:border-gray-300 dark:hover:border-gray-600 transition-all group active:scale-[0.98]"
                >
                  <div className="w-12 h-12 bg-gray-100 dark:bg-gray-700 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                    <UserCircle className="w-6 h-6 text-gray-600 dark:text-gray-300" />
                  </div>
                  <div className="text-right">
                    <h3 className="font-bold text-gray-900 dark:text-white text-sm" style={{ fontFamily: "'Tajawal', sans-serif" }}>متابعة كمستخدم</h3>
                    <p className="text-[10px] text-gray-500 dark:text-gray-400">تصفح الخدمات واستخدام الأدوات التعليمية</p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-gray-400 mr-auto group-hover:-translate-x-1 transition-transform" />
                </button>
              </div>
            </div>
          )}

          {/* ═══ FORGOT PASSWORD VIEW ═══ */}
          {view === 'forgot' && (
            <div className="bg-white dark:bg-gray-800/50 rounded-3xl shadow-2xl shadow-gray-200/50 dark:shadow-black/20 border border-gray-100 dark:border-gray-700/50 p-6 sm:p-8 backdrop-blur-sm" style={{ animation: 'fadeInUp 0.4s ease-out' }}>
              <button onClick={() => setView('login')} className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 mb-4 transition-colors">
                <ArrowRight className="w-3 h-3" />رجوع لتسجيل الدخول
              </button>
              <div className="text-center mb-6">
                <div className="w-14 h-14 bg-amber-100 dark:bg-amber-900/30 rounded-2xl flex items-center justify-center mx-auto mb-3">
                  <KeyRound className="w-7 h-7 text-amber-600 dark:text-amber-400" />
                </div>
                <h2 className="text-xl font-black text-gray-900 dark:text-white" style={{ fontFamily: "'Tajawal', sans-serif" }}>نسيت كلمة المرور؟</h2>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">أدخل بريدك وسنرسل لك رابط إعادة التعيين</p>
              </div>
              <form onSubmit={handleForgotPassword} className="space-y-4">
                <div className="group">
                  <label htmlFor="forgot-email" className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1.5">البريد الإلكتروني</label>
                  <div className="relative">
                    <Mail className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 group-focus-within:text-teal-500 transition-colors" />
                    <input id="forgot-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="example@email.com" className="min-h-11 w-full pr-10 pl-4 py-3 border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700/50 rounded-xl text-sm text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500 transition-all" dir="ltr" />
                  </div>
                </div>
                <Button type="submit" disabled={loading} className="min-h-11 w-full py-3 bg-gradient-to-l from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white rounded-xl gap-2 text-sm font-bold shadow-lg shadow-amber-500/25">
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
                  إرسال رابط إعادة التعيين
                </Button>
              </form>
            </div>
          )}

          {/* ═══ RESET SENT VIEW ═══ */}
          {view === 'reset-sent' && (
            <div className="bg-white dark:bg-gray-800/50 rounded-3xl shadow-2xl shadow-gray-200/50 dark:shadow-black/20 border border-gray-100 dark:border-gray-700/50 p-6 sm:p-8 backdrop-blur-sm text-center" style={{ animation: 'fadeInUp 0.4s ease-out' }}>
              <div className="w-16 h-16 bg-green-100 dark:bg-green-900/30 rounded-2xl flex items-center justify-center mx-auto mb-4" style={{ animation: 'bounceIn 0.6s ease-out' }}>
                <CheckCircle2 className="w-8 h-8 text-green-600 dark:text-green-400" />
              </div>
              <h2 className="text-xl font-black text-gray-900 dark:text-white mb-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>تم الإرسال بنجاح</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">تم إرسال رابط إعادة تعيين كلمة المرور إلى:</p>
              <p className="text-sm font-bold text-teal-600 dark:text-teal-400 mb-4" dir="ltr">{email}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-6">الرابط صالح لمدة 30 دقيقة ولا يُستخدم إلا مرة واحدة. تحقق من مجلد البريد المهمل أيضاً.</p>
              <Button type="button" onClick={() => setView('login')} variant="outline" className="min-h-11 gap-2 rounded-xl">
                <ArrowRight className="w-4 h-4" />العودة لتسجيل الدخول
              </Button>
            </div>
          )}

          {/* Security footer */}
          <div className="flex items-center justify-center gap-1.5 mt-4 text-[10px] text-gray-400 dark:text-gray-500">
            <ShieldCheck className="w-3 h-3" /><span>اتصال آمن ومشفّر — بياناتك محمية</span>
          </div>
        </div>
      </main>

      <style>{`
        @keyframes fadeInUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes fadeInRight { from { opacity: 0; transform: translateX(-20px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes bounceIn { 0% { opacity: 0; transform: scale(0.3); } 50% { opacity: 1; transform: scale(1.05); } 70% { transform: scale(0.95); } 100% { transform: scale(1); } }
        @keyframes float { 0%, 100% { transform: translateY(0px); } 50% { transform: translateY(-20px); } }
      `}</style>
    </div>
  );
}

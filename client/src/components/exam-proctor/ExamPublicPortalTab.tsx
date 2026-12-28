/**
 * SERS v8.2-S12 — EXAM-PROCTOR Tab 4: بوابة رقم الجلوس العام (`KS-14`)
 *
 * Displays the school's shareable `/p/exam-seat/:token` link, 1-click Copy & Open actions,
 * live inline UTF-8 QR code preview (`generateQRDataURL`), and toggle/regenerate controls.
 */
import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { generateQRDataURL } from "@/lib/qr-utils";
import {
  buildPublicExamSeatUrl,
  formatExamCount,
  formatExamText,
} from "./exam-proctor-formatters";
import type { ExamSessionView } from "./exam-proctor-ui-types";

export interface ExamPublicPortalTabProps {
  activeSession: ExamSessionView | null;
  seatsCount: number;
  committeesCount: number;
  numeralMode: NumeralMode;
  isUpdatingPortal?: boolean;
  onTogglePortalEnabled?: (enabled: boolean) => void;
  onRegenerateToken?: () => void;
}

export function ExamPublicPortalTab({
  activeSession,
  seatsCount,
  committeesCount,
  numeralMode,
  isUpdatingPortal = false,
  onTogglePortalEnabled,
  onRegenerateToken,
}: ExamPublicPortalTabProps) {
  const [copied, setCopied] = useState(false);

  const token = activeSession?.publicSeatLookupToken ?? "";
  const publicUrl = useMemo(() => (token ? buildPublicExamSeatUrl(token) : ""), [token]);
  const qrDataUrl = useMemo(() => {
    if (!publicUrl) return "";
    try {
      return generateQRDataURL(publicUrl, 5);
    } catch {
      return "";
    }
  }, [publicUrl]);

  const handleCopy = async () => {
    if (!publicUrl || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS context
    }
  };

  return (
    <section
      data-testid="exam-public-portal-tab"
      className="space-y-4"
      aria-label="بوابة الاستعلام العام عن رقم الجلوس ومقر اللجنة (KS-14)"
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Link & Controls */}
        <article className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <QrCode className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2 className="text-base font-black text-slate-950">
                بوابة رقم الجلوس العام للطلاب وأولياء الأمور (KS-14)
              </h2>
            </div>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-black ${
                activeSession?.publicSeatLookupEnabled
                  ? "border-emerald-300 bg-emerald-50 text-[#0D5C46]"
                  : "border-amber-300 bg-amber-50 text-amber-900"
              }`}
            >
              {activeSession?.publicSeatLookupEnabled ? "مفعّلة ومفتوحة للاستعلام" : "متوقفة مؤقتًا"}
            </span>
          </div>

          <p className="text-xs leading-6 text-slate-600">
            يستعلم الطالب أو ولي الأمر برقم الجلوس أو رمز الطالب دون الحاجة لتسجيل الدخول، وتعرض البوابة بطاقة جلوس مبسّطة (رقم الجلوس، اللجنة، القاعة، الدور، وموقع المقعد) مع إخفاء كامل لقوائم المدرسة وحماية معدل الاستعلام.
          </p>

          {activeSession && token ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-emerald-200 bg-[#F8FAF9] p-3">
                <p className="text-[11px] font-bold text-slate-500">رابط البوابة المباشر</p>
                <p
                  dir="ltr"
                  data-testid="public-seat-portal-url"
                  className="mt-1 break-all font-mono text-xs font-bold text-[#0D5C46]"
                >
                  {publicUrl}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="copy-public-seat-url-btn"
                  onClick={() => void handleCopy()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38]"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  {copied ? "تم نسخ الرابط بنجاح" : "نسخ رابط البوابة العامة"}
                </button>

                <a
                  href={`/p/exam-seat/${encodeURIComponent(token)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="open-public-seat-portal-link"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#C8A24B] bg-[#FFFDF7] px-4 text-xs font-black text-[#7A5710] transition hover:bg-amber-50"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  معاينة وفتح بوابة رقم الجلوس
                </a>

                {onTogglePortalEnabled && (
                  <button
                    type="button"
                    disabled={isUpdatingPortal}
                    onClick={() =>
                      onTogglePortalEnabled(!activeSession.publicSeatLookupEnabled)
                    }
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {activeSession.publicSeatLookupEnabled ? "إيقاف البوابة مؤقتًا" : "تفعيل البوابة"}
                  </button>
                )}

                {onRegenerateToken && (
                  <button
                    type="button"
                    disabled={isUpdatingPortal}
                    onClick={onRegenerateToken}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    تدوير رمز الرابط
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#0D5C46]" aria-hidden="true" />
                <span>
                  جاهزية الاستعلام:{" "}
                  <strong>{formatExamCount(seatsCount, "seat", numeralMode)}</strong> موزّع في{" "}
                  <strong>{formatExamCount(committeesCount, "committee", numeralMode)}</strong> للدورة «
                  {formatExamText(activeSession.titleAr, numeralMode)}».
                </span>
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
              أنشئ دورة اختبارات في التبويب الأول لتوليد رابط بوابة رقم الجلوس العام ورمز QR الفوري.
            </p>
          )}
        </article>

        {/* Inline QR Code Preview Card */}
        <article className="flex min-w-0 flex-col items-center justify-center rounded-2xl border border-[#C8A24B]/45 bg-gradient-to-b from-[#FFFDF7] to-white p-5 text-center shadow-xs">
          <p className="text-xs font-black text-[#0D5C46]">رمز QR الجاهز للطباعة عند بوابة المدرسة</p>
          {qrDataUrl ? (
            <div
              data-testid="public-seat-qr-preview"
              className="mt-3 rounded-2xl border-2 border-[#0D5C46]/25 bg-white p-3 shadow-xs"
            >
              <img
                src={qrDataUrl}
                alt="رمز الاستجابة السريعة لبوابة الاستعلام عن رقم الجلوس"
                className="h-44 w-44 object-contain"
              />
            </div>
          ) : (
            <div className="mt-3 flex h-44 w-44 items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500">
              بانتظار دورة اختبارات نشطة
            </div>
          )}
          <p className="mt-3 text-[11px] leading-5 text-slate-600">
            يمسح الطالب أو ولي الأمر الرمز بكاميرا الجوال لمعرفة رقم الجلوس واللجنة والقاعة فورًا بدون تسجيل دخول.
          </p>
        </article>
      </div>
    </section>
  );
}

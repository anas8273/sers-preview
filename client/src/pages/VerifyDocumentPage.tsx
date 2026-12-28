import { useEffect, useId, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Copy,
  FileBadge2,
  Hash,
  Loader2,
  LockKeyhole,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from "lucide-react";
import { useLocation, useRoute } from "wouter";
import { toast } from "sonner";
import { MoeLogo } from "@/components/MoeLogo";
import {
  buildPublicVerifyUrl,
  formatVerifyCode12Display,
  normalizePublicVerifyCode12,
} from "@/lib/qr-utils";
import { trpc } from "@/lib/trpc";

export type VerifyStatusKey = "authentic" | "revoked" | "not_found";

export interface VerifyStatusCardMeta {
  status: VerifyStatusKey;
  badgeAr: string;
  headlineAr: string;
  descriptionAr: string;
  tone: "emerald" | "rose" | "slate";
}

/**
 * Normalizes user-entered or URL-provided 12-character verification codes:
 * converts Arabic-Indic (`٠-٩`) / Persian (`۰-۹`) digits to ASCII `0-9`,
 * strips hyphens/spaces/BiDi marks, and uppercases Latin letters.
 */
export function normalizeVerifyCode12Input(raw: string): string {
  return normalizePublicVerifyCode12(raw);
}

/**
 * Maps public verification lookup status to crisp official Saudi Arabic RTL card metadata.
 */
export function resolveVerifyStatusCardMeta(status: VerifyStatusKey): VerifyStatusCardMeta {
  switch (status) {
    case "authentic":
      return {
        status: "authentic",
        badgeAr: "موثّق وسارٍ",
        headlineAr: "هذه الوثيقة موثّقة وسارية المفعول",
        descriptionAr:
          "تطابق رمز التحقق مع سجل الإصدار الرسمي في نظام سيرس دون تعديل أو إبطال.",
        tone: "emerald",
      };
    case "revoked":
      return {
        status: "revoked",
        badgeAr: "ملغى / مستبدل",
        headlineAr: "تم إبطال هذه الوثيقة أو استبدالها بنسخة أحدث",
        descriptionAr:
          "لم يعد هذا الرمز صالحًا للاعتماد الرسمي؛ يُرجى الرجوع إلى الجهة التعليمية المُصدِرة.",
        tone: "rose",
      };
    case "not_found":
    default:
      return {
        status: "not_found",
        badgeAr: "غير موجود",
        headlineAr: "لم يُعثر على وثيقة مطابقة لهذا الرمز",
        descriptionAr:
          "تأكد من صحة الأحرف والأرقام الاثني عشر المطبوعة أسفل رمز الاستجابة السريعة (QR) على الوثيقة.",
        tone: "slate",
      };
  }
}

/**
 * Translates canonical backend verification document type tokens to official Saudi Arabic labels.
 */
export function formatVerifyDocumentTypeAr(rawType: string | null | undefined): string {
  const normalized = String(rawType ?? "").trim().toLowerCase();
  switch (normalized) {
    case "certificate":
      return "شهادة رسمية";
    case "official_output":
      return "مخرج رسمي موثّق";
    case "report":
      return "تقرير رسمي";
    case "portfolio":
      return "ملف إنجاز مهني";
    case "smart_document":
      return "وثيقة ذكية رسمية";
    default:
      return rawType?.trim() || "وثيقة رسمية موثّقة";
  }
}

export default function VerifyDocumentPage() {
  const [, navigate] = useLocation();
  const [, routeParams] = useRoute<{ code: string }>("/verify/:code");
  const routeCodeRaw = routeParams?.code ?? "";
  const routeNormalized = normalizeVerifyCode12Input(routeCodeRaw);

  const [inputCode, setInputCode] = useState<string>(() =>
    routeNormalized ? formatVerifyCode12Display(routeNormalized) : "",
  );
  const [submittedCode, setSubmittedCode] = useState<string>(() =>
    routeNormalized.length === 12 ? routeNormalized : "",
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  useEffect(() => {
    if (!routeNormalized) return;
    setInputCode(formatVerifyCode12Display(routeNormalized));
    if (routeNormalized.length === 12) {
      setSubmittedCode(routeNormalized);
      setValidationError(null);
    } else {
      setSubmittedCode("");
      setValidationError("يجب أن يتكون رمز التحقق الرسمي من 12 حرفًا ورقمًا بالضبط.");
    }
  }, [routeNormalized]);

  const verifyQuery = trpc.verify.byCode12.useQuery(
    { code: submittedCode },
    {
      enabled: submittedCode.length === 12,
      retry: false,
      refetchOnWindowFocus: false,
    },
  );

  const normalizedPreview = normalizeVerifyCode12Input(inputCode);
  const statusMeta = verifyQuery.data
    ? resolveVerifyStatusCardMeta(verifyQuery.data.status as VerifyStatusKey)
    : null;

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (statusMeta) {
      document.title = `التحقق من الوثيقة — ${statusMeta.badgeAr} | منصة سيرس`;
    } else {
      document.title = "التحقق الرسمي من الوثائق والشهادات | منصة سيرس";
    }
  }, [statusMeta]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const canonical = normalizeVerifyCode12Input(inputCode);
    if (canonical.length !== 12) {
      setValidationError(
        `الرمز المدخل يحتوي على ${canonical.length} من أصل 12 حرفًا ورقمًا — أكمل الرمز ثم أعد التحقق.`,
      );
      setSubmittedCode("");
      return;
    }
    setValidationError(null);
    setInputCode(formatVerifyCode12Display(canonical));
    setSubmittedCode(canonical);
    if (routeNormalized !== canonical) {
      navigate(`/verify/${encodeURIComponent(canonical)}`, { replace: true });
    }
  };

  const handleCopyVerifyLink = async () => {
    if (!submittedCode) return;
    try {
      const url = buildPublicVerifyUrl(
        submittedCode,
        typeof window !== "undefined" ? window.location.origin : undefined,
      );
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      toast.success("تم نسخ رابط التحقق الرسمي");
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      toast.error("تعذر نسخ الرابط تلقائيًا");
    }
  };

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-gradient-to-b from-[#F2F8F6] via-[#F8FAFC] to-white text-slate-900"
      style={{ fontFamily: "'Cairo', 'Tajawal', sans-serif" }}
    >
      <header className="border-b border-teal-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <MoeLogo variant="original" height={42} />
            <div>
              <p className="text-[11px] font-bold text-teal-800">
                منصة سيرس SERS · بوابة التحقق العامة
              </p>
              <p className="text-xs text-slate-600">
                تحقق فوري وآمن دون كشف أي بيانات شخصية
              </p>
            </div>
          </div>
          <a
            href="/"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
            <span>الرئيسية</span>
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <section className="rounded-3xl border border-teal-200/80 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-[11px] font-extrabold text-teal-900">
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                التحقق برمز من 12 خانة
              </span>
              <h1
                className="mt-2.5 text-2xl font-black text-slate-950 sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                التحقق الرسمي من الوثائق والشهادات
              </h1>
            </div>
          </div>

          <search>
            <form onSubmit={handleSubmit} noValidate className="space-y-3" aria-label="نموذج التحقق من رمز الوثيقة">
              <div>
                <label
                  htmlFor={inputId}
                  className="mb-1.5 block text-sm font-extrabold text-slate-800"
                >
                  رمز التحقق الرسمي (12 حرفًا ورقمًا)
                </label>
                <p id={hintId} className="mb-2 text-xs leading-6 text-slate-600">
                  أدخل الرمز المطبوع أسفل مربع الاستجابة السريعة (QR) — مثل{" "}
                  <span dir="ltr" className="font-mono font-bold text-teal-900">
                    SERS-1234-ABCD
                  </span>{" "}
                  — ويُقبَل إدخال الأرقام العربية الهندية (١٢٣) والشرطات تلقائيًا.
                </p>

                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <div className="relative flex-1">
                    <Hash
                      aria-hidden="true"
                      className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      id={inputId}
                      name="code12"
                      type="text"
                      dir="ltr"
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      enterKeyHint="search"
                      maxLength={24}
                      value={inputCode}
                      aria-describedby={validationError ? `${hintId} ${errorId}` : hintId}
                      aria-invalid={validationError ? "true" : undefined}
                      onChange={e => {
                        setInputCode(e.target.value);
                        if (validationError) setValidationError(null);
                      }}
                      placeholder="XXXX-XXXX-XXXX"
                      className="min-h-12 w-full rounded-2xl border-2 border-slate-200 bg-slate-50 py-3 pr-10 pl-4 text-center font-mono text-base font-bold tracking-widest text-slate-950 transition focus:border-teal-600 focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={verifyQuery.isFetching}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-teal-700 px-6 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 disabled:opacity-60"
                  >
                    {verifyQuery.isFetching ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>جارٍ التحقق...</span>
                      </>
                    ) : (
                      <>
                        <Search className="h-4 w-4" aria-hidden="true" />
                        <span>تحقق الآن</span>
                      </>
                    )}
                  </button>
                </div>

                {normalizedPreview.length > 0 && (
                  <p className="mt-2 text-xs text-slate-600">
                    الرمز الموحّد بعد التطبيع:{" "}
                    <span dir="ltr" className="font-mono font-bold text-teal-900">
                      {formatVerifyCode12Display(normalizedPreview)}
                    </span>{" "}
                    ({normalizedPreview.length}/12)
                  </p>
                )}

                {validationError && (
                  <p
                    id={errorId}
                    role="alert"
                    data-testid="verify-validation-error"
                    className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-900"
                  >
                    {validationError}
                  </p>
                )}
              </div>
            </form>
          </search>

          {/* Query Error State */}
          {verifyQuery.isError && (
            <div
              role="alert"
              className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-bold text-rose-900"
            >
              تعذر الاتصال بخدمة التحقق حاليًا. حاول مجددًا خلال لحظات.
            </div>
          )}

          {/* Crisp RTL Status Cards: موثّق وسارٍ | ملغى / مستبدل | غير موجود */}
          {verifyQuery.data && statusMeta && (
            <section
              aria-live="polite"
              data-testid="verify-result-card"
              data-verify-status={statusMeta.status}
              className={`mt-6 rounded-3xl border-2 p-5 sm:p-6 ${
                statusMeta.tone === "emerald"
                  ? "border-emerald-300 bg-emerald-50/70"
                  : statusMeta.tone === "rose"
                    ? "border-rose-300 bg-rose-50/80"
                    : "border-slate-300 bg-slate-50"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
                      statusMeta.tone === "emerald"
                        ? "bg-emerald-700 text-white"
                        : statusMeta.tone === "rose"
                          ? "bg-rose-700 text-white"
                          : "bg-slate-700 text-white"
                    }`}
                  >
                    {statusMeta.status === "authentic" ? (
                      <ShieldCheck className="h-6 w-6" aria-hidden="true" />
                    ) : statusMeta.status === "revoked" ? (
                      <ShieldAlert className="h-6 w-6" aria-hidden="true" />
                    ) : (
                      <ShieldX className="h-6 w-6" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <span
                      data-testid="verify-status-badge"
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-black ${
                        statusMeta.tone === "emerald"
                          ? "bg-emerald-700 text-white"
                          : statusMeta.tone === "rose"
                            ? "bg-rose-700 text-white"
                            : "bg-slate-700 text-white"
                      }`}
                    >
                      {statusMeta.badgeAr}
                    </span>
                    <h2
                      className="mt-2 text-lg font-black text-slate-950"
                      style={{ fontFamily: "'Tajawal', sans-serif" }}
                    >
                      {statusMeta.headlineAr}
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-slate-700">
                      {verifyQuery.data.messageAr || statusMeta.descriptionAr}
                    </p>
                  </div>
                </div>

                {submittedCode && (
                  <button
                    type="button"
                    onClick={() => void handleCopyVerifyLink()}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    {copiedLink ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    ) : (
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{copiedLink ? "تم النسخ" : "نسخ رابط التحقق"}</span>
                  </button>
                )}
              </div>

              {/* Strictly non-PII verification summary metadata */}
              {verifyQuery.data.document && (
                <dl className="mt-5 grid grid-cols-1 gap-3 rounded-2xl border border-white/80 bg-white p-4 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="font-bold text-slate-500">عنوان الوثيقة</dt>
                    <dd className="mt-0.5 font-extrabold text-slate-950">
                      {verifyQuery.data.document.documentTitleAr}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-bold text-slate-500">الجهة التعليمية المُصدِرة</dt>
                    <dd className="mt-0.5 font-extrabold text-slate-950">
                      {verifyQuery.data.document.issuingSchoolName}
                    </dd>
                  </div>
                  <div>
                    <dt className="flex items-center gap-1 font-bold text-slate-500">
                      <FileBadge2 className="h-3.5 w-3.5" aria-hidden="true" />
                      نوع الوثيقة / الإصدار
                    </dt>
                    <dd className="mt-0.5 font-bold text-slate-800">
                      {formatVerifyDocumentTypeAr(verifyQuery.data.document.documentType)} · نسخة{" "}
                      {verifyQuery.data.document.versionNumber}
                    </dd>
                  </div>
                  <div>
                    <dt className="flex items-center gap-1 font-bold text-slate-500">
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      تاريخ الإصدار
                    </dt>
                    <dd className="mt-0.5 font-bold text-slate-800">
                      {verifyQuery.data.document.issuedDate}
                    </dd>
                  </div>
                  {verifyQuery.data.document.certificateNumber && (
                    <div>
                      <dt className="font-bold text-slate-500">الرقم المرجعي للوثيقة</dt>
                      <dd className="mt-0.5 font-mono font-bold text-teal-900" dir="ltr">
                        {verifyQuery.data.document.certificateNumber}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="font-bold text-slate-500">رمز التحقق المعتمد</dt>
                    <dd className="mt-0.5 font-mono font-bold text-teal-900" dir="ltr">
                      {verifyQuery.data.formattedCode12}
                    </dd>
                  </div>
                  {statusMeta.status === "revoked" && verifyQuery.data.document.revokedReasonAr && (
                    <div className="sm:col-span-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                      <dt className="font-bold text-rose-900">سبب الإبطال / الاستبدال</dt>
                      <dd className="mt-0.5 text-rose-950">
                        {verifyQuery.data.document.revokedReasonAr}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
            </section>
          )}

          {/* PDPL Zero-PII Privacy Guarantee Footer */}
          <footer className="mt-6 flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs leading-6 text-slate-600">
            <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
            <p>
              <strong className="text-slate-900">حماية البيانات الشخصية (PDPL):</strong>{" "}
              تكتفي بوابة التحقق العامة بتأكيد سلامة الوثيقة وحالة سريانها وجهة إصدارها دون كشف
              أي أرقام هوية وطنية أو أرقام جوال أو بيانات طلابية خاصة.
            </p>
          </footer>
        </section>
      </main>
    </div>
  );
}

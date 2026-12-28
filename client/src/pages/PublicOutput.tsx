import React, { FormEvent, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Eye,
  FileText,
  Globe,
  KeyRound,
  Loader2,
  LockKeyhole,
  Printer,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useRoute } from "wouter";
import PrintQrCardDialog from "@/components/PrintQrCardDialog";
import { trpc } from "@/lib/trpc";
import { safeImageSrc } from "@/lib/safe-url";
import { REPORT_MINISTRY_LOGO_ALT, REPORT_SCHOOL_LOGO_ALT } from "@shared/report-appearance";
import ministryLogoUrl from "@shared/report-assets/ministry-logo.png";

export interface ParsedPortfolioIntroSection {
  heading: string;
  lines: string[];
}

const INTRO_SECTION_PREFIXES: Array<{ match: RegExp; heading: string }> = [
  { match: /^(?:الاسم|المسمى الوظيفي|المدرسة|الجهة|التخصص|القسم|المؤهل|سنوات الخبرة|البريد|الهاتف)\s*:/, heading: "الهوية والبيانات المهنية" },
  { match: /^الدورات والشهادات/, heading: "الدورات والشهادات" },
  { match: /^الإنجازات/, heading: "الإنجازات والجوائز" },
  { match: /^الأنشطة والمبادرات/, heading: "الأنشطة والمبادرات" },
  { match: /^الأهداف المهنية/, heading: "الأهداف المهنية" },
  { match: /^الانعكاس المهني/, heading: "الانعكاس المهني" },
];

/**
 * Parses portfolio cloud `introduction` text (personal info, certificates,
 * achievements, activities, goals, reflection) into clean structured sections
 * so `/output/:token` displays it cleanly even when `selectedItemIds` filters items (P1-03).
 */
export function parsePortfolioIntroduction(
  introduction?: string | null,
): ParsedPortfolioIntroSection[] {
  if (!introduction || !introduction.trim()) return [];
  const rawLines = introduction
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (rawLines.length === 0) return [];

  const buckets = new Map<string, string[]>();
  let currentHeading = "نبذة عن ملف الإنجاز";

  for (const line of rawLines) {
    const matched = INTRO_SECTION_PREFIXES.find(rule => rule.match.test(line));
    if (matched) {
      currentHeading = matched.heading;
      const isHeaderOnly =
        /^(?:الأهداف المهنية|الانعكاس المهني)\s*:?\s*$/.test(line);
      if (isHeaderOnly) continue;
    }
    const cleanLine = line.replace(/^[-•*]\s*/, "").trim();
    if (!cleanLine) continue;
    const list = buckets.get(currentHeading) ?? [];
    list.push(cleanLine);
    buckets.set(currentHeading, list);
  }

  return Array.from(buckets.entries()).map(([heading, lines]) => ({
    heading,
    lines,
  }));
}

export default function PublicOutput() {
  const [, params] = useRoute<{ token: string }>("/output/:token");
  const token = params?.token?.trim() || "";
  // Reset mutation data and credentials synchronously when the route changes.
  return <PublicOutputSession key={token} token={token} />;
}

function PublicOutputSession({ token }: { token: string }) {
  const attemptedRef = useRef(false);
  const [password, setPassword] = useState("");
  const [requiresPassword, setRequiresPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [printCardOpen, setPrintCardOpen] = useState(false);
  const [shareGrantMode, setShareGrantMode] = useState(false);
  const [verifiedWithPin, setVerifiedWithPin] = useState(false);

  const isSupervisorMode =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("mode") === "supervisor";

  const shareGrantMutation = trpc.shareGrant.resolve.useMutation({
    onSuccess: (_result, variables) => {
      if (variables.password && variables.password.trim().length > 0) {
        setVerifiedWithPin(true);
      }
      setPassword("");
      setRequiresPassword(false);
      setPasswordError(undefined);
      setShareGrantMode(true);
    },
    onError: error => {
      if (error.data?.code === "UNAUTHORIZED") {
        setShareGrantMode(true);
        setRequiresPassword(true);
        setPasswordError(error.message.includes("غير صحيحة") ? error.message : undefined);
      } else {
        setRequiresPassword(false);
        setPasswordError(undefined);
        setPassword("");
      }
    },
  });

  const resolveMutation = trpc.publicOutput.resolve.useMutation({
    onSuccess: (_result, variables) => {
      if (variables.password && variables.password.trim().length > 0) {
        setVerifiedWithPin(true);
      }
      setPassword("");
      setRequiresPassword(false);
      setPasswordError(undefined);
      setShareGrantMode(false);
    },
    onError: error => {
      if (error.data?.code === "NOT_FOUND" && token.length >= 16) {
        void shareGrantMutation.mutateAsync({ token, password: password || undefined }).catch(() => undefined);
        return;
      }
      if (error.data?.code === "UNAUTHORIZED") {
        setRequiresPassword(true);
        setPasswordError(error.message.includes("غير صحيحة") ? error.message : undefined);
      } else {
        setRequiresPassword(false);
        setPasswordError(undefined);
        setPassword("");
      }
    },
  });

  useEffect(() => {
    if (!token || attemptedRef.current) return;
    attemptedRef.current = true;
    void resolveMutation.mutateAsync({ token }).catch(() => undefined);
  }, [resolveMutation, token]);

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(undefined);
    if (shareGrantMode) {
      await shareGrantMutation.mutateAsync({ token, password }).catch(() => undefined);
    } else {
      await resolveMutation.mutateAsync({ token, password }).catch(() => undefined);
    }
  };

  const retry = () => {
    setPassword("");
    setPasswordError(undefined);
    setRequiresPassword(false);
    setShareGrantMode(false);
    setVerifiedWithPin(false);
    shareGrantMutation.reset();
    resolveMutation.reset();
    void resolveMutation.mutateAsync({ token }).catch(() => undefined);
  };

  const data = resolveMutation.data;
  const grantData = shareGrantMutation.data;
  const grantIntroText =
    grantData?.portfolio?.introduction ??
    (grantData as { sanitizedSummary?: string | null } | undefined)?.sanitizedSummary ??
    undefined;
  const grantIntroSections = parsePortfolioIntroduction(grantIntroText);
  const resolvingAny = resolveMutation.isPending || shareGrantMutation.isPending;
  const unavailable =
    !data &&
    !grantData &&
    !resolvingAny &&
    !requiresPassword &&
    (Boolean(shareGrantMutation.error && shareGrantMutation.error.data?.code !== "UNAUTHORIZED") ||
      Boolean(resolveMutation.error && resolveMutation.error.data?.code !== "UNAUTHORIZED" && resolveMutation.error.data?.code !== "NOT_FOUND") ||
      Boolean(resolveMutation.error?.data?.code === "NOT_FOUND" && token.length < 16));
  const institution = data?.report.institution;
  const schoolLogoSrc = institution?.visible && institution.schoolLogo
    ? safeImageSrc(`data:image/png;base64,${institution.schoolLogo}`)
    : null;
  const modeQuery = isSupervisorMode ? "?mode=supervisor" : "";
  const verificationUrl = typeof window !== "undefined"
    ? `${window.location.origin}/output/${token}${modeQuery}`
    : `/output/${token}${modeQuery}`;
  const isPinProtectedVerified = Boolean(data?.visibility === "protected" || verifiedWithPin);

  return (
    <main className="min-h-screen bg-[#F5F8FA] px-4 py-8 sm:px-6 sm:py-12" dir="rtl">
      <div className="mx-auto max-w-4xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-950 text-white shadow-lg">
              <FileText className="h-5 w-5" />
            </span>
            <div>
              <p className="text-xs font-black tracking-wide text-teal-700">SERS</p>
              <h1 className="mt-1 text-lg font-black text-slate-950">عرض مخرج موثق</h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(data || grantData) && (
              <span
                data-testid="public-output-access-badge"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold ${
                  isPinProtectedVerified
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : "border-sky-200 bg-sky-50 text-sky-800"
                }`}
              >
                {isPinProtectedVerified ? (
                  <>
                    <LockKeyhole className="h-3.5 w-3.5" /> عرض محمي برمز PIN · تم التحقق
                  </>
                ) : (
                  <>
                    <Globe className="h-3.5 w-3.5" /> عرض عام
                  </>
                )}
              </span>
            )}
            {isSupervisorMode && (
              <span
                data-testid="public-output-supervisor-badge"
                className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-[11px] font-bold text-indigo-800"
              >
                <Eye className="h-3.5 w-3.5" /> وضع عرض مشرف دعم التميز (للقراءة فقط)
              </span>
            )}
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" /> نسخة ثابتة
            </span>
          </div>
        </header>

        {isSupervisorMode && (data || grantData) && (
          <div
            role="status"
            className="mb-5 flex items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/80 px-4 py-3 text-xs font-bold text-indigo-900"
          >
            <Eye className="h-4 w-4 shrink-0 text-indigo-700" />
            <span>وضع عرض مشرف دعم التميز (للقراءة فقط) — يتيح استعراض المخرج الموثق والتحقق منه دون صلاحية تعديل.</span>
          </div>
        )}

        {(resolvingAny || (!data && !grantData && !unavailable && !requiresPassword)) && (
          <section className="rounded-3xl border border-slate-200 bg-white px-6 py-20 text-center shadow-sm">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-teal-600" />
            <p className="mt-4 text-sm font-bold text-slate-700">جاري التحقق من صلاحية المخرج...</p>
          </section>
        )}

        {grantData && (
          <article className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <p className="text-xs font-bold text-teal-700">
                  {grantData.portfolio.selective ? "مشاركة مقيدة لبنود منتقاة" : "عرض ملف الإنجاز الموثق"}
                </p>
                <h2 className="mt-1 text-xl font-black text-slate-950">{grantData.portfolio.title}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-xs font-bold text-teal-900">
                  نسخة {grantData.versionNumber} · {grantData.portfolio.items.length} بند مصرح بعرضه
                </span>
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-bold ${
                    verifiedWithPin
                      ? "border-amber-200 bg-amber-50 text-amber-900"
                      : "border-sky-200 bg-sky-50 text-sky-800"
                  }`}
                >
                  {verifiedWithPin ? "عرض محمي برمز PIN · تم التحقق" : "عرض عام"}
                </span>
              </div>
            </div>

            {grantIntroSections.length > 0 && (
              <section
                aria-label="ملف التعريف والبيانات المهنية"
                data-testid="public-output-portfolio-introduction"
                className="rounded-2xl border border-teal-100 bg-teal-50/40 p-4 sm:p-5 space-y-3"
              >
                <h3 className="text-sm font-black text-teal-950">البيانات المهنية والملخص الموثق</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  {grantIntroSections.map((section, idx) => (
                    <div
                      key={`${section.heading}-${idx}`}
                      className={`rounded-xl border border-teal-100/80 bg-white p-3.5 ${
                        grantIntroSections.length === 1 || section.lines.length > 3 ? "sm:col-span-2" : ""
                      }`}
                    >
                      <p className="text-xs font-black text-teal-800">{section.heading}</p>
                      <ul className="mt-2 space-y-1 text-xs leading-6 text-slate-700">
                        {section.lines.map((line, lineIdx) => (
                          <li key={lineIdx} className="whitespace-pre-wrap">{line}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <ul className="space-y-3">
              {grantData.portfolio.items.map(item => (
                <li key={item.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                  <p className="text-sm font-bold text-slate-900">{item.title}</p>
                  <p className="mt-1 text-xs text-slate-600">
                    {item.sectionTitle} · {item.kind === "work" ? "تقرير مرجعي" : "شاهد مرجعي"}
                  </p>
                  {item.note && (
                    <p
                      data-testid="public-output-item-note"
                      className="mt-2.5 rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-xs leading-6 text-slate-700 whitespace-pre-wrap"
                    >
                      {item.note}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </article>
        )}

        {requiresPassword && !data && !grantData && (
          <section className="mx-auto max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
              <LockKeyhole className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-center text-xl font-black text-slate-950">هذا المخرج محمي برمز PIN / كلمة مرور</h2>
            <p className="mt-2 text-center text-sm leading-7 text-slate-600">أدخل كلمة المرور أو رمز PIN الذي زودك بها صاحب المخرج. لا تُحفظ كلمة المرور داخل الصفحة.</p>
            <form onSubmit={submitPassword} className="mt-6">
              <label className="block text-xs font-bold text-slate-700" htmlFor="output-password">كلمة المرور</label>
              <div className="relative mt-2">
                <KeyRound className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="output-password"
                  type="password"
                  value={password}
                  onChange={event => {
                    setPassword(event.target.value);
                    if (passwordError) setPasswordError(undefined);
                  }}
                  minLength={1}
                  maxLength={128}
                  autoComplete="current-password"
                  aria-invalid={passwordError ? "true" : "false"}
                  aria-describedby={passwordError ? "output-password-error" : undefined}
                  autoFocus
                  className={`w-full rounded-xl border py-3 pl-3 pr-10 text-sm outline-none transition focus:ring-4 ${
                    passwordError
                      ? "border-red-400 bg-red-50/40 focus:border-red-500 focus:ring-red-100"
                      : "border-slate-200 focus:border-teal-400 focus:ring-teal-100"
                  }`}
                  placeholder="أدخل كلمة المرور"
                />
              </div>
              {passwordError && (
                <p id="output-password-error" role="alert" className="mt-2 text-xs font-bold text-red-600">
                  {passwordError}
                </p>
              )}
              <button
                type="submit"
                disabled={!password || resolvingAny}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-3 text-sm font-black text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {resolvingAny ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
                عرض المخرج
              </button>
            </form>
          </section>
        )}

        {unavailable && (
          <section className="mx-auto max-w-lg rounded-3xl border border-red-200 bg-white p-7 text-center shadow-xl sm:p-9">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-700">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h2 className="mt-5 text-xl font-black text-slate-950">المخرج غير متاح</h2>
            <p className="mt-2 text-sm leading-7 text-slate-600">قد يكون الرابط منتهيًا أو ملغى أو غير صحيح. لا يعرض النظام تفاصيل إضافية لحماية البيانات.</p>
            <button onClick={retry} className="mt-5 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">
              <RefreshCw className="h-4 w-4" /> إعادة المحاولة
            </button>
          </section>
        )}

        {data && (
          <article className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl">
            <div className="h-3 bg-slate-950" />
            <div className="p-6 sm:p-10">
              {institution?.visible && (
                <section aria-label="الهوية المؤسسية" className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-3">
                  <div className="flex items-center gap-3">
                    {institution.ministryLogo && (
                      <img src={ministryLogoUrl} alt={REPORT_MINISTRY_LOGO_ALT} className="h-11 w-auto object-contain" />
                    )}
                    {institution.schoolName && (
                      <div>
                        <p className="text-[11px] font-bold text-slate-500">الجهة / المدرسة</p>
                        <p className="text-sm font-black text-slate-900">{institution.schoolName}</p>
                      </div>
                    )}
                  </div>
                  {schoolLogoSrc && (
                    <img src={schoolLogoSrc} alt={REPORT_SCHOOL_LOGO_ALT} className="h-12 w-12 rounded-xl border border-slate-200 bg-white object-contain p-1" />
                  )}
                </section>
              )}

              <div className="flex flex-col gap-5 border-b border-slate-200 pb-7 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-xs font-black text-teal-700">{data.report.templateLabel}</p>
                  <h2 className="mt-2 text-2xl font-black leading-relaxed text-slate-950 sm:text-3xl">{data.report.title}</h2>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="rounded-full bg-slate-100 px-3 py-1.5 font-bold">نسخة {data.versionNumber}</span>
                    <span
                      className={`rounded-full px-3 py-1.5 font-bold ${
                        data.visibility === "protected"
                          ? "bg-amber-50 text-amber-900 border border-amber-200"
                          : "bg-sky-50 text-sky-800 border border-sky-200"
                      }`}
                    >
                      {data.visibility === "protected" ? "عرض محمي برمز PIN · تم التحقق" : "عرض عام"}
                    </span>
                    <span className="rounded-full bg-slate-100 px-3 py-1.5 font-bold">{data.type === "qr" ? "QR" : "رابط"}</span>
                    {isSupervisorMode && (
                      <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 font-bold text-indigo-800">
                        وضع مشرف دعم التميز (للقراءة فقط)
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-col items-start gap-2 sm:items-end">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs leading-6 text-emerald-800 max-w-sm">
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="mt-1 h-4 w-4 shrink-0" />
                      <span>
                        المحتوى المعروض مأخوذ من نسخة خادمية ثابتة معتمدة
                        {data.integrity?.versionId ? ` (المعرّف #${data.integrity.versionId}` : ""}
                        {data.integrity?.digestShort ? ` · البصمة ${data.integrity.digestShort})` : data.integrity?.versionId ? ")" : ""}،
                        ولا يصادق رمز QR على أي تعديلات محلية أُجريت على ملف Word بعد التنزيل.
                      </span>
                    </div>
                  </div>
                  {data.integrity?.reissueNoticeAr && (
                    <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-bold leading-6 text-amber-900 max-w-sm">
                      {data.integrity.reissueNoticeAr}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setPrintCardOpen(true)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100"
                  >
                    <Printer className="h-4 w-4" />
                    بطاقة QR للطباعة
                  </button>
                </div>
              </div>

              <div className="mt-8 space-y-8">
                {data.report.fields.map(field => (
                  <section key={field.key}>
                    <h3 className="text-base font-black text-slate-950">{field.label}</h3>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-8 text-slate-700">{field.value}</p>
                  </section>
                ))}

                {data.report.evidence.length > 0 && (
                  <section>
                    <h3 className="text-base font-black text-slate-950">الشواهد المستخدمة</h3>
                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      {data.report.evidence.map((evidence, index) => (
                        <div key={`${evidence.title}-${index}`} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                          <p className="text-sm font-black text-slate-900">{evidence.title}</p>
                          <p className="mt-1 text-[11px] text-slate-500">
                            {evidence.kind} · {evidence.roleLabel || evidence.role}
                            {evidence.observedAt ? ` · تاريخ التنفيذ: ${new Date(evidence.observedAt).toLocaleDateString("ar-SA")}` : ""}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                            {evidence.scanStatusLabel && (
                              <span className="rounded-full bg-cyan-50 px-2 py-0.5 text-cyan-800">{evidence.scanStatusLabel}</span>
                            )}
                            {evidence.verificationStatusLabel && (
                              <span className={`rounded-full px-2 py-0.5 ${evidence.verificationStatus === "verified" ? "bg-emerald-50 text-emerald-800" : evidence.verificationStatus === "rejected_relevance" ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
                                {evidence.verificationStatusLabel}
                                {evidence.verifiedAt ? ` (${new Date(evidence.verifiedAt).toLocaleDateString("ar-SA")})` : ""}
                              </span>
                            )}
                          </div>
                          {evidence.verificationNote && <p className="mt-2 text-[11px] text-slate-600">ملاحظة التحقق: {evidence.verificationNote}</p>}
                          {evidence.caption && <p className="mt-3 text-xs leading-6 text-slate-600">{evidence.caption}</p>}
                        </div>
                      ))}
                    </div>
                    <p className="mt-3 text-[11px] leading-6 text-amber-800">عرض اسم الشاهد ووصفه لا يمنح وصولًا إلى الملف الأصلي أو الرابط الداخلي.</p>
                  </section>
                )}

                {institution?.visible && institution.signers.length > 0 && (
                  <section aria-label="الاعتماد والتوقيعات" className="grid gap-3 border-t border-slate-100 pt-6 sm:grid-cols-2">
                    {institution.signers.map(signer => (
                      <div key={`${signer.label}-${signer.name}`} className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                        <p className="text-[11px] font-bold text-slate-500">{signer.label}</p>
                        <p className="mt-1 text-sm font-black text-slate-900">{signer.name}</p>
                      </div>
                    ))}
                  </section>
                )}
              </div>

              <footer className="mt-10 flex flex-col gap-3 border-t border-slate-200 pt-6 text-[11px] leading-6 text-slate-500 sm:flex-row sm:items-center sm:justify-between">
                <span className="inline-flex items-center gap-2"><CalendarClock className="h-4 w-4" />{data.report.capturedAt ? new Date(data.report.capturedAt).toLocaleString("ar-SA") : "تاريخ النسخة غير محدد"}</span>
                {data.expiresAt && <span>تنتهي صلاحية العرض: {new Date(data.expiresAt).toLocaleString("ar-SA")}</span>}
              </footer>
            </div>
          </article>
        )}

        <p className="mt-6 text-center text-[11px] leading-6 text-slate-500">لا يعرض هذا المسار الملفات الأصلية أو بيانات الملكية أو روابط التخزين الداخلية.</p>
      </div>

      {data && (
        <PrintQrCardDialog
          open={printCardOpen}
          onOpenChange={setPrintCardOpen}
          title={data.report.title}
          outputTypeLabel={data.report.templateLabel}
          verificationUrl={verificationUrl}
          schoolName={institution?.visible ? institution.schoolName || undefined : undefined}
          versionNumber={data.versionNumber}
          visibility={data.visibility === "protected" ? "protected" : "public"}
          verifiedAtLabel={data.report.capturedAt ? new Date(data.report.capturedAt).toLocaleString("ar-SA") : undefined}
        />
      )}
    </main>
  );
}

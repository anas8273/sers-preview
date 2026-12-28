/**
 * SERS v8.1-S10a (`C-03`) — Pure SSR-Safe Legacy PDF AI Audit Studio View (`/tools/pdf-audit`)
 *
 * Public zero-login tool:
 * - Upload legacy PDF (<= 5 MB) OR paste extracted text
 * - Instant Saudi MoE / ETEC 2026 & PDPL compliance score (/100)
 * - Prioritized issues breakdown (outdated administrative titles, missing truth-slots, exposed PII)
 * - 1-click upgrade links directly to SERS's 114 live smart docs (`/forms/:slug`)
 */
import { useId, useState, type FormEvent } from "react";
import { Link } from "wouter";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSearch2,
  FileText,
  History,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  LEGACY_PDF_AUDIT_CHECKS,
  LEGACY_PDF_MAX_BYTES,
} from "@shared/launch-ops-contracts";
import {
  formatLaunchOpsCount,
  formatLaunchOpsNumber,
  formatLaunchOpsText,
  getAuditSeverityBadgeClass,
  getAuditSeverityLabelAr,
  getPdfReadinessTierBadgeClass,
  readFileAsBase64,
} from "./launch-ops-formatters";
import type {
  LegacyPdfAuditHistoryItem,
  LegacyPdfAuditResultView,
} from "./launch-ops-ui-types";

export interface PdfAuditStudioViewProps {
  numeralMode: NumeralMode;
  result: LegacyPdfAuditResultView | null;
  history: readonly LegacyPdfAuditHistoryItem[];
  isAuditing?: boolean;
  errorMessage?: string | null;
  onRunAudit: (input: {
    sourceKind: "pdf_upload" | "pasted_text";
    fileName?: string;
    pdfBase64?: string;
    pastedText?: string;
  }) => void | Promise<void>;
}

const SAMPLE_LEGACY_TEXT_AR =
  "تقرير نشاط مدرسي عام\nتم تنفيذ برنامج توعوي في المدرسة بمشاركة الطلاب.\nللتواصل جوال: 0551234567 — هوية: 1098765432\nالاعتماد: الإدارة المدرسية.";

export function PdfAuditStudioView({
  numeralMode,
  result,
  history,
  isAuditing = false,
  errorMessage = null,
  onRunAudit,
}: PdfAuditStudioViewProps) {
  const idPrefix = useId();
  const [inputMode, setInputMode] = useState<"pdf_upload" | "pasted_text">("pdf_upload");
  const [pastedText, setPastedText] = useState("");
  const [selectedFile, setSelectedFile] = useState<{
    name: string;
    sizeBytes: number;
    base64: string;
  } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleFileChange = async (file: File | undefined) => {
    setLocalError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > LEGACY_PDF_MAX_BYTES) {
      setLocalError("حجم ملف PDF يتجاوز الحد الأقصى المسموح به (5 ميجابايت).");
      setSelectedFile(null);
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      setSelectedFile({ name: file.name, sizeBytes: file.size, base64 });
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : "تعذّر قراءة ملف PDF المحدد.");
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (inputMode === "pdf_upload") {
      if (!selectedFile) {
        setLocalError("يُرجى اختيار ملف PDF قديم أولًا أو التبديل إلى لصق النص.");
        return;
      }
      await onRunAudit({
        sourceKind: "pdf_upload",
        fileName: selectedFile.name,
        pdfBase64: selectedFile.base64,
      });
      return;
    }
    if (pastedText.trim().length < 5) {
      setLocalError("يُرجى لصق نص المستند القديم (5 أحرف على الأقل).");
      return;
    }
    await onRunAudit({
      sourceKind: "pasted_text",
      fileName: "نص-مستند-قديم.txt",
      pastedText: pastedText.trim(),
    });
  };

  return (
    <div className="space-y-6" data-testid="pdf-audit-studio-view">
      {/* Input Card: Upload PDF or Paste Text */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-black text-slate-950">
              افحص وثيقتك المدرسية القديمة الآن (مجانًا بلا تسجيل دخول)
            </h2>
            <p className="mt-0.5 text-xs leading-6 text-slate-600">
              نكشف تلقائيًا {formatLaunchOpsNumber(LEGACY_PDF_AUDIT_CHECKS.length, numeralMode)} معايير توافق لوزارة التعليم و ETEC 2026 وخصوصية البيانات الشخصية (PDPL) مع ترقية فورية إلى{" "}
              {formatLaunchOpsCount(114, "document", numeralMode)} ذكية حية.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="طريقة إدخال المستند للفحص"
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "pdf_upload"}
              data-testid="pdf-audit-mode-upload"
              onClick={() => setInputMode("pdf_upload")}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition ${
                inputMode === "pdf_upload"
                  ? "bg-[#0D5C46] text-white"
                  : "text-slate-700 hover:bg-white"
              }`}
            >
              <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
              رفع ملف PDF
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inputMode === "pasted_text"}
              data-testid="pdf-audit-mode-paste"
              onClick={() => setInputMode("pasted_text")}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition ${
                inputMode === "pasted_text"
                  ? "bg-[#0D5C46] text-white"
                  : "text-slate-700 hover:bg-white"
              }`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              لصق النص
            </button>
          </div>
        </div>

        {(errorMessage || localError) && (
          <div
            role="alert"
            data-testid="pdf-audit-error-alert"
            className="flex items-start gap-2 rounded-2xl border border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{localError ?? errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {inputMode === "pdf_upload" ? (
            <div className="rounded-2xl border-2 border-dashed border-[#0D5C46]/35 bg-[#F9FBF9] p-5 text-center space-y-2.5">
              <UploadCloud className="mx-auto h-8 w-8 text-[#0D5C46]" aria-hidden="true" />
              <label
                htmlFor={`${idPrefix}-pdf-file`}
                className="block cursor-pointer text-sm font-black text-slate-900"
              >
                اختر ملف PDF قديم من جهازك (الحد الأقصى 5 ميجابايت)
              </label>
              <input
                id={`${idPrefix}-pdf-file`}
                type="file"
                accept="application/pdf,.pdf"
                aria-label="رفع ملف PDF مدرسي قديم للفحص والتدقيق"
                data-testid="pdf-audit-file-input"
                onChange={(e) => void handleFileChange(e.target.files?.[0])}
                className="mx-auto block max-w-sm rounded-xl border border-slate-300 bg-white p-2 text-xs text-slate-700"
              />
              {selectedFile && (
                <p className="text-xs font-bold text-[#0D5C46]">
                  الملف المختار: {selectedFile.name} (
                  {formatLaunchOpsNumber(Math.max(1, Math.round(selectedFile.sizeBytes / 1024)), numeralMode)}{" "}
                  كيلوبايت)
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-pasted-text`}
                  className="text-xs font-bold text-slate-700"
                >
                  الصق محتوى الوثيقة القديمة هنا لفحصه فورًا
                </label>
                <button
                  type="button"
                  data-testid="pdf-audit-sample-btn"
                  onClick={() => setPastedText(SAMPLE_LEGACY_TEXT_AR)}
                  className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#C8A24B]/50 bg-amber-50 px-2.5 text-[11px] font-bold text-[#8A6110] hover:bg-amber-100"
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  تجربة نص نموذجي
                </button>
              </div>
              <textarea
                id={`${idPrefix}-pasted-text`}
                rows={6}
                value={pastedText}
                data-testid="pdf-audit-textarea"
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="الصق نص التقرير أو الخطة أو المحضر القديم هنا..."
                className="w-full rounded-2xl border border-slate-300 p-3.5 text-sm leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D5C46]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              لا نحتفظ بنص ملفك الخام أبدًا — يتم التنقيح محليًا وفق PDPL قبل أي تحليل ذكي
            </span>

            <button
              type="submit"
              disabled={isAuditing}
              data-testid="run-pdf-audit-btn"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-6 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
            >
              <FileSearch2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              {isAuditing ? "جارٍ فحص التوافق..." : "فحص التوافق مع ETEC و PDPL الآن"}
            </button>
          </div>
        </form>
      </section>

      {/* Audit Result Breakdown */}
      {result && (
        <div className="space-y-6" data-testid="pdf-audit-result-section">
          {/* Score Hero Card */}
          <section className="rounded-3xl border border-[#C8A24B]/45 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <div
                  data-testid="pdf-audit-score-badge"
                  className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-2xl bg-[#0D5C46] text-[#F3DFA2]"
                >
                  <span className="text-2xl font-black tabular-nums">
                    {formatLaunchOpsNumber(result.readinessScore, numeralMode)}
                  </span>
                  <span className="text-[10px] font-bold text-emerald-100">
                    من {formatLaunchOpsNumber(100, numeralMode)}
                  </span>
                </div>
                <div>
                  <span
                    className={`inline-block rounded-full border px-3 py-0.5 text-xs font-black ${getPdfReadinessTierBadgeClass(result.readinessTier)}`}
                  >
                    {result.readinessTierLabelAr}
                  </span>
                  <h3 className="mt-1.5 text-base font-black text-slate-950">
                    نتيجة تدقيق: {result.fileNameLabel}
                  </h3>
                  <p className="mt-0.5 text-xs leading-6 text-slate-600">
                    {formatLaunchOpsText(result.summaryAr, numeralMode)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                {result.hasPdplRisk && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-3 py-1 text-rose-900">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    ملاحظة خصوصية PDPL
                  </span>
                )}
                {result.hasLegacyTerminology && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-amber-900">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    مسمى إداري قديم
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* Issues Breakdown */}
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-black text-slate-950">
              تفاصيل الملاحظات المرصودة ({formatLaunchOpsCount(result.issues.length, "issue", numeralMode)})
            </h3>

            {result.issues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-[#0D5C46]">
                <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>رائع! لم تُرصد أي مخالفات مصطلحات أو فجوات توثيق أو مخاطر خصوصية PDPL.</span>
              </div>
            ) : (
              <div className="space-y-3" data-testid="pdf-audit-issues-list">
                {result.issues.map((issue) => (
                  <article
                    key={issue.code}
                    data-testid={`pdf-audit-issue-${issue.code}`}
                    className="rounded-2xl border border-slate-200 bg-[#F9FBF9] p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-black ${getAuditSeverityBadgeClass(issue.severity)}`}
                        >
                          {getAuditSeverityLabelAr(issue.severity)}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-slate-500">
                          {issue.code}
                        </span>
                      </div>
                      <span className="text-xs font-black text-rose-700 tabular-nums">
                        -{formatLaunchOpsNumber(issue.deductionPoints, numeralMode)} نقطة
                      </span>
                    </div>
                    <h4 className="text-sm font-black text-slate-950">{issue.titleAr}</h4>
                    <p className="text-xs leading-6 text-slate-700">{issue.descriptionAr}</p>
                    <p className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-bold text-[#0D5C46]">
                      التوصية التصحيحية: {issue.remediationAr}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* 1-Click Upgrade Links to SERS's 114 Live Smart Docs */}
          <section
            data-testid="pdf-audit-upgrade-recommendations"
            className="rounded-3xl border border-[#C8A24B]/45 bg-gradient-to-l from-[#0D5C46]/8 via-white to-amber-50/40 p-5 shadow-xs space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-slate-950">
                  ترقية فورية بنقرة واحدة إلى وثائق SERS الذكية الحية ({formatLaunchOpsNumber(114, numeralMode)} وثيقة)
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  افتح القالب الرسمي البديل مكتمل الكليشة والختم ورمز التحقق QR ومؤشرات ETEC 2026 فورًا.
                </p>
              </div>
              <Link
                href="/official-forms"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white hover:bg-[#0A4A38]"
              >
                تصفح الـ {formatLaunchOpsNumber(114, numeralMode)} وثيقة
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {result.upgradedTemplateRecommendations.map((rec) => (
                <Link
                  key={rec.code}
                  href={rec.launchPath}
                  data-testid={`pdf-upgrade-link-${rec.code}`}
                  className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-[#0D5C46] hover:shadow-sm"
                >
                  <div className="space-y-1.5">
                    <span className="inline-block rounded-md bg-[#0D5C46]/10 px-2 py-0.5 font-mono text-[10px] font-black text-[#0D5C46]">
                      {rec.code}
                    </span>
                    <h4 className="text-sm font-black text-slate-950 group-hover:text-[#0D5C46]">
                      {rec.titleAr}
                    </h4>
                    <p className="text-xs leading-5 text-slate-600">{rec.reasonAr}</p>
                  </div>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-[#0D5C46]">
                    ترقية الوثيقة الآن
                    <ArrowLeft className="h-3.5 w-3.5 transition group-hover:-translate-x-0.5" aria-hidden="true" />
                  </span>
                </Link>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Authenticated User's Anonymized Audit History */}
      {history.length > 0 && (
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
            <h3 className="text-sm font-black text-slate-950">
              سجل فحوصاتك السابقة (إحصاءات مجهولة الهوية فقط)
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {history.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-black text-slate-900">{item.fileNameLabel}</p>
                  <p className="text-[11px] text-slate-500">
                    {formatLaunchOpsCount(item.issueCount, "issue", numeralMode)}
                  </p>
                </div>
                <span className="shrink-0 rounded-xl bg-[#0D5C46] px-2.5 py-1 font-black text-[#F3DFA2] tabular-nums">
                  {formatLaunchOpsNumber(item.readinessScore, numeralMode)}/100
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

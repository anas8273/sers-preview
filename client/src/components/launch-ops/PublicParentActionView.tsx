/**
 * SERS v8.1-S10a (`KS-06`) — Mobile-First Zero-Login Public Parent Action Portal View (`/p/action/:token`)
 *
 * Security & Privacy Wall:
 * - Renders ONLY the school-approved `parent_disclosure_packets` summary (ZERO internal/clinical notes)
 * - Supports smooth `SignaturePadCanvas` finger-signature submission OR parent absence excuse submission
 * - Instant 12-char verification code receipt & graceful 409 `PACKET_ALREADY_SIGNED` handling
 * - Zero sidebar chrome, zero browser storage PII, `0` horizontal overflow across `390 / 768 / 1440`
 */
import { useId, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  FileCheck2,
  Lock,
  PenTool,
  ShieldCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PARENT_ABSENCE_EXCUSE_CATEGORIES,
  PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR,
  type ParentAbsenceExcuseCategory,
} from "@shared/launch-ops-contracts";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  SignaturePadCanvas,
  type SignaturePadOutput,
} from "./SignaturePadCanvas";
import {
  formatLaunchOpsNumber,
  formatLaunchOpsText,
  getPacketStatusBadgeClass,
  getPacketStatusLabelAr,
} from "./launch-ops-formatters";
import type { PublicActionPacketView } from "./launch-ops-ui-types";

export interface PublicParentActionViewProps {
  packet: PublicActionPacketView;
  initialMode?: "signature" | "excuse";
  numeralMode?: NumeralMode;
  onNumeralModeChange?: (mode: NumeralMode) => void;
  isSubmittingSignature?: boolean;
  isSubmittingExcuse?: boolean;
  signatureReceipt?: {
    verifyCode12: string;
    signedByName: string;
    signedAtIso: string;
  } | null;
  excuseReceipt?: {
    excuseId: number;
    absenceDateIso: string;
    categoryLabelAr: string;
  } | null;
  errorMessage?: string | null;
  onSubmitSignature: (payload: {
    signedByName: string;
    guardianRelationAr: string;
    signatureSvg: string;
    guardianNoteAr?: string;
  }) => void | Promise<void>;
  onSubmitAbsenceExcuse: (payload: {
    excuseCategory: ParentAbsenceExcuseCategory;
    absenceDateIso: string;
    guardianName: string;
    guardianNoteAr: string;
    attachmentMeta?: {
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      referenceNo?: string;
    } | null;
  }) => void | Promise<void>;
}

export function PublicParentActionView({
  packet,
  initialMode = "signature",
  numeralMode: controlledNumeralMode,
  onNumeralModeChange,
  isSubmittingSignature = false,
  isSubmittingExcuse = false,
  signatureReceipt = null,
  excuseReceipt = null,
  errorMessage = null,
  onSubmitSignature,
  onSubmitAbsenceExcuse,
}: PublicParentActionViewProps) {
  const [localNumeralMode, setLocalNumeralMode] = useState<NumeralMode>("arabic_indic");
  const numeralMode = controlledNumeralMode ?? localNumeralMode;
  const setNumeralMode = onNumeralModeChange ?? setLocalNumeralMode;

  const [activeMode, setActiveMode] = useState<"signature" | "excuse">(initialMode);
  const [signedByName, setSignedByName] = useState("");
  const [guardianRelationAr, setGuardianRelationAr] = useState("والد الطالب / ولي الأمر");
  const [guardianNoteAr, setGuardianNoteAr] = useState("");
  const [signatureOutput, setSignatureOutput] = useState<SignaturePadOutput | null>(null);
  const [localValidationError, setLocalValidationError] = useState<string | null>(null);

  // Absence excuse form state
  const [excuseCategory, setExcuseCategory] = useState<ParentAbsenceExcuseCategory>("sick_with_report");
  const [absenceDateIso, setAbsenceDateIso] = useState(
    () => packet.actionDateIso || new Date().toISOString().slice(0, 10),
  );
  const [excuseGuardianName, setExcuseGuardianName] = useState("");
  const [excuseNoteAr, setExcuseNoteAr] = useState("");
  const [attachmentReferenceNo, setAttachmentReferenceNo] = useState("");
  const [attachmentFileMeta, setAttachmentFileMeta] = useState<{
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  } | null>(null);

  const idPrefix = useId();
  const isAlreadySigned = packet.status === "signed" || Boolean(signatureReceipt);
  const isUnavailable = packet.status === "revoked" || packet.status === "expired";

  const handleSignatureSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalValidationError(null);
    if (signedByName.trim().length < 2) {
      setLocalValidationError("يُرجى إدخال اسم ولي الأمر الكامل قبل اعتماد التوقيع.");
      return;
    }
    if (!signatureOutput?.svg) {
      setLocalValidationError("يُرجى رسم التوقيع بالإصبع أو إدخال التوقيع النصي أولًا.");
      return;
    }
    await onSubmitSignature({
      signedByName: signedByName.trim(),
      guardianRelationAr: guardianRelationAr.trim() || "ولي الأمر",
      signatureSvg: signatureOutput.svg,
      guardianNoteAr: guardianNoteAr.trim() || undefined,
    });
  };

  const handleExcuseSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalValidationError(null);
    if (excuseGuardianName.trim().length < 2) {
      setLocalValidationError("يُرجى إدخال اسم ولي الأمر قبل إرسال العذر.");
      return;
    }
    if (excuseNoteAr.trim().length < 5) {
      setLocalValidationError("يُرجى كتابة توضيح مختصر لسبب الغياب (5 أحرف على الأقل).");
      return;
    }
    await onSubmitAbsenceExcuse({
      excuseCategory,
      absenceDateIso,
      guardianName: excuseGuardianName.trim(),
      guardianNoteAr: excuseNoteAr.trim(),
      attachmentMeta: attachmentFileMeta
        ? {
            ...attachmentFileMeta,
            referenceNo: attachmentReferenceNo.trim() || undefined,
          }
        : attachmentReferenceNo.trim()
          ? {
              fileName: `مرجع-${attachmentReferenceNo.trim()}.txt`,
              mimeType: "text/plain",
              sizeBytes: 128,
              referenceNo: attachmentReferenceNo.trim(),
            }
          : null,
    });
  };

  const displayVerifyCode = signatureReceipt?.verifyCode12 ?? packet.verifyCode12;
  const displaySignerName = signatureReceipt?.signedByName ?? packet.signedByName;

  return (
    <div
      dir="rtl"
      lang="ar"
      data-testid="public-parent-action-page"
      className="min-h-screen w-full max-w-full overflow-x-clip bg-gradient-to-b from-[#F4F8F5] via-[#F8FAF9] to-[#EEF4F0] text-slate-900"
    >
      {/* Standalone Luxury Diriyah Emerald Header (Zero Sidebar Chrome) */}
      <header className="border-b border-[#C8A24B]/35 bg-gradient-to-l from-[#07332C] via-[#0B4F4A] to-[#0D5C46] px-4 py-5 text-white shadow-sm">
        <div className="mx-auto flex max-w-2xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#C8A24B]/55 bg-[#C8A24B]/20 text-[#F3DFA2]">
              <FileCheck2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[#F3DFA2]">{packet.schoolNameAr}</p>
              <h1
                className="truncate text-base font-black text-white sm:text-lg"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                بوابة ولي الأمر الآمنة (مدرسة بلا ورق)
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:px-6">
        {/* Privacy Wall Assurance + Approved Packet Summary Card */}
        <article
          data-testid="parent-disclosure-summary-card"
          className="overflow-hidden rounded-3xl border border-[#0D5C46]/20 bg-white shadow-sm"
        >
          <div className="border-b border-slate-100 bg-[#F9FBF9] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0D5C46]/25 bg-[#0D5C46]/10 px-3 py-1 text-xs font-bold text-[#0B4F4A]">
                {packet.toolTitleAr}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${getPacketStatusBadgeClass(
                  isAlreadySigned ? "signed" : packet.status,
                )}`}
              >
                {getPacketStatusLabelAr(isAlreadySigned ? "signed" : packet.status)}
              </span>
            </div>

            <h2
              className="mt-3 text-xl font-black text-slate-950"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              {formatLaunchOpsText(packet.titleAr, numeralMode)}
            </h2>

            <div className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                <span className="block text-[11px] text-slate-500">الطالب / المعرّف المدرسي</span>
                <span className="font-black text-slate-900">{packet.studentAliasLabel}</span>
              </div>
              {packet.gradeSectionLabel && (
                <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <span className="block text-[11px] text-slate-500">الصف والشعبة</span>
                  <span className="font-black text-slate-900">
                    {formatLaunchOpsText(packet.gradeSectionLabel, numeralMode)}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-3 p-5">
            <div className="rounded-2xl border border-[#C8A24B]/35 bg-[#FCFBF7] p-4">
              <p className="text-xs font-extrabold text-[#8A6110]">
                الملخص المعتمد للمشاركة مع ولي الأمر
              </p>
              <p className="mt-1.5 whitespace-pre-line text-sm leading-7 text-slate-800">
                {formatLaunchOpsText(packet.approvedParentSummaryAr, numeralMode)}
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs leading-6 text-[#0A4A38]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0D5C46]" aria-hidden="true" />
              <span>
                <strong>جدار الخصوصية (PDPL):</strong> يعرض هذا الرابط الملخص التربوي المعتمد من إدارة المدرسة فقط، ولا يتضمن أي ملاحظات سرية داخلية أو بيانات تشخيصية طبية.
              </span>
            </div>
          </div>
        </article>

        {/* Action Switcher: Finger-Signature vs Parent Absence Excuse */}
        <div
          role="tablist"
          aria-label="نوع الإجراء لولي الأمر"
          className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === "signature"}
            data-testid="parent-action-tab-signature"
            onClick={() => setActiveMode("signature")}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
              activeMode === "signature"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <PenTool className="h-4 w-4" aria-hidden="true" />
            توقيع الإقرار بالإصبع
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeMode === "excuse"}
            data-testid="parent-action-tab-excuse"
            onClick={() => setActiveMode("excuse")}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
              activeMode === "excuse"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            رفع عذر غياب رسمي
          </button>
        </div>

        {/* Error Alert */}
        {(errorMessage || localValidationError) && (
          <div
            role="alert"
            data-testid="parent-action-error-alert"
            className="flex items-start gap-2.5 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs leading-6 text-rose-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{localValidationError ?? errorMessage}</span>
          </div>
        )}

        {/* Mode 1: Finger-Signature Submission or Instant Verification Receipt */}
        {activeMode === "signature" && (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            {isAlreadySigned ? (
              <div
                role="status"
                data-testid="parent-signature-receipt"
                className="space-y-4 rounded-2xl border border-emerald-300 bg-emerald-50/70 p-5 text-center"
              >
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0D5C46] text-[#F3DFA2]">
                  <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-[#0A4A38]">
                    تم اعتماد التوقيع الإلكتروني وتوثيقه بنجاح
                  </h3>
                  <p className="mt-1 text-xs leading-6 text-slate-700">
                    تم حفظ التوقيع ببصمة رقمية SHA-256 غير قابلة للتعديل، ويمكن للمدرسة التحقق منه فورًا.
                  </p>
                </div>

                <div className="mx-auto max-w-sm rounded-2xl border border-[#C8A24B]/50 bg-white p-4">
                  <p className="text-[11px] font-bold text-slate-500">رمز التحقق الرسمي (12 خانة)</p>
                  <p
                    dir="ltr"
                    data-testid="parent-verify-code"
                    className="mt-1 font-mono text-lg font-black tracking-widest text-[#0D5C46]"
                  >
                    {displayVerifyCode}
                  </p>
                  {displaySignerName && (
                    <p className="mt-2 text-xs font-bold text-slate-700">
                      الموقّع: {displaySignerName}
                    </p>
                  )}
                </div>
              </div>
            ) : isUnavailable ? (
              <div
                role="status"
                className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-center"
              >
                <Lock className="mx-auto h-7 w-7 text-amber-700" aria-hidden="true" />
                <p className="text-sm font-black text-amber-950">
                  هذا الرابط غير متاح للتوقيع حاليًا
                </p>
                <p className="text-xs text-amber-900">
                  انتهت صلاحية الإقرار أو تم إلغاؤه من قِبل إدارة المدرسة.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSignatureSubmit} className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`${idPrefix}-signer-name`}
                      className="block text-xs font-bold text-slate-700"
                    >
                      اسم ولي الأمر الكامل <span className="text-rose-600">*</span>
                    </label>
                    <input
                      id={`${idPrefix}-signer-name`}
                      type="text"
                      required
                      value={signedByName}
                      onChange={(e) => setSignedByName(e.target.value)}
                      placeholder="مثال: فهد بن عبدالرحمن العتيبي"
                      data-testid="parent-signer-name-input"
                      className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`${idPrefix}-relation`}
                      className="block text-xs font-bold text-slate-700"
                    >
                      صلة القرابة
                    </label>
                    <input
                      id={`${idPrefix}-relation`}
                      type="text"
                      value={guardianRelationAr}
                      onChange={(e) => setGuardianRelationAr(e.target.value)}
                      className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                    />
                  </div>
                </div>

                <SignaturePadCanvas
                  labelAr="توقيع ولي الأمر بالإصبع أو القلم"
                  defaultSignerName={signedByName}
                  numeralMode={numeralMode}
                  disabled={isSubmittingSignature}
                  value={signatureOutput}
                  onChange={setSignatureOutput}
                  testIdPrefix="parent-signature-pad"
                />

                <div>
                  <label
                    htmlFor={`${idPrefix}-guardian-note`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    ملاحظة اختيارية لإدارة المدرسة
                  </label>
                  <textarea
                    id={`${idPrefix}-guardian-note`}
                    rows={2}
                    value={guardianNoteAr}
                    onChange={(e) => setGuardianNoteAr(e.target.value)}
                    placeholder="أي ملاحظة مختصرة تود إيصالها لإدارة المدرسة..."
                    className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  />
                </div>

                <p className="text-[11px] leading-5 text-slate-500">
                  {formatLaunchOpsText(packet.toolLegalFooterAr, numeralMode)}
                </p>

                <button
                  type="submit"
                  disabled={isSubmittingSignature}
                  data-testid="submit-parent-signature-btn"
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#0D5C46] px-6 text-sm font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B]"
                >
                  <CheckCircle2 className="h-5 w-5 text-[#F3DFA2]" aria-hidden="true" />
                  {isSubmittingSignature ? "جارٍ توثيق التوقيع..." : "اعتماد التوقيع وإصدار رمز التحقق"}
                </button>
              </form>
            )}
          </section>
        )}

        {/* Mode 2: Parent Absence Excuse Submission */}
        {activeMode === "excuse" && (
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            {excuseReceipt ? (
              <div
                role="status"
                data-testid="parent-excuse-receipt"
                className="space-y-3 rounded-2xl border border-emerald-300 bg-emerald-50/70 p-5 text-center"
              >
                <CheckCircle2 className="mx-auto h-10 w-10 text-[#0D5C46]" aria-hidden="true" />
                <h3 className="text-base font-black text-[#0A4A38]">
                  تم استلام عذر الغياب بنجاح
                </h3>
                <p className="text-xs leading-6 text-slate-700">
                  رقم الطلب: <strong>#{formatLaunchOpsNumber(excuseReceipt.excuseId, numeralMode)}</strong> · نوع العذر: <strong>{excuseReceipt.categoryLabelAr}</strong> · تاريخ الغياب:{" "}
                  <strong>{formatLaunchOpsNumber(excuseReceipt.absenceDateIso, numeralMode)}</strong>.
                </p>
                <p className="text-xs text-slate-600">
                  سيقوم وكيل شؤون الطلاب بمراجعة العذر واعتماده في سجل المواظبة.
                </p>
              </div>
            ) : (
              <form onSubmit={handleExcuseSubmit} className="space-y-4">
                <div>
                  <h3 className="text-base font-black text-slate-950">تقديم عذر غياب رسمي</h3>
                  <p className="mt-1 text-xs leading-6 text-slate-600">
                    ارفع عذر الغياب مباشرة لإدارة شؤون الطلاب دون الحاجة لتسجيل دخول أو طباعة ورقية.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`${idPrefix}-excuse-cat`}
                      className="block text-xs font-bold text-slate-700"
                    >
                      تصنيف العذر <span className="text-rose-600">*</span>
                    </label>
                    <select
                      id={`${idPrefix}-excuse-cat`}
                      value={excuseCategory}
                      onChange={(e) => setExcuseCategory(e.target.value as ParentAbsenceExcuseCategory)}
                      data-testid="parent-excuse-category-select"
                      className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                    >
                      {PARENT_ABSENCE_EXCUSE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR[cat]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={`${idPrefix}-excuse-date`}
                      className="block text-xs font-bold text-slate-700"
                    >
                      تاريخ يوم الغياب <span className="text-rose-600">*</span>
                    </label>
                    <input
                      id={`${idPrefix}-excuse-date`}
                      type="date"
                      required
                      value={absenceDateIso}
                      onChange={(e) => setAbsenceDateIso(e.target.value)}
                      className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`${idPrefix}-excuse-guardian`}
                      className="block text-xs font-bold text-slate-700"
                    >
                      اسم ولي الأمر <span className="text-rose-600">*</span>
                    </label>
                    <input
                      id={`${idPrefix}-excuse-guardian`}
                      type="text"
                      required
                      value={excuseGuardianName}
                      onChange={(e) => setExcuseGuardianName(e.target.value)}
                      placeholder="الاسم الكامل لولي الأمر"
                      data-testid="parent-excuse-guardian-input"
                      className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`${idPrefix}-excuse-ref`}
                      className="block text-xs font-bold text-slate-700"
                    >
                      رقم إجازة صحتي أو المرجع (اختياري)
                    </label>
                    <input
                      id={`${idPrefix}-excuse-ref`}
                      type="text"
                      value={attachmentReferenceNo}
                      onChange={(e) => setAttachmentReferenceNo(e.target.value)}
                      placeholder="مثال: PSL-1448-9021"
                      className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor={`${idPrefix}-excuse-file`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    إرفاق صورة الإشعار أو التقرير (اختياري — PDF أو صورة)
                  </label>
                  <input
                    id={`${idPrefix}-excuse-file`}
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,image/webp"
                    aria-label="إرفاق مستند عذر الغياب بصيغة PDF أو صورة"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) {
                        setAttachmentFileMeta(null);
                        return;
                      }
                      setAttachmentFileMeta({
                        fileName: file.name,
                        mimeType: file.type || "application/octet-stream",
                        sizeBytes: file.size || 1,
                      });
                    }}
                    className="mt-1.5 block w-full rounded-xl border border-dashed border-slate-300 bg-slate-50 p-2.5 text-xs text-slate-700"
                  />
                  {attachmentFileMeta && (
                    <p className="mt-1 text-[11px] font-bold text-[#0D5C46]">
                      تم اختيار المرفق: {attachmentFileMeta.fileName}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={`${idPrefix}-excuse-note`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    توضيح سبب الغياب <span className="text-rose-600">*</span>
                  </label>
                  <textarea
                    id={`${idPrefix}-excuse-note`}
                    rows={3}
                    required
                    value={excuseNoteAr}
                    onChange={(e) => setExcuseNoteAr(e.target.value)}
                    placeholder="اكتب توضيحًا مختصرًا دون إدراج تفاصيل طبية حساسة..."
                    data-testid="parent-excuse-note-input"
                    className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingExcuse}
                  data-testid="submit-parent-excuse-btn"
                  className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#0D5C46] px-6 text-sm font-black text-white shadow-sm transition hover:bg-[#0A4A38] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B]"
                >
                  <CalendarDays className="h-5 w-5 text-[#F3DFA2]" aria-hidden="true" />
                  {isSubmittingExcuse ? "جارٍ إرسال العذر..." : "إرسال عذر الغياب لإدارة المدرسة"}
                </button>
              </form>
            )}
          </section>
        )}

        <footer className="pb-6 text-center text-[11px] text-slate-500">
          منصة سيرس SERS · بوابة مدرسة بلا ورق الموثّقة · جميع التواقيع محمية ببصمة SHA-256 وفق نظام PDPL
        </footer>
      </main>
    </div>
  );
}

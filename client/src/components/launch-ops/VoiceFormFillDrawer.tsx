/**
 * SERS v8.1-S10a (`C-12`) — Universal 18-Role Voice-to-Form Auto-Fill Drawer
 *
 * Features:
 * - Supports ALL 18 canonical Saudi school roles (`VOICE_FILL_ROLE_TEMPLATES_18`)
 * - Uses browser Web Speech API (`ar-SA`, continuous + interim) when available,
 *   with seamless manual transcript textarea fallback + 1-click sample prompt loader
 * - Calls `trpc.voiceAudit.extractVoiceFields` (PDPL-redacted locally before any AI call)
 * - Displays extracted fields preview with editable inputs, confidence badges & missing required fields
 * - Strictly requires EXPLICIT user confirmation («تأكيد وتعبئة الحقول») before applying — NEVER silently auto-submits!
 * - Native `<dialog>` / accessible modal overlay with Escape dismiss, zero raw browser storage.
 */
import { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Mic,
  MicOff,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type { CanonicalSaudiRoleId } from "@shared/role-pack-registry";
import {
  VOICE_FILL_ROLE_TEMPLATES_18,
  VOICE_FILL_ROLE_TEMPLATES_BY_ID,
  type VoiceExtractedField,
} from "@shared/launch-ops-contracts";
import { trpc } from "@/lib/trpc";
import {
  extractLaunchOpsErrorInfo,
  formatLaunchOpsCount,
  formatLaunchOpsNumber,
} from "./launch-ops-formatters";

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognitionInstance;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export interface VoiceExtractionPreviewData {
  roleId: CanonicalSaudiRoleId;
  roleTitleAr: string;
  formTitleAr: string;
  requiresUserConfirmation: true;
  confirmationNoticeAr: string;
  redactedTranscriptAr: string;
  pdplRedactionsCount: number;
  fields: readonly VoiceExtractedField[];
  missingRequiredFields: ReadonlyArray<{ key: string; labelAr: string }>;
  overallConfidence: number;
  engineMode: "gemini_2026" | "deterministic_fallback";
}

export interface VoiceFormFillContentProps {
  defaultRoleId?: CanonicalSaudiRoleId;
  formContext?: Record<string, string>;
  numeralMode?: NumeralMode;
  initialPreview?: VoiceExtractionPreviewData | null;
  isExtracting?: boolean;
  errorMessage?: string | null;
  onExtract: (input: {
    roleKey: CanonicalSaudiRoleId;
    transcriptAr: string;
    formContext?: Record<string, string>;
  }) => Promise<VoiceExtractionPreviewData | null>;
  onApplyConfirmedFields: (
    confirmedValues: Record<string, string>,
    meta: { roleId: CanonicalSaudiRoleId; transcriptAr: string },
  ) => void;
  onClose?: () => void;
}

/**
 * Pure SSR-testable content body of the 18-Role Voice-to-Form Auto-Fill widget (`C-12`).
 */
export function VoiceFormFillContent({
  defaultRoleId = "deputy-academic",
  formContext,
  numeralMode = "arabic_indic",
  initialPreview = null,
  isExtracting = false,
  errorMessage = null,
  onExtract,
  onApplyConfirmedFields,
  onClose,
}: VoiceFormFillContentProps) {
  const idPrefix = useId();
  const [roleId, setRoleId] = useState<CanonicalSaudiRoleId>(defaultRoleId);
  const [transcriptAr, setTranscriptAr] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [speechNoticeAr, setSpeechNoticeAr] = useState<string | null>(null);
  const [preview, setPreview] = useState<VoiceExtractionPreviewData | null>(initialPreview);
  const [editableValues, setEditableValues] = useState<Record<string, string>>(() =>
    Object.fromEntries((initialPreview?.fields ?? []).map((f) => [f.key, f.value])),
  );
  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);

  const selectedTemplate = VOICE_FILL_ROLE_TEMPLATES_BY_ID[roleId] ?? VOICE_FILL_ROLE_TEMPLATES_18[0]!;
  const speechSupported = getSpeechRecognitionCtor() !== null;

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // safe cleanup
      }
    };
  }, []);

  const handleToggleRecording = () => {
    setSpeechNoticeAr(null);
    if (isRecording) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsRecording(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setSpeechNoticeAr(
        "المتصفح الحالي لا يدعم التسجيل الصوتي المباشر (Web Speech API) — يمكنك الإملاء من لوحة مفاتيح الجوال أو كتابة النص يدويًا أدناه.",
      );
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.lang = "ar-SA";
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = (event) => {
        let finalChunk = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result?.isFinal && result[0]?.transcript) {
            finalChunk += `${result[0].transcript.trim()} `;
          }
        }
        if (finalChunk.trim()) {
          setTranscriptAr((prev) => `${prev ? `${prev.trim()} ` : ""}${finalChunk.trim()}`);
        }
      };
      recognition.onerror = () => {
        setIsRecording(false);
        setSpeechNoticeAr(
          "تعذّر التقاط الصوت من الميكروفون. تحقّق من الإذن أو اكتب النص مباشرةً في الحقل أدناه.",
        );
      };
      recognition.onend = () => {
        setIsRecording(false);
      };
      recognitionRef.current = recognition;
      recognition.start();
      setIsRecording(true);
    } catch {
      setIsRecording(false);
      setSpeechNoticeAr("تعذّر تشغيل الميكروفون؛ يمكنك الكتابة أو اللصق مباشرةً.");
    }
  };

  const handleRunExtract = async () => {
    if (transcriptAr.trim().length < 3) return;
    const res = await onExtract({
      roleKey: roleId,
      transcriptAr: transcriptAr.trim(),
      formContext,
    });
    if (res) {
      setPreview(res);
      setEditableValues(Object.fromEntries(res.fields.map((f) => [f.key, f.value])));
    }
  };

  const handleConfirmApply = () => {
    if (!preview) return;
    onApplyConfirmedFields(editableValues, {
      roleId: preview.roleId,
      transcriptAr: preview.redactedTranscriptAr,
    });
    onClose?.();
  };

  return (
    <div dir="rtl" lang="ar" data-testid="voice-form-fill-panel" className="space-y-4">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0D5C46]/10 px-2.5 py-0.5 text-[11px] font-black text-[#0D5C46]">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            التعبئة الصوتية للـ {formatLaunchOpsNumber(VOICE_FILL_ROLE_TEMPLATES_18.length, numeralMode)} دورًا (C-12)
          </span>
          <h2 className="mt-1.5 text-base font-black text-slate-950">
            مساعد التعبئة الصوتية الآمنة للنماذج المدرسية
          </h2>
          <p className="mt-0.5 text-xs leading-5 text-slate-600">
            تحدّث بالعربية السعودية (ar-SA) أو اكتب ملاحظاتك، ثم راجع الحقول المستخرجة وأكّدها يدويًا قبل التعبئة.
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            aria-label="إغلاق نافذة التعبئة الصوتية"
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Role Selector (All 18 Canonical Saudi Roles) */}
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-role`} className="block text-xs font-bold text-slate-700">
          الدور التربوي المستهدف ({formatLaunchOpsCount(VOICE_FILL_ROLE_TEMPLATES_18.length, "role", numeralMode)})
        </label>
        <select
          id={`${idPrefix}-role`}
          value={roleId}
          data-testid="voice-role-select"
          onChange={(e) => {
            setRoleId(e.target.value as CanonicalSaudiRoleId);
            setPreview(null);
          }}
          className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
        >
          {VOICE_FILL_ROLE_TEMPLATES_18.map((tpl) => (
            <option key={tpl.roleId} value={tpl.roleId}>
              {formatLaunchOpsNumber(tpl.order, numeralMode)}. {tpl.roleTitleAr} — {tpl.formTitleAr}
            </option>
          ))}
        </select>
      </div>

      {/* Voice Mic Controls + Manual Transcript Fallback */}
      <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-[#F9FBF9] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="voice-mic-toggle-btn"
              onClick={handleToggleRecording}
              className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
                isRecording
                  ? "bg-rose-600 text-white hover:bg-rose-700"
                  : "bg-[#0D5C46] text-white hover:bg-[#0A4A38]"
              }`}
            >
              {isRecording ? (
                <>
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                  إيقاف التسجيل الصوتي
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  ابدأ التحدث (عربي ar-SA)
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="voice-sample-btn"
              onClick={() => setTranscriptAr(selectedTemplate.samplePromptAr)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#C8A24B]/50 bg-amber-50 px-3 text-xs font-bold text-[#8A6110] hover:bg-amber-100"
            >
              <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
              تجربة نص نموذجي للدور
            </button>
          </div>

          <span className="text-[11px] font-bold text-slate-500">
            {speechSupported ? "الميكروفون جاهز" : "وضع الكتابة اليدوية متاح"}
          </span>
        </div>

        {speechNoticeAr && (
          <p role="status" className="text-xs font-bold text-amber-800">
            {speechNoticeAr}
          </p>
        )}

        <div>
          <label
            htmlFor={`${idPrefix}-transcript`}
            className="block text-xs font-bold text-slate-700"
          >
            النص الصوتي أو الملاحظات اليدوية (يُنقّح تلقائيًا من أرقام الهوية والجوال قبل التحليل)
          </label>
          <textarea
            id={`${idPrefix}-transcript`}
            rows={4}
            value={transcriptAr}
            data-testid="voice-transcript-textarea"
            onChange={(e) => setTranscriptAr(e.target.value)}
            placeholder={selectedTemplate.samplePromptAr}
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm leading-6 text-slate-900 focus:border-[#0D5C46] focus:outline-none focus:ring-2 focus:ring-[#0D5C46]/25"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0D5C46]">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            تنقيح محلي فوري للبيانات الشخصية (PDPL) · لا يتم الحفظ تلقائيًا أبدًا
          </span>

          <button
            type="button"
            disabled={isExtracting || transcriptAr.trim().length < 3}
            data-testid="voice-extract-btn"
            onClick={() => void handleRunExtract()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white shadow-xs hover:bg-[#0A4A38] disabled:opacity-50"
          >
            <Sparkles className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
            {isExtracting ? "جارٍ استخراج الحقول..." : "استخراج الحقول للمراجعة"}
          </button>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Explicit User Confirmation Preview (Required Before Applying!) */}
      {preview && (
        <section
          data-testid="voice-confirmation-preview"
          className="space-y-3 rounded-2xl border-2 border-[#C8A24B]/60 bg-[#FCFBF7] p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-black text-[#8A6110]">
                معاينة الحقول المستخرجة — بانتظار تأكيدك الصريح
              </p>
              <p className="mt-0.5 text-[11px] text-slate-600">{preview.confirmationNoticeAr}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <span className="rounded-full bg-[#0D5C46]/10 px-2.5 py-0.5 text-[#0D5C46]">
                ثقة الاستخراج:{" "}
                {formatLaunchOpsNumber(Math.round(preview.overallConfidence * 100), numeralMode)}%
              </span>
              {preview.pdplRedactionsCount > 0 && (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-900">
                  تم تنقيح {formatLaunchOpsNumber(preview.pdplRedactionsCount, numeralMode)} عنصر PDPL
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2.5">
            {preview.fields.length === 0 ? (
              <p className="text-xs text-slate-600">
                لم يتم رصد حقول محددة في النص. جرّب ذكر التاريخ أو المادة أو التوصية بوضوح.
              </p>
            ) : (
              preview.fields.map((field) => (
                <div
                  key={field.key}
                  className="rounded-xl border border-slate-200 bg-white p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`${idPrefix}-field-${field.key}`}
                      className="text-xs font-black text-slate-900"
                    >
                      {field.labelAr}
                    </label>
                    <span className="text-[10px] font-bold text-slate-500">
                      {field.source === "ai" ? "ذكاء اصطناعي منقّح" : "استخراج محلي"} ·{" "}
                      {formatLaunchOpsNumber(Math.round(field.confidence * 100), numeralMode)}%
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-field-${field.key}`}
                    type="text"
                    value={editableValues[field.key] ?? ""}
                    onChange={(e) =>
                      setEditableValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="w-full min-h-9 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </div>
              ))
            )}
          </div>

          {preview.missingRequiredFields.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-950">
              <strong>حقول إلزامية لم تُذكر في الصوت:</strong>{" "}
              {preview.missingRequiredFields.map((m) => m.labelAr).join("، ")}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              إلغاء المعاينة
            </button>
            <button
              type="button"
              data-testid="voice-confirm-apply-btn"
              onClick={handleConfirmApply}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs hover:bg-[#0A4A38]"
            >
              <CheckCircle2 className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
              تأكيد وتعبئة الحقول في النموذج
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

export interface VoiceFormFillDrawerProps {
  defaultRoleId?: CanonicalSaudiRoleId;
  formContext?: Record<string, string>;
  numeralMode?: NumeralMode;
  triggerLabelAr?: string;
  onApplyConfirmedFields: (
    confirmedValues: Record<string, string>,
    meta: { roleId: CanonicalSaudiRoleId; transcriptAr: string },
  ) => void;
}

export function VoiceFormFillDrawer({
  defaultRoleId = "deputy-academic",
  formContext,
  numeralMode = "arabic_indic",
  triggerLabelAr = "التعبئة الصوتية الذكية (C-12)",
  onApplyConfirmedFields,
}: VoiceFormFillDrawerProps) {
  const [open, setOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const extractMut = trpc.voiceAudit.extractVoiceFields.useMutation();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const handleExtract = async (input: {
    roleKey: CanonicalSaudiRoleId;
    transcriptAr: string;
    formContext?: Record<string, string>;
  }): Promise<VoiceExtractionPreviewData | null> => {
    setErrorMessage(null);
    try {
      const res = await extractMut.mutateAsync({
        roleKey: input.roleKey,
        transcriptAr: input.transcriptAr,
        formContext: input.formContext,
      });
      return {
        roleId: res.roleId,
        roleTitleAr: res.roleTitleAr,
        formTitleAr: res.formTitleAr,
        requiresUserConfirmation: true,
        confirmationNoticeAr: res.confirmationNoticeAr,
        redactedTranscriptAr: res.redactedTranscriptAr,
        pdplRedactionsCount: res.pdplRedaction.totalRedactions,
        fields: res.fields,
        missingRequiredFields: res.missingRequiredFields,
        overallConfidence: res.overallConfidence,
        engineMode: res.engineMode,
      };
    } catch (err: unknown) {
      setErrorMessage(extractLaunchOpsErrorInfo(err).messageAr);
      return null;
    }
  };

  return (
    <>
      <button
        type="button"
        data-testid="open-voice-fill-drawer-btn"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#C8A24B]/60 bg-[#FCFBF7] px-4 text-xs font-black text-[#0D5C46] shadow-xs transition hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B]"
      >
        <Mic className="h-4 w-4 text-[#C8A24B]" aria-hidden="true" />
        {triggerLabelAr}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="نافذة التعبئة الصوتية للـ 18 دورًا"
          data-testid="voice-form-fill-drawer"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-[#C8A24B]/40 bg-white p-5 shadow-xl sm:rounded-3xl"
            style={{ overscrollBehavior: "contain" }}
          >
            <VoiceFormFillContent
              defaultRoleId={defaultRoleId}
              formContext={formContext}
              numeralMode={numeralMode}
              isExtracting={extractMut.isPending}
              errorMessage={errorMessage}
              onExtract={handleExtract}
              onApplyConfirmedFields={onApplyConfirmedFields}
              onClose={() => setOpen(false)}
            />
          </div>
        </div>
      )}
    </>
  );
}

import { useEffect, useState } from "react";
import { AlertTriangle, FileText, RefreshCw, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface EvidenceReviewProposal {
  id: string;
  fileName: string;
  status: "proposed" | "unclassified";
  analyzing: boolean;
  reason: string;
  confidence?: number;
  criterionId?: string;
  subEvidenceId?: string;
  description?: string;
  persisted: boolean;
  /** R7.2 P5.1 grounded content provenance & transparency fields (A24/V05/F07/A27) */
  signalType?: "native_text" | "table_cells" | "ocr_text" | "filename_only_limited";
  excerpt?: string | null;
  page?: number | null;
  cell?: { row: number; col: number } | null;
  confidenceExplanationAr?: string;
  alternatives?: Array<{ criterionId: string; titleAr: string; score: number }>;
  limitedSignalDisclosed?: boolean;
  limitedSignalNoticeAr?: string | null;
  abstentionReasonAr?: string | null;
  clarificationQuestionAr?: string | null;
  proposedEvidenceRole?: "execution_proof" | "supporting_material" | "impact_measurement" | null;
  injectionAttemptDetected?: boolean;
  batchStatus?: "queued" | "running" | "rate_limited" | "retrying" | "succeeded" | "manual_fallback" | "failed" | "cancelled";
}

export interface EvidenceReviewCriterion {
  id: string;
  title: string;
  subEvidences: Array<{ id: string; title: string }>;
}

const SIGNAL_LABEL_AR: Record<NonNullable<EvidenceReviewProposal["signalType"]>, string> = {
  native_text: "محتوى نصي أصلي",
  table_cells: "خلايا جدول مستخرجة",
  ocr_text: "نص OCR مأذون",
  filename_only_limited: "اسم الملف فقط — إشارة محدودة",
};

const ROLE_LABEL_AR: Record<NonNullable<EvidenceReviewProposal["proposedEvidenceRole"]>, string> = {
  execution_proof: "قرينة تنفيذ مقترحة",
  supporting_material: "مادة مساندة (قبل التطبيق)",
  impact_measurement: "قياس أثر مقترح",
};

function ReviewRow({ item, criteria, onConfirm, onReject, onRetry }: {
  item: EvidenceReviewProposal;
  criteria: EvidenceReviewCriterion[];
  onConfirm: (id: string, criterionId: string, subEvidenceId: string) => void;
  onReject: (id: string) => void;
  onRetry?: (id: string) => void;
}) {
  const canPrefill = item.status === "proposed" && (item.confidence ?? 0) >= 0.6;
  const [criterionId, setCriterionId] = useState(canPrefill ? item.criterionId ?? "" : "");
  const [subEvidenceId, setSubEvidenceId] = useState(canPrefill ? item.subEvidenceId ?? "" : "");
  const [edited, setEdited] = useState(false);

  useEffect(() => {
    if (!edited && canPrefill) {
      setCriterionId(item.criterionId ?? "");
      setSubEvidenceId(item.subEvidenceId ?? "");
    }
  }, [canPrefill, edited, item.criterionId, item.subEvidenceId]);

  const selected = criteria.find(criterion => criterion.id === criterionId);
  const validSelection = !!selected?.subEvidences.some(sub => sub.id === subEvidenceId);
  const proposedCriterion = criteria.find(criterion => criterion.id === item.criterionId);
  const proposedSub = proposedCriterion?.subEvidences.find(sub => sub.id === item.subEvidenceId);
  const selectClass = "mt-1 w-full rounded-md border border-input bg-background p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <article className="space-y-3 rounded-lg border bg-background p-3" aria-label={`مراجعة ${item.fileName}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 font-medium">
          <span dir="auto" className="break-words [overflow-wrap:anywhere]">{item.fileName}</span>
        </h3>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {item.signalType && (
            <span
              className={`rounded-full border px-2 py-0.5 font-semibold ${
                item.signalType === "filename_only_limited"
                  ? "border-amber-300 bg-amber-50 text-amber-900"
                  : "border-teal-300 bg-teal-50 text-teal-900"
              }`}
            >
              {SIGNAL_LABEL_AR[item.signalType]}
            </span>
          )}
          {item.proposedEvidenceRole && (
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 font-semibold text-blue-900">
              {ROLE_LABEL_AR[item.proposedEvidenceRole]}
            </span>
          )}
          {item.batchStatus && item.batchStatus !== "succeeded" && (
            <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
              {item.batchStatus === "rate_limited"
                ? "بانتظار الحصة (تنظيم الدفعة)"
                : item.batchStatus === "retrying"
                  ? "إعادة المحاولة"
                  : item.batchStatus === "failed"
                    ? "تعذر التصنيف الآلي"
                    : item.batchStatus === "cancelled"
                      ? "أُلغي"
                      : "قيد المعالجة"}
            </span>
          )}
        </div>
      </div>

      <p className="text-sm text-muted-foreground" role="status">
        {item.analyzing ? "جارٍ قراءة محتوى الملف وإعداد اقتراح بمقتطف داعم؛ الملف محفوظ دون ربطه بأي بند." : item.reason}
      </p>

      {item.injectionAttemptDetected && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-rose-300 bg-rose-50 p-2 text-xs text-rose-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
          <span>تم رصد عبارات توجيه غير موثوقة داخل الملف وعُزلت كبيانات نصية فقط دون تنفيذ أي أمر أو تغيير صلاحية.</span>
        </div>
      )}

      {item.limitedSignalDisclosed && item.limitedSignalNoticeAr && (
        <div role="status" className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <span>{item.limitedSignalNoticeAr}</span>
        </div>
      )}

      {item.clarificationQuestionAr && (
        <div role="status" className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs font-medium text-sky-950">
          توضيح مطلوب: {item.clarificationQuestionAr}
        </div>
      )}

      {item.excerpt && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800 space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-slate-700">
            <FileText className="h-3.5 w-3.5 text-teal-700 shrink-0" />
            <span>
              المقتطف الداعم من المحتوى الفعلي
              {item.page ? ` (صفحة ${item.page}` : ""}
              {item.cell ? ` · صف ${item.cell.row} عمود ${item.cell.col}` : ""}
              {item.page ? ")" : ""}
            </span>
          </div>
          <p className="whitespace-pre-wrap leading-relaxed text-slate-700">«{item.excerpt}»</p>
        </div>
      )}

      {item.status === "proposed" && (
        <div className="rounded-md bg-violet-50 p-2.5 text-sm text-violet-900 dark:bg-violet-950/40 dark:text-violet-100 space-y-1">
          <p className="font-semibold">
            المقترح: {proposedCriterion?.title ?? "غير محدد"} ← {proposedSub?.title ?? "اختر البند يدويًا"}
          </p>
          <p className="text-xs">
            ثقة الاقتراح: {Math.round((item.confidence ?? 0) * 100)}٪
            {item.confidenceExplanationAr ? ` — ${item.confidenceExplanationAr}` : ""}
          </p>
          {(item.confidence ?? 0) < 0.75 && (
            <p className="text-xs font-medium">الثقة متوسطة/منخفضة؛ تحقّق من المقتطف أو اختر المعيار البديل قبل الاعتماد.</p>
          )}
          {item.description && !item.confidenceExplanationAr && (
            <p className="mt-1 whitespace-pre-wrap text-xs">سبب الاختيار: {item.description}</p>
          )}
        </div>
      )}

      {Array.isArray(item.alternatives) && item.alternatives.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold text-muted-foreground">بدائل مقترحة (اضغط للاختيار السريع):</p>
          <div className="flex flex-wrap gap-1.5">
            {item.alternatives.map(alt => {
              const altCrit = criteria.find(c => c.id === alt.criterionId);
              if (!altCrit) return null;
              return (
                <button
                  key={alt.criterionId}
                  type="button"
                  disabled={item.analyzing}
                  onClick={() => {
                    setEdited(true);
                    setCriterionId(altCrit.id);
                    setSubEvidenceId(altCrit.subEvidences[0]?.id ?? "");
                  }}
                  className="min-h-9 rounded-full border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-teal-50 hover:border-teal-400"
                >
                  {alt.titleAr} ({Math.round(alt.score * 100)}٪)
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!item.persisted && (
        <p role="alert" className="text-sm text-amber-700">
          لم يكتمل الحفظ على الجهاز. لا تغلق الصفحة قبل إضافة الملف أو إعادة اختياره.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm" htmlFor={`criterion-${item.id}`}>
          المعيار للملف {item.fileName}
          <select
            id={`criterion-${item.id}`}
            value={criterionId}
            disabled={item.analyzing}
            className={selectClass}
            onChange={event => {
              setEdited(true);
              setCriterionId(event.target.value);
              setSubEvidenceId("");
            }}
          >
            <option value="">اختر المعيار</option>
            {criteria.map(criterion => (
              <option key={criterion.id} value={criterion.id}>{criterion.title}</option>
            ))}
          </select>
        </label>
        <label className="text-sm" htmlFor={`sub-${item.id}`}>
          البند للملف {item.fileName}
          <select
            id={`sub-${item.id}`}
            value={subEvidenceId}
            disabled={item.analyzing || !selected}
            className={selectClass}
            onChange={event => {
              setEdited(true);
              setSubEvidenceId(event.target.value);
            }}
          >
            <option value="">اختر البند</option>
            {selected?.subEvidences.map(sub => (
              <option key={sub.id} value={sub.id}>{sub.title}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" className="min-h-10" disabled={item.analyzing || !validSelection} onClick={() => onConfirm(item.id, criterionId, subEvidenceId)}>
          اعتماد التصنيف
        </Button>
        {item.status === "proposed" && (
          <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={item.analyzing} onClick={() => onReject(item.id)}>
            رفض الاقتراح
          </Button>
        )}
        {onRetry && (item.batchStatus === "failed" || item.batchStatus === "cancelled") && (
          <Button type="button" size="sm" variant="outline" className="min-h-10 gap-1 border-amber-300 text-amber-900" disabled={item.analyzing} onClick={() => onRetry(item.id)}>
            <RefreshCw className="h-3.5 w-3.5" />
            إعادة محاولة هذا الملف
          </Button>
        )}
      </div>
    </article>
  );
}

export function EvidenceClassificationReview({ items, criteria, onConfirm, onReject, onRetry }: {
  items: EvidenceReviewProposal[];
  criteria: EvidenceReviewCriterion[];
  onConfirm: (id: string, criterionId: string, subEvidenceId: string) => void;
  onReject: (id: string) => void;
  onRetry?: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="pending-evidence-heading" className="mb-5 space-y-3 rounded-xl border border-violet-200 bg-violet-50/40 p-3 sm:p-4 dark:border-violet-900 dark:bg-violet-950/20" dir="rtl">
      <h2 id="pending-evidence-heading" tabIndex={-1} className="font-bold">شواهد بانتظار المراجعة ({items.length})</h2>
      <p className="text-sm text-muted-foreground">
        هذه ملفات محلية غير مصنفة. يستند الاقتراح إلى المحتوى المقروء والمقتطف الداعم، ولا يثبت تنفيذ نشاط أو صحة محتواه. لن يُربط ملف ببند ولن يُستخدم في سجل التعلم قبل اعتمادك.
      </p>
      {items.map(item => (
        <ReviewRow
          key={`${item.id}:${item.status}`}
          item={item}
          criteria={criteria}
          onConfirm={onConfirm}
          onReject={onReject}
          onRetry={onRetry}
        />
      ))}
    </section>
  );
}

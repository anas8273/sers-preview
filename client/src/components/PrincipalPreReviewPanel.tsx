import React, { useState } from "react";
import { Sparkles, Loader2, ShieldCheck, Copy } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";

export default function PrincipalPreReviewPanel({
  workTitle,
  workType,
  contentSummary,
  onUseNote,
}: {
  workTitle: string;
  workType?: string;
  contentSummary: string;
  onUseNote?: (note: string) => void;
}) {
  const [analysis, setAnalysis] = useState<Record<string, any> | null>(null);
  const preReviewMut = trpc.etecPlan.principalPreReview.useMutation();

  const runAnalysis = async () => {
    try {
      const res = await preReviewMut.mutateAsync({
        workTitle: workTitle || "عمل مقدم للمراجعة",
        workType: workType || "evidence",
        contentSummary: contentSummary.length >= 10 ? contentSummary : `${workTitle} — مراجعة أولية للشواهد والمحتوى المرفق.`,
      });
      setAnalysis(res.review);
      toast.success("اكتمل التحليل المبدئي (استشاري — القرار النهائي للمراجع)");
    } catch (err: any) {
      toast.error(err?.message || "تعذر تشغيل المساعد المبدئي");
    }
  };

  return (
    <div dir="rtl" className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-teal-700" />
          <span className="text-xs font-black text-teal-950">مساعد المراجعة المبدئية للمدير (استشاري)</span>
        </div>
        <Button size="sm" variant="outline" disabled={preReviewMut.isPending} onClick={runAnalysis}>
          {preReviewMut.isPending ? <Loader2 className="ml-1.5 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="ml-1.5 h-3.5 w-3.5" />}
          تحليل مبدئي للشاهد
        </Button>
      </div>

      {analysis && (
        <div className="mt-3 space-y-2.5 rounded-xl bg-white p-3.5 text-xs border border-teal-100">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-800">جاهزية التوثيق المقترحة: <strong className="text-teal-700">{String(analysis.readinessScore ?? 0)}%</strong></span>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-900">
              <ShieldCheck className="h-3 w-3" />
              الاعتماد بشري فقط (BR01)
            </span>
          </div>
          {Array.isArray(analysis.missingItems) && analysis.missingItems.length > 0 && (
            <div className="text-amber-900">
              <strong>نواقص مقترحة للتحقق:</strong> {analysis.missingItems.join(" • ")}
            </div>
          )}
          {analysis.constructiveNoteForTeacher && (
            <div className="rounded-lg bg-slate-50 p-2.5 text-slate-700">
              <p>{String(analysis.constructiveNoteForTeacher)}</p>
              {onUseNote && (
                <button
                  type="button"
                  onClick={() => onUseNote(String(analysis.constructiveNoteForTeacher))}
                  className="mt-2 inline-flex items-center gap-1 font-bold text-teal-700 hover:underline"
                >
                  <Copy className="h-3.5 w-3.5" />
                  إدراج الملاحظة في حقل قرار المراجعة
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

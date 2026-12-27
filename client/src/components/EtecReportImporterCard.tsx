import React, { useState } from "react";
import { Upload, Sparkles, Loader2, Save, FileText, CheckCircle2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";

function readPdfAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("تعذر قراءة ملف PDF"));
    reader.readAsDataURL(file);
  });
}

export default function EtecReportImporterCard({ defaultSchoolName }: { defaultSchoolName?: string }) {
  const [schoolName, setSchoolName] = useState(defaultSchoolName || "");
  const [academicYear, setAcademicYear] = useState("1448هـ");
  const [reportText, setReportText] = useState("");
  const [pdfDataUrl, setPdfDataUrl] = useState<string | undefined>();
  const [pdfFileName, setPdfFileName] = useState("");
  const [activePlanTab, setActivePlanTab] = useState<"operational" | "improvement" | "status" | "followup">("operational");
  const [result, setResult] = useState<Record<string, any> | null>(null);

  const extractMut = trpc.etecPlan.extractFromReport.useMutation();
  const createWorkMut = trpc.domain.work.create.useMutation();

  const handlePdfPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== "application/pdf") {
      toast.error("يرجى اختيار ملف PDF فقط");
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      toast.error("الحد الأقصى لحجم ملف PDF هو 6 ميغابايت");
      return;
    }
    const url = await readPdfAsDataUrl(file);
    setPdfDataUrl(url);
    setPdfFileName(file.name);
    toast.success(`تم إرفاق تقرير التقويم: ${file.name}`);
  };

  const handleGenerate = async () => {
    try {
      const res = await extractMut.mutateAsync({
        schoolName,
        academicYear,
        reportText: reportText.trim() || undefined,
        fileDataUrl: pdfDataUrl,
      });
      setResult(res.plans);
      toast.success("تم تحليل تقرير التقويم الخارجي وتوليد 4 خطط قيادية");
    } catch (err: any) {
      toast.error(err?.message || "تعذر تحليل تقرير التقويم");
    }
  };

  const handleSaveAllFour = async () => {
    if (!result) return;
    try {
      const items = [
        { title: String(result.operationalPlan?.title ?? `الخطة التشغيلية — ${schoolName}`).slice(0, 180), type: "report" as const },
        { title: String(result.improvementPlan?.title ?? `خطة التحسين المدرسي — ${schoolName}`).slice(0, 180), type: "report" as const },
        { title: String(result.schoolStatusReport?.title ?? `تقرير واقع المدرسة — ${schoolName}`).slice(0, 180), type: "report" as const },
        { title: String(result.followupPlan?.title ?? `خطة المتابعة والتنفيذ — ${schoolName}`).slice(0, 180), type: "report" as const },
      ];
      for (const item of items) {
        await createWorkMut.mutateAsync(item);
      }
      toast.success("تم حفظ الخطط الأربعة كمسودات أعمال رسمية في سحابة المدرسة");
    } catch (err: any) {
      toast.error(err?.message || "تعذر حفظ المسودات");
    }
  };

  return (
    <section dir="rtl" className="mb-6 rounded-3xl border border-teal-200 bg-gradient-to-l from-teal-50/70 via-white to-amber-50/40 p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-xs">
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <span className="inline-block rounded-full bg-teal-100 px-2.5 py-0.5 text-[11px] font-bold text-teal-900">
              مسار المدير الذكي (ETEC → 4 خطط)
            </span>
            <h2 className="text-base font-black text-slate-950 sm:text-lg" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              استيراد تقرير التقويم الخارجي (PDF) وتوليد 4 خطط قيادية تلقائياً
            </h2>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="etec-school-name" className="mb-1 block text-xs font-bold text-slate-700">اسم المدرسة</label>
          <input id="etec-school-name" value={schoolName} onChange={e => setSchoolName(e.target.value)} placeholder="أدخل اسم مدرستك الفعلي" className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
        </div>
        <div>
          <label htmlFor="etec-academic-year" className="mb-1 block text-xs font-bold text-slate-700">العام الدراسي</label>
          <input id="etec-academic-year" value={academicYear} onChange={e => setAcademicYear(e.target.value)} placeholder="مثال: 1448هـ" className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" />
        </div>
        <div>
          <span className="mb-1 block text-xs font-bold text-slate-700">ملف PDF لتقرير هيئة التقويم</span>
          <label htmlFor="etec-pdf-upload" className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-teal-500 bg-white px-3 text-xs font-bold text-teal-800 hover:bg-teal-50 focus-within:ring-2 focus-within:ring-teal-600">
            <Upload className="h-4 w-4 shrink-0" />
            <span className="truncate">{pdfFileName || "رفع ملف PDF التقرير"}</span>
            <input id="etec-pdf-upload" type="file" accept="application/pdf" onChange={handlePdfPick} className="sr-only" />
          </label>
        </div>
      </div>

      <div className="mt-3">
        <label htmlFor="etec-report-text" className="mb-1 block text-xs font-bold text-slate-700">أو الصق ملخص/نص تقرير التقويم الخارجي مباشرة</label>
        <textarea
          id="etec-report-text"
          value={reportText}
          onChange={e => setReportText(e.target.value)}
          rows={3}
          className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs"
          placeholder="الصق نتائج المجالات الأربعة (الإدارة المدرسية، التعليم والتعلم، نواتج التعلم، البيئة المدرسية) ونقاط القوة والضعف..."
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button disabled={extractMut.isPending || (!reportText.trim() && !pdfDataUrl)} onClick={handleGenerate}>
          {extractMut.isPending ? <Loader2 className="ml-1.5 h-4 w-4 animate-spin" /> : <FileText className="ml-1.5 h-4 w-4" />}
          تحليل التقرير وتوليد الخطط الأربعة
        </Button>
        {result && (
          <Button variant="outline" disabled={createWorkMut.isPending} onClick={handleSaveAllFour}>
            <Save className="ml-1.5 h-4 w-4" />
            حفظ الخطط الأربعة كمسودات أعمال
          </Button>
        )}
      </div>

      {result && (
        <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              <span>المستوى المستخرج: {String(result.overallLevel ?? "قيد المراجعة")}</span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-amber-800">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>مسودات استشارية — الاعتماد البشري إلزامي (BR01)</span>
            </div>
          </div>

          <div className="mb-3 flex flex-wrap gap-2">
            {[
              { id: "operational", label: "1. الخطة التشغيلية" },
              { id: "improvement", label: "2. خطة التحسين" },
              { id: "status", label: "3. تقرير واقع المدرسة" },
              { id: "followup", label: "4. خطة المتابعة" },
            ].map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActivePlanTab(t.id as any)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  activePlanTab === t.id ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <pre className="max-h-64 overflow-auto rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-800 whitespace-pre-wrap">
            {JSON.stringify(
              activePlanTab === "operational"
                ? result.operationalPlan
                : activePlanTab === "improvement"
                  ? result.improvementPlan
                  : activePlanTab === "status"
                    ? result.schoolStatusReport
                    : result.followupPlan,
              null,
              2,
            )}
          </pre>
        </div>
      )}
    </section>
  );
}

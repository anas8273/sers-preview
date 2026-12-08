import React, { useMemo, useState } from "react";
import { Calculator, Award, ArrowLeft, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

const RUBRIC_CRITERIA = [
  { id: 1, label: "أداء الواجبات الوظيفية", weight: 10 },
  { id: 2, label: "التفاعل مع المجتمع المهني", weight: 10 },
  { id: 3, label: "التفاعل مع أولياء الأمور", weight: 10 },
  { id: 4, label: "التنويع في استراتيجيات التدريس", weight: 10 },
  { id: 5, label: "تحسين نتائج المتعلمين", weight: 10 },
  { id: 6, label: "إعداد وتنفيذ خطة التعلم", weight: 10 },
  { id: 7, label: "توظيف تقنيات ووسائل التعلم المناسبة", weight: 10 },
  { id: 8, label: "تهيئة البيئة التعليمية", weight: 5 },
  { id: 9, label: "الإدارة الصفية", weight: 5 },
  { id: 10, label: "تحليل نتائج المتعلمين وتشخيص مستوياتهم", weight: 10 },
  { id: 11, label: "تنوع أساليب التقويم", weight: 10 },
] as const;

export default function FreePerformanceCalculator({ onSaveCta }: { onSaveCta: () => void }) {
  const [scores, setScores] = useState<Record<number, number>>(() =>
    Object.fromEntries(RUBRIC_CRITERIA.map(c => [c.id, 4])),
  );

  const summary = useMemo(() => {
    let weighted = 0;
    for (const c of RUBRIC_CRITERIA) {
      const rating = scores[c.id] ?? 4;
      weighted += (rating / 5) * c.weight;
    }
    const percent = Math.round(weighted * 10) / 10;
    const tier = percent >= 90 ? "مثالي" : percent >= 80 ? "متقدم" : percent >= 65 ? "مُرضٍ" : "يحتاج تطوير";
    const weakest = [...RUBRIC_CRITERIA]
      .sort((a, b) => (scores[a.id] ?? 4) - (scores[b.id] ?? 4))
      .slice(0, 2);
    return { percent, tier, weakest };
  }, [scores]);

  return (
    <section dir="rtl" className="rounded-3xl border border-teal-200 bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <Calculator className="h-6 w-6" />
          </div>
          <div>
            <span className="inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
              أداة مجانية بلا تسجيل
            </span>
            <h2 className="text-lg font-black text-slate-950" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              حاسبة الأداء الوظيفي السعودي (11 معياراً)
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-2xl bg-teal-700 px-4 py-2.5 text-white">
          <Award className="h-6 w-6 text-amber-300" />
          <div>
            <div className="text-xl font-black leading-none">{summary.percent}%</div>
            <div className="text-[11px] text-teal-100">التقدير: {summary.tier}</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {RUBRIC_CRITERIA.map(c => (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-bold text-slate-800">{c.id}. {c.label}</div>
              <div className="text-[11px] text-slate-500">الوزن النسبي: {c.weight}%</div>
            </div>
            <div className="flex shrink-0 items-center gap-1" role="group" aria-label={c.label}>
              {[1, 2, 3, 4, 5].map(val => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setScores(prev => ({ ...prev, [c.id]: val }))}
                  className={`h-8 w-8 rounded-lg text-xs font-bold transition ${
                    (scores[c.id] ?? 4) === val
                      ? "bg-teal-700 text-white shadow-sm"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50/80 p-4">
        <div className="text-xs text-amber-950">
          <strong>أولوية التحسين المقترحة:</strong> {summary.weakest.map(w => w.label).join(" • ")}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setScores(Object.fromEntries(RUBRIC_CRITERIA.map(c => [c.id, 4])))}>
            <RotateCcw className="ml-1 h-3.5 w-3.5" />
            إعادة ضبط
          </Button>
          <Button size="sm" onClick={onSaveCta}>
            احفظ نتيجتك في ملفك السحابي
            <ArrowLeft className="mr-1.5 h-4 w-4" />
          </Button>
        </div>
      </div>
    </section>
  );
}

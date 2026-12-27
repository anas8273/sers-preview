import React, { useState } from "react";
import { BarChart3, Upload, Printer, ArrowLeft, FileSpreadsheet, ShieldCheck, Sparkles } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { Button } from "@/components/ui/button";
import VoiceGradeReader from "@/components/VoiceGradeReader";
import {
  analyzeGradeRows,
  parseDelimitedRowsLocally,
  parseXlsxRowsLocally,
  type GradeAnalysisSummary,
} from "@/lib/browser-xlsx-parser";

const SAMPLE_CSV = `الرمز الطلابي,الدرجة
STU-01,١٩
STU-02,١٨
STU-03,١٥
STU-04,١٢
STU-05,٩
STU-06,٢٠
STU-07,١٦
STU-08,غائب`;

export default function FreeGradeAnalyzerWidget({ onSaveCta }: { onSaveCta: () => void }) {
  const [rawCsv, setRawCsv] = useState("");
  const [maxScoreInput, setMaxScoreInput] = useState<string>("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [summary, setSummary] = useState<GradeAnalysisSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAnalysisFromRows = (rows: string[][]) => {
    const parsedMax = Number(maxScoreInput);
    const result = analyzeGradeRows(rows, Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : undefined);
    setSummary(result);
    setError(null);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setFileName(file.name);
    try {
      if (file.name.toLowerCase().endsWith(".xlsx")) {
        const buffer = await file.arrayBuffer();
        const rows = await parseXlsxRowsLocally(buffer);
        runAnalysisFromRows(rows);
      } else {
        const text = await file.text();
        setRawCsv(text);
        const rows = parseDelimitedRowsLocally(text);
        runAnalysisFromRows(rows);
      }
    } catch (err: any) {
      setSummary(null);
      setError(err?.message || "تعذر قراءة الملف محليًا — تأكد أنه بصيغة .xlsx أو .csv");
    }
  };

  const handleAnalyzePaste = () => {
    try {
      const rows = parseDelimitedRowsLocally(rawCsv);
      runAnalysisFromRows(rows);
    } catch (err: any) {
      setSummary(null);
      setError(err?.message || "يرجى لصق بيانات الدرجات أولاً");
    }
  };

  const handlePrintA4 = () => {
    if (!summary || typeof window === "undefined") return;
    const win = window.open("", "_blank");
    if (!win) return;
    win.opener = null;
    const esc = (v: string) =>
      v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    const tierSection = summary.smallGroupRedacted
      ? `<div class="notice">${esc(summary.smallGroupNoticeAr || "تم إخفاء توزيع التقديرات التفصيلي لحماية خصوصية المجموعة الصغيرة (أقل من 5 طلاب).")}</div>`
      : `<table><thead><tr><th>فئة الإتقان</th><th>العدد</th><th>النسبة</th></tr></thead><tbody>${summary.displayMasteryTiers
          .map(t => `<tr><td>${esc(t.label)}</td><td>${t.count}</td><td>${t.percent}%</td></tr>`)
          .join("")}</tbody></table>`;
    win.document.open();
    win.document.write(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8" /><title>تقرير تحليل الدرجات — SERS</title>
<style>
@page { size: A4 portrait; margin: 14mm; }
body { font-family: 'Tajawal', Tahoma, Arial, sans-serif; color: #0f172a; padding: 16px; direction: rtl; }
h1 { margin: 0 0 6px; font-size: 20px; color: #0f766e; }
.meta { font-size: 12px; color: #475569; margin-bottom: 14px; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
.kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; text-align: center; }
.kpi strong { display: block; font-size: 18px; color: #0f766e; }
.notice { border: 1px solid #fde68a; background: #fffbeb; color: #92400e; border-radius: 8px; padding: 12px; font-size: 13px; margin-top: 10px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 10px; }
th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: right; }
th { background: #f8fafc; }
</style></head><body>
<h1>تقرير تحليل نتائج الطلاب (محلي 100% — متوافق مع PDPL)</h1>
<div class="meta">المصدر: ${esc(fileName || "إدخال مباشر")} • الدرجة العظمى: ${summary.maxScore} • المستبعدون (غياب/فارغ): ${summary.excludedCount}</div>
<div class="kpis">
  <div class="kpi"><span>عدد المختبرين</span><strong>${summary.count}</strong></div>
  <div class="kpi"><span>المتوسط الحسابي</span><strong>${summary.mean}</strong></div>
  <div class="kpi"><span>الوسيط</span><strong>${summary.smallGroupRedacted ? "محجوب (< 5)" : summary.median}</strong></div>
  <div class="kpi"><span>نسبة الإتقان (≥60%)</span><strong>${summary.passRate}%</strong></div>
</div>
${tierSection}
<script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 180); });</script>
</body></html>`);
    win.document.close();
  };

  return (
    <section dir="rtl" className="rounded-3xl border border-teal-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <BarChart3 className="h-6 w-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                أداة مجانية بلا تسجيل
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                <ShieldCheck className="h-3 w-3 text-teal-700" />
                تحليل محلي داخل المتصفح 100%
              </span>
            </div>
            <h2 className="text-lg font-black text-slate-950" style={{ fontFamily: "'Tajawal', sans-serif" }}>
              محلل درجات Excel (.xlsx) و CSV الفوري
            </h2>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setFileName("عينة-درجات.csv");
            setRawCsv(SAMPLE_CSV);
            setMaxScoreInput("20");
            const rows = parseDelimitedRowsLocally(SAMPLE_CSV);
            setSummary(analyzeGradeRows(rows, 20));
            setError(null);
          }}
        >
          <Sparkles className="ml-1.5 h-3.5 w-3.5" />
          تجربة بعينة جاهزة
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-teal-300 bg-teal-50/40 px-4 py-3 text-xs font-bold text-teal-900 hover:bg-teal-50 md:col-span-2">
          <Upload className="h-4 w-4 shrink-0" />
          <span className="truncate">
            {fileName ? `تم تحميل: ${fileName}` : "ارفع ملف كشف درجات Excel (.xlsx) أو CSV (لا يُرفع للخادم)"}
          </span>
          <input type="file" accept=".xlsx,.csv,.txt" onChange={handleFileUpload} className="sr-only" />
        </label>
        <div>
          <label className="mb-1 block text-[11px] font-bold text-slate-600">الدرجة العظمى (اختياري — تُكتشف تلقائياً)</label>
          <input
            type="number"
            min={1}
            max={1000}
            value={maxScoreInput}
            onChange={e => setMaxScoreInput(e.target.value)}
            placeholder="مثال: 20 أو 100"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="mt-3">
        <textarea
          rows={3}
          value={rawCsv}
          onChange={e => setRawCsv(e.target.value)}
          placeholder="أو الصق أعمدة الدرجات مباشرة (يدعم الأرقام العربية ٠-٩ وكلمة غائب)..."
          className="w-full rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 text-xs focus:border-teal-500 focus:outline-none"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            يدعم ملفات نظام نور وكشوف Excel مباشرة دون رفع أي بيانات طلابية للإنترنت.
          </span>
          <Button type="button" size="sm" variant="outline" onClick={handleAnalyzePaste} disabled={!rawCsv.trim()}>
            <FileSpreadsheet className="ml-1.5 h-3.5 w-3.5" />
            تحليل النص الملصق
          </Button>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
          {error}
        </p>
      )}

      {summary && (
        <div className="mt-5 space-y-4 border-t border-slate-100 pt-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
              <div className="text-[11px] text-slate-500">عدد المختبرين</div>
              <div className="text-xl font-black text-slate-900">{summary.count}</div>
            </div>
            <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-center">
              <div className="text-[11px] text-teal-800">المتوسط الحسابي</div>
              <div className="text-xl font-black text-teal-800">{summary.mean} / {summary.maxScore}</div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
              <div className="text-[11px] text-slate-500">الوسيط</div>
              <div className="text-xl font-black text-slate-900">
                {summary.smallGroupRedacted ? "محجوب (< 5)" : summary.median}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-center">
              <div className="text-[11px] text-emerald-800">نسبة الإتقان (≥60%)</div>
              <div className="text-xl font-black text-emerald-700">{summary.passRate}%</div>
            </div>
          </div>

          {summary.smallGroupRedacted ? (
            <div
              role="note"
              data-testid="free-analyzer-small-group-notice"
              className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-950"
            >
              {summary.smallGroupNoticeAr}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-3">
                <h3 className="mb-2 text-xs font-bold text-slate-800">توزيع الدرجات حسب النسبة المئوية</h3>
                <div className="h-44 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={summary.displayDistributionBuckets}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="range" tick={{ fontSize: 10 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="count" name="عدد الطلاب" fill="#0f766e" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                <h3 className="text-xs font-bold text-slate-800">مستويات الإتقان (عمود: {summary.detectedScoreColumn})</h3>
                {summary.displayMasteryTiers.map(tier => (
                  <div key={tier.key} className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs border border-slate-100">
                    <span className="font-semibold text-slate-700">{tier.label}</span>
                    <span className="font-black text-teal-800">{tier.count} ({tier.percent}%)</span>
                  </div>
                ))}
                {summary.excludedCount > 0 && (
                  <p className="text-[11px] text-slate-500">
                    تم استبعاد {summary.excludedCount} سجل (غياب أو خلية فارغة) تلقائياً دون التأثير على المتوسط.
                  </p>
                )}
              </div>
            </div>
          )}

          <VoiceGradeReader
            rows={summary.records.map((r, idx) => ({
              id: `${idx}-${r.studentLabel}`,
              label: r.studentLabel,
              score: r.score,
            }))}
            maxScore={summary.maxScore}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-amber-50/80 p-3.5">
            <Button type="button" size="sm" variant="outline" onClick={handlePrintA4}>
              <Printer className="ml-1.5 h-4 w-4" />
              طباعة التقرير التحليلي A4
            </Button>
            <Button type="button" size="sm" onClick={onSaveCta}>
              احفظ التحليل في حسابك السحابي
              <ArrowLeft className="mr-1.5 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

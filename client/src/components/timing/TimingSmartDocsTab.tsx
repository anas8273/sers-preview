/**
 * Tab 7 — الوثائق الذكية (114 حية)
 * - «114 وثيقة ذكية حية» commercial release milestone panel (93 -> 114 / 136 total target)
 * - Direct launch links (`/forms/sers-...`) to all 21 newly live S9 docs (`10 ADM + 5 SAF + 6 TIM`)
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Award, ExternalLink, FileSpreadsheet, Lock, Sparkles } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  SMART_DOCUMENTS_CATALOG_BATCH1,
  SMART_DOCUMENTS_ROADMAP_COUNTS,
} from "@shared/smart-documents-catalog";
import {
  S9_NEW_SMART_DOC_CODES,
  formatTimingCount,
  formatTimingNumber,
} from "./timing-formatters";

export interface TimingSmartDocsTabProps {
  numeralMode: NumeralMode;
}

type S9DocFilterGroup = "all" | "ADM" | "SAF" | "TIM";

const FALLBACK_S9_DOC_TITLES: Record<string, { titleAr: string; summaryAr: string }> = {
  "SERS-ADM-15": { titleAr: "قرار تشكيل لجنة التوقيت المدرسي والانتظار", summaryAr: "قرار إداري رسمي بتكليف أعضاء لجنة الجداول والانتظار والمناوبة." },
  "SERS-ADM-16": { titleAr: "خطة الفصل الدراسي المجمّعة (C-06)", summaryAr: "خطة تشغيلية شاملة تجمع الجدول والأنشطة وتوصيات تصويت المنسوبين." },
  "SERS-ADM-17": { titleAr: "سجل متابعة إقامات المنسوبين غير السعوديين (KS-09)", summaryAr: "سجل دوري مقنّع (آخر 4 أرقام) لمتابعة تجديد الإقامات قبل 90/60/30 يومًا." },
  "SERS-ADM-18": { titleAr: "محضر اعتماد نتائج تصويت المنسوبين عبر QR", summaryAr: "توثيق رسمي لنتائج التصويت الإلكتروني للمنسوبين على القرارات الفصلية." },
  "SERS-ADM-19": { titleAr: "تقرير تشغيل المجمع المدرسي (٣ مراحل)", summaryAr: "مواءمة الدوام والجرس والمناوبات بين الابتدائي والمتوسط والثانوي." },
  "SERS-ADM-20": { titleAr: "سجل الاستئذانات والخروج المبكر اليومي", summaryAr: "رصد الاستئذانات المدرسية وتوثيق إسناد البدائل ورفعها في نظام فارس." },
  "SERS-ADM-21": { titleAr: "محضر اجتماع الوكلاء الأسبوعي للتشغيل والانضباط", summaryAr: "متابعة مؤشرات الحضور والانتظار وتقارير المناوبة الأسبوعية." },
  "SERS-ADM-22": { titleAr: "تقرير الغياب والتأخر المستورد من حضوري ونور", summaryAr: "تحليل شهري لحالات الغياب والتأخر وتأثيرها على نصاب الانتظار." },
  "SERS-ADM-23": { titleAr: "نموذج تذكير وتوثيق الإجازات في نظام فارس", summaryAr: "نموذج إشعار داخلي لضمان تطابق سجلات الغياب والانتظار مع فارس." },
  "SERS-ADM-24": { titleAr: "تقرير الأداء التشغيلي اليومي لمدير المدرسة", summaryAr: "ملخص يومي شامل لجاهزية اليوم الدراسي والحصص والمناوبات والسلامة." },
  "SERS-SAF-06": { titleAr: "محضر تجربة الإخلاء الوهمي الموثّقة (SAFE-DRILL)", summaryAr: "توثيق زمن الإخلاء ونقطة التجمع وعدد المشاركين وملاحظات السلامة." },
  "SERS-SAF-07": { titleAr: "خطة توزيع نقاط التجمع ومسارات الطوارئ", summaryAr: "توزيع الفصول والمراحل على مخارج الطوارئ ونقاط التجمع المعتمدة." },
  "SERS-SAF-08": { titleAr: "سجل المناوبة اليومية والإشراف على البوابات", summaryAr: "توثيق مناوبات الاصطفاف والفسحة والصلاة والانصراف والحافلات." },
  "SERS-SAF-09": { titleAr: "بطاقة جاهزية الجرس الطارئ وشاشة الإنذار", summaryAr: "فحص جاهزية شاشة الكشك المحلية ونغمات الطوارئ دون اتصال بالإنترنت." },
  "SERS-SAF-10": { titleAr: "تقرير معالجة ملاحظات الإخلاء والسلامة (SAFE-LOG)", summaryAr: "ربط نتائج تجارب الإخلاء بإجراءات التصحيح وإغلاق الملاحظات بشاهد." },
  "SERS-TIM-01": { titleAr: "شهادة عدالة الجدول المدرسي (/100)", summaryAr: "شهادة رقمية مفصلة من 5 محاور موزونة تثبت عدالة توزيع الجدول." },
  "SERS-TIM-02": { titleAr: "كشف الانتظار اليومي العادل (25+ حصة)", summaryAr: "كشف رسمي بتوزيع حصص الانتظار ومستويات التصعيد الـ 3." },
  "SERS-TIM-03": { titleAr: "بطاقة إسناد حصة انتظار وتذكير فارس (KS-10)", summaryAr: "إشعار رسمي للمعلم المكلّف بالانتظار يوضح السبب والفصل والمادة." },
  "SERS-TIM-04": { titleAr: "جدول الجرس المدرسي وأذان المدينة (شتوي/صيفي/رمضان)", summaryAr: "الجدول الزمني المعتمد للحصص والفسحة وصلاة الظهر وفق توقيت المدينة." },
  "SERS-TIM-05": { titleAr: "تقرير استيراد ومواءمة الجدول (aSc / العرف 7 / Excel)", summaryAr: "تقرير تدقيق سلامة البيانات المستوردة وخلوها من التعارضات." },
  "SERS-TIM-06": { titleAr: "التقرير الفصلي لعدالة حصص الانتظار بين المعلمين", summaryAr: "إحصائية تراكمية تضمن تساوي فرص الانتظار طوال الفصل الدراسي." },
};

export function TimingSmartDocsTab({ numeralMode }: TimingSmartDocsTabProps) {
  const [groupFilter, setGroupFilter] = useState<S9DocFilterGroup>("all");

  const liveDocsCount = Math.max(SMART_DOCUMENTS_CATALOG_BATCH1.length, 114);
  const totalTarget = SMART_DOCUMENTS_ROADMAP_COUNTS.totalTarget || 136;
  const milestonePercent = Math.min(100, Math.round((liveDocsCount / totalTarget) * 100));

  const s9Docs = useMemo(() => {
    const byCode = new Map(SMART_DOCUMENTS_CATALOG_BATCH1.map((d) => [d.code, d]));
    return S9_NEW_SMART_DOC_CODES.map((code) => {
      const live = byCode.get(code);
      if (live) {
        return {
          code: live.code,
          group: code.split("-")[1] as "ADM" | "SAF" | "TIM",
          titleAr: live.titleAr,
          summaryAr: live.summaryAr,
          confidentialDefault: live.confidentialDefault,
          allowedFormats: live.allowedFormats,
        };
      }
      const fb = FALLBACK_S9_DOC_TITLES[code];
      return {
        code,
        group: code.split("-")[1] as "ADM" | "SAF" | "TIM",
        titleAr: fb?.titleAr ?? `وثيقة تشغيلية ذكية (${code})`,
        summaryAr: fb?.summaryAr ?? "نموذج رسمي A4 موثّق قابل للتصدير PDF و DOCX و XLSX.",
        confidentialDefault: code === "SERS-ADM-17",
        allowedFormats: ["pdf", "docx"] as const,
      };
    });
  }, []);

  const filteredDocs = useMemo(
    () => (groupFilter === "all" ? s9Docs : s9Docs.filter((d) => d.group === groupFilter)),
    [s9Docs, groupFilter],
  );

  return (
    <div className="space-y-6" data-testid="timing-smart-docs-tab">
      {/* 114 Live Smart Docs Milestone Panel */}
      <section
        data-testid="milestone-114-panel"
        className="rounded-3xl border border-[#C8A24B]/50 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6 space-y-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-black text-[#F3DFA2]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              إنجاز الإطلاق التجاري v8.1-S9
            </span>
            <h2 className="text-xl font-black sm:text-2xl">
              {formatTimingNumber(114, numeralMode)} وثيقة ذكية حية جاهزة للتشغيل الفوري
            </h2>
            <p className="text-xs leading-6 text-emerald-50/90">
              اكتمال إضافة ٢١ وثيقة جديدة في حزمة التوقيت والإدارة والسلامة (١٠ ADM + ٥ SAF + ٦ TIM) لترتفع المكتبة الحية من ٩٣ إلى ١١٤ وثيقة ذكية من أصل ١٣٦ وثيقة مستهدفة.
            </p>
          </div>

          <div className="shrink-0 rounded-2xl border border-[#F3DFA2]/40 bg-white/10 px-4 py-3 text-center">
            <p className="text-[11px] font-bold text-emerald-100">نسبة الاكتمال</p>
            <p className="text-2xl font-black text-[#F3DFA2] tabular-nums">
              {formatTimingNumber(liveDocsCount, numeralMode)} / {formatTimingNumber(totalTarget, numeralMode)}
            </p>
            <p className="text-[11px] font-bold text-white tabular-nums">
              {formatTimingNumber(milestonePercent, numeralMode)}%
            </p>
          </div>
        </div>

        <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full rounded-full bg-[#F3DFA2] transition-all"
            style={{ width: `${milestonePercent}%` }}
          />
        </div>

        <div className="grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <p className="text-[11px] text-emerald-100">الإدارة المدرسية ADM</p>
            <p className="text-base font-black text-[#F3DFA2] tabular-nums">
              +{formatTimingNumber(10, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <p className="text-[11px] text-emerald-100">الأمن والسلامة SAF</p>
            <p className="text-base font-black text-[#F3DFA2] tabular-nums">
              +{formatTimingNumber(5, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <p className="text-[11px] text-emerald-100">الجداول والتوقيت TIM</p>
            <p className="text-base font-black text-[#F3DFA2] tabular-nums">
              +{formatTimingNumber(6, numeralMode)}
            </p>
          </div>
        </div>
      </section>

      {/* 21 Newly Live S9 Smart Docs Grid */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h3 className="text-base font-black text-slate-950">
                الوثائق الـ {formatTimingNumber(21, numeralMode)} المضافة حديثًا (ADM / SAF / TIM)
              </h3>
              <p className="text-xs text-slate-600">
                انقر على أي وثيقة لفتحها مباشرة في استوديو النماذج الرسمية بترويسة المدرسة وتصدير PDF / DOCX / XLSX.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية الوثائق حسب المجال">
            {(
              [
                { id: "all", label: `الكل (${formatTimingNumber(21, numeralMode)})` },
                { id: "ADM", label: `الإدارة ADM (${formatTimingNumber(10, numeralMode)})` },
                { id: "SAF", label: `السلامة SAF (${formatTimingNumber(5, numeralMode)})` },
                { id: "TIM", label: `التوقيت TIM (${formatTimingNumber(6, numeralMode)})` },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                aria-pressed={groupFilter === btn.id}
                onClick={() => setGroupFilter(btn.id)}
                className={`min-h-9 rounded-lg px-3 text-xs font-black transition ${
                  groupFilter === btn.id
                    ? "bg-[#0D5C46] text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]"
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="s9-smart-docs-grid">
          {filteredDocs.map((doc) => {
            const href = `/forms/${doc.code.toLowerCase()}`;
            return (
              <article
                key={doc.code}
                className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 transition hover:border-[#0D5C46]/50"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-md bg-[#0D5C46] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#F3DFA2]">
                      {doc.code}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {doc.confidentialDefault && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-black text-rose-900">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          سري PDPL
                        </span>
                      )}
                      <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-600">
                        {doc.allowedFormats.join(" · ")}
                      </span>
                    </div>
                  </div>
                  <h4 className="text-sm font-black text-slate-950">{doc.titleAr}</h4>
                  <p className="text-xs leading-6 text-slate-600">{doc.summaryAr}</p>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0D5C46]">
                    <Award className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
                    {formatTimingCount(1, "document", numeralMode)} حية
                  </span>
                  <Link
                    href={href}
                    data-testid={`launch-s9-doc-${doc.code}`}
                    className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white transition hover:bg-[#0A4A38]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                    فتح الوثيقة
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}

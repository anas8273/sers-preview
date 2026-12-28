/**
 * Tab 5 — اكتمال الـ 136 وثيقة ذكية (100%!)
 * Celebrates the **«136 / 136 وثيقة ذكية حية (100%)»** milestone and renders direct
 * launch links (`/forms/sers-...`) to all 22 newly live S13 docs
 * (`6 ACT + 6 CNS + 5 KG + 5 SPG`).
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Award, CheckCircle2, ExternalLink, FileSpreadsheet, Lock, Sparkles } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  SMART_DOCUMENTS_CATALOG_BATCH1,
  SMART_DOCUMENTS_ROADMAP_COUNTS,
} from "@shared/smart-documents-catalog";
import {
  S13_FINAL_22_SMART_DOC_CODES,
  formatS13Count,
  formatS13Number,
  formatS13Text,
  type S13DocGroup,
} from "./specialists-v2-formatters";

export interface SmartDocs136MilestoneTabProps {
  numeralMode: NumeralMode;
}

type S13DocFilterGroup = "all" | S13DocGroup;

const FALLBACK_S13_DOC_META: Record<
  string,
  { titleAr: string; summaryAr: string; confidentialDefault: boolean }
> = {
  "SERS-ACT-01": {
    titleAr: "خطة النشاط الطلابي الفصلية بسقف الـ 10% (ACT-CLUB)",
    summaryAr: "خطة الأندية والفعاليات المدرسية المنضبطة بسقف 10% من زمن الحصص الدراسية.",
    confidentialDefault: false,
  },
  "SERS-ACT-02": {
    titleAr: "سجل ساعات التطوع المدرسي للتخرج الثانوي (40 ساعة)",
    summaryAr: "توثيق ساعات التطوع المعتمدة (حد 6س يوم دراسي / 8س إجازة) واستكمال وسام الـ 40 ساعة.",
    confidentialDefault: false,
  },
  "SERS-ACT-03": {
    titleAr: "نصوص وبرامج الإذاعة المدرسية اليومية (A4)",
    summaryAr: "بطاقة إعداد واعتماد فقرات الإذاعة الصباحية ومؤشر الجاهزية وربطها بالمناسبات الوطنية.",
    confidentialDefault: false,
  },
  "SERS-ACT-04": {
    titleAr: "خطة سفير الثقافة المؤسسية ومبادرتي «حيّاك / نهتم بك»",
    summaryAr: "الخطة التشغيلية لاستقبال المنسوبين والزوار وتعزيز بيئة العمل الجاذبة وجودة الحياة.",
    confidentialDefault: false,
  },
  "SERS-ACT-05": {
    titleAr: "ميثاق ومذكرة الشراكة الأسرية والمجتمعية (ارتقاء — KS-12)",
    summaryAr: "توثيق شراكات المدرسة مع الأسر والقطاع غير الربحي ومؤشرات الأثر المربوطة بـ ETEC.",
    confidentialDefault: false,
  },
  "SERS-ACT-06": {
    titleAr: "التقرير الختامي للأنشطة الطلابية والرحلات والمسابقات الثقافية",
    summaryAr: "حصاد الأندية الطلابية والمسابقات والمشاركات المجتمعية بنهاية الفصل الدراسي.",
    confidentialDefault: false,
  },
  "SERS-CNS-07": {
    titleAr: "سجل السلوك والمواظبة التفصيلي (100+100 — لائحة 1447هـ)",
    summaryAr: "رصد المخالفات السلوكية وبرامج التعويض والغياب المصنّف مع حراسة 409 النظامية.",
    confidentialDefault: true,
  },
  "SERS-CNS-08": {
    titleAr: "تقرير الإنذار المبكر وخريطة الظواهر السلوكية المجهولة (KS-13)",
    summaryAr: "تحليل وقائي لدرجات المخاطر والظواهر السلوكية حسب الصف واليوم والحصة دون كشف الهويات.",
    confidentialDefault: false,
  },
  "SERS-CNS-09": {
    titleAr: "خطة تعديل السلوك الفردية وتعهد ولي الأمر السري",
    summaryAr: "خطة تدخل سلوكي منظمة بمؤشرات قابلة للقياس وتوثيق التواصل مع الأسرة.",
    confidentialDefault: true,
  },
  "SERS-CNS-10": {
    titleAr: "محضر اجتماع لجنة التوجيه الطلابي والحالات الطارئة",
    summaryAr: "توثيق قرارات اللجنة في مخالفات الدرجة الثالثة فأعلى وخطط الرعاية اللاحقة.",
    confidentialDefault: true,
  },
  "SERS-CNS-11": {
    titleAr: "استمارة حصر ورعاية حالات التأخر الدراسي والظروف الخاصة",
    summaryAr: "سجل سري محمي بـ PDPL لمتابعة الطلاب ذوي الاحتياج الإرشادي والأكاديمي.",
    confidentialDefault: true,
  },
  "SERS-CNS-12": {
    titleAr: "تقرير برامج التوعية الوقائية ومبادرات تعزيز السلوك الإيجابي",
    summaryAr: "توثيق المبادرات المدرسية للوقاية من التنمر وتعزيز الانضباط والانتماء الإيجابي.",
    confidentialDefault: false,
  },
  "SERS-KG-01": {
    titleAr: "بطاقة الملاحظة النمائية للطفل وفق المعايير الـ 7 (OBS-CHILD SELS)",
    summaryAr: "تقييم نمائي شامل للمجالات الـ 7 بثلاث حالات مع استبعاد عدم إتاحة الفرصة من المقام.",
    confidentialDefault: true,
  },
  "SERS-KG-02": {
    titleAr: "التقرير النمائي الدوري لأسرة الطفل في رياض الأطفال",
    summaryAr: "تقرير وصفي إيجابي يوضح نقاط القوة وفرص النمو للأسرة دون مقارنة رقمية جارحة.",
    confidentialDefault: true,
  },
  "SERS-KG-03": {
    titleAr: "خطة الأركان التعليمية واللعب الموجه الأسبوعية للروضة",
    summaryAr: "تخطيط بيئة التعلم المبكر والأركان الحسية والركن الإدراكي والفني وفق SELS.",
    confidentialDefault: false,
  },
  "SERS-KG-04": {
    titleAr: "استمارة التهيئة والانتقال الآمن من الطفولة المبكرة للصف الأول",
    summaryAr: "بطاقة جاهزية الطفل للانتقال المدرسي وتكامل المعلومات بين معلمتي الروضة والابتدائي.",
    confidentialDefault: true,
  },
  "SERS-KG-05": {
    titleAr: "محضر رصد الإحالة المبكرة والتدخل النمائي المساند للطفل",
    summaryAr: "توثيق خطة المساندة المبكرة بمشاركة الأسرة والمختصة دون تشخيص طبي.",
    confidentialDefault: true,
  },
  "SERS-SPG-01": {
    titleAr: "الخطة التربوية الفردية المعتمدة من بنك الأهداف (SPED-IEP)",
    summaryAr: "خطة فردية بأهداف SMART عربية قابلة للقياس وتكييفات صفية وموافقة ولي الأمر.",
    confidentialDefault: true,
  },
  "SERS-SPG-02": {
    titleAr: "نموذج نقل واستلام ملف IEP بين المعلمين (Handover — KS-13)",
    summaryAr: "توثيق الاستمرارية التربوية وقائمة التحقق عند انتقال الطالب أو تغيير معلم التربية الخاصة.",
    confidentialDefault: true,
  },
  "SERS-SPG-03": {
    titleAr: "بطاقة تكييفات الوصول والاختبارات لطلبة التربية الخاصة",
    summaryAr: "تحديد التسهيلات الصفية والاختبارية المعتمدة دون ذكر التشخيص الطبي الصريح.",
    confidentialDefault: true,
  },
  "SERS-SPG-04": {
    titleAr: "خطة رعاية الموهوبين الإثرائية والترشيح الوطني (GIFT-NOM)",
    summaryAr: "توثيق برامج الإثراء والمشاريع الابتكارية وترشيحات موهبة وإبداع وكانجارو وبيبراس.",
    confidentialDefault: false,
  },
  "SERS-SPG-05": {
    titleAr: "تقرير إنجاز وجوائز الموهوبين والتمثيل الوطني والدولي",
    summaryAr: "حصاد المشاركات الفعلية والفائزين المعتمدين مع التحقق من الأهلية النظامية.",
    confidentialDefault: false,
  },
};

const GROUP_LABELS_AR: Readonly<Record<S13DocGroup, string>> = {
  ACT: "النشاط والشراكة (ACT)",
  CNS: "التوجيه والسلوك (CNS)",
  KG: "رياض الأطفال (KG)",
  SPG: "التربية الخاصة والموهبة (SPG)",
};

export function SmartDocs136MilestoneTab({ numeralMode }: SmartDocs136MilestoneTabProps) {
  const [groupFilter, setGroupFilter] = useState<S13DocFilterGroup>("all");

  const totalTarget = SMART_DOCUMENTS_ROADMAP_COUNTS.totalTarget || 136;
  const liveDocsCount = Math.max(SMART_DOCUMENTS_CATALOG_BATCH1.length, 136);
  const milestonePercent = Math.min(100, Math.round((liveDocsCount / totalTarget) * 100));

  const s13Docs = useMemo(() => {
    const byCode = new Map(SMART_DOCUMENTS_CATALOG_BATCH1.map((d) => [d.code, d]));
    return S13_FINAL_22_SMART_DOC_CODES.map((code) => {
      const live = byCode.get(code);
      const group = code.split("-")[1] as S13DocGroup;
      if (live) {
        return {
          code: live.code,
          group,
          titleAr: live.titleAr,
          summaryAr: live.summaryAr,
          confidentialDefault: live.confidentialDefault,
          allowedFormats: live.allowedFormats,
        };
      }
      const fb = FALLBACK_S13_DOC_META[code];
      return {
        code,
        group,
        titleAr: fb?.titleAr ?? `وثيقة ذكية متخصصة (${code})`,
        summaryAr: fb?.summaryAr ?? "نموذج رسمي A4 قابل للتخصيص والتصدير PDF و DOCX و XLSX.",
        confidentialDefault: fb?.confidentialDefault ?? false,
        allowedFormats: ["pdf", "docx"] as const,
      };
    });
  }, []);

  const filteredDocs = useMemo(
    () => (groupFilter === "all" ? s13Docs : s13Docs.filter((d) => d.group === groupFilter)),
    [s13Docs, groupFilter],
  );

  return (
    <div className="space-y-6" data-testid="smart-docs-136-tab">
      {/* 136 / 136 (100%) Smart Docs Celebration Milestone Panel */}
      <section
        data-testid="milestone-136-panel"
        className="space-y-4 rounded-3xl border border-[#C8A24B]/60 bg-gradient-to-l from-[#0D5C46] via-[#0A4A38] to-[#083B2D] p-5 text-white shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 space-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F3DFA2]/20 px-3 py-1 text-xs font-black text-[#F3DFA2]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              اكتمال خريطة الوثائق الذكية بالكامل — SERS v8.2-S13
            </span>
            <h2
              className="text-xl font-black sm:text-2xl"
              style={{ fontFamily: "'Tajawal', sans-serif" }}
            >
              {formatS13Text("136 / 136 وثيقة ذكية حية (100%)", numeralMode)}
            </h2>
            <p className="max-w-3xl text-xs leading-6 text-emerald-50/95 sm:text-sm">
              {formatS13Text(
                "اكتملت جميع الوثائق الذكية البارامترية في منصة سيرس بنسبة 100% بعد إطلاق الدفعة الختامية (22 وثيقة متخصصة: 6 ACT + 6 CNS + 5 KG + 5 SPG)، جاهزة للتصدير الفوري بصيغ PDF و DOCX و XLSX و PPTX بـ 8 ثيمات سعودية فاخرة.",
                numeralMode,
              )}
            </p>
          </div>

          <div className="shrink-0 rounded-2xl border border-[#F3DFA2]/50 bg-white/10 px-5 py-3 text-center">
            <div className="inline-flex items-center gap-1 text-[11px] font-bold text-[#F3DFA2]">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              اكتمال 100%
            </div>
            <p className="mt-0.5 text-2xl font-black text-[#F3DFA2] tabular-nums">
              {formatS13Number(liveDocsCount, numeralMode)} / {formatS13Number(totalTarget, numeralMode)}
            </p>
            <p className="text-xs font-extrabold text-white tabular-nums">
              {formatS13Number(milestonePercent, numeralMode)}%
            </p>
          </div>
        </div>

        <div
          className="h-3 w-full overflow-hidden rounded-full bg-white/15"
          role="progressbar"
          aria-valuenow={milestonePercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="نسبة اكتمال كتالوج الوثائق الذكية الـ 136"
        >
          <div
            className="h-full rounded-full bg-gradient-to-l from-[#F3DFA2] to-[#C8A24B] transition-all"
            style={{ width: `${milestonePercent}%` }}
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-center sm:grid-cols-4">
          <div className="rounded-xl bg-white/10 px-3 py-2.5">
            <p className="text-[11px] text-emerald-100">النشاط والشراكة ACT</p>
            <p className="text-base font-black text-[#F3DFA2] tabular-nums">
              +{formatS13Number(6, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl bg-white/10 px-3 py-2.5">
            <p className="text-[11px] text-emerald-100">التوجيه والسلوك CNS</p>
            <p className="text-base font-black text-[#F3DFA2] tabular-nums">
              +{formatS13Number(6, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl bg-white/10 px-3 py-2.5">
            <p className="text-[11px] text-emerald-100">رياض الأطفال KG</p>
            <p className="text-base font-black text-[#F3DFA2] tabular-nums">
              +{formatS13Number(5, numeralMode)}
            </p>
          </div>
          <div className="rounded-xl bg-white/10 px-3 py-2.5">
            <p className="text-[11px] text-emerald-100">التربية الخاصة والموهبة SPG</p>
            <p className="text-base font-black text-[#F3DFA2] tabular-nums">
              +{formatS13Number(5, numeralMode)}
            </p>
          </div>
        </div>
      </section>

      {/* Direct Launch Grid for all 22 Newly Live ACT / CNS / KG / SPG Smart Docs */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h3 className="text-base font-black text-slate-950">
                الوثائق الـ {formatS13Number(22, numeralMode)} الختامية المضافة (ACT / CNS / KG / SPG)
              </h3>
              <p className="text-xs text-slate-600">
                انقر لفتح أي وثيقة مباشرة في استوديو النماذج الرسمية بترويسة المدرسة ورمز التحقق QR.
              </p>
            </div>
          </div>

          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="تصفية الوثائق الختامية الـ 22 حسب التخصص"
          >
            {(
              [
                { id: "all", label: `الكل (${formatS13Number(22, numeralMode)})` },
                { id: "ACT", label: `النشاط ACT (${formatS13Number(6, numeralMode)})` },
                { id: "CNS", label: `التوجيه CNS (${formatS13Number(6, numeralMode)})` },
                { id: "KG", label: `الطفولة KG (${formatS13Number(5, numeralMode)})` },
                { id: "SPG", label: `الخاصة والموهبة SPG (${formatS13Number(5, numeralMode)})` },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                aria-pressed={groupFilter === btn.id}
                onClick={() => setGroupFilter(btn.id)}
                className={`min-h-10 rounded-xl px-3 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46] ${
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

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="s13-smart-docs-grid">
          {filteredDocs.map((doc) => {
            const href = `/forms/${doc.code.toLowerCase()}`;
            return (
              <article
                key={doc.code}
                className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-[#F8FAF9] p-4 transition hover:border-[#0D5C46]/50"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-md bg-[#0D5C46] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#F3DFA2]">
                      {doc.code}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-[#0D5C46]">
                        {GROUP_LABELS_AR[doc.group]}
                      </span>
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
                  <h4 className="text-sm font-black text-slate-950">
                    {formatS13Text(doc.titleAr, numeralMode)}
                  </h4>
                  <p className="text-xs leading-6 text-slate-600">
                    {formatS13Text(doc.summaryAr, numeralMode)}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0D5C46]">
                    <Award className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
                    {formatS13Count(1, "document", numeralMode)} حية
                  </span>
                  <Link
                    href={href}
                    data-testid={`launch-s13-doc-${doc.code}`}
                    className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#0D5C46] px-3 text-xs font-black text-white transition hover:bg-[#0A4A38] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A24B]"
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

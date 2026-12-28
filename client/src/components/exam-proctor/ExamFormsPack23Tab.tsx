/**
 * SERS v8.2-S12 — EXAM-PROCTOR Tab 3: حزمة الـ 23 نموذجًا PDF (`EXM-01..EXM-23`)
 *
 * Searchable & category-filterable grid of all 23 official Saudi exam committee forms
 * with 1-click live A4 PDF download wired to `trpc.examProctor.exportExamFormPdf`.
 */
import { useMemo, useState } from "react";
import { Download, FileText, Filter, Search, ShieldCheck } from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import type { ExamFormCategory, ExamFormCode } from "@shared/exam-proctor-contracts";
import {
  EXAM_FORMS_PACK_23,
  EXAM_FORM_CATEGORIES,
  EXAM_FORM_CATEGORY_BADGES,
  EXAM_FORM_CATEGORY_LABELS_AR,
  formatExamCount,
  formatExamNumber,
  formatExamText,
} from "./exam-proctor-formatters";
import type { ExamCommitteeView } from "./exam-proctor-ui-types";

export interface ExamFormsPack23TabProps {
  sessionId: number | null;
  committees: readonly ExamCommitteeView[];
  numeralMode: NumeralMode;
  downloadingFormCode: ExamFormCode | null;
  onDownloadFormPdf: (formCode: ExamFormCode, committeeId?: number) => void;
}

export function ExamFormsPack23Tab({
  sessionId,
  committees,
  numeralMode,
  downloadingFormCode,
  onDownloadFormPdf,
}: ExamFormsPack23TabProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<ExamFormCategory | "all">("all");
  const [selectedCommitteeId, setSelectedCommitteeId] = useState<number | undefined>(undefined);

  const filteredForms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return EXAM_FORMS_PACK_23.filter((form) => {
      if (selectedCategory !== "all" && form.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        form.code.toLowerCase().includes(q) ||
        form.titleAr.toLowerCase().includes(q) ||
        form.descriptionAr.toLowerCase().includes(q) ||
        form.categoryLabelAr.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, selectedCategory]);

  return (
    <section
      data-testid="exam-forms-pack-23-tab"
      className="space-y-4"
      aria-label="حزمة الـ 23 نموذجًا رسميًا لاختبارات المدرسة"
    >
      {/* Search & Category Filter Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-black text-slate-950">
              حزمة الـ {formatExamNumber(23, numeralMode)} نموذجًا رسميًا للجان الاختبارات (PDF A4)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              نماذج التهيئة، التشغيل اليومي، الكنترول والتصحيح، وحوكمة 2026 — بترويسة تجارية نظيفة وجاهزة للطباعة والاعتماد الفوري.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-[#0D5C46] md:self-center">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            عرض {formatExamCount(filteredForms.length, "form", numeralMode)} من{" "}
            {formatExamNumber(EXAM_FORMS_PACK_23.length, numeralMode)}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-3">
          <label className="relative block md:col-span-2">
            <span className="sr-only">ابحث في نماذج الاختبارات</span>
            <Search
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              data-testid="exam-forms-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث بالرمز (EXM-01..23) أو اسم النموذج (مثال: مظاريف، قرابة، مناداة)..."
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white pr-9 pl-3 text-xs text-slate-900 focus:border-[#0D5C46] focus:outline-none"
            />
          </label>

          <label className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700">
            <Filter className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <select
              aria-label="تخصيص لجنة لملف PDF"
              value={selectedCommitteeId ?? ""}
              onChange={(e) =>
                setSelectedCommitteeId(e.target.value ? Number(e.target.value) : undefined)
              }
              className="min-h-10 w-full bg-transparent text-xs font-bold text-slate-900 focus:outline-none"
            >
              <option value="">كافة اللجان (ملف شامل)</option>
              {committees.map((c) => (
                <option key={c.id} value={c.id}>
                  تخصيص: {c.nameAr}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Category filter pills */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory("all")}
            className={`min-h-9 rounded-full border px-3 text-xs font-bold transition ${
              selectedCategory === "all"
                ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]/50"
            }`}
          >
            الكل ({formatExamNumber(EXAM_FORMS_PACK_23.length, numeralMode)})
          </button>
          {EXAM_FORM_CATEGORIES.map((cat) => {
            const count = EXAM_FORMS_PACK_23.filter((f) => f.category === cat).length;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-9 rounded-full border px-3 text-xs font-bold transition ${
                  active
                    ? "border-[#0D5C46] bg-[#0D5C46] text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#0D5C46]/50"
                }`}
              >
                {formatExamText(EXAM_FORM_CATEGORY_LABELS_AR[cat], numeralMode)} (
                {formatExamNumber(count, numeralMode)})
              </button>
            );
          })}
        </div>
      </div>

      {/* 23 Forms Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filteredForms.map((form) => {
          const isDownloading = downloadingFormCode === form.code;
          return (
            <article
              key={form.code}
              data-testid={`exam-form-card-${form.code}`}
              className="flex min-w-0 flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-[#0D5C46]/50 hover:shadow-sm"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-lg bg-[#0D5C46] px-2 py-0.5 text-[11px] font-black text-[#F3DFA2]">
                    <FileText className="h-3 w-3" aria-hidden="true" />
                    {form.code}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${EXAM_FORM_CATEGORY_BADGES[form.category]}`}
                  >
                    {formatExamText(form.categoryLabelAr, numeralMode)}
                  </span>
                </div>

                <h3 className="mt-2.5 text-sm font-black leading-snug text-slate-950">
                  {formatExamText(form.titleAr, numeralMode)}
                </h3>
                <p className="mt-1.5 text-xs leading-6 text-slate-600">
                  {formatExamText(form.descriptionAr, numeralMode)}
                </p>

                <p className="mt-2 text-[11px] font-bold text-slate-500">
                  الموقعون المعتمدون: {form.requiredSignersAr.join(" · ")}
                </p>
              </div>

              <button
                type="button"
                disabled={!sessionId || isDownloading}
                data-testid={`download-exam-form-${form.code}`}
                onClick={() => onDownloadFormPdf(form.code, selectedCommitteeId)}
                className="mt-4 inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-[#0D5C46] bg-emerald-50/70 px-3 text-xs font-black text-[#0D5C46] transition hover:bg-[#0D5C46] hover:text-white disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {isDownloading ? "جارٍ توليد PDF..." : "تحميل النموذج PDF (A4)"}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Tab 5 — الوثائق الـ 10 وشواهد التربية البدنية (`PE-SPORTS` & `SERS-SUP-01..10`)
 * - Direct launch links (`/forms/sers-sup-01` .. `/forms/sers-sup-10`) to all 10 live SUP/PE smart docs
 * - MoE PE Teacher Performance Standards readiness table (`PE_TEACHER_STANDARD_LINKS`)
 */
import { useMemo } from "react";
import { Link } from "wouter";
import {
  Award,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Lock,
  Sparkles,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PE_SMART_DOC_CODES,
  PE_TEACHER_STANDARD_LINKS,
} from "@shared/pe-sports-contracts";
import { SMART_DOCUMENTS_CATALOG_BATCH1 } from "@shared/smart-documents-catalog";
import {
  formatPeCount,
  formatPeNumber,
  formatPePercent,
} from "./pe-formatters";
import type { PeStandardReadinessView } from "./pe-ui-types";

export interface PeDocsStandardsTabProps {
  standardsReadiness: PeStandardReadinessView[];
  numeralMode: NumeralMode;
}

export function PeDocsStandardsTab({
  standardsReadiness,
  numeralMode,
}: PeDocsStandardsTabProps) {
  const peSmartDocs = useMemo(() => {
    const codeSet = new Set<string>(PE_SMART_DOC_CODES);
    const liveCatalogDocs = SMART_DOCUMENTS_CATALOG_BATCH1.filter(
      (doc) => codeSet.has(doc.code) || doc.code.startsWith("SERS-SUP-"),
    ).sort((a, b) => a.code.localeCompare(b.code));

    if (liveCatalogDocs.length >= PE_SMART_DOC_CODES.length) {
      return liveCatalogDocs.map((doc) => ({
        code: doc.code,
        titleAr: doc.titleAr,
        summaryAr: doc.summaryAr,
        confidentialDefault: doc.confidentialDefault,
        allowedFormats: doc.allowedFormats,
        moeCriteria: doc.moeCriteria,
      }));
    }

    // Fallback ensures all 10 SERS-SUP-01..10 launch links remain deterministic even before catalog hydration
    const byCode = new Map(liveCatalogDocs.map((d) => [d.code, d]));
    return PE_SMART_DOC_CODES.map((code, idx) => {
      const found = byCode.get(code);
      if (found) {
        return {
          code: found.code,
          titleAr: found.titleAr,
          summaryAr: found.summaryAr,
          confidentialDefault: found.confidentialDefault,
          allowedFormats: found.allowedFormats,
          moeCriteria: found.moeCriteria,
        };
      }
      return {
        code,
        titleAr: `وثيقة التربية البدنية والخدمات المساندة (${idx + 1})`,
        summaryAr: "نموذج رسمي A4 موثّق للتربية البدنية والرياضة المدرسية قابل للتصدير PDF و Word.",
        confidentialDefault: false,
        allowedFormats: ["pdf", "docx"] as const,
        moeCriteria: ["SA-TEACHER-PERF-07"] as const,
      };
    });
  }, []);

  const mergedStandards: PeStandardReadinessView[] = useMemo(() => {
    const byCode = new Map(standardsReadiness.map((s) => [s.standardCode, s]));
    return PE_TEACHER_STANDARD_LINKS.map((def) => {
      const live = byCode.get(def.standardCode);
      return (
        live ?? {
          standardCode: def.standardCode,
          titleAr: def.titleAr,
          weightPercent: def.weightPercent,
          evidenceSourceAr: def.evidenceSourceAr,
          linkedDocCodes: def.linkedDocCodes,
          evidenceCount: 0,
          isReady: false,
        }
      );
    });
  }, [standardsReadiness]);

  const readyCount = mergedStandards.filter((s) => s.isReady).length;

  return (
    <div className="space-y-6" data-testid="pe-docs-standards-tab">
      {/* 10 Live SERS-SUP-* Smart Documents */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                الوثائق الذكية الـ {formatPeNumber(peSmartDocs.length, numeralMode)} للتربية البدنية والخدمات المساندة (SERS-SUP)
              </h2>
              <p className="text-xs text-slate-600">
                إطلاق مباشر لكل وثيقة داخل استوديو النماذج الرسمية بترويسة المدرسة وتصدير PDF و DOCX و XLSX.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-900">
            {formatPeCount(peSmartDocs.length, "document", numeralMode)} حية
          </span>
        </div>

        <div
          className="grid grid-cols-1 gap-3 md:grid-cols-2"
          data-testid="sers-sup-smart-docs-grid"
        >
          {peSmartDocs.map((doc) => {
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
                  <h3 className="text-sm font-black text-slate-950">{doc.titleAr}</h3>
                  <p className="text-xs leading-6 text-slate-600">{doc.summaryAr}</p>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5">
                  <div className="flex flex-wrap gap-1">
                    {doc.moeCriteria.slice(0, 2).map((c) => (
                      <span
                        key={c}
                        className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-900"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                  <Link
                    href={href}
                    data-testid={`launch-pe-doc-${doc.code}`}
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

      {/* PE Teacher Standards Readiness Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                جاهزية شواهد معايير الأداء الوظيفي لمعلم التربية البدنية
              </h2>
              <p className="text-xs text-slate-600">
                ربط تلقائي بين إنجازات الدوري والأدوار الآمنة واللياقة بلا تنمر وعهدة PE-INV ومعايير بطاقة الأداء الوظيفي.
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#C8A24B]/50 bg-amber-50 px-3 py-1 text-xs font-black text-amber-950">
            <Sparkles className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
            جاهز: {formatPeNumber(readyCount, numeralMode)} / {formatPeNumber(mergedStandards.length, numeralMode)}
          </span>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-label="جدول جاهزية معايير الأداء الوظيفي للتربية البدنية"
          className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D5C46]"
        >
          <table
            className="w-full min-w-[680px] border-collapse text-right text-xs"
            data-testid="pe-standards-table"
          >
            <caption className="sr-only">معايير الأداء الوظيفي المرتبطة بوحدة التربية البدنية والوثائق الذكية</caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr className="border-b border-slate-200">
                <th scope="col" className="px-3 py-2.5 font-black">المعيار والوزن</th>
                <th scope="col" className="px-3 py-2.5 font-black">مصدر الشاهد الآلي</th>
                <th scope="col" className="px-3 py-2.5 font-black">الوثائق المرتبطة</th>
                <th scope="col" className="px-3 py-2.5 font-black">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mergedStandards.map((std) => (
                <tr key={std.standardCode} className="hover:bg-slate-50/70">
                  <th scope="row" className="px-3 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-black text-slate-950">{std.titleAr}</span>
                      <span className="rounded-full bg-[#0D5C46]/10 px-2 py-0.5 text-[11px] font-black text-[#0D5C46]">
                        {formatPePercent(std.weightPercent, numeralMode)}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500">{std.standardCode}</p>
                  </th>
                  <td className="px-3 py-3 leading-6 text-slate-700">{std.evidenceSourceAr}</td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1">
                      {std.linkedDocCodes.map((code) => (
                        <Link
                          key={code}
                          href={`/forms/${code.toLowerCase()}`}
                          className="rounded border border-emerald-200 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-[#0D5C46] hover:bg-emerald-50"
                        >
                          {code}
                        </Link>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-black ${
                        std.isReady
                          ? "bg-emerald-100 text-emerald-950"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {std.isReady && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
                      {std.isReady
                        ? `جاهز (${formatPeNumber(std.evidenceCount, numeralMode)})`
                        : "بانتظار الشواهد"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

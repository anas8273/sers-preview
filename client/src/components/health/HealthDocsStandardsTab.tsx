/**
 * Tab 7 — الوثائق الـ 14 وشواهد المعايير الـ 14
 * - Direct launch links (`/forms/sers-hlt-01` .. `/forms/sers-hlt-14`) to all 14 live SERS-HLT-* smart docs
 * - 14 ETEC / MoE Health Counselor performance standards readiness table (`REF003` p. 29, 100% weight)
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
import { HEALTH_14_STANDARD_LINKS } from "@shared/school-health-contracts";
import { SMART_DOCUMENTS_CATALOG_BATCH1 } from "@shared/smart-documents-catalog";
import {
  formatHealthCount,
  formatHealthNumber,
  formatHealthPercent,
} from "./health-formatters";
import type { HealthStandardReadinessView } from "./health-ui-types";

export interface HealthDocsStandardsTabProps {
  standardsReadiness: HealthStandardReadinessView[];
  numeralMode: NumeralMode;
}

export function HealthDocsStandardsTab({
  standardsReadiness,
  numeralMode,
}: HealthDocsStandardsTabProps) {
  const healthSmartDocs = useMemo(
    () =>
      SMART_DOCUMENTS_CATALOG_BATCH1.filter((doc) => doc.code.startsWith("SERS-HLT-")).sort((a, b) =>
        a.code.localeCompare(b.code),
      ),
    [],
  );

  const mergedStandards: HealthStandardReadinessView[] = useMemo(() => {
    const byCode = new Map(standardsReadiness.map((s) => [s.standardCode, s]));
    return HEALTH_14_STANDARD_LINKS.map((def) => {
      const live = byCode.get(def.standardCode);
      return (
        live ?? {
          ordinal: def.ordinal,
          standardCode: def.standardCode,
          titleAr: def.titleAr,
          weightPct: def.weightPct,
          etecIndicatorCodes: def.etecIndicatorCodes,
          smartDocCodes: def.smartDocCodes,
          automatedEvidenceSourceAr: def.automatedEvidenceSourceAr,
          isHealthSpecialized: def.isHealthSpecialized,
          evidenceCount: 0,
          readinessStatus: "pending",
        }
      );
    });
  }, [standardsReadiness]);

  const totalWeight = useMemo(
    () => mergedStandards.reduce((acc, s) => acc + s.weightPct, 0),
    [mergedStandards],
  );
  const readyCount = useMemo(
    () => mergedStandards.filter((s) => s.readinessStatus === "ready").length,
    [mergedStandards],
  );

  return (
    <div className="space-y-6" data-testid="health-docs-standards-tab">
      {/* 14 Live SERS-HLT-* Smart Documents */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                الوثائق الذكية الـ {formatHealthNumber(healthSmartDocs.length || 14, numeralMode)} للصحة المدرسية (SERS-HLT)
              </h2>
              <p className="text-xs text-slate-600">
                إطلاق مباشر لكل وثيقة داخل استوديو النماذج الرسمية بترويسة المدرسة وتصدير PDF أو DOCX أو XLSX.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-900">
            {formatHealthCount(healthSmartDocs.length, "document", numeralMode)} حية
          </span>
        </div>

        <div
          className="grid grid-cols-1 gap-3 md:grid-cols-2"
          data-testid="sers-hlt-smart-docs-grid"
        >
          {healthSmartDocs.map((doc) => {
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
                      <span className="rounded-full bg-white border border-slate-200 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-600">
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
                    data-testid={`launch-doc-${doc.code}`}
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

      {/* 14 ETEC & MoE Health Counselor Standards Readiness Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-black text-slate-950">
                جدول جاهزية معايير الأداء الوظيفي للموجه الصحي (14 معيارًا — مجموع الأوزان{" "}
                {formatHealthPercent(totalWeight, numeralMode)})
              </h2>
              <p className="text-xs text-slate-600">
                وفق الدليل الإرشادي للأداء الوظيفي (ص 29) ومؤشرات هيئة تقويم التعليم والتدريب (ETEC) — بما فيها المعايير التخصصية الـ 3 (30%).
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#C8A24B]/50 bg-amber-50 px-3 py-1 text-xs font-black text-amber-950">
            <Sparkles className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
            جاهز: {formatHealthNumber(readyCount, numeralMode)} /{" "}
            {formatHealthNumber(mergedStandards.length, numeralMode)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table
            className="w-full min-w-[740px] border-collapse text-right text-xs"
            data-testid="health-14-standards-table"
          >
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <th className="px-3 py-2.5 font-black">#</th>
                <th className="px-3 py-2.5 font-black">المعيار الرسمي والوزن</th>
                <th className="px-3 py-2.5 font-black">مؤشرات ETEC</th>
                <th className="px-3 py-2.5 font-black">مصدر الشاهد الآلي (PDPL)</th>
                <th className="px-3 py-2.5 font-black">الوثائق المرتبطة</th>
                <th className="px-3 py-2.5 font-black">الجاهزية</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mergedStandards.map((std) => (
                <tr
                  key={std.standardCode}
                  className={std.isHealthSpecialized ? "bg-emerald-50/40" : "hover:bg-slate-50/70"}
                >
                  <td className="px-3 py-3 font-black text-slate-700">
                    {formatHealthNumber(std.ordinal, numeralMode)}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-black text-slate-950">{std.titleAr}</span>
                      <span className="rounded-full bg-[#0D5C46]/10 px-2 py-0.5 text-[11px] font-black text-[#0D5C46]">
                        {formatHealthPercent(std.weightPct, numeralMode)}
                      </span>
                      {std.isHealthSpecialized && (
                        <span className="rounded-full bg-[#C8A24B]/20 px-2 py-0.5 text-[10px] font-black text-amber-950">
                          معيار صحي تخصصي
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                      {std.standardCode}
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1">
                      {std.etecIndicatorCodes.map((ind) => (
                        <span
                          key={ind}
                          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700"
                        >
                          {ind}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-3 leading-6 text-slate-700">
                    {std.automatedEvidenceSourceAr}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1">
                      {std.smartDocCodes.map((code) => (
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
                        std.readinessStatus === "ready"
                          ? "bg-emerald-100 text-emerald-950"
                          : std.readinessStatus === "in_progress"
                            ? "bg-amber-100 text-amber-950"
                            : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {std.readinessStatus === "ready" && (
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      )}
                      {std.readinessStatus === "ready"
                        ? "مكتمل الشواهد"
                        : std.readinessStatus === "in_progress"
                          ? "قيد التوثيق"
                          : "بانتظار الشاهد"}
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

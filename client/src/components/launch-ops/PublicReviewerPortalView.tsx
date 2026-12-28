/**
 * SERS v8.1-S10a (`KS-08` / `C-13`) — Standalone Luxury Executive Read-Only Portal View
 * Serves BOTH:
 *   - `/p/evaluator/:token` (ETEC External Evaluator Barcode Portal)
 *   - `/p/supervisor/:token` (Free MoE Supervisor Read-Only Portal)
 *
 * Strictly read-only, ZERO student PII, ZERO sidebar chrome, Diriyah Emerald/Gold RTL,
 * `١٢٣ ⇄ 123` numeral toggle, and `0` horizontal overflow across `390 / 768 / 1440`.
 */
import { useState } from "react";
import {
  Award,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  FileCheck2,
  Lock,
  ShieldCheck,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import { REVIEWER_PORTAL_KIND_LABELS_AR } from "@shared/launch-ops-contracts";
import { NumeralModeToggle } from "@/components/store/NumeralModeToggle";
import {
  formatLaunchOpsCount,
  formatLaunchOpsNumber,
  formatLaunchOpsText,
} from "./launch-ops-formatters";
import type { PublicReviewerPortalView } from "./launch-ops-ui-types";

export interface PublicReviewerPortalViewProps {
  portal: PublicReviewerPortalView;
  numeralMode?: NumeralMode;
  onNumeralModeChange?: (mode: NumeralMode) => void;
}

export function PublicReviewerPortalDashboard({
  portal,
  numeralMode: controlledNumeralMode,
  onNumeralModeChange,
}: PublicReviewerPortalViewProps) {
  const [localNumeralMode, setLocalNumeralMode] = useState<NumeralMode>("arabic_indic");
  const numeralMode = controlledNumeralMode ?? localNumeralMode;
  const setNumeralMode = onNumeralModeChange ?? setLocalNumeralMode;

  const isEvaluator = portal.portalKind === "etec_evaluator";
  const portalKindLabelAr = REVIEWER_PORTAL_KIND_LABELS_AR[portal.portalKind];

  return (
    <div
      dir="rtl"
      lang="ar"
      data-testid="public-reviewer-portal-page"
      data-portal-kind={portal.portalKind}
      className="min-h-screen w-full max-w-full overflow-x-clip bg-[#F8FAF9] text-slate-900"
    >
      {/* Standalone Diriyah Emerald & Gold Executive Header (Zero Sidebar Chrome) */}
      <header className="border-b border-[#C8A24B]/45 bg-gradient-to-l from-[#07332C] via-[#0B4F4A] to-[#0D5C46] px-4 py-6 text-white shadow-sm sm:px-6">
        <div className="mx-auto max-w-6xl space-y-5">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C8A24B]/50 bg-[#C8A24B]/20 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Award className="h-3.5 w-3.5" aria-hidden="true" />
                  {portalKindLabelAr}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/55 px-3 py-1 text-xs font-bold text-emerald-100">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  للقراءة فقط · خالٍ من بيانات الطلبة الشخصية (PDPL)
                </span>
              </div>

              <h1
                className="mt-3 text-2xl font-black leading-snug sm:text-3xl"
                style={{ fontFamily: "'Tajawal', sans-serif" }}
              >
                {portal.schoolNameAr}
              </h1>
              <p className="mt-1 text-sm text-emerald-50/90">
                {formatLaunchOpsText(portal.titleAr, numeralMode)}
                {portal.educationDirectorateAr ? ` · ${portal.educationDirectorateAr}` : ""}
              </p>
              {(portal.reviewerNameAr || portal.reviewerAffiliationAr) && (
                <p className="mt-1 text-xs text-[#F3DFA2]">
                  {isEvaluator ? "المقوّم المصرح له:" : "المشرف التربوي:"}{" "}
                  {portal.reviewerNameAr ?? "زائر مصرح له"}
                  {portal.reviewerAffiliationAr ? ` — ${portal.reviewerAffiliationAr}` : ""}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 md:shrink-0">
              <NumeralModeToggle value={numeralMode} onChange={setNumeralMode} tone="dark" />
              <div className="rounded-2xl border border-[#C8A24B]/45 bg-white/10 px-4 py-2.5 text-center">
                <p className="text-[11px] font-bold text-emerald-100">مؤشر الجاهزية العام</p>
                <p
                  data-testid="reviewer-readiness-score"
                  className="text-2xl font-black text-[#F3DFA2] tabular-nums"
                >
                  {formatLaunchOpsNumber(portal.overallReadinessScore100, numeralMode)} /{" "}
                  {formatLaunchOpsNumber(100, numeralMode)}
                </p>
                <p className="text-[11px] font-bold text-white">
                  المستوى {formatLaunchOpsNumber(portal.etecLevel, numeralMode)} — {portal.etecLevelLabelAr}
                </p>
              </div>
            </div>
          </div>

          {/* Executive Anonymized KPI Strip */}
          <div className="grid grid-cols-2 gap-3 border-t border-white/15 pt-4 sm:grid-cols-5">
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] text-emerald-100">الامتثال المؤسسي (8)</p>
              <p className="mt-0.5 text-lg font-black text-[#F3DFA2] tabular-nums">
                {formatLaunchOpsNumber(portal.compliance8Score, numeralMode)}%
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] text-emerald-100">الشواهد الموثّقة</p>
              <p className="mt-0.5 text-lg font-black text-white tabular-nums">
                {formatLaunchOpsNumber(portal.verifiedEvidenceCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] text-emerald-100">الخطط والتقارير المعتمدة</p>
              <p className="mt-0.5 text-lg font-black text-white tabular-nums">
                {formatLaunchOpsNumber(portal.approvedPlansCount, numeralMode)}
              </p>
            </div>
            <div className="rounded-xl bg-white/10 px-3.5 py-2.5">
              <p className="text-[11px] text-emerald-100">الزيارات الصفية (25)</p>
              <p className="mt-0.5 text-lg font-black text-white tabular-nums">
                {formatLaunchOpsNumber(portal.classroomVisitsCount, numeralMode)}
              </p>
            </div>
            <div className="col-span-2 rounded-xl bg-white/10 px-3.5 py-2.5 sm:col-span-1">
              <p className="text-[11px] text-emerald-100">إقرارات بلا ورق</p>
              <p className="mt-0.5 text-lg font-black text-white tabular-nums">
                {formatLaunchOpsNumber(portal.paperlessSignedCount, numeralMode)}
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {/* Strict Zero-PII & Read-Only Governance Banner */}
        <section
          aria-label="ضمان الخصوصية والصلاحية"
          className="flex flex-col gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/75 p-4 text-xs leading-6 text-[#0A4A38] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
            <p>
              <strong>بوابة عرض مؤسسي مجهولة الهوية بالكامل:</strong> جميع الأرقام والنسب مجمّعة على مستوى المدرسة فقط دون أي أسماء طلاب أو أرقام هويات أو سجلات صحية سريرية، ولا تسمح هذه الصفحة بأي تعديل على بيانات المدرسة.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-[11px] font-bold text-[#0D5C46]">
            <Eye className="h-4 w-4" aria-hidden="true" />
            <span>
              عدد الزيارات: {formatLaunchOpsNumber(portal.accessCount, numeralMode)}
            </span>
          </div>
        </section>

        {/* 11 Readiness Booklets Executive Status Grid */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2 className="text-lg font-black text-slate-950">
                حالة كتيبات الجاهزية المدرسية ({formatLaunchOpsCount(portal.booklets.length, "booklet", numeralMode)})
              </h2>
            </div>
            <span className="rounded-full border border-[#C8A24B]/45 bg-amber-50 px-3 py-1 text-xs font-bold text-[#8A6110]">
              معايير هيئة تقويم التعليم والتدريب 2026
            </span>
          </div>

          <div
            data-testid="reviewer-booklets-grid"
            className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
          >
            {portal.booklets.map((booklet) => (
              <article
                key={booklet.id}
                data-testid={`reviewer-booklet-card-${booklet.id}`}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-[#0D5C46]/45"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-lg bg-[#0D5C46]/10 px-2.5 py-1 font-mono text-[11px] font-black text-[#0D5C46]">
                      {booklet.code}
                    </span>
                    <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                      {booklet.domainAr}
                    </span>
                  </div>

                  <h3 className="text-sm font-black leading-6 text-slate-950">
                    {formatLaunchOpsText(booklet.titleAr, numeralMode)}
                  </h3>
                  <p className="text-xs leading-6 text-slate-600">
                    {formatLaunchOpsText(booklet.descriptionAr, numeralMode)}
                  </p>
                </div>

                <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700">{booklet.statusLabelAr}</span>
                    <span className="font-black text-[#0D5C46] tabular-nums">
                      {formatLaunchOpsNumber(booklet.progressPercent, numeralMode)}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-l from-[#0D5C46] to-[#C8A24B]"
                      style={{ width: `${Math.max(4, Math.min(100, booklet.progressPercent))}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                      {formatLaunchOpsNumber(booklet.verifiedItemsCount, numeralMode)} /{" "}
                      {formatLaunchOpsNumber(booklet.totalItemsCount, numeralMode)} عنصر موثّق
                    </span>
                    <span>{booklet.ownerRoleAr}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Read-Only Footer Note */}
        <footer className="flex flex-col items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-xs text-slate-600 sm:flex-row">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-[#0D5C46]" aria-hidden="true" />
            <span>
              تنتهي صلاحية رابط العرض بتاريخ{" "}
              <strong dir="ltr">{formatLaunchOpsNumber(portal.expiresAtIso.slice(0, 10), numeralMode)}</strong>
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <FileCheck2 className="h-3.5 w-3.5 text-[#C8A24B]" aria-hidden="true" />
            <span>منصة سيرس SERS · لوحة جاهزية مؤسسية مستقلة للقراءة فقط</span>
          </div>
        </footer>
      </main>
    </div>
  );
}

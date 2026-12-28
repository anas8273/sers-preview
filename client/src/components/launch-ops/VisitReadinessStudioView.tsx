/**
 * SERS v8.1-S10a (`KS-08` / `C-13`) — Pure SSR-Safe Visit Readiness Studio View
 *
 * 3 Luxury Diriyah Emerald/Gold Tabs:
 * 1. محاكاة يوم الزيارة بالذكاء الاصطناعي (49 / 50 / 52 + أسئلة المقابلة + إنذارات الفجوات + خطة 7 أيام)
 * 2. كتيبات الجاهزية الـ 11 (`BK-01..BK-11`) مع نسب الإنجاز وتنزيل PDF حي لكل كتيب
 * 3. باركود المقوّم (`/p/evaluator/:token`) وبوابة المشرف المجانية (`/p/supervisor/:token`) + الإلغاء الفوري
 */
import { useId, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Award,
  Ban,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MessageSquareQuote,
  Play,
  QrCode,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  ETEC_READINESS_BOOKLETS_11,
  REVIEWER_PORTAL_KINDS,
  REVIEWER_PORTAL_KIND_LABELS_AR,
  VISIT_SIMULATION_TRACKS,
  VISIT_SIMULATION_TRACK_LABELS_AR,
  buildEvaluatorPortalPath,
  buildSupervisorPortalPath,
  type EtecReadinessBookletId,
  type ReviewerPortalKind,
  type VisitSimulationTrack,
} from "@shared/launch-ops-contracts";
import { generateQRDataURL } from "@/lib/qr-utils";
import {
  buildLaunchOpsPublicUrl,
  formatLaunchOpsCount,
  formatLaunchOpsNumber,
  formatLaunchOpsText,
} from "./launch-ops-formatters";
import type {
  ReadinessBookletView,
  ReviewerPortalTokenView,
  VisitSimulationView,
} from "./launch-ops-ui-types";

export type VisitReadinessTabId = "simulation" | "booklets" | "portals";

export interface VisitReadinessStudioViewProps {
  activeTab: VisitReadinessTabId;
  onTabChange: (tab: VisitReadinessTabId) => void;
  trackKey: VisitSimulationTrack;
  onTrackKeyChange: (track: VisitSimulationTrack) => void;
  numeralMode: NumeralMode;
  latestSimulation: VisitSimulationView | null;
  simulationHistory: readonly VisitSimulationView[];
  booklets: readonly ReadinessBookletView[];
  portalTokens: readonly ReviewerPortalTokenView[];
  isRunningSimulation?: boolean;
  exportingBookletId?: EtecReadinessBookletId | null;
  isCreatingPortalToken?: boolean;
  revokingTokenId?: number | null;
  onRunSimulation: (input: { trackKey: VisitSimulationTrack; useAi: boolean }) => void | Promise<void>;
  onExportBookletPdf: (bookletId: EtecReadinessBookletId) => void | Promise<void>;
  onCreatePortalToken: (input: {
    portalKind: ReviewerPortalKind;
    titleAr: string;
    reviewerNameAr?: string;
    reviewerAffiliationAr?: string;
    expiresInHours: number;
  }) => void | Promise<void>;
  onRevokePortalToken: (tokenId: number) => void | Promise<void>;
}

export function VisitReadinessStudioView({
  activeTab,
  onTabChange,
  trackKey,
  onTrackKeyChange,
  numeralMode,
  latestSimulation,
  simulationHistory,
  booklets,
  portalTokens,
  isRunningSimulation = false,
  exportingBookletId = null,
  isCreatingPortalToken = false,
  revokingTokenId = null,
  onRunSimulation,
  onExportBookletPdf,
  onCreatePortalToken,
  onRevokePortalToken,
}: VisitReadinessStudioViewProps) {
  const idPrefix = useId();
  const [useAi, setUseAi] = useState(true);
  const [portalKind, setPortalKind] = useState<ReviewerPortalKind>("etec_evaluator");
  const [portalTitleAr, setPortalTitleAr] = useState("بوابة زيارة فريق التقويم الخارجي — الفصل الأول 1448هـ");
  const [reviewerNameAr, setReviewerNameAr] = useState("");
  const [reviewerAffiliationAr, setReviewerAffiliationAr] = useState("هيئة تقويم التعليم والتدريب");
  const [expiresInHours, setExpiresInHours] = useState(168);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const effectiveBooklets: readonly ReadinessBookletView[] = useMemo(() => {
    if (booklets.length > 0) return booklets;
    return ETEC_READINESS_BOOKLETS_11.map((b) => ({
      id: b.id,
      order: b.order,
      code: b.code,
      titleAr: b.titleAr,
      domainAr: b.domainAr,
      ownerRoleAr: b.ownerRoleAr,
      etecIndicatorCount: b.etecIndicatorCount,
      descriptionAr: b.descriptionAr,
      progressPercent: 0,
      verifiedItemsCount: 0,
      totalItemsCount: b.checklistItemsAr.length,
      statusLabelAr: "قيد التجهيز",
      smartDocCodes: b.smartDocCodes,
    }));
  }, [booklets]);

  const tokenQrMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const tok of portalTokens) {
      const path =
        tok.portalKind === "etec_evaluator"
          ? buildEvaluatorPortalPath(tok.token)
          : buildSupervisorPortalPath(tok.token);
      try {
        map.set(tok.id, generateQRDataURL(buildLaunchOpsPublicUrl(path), 4));
      } catch {
        // SSR-safe skip
      }
    }
    return map;
  }, [portalTokens]);

  const handleCopyPortalUrl = async (tok: ReviewerPortalTokenView) => {
    const path =
      tok.portalKind === "etec_evaluator"
        ? buildEvaluatorPortalPath(tok.token)
        : buildSupervisorPortalPath(tok.token);
    const fullUrl = buildLaunchOpsPublicUrl(path);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(fullUrl);
      }
      setCopiedToken(tok.token);
      setTimeout(() => setCopiedToken((c) => (c === tok.token ? null : c)), 2000);
    } catch {
      // safe fallback
    }
  };

  const handlePortalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (portalTitleAr.trim().length < 3) return;
    await onCreatePortalToken({
      portalKind,
      titleAr: portalTitleAr.trim(),
      reviewerNameAr: reviewerNameAr.trim() || undefined,
      reviewerAffiliationAr: reviewerAffiliationAr.trim() || undefined,
      expiresInHours,
    });
  };

  return (
    <div className="space-y-6" data-testid="visit-readiness-studio-view">
      {/* 3 Accessible RTL Tabs */}
      <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
        <div
          role="tablist"
          aria-label="أقسام جاهزية يوم الزيارة وكتيبات التقويم"
          className="flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "simulation"}
            data-testid="visit-tab-simulation"
            onClick={() => onTabChange("simulation")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              activeTab === "simulation"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            محاكاة يوم الزيارة (49/50/52)
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "booklets"}
            data-testid="visit-tab-booklets"
            onClick={() => onTabChange("booklets")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              activeTab === "booklets"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            كتيبات الجاهزية الـ {formatLaunchOpsNumber(11, numeralMode)} (PDF)
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "portals"}
            data-testid="visit-tab-portals"
            onClick={() => onTabChange("portals")}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-black transition ${
              activeTab === "portals"
                ? "bg-[#0D5C46] text-white shadow-xs"
                : "text-slate-700 hover:bg-emerald-50"
            }`}
          >
            <QrCode className="h-4 w-4" aria-hidden="true" />
            باركود المقوّم وبوابة المشرف ({formatLaunchOpsNumber(portalTokens.length, numeralMode)})
          </button>
        </div>
      </div>

      {/* TAB 1: AI Visit Day Simulation */}
      {activeTab === "simulation" && (
        <div className="space-y-6" data-testid="visit-simulation-tab">
          <section className="rounded-3xl border border-[#C8A24B]/40 bg-white p-5 shadow-xs space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <h2 className="text-base font-black text-slate-950">
                  إطلاق محاكاة يوم زيارة هيئة تقويم التعليم والتدريب (ETEC 2026)
                </h2>
                <p className="mt-1 text-xs leading-6 text-slate-600">
                  تقرأ المحاكاة بيانات مدرستك الحية (التقويم الذاتي، الامتثال-8، الصحة، البدنية، التوقيت، الزيارات الصفية) وتحسب الجاهزية من 100 مع أسئلة مقابلة المقوّم وخطة إنقاذ 7 أيام.
                </p>
              </div>
              <button
                type="button"
                disabled={isRunningSimulation}
                data-testid="launch-visit-simulation-btn"
                onClick={() => void onRunSimulation({ trackKey, useAi })}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs transition hover:bg-[#0A4A38] disabled:opacity-60"
              >
                <Play className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                {isRunningSimulation ? "جارٍ تشغيل المحاكاة..." : "تشغيل محاكاة يوم الزيارة الآن"}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {VISIT_SIMULATION_TRACKS.map((trk) => {
                const selected = trackKey === trk;
                return (
                  <button
                    key={trk}
                    type="button"
                    data-testid={`track-option-${trk}`}
                    onClick={() => onTrackKeyChange(trk)}
                    className={`rounded-2xl border p-3.5 text-right transition ${
                      selected
                        ? "border-[#0D5C46] bg-[#0D5C46]/8 shadow-xs"
                        : "border-slate-200 bg-slate-50/70 hover:border-[#0D5C46]/45"
                    }`}
                  >
                    <p className="text-xs font-black text-slate-950">
                      {formatLaunchOpsText(VISIT_SIMULATION_TRACK_LABELS_AR[trk], numeralMode)}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-600">
                      {selected ? "المسار النشط للمحاكاة" : "انقر لاختيار المسار"}
                    </p>
                  </button>
                );
              })}
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
              <input
                type="checkbox"
                checked={useAi}
                onChange={(e) => setUseAi(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#0D5C46] focus:ring-[#0D5C46]"
              />
              تفعيل إثراء أسئلة المقابلة وخطة الـ 7 أيام بالذكاء الاصطناعي (مع بديل حتمي عربي مضمون عند عدم توفر الاتصال)
            </label>
          </section>

          {latestSimulation && (
            <div className="space-y-6" data-testid="visit-simulation-result">
              {/* Score & Domains */}
              <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46] text-lg font-black text-[#F3DFA2] tabular-nums">
                      {formatLaunchOpsNumber(latestSimulation.overallScore100, numeralMode)}
                    </div>
                    <div>
                      <p className="text-xs font-bold text-[#0D5C46]">
                        نتيجة المحاكاة ({VISIT_SIMULATION_TRACK_LABELS_AR[latestSimulation.trackKey]})
                      </p>
                      <h3 className="text-lg font-black text-slate-950">
                        المستوى {formatLaunchOpsNumber(latestSimulation.etecLevel, numeralMode)} —{" "}
                        {latestSimulation.etecLevelLabelAr}
                      </h3>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                    <span className="rounded-full border border-[#C8A24B]/45 bg-amber-50 px-3 py-1 text-[#8A6110]">
                      الامتثال-8: {formatLaunchOpsNumber(latestSimulation.compliance8Score, numeralMode)}%
                    </span>
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[#0D5C46]">
                      {latestSimulation.aiEngineMode === "gemini_2026"
                        ? "محرك Gemini 2026"
                        : "محرك حتمي سعودي"}
                    </span>
                  </div>
                </div>

                {latestSimulation.domainScores.length > 0 && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {latestSimulation.domainScores.map((dom) => (
                      <div
                        key={dom.domainKey}
                        className="rounded-2xl border border-slate-200 bg-[#F9FBF9] p-3.5 space-y-1.5"
                      >
                        <p className="text-xs font-black text-slate-950">{dom.domainTitleAr}</p>
                        <p className="text-lg font-black text-[#0D5C46] tabular-nums">
                          {formatLaunchOpsNumber(dom.score100, numeralMode)} /{" "}
                          {formatLaunchOpsNumber(100, numeralMode)}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          المستوى {formatLaunchOpsNumber(dom.level5, numeralMode)} · {dom.statusAr}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Gap Red Flags */}
              {latestSimulation.redFlags.length > 0 && (
                <section className="rounded-3xl border border-amber-300 bg-amber-50/60 p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-amber-700" aria-hidden="true" />
                    <h3 className="text-sm font-black text-amber-950">
                      إنذارات الفجوات ذات الأولوية قبل يوم الزيارة
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {latestSimulation.redFlags.map((flag) => (
                      <div
                        key={flag.code}
                        className="rounded-2xl border border-amber-200 bg-white p-3.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] font-black text-amber-900">
                            {flag.code}
                          </span>
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            {flag.domainAr}
                          </span>
                        </div>
                        <p className="text-xs font-black text-slate-950">{flag.issueAr}</p>
                        <p className="text-xs leading-5 text-slate-600">{flag.actionAr}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Evaluator Interview Q&A */}
              {latestSimulation.interviewQa.length > 0 && (
                <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                  <div className="flex items-center gap-2">
                    <MessageSquareQuote className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                    <h3 className="text-sm font-black text-slate-950">
                      أسئلة مقابلة المقوّم الخارجي والإجابات النموذجية والشواهد المساندة
                    </h3>
                  </div>
                  <div className="space-y-3">
                    {latestSimulation.interviewQa.map((qa, idx) => (
                      <article
                        key={`${qa.targetRoleAr}-${idx}`}
                        className="rounded-2xl border border-slate-200 bg-[#F9FBF9] p-4 space-y-2"
                      >
                        <span className="inline-block rounded-full bg-[#0D5C46]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                          المستهدف: {qa.targetRoleAr}
                        </span>
                        <p className="text-sm font-black text-slate-950">{qa.questionAr}</p>
                        <p className="text-xs leading-6 text-slate-700">
                          <strong>الإجابة النموذجية:</strong> {qa.modelAnswerAr}
                        </p>
                        <p className="text-[11px] font-bold text-[#8A6110]">
                          الشاهد الداعم: {qa.evidenceHintAr}
                        </p>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {/* 7-Day Action Plan */}
              {latestSimulation.actionPlan7Days.length > 0 && (
                <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
                    <h3 className="text-sm font-black text-slate-950">
                      خطة العمل التنفيذية خلال {formatLaunchOpsCount(latestSimulation.actionPlan7Days.length, "day", numeralMode)} قبل الزيارة
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                    {latestSimulation.actionPlan7Days.map((day) => (
                      <article
                        key={day.dayNumber}
                        className="rounded-2xl border border-slate-200 bg-[#F9FBF9] p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-lg bg-[#0D5C46] px-2.5 py-0.5 text-xs font-black text-[#F3DFA2]">
                            اليوم {formatLaunchOpsNumber(day.dayNumber, numeralMode)}
                          </span>
                          <span className="text-[11px] font-bold text-slate-500">
                            {day.ownerRoleAr}
                          </span>
                        </div>
                        <h4 className="text-xs font-black text-slate-950">{day.titleAr}</h4>
                        <ul className="space-y-1 text-xs leading-5 text-slate-700">
                          {day.tasksAr.map((task, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0D5C46]" aria-hidden="true" />
                              <span>{task}</span>
                            </li>
                          ))}
                        </ul>
                      </article>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {simulationHistory.length > 1 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-xs font-black text-slate-900">سجل تشغيلات المحاكاة السابقة</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {simulationHistory.slice(0, 6).map((run) => (
                  <span
                    key={run.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700"
                  >
                    #{formatLaunchOpsNumber(run.id, numeralMode)} ·{" "}
                    {formatLaunchOpsNumber(run.overallScore100, numeralMode)}/100 ·{" "}
                    {run.etecLevelLabelAr}
                  </span>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: 11 Readiness Booklets Grid with Live PDF Download */}
      {activeTab === "booklets" && (
        <section className="space-y-4" data-testid="readiness-booklets-11-section">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-black text-slate-950">
                كتيبات الجاهزية المدرسية ({formatLaunchOpsCount(effectiveBooklets.length, "booklet", numeralMode)})
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                كل كتيب جاهز للتصدير الفوري بصيغة A4 PDF عربية فاخرة بترويسة المدرسة وحالة الشواهد الحية.
              </p>
            </div>
          </div>

          <div
            data-testid="readiness-booklets-11-grid"
            className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
          >
            {effectiveBooklets.map((booklet) => (
              <article
                key={booklet.id}
                data-testid={`booklet-card-${booklet.id}`}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-[#0D5C46]/45"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-lg bg-[#0D5C46]/10 px-2.5 py-1 font-mono text-[11px] font-black text-[#0D5C46]">
                      {booklet.code}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                      {booklet.domainAr}
                    </span>
                  </div>

                  <h3 className="text-sm font-black leading-6 text-slate-950">
                    {formatLaunchOpsText(booklet.titleAr, numeralMode)}
                  </h3>
                  <p className="text-xs leading-5 text-slate-600">
                    {formatLaunchOpsText(booklet.descriptionAr, numeralMode)}
                  </p>
                </div>

                <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-700">{booklet.statusLabelAr}</span>
                      <span className="font-black text-[#0D5C46] tabular-nums">
                        {formatLaunchOpsNumber(booklet.progressPercent, numeralMode)}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-gradient-to-l from-[#0D5C46] to-[#C8A24B]"
                        style={{ width: `${Math.max(5, Math.min(100, booklet.progressPercent))}%` }}
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={exportingBookletId === booklet.id}
                    data-testid={`export-booklet-pdf-${booklet.id}`}
                    onClick={() => void onExportBookletPdf(booklet.id)}
                    className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#0D5C46] px-4 text-xs font-black text-white transition hover:bg-[#0A4A38] disabled:opacity-60"
                  >
                    <Download className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                    {exportingBookletId === booklet.id
                      ? "جارٍ توليد الكتيب PDF..."
                      : "تنزيل الكتيب PDF"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* TAB 3: Evaluator QR & Free Supervisor Portal Token Manager */}
      {activeTab === "portals" && (
        <div className="space-y-6" data-testid="reviewer-portals-section">
          <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5 text-[#0D5C46]" aria-hidden="true" />
              <h2 className="text-base font-black text-slate-950">
                إصدار رابط وباركود المقوّم الخارجي أو بوابة المشرف التربوي المجانية
              </h2>
            </div>
            <p className="text-xs leading-6 text-slate-600">
              روابط قراءة فقط مستقلة ومجهولة الهوية تمامًا (صفر بيانات شخصية للطلبة) تُلغى بنقرة واحدة فور انتهاء الزيارة.
            </p>

            <form onSubmit={handlePortalSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {REVIEWER_PORTAL_KINDS.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    data-testid={`portal-kind-${kind}`}
                    onClick={() => {
                      setPortalKind(kind);
                      setReviewerAffiliationAr(
                        kind === "etec_evaluator"
                          ? "هيئة تقويم التعليم والتدريب"
                          : "مكتب / إدارة التعليم",
                      );
                    }}
                    className={`rounded-2xl border p-3.5 text-right transition ${
                      portalKind === kind
                        ? "border-[#0D5C46] bg-[#0D5C46]/8"
                        : "border-slate-200 bg-white hover:border-[#0D5C46]/45"
                    }`}
                  >
                    <p className="text-xs font-black text-slate-950">
                      {REVIEWER_PORTAL_KIND_LABELS_AR[kind]}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-[#0D5C46]" dir="ltr">
                      {kind === "etec_evaluator" ? "/p/evaluator/:token" : "/p/supervisor/:token"}
                    </p>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="md:col-span-2">
                  <label
                    htmlFor={`${idPrefix}-portal-title`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    عنوان البوابة <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id={`${idPrefix}-portal-title`}
                    type="text"
                    required
                    value={portalTitleAr}
                    onChange={(e) => setPortalTitleAr(e.target.value)}
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-portal-hours`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    مدة الصلاحية (ساعة)
                  </label>
                  <input
                    id={`${idPrefix}-portal-hours`}
                    type="number"
                    min={1}
                    max={2160}
                    value={expiresInHours}
                    onChange={(e) => setExpiresInHours(Number(e.target.value) || 168)}
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label
                    htmlFor={`${idPrefix}-reviewer-name`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    اسم المقوّم / المشرف (اختياري)
                  </label>
                  <input
                    id={`${idPrefix}-reviewer-name`}
                    type="text"
                    value={reviewerNameAr}
                    onChange={(e) => setReviewerNameAr(e.target.value)}
                    placeholder="مثال: أ. خالد السبيعي"
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-reviewer-affil`}
                    className="block text-xs font-bold text-slate-700"
                  >
                    الجهة (اختياري)
                  </label>
                  <input
                    id={`${idPrefix}-reviewer-affil`}
                    type="text"
                    value={reviewerAffiliationAr}
                    onChange={(e) => setReviewerAffiliationAr(e.target.value)}
                    className="mt-1.5 w-full min-h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-[#0D5C46] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D5C46]">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  مقيّد بصلاحية القراءة فقط مع عدّاد زيارات ذرّي
                </span>
                <button
                  type="submit"
                  disabled={isCreatingPortalToken}
                  data-testid="create-reviewer-portal-btn"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-xs font-black text-white shadow-xs hover:bg-[#0A4A38] disabled:opacity-60"
                >
                  <QrCode className="h-4 w-4 text-[#F3DFA2]" aria-hidden="true" />
                  {isCreatingPortalToken ? "جارٍ توليد الرابط ورمز QR..." : "توليد رابط وباركود البوابة"}
                </button>
              </div>
            </form>
          </section>

          <section className="space-y-3" data-testid="reviewer-tokens-list">
            {portalTokens.length === 0 ? (
              <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
                لا توجد روابط مقوّم أو مشرف صادرة بعد.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {portalTokens.map((tok) => {
                  const path =
                    tok.portalKind === "etec_evaluator"
                      ? buildEvaluatorPortalPath(tok.token)
                      : buildSupervisorPortalPath(tok.token);
                  const qrUrl = tokenQrMap.get(tok.id);
                  return (
                    <article
                      key={tok.id}
                      data-testid={`reviewer-token-card-${tok.id}`}
                      className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-[#0D5C46]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#0D5C46]">
                              {REVIEWER_PORTAL_KIND_LABELS_AR[tok.portalKind]}
                            </span>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                                tok.status === "active"
                                  ? "border-emerald-300 bg-emerald-50 text-[#0D5C46]"
                                  : "border-rose-200 bg-rose-50 text-rose-800"
                              }`}
                            >
                              {tok.status === "active"
                                ? "نشط"
                                : tok.status === "revoked"
                                  ? "ملغى"
                                  : "منتهٍ"}
                            </span>
                          </div>
                          <h3 className="text-sm font-black text-slate-950">{tok.titleAr}</h3>
                          <p className="text-xs text-slate-600">
                            الزيارات: <strong>{formatLaunchOpsNumber(tok.accessCount, numeralMode)}</strong> · ينتهي:{" "}
                            <span dir="ltr">{tok.expiresAtIso.slice(0, 10)}</span>
                          </p>
                        </div>
                        {qrUrl && (
                          <img
                            src={qrUrl}
                            alt={`باركود ${tok.titleAr}`}
                            className="h-20 w-20 shrink-0 rounded-xl border border-slate-200 bg-white p-1"
                          />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                        <button
                          type="button"
                          onClick={() => void handleCopyPortalUrl(tok)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          {copiedToken === tok.token ? "تم نسخ الرابط" : "نسخ الرابط"}
                        </button>
                        <a
                          href={path}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#0D5C46]/30 bg-emerald-50/70 px-3 text-xs font-bold text-[#0D5C46] hover:bg-emerald-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          معاينة البوابة
                        </a>
                        {tok.status === "active" && (
                          <button
                            type="button"
                            disabled={revokingTokenId === tok.id}
                            data-testid={`revoke-portal-token-${tok.id}`}
                            onClick={() => void onRevokePortalToken(tok.id)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-60"
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                            إلغاء فوري
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

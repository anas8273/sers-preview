/**
 * SERS v8.2-S14 — Tab 4: معامل PhET التفاعلية
 *
 * Curated Saudi K-12 Arabic PhET HTML5 catalog with safe sandboxed iframe launcher:
 * - Strictly allowlists ONLY `https://phet.colorado.edu/sims/html/...` via `isSafePhetIframeUrl`
 *   (combining `isAllowedPhetUrl` + Web `Origin` API / `URL` origin verification)
 * - Renders `<iframe sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" />`
 *   ONLY for verified PhET URLs.
 */
import { useMemo, useState } from "react";
import {
  ExternalLink,
  FlaskConical,
  Maximize2,
  Minimize2,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import type { NumeralMode } from "@shared/arabic-plural";
import {
  PHET_SIMULATIONS_CATALOG,
  PHET_SUBJECT_KEYS,
  PHET_SUBJECT_LABELS_AR,
  type PhetSimulationEntry,
  type PhetSubjectKey,
} from "@shared/sers-play-contracts";
import {
  formatS14Count,
  formatS14Text,
  isSafePhetIframeUrl,
} from "./sers-play-formatters";

export interface PhetLabsTabProps {
  numeralMode: NumeralMode;
  simulations?: readonly PhetSimulationEntry[];
}

export function PhetLabsTab({
  numeralMode,
  simulations = PHET_SIMULATIONS_CATALOG,
}: PhetLabsTabProps) {
  const [selectedSubject, setSelectedSubject] = useState<PhetSubjectKey | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeSimId, setActiveSimId] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  const safeSimulations = useMemo(
    () => simulations.filter((sim) => isSafePhetIframeUrl(sim.embedUrl)),
    [simulations],
  );

  const filteredSimulations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return safeSimulations.filter((sim) => {
      if (selectedSubject !== "all" && sim.subjectKey !== selectedSubject) return false;
      if (!q) return true;
      return (
        sim.titleAr.toLowerCase().includes(q) ||
        sim.titleEn.toLowerCase().includes(q) ||
        sim.summaryAr.toLowerCase().includes(q) ||
        sim.subjectAr.toLowerCase().includes(q)
      );
    });
  }, [safeSimulations, selectedSubject, searchQuery]);

  const activeSim = useMemo(
    () => safeSimulations.find((s) => s.id === activeSimId) ?? null,
    [safeSimulations, activeSimId],
  );

  return (
    <section
      data-testid="sers-play-tab-phet"
      aria-label="معامل PhET التفاعلية العربية"
      className="space-y-5"
    >
      {/* Active Sandboxed PhET Stage */}
      {activeSim && isSafePhetIframeUrl(activeSim.embedUrl) && (
        <article
          data-testid="phet-sandbox-stage"
          className="overflow-hidden rounded-3xl border border-[#C8A24B]/50 bg-white shadow-sm dark:border-[#C8A24B]/40 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] px-4 py-3 text-white">
            <div className="min-w-0">
              <p className="text-xs font-black text-[#F3DFA2]">
                معمل PhET تفاعلي معزول (Sandbox) — {activeSim.subjectAr}
              </p>
              <h2 className="truncate text-sm font-black">{activeSim.titleAr}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={activeSim.embedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center gap-1 rounded-xl bg-white/15 px-3 text-xs font-bold text-white hover:bg-white/25"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                نافذة مستقلة
              </a>
              <button
                type="button"
                onClick={() => setIsExpanded((v) => !v)}
                className="inline-flex min-h-9 items-center gap-1 rounded-xl bg-white/15 px-3 text-xs font-bold text-white hover:bg-white/25"
              >
                {isExpanded ? (
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {isExpanded ? "حجم عادي" : "توسيع المعمل"}
              </button>
              <button
                type="button"
                aria-label="إغلاق المعمل التفاعلي"
                onClick={() => {
                  setActiveSimId(null);
                  setIsExpanded(false);
                }}
                className="inline-flex min-h-9 items-center gap-1 rounded-xl bg-rose-600/90 px-3 text-xs font-black text-white hover:bg-rose-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                إغلاق
              </button>
            </div>
          </div>

          <div className={`w-full bg-slate-950 ${isExpanded ? "h-[78vh]" : "h-[520px]"}`}>
            <iframe
              data-testid="phet-sandbox-iframe"
              title={`معمل PhET التفاعلي: ${activeSim.titleAr}`}
              src={activeSim.embedUrl}
              sandbox="allow-scripts allow-same-origin"
              referrerPolicy="no-referrer"
              loading="lazy"
              className="h-full w-full border-0"
            />
          </div>
        </article>
      )}

      {/* Filter & Search Bar */}
      <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-700 dark:bg-slate-900">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0D5C46]/10 text-[#0D5C46] dark:bg-emerald-900/50 dark:text-[#F3DFA2]">
              <FlaskConical className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-950 dark:text-slate-50">
                مكتبة معامل PhET العربية للمناهج السعودية ({formatS14Count(filteredSimulations.length, "simulation", numeralMode)})
              </h2>
              <p className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300">
                <ShieldCheck className="h-3.5 w-3.5 text-[#0D5C46] dark:text-[#F3DFA2]" aria-hidden="true" />
                تشغيل معزول حصريًا من النطاق الرسمي المعتمد phet.colorado.edu فقط.
              </p>
            </div>
          </div>

          <label className="relative block w-full md:w-72">
            <Search
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="ابحث في معامل PhET"
              placeholder="ابحث باسم التجربة أو المادة..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="min-h-10 w-full rounded-xl border border-slate-300 bg-white pr-9 pl-3 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
            />
          </label>
        </div>

        {/* Subject Filter Pills */}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={selectedSubject === "all"}
            onClick={() => setSelectedSubject("all")}
            className={`min-h-9 rounded-xl px-3 text-xs font-black transition ${
              selectedSubject === "all"
                ? "bg-[#0D5C46] text-white"
                : "border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            الكل ({formatS14Count(safeSimulations.length, "simulation", numeralMode)})
          </button>
          {PHET_SUBJECT_KEYS.map((subjectKey) => (
            <button
              key={subjectKey}
              type="button"
              aria-pressed={selectedSubject === subjectKey}
              onClick={() => setSelectedSubject(subjectKey)}
              className={`min-h-9 rounded-xl px-3 text-xs font-black transition ${
                selectedSubject === subjectKey
                  ? "bg-[#0D5C46] text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              }`}
            >
              {PHET_SUBJECT_LABELS_AR[subjectKey]}
            </button>
          ))}
        </div>

        {/* Simulations Grid */}
        <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
          {filteredSimulations.map((sim) => {
            const isActive = activeSimId === sim.id;
            return (
              <div
                key={sim.id}
                data-testid={`phet-card-${sim.id}`}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                  isActive
                    ? "border-[#C8A24B] bg-[#FFFDF7] dark:bg-slate-800"
                    : "border-slate-200 bg-[#F8FAF9] hover:border-[#0D5C46]/50 dark:border-slate-700 dark:bg-slate-800/70"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-black text-[#0D5C46] dark:bg-emerald-950 dark:text-emerald-200">
                      {sim.subjectAr}
                    </span>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {sim.gradeBandAr}
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-black text-slate-950 dark:text-slate-50">
                    {formatS14Text(sim.titleAr, numeralMode)}
                  </h3>
                  <p className="mt-1 text-xs leading-6 text-slate-600 dark:text-slate-300">
                    {formatS14Text(sim.summaryAr, numeralMode)}
                  </p>
                  <ul className="mt-2 space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                    {sim.learningObjectivesAr.map((obj, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#C8A24B]" />
                        <span>{formatS14Text(obj, numeralMode)}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    data-testid={`launch-phet-${sim.id}`}
                    onClick={() => setActiveSimId(sim.id)}
                    className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0D5C46] px-3 text-xs font-black text-white hover:bg-[#0A4A38]"
                  >
                    <FlaskConical className="h-3.5 w-3.5 text-[#F3DFA2]" aria-hidden="true" />
                    {isActive ? "قيد التشغيل أعلاه" : "تشغيل المعمل التفاعلي"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </article>
    </section>
  );
}

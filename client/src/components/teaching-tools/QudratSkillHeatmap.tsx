import { formatArabicCount, formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  QUDRAT_SKILL_DOMAINS,
  type SkillGapItem,
  type SkillGapPriority,
} from "@shared/qudrat-tahsili-bank";

interface QudratSkillHeatmapProps {
  skillGaps: readonly SkillGapItem[];
  onSkillScoreChange: (domainId: string, score: number) => void;
  numeralMode: NumeralMode;
}

const PRIORITY_STYLES: Record<
  SkillGapPriority,
  { badge: string; bar: string; card: string }
> = {
  critical: {
    badge: "border-rose-300 bg-rose-50 text-rose-900",
    bar: "bg-rose-600",
    card: "border-rose-200 bg-rose-50/35",
  },
  high: {
    badge: "border-amber-300 bg-amber-50 text-amber-950",
    bar: "bg-amber-600",
    card: "border-amber-200 bg-amber-50/35",
  },
  moderate: {
    badge: "border-[#C8A24B]/50 bg-[#C8A24B]/12 text-[#7A5B1A]",
    bar: "bg-[#C8A24B]",
    card: "border-slate-200 bg-[#F8FAF9]",
  },
  maintain: {
    badge: "border-emerald-300 bg-emerald-50 text-emerald-900",
    bar: "bg-[#0D5C46]",
    card: "border-emerald-200/80 bg-emerald-50/30",
  },
};

export function QudratSkillHeatmap({
  skillGaps,
  onSkillScoreChange,
  numeralMode,
}: QudratSkillHeatmapProps) {
  const fmt = (raw: string | number) => formatNumeralString(raw, numeralMode);

  return (
    <section
      aria-label="خريطة فجوات المهارات التشخيصية"
      className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 sm:text-xl">
            خريطة فجوات المهارات (التشخيص الدقيق)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            عدّل درجة الإتقان الحالية لكل مجال لتعيد الخطة ترتيب الأسابيع والتدريبات العلاجية تلقائيًا حسب الفجوة الأكبر.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs font-bold">
          <span className="rounded-full border border-rose-300 bg-rose-50 px-2.5 py-1 text-rose-900">
            فجوة حرجة
          </span>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-amber-950">
            أولوية عالية
          </span>
          <span className="rounded-full border border-[#C8A24B]/50 bg-[#C8A24B]/12 px-2.5 py-1 text-[#7A5B1A]">
            متدرّج
          </span>
          <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-emerald-900">
            تثبيت
          </span>
        </div>
      </div>

      <div
        data-testid="qudrat-skill-heatmap"
        className="mt-5 grid gap-3 sm:grid-cols-2"
      >
        {skillGaps.map(item => {
          const style = PRIORITY_STYLES[item.priority];
          const domainMeta = QUDRAT_SKILL_DOMAINS.find(d => d.id === item.domainId);
          const sliderId = `skill-slider-${item.domainId}`;
          return (
            <article
              key={item.domainId}
              className={`rounded-2xl border p-4 transition ${style.card}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-xs font-bold text-slate-500">
                    {item.sectionLabelAr} · وزن {fmt(item.weightPercent)}%
                  </span>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {item.titleAr}
                  </h3>
                </div>
                <span
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${style.badge}`}
                >
                  {item.priorityLabelAr}
                </span>
              </div>

              {/* Current vs Target Bar */}
              <div className="mt-3">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <label htmlFor={sliderId}>
                    المستوى الحالي: <span className="font-black text-slate-950 tabular-nums">{fmt(item.currentScore)}%</span>
                  </label>
                  <span className="tabular-nums">
                    الفجوة: <strong className="text-slate-950">{fmt(item.gap)}</strong> نقطة · {formatArabicCount(item.recommendedHours, "hour", numeralMode)}
                  </span>
                </div>
                <input
                  id={sliderId}
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={item.currentScore}
                  onChange={e => onSkillScoreChange(item.domainId, Number(e.target.value))}
                  className="mt-2 h-2.5 w-full cursor-pointer accent-[#0D5C46]"
                />
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200/80">
                  <div
                    className={`h-full rounded-full transition-all ${style.bar}`}
                    style={{ width: `${item.currentScore}%` }}
                  />
                </div>
              </div>

              {domainMeta && domainMeta.subSkills.length > 0 ? (
                <p className="mt-2.5 text-xs leading-6 text-slate-600">
                  أبرز المهارات: {domainMeta.subSkills.slice(0, 2).join(" · ")}
                </p>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

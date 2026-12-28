import { useId, useState } from "react";
import { Crown, Minus, Plus, RotateCcw, Save, Trash2, Trophy } from "lucide-react";
import { toast } from "sonner";
import { formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  adjustTeamScore,
  getScoreboardLeaderIds,
  playWebAudioChime,
  type ScoreboardTeam,
} from "./class-tools-engine";

interface ScoreboardToolProps {
  teams: readonly ScoreboardTeam[];
  onTeamsChange: (teams: ScoreboardTeam[]) => void;
  projectorMode: boolean;
  numeralMode: NumeralMode;
  soundEnabled: boolean;
  onSaveScoreboardPreset: (name: string, teams: readonly ScoreboardTeam[]) => Promise<void> | void;
  savingPreset?: boolean;
}

const COLOR_STYLES: Record<
  ScoreboardTeam["colorToken"],
  { border: string; badge: string; header: string }
> = {
  emerald: {
    border: "border-[#0D5C46]/35",
    badge: "bg-[#0D5C46]/10 text-[#0D5C46]",
    header: "from-[#0D5C46] to-[#0A4A38]",
  },
  gold: {
    border: "border-[#C8A24B]/50",
    badge: "bg-[#C8A24B]/15 text-[#7A5B1A]",
    header: "from-[#9F7D3C] to-[#7A5B1A]",
  },
  sky: {
    border: "border-sky-300/70",
    badge: "bg-sky-50 text-sky-900",
    header: "from-sky-800 to-sky-900",
  },
  amber: {
    border: "border-amber-300/70",
    badge: "bg-amber-50 text-amber-900",
    header: "from-amber-700 to-amber-800",
  },
  indigo: {
    border: "border-indigo-300/70",
    badge: "bg-indigo-50 text-indigo-900",
    header: "from-indigo-800 to-indigo-900",
  },
  rose: {
    border: "border-rose-300/70",
    badge: "bg-rose-50 text-rose-900",
    header: "from-rose-800 to-rose-900",
  },
};

const COLOR_CYCLE: readonly ScoreboardTeam["colorToken"][] = [
  "emerald",
  "gold",
  "sky",
  "amber",
  "indigo",
  "rose",
];

export function ScoreboardTool({
  teams,
  onTeamsChange,
  projectorMode,
  numeralMode,
  soundEnabled,
  onSaveScoreboardPreset,
  savingPreset = false,
}: ScoreboardToolProps) {
  const [newTeamName, setNewTeamName] = useState("");
  const newTeamId = useId();
  const fmt = (raw: string | number) => formatNumeralString(raw, numeralMode);

  const leaderIds = new Set(getScoreboardLeaderIds(teams));

  function handleScoreChange(teamId: string, delta: number) {
    onTeamsChange(adjustTeamScore(teams, teamId, delta));
    if (soundEnabled && delta > 0) {
      playWebAudioChime("tick");
    }
  }

  function handleAddTeam() {
    const clean = newTeamName.trim();
    if (!clean) {
      toast.error("أدخل اسم المجموعة أولًا.");
      return;
    }
    if (teams.length >= 10) {
      toast.error("الحد الأقصى هو 10 مجموعات في لوحة النقاط.");
      return;
    }
    const nextColor = COLOR_CYCLE[teams.length % COLOR_CYCLE.length]!;
    onTeamsChange([
      ...teams,
      {
        id: `team-${Date.now()}`,
        nameAr: clean,
        score: 0,
        colorToken: nextColor,
      },
    ]);
    setNewTeamName("");
  }

  function handleRemoveTeam(teamId: string) {
    if (teams.length <= 2) {
      toast.error("يُشترط وجود مجموعتين على الأقل في لوحة المنافسة.");
      return;
    }
    onTeamsChange(teams.filter(t => t.id !== teamId));
  }

  function handleResetScores() {
    onTeamsChange(teams.map(t => ({ ...t, score: 0 })));
    toast.success("تم تصفير نقاط جميع المجموعات.");
  }

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-slate-900 sm:text-xl">
              <Trophy className="h-5 w-5 text-[#C8A24B]" aria-hidden="true" />
              لوحة النقاط والمشاركة الصفية
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              تحفيز فوري للمجموعات بضغطة واحدة (+1 / +5 / −1) مع إبراز المجموعة المتصدّرة على السبورة.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleResetScores}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 hover:bg-slate-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              تصفير النقاط
            </button>
            <button
              type="button"
              disabled={savingPreset}
              onClick={() => void onSaveScoreboardPreset("لوحة نقاط الحصة", teams)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#C8A24B]/50 bg-[#C8A24B]/12 px-4 text-sm font-extrabold text-[#7A5B1A] hover:bg-[#C8A24B]/20 disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              حفظ اللوحة
            </button>
          </div>
        </div>

        {/* Add Team Form */}
        <form
          className="mt-4 flex flex-wrap items-end gap-2"
          onSubmit={e => {
            e.preventDefault();
            handleAddTeam();
          }}
        >
          <div className="min-w-0 flex-1 sm:max-w-xs">
            <label htmlFor={newTeamId} className="block text-xs font-extrabold text-slate-700">
              إضافة مجموعة جديدة
            </label>
            <input
              id={newTeamId}
              type="text"
              maxLength={60}
              value={newTeamName}
              onChange={e => setNewTeamName(e.target.value)}
              placeholder="مثال: مجموعة النخبة"
              className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base"
            />
          </div>
          <button
            type="submit"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#0D5C46] px-4 text-sm font-extrabold text-white hover:bg-[#0A4A38]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            إضافة
          </button>
        </form>
      </section>

      {/* Team Score Cards */}
      <div
        data-testid="scoreboard-grid"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {teams.map(team => {
          const isLeader = leaderIds.has(team.id);
          const style = COLOR_STYLES[team.colorToken] ?? COLOR_STYLES.emerald;
          return (
            <article
              key={team.id}
              data-testid={`scoreboard-team-${team.id}`}
              className={`overflow-hidden rounded-3xl border-2 bg-white shadow-xs transition ${
                isLeader ? "border-[#C8A24B] ring-2 ring-[#C8A24B]/25" : style.border
              }`}
            >
              <div className={`bg-gradient-to-l ${style.header} px-4 py-3 text-white`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className={`truncate font-extrabold ${projectorMode ? "text-xl" : "text-base"}`}>
                    {team.nameAr}
                  </h3>
                  <div className="flex items-center gap-1">
                    {isLeader ? (
                      <span
                        title="المجموعة المتصدرة"
                        className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-xs font-extrabold text-[#F3DFA2]"
                      >
                        <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                        الصدارة
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => handleRemoveTeam(team.id)}
                      aria-label={`حذف ${team.nameAr}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white/85 transition hover:bg-white/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-5 text-center">
                <p
                  data-testid={`scoreboard-value-${team.id}`}
                  className={`font-black text-slate-950 tabular-nums ${
                    projectorMode ? "text-6xl" : "text-5xl"
                  }`}
                >
                  {fmt(team.score)}
                </p>
                <p className="mt-1 text-xs font-bold text-slate-500">نقطة مشاركة</p>

                <div className="mt-5 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    aria-label={`إنقاص نقطة من ${team.nameAr}`}
                    onClick={() => handleScoreChange(team.id, -1)}
                    className="inline-flex min-h-12 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-base font-black text-rose-800 transition hover:bg-rose-100"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                    <span className="tabular-nums">{fmt(1)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`إضافة نقطة إلى ${team.nameAr}`}
                    onClick={() => handleScoreChange(team.id, 1)}
                    className="inline-flex min-h-12 items-center justify-center rounded-xl bg-[#0D5C46] text-base font-black text-white transition hover:bg-[#0A4A38]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span className="tabular-nums">{fmt(1)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`إضافة 5 نقاط إلى ${team.nameAr}`}
                    onClick={() => handleScoreChange(team.id, 5)}
                    className="inline-flex min-h-12 items-center justify-center rounded-xl border border-[#C8A24B]/50 bg-[#C8A24B]/15 text-base font-black text-[#7A5B1A] transition hover:bg-[#C8A24B]/25"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span className="tabular-nums">{fmt(5)}</span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

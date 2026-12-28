import { useId, useMemo, useState } from "react";
import { Copy, Save, Shuffle, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { formatArabicCount, formatNumeralString, type NumeralMode } from "@shared/arabic-plural";
import {
  COOPERATIVE_ROLES_AR,
  splitIntoCooperativeGroups,
  type ClassroomStudent,
  type CooperativeGroup,
  type GroupSplitMode,
  type GroupSplitStrategy,
} from "./class-tools-engine";

interface GroupSplitterToolProps {
  students: readonly ClassroomStudent[];
  projectorMode: boolean;
  numeralMode: NumeralMode;
  onSaveGroupsPreset: (name: string, groups: readonly CooperativeGroup[]) => Promise<void> | void;
  savingPreset?: boolean;
}

export function GroupSplitterTool({
  students,
  projectorMode,
  numeralMode,
  onSaveGroupsPreset,
  savingPreset = false,
}: GroupSplitterToolProps) {
  const [mode, setMode] = useState<GroupSplitMode>("by_group_count");
  const [value, setValue] = useState(4);
  const [strategy, setStrategy] = useState<GroupSplitStrategy>("balanced");
  const [assignRoles, setAssignRoles] = useState(true);
  const [shuffleSeed, setShuffleSeed] = useState(1);
  const [presetName, setPresetName] = useState("");

  const valueInputId = useId();
  const presetInputId = useId();

  const fmt = (raw: string | number) => formatNumeralString(raw, numeralMode);

  const groups = useMemo(() => {
    // Deterministic seeded PRNG per shuffleSeed so re-renders stay stable until teacher clicks reshuffle
    let seed = (shuffleSeed * 9301 + 49297) % 233280;
    const rng = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    return splitIntoCooperativeGroups(students, {
      mode,
      value,
      strategy,
      assignRoles,
      rng,
    });
  }, [students, mode, value, strategy, assignRoles, shuffleSeed]);

  async function handleCopySummary() {
    const lines = groups.map(g => {
      const members = g.members
        .map(m => (m.roleAr ? `${m.student.name} (${m.roleAr})` : m.student.name))
        .join("، ");
      return `${g.nameAr}: ${members}`;
    });
    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success("تم نسخ توزيع المجموعات التعاونية.");
    } catch {
      toast.info("تعذر النسخ التلقائي؛ يمكنك حفظ التوزيع كقالب.");
    }
  }

  async function handleSavePreset() {
    const clean = presetName.trim() || `توزيع ${groups.length} مجموعات تعاونية`;
    await onSaveGroupsPreset(clean, groups);
    setPresetName("");
  }

  return (
    <div className="space-y-6">
      {/* Configuration Bar */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 sm:text-xl">
              موزّع المجموعات التعاونية والأدوار
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              توزيع فوري متوازن أو عشوائي على عدد مجموعات محدّد أو حجم مجموعة، مع إسناد أدوار التعلم التعاوني تلقائيًا ({COOPERATIVE_ROLES_AR.slice(0, 4).join("، ")}).
            </p>
          </div>
          <span className="rounded-full border border-[#0D5C46]/25 bg-[#0D5C46]/8 px-3 py-1.5 text-xs font-extrabold text-[#0D5C46] tabular-nums">
            إجمالي القائمة: {formatArabicCount(students.length, "student_male", numeralMode)}
          </span>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {/* Mode */}
          <fieldset className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3">
            <legend className="px-1 text-xs font-extrabold text-slate-700">طريقة التقسيم</legend>
            <div className="mt-1.5 flex gap-2">
              <button
                type="button"
                aria-pressed={mode === "by_group_count"}
                onClick={() => setMode("by_group_count")}
                className={`min-h-11 flex-1 rounded-xl text-xs font-extrabold transition ${
                  mode === "by_group_count"
                    ? "bg-[#0D5C46] text-white"
                    : "border border-slate-200 bg-white text-slate-700"
                }`}
              >
                عدد المجموعات
              </button>
              <button
                type="button"
                aria-pressed={mode === "by_group_size"}
                onClick={() => setMode("by_group_size")}
                className={`min-h-11 flex-1 rounded-xl text-xs font-extrabold transition ${
                  mode === "by_group_size"
                    ? "bg-[#0D5C46] text-white"
                    : "border border-slate-200 bg-white text-slate-700"
                }`}
              >
                حجم المجموعة
              </button>
            </div>
          </fieldset>

          {/* Number Input */}
          <div className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3">
            <label htmlFor={valueInputId} className="block text-xs font-extrabold text-slate-700">
              {mode === "by_group_count" ? "عدد المجموعات المطلوبة" : "عدد الطلاب في كل مجموعة"}
            </label>
            <input
              id={valueInputId}
              type="number"
              inputMode="numeric"
              min={1}
              max={Math.max(1, students.length)}
              value={value}
              onChange={e => setValue(Math.max(1, Number.parseInt(e.target.value, 10) || 1))}
              className="mt-1.5 block min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-bold tabular-nums"
            />
          </div>

          {/* Strategy */}
          <fieldset className="rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3">
            <legend className="px-1 text-xs font-extrabold text-slate-700">أسلوب التوزيع</legend>
            <div className="mt-1.5 flex gap-2">
              <button
                type="button"
                aria-pressed={strategy === "balanced"}
                onClick={() => setStrategy("balanced")}
                className={`min-h-11 flex-1 rounded-xl text-xs font-extrabold transition ${
                  strategy === "balanced"
                    ? "bg-[#0D5C46] text-white"
                    : "border border-slate-200 bg-white text-slate-700"
                }`}
              >
                متوازن المستويات
              </button>
              <button
                type="button"
                aria-pressed={strategy === "random"}
                onClick={() => setStrategy("random")}
                className={`min-h-11 flex-1 rounded-xl text-xs font-extrabold transition ${
                  strategy === "random"
                    ? "bg-[#0D5C46] text-white"
                    : "border border-slate-200 bg-white text-slate-700"
                }`}
              >
                عشوائي كامل
              </button>
            </div>
          </fieldset>

          {/* Roles Toggle */}
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-[#F8FAF9] p-3">
            <span className="text-xs font-extrabold text-slate-700">أدوار التعلم التعاوني</span>
            <label className="mt-1.5 flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-bold text-slate-800">
              <input
                type="checkbox"
                checked={assignRoles}
                onChange={e => setAssignRoles(e.target.checked)}
                className="h-5 w-5 accent-[#0D5C46]"
              />
              تعيين الأدوار تلقائيًا
            </label>
          </div>
        </div>

        {/* Action Row */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="group-splitter-reshuffle-btn"
            onClick={() => setShuffleSeed(s => s + 1)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0D5C46] px-5 text-sm font-extrabold text-white transition hover:bg-[#0A4A38]"
          >
            <Shuffle className="h-4 w-4" aria-hidden="true" />
            إعادة التوزيع
          </button>
          <button
            type="button"
            onClick={() => void handleCopySummary()}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 transition hover:bg-slate-50"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            نسخ المجموعات
          </button>
          <div className="flex flex-1 flex-wrap items-center gap-2 sm:justify-end">
            <label htmlFor={presetInputId} className="sr-only">
              اسم قالب التوزيع
            </label>
            <input
              id={presetInputId}
              type="text"
              maxLength={120}
              value={presetName}
              onChange={e => setPresetName(e.target.value)}
              placeholder="اسم التوزيع للحفظ..."
              className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-base sm:w-56"
            />
            <button
              type="button"
              disabled={savingPreset || groups.length === 0}
              onClick={() => void handleSavePreset()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#C8A24B]/50 bg-[#C8A24B]/12 px-4 text-sm font-extrabold text-[#7A5B1A] transition hover:bg-[#C8A24B]/20 disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              حفظ القالب
            </button>
          </div>
        </div>
      </section>

      {/* Generated Groups Grid */}
      <div
        data-testid="cooperative-groups-grid"
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        {groups.map(group => (
          <article
            key={group.groupNumber}
            className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs"
          >
            <header className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#0D5C46] text-sm font-black text-white tabular-nums">
                  {fmt(group.groupNumber)}
                </span>
                <h3 className={`font-extrabold text-slate-900 ${projectorMode ? "text-xl" : "text-base"}`}>
                  {group.nameAr}
                </h3>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 tabular-nums">
                <UsersRound className="h-3.5 w-3.5 text-[#0D5C46]" aria-hidden="true" />
                {formatArabicCount(group.members.length, "student_male", numeralMode)}
              </span>
            </header>

            <ul className="mt-3 space-y-2">
              {group.members.map(member => (
                <li
                  key={member.student.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8FAF9] px-3 py-2"
                >
                  <span className={`font-bold text-slate-900 ${projectorMode ? "text-lg" : "text-sm"}`}>
                    {member.student.name}
                  </span>
                  {member.roleAr ? (
                    <span className="rounded-full border border-[#C8A24B]/45 bg-[#C8A24B]/14 px-2.5 py-0.5 text-xs font-extrabold text-[#7A5B1A]">
                      {member.roleAr}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </div>
  );
}

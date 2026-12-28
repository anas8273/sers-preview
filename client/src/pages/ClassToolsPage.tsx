import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import {
  ClipboardCheck,
  Maximize2,
  Minimize2,
  Shuffle,
  Sparkles,
  Timer,
  Trophy,
  UsersRound,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { privateLocalStorage } from "@/lib/private-browser-storage";
import { type NumeralMode } from "@shared/arabic-plural";
import {
  DEFAULT_SAMPLE_ROSTER,
  DEFAULT_SCOREBOARD_TEAMS,
  type ClassroomStudent,
  type CooperativeGroup,
  type ExitTicketEntry,
  type ScoreboardTeam,
} from "@/components/teaching-tools/class-tools-engine";
import {
  FairPickerTool,
  type SavedRosterPreset,
} from "@/components/teaching-tools/FairPickerTool";
import { ClassTimerTool } from "@/components/teaching-tools/ClassTimerTool";
import { GroupSplitterTool } from "@/components/teaching-tools/GroupSplitterTool";
import { ScoreboardTool } from "@/components/teaching-tools/ScoreboardTool";
import { ExitTicketTool } from "@/components/teaching-tools/ExitTicketTool";

type ClassToolTabId = "picker" | "timer" | "groups" | "scoreboard" | "exit-ticket";

const TOOL_TABS: readonly {
  readonly id: ClassToolTabId;
  readonly labelAr: string;
  readonly icon: typeof Shuffle;
}[] = [
  { id: "picker", labelAr: "عجلة الاختيار العادل", icon: Shuffle },
  { id: "timer", labelAr: "مؤقّت الحصة", icon: Timer },
  { id: "groups", labelAr: "موزّع المجموعات", icon: UsersRound },
  { id: "scoreboard", labelAr: "لوحة النقاط", icon: Trophy },
  { id: "exit-ticket", labelAr: "بطاقة الخروج", icon: ClipboardCheck },
];

const VAULT_ROSTER_KEY = "sers:class-tools:local-roster-presets:v1";

export default function ClassToolsPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<ClassToolTabId>("picker");
  const [students, setStudents] = useState<ClassroomStudent[]>(() => [...DEFAULT_SAMPLE_ROSTER]);
  const [teams, setTeams] = useState<ScoreboardTeam[]>(() => [...DEFAULT_SCOREBOARD_TEAMS]);
  const [numeralMode, setNumeralMode] = useState<NumeralMode>("western");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [projectorMode, setProjectorMode] = useState(false);
  const [localRosterPresets, setLocalRosterPresets] = useState<SavedRosterPreset[]>([]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<ClassToolTabId, HTMLButtonElement | null>>({
    picker: null,
    timer: null,
    groups: null,
    scoreboard: null,
    "exit-ticket": null,
  });

  // Update document title for accessibility & tab clarity
  useEffect(() => {
    document.title = "أدوات الحصة التفاعلية للسبورة الذكية | منصة سيرس SERS";
  }, []);

  // Load local encrypted vault presets if authenticated vault is unlocked (zero raw localStorage)
  useEffect(() => {
    try {
      if (privateLocalStorage.activeScope) {
        const raw = privateLocalStorage.getItem(VAULT_ROSTER_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as SavedRosterPreset[];
          if (Array.isArray(parsed)) setLocalRosterPresets(parsed);
        }
      }
    } catch {
      // Ignore unavailable encrypted vault offline
    }
  }, [user?.id]);

  // Sync native Fullscreen exit (e.g., user presses ESC)
  useEffect(() => {
    function handleFsChange() {
      const fsActive = Boolean(document.fullscreenElement);
      if (!fsActive) setProjectorMode(false);
    }
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  const presetsQuery = trpc.teachingTools.classTools.listPresets.useQuery(undefined, {
    enabled: Boolean(user),
    retry: false,
  });

  const savePresetMutation = trpc.teachingTools.classTools.savePreset.useMutation({
    onSuccess: () => {
      void presetsQuery.refetch();
      toast.success("تم حفظ القالب في حسابك بنجاح.");
    },
    onError: error => {
      toast.error(error.message || "تعذر حفظ القالب على الخادم؛ تم الاحتفاظ به محليًا لهذه الجلسة.");
    },
  });

  const mergedRosterPresets = useMemo<SavedRosterPreset[]>(() => {
    const cloud: SavedRosterPreset[] = (presetsQuery.data ?? [])
      .filter(p => p.toolKind === "roster")
      .map(p => {
        const rawStudents = (p.payload as { students?: ClassroomStudent[] })?.students;
        return {
          id: p.id,
          name: p.name,
          className: p.className,
          students: Array.isArray(rawStudents) ? rawStudents : [],
        };
      })
      .filter(p => p.students.length > 0);
    return [...cloud, ...localRosterPresets];
  }, [presetsQuery.data, localRosterPresets]);

  async function toggleProjectorFullscreen() {
    const next = !projectorMode;
    setProjectorMode(next);
    try {
      if (next && containerRef.current && typeof containerRef.current.requestFullscreen === "function") {
        await containerRef.current.requestFullscreen();
      } else if (!next && document.fullscreenElement && typeof document.exitFullscreen === "function") {
        await document.exitFullscreen();
      }
    } catch {
      // CSS fullscreen layout already active as seamless fallback
    }
  }

  async function handleSaveRosterPreset(
    name: string,
    className: string,
    list: readonly ClassroomStudent[],
  ) {
    if (user) {
      await savePresetMutation.mutateAsync({
        name,
        className: className || undefined,
        toolKind: "roster",
        payload: { students: list },
      });
      return;
    }

    const nextLocal: SavedRosterPreset = {
      id: `local-${Date.now()}`,
      name,
      className: className || null,
      students: [...list],
    };
    const updated = [nextLocal, ...localRosterPresets].slice(0, 12);
    setLocalRosterPresets(updated);
    try {
      if (privateLocalStorage.activeScope) {
        privateLocalStorage.setItem(VAULT_ROSTER_KEY, JSON.stringify(updated));
      }
    } catch {
      // Memory fallback when offline/guest
    }
    toast.success(`تم حفظ قائمة «${name}» محليًا لهذه الحصة.`);
  }

  async function handleSaveGroupsPreset(name: string, groups: readonly CooperativeGroup[]) {
    if (!user) {
      toast.success("التوزيع جاهز للاستخدام المباشر؛ سجّل الدخول لحفظه سحابيًا بين الحصص.");
      return;
    }
    await savePresetMutation.mutateAsync({
      name,
      toolKind: "groups",
      payload: { groups },
    });
  }

  async function handleSaveScoreboardPreset(name: string, currentTeams: readonly ScoreboardTeam[]) {
    if (!user) {
      toast.success("النقاط محفوظة في الجلسة الحالية؛ سجّل الدخول للمزامنة السحابية.");
      return;
    }
    await savePresetMutation.mutateAsync({
      name,
      toolKind: "scoreboard",
      payload: { teams: currentTeams },
    });
  }

  async function handleSaveExitTicketPreset(
    name: string,
    payload: { promptTitleAr: string; promptAr: string; entries: readonly ExitTicketEntry[] },
  ) {
    if (!user) {
      toast.success("تم الاحتفاظ بنتائج بطاقة الخروج في الجلسة الحالية.");
      return;
    }
    await savePresetMutation.mutateAsync({
      name,
      toolKind: "exit_ticket",
      payload,
    });
  }

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) {
    let nextIdx: number | null = null;
    // In RTL, ArrowLeft advances to the next tab and ArrowRight goes to previous
    if (e.key === "ArrowLeft") nextIdx = (currentIdx + 1) % TOOL_TABS.length;
    else if (e.key === "ArrowRight") nextIdx = (currentIdx - 1 + TOOL_TABS.length) % TOOL_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = TOOL_TABS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = TOOL_TABS[nextIdx]!;
      setActiveTab(targetTab.id);
      tabRefs.current[targetTab.id]?.focus();
    }
  }

  return (
    <main
      ref={containerRef}
      dir="rtl"
      data-testid="class-tools-page"
      className={`min-h-screen overflow-x-hidden bg-[#F8FAF9] pb-20 transition-all ${
        projectorMode
          ? "fixed inset-0 z-50 overflow-y-auto px-4 py-4 sm:px-8 sm:py-6"
          : "px-4 pt-16 sm:px-6 lg:py-8"
      }`}
    >
      <div className={`mx-auto space-y-6 ${projectorMode ? "max-w-7xl" : "max-w-6xl"}`}>
        {/* Hero Header */}
        <header className="rounded-3xl border border-[#C8A24B]/35 bg-gradient-to-l from-[#0D5C46] to-[#0A4A38] p-5 text-white shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 md:flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1 text-xs font-extrabold text-[#F3DFA2]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  حقيبة المعلم الصفية التفاعلية
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/50 px-3 py-1 text-xs font-bold text-emerald-100">
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                  جاهز للعمل دون إنترنت 100%
                </span>
              </div>
              <h1 className="mt-3 text-2xl font-black sm:text-3xl">
                أدوات الحصة للسبورة الذكية والأجهزة اللوحية
              </h1>
              <p className="mt-1.5 max-w-2xl text-sm leading-7 text-emerald-50/90">
                عجلة اختيار عادل دون تكرار، مؤقّت أنشطة ومحطات، موزّع مجموعات تعاونية بالأدوار، لوحة نقاط فورية، وبطاقة خروج سريعة — بوضع عرض كامل للسبورة.
              </p>
            </div>

            {/* Quick Header Controls */}
            <div className="flex flex-wrap items-center gap-2 md:shrink-0">
              <button
                type="button"
                onClick={() =>
                  setNumeralMode(prev => (prev === "western" ? "arabic_indic" : "western"))
                }
                aria-label="تبديل نمط الأرقام بين ١٢٣ و 123"
                className="inline-flex min-h-11 items-center rounded-xl border border-white/25 bg-white/10 px-3.5 text-sm font-extrabold text-white transition hover:bg-white/20"
              >
                {numeralMode === "western" ? "١٢٣ ⇄ 123" : "123 ⇄ ١٢٣"}
              </button>
              <button
                type="button"
                data-testid="projector-fullscreen-btn"
                onClick={() => void toggleProjectorFullscreen()}
                aria-pressed={projectorMode}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#F3DFA2]/50 bg-[#C8A24B] px-4 text-sm font-black text-slate-950 transition hover:bg-[#D5B25E]"
              >
                {projectorMode ? (
                  <>
                    <Minimize2 className="h-4 w-4" aria-hidden="true" />
                    إنهاء وضع السبورة
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-4 w-4" aria-hidden="true" />
                    وضع العرض الكامل
                  </>
                )}
              </button>
            </div>
          </div>

          {!projectorMode ? (
            <nav aria-label="روابط سريعة لأدوات التدريس" className="mt-4 flex flex-wrap gap-2 border-t border-white/15 pt-4 text-xs font-bold">
              <Link
                href="/teaching/qudrat"
                className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
              >
                استوديو خطط القدرات والتحصيلي
              </Link>
              <Link
                href="/teaching/omr"
                className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
              >
                التصحيح الآلي المحلي OMR
              </Link>
              <Link
                href="/studio"
                className="inline-flex min-h-9 items-center rounded-lg bg-white/10 px-3 text-emerald-50 transition hover:bg-white/20"
              >
                العودة إلى استوديو المعلم
              </Link>
            </nav>
          ) : null}
        </header>

        {/* Accessible Single-Row Horizontal Scrollable Tablist */}
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
          <div
            role="tablist"
            aria-label="أدوات الحصة التفاعلية"
            className="flex gap-1.5 overflow-x-auto pb-0.5"
          >
            {TOOL_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={el => {
                    tabRefs.current[tab.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`classtools-tab-${tab.id}`}
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  data-testid={`classtools-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={e => handleTabKeyDown(e, idx)}
                  className={`relative inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-extrabold whitespace-nowrap transition ${
                    isSelected
                      ? "bg-[#0D5C46] text-white after:absolute after:inset-x-3 after:bottom-0 after:border-b-[3px] after:border-[#F3DFA2]"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{tab.labelAr}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Tool Panel */}
        <div
          role="tabpanel"
          aria-labelledby={`classtools-tab-${activeTab}`}
          className="min-w-0"
        >
          {activeTab === "picker" ? (
            <FairPickerTool
              students={students}
              onStudentsChange={setStudents}
              projectorMode={projectorMode}
              numeralMode={numeralMode}
              soundEnabled={soundEnabled}
              savedPresets={mergedRosterPresets}
              onSavePreset={handleSaveRosterPreset}
              savingPreset={savePresetMutation.isPending}
            />
          ) : null}

          {activeTab === "timer" ? (
            <ClassTimerTool
              projectorMode={projectorMode}
              numeralMode={numeralMode}
              soundEnabled={soundEnabled}
              onToggleSound={() => setSoundEnabled(prev => !prev)}
            />
          ) : null}

          {activeTab === "groups" ? (
            <GroupSplitterTool
              students={students}
              projectorMode={projectorMode}
              numeralMode={numeralMode}
              onSaveGroupsPreset={handleSaveGroupsPreset}
              savingPreset={savePresetMutation.isPending}
            />
          ) : null}

          {activeTab === "scoreboard" ? (
            <ScoreboardTool
              teams={teams}
              onTeamsChange={setTeams}
              projectorMode={projectorMode}
              numeralMode={numeralMode}
              soundEnabled={soundEnabled}
              onSaveScoreboardPreset={handleSaveScoreboardPreset}
              savingPreset={savePresetMutation.isPending}
            />
          ) : null}

          {activeTab === "exit-ticket" ? (
            <ExitTicketTool
              projectorMode={projectorMode}
              numeralMode={numeralMode}
              onSaveExitTicketPreset={handleSaveExitTicketPreset}
              savingPreset={savePresetMutation.isPending}
            />
          ) : null}
        </div>
      </div>
    </main>
  );
}

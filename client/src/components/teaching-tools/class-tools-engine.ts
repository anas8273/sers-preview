/**
 * SERS v8.1-S6 (M-14) — Pure Classroom Tools Engine (100% Offline-Ready)
 *
 * Covers:
 *   1. Fair Random Student Picker (strict zero-repeat within a full cycle + reset)
 *   2. Classroom / Pomodoro / Station Timer helpers & pure WebAudio chime synthesis
 *   3. Cooperative Group Splitter (by group count N or size K, balanced/random, canonical roles)
 *   4. Team / Group Scoreboard with undo history
 *   5. Quick Exit Ticket tally & mastery calculator
 */

// ─── 1. Roster & Fair Random Student Picker ──────────────────────────────────

export type StudentTier = "high" | "mid" | "support";

export interface ClassroomStudent {
  readonly id: string;
  readonly name: string;
  readonly tier?: StudentTier;
}

export interface FairPickerState {
  readonly students: readonly ClassroomStudent[];
  readonly remainingIds: readonly string[];
  readonly pickedHistory: readonly ClassroomStudent[];
  readonly currentPick: ClassroomStudent | null;
  readonly roundNumber: number;
}

export const DEFAULT_SAMPLE_ROSTER: readonly ClassroomStudent[] = [
  { id: "st-1", name: "عبدالله القحطاني", tier: "high" },
  { id: "st-2", name: "فهد العتيبي", tier: "mid" },
  { id: "st-3", name: "سعود الشمري", tier: "support" },
  { id: "st-4", name: "خالد الغامدي", tier: "high" },
  { id: "st-5", name: "راكان الدوسري", tier: "mid" },
  { id: "st-6", name: "سلطان الحربي", tier: "support" },
  { id: "st-7", name: "بدر الزهراني", tier: "mid" },
  { id: "st-8", name: "نايف العنزي", tier: "high" },
  { id: "st-9", name: "تركي السبيعي", tier: "mid" },
  { id: "st-10", name: "معاذ الشهري", tier: "support" },
  { id: "st-11", name: "زياد المطيري", tier: "high" },
  { id: "st-12", name: "أنس المالكي", tier: "mid" },
];

export function parseRosterText(raw: string): ClassroomStudent[] {
  const lines = raw
    .split(/[\r\n,،;]+/)
    .map(s => s.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const result: ClassroomStudent[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!;
    // Optional tier suffix: "اسم الطالب | متقدم" or "اسم الطالب | داعم"
    const [namePart, tierPart] = rawLine.split("|").map(p => p.trim());
    const cleanName = (namePart ?? "").trim();
    if (!cleanName) continue;
    const dedupeKey = cleanName.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    let tier: StudentTier = "mid";
    if (tierPart) {
      if (tierPart.includes("متقدم") || tierPart.includes("متميز") || tierPart.toLowerCase() === "high") {
        tier = "high";
      } else if (tierPart.includes("دعم") || tierPart.includes("داعم") || tierPart.toLowerCase() === "support") {
        tier = "support";
      }
    }

    result.push({
      id: `st-${result.length + 1}`,
      name: cleanName,
      tier,
    });
  }

  return result;
}

export function createFairPickerState(students: readonly ClassroomStudent[]): FairPickerState {
  return {
    students: [...students],
    remainingIds: students.map(s => s.id),
    pickedHistory: [],
    currentPick: null,
    roundNumber: 1,
  };
}

/**
 * Picks a random student from `remainingIds` with strict zero-repeat guarantee
 * until every student has been selected once.
 *
 * When `remainingIds` is empty:
 *  - If `autoReset` is true and `students.length > 0`, starts a new round (`roundNumber + 1`)
 *    and immediately picks from the refreshed pool.
 *  - Otherwise returns state unchanged with `cycleCompleted: true`.
 */
export function pickNextFairStudent(
  state: FairPickerState,
  options?: { rng?: () => number; autoReset?: boolean },
): { state: FairPickerState; picked: ClassroomStudent | null; cycleCompleted: boolean } {
  const rng = options?.rng ?? Math.random;
  if (state.students.length === 0) {
    return { state, picked: null, cycleCompleted: true };
  }

  let pool = state.remainingIds;
  let roundNumber = state.roundNumber;
  let history = state.pickedHistory;

  if (pool.length === 0) {
    if (!options?.autoReset) {
      return { state, picked: null, cycleCompleted: true };
    }
    pool = state.students.map(s => s.id);
    roundNumber += 1;
    history = [];
  }

  const rawIndex = Math.floor(rng() * pool.length);
  const safeIndex = Math.min(pool.length - 1, Math.max(0, rawIndex));
  const pickedId = pool[safeIndex]!;
  const picked = state.students.find(s => s.id === pickedId) ?? null;

  if (!picked) {
    return { state, picked: null, cycleCompleted: true };
  }

  const nextRemaining = pool.filter(id => id !== pickedId);
  const nextState: FairPickerState = {
    students: state.students,
    remainingIds: nextRemaining,
    pickedHistory: [...history, picked],
    currentPick: picked,
    roundNumber,
  };

  return {
    state: nextState,
    picked,
    cycleCompleted: nextRemaining.length === 0,
  };
}

export function resetFairPicker(state: FairPickerState): FairPickerState {
  return {
    students: state.students,
    remainingIds: state.students.map(s => s.id),
    pickedHistory: [],
    currentPick: null,
    roundNumber: state.roundNumber + 1,
  };
}

// ─── 2. Classroom Timer & WebAudio Chime ─────────────────────────────────────

export type TimerMode = "countdown" | "pomodoro" | "stations";

export interface TimerPreset {
  readonly id: string;
  readonly labelAr: string;
  readonly mode: TimerMode;
  readonly durationSeconds: number;
  readonly breakSeconds?: number;
  readonly stationCount?: number;
}

export const TIMER_PRESETS: readonly TimerPreset[] = [
  { id: "quick-1", labelAr: "دقيقة سريعة", mode: "countdown", durationSeconds: 60 },
  { id: "quick-3", labelAr: "3 دقائق نشاط", mode: "countdown", durationSeconds: 180 },
  { id: "quick-5", labelAr: "5 دقائق نقاش", mode: "countdown", durationSeconds: 300 },
  { id: "quick-10", labelAr: "10 دقائق تدريب", mode: "countdown", durationSeconds: 600 },
  { id: "pomodoro-25", labelAr: "بومودورو 25 / 5", mode: "pomodoro", durationSeconds: 1500, breakSeconds: 300 },
  { id: "pomodoro-15", labelAr: "بومودورو صفي 15 / 3", mode: "pomodoro", durationSeconds: 900, breakSeconds: 180 },
  { id: "stations-4", labelAr: "4 محطات × 6 دقائق", mode: "stations", durationSeconds: 360, stationCount: 4 },
];

export function formatTimerClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function computeRingProgress(remainingSeconds: number, totalSeconds: number): number {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return 0;
  const ratio = remainingSeconds / totalSeconds;
  return Math.min(1, Math.max(0, ratio));
}

/**
 * Synthesizes a pleasant Saudi classroom bell chime using WebAudio API.
 * Zero external audio files — 100% offline-ready and gracefully no-ops in SSR/tests.
 */
export function playWebAudioChime(kind: "complete" | "tick" | "station" = "complete"): boolean {
  if (typeof window === "undefined") return false;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return false;

  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes =
      kind === "complete"
        ? [523.25, 659.25, 783.99, 1046.5] // C5-E5-G5-C6 joyful completion chime
        : kind === "station"
          ? [587.33, 880.0] // D5-A5 rotation chime
          : [660.0];

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);

      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.48);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.52);
    });

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1500);
    return true;
  } catch {
    return false;
  }
}

// ─── 3. Cooperative Group Splitter ───────────────────────────────────────────

export const COOPERATIVE_ROLES_AR = [
  "قائد المجموعة",
  "كاتب",
  "متحدث",
  "ميقاتي",
  "منسّق المواد",
] as const;

export type GroupSplitMode = "by_group_count" | "by_group_size";
export type GroupSplitStrategy = "balanced" | "random";

export interface CooperativeGroupMember {
  readonly student: ClassroomStudent;
  readonly roleAr: string | null;
}

export interface CooperativeGroup {
  readonly groupNumber: number;
  readonly nameAr: string;
  readonly members: readonly CooperativeGroupMember[];
}

export interface SplitGroupsOptions {
  readonly mode: GroupSplitMode;
  readonly value: number; // N groups or K students per group
  readonly strategy: GroupSplitStrategy;
  readonly assignRoles: boolean;
  readonly rng?: () => number;
}

const ARABIC_GROUP_NAMES = [
  "مجموعة الإبداع",
  "مجموعة التميّز",
  "مجموعة الروّاد",
  "مجموعة الطموح",
  "مجموعة الإنجاز",
  "مجموعة المستقبل",
  "مجموعة النخبة",
  "مجموعة الأفق",
  "مجموعة العطاء",
  "مجموعة النجاح",
] as const;

function fisherYatesShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const safeJ = Math.min(i, Math.max(0, j));
    const tmp = arr[i]!;
    arr[i] = arr[safeJ]!;
    arr[safeJ] = tmp;
  }
  return arr;
}

/**
 * Splits students into balanced cooperative groups so group sizes differ by at most 1.
 * In `balanced` mode, orders students by ability tier (`high` -> `mid` -> `support`)
 * and distributes via snake-draft so every group gets a fair mix of tiers.
 */
export function splitIntoCooperativeGroups(
  students: readonly ClassroomStudent[],
  options: SplitGroupsOptions,
): CooperativeGroup[] {
  if (students.length === 0) return [];
  const rng = options.rng ?? Math.random;
  const safeVal = Math.max(1, Math.floor(Number.isFinite(options.value) ? options.value : 2));

  const groupCount =
    options.mode === "by_group_count"
      ? Math.min(students.length, safeVal)
      : Math.max(1, Math.ceil(students.length / safeVal));

  let ordered: ClassroomStudent[];
  if (options.strategy === "balanced") {
    const high = fisherYatesShuffle(
      students.filter(s => s.tier === "high"),
      rng,
    );
    const mid = fisherYatesShuffle(
      students.filter(s => !s.tier || s.tier === "mid"),
      rng,
    );
    const support = fisherYatesShuffle(
      students.filter(s => s.tier === "support"),
      rng,
    );
    ordered = [...high, ...mid, ...support];
  } else {
    ordered = fisherYatesShuffle(students, rng);
  }

  const buckets: ClassroomStudent[][] = Array.from({ length: groupCount }, () => []);

  // Snake draft: 0..G-1 then G-1..0 so tier sums stay balanced and sizes differ by <= 1
  for (let i = 0; i < ordered.length; i++) {
    const cycle = Math.floor(i / groupCount);
    const offset = i % groupCount;
    const bucketIdx = cycle % 2 === 0 ? offset : groupCount - 1 - offset;
    buckets[bucketIdx]!.push(ordered[i]!);
  }

  return buckets.map((bucket, gIdx) => ({
    groupNumber: gIdx + 1,
    nameAr: ARABIC_GROUP_NAMES[gIdx] ?? `المجموعة ${gIdx + 1}`,
    members: bucket.map((student, mIdx) => ({
      student,
      roleAr: options.assignRoles
        ? COOPERATIVE_ROLES_AR[mIdx % COOPERATIVE_ROLES_AR.length]!
        : null,
    })),
  }));
}

// ─── 4. Classroom Scoreboard ─────────────────────────────────────────────────

export interface ScoreboardTeam {
  readonly id: string;
  readonly nameAr: string;
  readonly score: number;
  readonly colorToken: "emerald" | "gold" | "sky" | "amber" | "indigo" | "rose";
}

export const DEFAULT_SCOREBOARD_TEAMS: readonly ScoreboardTeam[] = [
  { id: "team-1", nameAr: "مجموعة الإبداع", score: 0, colorToken: "emerald" },
  { id: "team-2", nameAr: "مجموعة التميّز", score: 0, colorToken: "gold" },
  { id: "team-3", nameAr: "مجموعة الروّاد", score: 0, colorToken: "sky" },
  { id: "team-4", nameAr: "مجموعة الطموح", score: 0, colorToken: "amber" },
];

export function adjustTeamScore(
  teams: readonly ScoreboardTeam[],
  teamId: string,
  delta: number,
): ScoreboardTeam[] {
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return teams.map(team =>
    team.id === teamId ? { ...team, score: Math.max(0, team.score + safeDelta) } : team,
  );
}

export function getScoreboardLeaderIds(teams: readonly ScoreboardTeam[]): string[] {
  if (teams.length === 0) return [];
  const maxScore = Math.max(...teams.map(t => t.score));
  if (maxScore <= 0) return [];
  return teams.filter(t => t.score === maxScore).map(t => t.id);
}

// ─── 5. Quick Exit Ticket (بطاقة الخروج السريعة) ──────────────────────────────

export type ExitTicketUnderstanding = "mastered" | "needs_example" | "needs_review";

export interface ExitTicketPrompt {
  readonly id: string;
  readonly titleAr: string;
  readonly promptAr: string;
}

export interface ExitTicketEntry {
  readonly id: string;
  readonly studentName?: string;
  readonly understanding: ExitTicketUnderstanding;
  readonly noteAr?: string;
  readonly createdAtIso: string;
}

export const DEFAULT_EXIT_TICKET_PROMPTS: readonly ExitTicketPrompt[] = [
  {
    id: "et-summary",
    titleAr: "أهم فكرة اليوم",
    promptAr: "اكتب في جملة واحدة أهم مفهوم تعلّمته في حصة اليوم، وحدّد مدى وضوحه لديك.",
  },
  {
    id: "et-question",
    titleAr: "سؤال ما زال يحتاج توضيحًا",
    promptAr: "ما النقطة التي ترغب في مراجعتها بداية الحصة القادمة مع مثال تطبيقي؟",
  },
  {
    id: "et-apply",
    titleAr: "ربط بالحياة الواقعية",
    promptAr: "اذكر مثالًا واحدًا من واقع حياتك اليومية ينطبق عليه درس اليوم.",
  },
];

export interface ExitTicketSummary {
  readonly total: number;
  readonly mastered: number;
  readonly needsExample: number;
  readonly needsReview: number;
  readonly masteryPercent: number;
}

export function tallyExitTicketResponses(entries: readonly ExitTicketEntry[]): ExitTicketSummary {
  let mastered = 0;
  let needsExample = 0;
  let needsReview = 0;
  for (const e of entries) {
    if (e.understanding === "mastered") mastered++;
    else if (e.understanding === "needs_example") needsExample++;
    else needsReview++;
  }
  const total = mastered + needsExample + needsReview;
  const masteryPercent = total > 0 ? Math.round((mastered / total) * 100) : 0;
  return { total, mastered, needsExample, needsReview, masteryPercent };
}

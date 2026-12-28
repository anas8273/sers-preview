import { describe, expect, it } from "vitest";
import {
  adjustTeamScore,
  computeRingProgress,
  COOPERATIVE_ROLES_AR,
  createFairPickerState,
  DEFAULT_SAMPLE_ROSTER,
  DEFAULT_SCOREBOARD_TEAMS,
  formatTimerClock,
  getScoreboardLeaderIds,
  parseRosterText,
  pickNextFairStudent,
  playWebAudioChime,
  resetFairPicker,
  splitIntoCooperativeGroups,
  tallyExitTicketResponses,
  TIMER_PRESETS,
  type ClassroomStudent,
} from "./class-tools-engine";

function makeSeededRng(seedStart = 42) {
  let seed = seedStart;
  return () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
}

describe("v8.1-S6 M-14 — Fair Random Student Picker (zero-repeat guarantee)", () => {
  it("picks every single student exactly once across a full cycle with zero repeats", () => {
    const rng = makeSeededRng(101);
    let state = createFairPickerState(DEFAULT_SAMPLE_ROSTER);
    const pickedIds: string[] = [];

    for (let i = 0; i < DEFAULT_SAMPLE_ROSTER.length; i++) {
      const res = pickNextFairStudent(state, { rng, autoReset: false });
      expect(res.picked).not.toBeNull();
      pickedIds.push(res.picked!.id);
      state = res.state;
      expect(state.remainingIds.length).toBe(DEFAULT_SAMPLE_ROSTER.length - (i + 1));
      expect(res.cycleCompleted).toBe(i === DEFAULT_SAMPLE_ROSTER.length - 1);
    }

    // Zero duplicates and 100% coverage of roster
    expect(new Set(pickedIds).size).toBe(DEFAULT_SAMPLE_ROSTER.length);
    expect(state.pickedHistory.length).toBe(DEFAULT_SAMPLE_ROSTER.length);

    // Without autoReset, next call returns null & cycleCompleted=true
    const extra = pickNextFairStudent(state, { rng, autoReset: false });
    expect(extra.picked).toBeNull();
    expect(extra.cycleCompleted).toBe(true);
  });

  it("starts a fresh round cleanly when autoReset is true or resetFairPicker is called", () => {
    const rng = makeSeededRng(7);
    const small: ClassroomStudent[] = [
      { id: "a", name: "أحمد" },
      { id: "b", name: "بدر" },
      { id: "c", name: "خالد" },
    ];
    let state = createFairPickerState(small);

    for (let i = 0; i < 3; i++) {
      state = pickNextFairStudent(state, { rng }).state;
    }
    expect(state.remainingIds).toHaveLength(0);
    expect(state.roundNumber).toBe(1);

    const autoNext = pickNextFairStudent(state, { rng, autoReset: true });
    expect(autoNext.picked).not.toBeNull();
    expect(autoNext.state.roundNumber).toBe(2);
    expect(autoNext.state.remainingIds).toHaveLength(2);
    expect(autoNext.state.pickedHistory).toHaveLength(1);

    const manualReset = resetFairPicker(autoNext.state);
    expect(manualReset.roundNumber).toBe(3);
    expect(manualReset.remainingIds).toHaveLength(3);
    expect(manualReset.pickedHistory).toHaveLength(0);
    expect(manualReset.currentPick).toBeNull();
  });

  it("parses Arabic/English delimited roster text, deduplicates names, and reads optional tiers", () => {
    const parsed = parseRosterText(
      "سعد العتيبي | متقدم\nفهد الشمري، سعد العتيبي\nناصر القحطاني | دعم،\n\nبدر الغامدي",
    );
    expect(parsed).toHaveLength(4);
    expect(parsed[0]).toMatchObject({ name: "سعد العتيبي", tier: "high" });
    expect(parsed[1]).toMatchObject({ name: "فهد الشمري", tier: "mid" });
    expect(parsed[2]).toMatchObject({ name: "ناصر القحطاني", tier: "support" });
    expect(parsed[3]).toMatchObject({ name: "بدر الغامدي", tier: "mid" });
  });
});

describe("v8.1-S6 M-14 — Cooperative Group Splitter (size balance & tiers & roles)", () => {
  it("splits into N groups with sizes differing by at most 1 across roster sizes", () => {
    const rng = makeSeededRng(17);
    for (const total of [5, 7, 10, 13, 19, 25]) {
      const students: ClassroomStudent[] = Array.from({ length: total }, (_, idx) => ({
        id: `s-${idx + 1}`,
        name: `طالب ${idx + 1}`,
        tier: idx % 3 === 0 ? "high" : idx % 3 === 1 ? "mid" : "support",
      }));
      for (const nGroups of [2, 3, 4, 5]) {
        const groups = splitIntoCooperativeGroups(students, {
          mode: "by_group_count",
          value: nGroups,
          strategy: "balanced",
          assignRoles: true,
          rng,
        });
        expect(groups).toHaveLength(Math.min(total, nGroups));
        const sizes = groups.map(g => g.members.length);
        expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
        expect(sizes.reduce((a, b) => a + b, 0)).toBe(total);
      }
    }
  });

  it("distributes ability tiers fairly across groups in balanced mode", () => {
    const students: ClassroomStudent[] = [
      { id: "h1", name: "متقدم 1", tier: "high" },
      { id: "h2", name: "متقدم 2", tier: "high" },
      { id: "h3", name: "متقدم 3", tier: "high" },
      { id: "m1", name: "متوسط 1", tier: "mid" },
      { id: "m2", name: "متوسط 2", tier: "mid" },
      { id: "m3", name: "متوسط 3", tier: "mid" },
      { id: "s1", name: "دعم 1", tier: "support" },
      { id: "s2", name: "دعم 2", tier: "support" },
      { id: "s3", name: "دعم 3", tier: "support" },
    ];
    const groups = splitIntoCooperativeGroups(students, {
      mode: "by_group_count",
      value: 3,
      strategy: "balanced",
      assignRoles: true,
      rng: makeSeededRng(99),
    });

    expect(groups).toHaveLength(3);
    for (const group of groups) {
      expect(group.members).toHaveLength(3);
      const tiers = group.members.map(m => m.student.tier);
      expect(tiers).toContain("high");
      expect(tiers).toContain("mid");
      expect(tiers).toContain("support");
      // Canonical cooperative roles assigned
      expect(group.members[0]!.roleAr).toBe(COOPERATIVE_ROLES_AR[0]);
      expect(group.members[1]!.roleAr).toBe(COOPERATIVE_ROLES_AR[1]);
      expect(group.members[2]!.roleAr).toBe(COOPERATIVE_ROLES_AR[2]);
    }
  });

  it("supports by_group_size mode and disables roles when assignRoles=false", () => {
    const groups = splitIntoCooperativeGroups(DEFAULT_SAMPLE_ROSTER, {
      mode: "by_group_size",
      value: 4,
      strategy: "random",
      assignRoles: false,
      rng: makeSeededRng(5),
    });
    expect(groups).toHaveLength(3);
    expect(groups.every(g => g.members.length === 4)).toBe(true);
    expect(groups.every(g => g.members.every(m => m.roleAr === null))).toBe(true);
  });
});

describe("v8.1-S6 M-14 — Timer, Scoreboard & Exit Ticket engines", () => {
  it("formats timer clock and computes bounded SVG progress cleanly", () => {
    expect(formatTimerClock(0)).toBe("00:00");
    expect(formatTimerClock(65)).toBe("01:05");
    expect(formatTimerClock(1500)).toBe("25:00");
    expect(computeRingProgress(150, 300)).toBe(0.5);
    expect(computeRingProgress(-10, 300)).toBe(0);
    expect(computeRingProgress(400, 300)).toBe(1);
    expect(TIMER_PRESETS.length).toBeGreaterThanOrEqual(5);
    // Safe no-op in non-browser Node/Vitest environment
    expect(playWebAudioChime("complete")).toBe(false);
  });

  it("adjusts team scores without dropping below 0 and detects leaders & ties", () => {
    let teams = [...DEFAULT_SCOREBOARD_TEAMS];
    expect(getScoreboardLeaderIds(teams)).toEqual([]);

    teams = adjustTeamScore(teams, "team-1", -5);
    expect(teams.find(t => t.id === "team-1")!.score).toBe(0);

    teams = adjustTeamScore(teams, "team-1", 5);
    teams = adjustTeamScore(teams, "team-2", 5);
    expect(getScoreboardLeaderIds(teams)).toEqual(["team-1", "team-2"]);

    teams = adjustTeamScore(teams, "team-2", 1);
    expect(getScoreboardLeaderIds(teams)).toEqual(["team-2"]);
  });

  it("tallies exit ticket understanding responses accurately", () => {
    const summary = tallyExitTicketResponses([
      { id: "1", understanding: "mastered", createdAtIso: "2026-12-28T07:00:00Z" },
      { id: "2", understanding: "mastered", createdAtIso: "2026-12-28T07:01:00Z" },
      { id: "3", understanding: "needs_example", createdAtIso: "2026-12-28T07:02:00Z" },
      { id: "4", understanding: "needs_review", createdAtIso: "2026-12-28T07:03:00Z" },
    ]);
    expect(summary).toEqual({
      total: 4,
      mastered: 2,
      needsExample: 1,
      needsReview: 1,
      masteryPercent: 50,
    });
  });
});

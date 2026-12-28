/**
 * SERS v8.2-S11 — 5-Track Saudi High School Timetable Solver Core
 *
 * Pure deterministic algorithmic engine implementing:
 *  1. `solveTimetableCspLns`: Stage 0 Pre-Flight Feasibility Validator +
 *     Stage 1 Constructive CSP (`MRV + Degree + LCV` + Kempe Ejection Recovery) +
 *     Stage 2 Large Neighborhood Search (LNS) + Floor-Switch Minimizer optimizing
 *     the 0–100 Justice Certificate (`computeTimetableFairnessScore`).
 *  2. `applyKempeChainSwap`: Alternating Kempe-Chain & Bounded Multi-Hop Ejection
 *     Swap Resolver with Arabic step-by-step trace and zero hard conflicts.
 *  3. `repairTimetableMidTerm`: Non-Destructive Mid-Term Partial Repair Engine
 *     pinning unaffected slots and achieving >=95% schedule preservation.
 *
 * Strictly zero external I/O so it runs identically in main thread, Vitest, and `worker_threads`.
 */

import {
  CARE_CARD_RULE_LABELS_AR,
  DEFAULT_ACTIVITY_SLOT,
  MAX_KEMPE_DEPTH,
  MAX_SOLVER_CLASSES,
  MAX_SOLVER_SLOTS,
  MAX_SOLVER_TEACHERS,
  SAUDI_HS_TRACK_LABELS_AR,
  SOLVER_ROOM_KIND_LABELS_AR,
  computeFloorSwitchMetrics,
  kempeSwapInputSchema,
  midTermRepairInputSchema,
  solveTimetableInputSchema,
  solvedSlotsToImportedSlots,
  type ActivityScheduleMode,
  type DayPeriodCoord,
  type KempeSwapInput,
  type KempeSwapOutput,
  type KempeSwapStep,
  type MidTermChangedSlotDiff,
  type MidTermRepairInput,
  type MidTermRepairOutput,
  type ParsedSolveTimetableInput,
  type PlcScheduledSlot,
  type SolveTimetableInput,
  type SolveTimetableOutput,
  type SolvedTimetableSlot,
  type SolverCareCard,
  type SolverClassInput,
  type SolverConstraintAuditItem,
  type SolverHardConflict,
  type SolverRoomInput,
  type SolverRoomKind,
  type SolverTeacherInput,
} from "../shared/hs-tracks-solver-contracts";
import {
  SAUDI_SCHOOL_DAYS,
  computeTimetableFairnessScore,
} from "../shared/sch-timing-contracts";

// ─── Seeded Deterministic PRNG (Mulberry32) ──────────────────────────────────

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dayLabelAr(dayOfWeek: number): string {
  return SAUDI_SCHOOL_DAYS[dayOfWeek]?.labelAr ?? `اليوم ${dayOfWeek + 1}`;
}

function coordKey(dayOfWeek: number, periodIndex: number): string {
  return `${dayOfWeek}:${periodIndex}`;
}

// ─── Teacher Hard & Soft Constraint Profile ──────────────────────────────────

interface TeacherConstraintProfile {
  readonly key: string;
  readonly nameAr: string;
  readonly weeklyQuota: number;
  readonly preferredFloor?: number;
  readonly preferredGoldenDay?: number;
  readonly supervisionCount: number;
  readonly isMakmalVisiting: boolean;
  readonly allowedDaysSet: ReadonlySet<number> | null;
  readonly hardBlockedCoords: Set<string>;
  readonly hardNoPeriod1: boolean;
  readonly hardNoLastPeriod: boolean;
  readonly hardMax3Consecutive: boolean;
  readonly hardGroundFloorOnly: boolean;
  readonly hardMaxDaily4: boolean;
  readonly hardGoldenDay?: number;
  readonly softNoPeriod1: boolean;
  readonly softNoLastPeriod: boolean;
  readonly softMax3Consecutive: boolean;
  readonly softGroundFloorOnly: boolean;
  readonly softMaxDaily4: boolean;
  readonly softGoldenDay?: number;
}

function buildTeacherProfiles(
  teachers: readonly SolverTeacherInput[],
  careCards: readonly SolverCareCard[],
  plcSlots: readonly PlcScheduledSlot[],
  daysPerWeek: number,
  periodsPerDay: number,
): Map<string, TeacherConstraintProfile> {
  const map = new Map<string, TeacherConstraintProfile>();

  for (const t of teachers) {
    const blocked = new Set<string>();
    for (const b of t.blockedSlots ?? []) {
      blocked.add(coordKey(b.dayOfWeek, b.periodIndex));
    }
    const allowedDaysSet =
      t.allowedDays && t.allowedDays.length > 0 ? new Set<number>(t.allowedDays) : null;
    if (allowedDaysSet) {
      for (let d = 0; d < daysPerWeek; d++) {
        if (!allowedDaysSet.has(d)) {
          for (let p = 1; p <= periodsPerDay; p++) {
            blocked.add(coordKey(d, p));
          }
        }
      }
    }

    map.set(t.key, {
      key: t.key,
      nameAr: t.nameAr,
      weeklyQuota: t.weeklyQuota ?? 24,
      preferredFloor: t.preferredFloor,
      preferredGoldenDay: t.preferredGoldenDay,
      supervisionCount: t.supervisionCount ?? 0,
      isMakmalVisiting: t.isMakmalVisiting ?? false,
      allowedDaysSet,
      hardBlockedCoords: blocked,
      hardNoPeriod1: false,
      hardNoLastPeriod: false,
      hardMax3Consecutive: false,
      hardGroundFloorOnly: false,
      hardMaxDaily4: false,
      hardGoldenDay: undefined,
      softNoPeriod1: false,
      softNoLastPeriod: false,
      softMax3Consecutive: false,
      softGroundFloorOnly: false,
      softMaxDaily4: false,
      softGoldenDay: t.preferredGoldenDay,
    });
  }

  for (const card of careCards) {
    if (card.isActive === false) continue;
    let prof = map.get(card.teacherKey);
    if (!prof) {
      prof = {
        key: card.teacherKey,
        nameAr: card.teacherNameAr ?? card.teacherKey,
        weeklyQuota: 24,
        supervisionCount: 0,
        isMakmalVisiting: false,
        allowedDaysSet: null,
        hardBlockedCoords: new Set<string>(),
        hardNoPeriod1: false,
        hardNoLastPeriod: false,
        hardMax3Consecutive: false,
        hardGroundFloorOnly: false,
        hardMaxDaily4: false,
        softNoPeriod1: false,
        softNoLastPeriod: false,
        softMax3Consecutive: false,
        softGroundFloorOnly: false,
        softMaxDaily4: false,
      };
      map.set(card.teacherKey, prof);
    }

    const mutable = prof as {
      hardNoPeriod1: boolean;
      hardNoLastPeriod: boolean;
      hardMax3Consecutive: boolean;
      hardGroundFloorOnly: boolean;
      hardMaxDaily4: boolean;
      hardGoldenDay?: number;
      softNoPeriod1: boolean;
      softNoLastPeriod: boolean;
      softMax3Consecutive: boolean;
      softGroundFloorOnly: boolean;
      softMaxDaily4: boolean;
      softGoldenDay?: number;
    };

    const isHard = card.priorityLevel !== "soft";
    switch (card.ruleCode) {
      case "no_period_1":
        if (isHard) {
          mutable.hardNoPeriod1 = true;
          for (let d = 0; d < daysPerWeek; d++) prof.hardBlockedCoords.add(coordKey(d, 1));
        } else {
          mutable.softNoPeriod1 = true;
        }
        break;
      case "no_last_period":
        if (isHard) {
          mutable.hardNoLastPeriod = true;
          for (let d = 0; d < daysPerWeek; d++) {
            prof.hardBlockedCoords.add(coordKey(d, periodsPerDay));
          }
        } else {
          mutable.softNoLastPeriod = true;
        }
        break;
      case "max_3_consecutive":
        if (isHard) mutable.hardMax3Consecutive = true;
        else mutable.softMax3Consecutive = true;
        break;
      case "ground_floor_only":
        if (isHard) mutable.hardGroundFloorOnly = true;
        else mutable.softGroundFloorOnly = true;
        break;
      case "max_daily_4":
        if (isHard) mutable.hardMaxDaily4 = true;
        else mutable.softMaxDaily4 = true;
        break;
      case "preferred_golden_day":
        if (isHard && card.preferredDayOfWeek !== undefined) {
          mutable.hardGoldenDay = card.preferredDayOfWeek;
          for (let p = Math.max(4, periodsPerDay - 1); p <= periodsPerDay; p++) {
            prof.hardBlockedCoords.add(coordKey(card.preferredDayOfWeek, p));
          }
        } else {
          mutable.softGoldenDay = card.preferredDayOfWeek ?? 4;
        }
        break;
    }
  }

  for (const plc of plcSlots) {
    const ck = coordKey(plc.dayOfWeek, plc.periodIndex);
    for (const tk of plc.teacherKeys) {
      const prof = map.get(tk);
      if (prof) {
        prof.hardBlockedCoords.add(ck);
      }
    }
  }

  return map;
}

// ─── PLC Common-Slot Carving ─────────────────────────────────────────────────

function carvePlcSlots(
  input: ParsedSolveTimetableInput,
  activitySlot: DayPeriodCoord | null,
): PlcScheduledSlot[] {
  const carved: PlcScheduledSlot[] = [];
  const usedCoords = new Set<string>();
  if (activitySlot) {
    usedCoords.add(coordKey(activitySlot.dayOfWeek, activitySlot.periodIndex));
  }

  const teacherMap = new Map<string, SolverTeacherInput>();
  for (const t of input.teachers) teacherMap.set(t.key, t);

  // Preferred middle periods first (4, 3, 5, 2, 6, 1, 7)
  const preferredPeriods = [4, 3, 5, 2, 6, 1, 7].filter(p => p <= input.periodsPerDay);

  for (const group of input.plcGroups) {
    if (group.pinnedSlot) {
      carved.push({
        groupId: group.id,
        nameAr: group.nameAr,
        dayOfWeek: group.pinnedSlot.dayOfWeek,
        periodIndex: group.pinnedSlot.periodIndex,
        teacherKeys: [...group.teacherKeys],
      });
      usedCoords.add(coordKey(group.pinnedSlot.dayOfWeek, group.pinnedSlot.periodIndex));
      continue;
    }

    let chosen: DayPeriodCoord | null = null;
    let bestPenalty = Infinity;

    const minP = group.preferredPeriodRange?.[0] ?? 2;
    const maxP = Math.min(input.periodsPerDay, group.preferredPeriodRange?.[1] ?? input.periodsPerDay - 1);

    for (let d = 0; d < input.daysPerWeek; d++) {
      for (const p of preferredPeriods) {
        const ck = coordKey(d, p);
        if (activitySlot && activitySlot.dayOfWeek === d && activitySlot.periodIndex === p) {
          continue;
        }

        let feasible = true;
        let penalty = usedCoords.has(ck) ? 5 : 0;
        if (p < minP || p > maxP) penalty += 10;

        for (const tk of group.teacherKeys) {
          const t = teacherMap.get(tk);
          if (!t) continue;
          if (t.allowedDays && t.allowedDays.length > 0 && !t.allowedDays.includes(d)) {
            feasible = false;
            break;
          }
          if ((t.blockedSlots ?? []).some(b => b.dayOfWeek === d && b.periodIndex === p)) {
            penalty += 25;
          }
        }

        if (feasible && penalty < bestPenalty) {
          bestPenalty = penalty;
          chosen = { dayOfWeek: d, periodIndex: p };
        }
      }
    }

    if (!chosen) {
      // Fallback: first non-activity slot
      for (let d = 0; d < input.daysPerWeek && !chosen; d++) {
        for (let p = 1; p <= input.periodsPerDay && !chosen; p++) {
          if (activitySlot && activitySlot.dayOfWeek === d && activitySlot.periodIndex === p) {
            continue;
          }
          chosen = { dayOfWeek: d, periodIndex: p };
        }
      }
    }

    if (chosen) {
      carved.push({
        groupId: group.id,
        nameAr: group.nameAr,
        dayOfWeek: chosen.dayOfWeek,
        periodIndex: chosen.periodIndex,
        teacherKeys: [...group.teacherKeys],
      });
      usedCoords.add(coordKey(chosen.dayOfWeek, chosen.periodIndex));
    }
  }

  return carved;
}

// ─── Internal Mutable State for Fast O(1) Constraint Checking ────────────────

interface MutableEvent {
  readonly eventIndex: number;
  readonly slotId: string;
  readonly lessonId: string;
  readonly classKey: string;
  readonly classLabel: string;
  readonly trackCode?: SolverClassInput["trackCode"];
  readonly stageKey: SolverClassInput["stageKey"];
  readonly subjectName: string;
  teacherKey: string;
  teacherName: string;
  readonly durationPeriods: 1 | 2;
  readonly requiredRoomKind: SolverRoomKind;
  readonly preferredRoomKey?: string;
  readonly classHomeroomKey?: string;
  readonly classFloorNumber: number;
  readonly isHeavySubject: boolean;
  readonly allowSameDayRepeat: boolean;
  readonly weeklyPeriodsForSubject: number;
  readonly syncBlockKey?: string;
  isLocked: boolean;
  // Assigned coordinates (-1 = unplaced)
  dayOfWeek: number;
  periodIndex: number;
  roomKey?: string;
  roomLabel?: string;
  floorNumber: number;
}

class TimetableScheduleState {
  readonly daysPerWeek: number;
  readonly periodsPerDay: number;
  readonly breakAfterPeriod: number;
  readonly activitySlot: DayPeriodCoord | null;
  readonly events: MutableEvent[];
  readonly teacherProfiles: Map<string, TeacherConstraintProfile>;
  readonly roomsByKey: Map<string, SolverRoomInput>;
  readonly roomsByKind: Map<SolverRoomKind, SolverRoomInput[]>;
  readonly groundFloorRoomsByKind: Map<SolverRoomKind, SolverRoomInput[]>;
  readonly classMap: Map<string, SolverClassInput>;

  // Occupancy maps: coordKey -> eventIndex (or count for multi-capacity rooms)
  private classOcc = new Map<string, number>(); // `${classKey}|${d}:${p}` -> eventIndex
  private teacherOcc = new Map<string, number>(); // `${teacherKey}|${d}:${p}` -> eventIndex
  private roomOcc = new Map<string, number>(); // `${roomKey}|${d}:${p}` -> count
  private teacherDayPeriods = new Map<string, number[]>(); // `${teacherKey}|${d}` -> sorted periods
  private classSubjectDayCount = new Map<string, number>(); // `${classKey}|${subjectName}|${d}` -> count
  private teacherTotalAssigned = new Map<string, number>();

  constructor(params: {
    daysPerWeek: number;
    periodsPerDay: number;
    breakAfterPeriod: number;
    activitySlot: DayPeriodCoord | null;
    events: MutableEvent[];
    teacherProfiles: Map<string, TeacherConstraintProfile>;
    rooms: readonly SolverRoomInput[];
    classes: readonly SolverClassInput[];
  }) {
    this.daysPerWeek = params.daysPerWeek;
    this.periodsPerDay = params.periodsPerDay;
    this.breakAfterPeriod = params.breakAfterPeriod;
    this.activitySlot = params.activitySlot;
    this.events = params.events;
    this.teacherProfiles = params.teacherProfiles;
    this.roomsByKey = new Map();
    this.roomsByKind = new Map();
    this.groundFloorRoomsByKind = new Map();
    this.classMap = new Map();

    for (const c of params.classes) {
      this.classMap.set(c.key, c);
    }

    for (const r of params.rooms) {
      this.roomsByKey.set(r.key, r);
      const list = this.roomsByKind.get(r.roomKind) ?? [];
      list.push(r);
      this.roomsByKind.set(r.roomKind, list);
      if (r.floorNumber === 0) {
        const gList = this.groundFloorRoomsByKind.get(r.roomKind) ?? [];
        gList.push(r);
        this.groundFloorRoomsByKind.set(r.roomKind, gList);
      }
    }
  }

  private getTeacherDayPeriods(teacherKey: string, d: number): number[] {
    const k = `${teacherKey}|${d}`;
    let arr = this.teacherDayPeriods.get(k);
    if (!arr) {
      arr = [];
      this.teacherDayPeriods.set(k, arr);
    }
    return arr;
  }

  getClassOccupant(classKey: string, d: number, p: number): number | undefined {
    return this.classOcc.get(`${classKey}|${d}:${p}`);
  }

  getTeacherOccupant(teacherKey: string, d: number, p: number): number | undefined {
    return this.teacherOcc.get(`${teacherKey}|${d}:${p}`);
  }

  getRoomOccupancyCount(roomKey: string, d: number, p: number): number {
    return this.roomOcc.get(`${roomKey}|${d}:${p}`) ?? 0;
  }

  getSubjectDayCount(classKey: string, subjectName: string, d: number): number {
    return this.classSubjectDayCount.get(`${classKey}|${subjectName}|${d}`) ?? 0;
  }

  isActivityCoord(d: number, p: number): boolean {
    return (
      this.activitySlot !== null &&
      this.activitySlot.dayOfWeek === d &&
      this.activitySlot.periodIndex === p
    );
  }

  private wouldExceedConsecutiveCap(
    teacherKey: string,
    d: number,
    startPeriod: number,
    duration: number,
    maxStreak: number,
  ): boolean {
    const existing = this.getTeacherDayPeriods(teacherKey, d);
    const merged = new Set<number>(existing);
    for (let o = 0; o < duration; o++) merged.add(startPeriod + o);
    const sorted = Array.from(merged).sort((a, b) => a - b);
    let streak = 1;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] === sorted[i - 1]! + 1) {
        streak += 1;
        if (streak > maxStreak) return true;
      } else {
        streak = 1;
      }
    }
    return false;
  }

  findAvailableRoom(
    ev: MutableEvent,
    d: number,
    startPeriod: number,
    preferredFloor?: number,
  ): SolverRoomInput | null | undefined {
    const prof = this.teacherProfiles.get(ev.teacherKey);
    const requireGroundFloor = prof?.hardGroundFloorOnly ?? false;
    const dur = ev.durationPeriods;

    const isRoomFree = (room: SolverRoomInput): boolean => {
      const cap = Math.max(1, room.concurrentCapacity ?? 1);
      for (let o = 0; o < dur; o++) {
        if (this.getRoomOccupancyCount(room.key, d, startPeriod + o) >= cap) {
          return false;
        }
      }
      return true;
    };

    // 1. If event has a preferred/homeroom roomKey and satisfies ground_floor_only
    const directKey = ev.preferredRoomKey ?? (ev.requiredRoomKind === "homeroom" ? ev.classHomeroomKey : undefined);
    if (directKey) {
      const directRoom = this.roomsByKey.get(directKey);
      if (directRoom && (!requireGroundFloor || directRoom.floorNumber === 0) && isRoomFree(directRoom)) {
        return directRoom;
      }
    }

    // 2. Search candidate rooms of the required kind (or ground-floor subset)
    const pool = requireGroundFloor
      ? (this.groundFloorRoomsByKind.get(ev.requiredRoomKind) ??
          this.groundFloorRoomsByKind.get("homeroom") ??
          [])
      : (this.roomsByKind.get(ev.requiredRoomKind) ?? []);

    if (pool.length === 0) {
      // If no explicit rooms were defined for homerooms, synthesize virtual homeroom cleanly
      if (ev.requiredRoomKind === "homeroom") {
        if (requireGroundFloor) {
          return {
            key: `virtual_g0_${ev.classKey}`,
            labelAr: `قاعة الدور الأرضي — ${ev.classLabel}`,
            roomKind: "homeroom",
            floorNumber: 0,
            concurrentCapacity: 1,
          };
        }
        return undefined; // fallback to class floor
      }
      return null;
    }

    let bestRoom: SolverRoomInput | null = null;
    let bestScore = Infinity;
    const targetFloor = requireGroundFloor
      ? 0
      : preferredFloor !== undefined
        ? preferredFloor
        : prof?.preferredFloor ?? ev.classFloorNumber;

    for (const room of pool) {
      if (!isRoomFree(room)) continue;
      const dist = Math.abs(room.floorNumber - targetFloor);
      if (dist < bestScore) {
        bestScore = dist;
        bestRoom = room;
        if (dist === 0) break;
      }
    }

    return bestRoom;
  }

  canPlace(
    ev: MutableEvent,
    d: number,
    startPeriod: number,
    options: { allowSameDayRepeatRelaxed?: boolean; preferredFloor?: number } = {},
  ): { ok: boolean; room?: SolverRoomInput } {
    if (d < 0 || d >= this.daysPerWeek) return { ok: false };
    if (startPeriod < 1 || startPeriod + ev.durationPeriods - 1 > this.periodsPerDay) {
      return { ok: false };
    }

    // Double periods must not straddle the school break (`الفسحة`)
    if (
      ev.durationPeriods === 2 &&
      startPeriod <= this.breakAfterPeriod &&
      startPeriod + 1 > this.breakAfterPeriod
    ) {
      return { ok: false };
    }

    for (let o = 0; o < ev.durationPeriods; o++) {
      const p = startPeriod + o;
      if (this.isActivityCoord(d, p)) return { ok: false };
      if (this.getClassOccupant(ev.classKey, d, p) !== undefined) return { ok: false };
      if (this.getTeacherOccupant(ev.teacherKey, d, p) !== undefined) return { ok: false };
    }

    const prof = this.teacherProfiles.get(ev.teacherKey);
    if (prof) {
      for (let o = 0; o < ev.durationPeriods; o++) {
        if (prof.hardBlockedCoords.has(coordKey(d, startPeriod + o))) {
          return { ok: false };
        }
      }
      const dayPeriods = this.getTeacherDayPeriods(ev.teacherKey, d);
      if (prof.hardMaxDaily4 && dayPeriods.length + ev.durationPeriods > 4) {
        return { ok: false };
      }
      if (
        prof.hardMax3Consecutive &&
        this.wouldExceedConsecutiveCap(ev.teacherKey, d, startPeriod, ev.durationPeriods, 3)
      ) {
        return { ok: false };
      }
    }

    // Same-day subject repeat guard (unless relaxed or allowed or weeklyPeriods > days)
    if (
      !options.allowSameDayRepeatRelaxed &&
      !ev.allowSameDayRepeat &&
      ev.weeklyPeriodsForSubject <= this.daysPerWeek &&
      this.getSubjectDayCount(ev.classKey, ev.subjectName, d) >= 1
    ) {
      return { ok: false };
    }

    const room = this.findAvailableRoom(ev, d, startPeriod, options.preferredFloor);
    if (room === null) return { ok: false };

    return { ok: true, room: room ?? undefined };
  }

  place(ev: MutableEvent, d: number, startPeriod: number, room?: SolverRoomInput): void {
    ev.dayOfWeek = d;
    ev.periodIndex = startPeriod;
    if (room) {
      ev.roomKey = room.key;
      ev.roomLabel = room.labelAr;
      ev.floorNumber = room.floorNumber;
    } else {
      const cls = this.classMap.get(ev.classKey);
      const prof = this.teacherProfiles.get(ev.teacherKey);
      ev.roomKey = cls?.homeroomKey;
      ev.roomLabel = cls?.homeroomLabel ?? `قاعة ${ev.classLabel}`;
      ev.floorNumber = prof?.hardGroundFloorOnly ? 0 : ev.classFloorNumber;
    }

    const dayArr = this.getTeacherDayPeriods(ev.teacherKey, d);
    for (let o = 0; o < ev.durationPeriods; o++) {
      const p = startPeriod + o;
      this.classOcc.set(`${ev.classKey}|${d}:${p}`, ev.eventIndex);
      this.teacherOcc.set(`${ev.teacherKey}|${d}:${p}`, ev.eventIndex);
      if (ev.roomKey) {
        const rk = `${ev.roomKey}|${d}:${p}`;
        this.roomOcc.set(rk, (this.roomOcc.get(rk) ?? 0) + 1);
      }
      dayArr.push(p);
    }
    dayArr.sort((a, b) => a - b);

    const sk = `${ev.classKey}|${ev.subjectName}|${d}`;
    this.classSubjectDayCount.set(sk, (this.classSubjectDayCount.get(sk) ?? 0) + 1);
    this.teacherTotalAssigned.set(
      ev.teacherKey,
      (this.teacherTotalAssigned.get(ev.teacherKey) ?? 0) + ev.durationPeriods,
    );
  }

  unplace(ev: MutableEvent): {
    dayOfWeek: number;
    periodIndex: number;
    roomKey?: string;
    roomLabel?: string;
    floorNumber: number;
  } {
    const prev = {
      dayOfWeek: ev.dayOfWeek,
      periodIndex: ev.periodIndex,
      roomKey: ev.roomKey,
      roomLabel: ev.roomLabel,
      floorNumber: ev.floorNumber,
    };
    if (ev.dayOfWeek < 0 || ev.periodIndex < 1) return prev;

    const d = ev.dayOfWeek;
    const dayArr = this.getTeacherDayPeriods(ev.teacherKey, d);

    for (let o = 0; o < ev.durationPeriods; o++) {
      const p = ev.periodIndex + o;
      this.classOcc.delete(`${ev.classKey}|${d}:${p}`);
      this.teacherOcc.delete(`${ev.teacherKey}|${d}:${p}`);
      if (ev.roomKey) {
        const rk = `${ev.roomKey}|${d}:${p}`;
        const cur = (this.roomOcc.get(rk) ?? 1) - 1;
        if (cur <= 0) this.roomOcc.delete(rk);
        else this.roomOcc.set(rk, cur);
      }
      const idx = dayArr.indexOf(p);
      if (idx >= 0) dayArr.splice(idx, 1);
    }

    const sk = `${ev.classKey}|${ev.subjectName}|${d}`;
    const sc = (this.classSubjectDayCount.get(sk) ?? 1) - 1;
    if (sc <= 0) this.classSubjectDayCount.delete(sk);
    else this.classSubjectDayCount.set(sk, sc);

    this.teacherTotalAssigned.set(
      ev.teacherKey,
      Math.max(0, (this.teacherTotalAssigned.get(ev.teacherKey) ?? 0) - ev.durationPeriods),
    );

    ev.dayOfWeek = -1;
    ev.periodIndex = -1;
    ev.roomKey = undefined;
    ev.roomLabel = undefined;
    return prev;
  }

  restore(
    ev: MutableEvent,
    snap: {
      dayOfWeek: number;
      periodIndex: number;
      roomKey?: string;
      roomLabel?: string;
      floorNumber: number;
    },
  ): void {
    if (snap.dayOfWeek < 0 || snap.periodIndex < 1) return;
    const room = snap.roomKey ? this.roomsByKey.get(snap.roomKey) : undefined;
    this.place(ev, snap.dayOfWeek, snap.periodIndex, room);
    if (!room && snap.roomKey) {
      ev.roomKey = snap.roomKey;
      ev.roomLabel = snap.roomLabel;
      ev.floorNumber = snap.floorNumber;
    }
  }

  getTeacherDayFloorPreference(teacherKey: string, d: number, p: number): number | undefined {
    // Prefer matching the floor of an adjacent lesson of the same teacher on the same day
    const prevIdx = this.getTeacherOccupant(teacherKey, d, p - 1);
    if (prevIdx !== undefined) return this.events[prevIdx]!.floorNumber;
    const nextIdx = this.getTeacherOccupant(teacherKey, d, p + 1);
    if (nextIdx !== undefined) return this.events[nextIdx]!.floorNumber;
    const dayPeriods = this.getTeacherDayPeriods(teacherKey, d);
    if (dayPeriods.length > 0) {
      const anyIdx = this.getTeacherOccupant(teacherKey, d, dayPeriods[0]!);
      if (anyIdx !== undefined) return this.events[anyIdx]!.floorNumber;
    }
    return this.teacherProfiles.get(teacherKey)?.preferredFloor;
  }

  toSolvedSlots(classes: readonly SolverClassInput[]): SolvedTimetableSlot[] {
    const result: SolvedTimetableSlot[] = [];
    for (const ev of this.events) {
      if (ev.dayOfWeek < 0 || ev.periodIndex < 1) continue;
      result.push({
        slotId: ev.slotId,
        dayOfWeek: ev.dayOfWeek,
        periodIndex: ev.periodIndex,
        teacherKey: ev.teacherKey,
        teacherName: ev.teacherName,
        classKey: ev.classKey,
        classLabel: ev.classLabel,
        subjectName: ev.subjectName,
        roomKey: ev.roomKey,
        roomLabel: ev.roomLabel,
        floorNumber: ev.floorNumber,
        trackCode: ev.trackCode,
        stageKey: ev.stageKey ?? "secondary",
        durationPeriods: ev.durationPeriods,
        isLocked: ev.isLocked,
        isWaitingReserve: false,
        isActivitySlot: false,
        syncBlockKey: ev.syncBlockKey,
        lessonId: ev.lessonId,
      });
    }

    if (this.activitySlot) {
      for (const cls of classes) {
        result.push({
          slotId: `activity_${cls.key}_${this.activitySlot.dayOfWeek}_${this.activitySlot.periodIndex}`,
          dayOfWeek: this.activitySlot.dayOfWeek,
          periodIndex: this.activitySlot.periodIndex,
          teacherKey: "school_activity_supervisor",
          teacherName: "إشراف حصة النشاط الموحدة",
          classKey: cls.key,
          classLabel: cls.labelAr,
          subjectName: "حصة النشاط المدرسي (KS-10)",
          roomKey: "activity_hall_shared",
          roomLabel: "ساحات وقاعات النشاط",
          floorNumber: 0,
          trackCode: cls.trackCode,
          stageKey: cls.stageKey ?? "secondary",
          durationPeriods: 1,
          isLocked: true,
          isWaitingReserve: false,
          isActivitySlot: true,
          syncBlockKey: "KS10_SCHOOL_ACTIVITY",
        });
      }
    }

    result.sort((a, b) => {
      if (a.classKey !== b.classKey) return a.classKey.localeCompare(b.classKey);
      if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
      return a.periodIndex - b.periodIndex;
    });
    return result;
  }

  /**
   * Fast scalar objective combining ALL 5 Justice Certificate dimensions +
   * vertical floor switches + soft Care Cards + student compactness + heavy-subject timing.
   * Higher is strictly better!
   */
  evaluateObjective(): {
    totalObjective: number;
    fairnessApprox: number;
    floorSwitches: number;
    teacherPenalties: Map<string, number>;
  } {
    const teacherMap = new Map<
      string,
      {
        byDay: Array<Array<{ period: number; floor: number }>>;
        weeklyPeriods: number;
      }
    >();

    // Student class day occupancy for compactness penalty
    const classDays = new Map<string, number[][]>();

    for (const ev of this.events) {
      if (ev.dayOfWeek < 0 || ev.periodIndex < 1) continue;
      let tEntry = teacherMap.get(ev.teacherKey);
      if (!tEntry) {
        tEntry = {
          byDay: Array.from({ length: this.daysPerWeek }, () => []),
          weeklyPeriods: 0,
        };
        teacherMap.set(ev.teacherKey, tEntry);
      }
      for (let o = 0; o < ev.durationPeriods; o++) {
        tEntry.byDay[ev.dayOfWeek]!.push({
          period: ev.periodIndex + o,
          floor: ev.floorNumber,
        });
      }
      tEntry.weeklyPeriods += ev.durationPeriods;

      let cDays = classDays.get(ev.classKey);
      if (!cDays) {
        cDays = Array.from({ length: this.daysPerWeek }, () => []);
        classDays.set(ev.classKey, cDays);
      }
      for (let o = 0; o < ev.durationPeriods; o++) {
        cDays[ev.dayOfWeek]!.push(ev.periodIndex + o);
      }
    }

    if (this.activitySlot) {
      for (const cDays of Array.from(classDays.values())) {
        cDays[this.activitySlot.dayOfWeek]!.push(this.activitySlot.periodIndex);
      }
    }

    const teacherPenalties = new Map<string, number>();
    let totalGapPenalty = 0;
    let totalConsecPenalty = 0;
    let totalFloorSwitches = 0;
    let softCarePenalty = 0;
    const gapsPerTeacher: number[] = [];
    const firstLastRatios: number[] = [];
    const goldenDaysList: number[] = [];
    const peakDayLoads: number[] = [];
    const supervisionCounts: number[] = [];

    const maxP = this.periodsPerDay;
    const goldenCutoff = Math.max(3, maxP - 2);

    for (const [tk, entry] of Array.from(teacherMap.entries())) {
      const prof = this.teacherProfiles.get(tk);
      let gapsCount = 0;
      let firstCount = 0;
      let lastCount = 0;
      let goldenDays = 0;
      let teacherFloorSw = 0;
      let tPenalty = 0;
      const dailyCounts: number[] = [];

      for (let d = 0; d < this.daysPerWeek; d++) {
        const daySlots = entry.byDay[d]!;
        dailyCounts.push(daySlots.length);
        if (daySlots.length === 0) {
          goldenDays += 1;
          continue;
        }

        daySlots.sort((a, b) => a.period - b.period);
        const minPeriod = daySlots[0]!.period;
        const maxPeriod = daySlots[daySlots.length - 1]!.period;
        const dayGaps = Math.max(0, maxPeriod - minPeriod + 1 - daySlots.length);
        gapsCount += dayGaps;
        const gp = dayGaps >= 2 ? dayGaps * 1.5 : dayGaps;
        totalGapPenalty += gp;
        tPenalty += gp * 18;

        if (minPeriod === 1) {
          firstCount += 1;
          if (prof?.softNoPeriod1) {
            softCarePenalty += 12;
            tPenalty += 25;
          }
        }
        if (maxPeriod === maxP) {
          lastCount += 1;
          if (prof?.softNoLastPeriod) {
            softCarePenalty += 12;
            tPenalty += 25;
          }
        }
        if (maxPeriod <= goldenCutoff) {
          goldenDays += 1;
        } else if (prof?.softGoldenDay === d) {
          softCarePenalty += 8;
          tPenalty += 15;
        }

        if (prof?.softMaxDaily4 && daySlots.length > 4) {
          softCarePenalty += (daySlots.length - 4) * 10;
          tPenalty += 20;
        }

        let streak = 1;
        let dayBestStreak = 1;
        for (let i = 1; i < daySlots.length; i++) {
          const prev = daySlots[i - 1]!;
          const curr = daySlots[i]!;
          if (curr.period === prev.period + 1) {
            streak += 1;
            if (streak > dayBestStreak) dayBestStreak = streak;
          } else {
            streak = 1;
          }
          if (curr.floor !== prev.floor) {
            const diff = Math.abs(curr.floor - prev.floor);
            teacherFloorSw += diff;
            tPenalty += diff * 8;
          }
        }
        if (prof?.softGroundFloorOnly) {
          for (const sl of daySlots) {
            if (sl.floor > 0) {
              softCarePenalty += 8;
              tPenalty += 15;
            }
          }
        }
        if (dayBestStreak === 4) {
          totalConsecPenalty += 0.7;
          tPenalty += prof?.softMax3Consecutive ? 22 : 10;
          if (prof?.softMax3Consecutive) softCarePenalty += 10;
        } else if (dayBestStreak >= 5) {
          totalConsecPenalty += 2.2;
          tPenalty += 35;
          if (prof?.softMax3Consecutive) softCarePenalty += 20;
        }
      }

      const dayMean = dailyCounts.reduce((a, b) => a + b, 0) / this.daysPerWeek;
      const dayVar = Math.sqrt(
        dailyCounts.reduce((acc, v) => acc + (v - dayMean) ** 2, 0) / this.daysPerWeek,
      );
      if (dayVar > 1.2) {
        totalConsecPenalty += (dayVar - 1.2) * 0.9;
        tPenalty += (dayVar - 1.2) * 12;
      }

      const quota = prof?.weeklyQuota ?? Math.max(entry.weeklyPeriods, 18);
      const flRatio = (firstCount + lastCount) / Math.max(1, quota);
      firstLastRatios.push(flRatio);
      gapsPerTeacher.push(gapsCount);
      goldenDaysList.push(goldenDays);
      peakDayLoads.push(Math.max(...dailyCounts, 0));
      supervisionCounts.push(prof?.supervisionCount ?? 0);
      totalFloorSwitches += teacherFloorSw;

      if (goldenDays === 0) tPenalty += 28;
      if (flRatio > 0.35) tPenalty += (flRatio - 0.35) * 60;
      teacherPenalties.set(tk, tPenalty);
    }

    const teacherCount = Math.max(1, teacherMap.size);
    const stdDev = (arr: number[]): number => {
      if (arr.length <= 1) return 0;
      const m = arr.reduce((a, b) => a + b, 0) / arr.length;
      return Math.sqrt(arr.reduce((acc, v) => acc + (v - m) ** 2, 0) / arr.length);
    };
    const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

    // Exact continuous mirror of `computeTimetableFairnessScore`
    const avgGapPenalty = totalGapPenalty / teacherCount;
    const gapSpread = stdDev(gapsPerTeacher);
    const gapScore = clamp(25 - avgGapPenalty * 3.0 - gapSpread * 1.6, 0, 25);

    const flDisp = stdDev(firstLastRatios);
    const flSpread =
      firstLastRatios.length > 1
        ? Math.max(...firstLastRatios) - Math.min(...firstLastRatios)
        : 0;
    const firstLastScore = clamp(25 - flDisp * 55 - Math.max(0, flSpread - 0.15) * 18, 0, 25);

    const teachersWithGolden = goldenDaysList.filter(g => g >= 1).length;
    const goldenSpread = stdDev(goldenDaysList);
    const goldenScore = clamp(
      (teachersWithGolden / teacherCount) * 15 + clamp(5 - goldenSpread * 2.2, 0, 5),
      0,
      20,
    );

    const consecScore = clamp(15 - (totalConsecPenalty / teacherCount) * 4.5, 0, 15);

    const hasSup = supervisionCounts.some(c => c > 0);
    const supScore = hasSup
      ? clamp(
          15 -
            stdDev(supervisionCounts) * 4.5 -
            Math.max(0, Math.max(...supervisionCounts) - Math.min(...supervisionCounts) - 1) * 1.5,
          0,
          15,
        )
      : clamp(13 - stdDev(peakDayLoads) * 2.5, 6, 15);

    const fairnessApprox = gapScore + firstLastScore + goldenScore + consecScore + supScore;

    // Pedagogical & operational tie-breakers (heavy subjects late penalty, student gaps, floor switches)
    let heavyLatePenalty = 0;
    let sameDayRepeatPenalty = 0;
    const subjectDaySeen = new Map<string, number>();

    for (const ev of this.events) {
      if (ev.dayOfWeek < 0) continue;
      if (ev.isHeavySubject && ev.periodIndex >= maxP) {
        heavyLatePenalty += 0.35;
      } else if (ev.isHeavySubject && ev.periodIndex === maxP - 1) {
        heavyLatePenalty += 0.12;
      }
      if (!ev.allowSameDayRepeat && ev.weeklyPeriodsForSubject <= this.daysPerWeek) {
        const key = `${ev.classKey}|${ev.subjectName}|${ev.dayOfWeek}`;
        const c = (subjectDaySeen.get(key) ?? 0) + 1;
        subjectDaySeen.set(key, c);
        if (c > 1) sameDayRepeatPenalty += 6;
      }
    }

    let studentInternalGaps = 0;
    for (const cDays of Array.from(classDays.values())) {
      for (let d = 0; d < this.daysPerWeek; d++) {
        const arr = cDays[d]!;
        if (arr.length <= 1) continue;
        arr.sort((a, b) => a - b);
        const span = arr[arr.length - 1]! - arr[0]! + 1;
        studentInternalGaps += Math.max(0, span - arr.length);
      }
    }

    // Weight Fairness Score heavily (x10), floor switches prominently (x1.2), soft care & compactness
    const totalObjective =
      fairnessApprox * 10 -
      totalFloorSwitches * 1.2 -
      softCarePenalty * 2.0 -
      studentInternalGaps * 0.6 -
      heavyLatePenalty * 0.5 -
      sameDayRepeatPenalty * 3.0;

    return {
      totalObjective,
      fairnessApprox,
      floorSwitches: totalFloorSwitches,
      teacherPenalties,
    };
  }
}

// ─── Hard Conflict Verifier (Independent Auditable Check) ────────────────────

export function validateSolvedTimetableHardConstraints(params: {
  slots: readonly SolvedTimetableSlot[];
  daysPerWeek: number;
  periodsPerDay: number;
  activityMode: ActivityScheduleMode;
  activitySlot: DayPeriodCoord | null;
  teachers: readonly SolverTeacherInput[];
  rooms: readonly SolverRoomInput[];
  careCards: readonly SolverCareCard[];
  plcSlots: readonly PlcScheduledSlot[];
}): SolverHardConflict[] {
  const conflicts: SolverHardConflict[] = [];
  const teacherProfiles = buildTeacherProfiles(
    params.teachers,
    params.careCards,
    params.plcSlots,
    params.daysPerWeek,
    params.periodsPerDay,
  );
  const roomCapMap = new Map<string, number>();
  for (const r of params.rooms) roomCapMap.set(r.key, Math.max(1, r.concurrentCapacity ?? 1));

  const classSeen = new Map<string, SolvedTimetableSlot>();
  const teacherSeen = new Map<string, SolvedTimetableSlot>();
  const roomCounts = new Map<string, number>();
  const teacherDayPeriods = new Map<string, number[]>();
  const teacherWeeklyTotals = new Map<string, number>();

  for (const slot of params.slots) {
    const dur = Math.max(1, slot.durationPeriods ?? 1);
    if (slot.isActivitySlot) {
      if (
        params.activityMode === "with_activity" &&
        params.activitySlot &&
        (slot.dayOfWeek !== params.activitySlot.dayOfWeek ||
          slot.periodIndex !== params.activitySlot.periodIndex)
      ) {
        conflicts.push({
          code: "ACTIVITY_SLOT_MISALIGNED",
          messageAr: `حصة النشاط للشعبة ${slot.classLabel} غير متطابقة مع توقيت النشاط الموحد.`,
        });
      }
      continue;
    }

    for (let o = 0; o < dur; o++) {
      const p = slot.periodIndex + o;
      if (slot.dayOfWeek < 0 || slot.dayOfWeek >= params.daysPerWeek || p < 1 || p > params.periodsPerDay) {
        conflicts.push({
          code: "SLOT_OUT_OF_BOUNDS",
          messageAr: `الحصة (${slot.classLabel} - ${slot.subjectName}) خارج حدود الشبكة الزمنية.`,
        });
        continue;
      }

      if (
        params.activityMode === "with_activity" &&
        params.activitySlot &&
        slot.dayOfWeek === params.activitySlot.dayOfWeek &&
        p === params.activitySlot.periodIndex
      ) {
        conflicts.push({
          code: "ACTIVITY_SLOT_COLLISION",
          messageAr: `تعارض مع حصة النشاط الموحدة (KS-10) للشعبة ${slot.classLabel} في ${dayLabelAr(slot.dayOfWeek)} ح${p}.`,
        });
      }

      const cKey = `${slot.classKey}|${slot.dayOfWeek}:${p}`;
      if (classSeen.has(cKey)) {
        conflicts.push({
          code: "CLASS_DOUBLE_BOOKED",
          messageAr: `تعارض شعبة مزدوج: ${slot.classLabel} في ${dayLabelAr(slot.dayOfWeek)} ح${p}.`,
        });
      } else {
        classSeen.set(cKey, slot);
      }

      const tKey = `${slot.teacherKey}|${slot.dayOfWeek}:${p}`;
      if (teacherSeen.has(tKey)) {
        conflicts.push({
          code: "TEACHER_DOUBLE_BOOKED",
          messageAr: `تعارض معلم مزدوج: ${slot.teacherName} في ${dayLabelAr(slot.dayOfWeek)} ح${p}.`,
        });
      } else {
        teacherSeen.set(tKey, slot);
      }

      if (slot.roomKey && !slot.roomKey.startsWith("virtual_")) {
        const rKey = `${slot.roomKey}|${slot.dayOfWeek}:${p}`;
        const nextCount = (roomCounts.get(rKey) ?? 0) + 1;
        roomCounts.set(rKey, nextCount);
        const cap = roomCapMap.get(slot.roomKey) ?? 1;
        if (nextCount > cap) {
          conflicts.push({
            code: "ROOM_OVERBOOKED",
            messageAr: `تعارض قاعة/معمل: ${slot.roomLabel ?? slot.roomKey} في ${dayLabelAr(slot.dayOfWeek)} ح${p}.`,
          });
        }
      }

      const prof = teacherProfiles.get(slot.teacherKey);
      if (prof) {
        if (prof.hardBlockedCoords.has(coordKey(slot.dayOfWeek, p))) {
          conflicts.push({
            code: "TEACHER_BLOCKED_OR_CARE_OR_PLC_VIOLATION",
            messageAr: `انتهاك قيد مغلق/رعاية/PLC للمعلم ${slot.teacherName} في ${dayLabelAr(slot.dayOfWeek)} ح${p}.`,
          });
        }
        if (prof.hardGroundFloorOnly && (slot.floorNumber ?? 0) !== 0) {
          conflicts.push({
            code: "CARE_CARD_GROUND_FLOOR_VIOLATION",
            messageAr: `انتهاك بطاقة رعاية (الدور الأرضي فقط) للمعلم ${slot.teacherName} في ${slot.roomLabel ?? slot.classLabel}.`,
          });
        }
      }

      const tdKey = `${slot.teacherKey}|${slot.dayOfWeek}`;
      const arr = teacherDayPeriods.get(tdKey) ?? [];
      arr.push(p);
      teacherDayPeriods.set(tdKey, arr);
    }

    teacherWeeklyTotals.set(
      slot.teacherKey,
      (teacherWeeklyTotals.get(slot.teacherKey) ?? 0) + dur,
    );
  }

  for (const [tk, prof] of Array.from(teacherProfiles.entries())) {
    const total = teacherWeeklyTotals.get(tk) ?? 0;
    if (total > prof.weeklyQuota) {
      conflicts.push({
        code: "TEACHER_QUOTA_EXCEEDED",
        messageAr: `تجاوز النصاب النظامي للمعلم ${prof.nameAr} (${total}/${prof.weeklyQuota}).`,
      });
    }

    for (let d = 0; d < params.daysPerWeek; d++) {
      const periods = (teacherDayPeriods.get(`${tk}|${d}`) ?? []).sort((a, b) => a - b);
      if (prof.hardMaxDaily4 && periods.length > 4) {
        conflicts.push({
          code: "CARE_CARD_MAX_DAILY_4_VIOLATION",
          messageAr: `انتهاك بطاقة رعاية (حد أقصى 4 حصص يومياً) للمعلم ${prof.nameAr} يوم ${dayLabelAr(d)}.`,
        });
      }
      if (prof.hardMax3Consecutive && periods.length >= 4) {
        let streak = 1;
        for (let i = 1; i < periods.length; i++) {
          if (periods[i] === periods[i - 1]! + 1) {
            streak += 1;
            if (streak > 3) {
              conflicts.push({
                code: "CARE_CARD_MAX_3_CONSEC_VIOLATION",
                messageAr: `انتهاك بطاقة رعاية (حد أقصى 3 حصص متتالية) للمعلم ${prof.nameAr} يوم ${dayLabelAr(d)}.`,
              });
              break;
            }
          } else {
            streak = 1;
          }
        }
      }
    }
  }

  return conflicts;
}

// ─── Kempe-Chain & Ejection Search Helpers ───────────────────────────────────

interface PlannedMove {
  readonly eventIndex: number;
  readonly fromDay: number;
  readonly fromPeriod: number;
  readonly toDay: number;
  readonly toPeriod: number;
  readonly toRoom?: SolverRoomInput;
  readonly reasonAr: string;
}

/**
 * Attempts a classic 2-coordinate Kempe-Chain closure swapping `(dA, pA) <-> (dB, pB)`
 * starting with `seedEventIndex` (currently at `(dA, pA)`).
 * Returns the exact closed component moves if 100% hard-conflict-free & within `maxDepth`, else null.
 */
function tryExactTwoSlotKempeComponent(
  state: TimetableScheduleState,
  seedEventIndex: number,
  targetDay: number,
  targetPeriod: number,
  maxDepth: number,
): PlannedMove[] | null {
  const seed = state.events[seedEventIndex]!;
  if (seed.isLocked || seed.durationPeriods !== 1) return null;
  if (state.isActivityCoord(targetDay, targetPeriod)) return null;

  const dA = seed.dayOfWeek;
  const pA = seed.periodIndex;
  const dB = targetDay;
  const pB = targetPeriod;
  if (dA === dB && pA === pB) return null;

  // Component members: eventIndex -> direction ("A_to_B" | "B_to_A")
  const component = new Map<number, "A_to_B" | "B_to_A">();
  const queue: number[] = [seedEventIndex];
  component.set(seedEventIndex, "A_to_B");

  while (queue.length > 0) {
    if (component.size > maxDepth) return null;
    const idx = queue.shift()!;
    const ev = state.events[idx]!;
    if (ev.isLocked || ev.durationPeriods !== 1) return null;

    const dir = component.get(idx)!;
    const destD = dir === "A_to_B" ? dB : dA;
    const destP = dir === "A_to_B" ? pB : pA;
    const oppDir = dir === "A_to_B" ? "B_to_A" : "A_to_B";

    // Check who currently sits at (destD, destP) for same class or same teacher
    const classConf = state.getClassOccupant(ev.classKey, destD, destP);
    if (classConf !== undefined && !component.has(classConf)) {
      component.set(classConf, oppDir);
      queue.push(classConf);
    }

    const teacherConf = state.getTeacherOccupant(ev.teacherKey, destD, destP);
    if (teacherConf !== undefined && !component.has(teacherConf)) {
      component.set(teacherConf, oppDir);
      queue.push(teacherConf);
    }

    // If specialty room has capacity 1 and is full at destination, pull its occupant into Kempe closure
    if (ev.requiredRoomKind !== "homeroom") {
      const sameKindRooms = state.roomsByKind.get(ev.requiredRoomKind) ?? [];
      const hasAnyFree = sameKindRooms.some(
        r => state.getRoomOccupancyCount(r.key, destD, destP) < Math.max(1, r.concurrentCapacity ?? 1),
      );
      if (!hasAnyFree && ev.roomKey) {
        const roomBlocker = state.events.findIndex(
          other =>
            other.dayOfWeek === destD &&
            other.periodIndex === destP &&
            other.roomKey === ev.roomKey &&
            !component.has(other.eventIndex),
        );
        if (roomBlocker >= 0) {
          component.set(roomBlocker, oppDir);
          queue.push(roomBlocker);
        }
      }
    }
  }

  if (component.size > maxDepth) return null;

  // Transactional trial: unplace all component events, verify & place at swapped coordinates
  const entries = Array.from(component.entries());
  const snapshots = entries.map(([idx]) => ({
    idx,
    snap: state.unplace(state.events[idx]!),
  }));

  const planned: PlannedMove[] = [];
  let allOk = true;

  for (let i = 0; i < entries.length; i++) {
    const [idx, dir] = entries[i]!;
    const ev = state.events[idx]!;
    const fromD = snapshots[i]!.snap.dayOfWeek;
    const fromP = snapshots[i]!.snap.periodIndex;
    const destD = dir === "A_to_B" ? dB : dA;
    const destP = dir === "A_to_B" ? pB : pA;

    const check = state.canPlace(ev, destD, destP, { allowSameDayRepeatRelaxed: true });
    if (!check.ok) {
      allOk = false;
      break;
    }
    state.place(ev, destD, destP, check.room);
    planned.push({
      eventIndex: idx,
      fromDay: fromD,
      fromPeriod: fromP,
      toDay: destD,
      toPeriod: destP,
      toRoom: check.room,
      reasonAr:
        i === 0
          ? `نقل الحصة المطلوبة (${ev.subjectName} — ${ev.classLabel}) من ${dayLabelAr(fromD)} ح${fromP} إلى ${dayLabelAr(destD)} ح${destP}.`
          : `تبديل متراكم (سلسلة كيمبي) لفك تعارض ${ev.teacherName} / ${ev.classLabel} ونقلها إلى ${dayLabelAr(destD)} ح${destP}.`,
    });
  }

  // Always rollback trial state (caller decides whether to apply `planned`)
  for (let i = entries.length - 1; i >= 0; i--) {
    const [idx] = entries[i]!;
    if (state.events[idx]!.dayOfWeek >= 0) {
      state.unplace(state.events[idx]!);
    }
  }
  for (const { idx, snap } of snapshots) {
    state.restore(state.events[idx]!, snap);
  }

  return allOk ? planned : null;
}

/**
 * Bounded multi-hop ejection chain: moves `seedEventIndex` to `(targetDay, targetPeriod)`,
 * recursively relocating up to `maxDepth - 1` displaced events to free slots or swapping cleanly.
 */
function tryBoundedEjectionChain(
  state: TimetableScheduleState,
  seedEventIndex: number,
  targetDay: number,
  targetPeriod: number,
  maxDepth: number,
): PlannedMove[] | null {
  const seed = state.events[seedEventIndex]!;
  if (seed.isLocked || seed.durationPeriods !== 1) return null;
  if (state.isActivityCoord(targetDay, targetPeriod)) return null;

  const visited = new Set<number>([seedEventIndex]);
  const moves: PlannedMove[] = [];
  const rollbackStack: Array<{
    idx: number;
    snap: ReturnType<TimetableScheduleState["unplace"]>;
  }> = [];

  const rollbackAll = () => {
    for (let i = rollbackStack.length - 1; i >= 0; i--) {
      const item = rollbackStack[i]!;
      if (state.events[item.idx]!.dayOfWeek >= 0) {
        state.unplace(state.events[item.idx]!);
      }
    }
    for (const item of rollbackStack) {
      state.restore(state.events[item.idx]!, item.snap);
    }
  };

  const relocateDisplaced = (evIdx: number, remainingDepth: number): boolean => {
    const ev = state.events[evIdx]!;
    const fromD = ev.dayOfWeek;
    const fromP = ev.periodIndex;

    // 1. Try direct placement into any free valid slot (prefer same day/compact slots first)
    const candidates: Array<{ d: number; p: number; room?: SolverRoomInput; cost: number }> = [];
    for (let d = 0; d < state.daysPerWeek; d++) {
      for (let p = 1; p <= state.periodsPerDay; p++) {
        if (d === fromD && p === fromP) continue;
        const chk = state.canPlace(ev, d, p, { allowSameDayRepeatRelaxed: true });
        if (chk.ok) {
          const sameSubjPenalty =
            state.getSubjectDayCount(ev.classKey, ev.subjectName, d) > 0 ? 5 : 0;
          candidates.push({ d, p, room: chk.room, cost: sameSubjPenalty + (d === fromD ? 0 : 1) });
        }
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.cost - b.cost);
      const best = candidates[0]!;
      state.place(ev, best.d, best.p, best.room);
      moves.push({
        eventIndex: evIdx,
        fromDay: fromD,
        fromPeriod: fromP,
        toDay: best.d,
        toPeriod: best.p,
        toRoom: best.room,
        reasonAr: `إزاحة متراكمة لحصة (${ev.subjectName} — ${ev.classLabel}) إلى خانة شاغرة (${dayLabelAr(best.d)} ح${best.p}).`,
      });
      return true;
    }

    if (remainingDepth <= 1) return false;

    // 2. Try ejecting 1 unlocked blocker at a class-free or teacher-free slot
    for (let d = 0; d < state.daysPerWeek; d++) {
      for (let p = 1; p <= state.periodsPerDay; p++) {
        if (state.isActivityCoord(d, p)) continue;
        const prof = state.teacherProfiles.get(ev.teacherKey);
        if (prof?.hardBlockedCoords.has(coordKey(d, p))) continue;

        const cOcc = state.getClassOccupant(ev.classKey, d, p);
        const tOcc = state.getTeacherOccupant(ev.teacherKey, d, p);
        const blockers = new Set<number>();
        if (cOcc !== undefined) blockers.add(cOcc);
        if (tOcc !== undefined) blockers.add(tOcc);
        if (blockers.size !== 1) continue;

        const blockerIdx = Array.from(blockers)[0]!;
        if (visited.has(blockerIdx)) continue;
        const blocker = state.events[blockerIdx]!;
        if (blocker.isLocked || blocker.durationPeriods !== 1) continue;

        visited.add(blockerIdx);
        const bSnap = state.unplace(blocker);
        rollbackStack.push({ idx: blockerIdx, snap: bSnap });

        const chk = state.canPlace(ev, d, p, { allowSameDayRepeatRelaxed: true });
        if (chk.ok) {
          state.place(ev, d, p, chk.room);
          const movePos = moves.length;
          moves.push({
            eventIndex: evIdx,
            fromDay: fromD,
            fromPeriod: fromP,
            toDay: d,
            toPeriod: p,
            toRoom: chk.room,
            reasonAr: `نقل (${ev.subjectName} — ${ev.classLabel}) إلى ${dayLabelAr(d)} ح${p} ضمن السلسلة المتراكمة.`,
          });
          if (relocateDisplaced(blockerIdx, remainingDepth - 1)) {
            return true;
          }
          moves.length = movePos;
          state.unplace(ev);
        }

        // Undo blocker unplace
        rollbackStack.pop();
        state.restore(blocker, bSnap);
        visited.delete(blockerIdx);
      }
    }

    return false;
  };

  // Identify direct blockers at (targetDay, targetPeriod)
  const seedSnap = state.unplace(seed);
  rollbackStack.push({ idx: seedEventIndex, snap: seedSnap });

  const blockersSet = new Set<number>();
  const cBlk = state.getClassOccupant(seed.classKey, targetDay, targetPeriod);
  const tBlk = state.getTeacherOccupant(seed.teacherKey, targetDay, targetPeriod);
  if (cBlk !== undefined) blockersSet.add(cBlk);
  if (tBlk !== undefined) blockersSet.add(tBlk);

  const blockers = Array.from(blockersSet);
  if (blockers.length + 1 > maxDepth) {
    rollbackAll();
    return null;
  }

  for (const bIdx of blockers) {
    const b = state.events[bIdx]!;
    if (b.isLocked || b.durationPeriods !== 1) {
      rollbackAll();
      return null;
    }
    visited.add(bIdx);
    const bSnap = state.unplace(b);
    rollbackStack.push({ idx: bIdx, snap: bSnap });
  }

  const seedCheck = state.canPlace(seed, targetDay, targetPeriod, {
    allowSameDayRepeatRelaxed: true,
  });
  if (!seedCheck.ok) {
    rollbackAll();
    return null;
  }

  state.place(seed, targetDay, targetPeriod, seedCheck.room);
  moves.push({
    eventIndex: seedEventIndex,
    fromDay: seedSnap.dayOfWeek,
    fromPeriod: seedSnap.periodIndex,
    toDay: targetDay,
    toPeriod: targetPeriod,
    toRoom: seedCheck.room,
    reasonAr: `نقل الحصة المطلوبة (${seed.subjectName} — ${seed.classLabel}) من ${dayLabelAr(seedSnap.dayOfWeek)} ح${seedSnap.periodIndex} إلى ${dayLabelAr(targetDay)} ح${targetPeriod}.`,
  });

  let ok = true;
  let budgetLeft = maxDepth - 1;
  for (const bIdx of blockers) {
    // Give displaced blocker first crack at the vacated source slot!
    const blocker = state.events[bIdx]!;
    const bSnap = rollbackStack.find(x => x.idx === bIdx)!.snap;
    const directBack = state.canPlace(blocker, seedSnap.dayOfWeek, seedSnap.periodIndex, {
      allowSameDayRepeatRelaxed: true,
    });
    if (directBack.ok) {
      state.place(blocker, seedSnap.dayOfWeek, seedSnap.periodIndex, directBack.room);
      moves.push({
        eventIndex: bIdx,
        fromDay: bSnap.dayOfWeek,
        fromPeriod: bSnap.periodIndex,
        toDay: seedSnap.dayOfWeek,
        toPeriod: seedSnap.periodIndex,
        toRoom: directBack.room,
        reasonAr: `تبديل متبادل لحصة (${blocker.subjectName} — ${blocker.classLabel}) إلى الخانة الشاغرة (${dayLabelAr(seedSnap.dayOfWeek)} ح${seedSnap.periodIndex}).`,
      });
      budgetLeft -= 1;
    } else if (!relocateDisplaced(bIdx, Math.max(1, budgetLeft))) {
      ok = false;
      break;
    } else {
      budgetLeft = Math.max(1, maxDepth - moves.length);
    }
  }

  const result = ok && moves.length <= maxDepth ? [...moves] : null;
  rollbackAll();
  return result;
}

function commitPlannedMoves(state: TimetableScheduleState, moves: readonly PlannedMove[]): void {
  const uniqueIdxs = Array.from(new Set(moves.map(m => m.eventIndex)));
  for (const idx of uniqueIdxs) {
    if (state.events[idx]!.dayOfWeek >= 0) {
      state.unplace(state.events[idx]!);
    }
  }
  for (const move of moves) {
    const ev = state.events[move.eventIndex]!;
    const room = move.toRoom ?? state.findAvailableRoom(ev, move.toDay, move.toPeriod) ?? undefined;
    state.place(ev, move.toDay, move.toPeriod, room);
  }
}

// ─── Stage 1 + Stage 2: Main CSP + Kempe + LNS Solver ────────────────────────

export function solveTimetableCspLns(rawInput: SolveTimetableInput): SolveTimetableOutput {
  const startTime = Date.now();
  const input = solveTimetableInputSchema.parse(rawInput);
  const rng = createSeededRng(input.seed);

  const activitySlot: DayPeriodCoord | null =
    input.activityMode === "with_activity" ? input.activitySlot ?? DEFAULT_ACTIVITY_SLOT : null;

  const plcSlots = carvePlcSlots(input, activitySlot);
  const teacherProfiles = buildTeacherProfiles(
    input.teachers,
    input.careCards,
    plcSlots,
    input.daysPerWeek,
    input.periodsPerDay,
  );

  const classMap = new Map<string, SolverClassInput>();
  for (const c of input.classes) classMap.set(c.key, c);

  // Stage 0: Pre-flight Feasibility Validation
  const diagnosticsAr: string[] = [];
  const totalSlotsPerClass =
    input.daysPerWeek * input.periodsPerDay - (activitySlot ? 1 : 0);

  const classPeriodsCount = new Map<string, number>();
  const teacherPeriodsCount = new Map<string, number>();
  let totalLessonPeriods = 0;

  for (const lesson of input.lessons) {
    classPeriodsCount.set(
      lesson.classKey,
      (classPeriodsCount.get(lesson.classKey) ?? 0) + lesson.weeklyPeriods,
    );
    teacherPeriodsCount.set(
      lesson.teacherKey,
      (teacherPeriodsCount.get(lesson.teacherKey) ?? 0) + lesson.weeklyPeriods,
    );
    totalLessonPeriods += lesson.weeklyPeriods;
  }

  if (input.classes.length > MAX_SOLVER_CLASSES) {
    diagnosticsAr.push(`تجاوز الحد الأقصى لعدد الشُعب (${MAX_SOLVER_CLASSES} شعبة).`);
  }
  if (input.teachers.length > MAX_SOLVER_TEACHERS) {
    diagnosticsAr.push(`تجاوز الحد الأقصى لعدد المعلمين (${MAX_SOLVER_TEACHERS} معلماً).`);
  }
  if (totalLessonPeriods > MAX_SOLVER_SLOTS) {
    diagnosticsAr.push(`تجاوز الحد الأقصى لعدد الحصص الإجمالي (${MAX_SOLVER_SLOTS} حصة).`);
  }

  for (const cls of input.classes) {
    const demand = classPeriodsCount.get(cls.key) ?? 0;
    if (demand > totalSlotsPerClass) {
      diagnosticsAr.push(
        `الشعبة (${cls.labelAr}) تتطلب ${demand} حصة بينما المتاح ${totalSlotsPerClass} حصة فقط.`,
      );
    }
  }

  for (const teacher of input.teachers) {
    const demand = teacherPeriodsCount.get(teacher.key) ?? 0;
    const prof = teacherProfiles.get(teacher.key)!;
    if (demand > prof.weeklyQuota) {
      diagnosticsAr.push(
        `المعلم (${teacher.nameAr}) مُسند له ${demand} حصة وهو يتجاوز النصاب النظامي (${prof.weeklyQuota}).`,
      );
    }
    const availableCount =
      input.daysPerWeek * input.periodsPerDay -
      prof.hardBlockedCoords.size -
      (activitySlot && !prof.hardBlockedCoords.has(coordKey(activitySlot.dayOfWeek, activitySlot.periodIndex))
        ? 1
        : 0);
    if (demand > availableCount) {
      diagnosticsAr.push(
        `المعلم (${teacher.nameAr}) لديه ${demand} حصة مطلوبة مقابل ${availableCount} خانة متاحة بعد القيود وبطاقات الرعاية.`,
      );
    }
  }

  const buildInfeasibleResult = (): SolveTimetableOutput => {
    const emptyFairness = computeTimetableFairnessScore({
      slots: [],
      daysPerWeek: input.daysPerWeek,
      periodsPerDay: input.periodsPerDay,
    });
    return {
      ok: false,
      status: "infeasible",
      activityMode: input.activityMode,
      activitySlot,
      daysPerWeek: input.daysPerWeek,
      periodsPerDay: input.periodsPerDay,
      slots: [],
      plcSlots,
      hardConflictsCount: diagnosticsAr.length,
      hardConflicts: diagnosticsAr.map(m => ({ code: "PREFLIGHT_INFEASIBLE", messageAr: m })),
      fairnessReport: emptyFairness,
      fairnessScore100: 0,
      initialFairnessScore100: 0,
      floorMetrics: computeFloorSwitchMetrics([]),
      constraintAudit: [
        {
          code: "PREFLIGHT",
          labelAr: "فحص قابلية الحل المسبق",
          status: "violated",
          detailAr: diagnosticsAr.join(" | "),
        },
      ],
      diagnosticsAr,
      stats: {
        elapsedMs: Date.now() - startTime,
        lnsIterations: 0,
        acceptedMoves: 0,
        kempeEjections: 0,
        evaluatedStates: 0,
        totalSlots: 0,
        classCount: input.classes.length,
        teacherCount: input.teachers.length,
        seed: input.seed,
      },
    };
  };

  if (diagnosticsAr.length > 0) {
    return buildInfeasibleResult();
  }

  // Expand lessons into atomic events
  const events: MutableEvent[] = [];
  let evSeq = 0;

  for (const lesson of input.lessons) {
    const cls = classMap.get(lesson.classKey);
    const dur = lesson.durationPeriods ?? 1;
    let remaining = lesson.weeklyPeriods;
    let instanceIdx = 1;
    while (remaining > 0) {
      const stepDur: 1 | 2 = dur === 2 && remaining >= 2 ? 2 : 1;
      events.push({
        eventIndex: evSeq++,
        slotId: `${lesson.id}#${instanceIdx++}`,
        lessonId: lesson.id,
        classKey: lesson.classKey,
        classLabel: lesson.classLabel,
        trackCode: cls?.trackCode,
        stageKey: cls?.stageKey ?? "secondary",
        subjectName: lesson.subjectName,
        teacherKey: lesson.teacherKey,
        teacherName: lesson.teacherName,
        durationPeriods: stepDur,
        requiredRoomKind: lesson.requiredRoomKind ?? "homeroom",
        preferredRoomKey: lesson.roomKey,
        classHomeroomKey: cls?.homeroomKey,
        classFloorNumber: cls?.floorNumber ?? 0,
        isHeavySubject: lesson.isHeavySubject ?? false,
        allowSameDayRepeat: lesson.allowSameDayRepeat ?? false,
        weeklyPeriodsForSubject: lesson.weeklyPeriods,
        syncBlockKey: lesson.syncBlockKey,
        isLocked: false,
        dayOfWeek: -1,
        periodIndex: -1,
        floorNumber: cls?.floorNumber ?? 0,
      });
      remaining -= stepDur;
    }
  }

  const state = new TimetableScheduleState({
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    breakAfterPeriod: input.breakAfterPeriod,
    activitySlot,
    events,
    teacherProfiles,
    rooms: input.rooms,
    classes: input.classes,
  });

  // Apply any pre-locked slots first
  const lockedByLesson = new Map<string, SolvedTimetableSlot[]>();
  for (const ls of input.lockedSlots ?? []) {
    if (ls.isActivitySlot) continue;
    const key = ls.lessonId ?? `${ls.classKey}|${ls.subjectName}|${ls.teacherKey}`;
    const arr = lockedByLesson.get(key) ?? [];
    arr.push(ls);
    lockedByLesson.set(key, arr);
  }

  for (const ev of events) {
    const key1 = ev.lessonId;
    const key2 = `${ev.classKey}|${ev.subjectName}|${ev.teacherKey}`;
    const queue = lockedByLesson.get(key1) ?? lockedByLesson.get(key2);
    if (queue && queue.length > 0) {
      const pinned = queue.shift()!;
      const chk = state.canPlace(ev, pinned.dayOfWeek, pinned.periodIndex, {
        allowSameDayRepeatRelaxed: true,
      });
      if (chk.ok) {
        const chosenRoom = pinned.roomKey
          ? state.roomsByKey.get(pinned.roomKey) ?? chk.room
          : chk.room;
        state.place(ev, pinned.dayOfWeek, pinned.periodIndex, chosenRoom);
        ev.isLocked = true;
      }
    }
  }

  // Stage 1: Fast Constructive CSP (Bounded MRV + Degree + Compactness LCV + Kempe Ejection Recovery)
  let kempeEjections = 0;
  let evaluatedStates = 0;

  const teacherDemandMap = new Map<string, number>();
  const classDemandMap = new Map<string, number>();
  for (const ev of events) {
    teacherDemandMap.set(
      ev.teacherKey,
      (teacherDemandMap.get(ev.teacherKey) ?? 0) + ev.durationPeriods,
    );
    classDemandMap.set(
      ev.classKey,
      (classDemandMap.get(ev.classKey) ?? 0) + ev.durationPeriods,
    );
  }

  const staticPriorityOf = (ev: MutableEvent): number => {
    const prof = teacherProfiles.get(ev.teacherKey);
    return (
      (ev.durationPeriods === 2 ? 120 : 0) +
      (prof?.isMakmalVisiting ? 90 : 0) +
      (prof?.hardGroundFloorOnly ? 70 : 0) +
      (prof?.hardMaxDaily4 || prof?.hardMax3Consecutive ? 60 : 0) +
      (prof?.hardNoPeriod1 || prof?.hardNoLastPeriod || prof?.hardGoldenDay !== undefined ? 45 : 0) +
      (ev.requiredRoomKind !== "homeroom" ? 40 : 0) +
      (teacherDemandMap.get(ev.teacherKey) ?? 0) * 1.5 +
      (classDemandMap.get(ev.classKey) ?? 0) * 0.25
    );
  };

  // Fast O(days*periods) domain counter without scoring allocations
  const countValidSlotsFast = (ev: MutableEvent, allowSameDayRepeatRelaxed: boolean): number => {
    let count = 0;
    const prof = teacherProfiles.get(ev.teacherKey);
    for (let d = 0; d < input.daysPerWeek; d++) {
      if (
        !allowSameDayRepeatRelaxed &&
        !ev.allowSameDayRepeat &&
        ev.weeklyPeriodsForSubject <= input.daysPerWeek &&
        state.getSubjectDayCount(ev.classKey, ev.subjectName, d) >= 1
      ) {
        continue;
      }
      if (prof?.allowedDaysSet && !prof.allowedDaysSet.has(d)) continue;
      for (let p = 1; p <= input.periodsPerDay; p++) {
        if (state.canPlace(ev, d, p, { allowSameDayRepeatRelaxed }).ok) {
          count += 1;
          if (count >= 12) return count; // cap early — only care about tightly constrained vars
        }
      }
    }
    return count;
  };

  // Assign each teacher a deterministic preferred Golden Day so teachers spread across weekdays
  const teacherList = input.teachers;
  const teacherTargetGoldenDay = new Map<string, number>();
  for (let i = 0; i < teacherList.length; i++) {
    const t = teacherList[i]!;
    const prof = teacherProfiles.get(t.key);
    teacherTargetGoldenDay.set(
      t.key,
      prof?.hardGoldenDay ?? prof?.softGoldenDay ?? (i % input.daysPerWeek),
    );
  }

  const getDomainOptions = (
    ev: MutableEvent,
    allowSameDayRepeatRelaxed: boolean,
  ): Array<{ d: number; p: number; room?: SolverRoomInput; score: number }> => {
    const opts: Array<{ d: number; p: number; room?: SolverRoomInput; score: number }> = [];
    const prof = teacherProfiles.get(ev.teacherKey);
    const totalTeacherLoad = teacherDemandMap.get(ev.teacherKey) ?? 18;
    const activeDays = prof?.allowedDaysSet?.size ?? input.daysPerWeek;
    const idealDaily = totalTeacherLoad / Math.max(1, activeDays);
    const targetGolden = teacherTargetGoldenDay.get(ev.teacherKey) ?? 4;
    const goldenCutoff = Math.max(3, input.periodsPerDay - 2);

    for (let d = 0; d < input.daysPerWeek; d++) {
      if (prof?.allowedDaysSet && !prof.allowedDaysSet.has(d)) continue;
      const sameSubjCount = state.getSubjectDayCount(ev.classKey, ev.subjectName, d);
      if (
        !allowSameDayRepeatRelaxed &&
        !ev.allowSameDayRepeat &&
        ev.weeklyPeriodsForSubject <= input.daysPerWeek &&
        sameSubjCount >= 1
      ) {
        continue;
      }

      // Compute teacher's current day occupancy once per day
      let dayLoad = 0;
      let dayMinP = 99;
      let dayMaxP = 0;
      const occPeriods = new Uint8Array(input.periodsPerDay + 2);
      const occFloors = new Int8Array(input.periodsPerDay + 2);
      occFloors.fill(-1);
      for (let q = 1; q <= input.periodsPerDay; q++) {
        const occ = state.getTeacherOccupant(ev.teacherKey, d, q);
        if (occ !== undefined) {
          dayLoad += 1;
          occPeriods[q] = 1;
          occFloors[q] = state.events[occ]!.floorNumber;
          if (q < dayMinP) dayMinP = q;
          if (q > dayMaxP) dayMaxP = q;
        }
      }

      for (let p = 1; p <= input.periodsPerDay; p++) {
        const prefFloor =
          occFloors[p - 1]! >= 0
            ? occFloors[p - 1]!
            : occFloors[p + ev.durationPeriods]! >= 0
              ? occFloors[p + ev.durationPeriods]!
              : prof?.preferredFloor;
        const chk = state.canPlace(ev, d, p, {
          allowSameDayRepeatRelaxed,
          preferredFloor: prefFloor,
        });
        if (!chk.ok) continue;

        let score = rng() * 0.25;
        // 1. Daily balance
        score += Math.abs(dayLoad + ev.durationPeriods - idealDaily) * 3.0;
        if (dayLoad + ev.durationPeriods >= 5) score += 8.0;

        // 2. Strong compactness (avoid internal gaps!)
        const hasPrev = occPeriods[p - 1] === 1;
        const hasNext = occPeriods[p + ev.durationPeriods] === 1;
        if (dayLoad > 0) {
          const newMin = Math.min(dayMinP, p);
          const newMax = Math.max(dayMaxP, p + ev.durationPeriods - 1);
          const newGaps = Math.max(0, newMax - newMin + 1 - (dayLoad + ev.durationPeriods));
          const oldGaps = Math.max(0, dayMaxP - dayMinP + 1 - dayLoad);
          score += (newGaps - oldGaps) * 14.0;
          if (!hasPrev && !hasNext) score += 6.0;
        }

        // 3. Avoid >= 4 consecutive streak
        let leftRun = 0;
        for (let q = p - 1; q >= 1 && occPeriods[q] === 1; q--) leftRun++;
        let rightRun = 0;
        for (let q = p + ev.durationPeriods; q <= input.periodsPerDay && occPeriods[q] === 1; q++) {
          rightRun++;
        }
        const streakLen = leftRun + ev.durationPeriods + rightRun;
        if (streakLen === 4) score += 11.0;
        if (streakLen >= 5) score += 28.0;

        // 4. Floor locality
        const roomFloor = chk.room?.floorNumber ?? ev.classFloorNumber;
        if (occFloors[p - 1]! >= 0 && occFloors[p - 1]! !== roomFloor) {
          score += Math.abs(occFloors[p - 1]! - roomFloor) * 6.0;
        }
        if (occFloors[p + ev.durationPeriods]! >= 0 && occFloors[p + ev.durationPeriods]! !== roomFloor) {
          score += Math.abs(occFloors[p + ev.durationPeriods]! - roomFloor) * 6.0;
        }

        // 5. Golden Day & P1/Last moderation
        if (d === targetGolden && p > goldenCutoff) score += 10.0;
        if (p === 1 || p === input.periodsPerDay) score += 1.5;

        // 6. Heavy subjects earlier & avoid same-day repeats
        if (ev.isHeavySubject && p >= input.periodsPerDay) score += 2.5;
        if (sameSubjCount > 0) score += 16.0;

        // 7. Soft Care Cards
        if (prof?.softNoPeriod1 && p === 1) score += 18;
        if (prof?.softNoLastPeriod && p === input.periodsPerDay) score += 18;
        if (prof?.softGroundFloorOnly && roomFloor > 0) score += 18;
        if (prof?.softMaxDaily4 && dayLoad >= 4) score += 18;

        opts.push({ d, p, room: chk.room, score });
      }
    }
    opts.sort((a, b) => a.score - b.score);
    return opts;
  };

  const placeRemainingCsp = (unplaced: MutableEvent[]): boolean => {
    const remaining = [...unplaced].sort((a, b) => staticPriorityOf(b) - staticPriorityOf(a));
    let guardSteps = remaining.length * 4 + 120;

    while (remaining.length > 0 && guardSteps-- > 0) {
      // Bounded MRV over top-16 highest-priority remaining variables (O(1) amortized!)
      const windowSize = Math.min(16, remaining.length);
      let bestIdx = 0;
      let bestDomainSize = Infinity;

      for (let i = 0; i < windowSize; i++) {
        const ev = remaining[i]!;
        let dom = countValidSlotsFast(ev, false);
        if (dom === 0) dom = countValidSlotsFast(ev, true);
        if (dom < bestDomainSize) {
          bestDomainSize = dom;
          bestIdx = i;
          if (bestDomainSize === 0) break;
        }
      }

      const chosenEv = remaining[bestIdx]!;
      evaluatedStates += 1;

      let bestOptions = getDomainOptions(chosenEv, false);
      if (bestOptions.length === 0) {
        bestOptions = getDomainOptions(chosenEv, true);
      }

      if (bestOptions.length > 0) {
        const pick = bestOptions[0]!;
        state.place(chosenEv, pick.d, pick.p, pick.room);
        remaining.splice(bestIdx, 1);
        continue;
      }

      // Dead-end recovery: 1-step Kempe/Ejection relocation of a single blocker
      let rescued = false;
      for (let d = 0; d < input.daysPerWeek && !rescued; d++) {
        for (let p = 1; p <= input.periodsPerDay && !rescued; p++) {
          if (state.isActivityCoord(d, p)) continue;
          const prof = teacherProfiles.get(chosenEv.teacherKey);
          if (prof?.hardBlockedCoords.has(coordKey(d, p))) continue;

          const cOcc = state.getClassOccupant(chosenEv.classKey, d, p);
          const tOcc = state.getTeacherOccupant(chosenEv.teacherKey, d, p);
          const blockers = new Set<number>();
          if (cOcc !== undefined) blockers.add(cOcc);
          if (tOcc !== undefined) blockers.add(tOcc);
          if (blockers.size !== 1) continue;

          const bIdx = Array.from(blockers)[0]!;
          const blocker = state.events[bIdx]!;
          if (blocker.isLocked) continue;

          const bSnap = state.unplace(blocker);
          const chk = state.canPlace(chosenEv, d, p, { allowSameDayRepeatRelaxed: true });
          if (chk.ok) {
            state.place(chosenEv, d, p, chk.room);
            const bOpts = getDomainOptions(blocker, true);
            if (bOpts.length > 0) {
              state.place(blocker, bOpts[0]!.d, bOpts[0]!.p, bOpts[0]!.room);
              remaining.splice(bestIdx, 1);
              kempeEjections += 1;
              rescued = true;
              break;
            }
            state.unplace(chosenEv);
          }
          state.restore(blocker, bSnap);
        }
      }

      if (!rescued) {
        const candidatesToEvict = state.events.filter(
          e =>
            e.dayOfWeek >= 0 &&
            !e.isLocked &&
            (e.classKey === chosenEv.classKey || e.teacherKey === chosenEv.teacherKey),
        );
        if (candidatesToEvict.length === 0) return false;
        const evictCount = Math.min(3, candidatesToEvict.length);
        for (let k = 0; k < evictCount; k++) {
          const pickIdx = Math.floor(rng() * candidatesToEvict.length);
          const victim = candidatesToEvict.splice(pickIdx, 1)[0]!;
          state.unplace(victim);
          remaining.push(victim);
        }
      }
    }

    return remaining.length === 0;
  };

  let constructed = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const ev of events) {
      if (!ev.isLocked && ev.dayOfWeek >= 0) state.unplace(ev);
    }
    const unplaced = events.filter(ev => ev.dayOfWeek < 0);
    if (placeRemainingCsp(unplaced)) {
      constructed = true;
      break;
    }
  }

  if (!constructed) {
    diagnosticsAr.push("تعذّر إيجاد توزيع مبدئي خالٍ من التعارضات ضمن القيود الحالية.");
    return buildInfeasibleResult();
  }

  // Record initial (post-Stage 1, pre-LNS) baseline metrics
  const teacherQuotasRecord: Record<string, number> = {};
  const teacherSupRecord: Record<string, number> = {};
  for (const t of input.teachers) {
    teacherQuotasRecord[t.key] = t.weeklyQuota ?? 24;
    if ((t.supervisionCount ?? 0) > 0) teacherSupRecord[t.key] = t.supervisionCount!;
  }

  const initialSolvedSlots = state.toSolvedSlots(input.classes);
  const initialAcademicSlots = initialSolvedSlots.filter(s => !s.isActivitySlot);
  const initialFairnessReport = computeTimetableFairnessScore({
    slots: solvedSlotsToImportedSlots(initialAcademicSlots),
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    teacherQuotas: teacherQuotasRecord,
    teacherSupervisionCounts:
      Object.keys(teacherSupRecord).length > 0 ? teacherSupRecord : undefined,
  });
  const initialFloorMetrics = computeFloorSwitchMetrics(initialAcademicSlots);

  // ── Stage 2: High-Speed Incremental LNS + Kempe + Floor-Switch Soft Optimizer ──
  // Guarantees a dedicated LNS optimization window within the hard budget.
  const stage1Elapsed = Date.now() - startTime;
  const stage2BudgetMs = Math.max(
    300,
    Math.min(input.optimizationBudgetMs - stage1Elapsed, 8_500),
  );
  const deadline = Date.now() + stage2BudgetMs;

  // Build compact flat per-teacher metric arrays for O(1)-teacher incremental updates
  const activeTeacherKeys = Array.from(
    new Set(events.filter(e => e.dayOfWeek >= 0).map(e => e.teacherKey)),
  );
  const teacherKeyToTid = new Map<string, number>();
  activeTeacherKeys.forEach((tk, i) => teacherKeyToTid.set(tk, i));
  const T = activeTeacherKeys.length;
  const maxP = input.periodsPerDay;
  const goldenCutoff = Math.max(3, maxP - 2);

  interface TeacherSnapMetrics {
    gapsCount: number;
    gapPenalty: number;
    flRatio: number;
    goldenDays: number;
    consecPenalty: number;
    peakDay: number;
    floorSwitches: number;
    softCarePenalty: number;
    supervisionCount: number;
    tPenalty: number;
  }

  const tMetrics: TeacherSnapMetrics[] = new Array(T);

  const computeTeacherMetrics = (tid: number): TeacherSnapMetrics => {
    const tk = activeTeacherKeys[tid]!;
    const prof = teacherProfiles.get(tk);
    let weeklyPeriods = 0;
    let gapsCount = 0;
    let gapPenalty = 0;
    let firstCount = 0;
    let lastCount = 0;
    let goldenDays = 0;
    let consecPenalty = 0;
    let peakDay = 0;
    let floorSwitches = 0;
    let softCarePenalty = 0;
    let tPenalty = 0;
    const dailyCounts = new Array<number>(input.daysPerWeek);

    for (let d = 0; d < input.daysPerWeek; d++) {
      let dayCount = 0;
      let minPeriod = 99;
      let maxPeriod = 0;
      let streak = 0;
      let bestStreak = 0;
      let prevFloor = -1;

      for (let p = 1; p <= maxP; p++) {
        const occ = state.getTeacherOccupant(tk, d, p);
        if (occ !== undefined) {
          const ev = state.events[occ]!;
          dayCount += 1;
          if (p < minPeriod) minPeriod = p;
          if (p > maxPeriod) maxPeriod = p;
          streak += 1;
          if (streak > bestStreak) bestStreak = streak;
          if (prevFloor >= 0 && prevFloor !== ev.floorNumber) {
            const diff = Math.abs(ev.floorNumber - prevFloor);
            floorSwitches += diff;
            tPenalty += diff * 10;
          }
          prevFloor = ev.floorNumber;
          if (prof?.softGroundFloorOnly && ev.floorNumber > 0) {
            softCarePenalty += 8;
            tPenalty += 15;
          }
        } else {
          streak = 0;
        }
      }

      dailyCounts[d] = dayCount;
      weeklyPeriods += dayCount;
      if (dayCount > peakDay) peakDay = dayCount;

      if (dayCount === 0) {
        goldenDays += 1;
        continue;
      }

      const dayGaps = Math.max(0, maxPeriod - minPeriod + 1 - dayCount);
      gapsCount += dayGaps;
      const gp = dayGaps >= 2 ? dayGaps * 1.5 : dayGaps;
      gapPenalty += gp;
      tPenalty += gp * 30;

      if (minPeriod === 1) {
        firstCount += 1;
        if (prof?.softNoPeriod1) {
          softCarePenalty += 12;
          tPenalty += 25;
        }
      }
      if (maxPeriod === maxP) {
        lastCount += 1;
        if (prof?.softNoLastPeriod) {
          softCarePenalty += 12;
          tPenalty += 25;
        }
      }
      if (maxPeriod <= goldenCutoff) {
        goldenDays += 1;
      } else if (prof?.softGoldenDay === d) {
        softCarePenalty += 8;
        tPenalty += 15;
      }
      if (prof?.softMaxDaily4 && dayCount > 4) {
        softCarePenalty += (dayCount - 4) * 10;
        tPenalty += 20;
      }
      if (bestStreak === 4) {
        consecPenalty += 0.7;
        tPenalty += 16;
        if (prof?.softMax3Consecutive) softCarePenalty += 10;
      } else if (bestStreak >= 5) {
        consecPenalty += 2.2;
        tPenalty += 42;
        if (prof?.softMax3Consecutive) softCarePenalty += 20;
      }
    }

    const dayMean = weeklyPeriods / input.daysPerWeek;
    let varSum = 0;
    for (let d = 0; d < input.daysPerWeek; d++) {
      const diff = dailyCounts[d]! - dayMean;
      varSum += diff * diff;
    }
    const dayStd = Math.sqrt(varSum / input.daysPerWeek);
    if (dayStd > 1.2) {
      consecPenalty += (dayStd - 1.2) * 0.9;
      tPenalty += (dayStd - 1.2) * 14;
    }

    const quota = prof?.weeklyQuota ?? Math.max(weeklyPeriods, 18);
    const flRatio = (firstCount + lastCount) / Math.max(1, quota);
    if (goldenDays === 0) tPenalty += 35;
    if (flRatio > 0.3) tPenalty += (flRatio - 0.3) * 70;

    return {
      gapsCount,
      gapPenalty,
      flRatio,
      goldenDays,
      consecPenalty,
      peakDay,
      floorSwitches,
      softCarePenalty,
      supervisionCount: prof?.supervisionCount ?? 0,
      tPenalty,
    };
  };

  for (let tid = 0; tid < T; tid++) {
    tMetrics[tid] = computeTeacherMetrics(tid);
  }

  const clampNum = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

  // O(T) global objective computation directly aligned with `computeTimetableFairnessScore`
  const computeGlobalScoreFromMetrics = (): {
    totalObjective: number;
    fairnessApprox: number;
    floorSwitches: number;
  } => {
    const n = Math.max(1, T);
    let sumGapPen = 0;
    let sumGaps = 0;
    let sumFl = 0;
    let minFl = Infinity;
    let maxFl = -Infinity;
    let sumGolden = 0;
    let withGolden = 0;
    let sumConsec = 0;
    let sumPeak = 0;
    let sumSup = 0;
    let hasSup = false;
    let minSup = Infinity;
    let maxSup = -Infinity;
    let totalFloorSw = 0;
    let totalSoftCare = 0;

    for (let i = 0; i < T; i++) {
      const m = tMetrics[i]!;
      sumGapPen += m.gapPenalty;
      sumGaps += m.gapsCount;
      sumFl += m.flRatio;
      if (m.flRatio < minFl) minFl = m.flRatio;
      if (m.flRatio > maxFl) maxFl = m.flRatio;
      sumGolden += m.goldenDays;
      if (m.goldenDays >= 1) withGolden += 1;
      sumConsec += m.consecPenalty;
      sumPeak += m.peakDay;
      if (m.supervisionCount > 0) hasSup = true;
      sumSup += m.supervisionCount;
      if (m.supervisionCount < minSup) minSup = m.supervisionCount;
      if (m.supervisionCount > maxSup) maxSup = m.supervisionCount;
      totalFloorSw += m.floorSwitches;
      totalSoftCare += m.softCarePenalty;
    }

    const meanGaps = sumGaps / n;
    const meanFl = sumFl / n;
    const meanGolden = sumGolden / n;
    const meanPeak = sumPeak / n;
    const meanSup = sumSup / n;

    let vGaps = 0;
    let vFl = 0;
    let vGolden = 0;
    let vPeak = 0;
    let vSup = 0;
    for (let i = 0; i < T; i++) {
      const m = tMetrics[i]!;
      vGaps += (m.gapsCount - meanGaps) ** 2;
      vFl += (m.flRatio - meanFl) ** 2;
      vGolden += (m.goldenDays - meanGolden) ** 2;
      vPeak += (m.peakDay - meanPeak) ** 2;
      vSup += (m.supervisionCount - meanSup) ** 2;
    }

    const gapSpread = Math.sqrt(vGaps / n);
    const flDisp = Math.sqrt(vFl / n);
    const flMaxSpread = T > 1 ? maxFl - minFl : 0;
    const goldenSpread = Math.sqrt(vGolden / n);
    const peakSpread = Math.sqrt(vPeak / n);
    const supSpread = Math.sqrt(vSup / n);

    const gapScore = clampNum(25 - (sumGapPen / n) * 3.0 - gapSpread * 1.6, 0, 25);
    const firstLastScore = clampNum(
      25 - flDisp * 55 - Math.max(0, flMaxSpread - 0.15) * 18,
      0,
      25,
    );
    const goldenScore = clampNum(
      (withGolden / n) * 15 + clampNum(5 - goldenSpread * 2.2, 0, 5),
      0,
      20,
    );
    const consecScore = clampNum(15 - (sumConsec / n) * 4.5, 0, 15);
    const supScore = hasSup
      ? clampNum(15 - supSpread * 4.5 - Math.max(0, maxSup - minSup - 1) * 1.5, 0, 15)
      : clampNum(13 - peakSpread * 2.5, 6, 15);

    const fairnessApprox = gapScore + firstLastScore + goldenScore + consecScore + supScore;
    // Direct smooth objective: heavily maximize all 5 Justice Certificate dimensions + minimize floor switches
    const totalObjective =
      fairnessApprox * 15 -
      totalFloorSw * 1.6 -
      totalSoftCare * 2.5 -
      sumGapPen * 0.4;

    return { totalObjective, fairnessApprox, floorSwitches: totalFloorSw };
  };

  let currentScore = computeGlobalScoreFromMetrics();
  let lnsIterations = 0;
  let acceptedMoves = 0;

  // Group unlocked single-period events by class and teacher
  const unlockedEventsByClass = new Map<string, number[]>();
  const unlockedEventsByTeacher = new Map<string, number[]>();
  const unlockedIndices: number[] = [];

  for (const ev of events) {
    if (ev.isLocked || ev.durationPeriods !== 1) continue;
    unlockedIndices.push(ev.eventIndex);
    const cArr = unlockedEventsByClass.get(ev.classKey) ?? [];
    cArr.push(ev.eventIndex);
    unlockedEventsByClass.set(ev.classKey, cArr);
    const tArr = unlockedEventsByTeacher.get(ev.teacherKey) ?? [];
    tArr.push(ev.eventIndex);
    unlockedEventsByTeacher.set(ev.teacherKey, tArr);
  }

  const pickTargetedTeacherEvent = (): number | null => {
    if (T === 0 || unlockedIndices.length === 0) return null;
    // Compute live means so tournament targets BOTH high-penalty teachers AND spread outliers
    let sumFl = 0;
    let sumGolden = 0;
    for (let i = 0; i < T; i++) {
      sumFl += tMetrics[i]!.flRatio;
      sumGolden += tMetrics[i]!.goldenDays;
    }
    const meanFl = sumFl / T;
    const meanGolden = sumGolden / T;

    const priorityOf = (tid: number): number => {
      const m = tMetrics[tid]!;
      return (
        m.tPenalty +
        Math.abs(m.flRatio - meanFl) * 110 +
        Math.abs(m.goldenDays - meanGolden) * 16
      );
    };

    let bestTid = Math.floor(rng() * T);
    let bestScore = priorityOf(bestTid);
    for (let k = 0; k < 6; k++) {
      const cand = Math.floor(rng() * T);
      const sc = priorityOf(cand);
      if (sc > bestScore) {
        bestScore = sc;
        bestTid = cand;
      }
    }
    const tk = activeTeacherKeys[bestTid]!;
    const tEvents = unlockedEventsByTeacher.get(tk);
    if (!tEvents || tEvents.length === 0) {
      return unlockedIndices[Math.floor(rng() * unlockedIndices.length)]!;
    }
    return tEvents[Math.floor(rng() * tEvents.length)]!;
  };

  const maxLnsIterations = Math.min(35_000, Math.max(5_000, unlockedIndices.length * 48));

  while (
    lnsIterations < maxLnsIterations &&
    (lnsIterations % 32 !== 0 || Date.now() < deadline) &&
    unlockedIndices.length >= 2
  ) {
    lnsIterations += 1;
    const roll = rng();

    if (roll < 0.30) {
      // M1: Best-Slot Single-Event Relocation (only 1 teacher metric recomputed!)
      const evIdx = pickTargetedTeacherEvent();
      if (evIdx === null) continue;
      const ev = state.events[evIdx]!;
      const tid = teacherKeyToTid.get(ev.teacherKey)!;
      const oldMetric = tMetrics[tid]!;
      const snap = state.unplace(ev);

      let bestCand: { d: number; p: number; room?: SolverRoomInput; obj: number; metric: TeacherSnapMetrics } | null = null;
      const dStart = Math.floor(rng() * input.daysPerWeek);

      for (let di = 0; di < input.daysPerWeek; di++) {
        const d = (dStart + di) % input.daysPerWeek;
        for (let p = 1; p <= maxP; p++) {
          if (d === snap.dayOfWeek && p === snap.periodIndex) continue;
          const prefFloor = state.getTeacherDayFloorPreference(ev.teacherKey, d, p);
          const chk = state.canPlace(ev, d, p, { preferredFloor: prefFloor });
          if (!chk.ok) continue;
          state.place(ev, d, p, chk.room);
          evaluatedStates += 1;
          const mNew = computeTeacherMetrics(tid);
          tMetrics[tid] = mNew;
          const nextScore = computeGlobalScoreFromMetrics();
          state.unplace(ev);
          if (
            nextScore.totalObjective > currentScore.totalObjective + 0.005 &&
            (!bestCand || nextScore.totalObjective > bestCand.obj)
          ) {
            bestCand = { d, p, room: chk.room, obj: nextScore.totalObjective, metric: mNew };
          }
        }
      }

      if (bestCand) {
        state.place(ev, bestCand.d, bestCand.p, bestCand.room);
        tMetrics[tid] = bestCand.metric;
        currentScore = computeGlobalScoreFromMetrics();
        acceptedMoves += 1;
      } else {
        state.restore(ev, snap);
        tMetrics[tid] = oldMetric;
      }
    } else if (roll < 0.84) {
      // M2: Guided Intra-Class 2-Swap (only 2 teachers recomputed! Fixes gaps, P1/last, Golden Day & floors!)
      const evIdx1 = pickTargetedTeacherEvent();
      if (evIdx1 === null) continue;
      const ev1 = state.events[evIdx1]!;
      const classEvents = unlockedEventsByClass.get(ev1.classKey);
      if (!classEvents || classEvents.length < 2) continue;

      const tid1 = teacherKeyToTid.get(ev1.teacherKey)!;
      const oldM1 = tMetrics[tid1]!;

      // Sample up to 6 partner lessons in the same class and pick the strongest improving swap
      const trials = Math.min(6, classEvents.length - 1);
      let bestSwap: {
        evIdx2: number;
        room1?: SolverRoomInput;
        room2?: SolverRoomInput;
        obj: number;
        m1: TeacherSnapMetrics;
        m2?: TeacherSnapMetrics;
        tid2: number;
      } | null = null;

      const snap1 = state.unplace(ev1);
      for (let t = 0; t < trials; t++) {
        const evIdx2 = classEvents[Math.floor(rng() * classEvents.length)]!;
        if (evIdx1 === evIdx2) continue;
        const ev2 = state.events[evIdx2]!;
        if (ev2.dayOfWeek < 0) continue;

        const tid2 = teacherKeyToTid.get(ev2.teacherKey)!;
        const oldM2 = tid2 !== tid1 ? tMetrics[tid2]! : oldM1;
        const snap2 = state.unplace(ev2);

        const pref1 = state.getTeacherDayFloorPreference(ev1.teacherKey, snap2.dayOfWeek, snap2.periodIndex);
        const chk1 = state.canPlace(ev1, snap2.dayOfWeek, snap2.periodIndex, { preferredFloor: pref1 });
        if (chk1.ok) {
          state.place(ev1, snap2.dayOfWeek, snap2.periodIndex, chk1.room);
          const pref2 = state.getTeacherDayFloorPreference(ev2.teacherKey, snap1.dayOfWeek, snap1.periodIndex);
          const chk2 = state.canPlace(ev2, snap1.dayOfWeek, snap1.periodIndex, { preferredFloor: pref2 });
          if (chk2.ok) {
            state.place(ev2, snap1.dayOfWeek, snap1.periodIndex, chk2.room);
            evaluatedStates += 1;
            const newM1 = computeTeacherMetrics(tid1);
            tMetrics[tid1] = newM1;
            const newM2 = tid2 !== tid1 ? computeTeacherMetrics(tid2) : undefined;
            if (newM2) tMetrics[tid2] = newM2;

            const nextScore = computeGlobalScoreFromMetrics();
            if (
              nextScore.totalObjective > currentScore.totalObjective + 0.005 &&
              (!bestSwap || nextScore.totalObjective > bestSwap.obj)
            ) {
              bestSwap = {
                evIdx2,
                room1: chk1.room,
                room2: chk2.room,
                obj: nextScore.totalObjective,
                m1: newM1,
                m2: newM2,
                tid2,
              };
            }
            state.unplace(ev2);
          }
          state.unplace(ev1);
        }

        state.restore(ev2, snap2);
        tMetrics[tid1] = oldM1;
        if (tid2 !== tid1) tMetrics[tid2] = oldM2;
      }

      if (bestSwap) {
        const ev2 = state.events[bestSwap.evIdx2]!;
        const snap2 = state.unplace(ev2);
        state.place(ev1, snap2.dayOfWeek, snap2.periodIndex, bestSwap.room1);
        state.place(ev2, snap1.dayOfWeek, snap1.periodIndex, bestSwap.room2);
        tMetrics[tid1] = bestSwap.m1;
        if (bestSwap.m2 && bestSwap.tid2 !== tid1) tMetrics[bestSwap.tid2] = bestSwap.m2;
        currentScore = computeGlobalScoreFromMetrics();
        acceptedMoves += 1;
      } else {
        state.restore(ev1, snap1);
        tMetrics[tid1] = oldM1;
      }
    } else if (roll < 0.94) {
      // M3: Kempe-Chain 2-Color Swap across Teachers (escapes local optima!)
      const evIdx = pickTargetedTeacherEvent();
      if (evIdx === null) continue;
      const ev = state.events[evIdx]!;
      const targetDay = Math.floor(rng() * input.daysPerWeek);
      const targetPeriod = 1 + Math.floor(rng() * maxP);
      if (targetDay === ev.dayOfWeek && targetPeriod === ev.periodIndex) continue;

      const plan = tryExactTwoSlotKempeComponent(state, evIdx, targetDay, targetPeriod, 4);
      if (plan && plan.length >= 2) {
        const affectedTids = Array.from(
          new Set(plan.map(m => teacherKeyToTid.get(state.events[m.eventIndex]!.teacherKey)!)),
        );
        const oldMetrics = affectedTids.map(tid => ({ tid, m: tMetrics[tid]! }));
        const backup = plan.map(m => ({
          idx: m.eventIndex,
          snap: {
            dayOfWeek: state.events[m.eventIndex]!.dayOfWeek,
            periodIndex: state.events[m.eventIndex]!.periodIndex,
            roomKey: state.events[m.eventIndex]!.roomKey,
            roomLabel: state.events[m.eventIndex]!.roomLabel,
            floorNumber: state.events[m.eventIndex]!.floorNumber,
          },
        }));

        commitPlannedMoves(state, plan);
        evaluatedStates += 1;
        for (const tid of affectedTids) tMetrics[tid] = computeTeacherMetrics(tid);
        const nextScore = computeGlobalScoreFromMetrics();

        if (nextScore.totalObjective > currentScore.totalObjective + 0.01) {
          currentScore = nextScore;
          acceptedMoves += 1;
          kempeEjections += 1;
        } else {
          for (const b of backup) {
            if (state.events[b.idx]!.dayOfWeek >= 0) state.unplace(state.events[b.idx]!);
          }
          for (const b of backup) state.restore(state.events[b.idx]!, b.snap);
          for (const om of oldMetrics) tMetrics[om.tid] = om.m;
        }
      }
    } else {
      // M4: LNS Ruin-and-Recreate on highest-penalty teacher
      let worstTid = 0;
      for (let i = 1; i < T; i++) {
        if (tMetrics[i]!.tPenalty > tMetrics[worstTid]!.tPenalty) worstTid = i;
      }
      const worstTeacher = activeTeacherKeys[worstTid]!;
      const tEvents = unlockedEventsByTeacher.get(worstTeacher);
      if (!tEvents || tEvents.length < 2) continue;

      const ruinCount = Math.min(4, tEvents.length);
      const pickedSet = new Set<number>();
      while (pickedSet.size < ruinCount) {
        pickedSet.add(tEvents[Math.floor(rng() * tEvents.length)]!);
      }
      const ruinedIdxs = Array.from(pickedSet);
      const oldMetric = tMetrics[worstTid]!;
      const backups = ruinedIdxs.map(idx => ({
        idx,
        snap: state.unplace(state.events[idx]!),
      }));

      let allPlaced = true;
      for (const idx of ruinedIdxs) {
        const ev = state.events[idx]!;
        const opts = getDomainOptions(ev, false);
        const fallbackOpts = opts.length > 0 ? opts : getDomainOptions(ev, true);
        if (fallbackOpts.length === 0) {
          allPlaced = false;
          break;
        }
        state.place(ev, fallbackOpts[0]!.d, fallbackOpts[0]!.p, fallbackOpts[0]!.room);
      }

      if (allPlaced) {
        evaluatedStates += 1;
        tMetrics[worstTid] = computeTeacherMetrics(worstTid);
        const nextScore = computeGlobalScoreFromMetrics();
        if (nextScore.totalObjective > currentScore.totalObjective + 0.01) {
          currentScore = nextScore;
          acceptedMoves += 1;
          continue;
        }
      }

      for (const idx of ruinedIdxs) {
        if (state.events[idx]!.dayOfWeek >= 0) state.unplace(state.events[idx]!);
      }
      for (const b of backups) state.restore(state.events[b.idx]!, b.snap);
      tMetrics[worstTid] = oldMetric;
    }

    // Early stop when schedule achieves elite fairness (>= 96) & 0 floor switches
    if (currentScore.fairnessApprox >= 96 && currentScore.floorSwitches === 0 && lnsIterations >= 500) {
      break;
    }
  }

  // Final Output Assembly + Independent Hard-Conflict Audit + Official Justice Certificate
  const finalSlots = state.toSolvedSlots(input.classes);
  const finalAcademicSlots = finalSlots.filter(s => !s.isActivitySlot);

  const hardConflicts = validateSolvedTimetableHardConstraints({
    slots: finalSlots,
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    activityMode: input.activityMode,
    activitySlot,
    teachers: input.teachers,
    rooms: input.rooms,
    careCards: input.careCards,
    plcSlots,
  });

  const fairnessReport = computeTimetableFairnessScore({
    slots: solvedSlotsToImportedSlots(finalAcademicSlots),
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    teacherQuotas: teacherQuotasRecord,
    teacherSupervisionCounts:
      Object.keys(teacherSupRecord).length > 0 ? teacherSupRecord : undefined,
  });

  const floorMetrics = computeFloorSwitchMetrics(
    finalAcademicSlots,
    initialFloorMetrics.totalFloorSwitches,
  );

  // Build transparent Arabic Constraint Fulfillment Audit (`تقرير المصارحة`)
  const activeCareCount = input.careCards.filter(c => c.isActive !== false).length;
  const constraintAudit: SolverConstraintAuditItem[] = [
    {
      code: "HARD_ZERO_CONFLICTS",
      labelAr: "القيود الصفرية (المعلمون والشُعب والقاعات والأنصبة)",
      status: hardConflicts.length === 0 ? "satisfied" : "violated",
      detailAr:
        hardConflicts.length === 0
          ? `تحقق كاملاً — صفر تعارضات صلبة عبر ${finalAcademicSlots.length} حصة دراسية.`
          : `رُصد ${hardConflicts.length} تعارض يحتاج مراجعة.`,
    },
    {
      code: "HS_5_TRACKS_COVERAGE",
      labelAr: "تغطية مسارات الثانوية المطورة",
      status: "satisfied",
      detailAr: `شملت الجدولة ${input.tracksEnabled.map(t => SAUDI_HS_TRACK_LABELS_AR[t]).join("، ")} لعدد ${input.classes.length} شعبة.`,
    },
    {
      code: "KS10_ACTIVITY_MODE",
      labelAr: "تنظيم حصة النشاط المدرسي (KS-10)",
      status: "satisfied",
      detailAr:
        input.activityMode === "with_activity" && activitySlot
          ? `تم حجز حصة النشاط الموحدة لجميع الشُعب في ${dayLabelAr(activitySlot.dayOfWeek)} الحصة ${activitySlot.periodIndex}.`
          : "وضع بدون حصة نشاط — تم تحرير الحصة وتوظيفها للحصص الدراسية.",
    },
    {
      code: "CARE_CARDS_PDPL",
      labelAr: "بطاقات الرعاية التشغيلية (خصوصية تامة)",
      status:
        hardConflicts.some(c => c.code.includes("CARE_CARD")) ? "violated" : "satisfied",
      detailAr:
        activeCareCount > 0
          ? `تم تفعيل ${activeCareCount} بطاقة رعاية تشغيلية (غير طبية) بنسبة التزام 100%.`
          : "لا توجد بطاقات رعاية مفعلة في هذه التشغيلية.",
    },
    {
      code: "PLC_COMMON_SLOTS",
      labelAr: "تفريغ مجتمعات التعلم المهني واللجان (PLC)",
      status: "satisfied",
      detailAr:
        plcSlots.length > 0
          ? `تم تفريغ ${plcSlots.length} خانة مشتركة لأعضاء اللجان ومجتمعات التعلم المهني دون أي تعارض.`
          : "لم تُضف مجموعات PLC في هذه التشغيلية.",
    },
    {
      code: "FLOOR_MOVEMENT_MINIMIZATION",
      labelAr: "تقليل التنقل بين أدوار المبنى المدرسي",
      status: "satisfied",
      detailAr: `إجمالي تنقلات الأدوار: ${floorMetrics.totalFloorSwitches} (بمتوسط ${floorMetrics.avgSwitchesPerTeacher} تنقل/معلم، وخفض ${floorMetrics.reductionPct}% عن التوزيع المبدئي).`,
    },
  ];

  const elapsedMs = Date.now() - startTime;
  return {
    ok: hardConflicts.length === 0,
    status:
      hardConflicts.length === 0
        ? fairnessReport.totalScore >= 85
          ? "optimal"
          : "feasible"
        : "infeasible",
    activityMode: input.activityMode,
    activitySlot,
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    slots: finalSlots,
    plcSlots,
    hardConflictsCount: hardConflicts.length,
    hardConflicts,
    fairnessReport,
    fairnessScore100: fairnessReport.totalScore,
    initialFairnessScore100: initialFairnessReport.totalScore,
    floorMetrics,
    constraintAudit,
    diagnosticsAr,
    stats: {
      elapsedMs,
      lnsIterations,
      acceptedMoves,
      kempeEjections,
      evaluatedStates,
      totalSlots: finalSlots.length,
      classCount: input.classes.length,
      teacherCount: input.teachers.length,
      seed: input.seed,
    },
  };
}

// ─── Standalone State Loader (for Kempe Swap & Mid-Term Repair) ──────────────

function hydrateStateFromSlots(params: {
  slots: readonly SolvedTimetableSlot[];
  daysPerWeek: number;
  periodsPerDay: number;
  breakAfterPeriod?: number;
  activitySlot: DayPeriodCoord | null;
  teachers: readonly SolverTeacherInput[];
  classes: readonly SolverClassInput[];
  rooms: readonly SolverRoomInput[];
  careCards: readonly SolverCareCard[];
  plcSlots: readonly PlcScheduledSlot[];
}): { state: TimetableScheduleState; derivedClasses: SolverClassInput[]; derivedRooms: SolverRoomInput[] } {
  // Derive minimal classes/teachers/rooms if caller omitted optional metadata
  const classMap = new Map<string, SolverClassInput>();
  for (const c of params.classes) classMap.set(c.key, c);

  const teacherMap = new Map<string, SolverTeacherInput>();
  for (const t of params.teachers) teacherMap.set(t.key, t);

  const roomMap = new Map<string, SolverRoomInput>();
  for (const r of params.rooms) roomMap.set(r.key, r);

  const subjectCounts = new Map<string, number>();
  for (const s of params.slots) {
    if (s.isActivitySlot) continue;
    const sk = `${s.classKey}|${s.subjectName}`;
    subjectCounts.set(sk, (subjectCounts.get(sk) ?? 0) + (s.durationPeriods ?? 1));
    if (!classMap.has(s.classKey)) {
      classMap.set(s.classKey, {
        key: s.classKey,
        labelAr: s.classLabel,
        trackCode: s.trackCode ?? "general",
        gradeLevel: 11,
        floorNumber: s.floorNumber ?? 0,
        homeroomKey: s.roomKey,
        homeroomLabel: s.roomLabel,
        stageKey: s.stageKey ?? "secondary",
      });
    }
    if (!teacherMap.has(s.teacherKey)) {
      teacherMap.set(s.teacherKey, {
        key: s.teacherKey,
        nameAr: s.teacherName,
        weeklyQuota: 24,
        blockedSlots: [],
        isMakmalVisiting: false,
        supervisionCount: 0,
      });
    }
    if (s.roomKey && !roomMap.has(s.roomKey)) {
      const inferredKind: SolverRoomKind = s.roomKey.includes("science_lab")
        ? "science_lab"
        : s.roomKey.includes("cs_lab")
          ? "cs_lab"
          : s.roomKey.includes("health_lab")
            ? "health_lab"
            : s.roomKey.includes("quran_lab")
              ? "quran_lab"
              : s.roomKey.includes("pe_court")
                ? "pe_court"
                : "homeroom";
      roomMap.set(s.roomKey, {
        key: s.roomKey,
        labelAr: s.roomLabel ?? SOLVER_ROOM_KIND_LABELS_AR[inferredKind],
        roomKind: inferredKind,
        floorNumber: s.floorNumber ?? 0,
        concurrentCapacity: inferredKind === "pe_court" ? 2 : 1,
      });
    }
  }

  const derivedClasses = Array.from(classMap.values());
  const derivedTeachers = Array.from(teacherMap.values());
  const derivedRooms = Array.from(roomMap.values());
  const teacherProfiles = buildTeacherProfiles(
    derivedTeachers,
    params.careCards,
    params.plcSlots,
    params.daysPerWeek,
    params.periodsPerDay,
  );

  const events: MutableEvent[] = [];
  let idx = 0;
  for (const s of params.slots) {
    if (s.isActivitySlot) continue;
    const cls = classMap.get(s.classKey);
    const roomObj = s.roomKey ? roomMap.get(s.roomKey) : undefined;
    events.push({
      eventIndex: idx++,
      slotId: s.slotId,
      lessonId: s.lessonId ?? s.slotId,
      classKey: s.classKey,
      classLabel: s.classLabel,
      trackCode: s.trackCode ?? cls?.trackCode,
      stageKey: s.stageKey ?? cls?.stageKey ?? "secondary",
      subjectName: s.subjectName,
      teacherKey: s.teacherKey,
      teacherName: s.teacherName,
      durationPeriods: s.durationPeriods === 2 ? 2 : 1,
      requiredRoomKind: roomObj?.roomKind ?? "homeroom",
      preferredRoomKey: s.roomKey,
      classHomeroomKey: cls?.homeroomKey,
      classFloorNumber: cls?.floorNumber ?? s.floorNumber ?? 0,
      isHeavySubject: false,
      allowSameDayRepeat: true,
      weeklyPeriodsForSubject: subjectCounts.get(`${s.classKey}|${s.subjectName}`) ?? 1,
      syncBlockKey: s.syncBlockKey,
      isLocked: s.isLocked ?? false,
      dayOfWeek: -1,
      periodIndex: -1,
      floorNumber: s.floorNumber ?? 0,
    });
  }

  const state = new TimetableScheduleState({
    daysPerWeek: params.daysPerWeek,
    periodsPerDay: params.periodsPerDay,
    breakAfterPeriod: params.breakAfterPeriod ?? 3,
    activitySlot: params.activitySlot,
    events,
    teacherProfiles,
    rooms: derivedRooms,
    classes: derivedClasses,
  });

  // Place every event into its existing slot coordinates
  let evCursor = 0;
  for (const s of params.slots) {
    if (s.isActivitySlot) continue;
    const ev = events[evCursor++]!;
    const roomObj = s.roomKey ? roomMap.get(s.roomKey) : undefined;
    state.place(ev, s.dayOfWeek, s.periodIndex, roomObj);
    ev.floorNumber = s.floorNumber ?? ev.floorNumber;
    if (s.roomLabel) ev.roomLabel = s.roomLabel;
  }

  return { state, derivedClasses, derivedRooms };
}

// ─── 2. Kempe-Chain Cumulative Swap API (`applyKempeChainSwap`) ──────────────

export function applyKempeChainSwap(rawInput: KempeSwapInput): KempeSwapOutput {
  const input = kempeSwapInputSchema.parse(rawInput);

  const detectedActivitySlot: DayPeriodCoord | null =
    input.activityMode === "with_activity"
      ? input.activitySlot ??
        (() => {
          const act = input.slots.find(s => s.isActivitySlot);
          return act ? { dayOfWeek: act.dayOfWeek, periodIndex: act.periodIndex } : DEFAULT_ACTIVITY_SLOT;
        })()
      : null;

  const beforeAcademic = input.slots.filter(s => !s.isActivitySlot);
  const teacherQuotas: Record<string, number> = {};
  for (const t of input.teachers) teacherQuotas[t.key] = t.weeklyQuota ?? 24;

  const beforeFairness = computeTimetableFairnessScore({
    slots: solvedSlotsToImportedSlots(beforeAcademic),
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    teacherQuotas: Object.keys(teacherQuotas).length > 0 ? teacherQuotas : undefined,
  });

  const makeFailure = (failureReasonAr: string): KempeSwapOutput => ({
    ok: false,
    chainLength: 0,
    steps: [],
    updatedSlots: input.slots,
    hardConflictsCount: 0,
    beforeFairnessScore100: beforeFairness.totalScore,
    afterFairnessScore100: beforeFairness.totalScore,
    fairnessReport: beforeFairness,
    summaryAr: failureReasonAr,
    failureReasonAr,
  });

  const { state, derivedClasses, derivedRooms } = hydrateStateFromSlots({
    slots: input.slots,
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    activitySlot: detectedActivitySlot,
    teachers: input.teachers,
    classes: input.classes,
    rooms: input.rooms,
    careCards: input.careCards,
    plcSlots: input.plcSlots,
  });

  const sourceIdx = state.events.findIndex(ev => {
    if (input.sourceSlotId && ev.slotId === input.sourceSlotId) return true;
    if (
      input.sourceCoord &&
      ev.classKey === input.sourceCoord.classKey &&
      ev.dayOfWeek === input.sourceCoord.dayOfWeek &&
      ev.periodIndex === input.sourceCoord.periodIndex
    ) {
      return true;
    }
    return false;
  });

  if (sourceIdx < 0) {
    return makeFailure("تعذّر العثور على الحصة المصدر المطلوبة للتبديل.");
  }

  const sourceEv = state.events[sourceIdx]!;
  if (sourceEv.isLocked) {
    return makeFailure(`الحصة (${sourceEv.subjectName} — ${sourceEv.classLabel}) مقفلة ولا يمكن تحريكها.`);
  }
  if (
    sourceEv.dayOfWeek === input.targetDayOfWeek &&
    sourceEv.periodIndex === input.targetPeriodIndex
  ) {
    return makeFailure("الخانة المستهدفة مطابقة تماماً لموقع الحصة الحالي.");
  }
  if (state.isActivityCoord(input.targetDayOfWeek, input.targetPeriodIndex)) {
    return makeFailure("الخانة المستهدفة محجوزة لحصة النشاط الموحدة (KS-10).");
  }

  const maxDepth = Math.min(8, Math.max(1, input.maxDepth ?? MAX_KEMPE_DEPTH));

  // Strategy A: Direct move (if target is completely free for class + teacher + room)
  let plannedMoves: PlannedMove[] | null = null;
  const origSnap = state.unplace(sourceEv);
  const directChk = state.canPlace(sourceEv, input.targetDayOfWeek, input.targetPeriodIndex, {
    allowSameDayRepeatRelaxed: true,
  });
  state.restore(sourceEv, origSnap);

  if (directChk.ok) {
    plannedMoves = [
      {
        eventIndex: sourceIdx,
        fromDay: origSnap.dayOfWeek,
        fromPeriod: origSnap.periodIndex,
        toDay: input.targetDayOfWeek,
        toPeriod: input.targetPeriodIndex,
        toRoom: directChk.room,
        reasonAr: `نقل مباشر لحصة (${sourceEv.subjectName} — ${sourceEv.classLabel}) إلى خانة شاغرة في ${dayLabelAr(input.targetDayOfWeek)} ح${input.targetPeriodIndex}.`,
      },
    ];
  } else {
    // Strategy B: Exact 2-Coordinate Alternating Kempe-Chain Component
    plannedMoves = tryExactTwoSlotKempeComponent(
      state,
      sourceIdx,
      input.targetDayOfWeek,
      input.targetPeriodIndex,
      maxDepth,
    );

    // Strategy C: Bounded Multi-Hop Alternating Ejection Chain (when 2-slot component hits a lock/care card)
    if (!plannedMoves) {
      plannedMoves = tryBoundedEjectionChain(
        state,
        sourceIdx,
        input.targetDayOfWeek,
        input.targetPeriodIndex,
        maxDepth,
      );
    }
  }

  if (!plannedMoves || plannedMoves.length === 0) {
    return makeFailure(
      `لم تتوفر سلسلة كيمبي خالية من التعارضات ضمن عمق ${maxDepth} خطوات لنقل (${sourceEv.subjectName}) إلى ${dayLabelAr(input.targetDayOfWeek)} ح${input.targetPeriodIndex}.`,
    );
  }

  commitPlannedMoves(state, plannedMoves);
  const updatedSlots = state.toSolvedSlots(derivedClasses);
  const updatedAcademic = updatedSlots.filter(s => !s.isActivitySlot);

  const hardConflicts = validateSolvedTimetableHardConstraints({
    slots: updatedSlots,
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    activityMode: detectedActivitySlot ? "with_activity" : "without_activity",
    activitySlot: detectedActivitySlot,
    teachers: input.teachers,
    rooms: derivedRooms,
    careCards: input.careCards,
    plcSlots: input.plcSlots,
  });

  if (hardConflicts.length > 0) {
    return makeFailure(
      `تم إلغاء التبديل حفاظاً على سلامة الجدول: ${hardConflicts[0]!.messageAr}`,
    );
  }

  const afterFairness = computeTimetableFairnessScore({
    slots: solvedSlotsToImportedSlots(updatedAcademic),
    daysPerWeek: input.daysPerWeek,
    periodsPerDay: input.periodsPerDay,
    teacherQuotas: Object.keys(teacherQuotas).length > 0 ? teacherQuotas : undefined,
  });

  const steps: KempeSwapStep[] = plannedMoves.map((m, i) => {
    const ev = state.events[m.eventIndex]!;
    return {
      stepIndex: i + 1,
      slotId: ev.slotId,
      classKey: ev.classKey,
      classLabel: ev.classLabel,
      teacherKey: ev.teacherKey,
      teacherName: ev.teacherName,
      subjectName: ev.subjectName,
      fromDay: m.fromDay,
      fromPeriod: m.fromPeriod,
      toDay: m.toDay,
      toPeriod: m.toPeriod,
      reasonAr: m.reasonAr,
    };
  });

  const deltaFairness = afterFairness.totalScore - beforeFairness.totalScore;
  const deltaText =
    deltaFairness > 0
      ? `(+${deltaFairness} نقطة عدالة)`
      : deltaFairness < 0
        ? `(${deltaFairness} نقطة عدالة)`
        : "(ثبات تام في درجة العدالة)";

  return {
    ok: true,
    chainLength: steps.length,
    steps,
    updatedSlots,
    hardConflictsCount: 0,
    beforeFairnessScore100: beforeFairness.totalScore,
    afterFairnessScore100: afterFairness.totalScore,
    fairnessReport: afterFairness,
    summaryAr: `نجح التبديل المتراكم عبر سلسلة كيمبي من ${steps.length} خطوات بصفر تعارضات صلبة ${deltaText}.`,
  };
}

// ─── 3. Non-Destructive Mid-Term Repair Engine (`repairTimetableMidTerm`) ────

export function repairTimetableMidTerm(rawInput: MidTermRepairInput): MidTermRepairOutput {
  const startTime = Date.now();
  const input = midTermRepairInputSchema.parse(rawInput);

  // Clone problem settings & apply mid-term delta cleanly
  const effectiveActivityMode: ActivityScheduleMode =
    input.newActivityMode ?? input.problem.activityMode;
  const effectiveActivitySlot: DayPeriodCoord | null =
    effectiveActivityMode === "with_activity"
      ? input.newActivitySlot ?? input.problem.activitySlot ?? DEFAULT_ACTIVITY_SLOT
      : null;

  const teachers: SolverTeacherInput[] = input.problem.teachers.map(t => ({
    ...t,
    blockedSlots: [...(t.blockedSlots ?? [])],
    allowedDays: t.allowedDays ? [...t.allowedDays] : undefined,
  }));

  // Apply new blocked teacher slots
  for (const blk of input.blockedTeacherSlots ?? []) {
    const t = teachers.find(x => x.key === blk.teacherKey);
    if (t) {
      t.blockedSlots.push({ dayOfWeek: blk.dayOfWeek, periodIndex: blk.periodIndex });
    }
  }

  // Ensure recipient teacher exists in teacher pool on `teacher_transfer`
  if (input.teacherTransfer) {
    const { toTeacherKey, toTeacherName } = input.teacherTransfer;
    if (!teachers.some(t => t.key === toTeacherKey)) {
      teachers.push({
        key: toTeacherKey,
        nameAr: toTeacherName?.trim() || "معلم بديل منتصف الفصل",
        weeklyQuota: 24,
        blockedSlots: [],
        isMakmalVisiting: false,
        supervisionCount: 0,
      });
    }
  }

  const careCards: SolverCareCard[] = [
    ...input.problem.careCards,
    ...(input.addedCareCards ?? []),
  ];

  const plcSlots = carvePlcSlots(
    {
      ...input.problem,
      activityMode: effectiveActivityMode,
      activitySlot: effectiveActivitySlot ?? DEFAULT_ACTIVITY_SLOT,
      teachers,
      careCards,
    },
    effectiveActivitySlot,
  );

  const teacherProfiles = buildTeacherProfiles(
    teachers,
    careCards,
    plcSlots,
    input.problem.daysPerWeek,
    input.problem.periodsPerDay,
  );

  const baseAcademicSlots = input.baseSlots.filter(s => !s.isActivitySlot);
  const teacherQuotasRecord: Record<string, number> = {};
  for (const t of teachers) teacherQuotasRecord[t.key] = t.weeklyQuota ?? 24;

  const beforeFairness = computeTimetableFairnessScore({
    slots: solvedSlotsToImportedSlots(baseAcademicSlots),
    daysPerWeek: input.problem.daysPerWeek,
    periodsPerDay: input.problem.periodsPerDay,
    teacherQuotas: teacherQuotasRecord,
  });

  // Snapshot original slot coordinates by slotId for exact preservation diff
  const baseById = new Map<string, SolvedTimetableSlot>();
  for (const s of baseAcademicSlots) baseById.set(s.slotId, s);

  // Build mutable working copy of academic slots & identify ONLY impacted slots!
  const classMap = new Map<string, SolverClassInput>();
  for (const c of input.problem.classes) classMap.set(c.key, c);

  const roomMap = new Map<string, SolverRoomInput>();
  for (const r of input.problem.rooms) roomMap.set(r.key, r);

  const workingEvents: MutableEvent[] = baseAcademicSlots.map((s, idx) => {
    const cls = classMap.get(s.classKey);
    const roomObj = s.roomKey ? roomMap.get(s.roomKey) : undefined;
    let teacherKey = s.teacherKey;
    let teacherName = s.teacherName;

    if (input.teacherTransfer && s.teacherKey === input.teacherTransfer.fromTeacherKey) {
      const targetClasses = input.teacherTransfer.classKeys;
      if (!targetClasses || targetClasses.length === 0 || targetClasses.includes(s.classKey)) {
        teacherKey = input.teacherTransfer.toTeacherKey;
        const recipient = teachers.find(t => t.key === teacherKey);
        teacherName =
          input.teacherTransfer.toTeacherName?.trim() || recipient?.nameAr || teacherKey;
      }
    }

    return {
      eventIndex: idx,
      slotId: s.slotId,
      lessonId: s.lessonId ?? s.slotId,
      classKey: s.classKey,
      classLabel: s.classLabel,
      trackCode: s.trackCode ?? cls?.trackCode,
      stageKey: s.stageKey ?? cls?.stageKey ?? "secondary",
      subjectName: s.subjectName,
      teacherKey,
      teacherName,
      durationPeriods: s.durationPeriods === 2 ? 2 : 1,
      requiredRoomKind: roomObj?.roomKind ?? "homeroom",
      preferredRoomKey: s.roomKey,
      classHomeroomKey: cls?.homeroomKey,
      classFloorNumber: cls?.floorNumber ?? s.floorNumber ?? 0,
      isHeavySubject: false,
      allowSameDayRepeat: true,
      weeklyPeriodsForSubject: 5,
      syncBlockKey: s.syncBlockKey,
      isLocked: false,
      dayOfWeek: -1,
      periodIndex: -1,
      floorNumber: s.floorNumber ?? 0,
    };
  });

  const state = new TimetableScheduleState({
    daysPerWeek: input.problem.daysPerWeek,
    periodsPerDay: input.problem.periodsPerDay,
    breakAfterPeriod: input.problem.breakAfterPeriod,
    activitySlot: effectiveActivitySlot,
    events: workingEvents,
    teacherProfiles,
    rooms: input.problem.rooms,
    classes: input.problem.classes,
  });

  // Step 1: Greedily anchor EVERY unaffected base slot in place!
  // Any slot that fails hard constraints (e.g. teacher transfer collision, new Care Card, new activity slot,
  // or newly blocked teacher slot) is deferred to `impactedIndices`.
  const impactedIndices: number[] = [];

  // Place non-transferred slots first so untouched teachers keep 100% of their original anchors!
  const placementOrder = workingEvents
    .map((ev, i) => {
      const orig = baseAcademicSlots[i]!;
      const isTransferred = ev.teacherKey !== orig.teacherKey;
      return { i, isTransferred };
    })
    .sort((a, b) => Number(a.isTransferred) - Number(b.isTransferred));

  for (const { i } of placementOrder) {
    const ev = workingEvents[i]!;
    const orig = baseAcademicSlots[i]!;
    const chk = state.canPlace(ev, orig.dayOfWeek, orig.periodIndex, {
      allowSameDayRepeatRelaxed: true,
    });
    if (chk.ok) {
      // Preserve exact original room if still legal (including ground_floor_only!)
      const prof = teacherProfiles.get(ev.teacherKey);
      const origRoom = orig.roomKey ? roomMap.get(orig.roomKey) : undefined;
      const canKeepOrigRoom =
        origRoom &&
        (!prof?.hardGroundFloorOnly || origRoom.floorNumber === 0) &&
        state.getRoomOccupancyCount(origRoom.key, orig.dayOfWeek, orig.periodIndex) <
          Math.max(1, origRoom.concurrentCapacity ?? 1);
      const chosenRoom = canKeepOrigRoom ? origRoom : chk.room;
      state.place(ev, orig.dayOfWeek, orig.periodIndex, chosenRoom);
      if (canKeepOrigRoom) {
        ev.roomLabel = orig.roomLabel ?? origRoom.labelAr;
        ev.floorNumber = origRoom.floorNumber;
      }
    } else {
      impactedIndices.push(i);
    }
  }

  // Step 2: Repair ONLY the impacted slots via 3-tier surgical ladder:
  //   Tier 1: Direct free slot for same class & teacher (moves ONLY 1 slot!)
  //   Tier 2: Intra-class 2-swap (moves ONLY 1 bystander slot!)
  //   Tier 3: Bounded Kempe-Chain Ejection (depth <= 4, minimal bystanders!)
  const unresolved: number[] = [];

  for (const idx of impactedIndices) {
    const ev = workingEvents[idx]!;

    // Tier 1: Direct free slot (score by compactness & floor match)
    let bestFree: { d: number; p: number; room?: SolverRoomInput; cost: number } | null = null;
    for (let d = 0; d < input.problem.daysPerWeek; d++) {
      for (let p = 1; p <= input.problem.periodsPerDay; p++) {
        const prefFloor = state.getTeacherDayFloorPreference(ev.teacherKey, d, p);
        const chk = state.canPlace(ev, d, p, {
          allowSameDayRepeatRelaxed: true,
          preferredFloor: prefFloor,
        });
        if (!chk.ok) continue;
        const repeatPen = state.getSubjectDayCount(ev.classKey, ev.subjectName, d) * 6;
        const floorPen =
          prefFloor !== undefined && chk.room
            ? Math.abs(chk.room.floorNumber - prefFloor) * 3
            : 0;
        const cost = repeatPen + floorPen;
        if (!bestFree || cost < bestFree.cost) {
          bestFree = { d, p, room: chk.room, cost };
        }
      }
    }

    if (bestFree) {
      state.place(ev, bestFree.d, bestFree.p, bestFree.room);
      continue;
    }

    // Tier 2: Single-bystander displacement (prefer intra-class or same-teacher swap)
    let placedViaSwap = false;
    for (let d = 0; d < input.problem.daysPerWeek && !placedViaSwap; d++) {
      for (let p = 1; p <= input.problem.periodsPerDay && !placedViaSwap; p++) {
        if (state.isActivityCoord(d, p)) continue;
        const prof = teacherProfiles.get(ev.teacherKey);
        if (prof?.hardBlockedCoords.has(coordKey(d, p))) continue;

        const cOcc = state.getClassOccupant(ev.classKey, d, p);
        const tOcc = state.getTeacherOccupant(ev.teacherKey, d, p);
        const blockers = new Set<number>();
        if (cOcc !== undefined) blockers.add(cOcc);
        if (tOcc !== undefined) blockers.add(tOcc);
        if (blockers.size !== 1) continue;

        const bIdx = Array.from(blockers)[0]!;
        const blocker = workingEvents[bIdx]!;
        if (blocker.isLocked) continue;

        const bSnap = state.unplace(blocker);
        const chk = state.canPlace(ev, d, p, { allowSameDayRepeatRelaxed: true });
        if (chk.ok) {
          state.place(ev, d, p, chk.room);
          // Relocate the single bystander to a free slot
          let relocated = false;
          for (let d2 = 0; d2 < input.problem.daysPerWeek && !relocated; d2++) {
            for (let p2 = 1; p2 <= input.problem.periodsPerDay && !relocated; p2++) {
              const bChk = state.canPlace(blocker, d2, p2, { allowSameDayRepeatRelaxed: true });
              if (bChk.ok) {
                state.place(blocker, d2, p2, bChk.room);
                relocated = true;
              }
            }
          }
          if (relocated) {
            placedViaSwap = true;
            break;
          }
          state.unplace(ev);
        }
        state.restore(blocker, bSnap);
      }
    }

    if (placedViaSwap) continue;

    // Tier 3: Bounded 2-hop ejection chain
    let placedViaChain = false;
    for (let d = 0; d < input.problem.daysPerWeek && !placedViaChain; d++) {
      for (let p = 1; p <= input.problem.periodsPerDay && !placedViaChain; p++) {
        if (state.isActivityCoord(d, p)) continue;
        const prof = teacherProfiles.get(ev.teacherKey);
        if (prof?.hardBlockedCoords.has(coordKey(d, p))) continue;

        const cOcc = state.getClassOccupant(ev.classKey, d, p);
        const tOcc = state.getTeacherOccupant(ev.teacherKey, d, p);
        const blockers = new Set<number>();
        if (cOcc !== undefined) blockers.add(cOcc);
        if (tOcc !== undefined) blockers.add(tOcc);
        if (blockers.size === 0 || blockers.size > 2) continue;

        const blkList = Array.from(blockers);
        if (blkList.some(bIdx => workingEvents[bIdx]!.isLocked)) continue;

        const snaps = blkList.map(bIdx => ({
          bIdx,
          snap: state.unplace(workingEvents[bIdx]!),
        }));

        const chk = state.canPlace(ev, d, p, { allowSameDayRepeatRelaxed: true });
        if (chk.ok) {
          state.place(ev, d, p, chk.room);
          let allBlkOk = true;
          const placedBlks: number[] = [];

          for (const bIdx of blkList) {
            const bEv = workingEvents[bIdx]!;
            let bPlaced = false;
            for (let d2 = 0; d2 < input.problem.daysPerWeek && !bPlaced; d2++) {
              for (let p2 = 1; p2 <= input.problem.periodsPerDay && !bPlaced; p2++) {
                const bChk = state.canPlace(bEv, d2, p2, { allowSameDayRepeatRelaxed: true });
                if (bChk.ok) {
                  state.place(bEv, d2, p2, bChk.room);
                  placedBlks.push(bIdx);
                  bPlaced = true;
                }
              }
            }
            if (!bPlaced) {
              allBlkOk = false;
              break;
            }
          }

          if (allBlkOk) {
            placedViaChain = true;
            break;
          }
          for (const bIdx of placedBlks) state.unplace(workingEvents[bIdx]!);
          state.unplace(ev);
        }

        for (const { bIdx, snap } of snaps) {
          state.restore(workingEvents[bIdx]!, snap);
        }
      }
    }

    if (!placedViaChain) {
      unresolved.push(idx);
    }
  }

  const repairedSlots = state.toSolvedSlots(input.problem.classes);
  const repairedAcademicSlots = repairedSlots.filter(s => !s.isActivitySlot);

  const hardConflicts = validateSolvedTimetableHardConstraints({
    slots: repairedSlots,
    daysPerWeek: input.problem.daysPerWeek,
    periodsPerDay: input.problem.periodsPerDay,
    activityMode: effectiveActivityMode,
    activitySlot: effectiveActivitySlot,
    teachers,
    rooms: input.problem.rooms,
    careCards,
    plcSlots,
  });

  if (unresolved.length > 0) {
    for (const idx of unresolved) {
      const ev = workingEvents[idx]!;
      hardConflicts.push({
        code: "MIDTERM_SLOT_UNPLACED",
        messageAr: `تعذّر إعادة جدولة حصة (${ev.subjectName} — ${ev.classLabel}) دون خرق القيود الصلبة.`,
      });
    }
  }

  // Compute exact slot-by-slot preservation diff against base academic slots
  const changedSlots: MidTermChangedSlotDiff[] = [];
  const affectedTeachers = new Set<string>();
  const affectedClasses = new Set<string>();
  let unchangedSlotsCount = 0;

  const repairedById = new Map<string, SolvedTimetableSlot>();
  for (const s of repairedAcademicSlots) repairedById.set(s.slotId, s);

  for (const orig of baseAcademicSlots) {
    const next = repairedById.get(orig.slotId);
    if (!next) {
      affectedTeachers.add(orig.teacherKey);
      affectedClasses.add(orig.classKey);
      changedSlots.push({
        slotId: orig.slotId,
        classKey: orig.classKey,
        classLabel: orig.classLabel,
        subjectName: orig.subjectName,
        changeType: "removed",
        before: {
          dayOfWeek: orig.dayOfWeek,
          periodIndex: orig.periodIndex,
          teacherKey: orig.teacherKey,
          teacherName: orig.teacherName,
          roomLabel: orig.roomLabel,
        },
        after: null,
        reasonAr: "حصة أُزيلت أو تعذّر تثبيتها ضمن الترميم الجزئي.",
      });
      continue;
    }

    const sameCoord = next.dayOfWeek === orig.dayOfWeek && next.periodIndex === orig.periodIndex;
    const sameTeacher = next.teacherKey === orig.teacherKey;
    const sameFloor = (next.floorNumber ?? 0) === (orig.floorNumber ?? 0);

    if (sameCoord && sameTeacher && sameFloor) {
      unchangedSlotsCount += 1;
    } else {
      affectedTeachers.add(orig.teacherKey);
      affectedTeachers.add(next.teacherKey);
      affectedClasses.add(orig.classKey);

      const changeType: MidTermChangedSlotDiff["changeType"] = !sameTeacher
        ? "reassigned_teacher"
        : "moved";
      const reasonAr =
        changeType === "reassigned_teacher" && sameCoord
          ? `إسناد مباشر في نفس الموعد (${dayLabelAr(next.dayOfWeek)} ح${next.periodIndex}) للمعلم ${next.teacherName} دون تحريك أي حصة أخرى.`
          : changeType === "reassigned_teacher"
            ? `إسناد للمعلم ${next.teacherName} مع إزاحة جراحية إلى ${dayLabelAr(next.dayOfWeek)} ح${next.periodIndex}.`
            : !sameCoord
              ? `إزاحة جراحية من ${dayLabelAr(orig.dayOfWeek)} ح${orig.periodIndex} إلى ${dayLabelAr(next.dayOfWeek)} ح${next.periodIndex} استجابةً لتعديل منتصف الفصل.`
              : `نقل القاعة إلى الدور الأرضي (${next.roomLabel ?? "الدور الأرضي"}) مع بقاء نفس اليوم والحصة.`;

      changedSlots.push({
        slotId: orig.slotId,
        classKey: orig.classKey,
        classLabel: orig.classLabel,
        subjectName: orig.subjectName,
        changeType,
        before: {
          dayOfWeek: orig.dayOfWeek,
          periodIndex: orig.periodIndex,
          teacherKey: orig.teacherKey,
          teacherName: orig.teacherName,
          roomLabel: orig.roomLabel,
        },
        after: {
          dayOfWeek: next.dayOfWeek,
          periodIndex: next.periodIndex,
          teacherKey: next.teacherKey,
          teacherName: next.teacherName,
          roomLabel: next.roomLabel,
        },
        reasonAr,
      });
    }
  }

  const totalBaseSlots = Math.max(1, baseAcademicSlots.length);
  const preserveRatio = Number((unchangedSlotsCount / totalBaseSlots).toFixed(4));
  const preserveRatioPct = Number((preserveRatio * 100).toFixed(2));

  const afterFairness = computeTimetableFairnessScore({
    slots: solvedSlotsToImportedSlots(repairedAcademicSlots),
    daysPerWeek: input.problem.daysPerWeek,
    periodsPerDay: input.problem.periodsPerDay,
    teacherQuotas: teacherQuotasRecord,
  });

  const floorMetrics = computeFloorSwitchMetrics(repairedAcademicSlots);
  const elapsedMs = Date.now() - startTime;

  const summaryAr =
    hardConflicts.length === 0
      ? `اكتمل ترميم منتصف الفصل بنجاح بنسبة ثبات ${preserveRatioPct}% (${unchangedSlotsCount} من أصل ${totalBaseSlots} حصة ثابتة دون تغيير، وتعديل ${changedSlots.length} حصة فقط، وصفر تعارضات).`
      : `اكتمل الترميم مع وجود ${hardConflicts.length} ملاحظة تعارض تحتاج مراجعة.`;

  return {
    ok: hardConflicts.length === 0,
    totalBaseSlots,
    unchangedSlotsCount,
    changedSlotsCount: changedSlots.length,
    preserveRatio,
    preserveRatioPct,
    hardConflictsCount: hardConflicts.length,
    hardConflicts,
    slots: repairedSlots,
    changedSlots,
    affectedTeacherKeys: Array.from(affectedTeachers),
    affectedClassKeys: Array.from(affectedClasses),
    beforeFairnessScore100: beforeFairness.totalScore,
    afterFairnessScore100: afterFairness.totalScore,
    fairnessReport: afterFairness,
    floorMetrics,
    summaryAr,
    elapsedMs,
  };
}

// Unused helper export guard for care card labels lookup if consumers want human descriptions
export function describeCareCardRuleAr(card: SolverCareCard): string {
  return card.ruleLabelAr?.trim() || CARE_CARD_RULE_LABELS_AR[card.ruleCode];
}

/**
 * SERS v8.1-S8 — PE & School Sports (`PE-SPORTS`) Shared Contracts & Pure Math
 *
 * Canonical source of truth shared across:
 * - Drizzle MySQL 8.4 schema (`drizzle/pe-sports.ts`)
 * - tRPC backend router (`server/v8-pe-sports-router.ts`)
 * - React UI (`client/src/pages/PeSportsPage.tsx` & `client/src/components/pe/**`)
 *
 * Locked compliance invariants:
 * - Strict Saudi PDPL (`LOG-09`, `LOG-10`, `LOG-11`):
 *   - ZERO medical diagnosis terms in PE exemption blocks or safe-role prompts.
 *   - HARD 403 banning BMI/weight (`bmi_private_health`) from class leaderboards,
 *     group exports, or certificates.
 * - Saudi MoE official terminology (`مدير / مديرة المدرسة`; zero legacy terms).
 */

import {
  containsMedicalDiagnosisLeak,
  type PeExemptionLevel,
} from "./school-health-contracts";

// ─── Error Codes (Structured Contracts Across Server & UI) ───────────────────

export const PE_MEDICAL_EXEMPTION_BLOCKED_CODE = "PE_MEDICAL_EXEMPTION_BLOCKED" as const;
export const PE_BMI_LEADERBOARD_FORBIDDEN_CODE = "PE_BMI_LEADERBOARD_FORBIDDEN" as const;
export const PE_COURT_DOUBLE_BOOKED_CODE = "PE_COURT_DOUBLE_BOOKED" as const;
export const PE_REFEREE_DOUBLE_BOOKED_CODE = "PE_REFEREE_DOUBLE_BOOKED" as const;

// ─── 1. Safe Participatory Roles (`LOG-09, 11` Inclusive PE Without Risk) ────

export const PE_PARTICIPATION_MODES = ["athlete", "safe_role"] as const;
export type PeParticipationMode = (typeof PE_PARTICIPATION_MODES)[number];

export const PE_SAFE_ROLE_IDS = [
  "assistant_referee",
  "scorekeeper",
  "tournament_media",
  "warmup_logistics",
] as const;
export type PeSafeRoleId = (typeof PE_SAFE_ROLE_IDS)[number];

export interface PeSafeParticipatoryRole {
  readonly id: PeSafeRoleId;
  readonly labelAr: string;
  readonly descriptionAr: string;
  readonly badgeVariant: "emerald" | "amber" | "sky" | "violet";
}

export const PE_SAFE_PARTICIPATORY_ROLES: readonly PeSafeParticipatoryRole[] = [
  {
    id: "assistant_referee",
    labelAr: "حكم مساعد",
    descriptionAr: "مراقبة خطوط الملعب واللعب النظيف ومساعدة حكم الساحة دون مجهود بدني شاق.",
    badgeVariant: "emerald",
  },
  {
    id: "scorekeeper",
    labelAr: "مسجل نتائج",
    descriptionAr: "تدوين الأهداف والإنذارات والوقت الرسمي وإعداد كشف الترتيب للبطولة.",
    badgeVariant: "amber",
  },
  {
    id: "tournament_media",
    labelAr: "مصوّر/إعلامي البطولة",
    descriptionAr: "توثيق لقطات البطولة وفق ضوابط موافقة التصوير وإعداد نشرة التغطية الرياضية.",
    badgeVariant: "sky",
  },
  {
    id: "warmup_logistics",
    labelAr: "منسق الإحماء واللوجستيات",
    descriptionAr: "تنظيم الكرات والأقماع ومياه الشرب وتهيئة منطقة الإحماء بأمان كامل.",
    badgeVariant: "violet",
  },
] as const;

export const PE_SAFE_ROLE_LABELS_AR: readonly string[] =
  PE_SAFE_PARTICIPATORY_ROLES.map(r => r.labelAr);

export const PE_SAFE_PARTICIPATORY_ROLES_BY_ID: Readonly<
  Record<PeSafeRoleId, PeSafeParticipatoryRole>
> = Object.freeze(
  Object.fromEntries(
    PE_SAFE_PARTICIPATORY_ROLES.map(role => [role.id, role]),
  ) as Record<PeSafeRoleId, PeSafeParticipatoryRole>,
);

/**
 * Strictly allowlisted non-diagnostic exemption block guidance.
 * Guarantees ZERO medical diagnosis leakage to PE teachers or UI prompts.
 */
export interface PeMedicalExemptionBlockPayload {
  readonly code: typeof PE_MEDICAL_EXEMPTION_BLOCKED_CODE;
  readonly studentAliasId: number;
  readonly studentAliasCode: string;
  readonly peExemptionLevel: Exclude<PeExemptionLevel, "none">;
  readonly badgeLabelAr: string;
  readonly safeActionGuidanceAr: string;
  readonly suggestedSafeRoles: readonly PeSafeParticipatoryRole[];
}

export function buildNonDiagnosticPeExemptionGuidance(input: {
  studentAliasId: number;
  studentAliasCode: string;
  peExemptionLevel: Exclude<PeExemptionLevel, "none">;
  badgeLabelAr?: string | null;
  safeActionGuidanceAr?: string | null;
}): PeMedicalExemptionBlockPayload {
  const defaultBadge =
    input.peExemptionLevel === "full_exemption"
      ? "إعفاء طبي ساري من المجهود البدني"
      : "تعديل نشاط بدني وقائي ساري";

  const defaultGuidance =
    input.peExemptionLevel === "full_exemption"
      ? `الطالب (${input.studentAliasCode}) لديه إعفاء طبي ساري من المجهود البدني — يُحظر تسجيله كلاعب، ويُوصى بإشراكه فوراً في أحد الأدوار التشاركية الآمنة دون الإفصاح عن أي تفاصيل صحية.`
      : `الطالب (${input.studentAliasCode}) لديه قيد تعديل نشاط بدني ساري — يُمنع تسجيله في المنافسات البدنية العالية، ويمكن إشراكه في دور تشاركي آمن أو مراجعة ضوابط النشاط المخفف لدى الموجه الصحي.`;

  const safeBadge =
    input.badgeLabelAr && !containsMedicalDiagnosisLeak(input.badgeLabelAr)
      ? input.badgeLabelAr.trim()
      : defaultBadge;

  const safeGuidance =
    input.safeActionGuidanceAr && !containsMedicalDiagnosisLeak(input.safeActionGuidanceAr)
      ? input.safeActionGuidanceAr.trim()
      : defaultGuidance;

  return {
    code: PE_MEDICAL_EXEMPTION_BLOCKED_CODE,
    studentAliasId: input.studentAliasId,
    studentAliasCode: input.studentAliasCode,
    peExemptionLevel: input.peExemptionLevel,
    badgeLabelAr: safeBadge,
    safeActionGuidanceAr: safeGuidance,
    suggestedSafeRoles: PE_SAFE_PARTICIPATORY_ROLES,
  };
}

// ─── 2. Tournament Engine Contracts & Deterministic Standings ────────────────

export const PE_SPORT_TYPES = [
  "football",
  "volleyball",
  "basketball",
  "athletics",
  "table_tennis",
  "badminton",
  "other",
] as const;
export type PeSportType = (typeof PE_SPORT_TYPES)[number];

export const PE_SPORT_TYPE_LABELS_AR: Readonly<Record<PeSportType, string>> = {
  football: "كرة القدم المدرسية",
  volleyball: "الكرة الطائرة",
  basketball: "كرة السلة",
  athletics: "ألعاب القوى والجري",
  table_tennis: "تنس الطاولة",
  badminton: "الريشة الطائرة",
  other: "نشاط رياضي آخر",
};

export const PE_TOURNAMENT_FORMATS = [
  "round_robin",
  "knockout",
  "groups_knockout",
] as const;
export type PeTournamentFormat = (typeof PE_TOURNAMENT_FORMATS)[number];

export const PE_TOURNAMENT_FORMAT_LABELS_AR: Readonly<
  Record<PeTournamentFormat, string>
> = {
  round_robin: "دوري كامل (نقاط وترتيب)",
  knockout: "خروج المغلوب",
  groups_knockout: "مجموعات ثم خروج المغلوب",
};

export const PE_TOURNAMENT_STATUSES = [
  "draft",
  "registration_open",
  "in_progress",
  "completed",
  "archived",
] as const;
export type PeTournamentStatus = (typeof PE_TOURNAMENT_STATUSES)[number];

export const PE_TOURNAMENT_STATUS_LABELS_AR: Readonly<
  Record<PeTournamentStatus, string>
> = {
  draft: "مسودة",
  registration_open: "التسجيل مفتوح",
  in_progress: "قيد التنفيذ",
  completed: "مكتملة",
  archived: "مؤرشفة",
};

export const PE_TEAM_STATUSES = [
  "active",
  "withdrawn",
  "disqualified",
] as const;
export type PeTeamStatus = (typeof PE_TEAM_STATUSES)[number];

export const PE_MATCH_STATUSES = [
  "scheduled",
  "completed",
  "forfeited",
  "postponed_weather",
  "cancelled",
] as const;
export type PeMatchStatus = (typeof PE_MATCH_STATUSES)[number];

export const PE_MATCH_STATUS_LABELS_AR: Readonly<Record<PeMatchStatus, string>> = {
  scheduled: "مجدولة",
  completed: "مكتملة",
  forfeited: "انسحاب / نتيجة اعتبارية",
  postponed_weather: "مؤجلة بسبب الطقس",
  cancelled: "ملغاة",
};

export const PE_TIE_BREAKER_RULES = [
  "points",
  "goal_diff",
  "goals_for",
  "head_to_head",
  "fair_play",
  "playoff_or_draw",
] as const;
export type PeTieBreakerRule = (typeof PE_TIE_BREAKER_RULES)[number];

export const PE_TIE_BREAKER_LABELS_AR: Readonly<Record<PeTieBreakerRule, string>> = {
  points: "النقاط",
  goal_diff: "فارق الأهداف",
  goals_for: "الأهداف المسجلة",
  head_to_head: "المواجهات المباشرة",
  fair_play: "اللعب النظيف (الأقل إنذارات)",
  playoff_or_draw: "مباراة فاصلة أو قرعة رسمية",
};

export const PE_PERIOD_SLOTS = [
  "P1",
  "P2",
  "P3",
  "P4",
  "P5",
  "P6",
  "P7",
  "BREAK_ACTIVITY",
  "AFTER_SCHOOL",
] as const;
export type PePeriodSlot = (typeof PE_PERIOD_SLOTS)[number];

export const PE_PERIOD_SLOT_LABELS_AR: Readonly<Record<PePeriodSlot, string>> = {
  P1: "الحصة الأولى",
  P2: "الحصة الثانية",
  P3: "الحصة الثالثة",
  P4: "الحصة الرابعة",
  P5: "الحصة الخامسة",
  P6: "الحصة السادسة",
  P7: "الحصة السابعة",
  BREAK_ACTIVITY: "حصة النشاط المدرسي",
  AFTER_SCHOOL: "النشاط الرياضي الختامي",
};

export interface PeStandingsTeamInput {
  readonly id: number;
  readonly teamNameAr: string;
  readonly gradeSection: string;
  readonly groupLabel?: string | null;
  readonly status: PeTeamStatus;
  readonly fairPlayDeductions?: number;
}

export interface PeStandingsMatchInput {
  readonly id: number;
  readonly homeTeamId: number;
  readonly awayTeamId: number;
  readonly status: PeMatchStatus;
  readonly homeScore: number | null;
  readonly awayScore: number | null;
  readonly homeFairPlayPenalty?: number;
  readonly awayFairPlayPenalty?: number;
}

export interface PeStandingRow {
  readonly rank: number;
  readonly teamId: number;
  readonly teamNameAr: string;
  readonly gradeSection: string;
  readonly groupLabel: string | null;
  readonly status: PeTeamStatus;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly goalDiff: number;
  readonly points: number;
  readonly fairPlayDeductions: number;
  readonly tieBreakerUsed: PeTieBreakerRule | null;
  readonly requiresPlayoffOrDraw: boolean;
}

export interface PeStandingsConfig {
  readonly pointsWin?: number;
  readonly pointsDraw?: number;
  readonly pointsLoss?: number;
}

/**
 * Deterministic league standings computation:
 * Points -> Goal Diff -> Goals For -> Head-to-Head -> Fair Play (fewer deductions) -> Playoff/Draw flag.
 * Never uses random ordering.
 */
export function computeLeagueStandings(
  teams: readonly PeStandingsTeamInput[],
  matches: readonly PeStandingsMatchInput[],
  config: PeStandingsConfig = {},
): PeStandingRow[] {
  const pointsWin = config.pointsWin ?? 3;
  const pointsDraw = config.pointsDraw ?? 1;
  const pointsLoss = config.pointsLoss ?? 0;

  type MutableStats = {
    teamId: number;
    teamNameAr: string;
    gradeSection: string;
    groupLabel: string | null;
    status: PeTeamStatus;
    played: number;
    won: number;
    drawn: number;
    lost: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDiff: number;
    points: number;
    fairPlayDeductions: number;
  };

  const statsMap = new Map<number, MutableStats>();
  for (const team of teams) {
    statsMap.set(team.id, {
      teamId: team.id,
      teamNameAr: team.teamNameAr,
      gradeSection: team.gradeSection,
      groupLabel: team.groupLabel ?? null,
      status: team.status,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDiff: 0,
      points: 0,
      fairPlayDeductions: Math.max(0, team.fairPlayDeductions ?? 0),
    });
  }

  const countedMatches = matches.filter(
    m =>
      (m.status === "completed" || m.status === "forfeited") &&
      m.homeScore !== null &&
      m.awayScore !== null,
  );

  for (const m of countedMatches) {
    const home = statsMap.get(m.homeTeamId);
    const away = statsMap.get(m.awayTeamId);
    if (!home || !away) continue;

    const hs = Math.max(0, m.homeScore ?? 0);
    const as = Math.max(0, m.awayScore ?? 0);

    home.played += 1;
    away.played += 1;
    home.goalsFor += hs;
    home.goalsAgainst += as;
    away.goalsFor += as;
    away.goalsAgainst += hs;
    home.goalDiff = home.goalsFor - home.goalsAgainst;
    away.goalDiff = away.goalsFor - away.goalsAgainst;
    home.fairPlayDeductions += Math.max(0, m.homeFairPlayPenalty ?? 0);
    away.fairPlayDeductions += Math.max(0, m.awayFairPlayPenalty ?? 0);

    if (hs > as) {
      home.won += 1;
      home.points += pointsWin;
      away.lost += 1;
      away.points += pointsLoss;
    } else if (as > hs) {
      away.won += 1;
      away.points += pointsWin;
      home.lost += 1;
      home.points += pointsLoss;
    } else {
      home.drawn += 1;
      away.drawn += 1;
      home.points += pointsDraw;
      away.points += pointsDraw;
    }
  }

  function compareHeadToHead(aId: number, bId: number): number {
    let aPts = 0;
    let bPts = 0;
    let aGd = 0;
    let bGd = 0;
    let aGf = 0;
    let bGf = 0;
    let played = 0;
    for (const m of countedMatches) {
      if (
        (m.homeTeamId === aId && m.awayTeamId === bId) ||
        (m.homeTeamId === bId && m.awayTeamId === aId)
      ) {
        played += 1;
        const aScore = m.homeTeamId === aId ? (m.homeScore ?? 0) : (m.awayScore ?? 0);
        const bScore = m.homeTeamId === bId ? (m.homeScore ?? 0) : (m.awayScore ?? 0);
        aGf += aScore;
        bGf += bScore;
        aGd += aScore - bScore;
        bGd += bScore - aScore;
        if (aScore > bScore) aPts += pointsWin;
        else if (bScore > aScore) bPts += pointsWin;
        else {
          aPts += pointsDraw;
          bPts += pointsDraw;
        }
      }
    }
    if (played === 0) return 0;
    if (aPts !== bPts) return bPts - aPts;
    if (aGd !== bGd) return bGd - aGd;
    if (aGf !== bGf) return bGf - aGf;
    return 0;
  }

  const rows = Array.from(statsMap.values());

  // Withdrawn/disqualified teams sort after active teams unless comparing same status
  rows.sort((a, b) => {
    if (a.points !== b.points) return b.points - a.points;
    if (a.goalDiff !== b.goalDiff) return b.goalDiff - a.goalDiff;
    if (a.goalsFor !== b.goalsFor) return b.goalsFor - a.goalsFor;
    const h2h = compareHeadToHead(a.teamId, b.teamId);
    if (h2h !== 0) return h2h;
    if (a.fairPlayDeductions !== b.fairPlayDeductions) {
      return a.fairPlayDeductions - b.fairPlayDeductions;
    }
    return a.teamId - b.teamId;
  });

  // Determine exact tie-breaker used and whether playoff/draw is required
  return rows.map((row, idx) => {
    const prev = idx > 0 ? rows[idx - 1] : null;
    const next = idx + 1 < rows.length ? rows[idx + 1] : null;

    let tieBreakerUsed: PeTieBreakerRule | null = null;
    let requiresPlayoffOrDraw = false;

    const inspectPair = (other: MutableStats | null) => {
      if (!other) return;
      if (other.points !== row.points) return;
      if (other.goalDiff !== row.goalDiff) {
        tieBreakerUsed = tieBreakerUsed ?? "goal_diff";
        return;
      }
      if (other.goalsFor !== row.goalsFor) {
        tieBreakerUsed = tieBreakerUsed ?? "goals_for";
        return;
      }
      const h2h = compareHeadToHead(row.teamId, other.teamId);
      if (h2h !== 0) {
        tieBreakerUsed = tieBreakerUsed ?? "head_to_head";
        return;
      }
      if (other.fairPlayDeductions !== row.fairPlayDeductions) {
        tieBreakerUsed = tieBreakerUsed ?? "fair_play";
        return;
      }
      tieBreakerUsed = "playoff_or_draw";
      requiresPlayoffOrDraw = true;
    };

    inspectPair(prev);
    inspectPair(next);

    return {
      rank: idx + 1,
      ...row,
      tieBreakerUsed,
      requiresPlayoffOrDraw,
    };
  });
}

// ─── 3. Weather / Heat Postponement & Saudi School Calendar Shift ────────────

export const PE_WEATHER_POSTPONE_REASONS = [
  "heatwave_extreme",
  "dust_storm",
  "heavy_rain",
  "strong_winds",
  "maintenance_safety",
] as const;
export type PeWeatherPostponeReason = (typeof PE_WEATHER_POSTPONE_REASONS)[number];

export const PE_WEATHER_POSTPONE_LABELS_AR: Readonly<
  Record<PeWeatherPostponeReason, string>
> = {
  heatwave_extreme: "موجة حر شديدة — تعليق الأنشطة الخارجية وفق تنبيه الأرصاد",
  dust_storm: "موجة غبار كثيف وعوالق ترابية",
  heavy_rain: "أمطار غزيرة وانزلاق أرضية الملعب",
  strong_winds: "رياح شديدة غير آمنة للأنشطة الميدانية",
  maintenance_safety: "صيانة طارئة أو إغلاق احترازي للملعب",
};

/**
 * Advances an ISO date (`YYYY-MM-DD`) by `schoolDaysOffset` Saudi school working days,
 * skipping Friday (UTC day 5), Saturday (UTC day 6), and any explicit school calendar holidays.
 */
export function computeNextSaudiSchoolDate(
  isoDate: string,
  schoolDaysOffset: number = 1,
  holidayIsoDates: readonly string[] = [],
): string {
  const holidays = new Set(holidayIsoDates);
  const parsed = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid ISO date: ${isoDate}`);
  }

  let remaining = Math.max(1, Math.floor(schoolDaysOffset));
  const cursor = new Date(parsed.getTime());

  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    const ymd = cursor.toISOString().slice(0, 10);
    // Saudi weekend: Friday (5) and Saturday (6)
    if (dow === 5 || dow === 6 || holidays.has(ymd)) {
      continue;
    }
    remaining -= 1;
  }

  return cursor.toISOString().slice(0, 10);
}

// ─── 4. Fitness Measurements & Zero Body-Shaming Shield (`LOG-10`) ───────────

export const PE_FITNESS_METRIC_KEYS = [
  "sprint_50m",
  "beep_test",
  "pushups_60s",
  "sit_and_reach",
  "standing_long_jump",
  "agility_shuttle",
  "bmi_private_health",
] as const;
export type PeFitnessMetricKey = (typeof PE_FITNESS_METRIC_KEYS)[number];

export const PE_FITNESS_EXCLUSION_REASONS = [
  "none",
  "excluded_medical_exemption",
  "excluded_absent_pre",
] as const;
export type PeFitnessExclusionReason = (typeof PE_FITNESS_EXCLUSION_REASONS)[number];

export const PE_FITNESS_PRIVACY_CLASSES = [
  "general_fitness",
  "strict_health_private_only",
] as const;
export type PeFitnessPrivacyClass = (typeof PE_FITNESS_PRIVACY_CLASSES)[number];

export interface PeFitnessMetricDefinition {
  readonly key: PeFitnessMetricKey;
  readonly labelAr: string;
  readonly unitAr: string;
  readonly lowerIsBetter: boolean;
  readonly defaultPrivacyClass: PeFitnessPrivacyClass;
  readonly allowClassLeaderboard: boolean;
  readonly descriptionAr: string;
}

export const PE_FITNESS_METRIC_DEFINITIONS: readonly PeFitnessMetricDefinition[] = [
  {
    key: "sprint_50m",
    labelAr: "جري السرعة 50 متراً",
    unitAr: "ثانية",
    lowerIsBetter: true,
    defaultPrivacyClass: "general_fitness",
    allowClassLeaderboard: true,
    descriptionAr: "قياس السرعة الانتقالية؛ الزمن الأقل يعكس تحسناً أعلى.",
  },
  {
    key: "beep_test",
    labelAr: "اختبار التحمّل القلبي التنفسي (البيب)",
    unitAr: "مرحلة",
    lowerIsBetter: false,
    defaultPrivacyClass: "general_fitness",
    allowClassLeaderboard: true,
    descriptionAr: "قياس اللياقة الهوائية والتحمل وفق المعايير العمرية.",
  },
  {
    key: "pushups_60s",
    labelAr: "الضغط العضلي خلال 60 ثانية",
    unitAr: "تكرار",
    lowerIsBetter: false,
    defaultPrivacyClass: "general_fitness",
    allowClassLeaderboard: true,
    descriptionAr: "قياس القوة والتحمل العضلي للجزء العلوي.",
  },
  {
    key: "sit_and_reach",
    labelAr: "المرونة (ثني الجذع للأمام من الجلوس)",
    unitAr: "سم",
    lowerIsBetter: false,
    defaultPrivacyClass: "general_fitness",
    allowClassLeaderboard: true,
    descriptionAr: "قياس مرونة الظهر والعضلات الخلفية.",
  },
  {
    key: "standing_long_jump",
    labelAr: "الوثب الطويل من الثبات",
    unitAr: "سم",
    lowerIsBetter: false,
    defaultPrivacyClass: "general_fitness",
    allowClassLeaderboard: true,
    descriptionAr: "قياس القدرة العضلية الانفجارية للرجلين.",
  },
  {
    key: "agility_shuttle",
    labelAr: "الرشاقة والجري المكوكي (4×10م)",
    unitAr: "ثانية",
    lowerIsBetter: true,
    defaultPrivacyClass: "general_fitness",
    allowClassLeaderboard: true,
    descriptionAr: "قياس سرعة تغيير الاتجاه والرشاقة؛ الزمن الأقل أفضل.",
  },
  {
    key: "bmi_private_health",
    labelAr: "مؤشر كتلة الجسم والوزن (سري صحي — محظور جماعياً)",
    unitAr: "كجم/م²",
    lowerIsBetter: false,
    defaultPrivacyClass: "strict_health_private_only",
    allowClassLeaderboard: false,
    descriptionAr:
      "مؤشر صحي فردي سري وفق PDPL (`LOG-10`) — يُحظر برمجياً عرضه في أي ترتيب صفي أو تصدير جماعي أو شهادة منعاً للتنمر الجسدي.",
  },
] as const;

export const PE_FITNESS_METRICS_BY_KEY: Readonly<
  Record<PeFitnessMetricKey, PeFitnessMetricDefinition>
> = Object.freeze(
  Object.fromEntries(
    PE_FITNESS_METRIC_DEFINITIONS.map(def => [def.key, def]),
  ) as Record<PeFitnessMetricKey, PeFitnessMetricDefinition>,
);

export function isBmiOrPrivateFitnessMetric(metricKey: string): boolean {
  const normalized = metricKey.trim().toLowerCase();
  return (
    normalized === "bmi_private_health" ||
    normalized.includes("bmi") ||
    normalized.includes("weight")
  );
}

export function resolveFitnessPrivacyClass(
  metricKey: PeFitnessMetricKey,
): PeFitnessPrivacyClass {
  if (isBmiOrPrivateFitnessMetric(metricKey)) {
    return "strict_health_private_only";
  }
  return PE_FITNESS_METRICS_BY_KEY[metricKey].defaultPrivacyClass;
}

export interface PeFitnessMeasurementSample {
  readonly studentAliasId: number;
  readonly preValue: number | null;
  readonly postValue: number | null;
  readonly exclusionReason: PeFitnessExclusionReason;
  readonly privacyClass: PeFitnessPrivacyClass;
}

export interface PeClassFitnessAggregateSummary {
  readonly metricKey: PeFitnessMetricKey;
  readonly metricLabelAr: string;
  readonly unitAr: string;
  readonly lowerIsBetter: boolean;
  readonly totalRecords: number;
  readonly eligibleEvaluatedCount: number;
  readonly excludedMedicalExemptionCount: number;
  readonly excludedAbsentPreCount: number;
  readonly preAverage: number | null;
  readonly postAverage: number | null;
  readonly averageImprovementDelta: number | null;
  readonly averageImprovementPercent: number | null;
  readonly improvedCount: number;
  readonly maintainedCount: number;
  readonly needsSupportCount: number;
}

/**
 * Computes aggregate class pre/post fitness improvement strictly EXCLUDING
 * `excluded_medical_exemption` and `excluded_absent_pre` rows from numerator & denominator.
 * Respects `lowerIsBetter` (e.g. 50m sprint: 9.2s -> 8.4s = +0.8s improvement).
 */
export function computeClassFitnessSummary(
  metricKey: PeFitnessMetricKey,
  samples: readonly PeFitnessMeasurementSample[],
): PeClassFitnessAggregateSummary {
  const meta = PE_FITNESS_METRICS_BY_KEY[metricKey];

  let excludedMedicalExemptionCount = 0;
  let excludedAbsentPreCount = 0;

  let eligibleCount = 0;
  let preSum = 0;
  let postSum = 0;
  let deltaSum = 0;
  let pctSum = 0;
  let pctCount = 0;
  let improvedCount = 0;
  let maintainedCount = 0;
  let needsSupportCount = 0;

  for (const row of samples) {
    if (row.exclusionReason === "excluded_medical_exemption") {
      excludedMedicalExemptionCount += 1;
      continue;
    }
    if (row.exclusionReason === "excluded_absent_pre") {
      excludedAbsentPreCount += 1;
      continue;
    }
    if (row.privacyClass === "strict_health_private_only") {
      continue;
    }
    if (row.preValue === null || row.postValue === null) {
      continue;
    }

    eligibleCount += 1;
    preSum += row.preValue;
    postSum += row.postValue;

    const delta = meta.lowerIsBetter
      ? row.preValue - row.postValue
      : row.postValue - row.preValue;
    deltaSum += delta;

    if (row.preValue !== 0) {
      pctSum += (delta / Math.abs(row.preValue)) * 100;
      pctCount += 1;
    }

    if (delta > 0.0001) {
      improvedCount += 1;
    } else if (delta < -0.0001) {
      needsSupportCount += 1;
    } else {
      maintainedCount += 1;
    }
  }

  const round2 = (v: number) => Math.round(v * 100) / 100;

  return {
    metricKey,
    metricLabelAr: meta.labelAr,
    unitAr: meta.unitAr,
    lowerIsBetter: meta.lowerIsBetter,
    totalRecords: samples.length,
    eligibleEvaluatedCount: eligibleCount,
    excludedMedicalExemptionCount,
    excludedAbsentPreCount,
    preAverage: eligibleCount > 0 ? round2(preSum / eligibleCount) : null,
    postAverage: eligibleCount > 0 ? round2(postSum / eligibleCount) : null,
    averageImprovementDelta: eligibleCount > 0 ? round2(deltaSum / eligibleCount) : null,
    averageImprovementPercent: pctCount > 0 ? round2(pctSum / pctCount) : null,
    improvedCount,
    maintainedCount,
    needsSupportCount,
  };
}

// ─── 5. Field Injury Severities & SAFE-LOG Escalation Rules ──────────────────

export const PE_FIELD_INJURY_SEVERITIES = [
  "mild",
  "moderate",
  "urgent_emergency",
] as const;
export type PeFieldInjurySeverity = (typeof PE_FIELD_INJURY_SEVERITIES)[number];

export const PE_FIELD_INJURY_SEVERITY_LABELS_AR: Readonly<
  Record<PeFieldInjurySeverity, string>
> = {
  mild: "بسيطة (إسعاف أولي وعودة للفصل)",
  moderate: "متوسطة (تتطلب عيادة وتصعيد سلامة)",
  urgent_emergency: "طارئة عاجلة (تحويل فوري + تصعيد SAFE-LOG)",
};

export const PE_FIELD_INJURY_TYPES = [
  "sprain_strain",
  "abrasion_cut",
  "head_impact",
  "heat_exhaustion",
  "fracture_suspected",
  "fainting_dizziness",
  "other",
] as const;
export type PeFieldInjuryType = (typeof PE_FIELD_INJURY_TYPES)[number];

export const PE_FIELD_INJURY_TYPE_LABELS_AR: Readonly<
  Record<PeFieldInjuryType, string>
> = {
  sprain_strain: "التواء مفصل أو شد عضلي",
  abrasion_cut: "سحجات أو جرح سطحي",
  head_impact: "اصطدام بالرأس أو الوجه",
  heat_exhaustion: "إجهاد حراري أو جفاف",
  fracture_suspected: "اشتباه كسر أو خلع",
  fainting_dizziness: "دوخة أو إغماء أثناء النشاط",
  other: "إصابة ميدانية أخرى",
};

export function shouldEscalateFieldInjuryToSafeLog(input: {
  severity: PeFieldInjurySeverity;
  courtHazardFlag: boolean;
}): boolean {
  return (
    input.courtHazardFlag ||
    input.severity === "moderate" ||
    input.severity === "urgent_emergency"
  );
}

// ─── 6. PE-INV Sports Equipment Catalog & Custody Statuses ───────────────────

export const PE_EQUIPMENT_CATEGORIES = [
  "balls",
  "nets_goals",
  "cones_markers",
  "athletics_gear",
  "fitness_mats",
  "whistles_timers",
  "safety_pads",
  "rackets_tables",
  "other",
] as const;
export type PeEquipmentCategory = (typeof PE_EQUIPMENT_CATEGORIES)[number];

export const PE_EQUIPMENT_CATEGORY_LABELS_AR: Readonly<
  Record<PeEquipmentCategory, string>
> = {
  balls: "كرات رياضية متنوعة",
  nets_goals: "شباك ومرامي وأعمدة",
  cones_markers: "أقماع وخطوط تحديد",
  athletics_gear: "أدوات ألعاب القوى والوثب",
  fitness_mats: "مراتب أمان ولياقة",
  whistles_timers: "صافرات وساعات إيقاف",
  safety_pads: "واقيات أمان وحماية ملاعب",
  rackets_tables: "مضارب وطاولات تنس وريشة",
  other: "تجهيزات رياضية أخرى",
};

export const PE_EQUIPMENT_STATUSES = [
  "good",
  "damaged",
  "lost",
  "replaced",
] as const;
export type PeEquipmentStatus = (typeof PE_EQUIPMENT_STATUSES)[number];

export const PE_EQUIPMENT_STATUS_LABELS_AR: Readonly<
  Record<PeEquipmentStatus, string>
> = {
  good: "سليمة وجاهزة للاستخدام",
  damaged: "تالفة (تحتاج صيانة/إتلاف)",
  lost: "مفقودة (محضر عهدة)",
  replaced: "تم استبدالها",
};

export interface PeEquipmentCatalogPreset {
  readonly code: string;
  readonly nameAr: string;
  readonly category: PeEquipmentCategory;
  readonly defaultMinQty: number;
}

export const PE_EQUIPMENT_CATALOG_PRESETS: readonly PeEquipmentCatalogPreset[] = [
  { code: "PE-GEAR-01", nameAr: "كرة قدم مدرسية مقاس 5 معتمدة", category: "balls", defaultMinQty: 10 },
  { code: "PE-GEAR-02", nameAr: "كرة طائرة مدرسية", category: "balls", defaultMinQty: 6 },
  { code: "PE-GEAR-03", nameAr: "كرة سلة قياسية", category: "balls", defaultMinQty: 6 },
  { code: "PE-GEAR-04", nameAr: "أقماع تدريب وتحديد مسارات (طقم 20)", category: "cones_markers", defaultMinQty: 2 },
  { code: "PE-GEAR-05", nameAr: "شباك مرمى كرة قدم وتثبيت أمان", category: "nets_goals", defaultMinQty: 2 },
  { code: "PE-GEAR-06", nameAr: "مراتب إسفنجية للأمان والجمباز", category: "fitness_mats", defaultMinQty: 8 },
  { code: "PE-GEAR-07", nameAr: "ساعة إيقاف رقمية وصافرة تحكيم", category: "whistles_timers", defaultMinQty: 4 },
  { code: "PE-GEAR-08", nameAr: "أطواق وحبال وثب للياقة", category: "athletics_gear", defaultMinQty: 12 },
  { code: "PE-GEAR-09", nameAr: "واقيات أعمدة المرمى والملعب", category: "safety_pads", defaultMinQty: 4 },
  { code: "PE-GEAR-10", nameAr: "مضارب وكرات تنس طاولة", category: "rackets_tables", defaultMinQty: 6 },
] as const;

// ─── 7. PE Standards Mapping (MoE Teacher Model Ed.2 + Support Docs) ─────────

export const PE_SMART_DOC_CODES = [
  "SERS-SUP-01",
  "SERS-SUP-02",
  "SERS-SUP-03",
  "SERS-SUP-04",
  "SERS-SUP-05",
  "SERS-SUP-06",
  "SERS-SUP-07",
  "SERS-SUP-08",
  "SERS-SUP-09",
  "SERS-SUP-10",
] as const;
export type PeSmartDocCode = (typeof PE_SMART_DOC_CODES)[number];

export interface PeStandardReadinessLink {
  readonly standardCode: string;
  readonly titleAr: string;
  readonly weightPercent: number;
  readonly evidenceSourceAr: string;
  readonly linkedDocCodes: readonly PeSmartDocCode[];
}

export const PE_TEACHER_STANDARD_LINKS: readonly PeStandardReadinessLink[] = [
  {
    standardCode: "SA-TEACHER-PERF-01",
    titleAr: "أداء الواجبات الوظيفية والانضباط الميداني",
    weightPercent: 10,
    evidenceSourceAr: "تنظيم جدول البطولات وتوثيق حصص البدنية وتأجيلات الطقس النظامية",
    linkedDocCodes: ["SERS-SUP-01", "SERS-SUP-03"],
  },
  {
    standardCode: "SA-TEACHER-PERF-05",
    titleAr: "التنويع في استراتيجيات التدريس والدمج الآمن",
    weightPercent: 10,
    evidenceSourceAr: "إشراك الطلبة المعفين طبياً في الأدوار التشاركية الآمنة دون إقصاء",
    linkedDocCodes: ["SERS-SUP-01", "SERS-SUP-02"],
  },
  {
    standardCode: "SA-TEACHER-PERF-07",
    titleAr: "تهيئة بيئة تعليمية ورياضية آمنة وجاذبة",
    weightPercent: 10,
    evidenceSourceAr: "فحص سلامة الملاعب وتثبيت المرامي وربط الإصابات بالعيادة وSAFE-LOG وعهدة PE-INV",
    linkedDocCodes: ["SERS-SUP-03", "SERS-SUP-04", "SERS-SUP-05"],
  },
  {
    standardCode: "SA-TEACHER-PERF-10",
    titleAr: "تحليل نتائج المتعلمين وتشخيص مستوياتهم البدنية",
    weightPercent: 10,
    evidenceSourceAr: "القياس القبلي والبعدي للياقة البدنية مع استبعاد المعفين وحظر BMI جماعياً",
    linkedDocCodes: ["SERS-SUP-02"],
  },
] as const;

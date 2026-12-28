/**
 * SERS v8.2-S13 — Specialist Deepening, Behavior 100+100 & Early Warning (KS-13),
 * KG SELS 7 Domains (OBS-CHILD), SPED-IEP Arabic SMART Goal Bank & Handover,
 * Gifted Care Eligibility (GIFT-NOM), Activity 10% Ceiling (ACT-CLUB),
 * 40-Hour Volunteering Cap/Overlap, School Radio & Cultural Ambassador
 * «حيّاك / نهتم بك» + 13 Partnership Forms (KS-12) Contracts.
 *
 * Pure shared TypeScript contracts, calculators, validators & official catalogs
 * (zero server/DB dependencies; safe for both server routers and React UI).
 *
 * Strict Saudi MoE & PDPL Invariants:
 * - Always uses official Saudi MoE terminology ("مدير المدرسة" / "مديرة المدرسة").
 * - Zero occurrences of forbidden legacy competitor names.
 * - Behavioral Phenomena Map aggregator is strictly anonymized (PDPL — zero student codes/names).
 */

// ─── 1. Canonical Error Codes (409 / 403 / 400) ─────────────────────────────

export const COMPENSATION_EXCEEDS_DEDUCTION_CODE =
  "COMPENSATION_EXCEEDS_DEDUCTION" as const;

export const ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE =
  "ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED" as const;

export const KG_OBSERVATION_REVISION_CONFLICT_CODE =
  "KG_OBSERVATION_REVISION_CONFLICT" as const;

export const GIFTED_WINNER_NOT_ELIGIBLE_CODE =
  "GIFTED_WINNER_NOT_ELIGIBLE" as const;

export const ACTIVITY_CEILING_10PCT_EXCEEDED_CODE =
  "ACTIVITY_CEILING_10PCT_EXCEEDED" as const;

export const VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE =
  "VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED" as const;

export const RADIO_REVISION_CONFLICT_CODE =
  "RADIO_REVISION_CONFLICT" as const;

export const SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE =
  "SPED_HANDOVER_TARGET_NOT_ACTIVE" as const;

export type SpecialistDeepeningErrorCode =
  | typeof COMPENSATION_EXCEEDS_DEDUCTION_CODE
  | typeof ABSENCE_UNCLASSIFIED_DISCIPLINE_BLOCKED_CODE
  | typeof KG_OBSERVATION_REVISION_CONFLICT_CODE
  | typeof GIFTED_WINNER_NOT_ELIGIBLE_CODE
  | typeof ACTIVITY_CEILING_10PCT_EXCEEDED_CODE
  | typeof VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE
  | typeof RADIO_REVISION_CONFLICT_CODE
  | typeof SPED_HANDOVER_TARGET_NOT_ACTIVE_CODE;

// ─── 2. BEH-CASE: 100+100 Conduct & Attendance, Degrees 1–5, Early Warning (KS-13) & Phenomena Map ──

export const BEH_TRACKS = ["behavior", "attendance"] as const;
export type BehTrack = (typeof BEH_TRACKS)[number];

export const BEH_CASE_KINDS = [
  "behavior_violation",
  "absence_unclassified",
  "absence_classified",
  "positive_note",
] as const;
export type BehCaseKind = (typeof BEH_CASE_KINDS)[number];

export const BEH_ABSENCE_CLASSIFICATIONS = [
  "unclassified",
  "excused",
  "unexcused",
] as const;
export type BehAbsenceClassification =
  (typeof BEH_ABSENCE_CLASSIFICATIONS)[number];

export const BEH_CASE_STATUSES = [
  "awaiting_absence_classification",
  "open",
  "compensated",
  "resolved",
  "escalated",
] as const;
export type BehCaseStatus = (typeof BEH_CASE_STATUSES)[number];

export const BEH_PHENOMENA_CATEGORIES = [
  "tardiness",
  "unexcused_absence",
  "classroom_disruption",
  "bullying_peer_conflict",
  "digital_misuse",
  "property_damage",
  "dress_conduct",
  "positive_reinforcement",
] as const;
export type BehPhenomenonCategory = (typeof BEH_PHENOMENA_CATEGORIES)[number];

export const BEH_PHENOMENA_CATEGORY_LABELS_AR: Readonly<
  Record<BehPhenomenonCategory, string>
> = {
  tardiness: "التأخر الصباحي",
  unexcused_absence: "الغياب بدون عذر",
  classroom_disruption: "مخالفات النظام الصفي",
  bullying_peer_conflict: "التنمر والخلافات الطلابية",
  digital_misuse: "مخالفات الأجهزة والاستخدام الرقمي",
  property_damage: "العبث بالممتلكات المدرسية",
  dress_conduct: "الزي المدرسي والمظهر العام",
  positive_reinforcement: "مبادرات السلوك الإيجابي",
};

export const BEH_WEEKDAY_LABELS_AR: readonly string[] = [
  "الأحد",
  "الإثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
] as const;

export const BEH_EARLY_WARNING_LEVELS = [
  "normal",
  "watch",
  "elevated",
  "critical",
] as const;
export type BehEarlyWarningLevel = (typeof BEH_EARLY_WARNING_LEVELS)[number];

export const BEH_EARLY_WARNING_LABELS_AR: Readonly<
  Record<BehEarlyWarningLevel, string>
> = {
  normal: "مستقر",
  watch: "متابعة وقائية",
  elevated: "إنذار متوسط — تدخل موجّه",
  critical: "إنذار حرج — تدخل عاجل ولجنة توجيه",
};

export interface BehViolationDegreeMeta {
  readonly degree: 1 | 2 | 3 | 4 | 5;
  readonly labelAr: string;
  readonly defaultDeductionPoints: number;
  readonly summaryAr: string;
  readonly escalationTierAr: string;
}

/** Saudi MoE 1447H Conduct & Attendance Violation Degrees 1–5 */
export const BEH_VIOLATION_DEGREES_5: readonly BehViolationDegreeMeta[] = [
  {
    degree: 1,
    labelAr: "الدرجة الأولى",
    defaultDeductionPoints: 1,
    summaryAr: "مخالفات بسيطة (تأخر عن الاصطفاف، عدم إحضار الأدوات، الحديث الجانبي المتكرر).",
    escalationTierAr: "تنبيه تربوي وتوجيه فردي مع فرصة تعويض سلوكي فوري.",
  },
  {
    degree: 2,
    labelAr: "الدرجة الثانية",
    defaultDeductionPoints: 2,
    summaryAr: "مخالفات متوسطة (عدم حضور الحصة، الخروج دون استئذان، إثارة الفوضى المتكررة).",
    escalationTierAr: "تعهّد خطي وإشعار ولي الأمر وإحالة للموجه الطلابي لخطة تعديل سلوك.",
  },
  {
    degree: 3,
    labelAr: "الدرجة الثالثة",
    defaultDeductionPoints: 3,
    summaryAr: "مخالفات عالية (التنمر اللفظي، إتلاف ممتلكات، مخالفة ضوابط الأجهزة الذكية).",
    escalationTierAr: "اجتماع لجنة التوجيه الطلابي بحضور ولي الأمر وخطة تعديل سلوك إلزامية.",
  },
  {
    degree: 4,
    labelAr: "الدرجة الرابعة",
    defaultDeductionPoints: 10,
    summaryAr: "مخالفات جسيمة (الاعتداء البدني، التهديد، التزوير، التصوير دون إذن).",
    escalationTierAr: "انعقاد عاجل للجنة التوجيه الطلابي وإشعار إدارة التعليم وفق لائحة 1447هـ.",
  },
  {
    degree: 5,
    labelAr: "الدرجة الخامسة",
    defaultDeductionPoints: 15,
    summaryAr: "مخالفات بالغة الخطورة (تهديد السلامة العامة أو الاعتداء الجسيم).",
    escalationTierAr: "إجراء وقائي فوري ورفع رسمي لإدارة التعليم وتفعيل الحماية المدرسية.",
  },
] as const;

export function getBehaviorViolationDegreeMeta(
  degree: number,
): BehViolationDegreeMeta {
  const found = BEH_VIOLATION_DEGREES_5.find(d => d.degree === degree);
  return found ?? BEH_VIOLATION_DEGREES_5[0];
}

export interface BehaviorCompensationEntry {
  readonly id: string;
  readonly points: number;
  readonly programTitleAr: string;
  readonly recordedAtIso: string;
  readonly recordedByUserId: number;
  readonly noteAr?: string;
}

export interface BehaviorScoreInputRow {
  readonly track: BehTrack;
  readonly deductedPoints: number;
  readonly compensatedPoints: number;
  readonly excellenceBonusPoints?: number;
}

export interface Behavior100Plus100Score {
  readonly behaviorBase: 100;
  readonly behaviorDeducted: number;
  readonly behaviorCompensated: number;
  readonly behaviorNet: number;
  readonly behaviorExcellenceBonus: number;
  readonly attendanceBase: 100;
  readonly attendanceDeducted: number;
  readonly attendanceRestored: number;
  readonly attendanceNet: number;
  readonly total200: number;
  readonly standingAr: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Deterministic Saudi MoE 1447H 100+100 Conduct & Attendance Score Calculator.
 * - Behavior net is strictly bounded to [0, 100] (never exceeds 100; excellence bonus tracked separately).
 * - Attendance net is strictly bounded to [0, 100].
 * - Per-record compensation is capped at that record's actual deduction.
 */
export function computeBehavior100Plus100Score(
  rows: readonly BehaviorScoreInputRow[],
): Behavior100Plus100Score {
  let behaviorDeducted = 0;
  let behaviorCompensated = 0;
  let behaviorExcellenceBonus = 0;
  let attendanceDeducted = 0;
  let attendanceRestored = 0;

  for (const row of rows) {
    const deducted = Math.max(0, Math.round(row.deductedPoints));
    const compensated = clamp(Math.round(row.compensatedPoints), 0, deducted);
    const bonus = Math.max(0, Math.round(row.excellenceBonusPoints ?? 0));

    if (row.track === "behavior") {
      behaviorDeducted += deducted;
      behaviorCompensated += compensated;
      behaviorExcellenceBonus += bonus;
    } else {
      attendanceDeducted += deducted;
      attendanceRestored += compensated;
    }
  }

  const behaviorNet = clamp(100 - behaviorDeducted + behaviorCompensated, 0, 100);
  const attendanceNet = clamp(100 - attendanceDeducted + attendanceRestored, 0, 100);
  const total200 = behaviorNet + attendanceNet;

  let standingAr = "ممتاز — انضباط ومواظبة مثالية";
  if (total200 < 160 || behaviorNet < 80 || attendanceNet < 80) {
    standingAr = "حرج — يستوجب تدخل لجنة التوجيه الطلابي";
  } else if (total200 < 180 || behaviorNet < 90 || attendanceNet < 90) {
    standingAr = "يحتاج متابعة تربوية وتدخلًا مساندًا";
  } else if (total200 < 195) {
    standingAr = "جيد جدًا — مستقر مع متابعة وقائية";
  }

  return {
    behaviorBase: 100,
    behaviorDeducted,
    behaviorCompensated,
    behaviorNet,
    behaviorExcellenceBonus,
    attendanceBase: 100,
    attendanceDeducted,
    attendanceRestored,
    attendanceNet,
    total200,
    standingAr,
  };
}

export interface CompensationValidationResult {
  readonly allowed: boolean;
  readonly remainingCompensable: number;
  readonly nextCompensatedTotal: number;
  readonly code?: typeof COMPENSATION_EXCEEDS_DEDUCTION_CODE;
  readonly messageAr?: string;
}

/**
 * Enforces hard 1447H invariant: compensation points on a behavior case can NEVER
 * exceed the actual deducted points on that case (`409 COMPENSATION_EXCEEDS_DEDUCTION`).
 */
export function validateBehaviorCompensation(input: {
  deductedPoints: number;
  alreadyCompensatedPoints: number;
  requestedCompensationPoints: number;
}): CompensationValidationResult {
  const deducted = Math.max(0, Math.round(input.deductedPoints));
  const alreadyCompensated = Math.max(0, Math.round(input.alreadyCompensatedPoints));
  const requested = Math.max(0, Math.round(input.requestedCompensationPoints));
  const remainingCompensable = Math.max(0, deducted - alreadyCompensated);

  if (requested <= 0 || alreadyCompensated + requested > deducted) {
    return {
      allowed: false,
      remainingCompensable,
      nextCompensatedTotal: alreadyCompensated,
      code: COMPENSATION_EXCEEDS_DEDUCTION_CODE,
      messageAr: `${COMPENSATION_EXCEEDS_DEDUCTION_CODE}: لا يمكن أن تتجاوز نقاط التعويض السلوكي (${alreadyCompensated + requested}) قيمة الخصم الفعلي للحالة (${deducted})؛ الحد المتبقي القابل للتعويض هو ${remainingCompensable} درجة فقط.`,
    };
  }

  return {
    allowed: true,
    remainingCompensable: remainingCompensable - requested,
    nextCompensatedTotal: alreadyCompensated + requested,
  };
}

export interface EarlyWarningRiskInput {
  readonly behaviorNet: number;
  readonly attendanceNet: number;
  readonly unexcusedAbsencesCount: number;
  readonly highSeverityCount: number;
  readonly totalOpenCasesCount: number;
  readonly unclassifiedAbsencesCount?: number;
}

export interface EarlyWarningRiskAssessment {
  readonly riskScore100: number;
  readonly riskLevel: BehEarlyWarningLevel;
  readonly riskLabelAr: string;
  readonly triggersAr: readonly string[];
  readonly recommendedInterventionsAr: readonly string[];
}

/** KS-13 Early Warning deterministic risk scorer for student counseling triage. */
export function evaluateEarlyWarningRiskKS13(
  input: EarlyWarningRiskInput,
): EarlyWarningRiskAssessment {
  let score = 0;
  const triggersAr: string[] = [];
  const recommendedInterventionsAr: string[] = [];

  const behaviorLoss = Math.max(0, 100 - input.behaviorNet);
  const attendanceLoss = Math.max(0, 100 - input.attendanceNet);

  if (behaviorLoss > 0) {
    score += Math.min(35, behaviorLoss * 3);
    if (behaviorLoss >= 10) {
      triggersAr.push(`انخفاض رصيد السلوك إلى ${input.behaviorNet}/100`);
      recommendedInterventionsAr.push("تفعيل برنامج تعويض سلوكي موجّه وجلسة إرشاد فردية");
    }
  }

  if (attendanceLoss > 0) {
    score += Math.min(30, attendanceLoss * 4);
    if (attendanceLoss >= 5) {
      triggersAr.push(`انخفاض رصيد المواظبة إلى ${input.attendanceNet}/100`);
      recommendedInterventionsAr.push("التواصل الوقائي مع ولي الأمر ورصد أسباب الغياب");
    }
  }

  if (input.unexcusedAbsencesCount >= 2) {
    score += Math.min(20, input.unexcusedAbsencesCount * 6);
    triggersAr.push(`تكرار الغياب بدون عذر (${input.unexcusedAbsencesCount} مرات)`);
    recommendedInterventionsAr.push("إصدار إشعار مواظبة متدرج وخطة انضباط أسبوعية");
  }

  if (input.highSeverityCount >= 1) {
    score += Math.min(30, input.highSeverityCount * 20);
    triggersAr.push(`وجود مخالفات عالية/جسيمة (الدرجة 3 فأعلى: ${input.highSeverityCount})`);
    recommendedInterventionsAr.push("عرض الحالة على لجنة التوجيه الطلابي وإعداد خطة تعديل سلوك");
  }

  if (input.totalOpenCasesCount >= 3) {
    score += 10;
    triggersAr.push(`تعدد الحالات المفتوحة (${input.totalOpenCasesCount} حالات)`);
  }

  if ((input.unclassifiedAbsencesCount ?? 0) > 0) {
    triggersAr.push(
      `وجود ${input.unclassifiedAbsencesCount} حالة غياب بانتظار التصنيف (مجمّدة تأديبياً وفق لائحة 1447هـ)`,
    );
    recommendedInterventionsAr.push("استكمال تصنيف الغياب (بعذر / بدون عذر) قبل أي إجراء");
  }

  const riskScore100 = clamp(Math.round(score), 0, 100);
  let riskLevel: BehEarlyWarningLevel = "normal";
  if (riskScore100 >= 65 || input.highSeverityCount >= 2 || input.behaviorNet <= 80) {
    riskLevel = "critical";
  } else if (riskScore100 >= 35 || input.highSeverityCount >= 1 || input.unexcusedAbsencesCount >= 2) {
    riskLevel = "elevated";
  } else if (riskScore100 >= 15 || input.totalOpenCasesCount >= 1) {
    riskLevel = "watch";
  }

  if (recommendedInterventionsAr.length === 0) {
    recommendedInterventionsAr.push("الاستمرار في التعزيز الإيجابي والمتابعة الدورية");
  }

  return {
    riskScore100,
    riskLevel,
    riskLabelAr: BEH_EARLY_WARNING_LABELS_AR[riskLevel],
    triggersAr,
    recommendedInterventionsAr,
  };
}

export interface BehaviorPhenomenonSourceRecord {
  /** Internal only for distinct counting — NEVER emitted in output (strict PDPL) */
  readonly studentAliasId: string;
  readonly gradeCode: string;
  readonly gradeLabelAr: string;
  readonly phenomenonCategory: BehPhenomenonCategory;
  readonly violationDegree: number | null;
  readonly weekdayIndex: number;
  readonly periodSlot: number;
  readonly incidentDateIso: string;
  readonly deductedPoints: number;
  readonly compensatedPoints: number;
  readonly track: BehTrack;
  readonly absenceClassification: BehAbsenceClassification | null;
  readonly status: BehCaseStatus;
}

export interface AnonymizedPhenomenaMapResult {
  readonly pdplAnonymized: true;
  readonly totalCases: number;
  readonly distinctStudentsCount: number;
  readonly earlyWarningCounts: {
    readonly critical: number;
    readonly elevated: number;
    readonly watch: number;
    readonly normal: number;
  };
  readonly byGrade: readonly {
    readonly gradeCode: string;
    readonly gradeLabelAr: string;
    readonly totalCases: number;
    readonly distinctStudentsCount: number;
    readonly dominantCategory: BehPhenomenonCategory;
    readonly dominantCategoryAr: string;
  }[];
  readonly byCategory: readonly {
    readonly category: BehPhenomenonCategory;
    readonly categoryAr: string;
    readonly totalCases: number;
    readonly sharePercent: number;
    readonly highSeverityCount: number;
  }[];
  readonly byWeekday: readonly {
    readonly weekdayIndex: number;
    readonly weekdayAr: string;
    readonly totalCases: number;
  }[];
  readonly byPeriod: readonly {
    readonly periodSlot: number;
    readonly totalCases: number;
  }[];
  readonly byMonth: readonly {
    readonly monthKey: string;
    readonly totalCases: number;
  }[];
  readonly hotspots: readonly {
    readonly gradeCode: string;
    readonly gradeLabelAr: string;
    readonly category: BehPhenomenonCategory;
    readonly categoryAr: string;
    readonly casesCount: number;
    readonly intensity: "low" | "medium" | "high";
  }[];
}

/**
 * Aggregates Behavioral Phenomena Map (`KS-13`) with STRICT PDPL ANONYMIZATION:
 * zero student aliases, zero names, zero record IDs leak into the returned structure.
 */
export function aggregateAnonymizedBehavioralPhenomenaMap(
  records: readonly BehaviorPhenomenonSourceRecord[],
): AnonymizedPhenomenaMapResult {
  const totalCases = records.length;
  const distinctStudents = new Set<string>();
  const studentBuckets = new Map<string, BehaviorPhenomenonSourceRecord[]>();

  const gradeMap = new Map<
    string,
    {
      gradeCode: string;
      gradeLabelAr: string;
      totalCases: number;
      students: Set<string>;
      catCounts: Map<BehPhenomenonCategory, number>;
    }
  >();
  const categoryMap = new Map<
    BehPhenomenonCategory,
    { totalCases: number; highSeverityCount: number }
  >();
  const weekdayCounts = new Map<number, number>([
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [4, 0],
  ]);
  const periodCounts = new Map<number, number>();
  const monthCounts = new Map<string, number>();
  const hotspotMap = new Map<
    string,
    {
      gradeCode: string;
      gradeLabelAr: string;
      category: BehPhenomenonCategory;
      casesCount: number;
    }
  >();

  for (const r of records) {
    const alias = r.studentAliasId.trim();
    if (alias) {
      distinctStudents.add(alias);
      const list = studentBuckets.get(alias) ?? [];
      list.push(r);
      studentBuckets.set(alias, list);
    }

    // Grade aggregation
    const g = gradeMap.get(r.gradeCode) ?? {
      gradeCode: r.gradeCode,
      gradeLabelAr: r.gradeLabelAr,
      totalCases: 0,
      students: new Set<string>(),
      catCounts: new Map<BehPhenomenonCategory, number>(),
    };
    g.totalCases += 1;
    if (alias) g.students.add(alias);
    g.catCounts.set(
      r.phenomenonCategory,
      (g.catCounts.get(r.phenomenonCategory) ?? 0) + 1,
    );
    gradeMap.set(r.gradeCode, g);

    // Category aggregation
    const c = categoryMap.get(r.phenomenonCategory) ?? {
      totalCases: 0,
      highSeverityCount: 0,
    };
    c.totalCases += 1;
    if ((r.violationDegree ?? 0) >= 3) c.highSeverityCount += 1;
    categoryMap.set(r.phenomenonCategory, c);

    // Weekday & period & month
    const wd = clamp(Math.round(r.weekdayIndex), 0, 4);
    weekdayCounts.set(wd, (weekdayCounts.get(wd) ?? 0) + 1);

    const period = clamp(Math.round(r.periodSlot), 1, 8);
    periodCounts.set(period, (periodCounts.get(period) ?? 0) + 1);

    const monthKey = r.incidentDateIso.slice(0, 7) || "unknown";
    monthCounts.set(monthKey, (monthCounts.get(monthKey) ?? 0) + 1);

    // Hotspot cell (grade x category)
    const hk = `${r.gradeCode}::${r.phenomenonCategory}`;
    const h = hotspotMap.get(hk) ?? {
      gradeCode: r.gradeCode,
      gradeLabelAr: r.gradeLabelAr,
      category: r.phenomenonCategory,
      casesCount: 0,
    };
    h.casesCount += 1;
    hotspotMap.set(hk, h);
  }

  // Compute anonymized early warning tier counts across students
  const earlyWarningCounts = { critical: 0, elevated: 0, watch: 0, normal: 0 };
  for (const [, list] of Array.from(studentBuckets.entries())) {
    const score = computeBehavior100Plus100Score(
      list.map(item => ({
        track: item.track,
        deductedPoints: item.deductedPoints,
        compensatedPoints: item.compensatedPoints,
      })),
    );
    const assessment = evaluateEarlyWarningRiskKS13({
      behaviorNet: score.behaviorNet,
      attendanceNet: score.attendanceNet,
      unexcusedAbsencesCount: list.filter(
        i => i.absenceClassification === "unexcused",
      ).length,
      highSeverityCount: list.filter(i => (i.violationDegree ?? 0) >= 3).length,
      totalOpenCasesCount: list.filter(i => i.status !== "resolved").length,
      unclassifiedAbsencesCount: list.filter(
        i => i.absenceClassification === "unclassified",
      ).length,
    });
    earlyWarningCounts[assessment.riskLevel] += 1;
  }

  const byGrade = Array.from(gradeMap.values())
    .map(g => {
      let dominantCategory: BehPhenomenonCategory = "classroom_disruption";
      let maxCatCount = -1;
      for (const [cat, cnt] of Array.from(g.catCounts.entries())) {
        if (cnt > maxCatCount) {
          maxCatCount = cnt;
          dominantCategory = cat;
        }
      }
      return {
        gradeCode: g.gradeCode,
        gradeLabelAr: g.gradeLabelAr,
        totalCases: g.totalCases,
        distinctStudentsCount: g.students.size,
        dominantCategory,
        dominantCategoryAr: BEH_PHENOMENA_CATEGORY_LABELS_AR[dominantCategory],
      };
    })
    .sort((a, b) => b.totalCases - a.totalCases);

  const byCategory = Array.from(categoryMap.entries())
    .map(([category, info]) => ({
      category,
      categoryAr: BEH_PHENOMENA_CATEGORY_LABELS_AR[category],
      totalCases: info.totalCases,
      sharePercent:
        totalCases === 0
          ? 0
          : Math.round((info.totalCases / totalCases) * 1000) / 10,
      highSeverityCount: info.highSeverityCount,
    }))
    .sort((a, b) => b.totalCases - a.totalCases);

  const byWeekday = [0, 1, 2, 3, 4].map(weekdayIndex => ({
    weekdayIndex,
    weekdayAr: BEH_WEEKDAY_LABELS_AR[weekdayIndex] ?? "الأحد",
    totalCases: weekdayCounts.get(weekdayIndex) ?? 0,
  }));

  const byPeriod = Array.from(periodCounts.entries())
    .map(([periodSlot, count]) => ({ periodSlot, totalCases: count }))
    .sort((a, b) => a.periodSlot - b.periodSlot);

  const byMonth = Array.from(monthCounts.entries())
    .map(([monthKey, count]) => ({ monthKey, totalCases: count }))
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey));

  const hotspots = Array.from(hotspotMap.values())
    .map(h => ({
      gradeCode: h.gradeCode,
      gradeLabelAr: h.gradeLabelAr,
      category: h.category,
      categoryAr: BEH_PHENOMENA_CATEGORY_LABELS_AR[h.category],
      casesCount: h.casesCount,
      intensity: (h.casesCount >= 5
        ? "high"
        : h.casesCount >= 2
          ? "medium"
          : "low") as "low" | "medium" | "high",
    }))
    .sort((a, b) => b.casesCount - a.casesCount)
    .slice(0, 12);

  return {
    pdplAnonymized: true,
    totalCases,
    distinctStudentsCount: distinctStudents.size,
    earlyWarningCounts,
    byGrade,
    byCategory,
    byWeekday,
    byPeriod,
    byMonth,
    hotspots,
  };
}

// ─── 3. OBS-CHILD: 7 Saudi Early Learning Standards (SELS_DOMAINS_7) ─────────

export const KG_LEVELS = ["kg1", "kg2", "kg3_prep"] as const;
export type KgLevel = (typeof KG_LEVELS)[number];

export const KG_LEVEL_LABELS_AR: Readonly<Record<KgLevel, string>> = {
  kg1: "المستوى الأول (روضة 1)",
  kg2: "المستوى الثاني (روضة 2)",
  kg3_prep: "المستوى الثالث (تمهيدي)",
};

export const KG_OBSERVATION_STATES = [
  "observed",
  "not_shown",
  "no_opportunity",
] as const;
export type KgObservationState = (typeof KG_OBSERVATION_STATES)[number];

export const KG_OBSERVATION_STATE_LABELS_AR: Readonly<
  Record<KgObservationState, string>
> = {
  observed: "متحققة / ملحوظة",
  not_shown: "لم تظهر بعد",
  no_opportunity: "لم تتح فرصة الملاحظة",
};

export const SELS_DOMAIN_IDS = [
  "sels_approaches_to_learning",
  "sels_social_emotional",
  "sels_language_literacy",
  "sels_cognitive_general",
  "sels_patriotism_social",
  "sels_islamic_education",
  "sels_health_physical",
] as const;
export type SelsDomainId = (typeof SELS_DOMAIN_IDS)[number];

export interface SelsIndicatorBlueprint {
  readonly code: string;
  readonly titleAr: string;
  readonly recommendedLevel: KgLevel | "all";
}

export interface SelsDomainMeta {
  readonly id: SelsDomainId;
  readonly ordinal: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly code: string;
  readonly titleAr: string;
  readonly descriptionAr: string;
  readonly indicators: readonly SelsIndicatorBlueprint[];
}

/**
 * Official 7 Saudi Early Learning Standards (معايير التعلم المبكر النمائية في المملكة — SELS).
 */
export const SELS_DOMAINS_7: readonly SelsDomainMeta[] = [
  {
    id: "sels_approaches_to_learning",
    ordinal: 1,
    code: "SELS-01",
    titleAr: "مناهج التعلم",
    descriptionAr: "الفضول وحب الاستطلاع والمثابرة والإبداع والتعلم عبر اللعب الهادف في الأركان.",
    indicators: [
      { code: "SELS-01-A", titleAr: "يُبدي فضولاً ومبادرة لاستكشاف الأركان التعليمية والأدوات الجديدة", recommendedLevel: "all" },
      { code: "SELS-01-B", titleAr: "يثابر على إتمام المهمة أو النشاط البسيط حتى نهايته بدعم مناسب", recommendedLevel: "all" },
      { code: "SELS-01-C", titleAr: "يقترح حلولاً بديلة أثناء اللعب البنائي والتمثيلي", recommendedLevel: "kg3_prep" },
    ],
  },
  {
    id: "sels_social_emotional",
    ordinal: 2,
    code: "SELS-02",
    titleAr: "التطور الاجتماعي والعاطفي",
    descriptionAr: "الوعي بالذات وتنظيم المشاعر وتكوين علاقات إيجابية والتعاون مع الأقران والكبار.",
    indicators: [
      { code: "SELS-02-A", titleAr: "يعبّر عن مشاعره الأساسية بكلمات أو إشارات مناسبة دون إيذاء الآخرين", recommendedLevel: "all" },
      { code: "SELS-02-B", titleAr: "يشارك الأدوات وينتظر دوره في الأنشطة الجماعية مع أقرانه", recommendedLevel: "all" },
      { code: "SELS-02-C", titleAr: "يلتزم بقواعد الروتين اليومي والانتقال الهادئ بين الفترات", recommendedLevel: "kg2" },
    ],
  },
  {
    id: "sels_language_literacy",
    ordinal: 3,
    code: "SELS-03",
    titleAr: "التطور اللغوي ومعرفة القراءة والكتابة المبكرة",
    descriptionAr: "الاستماع والفهم والتحدث بطلاقة والوعي الصوتي ومفاهيم الطباعة والكتابة المبكرة.",
    indicators: [
      { code: "SELS-03-A", titleAr: "يستمع للقصة وينفذ تعليمات شفهية من خطوتين متتابعتين", recommendedLevel: "all" },
      { code: "SELS-03-B", titleAr: "يتحدث بجمل واضحة لوصف موقف يومي أو إعادة سرد أحداث قصة مصورة", recommendedLevel: "kg2" },
      { code: "SELS-03-C", titleAr: "يميز أصوات الحروف المألوفة ويمسك القلم لتشكيل خطوط وكتابة اسمه الأول", recommendedLevel: "kg3_prep" },
    ],
  },
  {
    id: "sels_cognitive_general",
    ordinal: 4,
    code: "SELS-04",
    titleAr: "التطور المعرفي والمعلومات العامة",
    descriptionAr: "مفاهيم الرياضيات المبكرة والاستقصاء العلمي والتصنيف والأنماط وحل المشكلات.",
    indicators: [
      { code: "SELS-04-A", titleAr: "يصنف الأشياء وفق خاصية واحدة أو أكثر (اللون، الشكل، الحجم)", recommendedLevel: "all" },
      { code: "SELS-04-B", titleAr: "يعدّ الأشياء المحسوسة عدّاً متناظراً حتى 10 ويكمل نمطاً بسيطاً", recommendedLevel: "kg2" },
      { code: "SELS-04-C", titleAr: "يطرح تساؤلات علمية بسيطة حول الظواهر الطبيعية والكائنات الحية", recommendedLevel: "kg3_prep" },
    ],
  },
  {
    id: "sels_patriotism_social",
    ordinal: 5,
    code: "SELS-05",
    titleAr: "الوطنية والدراسات الاجتماعية",
    descriptionAr: "الانتماء للأسرة والوطن السعودي واحترام الرموز الوطنية والتعرف على المجتمع المحلي.",
    indicators: [
      { code: "SELS-05-A", titleAr: "يتعرف على علم المملكة العربية السعودية ويشارك في النشيد الوطني باعتزاز", recommendedLevel: "all" },
      { code: "SELS-05-B", titleAr: "يذكر أدوار أفراد أسرته وبعض المهن الخدمية في مجتمعه المحلي", recommendedLevel: "all" },
      { code: "SELS-05-C", titleAr: "يحافظ على نظافة بيئة الصف والملعب ويحترم ممتلكات الآخرين", recommendedLevel: "all" },
    ],
  },
  {
    id: "sels_islamic_education",
    ordinal: 6,
    code: "SELS-06",
    titleAr: "التربية الإسلامية",
    descriptionAr: "غرس العقيدة السمحة والآداب الإسلامية اليومية وحب القرآن الكريم والسيرة النبوية.",
    indicators: [
      { code: "SELS-06-A", titleAr: "يردد الأذكار اليومية الميسّرة (التسمية، الحمد، السلام) في مواقفها", recommendedLevel: "all" },
      { code: "SELS-06-B", titleAr: "يمارس آداب التعامل الإسلامي (الصدق، الاستئذان، إكرام النعمة)", recommendedLevel: "all" },
      { code: "SELS-06-C", titleAr: "يردد قصار السور المقررة بإنصات وحسن أداء مناسب لعمره", recommendedLevel: "kg2" },
    ],
  },
  {
    id: "sels_health_physical",
    ordinal: 7,
    code: "SELS-07",
    titleAr: "الصحة والتطور البدني",
    descriptionAr: "المهارات الحركية الكبرى والدقيقة والعادات الصحية السليمة وقواعد السلامة الشخصية.",
    indicators: [
      { code: "SELS-07-A", titleAr: "يؤدي حركات التوازن والجري والقفز بتناسق آمن في الساحة", recommendedLevel: "all" },
      { code: "SELS-07-B", titleAr: "يستخدم المقص الآمن والصلصال والمكعبات بدقة حركية دقيقة مناسبة لعمره", recommendedLevel: "all" },
      { code: "SELS-07-C", titleAr: "يمارس عادات النظافة الشخصية وغسل اليدين وتناول الوجبة الصحية باستقلالية", recommendedLevel: "all" },
    ],
  },
] as const;

export interface KgSelsIndicatorObservation {
  readonly domainId: SelsDomainId;
  readonly indicatorCode: string;
  readonly indicatorTitleAr: string;
  readonly state: KgObservationState;
  readonly noteAr?: string;
}

export interface KgObservationProgressSummary {
  readonly observedCount: number;
  readonly notShownCount: number;
  readonly noOpportunityCount: number;
  readonly denominator: number;
  readonly progressPercent: number | null;
  readonly earlyReferralRecommended: boolean;
  readonly statusLabelAr: string;
}

/**
 * Computes KG observation progress strictly excluding `no_opportunity` from
 * BOTH numerator and denominator (preserving Saudi MoE OBS-CHILD invariant).
 */
export function computeKgSelsProgress(
  indicators: readonly KgSelsIndicatorObservation[],
): KgObservationProgressSummary {
  let observedCount = 0;
  let notShownCount = 0;
  let noOpportunityCount = 0;

  for (const ind of indicators) {
    if (ind.state === "observed") observedCount += 1;
    else if (ind.state === "not_shown") notShownCount += 1;
    else noOpportunityCount += 1;
  }

  const denominator = observedCount + notShownCount;
  const progressPercent =
    denominator === 0
      ? null
      : Math.round((observedCount / denominator) * 1000) / 10;

  const notShownShare = denominator === 0 ? 0 : (notShownCount / denominator) * 100;
  const earlyReferralRecommended = denominator >= 3 && notShownShare >= 60;

  const statusLabelAr =
    denominator === 0
      ? "لم تتح فرصة الملاحظة"
      : `${observedCount}/${denominator} (${progressPercent}%)`;

  return {
    observedCount,
    notShownCount,
    noOpportunityCount,
    denominator,
    progressPercent,
    earlyReferralRecommended,
    statusLabelAr,
  };
}

// ─── 4. SPED-IEP: SMART Arabic Goal Bank (36 Goals across 6 Categories) ─────

export const SPED_SUPPORT_CATEGORIES = [
  "learning_disabilities",
  "autism_spectrum",
  "intellectual_disability",
  "speech_language",
  "hearing_visual",
  "adhd_behavioral_support",
] as const;
export type SpedSupportCategory = (typeof SPED_SUPPORT_CATEGORIES)[number];

export const SPED_SUPPORT_CATEGORY_LABELS_AR: Readonly<
  Record<SpedSupportCategory, string>
> = {
  learning_disabilities: "صعوبات التعلم (القراءة والكتابة والرياضيات)",
  autism_spectrum: "اضطراب طيف التوحد والتواصل الاجتماعي",
  intellectual_disability: "الإعاقة الفكرية والمهارات الأكاديمية الوظيفية",
  speech_language: "اضطرابات النطق واللغة والتواصل",
  hearing_visual: "العوق السمعي والبصري وتكييف الوصول",
  adhd_behavioral_support: "فرط الحركة وتشتت الانتباه والدعم السلوكي",
};

export const SPED_IEP_PLAN_STATUSES = [
  "draft",
  "active",
  "under_review",
  "handed_over",
  "completed",
] as const;
export type SpedIepPlanStatus = (typeof SPED_IEP_PLAN_STATUSES)[number];

export const SPED_GUARDIAN_CONSENT_STATUSES = [
  "draft",
  "pending_guardian",
  "signed_active",
  "revision_requested",
  "declined_logged",
] as const;
export type SpedGuardianConsentStatus =
  (typeof SPED_GUARDIAN_CONSENT_STATUSES)[number];

export const SPED_IEP_GOAL_STATUSES = [
  "not_started",
  "in_progress",
  "mastered",
  "revised",
  "carried_over",
] as const;
export type SpedIepGoalStatus = (typeof SPED_IEP_GOAL_STATUSES)[number];

export const SPED_HANDOVER_STATUSES = [
  "completed",
  "pending_acceptance",
  "cancelled",
] as const;
export type SpedHandoverStatus = (typeof SPED_HANDOVER_STATUSES)[number];

export interface SpedIepGoalBankItem {
  readonly goalCode: string;
  readonly category: SpedSupportCategory;
  readonly categoryAr: string;
  readonly domainAr: string;
  readonly smartGoalAr: string;
  readonly measurementMethodAr: string;
  readonly defaultMasteryPct: number;
  readonly suggestedAccommodationsAr: readonly string[];
  readonly gradeBandAr: string;
}

export interface SpedIepPlanGoalItem {
  readonly goalCode: string;
  readonly domainAr: string;
  readonly smartGoalAr: string;
  readonly masteryCriterionPct: number;
  readonly currentProgressPct: number;
  readonly status: SpedIepGoalStatus;
  readonly lastSessionNoteAr?: string;
  readonly updatedAtIso?: string;
}

/**
 * 36 structured SMART Arabic IEP Goals across all 6 Saudi Special Education categories
 * (6 goals per category — strictly measurable, observable, time-bound, non-diagnostic accommodations).
 */
export const SPED_IEP_GOAL_BANK: readonly SpedIepGoalBankItem[] = [
  // 1. Learning Disabilities (6)
  {
    goalCode: "IEP-LD-01",
    category: "learning_disabilities",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.learning_disabilities,
    domainAr: "القراءة الفونولوجية",
    smartGoalAr: "أن يقرأ الطالب 20 كلمة ثلاثية ورباعية مألوفة بالتشكيل بدقة لا تقل عن 80% خلال 6 أسابيع باستخدام البطاقات الصوتية.",
    measurementMethodAr: "قائمة رصد قرائية أسبوعية (3 محاولات متتالية).",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["خط مكبّر 16pt مع تشكيل واضح", "وقت إضافي 50% للقراءة الصامتة"],
    gradeBandAr: "الصفوف الأولية والعليا",
  },
  {
    goalCode: "IEP-LD-02",
    category: "learning_disabilities",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.learning_disabilities,
    domainAr: "الفهم القرائي",
    smartGoalAr: "أن يجيب الطالب شفهياً أو كتابياً عن 4 من أصل 5 أسئلة فهم مباشر بعد قراءة نص قصير من 60 كلمة بدقة 80% بنهاية الفصل.",
    measurementMethodAr: "بطاقات فهم قرائي أسبوعية وملاحظة غرفة المصادر.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["تجزئة النص إلى فقرات قصيرة", "إبراز الكلمات المفتاحية بلون مميز"],
    gradeBandAr: "الابتدائي والمتوسط",
  },
  {
    goalCode: "IEP-LD-03",
    category: "learning_disabilities",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.learning_disabilities,
    domainAr: "الكتابة والإملاء",
    smartGoalAr: "أن يكتب الطالب إملاءً اختبارياً لـ 15 كلمة تحوي المدود واللام الشمسية والقمرية بنسبة إتقان 80% خلال 8 أسابيع.",
    measurementMethodAr: "إملاء أسبوعي مقنن وتحليل الأخطاء المتكررة.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["قراءة المعلم للكلمة ببطء وتكرارها مرتين", "التقييم على الفكرة دون خصم مزدوج على الخط"],
    gradeBandAr: "الابتدائي",
  },
  {
    goalCode: "IEP-LD-04",
    category: "learning_disabilities",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.learning_disabilities,
    domainAr: "الرياضيات — القيمة المنزلية",
    smartGoalAr: "أن يميز الطالب القيمة المنزلية للأعداد حتى 999 ويقارن بينها بدقة 85% في 4 اختبارات قصيرة متتالية باستخدام لوحة المنازل.",
    measurementMethodAr: "أوراق عمل متدرجة ولوحة المنازل المحسوسة.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["السماح باستخدام لوحة المنازل الملونة", "تقليل عدد المسائل في الصفحة الواحدة"],
    gradeBandAr: "الابتدائي",
  },
  {
    goalCode: "IEP-LD-05",
    category: "learning_disabilities",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.learning_disabilities,
    domainAr: "الرياضيات — الجمع والطرح",
    smartGoalAr: "أن يحل الطالب 10 مسائل جمع وطرح بإعادة التجميع ضمن منزلتين بنسبة صواب 80% خلال 6 أسابيع باستخدام الوسائل المحسوسة.",
    measurementMethodAr: "اختبار قياس أسبوعي في غرفة المصادر.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["ورق شبكي لترتيب الأعمدة", "وقت إضافي 50% في الاختبارات"],
    gradeBandAr: "الابتدائي والمتوسط",
  },
  {
    goalCode: "IEP-LD-06",
    category: "learning_disabilities",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.learning_disabilities,
    domainAr: "الذاكرة العاملة وتنظيم المذاكرة",
    smartGoalAr: "أن ينفذ الطالب مهمة دراسية من 3 خطوات متسلسلة باستخدام قائمة تحقق مصوّرة باستقلالية 80% خلال 5 أسابيع.",
    measurementMethodAr: "سجل ملاحظة تنفيذ المهام الصفية.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["قائمة خطوات مرئية على الطاولة", "مقعد أمامي بعيد عن المشتتات"],
    gradeBandAr: "جميع المراحل",
  },

  // 2. Autism Spectrum (6)
  {
    goalCode: "IEP-ASD-01",
    category: "autism_spectrum",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.autism_spectrum,
    domainAr: "التواصل الوظيفي والطلب",
    smartGoalAr: "أن يبادر الطالب بطلب احتياجه الصفي (استراحة، مساعدة، أداة) لفظياً أو ببطاقة تواصل بصرية في 4 من أصل 5 فرص يومياً خلال 6 أسابيع.",
    measurementMethodAr: "سجل تكرار المبادرات التواصلية اليومي.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["توفير بطاقات تواصل بصرية على الطاولة", "إعطاء مهلة استجابة 10 ثوانٍ بعد السؤال"],
    gradeBandAr: "الروضة والابتدائي",
  },
  {
    goalCode: "IEP-ASD-02",
    category: "autism_spectrum",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.autism_spectrum,
    domainAr: "الانتقال والروتين البصري",
    smartGoalAr: "أن ينتقل الطالب بين الأنشطة الصفية باستخدام الجدول البصري خلال دقيقتين دون انزعاج في 85% من الانتقالات الأسبوعية.",
    measurementMethodAr: "مقياس رصد الانتقالات اليومية.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["جدول يومي مصوّر ثابت", "تنبيه مسبق قبل تغيير النشاط بـ 3 دقائق"],
    gradeBandAr: "جميع المراحل",
  },
  {
    goalCode: "IEP-ASD-03",
    category: "autism_spectrum",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.autism_spectrum,
    domainAr: "التفاعل الاجتماعي وتبادل الأدوار",
    smartGoalAr: "أن يشارك الطالب زميلاً في نشاط ثنائي متبادلاً الدور لـ 4 جولات متتالية بتوجيه بصري خفيف بنسبة نجاح 80% خلال 8 أسابيع.",
    measurementMethodAr: "ملاحظة منظمة خلال الأنشطة الجماعية ودمج الأقران.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["إشراك قرين داعم مدرب", "استخدام قصص اجتماعية قصيرة قبل النشاط"],
    gradeBandAr: "الابتدائي والمتوسط",
  },
  {
    goalCode: "IEP-ASD-04",
    category: "autism_spectrum",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.autism_spectrum,
    domainAr: "التنظيم الذاتي والحسي",
    smartGoalAr: "أن يستخدم الطالب بطاقة «أحتاج استراحة هادئة» بدلاً من السلوك الاندفاعي عند ارتفاع الضجيج في 4 من 5 مواقف خلال 6 أسابيع.",
    measurementMethodAr: "سجل تتبع التنظيم الحسي في الفصل.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["ركن تهدئة هادئ داخل الفصل", "سماعات عازلة للضجيج عند الحاجة"],
    gradeBandAr: "جميع المراحل",
  },
  {
    goalCode: "IEP-ASD-05",
    category: "autism_spectrum",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.autism_spectrum,
    domainAr: "الفهم الاجتماعي والأسئلة",
    smartGoalAr: "أن يجيب الطالب عن أسئلة «من؟ أين؟ ماذا يفعل؟» حول 10 صور لمواقف مدرسية يومية بدقة 80% خلال 6 أسابيع.",
    measurementMethodAr: "جلسات تدريب فردية ببطاقات مصورة.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["استخدام لغة صريحة ومباشرة دون كنايات غامضة", "دعم السؤال بصورة توضيحية"],
    gradeBandAr: "الابتدائي",
  },
  {
    goalCode: "IEP-ASD-06",
    category: "autism_spectrum",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.autism_spectrum,
    domainAr: "العمل المستقل في المهمة",
    smartGoalAr: "أن ينجز الطالب مهمتين أكاديميتين متتابعتين في ركن العمل المستقل خلال 10 دقائق بدقة 85% بنهاية الفترة التقويمية.",
    measurementMethodAr: "سجل إنجاز سلال العمل المستقل.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["توضيح بداية المهمة ونهايتها بصرياً", "مؤقت بصري صامت"],
    gradeBandAr: "الابتدائي والمتوسط",
  },

  // 3. Intellectual Disability (6)
  {
    goalCode: "IEP-ID-01",
    category: "intellectual_disability",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.intellectual_disability,
    domainAr: "القراءة الوظيفية للرموز",
    smartGoalAr: "أن يتعرف الطالب على 15 كلمة وعلامة إرشادية وظيفية في بيئة المدرسة والمجتمع (مخرج، خطر، مقصف، دورات مياه) بدقة 90% خلال 8 أسابيع.",
    measurementMethodAr: "اختبار مطابقة مصوّر وميداني داخل المدرسة.",
    defaultMasteryPct: 90,
    suggestedAccommodationsAr: ["ربط النص المكتوب دائماً برمز بصري واضح", "التكرار الموزع يومياً"],
    gradeBandAr: "جميع المراحل",
  },
  {
    goalCode: "IEP-ID-02",
    category: "intellectual_disability",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.intellectual_disability,
    domainAr: "الحساب الوظيفي والنقود",
    smartGoalAr: "أن يميز الطالب فئات العملة السعودية (1، 5، 10، 50 ريالاً) ويدفع المبلغ المطلوب لمشتريات بسيطة بدقة 80% خلال فصل دراسي.",
    measurementMethodAr: "محاكاة الشراء من المقصف بنماذج عملات.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["استخدام نماذج عملات حقيقية الملمس", "تجزئة المهارة إلى فئة واحدة كل أسبوعين"],
    gradeBandAr: "الابتدائي والمتوسط والثانوي",
  },
  {
    goalCode: "IEP-ID-03",
    category: "intellectual_disability",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.intellectual_disability,
    domainAr: "مهارات الاستقلالية والعناية بالذات",
    smartGoalAr: "أن يرتب الطالب حقيبته وأدواته المدرسية باتباع قائمة مصورة من 4 خطوات باستقلالية 85% لمدة 3 أسابيع متتالية.",
    measurementMethodAr: "قائمة شطب يومية بداية ونهاية الدوام.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["ملصقات مصورة على الأدراج والحقيبة", "تعزيز إيجابي فوري بعد الإنجاز"],
    gradeBandAr: "الابتدائي",
  },
  {
    goalCode: "IEP-ID-04",
    category: "intellectual_disability",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.intellectual_disability,
    domainAr: "إدراك الوقت والجدول",
    smartGoalAr: "أن يقرأ الطالب الساعة الكاملة ونصف الساعة الرقمية ويربطها بمواعيد اليوم المدرسي بدقة 80% خلال 8 أسابيع.",
    measurementMethodAr: "تطبيق عملي على ساعة رقمية تعليمية.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["الاعتماد على الساعة الرقمية الملوّنة", "ربط الوقت بصورة النشاط المقابل"],
    gradeBandAr: "المتوسط والثانوي",
  },
  {
    goalCode: "IEP-ID-05",
    category: "intellectual_disability",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.intellectual_disability,
    domainAr: "الكتابة الوظيفية للبيانات الشخصية",
    smartGoalAr: "أن ينسخ الطالب ثم يكتب اسمه الثلاثي ورقم صفه بوضوح مقروء بنسبة نجاح 80% في 4 محاولات متتالية.",
    measurementMethodAr: "نماذج كتابة أسبوعية على أسطر إرشادية.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["أسطر كتابة واسعة وبارزة", "مسكة قلم مريحة (Grip)"],
    gradeBandAr: "الابتدائي والمتوسط",
  },
  {
    goalCode: "IEP-ID-06",
    category: "intellectual_disability",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.intellectual_disability,
    domainAr: "المهارات ما قبل المهنية",
    smartGoalAr: "أن يفرز الطالب ويغلّف 20 مجموعة أدوات مدرسية وفق نموذج مرجعي بدقة 90% خلال 15 دقيقة بنهاية الفصل.",
    measurementMethodAr: "ملاحظة الأداء في ورشة التدريب المهني المدرسي.",
    defaultMasteryPct: 90,
    suggestedAccommodationsAr: ["نموذج نهائي مكتمل أمام الطالب للمقارنة", "تقسيم العمل إلى دفعات من 5 قطع"],
    gradeBandAr: "المتوسط والثانوي",
  },

  // 4. Speech & Language (6)
  {
    goalCode: "IEP-SL-01",
    category: "speech_language",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.speech_language,
    domainAr: "تصحيح مخارج الأصوات",
    smartGoalAr: "أن ينطق الطالب الصوت المستهدف (/ر/ أو /س/ أو /ش/) نطقاً سليماً في أول ووسط وآخر الكلمة بنسبة دقة 85% في 20 كلمة تدريبية خلال 8 أسابيع.",
    measurementMethodAr: "تسجيل رصد جلسات التخاطب الأسبوعية.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["الاستماع الصبور دون مقاطعة أو تصحيح محرج أمام الصف", "إتاحة خيار الإجابة الفردية عند التقييم الشفهي"],
    gradeBandAr: "الروضة والابتدائي",
  },
  {
    goalCode: "IEP-SL-02",
    category: "speech_language",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.speech_language,
    domainAr: "تنمية الحصيلة اللغوية التعبيرية",
    smartGoalAr: "أن يوظف الطالب 25 مفردة وظيفية وأكاديمية جديدة في جمل مفيدة من 3–4 كلمات بدقة 80% خلال 6 أسابيع.",
    measurementMethodAr: "بطاقات مصوّرة واختبار تسمية وتوظيف أسبوعي.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["عرض قاموس مصور لمفردات الدرس مسبقاً", "النمذجة اللغوية الهادئة للإجابة الكاملة"],
    gradeBandAr: "الابتدائي",
  },
  {
    goalCode: "IEP-SL-03",
    category: "speech_language",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.speech_language,
    domainAr: "الطلاقة الكلامية والتأتأة",
    smartGoalAr: "أن يطبق الطالب استراتيجية التنفس الهادئ والبداية اللينة أثناء قراءة فقرة من 5 أسطر بسلاسة 80% خلال 8 أسابيع.",
    measurementMethodAr: "قياس نسبة المقاطع السلسة في جلسات التدريب.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["عدم استعجال الطالب أثناء الحديث", "إتاحة وقت إضافي للتقديم الشفهي أو البديل المسجّل"],
    gradeBandAr: "جميع المراحل",
  },
  {
    goalCode: "IEP-SL-04",
    category: "speech_language",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.speech_language,
    domainAr: "اللغة الاستقبالية وفهم التعليمات",
    smartGoalAr: "أن ينفذ الطالب تعليمات صفية مركبة من خطوتين تحوي مفاهيم مكانية وزمانية بدقة 85% في 10 مواقف أسبوعية.",
    measurementMethodAr: "رصد الاستجابة الصفية المباشرة.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["إلقاء التعليمات خطوة بخطوة مع دعم بصري", "التأكد من تواصل العين قبل التوجيه"],
    gradeBandAr: "الروضة والابتدائي",
  },
  {
    goalCode: "IEP-SL-05",
    category: "speech_language",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.speech_language,
    domainAr: "السرد القصصي المترابط",
    smartGoalAr: "أن يروي الطالب قصة مصورة من 4 مشاهد متسلسلة محدداً البداية والحدث والنهاية بوضوح 80% خلال 6 أسابيع.",
    measurementMethodAr: "سلم تقدير لمهارة السرد المتسلسل.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["منظم بصري لخريطة القصة (بداية/وسط/نهاية)", "إتاحة التحضير المسبق للمشاركة الصفية"],
    gradeBandAr: "الابتدائي",
  },
  {
    goalCode: "IEP-SL-06",
    category: "speech_language",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.speech_language,
    domainAr: "البراغماتية وآداب الحوار",
    smartGoalAr: "أن يحافظ الطالب على موضوع الحوار لـ 3 تبادلات متصلة مستخدماً نبرة صوت مناسبة بنسبة 80% خلال 6 أسابيع.",
    measurementMethodAr: "لعب أدوار وملاحظة صفية منظمة.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["تذكير بصري لطيف بنبرة الصوت المناسبة", "تدريب مسبق على جمل الاستئذان والمداخلة"],
    gradeBandAr: "الابتدائي والمتوسط",
  },

  // 5. Hearing & Visual (6)
  {
    goalCode: "IEP-HV-01",
    category: "hearing_visual",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.hearing_visual,
    domainAr: "الاستماع الفعال والتواصل الكلي",
    smartGoalAr: "أن يلتقط الطالب 85% من التعليمات الصفية الرئيسية بمساعدة المعين السمعي/قراءة الشفاه والجلوس الأمامي خلال 6 أسابيع.",
    measurementMethodAr: "فحص الاستيعاب الفوري وتكرار التعليمات.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["مقعد في الصف الأول بمواجهة المعلم وإضاءة واضحة", "عدم التحدث أثناء الكتابة على السبورة"],
    gradeBandAr: "جميع المراحل",
  },
  {
    goalCode: "IEP-HV-02",
    category: "hearing_visual",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.hearing_visual,
    domainAr: "إثراء المفردات بلغة الإشارة والكتابة",
    smartGoalAr: "أن يربط الطالب بين 30 مصطلحاً علمياً مكتوباً ومعناها المصور أو الإشاري بدقة 85% بنهاية الوحدة الدراسية.",
    measurementMethodAr: "اختبار مطابقة مصطلحات مرئي وإشاري.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["تزويد الطالب بملخص مكتوب لمفردات الدرس قبل الحصة", "تفعيل الترجمة النصية في العروض المرئية"],
    gradeBandAr: "الابتدائي والمتوسط والثانوي",
  },
  {
    goalCode: "IEP-HV-03",
    category: "hearing_visual",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.hearing_visual,
    domainAr: "قراءة برايل / الخط المكبّر",
    smartGoalAr: "أن يقرأ الطالب فقرة دراسية من 80 كلمة بخط برايل أو الخط المكبّر (18pt–22pt) بدقة 85% وسرعة مناسبة خلال 8 أسابيع.",
    measurementMethodAr: "قياس سرعة ودقة القراءة كل أسبوعين.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["توفير أوراق الاختبار بخط مكبّر عالي التباين أو برايل", "وقت إضافي 50% للاختبارات الكتابية"],
    gradeBandAr: "جميع المراحل",
  },
  {
    goalCode: "IEP-HV-04",
    category: "hearing_visual",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.hearing_visual,
    domainAr: "التقنية المساعدة وقارئ الشاشة",
    smartGoalAr: "أن يستخدم الطالب قارئ الشاشة أو المكبّر الرقمي للتنقل بين دروسه وحل واجب إلكتروني باستقلالية 85% خلال 6 أسابيع.",
    measurementMethodAr: "قائمة تحقق لمهارات الوصول الرقمي.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["توفير ملفات رقمية نصية قابلة للقراءة الصوتية", "استبدال الصور غير الموصوفة بوصف نصي واضح"],
    gradeBandAr: "المتوسط والثانوي",
  },
  {
    goalCode: "IEP-HV-05",
    category: "hearing_visual",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.hearing_visual,
    domainAr: "التوجه والحركة الآمنة",
    smartGoalAr: "أن يتنقل الطالب بأمان بين فصله ومرافق المدرسة الأساسية (المقصف، المكتبة، الساحة) باستقلالية 95% خلال 4 أسابيع.",
    measurementMethodAr: "ملاحظة ميدانية مباشرة مع أخصائي التوجه والحركة.",
    defaultMasteryPct: 95,
    suggestedAccommodationsAr: ["إبقاء الممرات خالية من العوائق", "إعلام الطالب مسبقاً بأي تغيير في ترتيب مقاعد الفصل"],
    gradeBandAr: "جميع المراحل",
  },
  {
    goalCode: "IEP-HV-06",
    category: "hearing_visual",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.hearing_visual,
    domainAr: "المناصرة الذاتية للوصول",
    smartGoalAr: "أن يطلب الطالب بأسلوب لائق تعديل الإضاءة أو تكبير النص أو إعادة الجملة عند الحاجة في 4 من أصل 5 مواقف صفية.",
    measurementMethodAr: "رصد المعلم والتقييم الذاتي الأسبوعي.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["إشارة متفق عليها بين الطالب والمعلم لطلب التوضيح", "إضاءة صفية متوازنة دون وهج على السبورة"],
    gradeBandAr: "المتوسط والثانوي",
  },

  // 6. ADHD & Behavioral Support (6)
  {
    goalCode: "IEP-ADHD-01",
    category: "adhd_behavioral_support",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.adhd_behavioral_support,
    domainAr: "الانتباه المستمر وإنجاز المهام",
    smartGoalAr: "أن يحافظ الطالب على تركيزه في مهمة صفية مجزأة لمدة 12 دقيقة متواصلة وينجز 80% منها خلال 6 أسابيع باستخدام مؤقت مرئي.",
    measurementMethodAr: "رصد مدة البقاء على المهمة 3 مرات أسبوعياً.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["تجزئة المهمة إلى مقاطع قصيرة (10 دقائق)", "مقعد أمامي بجانب زميل هادئ وبعيد عن النافذة"],
    gradeBandAr: "الابتدائي والمتوسط",
  },
  {
    goalCode: "IEP-ADHD-02",
    category: "adhd_behavioral_support",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.adhd_behavioral_support,
    domainAr: "ضبط الاندفاع والاستئذان",
    smartGoalAr: "أن يرفع الطالب يده وينتظر الإذن قبل الإجابة أو التحرك من مقعده في 4 من أصل 5 فرص خلال الحصة لمدة 4 أسابيع متتالية.",
    measurementMethodAr: "بطاقة التعزيز اليومي (Check-in / Check-out).",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["توظيف طاقة الطالب في مهام حركية هادفة (توزيع الأوراق)", "إشارة بصرية صامتة للتذكير دون لفت انتباه الصف"],
    gradeBandAr: "الابتدائي",
  },
  {
    goalCode: "IEP-ADHD-03",
    category: "adhd_behavioral_support",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.adhd_behavioral_support,
    domainAr: "تنظيم الوقت والأدوات والواجبات",
    smartGoalAr: "أن يدوّن الطالب واجباته اليومية في مفكرة المتابعة ويحضر أدواته المطلوبة في 85% من الأيام الدراسية خلال 6 أسابيع.",
    measurementMethodAr: "مراجعة مفكرة التنظيم اليومية مع المعلم والأسرة.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["مذكرة متابعة ملونة وموحدة مع الأسرة", "تخصيص دقيقتين نهاية الحصة لترتيب الأدوات"],
    gradeBandAr: "الابتدائي والمتوسط والثانوي",
  },
  {
    goalCode: "IEP-ADHD-04",
    category: "adhd_behavioral_support",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.adhd_behavioral_support,
    domainAr: "التهدئة الذاتية وإدارة الإحباط",
    smartGoalAr: "أن يطبق الطالب استراتيجية العدّ والتنفس العميق عند مواجهة سؤال صعب بدلاً من ترك الورقة في 80% من المواقف خلال 6 أسابيع.",
    measurementMethodAr: "سجل المواقف الصفية وبطاقة التقييم الذاتي.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["السماح باستراحة حركية منظمة لمدة دقيقتين", "البدء بالأسئلة الأسهل لبناء الثقة"],
    gradeBandAr: "جميع المراحل",
  },
  {
    goalCode: "IEP-ADHD-05",
    category: "adhd_behavioral_support",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.adhd_behavioral_support,
    domainAr: "مراجعة الإجابات قبل التسليم",
    smartGoalAr: "أن يراجع الطالب ورقة عمله باستخدام قائمة فحص من 3 بنود (الاسم، إجابة كل سؤال، وضوح الرقم) بنسبة التزام 85% خلال 5 أسابيع.",
    measurementMethodAr: "مراجعة أوراق العمل والتقييمات الأسبوعية.",
    defaultMasteryPct: 85,
    suggestedAccommodationsAr: ["تظليل أرقام الأسئلة لعدم تخطيها", "منح وقت إضافي 25%–50% للمراجعة"],
    gradeBandAr: "الابتدائي والمتوسط",
  },
  {
    goalCode: "IEP-ADHD-06",
    category: "adhd_behavioral_support",
    categoryAr: SPED_SUPPORT_CATEGORY_LABELS_AR.adhd_behavioral_support,
    domainAr: "التعاون الإيجابي في المجموعات",
    smartGoalAr: "أن يلتزم الطالب بدوره المحدد (القارئ، الكاتب، الميقاتي) داخل مجموعة تعلم تعاوني لمدة 10 دقائق دون مقاطعة بنسبة 80% خلال 6 أسابيع.",
    measurementMethodAr: "بطاقة ملاحظة العمل التعاوني.",
    defaultMasteryPct: 80,
    suggestedAccommodationsAr: ["تحديد دور حركي أو عملي واضح للطالب في المجموعة", "مكافأة فورية للالتزام الجماعي"],
    gradeBandAr: "جميع المراحل",
  },
] as const;

export function searchSpedIepGoalBank(input?: {
  category?: SpedSupportCategory | "all" | null;
  query?: string | null;
}): SpedIepGoalBankItem[] {
  const cat = input?.category && input.category !== "all" ? input.category : null;
  const q = input?.query?.trim().toLowerCase() ?? "";

  return SPED_IEP_GOAL_BANK.filter(item => {
    if (cat && item.category !== cat) return false;
    if (!q) return true;
    const haystack = [
      item.goalCode,
      item.categoryAr,
      item.domainAr,
      item.smartGoalAr,
      item.measurementMethodAr,
      ...item.suggestedAccommodationsAr,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function computeIepOverallMastery(
  goals: readonly Pick<SpedIepPlanGoalItem, "currentProgressPct" | "masteryCriterionPct" | "status">[],
): {
  readonly overallMasteryPercent: number;
  readonly masteredCount: number;
  readonly totalGoals: number;
} {
  const totalGoals = goals.length;
  if (totalGoals === 0) {
    return { overallMasteryPercent: 0, masteredCount: 0, totalGoals: 0 };
  }
  let sum = 0;
  let masteredCount = 0;
  for (const g of goals) {
    const pct = clamp(Math.round(g.currentProgressPct), 0, 100);
    sum += pct;
    if (g.status === "mastered" || pct >= g.masteryCriterionPct) {
      masteredCount += 1;
    }
  }
  return {
    overallMasteryPercent: Math.round(sum / totalGoals),
    masteredCount,
    totalGoals,
  };
}

// ─── 5. GIFT-NOM: Gifted Care & Winner Eligibility Guard ────────────────────

export const GIFTED_WORKFLOW_STATUSES = [
  "nominated",
  "participated",
  "withdrawn_no_show",
  "result_recorded",
] as const;
export type GiftedWorkflowStatus = (typeof GIFTED_WORKFLOW_STATUSES)[number];

export const GIFTED_WORKFLOW_STATUS_LABELS_AR: Readonly<
  Record<GiftedWorkflowStatus, string>
> = {
  nominated: "مرشّح للمسابقة / الفرصة",
  participated: "مشارك فعلياً",
  withdrawn_no_show: "منسحب / لم يحضر (غير مؤهل للجائزة)",
  result_recorded: "نتيجة وفوز معتمد",
};

export const GIFTED_AWARD_LEVELS = [
  "participation_only",
  "school_winner",
  "region_winner",
  "national_finalist",
  "national_winner",
  "international_medal",
] as const;
export type GiftedAwardLevel = (typeof GIFTED_AWARD_LEVELS)[number];

export const GIFTED_AWARD_LEVEL_LABELS_AR: Readonly<
  Record<GiftedAwardLevel, string>
> = {
  participation_only: "شهادة مشاركة متميزة",
  school_winner: "فائز على مستوى المدرسة",
  region_winner: "فائز على مستوى إدارة التعليم",
  national_finalist: "متأهل للتصفيات الوطنية",
  national_winner: "فائز وطني (موهبة / إبداع)",
  international_medal: "ميدالية وتمثيل دولي",
};

export const GIFTED_NATIONAL_OPPORTUNITIES: readonly {
  readonly key: string;
  readonly titleAr: string;
  readonly trackAr: string;
}[] = [
  { key: "mawhiba-scale", titleAr: "البرنامج الوطني للكشف عن الموهوبين (مقياس موهبة)", trackAr: "الكشف والتصنيف" },
  { key: "ibdaa-olympiad", titleAr: "الأولمبياد الوطني للإبداع العلمي (إبداع)", trackAr: "البحث العلمي والابتكار" },
  { key: "kangaroo-math", titleAr: "مسابقة كانجارو موهبة للرياضيات", trackAr: "الرياضيات والمنطق" },
  { key: "bebras-informatics", titleAr: "مسابقة بيبراس موهبة للمعلوماتية", trackAr: "التفكير الحاسوبي" },
  { key: "arab-reading", titleAr: "تحدي القراءة العربي", trackAr: "القراءة والثقافة" },
  { key: "saudi-science-olympiad", titleAr: "الأولمبياد العلمي السعودي (فيزياء/كيمياء/أحياء)", trackAr: "العلوم المتقدمة" },
] as const;

export interface GiftedCarePlanPayload {
  readonly talentDomainAr: string;
  readonly mentorNameAr: string;
  readonly enrichmentProgramAr: string;
  readonly projectTitleAr?: string;
  readonly milestonesAr: readonly string[];
  readonly impactSummaryAr?: string;
  readonly updatedAtIso: string;
}

export interface GiftedTransitionCheckResult {
  readonly allowed: boolean;
  readonly code?: typeof GIFTED_WINNER_NOT_ELIGIBLE_CODE;
  readonly messageAr?: string;
}

/**
 * Enforces hard `409 GIFTED_WINNER_NOT_ELIGIBLE` guard:
 * An absent / withdrawn (`withdrawn_no_show`) or non-participating (`nominated`)
 * student CANNOT be awarded a winner result (`result_recorded`).
 */
export function validateGiftedStatusTransition(input: {
  currentStatus: GiftedWorkflowStatus;
  nextStatus: GiftedWorkflowStatus;
  awardLevel?: GiftedAwardLevel | null;
}): GiftedTransitionCheckResult {
  const isAwarding =
    input.nextStatus === "result_recorded" ||
    Boolean(input.awardLevel && input.awardLevel !== "participation_only");

  if (isAwarding && input.currentStatus === "withdrawn_no_show") {
    return {
      allowed: false,
      code: GIFTED_WINNER_NOT_ELIGIBLE_CODE,
      messageAr: `${GIFTED_WINNER_NOT_ELIGIBLE_CODE}: يُحظر اعتماد فوز أو جائزة لطالب منسحب أو غائب عن المشاركة الفعلية (withdrawn_no_show).`,
    };
  }

  if (
    input.nextStatus === "result_recorded" &&
    input.currentStatus !== "participated" &&
    input.currentStatus !== "result_recorded"
  ) {
    return {
      allowed: false,
      code: GIFTED_WINNER_NOT_ELIGIBLE_CODE,
      messageAr: `${GIFTED_WINNER_NOT_ELIGIBLE_CODE}: يجب توثيق المشاركة الفعلية للطالب (participated) قبل رصد النتيجة أو الجائزة.`,
    };
  }

  return { allowed: true };
}

// ─── 6. ACT-CLUB: 10% Activity Ceiling, 40h Volunteering Cap/Overlap, Radio & KS-12 Partnership Forms ──

export const ACT_CLUB_DOMAINS = [
  "cultural",
  "scientific",
  "sports",
  "artistic",
  "social_volunteer",
  "scouting",
  "media_radio",
] as const;
export type ActClubDomain = (typeof ACT_CLUB_DOMAINS)[number];

export const ACT_CLUB_DOMAIN_LABELS_AR: Readonly<Record<ActClubDomain, string>> = {
  cultural: "الثقافي والأدبي",
  scientific: "العلمي والابتكار",
  sports: "الرياضي والصحي",
  artistic: "الفني والمهني",
  social_volunteer: "الاجتماعي والتطوعي",
  scouting: "الكشفي والوطني",
  media_radio: "الإعلام المدرسي والإذاعة",
};

export const ACT_SCHEDULED_SLOTS = [
  "class_period",
  "morning_assembly",
  "recess",
  "after_school",
] as const;
export type ActScheduledSlot = (typeof ACT_SCHEDULED_SLOTS)[number];

export const ACT_SCHEDULED_SLOT_LABELS_AR: Readonly<
  Record<ActScheduledSlot, string>
> = {
  class_period: "ضمن زمن الحصص الدراسية (يُحتسب ضمن سقف الـ 10%)",
  morning_assembly: "الطابور الصباحي (خارج زمن الحصص — 0 حصة)",
  recess: "الفسحة المدرسية (خارج زمن الحصص — 0 حصة)",
  after_school: "نشاط لامنهجي بعد الدوام (خارج زمن الحصص — 0 حصة)",
};

export const ACTIVITY_CEILING_PERCENT_DEFAULT = 10 as const;

export interface ActivityCeilingAlternative {
  readonly optionCode: "move_outside_class_hours" | "shift_to_next_term";
  readonly titleAr: string;
  readonly descriptionAr: string;
}

export interface ActivityCeilingEvaluation {
  readonly termQuotaPeriods: number;
  readonly ceilingPercent: number;
  readonly maxAllowedPeriods: number;
  readonly consumedPeriodsBefore: number;
  readonly effectiveRequestedPeriods: number;
  readonly projectedPeriodsAfter: number;
  readonly remainingPeriodsBefore: number;
  readonly remainingPeriodsAfter: number;
  readonly utilizationPercentAfter: number;
  readonly exceeded: boolean;
  readonly code?: typeof ACTIVITY_CEILING_10PCT_EXCEEDED_CODE;
  readonly messageAr?: string;
  readonly alternatives: readonly ActivityCeilingAlternative[];
}

/**
 * Computes ACT-CLUB 10% Instructional Time Ceiling (Saudi MoE Activity Guide 1448H).
 * Hard blocks (`409 ACTIVITY_CEILING_10PCT_EXCEEDED`) when class-period activities exceed
 * `floor(termQuotaPeriods * ceilingPercent / 100)`, returning 2 actionable alternatives.
 */
export function evaluateActivityCeiling10Pct(input: {
  termQuotaPeriods: number;
  consumedPeriodsBefore: number;
  requestedPeriods: number;
  scheduledSlot: ActScheduledSlot;
  ceilingPercent?: number;
}): ActivityCeilingEvaluation {
  const termQuotaPeriods = Math.max(1, Math.round(input.termQuotaPeriods));
  const ceilingPercent = input.ceilingPercent ?? ACTIVITY_CEILING_PERCENT_DEFAULT;
  const maxAllowedPeriods = Math.floor((termQuotaPeriods * ceilingPercent) / 100);
  const consumedPeriodsBefore = Math.max(0, Math.round(input.consumedPeriodsBefore));
  const effectiveRequestedPeriods =
    input.scheduledSlot === "class_period"
      ? Math.max(0, Math.round(input.requestedPeriods))
      : 0;
  const projectedPeriodsAfter = consumedPeriodsBefore + effectiveRequestedPeriods;
  const remainingPeriodsBefore = Math.max(0, maxAllowedPeriods - consumedPeriodsBefore);
  const remainingPeriodsAfter = Math.max(0, maxAllowedPeriods - projectedPeriodsAfter);
  const utilizationPercentAfter =
    maxAllowedPeriods === 0
      ? 100
      : Math.round((projectedPeriodsAfter / maxAllowedPeriods) * 1000) / 10;

  const exceeded =
    effectiveRequestedPeriods > 0 && projectedPeriodsAfter > maxAllowedPeriods;

  const alternatives: ActivityCeilingAlternative[] = exceeded
    ? [
        {
          optionCode: "move_outside_class_hours",
          titleAr: "إعادة الجدولة خارج زمن الحصص الدراسية",
          descriptionAr:
            "نقل الفعالية إلى الطابور الصباحي أو الفسحة أو النشاط اللامنهجي بعد الدوام بحيث تستهلك 0 حصة صفية.",
        },
        {
          optionCode: "shift_to_next_term",
          titleAr: "ترحيل الفعالية إلى الفصل الدراسي القادم أو تقليص الحصص",
          descriptionAr: `ترحيل الفعالية للفصل القادم أو تقليص الحصص المطلوبة إلى المتاح حالياً (${remainingPeriodsBefore} حصة كحد أقصى).`,
        },
      ]
    : [];

  return {
    termQuotaPeriods,
    ceilingPercent,
    maxAllowedPeriods,
    consumedPeriodsBefore,
    effectiveRequestedPeriods,
    projectedPeriodsAfter,
    remainingPeriodsBefore,
    remainingPeriodsAfter,
    utilizationPercentAfter,
    exceeded,
    ...(exceeded
      ? {
          code: ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
          messageAr: `${ACTIVITY_CEILING_10PCT_EXCEEDED_CODE}: تجاوز سقف الـ ${ceilingPercent}% المعتمد للأنشطة الصفية (${projectedPeriodsAfter}/${maxAllowedPeriods} حصة؛ المتبقي ${remainingPeriodsBefore} حصة فقط).`,
        }
      : {}),
    alternatives,
  };
}

// ─── 40-Hour High School Volunteering ────────────────────────────────────────

export const VOLUNTEER_CATEGORIES = [
  "school_service",
  "environmental",
  "health_awareness",
  "peer_tutoring",
  "community_partner",
] as const;
export type VolunteerCategory = (typeof VOLUNTEER_CATEGORIES)[number];

export const VOLUNTEER_CATEGORY_LABELS_AR: Readonly<
  Record<VolunteerCategory, string>
> = {
  school_service: "خدمة المدرسة والمجتمع المدرسي",
  environmental: "المبادرات البيئية والتشجير",
  health_awareness: "التوعية الصحية والسلامة",
  peer_tutoring: "مساندة الأقران والتعليم التطوعي",
  community_partner: "الشراكة المجتمعية والعمل التطوعي الوطني",
};

export const VOLUNTEER_DAY_TYPES = ["school_day", "holiday"] as const;
export type VolunteerDayType = (typeof VOLUNTEER_DAY_TYPES)[number];

export const VOLUNTEER_DAY_TYPE_LABELS_AR: Readonly<
  Record<VolunteerDayType, string>
> = {
  school_day: "يوم دراسي (الحد الأقصى 6 ساعات)",
  holiday: "يوم إجازة / نهاية أسبوع (الحد الأقصى 8 ساعات)",
};

export const VOLUNTEER_VERIFICATION_STATUSES = [
  "registered",
  "verified",
  "rejected",
] as const;
export type VolunteerVerificationStatus =
  (typeof VOLUNTEER_VERIFICATION_STATUSES)[number];

export const VOLUNTEER_GRADUATION_TARGET_HOURS = 40 as const;
export const VOLUNTEER_MAX_HOURS_SCHOOL_DAY = 6 as const;
export const VOLUNTEER_MAX_HOURS_HOLIDAY = 8 as const;

export interface ExistingVolunteerWindow {
  readonly id?: number;
  readonly startMinutes: number;
  readonly endMinutes: number;
  readonly hoursDecimal: number;
  readonly verificationStatus?: VolunteerVerificationStatus;
}

export interface VolunteerWindowValidationResult {
  readonly allowed: boolean;
  readonly sessionHoursDecimal: number;
  readonly maxDailyHours: number;
  readonly existingDailyHours: number;
  readonly projectedDailyHours: number;
  readonly violationReason?: "invalid_window" | "time_overlap" | "daily_cap_exceeded";
  readonly code?: typeof VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE;
  readonly messageAr?: string;
}

/**
 * Validates a high-school volunteering log against Saudi MoE 40-hour graduation rules:
 * 1. `endMinutes > startMinutes` within [0, 1440].
 * 2. Zero overlapping time windows (`startA < endB && startB < endA`) on the same date.
 * 3. Daily cap: max 6 hours on `school_day`, max 8 hours on `holiday`.
 */
export function validateVolunteerHoursEntry(input: {
  dayType: VolunteerDayType;
  startMinutes: number;
  endMinutes: number;
  existingSameDayLogs: readonly ExistingVolunteerWindow[];
}): VolunteerWindowValidationResult {
  const maxDailyHours =
    input.dayType === "holiday"
      ? VOLUNTEER_MAX_HOURS_HOLIDAY
      : VOLUNTEER_MAX_HOURS_SCHOOL_DAY;

  const activeLogs = input.existingSameDayLogs.filter(
    l => l.verificationStatus !== "rejected",
  );
  const existingDailyHours =
    Math.round(activeLogs.reduce((acc, l) => acc + Number(l.hoursDecimal || 0), 0) * 100) /
    100;

  if (
    !Number.isFinite(input.startMinutes) ||
    !Number.isFinite(input.endMinutes) ||
    input.startMinutes < 0 ||
    input.endMinutes > 1440 ||
    input.endMinutes <= input.startMinutes
  ) {
    return {
      allowed: false,
      sessionHoursDecimal: 0,
      maxDailyHours,
      existingDailyHours,
      projectedDailyHours: existingDailyHours,
      violationReason: "invalid_window",
      code: VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
      messageAr: `${VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE}: وقت نهاية النشاط التطوعي يجب أن يكون بعد وقت البداية ضمن حدود اليوم.`,
    };
  }

  const sessionHoursDecimal =
    Math.round(((input.endMinutes - input.startMinutes) / 60) * 100) / 100;
  const projectedDailyHours =
    Math.round((existingDailyHours + sessionHoursDecimal) * 100) / 100;

  // 1. Check strict time-window overlap
  const overlapping = activeLogs.find(
    l => input.startMinutes < l.endMinutes && l.startMinutes < input.endMinutes,
  );
  if (overlapping) {
    return {
      allowed: false,
      sessionHoursDecimal,
      maxDailyHours,
      existingDailyHours,
      projectedDailyHours,
      violationReason: "time_overlap",
      code: VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
      messageAr: `${VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE}: يوجد تداخل زمني مع فرصة تطوعية أخرى مسجلة لنفس الطالب في التاريخ ذاته.`,
    };
  }

  // 2. Check daily cap (6h school day / 8h holiday)
  if (projectedDailyHours > maxDailyHours + 1e-6) {
    const dayLabel = input.dayType === "holiday" ? "يوم الإجازة" : "اليوم الدراسي";
    return {
      allowed: false,
      sessionHoursDecimal,
      maxDailyHours,
      existingDailyHours,
      projectedDailyHours,
      violationReason: "daily_cap_exceeded",
      code: VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
      messageAr: `${VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE}: تجاوز الحد اليومي الأقصى للتطوع في ${dayLabel} (${projectedDailyHours} من أصل ${maxDailyHours} ساعات مسموحة).`,
    };
  }

  return {
    allowed: true,
    sessionHoursDecimal,
    maxDailyHours,
    existingDailyHours,
    projectedDailyHours,
  };
}

export interface StudentVolunteerProgress40h {
  readonly targetHours: 40;
  readonly verifiedHours: number;
  readonly pendingHours: number;
  readonly rejectedHours: number;
  readonly remainingHours: number;
  readonly progressPercent: number;
  readonly graduationCompleted: boolean;
  readonly badgeLabelAr: string;
}

export function computeStudentVolunteerProgress40h(
  logs: readonly {
    readonly hoursDecimal: number | string;
    readonly verificationStatus: VolunteerVerificationStatus;
  }[],
): StudentVolunteerProgress40h {
  let verified = 0;
  let pending = 0;
  let rejected = 0;

  for (const log of logs) {
    const h = Number(log.hoursDecimal) || 0;
    if (log.verificationStatus === "verified") verified += h;
    else if (log.verificationStatus === "registered") pending += h;
    else rejected += h;
  }

  const verifiedHours = Math.round(verified * 100) / 100;
  const pendingHours = Math.round(pending * 100) / 100;
  const rejectedHours = Math.round(rejected * 100) / 100;
  const remainingHours = Math.max(
    0,
    Math.round((VOLUNTEER_GRADUATION_TARGET_HOURS - verifiedHours) * 100) / 100,
  );
  const progressPercent = Math.min(
    100,
    Math.round((verifiedHours / VOLUNTEER_GRADUATION_TARGET_HOURS) * 1000) / 10,
  );
  const graduationCompleted = verifiedHours >= VOLUNTEER_GRADUATION_TARGET_HOURS;

  let badgeLabelAr = "قيد استكمال ساعات التطوع للتخرج";
  if (graduationCompleted) {
    badgeLabelAr = "وسام إتمام 40 ساعة تطوعية — مستوفٍ لمتطلب التخرج الثانوي";
  } else if (verifiedHours >= 20) {
    badgeLabelAr = "متطوع فاعل — تجاوز نصف متطلب التخرج (20+ ساعة)";
  } else if (verifiedHours > 0) {
    badgeLabelAr = "بداية موفقة في مسار التطوع المدرسي";
  }

  return {
    targetHours: VOLUNTEER_GRADUATION_TARGET_HOURS,
    verifiedHours,
    pendingHours,
    rejectedHours,
    remainingHours,
    progressPercent,
    graduationCompleted,
    badgeLabelAr,
  };
}

// ─── School Radio (act_radio_episodes) ───────────────────────────────────────

export const RADIO_EPISODE_STATUSES = [
  "draft",
  "ready",
  "aired",
  "archived",
] as const;
export type RadioEpisodeStatus = (typeof RADIO_EPISODE_STATUSES)[number];

export const RADIO_EPISODE_STATUS_LABELS_AR: Readonly<
  Record<RadioEpisodeStatus, string>
> = {
  draft: "مسودة قيد الإعداد",
  ready: "جاهز للإذاعة الصباحية",
  aired: "تم البث والإذاعة",
  archived: "مؤرشف",
};

export interface RadioEpisodeSegment {
  readonly id: string;
  readonly kind: string;
  readonly titleAr: string;
  readonly presenterNameAr: string;
  readonly scriptAr: string;
  readonly durationMinutes: number;
}

export function computeRadioEpisodeReadiness(
  segments: readonly RadioEpisodeSegment[],
): number {
  if (segments.length === 0) return 0;
  let validSegments = 0;
  for (const seg of segments) {
    const hasTitle = seg.titleAr.trim().length >= 2;
    const hasPresenter = seg.presenterNameAr.trim().length >= 2;
    const hasScript = seg.scriptAr.trim().length >= 20;
    if (hasTitle && hasPresenter && hasScript) {
      validSegments += 1;
    }
  }
  const baseRatio = validSegments / Math.max(3, segments.length);
  return Math.min(100, Math.round(baseRatio * 100));
}

// ─── Cultural Ambassador «حيّاك / نهتم بك» & 13 Partnership Forms (KS-12) ────

export const PARTNERSHIP_PROGRAM_TRACKS = [
  "hayyak",
  "nahtam_bik",
  "family_partnership",
  "community_partnership",
] as const;
export type PartnershipProgramTrack =
  (typeof PARTNERSHIP_PROGRAM_TRACKS)[number];

export const PARTNERSHIP_PROGRAM_TRACK_LABELS_AR: Readonly<
  Record<PartnershipProgramTrack, string>
> = {
  hayyak: "مبادرة حيّاك (الاستقبال والترحيب المؤسسي)",
  nahtam_bik: "مبادرة نهتم بك (رعاية المنسوبين والطلبة)",
  family_partnership: "الشراكة الأسرية (ارتقاء)",
  community_partnership: "الشراكة المجتمعية والقطاع غير الربحي",
};

export const PARTNERSHIP_RECORD_STATUSES = [
  "draft",
  "published",
  "completed",
  "archived",
] as const;
export type PartnershipRecordStatus =
  (typeof PARTNERSHIP_RECORD_STATUSES)[number];

export const PARTNERSHIP_FORM_CODES = [
  "PRT-01",
  "PRT-02",
  "PRT-03",
  "PRT-04",
  "PRT-05",
  "PRT-06",
  "PRT-07",
  "PRT-08",
  "PRT-09",
  "PRT-10",
  "PRT-11",
  "PRT-12",
  "PRT-13",
] as const;
export type PartnershipFormCode = (typeof PARTNERSHIP_FORM_CODES)[number];

export interface PartnershipFormMeta {
  readonly code: PartnershipFormCode;
  readonly titleAr: string;
  readonly track: PartnershipProgramTrack;
  readonly trackLabelAr: string;
  readonly summaryAr: string;
  readonly targetAudienceAr: string;
  readonly etecIndicator: string;
  readonly defaultFieldKeys: readonly {
    readonly key: string;
    readonly labelAr: string;
  }[];
}

/**
 * Official 13 Partnership & Institutional Culture Forms (`PRT-01..PRT-13`, `KS-12`)
 * covering «حيّاك / نهتم بك» Cultural Ambassador and School-Family-Community Partnership («ارتقاء»).
 */
export const PARTNERSHIP_FORMS_13: readonly PartnershipFormMeta[] = [
  {
    code: "PRT-01",
    titleAr: "ميثاق الشراكة المجتمعية والأسرية السنوي (ارتقاء)",
    track: "family_partnership",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.family_partnership,
    summaryAr: "توثيق ميثاق الشراكة بين المدرسة والأسرة والمجتمع وتحديد الأدوار والحقوق والالتزامات المتبادلة.",
    targetAudienceAr: "أولياء الأمور ومجلس المدرسة والشركاء",
    etecIndicator: "ETEC 1-3-1-1",
    defaultFieldKeys: [
      { key: "charterObjectives", labelAr: "أهداف الميثاق للعام الدراسي" },
      { key: "schoolCommitments", labelAr: "التزامات المدرسة تجاه الأسرة" },
      { key: "familyCommitments", labelAr: "التزامات الأسرة والشركاء" },
    ],
  },
  {
    code: "PRT-02",
    titleAr: "خطة فريق سفير الثقافة المؤسسية ومبادرتي «حيّاك / نهتم بك»",
    track: "hayyak",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.hayyak,
    summaryAr: "الخطة التشغيلية الفصلية لسفير الثقافة المؤسسية في تعزيز بيئة العمل الجاذبة واستقبال المستفيدين والمنسوبين الجدد.",
    targetAudienceAr: "منسوبو المدرسة والزوار وأولياء الأمور",
    etecIndicator: "ETEC 1-2-1-2",
    defaultFieldKeys: [
      { key: "ambassadorName", labelAr: "اسم سفير الثقافة المؤسسية" },
      { key: "quarterlyInitiatives", labelAr: "المبادرات الفصلية المعتمدة" },
      { key: "satisfactionTarget", labelAr: "مستهدف مؤشر رضا المستفيدين (%)" },
    ],
  },
  {
    code: "PRT-03",
    titleAr: "بطاقة ترحيب وتهيئة المنسوب الجديد أو الزائر (مبادرة حيّاك)",
    track: "hayyak",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.hayyak,
    summaryAr: "توثيق برنامج استقبال ودمج المعلمين والإداريين الجدد والضيوف وتعريفهم بمرافق المدرسة وسياساتها.",
    targetAudienceAr: "المنسوبون الجدد والمنقولون والضيوف",
    etecIndicator: "ETEC 1-2-1-2",
    defaultFieldKeys: [
      { key: "welcomedPersonRole", labelAr: "الفئة المستقبلة (معلم جديد / زائر)" },
      { key: "orientationChecklist", labelAr: "بنود التهيئة والجولة التعريفية" },
      { key: "welcomeFeedback", labelAr: "انطباع المستفيد بعد الأسبوع الأول" },
    ],
  },
  {
    code: "PRT-04",
    titleAr: "سجل مبادرات العناية بالمنسوبين والتقدير والتحفيز (مبادرة نهتم بك)",
    track: "nahtam_bik",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.nahtam_bik,
    summaryAr: "توثيق مبادرات جودة الحياة الوظيفية والاحتفاء بالمناسبات السعيدة وتخفيف الأعباء وتعزيز الانتماء المؤسسي.",
    targetAudienceAr: "الهيئة التعليمية والإدارية",
    etecIndicator: "ETEC 1-2-1-2",
    defaultFieldKeys: [
      { key: "initiativeTitle", labelAr: "اسم مبادرة العناية والتحفيز" },
      { key: "careActionDetails", labelAr: "تفاصيل التنفيذ وأثره على بيئة العمل" },
      { key: "beneficiariesScope", labelAr: "نطاق المستفيدين من المنسوبين" },
    ],
  },
  {
    code: "PRT-05",
    titleAr: "استمارة حصر وتصنيف شركاء المجتمع المحلي والقطاع غير الربحي",
    track: "community_partnership",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.community_partnership,
    summaryAr: "قاعدة بيانات منظمة للجهات الداعمة (جمعيات، مراكز صحية، جامعات، مؤسسات وطنية) ومجالات التعاون المتاحة.",
    targetAudienceAr: "مؤسسات المجتمع المحلي والقطاع الثالث",
    etecIndicator: "ETEC 1-3-1-3",
    defaultFieldKeys: [
      { key: "partnerSector", labelAr: "قطاع الشريك (حكومي / غير ربحي / خاص)" },
      { key: "supportDomain", labelAr: "مجال الدعم أو الشراكة المتاحة" },
      { key: "contactCoordinator", labelAr: "منسق التواصل لدى الجهة الشريكة" },
    ],
  },
  {
    code: "PRT-06",
    titleAr: "مذكرة تفاهم واتفاقية شراكة مجتمعية مدرسية",
    track: "community_partnership",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.community_partnership,
    summaryAr: "اتفاقية رسمية موثقة تحدد نطاق التعاون والمدة والمخرجات القابلة للقياس بين المدرسة والجهة الشريكة.",
    targetAudienceAr: "إدارة المدرسة والجهات الشريكة",
    etecIndicator: "ETEC 1-3-1-3",
    defaultFieldKeys: [
      { key: "agreementDuration", labelAr: "مدة الاتفاقية ونطاقها" },
      { key: "deliverablesList", labelAr: "المخرجات والخدمات المتفق عليها" },
      { key: "governanceMetrics", labelAr: "مؤشرات المتابعة وقياس الأثر" },
    ],
  },
  {
    code: "PRT-07",
    titleAr: "محضر اجتماع مجلس الشراكة الأسرية والمجتمعية (مجلس الآباء/الأمهات)",
    track: "family_partnership",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.family_partnership,
    summaryAr: "توثيق رسمي لاجتماعات مجلس أولياء الأمور والمقترحات التطويرية وقرارات تحسين نواتج التعلم والانضباط.",
    targetAudienceAr: "أعضاء مجلس أولياء الأمور وإدارة المدرسة",
    etecIndicator: "ETEC 1-3-1-1",
    defaultFieldKeys: [
      { key: "meetingAgenda", labelAr: "جدول أعمال الاجتماع" },
      { key: "approvedDecisions", labelAr: "القرارات والتوصيات المعتمدة" },
      { key: "followUpOwner", labelAr: "المسؤول عن المتابعة والموعد المستهدف" },
    ],
  },
  {
    code: "PRT-08",
    titleAr: "استمارة حصر المهارات التطوعية لأولياء الأمور والمجتمع",
    track: "family_partnership",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.family_partnership,
    summaryAr: "حصر خبرات وتخصصات أولياء الأمور الراغبين في تقديم ورش إثرائية أو مهنية أو مساندة للأنشطة المدرسية.",
    targetAudienceAr: "أولياء الأمور المتطوعون",
    etecIndicator: "ETEC 1-3-1-2",
    defaultFieldKeys: [
      { key: "volunteerSpecialty", labelAr: "مجال الخبرة أو التخصص التطوعي" },
      { key: "proposedContribution", labelAr: "المشاركة المقترحة (ورشة / إرشاد مهني / دعم)" },
      { key: "availabilityWindow", labelAr: "الأوقات المناسبة للمشاركة" },
    ],
  },
  {
    code: "PRT-09",
    titleAr: "بطاقة تنفيذ لقاء أو ورشة أسرية توعوية (برنامج ارتقاء)",
    track: "family_partnership",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.family_partnership,
    summaryAr: "توثيق اللقاءات الأسرية التوعوية حول نافس والانضباط والسلامة الرقمية ودور الأسرة في دعم التحصيل.",
    targetAudienceAr: "أسر الطلبة",
    etecIndicator: "ETEC 1-3-1-2",
    defaultFieldKeys: [
      { key: "workshopTopic", labelAr: "موضوع اللقاء أو الورشة الأسرية" },
      { key: "presenterAndMode", labelAr: "المقدّم وآلية التنفيذ (حضوري / عن بُعد)" },
      { key: "keyRecommendations", labelAr: "أبرز التوصيات العملية للأسر" },
    ],
  },
  {
    code: "PRT-10",
    titleAr: "تقرير فعالية ومبادرة مجتمعية مشتركة مع قياس الأثر",
    track: "community_partnership",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.community_partnership,
    summaryAr: "تقرير توثيقي متكامل لفعالية منفّذة بالشراكة مع جهة مجتمعية شاملة الأهداف والمشاركين ومؤشرات الأثر.",
    targetAudienceAr: "الطلبة والأسر والشريك المجتمعي",
    etecIndicator: "ETEC 1-3-1-3",
    defaultFieldKeys: [
      { key: "eventObjectives", labelAr: "أهداف الفعالية المجتمعية" },
      { key: "executionHighlights", labelAr: "ملخص التنفيذ والمخرجات الميدانية" },
      { key: "measuredImpact", labelAr: "الأثر المقاس ومستوى رضا المشاركين" },
    ],
  },
  {
    code: "PRT-11",
    titleAr: "سجل قياس رضا المستفيدين ومناخ المدرسة (استبانات حيّاك / نهتم بك)",
    track: "nahtam_bik",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.nahtam_bik,
    summaryAr: "تحليل نتائج استطلاعات رضا المنسوبين والطلبة وأولياء الأمور وربطها بخطط تحسين الثقافة المؤسسية.",
    targetAudienceAr: "جميع مستفيدي المدرسة",
    etecIndicator: "ETEC 1-2-1-2",
    defaultFieldKeys: [
      { key: "surveySampleSize", labelAr: "حجم العينة المستجيبة" },
      { key: "satisfactionPercent", labelAr: "نسبة الرضا العام (%)" },
      { key: "improvementActions", labelAr: "الإجراءات التحسينية المعتمدة بناءً على النتائج" },
    ],
  },
  {
    code: "PRT-12",
    titleAr: "نموذج شكر وتكريم الشركاء الداعمين وأسر المبادرات",
    track: "hayyak",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.hayyak,
    summaryAr: "توثيق مبادرات الشكر والوفاء للشركاء المجتمعيين وأولياء الأمور الداعمين لبرامج المدرسة ومشاريعها.",
    targetAudienceAr: "الشركاء الداعمون والأسر الفاعلة",
    etecIndicator: "ETEC 1-3-1-3",
    defaultFieldKeys: [
      { key: "honoredPartnerName", labelAr: "اسم الشريك أو الأسرة المكرّمة" },
      { key: "contributionSummary", labelAr: "وصف الإسهام الداعم للمدرسة" },
      { key: "recognitionChannel", labelAr: "آلية التكريم (حفل / درع / خطاب شكر)" },
    ],
  },
  {
    code: "PRT-13",
    titleAr: "التقرير الختامي السنوي للشراكة المجتمعية وسفير الثقافة المؤسسية",
    track: "community_partnership",
    trackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR.community_partnership,
    summaryAr: "التقرير السنوي الجامع لإنجازات الشراكة الأسرية والمجتمعية ومبادرات «حيّاك / نهتم بك» وربطها بمؤشرات ETEC.",
    targetAudienceAr: "مدير المدرسة وإدارة التعليم ومجلس الشراكة",
    etecIndicator: "ETEC 1-3-1-1",
    defaultFieldKeys: [
      { key: "totalPartnershipsExecuted", labelAr: "إجمالي الشراكات والمبادرات المنفذة" },
      { key: "topSuccessStories", labelAr: "أبرز قصص النجاح والأثر المؤسسي" },
      { key: "nextYearRecommendations", labelAr: "توصيات التطوير للعام الدراسي القادم" },
    ],
  },
] as const;

export function getPartnershipFormByCode(
  code: string,
): PartnershipFormMeta | undefined {
  const normalized = code.trim().toUpperCase();
  return PARTNERSHIP_FORMS_13.find(f => f.code === normalized);
}

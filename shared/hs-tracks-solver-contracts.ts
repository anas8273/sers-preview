/**
 * SERS v8.2-S11 — 5-Track Saudi High School Timetable Solver Contracts
 * (`CSP + Kempe-Chain + LNS` in `worker_threads` + Mid-Term Repair >=95% + KS-10 Activity Toggle)
 *
 * Canonical shared contract consumed by:
 * - Solver core & worker (`server/v8-timetable-solver-core.ts`, `server/v8-timetable-solver.worker.ts`)
 * - Drizzle schema & tRPC router (`drizzle/timetable-solver.ts`, `server/v8-timetable-solver-router.ts`)
 * - React UI (`client/src/pages/TimetableSolverPage.tsx`, `client/src/components/solver/**`)
 *
 * Locked invariants:
 * - Official Saudi MoE terminology (`مدير المدرسة` / `مديرة المدرسة`; zero legacy titles).
 * - PDPL privacy: Care Cards are strictly operational scheduling rules with zero medical/clinical text.
 * - Deterministic & bounded CPU/memory limits (`MAX_SOLVER_CLASSES`, `MAX_SOLVER_TEACHERS`, `MAX_SOLVER_SLOTS`, `MAX_SOLVER_TIME_MS`).
 */

import { z } from "zod";
import {
  COMPLEX_STAGE_KEYS,
  type ComplexStageKey,
  type ImportedSlot,
  type TimetableFairnessReport,
} from "./sch-timing-contracts";

// ─── Hard Solver Bounds (Deterministic CPU / Memory Safety) ──────────────────

export const MAX_SOLVER_CLASSES = 40 as const;
export const MAX_SOLVER_TEACHERS = 120 as const;
export const MAX_SOLVER_SLOTS = 2_000 as const;
export const MAX_SOLVER_TIME_MS = 10_000 as const;
export const MAX_KEMPE_DEPTH = 6 as const;

export const DEFAULT_ACTIVITY_SLOT = Object.freeze({
  dayOfWeek: 2, // الثلاثاء
  periodIndex: 4, // الحصة الرابعة
});

// ─── 5 Official Saudi High School Tracks (`مسارات الثانوي`) ──────────────────

export const SAUDI_HS_TRACK_CODES = [
  "general",
  "cs_engineering",
  "health_life",
  "business_admin",
  "sharia",
] as const;
export type SaudiHsTrackCode = (typeof SAUDI_HS_TRACK_CODES)[number];

export const SAUDI_HS_TRACK_LABELS_AR: Readonly<Record<SaudiHsTrackCode, string>> = Object.freeze({
  general: "المسار العام",
  cs_engineering: "مسار علوم الحاسب والهندسة",
  health_life: "مسار الصحة والحياة",
  business_admin: "مسار إدارة الأعمال",
  sharia: "المسار الشرعي",
});

export const SOLVER_ROOM_KINDS = [
  "homeroom",
  "science_lab",
  "cs_lab",
  "health_lab",
  "quran_lab",
  "pe_court",
  "lrc",
  "activity_hall",
] as const;
export type SolverRoomKind = (typeof SOLVER_ROOM_KINDS)[number];

export const SOLVER_ROOM_KIND_LABELS_AR: Readonly<Record<SolverRoomKind, string>> = Object.freeze({
  homeroom: "قاعة صفية",
  science_lab: "مختبر العلوم (كيمياء / فيزياء / أحياء)",
  cs_lab: "معمل الحاسب والهندسة الرقمية",
  health_lab: "مختبر العلوم الصحية والحياة",
  quran_lab: "معمل القرآن الكريم والقراءات",
  pe_court: "الصالة والملاعب الرياضية",
  lrc: "مركز مصادر التعلم",
  activity_hall: "قاعة النشاط المدرسي",
});

export interface HsTrackSubjectTemplate {
  readonly code: string;
  readonly nameAr: string;
  readonly departmentAr: string;
  readonly weeklyPeriods: number;
  readonly durationPeriods?: 1 | 2;
  readonly requiredRoomKind?: SolverRoomKind;
  readonly isHeavySubject?: boolean;
  readonly allowSameDayRepeat?: boolean;
}

export interface SaudiHsTrackSpec {
  readonly code: SaudiHsTrackCode;
  readonly nameAr: string;
  readonly shortNameAr: string;
  readonly descriptionAr: string;
  readonly badgeTone: "emerald" | "sky" | "rose" | "amber" | "violet";
  readonly academicWeeklyPeriods: number;
  readonly withActivityWeeklyPeriods: number;
  readonly requiredRoomKinds: readonly SolverRoomKind[];
  readonly subjects: readonly HsTrackSubjectTemplate[];
}

export const SAUDI_HS_TRACKS_5: readonly SaudiHsTrackSpec[] = Object.freeze([
  {
    code: "general",
    nameAr: "المسار العام",
    shortNameAr: "العام",
    descriptionAr:
      "الخطة الدراسية الرسمية للمسار العام في المرحلة الثانوية (الرياضيات، العلوم الطبيعية، اللغة الإنجليزية، الكفايات، التقنية الرقمية، والمجال الاختياري).",
    badgeTone: "emerald",
    academicWeeklyPeriods: 31,
    withActivityWeeklyPeriods: 32,
    requiredRoomKinds: ["homeroom", "science_lab", "cs_lab", "pe_court"],
    subjects: [
      { code: "GEN_MATH", nameAr: "الرياضيات", departmentAr: "الرياضيات", weeklyPeriods: 5, isHeavySubject: true },
      { code: "GEN_ENG", nameAr: "اللغة الإنجليزية", departmentAr: "اللغة الإنجليزية", weeklyPeriods: 5, isHeavySubject: true },
      { code: "GEN_CHEM", nameAr: "الكيمياء", departmentAr: "العلوم", weeklyPeriods: 4, requiredRoomKind: "science_lab", isHeavySubject: true },
      { code: "GEN_BIO", nameAr: "الأحياء", departmentAr: "العلوم", weeklyPeriods: 4, isHeavySubject: true },
      { code: "GEN_PHYS", nameAr: "الفيزياء", departmentAr: "العلوم", weeklyPeriods: 3, isHeavySubject: true },
      { code: "GEN_ARAB", nameAr: "الكفايات اللغوية", departmentAr: "اللغة العربية", weeklyPeriods: 3, isHeavySubject: true },
      { code: "GEN_DIG", nameAr: "التقنية الرقمية", departmentAr: "الحاسب والهندسة", weeklyPeriods: 2, requiredRoomKind: "cs_lab" },
      { code: "GEN_SOC", nameAr: "التاريخ والدراسات الاجتماعية", departmentAr: "الاجتماعيات", weeklyPeriods: 2 },
      { code: "GEN_PE", nameAr: "اللياقة والثقافة الصحية", departmentAr: "التربية البدنية", weeklyPeriods: 2, requiredRoomKind: "pe_court" },
      { code: "GEN_ELEC", nameAr: "المجال الاختياري", departmentAr: "الاجتماعيات", weeklyPeriods: 1 },
    ],
  },
  {
    code: "cs_engineering",
    nameAr: "مسار علوم الحاسب والهندسة",
    shortNameAr: "الحاسب والهندسة",
    descriptionAr:
      "الخطة التخصصية لمسار علوم الحاسب والهندسة (علم البيانات، الذكاء الاصطناعي، إنترنت الأشياء، هندسة البرمجيات، التصميم الهندسي، والأمن السيبراني).",
    badgeTone: "sky",
    academicWeeklyPeriods: 31,
    withActivityWeeklyPeriods: 32,
    requiredRoomKinds: ["homeroom", "cs_lab", "science_lab", "pe_court"],
    subjects: [
      { code: "CS_MATH", nameAr: "الرياضيات المتقدمة", departmentAr: "الرياضيات", weeklyPeriods: 5, isHeavySubject: true },
      { code: "CS_ENG", nameAr: "اللغة الإنجليزية", departmentAr: "اللغة الإنجليزية", weeklyPeriods: 5, isHeavySubject: true },
      { code: "CS_PHYS", nameAr: "الفيزياء الهندسية", departmentAr: "العلوم", weeklyPeriods: 4, isHeavySubject: true },
      { code: "CS_CHEM", nameAr: "الكيمياء", departmentAr: "العلوم", weeklyPeriods: 3, isHeavySubject: true },
      { code: "CS_AI", nameAr: "علم البيانات والذكاء الاصطناعي", departmentAr: "الحاسب والهندسة", weeklyPeriods: 3, requiredRoomKind: "cs_lab", isHeavySubject: true },
      { code: "CS_IOT", nameAr: "إنترنت الأشياء وهندسة البرمجيات", departmentAr: "الحاسب والهندسة", weeklyPeriods: 3, requiredRoomKind: "cs_lab", isHeavySubject: true },
      { code: "CS_ENGD", nameAr: "التصميم الهندسي", departmentAr: "الحاسب والهندسة", weeklyPeriods: 2, requiredRoomKind: "cs_lab" },
      { code: "CS_CYBER", nameAr: "الأمن السيبراني", departmentAr: "الحاسب والهندسة", weeklyPeriods: 2 },
      { code: "CS_ARAB", nameAr: "اللغة العربية", departmentAr: "اللغة العربية", weeklyPeriods: 2 },
      { code: "CS_PE", nameAr: "اللياقة والثقافة الصحية", departmentAr: "التربية البدنية", weeklyPeriods: 2, requiredRoomKind: "pe_court" },
    ],
  },
  {
    code: "health_life",
    nameAr: "مسار الصحة والحياة",
    shortNameAr: "الصحة والحياة",
    descriptionAr:
      "الخطة التخصصية لمسار الصحة والحياة (مبادئ العلوم الصحية، الرعاية الصحية، أنظمة جسم الإنسان، الأحياء، الكيمياء، والإحصاء الحيوي).",
    badgeTone: "rose",
    academicWeeklyPeriods: 31,
    withActivityWeeklyPeriods: 32,
    requiredRoomKinds: ["homeroom", "health_lab", "science_lab", "pe_court"],
    subjects: [
      { code: "HL_ENG", nameAr: "اللغة الإنجليزية", departmentAr: "اللغة الإنجليزية", weeklyPeriods: 5, isHeavySubject: true },
      { code: "HL_MATH", nameAr: "الرياضيات", departmentAr: "الرياضيات", weeklyPeriods: 4, isHeavySubject: true },
      { code: "HL_PRIN", nameAr: "مبادئ العلوم الصحية", departmentAr: "العلوم الصحية", weeklyPeriods: 4, requiredRoomKind: "health_lab", isHeavySubject: true },
      { code: "HL_CARE", nameAr: "الرعاية الصحية وأنظمة الجسم", departmentAr: "العلوم الصحية", weeklyPeriods: 4, requiredRoomKind: "health_lab", isHeavySubject: true },
      { code: "HL_BIO", nameAr: "الأحياء المتقدمة", departmentAr: "العلوم", weeklyPeriods: 4, requiredRoomKind: "science_lab", isHeavySubject: true },
      { code: "HL_CHEM", nameAr: "الكيمياء الحيوية", departmentAr: "العلوم", weeklyPeriods: 4, isHeavySubject: true },
      { code: "HL_PHYS", nameAr: "الفيزياء", departmentAr: "العلوم", weeklyPeriods: 2, isHeavySubject: true },
      { code: "HL_STAT", nameAr: "الإحصاء والتقنية الصحية", departmentAr: "الرياضيات", weeklyPeriods: 2 },
      { code: "HL_PE", nameAr: "اللياقة والثقافة الصحية", departmentAr: "التربية البدنية", weeklyPeriods: 2, requiredRoomKind: "pe_court" },
    ],
  },
  {
    code: "business_admin",
    nameAr: "مسار إدارة الأعمال",
    shortNameAr: "إدارة الأعمال",
    descriptionAr:
      "الخطة التخصصية لمسار إدارة الأعمال (مبادئ الإدارة، المحاسبة المالية، صناعة القرار في الأعمال، التسويق والاقتصاد، الموارد البشرية، ومبادئ القانون).",
    badgeTone: "amber",
    academicWeeklyPeriods: 31,
    withActivityWeeklyPeriods: 32,
    requiredRoomKinds: ["homeroom", "cs_lab", "pe_court"],
    subjects: [
      { code: "BA_ENG", nameAr: "اللغة الإنجليزية للأعمال", departmentAr: "اللغة الإنجليزية", weeklyPeriods: 5, isHeavySubject: true },
      { code: "BA_FINM", nameAr: "الرياضيات المالية والإحصاء", departmentAr: "الرياضيات", weeklyPeriods: 4, isHeavySubject: true },
      { code: "BA_MGMT", nameAr: "مبادئ الإدارة والأعمال", departmentAr: "إدارة الأعمال", weeklyPeriods: 4, isHeavySubject: true },
      { code: "BA_ACCT", nameAr: "المحاسبة المالية", departmentAr: "إدارة الأعمال", weeklyPeriods: 4, isHeavySubject: true },
      { code: "BA_DEC", nameAr: "صناعة القرار في الأعمال", departmentAr: "إدارة الأعمال", weeklyPeriods: 3, isHeavySubject: true },
      { code: "BA_MKT", nameAr: "التسويق والاقتصاد", departmentAr: "إدارة الأعمال", weeklyPeriods: 3 },
      { code: "BA_HR", nameAr: "الموارد البشرية والإدارة المكتبية", departmentAr: "إدارة الأعمال", weeklyPeriods: 3 },
      { code: "BA_LAW", nameAr: "مبادئ القانون التجاري", departmentAr: "الدراسات القانونية", weeklyPeriods: 2 },
      { code: "BA_DIG", nameAr: "التقنية الرقمية للأعمال", departmentAr: "الحاسب والهندسة", weeklyPeriods: 2, requiredRoomKind: "cs_lab" },
      { code: "BA_PE", nameAr: "اللياقة والثقافة الصحية", departmentAr: "التربية البدنية", weeklyPeriods: 1, requiredRoomKind: "pe_court" },
    ],
  },
  {
    code: "sharia",
    nameAr: "المسار الشرعي",
    shortNameAr: "الشرعي",
    descriptionAr:
      "الخطة التخصصية للمسار الشرعي (القرآن الكريم وتفسيره، القراءات وعلوم القرآن، الفقه وأصوله، التوحيد والحديث، مبادئ القانون، والدراسات اللغوية).",
    badgeTone: "violet",
    academicWeeklyPeriods: 31,
    withActivityWeeklyPeriods: 32,
    requiredRoomKinds: ["homeroom", "quran_lab", "cs_lab", "pe_court"],
    subjects: [
      { code: "SH_QUR", nameAr: "القرآن الكريم وتفسيره", departmentAr: "الدراسات الإسلامية", weeklyPeriods: 5, requiredRoomKind: "quran_lab", isHeavySubject: true },
      { code: "SH_ENG", nameAr: "اللغة الإنجليزية", departmentAr: "اللغة الإنجليزية", weeklyPeriods: 4, isHeavySubject: true },
      { code: "SH_FIQH", nameAr: "الفقه وأصوله", departmentAr: "الدراسات الإسلامية", weeklyPeriods: 4, isHeavySubject: true },
      { code: "SH_HAD", nameAr: "التوحيد والحديث ومصطلحه", departmentAr: "الدراسات الإسلامية", weeklyPeriods: 4, isHeavySubject: true },
      { code: "SH_QIR", nameAr: "القراءات وعلوم القرآن", departmentAr: "الدراسات الإسلامية", weeklyPeriods: 4, requiredRoomKind: "quran_lab", isHeavySubject: true },
      { code: "SH_LAW", nameAr: "مبادئ القانون والتطبيقات", departmentAr: "الدراسات القانونية", weeklyPeriods: 3, isHeavySubject: true },
      { code: "SH_ARAB", nameAr: "الدراسات اللغوية والأدبية", departmentAr: "اللغة العربية", weeklyPeriods: 3, isHeavySubject: true },
      { code: "SH_HIST", nameAr: "التاريخ والدراسات الاجتماعية", departmentAr: "الاجتماعيات", weeklyPeriods: 2 },
      { code: "SH_DIG", nameAr: "التقنية الرقمية", departmentAr: "الحاسب والهندسة", weeklyPeriods: 1, requiredRoomKind: "cs_lab" },
      { code: "SH_PE", nameAr: "اللياقة والثقافة الصحية", departmentAr: "التربية البدنية", weeklyPeriods: 1, requiredRoomKind: "pe_court" },
    ],
  },
]);

export const SAUDI_HS_TRACK_MAP: Readonly<Record<SaudiHsTrackCode, SaudiHsTrackSpec>> = Object.freeze(
  SAUDI_HS_TRACKS_5.reduce(
    (acc, spec) => {
      acc[spec.code] = spec;
      return acc;
    },
    {} as Record<SaudiHsTrackCode, SaudiHsTrackSpec>,
  ),
);

export function getHsTrackByCode(code: SaudiHsTrackCode): SaudiHsTrackSpec {
  return SAUDI_HS_TRACK_MAP[code];
}

// ─── Activity Schedule Modes (`KS-10`) & Run Kinds ───────────────────────────

export const ACTIVITY_SCHEDULE_MODES = ["with_activity", "without_activity"] as const;
export type ActivityScheduleMode = (typeof ACTIVITY_SCHEDULE_MODES)[number];

export const ACTIVITY_SCHEDULE_MODE_LABELS_AR: Readonly<Record<ActivityScheduleMode, string>> =
  Object.freeze({
    with_activity: "جدول مع حصة النشاط الموحدة (KS-10)",
    without_activity: "جدول بدون حصة النشاط (تحرير الحصة)",
  });

export const SOLVER_RUN_KINDS = ["generate", "midterm_repair"] as const;
export type SolverRunKind = (typeof SOLVER_RUN_KINDS)[number];

export const MIDTERM_CHANGE_KINDS = [
  "teacher_transfer",
  "care_card_added",
  "activity_mode_toggle",
  "teacher_blocked_slots",
  "custom",
] as const;
export type MidTermChangeKind = (typeof MIDTERM_CHANGE_KINDS)[number];

export const MIDTERM_CHANGE_KIND_LABELS_AR: Readonly<Record<MidTermChangeKind, string>> =
  Object.freeze({
    teacher_transfer: "نقل معلم أو إسناد بديل في منتصف الفصل",
    care_card_added: "تفعيل بطاقة رعاية تشغيلية جديدة",
    activity_mode_toggle: "تبديل وضع حصة النشاط (مع نشاط / بدون نشاط)",
    teacher_blocked_slots: "تعديل أوقات تفريغ أو قيود معلم",
    custom: "تعديل جزئي مخصص مع الحفاظ على ثبات الجدول",
  });

// ─── Care Cards (`بطاقات الرعاية` — Strictly Non-Medical / PDPL Compliant) ───

export const CARE_CARD_RULE_CODES = [
  "no_period_1",
  "no_last_period",
  "max_3_consecutive",
  "ground_floor_only",
  "max_daily_4",
  "preferred_golden_day",
] as const;
export type CareCardRuleCode = (typeof CARE_CARD_RULE_CODES)[number];

export const CARE_CARD_RULE_LABELS_AR: Readonly<Record<CareCardRuleCode, string>> = Object.freeze({
  no_period_1: "إعفاء من الحصة الأولى",
  no_last_period: "إعفاء من الحصة الأخيرة",
  max_3_consecutive: "حد أقصى 3 حصص متتالية",
  ground_floor_only: "قاعات الدور الأرضي فقط",
  max_daily_4: "حد أقصى 4 حصص يومياً",
  preferred_golden_day: "أولوية اليوم الذهبي للخروج المبكر",
});

export const CARE_CARD_RULE_DESCRIPTIONS_AR: Readonly<Record<CareCardRuleCode, string>> =
  Object.freeze({
    no_period_1: "تجنّب جدولة الحصة الأولى (ص 1) في جميع أيام الأسبوع مراعاةً للظروف التشغيلية المعتمدة.",
    no_last_period: "تجنّب جدولة الحصة الأخيرة في اليوم الدراسي لضمان الانصراف المبكر الآمن.",
    max_3_consecutive: "منع تتابع أكثر من 3 حصص دراسية متتالية للمعلم في أي يوم.",
    ground_floor_only: "حصر حصص المعلم في القاعات الواقعة بالدور الأرضي فقط لتقليل التنقل بين الأدوار.",
    max_daily_4: "تحديد سقف العبء اليومي للمعلم بما لا يتجاوز 4 حصص في اليوم الواحد.",
    preferred_golden_day: "منح المعلم أولوية الحصول على يوم خروج مبكر (اليوم الذهبي) ضمن التوزيع العادل.",
  });

export const CARE_CARD_PRIORITY_LEVELS = ["hard", "soft"] as const;
export type CareCardPriorityLevel = (typeof CARE_CARD_PRIORITY_LEVELS)[number];

export const CARE_CARD_PRIORITY_LABELS_AR: Readonly<Record<CareCardPriorityLevel, string>> =
  Object.freeze({
    hard: "إلزامي (قيد صلب 100%)",
    soft: "أولوية عالية (قيد مرن)",
  });

// ─── Canonical Zod Schemas ───────────────────────────────────────────────────

export const dayPeriodCoordSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(4),
  periodIndex: z.number().int().min(1).max(8),
});
export type DayPeriodCoord = z.infer<typeof dayPeriodCoordSchema>;

export const solverCareCardSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  teacherKey: z.string().trim().min(1).max(160),
  teacherNameAr: z.string().trim().min(1).max(160).optional(),
  ruleCode: z.enum(CARE_CARD_RULE_CODES),
  ruleLabelAr: z.string().trim().max(160).optional(),
  priorityLevel: z.enum(CARE_CARD_PRIORITY_LEVELS).default("hard"),
  /** Strictly non-medical operational scheduling note (PDPL compliant). */
  operationalNoteAr: z.string().trim().max(280).optional(),
  preferredDayOfWeek: z.number().int().min(0).max(4).optional(),
  isActive: z.boolean().default(true),
});
export type SolverCareCard = z.infer<typeof solverCareCardSchema>;

export const solverTeacherInputSchema = z.object({
  key: z.string().trim().min(1).max(160),
  nameAr: z.string().trim().min(1).max(160),
  weeklyQuota: z.number().int().min(1).max(30).default(24),
  subjectPrimaryAr: z.string().trim().max(120).optional(),
  blockedSlots: z.array(dayPeriodCoordSchema).max(35).default([]),
  allowedDays: z.array(z.number().int().min(0).max(4)).min(1).max(5).optional(),
  isMakmalVisiting: z.boolean().default(false),
  preferredFloor: z.number().int().min(0).max(5).optional(),
  preferredGoldenDay: z.number().int().min(0).max(4).optional(),
  supervisionCount: z.number().int().min(0).max(10).default(0),
});
export type SolverTeacherInput = z.infer<typeof solverTeacherInputSchema>;

export const solverClassInputSchema = z.object({
  key: z.string().trim().min(1).max(80),
  labelAr: z.string().trim().min(1).max(80),
  trackCode: z.enum(SAUDI_HS_TRACK_CODES),
  gradeLevel: z.number().int().min(10).max(12).default(11),
  floorNumber: z.number().int().min(0).max(5).default(0),
  homeroomKey: z.string().trim().max(80).optional(),
  homeroomLabel: z.string().trim().max(80).optional(),
  stageKey: z.enum(COMPLEX_STAGE_KEYS).default("secondary"),
});
export type SolverClassInput = z.infer<typeof solverClassInputSchema>;

export const solverRoomInputSchema = z.object({
  key: z.string().trim().min(1).max(80),
  labelAr: z.string().trim().min(1).max(80),
  roomKind: z.enum(SOLVER_ROOM_KINDS).default("homeroom"),
  floorNumber: z.number().int().min(0).max(5).default(0),
  concurrentCapacity: z.number().int().min(1).max(4).default(1),
});
export type SolverRoomInput = z.infer<typeof solverRoomInputSchema>;

export const solverLessonDemandSchema = z.object({
  id: z.string().trim().min(1).max(120),
  classKey: z.string().trim().min(1).max(80),
  classLabel: z.string().trim().min(1).max(80),
  subjectName: z.string().trim().min(1).max(120),
  teacherKey: z.string().trim().min(1).max(160),
  teacherName: z.string().trim().min(1).max(160),
  weeklyPeriods: z.number().int().min(1).max(10),
  durationPeriods: z.union([z.literal(1), z.literal(2)]).default(1),
  requiredRoomKind: z.enum(SOLVER_ROOM_KINDS).default("homeroom"),
  roomKey: z.string().trim().max(80).optional(),
  syncBlockKey: z.string().trim().max(80).optional(),
  isHeavySubject: z.boolean().default(false),
  allowSameDayRepeat: z.boolean().default(false),
});
export type SolverLessonDemand = z.infer<typeof solverLessonDemandSchema>;

export const solverPlcGroupSchema = z.object({
  id: z.string().trim().min(1).max(80),
  nameAr: z.string().trim().min(2).max(160),
  teacherKeys: z.array(z.string().trim().min(1).max(160)).min(2).max(20),
  pinnedSlot: dayPeriodCoordSchema.optional(),
  preferredPeriodRange: z.tuple([z.number().int().min(1).max(8), z.number().int().min(1).max(8)]).optional(),
});
export type SolverPlcGroup = z.infer<typeof solverPlcGroupSchema>;

export const solvedTimetableSlotSchema = z.object({
  slotId: z.string().trim().min(1).max(160),
  dayOfWeek: z.number().int().min(0).max(4),
  periodIndex: z.number().int().min(1).max(8),
  teacherKey: z.string().trim().min(1).max(160),
  teacherName: z.string().trim().min(1).max(160),
  classKey: z.string().trim().min(1).max(80),
  classLabel: z.string().trim().min(1).max(80),
  subjectName: z.string().trim().min(1).max(120),
  roomKey: z.string().trim().max(80).optional(),
  roomLabel: z.string().trim().max(80).optional(),
  floorNumber: z.number().int().min(0).max(5).default(0),
  trackCode: z.enum(SAUDI_HS_TRACK_CODES).optional(),
  stageKey: z.enum(COMPLEX_STAGE_KEYS).default("secondary"),
  durationPeriods: z.number().int().min(1).max(2).default(1),
  isLocked: z.boolean().default(false),
  isWaitingReserve: z.boolean().default(false),
  isActivitySlot: z.boolean().default(false),
  syncBlockKey: z.string().trim().max(80).optional(),
  lessonId: z.string().trim().max(120).optional(),
});
export type SolvedTimetableSlot = z.infer<typeof solvedTimetableSlotSchema>;

export const solveTimetableInputSchema = z.object({
  titleAr: z.string().trim().min(2).max(200).default("جدول مسارات الثانوية الشامل"),
  daysPerWeek: z.number().int().min(1).max(5).default(5),
  periodsPerDay: z.number().int().min(4).max(8).default(7),
  activityMode: z.enum(ACTIVITY_SCHEDULE_MODES).default("with_activity"),
  activitySlot: dayPeriodCoordSchema.default(DEFAULT_ACTIVITY_SLOT),
  tracksEnabled: z.array(z.enum(SAUDI_HS_TRACK_CODES)).min(1).max(5).default([...SAUDI_HS_TRACK_CODES]),
  classes: z.array(solverClassInputSchema).min(1).max(MAX_SOLVER_CLASSES),
  teachers: z.array(solverTeacherInputSchema).min(1).max(MAX_SOLVER_TEACHERS),
  rooms: z.array(solverRoomInputSchema).max(200).default([]),
  lessons: z.array(solverLessonDemandSchema).min(1).max(MAX_SOLVER_SLOTS),
  plcGroups: z.array(solverPlcGroupSchema).max(20).default([]),
  careCards: z.array(solverCareCardSchema).max(200).default([]),
  lockedSlots: z.array(solvedTimetableSlotSchema).max(MAX_SOLVER_SLOTS).default([]),
  breakAfterPeriod: z.number().int().min(1).max(6).default(3),
  optimizationBudgetMs: z.number().int().min(100).max(MAX_SOLVER_TIME_MS).default(2_500),
  seed: z.number().int().min(1).max(2_147_483_647).default(1448),
});
export type SolveTimetableInput = z.input<typeof solveTimetableInputSchema>;
export type ParsedSolveTimetableInput = z.output<typeof solveTimetableInputSchema>;

export const kempeSwapInputSchema = z.object({
  slots: z.array(solvedTimetableSlotSchema).min(1).max(MAX_SOLVER_SLOTS),
  sourceSlotId: z.string().trim().min(1).max(160).optional(),
  sourceCoord: z
    .object({
      classKey: z.string().trim().min(1).max(80),
      dayOfWeek: z.number().int().min(0).max(4),
      periodIndex: z.number().int().min(1).max(8),
    })
    .optional(),
  targetDayOfWeek: z.number().int().min(0).max(4),
  targetPeriodIndex: z.number().int().min(1).max(8),
  daysPerWeek: z.number().int().min(1).max(5).default(5),
  periodsPerDay: z.number().int().min(4).max(8).default(7),
  activityMode: z.enum(ACTIVITY_SCHEDULE_MODES).default("without_activity"),
  activitySlot: dayPeriodCoordSchema.optional(),
  teachers: z.array(solverTeacherInputSchema).max(MAX_SOLVER_TEACHERS).default([]),
  classes: z.array(solverClassInputSchema).max(MAX_SOLVER_CLASSES).default([]),
  rooms: z.array(solverRoomInputSchema).max(200).default([]),
  careCards: z.array(solverCareCardSchema).max(200).default([]),
  plcSlots: z
    .array(
      z.object({
        groupId: z.string(),
        nameAr: z.string(),
        dayOfWeek: z.number().int().min(0).max(4),
        periodIndex: z.number().int().min(1).max(8),
        teacherKeys: z.array(z.string()),
      }),
    )
    .default([]),
  maxDepth: z.number().int().min(1).max(8).default(MAX_KEMPE_DEPTH),
});
export type KempeSwapInput = z.input<typeof kempeSwapInputSchema>;
export type ParsedKempeSwapInput = z.output<typeof kempeSwapInputSchema>;

export const midTermRepairInputSchema = z.object({
  titleAr: z.string().trim().min(2).max(200).optional(),
  baseSlots: z.array(solvedTimetableSlotSchema).min(1).max(MAX_SOLVER_SLOTS),
  problem: solveTimetableInputSchema,
  changeKind: z.enum(MIDTERM_CHANGE_KINDS).default("teacher_transfer"),
  teacherTransfer: z
    .object({
      fromTeacherKey: z.string().trim().min(1).max(160),
      toTeacherKey: z.string().trim().min(1).max(160),
      toTeacherName: z.string().trim().min(1).max(160).optional(),
      classKeys: z.array(z.string().trim().min(1).max(80)).optional(),
    })
    .optional(),
  addedCareCards: z.array(solverCareCardSchema).max(50).default([]),
  newActivityMode: z.enum(ACTIVITY_SCHEDULE_MODES).optional(),
  newActivitySlot: dayPeriodCoordSchema.optional(),
  blockedTeacherSlots: z
    .array(
      z.object({
        teacherKey: z.string().trim().min(1).max(160),
        dayOfWeek: z.number().int().min(0).max(4),
        periodIndex: z.number().int().min(1).max(8),
      }),
    )
    .max(100)
    .default([]),
  optimizationBudgetMs: z.number().int().min(100).max(MAX_SOLVER_TIME_MS).default(2_000),
  seed: z.number().int().min(1).max(2_147_483_647).default(1448),
});
export type MidTermRepairInput = z.input<typeof midTermRepairInputSchema>;
export type ParsedMidTermRepairInput = z.output<typeof midTermRepairInputSchema>;

// ─── Canonical Output DTO Interfaces ─────────────────────────────────────────

export interface SolverHardConflict {
  readonly code: string;
  readonly messageAr: string;
}

export interface SolverFloorMetrics {
  readonly totalFloorSwitches: number;
  readonly initialFloorSwitches: number;
  readonly avgSwitchesPerTeacher: number;
  readonly reductionPct: number;
  readonly teacherSwitches: ReadonlyArray<{
    readonly teacherKey: string;
    readonly teacherName: string;
    readonly switchesCount: number;
  }>;
}

export interface SolverConstraintAuditItem {
  readonly code: string;
  readonly labelAr: string;
  readonly status: "satisfied" | "partial" | "violated";
  readonly detailAr: string;
}

export interface PlcScheduledSlot {
  readonly groupId: string;
  readonly nameAr: string;
  readonly dayOfWeek: number;
  readonly periodIndex: number;
  readonly teacherKeys: readonly string[];
}

export interface SolveTimetableOutput {
  readonly ok: boolean;
  readonly status: "optimal" | "feasible" | "infeasible";
  readonly activityMode: ActivityScheduleMode;
  readonly activitySlot: DayPeriodCoord | null;
  readonly daysPerWeek: number;
  readonly periodsPerDay: number;
  readonly slots: readonly SolvedTimetableSlot[];
  readonly plcSlots: readonly PlcScheduledSlot[];
  readonly hardConflictsCount: number;
  readonly hardConflicts: readonly SolverHardConflict[];
  readonly fairnessReport: TimetableFairnessReport;
  readonly fairnessScore100: number;
  readonly initialFairnessScore100: number;
  readonly floorMetrics: SolverFloorMetrics;
  readonly constraintAudit: readonly SolverConstraintAuditItem[];
  readonly diagnosticsAr: readonly string[];
  readonly stats: {
    readonly elapsedMs: number;
    readonly lnsIterations: number;
    readonly acceptedMoves: number;
    readonly kempeEjections: number;
    readonly evaluatedStates: number;
    readonly totalSlots: number;
    readonly classCount: number;
    readonly teacherCount: number;
    readonly seed: number;
    readonly executedInWorker?: boolean;
  };
}

export interface KempeSwapStep {
  readonly stepIndex: number;
  readonly slotId: string;
  readonly classKey: string;
  readonly classLabel: string;
  readonly teacherKey: string;
  readonly teacherName: string;
  readonly subjectName: string;
  readonly fromDay: number;
  readonly fromPeriod: number;
  readonly toDay: number;
  readonly toPeriod: number;
  readonly reasonAr: string;
}

export interface KempeSwapOutput {
  readonly ok: boolean;
  readonly chainLength: number;
  readonly steps: readonly KempeSwapStep[];
  readonly updatedSlots: readonly SolvedTimetableSlot[];
  readonly hardConflictsCount: number;
  readonly beforeFairnessScore100: number;
  readonly afterFairnessScore100: number;
  readonly fairnessReport: TimetableFairnessReport;
  readonly summaryAr: string;
  readonly failureReasonAr?: string;
}

export interface MidTermChangedSlotDiff {
  readonly slotId: string;
  readonly classKey: string;
  readonly classLabel: string;
  readonly subjectName: string;
  readonly changeType: "moved" | "reassigned_teacher" | "added" | "removed";
  readonly before: {
    readonly dayOfWeek: number;
    readonly periodIndex: number;
    readonly teacherKey: string;
    readonly teacherName: string;
    readonly roomLabel?: string;
  } | null;
  readonly after: {
    readonly dayOfWeek: number;
    readonly periodIndex: number;
    readonly teacherKey: string;
    readonly teacherName: string;
    readonly roomLabel?: string;
  } | null;
  readonly reasonAr: string;
}

export interface MidTermRepairOutput {
  readonly ok: boolean;
  readonly totalBaseSlots: number;
  readonly unchangedSlotsCount: number;
  readonly changedSlotsCount: number;
  readonly preserveRatio: number; // 0..1
  readonly preserveRatioPct: number; // 0..100
  readonly hardConflictsCount: number;
  readonly hardConflicts: readonly SolverHardConflict[];
  readonly slots: readonly SolvedTimetableSlot[];
  readonly changedSlots: readonly MidTermChangedSlotDiff[];
  readonly affectedTeacherKeys: readonly string[];
  readonly affectedClassKeys: readonly string[];
  readonly beforeFairnessScore100: number;
  readonly afterFairnessScore100: number;
  readonly fairnessReport: TimetableFairnessReport;
  readonly floorMetrics: SolverFloorMetrics;
  readonly summaryAr: string;
  readonly elapsedMs: number;
  readonly executedInWorker?: boolean;
}

export type SolverWorkerRequest =
  | { readonly kind: "solve"; readonly payload: SolveTimetableInput }
  | { readonly kind: "midterm_repair"; readonly payload: MidTermRepairInput }
  | { readonly kind: "kempe_swap"; readonly payload: KempeSwapInput };

export type SolverWorkerResponse =
  | { readonly ok: true; readonly kind: "solve"; readonly result: SolveTimetableOutput }
  | { readonly ok: true; readonly kind: "midterm_repair"; readonly result: MidTermRepairOutput }
  | { readonly ok: true; readonly kind: "kempe_swap"; readonly result: KempeSwapOutput }
  | { readonly ok: false; readonly errorMessage: string };

// ─── Pure Helpers (Floor Metrics + Bridge to SCH-TIMING ImportedSlot) ───────

export function solvedSlotsToImportedSlots(
  slots: readonly SolvedTimetableSlot[],
): ImportedSlot[] {
  return slots.map(s => ({
    dayOfWeek: s.dayOfWeek,
    periodIndex: s.periodIndex,
    teacherKey: s.teacherKey,
    teacherName: s.teacherName,
    classLabel: s.classLabel,
    subjectName: s.subjectName,
    roomLabel: s.roomLabel,
    stageKey: s.stageKey ?? "secondary",
    durationPeriods: s.durationPeriods ?? 1,
    isLocked: s.isLocked ?? false,
    isWaitingReserve: s.isWaitingReserve ?? false,
  }));
}

export function computeFloorSwitchMetrics(
  slots: readonly SolvedTimetableSlot[],
  initialFloorSwitches?: number,
): SolverFloorMetrics {
  const byTeacher = new Map<
    string,
    { name: string; byDay: Map<number, Array<{ period: number; floor: number }>> }
  >();

  for (const slot of slots) {
    if (slot.isActivitySlot || slot.isWaitingReserve) continue;
    let t = byTeacher.get(slot.teacherKey);
    if (!t) {
      t = { name: slot.teacherName, byDay: new Map() };
      byTeacher.set(slot.teacherKey, t);
    }
    let arr = t.byDay.get(slot.dayOfWeek);
    if (!arr) {
      arr = [];
      t.byDay.set(slot.dayOfWeek, arr);
    }
    arr.push({ period: slot.periodIndex, floor: slot.floorNumber ?? 0 });
  }

  let totalFloorSwitches = 0;
  const teacherSwitches: Array<{ teacherKey: string; teacherName: string; switchesCount: number }> = [];

  for (const [teacherKey, info] of Array.from(byTeacher.entries())) {
    let switchesCount = 0;
    for (const daySlots of Array.from(info.byDay.values())) {
      daySlots.sort((a, b) => a.period - b.period);
      for (let i = 1; i < daySlots.length; i++) {
        const prev = daySlots[i - 1]!;
        const curr = daySlots[i]!;
        // Count vertical floor transition between consecutive/same-day lessons
        if (curr.floor !== prev.floor) {
          switchesCount += Math.abs(curr.floor - prev.floor);
        }
      }
    }
    totalFloorSwitches += switchesCount;
    teacherSwitches.push({
      teacherKey,
      teacherName: info.name,
      switchesCount,
    });
  }

  teacherSwitches.sort((a, b) => b.switchesCount - a.switchesCount);
  const teacherCount = Math.max(1, teacherSwitches.length);
  const baseline = initialFloorSwitches ?? totalFloorSwitches;
  const reductionPct =
    baseline > 0
      ? Number(Math.max(0, ((baseline - totalFloorSwitches) / baseline) * 100).toFixed(1))
      : 0;

  return {
    totalFloorSwitches,
    initialFloorSwitches: baseline,
    avgSwitchesPerTeacher: Number((totalFloorSwitches / teacherCount).toFixed(2)),
    reductionPct,
    teacherSwitches,
  };
}

// ─── Sample 5-Track Saudi High School Generator ──────────────────────────────

export interface Sample5TrackOptions {
  /** Number of class sections per selected track (default 2 => 10 classes; 4 => 20 classes / 620+ slots). */
  classesPerTrack?: number;
  /** Selected tracks (defaults to all 5 Saudi High School tracks). */
  tracks?: readonly SaudiHsTrackCode[];
  /** KS-10 activity schedule mode (default `"with_activity"`). */
  activityMode?: ActivityScheduleMode;
  /** Activity slot coordinate when `activityMode === "with_activity"`. */
  activitySlot?: DayPeriodCoord;
  /** Include representative non-medical Care Cards (`بطاقات الرعاية`). */
  includeCareCards?: boolean;
  /** Include PLC / Committee common-slot carving groups. */
  includePlcGroups?: boolean;
  /** Include a visiting `معلم مكمّل` teacher available on specific days. */
  includeMakmalTeacher?: boolean;
  /** Deterministic PRNG seed. */
  seed?: number;
  /** Solver LNS optimization budget in ms. */
  optimizationBudgetMs?: number;
}

const ARABIC_TEACHER_SURNAMES = [
  "العنزي",
  "العتيبي",
  "القحطاني",
  "الدوسري",
  "الشمري",
  "الزهراني",
  "الغامدي",
  "الحربي",
  "الشهري",
  "السبيعي",
  "المطيري",
  "العسيري",
  "البلوي",
  "الرشيدي",
  "الجهني",
  "المالكي",
  "الأحمدي",
  "السلمي",
  "الخالدي",
  "التميمي",
] as const;

const ARABIC_TEACHER_GIVEN = [
  "خالد",
  "عبدالله",
  "فهد",
  "سعد",
  "سلطان",
  "محمد",
  "أحمد",
  "سلمان",
  "بدر",
  "نايف",
  "تركي",
  "فيصل",
  "عبدالرحمن",
  "عمر",
  "ماجد",
  "يوسف",
  "طارق",
  "وليد",
  "سعود",
  "زياد",
] as const;

const SECTION_LETTERS = ["أ", "ب", "ج", "د", "هـ", "و", "ز", "ح"] as const;

/**
 * Generates a realistic, mathematically feasible 5-Track Saudi High School timetabling instance
 * with authentic MoE 1446–1448هـ track subjects, multi-floor classrooms, specialty labs,
 * strictly non-medical Care Cards, PLC common-slot groups, and optional visiting (`معلم مكمّل`) staff.
 */
export function buildSample5TrackHighSchoolProblem(
  options: Sample5TrackOptions = {},
): SolveTimetableInput {
  const tracks: readonly SaudiHsTrackCode[] =
    options.tracks && options.tracks.length > 0 ? options.tracks : SAUDI_HS_TRACK_CODES;
  const classesPerTrack = Math.max(1, Math.min(8, Math.floor(options.classesPerTrack ?? 2)));
  const activityMode: ActivityScheduleMode = options.activityMode ?? "with_activity";
  const activitySlot: DayPeriodCoord = options.activitySlot ?? DEFAULT_ACTIVITY_SLOT;
  const includeCareCards = options.includeCareCards ?? true;
  const includePlcGroups = options.includePlcGroups ?? true;
  const includeMakmalTeacher = options.includeMakmalTeacher ?? true;
  const seed = options.seed ?? 1448;
  const optimizationBudgetMs = options.optimizationBudgetMs ?? 2_200;

  const classes: SolverClassInput[] = [];
  const rooms: SolverRoomInput[] = [];

  // 1. Build classes spread across Floors 0 (Ground), 1 (First), and 2 (Second)
  let classSeq = 0;
  for (const trackCode of tracks) {
    const spec = SAUDI_HS_TRACK_MAP[trackCode];
    for (let idx = 0; idx < classesPerTrack; idx++) {
      const gradeLevel = idx % 2 === 0 ? 11 : 12;
      const gradeAr = gradeLevel === 11 ? "ثاني" : "ثالث";
      const letter = SECTION_LETTERS[idx % SECTION_LETTERS.length]!;
      const floorNumber = idx === 0 ? 0 : idx % 3 === 1 ? 1 : 2;
      const classKey = `cls_${trackCode}_${idx + 1}`;
      const homeroomKey = `room_home_${classSeq + 1}`;
      const homeroomLabel = `قاعة ${floorNumber === 0 ? "أرضي" : `دور ${floorNumber}`}-${classSeq + 1}`;

      rooms.push({
        key: homeroomKey,
        labelAr: homeroomLabel,
        roomKind: "homeroom",
        floorNumber,
        concurrentCapacity: 1,
      });

      classes.push({
        key: classKey,
        labelAr: `${gradeAr} ثانوي ${letter} — ${spec.shortNameAr}`,
        trackCode,
        gradeLevel,
        floorNumber,
        homeroomKey,
        homeroomLabel,
        stageKey: "secondary",
      });
      classSeq += 1;
    }
  }

  // Add 2 extra ground-floor shared homerooms so `ground_floor_only` Care Cards can always place cleanly
  for (let g = 1; g <= Math.max(2, classesPerTrack); g++) {
    rooms.push({
      key: `room_ground_shared_${g}`,
      labelAr: `قاعة الدور الأرضي المساندة ${g}`,
      roomKind: "homeroom",
      floorNumber: 0,
      concurrentCapacity: 1,
    });
  }

  // 2. Collect raw lesson requests per department to size teacher & lab pools realistically
  interface RawClassSubjectDemand {
    classItem: SolverClassInput;
    subject: HsTrackSubjectTemplate;
  }
  const rawDemands: RawClassSubjectDemand[] = [];
  const roomKindDemandCounts = new Map<SolverRoomKind, number>();

  for (const classItem of classes) {
    const spec = SAUDI_HS_TRACK_MAP[classItem.trackCode];
    for (const subject of spec.subjects) {
      rawDemands.push({ classItem, subject });
      if (subject.requiredRoomKind && subject.requiredRoomKind !== "homeroom") {
        roomKindDemandCounts.set(
          subject.requiredRoomKind,
          (roomKindDemandCounts.get(subject.requiredRoomKind) ?? 0) + subject.weeklyPeriods,
        );
      }
    }
  }

  // 3. Provision specialty rooms/labs proportional to demand (floor 0 or floor 1)
  const specialtyKinds: SolverRoomKind[] = [
    "science_lab",
    "cs_lab",
    "health_lab",
    "quran_lab",
    "pe_court",
  ];
  for (const kind of specialtyKinds) {
    const demand = roomKindDemandCounts.get(kind) ?? 0;
    if (demand <= 0) continue;
    // Target ~60% peak lab utilization so labs are realistically contended yet always feasible
    const count = Math.max(1, Math.ceil(demand / 20));
    const floor = kind === "pe_court" || kind === "quran_lab" ? 0 : 1;
    for (let r = 1; r <= count; r++) {
      rooms.push({
        key: `room_${kind}_${r}`,
        labelAr: `${SOLVER_ROOM_KIND_LABELS_AR[kind]} ${r}`,
        roomKind: kind,
        floorNumber: floor,
        concurrentCapacity: kind === "pe_court" ? 2 : 1,
      });
    }
  }

  // 4. Allocate realistic teachers per department (target load 15–20 periods, statutory quota 20–24)
  const demandsByDept = new Map<string, RawClassSubjectDemand[]>();
  for (const d of rawDemands) {
    const arr = demandsByDept.get(d.subject.departmentAr) ?? [];
    arr.push(d);
    demandsByDept.set(d.subject.departmentAr, arr);
  }

  const teachers: SolverTeacherInput[] = [];
  const lessons: SolverLessonDemand[] = [];
  const deptTeacherKeys = new Map<string, string[]>();
  let teacherIdx = 0;

  const makeTeacherName = (idx: number): string => {
    const given = ARABIC_TEACHER_GIVEN[idx % ARABIC_TEACHER_GIVEN.length]!;
    const surname =
      ARABIC_TEACHER_SURNAMES[
        (idx + Math.floor(idx / ARABIC_TEACHER_GIVEN.length) * 3) % ARABIC_TEACHER_SURNAMES.length
      ]!;
    return `أ. ${given} ${surname}`;
  };

  for (const [dept, deptDemands] of Array.from(demandsByDept.entries())) {
    // Group by floor first so teachers naturally cluster on fewer floors (realistic school assignment)
    const sortedDemands = [...deptDemands].sort((a, b) => {
      if (a.classItem.floorNumber !== b.classItem.floorNumber) {
        return a.classItem.floorNumber - b.classItem.floorNumber;
      }
      return b.subject.weeklyPeriods - a.subject.weeklyPeriods;
    });

    const totalPeriods = sortedDemands.reduce((s, x) => s + x.subject.weeklyPeriods, 0);
    // Keep average teacher load <= 18 periods/week for generous fairness & Care Card headroom
    const targetMaxPerTeacher = 18;
    const teacherCount = Math.max(1, Math.ceil(totalPeriods / targetMaxPerTeacher));

    const pool: Array<{
      key: string;
      nameAr: string;
      assignedPeriods: number;
      preferredFloor: number;
      floorsUsed: Set<number>;
    }> = [];

    for (let t = 0; t < teacherCount; t++) {
      const key = `t_${dept.replace(/\s+/g, "_")}_${t + 1}`;
      const nameAr = makeTeacherName(teacherIdx++);
      pool.push({
        key,
        nameAr,
        assignedPeriods: 0,
        preferredFloor: t % 3,
        floorsUsed: new Set<number>(),
      });
    }

    // Greedy balanced bin-packing respecting floor locality & max 21 periods/teacher
    for (const item of sortedDemands) {
      pool.sort((a, b) => {
        const aOver = a.assignedPeriods + item.subject.weeklyPeriods > 21 ? 1 : 0;
        const bOver = b.assignedPeriods + item.subject.weeklyPeriods > 21 ? 1 : 0;
        if (aOver !== bOver) return aOver - bOver;
        if (a.assignedPeriods !== b.assignedPeriods) return a.assignedPeriods - b.assignedPeriods;
        const aFloorPenalty = Math.abs(a.preferredFloor - item.classItem.floorNumber);
        const bFloorPenalty = Math.abs(b.preferredFloor - item.classItem.floorNumber);
        return aFloorPenalty - bFloorPenalty;
      });
      const chosen = pool[0]!;
      chosen.assignedPeriods += item.subject.weeklyPeriods;
      chosen.floorsUsed.add(item.classItem.floorNumber);

      lessons.push({
        id: `lsn_${item.classItem.key}_${item.subject.code}`,
        classKey: item.classItem.key,
        classLabel: item.classItem.labelAr,
        subjectName: item.subject.nameAr,
        teacherKey: chosen.key,
        teacherName: chosen.nameAr,
        weeklyPeriods: item.subject.weeklyPeriods,
        durationPeriods: item.subject.durationPeriods ?? 1,
        requiredRoomKind: item.subject.requiredRoomKind ?? "homeroom",
        roomKey:
          !item.subject.requiredRoomKind || item.subject.requiredRoomKind === "homeroom"
            ? item.classItem.homeroomKey
            : undefined,
        isHeavySubject: item.subject.isHeavySubject ?? false,
        allowSameDayRepeat: item.subject.allowSameDayRepeat ?? false,
      });
    }

    const activePool = pool.filter(p => p.assignedPeriods > 0);
    deptTeacherKeys.set(
      dept,
      activePool.map(p => p.key),
    );

    for (const p of activePool) {
      const statutoryQuota = Math.max(20, Math.min(24, p.assignedPeriods + 4));
      teachers.push({
        key: p.key,
        nameAr: p.nameAr,
        weeklyQuota: statutoryQuota,
        subjectPrimaryAr: dept,
        blockedSlots: [],
        isMakmalVisiting: false,
        preferredFloor: p.floorsUsed.size > 0 ? Math.min(...Array.from(p.floorsUsed)) : 0,
        supervisionCount: 0,
      });
    }
  }

  // 5. Optional visiting teacher (`معلم مكمّل`) on Law department if light enough (<= 14 periods -> 3 days)
  if (includeMakmalTeacher) {
    const lawTeachers = deptTeacherKeys.get("الدراسات القانونية") ?? [];
    if (lawTeachers.length > 0) {
      const candidateKey = lawTeachers[0]!;
      const load = lessons
        .filter(l => l.teacherKey === candidateKey)
        .reduce((sum, l) => sum + l.weeklyPeriods, 0);
      const tObj = teachers.find(t => t.key === candidateKey);
      if (tObj && load <= 15) {
        tObj.isMakmalVisiting = true;
        tObj.allowedDays = [0, 1, 2]; // الأحد – الثلاثاء (مكمّل 3 أيام)
      }
    }
  }

  // 6. Strictly non-medical Care Cards (`بطاقات الرعاية` — PDPL safe!)
  const careCards: SolverCareCard[] = [];
  if (includeCareCards && teachers.length >= 4) {
    const eligibleTeachers = teachers.filter(t => !t.isMakmalVisiting);
    const loadMap = new Map<string, number>();
    for (const l of lessons) {
      loadMap.set(l.teacherKey, (loadMap.get(l.teacherKey) ?? 0) + l.weeklyPeriods);
    }

    const tNoP1 = eligibleTeachers.find(t => (loadMap.get(t.key) ?? 0) <= 20);
    if (tNoP1) {
      careCards.push({
        id: "cc_no_p1",
        teacherKey: tNoP1.key,
        teacherNameAr: tNoP1.nameAr,
        ruleCode: "no_period_1",
        ruleLabelAr: CARE_CARD_RULE_LABELS_AR.no_period_1,
        priorityLevel: "hard",
        operationalNoteAr: "تنسيق تشغيلي معتمد للإعفاء من الحصة الأولى طوال الأسبوع.",
        isActive: true,
      });
    }

    const tNoLast = eligibleTeachers.find(
      t => t.key !== tNoP1?.key && (loadMap.get(t.key) ?? 0) <= 20,
    );
    if (tNoLast) {
      careCards.push({
        id: "cc_no_last",
        teacherKey: tNoLast.key,
        teacherNameAr: tNoLast.nameAr,
        ruleCode: "no_last_period",
        ruleLabelAr: CARE_CARD_RULE_LABELS_AR.no_last_period,
        priorityLevel: "hard",
        operationalNoteAr: "تنظيم جدولي معتمد للانصراف قبل الحصة الأخيرة.",
        isActive: true,
      });
    }

    const tMax3 = eligibleTeachers.find(
      t => t.key !== tNoP1?.key && t.key !== tNoLast?.key && (loadMap.get(t.key) ?? 0) <= 20,
    );
    if (tMax3) {
      careCards.push({
        id: "cc_max_3_consec",
        teacherKey: tMax3.key,
        teacherNameAr: tMax3.nameAr,
        ruleCode: "max_3_consecutive",
        ruleLabelAr: CARE_CARD_RULE_LABELS_AR.max_3_consecutive,
        priorityLevel: "hard",
        operationalNoteAr: "ضبط تتابع الحصص بما لا يتجاوز ثلاث حصص متصلة.",
        isActive: true,
      });
    }

    // Pick a homeroom teacher for `ground_floor_only`
    const homeroomOnlyTeacher = eligibleTeachers.find(t => {
      if (t.key === tNoP1?.key || t.key === tNoLast?.key || t.key === tMax3?.key) return false;
      const tLessons = lessons.filter(l => l.teacherKey === t.key);
      return tLessons.length > 0 && tLessons.every(l => l.requiredRoomKind === "homeroom");
    });
    if (homeroomOnlyTeacher) {
      careCards.push({
        id: "cc_ground_floor",
        teacherKey: homeroomOnlyTeacher.key,
        teacherNameAr: homeroomOnlyTeacher.nameAr,
        ruleCode: "ground_floor_only",
        ruleLabelAr: CARE_CARD_RULE_LABELS_AR.ground_floor_only,
        priorityLevel: "hard",
        operationalNoteAr: "تخصيص القاعات في الدور الأرضي فقط لتسهيل الحركة اليومية.",
        isActive: true,
      });
    }
  }

  // 7. PLC / Committee Common-Slot Carving Groups
  const plcGroups: SolverPlcGroup[] = [];
  if (includePlcGroups) {
    const mathKeys = (deptTeacherKeys.get("الرياضيات") ?? []).slice(0, 4);
    if (mathKeys.length >= 2) {
      plcGroups.push({
        id: "plc_math",
        nameAr: "مجتمع التعلم المهني للرياضيات (PLC)",
        teacherKeys: mathKeys,
        pinnedSlot: { dayOfWeek: 1, periodIndex: 4 }, // الاثنين ح4
      });
    }
    const engKeys = (deptTeacherKeys.get("اللغة الإنجليزية") ?? []).slice(0, 4);
    if (engKeys.length >= 2) {
      plcGroups.push({
        id: "plc_english",
        nameAr: "مجتمع التعلم المهني للغة الإنجليزية (PLC)",
        teacherKeys: engKeys,
        pinnedSlot: { dayOfWeek: 3, periodIndex: 4 }, // الأربعاء ح4
      });
    }
  }

  return {
    titleAr: `جدول الثانوية المطورة (${tracks.length} مسارات — ${classes.length} شعبة)`,
    daysPerWeek: 5,
    periodsPerDay: 7,
    activityMode,
    activitySlot,
    tracksEnabled: [...tracks],
    classes,
    teachers,
    rooms,
    lessons,
    plcGroups,
    careCards,
    lockedSlots: [],
    breakAfterPeriod: 3,
    optimizationBudgetMs,
    seed,
  };
}

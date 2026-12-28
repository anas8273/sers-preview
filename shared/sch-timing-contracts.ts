/**
 * SERS v8.1-S9 — School Timing & Daily Operations (`SCH-TIMING` Mode A)
 * Shared Contracts, Pure Algorithms & Saudi Operational Standards.
 *
 * Canonical source of truth shared across:
 * - Drizzle MySQL 8.4 schema (`drizzle/sch-timing.ts`)
 * - Pure-JS importers (`server/v8-timing-importers.ts`)
 * - tRPC backend router (`server/v8-sch-timing-router.ts`)
 * - React UI (`client/src/pages/SchoolTimingPage.tsx`, `KioskDisplayPage.tsx`, `PublicStaffVotePage.tsx`)
 *
 * Locked invariants:
 * - Saudi MoE official terminology (`مدير / مديرة المدرسة`; zero legacy terms).
 * - Zero browser scraping; safe file import only.
 * - PDPL privacy: non-Saudi Iqama stores masked last-4 digits only; public kiosk/poll DTOs expose zero sensitive PII.
 */

import { z } from "zod";

// ─── Structured Error & Conflict Codes ───────────────────────────────────────

export const WAITING_SLOT_ALREADY_ASSIGNED_CODE = "WAITING_SLOT_ALREADY_ASSIGNED" as const;
export const MDB_FALLBACK_TO_EXCEL_CODE = "MDB_FALLBACK_TO_EXCEL" as const;
export const STAFF_POLL_DUPLICATE_VOTE_CODE = "STAFF_POLL_DUPLICATE_VOTE" as const;
export const STAFF_POLL_CLOSED_CODE = "STAFF_POLL_CLOSED" as const;
export const TIMING_IMPORT_INVALID_CODE = "TIMING_IMPORT_INVALID" as const;
export const IQAMA_ADMIN_FORBIDDEN_CODE = "IQAMA_ADMIN_FORBIDDEN" as const;

// ─── Core Enums & Constants ──────────────────────────────────────────────────

export const IMPORT_SOURCE_KINDS = [
  "asc_oman_xml",
  "alurf_mdb",
  "excel_matrix",
  "excel_flat",
] as const;
export type ImportSourceKind = (typeof IMPORT_SOURCE_KINDS)[number];

export const IMPORT_SOURCE_LABELS_AR: Readonly<Record<ImportSourceKind, string>> = Object.freeze({
  asc_oman_xml: "برنامج aSc TimeTables (OmanXML)",
  alurf_mdb: "جداول العرف 7 (.mdb)",
  excel_matrix: "مصفوفة إكسل / CSV (المعلمون × الحصص)",
  excel_flat: "جدول إكسل / CSV مسطّح (نور / مدرستي)",
});

export const BELL_SCHEDULE_MODES = ["winter", "summer", "ramadan", "exam"] as const;
export type BellScheduleMode = (typeof BELL_SCHEDULE_MODES)[number];

export const BELL_SCHEDULE_MODE_LABELS_AR: Readonly<Record<BellScheduleMode, string>> = Object.freeze({
  winter: "التوقيت الشتوي",
  summer: "التوقيت الصيفي",
  ramadan: "توقيت شهر رمضان المبارك",
  exam: "توقيت أيام الاختبارات",
});

export const BELL_PERIOD_KINDS = [
  "assembly",
  "period",
  "break",
  "prayer",
  "dismissal",
  "exam_session",
] as const;
export type BellPeriodKind = (typeof BELL_PERIOD_KINDS)[number];

export const COMPLEX_STAGE_KEYS = ["primary", "intermediate", "secondary"] as const;
export type ComplexStageKey = (typeof COMPLEX_STAGE_KEYS)[number];

export const COMPLEX_STAGE_LABELS_AR: Readonly<Record<ComplexStageKey, string>> = Object.freeze({
  primary: "المرحلة الابتدائية",
  intermediate: "المرحلة المتوسطة",
  secondary: "المرحلة الثانوية",
});

export const SAUDI_SCHOOL_DAYS = [
  { dayOfWeek: 0, labelAr: "الأحد", shortAr: "أحد" },
  { dayOfWeek: 1, labelAr: "الاثنين", shortAr: "اثنين" },
  { dayOfWeek: 2, labelAr: "الثلاثاء", shortAr: "ثلاثاء" },
  { dayOfWeek: 3, labelAr: "الأربعاء", shortAr: "أربعاء" },
  { dayOfWeek: 4, labelAr: "الخميس", shortAr: "خميس" },
] as const;

export const WAITING_ESCALATION_TIERS = [
  "tier1_free_teacher",
  "tier2_activity_admin_backup",
  "tier3_class_merge_vp",
] as const;
export type WaitingEscalationTier = (typeof WAITING_ESCALATION_TIERS)[number];

export const WAITING_ESCALATION_TIER_LABELS_AR: Readonly<Record<WaitingEscalationTier, string>> =
  Object.freeze({
    tier1_free_teacher: "المستوى 1 — معلم شاغر (الانتظار العادل)",
    tier2_activity_admin_backup: "المستوى 2 — إسناد النشاط والمصادر والإداريين",
    tier3_class_merge_vp: "المستوى 3 — دمج فصول آمن / إشراف الوكيل المباشر",
  });

export const WAITING_ASSIGNMENT_STATUSES = [
  "assigned",
  "accepted",
  "declined",
  "reassigned_after_exit",
  "completed",
  "cancelled",
] as const;
export type WaitingAssignmentStatus = (typeof WAITING_ASSIGNMENT_STATUSES)[number];

export const ABSENCE_EVENT_TYPES = [
  "full_day_absence",
  "morning_tardy",
  "early_exit_permission",
  "official_assignment",
  "sick_leave",
] as const;
export type AbsenceEventType = (typeof ABSENCE_EVENT_TYPES)[number];

export const ABSENCE_SOURCES = ["manual", "huduri_csv", "noor_csv", "faris_csv"] as const;
export type AbsenceSource = (typeof ABSENCE_SOURCES)[number];

export const WAITING_REASON_CODES = [
  "sick_leave",
  "emergency_leave",
  "early_exit",
  "official_assignment",
  "training",
  "unexcused",
  "other",
] as const;
export type WaitingReasonCode = (typeof WAITING_REASON_CODES)[number];

export const WAITING_REASON_LABELS_AR: Readonly<Record<WaitingReasonCode, string>> = Object.freeze({
  sick_leave: "إجازة مرضية",
  emergency_leave: "إجازة اضطرارية",
  early_exit: "استئذان خروج مبكر",
  official_assignment: "تكليف رسمي / مهمة عمل",
  training: "دورة تدريبية / لقاء تربوي",
  unexcused: "غياب طارئ غير مسبق",
  other: "ظرف تشغيلي آخر",
});

export const DUTY_KINDS = [
  "morning_arrival",
  "recess_supervision",
  "prayer_supervision",
  "dismissal_supervision",
  "gate_safety",
] as const;
export type DutyKind = (typeof DUTY_KINDS)[number];

export const DUTY_KIND_LABELS_AR: Readonly<Record<DutyKind, string>> = Object.freeze({
  morning_arrival: "المناوبة الصباحية (الاصطفاف)",
  recess_supervision: "إشراف الفسحة",
  prayer_supervision: "إشراف صلاة الظهر",
  dismissal_supervision: "المناوبة المسائية (الانصراف)",
  gate_safety: "إشراف البوابة والسلامة",
});

export const SAFE_DRILL_TYPES = [
  "fire_evacuation",
  "earthquake_drill",
  "weather_shelter",
  "medical_emergency",
  "security_lockdown",
] as const;
export type SafeDrillType = (typeof SAFE_DRILL_TYPES)[number];

export const SAFE_DRILL_TYPE_LABELS_AR: Readonly<Record<SafeDrillType, string>> = Object.freeze({
  fire_evacuation: "إخلاء حريق فرضي",
  earthquake_drill: "تجربة سلامة الزلازل",
  weather_shelter: "احتماء تقلبات جوية",
  medical_emergency: "استجابة طوارئ صحية",
  security_lockdown: "إغلاق أمني احترازي",
});

export const SAFE_DRILL_STATUSES = ["active", "completed", "cancelled"] as const;
export type SafeDrillStatus = (typeof SAFE_DRILL_STATUSES)[number];

export const IQAMA_ALERT_LEVELS = [
  "safe",
  "warn_90d",
  "warn_60d",
  "urgent_30d",
  "expired",
] as const;
export type IqamaAlertLevel = (typeof IQAMA_ALERT_LEVELS)[number];

export const IQAMA_STATUSES = ["active", "renewal_in_progress", "renewed", "archived"] as const;
export type IqamaStatus = (typeof IQAMA_STATUSES)[number];

export const STAFF_POLL_STATUSES = ["open", "closed"] as const;
export type StaffPollStatus = (typeof STAFF_POLL_STATUSES)[number];

export const STAFF_POLL_CATEGORIES = [
  "term_plan",
  "timing_preference",
  "activity_schedule",
  "committee_selection",
  "general",
] as const;
export type StaffPollCategory = (typeof STAFF_POLL_CATEGORIES)[number];

// ─── Arabic Name Normalizer (Zero-Duplication Entity Reconciliation) ─────────

const ARABIC_DIACRITICS_RE =
  /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7-\u06E8\u06EA-\u06ED]/g;
const HONORIFIC_PREFIX_RE = /^(?:أ\.|أ\/|استاذة|استاذ|المعلمة|المعلم|الاستاذة|الاستاذ|د\.|م\.)\s+/;

export function normalizeArabicPersonName(input: string): string {
  const cleaned = input
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىي]/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.replace(HONORIFIC_PREFIX_RE, "").trim().toLowerCase();
}

// ─── Canonical Timetable Import & Bell Schemas ───────────────────────────────

export interface BellPeriodItem {
  order: number;
  kind: BellPeriodKind;
  periodIndex?: number | null;
  labelAr: string;
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM"
  durationMinutes: number;
  stageKey?: ComplexStageKey;
  chimeKind?: "period" | "adhan" | "evacuation" | "none";
}

export const bellPeriodItemSchema = z.object({
  order: z.number().int().min(1).max(30),
  kind: z.enum(BELL_PERIOD_KINDS),
  periodIndex: z.number().int().min(1).max(12).nullable().optional(),
  labelAr: z.string().trim().min(1).max(120),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  durationMinutes: z.number().int().min(1).max(240),
  stageKey: z.enum(COMPLEX_STAGE_KEYS).optional(),
  chimeKind: z.enum(["period", "adhan", "evacuation", "none"]).optional(),
});

export interface ImportedSlot {
  dayOfWeek: number; // 0=Sun .. 4=Thu
  periodIndex: number; // 1..8
  teacherName: string;
  teacherKey?: string;
  classLabel: string;
  subjectName: string;
  roomLabel?: string;
  stageKey?: ComplexStageKey;
  durationPeriods?: number;
  isLocked?: boolean;
  isWaitingReserve?: boolean;
}

export const importedSlotSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  periodIndex: z.number().int().min(1).max(12),
  teacherName: z.string().trim().min(1).max(160),
  teacherKey: z.string().trim().max(160).optional(),
  classLabel: z.string().trim().min(1).max(80),
  subjectName: z.string().trim().min(1).max(120),
  roomLabel: z.string().trim().max(80).optional(),
  stageKey: z.enum(COMPLEX_STAGE_KEYS).optional(),
  durationPeriods: z.number().int().min(1).max(4).optional(),
  isLocked: z.boolean().optional(),
  isWaitingReserve: z.boolean().optional(),
});

export interface TimetableImportWarning {
  code: string;
  severity: "info" | "warn" | "error";
  messageAr: string;
}

export interface ImportedTeacherMeta {
  key: string;
  nameAr: string;
  subjectPrimaryAr?: string;
  weeklyQuota?: number;
  supervisionDays?: number[];
  isMakmalVisiting?: boolean;
  exemptFromWaiting?: boolean;
}

export interface ImportedClassMeta {
  key: string;
  labelAr: string;
  gradeLevel?: number;
  stageKey?: ComplexStageKey;
}

export interface ImportedSubjectMeta {
  key: string;
  nameAr: string;
}

export interface TimetableImportPayload {
  sourceKind: ImportSourceKind;
  titleAr: string;
  stageKey: ComplexStageKey;
  complexStagesEnabled?: ComplexStageKey[];
  daysPerWeek: number;
  periodsPerDay: number;
  teachers: ImportedTeacherMeta[];
  classes: ImportedClassMeta[];
  subjects: ImportedSubjectMeta[];
  slots: ImportedSlot[];
  detectedPeriods?: BellPeriodItem[];
  warnings: TimetableImportWarning[];
  detectedEncoding?: string;
}

export const timetableImportPayloadSchema = z.object({
  sourceKind: z.enum(IMPORT_SOURCE_KINDS),
  titleAr: z.string().trim().min(2).max(200),
  stageKey: z.enum(COMPLEX_STAGE_KEYS).default("primary"),
  complexStagesEnabled: z.array(z.enum(COMPLEX_STAGE_KEYS)).optional(),
  daysPerWeek: z.number().int().min(1).max(6).default(5),
  periodsPerDay: z.number().int().min(1).max(12).default(7),
  teachers: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(160),
        nameAr: z.string().trim().min(1).max(160),
        subjectPrimaryAr: z.string().trim().max(120).optional(),
        weeklyQuota: z.number().int().min(1).max(35).optional(),
        supervisionDays: z.array(z.number().int().min(0).max(6)).optional(),
        isMakmalVisiting: z.boolean().optional(),
        exemptFromWaiting: z.boolean().optional(),
      }),
    )
    .default([]),
  classes: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(100),
        labelAr: z.string().trim().min(1).max(100),
        gradeLevel: z.number().int().min(1).max(12).optional(),
        stageKey: z.enum(COMPLEX_STAGE_KEYS).optional(),
      }),
    )
    .default([]),
  subjects: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(120),
        nameAr: z.string().trim().min(1).max(120),
      }),
    )
    .default([]),
  slots: z.array(importedSlotSchema).min(1),
  detectedPeriods: z.array(bellPeriodItemSchema).optional(),
  warnings: z
    .array(
      z.object({
        code: z.string(),
        severity: z.enum(["info", "warn", "error"]),
        messageAr: z.string(),
      }),
    )
    .default([]),
  detectedEncoding: z.string().optional(),
});

// ─── Time Helpers & Default Saudi Bell Profiles ──────────────────────────────

export function parseTimeToMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return 0;
  const h = Math.max(0, Math.min(23, Number(match[1])));
  const m = Math.max(0, Math.min(59, Number(match[2])));
  return h * 60 + m;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function buildDefaultBellPeriods(
  mode: BellScheduleMode,
  stageKey: ComplexStageKey = "primary",
): BellPeriodItem[] {
  const periodLen =
    mode === "ramadan"
      ? 35
      : mode === "exam"
        ? 120
        : stageKey === "secondary"
          ? 50
          : 45;

  if (mode === "exam") {
    return [
      { order: 1, kind: "assembly", periodIndex: null, labelAr: "دخول اللجان وتوزيع الأوراق", startTime: "07:15", endTime: "07:30", durationMinutes: 15, stageKey, chimeKind: "period" },
      { order: 2, kind: "exam_session", periodIndex: 1, labelAr: "الفترة الاختبارية الأولى", startTime: "07:30", endTime: "09:30", durationMinutes: 120, stageKey, chimeKind: "period" },
      { order: 3, kind: "break", periodIndex: null, labelAr: "استراحة ما بين الفترتين", startTime: "09:30", endTime: "10:00", durationMinutes: 30, stageKey, chimeKind: "period" },
      { order: 4, kind: "exam_session", periodIndex: 2, labelAr: "الفترة الاختبارية الثانية", startTime: "10:00", endTime: "12:00", durationMinutes: 120, stageKey, chimeKind: "period" },
      { order: 5, kind: "dismissal", periodIndex: null, labelAr: "انصراف الطلبة", startTime: "12:00", endTime: "12:15", durationMinutes: 15, stageKey, chimeKind: "period" },
    ];
  }

  const assemblyStart = mode === "summer" ? 6 * 60 + 15 : mode === "ramadan" ? 9 * 60 + 15 : 6 * 60 + 45;
  const breakDuration = mode === "ramadan" ? 15 : 25;
  const prayerDuration = mode === "ramadan" ? 25 : 20;
  const totalPeriods = mode === "ramadan" ? 6 : 7;

  const items: BellPeriodItem[] = [];
  let cursor = assemblyStart;
  let order = 1;

  items.push({
    order: order++,
    kind: "assembly",
    periodIndex: null,
    labelAr: "الاصطفاف الصباحي",
    startTime: formatMinutesToHHMM(cursor),
    endTime: formatMinutesToHHMM(cursor + 15),
    durationMinutes: 15,
    stageKey,
    chimeKind: "period",
  });
  cursor += 15;

  const ordinalLabels = [
    "الحصة الأولى",
    "الحصة الثانية",
    "الحصة الثالثة",
    "الحصة الرابعة",
    "الحصة الخامسة",
    "الحصة السادسة",
    "الحصة السابعة",
  ];

  for (let p = 1; p <= totalPeriods; p++) {
    items.push({
      order: order++,
      kind: "period",
      periodIndex: p,
      labelAr: ordinalLabels[p - 1] ?? `الحصة ${p}`,
      startTime: formatMinutesToHHMM(cursor),
      endTime: formatMinutesToHHMM(cursor + periodLen),
      durationMinutes: periodLen,
      stageKey,
      chimeKind: "period",
    });
    cursor += periodLen;

    if (p === 3) {
      items.push({
        order: order++,
        kind: "break",
        periodIndex: null,
        labelAr: "الفسحة المدرسية",
        startTime: formatMinutesToHHMM(cursor),
        endTime: formatMinutesToHHMM(cursor + breakDuration),
        durationMinutes: breakDuration,
        stageKey,
        chimeKind: "period",
      });
      cursor += breakDuration;
    }

    if (p === 5) {
      items.push({
        order: order++,
        kind: "prayer",
        periodIndex: null,
        labelAr: "صلاة الظهر",
        startTime: formatMinutesToHHMM(cursor),
        endTime: formatMinutesToHHMM(cursor + prayerDuration),
        durationMinutes: prayerDuration,
        stageKey,
        chimeKind: "adhan",
      });
      cursor += prayerDuration;
    }
  }

  items.push({
    order: order++,
    kind: "dismissal",
    periodIndex: null,
    labelAr: "الانصراف المدرسي",
    startTime: formatMinutesToHHMM(cursor),
    endTime: formatMinutesToHHMM(cursor + 10),
    durationMinutes: 10,
    stageKey,
    chimeKind: "period",
  });

  return items;
}

/**
 * Resolves all teaching/exam period indices whose endTime > effectiveFromTime.
 * Used by the 9:00 AM Early-Exit Permission auto-cascade (`Scenario 3`).
 */
export function resolveAffectedPeriodsAfterExit(
  periods: readonly BellPeriodItem[],
  effectiveFromTime: string,
): number[] {
  const exitMin = parseTimeToMinutes(effectiveFromTime);
  const affected: number[] = [];
  for (const item of periods) {
    if (
      (item.kind === "period" || item.kind === "exam_session") &&
      typeof item.periodIndex === "number" &&
      parseTimeToMinutes(item.endTime) > exitMin
    ) {
      affected.push(item.periodIndex);
    }
  }
  return Array.from(new Set(affected)).sort((a, b) => a - b);
}

// ─── 15 Saudi Cities Adhan Prayer Times (`KS-10`) ────────────────────────────

export interface SaudiCityAdhanMeta {
  readonly id: string;
  readonly nameAr: string;
  readonly regionAr: string;
  readonly latitude: number;
  readonly longitude: number;
}

export const SAUDI_CITIES_ADHAN = [
  { id: "riyadh", nameAr: "الرياض", regionAr: "منطقة الرياض", latitude: 24.7136, longitude: 46.6753 },
  { id: "makkah", nameAr: "مكة المكرمة", regionAr: "منطقة مكة المكرمة", latitude: 21.3891, longitude: 39.8579 },
  { id: "madinah", nameAr: "المدينة المنورة", regionAr: "منطقة المدينة المنورة", latitude: 24.5247, longitude: 39.5692 },
  { id: "jeddah", nameAr: "جدة", regionAr: "منطقة مكة المكرمة", latitude: 21.4858, longitude: 39.1925 },
  { id: "dammam", nameAr: "الدمام", regionAr: "المنطقة الشرقية", latitude: 26.4207, longitude: 50.0888 },
  { id: "abha", nameAr: "أبها", regionAr: "منطقة عسير", latitude: 18.2164, longitude: 42.5053 },
  { id: "tabuk", nameAr: "تبوك", regionAr: "منطقة تبوك", latitude: 28.3835, longitude: 36.5662 },
  { id: "buraidah", nameAr: "بريدة", regionAr: "منطقة القصيم", latitude: 26.326, longitude: 43.975 },
  { id: "hail", nameAr: "حائل", regionAr: "منطقة حائل", latitude: 27.5114, longitude: 41.7208 },
  { id: "jazan", nameAr: "جازان", regionAr: "منطقة جازان", latitude: 16.8892, longitude: 42.5511 },
  { id: "najran", nameAr: "نجران", regionAr: "منطقة نجران", latitude: 17.4924, longitude: 44.1277 },
  { id: "taif", nameAr: "الطائف", regionAr: "منطقة مكة المكرمة", latitude: 21.2703, longitude: 40.4158 },
  { id: "albaha", nameAr: "الباحة", regionAr: "منطقة الباحة", latitude: 20.0129, longitude: 41.4677 },
  { id: "sakaka", nameAr: "سكاكا", regionAr: "منطقة الجوف", latitude: 29.9697, longitude: 40.2064 },
  { id: "arar", nameAr: "عرعر", regionAr: "منطقة الحدود الشمالية", latitude: 30.9753, longitude: 41.0381 },
] as const satisfies readonly SaudiCityAdhanMeta[];

export type SaudiCityId = (typeof SAUDI_CITIES_ADHAN)[number]["id"];

export interface SaudiCityPrayerTimesResult {
  cityId: SaudiCityId;
  cityNameAr: string;
  regionAr: string;
  dateIso: string;
  timezone: "Asia/Riyadh";
  dhuhrTime: string; // "HH:MM"
  asrTime: string; // "HH:MM"
  dhuhrMinutes: number;
  asrMinutes: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function parseDayOfYear(dateIso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateIso.trim());
  const year = m ? Number(m[1]) : 2026;
  const month = m ? Number(m[2]) : 9;
  const day = m ? Number(m[3]) : 1;
  const utc = Date.UTC(year, month - 1, day);
  const start = Date.UTC(year, 0, 1);
  return Math.max(1, Math.min(366, Math.floor((utc - start) / 86_400_000) + 1));
}

/**
 * Deterministic astronomical prayer time computation (Umm Al-Qura convention, UTC+3)
 * for all 15 Saudi cities. Works 100% offline with zero external API calls.
 */
export function computeSaudiCityPrayerTimes(
  cityId: string,
  dateIso: string,
): SaudiCityPrayerTimesResult {
  const city =
    SAUDI_CITIES_ADHAN.find(c => c.id === cityId) ?? SAUDI_CITIES_ADHAN[0];
  const dayOfYear = parseDayOfYear(dateIso);
  const timezoneHours = 3; // Asia/Riyadh is fixed UTC+3 year-round

  // Fractional year gamma (radians)
  const gamma = (2 * Math.PI * (dayOfYear - 1)) / 365;

  // Equation of time (minutes) — Spencer (1971)
  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  // Solar declination (radians)
  const declRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  // Solar noon (local standard time in minutes) + 1 minute Umm Al-Qura Dhuhr safety margin
  const solarNoonMin = 720 - 4 * city.longitude - eqTimeMin + timezoneHours * 60;
  const dhuhrMinutes = Math.round(solarNoonMin + 1);

  // Asr (Umm Al-Qura / Shafi'i: shadow length = 1 + tan(|lat - decl|))
  const latRad = city.latitude * DEG_TO_RAD;
  const asrAltRad = Math.atan(1 / (1 + Math.tan(Math.abs(latRad - declRad))));
  const cosH =
    (Math.sin(asrAltRad) - Math.sin(latRad) * Math.sin(declRad)) /
    (Math.cos(latRad) * Math.cos(declRad));
  const clampedCosH = Math.max(-1, Math.min(1, cosH));
  const hourAngleDeg = Math.acos(clampedCosH) * RAD_TO_DEG;
  const asrMinutes = Math.round(solarNoonMin + hourAngleDeg * 4);

  return {
    cityId: city.id,
    cityNameAr: city.nameAr,
    regionAr: city.regionAr,
    dateIso: dateIso.slice(0, 10),
    timezone: "Asia/Riyadh",
    dhuhrTime: formatMinutesToHHMM(dhuhrMinutes),
    asrTime: formatMinutesToHHMM(asrMinutes),
    dhuhrMinutes,
    asrMinutes,
  };
}

// ─── 0–100 Timetable Fairness Certificate (`شهادة عدالة الجدول`) ──────────────

export type FairnessGradeTier = "excellent" | "very_good" | "good" | "needs_improvement";

export interface FairnessDimensionScore {
  readonly key:
    | "gapEquity"
    | "firstLastEquity"
    | "goldenEarlyExitFairness"
    | "consecutiveLoadBalance"
    | "supervisionFairness";
  readonly labelAr: string;
  readonly score: number;
  readonly maxScore: number;
  readonly percent: number;
  readonly detailAr: string;
}

export interface TeacherFairnessRow {
  readonly teacherKey: string;
  readonly teacherName: string;
  readonly weeklyPeriods: number;
  readonly quota: number;
  readonly gapsCount: number;
  readonly firstPeriodCount: number;
  readonly lastPeriodCount: number;
  readonly goldenEarlyExitDays: number;
  readonly maxConsecutiveStreak: number;
  readonly supervisionCount: number;
  readonly firstLastNormalizedRatio: number;
}

export interface TimetableFairnessReport {
  readonly totalScore: number; // 0..100 integer
  readonly gradeTier: FairnessGradeTier;
  readonly gradeLabelAr: string;
  readonly dimensions: readonly FairnessDimensionScore[];
  readonly teacherCount: number;
  readonly totalSlots: number;
  readonly maxPeriodIndex: number;
  readonly teacherBreakdown: readonly TeacherFairnessRow[];
  readonly recommendationsAr: readonly string[];
}

export interface ComputeFairnessInput {
  slots: readonly ImportedSlot[];
  daysPerWeek?: number;
  periodsPerDay?: number;
  teacherQuotas?: Record<string, number>;
  teacherSupervisionCounts?: Record<string, number>;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function stdDev(values: readonly number[]): number {
  if (values.length <= 1) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Deterministic 0–100 Timetable Fairness Certificate (`شهادة عدالة الجدول`).
 * 5 Weighted Dimensions (total = 100 pts):
 *  1. Gap equity (`25`)
 *  2. First/Last period equity normalized by teacher quota (`25`)
 *  3. Golden Early-Exit Day fairness (`20`)
 *  4. Consecutive-load & daily balance (`15`)
 *  5. Supervision & peak-day fairness (`15`)
 */
export function computeTimetableFairnessScore(
  input: ComputeFairnessInput,
): TimetableFairnessReport {
  const daysPerWeek = Math.max(1, input.daysPerWeek ?? 5);
  const detectedMaxPeriod = input.slots.reduce((maxP, s) => {
    const safeP = Math.max(1, Math.min(12, Math.floor(s.periodIndex) || 1));
    const safeDur = Math.max(1, Math.min(4, Math.floor(s.durationPeriods ?? 1) || 1));
    return Math.max(maxP, Math.min(12, safeP + safeDur - 1));
  }, Math.min(12, Math.max(4, input.periodsPerDay ?? 7)));
  const maxPeriodIndex = Math.max(4, Math.min(12, detectedMaxPeriod));

  if (input.slots.length === 0) {
    return {
      totalScore: 0,
      gradeTier: "needs_improvement",
      gradeLabelAr: "غير مكتمل — لا توجد حصص",
      dimensions: [
        { key: "gapEquity", labelAr: "عدالة الفراغات الوسطية", score: 0, maxScore: 25, percent: 0, detailAr: "لا توجد حصص مجدولة." },
        { key: "firstLastEquity", labelAr: "عدالة الأولى والأخيرة وفق النصاب", score: 0, maxScore: 25, percent: 0, detailAr: "لا توجد حصص مجدولة." },
        { key: "goldenEarlyExitFairness", labelAr: "عدالة اليوم الذهبي للخروج المبكر", score: 0, maxScore: 20, percent: 0, detailAr: "لا توجد حصص مجدولة." },
        { key: "consecutiveLoadBalance", labelAr: "توازن التتابع والعبء اليومي", score: 0, maxScore: 15, percent: 0, detailAr: "لا توجد حصص مجدولة." },
        { key: "supervisionFairness", labelAr: "عدالة المناوبة والإشراف", score: 0, maxScore: 15, percent: 0, detailAr: "لا توجد حصص مجدولة." },
      ],
      teacherCount: 0,
      totalSlots: 0,
      maxPeriodIndex,
      teacherBreakdown: [],
      recommendationsAr: ["يرجى استيراد جدول دراسي أولاً لحساب شهادة العدالة من 100."],
    };
  }

  // Group slots by normalized teacher key
  const teacherMap = new Map<
    string,
    { name: string; byDay: Map<number, Set<number>>; rawCount: number }
  >();

  for (const slot of input.slots) {
    if (slot.isWaitingReserve) continue;
    const tKey = slot.teacherKey || normalizeArabicPersonName(slot.teacherName) || slot.teacherName;
    let entry = teacherMap.get(tKey);
    if (!entry) {
      entry = { name: slot.teacherName.trim(), byDay: new Map(), rawCount: 0 };
      teacherMap.set(tKey, entry);
    }
    const dur = Math.max(1, Math.min(4, Math.floor(slot.durationPeriods ?? 1) || 1));
    const safePeriod = Math.max(1, Math.min(12, Math.floor(slot.periodIndex) || 1));
    let daySet = entry.byDay.get(slot.dayOfWeek);
    if (!daySet) {
      daySet = new Set<number>();
      entry.byDay.set(slot.dayOfWeek, daySet);
    }
    for (let offset = 0; offset < dur; offset++) {
      daySet.add(safePeriod + offset);
    }
    entry.rawCount += dur;
  }

  const rows: TeacherFairnessRow[] = [];
  let totalGapPenalty = 0;
  let totalConsecutivePenalty = 0;
  const firstLastRatios: number[] = [];
  const goldenDaysList: number[] = [];
  const supervisionCounts: number[] = [];
  const peakDayLoads: number[] = [];

  for (const [teacherKey, entry] of Array.from(teacherMap.entries())) {
    let weeklyPeriods = 0;
    let gapsCount = 0;
    let firstPeriodCount = 0;
    let lastPeriodCount = 0;
    let goldenEarlyExitDays = 0;
    let maxConsecutiveStreak = 0;
    const dailyCounts: number[] = [];

    for (let d = 0; d < daysPerWeek; d++) {
      const periods = Array.from(entry.byDay.get(d) ?? []).sort((a, b) => a - b);
      dailyCounts.push(periods.length);
      weeklyPeriods += periods.length;

      if (periods.length === 0) {
        // Completely free day counts as a Golden Early-Exit Day
        goldenEarlyExitDays += 1;
        continue;
      }

      const minP = periods[0]!;
      const maxP = periods[periods.length - 1]!;
      const dayGaps = Math.max(0, maxP - minP + 1 - periods.length);
      gapsCount += dayGaps;
      if (dayGaps >= 2) {
        totalGapPenalty += dayGaps * 1.5; // quadratic-like emphasis on >=2 gaps in one day
      } else {
        totalGapPenalty += dayGaps;
      }

      if (periods.includes(1)) firstPeriodCount += 1;
      if (periods.includes(maxPeriodIndex)) lastPeriodCount += 1;

      // Golden Early-Exit Day: teacher finishes at or before (maxPeriodIndex - 2), e.g., <= P5 in 7-period day
      if (maxP <= Math.max(3, maxPeriodIndex - 2)) {
        goldenEarlyExitDays += 1;
      }

      // Max consecutive streak
      let streak = 1;
      let dayBestStreak = 1;
      for (let i = 1; i < periods.length; i++) {
        if (periods[i] === periods[i - 1]! + 1) {
          streak += 1;
          if (streak > dayBestStreak) dayBestStreak = streak;
        } else {
          streak = 1;
        }
      }
      if (dayBestStreak > maxConsecutiveStreak) {
        maxConsecutiveStreak = dayBestStreak;
      }
      if (dayBestStreak === 4) totalConsecutivePenalty += 0.7;
      if (dayBestStreak >= 5) totalConsecutivePenalty += 2.2;
    }

    const dayVariance = stdDev(dailyCounts);
    if (dayVariance > 1.2) {
      totalConsecutivePenalty += (dayVariance - 1.2) * 0.9;
    }
    peakDayLoads.push(Math.max(...dailyCounts, 0));

    const quota =
      input.teacherQuotas?.[teacherKey] ??
      input.teacherQuotas?.[entry.name] ??
      Math.max(weeklyPeriods, 18);
    const normalizedRatio = Number(((firstPeriodCount + lastPeriodCount) / Math.max(1, quota)).toFixed(4));
    firstLastRatios.push(normalizedRatio);
    goldenDaysList.push(goldenEarlyExitDays);

    const supervisionCount =
      input.teacherSupervisionCounts?.[teacherKey] ??
      input.teacherSupervisionCounts?.[entry.name] ??
      0;
    supervisionCounts.push(supervisionCount);

    rows.push({
      teacherKey,
      teacherName: entry.name,
      weeklyPeriods,
      quota,
      gapsCount,
      firstPeriodCount,
      lastPeriodCount,
      goldenEarlyExitDays,
      maxConsecutiveStreak,
      supervisionCount,
      firstLastNormalizedRatio: normalizedRatio,
    });
  }

  const teacherCount = Math.max(1, rows.length);

  // 1. Gap Equity (max 25): penalizes average gaps per teacher AND disparity across teachers
  const avgGapPenalty = totalGapPenalty / teacherCount;
  const gapSpread = stdDev(rows.map(r => r.gapsCount));
  const gapScore = Math.round(clamp(25 - avgGapPenalty * 3.0 - gapSpread * 1.6, 0, 25));

  // 2. First/Last Period Equity Normalized by Quota (max 25)
  const flDispersion = stdDev(firstLastRatios);
  const flMaxSpread =
    firstLastRatios.length > 1
      ? Math.max(...firstLastRatios) - Math.min(...firstLastRatios)
      : 0;
  const firstLastScore = Math.round(
    clamp(25 - flDispersion * 55 - Math.max(0, flMaxSpread - 0.15) * 18, 0, 25),
  );

  // 3. Golden Early-Exit Day Fairness (max 20)
  const teachersWithGolden = goldenDaysList.filter(g => g >= 1).length;
  const goldenCoverageRatio = teachersWithGolden / teacherCount;
  const goldenSpread = stdDev(goldenDaysList);
  const goldenScore = Math.round(
    clamp(goldenCoverageRatio * 15 + clamp(5 - goldenSpread * 2.2, 0, 5), 0, 20),
  );

  // 4. Consecutive-Load & Daily Balance (max 15)
  const avgConsecPenalty = totalConsecutivePenalty / teacherCount;
  const consecutiveScore = Math.round(clamp(15 - avgConsecPenalty * 4.5, 0, 15));

  // 5. Supervision Fairness (max 15)
  const hasSupervisionData = supervisionCounts.some(c => c > 0);
  let supervisionScore: number;
  let supervisionDetailAr: string;
  if (hasSupervisionData) {
    const supSpread = stdDev(supervisionCounts);
    const maxSup = Math.max(...supervisionCounts);
    const minSup = Math.min(...supervisionCounts);
    supervisionScore = Math.round(
      clamp(15 - supSpread * 4.5 - Math.max(0, maxSup - minSup - 1) * 1.5, 0, 15),
    );
    supervisionDetailAr = `تفاوت المناوبات بين المعلمين: من ${minSup} إلى ${maxSup} مناوبة أسبوعياً.`;
  } else {
    // Evaluate fairness of peak daily load distribution as proxy when supervision roster not yet assigned
    const peakSpread = stdDev(peakDayLoads);
    supervisionScore = Math.round(clamp(13 - peakSpread * 2.5, 6, 15));
    supervisionDetailAr = "تم احتساب التوازن المبدئي بناءً على أحمال الأيام القصوى (اربط سجل المناوبات لقياس أدق).";
  }

  const totalScore = clamp(
    gapScore + firstLastScore + goldenScore + consecutiveScore + supervisionScore,
    0,
    100,
  );

  let gradeTier: FairnessGradeTier;
  let gradeLabelAr: string;
  if (totalScore >= 90) {
    gradeTier = "excellent";
    gradeLabelAr = "ممتاز — عدالة نموذجية";
  } else if (totalScore >= 80) {
    gradeTier = "very_good";
    gradeLabelAr = "جيد جداً — عدالة عالية";
  } else if (totalScore >= 70) {
    gradeTier = "good";
    gradeLabelAr = "جيد — قابل للتحسين";
  } else {
    gradeTier = "needs_improvement";
    gradeLabelAr = "يحتاج إعادة موازنة";
  }

  const dimensions: FairnessDimensionScore[] = [
    {
      key: "gapEquity",
      labelAr: "عدالة الفراغات الوسطية",
      score: gapScore,
      maxScore: 25,
      percent: Math.round((gapScore / 25) * 100),
      detailAr: `متوسط الفراغات الوسطية ${(rows.reduce((a, r) => a + r.gapsCount, 0) / teacherCount).toFixed(1)} فراغ/معلم أسبوعياً.`,
    },
    {
      key: "firstLastEquity",
      labelAr: "عدالة الأولى والأخيرة وفق النصاب",
      score: firstLastScore,
      maxScore: 25,
      percent: Math.round((firstLastScore / 25) * 100),
      detailAr: `تباين نسبة (الأولى+الأخيرة ÷ النصاب) يساوي ${(flDispersion * 100).toFixed(1)}%.`,
    },
    {
      key: "goldenEarlyExitFairness",
      labelAr: "عدالة اليوم الذهبي للخروج المبكر",
      score: goldenScore,
      maxScore: 20,
      percent: Math.round((goldenScore / 20) * 100),
      detailAr: `${teachersWithGolden} من أصل ${teacherCount} معلم يحظى بيوم خروج مبكر (اليوم الذهبي).`,
    },
    {
      key: "consecutiveLoadBalance",
      labelAr: "توازن التتابع والعبء اليومي",
      score: consecutiveScore,
      maxScore: 15,
      percent: Math.round((consecutiveScore / 15) * 100),
      detailAr: `أقصى تتابع حصص مسجل: ${Math.max(...rows.map(r => r.maxConsecutiveStreak), 0)} حصص متتالية.`,
    },
    {
      key: "supervisionFairness",
      labelAr: "عدالة المناوبة والإشراف",
      score: supervisionScore,
      maxScore: 15,
      percent: Math.round((supervisionScore / 15) * 100),
      detailAr: supervisionDetailAr,
    },
  ];

  const recommendationsAr: string[] = [];
  if (gapScore < 19) {
    recommendationsAr.push("يُوصى بتقليل الفراغات الوسطية للمعلمين ذوي الفجوات (>= 2 فراغ في اليوم الواحد).");
  }
  if (firstLastScore < 19) {
    recommendationsAr.push("إعادة موازنة الحصص الأولى والأخيرة نسبياً مع نصاب كل معلم لتحقيق عدالة أعلى.");
  }
  if (goldenScore < 14) {
    recommendationsAr.push("تخصيص يوم خروج مبكر واحد على الأقل (اليوم الذهبي) لبقية المعلمين.");
  }
  if (consecutiveScore < 11) {
    recommendationsAr.push("تخفيف سلاسل التتابع (4–5 حصص متتالية دون راحة) لتقليل إجهاد المعلمين.");
  }
  if (recommendationsAr.length === 0) {
    recommendationsAr.push("الجدول يحقق توازناً عادلاً ومتميزاً عبر جميع المؤشرات الخمسة.");
  }

  return {
    totalScore,
    gradeTier,
    gradeLabelAr,
    dimensions,
    teacherCount: rows.length,
    totalSlots: input.slots.length,
    maxPeriodIndex,
    teacherBreakdown: rows.sort((a, b) => a.teacherName.localeCompare(b.teacherName, "ar")),
    recommendationsAr,
  };
}

// ─── Global 25-Period Waiting Solver + 3-Tier Escalation + 0 SAR WhatsApp ────

export type WaitingStaffRoleKind =
  | "teacher"
  | "activity_leader"
  | "lrc_librarian"
  | "lab_technician"
  | "counselor"
  | "admin_backup"
  | "vice_principal";

export interface WaitingTeacherCandidate {
  teacherKey: string;
  teacherName: string;
  subjectPrimaryAr?: string;
  roleKind?: WaitingStaffRoleKind;
  weeklyQuota?: number; // default 24
  coreWeeklyPeriods?: number;
  yearWaitingCount: number;
  yearWaitingTarget?: number; // default 20
  todayBusyPeriods: number[];
  hasSupervisionToday?: boolean;
  supervisionPeriods?: number[];
  isAbsent?: boolean;
  isMakmalVisiting?: boolean;
  exemptFromWaiting?: boolean;
  maxWaitingPerDay?: number; // default 2 (normal) / 3 (crisis)
  maxConsecutiveHardCap?: number; // default 4
  phoneNumber?: string | null;
}

export interface UncoveredWaitingSlot {
  periodIndex: number;
  classLabel: string;
  subjectName: string;
  absentTeacherName: string;
  absentTeacherKey?: string;
  waitingReasonCode?: WaitingReasonCode;
  waitingReasonAr?: string;
  stageKey?: ComplexStageKey;
}

export interface WaitingCostBreakdown {
  yearWaitRatio: number;
  todayLoad: number;
  consecutiveRisk: number;
  supervisionToday: number;
  affinity: number;
  headroom: number;
  totalCost: number;
}

export interface SolvedWaitingAssignment {
  periodIndex: number;
  classLabel: string;
  subjectName: string;
  absentTeacherName: string;
  waitingReasonCode: WaitingReasonCode;
  waitingReasonAr: string;
  assignedTeacherKey: string;
  assignedTeacherName: string;
  escalationTier: WaitingEscalationTier;
  escalationNoteAr: string;
  mergedWithClassLabel?: string | null;
  costBreakdown: WaitingCostBreakdown;
  whatsappSlipText: string;
  whatsappShareUrl: string;
}

export interface SolveGlobalWaitingInput {
  schoolNameAr?: string;
  dateIso: string;
  uncoveredSlots: readonly UncoveredWaitingSlot[];
  candidates: readonly WaitingTeacherCandidate[];
  vicePrincipalNameAr?: string;
  includeFarisLeaveReminder?: boolean;
  crisisMode?: boolean;
}

export interface SolveGlobalWaitingResult {
  assignments: SolvedWaitingAssignment[];
  summary: {
    totalUncovered: number;
    coveredCount: number;
    tier1Count: number;
    tier2Count: number;
    tier3Count: number;
    maxAssignedToSingleTeacher: number;
    averageFairnessCost: number;
  };
  warningsAr: string[];
}

/**
 * Exact Fairness Cost Formula:
 *   35*yearWaitRatio + 25*todayLoad + 20*consecutiveRisk + 15*supervisionToday - 10*affinity - 5*headroom
 * Lower cost = higher fairness priority.
 */
export function computeWaitingCandidateCost(params: {
  yearWaitRatio: number;
  todayLoad: number;
  consecutiveRisk: number;
  supervisionToday: number;
  affinity: number;
  headroom: number;
}): WaitingCostBreakdown {
  const totalCost = Number(
    (
      35 * params.yearWaitRatio +
      25 * params.todayLoad +
      20 * params.consecutiveRisk +
      15 * params.supervisionToday -
      10 * params.affinity -
      5 * params.headroom
    ).toFixed(3),
  );
  return {
    yearWaitRatio: Number(params.yearWaitRatio.toFixed(4)),
    todayLoad: Number(params.todayLoad.toFixed(4)),
    consecutiveRisk: Number(params.consecutiveRisk.toFixed(4)),
    supervisionToday: Number(params.supervisionToday.toFixed(4)),
    affinity: Number(params.affinity.toFixed(4)),
    headroom: Number(params.headroom.toFixed(4)),
    totalCost,
  };
}

function computeStreakIfAdded(busySet: ReadonlySet<number>, period: number): number {
  let streak = 1;
  let p = period - 1;
  while (busySet.has(p)) {
    streak += 1;
    p -= 1;
  }
  p = period + 1;
  while (busySet.has(p)) {
    streak += 1;
    p += 1;
  }
  return streak;
}

/**
 * Hungarian (Kuhn-Munkres) rectangular minimum-cost assignment for N rows <= M cols.
 * Returns array `colForRow[row]` (0-indexed column or -1 if unmatched).
 */
function solveMinCostAssignment(costMatrix: readonly (readonly number[])[]): number[] {
  const n = costMatrix.length;
  if (n === 0) return [];
  const m = costMatrix[0]?.length ?? 0;
  if (m === 0) return new Array(n).fill(-1);

  const dim = Math.max(n, m);
  const INF = 1e9;
  const u = new Array<number>(dim + 1).fill(0);
  const v = new Array<number>(dim + 1).fill(0);
  const p = new Array<number>(dim + 1).fill(0);
  const way = new Array<number>(dim + 1).fill(0);

  for (let i = 1; i <= dim; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(dim + 1).fill(INF);
    const used = new Array<boolean>(dim + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= dim; j++) {
        if (used[j]) continue;
        const cellCost = i0 <= n && j <= m ? costMatrix[i0 - 1]![j - 1]! : 0;
        const cur = cellCost - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= dim; j++) {
        if (used[j]) {
          u[p[j]!]! += delta;
          v[j]! -= delta;
        } else {
          minv[j]! -= delta;
        }
      }
      j0 = j1;
    } while (p[j0]! !== 0);

    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }

  const colForRow = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) {
    const row = p[j]!;
    if (row >= 1 && row <= n) {
      colForRow[row - 1] = j - 1;
    }
  }
  return colForRow;
}

export interface WaitingWhatsAppSlipInput {
  schoolNameAr?: string;
  dateIso: string;
  periodIndex: number;
  classLabel: string;
  subjectName: string;
  absentTeacherName: string;
  assignedTeacherName: string;
  waitingReasonCode?: WaitingReasonCode;
  waitingReasonAr?: string;
  escalationTier?: WaitingEscalationTier;
  includeFarisLeaveReminder?: boolean;
  phoneNumber?: string | null;
}

/**
 * Formats a zero-cost (0 SAR) WhatsApp waiting notification slip (`بطاقة إسناد حصة انتظار`)
 * including the explicit waiting reason (`KS-10`) and Faris leave documentation reminder (`KS-10`).
 */
export function formatWaitingWhatsAppSlip(input: WaitingWhatsAppSlipInput): string {
  const reasonAr =
    input.waitingReasonAr?.trim() ||
    (input.waitingReasonCode
      ? WAITING_REASON_LABELS_AR[input.waitingReasonCode]
      : WAITING_REASON_LABELS_AR.other);

  const lines: string[] = [
    `📋 إشعار حصة انتظار — ${input.schoolNameAr?.trim() || "المدرسة"}`,
    `📅 التاريخ: ${input.dateIso} | الحصة: ${input.periodIndex}`,
    `🏫 الفصل: ${input.classLabel} | المادة: ${input.subjectName}`,
    `👤 المعلم المكلّف بالانتظار: ${input.assignedTeacherName}`,
    `📌 بدلاً عن: ${input.absentTeacherName}`,
    `📝 سبب الانتظار: ${reasonAr}`,
  ];

  if (input.escalationTier && input.escalationTier !== "tier1_free_teacher") {
    lines.push(`⚠️ مسار التغطية: ${WAITING_ESCALATION_TIER_LABELS_AR[input.escalationTier]}`);
  }

  if (input.includeFarisLeaveReminder !== false) {
    lines.push("🔔 تذكير فارس (KS-10): يُرجى التأكد من رفع وتوثيق الإجازة أو الاستئذان في نظام فارس واعتماد حصة الانتظار إلكترونياً.");
  }

  lines.push("— نظام SERS لتنظيم اليوم الدراسي (إرسال مجاني 0 ر.س)");
  return lines.join("\n");
}

export function buildWhatsAppShareUrl(message: string, phoneNumber?: string | null): string {
  const digits = (phoneNumber ?? "").replace(/\D+/g, "");
  const encoded = encodeURIComponent(message);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

/**
 * Solves ALL uncovered waiting periods globally in 1 deterministic pass (handles 25+ slots).
 * Orders periods by scarcity (most congested first), applies exact Hungarian minimum-cost matching
 * using the 6-term fairness cost formula, updates teacher loads dynamically across periods,
 * and seamlessly cascades Tier 1 -> Tier 2 -> Tier 3 so NO classroom is left uncovered!
 */
export function solveGlobalWaitingAssignments(
  input: SolveGlobalWaitingInput,
): SolveGlobalWaitingResult {
  const warningsAr: string[] = [];
  if (input.uncoveredSlots.length === 0) {
    return {
      assignments: [],
      summary: {
        totalUncovered: 0,
        coveredCount: 0,
        tier1Count: 0,
        tier2Count: 0,
        tier3Count: 0,
        maxAssignedToSingleTeacher: 0,
        averageFairnessCost: 0,
      },
      warningsAr,
    };
  }

  const maxYearWait = Math.max(
    1,
    ...input.candidates.map(c => Math.max(c.yearWaitingCount, c.yearWaitingTarget ?? 15)),
  );

  // Mutable live state per candidate across periods in this global pass
  interface LiveCandidate {
    meta: WaitingTeacherCandidate;
    roleKind: WaitingStaffRoleKind;
    busySet: Set<number>;
    supervisionSet: Set<number>;
    assignedWaitingToday: number;
    dailyCap: number;
    maxConsecCap: number;
  }

  const liveCandidates: LiveCandidate[] = input.candidates.map(c => {
    const roleKind: WaitingStaffRoleKind = c.roleKind ?? "teacher";
    const defaultCap = input.crisisMode ? 3 : 2;
    return {
      meta: c,
      roleKind,
      busySet: new Set<number>(c.todayBusyPeriods),
      supervisionSet: new Set<number>(c.supervisionPeriods ?? []),
      assignedWaitingToday: 0,
      dailyCap: c.maxWaitingPerDay ?? defaultCap,
      maxConsecCap: c.maxConsecutiveHardCap ?? (input.crisisMode ? 5 : 4),
    };
  });

  // Group uncovered slots by periodIndex
  const slotsByPeriod = new Map<number, UncoveredWaitingSlot[]>();
  for (const slot of input.uncoveredSlots) {
    const arr = slotsByPeriod.get(slot.periodIndex) ?? [];
    arr.push(slot);
    slotsByPeriod.set(slot.periodIndex, arr);
  }

  const isTier1Eligible = (cand: LiveCandidate, period: number, relaxedCap = false): boolean => {
    if (cand.roleKind !== "teacher") return false;
    if (cand.meta.isAbsent) return false;
    if (cand.meta.exemptFromWaiting) return false;
    if (cand.meta.isMakmalVisiting && cand.meta.exemptFromWaiting !== false) return false;
    if (cand.busySet.has(period)) return false;
    if (cand.supervisionSet.has(period)) return false;
    const cap = relaxedCap ? cand.dailyCap + 1 : cand.dailyCap;
    if (cand.assignedWaitingToday >= cap) return false;
    const nextStreak = computeStreakIfAdded(cand.busySet, period);
    const maxStreak = relaxedCap ? Math.max(5, cand.maxConsecCap) : cand.maxConsecCap;
    if (nextStreak > maxStreak) return false;
    return true;
  };

  const isTier2Eligible = (cand: LiveCandidate, period: number): boolean => {
    if (cand.roleKind === "teacher" || cand.roleKind === "vice_principal") return false;
    if (cand.meta.isAbsent) return false;
    if (cand.busySet.has(period)) return false;
    if (cand.supervisionSet.has(period)) return false;
    if (cand.assignedWaitingToday >= Math.max(3, cand.dailyCap)) return false;
    return true;
  };

  const evaluateCost = (cand: LiveCandidate, slot: UncoveredWaitingSlot): WaitingCostBreakdown => {
    const yearWaitRatio = cand.meta.yearWaitingCount / maxYearWait;
    const todayLoad = cand.busySet.size / 7;
    const nextStreak = computeStreakIfAdded(cand.busySet, slot.periodIndex);
    const consecutiveRisk =
      nextStreak >= 5 ? 1.0 : nextStreak === 4 ? 0.75 : nextStreak === 3 ? 0.35 : 0;
    const supervisionToday = cand.meta.hasSupervisionToday ? 1 : 0;
    const normSubj = normalizeArabicPersonName(slot.subjectName);
    const normCandSubj = normalizeArabicPersonName(cand.meta.subjectPrimaryAr ?? "");
    const affinity =
      normSubj && normCandSubj && (normSubj.includes(normCandSubj) || normCandSubj.includes(normSubj))
        ? 1
        : 0;
    const quota = Math.max(1, cand.meta.weeklyQuota ?? 24);
    const core = cand.meta.coreWeeklyPeriods ?? Math.min(quota, cand.busySet.size * 5);
    const headroom = clamp((quota - core) / quota, 0, 1);

    return computeWaitingCandidateCost({
      yearWaitRatio,
      todayLoad,
      consecutiveRisk,
      supervisionToday,
      affinity,
      headroom,
    });
  };

  // Sort periods by scarcity (largest deficit = demand - freeTier1 first), deterministic tie-break by periodIndex
  const periodOrder = Array.from(slotsByPeriod.keys()).sort((pA, pB) => {
    const demandA = slotsByPeriod.get(pA)!.length;
    const demandB = slotsByPeriod.get(pB)!.length;
    const supplyA = liveCandidates.filter(c => isTier1Eligible(c, pA)).length;
    const supplyB = liveCandidates.filter(c => isTier1Eligible(c, pB)).length;
    const slackA = supplyA - demandA;
    const slackB = supplyB - demandB;
    if (slackA !== slackB) return slackA - slackB;
    return pA - pB;
  });

  const assignments: SolvedWaitingAssignment[] = [];
  let tier1Count = 0;
  let tier2Count = 0;
  let tier3Count = 0;

  const vpCandidate = liveCandidates.find(c => c.roleKind === "vice_principal" && !c.meta.isAbsent);
  const vpFallbackName = input.vicePrincipalNameAr?.trim() || vpCandidate?.meta.teacherName || "وكيل الشؤون التعليمية";

  for (const periodIndex of periodOrder) {
    const periodSlots = slotsByPeriod.get(periodIndex)!;
    const assignedSlotIdx = new Set<number>();

    // Pass 1: Tier 1 Free Regular Teachers (strict Hungarian minimum-cost matching)
    const tier1Pool = liveCandidates.filter(c => isTier1Eligible(c, periodIndex, false));
    if (tier1Pool.length > 0) {
      const k = Math.min(periodSlots.length, tier1Pool.length);
      // Build full cost matrix: rows = periodSlots, cols = tier1Pool
      const matrix = periodSlots.map(slot => tier1Pool.map(cand => evaluateCost(cand, slot).totalCost));
      const matchedCols = solveMinCostAssignment(matrix);

      // If more slots than candidates, Hungarian matches at most tier1Pool.length rows
      let matched = 0;
      for (let r = 0; r < periodSlots.length && matched < k; r++) {
        const col = matchedCols[r]!;
        if (col < 0 || col >= tier1Pool.length) continue;
        const slot = periodSlots[r]!;
        const cand = tier1Pool[col]!;
        const costBreakdown = evaluateCost(cand, slot);

        cand.busySet.add(periodIndex);
        cand.assignedWaitingToday += 1;
        assignedSlotIdx.add(r);
        matched += 1;
        tier1Count += 1;

        const reasonCode: WaitingReasonCode = slot.waitingReasonCode ?? "other";
        const reasonAr = slot.waitingReasonAr?.trim() || WAITING_REASON_LABELS_AR[reasonCode];
        const slip = formatWaitingWhatsAppSlip({
          schoolNameAr: input.schoolNameAr,
          dateIso: input.dateIso,
          periodIndex,
          classLabel: slot.classLabel,
          subjectName: slot.subjectName,
          absentTeacherName: slot.absentTeacherName,
          assignedTeacherName: cand.meta.teacherName,
          waitingReasonCode: reasonCode,
          waitingReasonAr: reasonAr,
          escalationTier: "tier1_free_teacher",
          includeFarisLeaveReminder: input.includeFarisLeaveReminder,
          phoneNumber: cand.meta.phoneNumber,
        });

        assignments.push({
          periodIndex,
          classLabel: slot.classLabel,
          subjectName: slot.subjectName,
          absentTeacherName: slot.absentTeacherName,
          waitingReasonCode: reasonCode,
          waitingReasonAr: reasonAr,
          assignedTeacherKey: cand.meta.teacherKey,
          assignedTeacherName: cand.meta.teacherName,
          escalationTier: "tier1_free_teacher",
          escalationNoteAr: "تغطية عادلة عبر معلم شاغر وفق معادلة العدالة.",
          mergedWithClassLabel: null,
          costBreakdown,
          whatsappSlipText: slip,
          whatsappShareUrl: buildWhatsAppShareUrl(slip, cand.meta.phoneNumber),
        });
      }
    }

    // Pass 2: Tier 2 Activity / LRC / Lab / Admin Backup Pool (plus crisis relaxed teacher pool)
    const remainingAfterT1 = periodSlots
      .map((slot, idx) => ({ slot, idx }))
      .filter(({ idx }) => !assignedSlotIdx.has(idx));

    if (remainingAfterT1.length > 0) {
      const tier2Pool = [
        ...liveCandidates.filter(c => isTier2Eligible(c, periodIndex)),
        ...liveCandidates.filter(
          c => !isTier1Eligible(c, periodIndex, false) && isTier1Eligible(c, periodIndex, true),
        ),
      ];

      if (tier2Pool.length > 0) {
        const matrix = remainingAfterT1.map(({ slot }) =>
          tier2Pool.map(cand => evaluateCost(cand, slot).totalCost),
        );
        const matchedCols = solveMinCostAssignment(matrix);

        for (let r = 0; r < remainingAfterT1.length; r++) {
          const col = matchedCols[r]!;
          if (col < 0 || col >= tier2Pool.length) continue;
          const { slot, idx } = remainingAfterT1[r]!;
          const cand = tier2Pool[col]!;
          const costBreakdown = evaluateCost(cand, slot);

          cand.busySet.add(periodIndex);
          cand.assignedWaitingToday += 1;
          assignedSlotIdx.add(idx);
          tier2Count += 1;

          const reasonCode: WaitingReasonCode = slot.waitingReasonCode ?? "other";
          const reasonAr = slot.waitingReasonAr?.trim() || WAITING_REASON_LABELS_AR[reasonCode];
          const slip = formatWaitingWhatsAppSlip({
            schoolNameAr: input.schoolNameAr,
            dateIso: input.dateIso,
            periodIndex,
            classLabel: slot.classLabel,
            subjectName: slot.subjectName,
            absentTeacherName: slot.absentTeacherName,
            assignedTeacherName: cand.meta.teacherName,
            waitingReasonCode: reasonCode,
            waitingReasonAr: reasonAr,
            escalationTier: "tier2_activity_admin_backup",
            includeFarisLeaveReminder: input.includeFarisLeaveReminder,
            phoneNumber: cand.meta.phoneNumber,
          });

          assignments.push({
            periodIndex,
            classLabel: slot.classLabel,
            subjectName: slot.subjectName,
            absentTeacherName: slot.absentTeacherName,
            waitingReasonCode: reasonCode,
            waitingReasonAr: reasonAr,
            assignedTeacherKey: cand.meta.teacherKey,
            assignedTeacherName: cand.meta.teacherName,
            escalationTier: "tier2_activity_admin_backup",
            escalationNoteAr: "تصعيد المستوى 2 — إسناد مساند من النشاط/المصادر/الإداريين لعدم كفاية المعلمين الشاغرين.",
            mergedWithClassLabel: null,
            costBreakdown,
            whatsappSlipText: slip,
            whatsappShareUrl: buildWhatsAppShareUrl(slip, cand.meta.phoneNumber),
          });
        }
      }
    }

    // Pass 3: Tier 3 Controlled Class Merge / Vice Principal Direct Supervision (guarantees 0 uncovered rooms)
    const remainingAfterT2 = periodSlots
      .map((slot, idx) => ({ slot, idx }))
      .filter(({ idx }) => !assignedSlotIdx.has(idx));

    if (remainingAfterT2.length > 0) {
      warningsAr.push(
        `الحصة ${periodIndex}: تم تفعيل تصعيد المستوى 3 (دمج فصول آمن / إشراف الوكيل) لتغطية ${remainingAfterT2.length} فصل بعد استنفاد الشواغر.`,
      );
      // Pair adjacent uncovered classes in this period if available, otherwise VP direct coverage
      const alreadyAssignedInPeriod = assignments.filter(a => a.periodIndex === periodIndex);

      for (let i = 0; i < remainingAfterT2.length; i++) {
        const { slot } = remainingAfterT2[i]!;
        const mergeHost = alreadyAssignedInPeriod[i % Math.max(1, alreadyAssignedInPeriod.length)];
        const mergedWithClassLabel = mergeHost ? mergeHost.classLabel : null;
        const assigneeName = mergeHost
          ? `${vpFallbackName} (دمج آمن مع ${mergeHost.classLabel})`
          : vpFallbackName;
        const assigneeKey = vpCandidate?.meta.teacherKey ?? "vp_direct_escalation";

        tier3Count += 1;
        const costBreakdown = computeWaitingCandidateCost({
          yearWaitRatio: 1,
          todayLoad: 1,
          consecutiveRisk: 0,
          supervisionToday: 0,
          affinity: 0,
          headroom: 0,
        });

        const reasonCode: WaitingReasonCode = slot.waitingReasonCode ?? "other";
        const reasonAr = slot.waitingReasonAr?.trim() || WAITING_REASON_LABELS_AR[reasonCode];
        const slip = formatWaitingWhatsAppSlip({
          schoolNameAr: input.schoolNameAr,
          dateIso: input.dateIso,
          periodIndex,
          classLabel: slot.classLabel,
          subjectName: slot.subjectName,
          absentTeacherName: slot.absentTeacherName,
          assignedTeacherName: assigneeName,
          waitingReasonCode: reasonCode,
          waitingReasonAr: reasonAr,
          escalationTier: "tier3_class_merge_vp",
          includeFarisLeaveReminder: input.includeFarisLeaveReminder,
          phoneNumber: vpCandidate?.meta.phoneNumber,
        });

        assignments.push({
          periodIndex,
          classLabel: slot.classLabel,
          subjectName: slot.subjectName,
          absentTeacherName: slot.absentTeacherName,
          waitingReasonCode: reasonCode,
          waitingReasonAr: reasonAr,
          assignedTeacherKey: assigneeKey,
          assignedTeacherName: assigneeName,
          escalationTier: "tier3_class_merge_vp",
          escalationNoteAr: mergedWithClassLabel
            ? `تصعيد المستوى 3 — دمج آمن مؤقت مع فصل ${mergedWithClassLabel} تحت إشراف ${vpFallbackName}.`
            : `تصعيد المستوى 3 — تغطية إشرافية مباشرة عبر ${vpFallbackName} لعدم توفر بدائل.`,
          mergedWithClassLabel,
          costBreakdown,
          whatsappSlipText: slip,
          whatsappShareUrl: buildWhatsAppShareUrl(slip, vpCandidate?.meta.phoneNumber),
        });
      }
    }
  }

  // Stable display sort by periodIndex, then classLabel
  assignments.sort((a, b) =>
    a.periodIndex !== b.periodIndex
      ? a.periodIndex - b.periodIndex
      : a.classLabel.localeCompare(b.classLabel, "ar"),
  );

  const maxAssignedToSingleTeacher = liveCandidates.reduce(
    (mx, c) => Math.max(mx, c.assignedWaitingToday),
    0,
  );
  const avgCost =
    assignments.length > 0
      ? Number(
          (
            assignments.reduce((sum, a) => sum + a.costBreakdown.totalCost, 0) /
            assignments.length
          ).toFixed(2),
        )
      : 0;

  return {
    assignments,
    summary: {
      totalUncovered: input.uncoveredSlots.length,
      coveredCount: assignments.length,
      tier1Count,
      tier2Count,
      tier3Count,
      maxAssignedToSingleTeacher,
      averageFairnessCost: avgCost,
    },
    warningsAr,
  };
}

// ─── Non-Saudi Staff Iqama Expiry Classifier (`KS-09`) ───────────────────────

export interface IqamaExpiryClassification {
  readonly alertLevel: IqamaAlertLevel;
  readonly daysRemaining: number;
  readonly labelAr: string;
  readonly badgeTone: "emerald" | "sky" | "amber" | "orange" | "rose";
  readonly requiresImmediateAction: boolean;
}

export function maskIqamaLast4(rawNumber: string): string {
  const digits = rawNumber.replace(/\D+/g, "");
  if (!digits) return "0000";
  return digits.slice(-4).padStart(4, "0");
}

export function classifyIqamaExpiry(
  expiryDateIso: string,
  referenceDateIso?: string,
): IqamaExpiryClassification {
  const refIso = referenceDateIso ?? new Date().toISOString().slice(0, 10);
  const expMs = Date.parse(`${expiryDateIso.slice(0, 10)}T00:00:00Z`);
  const refMs = Date.parse(`${refIso.slice(0, 10)}T00:00:00Z`);
  const daysRemaining = Number.isFinite(expMs) && Number.isFinite(refMs)
    ? Math.floor((expMs - refMs) / 86_400_000)
    : 0;

  if (daysRemaining < 0) {
    return {
      alertLevel: "expired",
      daysRemaining,
      labelAr: `منتهية منذ ${Math.abs(daysRemaining)} يوماً — إجراء عاجل`,
      badgeTone: "rose",
      requiresImmediateAction: true,
    };
  }
  if (daysRemaining <= 30) {
    return {
      alertLevel: "urgent_30d",
      daysRemaining,
      labelAr: `تنبيه حرج (30 يوماً) — متبقٍّ ${daysRemaining} يوماً`,
      badgeTone: "orange",
      requiresImmediateAction: true,
    };
  }
  if (daysRemaining <= 60) {
    return {
      alertLevel: "warn_60d",
      daysRemaining,
      labelAr: `تنبيه تجديد (60 يوماً) — متبقٍّ ${daysRemaining} يوماً`,
      badgeTone: "amber",
      requiresImmediateAction: false,
    };
  }
  if (daysRemaining <= 90) {
    return {
      alertLevel: "warn_90d",
      daysRemaining,
      labelAr: `متابعة مبكرة (90 يوماً) — متبقٍّ ${daysRemaining} يوماً`,
      badgeTone: "sky",
      requiresImmediateAction: false,
    };
  }
  return {
    alertLevel: "safe",
    daysRemaining,
    labelAr: `سارية — متبقٍّ ${daysRemaining} يوماً`,
    badgeTone: "emerald",
    requiresImmediateAction: false,
  };
}

// ─── Staff QR Poll (`C-06`) & Public Kiosk DTO Schemas ───────────────────────

export interface StaffPollOption {
  id: string;
  labelAr: string;
  descriptionAr?: string;
}

export const staffPollOptionSchema = z.object({
  id: z.string().trim().min(1).max(64),
  labelAr: z.string().trim().min(1).max(160),
  descriptionAr: z.string().trim().max(280).optional(),
});

export const createStaffPollInputSchema = z.object({
  titleAr: z.string().trim().min(3).max(200),
  descriptionAr: z.string().trim().max(600).optional(),
  category: z.enum(STAFF_POLL_CATEGORIES).default("term_plan"),
  options: z.array(staffPollOptionSchema).min(2).max(12),
  closesAtIso: z.string().trim().max(32).optional(),
});

export const submitStaffPollVoteInputSchema = z.object({
  token: z.string().trim().min(8).max(128),
  optionId: z.string().trim().min(1).max(64),
  voterIdentifier: z.string().trim().min(2).max(120),
  noteAr: z.string().trim().max(280).optional(),
});

export interface PublicStaffPollView {
  pollId: number;
  token: string;
  schoolNameAr: string;
  titleAr: string;
  descriptionAr: string | null;
  category: StaffPollCategory;
  status: StaffPollStatus;
  closesAtIso: string | null;
  totalVotes: number;
  options: Array<{
    id: string;
    labelAr: string;
    descriptionAr?: string;
    voteCount: number;
    percent: number;
  }>;
}

export interface KioskWaitingBoardItem {
  periodIndex: number;
  classLabel: string;
  subjectName: string;
  assignedTeacherName: string;
  absentTeacherName: string;
  escalationTier: WaitingEscalationTier;
  status: WaitingAssignmentStatus;
}

export interface KioskEmergencyDrillOverlay {
  drillId: number;
  drillType: SafeDrillType;
  drillTypeLabelAr: string;
  assemblyPointAr: string;
  instructionsAr: string;
  startedAtIso: string;
}

export interface PublicKioskSnapshot {
  token: string;
  schoolNameAr: string;
  displayNameAr: string;
  dateIso: string;
  syncedAtIso: string;
  complexStagesEnabled: ComplexStageKey[];
  bellProfile: {
    nameAr: string;
    mode: BellScheduleMode;
    stageKey: ComplexStageKey;
    cityId: SaudiCityId;
    periods: BellPeriodItem[];
  };
  adhan: SaudiCityPrayerTimesResult;
  waitingBoard: KioskWaitingBoardItem[];
  todayDuties: Array<{
    dutyKind: DutyKind;
    dutyKindLabelAr: string;
    staffName: string;
    zoneLabelAr: string;
  }>;
  tickerMessagesAr: string[];
  activeEmergencyDrill: KioskEmergencyDrillOverlay | null;
}

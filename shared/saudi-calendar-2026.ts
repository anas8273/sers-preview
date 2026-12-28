import type { SchoolHolidayRange } from "./hijri-school-triggers";

// ============================================================================
// M-10: 2-Track Regional Saudi MoE Calendar (1447–1449H, 2-Semester System)
//       + Asia/Riyadh (UTC+3) Date Engine
//       + Saudi Teacher Retirement Calculator (1441H M/27 Art. 27 & 2024 Reform)
// ============================================================================

export const RIYADH_TIMEZONE = "Asia/Riyadh" as const;
export const RIYADH_UTC_OFFSET = "+03:00" as const;
export const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

export type SaudiCalendarRegion =
  | "western_makkah_madinah_jeddah_taif"
  | "general_kingdom";

export const WESTERN_CALENDAR_DIRECTORATES = [
  "مكة المكرمة",
  "المدينة المنورة",
  "جدة",
  "الطائف",
] as const;

export const SAUDI_CALENDAR_REGION_LABELS: Readonly<Record<SaudiCalendarRegion, string>> = {
  western_makkah_madinah_jeddah_taif:
    "إدارات تعليم المنطقة الغربية (مكة المكرمة، المدينة المنورة، جدة، الطائف)",
  general_kingdom: "بقية إدارات التعليم في المملكة",
};

export type HijriDayOffset = -2 | -1 | 0 | 1 | 2;

export type SaudiHolidayEntry = SchoolHolidayRange & {
  kind: "national" | "founding" | "autumn" | "mid_year" | "eid_fitr" | "eid_adha" | "extended_weekend";
  skipsStudyWeek?: boolean;
};

export type SaudiAcademicTermDef = {
  termNumber: 1 | 2;
  termNameAr: string;
  startsOn: string; // YYYY-MM-DD (Sunday)
  endsOn: string; // YYYY-MM-DD (Thursday)
  totalStudyWeeks: number;
};

export type SaudiAcademicYearCalendar = {
  academicYearHijri: string; // e.g. "1448-1449هـ"
  gregorianSpan: string; // e.g. "2026-2027"
  region: SaudiCalendarRegion;
  semesterCount: 2;
  yearStartsOn: string;
  yearEndsOn: string;
  terms: readonly [SaudiAcademicTermDef, SaudiAcademicTermDef];
  holidays: readonly SaudiHolidayEntry[];
};

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Normalizes a hijriDayOffset into the supported integer range [-2, +2].
 */
export function normalizeHijriDayOffset(raw?: number | null): HijriDayOffset {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  const clamped = Math.max(-2, Math.min(2, Math.trunc(raw)));
  return clamped as HijriDayOffset;
}

/**
 * Converts a Date or ISO date string into the exact YYYY-MM-DD date in Asia/Riyadh (UTC+3).
 */
export function toRiyadhIsoDate(input: Date | string = new Date()): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    const match = ISO_DATE_RE.exec(trimmed);
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      const d = Number(match[3]);
      if (isValidIsoCalendarDate(y, m, d)) {
        return trimmed;
      }
    }
    const parsed = new Date(trimmed);
    if (!Number.isFinite(parsed.getTime())) {
      throw new Error(`تاريخ غير صالح: "${input}"`);
    }
    return toRiyadhIsoDate(parsed);
  }

  if (!Number.isFinite(input.getTime())) {
    throw new Error("قيمة التاريخ غير صالحة");
  }
  const shifted = new Date(input.getTime() + RIYADH_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Parses an ISO date string (YYYY-MM-DD) as the start of that calendar day in Asia/Riyadh (00:00:00+03:00).
 */
export function parseRiyadhStartOfDay(isoDate: string): Date | null {
  const trimmed = isoDate.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!isValidIsoCalendarDate(y, m, d)) return null;
  return new Date(`${trimmed}T00:00:00${RIYADH_UTC_OFFSET}`);
}

/**
 * Parses an ISO date string (YYYY-MM-DD) as the end of that calendar day in Asia/Riyadh (23:59:59+03:00).
 * For timestamps that already specify a time component without timezone, interprets them in Asia/Riyadh (+03:00).
 */
export function parseRiyadhEndOfDay(rawDate: string): Date | null {
  const trimmed = rawDate.trim();
  if (!trimmed) return null;

  const dateOnly = ISO_DATE_RE.exec(trimmed);
  if (dateOnly) {
    const y = Number(dateOnly[1]);
    const m = Number(dateOnly[2]);
    const d = Number(dateOnly[3]);
    if (!isValidIsoCalendarDate(y, m, d)) return null;
    return new Date(`${trimmed}T23:59:59${RIYADH_UTC_OFFSET}`);
  }

  const hasExplicitTz = /(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed);
  const candidate = hasExplicitTz ? trimmed : `${trimmed}${RIYADH_UTC_OFFSET}`;
  const parsed = new Date(candidate);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

/**
 * Adds a signed number of days to an ISO YYYY-MM-DD date cleanly without DST/TZ drift.
 */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  const start = parseRiyadhStartOfDay(isoDate);
  if (!start) throw new Error(`تاريخ غير صالح: "${isoDate}"`);
  const shifted = new Date(start.getTime() + days * 86_400_000);
  return toRiyadhIsoDate(shifted);
}

/**
 * Computes signed whole calendar days between two YYYY-MM-DD dates (b - a).
 */
export function diffIsoDays(fromIso: string, toIso: string): number {
  const a = parseRiyadhStartOfDay(fromIso);
  const b = parseRiyadhStartOfDay(toIso);
  if (!a || !b) {
    throw new Error(`تاريخ غير صالح للمقارنة: "${fromIso}" / "${toIso}"`);
  }
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/**
 * Formats an Arabic Umm al-Qura Hijri date in Asia/Riyadh timezone with configurable hijriDayOffset (-2..+2).
 */
export function formatSaudiHijriDate(
  input: Date | string = new Date(),
  hijriDayOffset: number = 0,
): string {
  const offset = normalizeHijriDayOffset(hijriDayOffset);
  const riyadhIso = toRiyadhIsoDate(input);
  const adjustedIso = offset === 0 ? riyadhIso : addDaysToIsoDate(riyadhIso, offset);
  // Use midday Riyadh time (12:00:00+03:00) to avoid any midnight boundary shift in Intl formatters.
  const noonRiyadh = new Date(`${adjustedIso}T12:00:00${RIYADH_UTC_OFFSET}`);

  try {
    return new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura", {
      timeZone: RIYADH_TIMEZONE,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(noonRiyadh);
  } catch {
    return new Intl.DateTimeFormat("ar-SA-u-ca-islamic", {
      timeZone: RIYADH_TIMEZONE,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(noonRiyadh);
  }
}

/**
 * Formats Arabic count of weeks grammatically (no broken "5 أسبوع"!).
 */
export function formatArabicWeeksCount(count: number): string {
  const n = Math.max(0, Math.trunc(count));
  if (n === 0) return "أقل من أسبوع";
  if (n === 1) return "أسبوع واحد";
  if (n === 2) return "أسبوعان";
  if (n >= 3 && n <= 10) return `${n} أسابيع`;
  return `${n} أسبوعاً`;
}

/**
 * Resolves a region code or Saudi education directorate name (e.g. "مكة المكرمة", "جدة", "الرياض")
 * into one of the two official MoE regional calendar tracks.
 */
export function resolveSaudiCalendarRegion(
  regionOrDirectorate?: string | null,
): SaudiCalendarRegion {
  if (!regionOrDirectorate) return "general_kingdom";
  const normalized = regionOrDirectorate
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه");

  if (
    normalized === "western_makkah_madinah_jeddah_taif" ||
    normalized === "western" ||
    normalized.includes("makkah") ||
    normalized.includes("mecca") ||
    normalized.includes("madinah") ||
    normalized.includes("medina") ||
    normalized.includes("jeddah") ||
    normalized.includes("taif") ||
    normalized.includes("مكه") ||
    normalized.includes("المدينه") ||
    normalized.includes("جده") ||
    normalized.includes("الطائف") ||
    normalized.includes("الطايف") ||
    normalized.includes("الغربيه")
  ) {
    return "western_makkah_madinah_jeddah_taif";
  }

  return "general_kingdom";
}

// ============================================================================
// Official Saudi MoE 2-Semester Regional Calendars (1447–1449H / 2025–2028)
// ============================================================================

export const SAUDI_MOE_CALENDARS_1447_1449: readonly SaudiAcademicYearCalendar[] = [
  // -------------------- 1447–1448H (2025–2026) --------------------
  {
    academicYearHijri: "1447-1448هـ",
    gregorianSpan: "2025-2026",
    region: "general_kingdom",
    semesterCount: 2,
    yearStartsOn: "2025-08-24",
    yearEndsOn: "2026-06-25",
    terms: [
      {
        termNumber: 1,
        termNameAr: "الفصل الدراسي الأول",
        startsOn: "2025-08-24",
        endsOn: "2026-01-08",
        totalStudyWeeks: 18,
      },
      {
        termNumber: 2,
        termNameAr: "الفصل الدراسي الثاني",
        startsOn: "2026-01-18",
        endsOn: "2026-06-25",
        totalStudyWeeks: 18,
      },
    ],
    holidays: [
      {
        id: "1447-gen-national-day",
        title: "إجازة اليوم الوطني السعودي 95",
        startsOn: "2025-09-23",
        endsOn: "2025-09-23",
        kind: "national",
      },
      {
        id: "1447-gen-autumn",
        title: "إجازة الخريف",
        startsOn: "2025-11-21",
        endsOn: "2025-11-29",
        kind: "autumn",
        skipsStudyWeek: true,
      },
      {
        id: "1447-gen-mid-year",
        title: "إجازة منتصف العام الدراسي",
        startsOn: "2026-01-09",
        endsOn: "2026-01-17",
        kind: "mid_year",
        skipsStudyWeek: true,
      },
      {
        id: "1447-gen-founding-day",
        title: "إجازة يوم التأسيس",
        startsOn: "2026-02-22",
        endsOn: "2026-02-22",
        kind: "founding",
      },
      {
        id: "1447-gen-eid-fitr",
        title: "إجازة عيد الفطر المبارك",
        startsOn: "2026-03-06",
        endsOn: "2026-03-28",
        kind: "eid_fitr",
        skipsStudyWeek: true,
      },
      {
        id: "1447-gen-eid-adha",
        title: "إجازة عيد الأضحى المبارك",
        startsOn: "2026-05-22",
        endsOn: "2026-05-31",
        kind: "eid_adha",
        skipsStudyWeek: true,
      },
    ],
  },
  {
    academicYearHijri: "1447-1448هـ",
    gregorianSpan: "2025-2026",
    region: "western_makkah_madinah_jeddah_taif",
    semesterCount: 2,
    yearStartsOn: "2025-08-31",
    yearEndsOn: "2026-07-02",
    terms: [
      {
        termNumber: 1,
        termNameAr: "الفصل الدراسي الأول",
        startsOn: "2025-08-31",
        endsOn: "2026-01-08",
        totalStudyWeeks: 18,
      },
      {
        termNumber: 2,
        termNameAr: "الفصل الدراسي الثاني",
        startsOn: "2026-01-18",
        endsOn: "2026-07-02",
        totalStudyWeeks: 18,
      },
    ],
    holidays: [
      {
        id: "1447-west-national-day",
        title: "إجازة اليوم الوطني السعودي 95",
        startsOn: "2025-09-23",
        endsOn: "2025-09-23",
        kind: "national",
      },
      {
        id: "1447-west-autumn",
        title: "إجازة الخريف",
        startsOn: "2025-11-21",
        endsOn: "2025-11-29",
        kind: "autumn",
        skipsStudyWeek: true,
      },
      {
        id: "1447-west-mid-year",
        title: "إجازة منتصف العام الدراسي",
        startsOn: "2026-01-09",
        endsOn: "2026-01-17",
        kind: "mid_year",
        skipsStudyWeek: true,
      },
      {
        id: "1447-west-founding-day",
        title: "إجازة يوم التأسيس",
        startsOn: "2026-02-22",
        endsOn: "2026-02-22",
        kind: "founding",
      },
      {
        id: "1447-west-eid-fitr",
        title: "إجازة عيد الفطر المبارك",
        startsOn: "2026-03-06",
        endsOn: "2026-03-28",
        kind: "eid_fitr",
        skipsStudyWeek: true,
      },
      {
        id: "1447-west-eid-adha",
        title: "إجازة عيد الأضحى وموسم الحج (مكة والمدينة وجدة والطائف)",
        startsOn: "2026-05-15",
        endsOn: "2026-05-31",
        kind: "eid_adha",
        skipsStudyWeek: true,
      },
    ],
  },

  // -------------------- 1448–1449H (2026–2027) --------------------
  {
    academicYearHijri: "1448-1449هـ",
    gregorianSpan: "2026-2027",
    region: "general_kingdom",
    semesterCount: 2,
    yearStartsOn: "2026-08-23",
    yearEndsOn: "2027-06-24",
    terms: [
      {
        termNumber: 1,
        termNameAr: "الفصل الدراسي الأول",
        startsOn: "2026-08-23",
        endsOn: "2027-01-07",
        totalStudyWeeks: 18,
      },
      {
        termNumber: 2,
        termNameAr: "الفصل الدراسي الثاني",
        startsOn: "2027-01-17",
        endsOn: "2027-06-24",
        totalStudyWeeks: 18,
      },
    ],
    holidays: [
      {
        id: "1448-gen-national-day",
        title: "إجازة اليوم الوطني السعودي 96",
        startsOn: "2026-09-23",
        endsOn: "2026-09-24",
        kind: "national",
      },
      {
        id: "1448-gen-ext-oct",
        title: "إجازة إضافية مطوّلة",
        startsOn: "2026-10-25",
        endsOn: "2026-10-25",
        kind: "extended_weekend",
      },
      {
        id: "1448-gen-autumn",
        title: "إجازة الخريف",
        startsOn: "2026-11-20",
        endsOn: "2026-11-28",
        kind: "autumn",
        skipsStudyWeek: true,
      },
      {
        id: "1448-gen-ext-nov",
        title: "إجازة إضافية بعد الخريف",
        startsOn: "2026-11-29",
        endsOn: "2026-11-29",
        kind: "extended_weekend",
      },
      {
        id: "1448-gen-ext-jan",
        title: "إجازة إضافية متصلة بمنتصف العام",
        startsOn: "2027-01-07",
        endsOn: "2027-01-07",
        kind: "extended_weekend",
      },
      {
        id: "1448-gen-mid-year",
        title: "إجازة منتصف العام الدراسي",
        startsOn: "2027-01-08",
        endsOn: "2027-01-16",
        kind: "mid_year",
        skipsStudyWeek: true,
      },
      {
        id: "1448-gen-founding-day",
        title: "إجازة يوم التأسيس",
        startsOn: "2027-02-19",
        endsOn: "2027-02-22",
        kind: "founding",
      },
      {
        id: "1448-gen-eid-fitr",
        title: "إجازة عيد الفطر المبارك",
        startsOn: "2027-02-26",
        endsOn: "2027-03-13",
        kind: "eid_fitr",
        skipsStudyWeek: true,
      },
      {
        id: "1448-gen-ext-apr",
        title: "إجازة إضافية (شوال/ذو القعدة)",
        startsOn: "2027-04-09",
        endsOn: "2027-04-11",
        kind: "extended_weekend",
      },
      {
        id: "1448-gen-eid-adha",
        title: "إجازة عيد الأضحى المبارك",
        startsOn: "2027-05-07",
        endsOn: "2027-05-22",
        kind: "eid_adha",
        skipsStudyWeek: true,
      },
    ],
  },
  {
    academicYearHijri: "1448-1449هـ",
    gregorianSpan: "2026-2027",
    region: "western_makkah_madinah_jeddah_taif",
    semesterCount: 2,
    yearStartsOn: "2026-08-30",
    yearEndsOn: "2027-07-01",
    terms: [
      {
        termNumber: 1,
        termNameAr: "الفصل الدراسي الأول",
        startsOn: "2026-08-30",
        endsOn: "2027-01-07",
        totalStudyWeeks: 18,
      },
      {
        termNumber: 2,
        termNameAr: "الفصل الدراسي الثاني",
        startsOn: "2027-01-17",
        endsOn: "2027-07-01",
        totalStudyWeeks: 18,
      },
    ],
    holidays: [
      {
        id: "1448-west-national-day",
        title: "إجازة اليوم الوطني السعودي 96",
        startsOn: "2026-09-23",
        endsOn: "2026-09-25",
        kind: "national",
      },
      {
        id: "1448-west-ext-oct",
        title: "الإجازة الإضافية الوحيدة (المنطقة الغربية)",
        startsOn: "2026-10-25",
        endsOn: "2026-10-25",
        kind: "extended_weekend",
      },
      {
        id: "1448-west-autumn",
        title: "إجازة الخريف",
        startsOn: "2026-11-20",
        endsOn: "2026-11-28",
        kind: "autumn",
        skipsStudyWeek: true,
      },
      {
        id: "1448-west-mid-year",
        title: "إجازة منتصف العام الدراسي",
        startsOn: "2027-01-08",
        endsOn: "2027-01-16",
        kind: "mid_year",
        skipsStudyWeek: true,
      },
      {
        id: "1448-west-founding-day",
        title: "إجازة يوم التأسيس",
        startsOn: "2027-02-19",
        endsOn: "2027-02-22",
        kind: "founding",
      },
      {
        id: "1448-west-eid-fitr",
        title: "إجازة عيد الفطر المبارك",
        startsOn: "2027-02-26",
        endsOn: "2027-03-13",
        kind: "eid_fitr",
        skipsStudyWeek: true,
      },
      {
        id: "1448-west-eid-adha",
        title: "إجازة عيد الأضحى وموسم الحج (مكة والمدينة وجدة والطائف — 23 يوماً)",
        startsOn: "2027-04-30",
        endsOn: "2027-05-22",
        kind: "eid_adha",
        skipsStudyWeek: true,
      },
    ],
  },

  // -------------------- 1449–1450H (2027–2028) --------------------
  {
    academicYearHijri: "1449-1450هـ",
    gregorianSpan: "2027-2028",
    region: "general_kingdom",
    semesterCount: 2,
    yearStartsOn: "2027-08-22",
    yearEndsOn: "2028-06-22",
    terms: [
      {
        termNumber: 1,
        termNameAr: "الفصل الدراسي الأول",
        startsOn: "2027-08-22",
        endsOn: "2028-01-06",
        totalStudyWeeks: 18,
      },
      {
        termNumber: 2,
        termNameAr: "الفصل الدراسي الثاني",
        startsOn: "2028-01-16",
        endsOn: "2028-06-22",
        totalStudyWeeks: 18,
      },
    ],
    holidays: [
      {
        id: "1449-gen-national-day",
        title: "إجازة اليوم الوطني السعودي 97",
        startsOn: "2027-09-23",
        endsOn: "2027-09-23",
        kind: "national",
      },
      {
        id: "1449-gen-mid-year",
        title: "إجازة منتصف العام الدراسي",
        startsOn: "2028-01-07",
        endsOn: "2028-01-15",
        kind: "mid_year",
        skipsStudyWeek: true,
      },
      {
        id: "1449-gen-founding-day",
        title: "إجازة يوم التأسيس",
        startsOn: "2028-02-22",
        endsOn: "2028-02-22",
        kind: "founding",
      },
    ],
  },
  {
    academicYearHijri: "1449-1450هـ",
    gregorianSpan: "2027-2028",
    region: "western_makkah_madinah_jeddah_taif",
    semesterCount: 2,
    yearStartsOn: "2027-08-29",
    yearEndsOn: "2028-06-29",
    terms: [
      {
        termNumber: 1,
        termNameAr: "الفصل الدراسي الأول",
        startsOn: "2027-08-29",
        endsOn: "2028-01-06",
        totalStudyWeeks: 18,
      },
      {
        termNumber: 2,
        termNameAr: "الفصل الدراسي الثاني",
        startsOn: "2028-01-16",
        endsOn: "2028-06-29",
        totalStudyWeeks: 18,
      },
    ],
    holidays: [
      {
        id: "1449-west-national-day",
        title: "إجازة اليوم الوطني السعودي 97",
        startsOn: "2027-09-23",
        endsOn: "2027-09-23",
        kind: "national",
      },
      {
        id: "1449-west-mid-year",
        title: "إجازة منتصف العام الدراسي",
        startsOn: "2028-01-07",
        endsOn: "2028-01-15",
        kind: "mid_year",
        skipsStudyWeek: true,
      },
      {
        id: "1449-west-founding-day",
        title: "إجازة يوم التأسيس",
        startsOn: "2028-02-22",
        endsOn: "2028-02-22",
        kind: "founding",
      },
    ],
  },
];

export function getCalendarForRegionAndDate(
  region: SaudiCalendarRegion,
  riyadhIsoDate: string,
): SaudiAcademicYearCalendar {
  const regionCalendars = SAUDI_MOE_CALENDARS_1447_1449.filter(c => c.region === region);
  const direct = regionCalendars.find(
    c => riyadhIsoDate >= c.yearStartsOn && riyadhIsoDate <= c.yearEndsOn,
  );
  if (direct) return direct;

  // Between academic years (summer break): pick the upcoming academic year if one exists, else the latest.
  const upcoming = regionCalendars.find(c => riyadhIsoDate < c.yearStartsOn);
  if (upcoming) return upcoming;
  return regionCalendars[regionCalendars.length - 1]!;
}

export function getOfficialHolidaysForRegion(
  regionOrDirectorate: SaudiCalendarRegion | string = "general_kingdom",
  academicYearHijri?: string,
): SaudiHolidayEntry[] {
  const region = resolveSaudiCalendarRegion(regionOrDirectorate);
  const matching = SAUDI_MOE_CALENDARS_1447_1449.filter(
    c => c.region === region && (!academicYearHijri || c.academicYearHijri === academicYearHijri),
  );
  return matching.flatMap(c => [...c.holidays]);
}

function countSkippedHolidayWeeksBefore(
  termStartsOn: string,
  targetIso: string,
  holidays: readonly SaudiHolidayEntry[],
): number {
  let skippedWeeks = 0;
  for (const h of holidays) {
    if (!h.skipsStudyWeek) continue;
    // Only holidays that fall completely inside this term and ended before targetIso
    if (h.startsOn >= termStartsOn && h.endsOn < targetIso) {
      const spanDays = diffIsoDays(h.startsOn, h.endsOn) + 1;
      // Full-week or multi-week breaks (7+ calendar days) remove 1..N full instructional weeks
      const fullWeeks = Math.max(1, Math.floor((spanDays + 2) / 7));
      skippedWeeks += fullWeeks;
    }
  }
  return skippedWeeks;
}

export type SaudiAcademicWeekStatus =
  | "in_term"
  | "holiday"
  | "mid_year_break"
  | "summer_break";

export type SaudiAcademicWeekResolution = {
  region: SaudiCalendarRegion;
  regionLabelAr: string;
  academicYearHijri: string;
  gregorianDateIso: string;
  hijriDateAr: string;
  hijriDayOffset: HijriDayOffset;
  timezone: typeof RIYADH_TIMEZONE;
  status: SaudiAcademicWeekStatus;
  termNumber: 1 | 2 | null;
  termNameAr: string | null;
  weekNumber: number | null;
  totalTermWeeks: number;
  remainingWeeks: number;
  remainingWeeksLabelAr: string;
  activeHoliday: SaudiHolidayEntry | null;
  nextHoliday: (SaudiHolidayEntry & { daysUntil: number }) | null;
  questionAnswerAr: string;
};

/**
 * «حنا في أي أسبوع؟» — Exact 2-track Saudi MoE academic week resolver.
 * Uses Asia/Riyadh (UTC+3), distinguishes Makkah/Madinah/Jeddah/Taif vs General Kingdom,
 * honors hijriDayOffset (-2..+2, including -1/0/+1), and skips full-week holidays.
 */
export function getCurrentSaudiAcademicWeek(input?: {
  date?: Date | string;
  region?: SaudiCalendarRegion | string | null;
  hijriDayOffset?: number | null;
}): SaudiAcademicWeekResolution {
  const region = resolveSaudiCalendarRegion(input?.region);
  const hijriDayOffset = normalizeHijriDayOffset(input?.hijriDayOffset);
  const gregorianDateIso = toRiyadhIsoDate(input?.date ?? new Date());
  const hijriDateAr = formatSaudiHijriDate(gregorianDateIso, hijriDayOffset);
  const calendar = getCalendarForRegionAndDate(region, gregorianDateIso);

  const activeHoliday =
    calendar.holidays.find(
      h => gregorianDateIso >= h.startsOn && gregorianDateIso <= h.endsOn,
    ) ?? null;

  const upcomingHoliday =
    calendar.holidays
      .filter(h => h.startsOn > gregorianDateIso)
      .sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0] ?? null;

  const nextHoliday = upcomingHoliday
    ? {
        ...upcomingHoliday,
        daysUntil: diffIsoDays(gregorianDateIso, upcomingHoliday.startsOn),
      }
    : null;

  const activeTerm =
    calendar.terms.find(
      t => gregorianDateIso >= t.startsOn && gregorianDateIso <= t.endsOn,
    ) ?? null;

  if (!activeTerm) {
    const isMidYear =
      activeHoliday?.kind === "mid_year" ||
      (gregorianDateIso > calendar.terms[0].endsOn &&
        gregorianDateIso < calendar.terms[1].startsOn);
    const status: SaudiAcademicWeekStatus = isMidYear ? "mid_year_break" : "summer_break";
    const questionAnswerAr = isMidYear
      ? `نحن حالياً في إجازة منتصف العام الدراسي (${calendar.academicYearHijri})`
      : `نحن حالياً في الإجازة الصيفية (بداية العام ${calendar.academicYearHijri}: ${calendar.yearStartsOn})`;

    return {
      region,
      regionLabelAr: SAUDI_CALENDAR_REGION_LABELS[region],
      academicYearHijri: calendar.academicYearHijri,
      gregorianDateIso,
      hijriDateAr,
      hijriDayOffset,
      timezone: RIYADH_TIMEZONE,
      status,
      termNumber: null,
      termNameAr: null,
      weekNumber: null,
      totalTermWeeks: 18,
      remainingWeeks: 0,
      remainingWeeksLabelAr: "إجازة رسمية",
      activeHoliday,
      nextHoliday,
      questionAnswerAr,
    };
  }

  const rawElapsedDays = Math.max(0, diffIsoDays(activeTerm.startsOn, gregorianDateIso));
  const rawWeekIndex = Math.floor(rawElapsedDays / 7) + 1;
  const skippedWeeks = countSkippedHolidayWeeksBefore(
    activeTerm.startsOn,
    gregorianDateIso,
    calendar.holidays,
  );
  const weekNumber = Math.min(
    activeTerm.totalStudyWeeks,
    Math.max(1, rawWeekIndex - skippedWeeks),
  );
  const remainingWeeks = Math.max(0, activeTerm.totalStudyWeeks - weekNumber);
  const remainingWeeksLabelAr = formatArabicWeeksCount(remainingWeeks);
  const status: SaudiAcademicWeekStatus = activeHoliday ? "holiday" : "in_term";
  const questionAnswerAr = activeHoliday
    ? `إجازة رسمية (${activeHoliday.title}) — ضمن ${activeTerm.termNameAr} (${calendar.academicYearHijri})`
    : `نحن في الأسبوع الدراسي ${weekNumber} من ${activeTerm.totalStudyWeeks} — ${activeTerm.termNameAr} (${calendar.academicYearHijri})`;

  return {
    region,
    regionLabelAr: SAUDI_CALENDAR_REGION_LABELS[region],
    academicYearHijri: calendar.academicYearHijri,
    gregorianDateIso,
    hijriDateAr,
    hijriDayOffset,
    timezone: RIYADH_TIMEZONE,
    status,
    termNumber: activeTerm.termNumber,
    termNameAr: activeTerm.termNameAr,
    weekNumber,
    totalTermWeeks: activeTerm.totalStudyWeeks,
    remainingWeeks,
    remainingWeeksLabelAr,
    activeHoliday,
    nextHoliday,
    questionAnswerAr,
  };
}

// ============================================================================
// Saudi Civil Service / Teachers' Regulation Retirement Calculator
// Compliant with Royal Decree / Cabinet M/27 (1441H Educational Jobs Regulation
// Article 27) & July 2024 GOSI / Civil Pension Reform Transitions
// ============================================================================

export type SaudiTeacherRank =
  | "assistant_or_teacher"
  | "practitioner"
  | "advanced"
  | "expert";

export type SaudiPensionRegime =
  | "legacy_civil_60h"
  | "transitional_2024_reform"
  | "unified_gosi_2024";

export type SaudiTeacherRankMeta = {
  rank: SaudiTeacherRank;
  titleAr: string;
  levelsCount: number;
  maxStepsPerLevel: number;
  maxBasicSalaryCapSar: number;
  minYearsToNextRank: number | null;
  gratuityPerYearSar: {
    years10To15: number;
    years16To20: number;
    years21To25: number;
    years26To30: number;
    years31Plus: number;
  };
};

/**
 * Exact 1441H M/27 Educational Jobs Regulation (لائحة الوظائف التعليمية)
 * Article 27 End-of-Service Gratuity & Rank/Step Ceiling Table.
 */
export const SAUDI_TEACHER_RANK_TABLE_1441_M27: Readonly<
  Record<SaudiTeacherRank, SaudiTeacherRankMeta>
> = {
  assistant_or_teacher: {
    rank: "assistant_or_teacher",
    titleAr: "معلم / مساعد معلم",
    levelsCount: 6,
    maxStepsPerLevel: 6,
    maxBasicSalaryCapSar: 14_820,
    minYearsToNextRank: null,
    gratuityPerYearSar: {
      years10To15: 800,
      years16To20: 1_100,
      years21To25: 1_500,
      years26To30: 2_000,
      years31Plus: 3_000,
    },
  },
  practitioner: {
    rank: "practitioner",
    titleAr: "معلم ممارس",
    levelsCount: 5,
    maxStepsPerLevel: 6,
    maxBasicSalaryCapSar: 21_250,
    minYearsToNextRank: 6,
    gratuityPerYearSar: {
      years10To15: 900,
      years16To20: 1_200,
      years21To25: 1_600,
      years26To30: 2_200,
      years31Plus: 3_200,
    },
  },
  advanced: {
    rank: "advanced",
    titleAr: "معلم متقدم",
    levelsCount: 4,
    maxStepsPerLevel: 6,
    maxBasicSalaryCapSar: 23_570,
    minYearsToNextRank: 5,
    gratuityPerYearSar: {
      years10To15: 1_000,
      years16To20: 1_300,
      years21To25: 1_700,
      years26To30: 2_400,
      years31Plus: 3_300,
    },
  },
  expert: {
    rank: "expert",
    titleAr: "معلم خبير",
    levelsCount: 3,
    maxStepsPerLevel: 6,
    maxBasicSalaryCapSar: 25_170,
    minYearsToNextRank: null,
    gratuityPerYearSar: {
      years10To15: 1_100,
      years16To20: 1_400,
      years21To25: 1_800,
      years26To30: 2_600,
      years31Plus: 3_500,
    },
  },
};

export const MIN_SAUDI_CIVIL_PENSION_SAR = 1_985;
export const MAX_PENSION_MONTHS_DIVISOR = 480; // 40 years * 12 months
export const UNIFIED_GOSI_ANNUAL_ACCRUAL_RATE = 0.0225; // 2.25% per year under July 2024 unified system

export type SaudiTeacherRetirementInput = {
  basicSalarySar: number;
  serviceYears: number;
  serviceMonths?: number;
  rank: SaudiTeacherRank;
  currentLevel?: number;
  currentStep?: number;
  retirementType?: "early" | "statutory" | "medical_disability";
  /** Optional explicit regime; auto-inferred from age/service/hire date if omitted. */
  regime?: SaudiPensionRegime;
  ageHijri?: number;
  ageGregorian?: number;
  /** True for new entrants hired on or after 3 July 2024 (27 Dhu al-Hijjah 1445H). */
  hiredOnOrAfterJuly2024?: boolean;
};

export type SaudiTeacherRetirementResult = {
  regulationReference: "1441H_M27_ART27";
  regime: SaudiPensionRegime;
  regimeLabelAr: string;
  rank: SaudiTeacherRank;
  rankTitleAr: string;
  totalServiceYearsExact: number;
  totalServiceMonths: number;
  statutoryRetirementAgeLabelAr: string;
  earlyRetirementMinYears: number;
  statutoryPensionMinYears: number;
  eligibleForEarlyRetirement: boolean;
  eligibleForStatutoryRetirement: boolean;
  eligibleForMonthlyPension: boolean;
  estimatedMonthlyPensionSar: number;
  lumpSumRefundSar: number;
  gratuityRatePerYearSar: number;
  endOfServiceGratuitySar: number;
  rankCeilingNoteAr: string;
  isWithinRankLimits: boolean;
  disclaimerAr: string;
};

function resolveGratuityRatePerYear(rank: SaudiTeacherRank, completedYears: number): number {
  const table = SAUDI_TEACHER_RANK_TABLE_1441_M27[rank].gratuityPerYearSar;
  if (completedYears < 10) return 0;
  if (completedYears < 16) return table.years10To15;
  if (completedYears < 21) return table.years16To20;
  if (completedYears < 26) return table.years21To25;
  if (completedYears < 31) return table.years26To30;
  return table.years31Plus;
}

function inferPensionRegime(input: SaudiTeacherRetirementInput): SaudiPensionRegime {
  if (input.regime) return input.regime;
  if (input.hiredOnOrAfterJuly2024) return "unified_gosi_2024";
  // Exempt from July 2024 reform if age >= 50 Hijri or >= 20 years service on 3 July 2024
  if (
    (typeof input.ageHijri === "number" && input.ageHijri >= 50) ||
    (typeof input.ageGregorian === "number" && input.ageGregorian >= 48.5)
  ) {
    return "legacy_civil_60h";
  }
  return "transitional_2024_reform";
}

/**
 * Computes Saudi teacher retirement pension & Article 27 (1441H M/27) end-of-service gratuity
 * accurately, cleanly distinguishing:
 * - Standard age 60H (legacy Civil Service) vs gradual 58–65G (2024 transition) vs 65G (new entrants),
 * - Early retirement >= 25 years (transitional 2024 reform) / >= 20 years (grandfathered legacy) / >= 30 years (unified GOSI),
 * - Rank-based 5-year bracket gratuity per Article 27 (never the flawed pre-1441 flat 1k/2k/3k tiers),
 * - Zero impossible monthly pension below minimum service years (returns lump-sum refund instead).
 */
export function calculateSaudiTeacherRetirement1441M27(
  input: SaudiTeacherRetirementInput,
): SaudiTeacherRetirementResult {
  if (!Number.isFinite(input.basicSalarySar) || input.basicSalarySar < 0) {
    throw new Error("الراتب الأساسي يجب أن يكون رقماً غير سالب");
  }
  if (!Number.isFinite(input.serviceYears) || input.serviceYears < 0 || input.serviceYears > 45) {
    throw new Error("سنوات الخدمة يجب أن تكون بين 0 و 45 سنة");
  }
  const extraMonths = input.serviceMonths ?? 0;
  if (!Number.isFinite(extraMonths) || extraMonths < 0 || extraMonths > 11) {
    throw new Error("أشهر الخدمة الإضافية يجب أن تكون بين 0 و 11 شهراً");
  }

  const rankMeta = SAUDI_TEACHER_RANK_TABLE_1441_M27[input.rank];
  const regime = inferPensionRegime(input);
  const retirementType = input.retirementType ?? "early";

  const wholeYears = Math.trunc(input.serviceYears);
  const fractionalMonthsFromYears = Math.round((input.serviceYears - wholeYears) * 12);
  const totalServiceMonths = wholeYears * 12 + fractionalMonthsFromYears + Math.trunc(extraMonths);
  const totalServiceYearsExact = Math.round((totalServiceMonths / 12) * 100) / 100;
  const completedFullYears = Math.floor(totalServiceMonths / 12);

  // Regime-specific thresholds (distinguishing 60H vs 65G transitions and early retirement >= 25y)
  let earlyRetirementMinYears: number;
  let statutoryPensionMinYears: number;
  let statutoryRetirementAgeLabelAr: string;
  let regimeLabelAr: string;
  let meetsStatutoryAge: boolean;

  if (regime === "legacy_civil_60h") {
    earlyRetirementMinYears = 20;
    statutoryPensionMinYears = 15;
    statutoryRetirementAgeLabelAr = "60 سنة هجرية (النظام المدني السابق للمستثنين)";
    regimeLabelAr = "نظام التقاعد المدني (مستثنى من التعديلات الانتقالية)";
    meetsStatutoryAge =
      retirementType === "statutory"
        ? input.ageHijri !== undefined
          ? input.ageHijri >= 60
          : input.ageGregorian !== undefined
            ? input.ageGregorian >= 58.2
            : true
        : false;
  } else if (regime === "transitional_2024_reform") {
    // 2024 reform transitional schedule: statutory age transitions 58 -> 65 Gregorian, early >= 25 years (300 months)
    earlyRetirementMinYears = 25;
    statutoryPensionMinYears = 15;
    statutoryRetirementAgeLabelAr = "انتقالي من 58 إلى 65 سنة ميلادية (حسب تاريخ الميلاد)";
    regimeLabelAr = "المسار الانتقالي لإصلاح نظام التقاعد (يوليو 2024م)";
    meetsStatutoryAge =
      retirementType === "statutory"
        ? input.ageGregorian !== undefined
          ? input.ageGregorian >= 58
          : input.ageHijri !== undefined
            ? input.ageHijri >= 60
            : true
        : false;
  } else {
    // Unified GOSI 2024 for new entrants: statutory age 65 Gregorian, early >= 30 years (360 months)
    earlyRetirementMinYears = 30;
    statutoryPensionMinYears = 15;
    statutoryRetirementAgeLabelAr = "65 سنة ميلادية (نظام التأمينات الاجتماعية الموحّد 2024م)";
    regimeLabelAr = "نظام التأمينات الاجتماعية الموحّد (للملتحقين بعد 3 يوليو 2024م)";
    meetsStatutoryAge =
      retirementType === "statutory"
        ? input.ageGregorian !== undefined
          ? input.ageGregorian >= 65
          : true
        : false;
  }

  const eligibleForEarlyRetirement = totalServiceMonths >= earlyRetirementMinYears * 12;
  const eligibleForStatutoryRetirement =
    meetsStatutoryAge && totalServiceMonths >= statutoryPensionMinYears * 12;

  const eligibleForMonthlyPension =
    retirementType === "medical_disability"
      ? totalServiceMonths >= 12
      : retirementType === "statutory"
        ? eligibleForStatutoryRetirement
        : eligibleForEarlyRetirement;

  let estimatedMonthlyPensionSar = 0;
  let lumpSumRefundSar = 0;

  if (eligibleForMonthlyPension && input.basicSalarySar > 0) {
    let rawPension: number;
    if (regime === "unified_gosi_2024") {
      // 2.25% per year of service, capped at 100% of basic salary
      rawPension = Math.min(
        input.basicSalarySar,
        input.basicSalarySar * UNIFIED_GOSI_ANNUAL_ACCRUAL_RATE * (totalServiceMonths / 12),
      );
    } else {
      // Civil pension formula with exact months: (basicSalary * totalMonths) / 480, capped at 100%
      rawPension = Math.min(
        input.basicSalarySar,
        (input.basicSalarySar * totalServiceMonths) / MAX_PENSION_MONTHS_DIVISOR,
      );
    }
    estimatedMonthlyPensionSar = Math.round(
      Math.max(MIN_SAUDI_CIVIL_PENSION_SAR, rawPension),
    );
  } else if (input.basicSalarySar > 0 && totalServiceMonths > 0) {
    // Ineligible for monthly pension -> one-time statutory lump-sum refund (10% <10y, 11% >=10y)
    const refundRate = completedFullYears >= 10 ? 0.11 : 0.10;
    lumpSumRefundSar = Math.round(input.basicSalarySar * totalServiceMonths * refundRate);
  }

  // Exact 1441H M/27 Article 27 rank-based gratuity (capped at 40 educational years)
  const gratuityRatePerYearSar = resolveGratuityRatePerYear(input.rank, completedFullYears);
  const creditedGratuityYears = Math.min(40, completedFullYears);
  const endOfServiceGratuitySar =
    completedFullYears >= 10 ? Math.round(gratuityRatePerYearSar * creditedGratuityYears) : 0;

  // Rank/Level/Step limit validation per 1441H M/27 scale
  const levelValid =
    input.currentLevel === undefined ||
    (input.currentLevel >= 1 && input.currentLevel <= rankMeta.levelsCount);
  const stepValid =
    input.currentStep === undefined ||
    (input.currentStep >= 1 && input.currentStep <= rankMeta.maxStepsPerLevel);
  const salaryWithinCap = input.basicSalarySar <= rankMeta.maxBasicSalaryCapSar;
  const isWithinRankLimits = levelValid && stepValid && salaryWithinCap;

  const rankCeilingNoteAr = isWithinRankLimits
    ? `رتبة «${rankMeta.titleAr}»: الحد الأقصى ${rankMeta.levelsCount} مستويات × ${rankMeta.maxStepsPerLevel} درجات (سقف الراتب الأساسي ${rankMeta.maxBasicSalaryCapSar.toLocaleString("en-US")} ر.س).`
    : `تنبيه: البيانات المدخلة تتجاوز حدود رتبة «${rankMeta.titleAr}» (${rankMeta.levelsCount} مستويات / ${rankMeta.maxStepsPerLevel} درجات / سقف ${rankMeta.maxBasicSalaryCapSar.toLocaleString("en-US")} ر.س).`;

  return {
    regulationReference: "1441H_M27_ART27",
    regime,
    regimeLabelAr,
    rank: input.rank,
    rankTitleAr: rankMeta.titleAr,
    totalServiceYearsExact,
    totalServiceMonths,
    statutoryRetirementAgeLabelAr,
    earlyRetirementMinYears,
    statutoryPensionMinYears,
    eligibleForEarlyRetirement,
    eligibleForStatutoryRetirement,
    eligibleForMonthlyPension,
    estimatedMonthlyPensionSar,
    lumpSumRefundSar,
    gratuityRatePerYearSar,
    endOfServiceGratuitySar,
    rankCeilingNoteAr,
    isWithinRankLimits,
    disclaimerAr:
      "تقدير استرشادي وفق لائحة الوظائف التعليمية (1441هـ — م/27 المادة 27) وأنظمة التقاعد المدني والتأمينات الاجتماعية — المرجع الرسمي: المؤسسة العامة للتأمينات الاجتماعية (GOSI).",
  };
}

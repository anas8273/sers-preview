export type SchoolCalendarTrigger = {
  id: string;
  seasonBadge: string;
  label: string;
  suggestedTitle: string;
  description: string;
};

export type SchoolHolidayRange = {
  id: string;
  title: string;
  startsOn: string;
  endsOn: string;
};

export type CurriculumPlanWeek = {
  week: number;
  date: string;
  topic?: string;
};

export const DEFAULT_OFFICIAL_HOLIDAYS: readonly SchoolHolidayRange[] = [
  {
    id: "national-day-holiday",
    title: "إجازة اليوم الوطني السعودي",
    startsOn: "2026-09-23",
    endsOn: "2026-09-24",
  },
  {
    id: "mid-term-autumn-holiday",
    title: "إجازة منتصف الفصل الدراسي",
    startsOn: "2026-10-18",
    endsOn: "2026-10-22",
  },
  {
    id: "founding-day-holiday",
    title: "إجازة يوم التأسيس",
    startsOn: "2027-02-22",
    endsOn: "2027-02-23",
  },
];

export function detectHolidayOverlaps(
  weeks: readonly CurriculumPlanWeek[],
  holidays: readonly SchoolHolidayRange[] = DEFAULT_OFFICIAL_HOLIDAYS,
): Array<{ week: number; date: string; holidayTitle: string }> {
  const overlaps: Array<{ week: number; date: string; holidayTitle: string }> = [];
  for (const w of weeks) {
    for (const h of holidays) {
      if (w.date >= h.startsOn && w.date <= h.endsOn) {
        overlaps.push({ week: w.week, date: w.date, holidayTitle: h.title });
      }
    }
  }
  return overlaps;
}

export function shiftOpenDraftWeeks(
  weeks: readonly CurriculumPlanWeek[],
  shift: { week: number; oldDate?: string; newDate: string },
): { shifted: boolean; weeks: CurriculumPlanWeek[] } {
  let shifted = false;
  const nextWeeks = weeks.map(item => {
    const matchesWeek = item.week === shift.week;
    const matchesOldDate = !shift.oldDate || item.date === shift.oldDate;
    if (matchesWeek && matchesOldDate) {
      shifted = true;
      return { ...item, date: shift.newDate };
    }
    return { ...item };
  });
  return { shifted, weeks: nextWeeks };
}

export const HIJRI_SCHOOL_CALENDAR_TRIGGERS: readonly SchoolCalendarTrigger[] = [
  {
    id: "welcome-week",
    seasonBadge: "بداية العام / الفصل",
    label: "الأسبوع التمهيدي والتهيئة",
    suggestedTitle: "تقرير برنامج الأسبوع التمهيدي وتهيئة المتعلمين",
    description: "توثيق استقبال الطلاب والتهيئة النفسية والتربوية لبداية الفصل.",
  },
  {
    id: "national-day",
    seasonBadge: "مناسبة وطنية",
    label: "اليوم الوطني السعودي",
    suggestedTitle: "تقرير تفعيل برنامج اليوم الوطني السعودي بالمدرسة",
    description: "توثيق الفعاليات الإذاعية والأنشطة الطلابية والشواهد المرفقة.",
  },
  {
    id: "founding-day",
    seasonBadge: "مناسبة وطنية",
    label: "يوم التأسيس",
    suggestedTitle: "تقرير تفعيل فعالية يوم التأسيس السعودي",
    description: "توثيق الأنشطة الثقافية والمعارض المدرسية المرتبطة بيوم التأسيس.",
  },
  {
    id: "peer-visit",
    seasonBadge: "تطوير مهني",
    label: "زيارة تبادلية / صفية",
    suggestedTitle: "تقرير زيارة تبادلية صفية وتبادل الخبرات التدريسية",
    description: "يدعم عنصر التفاعل مع المجتمع المهني وتنويع استراتيجيات التدريس.",
  },
  {
    id: "plc-workshop",
    seasonBadge: "مجتمع مهني",
    label: "لقاء مجتمع تعلم مهني (PLC)",
    suggestedTitle: "تقرير ورشة عمل مجتمع التعلم المهني وتحليل نواتج التعلم",
    description: "يدعم عنصري المجتمع المهني وتحسين نتائج المتعلمين.",
  },
  {
    id: "term-closing",
    seasonBadge: "ختام الفصل",
    label: "التقرير الختامي للفصل",
    suggestedTitle: "التقرير الختامي لمنجزات وبرامج الفصل الدراسي",
    description: "ملخص شامل للبرامج المنفذة والشواهد والتوصيات للفصل القادم.",
  },
];

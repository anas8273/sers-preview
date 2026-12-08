// وزارة التعليم، الدليل الإرشادي لإدارة الأداء الوظيفي لشاغلي الوظائف التعليمية، الإصدار الثاني، ص 14.
export const TEACHER_PERFORMANCE_MODEL = {
  packId: "saudi-teacher-performance-11",
  version: "moe-ed2",
  title: "نموذج تقييم أداء المعلم · الإصدار الثاني",
  sourceUrl: "https://www.moe.gov.sa/media/uploads/19/193f6dcdea50d6dcfb28aef8a14434f64df8b2c4f628c7f8c0303345bdcc4b49.pdf#page=14",
  role: "teacher",
  criteria: [
    { id: "std-1", key: "SA-TEACHER-PERF-01", title: "أداء الواجبات الوظيفية", weight: 10 },
    { id: "std-2", key: "SA-TEACHER-PERF-02", title: "التفاعل مع المجتمع المهني", weight: 10 },
    { id: "std-3", key: "SA-TEACHER-PERF-03", title: "التفاعل مع أولياء الأمور", weight: 10 },
    { id: "std-4", key: "SA-TEACHER-PERF-04", title: "التنويع في استراتيجيات التدريس", weight: 10 },
    { id: "std-5", key: "SA-TEACHER-PERF-05", title: "تحسين نتائج المتعلمين", weight: 10 },
    { id: "std-6", key: "SA-TEACHER-PERF-06", title: "إعداد وتنفيذ خطة التعلم", weight: 10 },
    { id: "std-7", key: "SA-TEACHER-PERF-07", title: "توظيف تقنيات ووسائل التعلم المناسبة", weight: 10 },
    { id: "std-8", key: "SA-TEACHER-PERF-08", title: "تهيئة بيئة تعليمية", weight: 5 },
    { id: "std-9", key: "SA-TEACHER-PERF-09", title: "الإدارة الصفية", weight: 5 },
    { id: "std-10", key: "SA-TEACHER-PERF-10", title: "تحليل نتائج المتعلمين وتشخيص مستوياتهم", weight: 10 },
    { id: "std-11", key: "SA-TEACHER-PERF-11", title: "تنوع أساليب التقويم", weight: 10 },
  ],
} as const;

// A complete set of explicit 1–5 ratings is required. Evidence counts are never ratings.
export function teacherPerformanceEstimate(criteria: Readonly<Record<string, { score?: number } | undefined>>) {
  let rated = 0;
  let weightedPoints = 0;
  for (const criterion of TEACHER_PERFORMANCE_MODEL.criteria) {
    const score = criteria[criterion.id]?.score;
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) continue;
    rated += 1;
    weightedPoints += score * criterion.weight;
  }
  const total = TEACHER_PERFORMANCE_MODEL.criteria.length;
  return { rated, total, value: rated === total ? weightedPoints / 100 : null };
}

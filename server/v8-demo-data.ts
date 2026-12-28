/**
 * SERS v8.0-S5 — Live demo seeded dataset (M-08 / «تجربة حيّة بلا تسجيل»).
 *
 * ISOLATION CONTRACT:
 *   - This module is PURE data. It must never import `./db`, `drizzle-orm`,
 *     `../drizzle/*`, or any tenant-scoped service. `server/v8-demo-isolation.test.ts`
 *     enforces this statically.
 *   - Every identifier is prefixed with `demo-` and every organisation id is the
 *     sentinel `DEMO_ORGANIZATION_ID` (a negative number that can never collide
 *     with a real AUTO_INCREMENT tenant id).
 *   - All names are fictional and flagged `isFictional: true`.
 */

export const DEMO_ORGANIZATION_ID = -1 as const;
export const DEMO_SCHOOL_NAME_AR = "مدرسة الأفق النموذجية (بيانات وهمية)" as const;
export const DEMO_DATASET_VERSION = "v8.0-s5.1" as const;

export const DEMO_ROLES = ["teacher", "principal", "deputy", "counselor"] as const;
export type DemoRole = (typeof DEMO_ROLES)[number];

export interface DemoRoleProfile {
  readonly role: DemoRole;
  readonly labelAr: string;
  readonly personaNameAr: string;
  readonly summaryAr: string;
  readonly highlightsAr: readonly string[];
}

export interface DemoKpi {
  readonly id: string;
  readonly labelAr: string;
  readonly value: number;
  readonly unitAr: string;
  readonly trend: "up" | "down" | "flat";
}

export interface DemoTask {
  readonly id: string;
  readonly titleAr: string;
  readonly dueAr: string;
  readonly status: "todo" | "in_progress" | "done";
}

export interface DemoRecord {
  readonly id: string;
  readonly titleAr: string;
  readonly subtitleAr: string;
  readonly badgeAr: string;
}

export interface DemoSnapshot {
  readonly organizationId: typeof DEMO_ORGANIZATION_ID;
  readonly schoolNameAr: string;
  readonly isFictional: true;
  readonly datasetVersion: typeof DEMO_DATASET_VERSION;
  readonly profile: DemoRoleProfile;
  readonly kpis: readonly DemoKpi[];
  readonly tasks: readonly DemoTask[];
  readonly records: readonly DemoRecord[];
  readonly recordsTitleAr: string;
}

const PROFILES: Record<DemoRole, DemoRoleProfile> = {
  teacher: {
    role: "teacher",
    labelAr: "معلم",
    personaNameAr: "أ. خالد العتيبي (شخصية وهمية)",
    summaryAr: "معلم رياضيات للصف الثاني المتوسط — يتابع الشواهد والاختبارات وتحليل النتائج.",
    highlightsAr: [
      "ملف شواهد الأداء الوظيفي مرتبط بالمعايير",
      "بناء اختبار إلكتروني وتحليل نتائجه آليًا",
      "خطط علاجية للطلاب المتعثرين",
    ],
  },
  principal: {
    role: "principal",
    labelAr: "مدير المدرسة",
    personaNameAr: "أ. عبدالله الشهري (شخصية وهمية)",
    summaryAr: "مدير المدرسة — يتابع مؤشرات التميز المدرسي واعتماد التقارير ولجان المدرسة.",
    highlightsAr: [
      "لوحة مؤشرات التقويم المدرسي",
      "اعتماد تقارير المعلمين وطلبات المراجعة",
      "محاضر اللجان والمجالس المدرسية",
    ],
  },
  deputy: {
    role: "deputy",
    labelAr: "وكيل",
    personaNameAr: "أ. فهد القحطاني (شخصية وهمية)",
    summaryAr: "وكيل الشؤون التعليمية — يتابع الحضور والغياب والجداول وحصص الانتظار.",
    highlightsAr: [
      "متابعة الحضور والتأخر اليومي",
      "توزيع حصص الانتظار بعدالة",
      "خطابات أولياء الأمور الرسمية",
    ],
  },
  counselor: {
    role: "counselor",
    labelAr: "موجه طلابي",
    personaNameAr: "أ. سعد الدوسري (شخصية وهمية)",
    summaryAr: "الموجه الطلابي — يتابع الحالات الإرشادية والسلوك وبرامج التوجيه.",
    highlightsAr: [
      "سجل الحالات الإرشادية بسرية",
      "متابعة قواعد السلوك والمواظبة",
      "برامج التوجيه الجمعي والفردي",
    ],
  },
};

const KPIS: Record<DemoRole, readonly DemoKpi[]> = {
  teacher: [
    { id: "demo-kpi-t1", labelAr: "شواهد مكتملة", value: 34, unitAr: "شاهدًا", trend: "up" },
    { id: "demo-kpi-t2", labelAr: "متوسط نتائج الفصل", value: 82, unitAr: "٪", trend: "up" },
    { id: "demo-kpi-t3", labelAr: "طلاب بحاجة لخطة علاجية", value: 4, unitAr: "طلاب", trend: "down" },
    { id: "demo-kpi-t4", labelAr: "اختبارات منشورة", value: 6, unitAr: "اختبارات", trend: "flat" },
  ],
  principal: [
    { id: "demo-kpi-p1", labelAr: "مؤشرات التقويم المكتملة", value: 41, unitAr: "مؤشرًا", trend: "up" },
    { id: "demo-kpi-p2", labelAr: "تقارير بانتظار الاعتماد", value: 7, unitAr: "تقارير", trend: "down" },
    { id: "demo-kpi-p3", labelAr: "نسبة الحضور الأسبوعية", value: 96, unitAr: "٪", trend: "up" },
    { id: "demo-kpi-p4", labelAr: "لجان فعّالة", value: 12, unitAr: "لجنة", trend: "flat" },
  ],
  deputy: [
    { id: "demo-kpi-d1", labelAr: "غياب اليوم", value: 18, unitAr: "طالبًا", trend: "down" },
    { id: "demo-kpi-d2", labelAr: "حالات تأخر", value: 9, unitAr: "حالات", trend: "down" },
    { id: "demo-kpi-d3", labelAr: "حصص انتظار موزعة", value: 11, unitAr: "حصة", trend: "flat" },
    { id: "demo-kpi-d4", labelAr: "خطابات أولياء أمور", value: 5, unitAr: "خطابات", trend: "up" },
  ],
  counselor: [
    { id: "demo-kpi-c1", labelAr: "حالات إرشادية مفتوحة", value: 8, unitAr: "حالات", trend: "down" },
    { id: "demo-kpi-c2", labelAr: "جلسات هذا الأسبوع", value: 14, unitAr: "جلسة", trend: "up" },
    { id: "demo-kpi-c3", labelAr: "مخالفات سلوكية", value: 3, unitAr: "مخالفات", trend: "down" },
    { id: "demo-kpi-c4", labelAr: "برامج توجيه منفذة", value: 5, unitAr: "برامج", trend: "up" },
  ],
};

const TASKS: Record<DemoRole, readonly DemoTask[]> = {
  teacher: [
    { id: "demo-task-t1", titleAr: "رفع شاهد «تنويع استراتيجيات التدريس»", dueAr: "اليوم", status: "in_progress" },
    { id: "demo-task-t2", titleAr: "تحليل نتائج اختبار الوحدة الثانية", dueAr: "غدًا", status: "todo" },
    { id: "demo-task-t3", titleAr: "إعداد خطة علاجية لطالبين", dueAr: "الأحد", status: "todo" },
    { id: "demo-task-t4", titleAr: "تحديث ملف الإنجاز", dueAr: "مكتمل", status: "done" },
  ],
  principal: [
    { id: "demo-task-p1", titleAr: "اعتماد تقرير الأداء الفصلي", dueAr: "اليوم", status: "in_progress" },
    { id: "demo-task-p2", titleAr: "محضر اجتماع مجلس المدرسة", dueAr: "الثلاثاء", status: "todo" },
    { id: "demo-task-p3", titleAr: "مراجعة خطة التحسين المدرسي", dueAr: "الأربعاء", status: "todo" },
    { id: "demo-task-p4", titleAr: "زيارة صفية — الصف الأول المتوسط", dueAr: "مكتمل", status: "done" },
  ],
  deputy: [
    { id: "demo-task-d1", titleAr: "توزيع حصص الانتظار لليوم", dueAr: "اليوم", status: "in_progress" },
    { id: "demo-task-d2", titleAr: "إشعار أولياء أمور المتغيبين", dueAr: "اليوم", status: "todo" },
    { id: "demo-task-d3", titleAr: "تحديث جدول المراقبة", dueAr: "الخميس", status: "todo" },
    { id: "demo-task-d4", titleAr: "تقرير الحضور الأسبوعي", dueAr: "مكتمل", status: "done" },
  ],
  counselor: [
    { id: "demo-task-c1", titleAr: "جلسة متابعة فردية", dueAr: "اليوم", status: "in_progress" },
    { id: "demo-task-c2", titleAr: "برنامج «التهيئة للاختبارات»", dueAr: "الإثنين", status: "todo" },
    { id: "demo-task-c3", titleAr: "استدعاء ولي أمر لمناقشة المواظبة", dueAr: "الثلاثاء", status: "todo" },
    { id: "demo-task-c4", titleAr: "تقرير الحالات الشهري", dueAr: "مكتمل", status: "done" },
  ],
};

const RECORDS: Record<DemoRole, { titleAr: string; items: readonly DemoRecord[] }> = {
  teacher: {
    titleAr: "طلاب الفصل ٢/أ (أسماء وهمية)",
    items: [
      { id: "demo-rec-t1", titleAr: "يوسف المالكي", subtitleAr: "رياضيات — ٩٤٪", badgeAr: "متميز" },
      { id: "demo-rec-t2", titleAr: "عمر الحربي", subtitleAr: "رياضيات — ٧٨٪", badgeAr: "متقدم" },
      { id: "demo-rec-t3", titleAr: "سلمان الزهراني", subtitleAr: "رياضيات — ٥٨٪", badgeAr: "خطة علاجية" },
      { id: "demo-rec-t4", titleAr: "ريان الغامدي", subtitleAr: "رياضيات — ٨٦٪", badgeAr: "متقدم" },
    ],
  },
  principal: {
    titleAr: "تقارير بانتظار الاعتماد",
    items: [
      { id: "demo-rec-p1", titleAr: "تقرير تنفيذ درس تطبيقي", subtitleAr: "أ. خالد العتيبي", badgeAr: "بانتظار الاعتماد" },
      { id: "demo-rec-p2", titleAr: "تقرير برنامج التهيئة", subtitleAr: "أ. سعد الدوسري", badgeAr: "بانتظار الاعتماد" },
      { id: "demo-rec-p3", titleAr: "تقرير الحضور الأسبوعي", subtitleAr: "أ. فهد القحطاني", badgeAr: "معتمد" },
    ],
  },
  deputy: {
    titleAr: "سجل الغياب اليومي (أسماء وهمية)",
    items: [
      { id: "demo-rec-d1", titleAr: "ماجد السبيعي", subtitleAr: "١/ب — غياب بعذر", badgeAr: "بعذر" },
      { id: "demo-rec-d2", titleAr: "نواف العنزي", subtitleAr: "٣/أ — تأخر صباحي", badgeAr: "تأخر" },
      { id: "demo-rec-d3", titleAr: "تركي الشمري", subtitleAr: "٢/ج — غياب بدون عذر", badgeAr: "بدون عذر" },
    ],
  },
  counselor: {
    titleAr: "الحالات الإرشادية (مُعمّاة)",
    items: [
      { id: "demo-rec-c1", titleAr: "حالة رقم ١٠٢", subtitleAr: "متابعة مواظبة", badgeAr: "مفتوحة" },
      { id: "demo-rec-c2", titleAr: "حالة رقم ١٠٧", subtitleAr: "دعم تحصيلي", badgeAr: "قيد المتابعة" },
      { id: "demo-rec-c3", titleAr: "حالة رقم ٠٩٨", subtitleAr: "تكيف دراسي", badgeAr: "مغلقة" },
    ],
  },
};

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

deepFreeze(PROFILES);
deepFreeze(KPIS);
deepFreeze(TASKS);
deepFreeze(RECORDS);

export function isDemoRole(value: unknown): value is DemoRole {
  return typeof value === "string" && (DEMO_ROLES as readonly string[]).includes(value);
}

export function listDemoRoleProfiles(): readonly DemoRoleProfile[] {
  return DEMO_ROLES.map(role => PROFILES[role]);
}

/** Returns the immutable seeded snapshot for a demo role. */
export function getDemoSnapshot(role: DemoRole): DemoSnapshot {
  return {
    organizationId: DEMO_ORGANIZATION_ID,
    schoolNameAr: DEMO_SCHOOL_NAME_AR,
    isFictional: true,
    datasetVersion: DEMO_DATASET_VERSION,
    profile: PROFILES[role],
    kpis: KPIS[role],
    tasks: TASKS[role],
    records: RECORDS[role].items,
    recordsTitleAr: RECORDS[role].titleAr,
  };
}

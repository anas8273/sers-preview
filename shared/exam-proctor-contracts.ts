/**
 * SERS v8.2-S12 — Shared Contracts, Algorithms & 23 Official Saudi Exam Forms
 *
 * Covers:
 * 1. `EXAM-PROCTOR`: 23 Official Saudi Exam Committee Forms (`EXM-01..EXM-23`),
 *    Interleaved Multi-Grade Seat Allocator, and 2026 Subject/Kinship/Double-Book
 *    Conflict-Free Proctor Auto-Assigner.
 * 2. `M-04`: Smart Classroom Seating Engine (`rows` / `clusters` / `u_shape`)
 *    honoring front-row operational priority & separation pairs with strict
 *    PDPL zero-medical-diagnosis guard.
 * 3. `M-06`: Non-Destructive Academic Year Rollover confirmation phrase & types.
 *
 * Locked terminology:
 * - Official Saudi MoE terminology (`مدير المدرسة` / `مديرة المدرسة`).
 * - Zero forbidden legacy copy or clinical diagnosis text in operational plans.
 */

import {
  containsMedicalDiagnosisLeak,
  findMedicalDiagnosisLeaks,
} from "./school-health-contracts";

// ─── Structured Error Codes ──────────────────────────────────────────────────

export const PROCTOR_SUBJECT_CONFLICT_CODE = "PROCTOR_SUBJECT_CONFLICT" as const;
export const PROCTOR_KINSHIP_CONFLICT_2026_CODE =
  "PROCTOR_KINSHIP_CONFLICT_2026" as const;
export const PROCTOR_DOUBLE_BOOKED_CODE = "PROCTOR_DOUBLE_BOOKED" as const;
export const YEAR_ROLLOVER_DUPLICATE_CODE = "YEAR_ROLLOVER_DUPLICATE" as const;
export const YEAR_ROLLOVER_CONFIRM_MISMATCH_CODE =
  "YEAR_ROLLOVER_CONFIRM_MISMATCH" as const;
export const YEAR_ROLLOVER_ADMIN_FORBIDDEN_CODE =
  "YEAR_ROLLOVER_ADMIN_FORBIDDEN" as const;
export const SEATING_MEDICAL_LEAK_BLOCKED_CODE =
  "SEATING_MEDICAL_LEAK_BLOCKED" as const;
export const EXAM_ADMIN_FORBIDDEN_CODE = "EXAM_ADMIN_FORBIDDEN" as const;
export const EXAM_PUBLIC_SEAT_RATE_LIMIT_CODE =
  "EXAM_PUBLIC_SEAT_RATE_LIMIT" as const;

export type ProctorConflictCode =
  | typeof PROCTOR_SUBJECT_CONFLICT_CODE
  | typeof PROCTOR_KINSHIP_CONFLICT_2026_CODE
  | typeof PROCTOR_DOUBLE_BOOKED_CODE;

// ─── Canonical Enums & Labels ────────────────────────────────────────────────

export const EXAM_SESSION_STATUSES = [
  "draft",
  "active",
  "completed",
  "archived",
] as const;
export type ExamSessionStatus = (typeof EXAM_SESSION_STATUSES)[number];

export const EXAM_SESSION_STATUS_LABELS_AR: Record<ExamSessionStatus, string> = {
  draft: "مسودة تجهيز",
  active: "فترة اختبارات نشطة",
  completed: "مكتملة",
  archived: "مؤرشفة",
};

export const EXAM_PROCTOR_ROLES = [
  "proctor",
  "reserve",
  "control",
  "grader",
] as const;
export type ExamProctorRole = (typeof EXAM_PROCTOR_ROLES)[number];

export const EXAM_PROCTOR_ROLE_LABELS_AR: Record<ExamProctorRole, string> = {
  proctor: "ملاحظ لجنة",
  reserve: "ملاحظ احتياط",
  control: "عضو كنترول",
  grader: "مصحح / مراجع",
};

export const EXAM_KINSHIP_RELATIONS = [
  "parent",
  "sibling",
  "child",
  "uncle_aunt",
  "cousin",
  "spouse",
  "in_law",
  "guardian",
] as const;
export type ExamKinshipRelation = (typeof EXAM_KINSHIP_RELATIONS)[number];

export const EXAM_KINSHIP_RELATION_LABELS_AR: Record<
  ExamKinshipRelation,
  string
> = {
  parent: "والد / والدة",
  sibling: "أخ / أخت",
  child: "ابن / ابنة",
  uncle_aunt: "عم / خال / عمة / خالة",
  cousin: "ابن/ابنة عم أو خال",
  spouse: "زوج / زوجة",
  in_law: "مصاهرة مباشرة",
  guardian: "ولي أمر / كفيل نظامي",
};

export const CLASSROOM_SEATING_LAYOUT_MODES = [
  "rows",
  "clusters",
  "u_shape",
] as const;
export type ClassroomSeatingLayoutMode =
  (typeof CLASSROOM_SEATING_LAYOUT_MODES)[number];

export const CLASSROOM_SEATING_LAYOUT_LABELS_AR: Record<
  ClassroomSeatingLayoutMode,
  string
> = {
  rows: "صفوف تقليدية منظمة",
  clusters: "مجموعات تعلم تعاوني",
  u_shape: "حرف U للحوار والمشاركة",
};

export const YEAR_ROLLOVER_STATUSES = ["completed", "dry_run"] as const;
export type YearRolloverStatus = (typeof YEAR_ROLLOVER_STATUSES)[number];

export const YEAR_ROLLOVER_CONFIRM_PHRASE =
  "ترحيل العام الدراسي وحفظ الأرشيف" as const;

// ─── 23 Official Saudi School Exam Committee Forms (`EXM-01..EXM-23`) ────────

export const EXAM_FORM_CATEGORIES = [
  "preparation",
  "daily_ops",
  "control_grading",
  "governance_2026",
] as const;
export type ExamFormCategory = (typeof EXAM_FORM_CATEGORIES)[number];

export const EXAM_FORM_CATEGORY_LABELS_AR: Record<ExamFormCategory, string> = {
  preparation: "التهيئة وتشكيل اللجان",
  daily_ops: "التشغيل اليومي والملاحظة",
  control_grading: "الكنترول والتصحيح والرصد",
  governance_2026: "الحوكمة والانضباط وضوابط 2026",
};

export const EXAM_FORM_CODES = [
  "EXM-01",
  "EXM-02",
  "EXM-03",
  "EXM-04",
  "EXM-05",
  "EXM-06",
  "EXM-07",
  "EXM-08",
  "EXM-09",
  "EXM-10",
  "EXM-11",
  "EXM-12",
  "EXM-13",
  "EXM-14",
  "EXM-15",
  "EXM-16",
  "EXM-17",
  "EXM-18",
  "EXM-19",
  "EXM-20",
  "EXM-21",
  "EXM-22",
  "EXM-23",
] as const;
export type ExamFormCode = (typeof EXAM_FORM_CODES)[number];

export interface ExamFormPackItem {
  readonly code: ExamFormCode;
  readonly number: number;
  readonly slug: string;
  readonly titleAr: string;
  readonly category: ExamFormCategory;
  readonly categoryLabelAr: string;
  readonly descriptionAr: string;
  readonly requiredSignersAr: readonly string[];
  readonly defaultColumnsAr: readonly string[];
  readonly guidanceNotesAr: readonly string[];
}

export const EXAM_FORMS_PACK_23: readonly ExamFormPackItem[] = [
  {
    code: "EXM-01",
    number: 1,
    slug: "committee_formation",
    titleAr: "قرار تشكيل لجان الاختبارات والكنترول",
    category: "preparation",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.preparation,
    descriptionAr:
      "القرار الإداري الرسمي بتشكيل لجنة التحكم والضبط ولجان الملاحظة والتصحيح والمراجعة وتحديد مهام كل عضو.",
    requiredSignersAr: ["رئيس لجنة الكنترول", "مدير المدرسة"],
    defaultColumnsAr: ["م", "اسم المنسوب", "اللجنة المكلف بها", "الصفة", "التوقيع بالعلم"],
    guidanceNotesAr: [
      "يُعتمد قرار التشكيل قبل بدء الاختبارات بأسبوع على الأقل.",
      "يُراعى عدم تكليف أي عضو بعمل يتعارض مع ضوابط صلة القرابة 2026.",
    ],
  },
  {
    code: "EXM-02",
    number: 2,
    slug: "master_schedule",
    titleAr: "الجدول العام للاختبارات التحريرية والعملية",
    category: "preparation",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.preparation,
    descriptionAr:
      "جدول أيام وفترات الاختبارات لجميع الصفوف والمسارات مع أوقات البداية والنهاية والزمن المخصص لكل مادة.",
    requiredSignersAr: ["وكيل الشؤون التعليمية", "مدير المدرسة"],
    defaultColumnsAr: ["اليوم والتاريخ", "الفترة", "الصف / المسار", "المادة", "زمن الاختبار"],
    guidanceNotesAr: [
      "يُعلن الجدول للطلاب وأولياء الأمور عبر المنصات المعتمدة ولوحة الإعلانات قبل الموعد بوقت كافٍ.",
    ],
  },
  {
    code: "EXM-03",
    number: 3,
    slug: "door_roster",
    titleAr: "كشف المناداة وأرقام الجلوس للجنة",
    category: "preparation",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.preparation,
    descriptionAr:
      "كشف بأسماء الطلاب وأرقام الجلوس والصفوف المتداخلة داخل اللجنة مع خانات الحضور والتوقيع.",
    requiredSignersAr: ["ملاحظ اللجنة", "رئيس لجنة الكنترول"],
    defaultColumnsAr: ["رقم الجلوس", "رمز الطالب", "اسم الطالب", "الصف", "الموقع (صف/عمود)", "التوقيع"],
    guidanceNotesAr: [
      "يُثبت كشف اللجنة على باب القاعة قبل بدء الاختبار ويُطابق حضور كل طالب عند الاستلام.",
    ],
  },
  {
    code: "EXM-04",
    number: 4,
    slug: "seat_stickers",
    titleAr: "ملصقات أرقام الجلوس على طاولات الاختبار",
    category: "preparation",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.preparation,
    descriptionAr:
      "بطاقات طباعة ملصقات أرقام الجلوس متضمنة رقم اللجنة والقاعة والدور ورقم الجلوس والصف المتداخل.",
    requiredSignersAr: ["مسؤول تجهيز اللجان", "وكيل الشؤون التعليمية"],
    defaultColumnsAr: ["رقم الجلوس", "اسم الطالب", "الصف", "اللجنة / القاعة", "المقعد"],
    guidanceNotesAr: [
      "يُحافظ التوزيع المتداخل على عدم تجاور طالبين من نفس الصف في مقعدين متلاصقين.",
    ],
  },
  {
    code: "EXM-05",
    number: 5,
    slug: "envelope_opening",
    titleAr: "محضر فتح مظاريف الأسئلة",
    category: "daily_ops",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.daily_ops,
    descriptionAr:
      "محضر التحقق من سلامة أختام مظاريف الأسئلة وفتحها في الوقت النظامي بحضور رئيس اللجنة والشهود.",
    requiredSignersAr: ["رئيس لجنة الكنترول", "عضو شاهد", "مدير المدرسة"],
    defaultColumnsAr: ["التاريخ", "الفترة", "المادة", "عدد النسخ", "سلامة الختم", "وقت الفتح"],
    guidanceNotesAr: [
      "يُحظر فتح المظروف قبل الموعد المحدد في لائحة الاختبارات ويُوثّق أي نقص أو تلف فوراً.",
    ],
  },
  {
    code: "EXM-06",
    number: 6,
    slug: "answer_handover",
    titleAr: "محضر استلام وتسليم أوراق الإجابة من اللجان",
    category: "daily_ops",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.daily_ops,
    descriptionAr:
      "سجل مطابقة عدد أوراق الإجابة المستلمة من كل لجنة مع أعداد الحاضرين والغائبين قبل إيداعها في الكنترول.",
    requiredSignersAr: ["ملاحظ اللجنة", "مستلم الكنترول"],
    defaultColumnsAr: ["اللجنة", "المقيدون", "الحاضرون", "الغائبون", "عدد الأوراق المستلمة", "التوقيع"],
    guidanceNotesAr: [
      "لا يُغادر الملاحظ غرفة الكنترول إلا بعد عدّ الأوراق ومطابقتها والتوقيع على الاستلام.",
    ],
  },
  {
    code: "EXM-07",
    number: 7,
    slug: "absence_tardiness",
    titleAr: "كشف حصر الغياب والتأخر اليومي في الاختبارات",
    category: "daily_ops",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.daily_ops,
    descriptionAr:
      "حصر يومي للطلاب الغائبين والمتأخرين في كل فترة اختبار مع تحديد حالة العذر والإجراء المتخذ.",
    requiredSignersAr: ["مراقب اللجان", "وكيل شؤون الطلاب"],
    defaultColumnsAr: ["رقم الجلوس", "اسم الطالب", "الصف", "اللجنة", "الحالة (غائب/متأخر)", "ملاحظات"],
    guidanceNotesAr: [
      "يُرفع الكشف فور انتهاء زمن السماح بالدخول لإشعار ولي الأمر ومتابعة الأعذار النظامية.",
    ],
  },
  {
    code: "EXM-08",
    number: 8,
    slug: "exam_violation",
    titleAr: "محضر مخالفة لائحة الاختبارات (غش أو إخلال بالنظام)",
    category: "governance_2026",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.governance_2026,
    descriptionAr:
      "توثيق نظامي لأي حالة غش أو محاولة غش أو شغب داخل اللجنة مع إرفاق المضبوطات وشهادة الملاحظين.",
    requiredSignersAr: ["ملاحظ اللجنة", "رئيس لجنة الكنترول", "مدير المدرسة"],
    defaultColumnsAr: ["رقم الجلوس", "اسم الطالب", "اللجنة", "نوع المخالفة", "الوقت", "الإجراء النظامي"],
    guidanceNotesAr: [
      "يُحرر المحضر فور وقوع المخالفة ويُرفع لإدارة المدرسة لتطبيق قواعد لائحة تقويم الطالب.",
    ],
  },
  {
    code: "EXM-09",
    number: 9,
    slug: "grading_handover",
    titleAr: "كشف تسليم واستلام أوراق الإجابة للجنة التصحيح",
    category: "control_grading",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.control_grading,
    descriptionAr:
      "ضبط حركة مظاريف أوراق الإجابة من الكنترول إلى معلمي التصحيح وإعادتها بعد استكمال التصحيح.",
    requiredSignersAr: ["عضو الكنترول", "المصحح", "المراجع"],
    defaultColumnsAr: ["المادة", "الصف", "عدد الأوراق", "اسم المصحح", "توقيع التسليم", "توقيع الإعادة"],
    guidanceNotesAr: [
      "يُحظر خروج أوراق الإجابة خارج مبنى المدرسة ويتم التصحيح داخل القاعات المخصصة فقط.",
    ],
  },
  {
    code: "EXM-10",
    number: 10,
    slug: "review_audit",
    titleAr: "محضر المراجعة والتدقيق ومطابقة الرصد",
    category: "control_grading",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.control_grading,
    descriptionAr:
      "توثيق أعمال المراجعة الفنية للدرجات والتأكد من جمع الفقرات ومطابقة الأرقام والكتابة قبل الرصد النهائي.",
    requiredSignersAr: ["لجنة المراجعة والتدقيق", "رئيس لجنة الكنترول"],
    defaultColumnsAr: ["المادة", "الصف", "عدد الأوراق المراجعة", "الملاحظات المصححة", "اسم المراجع", "التوقيع"],
    guidanceNotesAr: [
      "تُراجع الأوراق كاملة وتُدقق الأوراق الحرجة القريبة من حد النجاح مراجعة مضاعفة.",
    ],
  },
  {
    code: "EXM-11",
    number: 11,
    slug: "proctor_schedule",
    titleAr: "جدول توزيع الملاحظين والملاحظة اليومية",
    category: "daily_ops",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.daily_ops,
    descriptionAr:
      "توزيع عادل للملاحظين على اللجان والفترات مع تطبيق قفل منع ملاحظة معلم المادة وقفل منع الأقارب 2026.",
    requiredSignersAr: ["وكيل الشؤون التعليمية", "مدير المدرسة"],
    defaultColumnsAr: ["التاريخ", "الفترة", "اللجنة", "المادة", "اسم الملاحظ", "الصفة"],
    guidanceNotesAr: [
      "تم التحقق آلياً من خلو الجدول من تعارض المادة وتعارض صلة القرابة 2026 وازدواجية التوقيت.",
    ],
  },
  {
    code: "EXM-12",
    number: 12,
    slug: "reserve_proctors",
    titleAr: "كشف الملاحظين الاحتياط وتغطية العجز اليومي",
    category: "daily_ops",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.daily_ops,
    descriptionAr:
      "سجل الملاحظين المكلفين بالاحتياط اليومي وتوثيق حالات التغطية الفعلية عند غياب أو ظرف أحد الملاحظين.",
    requiredSignersAr: ["مشرف اللجان", "مدير المدرسة"],
    defaultColumnsAr: ["التاريخ", "الفترة", "الملاحظ الاحتياط", "اللجنة المغطاة", "البديل عن", "التوقيع"],
    guidanceNotesAr: [
      "يخضع الملاحظ الاحتياط لذات قيود منع المادة ومنع صلة القرابة عند تكليفه بأي لجنة.",
    ],
  },
  {
    code: "EXM-13",
    number: 13,
    slug: "absence_excuses",
    titleAr: "سجل أعذار الغياب عن الاختبارات وقرار الاختبار البديل",
    category: "governance_2026",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.governance_2026,
    descriptionAr:
      "توثيق الأعذار المقبولة نظامياً للطلاب الغائبين وقرار اللجنة بشأن إدراجهم في موعد الاختبار البديل.",
    requiredSignersAr: ["الموجه الطلابي", "رئيس لجنة الكنترول", "مدير المدرسة"],
    defaultColumnsAr: ["رقم الجلوس", "اسم الطالب", "المادة", "تاريخ الغياب", "نوع العذر", "قرار اللجنة"],
    guidanceNotesAr: [
      "تُحفظ المستندات المؤيدة للعذر بسرية تامة دون إفصاح عن تفاصيل صحية حساسة في الكشوف العامة.",
    ],
  },
  {
    code: "EXM-14",
    number: 14,
    slug: "daily_progress",
    titleAr: "التقرير اليومي لسير الاختبارات",
    category: "daily_ops",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.daily_ops,
    descriptionAr:
      "ملخص يومي شامل لانتظام اللجان، نسب الحضور والغياب، جاهزية القاعات، والملاحظات الميدانية المعالجة.",
    requiredSignersAr: ["رئيس لجنة الكنترول", "مدير المدرسة"],
    defaultColumnsAr: ["البند التشغيلي", "القيمة / العدد", "الحالة", "الإجراء المتخذ"],
    guidanceNotesAr: [
      "يُعتمد التقرير نهاية كل يوم اختبار ويُحفظ في ملف الاختبارات المدرسي للرجوع النظامي.",
    ],
  },
  {
    code: "EXM-15",
    number: 15,
    slug: "special_committees",
    titleAr: "كشف اللجان الخاصة والتسهيلات التنظيمية",
    category: "preparation",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.preparation,
    descriptionAr:
      "تنظيم قاعات اللجان الخاصة والوقت الإضافي أو القارئ/الكاتب بضوابط خصوصية تشغيلية دون أي تشخيص طبي.",
    requiredSignersAr: ["وكيل شؤون الطلاب", "مدير المدرسة"],
    defaultColumnsAr: ["رقم الجلوس", "اسم الطالب", "القاعة الخاصة", "التسهيل التنظيمي", "الملاحظ المكلف"],
    guidanceNotesAr: [
      "يُراعى الالتزام التام بنظام حماية البيانات الشخصية والاقتصار على الترتيب التنظيمي فقط.",
    ],
  },
  {
    code: "EXM-16",
    number: 16,
    slug: "question_custody",
    titleAr: "محضر استلام وحفظ مظاريف الأسئلة السرية",
    category: "preparation",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.preparation,
    descriptionAr:
      "توثيق استلام نماذج الأسئلة والإجابات النموذجية وحفظها في الخزانة المخصصة ومراجعة سرية الأظرف.",
    requiredSignersAr: ["معلم المادة", "عضو الكنترول", "مدير المدرسة"],
    defaultColumnsAr: ["المادة", "الصف", "عدد النماذج", "حالة الظرف", "تاريخ الاستلام", "توقيع الحفظ"],
    guidanceNotesAr: [
      "تُحفظ المظاريف داخل خزانة مغلقة ومؤمّنة وتُسجل جميع حركات الإيداع والسحب.",
    ],
  },
  {
    code: "EXM-17",
    number: 17,
    slug: "proctor_attendance",
    titleAr: "كشف حصر حضور وتوقيع الملاحظين اليومي",
    category: "daily_ops",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.daily_ops,
    descriptionAr:
      "كشف إثبات حضور الملاحظين واستلامهم لمظاريف اللجان وانصرافهم بعد تسليم الأوراق للكنترول.",
    requiredSignersAr: ["مراقب الملاحظين", "وكيل الشؤون التعليمية"],
    defaultColumnsAr: ["م", "اسم الملاحظ", "اللجنة", "الفترة", "توقيع الاستلام", "توقيع التسليم"],
    guidanceNotesAr: [
      "يُوقّع الملاحظ قبل بدء الفترة بربع ساعة على الأقل لضمان جاهزية القاعة قبل دخول الطلاب.",
    ],
  },
  {
    code: "EXM-18",
    number: 18,
    slug: "general_statistics",
    titleAr: "الإحصاء العام لأعداد المختبرين واللجان",
    category: "control_grading",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.control_grading,
    descriptionAr:
      "بيان إحصائي تفصيلي لأعداد اللجان، الطاقة الاستيعابية، توزيع الصفوف المتداخلة، وإجمالي الحضور والغياب.",
    requiredSignersAr: ["رئيس لجنة الكنترول", "مدير المدرسة"],
    defaultColumnsAr: ["اللجنة", "القاعة / الدور", "السعة", "الموزعون", "عدد الصفوف المتداخلة"],
    guidanceNotesAr: [
      "تُراجع الأرقام الإجمالية يومياً للتأكد من مطابقة سجلات نظام نور وكشوف الكنترول.",
    ],
  },
  {
    code: "EXM-19",
    number: 19,
    slug: "grades_handover",
    titleAr: "محضر تسليم كشوف الدرجات النهائية للكنترول",
    category: "control_grading",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.control_grading,
    descriptionAr:
      "توثيق تسليم كشوف الرصد الورقية والإلكترونية بعد إكمال التصحيح والمراجعة وإدخال الدرجات.",
    requiredSignersAr: ["معلم المادة", "عضو الرصد بالكنترول", "رئيس لجنة الكنترول"],
    defaultColumnsAr: ["المادة", "الصف", "عدد الطلاب", "حالة المطابقة", "تاريخ التسليم", "التوقيع"],
    guidanceNotesAr: [
      "تُطابق الدرجات المرصودة إلكترونياً مع كشوف الأوراق بنسبة 100% قبل إعلان النتائج.",
    ],
  },
  {
    code: "EXM-20",
    number: 20,
    slug: "loss_incident",
    titleAr: "محضر فقد أو تلف ورقة إجابة أو نموذج سؤال",
    category: "governance_2026",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.governance_2026,
    descriptionAr:
      "محضر طارئ لتوثيق أي واقعة فقد أو تلف في أوراق الإجابة أو نماذج الأسئلة وتحديد المسؤولية والإجراء.",
    requiredSignersAr: ["رئيس لجنة الكنترول", "عضو شاهد", "مدير المدرسة"],
    defaultColumnsAr: ["التاريخ", "اللجنة", "نوع الواقعة", "تفاصيل الحصر", "الإجراء الفوري"],
    guidanceNotesAr: [
      "يُرفع المحضر فوراً لمدير المدرسة وإدارة التعليم وفق المسار النظامي دون تأخير.",
    ],
  },
  {
    code: "EXM-21",
    number: 21,
    slug: "kinship_declaration",
    titleAr: "إقرار صلة القرابة وعدم التعارض (ضوابط الاختبارات 2026)",
    category: "governance_2026",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.governance_2026,
    descriptionAr:
      "سجل إقرارات منسوبي المدرسة بوجود صلة قرابة مع أي طالب مختبر لتفعيل القفل الإلزامي عن لجنته وتصحيحه.",
    requiredSignersAr: ["رئيس لجنة الكنترول", "مدير المدرسة"],
    defaultColumnsAr: ["الموظف / الملاحظ", "حالة الإقرار", "نطاق القفل التنظيمي", "تاريخ التسجيل", "التوقيع"],
    guidanceNotesAr: [
      "يُحظر نظامياً وفق ضوابط 2026 مشاركة المنسوب في ملاحظة أو كنترول أو تصحيح لجنة يوجد بها أحد أقاربه.",
      "يُعرض هذا الكشف بصلاحية إدارة المدرسة والكنترول فقط حمايةً لخصوصية الطلاب.",
    ],
  },
  {
    code: "EXM-22",
    number: 22,
    slug: "control_room_seal",
    titleAr: "محضر إغلاق وتأمين غرفة الكنترول اليومي",
    category: "control_grading",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.control_grading,
    descriptionAr:
      "توثيق إغلاق غرفة الكنترول وخزائن الأوراق يومياً بعد انتهاء أعمال الفترتين والتأكد من تأمين الأقفال.",
    requiredSignersAr: ["أمين الكنترول", "رئيس لجنة الكنترول"],
    defaultColumnsAr: ["التاريخ", "وقت الإغلاق", "حالة الخزائن", "رقم القفل/الختم", "توقيع التأمين"],
    guidanceNotesAr: [
      "يُحظر دخول غرفة الكنترول لغير الأعضاء المكلفين في القرار الرسمي EXM-01.",
    ],
  },
  {
    code: "EXM-23",
    number: 23,
    slug: "final_closing_report",
    titleAr: "المحضر الختامي لأعمال لجان الاختبارات والأرشفة",
    category: "governance_2026",
    categoryLabelAr: EXAM_FORM_CATEGORY_LABELS_AR.governance_2026,
    descriptionAr:
      "التقرير الختامي الشامل لإغلاق دورة الاختبارات، اعتماد النتائج، حفظ أوراق الإجابة، وتسليم الأرشيف النظامي.",
    requiredSignersAr: ["رئيس لجنة الكنترول", "وكيل الشؤون التعليمية", "مدير المدرسة"],
    defaultColumnsAr: ["المحور الختامي", "البيان الموثق", "حالة الإنجاز", "ملاحظات الأرشفة"],
    guidanceNotesAr: [
      "تُحفظ أوراق الإجابة والمحاضر الرسمية في الأرشيف المدرسي وفق المدد النظامية المعتمدة.",
    ],
  },
] as const;

const EXAM_FORM_BY_CODE = new Map<ExamFormCode, ExamFormPackItem>(
  EXAM_FORMS_PACK_23.map(item => [item.code, item]),
);

export function getExamFormByCode(code: ExamFormCode): ExamFormPackItem {
  const found = EXAM_FORM_BY_CODE.get(code);
  if (!found) {
    throw new Error(`Unknown exam form code: ${code}`);
  }
  return found;
}

// ─── Arabic Normalization Helpers ────────────────────────────────────────────

/**
 * Normalizes an Arabic/English subject title for strict Subject Conflict checks
 * so variants like "الرياضيات 1" and "رياضيات" reliably collide.
 */
export function normalizeExamSubjectKey(raw: string): string {
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // diacritics + tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىئ]/g, "ي")
    .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[0-9]+/g, " ")
    .replace(/[^\u0600-\u06FFa-zA-Z\s]/g, " ")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");

  if (!cleaned) return "";

  return cleaned
    .split(" ")
    .map(tok => (tok.startsWith("ال") && tok.length > 3 ? tok.slice(2) : tok))
    .filter(Boolean)
    .join(" ");
}

/** Normalizes a person / student / proctor key consistently across tables. */
export function normalizeExamPersonKey(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىئ]/g, "ي")
    .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");
}

// ─── Interleaved Multi-Grade Exam Seat Allocator ─────────────────────────────

export interface ExamCommitteeCapacityInput {
  readonly committeeId: number;
  readonly committeeNumber: number;
  readonly nameAr: string;
  readonly roomLabelAr?: string | null;
  readonly floorNumber?: number | null;
  readonly maxSeats: number;
  readonly columnsCount?: number;
}

export interface ExamStudentSeatInput {
  readonly studentCode: string;
  readonly studentNameAr: string;
  readonly gradeCode: string;
  readonly gradeLabelAr?: string;
  readonly sectionLabelAr?: string | null;
  readonly preferredSeatNumber?: string | null;
}

export interface InterleavedSeatAllocationInput {
  readonly committees: readonly ExamCommitteeCapacityInput[];
  readonly students: readonly ExamStudentSeatInput[];
  readonly seatNumberStartByGrade?: Readonly<Record<string, number>>;
}

export interface AllocatedExamSeat {
  readonly committeeId: number;
  readonly committeeNumber: number;
  readonly committeeNameAr: string;
  readonly studentCode: string;
  readonly studentNameAr: string;
  readonly gradeCode: string;
  readonly gradeLabelAr: string;
  readonly sectionLabelAr: string | null;
  readonly seatNumber: string;
  readonly rowIndex: number;
  readonly columnIndex: number;
}

export interface InterleavedSeatAllocationResult {
  readonly assignments: AllocatedExamSeat[];
  readonly unassignedStudents: ExamStudentSeatInput[];
  readonly adjacentSameGradeCount: number;
  readonly totalAssigned: number;
  readonly gradeCounts: Record<string, number>;
  readonly committeeFillSummary: Array<{
    committeeId: number;
    committeeNumber: number;
    nameAr: string;
    assignedCount: number;
    maxSeats: number;
    distinctGradesCount: number;
  }>;
}

/**
 * Pure deterministic interleaved seat allocator across exam committees.
 * Interleaves grades across adjacent columns/rows so horizontally adjacent seats
 * never share the same grade whenever >= 2 grades are available.
 * Generates unique Saudi-style grade-series seat numbers (`1001..`, `2001..`, `3001..`).
 */
export function allocateInterleavedExamSeats(
  input: InterleavedSeatAllocationInput,
): InterleavedSeatAllocationResult {
  const sortedCommittees = [...input.committees]
    .filter(c => c.maxSeats > 0)
    .sort((a, b) => a.committeeNumber - b.committeeNumber || a.committeeId - b.committeeId);

  // Deduplicate students by normalized studentCode while preserving order
  const seenStudentCodes = new Set<string>();
  const uniqueStudents: ExamStudentSeatInput[] = [];
  for (const student of input.students) {
    const key = student.studentCode.trim();
    if (!key || seenStudentCodes.has(key)) continue;
    seenStudentCodes.add(key);
    uniqueStudents.push({ ...student, studentCode: key });
  }

  // Group students by gradeCode deterministically
  const queuesByGrade = new Map<string, ExamStudentSeatInput[]>();
  const gradeCounts: Record<string, number> = {};
  for (const s of uniqueStudents) {
    const g = s.gradeCode.trim() || "G1";
    const arr = queuesByGrade.get(g) ?? [];
    arr.push(s);
    queuesByGrade.set(g, arr);
    gradeCounts[g] = (gradeCounts[g] ?? 0) + 1;
  }

  const gradeCodesSorted = Array.from(queuesByGrade.keys()).sort((a, b) =>
    a.localeCompare(b, "en"),
  );

  for (const g of gradeCodesSorted) {
    queuesByGrade
      .get(g)!
      .sort((a, b) => a.studentCode.localeCompare(b.studentCode, "en"));
  }

  // Assign Saudi seat number series per grade (1001.., 2001.., 3001..)
  const usedSeatNumbers = new Set<string>();
  const nextSeatNumberByGrade = new Map<string, number>();
  gradeCodesSorted.forEach((gradeCode, idx) => {
    const customStart = input.seatNumberStartByGrade?.[gradeCode];
    const start =
      typeof customStart === "number" && Number.isFinite(customStart) && customStart > 0
        ? Math.floor(customStart)
        : (idx + 1) * 1000 + 1;
    nextSeatNumberByGrade.set(gradeCode, start);
  });

  const allocateSeatNumber = (student: ExamStudentSeatInput, gradeCode: string): string => {
    const pref = student.preferredSeatNumber?.trim();
    if (pref && !usedSeatNumbers.has(pref)) {
      usedSeatNumbers.add(pref);
      return pref;
    }
    let counter = nextSeatNumberByGrade.get(gradeCode) ?? 1001;
    while (usedSeatNumbers.has(String(counter))) {
      counter += 1;
    }
    const assigned = String(counter);
    usedSeatNumbers.add(assigned);
    nextSeatNumberByGrade.set(gradeCode, counter + 1);
    return assigned;
  };

  const assignments: AllocatedExamSeat[] = [];
  const committeeFillSummary: InterleavedSeatAllocationResult["committeeFillSummary"] = [];
  let adjacentSameGradeCount = 0;

  for (const committee of sortedCommittees) {
    const cols = Math.max(2, Math.min(8, committee.columnsCount ?? 3));
    const maxSeats = Math.max(0, Math.floor(committee.maxSeats));
    const grid = new Map<string, string>(); // "row:col" -> gradeCode
    const committeeGrades = new Set<string>();
    let committeeAssigned = 0;

    for (let seatIdx = 0; seatIdx < maxSeats; seatIdx += 1) {
      const rowIndex = Math.floor(seatIdx / cols) + 1;
      const columnIndex = (seatIdx % cols) + 1;

      const leftGrade = columnIndex > 1 ? grid.get(`${rowIndex}:${columnIndex - 1}`) : undefined;
      const topGrade = rowIndex > 1 ? grid.get(`${rowIndex - 1}:${columnIndex}`) : undefined;

      // Collect non-empty grade queues
      const nonEmptyGrades = gradeCodesSorted.filter(
        g => (queuesByGrade.get(g)?.length ?? 0) > 0,
      );
      if (nonEmptyGrades.length === 0) break;

      // Always pick from grades differing from leftGrade sorted by largest remaining
      // queue FIRST (maintains max_g r_g <= ceil(R/2) so horizontal adjacency = 0),
      // using topGrade avoidance strictly as a tie-breaker for checkerboard balance.
      const pickBestGrade = (candidates: string[]): string => {
        candidates.sort((a, b) => {
          const diff =
            (queuesByGrade.get(b)?.length ?? 0) -
            (queuesByGrade.get(a)?.length ?? 0);
          if (diff !== 0) return diff;
          const aDiffTop = a !== topGrade ? 0 : 1;
          const bDiffTop = b !== topGrade ? 0 : 1;
          if (aDiffTop !== bDiffTop) return aDiffTop - bDiffTop;
          return a.localeCompare(b, "en");
        });
        return candidates[0]!;
      };

      const noHorizontal = nonEmptyGrades.filter(g => g !== leftGrade);
      const chosenGrade =
        noHorizontal.length > 0
          ? pickBestGrade(noHorizontal)
          : pickBestGrade(nonEmptyGrades);

      const student = queuesByGrade.get(chosenGrade)!.shift()!;
      const seatNumber = allocateSeatNumber(student, chosenGrade);

      if (leftGrade && leftGrade === chosenGrade) {
        adjacentSameGradeCount += 1;
      }

      grid.set(`${rowIndex}:${columnIndex}`, chosenGrade);
      committeeGrades.add(chosenGrade);
      committeeAssigned += 1;

      assignments.push({
        committeeId: committee.committeeId,
        committeeNumber: committee.committeeNumber,
        committeeNameAr: committee.nameAr,
        studentCode: student.studentCode,
        studentNameAr: student.studentNameAr,
        gradeCode: chosenGrade,
        gradeLabelAr: student.gradeLabelAr?.trim() || chosenGrade,
        sectionLabelAr: student.sectionLabelAr?.trim() || null,
        seatNumber,
        rowIndex,
        columnIndex,
      });
    }

    committeeFillSummary.push({
      committeeId: committee.committeeId,
      committeeNumber: committee.committeeNumber,
      nameAr: committee.nameAr,
      assignedCount: committeeAssigned,
      maxSeats,
      distinctGradesCount: committeeGrades.size,
    });
  }

  const unassignedStudents: ExamStudentSeatInput[] = [];
  for (const g of gradeCodesSorted) {
    unassignedStudents.push(...(queuesByGrade.get(g) ?? []));
  }

  return {
    assignments,
    unassignedStudents,
    adjacentSameGradeCount,
    totalAssigned: assignments.length,
    gradeCounts,
    committeeFillSummary,
  };
}

// ─── Proctor Conflict Engine & Fair Auto-Assigner (2026 Rules) ───────────────

export interface ExamProctorCandidateInput {
  readonly proctorKey: string;
  readonly proctorNameAr: string;
  readonly teachingSubjects: readonly string[];
  readonly unavailableSlots?: ReadonlyArray<{
    readonly examDateIso: string;
    readonly periodIndex: number;
  }>;
  readonly isControlCommitteeMember?: boolean;
  readonly existingSessionsCount?: number;
}

export interface ExamProctorSlotNeedInput {
  readonly committeeId: number;
  readonly committeeNumber: number;
  readonly committeeNameAr: string;
  readonly examDateIso: string;
  readonly periodIndex: number;
  readonly subjectNameAr: string;
  readonly seatedStudentCodes: readonly string[];
  readonly proctorsRequired?: number;
}

export interface ExamKinshipBlockInput {
  readonly proctorKey: string;
  readonly studentCode: string;
  readonly relationCode?: string;
}

export interface ExistingProctorAssignmentRef {
  readonly committeeId: number;
  readonly examDateIso: string;
  readonly periodIndex: number;
  readonly proctorKey: string;
}

export type ProctorConflictCheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: ProctorConflictCode;
      readonly messageAr: string;
      readonly matchedSubjectAr?: string;
      readonly matchedStudentCodes?: readonly string[];
      readonly conflictingCommitteeId?: number;
    };

/**
 * Checks all 3 hard Saudi MoE 2026 proctoring prohibition rules:
 * 1. `PROCTOR_SUBJECT_CONFLICT`: teacher teaches the tested subject.
 * 2. `PROCTOR_KINSHIP_CONFLICT_2026`: proctor has an active kinship declaration
 *    with ANY student seated inside the target committee.
 * 3. `PROCTOR_DOUBLE_BOOKED`: proctor is already assigned in the same (date, period).
 */
export function checkProctorAssignmentConflicts(params: {
  readonly proctorKey: string;
  readonly proctorNameAr?: string;
  readonly proctorSubjects: readonly string[];
  readonly examDateIso: string;
  readonly periodIndex: number;
  readonly subjectNameAr: string;
  readonly seatedStudentCodes: readonly string[];
  readonly kinshipBlocks: readonly ExamKinshipBlockInput[];
  readonly existingAssignmentsInSession: readonly ExistingProctorAssignmentRef[];
}): ProctorConflictCheckResult {
  const normProctorKey = normalizeExamPersonKey(params.proctorKey);
  const normExamSubject = normalizeExamSubjectKey(params.subjectNameAr);

  // Rule 1: Subject Prohibition
  if (normExamSubject) {
    for (const taught of params.proctorSubjects) {
      const normTaught = normalizeExamSubjectKey(taught);
      if (
        normTaught &&
        (normTaught === normExamSubject ||
          normTaught.includes(normExamSubject) ||
          normExamSubject.includes(normTaught))
      ) {
        return {
          ok: false,
          code: PROCTOR_SUBJECT_CONFLICT_CODE,
          messageAr: `${PROCTOR_SUBJECT_CONFLICT_CODE}: يُحظر تكليف المعلم (${params.proctorNameAr ?? params.proctorKey}) بملاحظة اختبار مادته (${params.subjectNameAr}).`,
          matchedSubjectAr: taught,
        };
      }
    }
  }

  // Rule 2: 2026 Saudi MoE Kinship Prohibition
  if (params.seatedStudentCodes.length > 0 && params.kinshipBlocks.length > 0) {
    const seatedSet = new Set(
      params.seatedStudentCodes.map(c => normalizeExamPersonKey(c)),
    );
    const matchedCodes: string[] = [];
    for (const block of params.kinshipBlocks) {
      if (normalizeExamPersonKey(block.proctorKey) !== normProctorKey) continue;
      const normStudent = normalizeExamPersonKey(block.studentCode);
      if (seatedSet.has(normStudent)) {
        matchedCodes.push(block.studentCode);
      }
    }
    if (matchedCodes.length > 0) {
      return {
        ok: false,
        code: PROCTOR_KINSHIP_CONFLICT_2026_CODE,
        messageAr: `${PROCTOR_KINSHIP_CONFLICT_2026_CODE}: تعارض صلة قرابة (ضوابط الاختبارات 2026) — يُحظر تكليف (${params.proctorNameAr ?? params.proctorKey}) في لجنة تحتوي على أحد أقاربه.`,
        matchedStudentCodes: matchedCodes,
      };
    }
  }

  // Rule 3: Double-Booking in Same Date + Period
  for (const existing of params.existingAssignmentsInSession) {
    if (
      existing.examDateIso === params.examDateIso &&
      existing.periodIndex === params.periodIndex &&
      normalizeExamPersonKey(existing.proctorKey) === normProctorKey
    ) {
      return {
        ok: false,
        code: PROCTOR_DOUBLE_BOOKED_CODE,
        messageAr: `${PROCTOR_DOUBLE_BOOKED_CODE}: الملاحظ (${params.proctorNameAr ?? params.proctorKey}) مكلف بالفعل في لجنة أخرى خلال نفس التاريخ (${params.examDateIso}) والفترة (${params.periodIndex}).`,
        conflictingCommitteeId: existing.committeeId,
      };
    }
  }

  return { ok: true };
}

export interface AutoAssignProctorsInput {
  readonly candidates: readonly ExamProctorCandidateInput[];
  readonly slots: readonly ExamProctorSlotNeedInput[];
  readonly kinshipBlocks: readonly ExamKinshipBlockInput[];
  readonly existingAssignments?: readonly ExistingProctorAssignmentRef[];
}

export interface ProctorAssignmentDecision {
  readonly committeeId: number;
  readonly committeeNumber: number;
  readonly committeeNameAr: string;
  readonly examDateIso: string;
  readonly periodIndex: number;
  readonly subjectNameAr: string;
  readonly proctorKey: string;
  readonly proctorNameAr: string;
  readonly role: "proctor";
}

export interface AutoAssignProctorsResult {
  readonly assignments: ProctorAssignmentDecision[];
  readonly unfilledSlots: Array<{
    committeeId: number;
    examDateIso: string;
    periodIndex: number;
    subjectNameAr: string;
    missingCount: number;
    blockedReasons: {
      subjectConflicts: number;
      kinshipConflicts: number;
      doubleBooked: number;
      unavailable: number;
    };
  }>;
  readonly fairnessSummary: Array<{
    proctorKey: string;
    proctorNameAr: string;
    assignedCount: number;
  }>;
  readonly maxLoadSpread: number;
}

/**
 * Pure conflict-free fair proctor auto-assigner.
 * Guarantees 0 subject conflicts, 0 2026 kinship conflicts, 0 double-bookings,
 * and equalizes proctoring sessions across all eligible staff.
 */
export function autoAssignExamProctors(
  input: AutoAssignProctorsInput,
): AutoAssignProctorsResult {
  const activeAssignments: ExistingProctorAssignmentRef[] = [
    ...(input.existingAssignments ?? []),
  ];
  const assignments: ProctorAssignmentDecision[] = [];
  const unfilledSlots: AutoAssignProctorsResult["unfilledSlots"] = [];

  const loadByProctor = new Map<string, number>();
  const dayLoadByProctor = new Map<string, number>(); // "proctorKey::date"
  const committeeVisitsByProctor = new Map<string, number>(); // "proctorKey::committeeId"

  const eligiblePool = input.candidates.filter(c => !c.isControlCommitteeMember);
  for (const c of eligiblePool) {
    const nk = normalizeExamPersonKey(c.proctorKey);
    loadByProctor.set(nk, c.existingSessionsCount ?? 0);
  }
  for (const ex of activeAssignments) {
    const nk = normalizeExamPersonKey(ex.proctorKey);
    loadByProctor.set(nk, (loadByProctor.get(nk) ?? 0) + 1);
    const dk = `${nk}::${ex.examDateIso}`;
    dayLoadByProctor.set(dk, (dayLoadByProctor.get(dk) ?? 0) + 1);
    const ck = `${nk}::${ex.committeeId}`;
    committeeVisitsByProctor.set(ck, (committeeVisitsByProctor.get(ck) ?? 0) + 1);
  }

  const isUnavailable = (
    candidate: ExamProctorCandidateInput,
    examDateIso: string,
    periodIndex: number,
  ): boolean => {
    if (!candidate.unavailableSlots || candidate.unavailableSlots.length === 0) {
      return false;
    }
    return candidate.unavailableSlots.some(
      u => u.examDateIso === examDateIso && u.periodIndex === periodIndex,
    );
  };

  // Order slots chronologically, with most constrained (fewest initially eligible) first within same slot
  const orderedSlots = [...input.slots].sort((a, b) => {
    const dateCmp = a.examDateIso.localeCompare(b.examDateIso, "en");
    if (dateCmp !== 0) return dateCmp;
    if (a.periodIndex !== b.periodIndex) return a.periodIndex - b.periodIndex;
    return a.committeeNumber - b.committeeNumber;
  });

  for (const slot of orderedSlots) {
    const required = Math.max(1, Math.min(4, slot.proctorsRequired ?? 1));
    const alreadyInCommitteeSlot = activeAssignments.filter(
      a =>
        a.committeeId === slot.committeeId &&
        a.examDateIso === slot.examDateIso &&
        a.periodIndex === slot.periodIndex,
    ).length;

    let remainingNeeded = Math.max(0, required - alreadyInCommitteeSlot);
    if (remainingNeeded === 0) continue;

    while (remainingNeeded > 0) {
      const blockedReasons = {
        subjectConflicts: 0,
        kinshipConflicts: 0,
        doubleBooked: 0,
        unavailable: 0,
      };

      const validCandidates: ExamProctorCandidateInput[] = [];
      for (const candidate of eligiblePool) {
        if (isUnavailable(candidate, slot.examDateIso, slot.periodIndex)) {
          blockedReasons.unavailable += 1;
          continue;
        }
        const check = checkProctorAssignmentConflicts({
          proctorKey: candidate.proctorKey,
          proctorNameAr: candidate.proctorNameAr,
          proctorSubjects: candidate.teachingSubjects,
          examDateIso: slot.examDateIso,
          periodIndex: slot.periodIndex,
          subjectNameAr: slot.subjectNameAr,
          seatedStudentCodes: slot.seatedStudentCodes,
          kinshipBlocks: input.kinshipBlocks,
          existingAssignmentsInSession: activeAssignments,
        });
        if (check.ok) {
          validCandidates.push(candidate);
        } else if (check.code === PROCTOR_SUBJECT_CONFLICT_CODE) {
          blockedReasons.subjectConflicts += 1;
        } else if (check.code === PROCTOR_KINSHIP_CONFLICT_2026_CODE) {
          blockedReasons.kinshipConflicts += 1;
        } else if (check.code === PROCTOR_DOUBLE_BOOKED_CODE) {
          blockedReasons.doubleBooked += 1;
        }
      }

      if (validCandidates.length === 0) {
        unfilledSlots.push({
          committeeId: slot.committeeId,
          examDateIso: slot.examDateIso,
          periodIndex: slot.periodIndex,
          subjectNameAr: slot.subjectNameAr,
          missingCount: remainingNeeded,
          blockedReasons,
        });
        break;
      }

      // Fairness ranking: lowest total load -> lowest same-day load -> fewest repeat visits to same committee -> deterministic key
      validCandidates.sort((a, b) => {
        const na = normalizeExamPersonKey(a.proctorKey);
        const nb = normalizeExamPersonKey(b.proctorKey);
        const loadDiff =
          (loadByProctor.get(na) ?? 0) - (loadByProctor.get(nb) ?? 0);
        if (loadDiff !== 0) return loadDiff;

        const dayDiff =
          (dayLoadByProctor.get(`${na}::${slot.examDateIso}`) ?? 0) -
          (dayLoadByProctor.get(`${nb}::${slot.examDateIso}`) ?? 0);
        if (dayDiff !== 0) return dayDiff;

        const repeatDiff =
          (committeeVisitsByProctor.get(`${na}::${slot.committeeId}`) ?? 0) -
          (committeeVisitsByProctor.get(`${nb}::${slot.committeeId}`) ?? 0);
        if (repeatDiff !== 0) return repeatDiff;

        return na.localeCompare(nb, "en");
      });

      const chosen = validCandidates[0]!;
      const chosenKey = normalizeExamPersonKey(chosen.proctorKey);

      assignments.push({
        committeeId: slot.committeeId,
        committeeNumber: slot.committeeNumber,
        committeeNameAr: slot.committeeNameAr,
        examDateIso: slot.examDateIso,
        periodIndex: slot.periodIndex,
        subjectNameAr: slot.subjectNameAr,
        proctorKey: chosen.proctorKey,
        proctorNameAr: chosen.proctorNameAr,
        role: "proctor",
      });

      activeAssignments.push({
        committeeId: slot.committeeId,
        examDateIso: slot.examDateIso,
        periodIndex: slot.periodIndex,
        proctorKey: chosen.proctorKey,
      });

      loadByProctor.set(chosenKey, (loadByProctor.get(chosenKey) ?? 0) + 1);
      dayLoadByProctor.set(
        `${chosenKey}::${slot.examDateIso}`,
        (dayLoadByProctor.get(`${chosenKey}::${slot.examDateIso}`) ?? 0) + 1,
      );
      committeeVisitsByProctor.set(
        `${chosenKey}::${slot.committeeId}`,
        (committeeVisitsByProctor.get(`${chosenKey}::${slot.committeeId}`) ?? 0) + 1,
      );

      remainingNeeded -= 1;
    }
  }

  const fairnessSummary = eligiblePool.map(c => ({
    proctorKey: c.proctorKey,
    proctorNameAr: c.proctorNameAr,
    assignedCount: loadByProctor.get(normalizeExamPersonKey(c.proctorKey)) ?? 0,
  }));

  const loads = fairnessSummary.map(f => f.assignedCount);
  const maxLoadSpread =
    loads.length > 1 ? Math.max(...loads) - Math.min(...loads) : 0;

  return {
    assignments,
    unfilledSlots,
    fairnessSummary,
    maxLoadSpread,
  };
}

// ─── M-04 Smart Classroom Seating Engine (PDPL Zero-Medical-Term Guarded) ────

export interface SeatingStudentInput {
  readonly studentKey: string;
  readonly displayNameAr: string;
  readonly frontRowPriority?: boolean;
  readonly operationalNoteAr?: string | null;
}

export interface ClassroomDeskSeat {
  readonly seatCode: string;
  readonly row: number;
  readonly col: number;
  readonly clusterIndex?: number;
  readonly studentKey: string | null;
  readonly displayNameAr: string | null;
  readonly frontRowPriority?: boolean;
  readonly locked?: boolean;
}

export interface ClassroomSeatingMetrics {
  readonly totalSeats: number;
  readonly assignedCount: number;
  readonly unassignedCount: number;
  readonly frontPriorityTotal: number;
  readonly frontPriorityHonored: number;
  readonly separationPairsTotal: number;
  readonly separationViolationsCount: number;
  readonly layoutMode: ClassroomSeatingLayoutMode;
  readonly rowsCount: number;
  readonly colsCount: number;
}

export interface ArrangeClassroomSeatingInput {
  readonly layoutMode: ClassroomSeatingLayoutMode;
  readonly rowsCount: number;
  readonly colsCount: number;
  readonly students: readonly SeatingStudentInput[];
  readonly separationPairs?: ReadonlyArray<readonly [string, string]>;
  readonly lockedSeats?: ReadonlyArray<{
    readonly row: number;
    readonly col: number;
    readonly studentKey: string;
  }>;
}

export interface ArrangeClassroomSeatingResult {
  readonly seats: ClassroomDeskSeat[];
  readonly unassignedStudents: SeatingStudentInput[];
  readonly metrics: ClassroomSeatingMetrics;
}

/**
 * Checks seating plan text fields for any medical/clinical diagnosis terms
 * (PDPL Zero-Diagnosis Guard).
 */
export function findClassroomSeatingMedicalLeaks(
  fields: ReadonlyArray<{ label: string; value?: string | null }>,
): Array<{ label: string; matches: readonly string[] }> {
  const hits: Array<{ label: string; matches: readonly string[] }> = [];
  for (const field of fields) {
    if (!field.value) continue;
    if (containsMedicalDiagnosisLeak(field.value)) {
      hits.push({
        label: field.label,
        matches: findMedicalDiagnosisLeaks(field.value),
      });
    }
  }
  return hits;
}

interface InternalSeatSlot {
  seatCode: string;
  row: number;
  col: number;
  clusterIndex?: number;
  isFrontSlot: boolean;
  ringOrder?: number;
  student: SeatingStudentInput | null;
  locked: boolean;
}

function buildSeatGeometry(
  layoutMode: ClassroomSeatingLayoutMode,
  rowsCount: number,
  colsCount: number,
  studentCount: number,
): InternalSeatSlot[] {
  const rows = Math.max(1, Math.min(12, Math.floor(rowsCount)));
  const cols = Math.max(1, Math.min(12, Math.floor(colsCount)));
  const slots: InternalSeatSlot[] = [];

  if (layoutMode === "rows") {
    for (let r = 1; r <= rows; r += 1) {
      for (let c = 1; c <= cols; c += 1) {
        slots.push({
          seatCode: `R${r}-C${c}`,
          row: r,
          col: c,
          isFrontSlot: r === 1,
          student: null,
          locked: false,
        });
      }
    }
    return slots;
  }

  if (layoutMode === "clusters") {
    const clusterCols = Math.ceil(cols / 2);
    for (let r = 1; r <= rows; r += 1) {
      for (let c = 1; c <= cols; c += 1) {
        const clusterRow = Math.floor((r - 1) / 2);
        const clusterCol = Math.floor((c - 1) / 2);
        const clusterIndex = clusterRow * clusterCols + clusterCol + 1;
        slots.push({
          seatCode: `G${clusterIndex}-R${r}C${c}`,
          row: r,
          col: c,
          clusterIndex,
          isFrontSlot: r === 1,
          student: null,
          locked: false,
        });
      }
    }
    return slots;
  }

  // u_shape: perimeter U ring (left arm top->bottom, bottom wall left->right, right arm bottom->top)
  const perimeter: Array<{ row: number; col: number }> = [];
  for (let r = 1; r <= rows; r += 1) {
    perimeter.push({ row: r, col: 1 });
  }
  if (cols > 1) {
    for (let c = 2; c <= cols - 1; c += 1) {
      perimeter.push({ row: rows, col: c });
    }
    for (let r = rows; r >= 1; r -= 1) {
      perimeter.push({ row: r, col: cols });
    }
  }

  const seen = new Set<string>();
  perimeter.forEach((coord, idx) => {
    const k = `${coord.row}:${coord.col}`;
    if (seen.has(k)) return;
    seen.add(k);
    slots.push({
      seatCode: `U${idx + 1}-R${coord.row}C${coord.col}`,
      row: coord.row,
      col: coord.col,
      ringOrder: idx,
      isFrontSlot: coord.row === 1 || coord.row === 2,
      student: null,
      locked: false,
    });
  });

  // If the class has more students than outer U-ring seats, expand into inner rows so students aren't lost
  if (studentCount > slots.length) {
    for (let r = 1; r < rows; r += 1) {
      for (let c = 2; c < cols; c += 1) {
        const k = `${r}:${c}`;
        if (seen.has(k)) continue;
        seen.add(k);
        slots.push({
          seatCode: `UI-R${r}C${c}`,
          row: r,
          col: c,
          isFrontSlot: r === 1,
          student: null,
          locked: false,
        });
      }
    }
  }

  return slots;
}

function areSeatsAdjacent(
  layoutMode: ClassroomSeatingLayoutMode,
  a: InternalSeatSlot,
  b: InternalSeatSlot,
): boolean {
  if (a.row === b.row && a.col === b.col) return false;
  const manhattan = Math.abs(a.row - b.row) + Math.abs(a.col - b.col);
  if (manhattan === 1) return true;
  if (
    layoutMode === "clusters" &&
    a.clusterIndex !== undefined &&
    a.clusterIndex === b.clusterIndex
  ) {
    return true;
  }
  if (
    layoutMode === "u_shape" &&
    a.ringOrder !== undefined &&
    b.ringOrder !== undefined &&
    Math.abs(a.ringOrder - b.ringOrder) === 1
  ) {
    return true;
  }
  return false;
}

/**
 * Pure deterministic M-04 Smart Classroom Seating Engine.
 * Honors front-row operational priority and separation pairs across `rows`,
 * `clusters`, and `u_shape` layouts with zero clinical/medical terminology.
 */
export function arrangeClassroomSeating(
  input: ArrangeClassroomSeatingInput,
): ArrangeClassroomSeatingResult {
  const rowsCount = Math.max(1, Math.min(12, Math.floor(input.rowsCount)));
  const colsCount = Math.max(1, Math.min(12, Math.floor(input.colsCount)));

  // Deduplicate students cleanly
  const seenKeys = new Set<string>();
  const students: SeatingStudentInput[] = [];
  for (const s of input.students) {
    const key = s.studentKey.trim();
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    students.push({
      studentKey: key,
      displayNameAr: s.displayNameAr.trim(),
      frontRowPriority: Boolean(s.frontRowPriority),
      operationalNoteAr: s.operationalNoteAr ?? null,
    });
  }

  const slots = buildSeatGeometry(
    input.layoutMode,
    rowsCount,
    colsCount,
    students.length,
  );

  // Build adjacency graph over slot indices
  const neighbors: number[][] = slots.map(() => []);
  for (let i = 0; i < slots.length; i += 1) {
    for (let j = i + 1; j < slots.length; j += 1) {
      if (areSeatsAdjacent(input.layoutMode, slots[i]!, slots[j]!)) {
        neighbors[i]!.push(j);
        neighbors[j]!.push(i);
      }
    }
  }

  // Build normalized separation pair set + degree map
  const separationSet = new Set<string>();
  const separationDegree = new Map<string, number>();
  const validPairs: Array<[string, string]> = [];
  for (const pair of input.separationPairs ?? []) {
    const a = pair[0]?.trim();
    const b = pair[1]?.trim();
    if (!a || !b || a === b) continue;
    const forward = `${a}::${b}`;
    const reverse = `${b}::${a}`;
    if (separationSet.has(forward)) continue;
    separationSet.add(forward);
    separationSet.add(reverse);
    separationDegree.set(a, (separationDegree.get(a) ?? 0) + 1);
    separationDegree.set(b, (separationDegree.get(b) ?? 0) + 1);
    validPairs.push([a, b]);
  }

  const mustSeparate = (k1: string, k2: string): boolean =>
    separationSet.has(`${k1}::${k2}`);

  // Place locked seats first
  const placedKeys = new Set<string>();
  const studentByKey = new Map(students.map(s => [s.studentKey, s]));
  for (const locked of input.lockedSeats ?? []) {
    const student = studentByKey.get(locked.studentKey.trim());
    if (!student || placedKeys.has(student.studentKey)) continue;
    const slot = slots.find(
      s => s.row === locked.row && s.col === locked.col && !s.student,
    );
    if (!slot) continue;
    slot.student = student;
    slot.locked = true;
    placedKeys.add(student.studentKey);
  }

  const remainingStudents = students.filter(s => !placedKeys.has(s.studentKey));

  // Order students: frontRowPriority first, then highest separation degree, then deterministic key
  remainingStudents.sort((a, b) => {
    const frontDiff = Number(Boolean(b.frontRowPriority)) - Number(Boolean(a.frontRowPriority));
    if (frontDiff !== 0) return frontDiff;
    const degDiff =
      (separationDegree.get(b.studentKey) ?? 0) -
      (separationDegree.get(a.studentKey) ?? 0);
    if (degDiff !== 0) return degDiff;
    return a.studentKey.localeCompare(b.studentKey, "en");
  });

  const countConflictsForStudentAt = (
    studentKey: string,
    slotIdx: number,
  ): number => {
    let count = 0;
    for (const nbIdx of neighbors[slotIdx]!) {
      const nbStudent = slots[nbIdx]!.student;
      if (nbStudent && mustSeparate(studentKey, nbStudent.studentKey)) {
        count += 1;
      }
    }
    return count;
  };

  // Greedy constructive placement
  const unassignedStudents: SeatingStudentInput[] = [];
  for (const student of remainingStudents) {
    const emptyIndices: number[] = [];
    for (let i = 0; i < slots.length; i += 1) {
      if (!slots[i]!.student) emptyIndices.push(i);
    }
    if (emptyIndices.length === 0) {
      unassignedStudents.push(student);
      continue;
    }

    // Score each candidate empty seat (lower is better)
    emptyIndices.sort((idxA, idxB) => {
      const confA = countConflictsForStudentAt(student.studentKey, idxA);
      const confB = countConflictsForStudentAt(student.studentKey, idxB);
      if (confA !== confB) return confA - confB;

      const slotA = slots[idxA]!;
      const slotB = slots[idxB]!;

      if (student.frontRowPriority) {
        if (slotA.isFrontSlot !== slotB.isFrontSlot) {
          return slotA.isFrontSlot ? -1 : 1;
        }
        if (slotA.row !== slotB.row) return slotA.row - slotB.row;
      } else {
        // Non-priority students fill front-to-back naturally, preferring spread when constrained
        if (slotA.row !== slotB.row) return slotA.row - slotB.row;
      }
      return slotA.col - slotB.col;
    });

    const chosenIdx = emptyIndices[0]!;
    slots[chosenIdx]!.student = student;
  }

  // Deterministic swap-repair pass to eliminate any remaining separation violations
  const countTotalViolations = (): number => {
    let total = 0;
    for (let i = 0; i < slots.length; i += 1) {
      const si = slots[i]!.student;
      if (!si) continue;
      for (const j of neighbors[i]!) {
        if (j <= i) continue;
        const sj = slots[j]!.student;
        if (sj && mustSeparate(si.studentKey, sj.studentKey)) {
          total += 1;
        }
      }
    }
    return total;
  };

  const countFrontHonored = (): number => {
    let honored = 0;
    for (const s of slots) {
      if (s.student?.frontRowPriority && s.isFrontSlot) {
        honored += 1;
      }
    }
    return honored;
  };

  let currentViolations = countTotalViolations();
  for (let iter = 0; iter < 150 && currentViolations > 0; iter += 1) {
    let improved = false;
    const baseFrontHonored = countFrontHonored();

    for (let i = 0; i < slots.length && !improved; i += 1) {
      const slotI = slots[i]!;
      if (slotI.locked || !slotI.student) continue;
      if (countConflictsForStudentAt(slotI.student.studentKey, i) === 0) {
        continue;
      }

      for (let j = 0; j < slots.length; j += 1) {
        if (i === j) continue;
        const slotJ = slots[j]!;
        if (slotJ.locked) continue;

        // Swap students between slotI and slotJ
        const tmp: SeatingStudentInput | null = slotI.student;
        slotI.student = slotJ.student;
        slotJ.student = tmp;

        const nextViolations = countTotalViolations();
        const nextFrontHonored = countFrontHonored();

        if (
          nextViolations < currentViolations &&
          nextFrontHonored >= baseFrontHonored
        ) {
          currentViolations = nextViolations;
          improved = true;
          break;
        }

        // Revert swap
        slotJ.student = slotI.student;
        slotI.student = tmp;
      }
    }

    if (!improved) break;
  }

  const frontPriorityTotal = students.filter(s => s.frontRowPriority).length;
  const frontPriorityHonored = countFrontHonored();
  const separationViolationsCount = countTotalViolations();

  const finalSeats: ClassroomDeskSeat[] = slots.map(s => ({
    seatCode: s.seatCode,
    row: s.row,
    col: s.col,
    ...(s.clusterIndex !== undefined ? { clusterIndex: s.clusterIndex } : {}),
    studentKey: s.student?.studentKey ?? null,
    displayNameAr: s.student?.displayNameAr ?? null,
    ...(s.student ? { frontRowPriority: Boolean(s.student.frontRowPriority) } : {}),
    ...(s.locked ? { locked: true } : {}),
  }));

  return {
    seats: finalSeats,
    unassignedStudents,
    metrics: {
      totalSeats: finalSeats.length,
      assignedCount: students.length - unassignedStudents.length,
      unassignedCount: unassignedStudents.length,
      frontPriorityTotal,
      frontPriorityHonored,
      separationPairsTotal: validPairs.length,
      separationViolationsCount,
      layoutMode: input.layoutMode,
      rowsCount,
      colsCount,
    },
  };
}

// ─── M-06 Non-Destructive Academic Year Rollover Shared Types ────────────────

export interface YearRolloverPreservedArchiveCounts {
  readonly portfoliosCount: number;
  readonly workItemsCount: number;
  readonly evidenceAssetsCount: number;
  readonly standardsFrameworksCount: number;
  readonly auditLogsCount: number;
  readonly totalProtectedRecords: number;
}

export interface YearRolloverCarriedOverSnapshot {
  readonly activeTimetablesCount: number;
  readonly waitDutiesCount: number;
  readonly healthProgramsCount: number;
  readonly examSessionsCount: number;
  readonly classroomSeatingPlansCount: number;
  readonly activeMembersCount: number;
  readonly draftsResetCount: number;
  readonly readinessSummaryAr: string;
}

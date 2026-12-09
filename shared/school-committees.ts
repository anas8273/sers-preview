export interface SchoolCommitteeTemplate {
  id: string;
  code: string;
  name: string;
  regulatoryRef: string;
  chairRole: string;
  defaultMembers: string[];
  mandate: string;
  recommendedMeetingsPerTerm: number;
}

export interface SchoolCommitteeRecord extends SchoolCommitteeTemplate {
  chairName: string;
  members: string[];
  meetingsCount: number;
  lastMeetingDate: string;
  active: boolean;
}

export interface CircularStaffReceipt {
  id: string;
  staffName: string;
  role: string;
  acknowledged: boolean;
  acknowledgedAt?: string;
}

export interface InternalCircular {
  id: string;
  number: string;
  date: string;
  title: string;
  targetAudience: string;
  body: string;
  receipts: CircularStaffReceipt[];
}

export interface StaffPermissionRecord {
  id: string;
  staffName: string;
  specialty: string;
  date: string;
  exitTime: string;
  returnTime: string;
  reason: string;
  substituteTeacher: string;
  waitingPeriod: string;
  status: "معتمد" | "قيد المراجعة";
}

/**
 * اللجان والمجالس المدرسية الـ 12 المعتمدة وفق الدليل التنظيمي لمدارس التعليم العام (وزارة التعليم).
 */
export const SAUDI_MOE_COMMITTEES: readonly SchoolCommitteeTemplate[] = [
  {
    id: "school-council",
    code: "MOE-COM-01",
    name: "مجلس المدرسة",
    regulatoryRef: "الدليل التنظيمي لمدارس التعليم العام — المجلس الأول",
    chairRole: "مدير المدرسة",
    defaultMembers: ["وكيل الشؤون التعليمية", "وكيل الشؤون المدرسية", "الموجه الطلابي", "رائد النشاط", "ممثل المعلمين", "ممثل أولياء الأمور"],
    mandate: "إقرار الخطة التشغيلية للمدرسة، ومتابعة مؤشرات الأداء والتقويم الذاتي، واتخاذ القرارات التنظيمية والتطويرية الداعمة لجودة البيئة التعليمية.",
    recommendedMeetingsPerTerm: 3,
  },
  {
    id: "excellence-committee",
    code: "MOE-COM-02",
    name: "لجنة التميز المدرسي",
    regulatoryRef: "الدليل التنظيمي — معايير التقويم والاعتماد المدرسي (ETEC)",
    chairRole: "مدير المدرسة",
    defaultMembers: ["منسق الجودة والتميز", "وكيل الشؤون التعليمية", "معلم أول رياضيات", "معلم أول لغة عربية", "الموجه الطلابي"],
    mandate: "قيادة عمليات التقويم الذاتي، وبناء وتنفيذ خطة التحسين المدرسي، وتوثيق الشواهد وفق مجالات هيئة تقويم التعليم والتدريب.",
    recommendedMeetingsPerTerm: 4,
  },
  {
    id: "student-guidance",
    code: "MOE-COM-03",
    name: "لجنة التوجيه الطلابي",
    regulatoryRef: "الدليل التنظيمي — لجنة التوجيه الطلابي وقواعد السلوك والمواظبة",
    chairRole: "مدير المدرسة",
    defaultMembers: ["الموجه الطلابي (أمين اللجنة)", "وكيل شؤون الطلاب", "معلم التربية الإسلامية", "معلم صفوف أولية/متوسط"],
    mandate: "متابعة الحالات التربوية والنفسية والاجتماعية للطلاب، وتطبيق قواعد السلوك والمواظبة، وتفعيل برامج التوجيه والإرشاد الوقائي والعلاجي.",
    recommendedMeetingsPerTerm: 4,
  },
  {
    id: "academic-achievement",
    code: "MOE-COM-04",
    name: "لجنة التحصيل الدراسي",
    regulatoryRef: "الدليل التنظيمي — لجنة التحصيل الدراسي والاختبارات الوطنية (نافس)",
    chairRole: "مدير المدرسة",
    defaultMembers: ["وكيل الشؤون التعليمية", "منسق نافس", "معلم رياضيات", "معلم علوم", "معلم لغتي"],
    mandate: "تحليل نتائج الاختبارات الدورية والتشخيصية واختبارات نافس، وبناء الخطط العلاجية والإثرائية لرفع نواتج التعلم ومعالجة الفاقد التعليمي.",
    recommendedMeetingsPerTerm: 4,
  },
  {
    id: "exams-committee",
    code: "MOE-COM-05",
    name: "لجنة الاختبارات",
    regulatoryRef: "دليل نظم وإجراءات الاختبارات — وزارة التعليم",
    chairRole: "مدير المدرسة",
    defaultMembers: ["وكيل الشؤون التعليمية (نائباً)", "مسؤول الكنترول", "مسؤول الرصد في نظام نور", "عضو لجان الملاحظة والتصحيح"],
    mandate: "تنظيم جداول الاختبارات واللجان، ومراجعة جودة الأسئلة وجداول المواصفات، والإشراف على أعمال الكنترول والتصحيح والمراجعة والرصد.",
    recommendedMeetingsPerTerm: 3,
  },
  {
    id: "safety-security",
    code: "MOE-COM-06",
    name: "لجنة الأمن والسلامة",
    regulatoryRef: "الدليل التنظيمي — اشتراطات الأمن والسلامة المدرسية",
    chairRole: "مدير المدرسة",
    defaultMembers: ["منسق الأمن والسلامة", "وكيل الشؤون المدرسية", "الموجه الصحي", "محضر المختبر"],
    mandate: "فحص وسائل السلامة ومخارج الطوارئ دورياً، وتنفيذ خطط الإخلاء الفرضي، ومعالجة المخاطر المحتملة داخل المبنى المدرسي وحافلات النقل.",
    recommendedMeetingsPerTerm: 3,
  },
  {
    id: "professional-development",
    code: "MOE-COM-07",
    name: "لجنة التطوير المهني",
    regulatoryRef: "الدليل التنظيمي — مجتمعات التعلم المهنية (PLC)",
    chairRole: "مدير المدرسة",
    defaultMembers: ["وكيل الشؤون التعليمية", "منسق التطوير المهني", "معلم خبير", "أمين مصادر التعلم"],
    mandate: "حصر الاحتياجات التدريبية لمنسوبي المدرسة، وتفعيل مجتمعات التعلم المهنية والزيارات التبادلية والدروس التطبيقية لرفع كفاءة الأداء.",
    recommendedMeetingsPerTerm: 3,
  },
  {
    id: "student-activities",
    code: "MOE-COM-08",
    name: "لجنة النشاط الطلابي",
    regulatoryRef: "الدليل التنظيمي — خطة النشاط الطلابي والمناسبات الوطنية",
    chairRole: "مدير المدرسة",
    defaultMembers: ["رائد النشاط (أمين اللجنة)", "معلم التربية البدنية", "معلم التربية الفنية", "مسؤول الإذاعة المدرسية"],
    mandate: "التخطيط لبرامج النشاط الثقافي والرياضي والاجتماعي والتطوعي، وتفعيل المناسبات الوطنية والأيام العالمية وتوثيق مشاركات الطلاب.",
    recommendedMeetingsPerTerm: 3,
  },
  {
    id: "gifted-students",
    code: "MOE-COM-09",
    name: "لجنة الموهوبين",
    regulatoryRef: "الدليل التنظيمي — رعاية الموهوبين والمسابقات العلمية",
    chairRole: "مدير المدرسة",
    defaultMembers: ["منسق الموهوبين", "معلم العلوم", "معلم الرياضيات", "معلم الحاسب الآلي"],
    mandate: "اكتشاف الطلاب الموهوبين وترشيحهم لمقياس موهبة، وتقديم البرامج الإثرائية، وتأهيلهم للمسابقات الوطنية والدولية (إبداع، كانجارو، بيبراس).",
    recommendedMeetingsPerTerm: 3,
  },
  {
    id: "islamic-values",
    code: "MOE-COM-10",
    name: "لجنة التوعية الإسلامية والقيم",
    regulatoryRef: "الدليل التنظيمي — تعزيز القيم الإسلامية والوطنية",
    chairRole: "مدير المدرسة",
    defaultMembers: ["منسق التوعية الفكرية والقيم", "معلم الدراسات الإسلامية", "رائد النشاط", "الموجه الطلابي"],
    mandate: "تعزيز القيم الإسلامية الوسطية والانتماء الوطني، وتنظيم المسابقات القرآنية والنبوية وبرامج التوعية الفكرية والانضباط السلوكي.",
    recommendedMeetingsPerTerm: 3,
  },
  {
    id: "school-fund",
    code: "MOE-COM-11",
    name: "لجنة الصندوق المدرسي",
    regulatoryRef: "لائحة الميزانية التشغيلية والصندوق المدرسي — وزارة التعليم",
    chairRole: "مدير المدرسة",
    defaultMembers: ["أمين الصندوق المدرسي", "وكيل الشؤون المدرسية", "ممثل المعلمين"],
    mandate: "إدارة بنود الميزانية التشغيلية والصندوق المدرسي وفق الضوابط المالية، واعتماد أوجه الصرف والاحتياجات التعليمية والمستندات المحاسبية.",
    recommendedMeetingsPerTerm: 3,
  },
  {
    id: "facilities-maintenance",
    code: "MOE-COM-12",
    name: "لجنة المرافق والصيانة",
    regulatoryRef: "الدليل التنظيمي — إدارة المبنى المدرسي والبيئة المادية",
    chairRole: "مدير المدرسة",
    defaultMembers: ["وكيل الشؤون المدرسية", "المساعد الإداري", "منسق الأمن والسلامة", "مسؤول العهدة"],
    mandate: "متابعة نظافة وصيانة المبنى المدرسي والتجهيزات الصفية والمكيفات والمختبرات، ورفع بلاغات الصيانة الطارئة والدورية وتوثيق إنجازها.",
    recommendedMeetingsPerTerm: 3,
  },
] as const;

export function createInitialCommitteesState(): SchoolCommitteeRecord[] {
  return SAUDI_MOE_COMMITTEES.map(item => ({
    ...item,
    chairName: "",
    members: [...item.defaultMembers],
    meetingsCount: 1,
    lastMeetingDate: "1447/08/10 هـ",
    active: true,
  }));
}

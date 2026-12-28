/**
 * The stored framework ID and indicator keys identify existing SERS cycles.
 * Its 2026 reference and weighting have not been verified with the issuer.
 */
export const SELF_EVALUATION_FRAMEWORK_ID = "etec-school-accreditation-2026-v2" as const;

export type SelfEvaluationSchoolCategory = "government" | "private_international";

export type SelfEvaluationMeasurementTool =
  | "تحليل الوثائق"
  | "الملاحظة"
  | "الاستبانات"
  | "المقابلات"
  | "الاختبارات الوطنية";

export const SELF_EVALUATION_FRAMEWORK_META = {
  id: SELF_EVALUATION_FRAMEWORK_ID,
  version: "2026.2",
  status: "reference_unverified" as const,
  titleAr: "نموذج سيرس للتقويم الذاتي المدرسي",
  authorityAr: "سيرس",
  referenceUrl: "https://se.etec.gov.sa/",
  sourceNoteAr:
    "تستخدم المدرسة هذه النسخة لتوثيق تقديراتها ومتابعة التحسين. مطابقة مؤشرات نسخة 2026 وأوزانها مع وثيقة الهيئة قيد التحقق. يمكن مراجعة إجراءات التقويم والاعتماد لدى منصة «تميز».",
} as const;

export type SelfEvaluationDomainKey =
  | "administration"
  | "teaching_learning"
  | "learning_outcomes"
  | "school_environment";

export type SelfEvaluationLevel = 1 | 2 | 3 | 4;

export type ImprovementActionStatus =
  | "planned"
  | "in_progress"
  | "executed_pending_measure"
  | "closed"
  | "extended";

export type ImprovementActionClosureApproval = {
  approvedByUserId: number;
  approvedByName: string;
  approvedAt: string;
  note?: string | null;
};

export type SelfEvaluationLevelInfo = {
  level: SelfEvaluationLevel;
  label: string;
  minPercent: number;
  description: string;
};

export type SelfEvaluationDomainDef = {
  key: SelfEvaluationDomainKey;
  code: "1" | "2" | "3" | "4";
  title: string;
  weightPercent: number;
  description: string;
};

export type SelfEvaluationStandardDef = {
  code: string;
  domainKey: SelfEvaluationDomainKey;
  title: string;
  description: string;
};

export type SelfEvaluationIndicatorDef = {
  key: string;
  code: string;
  domainKey: SelfEvaluationDomainKey;
  standardCode: string;
  standardTitle: string;
  title: string;
  description: string;
  measurementTools: readonly SelfEvaluationMeasurementTool[];
  suggestedEvidenceHint: string;
  applicableTo: "all" | "private_only";
};

export const SELF_EVALUATION_LEVELS: readonly SelfEvaluationLevelInfo[] = [
  {
    level: 1,
    label: "التهيئة",
    minPercent: 0,
    description: "ممارسة أولية تحتاج إلى خطة تدخل وتحسين.",
  },
  {
    level: 2,
    label: "الانطلاق",
    minPercent: 50,
    description: "ممارسة مطبقة جزئيًا تحتاج إلى انتظام ومتابعة.",
  },
  {
    level: 3,
    label: "التقدم",
    minPercent: 75,
    description: "ممارسة منتظمة تدعمها شواهد تنفيذ وأثر.",
  },
  {
    level: 4,
    label: "التميز",
    minPercent: 90,
    description: "ممارسة مستدامة لها أثر موثق قابل للقياس.",
  },
] as const;

export const SELF_EVALUATION_DOMAINS: readonly SelfEvaluationDomainDef[] = [
  {
    key: "administration",
    code: "1",
    title: "الإدارة المدرسية",
    weightPercent: 25,
    description: "التخطيط التشغيلي، قيادة العملية التعليمية، المجتمع المدرسي والشراكة، والتطوير المؤسسي.",
  },
  {
    key: "teaching_learning",
    code: "2",
    title: "التعليم والتعلم",
    weightPercent: 35,
    description: "بناء خبرات التعلم وتنويع استراتيجيات التدريس وتفعيل التقنية، وتقويم التعلم وتوظيف نتائجه.",
  },
  {
    key: "learning_outcomes",
    code: "3",
    title: "نواتج التعلم",
    weightPercent: 25,
    description: "التحصيل التعليمي والتقدم في الاختبارات الوطنية (نافس)، والتطور الشخصي والصحي والاجتماعي.",
  },
  {
    key: "school_environment",
    code: "4",
    title: "البيئة المدرسية",
    weightPercent: 15,
    description: "ملاءمة المبنى المدرسي والفصول والمعامل والخدمات المساندة، ومتطلبات الأمن والسلامة والصيانة والنظافة.",
  },
] as const;

export const SELF_EVALUATION_STANDARDS: readonly SelfEvaluationStandardDef[] = [
  { code: "1-1", domainKey: "administration", title: "التخطيط", description: "بناء الخطة التشغيلية للمدرسة وفق أهداف تطويرية محددة ومتابعة تنفيذها." },
  { code: "1-2", domainKey: "administration", title: "قيادة العملية التعليمية", description: "تعزيز القيم والهوية الوطنية وأخلاقيات المهنة والانضباط والسلوك الإيجابي والمواهب." },
  { code: "1-3", domainKey: "administration", title: "المجتمع المدرسي", description: "بناء العلاقات الإيجابية ومشاركة الأسرة والشراكة المجتمعية الفاعلة." },
  { code: "1-4", domainKey: "administration", title: "التطوير المؤسسي", description: "كفاءة الكوادر والرخص المهنية والتطوير المهني والتقويم الذاتي وخطط التحسين." },
  { code: "2-1", domainKey: "teaching_learning", title: "بناء خبرات التعلم", description: "تكافؤ فرص التعلم وتنفيذ المناهج وتنوع الاستراتيجيات والمهارات الأساسية والعليا والرقمية." },
  { code: "2-2", domainKey: "teaching_learning", title: "تقويم التعلم", description: "تنوع أدوات التقويم وتحليل النتائج وتوظيفها وتقديم التغذية الراجعة المستمرة." },
  { code: "3-1", domainKey: "learning_outcomes", title: "التحصيل التعليمي", description: "مستوى التحصيل والتقدم في مجالات القراءة والرياضيات والعلوم وفق الاختبارات الوطنية (نافس)." },
  { code: "3-2", domainKey: "learning_outcomes", title: "التطور الشخصي والصحي والاجتماعي", description: "الاعتزاز بالقيم والهوية والاتجاهات الإيجابية والممارسات الصحية والتطوع والانضباط والتعلم الذاتي." },
  { code: "4-1", domainKey: "school_environment", title: "المبنى المدرسي", description: "ملاءمة تنظيم المبنى والفصول والمعامل ومصادر التعلم والمرافق المساندة والوصول الشامل." },
  { code: "4-2", domainKey: "school_environment", title: "الأمن والسلامة", description: "توافر متطلبات الأمن والسلامة وانتظام الصيانة والنظافة في جميع مرافق المدرسة." },
] as const;

export const SELF_EVALUATION_INDICATORS: readonly SelfEvaluationIndicatorDef[] = [
  // المجال الأول: الإدارة المدرسية (25%) — معيار 1-1 التخطيط
  {
    key: "1-1-1-1",
    code: "1-1-1-1",
    domainKey: "administration",
    standardCode: "1-1",
    standardTitle: "التخطيط",
    title: "تضع المدرسة خطة تشغيلية مكتملة العناصر وفق أهداف تطويرية محددة.",
    description: "بناء خطة تشغيلية شاملة تستند إلى تشخيص واقع المدرسة وتتضمن أهدافًا قابلة للقياس ومبادرات مزمنة ومسؤوليات ومؤشرات أداء.",
    measurementTools: ["تحليل الوثائق", "المقابلات"],
    suggestedEvidenceHint: "وثيقة الخطة التشغيلية المعتمدة، محضر لجنة التخطيط والتميز، مصفوفة الأهداف ومؤشرات القياس.",
    applicableTo: "all",
  },
  {
    key: "1-1-1-2",
    code: "1-1-1-2",
    domainKey: "administration",
    standardCode: "1-1",
    standardTitle: "التخطيط",
    title: "تتابع المدرسة تنفيذ خطتها التشغيلية وتطورها بما يضمن تحقيق أهدافها.",
    description: "رصد دوري لنسب إنجاز برامج الخطة التشغيلية ومعالجة الانحرافات وتحديث الإجراءات في ضوء التغذية الراجعة.",
    measurementTools: ["تحليل الوثائق", "المقابلات"],
    suggestedEvidenceHint: "تقارير المتابعة الدورية للخطة التشغيلية، محاضر مراجعة الإنجاز، قرارات التحديث والمعالجة.",
    applicableTo: "all",
  },

  // معيار 1-2 قيادة العملية التعليمية
  {
    key: "1-2-1-1",
    code: "1-2-1-1",
    domainKey: "administration",
    standardCode: "1-2",
    standardTitle: "قيادة العملية التعليمية",
    title: "تعزز المدرسة القيم الإسلامية والهوية الوطنية.",
    description: "تنفيذ برامج وأنشطة منهجية ومناسبات وطنية وتربوية تغرس القيم الإسلامية الوسطية والانتماء للوطن والاعتزاز بهويته.",
    measurementTools: ["تحليل الوثائق", "الملاحظة", "الاستبانات"],
    suggestedEvidenceHint: "تقارير البرامج القيمية والمناسبات الوطنية، مبادرات تعزيز الهوية الوطنية وتوثيق أثرها.",
    applicableTo: "all",
  },
  {
    key: "1-2-1-2",
    code: "1-2-1-2",
    domainKey: "administration",
    standardCode: "1-2",
    standardTitle: "قيادة العملية التعليمية",
    title: "تلتزم المدرسة بقيم مهنة التعليم وأخلاقياتها.",
    description: "نشر ميثاق أخلاقيات مهنة التعليم ومتابعة تمثّله في الممارسات المهنية والتعامل التربوي العادل داخل المدرسة.",
    measurementTools: ["الاستبانات", "المقابلات", "الملاحظة"],
    suggestedEvidenceHint: "شواهد تفعيل ميثاق أخلاقيات مهنة التعليم، لقاءات التوعية المهنية، سجلات المتابعة الإدارية.",
    applicableTo: "all",
  },
  {
    key: "1-2-1-3",
    code: "1-2-1-3",
    domainKey: "administration",
    standardCode: "1-2",
    standardTitle: "قيادة العملية التعليمية",
    title: "تطبق المدرسة إجراءات محددة لدعم الانضباط المدرسي، وتتابع الالتزام بها.",
    description: "تفعيل قواعد السلوك والمواظبة، ورصد الحضور والغياب والتأخر يوميًا، وتنفيذ التدخلات الوقائية والعلاجية للحد من الغياب.",
    measurementTools: ["تحليل الوثائق", "الملاحظة", "الاستبانات"],
    suggestedEvidenceHint: "إحصاءات المواظبة والانضباط، تقارير معالجة الغياب، شواهد التواصل الفوري مع أولياء الأمور.",
    applicableTo: "all",
  },
  {
    key: "1-2-1-4",
    code: "1-2-1-4",
    domainKey: "administration",
    standardCode: "1-2",
    standardTitle: "قيادة العملية التعليمية",
    title: "تنفذ المدرسة برامج وأنشطة تربوية داعمة للسلوك الإيجابي لدى المتعلمين، ومنهم ذوو الإعاقة والموهوبون، وتتابعها.",
    description: "تصميم وتنفيذ مبادرات التوجيه الطلابي لتعزيز السلوك الإيجابي والوقاية من المشكلات السلوكية لجميع فئات المتعلمين.",
    measurementTools: ["تحليل الوثائق", "الاستبانات", "المقابلات"],
    suggestedEvidenceHint: "تقارير برامج تعزيز السلوك الإيجابي، سجلات لجنة التوجيه الطلابي، قياس تراجع المخالفات السلوكية.",
    applicableTo: "all",
  },
  {
    key: "1-2-1-5",
    code: "1-2-1-5",
    domainKey: "administration",
    standardCode: "1-2",
    standardTitle: "قيادة العملية التعليمية",
    title: "تنفذ المدرسة برامج وأنشطة إثرائية لتطوير مواهب المتعلمين وتهيئتهم للمستقبل، وتتابعها.",
    description: "الكشف عن الميول والمواهب الطلابية وتقديم أندية وبرامج ومسابقات علمية وثقافية ومهارية تهيئهم لمتطلبات المستقبل.",
    measurementTools: ["تحليل الوثائق", "الاستبانات", "المقابلات"],
    suggestedEvidenceHint: "سجل حصر الموهوبين، تقارير البرامج الإثرائية والمسابقات (موهبة/أولمبياد)، منجزات الطلبة.",
    applicableTo: "all",
  },

  // معيار 1-3 المجتمع المدرسي
  {
    key: "1-3-1-1",
    code: "1-3-1-1",
    domainKey: "administration",
    standardCode: "1-3",
    standardTitle: "المجتمع المدرسي",
    title: "تعزز المدرسة بناء العلاقات الإيجابية والتعاون في المجتمع المدرسي.",
    description: "ترسيخ بيئة عمل قائمة على الاحترام المتبادل والعمل بروح الفريق والتواصل الفاعل بين الإدارة والمعلمين والمتعلمين.",
    measurementTools: ["الاستبانات", "الملاحظة", "المقابلات"],
    suggestedEvidenceHint: "مبادرات تحسين المناخ التنظيمي، نتائج استطلاعات الرضا الداخلي، فرق العمل التشاركية.",
    applicableTo: "all",
  },
  {
    key: "1-3-1-2",
    code: "1-3-1-2",
    domainKey: "administration",
    standardCode: "1-3",
    standardTitle: "المجتمع المدرسي",
    title: "تعزز المدرسة مشاركة الأسرة في تعلم أبنائهم والتحضير لمستقبلهم.",
    description: "إشراك أولياء الأمور بانتظام في متابعة تقدم أبنائهم الأكاديمي والسلوكي والإرشاد التعليمي والمهني.",
    measurementTools: ["تحليل الوثائق", "الاستبانات", "المقابلات"],
    suggestedEvidenceHint: "تقارير الجمعية العمومية ومجالس أولياء الأمور، قنوات التواصل التربوي، لقاءات الإرشاد المهني.",
    applicableTo: "all",
  },
  {
    key: "1-3-1-3",
    code: "1-3-1-3",
    domainKey: "administration",
    standardCode: "1-3",
    standardTitle: "المجتمع المدرسي",
    title: "تعزز المدرسة الشراكة المجتمعية لدعم التعلم والتأثير الإيجابي في المجتمع.",
    description: "عقد شراكات فاعلة مع مؤسسات المجتمع والقطاعين الحكومي وغير الربحي لدعم البرامج التعليمية والمبادرات المجتمعية.",
    measurementTools: ["تحليل الوثائق", "المقابلات"],
    suggestedEvidenceHint: "اتفاقيات ومبادرات الشراكة المجتمعية (ارتقاء)، تقارير البرامج المشتركة وأثرها على المتعلمين.",
    applicableTo: "all",
  },

  // معيار 1-4 التطوير المؤسسي
  {
    key: "1-4-1-1",
    code: "1-4-1-1",
    domainKey: "administration",
    standardCode: "1-4",
    standardTitle: "التطوير المؤسسي",
    title: "توفر المدرسة كادرًا تعليميًا مكتملًا ومؤهلًا بما يتسق مع المهام الموكلة له.",
    description: "استكمال نصاب التخصصات التعليمية وتكليف المعلمين وفق مؤهلاتهم وتخصصاتهم المعتمدة (خاص بالمدارس الأهلية والعالمية).",
    measurementTools: ["تحليل الوثائق"],
    suggestedEvidenceHint: "بيان ملاك الكادر التعليمي ومؤهلاتهم وتخصصاتهم وجداول الأنصبة المعتمدة.",
    applicableTo: "private_only",
  },
  {
    key: "1-4-1-2",
    code: "1-4-1-2",
    domainKey: "administration",
    standardCode: "1-4",
    standardTitle: "التطوير المؤسسي",
    title: "توفر المدرسة كادرًا إداريًا مكتملًا ومؤهلًا بما يتسق مع المهام الموكلة له.",
    description: "توافر التشكيلات الإدارية والمساندة المؤهلة وتوزيع المهام بوضوح (خاص بالمدارس الأهلية والعالمية).",
    measurementTools: ["تحليل الوثائق"],
    suggestedEvidenceHint: "هيكل التشكيلات الإدارية، بطاقات الوصف الوظيفي، قرارات التكليف الإداري.",
    applicableTo: "private_only",
  },
  {
    key: "1-4-1-3",
    code: "1-4-1-3",
    domainKey: "administration",
    standardCode: "1-4",
    standardTitle: "التطوير المؤسسي",
    title: "تظهر المدرسة الملاءة والاستدامة المالية.",
    description: "كفاية واستدامة الموارد والموازنات التشغيلية للوفاء بالتزامات المدرسة التعليمية والبيئية (خاص بالمدارس الأهلية والعالمية).",
    measurementTools: ["تحليل الوثائق"],
    suggestedEvidenceHint: "الموازنة التشغيلية المعتمدة وتقارير الاستدامة المالية والوفاء بالالتزامات.",
    applicableTo: "private_only",
  },
  {
    key: "1-4-1-4",
    code: "1-4-1-4",
    domainKey: "administration",
    standardCode: "1-4",
    standardTitle: "التطوير المؤسسي",
    title: "تشجع المدرسة منسوبيها للحصول على الرخصة المهنية وتتابعها.",
    description: "تحفيز المعلمين والقيادات المدرسية على استيفاء متطلبات الرخصة المهنية والترقية في مستوياتها ومتابعة سريانها.",
    measurementTools: ["تحليل الوثائق", "المقابلات"],
    suggestedEvidenceHint: "قاعدة بيانات الرخص المهنية للمنسوبين، مبادرات التهيئة والدعم المهني لاجتياز الاختبارات.",
    applicableTo: "all",
  },
  {
    key: "1-4-1-5",
    code: "1-4-1-5",
    domainKey: "administration",
    standardCode: "1-4",
    standardTitle: "التطوير المؤسسي",
    title: "تدعم المدرسة التطوير المهني لمنسوبيها وفقًا لنتائج تقويم الأداء الوظيفي واحتياجاتهم.",
    description: "تحليل احتياجات المنسوبين من نتائج الزيارات الصفية وتقويم الأداء وتنفيذ مجتمعات تعلم مهنية وبرامج تدريبية موجهة.",
    measurementTools: ["تحليل الوثائق", "الاستبانات", "المقابلات"],
    suggestedEvidenceHint: "خطة التطوير المهني المبنية على الاحتياج، سجلات الزيارات الصفية التبادلية وورش العمل.",
    applicableTo: "all",
  },
  {
    key: "1-4-1-6",
    code: "1-4-1-6",
    domainKey: "administration",
    standardCode: "1-4",
    standardTitle: "التطوير المؤسسي",
    title: "تطبق المدرسة التقويم الذاتي المبني على المعايير المعتمدة من الهيئة.",
    description: "تشكيل فريق التقويم الذاتي وتنفيذ عمليات الرصد والتحليل بمشاركة منسوبي المدرسة وفق معايير وأدوات الهيئة.",
    measurementTools: ["تحليل الوثائق", "المقابلات"],
    suggestedEvidenceHint: "قرار تشكيل فريق التقويم الذاتي، محاضر الاجتماعات، وثيقة نتائج التقويم الذاتي المدعمة بالشواهد.",
    applicableTo: "all",
  },
  {
    key: "1-4-1-7",
    code: "1-4-1-7",
    domainKey: "administration",
    standardCode: "1-4",
    standardTitle: "التطوير المؤسسي",
    title: "تنفذ المدرسة خطة التحسين بناءً على نتائج التقويم المدرسي وتتابعها.",
    description: "تحويل فجوات التقويم الذاتي والخارجي إلى خطة تحسين إجرائية محددة المسؤوليات والأزمان ومؤشرات الأثر ومتابعتها.",
    measurementTools: ["تحليل الوثائق", "المقابلات"],
    suggestedEvidenceHint: "وثيقة خطة التحسين المدرسي، تقارير تنفيذ المبادرات العلاجية، قياس التحسن القبلي والبعدي.",
    applicableTo: "all",
  },

  // المجال الثاني: التعليم والتعلم (35%) — معيار 2-1 بناء خبرات التعلم
  {
    key: "2-1-1-1",
    code: "2-1-1-1",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "توفر المدرسة فرصًا متكافئة للتعلم تلبي احتياجات المتعلمين بمن فيهم ذوو الإعاقة والموهوبون.",
    description: "تهيئة المواقف التعليمية والخطط التربوية الفردية والتمايز لضمان مشاركة جميع المتعلمين بفاعلية وعدالة.",
    measurementTools: ["الملاحظة", "تحليل الوثائق", "الاستبانات"],
    suggestedEvidenceHint: "نماذج التخطيط المتمايز، الخطط الفردية لذوي الإعاقة والموهوبين، تقارير الملاحظة الصفية.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-2",
    code: "2-1-1-2",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "تدعم المدرسة تنفيذ المناهج؛ لتحقيق نواتج التعلم المستهدفة وفق الخطة الدراسية.",
    description: "التزام المعلمين بتوزيع المنهج وإعداد الدروس المكتملة العناصر والتركيز على نواتج التعلم المقررة لكل مرحلة.",
    measurementTools: ["الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "خطط الدروس المعتمدة، تقارير متابعة إنجاز المناهج ونواتج التعلم، سجلات الإشراف المدرسي.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-3",
    code: "2-1-1-3",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "تنوع المدرسة في إستراتيجيات التدريس لتلبية احتياجات المتعلمين، ودعم تعلمهم.",
    description: "توظيف استراتيجيات التعلم النشط والتعاوني والاستقصاء بما يراعي أنماط التعلم والفروق الفردية بين الطلبة.",
    measurementTools: ["الملاحظة", "الاستبانات"],
    suggestedEvidenceHint: "بطاقات الملاحظة الصفية، تقارير الدروس التطبيقية، نماذج أنشطة صفية متنوعة.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-4",
    code: "2-1-1-4",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "تفعل المدرسة التعلم الإلكتروني والتقنية الرقمية؛ لتلبية احتياجات المتعلمين، ودعم تعلمهم.",
    description: "استثمار المنصات التعليمية المعتمدة (مدرستي) والأدوات الرقمية التفاعلية والمحتوى الإثرائي لتعميق الفهم.",
    measurementTools: ["الملاحظة", "تحليل الوثائق", "الاستبانات"],
    suggestedEvidenceHint: "تقارير تفعيل منصة مدرستي والمصادر الرقمية، شواهد الدروس التفاعلية والمختبرات الافتراضية.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-5",
    code: "2-1-1-5",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "توفر المدرسة أنشطة تعلم تطبيقية ترتبط بحياة المتعلمين.",
    description: "ربط المفاهيم الدراسية بمواقف واقعية ومشاريع عملية وتجارب معملية تنمي قدرة المتعلم على توظيف المعرفة.",
    measurementTools: ["الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "نماذج المشاريع الطلابية التطبيقية، سجلات تفعيل المعامل والتجارب العملية، مهام أدائية واقعية.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-6",
    code: "2-1-1-6",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "تنمي المدرسة المهارات القرائية والعددية الأساسية لدى المتعلمين.",
    description: "تخصيص برامج وممارسات صفية مستمرة لتمكين الطلبة من الفهم القرائي والطلاقة اللغوية والمهارات الحسابية الأساسية.",
    measurementTools: ["الملاحظة", "تحليل الوثائق", "الاختبارات الوطنية"],
    suggestedEvidenceHint: "برامج تحسين القراءة والحساب، اختبارات تشخيصية وتتبّعية للمهارات الأساسية، مبادرات الإثراء القرائي.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-7",
    code: "2-1-1-7",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "تنمي المدرسة مهارات التفكير العليا والبحث والابتكار لدى المتعلمين.",
    description: "طرح أسئلة ومشكلات مفتوحة ومشاريع بحثية تحفز التحليل والتفكير الناقد والإبداعي وحل المشكلات.",
    measurementTools: ["الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "نماذج أسئلة ومهام التفكير العليا، مشاريع البحث العلمي والابتكار الطلابي، بطاقات الملاحظة الصفية.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-8",
    code: "2-1-1-8",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "تنمي المدرسة المهارات العاطفية والاجتماعية لدى المتعلمين.",
    description: "دمج أنشطة الحوار والعمل الجماعي وإدارة الذات والتعاطف والمسؤولية داخل الموقف التعليمي والأنشطة المدرسية.",
    measurementTools: ["الملاحظة", "الاستبانات"],
    suggestedEvidenceHint: "أنشطة التعلم التعاوني والحوار الطلابي، برامج المهارات الحياتية والاجتماعية.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-9",
    code: "2-1-1-9",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "تنمي المدرسة المهارات الرقمية لدى المتعلمين.",
    description: "تمكين المتعلمين من إنتاج المحتوى الرقمي والبحث الآمن والبرمجة والوعي بالأمان الرقمي ضمن الأنشطة والمقررات.",
    measurementTools: ["الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "مشاريع الطلاب الرقمية والبرمجية، مبادرات المواطنة والأمان الرقمي، تفعيل معامل الحاسب.",
    applicableTo: "all",
  },
  {
    key: "2-1-1-10",
    code: "2-1-1-10",
    domainKey: "teaching_learning",
    standardCode: "2-1",
    standardTitle: "بناء خبرات التعلم",
    title: "تعزز المدرسة دافعية المتعلمين للتعلم والاستمتاع به.",
    description: "تهيئة بيئة صفية محفزة وتقدير إنجازات الطلبة وتنويع أساليب التشويق لجعل التعلم تجربة ممتعة وجاذبة.",
    measurementTools: ["الملاحظة", "الاستبانات"],
    suggestedEvidenceHint: "برامج التحفيز والتكريم التربوي، نتائج استبانات المتعلمين، مبادرات البيئة الصفية الجاذبة.",
    applicableTo: "all",
  },

  // معيار 2-2 تقويم التعلم
  {
    key: "2-2-1-1",
    code: "2-2-1-1",
    domainKey: "teaching_learning",
    standardCode: "2-2",
    standardTitle: "تقويم التعلم",
    title: "تطبق المدرسة أساليب وأدوات تقويم متنوعة؛ للكشف عن مستويات أداء المتعلمين المختلفة.",
    description: "استخدام التقويم التشخيصي والتكويني والختامي والمهام الأدائية وسلالم التقدير بما يراعي تنوع قدرات الطلبة.",
    measurementTools: ["تحليل الوثائق", "الملاحظة"],
    suggestedEvidenceHint: "نماذج اختبارات تشخيصية ومهام أدائية وسلالم تقدير (Rubrics) وملفات أعمال الطلاب.",
    applicableTo: "all",
  },
  {
    key: "2-2-1-2",
    code: "2-2-1-2",
    domainKey: "teaching_learning",
    standardCode: "2-2",
    standardTitle: "تقويم التعلم",
    title: "تطبق المدرسة أساليب وأدوات متنوعة؛ لتقويم نواتج التعلم المستهدفة في مناهج التعليم.",
    description: "بناء الاختبارات وأدوات التقويم في ضوء جداول المواصفات ومصفوفة نواتج التعلم المستهدفة لكل مادة وصف.",
    measurementTools: ["تحليل الوثائق"],
    suggestedEvidenceHint: "جداول المواصفات للاختبارات، نماذج أسئلة مرتبطة بنواتج التعلم ومهارات التفكير.",
    applicableTo: "all",
  },
  {
    key: "2-2-1-3",
    code: "2-2-1-3",
    domainKey: "teaching_learning",
    standardCode: "2-2",
    standardTitle: "تقويم التعلم",
    title: "تحلل المدرسة نتائج التقويم، وتوظفها في تحسين عمليات التعليم والتعلم والتقويم.",
    description: "تحليل نتائج الاختبارات الدورية والوطنية إحصائيًا وتشخيصيًا وبناء خطط علاجية وإثرائية لتحسين التدريس.",
    measurementTools: ["تحليل الوثائق", "المقابلات"],
    suggestedEvidenceHint: "تقارير تحليل النتائج الفصلي، محاضر لجنة التحصيل الدراسي، خطط معالجة الفاقد التعليمي وقياس أثرها.",
    applicableTo: "all",
  },
  {
    key: "2-2-1-4",
    code: "2-2-1-4",
    domainKey: "teaching_learning",
    standardCode: "2-2",
    standardTitle: "تقويم التعلم",
    title: "تقدم المدرسة التغذية الراجعة للمتعلمين وأولياء أمورهم، وتتابع تقدمهم بشكل مستمر.",
    description: "تزويد المتعلمين وأسرهم بتغذية راجعة وصفية وبنّاءة توضح مواطن القوة وخطوات التحسن ومتابعة تقدمهم.",
    measurementTools: ["تحليل الوثائق", "الاستبانات", "الملاحظة"],
    suggestedEvidenceHint: "نماذج التغذية الراجعة المكتوبة على أعمال الطلبة، تقارير إشعارات التقدم لأولياء الأمور.",
    applicableTo: "all",
  },

  // المجال الثالث: نواتج التعلم (25%) — معيار 3-1 التحصيل التعليمي
  {
    key: "3-1-1-1",
    code: "3-1-1-1",
    domainKey: "learning_outcomes",
    standardCode: "3-1",
    standardTitle: "التحصيل التعليمي",
    title: "يحقق المتعلمون نتائج متقدمة في مجال القراءة وفقًا للاختبارات الوطنية.",
    description: "تحقيق طلبة المدرسة مستويات أداء متقدمة مقارنة بالمتوسط الوطني في مجال القراءة باختبارات «نافس».",
    measurementTools: ["الاختبارات الوطنية", "تحليل الوثائق"],
    suggestedEvidenceHint: "تقرير نتائج المدرسة في اختبارات «نافس» (مجال القراءة)، برامج رفع الجاهزية القرائية.",
    applicableTo: "all",
  },
  {
    key: "3-1-1-2",
    code: "3-1-1-2",
    domainKey: "learning_outcomes",
    standardCode: "3-1",
    standardTitle: "التحصيل التعليمي",
    title: "يحقق المتعلمون نتائج متقدمة في مجال الرياضيات وفقًا للاختبارات الوطنية.",
    description: "تحقيق طلبة المدرسة مستويات أداء متقدمة مقارنة بالمتوسط الوطني في مجال الرياضيات باختبارات «نافس».",
    measurementTools: ["الاختبارات الوطنية", "تحليل الوثائق"],
    suggestedEvidenceHint: "تقرير نتائج المدرسة في اختبارات «نافس» (مجال الرياضيات)، خطط تحسين المهارات الرياضية.",
    applicableTo: "all",
  },
  {
    key: "3-1-1-3",
    code: "3-1-1-3",
    domainKey: "learning_outcomes",
    standardCode: "3-1",
    standardTitle: "التحصيل التعليمي",
    title: "يحقق المتعلمون نتائج متقدمة في مجال العلوم وفقًا للاختبارات الوطنية.",
    description: "تحقيق طلبة المدرسة مستويات أداء متقدمة مقارنة بالمتوسط الوطني في مجال العلوم باختبارات «نافس».",
    measurementTools: ["الاختبارات الوطنية", "تحليل الوثائق"],
    suggestedEvidenceHint: "تقرير نتائج المدرسة في اختبارات «نافس» (مجال العلوم)، شواهد التدريبات والممارسات العلمية.",
    applicableTo: "all",
  },
  {
    key: "3-1-1-4",
    code: "3-1-1-4",
    domainKey: "learning_outcomes",
    standardCode: "3-1",
    standardTitle: "التحصيل التعليمي",
    title: "يحقق المتعلمون تقدمًا في مجال القراءة قياسًا على مستوى أداء المدرسة السابق في الاختبارات الوطنية.",
    description: "إحراز نمو إيجابي ملموس في متوسط درجات القراءة مقارنة بدورة الاختبارات الوطنية السابقة للمدرسة.",
    measurementTools: ["الاختبارات الوطنية", "تحليل الوثائق"],
    suggestedEvidenceHint: "تقرير المقارنة السنوية لنتائج «نافس» في القراءة، شواهد أثر الخطط العلاجية القرائية.",
    applicableTo: "all",
  },
  {
    key: "3-1-1-5",
    code: "3-1-1-5",
    domainKey: "learning_outcomes",
    standardCode: "3-1",
    standardTitle: "التحصيل التعليمي",
    title: "يحقق المتعلمون تقدمًا في مجال الرياضيات قياسًا على مستوى أداء المدرسة السابق في الاختبارات الوطنية.",
    description: "إحراز نمو إيجابي ملموس في متوسط درجات الرياضيات مقارنة بدورة الاختبارات الوطنية السابقة للمدرسة.",
    measurementTools: ["الاختبارات الوطنية", "تحليل الوثائق"],
    suggestedEvidenceHint: "تقرير المقارنة السنوية لنتائج «نافس» في الرياضيات، شواهد معالجة المهارات الحرجة.",
    applicableTo: "all",
  },
  {
    key: "3-1-1-6",
    code: "3-1-1-6",
    domainKey: "learning_outcomes",
    standardCode: "3-1",
    standardTitle: "التحصيل التعليمي",
    title: "يحقق المتعلمون تقدمًا في مجال العلوم قياسًا على مستوى أداء المدرسة السابق في الاختبارات الوطنية.",
    description: "إحراز نمو إيجابي ملموس في متوسط درجات العلوم مقارنة بدورة الاختبارات الوطنية السابقة للمدرسة.",
    measurementTools: ["الاختبارات الوطنية", "تحليل الوثائق"],
    suggestedEvidenceHint: "تقرير المقارنة السنوية لنتائج «نافس» في العلوم، شواهد الاستقصاء العلمي التطبيقي.",
    applicableTo: "all",
  },

  // معيار 3-2 التطور الشخصي والصحي والاجتماعي
  {
    key: "3-2-1-1",
    code: "3-2-1-1",
    domainKey: "learning_outcomes",
    standardCode: "3-2",
    standardTitle: "التطور الشخصي والصحي والاجتماعي",
    title: "يظهر المتعلمون الاعتزاز بالقيم والهوية الوطنية.",
    description: "تمثّل المتعلمين للقيم الإسلامية والاعتزاز بالرموز والمنجزات الوطنية والمحافظة على الممتلكات العامة.",
    measurementTools: ["الاستبانات", "الملاحظة", "المقابلات"],
    suggestedEvidenceHint: "مشاركات الطلبة في البرامج القيمية والوطنية، نتائج استبانات المتعلمين والملاحظة الميدانية.",
    applicableTo: "all",
  },
  {
    key: "3-2-1-2",
    code: "3-2-1-2",
    domainKey: "learning_outcomes",
    standardCode: "3-2",
    standardTitle: "التطور الشخصي والصحي والاجتماعي",
    title: "يظهر المتعلمون اتجاهات إيجابية نحو ذواتهم والآخرين.",
    description: "تحلي المتعلمين بالثقة بالنفس واحترام الآخرين والتعاون الإيجابي والتواصل البنّاء مع أقرانهم ومعلميهم.",
    measurementTools: ["الاستبانات", "الملاحظة"],
    suggestedEvidenceHint: "مبادرات الإرشاد الطلابي لتعزيز الثقة والتقدير الذاتي، نتائج استبانات المناخ المدرسي.",
    applicableTo: "all",
  },
  {
    key: "3-2-1-3",
    code: "3-2-1-3",
    domainKey: "learning_outcomes",
    standardCode: "3-2",
    standardTitle: "التطور الشخصي والصحي والاجتماعي",
    title: "يظهر المتعلمون التزامًا بالممارسات الصحية السليمة.",
    description: "وعي المتعلمين وممارستهم للعادات الصحية في التغذية والنظافة الشخصية والنشاط البدني والوقاية الصحية.",
    measurementTools: ["الاستبانات", "الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "تقارير الإرشاد الصحي والمقصف المدرسي والنشاط الرياضي ومبادرات التوعية الصحية.",
    applicableTo: "all",
  },
  {
    key: "3-2-1-4",
    code: "3-2-1-4",
    domainKey: "learning_outcomes",
    standardCode: "3-2",
    standardTitle: "التطور الشخصي والصحي والاجتماعي",
    title: "يشارك المتعلمون في الأنشطة المجتمعية والأعمال التطوعية.",
    description: "انخراط الطلبة الفاعل في المبادرات التطوعية وخدمة المجتمع داخل المدرسة وخارجها وتوثيق ساعاتهم التطوعية.",
    measurementTools: ["تحليل الوثائق", "الاستبانات", "المقابلات"],
    suggestedEvidenceHint: "سجلات الساعات التطوعية للطلبة (منصة العمل التطوعي)، تقارير المبادرات المجتمعية الطلابية.",
    applicableTo: "all",
  },
  {
    key: "3-2-1-5",
    code: "3-2-1-5",
    domainKey: "learning_outcomes",
    standardCode: "3-2",
    standardTitle: "التطور الشخصي والصحي والاجتماعي",
    title: "يلتزم المتعلمون بقواعد السلوك والانضباط المدرسي.",
    description: "انتظام حضور الطلبة والتزامهم بقواعد السلوك والمواظبة والزي المدرسي واحترام أنظمة المدرسة.",
    measurementTools: ["تحليل الوثائق", "الملاحظة", "الاستبانات"],
    suggestedEvidenceHint: "مؤشرات الانضباط والحضور الطلابي، انخفاض معدلات الغياب والمخالفات السلوكية.",
    applicableTo: "all",
  },
  {
    key: "3-2-1-6",
    code: "3-2-1-6",
    domainKey: "learning_outcomes",
    standardCode: "3-2",
    standardTitle: "التطور الشخصي والصحي والاجتماعي",
    title: "يظهر المتعلمون الاستقلالية والقدرة على التعلم الذاتي والبحث.",
    description: "مبادرة الطلبة للبحث عن المعرفة من مصادر موثوقة وإنجاز المهام والمشاريع باستقلالية ومسؤولية ذاتية.",
    measurementTools: ["الملاحظة", "الاستبانات", "تحليل الوثائق"],
    suggestedEvidenceHint: "نماذج بحوث ومشاريع مستقلة للطلبة، شواهد تفعيل مركز مصادر التعلم والمنصات الإثرائية.",
    applicableTo: "all",
  },
  {
    key: "3-2-1-7",
    code: "3-2-1-7",
    domainKey: "learning_outcomes",
    standardCode: "3-2",
    standardTitle: "التطور الشخصي والصحي والاجتماعي",
    title: "يظهر المتعلمون اعتزازًا بثقافتهم واحترامًا للتنوع الثقافي في المجتمع.",
    description: "وعي الطلبة بالموروث الثقافي السعودي الأصيل واحترام التنوع الثقافي والحوار الحضاري الإيجابي.",
    measurementTools: ["الاستبانات", "المقابلات", "الملاحظة"],
    suggestedEvidenceHint: "تقارير الأنشطة الثقافية والتراثية، مبادرات التسامح والحوار الثقافي الطلابي.",
    applicableTo: "all",
  },

  // المجال الرابع: البيئة المدرسية (15%) — معيار 4-1 المبنى المدرسي
  {
    key: "4-1-1-1",
    code: "4-1-1-1",
    domainKey: "school_environment",
    standardCode: "4-1",
    standardTitle: "المبنى المدرسي",
    title: "تنظيم مبنى المدرسة ملائم لعدد المتعلمين والمرحلة العمرية.",
    description: "تناسب مساحات المبنى والساحات والمرافق وتوزيعها مع أعداد الطلبة وخصائص مرحلتهم العمرية.",
    measurementTools: ["الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "بيانات الطاقة الاستيعابية وتوزيع الفصول والمرافق، تقارير جاهزية المبنى المدرسي.",
    applicableTo: "all",
  },
  {
    key: "4-1-1-2",
    code: "4-1-1-2",
    domainKey: "school_environment",
    standardCode: "4-1",
    standardTitle: "المبنى المدرسي",
    title: "تتوافر فصول ومعامل ملائمة للعملية التعليمية تلبي احتياجات المتعلمين بمن فيهم ذوو الإعاقة.",
    description: "جاهزية الفصول الدراسية والمختبرات العلمية والحاسوبية من حيث الإضاءة والتهوية والأثاث والوصول الشامل.",
    measurementTools: ["الملاحظة"],
    suggestedEvidenceHint: "تقارير جاهزية الفصول والمعامل، شواهد تهيئة الوصول الشامل لذوي الإعاقة.",
    applicableTo: "all",
  },
  {
    key: "4-1-1-3",
    code: "4-1-1-3",
    domainKey: "school_environment",
    standardCode: "4-1",
    standardTitle: "المبنى المدرسي",
    title: "تتوافر في المدرسة تجهيزات ومصادر تعلم متنوعة تلبي احتياجات المتعلمين بمن فيهم ذوو الإعاقة.",
    description: "توافر الوسائل التعليمية والأجهزة الرقمية ومصادر التعلم المساندة وتوظيفها لخدمة جميع المتعلمين.",
    measurementTools: ["الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "سجلات التجهيزات المدرسية ومصادر التعلم والسبورات التفاعلية وتقارير تفعيلها.",
    applicableTo: "all",
  },
  {
    key: "4-1-1-4",
    code: "4-1-1-4",
    domainKey: "school_environment",
    standardCode: "4-1",
    standardTitle: "المبنى المدرسي",
    title: "تلبي المرافق والخدمات المساندة احتياجات المتعلمين بمن فيهم ذوو الإعاقة.",
    description: "كفاية وملاءمة الملاعب والمقصف ودورات المياه والممرات والمنحدرات والعيادة المدرسية لجميع الفئات.",
    measurementTools: ["الملاحظة", "الاستبانات"],
    suggestedEvidenceHint: "تقارير فحص المرافق المساندة والعيادة والمقصف، تسهيلات الوصول الشامل.",
    applicableTo: "all",
  },

  // معيار 4-2 الأمن والسلامة
  {
    key: "4-2-1-1",
    code: "4-2-1-1",
    domainKey: "school_environment",
    standardCode: "4-2",
    standardTitle: "الأمن والسلامة",
    title: "تتوافر في فصول المدرسة ومعاملها وجميع مرافقها متطلبات الأمن والسلامة.",
    description: "جاهزية أنظمة الإنذار والإطفاء ومخارج الطوارئ وخطط الإخلاء الدورية وخلو المبنى من المخاطر.",
    measurementTools: ["الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "شهادة/تقرير السلامة المعتمد، محاضر فرضيات الإخلاء، سجلات فحص طفايات الحريق ومخارج الطوارئ.",
    applicableTo: "all",
  },
  {
    key: "4-2-1-2",
    code: "4-2-1-2",
    domainKey: "school_environment",
    standardCode: "4-2",
    standardTitle: "الأمن والسلامة",
    title: "تعمل المدرسة على صيانة جميع مرافق المبنى وتجهيزاته بانتظام.",
    description: "تنفيذ الصيانة الوقائية والعلاجية الدورية للتكييف والكهرباء والسباكة والأثاث والتجهيزات التقنية.",
    measurementTools: ["الملاحظة", "تحليل الوثائق"],
    suggestedEvidenceHint: "سجلات وبلاغات الصيانة الدورية والوقائية، تقارير إغلاق ملاحظات المرافق والتجهيزات.",
    applicableTo: "all",
  },
  {
    key: "4-2-1-3",
    code: "4-2-1-3",
    domainKey: "school_environment",
    standardCode: "4-2",
    standardTitle: "الأمن والسلامة",
    title: "تعمل المدرسة على نظافة المبنى المدرسي وجميع مرافقه بانتظام.",
    description: "متابعة نظافة الفصول والساحات ودورات المياه والمقصف على مدار اليوم الدراسي وحفظ مواد النظافة بأمان.",
    measurementTools: ["الملاحظة", "الاستبانات"],
    suggestedEvidenceHint: "قوائم المتابعة اليومية لنظافة المرافق، تقارير الإشراف اليومي والبيئة الصحية.",
    applicableTo: "all",
  },
] as const;

/**
 * Lossless mapping from v1 guided indicator keys (`sers-guided-self-review-v1`)
 * to the stored v2 indicator codes so pre-existing saved cycles & API payloads
 * upgrade seamlessly without losing any rating, rationale, evidence link, or action.
 */
export const LEGACY_V1_INDICATOR_KEY_MAP: Readonly<Record<string, string>> = {
  "admin.planning": "1-1-1-1",
  "admin.leadership": "1-4-1-5",
  "admin.community": "1-3-1-2",
  "teaching.planning": "2-1-1-3",
  "teaching.assessment": "2-2-1-3",
  "teaching.enrichment": "1-2-1-5",
  "outcomes.achievement": "3-1-1-1",
  "outcomes.values": "3-2-1-1",
  "outcomes.skills": "2-1-1-7",
  "env.building": "4-1-1-2",
  "env.safety": "4-2-1-1",
  "env.climate": "1-3-1-1",
} as const;

const VALID_INDICATOR_KEYS = new Set(SELF_EVALUATION_INDICATORS.map(item => item.key));
const VALID_DOMAIN_KEYS = new Set<SelfEvaluationDomainKey>(SELF_EVALUATION_DOMAINS.map(item => item.key));
const VALID_ACTION_STATUSES = new Set<ImprovementActionStatus>([
  "planned",
  "in_progress",
  "executed_pending_measure",
  "closed",
  "extended",
]);

export function resolveIndicatorKey(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  if (VALID_INDICATOR_KEYS.has(trimmed)) return trimmed;
  return LEGACY_V1_INDICATOR_KEY_MAP[trimmed] ?? null;
}

export function getApplicableIndicators(
  schoolCategory: SelfEvaluationSchoolCategory = "government",
): readonly SelfEvaluationIndicatorDef[] {
  if (schoolCategory === "private_international") return SELF_EVALUATION_INDICATORS;
  return SELF_EVALUATION_INDICATORS.filter(ind => ind.applicableTo === "all");
}

export class SelfEvaluationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SelfEvaluationValidationError";
  }
}

export type IndicatorAssessment = {
  indicatorKey: string;
  level: SelfEvaluationLevel | null;
  rationale: string;
  evidenceAssetIds: number[];
};

export type ImprovementAction = {
  id: string;
  indicatorKey: string;
  goal: string;
  action: string;
  ownerName: string;
  ownerUserId?: number | null;
  assignmentId?: number | null;
  dueDate: string;
  status: ImprovementActionStatus;
  linkedWorkItemId: number | null;
  unit?: string;
  baseline?: number | null;
  target?: number | null;
  postMeasure?: number | null;
  executionProofAssetId?: number | null;
  postMeasureEvidenceAssetId?: number | null;
  closureApproval?: ImprovementActionClosureApproval | null;
};

export type SelfEvaluationFrozenSnapshot = {
  schemaVersion: 2;
  kind: "self_evaluation";
  frameworkMeta: typeof SELF_EVALUATION_FRAMEWORK_META;
  work: {
    id: number;
    title: string;
    ownerType: "personal" | "organization";
    ownerUserId: number | null;
    ownerOrganizationId: number | null;
  };
  academicContext: {
    yearId: number;
    yearLabel: string;
    yearStartsOn: string;
    yearEndsOn: string;
    termId: number | null;
    termLabel: string | null;
    termStartsOn: string | null;
    termEndsOn: string | null;
  } | null;
  cycle: {
    schoolCategory: SelfEvaluationSchoolCategory;
    executiveSummary: string;
    committeeMembers: SelfEvaluationCommitteeMember[];
    assessments: Record<string, IndicatorAssessment>;
    improvementActions: ImprovementAction[];
    summary: SelfEvaluationSummary;
  };
  evidenceAssets: Array<{
    id: number;
    title: string;
    kind: string;
  }>;
  capturedAt: string;
};

export type SelfEvaluationCommitteeMember = {
  id: string;
  userId: number | null;
  name: string;
  roleTitle: string;
  assignedDomainKey: SelfEvaluationDomainKey | "all";
};

export type SelfEvaluationDraftData = {
  schemaVersion: 2;
  frameworkId: typeof SELF_EVALUATION_FRAMEWORK_ID;
  schoolCategory: SelfEvaluationSchoolCategory;
  revision: number;
  executiveSummary: string;
  committeeMembers: SelfEvaluationCommitteeMember[];
  assessments: Record<string, IndicatorAssessment>;
  improvementActions: ImprovementAction[];
  updatedAt: string;
};

export type DomainSummary = {
  domainKey: SelfEvaluationDomainKey;
  code: string;
  title: string;
  weightPercent: number;
  ratedCount: number;
  totalCount: number;
  averageLevel: number | null;
  readinessPercent: null;
  gapCount: number;
};

export type SelfEvaluationSummary = {
  schoolCategory: SelfEvaluationSchoolCategory;
  totalIndicators: number;
  ratedIndicators: number;
  completionPercent: number;
  ratedAverageLevel: number | null;
  overallAverageLevel: number | null;
  overallReadinessPercent: null;
  accreditationBandLabel: null;
  gapIndicatorKeys: string[];
  uncoveredGapIndicatorKeys: string[];
  domains: DomainSummary[];
  actionCounts: {
    total: number;
    planned: number;
    in_progress: number;
    executed_pending_measure: number;
    closed: number;
    extended: number;
    completed: number;
    linkedWorks: number;
  };
};

function isFiniteNullableNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function normalizeOptionalClosureApproval(value: unknown): ImprovementActionClosureApproval | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!isPositiveSafeInt(record.approvedByUserId)) return null;
  const approvedByName = typeof record.approvedByName === "string" ? record.approvedByName.trim().slice(0, 120) : "";
  const approvedAt = typeof record.approvedAt === "string" && record.approvedAt.trim() ? record.approvedAt.trim() : "";
  if (!approvedByName || !approvedAt) return null;
  const note = typeof record.note === "string" && record.note.trim() ? record.note.trim().slice(0, 1000) : null;
  return {
    approvedByUserId: record.approvedByUserId,
    approvedByName,
    approvedAt,
    note,
  };
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
}

function isValidLevel(value: unknown): value is SelfEvaluationLevel {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

/**
 * Normalizes and validates a self-evaluation cycle document (schema v2, with
 * transparent migration from v1 `sers-guided-self-review-v1` keys).
 * Enforces R09 / O009: any rated indicator MUST include a non-empty factual
 * rationale (minimum 5 trimmed characters).
 */
export function normalizeSelfEvaluationDraft(
  raw: unknown,
  options: { strictValidation?: boolean; allowMeasureOnlyClosure?: boolean } = {},
): SelfEvaluationDraftData {
  const strict = options.strictValidation ?? false;
  const record = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

  const schoolCategory: SelfEvaluationSchoolCategory =
    record.schoolCategory === "private_international" ? "private_international" : "government";
  const revision = isPositiveSafeInt(record.revision) ? record.revision : 1;
  const executiveSummary = typeof record.executiveSummary === "string"
    ? record.executiveSummary.trim().slice(0, 4000)
    : "";

  const rawAssessments = record.assessments && typeof record.assessments === "object" && !Array.isArray(record.assessments)
    ? (record.assessments as Record<string, unknown>)
    : {};

  // Remap any legacy v1 keys into canonical ETEC codes without overwriting an explicit canonical entry
  const canonicalRawAssessments: Record<string, unknown> = {};
  for (const [rawKey, val] of Object.entries(rawAssessments)) {
    const resolved = resolveIndicatorKey(rawKey);
    if (!resolved) {
      if (strict) {
        throw new SelfEvaluationValidationError(`رمز المؤشر غير معروف في نموذج الدورة: ${rawKey}`);
      }
      continue;
    }
    if (rawKey === resolved || !(resolved in canonicalRawAssessments)) {
      canonicalRawAssessments[resolved] = val;
    }
  }

  const assessments: Record<string, IndicatorAssessment> = {};
  for (const indicator of SELF_EVALUATION_INDICATORS) {
    const candidate = canonicalRawAssessments[indicator.key];
    const item = candidate && typeof candidate === "object" && !Array.isArray(candidate)
      ? (candidate as Record<string, unknown>)
      : {};

    let level = item.level === null || item.level === undefined
      ? null
      : isValidLevel(item.level)
        ? item.level
        : strict
          ? (() => { throw new SelfEvaluationValidationError(`مستوى التقدير غير صالح للمؤشر ${indicator.code}`); })()
          : null;

    const rationale = typeof item.rationale === "string"
      ? item.rationale.trim().slice(0, 3000)
      : "";

    const isApplicable =
      schoolCategory === "private_international" || indicator.applicableTo === "all";

    if (level !== null && rationale.length < 5) {
      if (!isApplicable) {
        // When a cycle is switched from private_international to government, do not wedge
        // saves on an incomplete hidden private-only indicator; completed ones remain intact.
        level = null;
      } else if (strict) {
        throw new SelfEvaluationValidationError(
          `يلزم تدوين مبرر واقعي واضح (5 أحرف على الأقل) عند تقييم المؤشر (${indicator.code}: ${indicator.title})`,
        );
      }
    }

    const rawAssetIds = Array.isArray(item.evidenceAssetIds) ? item.evidenceAssetIds : [];
    const seenAssets = new Set<number>();
    const evidenceAssetIds: number[] = [];
    for (const id of rawAssetIds) {
      if (isPositiveSafeInt(id) && !seenAssets.has(id)) {
        seenAssets.add(id);
        evidenceAssetIds.push(id);
      }
      if (evidenceAssetIds.length >= 25) break;
    }

    assessments[indicator.key] = {
      indicatorKey: indicator.key,
      level,
      rationale,
      evidenceAssetIds,
    };
  }

  const rawActions = Array.isArray(record.improvementActions) ? record.improvementActions : [];
  if (strict && rawActions.length > 100) {
    throw new SelfEvaluationValidationError("الحد الأقصى لإجراءات خطة التحسين في الدورة الواحدة هو 100 إجراء");
  }

  const improvementActions: ImprovementAction[] = [];
  const seenActionIds = new Set<string>();
  for (const candidate of rawActions.slice(0, 100)) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const item = candidate as Record<string, unknown>;
    const rawKey = typeof item.indicatorKey === "string" ? item.indicatorKey : "";
    const indicatorKey = resolveIndicatorKey(rawKey);
    if (!indicatorKey) {
      if (strict) throw new SelfEvaluationValidationError("إجراء التحسين مرتبط بمؤشر غير معروف في نموذج الدورة");
      continue;
    }

    const rawId = typeof item.id === "string" && item.id.trim().length >= 2
      ? item.id.trim().slice(0, 64)
      : `act-${improvementActions.length + 1}`;
    if (seenActionIds.has(rawId)) {
      if (strict) throw new SelfEvaluationValidationError("معرّف إجراء التحسين مكرر");
      continue;
    }
    seenActionIds.add(rawId);

    const goal = typeof item.goal === "string" ? item.goal.trim().slice(0, 300) : "";
    const action = typeof item.action === "string" ? item.action.trim().slice(0, 600) : "";
    if (strict && (goal.length < 3 || action.length < 3)) {
      throw new SelfEvaluationValidationError("أدخل هدف التحسين والخطوة الإجرائية بوضوح (3 أحرف على الأقل)");
    }
    if (!strict && (!goal || !action)) continue;

    const ownerName = typeof item.ownerName === "string" ? item.ownerName.trim().slice(0, 120) : "";
    const ownerUserId = isPositiveSafeInt(item.ownerUserId) ? item.ownerUserId : null;
    const assignmentId = isPositiveSafeInt(item.assignmentId) ? item.assignmentId : null;
    const dueDateRaw = typeof item.dueDate === "string" ? item.dueDate.trim() : "";
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(dueDateRaw) ? dueDateRaw : "";
    const unit = typeof item.unit === "string" ? item.unit.trim().slice(0, 64) : "";
    const baseline = isFiniteNullableNumber(item.baseline) ? item.baseline : null;
    const target = isFiniteNullableNumber(item.target) ? item.target : null;
    const postMeasure = isFiniteNullableNumber(item.postMeasure) ? item.postMeasure : null;
    const executionProofAssetId = isPositiveSafeInt(item.executionProofAssetId) ? item.executionProofAssetId : null;
    const postMeasureEvidenceAssetId = isPositiveSafeInt(item.postMeasureEvidenceAssetId) ? item.postMeasureEvidenceAssetId : null;
    const closureApproval = normalizeOptionalClosureApproval(item.closureApproval);

    const hasFullClosureEvidence =
      postMeasure !== null &&
      executionProofAssetId !== null &&
      postMeasureEvidenceAssetId !== null &&
      closureApproval !== null;
    const hasMeasureOnlyClosure =
      Boolean(options.allowMeasureOnlyClosure) &&
      postMeasure !== null &&
      closureApproval !== null;

    let status: ImprovementActionStatus;
    if (item.status === "completed") {
      // Safely migrate legacy `"completed"` records without fabricating post-measure closure.
      status = hasFullClosureEvidence ? "closed" : "executed_pending_measure";
    } else if (typeof item.status === "string" && VALID_ACTION_STATUSES.has(item.status as ImprovementActionStatus)) {
      status = item.status as ImprovementActionStatus;
    } else {
      status = "planned";
    }

    if (strict && status === "closed" && !hasFullClosureEvidence && !hasMeasureOnlyClosure) {
      throw new SelfEvaluationValidationError(
        "لا يمكن إغلاق إجراء التحسين قبل توفر القياس البعدي ودليل التنفيذ ودليل القياس البعدي وموافقة المراجع",
      );
    }
    if (!strict && status === "closed" && !hasFullClosureEvidence && !hasMeasureOnlyClosure) {
      status = "executed_pending_measure";
    }

    const linkedWorkItemId = isPositiveSafeInt(item.linkedWorkItemId) ? item.linkedWorkItemId : null;

    improvementActions.push({
      id: rawId,
      indicatorKey,
      goal,
      action,
      ownerName,
      ownerUserId,
      assignmentId,
      dueDate,
      status,
      linkedWorkItemId,
      unit,
      baseline,
      target,
      postMeasure,
      executionProofAssetId,
      postMeasureEvidenceAssetId,
      closureApproval,
    });
  }

  const updatedAt = typeof record.updatedAt === "string" && record.updatedAt.trim()
    ? record.updatedAt
    : new Date().toISOString();

  const rawCommittee = Array.isArray(record.committeeMembers) ? record.committeeMembers : [];
  if (strict && rawCommittee.length > 25) {
    throw new SelfEvaluationValidationError("الحد الأقصى لأعضاء لجنة التقويم الذاتي هو 25 عضوًا");
  }
  const committeeMembers: SelfEvaluationCommitteeMember[] = [];
  const seenCommitteeIds = new Set<string>();
  const seenCommitteeUsers = new Set<number>();
  for (const candidate of rawCommittee.slice(0, 25)) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const item = candidate as Record<string, unknown>;
    const rawId = typeof item.id === "string" && item.id.trim().length >= 2
      ? item.id.trim().slice(0, 64)
      : `mem-${committeeMembers.length + 1}`;
    if (seenCommitteeIds.has(rawId)) continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 120) : "";
    if (strict && name.length < 2) {
      throw new SelfEvaluationValidationError("أدخل اسم عضو لجنة التقويم الذاتي بوضوح (حرفان على الأقل)");
    }
    if (!strict && !name) continue;
    const userId = isPositiveSafeInt(item.userId) ? item.userId : null;
    if (userId !== null) {
      if (seenCommitteeUsers.has(userId)) continue;
      seenCommitteeUsers.add(userId);
    }
    seenCommitteeIds.add(rawId);
    const roleTitleRaw = typeof item.roleTitle === "string" ? item.roleTitle.trim().slice(0, 120) : "";
    const roleTitle = roleTitleRaw || "عضو فريق التقويم الذاتي";
    const assignedDomainKey: SelfEvaluationDomainKey | "all" =
      typeof item.assignedDomainKey === "string" && VALID_DOMAIN_KEYS.has(item.assignedDomainKey as SelfEvaluationDomainKey)
        ? (item.assignedDomainKey as SelfEvaluationDomainKey)
        : "all";
    committeeMembers.push({
      id: rawId,
      userId,
      name,
      roleTitle,
      assignedDomainKey,
    });
  }

  return {
    schemaVersion: 2,
    frameworkId: SELF_EVALUATION_FRAMEWORK_ID,
    schoolCategory,
    revision,
    executiveSummary,
    committeeMembers,
    assessments,
    improvementActions,
    updatedAt,
  };
}

/**
 * Compute coverage and the arithmetic mean of justified, applicable ratings.
 * Neither a partial nor a complete set of internal ratings certifies the school.
 */
export function computeSelfEvaluationSummary(
  draft: Omit<SelfEvaluationDraftData, "committeeMembers"> & { committeeMembers?: SelfEvaluationCommitteeMember[] },
): SelfEvaluationSummary {
  const applicableIndicators = getApplicableIndicators(draft.schoolCategory);
  const actionIndicatorSet = new Set(draft.improvementActions.filter(action => {
    if (!action.goal.trim() || !action.action.trim() || !action.ownerName.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(action.dueDate)) return false;
    const due = new Date(`${action.dueDate}T00:00:00Z`);
    return Number.isFinite(due.getTime()) && due.toISOString().slice(0, 10) === action.dueDate;
  }).map(action => action.indicatorKey));
  const gapIndicatorKeys: string[] = [];
  const uncoveredGapIndicatorKeys: string[] = [];

  let ratedLevelSum = 0;
  let ratedIndicators = 0;

  const domains: DomainSummary[] = SELF_EVALUATION_DOMAINS.map(domain => {
    const domainIndicators = applicableIndicators.filter(ind => ind.domainKey === domain.key);
    let levelSum = 0;
    let domainRated = 0;
    let gapCount = 0;

    for (const ind of domainIndicators) {
      const assessment = draft.assessments[ind.key];
      const level = assessment?.level ?? null;
      if (level !== null && assessment.rationale.trim().length >= 5) {
        domainRated += 1;
        ratedIndicators += 1;
        levelSum += level;
        if (level <= 2) {
          gapCount += 1;
          gapIndicatorKeys.push(ind.key);
          if (!actionIndicatorSet.has(ind.key)) {
            uncoveredGapIndicatorKeys.push(ind.key);
          }
        }
      }
    }

    const averageLevel = domainRated > 0 ? Math.round((levelSum / domainRated) * 100) / 100 : null;
    ratedLevelSum += levelSum;

    return {
      domainKey: domain.key,
      code: domain.code,
      title: domain.title,
      weightPercent: domain.weightPercent,
      ratedCount: domainRated,
      totalCount: domainIndicators.length,
      averageLevel,
      readinessPercent: null,
      gapCount,
    };
  });

  const totalIndicators = applicableIndicators.length;
  const completionPercent = totalIndicators > 0 ? Math.round((ratedIndicators / totalIndicators) * 100) : 0;
  const ratedAverageLevel = ratedIndicators > 0
    ? Math.round((ratedLevelSum / ratedIndicators) * 100) / 100
    : null;

  return {
    schoolCategory: draft.schoolCategory,
    totalIndicators,
    ratedIndicators,
    completionPercent,
    ratedAverageLevel,
    overallAverageLevel: ratedIndicators === totalIndicators ? ratedAverageLevel : null,
    overallReadinessPercent: null,
    accreditationBandLabel: null,
    gapIndicatorKeys,
    uncoveredGapIndicatorKeys,
    domains,
    actionCounts: {
      total: draft.improvementActions.length,
      planned: draft.improvementActions.filter(a => a.status === "planned").length,
      in_progress: draft.improvementActions.filter(a => a.status === "in_progress").length,
      executed_pending_measure: draft.improvementActions.filter(a => a.status === "executed_pending_measure").length,
      closed: draft.improvementActions.filter(a => a.status === "closed").length,
      extended: draft.improvementActions.filter(a => a.status === "extended").length,
      completed: draft.improvementActions.filter(a => a.status === "closed").length,
      linkedWorks: draft.improvementActions.filter(a => a.linkedWorkItemId !== null).length,
    },
  };
}

// ============================================================================
// ETEC 2026 Edition 2 (v2) — Non-Destructive Versioned Tracks (49 / 50 / 52)
// Preserves historical 1447 (v1) SELF_EVALUATION_INDICATORS (48/51) untouched!
// ============================================================================

export const ETEC_HISTORICAL_1447_V1_FRAMEWORK_ID = "etec-school-accreditation-1447-v1" as const;
export const ETEC_2026_ED2_FRAMEWORK_ID = "etec-2026-ed2" as const;

export type Etec2026TrackKey =
  | "public_49"
  | "early_childhood_50"
  | "private_international_52";

export type Etec2026IndicatorDef = Omit<SelfEvaluationIndicatorDef, "applicableTo"> & {
  applicableTo: "all" | "private_only" | "early_childhood";
  frameworkVersionId: typeof ETEC_2026_ED2_FRAMEWORK_ID;
};

export type EtecLearnerRightItem = {
  id: string;
  ordinal: 1 | 2 | 3 | 4 | 5;
  standardCode: "1-5";
  indicatorKey: "1-5-1-1";
  titleAr: string;
  descriptionAr: string;
  evidenceHintAr: string;
  pdplProtected: boolean;
};

export type EtecCompliance8Item = {
  key: string;
  ordinal: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  titleAr: string;
  descriptionAr: string;
  mandatory: true;
  linkedIndicatorKeys: readonly string[];
  requiredEvidenceHintAr: string;
  applicableTracks: readonly Etec2026TrackKey[];
};

export type EtecCompliance8ItemStatus = "met" | "partial" | "not_met";

export type EtecCompliance8InputEntry = {
  status: EtecCompliance8ItemStatus;
  evidenceAssetIds?: readonly number[];
  note?: string;
};

export type Etec2026TrackDefinition = {
  trackKey: Etec2026TrackKey;
  frameworkVersionId: typeof ETEC_2026_ED2_FRAMEWORK_ID;
  editionLabelAr: string;
  schoolTypeLabelAr: string;
  expectedIndicatorCount: 49 | 50 | 52;
  standards: readonly SelfEvaluationStandardDef[];
  indicators: readonly Etec2026IndicatorDef[];
  learnerRights: readonly EtecLearnerRightItem[];
  compliance8: readonly EtecCompliance8Item[];
};

export const ETEC_2026_LEARNER_RIGHTS_STANDARD: SelfEvaluationStandardDef = {
  code: "1-5",
  domainKey: "administration",
  title: "حقوق المتعلم وحمايته",
  description:
    "حماية حقوق المتعلم وسلامته الجسدية والنفسية والرقمية، وضمان تكافؤ الفرص وخصوصية بياناته وفق الأنظمة الوطنية.",
} as const;

export const ETEC_2026_STANDARDS: readonly SelfEvaluationStandardDef[] = [
  ...SELF_EVALUATION_STANDARDS.slice(0, 4),
  ETEC_2026_LEARNER_RIGHTS_STANDARD,
  ...SELF_EVALUATION_STANDARDS.slice(4),
] as const;

export const ETEC_LEARNER_RIGHTS_5: readonly EtecLearnerRightItem[] = [
  {
    id: "LR-1",
    ordinal: 1,
    standardCode: "1-5",
    indicatorKey: "1-5-1-1",
    titleAr: "حماية السلامة الجسدية والنفسية ومنع التنمر والإيذاء",
    descriptionAr:
      "تطبيق سياسات الوقاية من العنف والتنمر وتوفير إجراءات إبلاغ آمنة وفورية لحماية المتعلم داخل المدرسة ومرافقها.",
    evidenceHintAr: "سياسة حماية المتعلم، سجلات التوعية ضد التنمر، آليات الإبلاغ والتدخل المعتمدة (منزوعة الهوية).",
    pdplProtected: true,
  },
  {
    id: "LR-2",
    ordinal: 2,
    standardCode: "1-5",
    indicatorKey: "1-5-1-1",
    titleAr: "تكافؤ الفرص التعليمية والعدالة في التقويم والرعاية",
    descriptionAr:
      "ضمان عدالة فرص التعلم والتقويم والمشاركة لجميع المتعلمين بمن فيهم ذوو الإعاقة والموهوبون دون تمييز.",
    evidenceHintAr: "خطط التمايز والتكييف الصفي، تقارير تكافؤ الفرص والوصول الشامل، شواهد مشاركة جميع الفئات.",
    pdplProtected: false,
  },
  {
    id: "LR-3",
    ordinal: 3,
    standardCode: "1-5",
    indicatorKey: "1-5-1-1",
    titleAr: "صون خصوصية بيانات المتعلم وسجلاته الصحية والسلوكية (PDPL)",
    descriptionAr:
      "قصر الوصول إلى السجلات الصحية والسلوكية والتربية الخاصة على المختصين المكلفين، واستخدام شارات سلامة غير تشخيصية للمعلمين.",
    evidenceHintAr: "مصفوفة صلاحيات الخصوصية، إقرارات حماية البيانات، تقارير إحصائية منزوعة الهوية للقيادة.",
    pdplProtected: true,
  },
  {
    id: "LR-4",
    ordinal: 4,
    standardCode: "1-5",
    indicatorKey: "1-5-1-1",
    titleAr: "تمكين صوت المتعلم وقنوات التظلم والشكوى الآمنة",
    descriptionAr:
      "إتاحة قنوات منظمة وموثوقة لسماع آراء المتعلمين وأسرهم ومعالجة التظلمات والشكاوى التربوية بشفافية وزمن محدد.",
    evidenceHintAr: "استبانات رضا المتعلمين وأولياء الأمور، سجل معالجة المقترحات والشكاوى، تقارير التحسين الناتجة.",
    pdplProtected: false,
  },
  {
    id: "LR-5",
    ordinal: 5,
    standardCode: "1-5",
    indicatorKey: "1-5-1-1",
    titleAr: "حماية المتعلم في البيئة الرقمية والمواطنة السيبرانية",
    descriptionAr:
      "توعية المتعلمين بالاستخدام الآمن للمنصات الرقمية وحمايتهم من المحتوى غير الملائم والمخاطر الإلكترونية أثناء التعلم.",
    evidenceHintAr: "برامج التوعية بالأمن السيبراني والمواطنة الرقمية، ضوابط التصوير والموافقة الأسرية المعتمدة.",
    pdplProtected: true,
  },
] as const;

export const ETEC_2026_LEARNER_RIGHTS_INDICATOR: Etec2026IndicatorDef = {
  key: "1-5-1-1",
  code: "1-5-1-1",
  domainKey: "administration",
  standardCode: "1-5",
  standardTitle: "حقوق المتعلم وحمايته",
  title: "تلتزم المدرسة بحماية حقوق المتعلم وسلامته وتكافؤ الفرص وخصوصية بياناته.",
  description:
    "تطبيق منظومة حقوق المتعلم الـ 5: الحماية من الأذى والتنمر، تكافؤ الفرص، سرية البيانات (PDPL)، قنوات التظلم، والأمان الرقمي.",
  measurementTools: ["تحليل الوثائق", "الاستبانات", "المقابلات", "الملاحظة"],
  suggestedEvidenceHint:
    "وثيقة حماية المتعلم، سجل معالجة الشكاوى، شواهد التوعية الرقمية، ضوابط خصوصية السجلات الصحية والسلوكية.",
  applicableTo: "all",
  frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
} as const;

export const ETEC_2026_EARLY_CHILDHOOD_INDICATOR: Etec2026IndicatorDef = {
  key: "2-1-2-1",
  code: "2-1-2-1",
  domainKey: "teaching_learning",
  standardCode: "2-1",
  standardTitle: "بناء خبرات التعلم",
  title: "تهيئ مدرسة الطفولة المبكرة بيئة وأركان تعلم نمائية آمنة وملائمة لخصائص النمو المبكر.",
  description:
    "تنظيم أركان التعلم باللعب والأنشطة النمائية والملاحظة المستمرة للطفل وفق معايير التعلم المبكر النمائية السعودية (SELS).",
  measurementTools: ["الملاحظة", "تحليل الوثائق", "المقابلات"],
  suggestedEvidenceHint:
    "خطط أركان التعلم باللعب، سجلات ملاحظة الطفل الدورية (OBS-CHILD)، تقارير جاهزية بيئة الطفولة المبكرة.",
  applicableTo: "early_childhood",
  frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
} as const;

export const ETEC_COMPLIANCE_8: readonly EtecCompliance8Item[] = [
  {
    key: "COMP-01",
    ordinal: 1,
    titleAr: "الالتزام بقواعد السلوك والمواظبة والانضباط المدرسي",
    descriptionAr: "تطبيق لوائح السلوك والمواظبة المعتمدة ورصد الحضور والغياب ومعالجة الأعذار بدقة يومية.",
    mandatory: true,
    linkedIndicatorKeys: ["1-2-1-3", "3-2-1-5"],
    requiredEvidenceHintAr: "سجلات المواظبة اليومية، محاضر لجنة التوجيه الطلابي، تقارير معالجة الغياب.",
    applicableTracks: ["public_49", "early_childhood_50", "private_international_52"],
  },
  {
    key: "COMP-02",
    ordinal: 2,
    titleAr: "استيفاء متطلبات الأمن والسلامة وخطط الإخلاء",
    descriptionAr: "توافر أدوات السلامة ومخارج الطوارئ وتنفيذ فرضيات الإخلاء وإغلاق ملاحظات المخاطر بشواهد موثقة.",
    mandatory: true,
    linkedIndicatorKeys: ["4-2-1-1", "4-2-1-2"],
    requiredEvidenceHintAr: "شهادة السلامة، سجلات فرضيات الإخلاء، تقارير إغلاق بلاغات المخاطر (SAFE-LOG).",
    applicableTracks: ["public_49", "early_childhood_50", "private_international_52"],
  },
  {
    key: "COMP-03",
    ordinal: 3,
    titleAr: "سلامة التراخيص والكادر المؤهل والبيانات المؤسسية",
    descriptionAr: "تحديث بيانات المدرسة والمنسوبين في الأنظمة الرسمية ومتابعة الرخص المهنية وتكليفات العمل المعتمدة.",
    mandatory: true,
    linkedIndicatorKeys: ["1-4-1-4", "1-4-1-1", "1-4-1-2"],
    requiredEvidenceHintAr: "بيان الملاك والتكليفات السارية، سجل الرخص المهنية، تراخيص المدارس الأهلية والعالمية.",
    applicableTracks: ["public_49", "early_childhood_50", "private_international_52"],
  },
  {
    key: "COMP-04",
    ordinal: 4,
    titleAr: "الالتزام بحماية المتعلم وخصوصية البيانات الشخصية (PDPL)",
    descriptionAr: "تطبيق معيار حقوق المتعلم الـ 5 وعزل السجلات السرية للقاصرين ومنع تداول التشخيصات الطبية أو السلوكية.",
    mandatory: true,
    linkedIndicatorKeys: ["1-5-1-1", "1-2-1-4"],
    requiredEvidenceHintAr: "ضوابط الوصول للسجلات السرية، موافقات التصوير الأسرية، إقرارات الخصوصية.",
    applicableTracks: ["public_49", "early_childhood_50", "private_international_52"],
  },
  {
    key: "COMP-05",
    ordinal: 5,
    titleAr: "سلامة البيئة الصحية والعيادة وفحص المقصف المدرسي",
    descriptionAr: "انتظام فحص المقصف المدرسي (م ن 107)، وجاهزية العيادة والإسعافات، وحصر الحالات الصحية المزمنة بأمان.",
    mandatory: true,
    linkedIndicatorKeys: ["4-1-1-4", "4-2-1-3", "3-2-1-3"],
    requiredEvidenceHintAr: "استمارات فحص المقصف (م ن 107)، جرد العيادة وصلاحية الإسعافات، ملخص الحصر الصحي المنزوع الهوية.",
    applicableTracks: ["public_49", "early_childhood_50", "private_international_52"],
  },
  {
    key: "COMP-06",
    ordinal: 6,
    titleAr: "الالتزام بزمن التعلم والخطط الدراسية وتغطية حصص الانتظار",
    descriptionAr: "الانتظام في تنفيذ الخطط الدراسية المعتمدة وتوزيع حصص الانتظار بعدالة وضبط سقف الأنشطة داخل الدوام.",
    mandatory: true,
    linkedIndicatorKeys: ["2-1-1-2", "1-1-1-2"],
    requiredEvidenceHintAr: "الجداول المدرسية، سجلات تغطية حصص الانتظار، تقارير إنجاز المناهج وفق التقويم الدراسي.",
    applicableTracks: ["public_49", "early_childhood_50", "private_international_52"],
  },
  {
    key: "COMP-07",
    ordinal: 7,
    titleAr: "نزاهة التقويم والاختبارات والالتزام بدليل الاختبارات",
    descriptionAr: "تطبيق ضوابط بناء الاختبارات وجداول المواصفات والسرية وتوزيع اللجان ومنع تضارب المصالح.",
    mandatory: true,
    linkedIndicatorKeys: ["2-2-1-1", "2-2-1-2", "2-2-1-3"],
    requiredEvidenceHintAr: "جداول المواصفات، محاضر لجان الاختبارات والكنترول، تقارير تحليل النتائج والخطط العلاجية.",
    applicableTracks: ["public_49", "early_childhood_50", "private_international_52"],
  },
  {
    key: "COMP-08",
    ordinal: 8,
    titleAr: "الحوكمة التشغيلية وتفعيل اللجان والتواصل مع الأسرة",
    descriptionAr: "تشكيل اللجان المدرسية وتوثيق محاضرها ومتابعة قراراتها وتفعيل قنوات التواصل والشراكة مع أولياء الأمور.",
    mandatory: true,
    linkedIndicatorKeys: ["1-1-1-1", "1-3-1-2", "1-4-1-6"],
    requiredEvidenceHintAr: "قرارات تشكيل اللجان، محاضر الاجتماعات المعتمدة، تقارير التواصل الأسري والاستبانات.",
    applicableTracks: ["public_49", "early_childhood_50", "private_international_52"],
  },
] as const;

const ETEC_V2_BASE_PUBLIC_48: readonly Etec2026IndicatorDef[] = SELF_EVALUATION_INDICATORS
  .filter(ind => ind.applicableTo === "all")
  .map(ind => ({
    ...ind,
    applicableTo: "all" as const,
    frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
  }));

const ETEC_V2_PRIVATE_ONLY_3: readonly Etec2026IndicatorDef[] = SELF_EVALUATION_INDICATORS
  .filter(ind => ind.applicableTo === "private_only")
  .map(ind => ({
    ...ind,
    applicableTo: "private_only" as const,
    frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
  }));

const ETEC_V2_PUBLIC_49_INDICATORS: readonly Etec2026IndicatorDef[] = [
  ...ETEC_V2_BASE_PUBLIC_48,
  ETEC_2026_LEARNER_RIGHTS_INDICATOR,
];

const ETEC_V2_EARLY_CHILDHOOD_50_INDICATORS: readonly Etec2026IndicatorDef[] = [
  ...ETEC_V2_BASE_PUBLIC_48,
  ETEC_2026_LEARNER_RIGHTS_INDICATOR,
  ETEC_2026_EARLY_CHILDHOOD_INDICATOR,
];

const ETEC_V2_PRIVATE_INTERNATIONAL_52_INDICATORS: readonly Etec2026IndicatorDef[] = [
  ...ETEC_V2_BASE_PUBLIC_48,
  ...ETEC_V2_PRIVATE_ONLY_3,
  ETEC_2026_LEARNER_RIGHTS_INDICATOR,
];

export const ETEC_2026_ED2_TRACKS: Readonly<Record<Etec2026TrackKey, Etec2026TrackDefinition>> = {
  public_49: {
    trackKey: "public_49",
    frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
    editionLabelAr: "إطار التقويم المدرسي 2026 — الإصدار الثاني (حكومي)",
    schoolTypeLabelAr: "المدارس الحكومية (49 مؤشرًا)",
    expectedIndicatorCount: 49,
    standards: ETEC_2026_STANDARDS,
    indicators: ETEC_V2_PUBLIC_49_INDICATORS,
    learnerRights: ETEC_LEARNER_RIGHTS_5,
    compliance8: ETEC_COMPLIANCE_8,
  },
  early_childhood_50: {
    trackKey: "early_childhood_50",
    frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
    editionLabelAr: "إطار التقويم المدرسي 2026 — الإصدار الثاني (الطفولة المبكرة)",
    schoolTypeLabelAr: "مدارس الطفولة المبكرة (50 مؤشرًا)",
    expectedIndicatorCount: 50,
    standards: ETEC_2026_STANDARDS,
    indicators: ETEC_V2_EARLY_CHILDHOOD_50_INDICATORS,
    learnerRights: ETEC_LEARNER_RIGHTS_5,
    compliance8: ETEC_COMPLIANCE_8,
  },
  private_international_52: {
    trackKey: "private_international_52",
    frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
    editionLabelAr: "إطار التقويم المدرسي 2026 — الإصدار الثاني (الأهلي والعالمي)",
    schoolTypeLabelAr: "المدارس الأهلية والعالمية (52 مؤشرًا)",
    expectedIndicatorCount: 52,
    standards: ETEC_2026_STANDARDS,
    indicators: ETEC_V2_PRIVATE_INTERNATIONAL_52_INDICATORS,
    learnerRights: ETEC_LEARNER_RIGHTS_5,
    compliance8: ETEC_COMPLIANCE_8,
  },
} as const;

export const ETEC_HISTORICAL_1447_V1_PACK = {
  frameworkVersionId: ETEC_HISTORICAL_1447_V1_FRAMEWORK_ID,
  legacyFrameworkId: SELF_EVALUATION_FRAMEWORK_ID,
  academicYearLabel: "1447هـ",
  historicalLocked: true as const,
  publicIndicatorCount: SELF_EVALUATION_INDICATORS.filter(i => i.applicableTo === "all").length,
  privateIndicatorCount: SELF_EVALUATION_INDICATORS.length,
  indicators: SELF_EVALUATION_INDICATORS,
} as const;

export function getEtec2026Track(trackKey: Etec2026TrackKey): Etec2026TrackDefinition {
  return ETEC_2026_ED2_TRACKS[trackKey];
}

export type EtecCompliance8Summary = {
  totalCount: 8;
  metCount: number;
  partialCount: number;
  notMetCount: number;
  compliancePercent: number;
  isFullyCompliant: boolean;
  missingKeys: string[];
  items: Array<{
    key: string;
    ordinal: number;
    titleAr: string;
    status: EtecCompliance8ItemStatus;
    evidenceCount: number;
    note: string;
  }>;
};

export function evaluateEtecCompliance8(
  entries?: Readonly<Record<string, EtecCompliance8InputEntry | undefined>> | null,
): EtecCompliance8Summary {
  let metCount = 0;
  let partialCount = 0;
  let notMetCount = 0;
  let weightedPoints = 0;
  const missingKeys: string[] = [];

  const items = ETEC_COMPLIANCE_8.map(item => {
    const raw = entries?.[item.key];
    const status: EtecCompliance8ItemStatus =
      raw?.status === "met" || raw?.status === "partial" ? raw.status : "not_met";
    const evidenceCount = Array.isArray(raw?.evidenceAssetIds) ? raw!.evidenceAssetIds.length : 0;
    const note = typeof raw?.note === "string" ? raw.note.trim().slice(0, 500) : "";

    if (status === "met") {
      metCount += 1;
      weightedPoints += 1;
    } else if (status === "partial") {
      partialCount += 1;
      weightedPoints += 0.5;
      missingKeys.push(item.key);
    } else {
      notMetCount += 1;
      missingKeys.push(item.key);
    }

    return {
      key: item.key,
      ordinal: item.ordinal,
      titleAr: item.titleAr,
      status,
      evidenceCount,
      note,
    };
  });

  const compliancePercent = Math.round((weightedPoints / ETEC_COMPLIANCE_8.length) * 10000) / 100;
  return {
    totalCount: 8,
    metCount,
    partialCount,
    notMetCount,
    compliancePercent,
    isFullyCompliant: metCount === ETEC_COMPLIANCE_8.length,
    missingKeys,
    items,
  };
}

export type EtecEstimatedScore100Result = {
  trackKey: Etec2026TrackKey;
  frameworkVersionId: typeof ETEC_2026_ED2_FRAMEWORK_ID;
  totalIndicators: number;
  ratedIndicators: number;
  coveragePercent: number;
  isComplete: boolean;
  /** Official-style complete weighted estimate (0..100), strictly null until 100% of track indicators are justified. */
  score100: number | null;
  /** Live provisional weighted estimate (0..100) across currently rated domains for executive tracking. */
  provisionalScore100: number | null;
  estimatedBandAr: string | null;
  provisionalBandAr: string | null;
  domainBreakdown: Array<{
    domainKey: SelfEvaluationDomainKey;
    title: string;
    weightPercent: number;
    ratedCount: number;
    totalCount: number;
    averageLevel: number | null;
    domainScore100: number | null;
    weightedContribution: number | null;
  }>;
  compliance8: EtecCompliance8Summary;
  disclaimerAr: string;
};

function resolveEtecBandLabel(score100: number | null): string | null {
  if (score100 === null) return null;
  if (score100 >= 90) return "التميز";
  if (score100 >= 75) return "التقدم";
  if (score100 >= 50) return "الانطلاق";
  return "التهيئة";
}

export function computeEtecEstimatedScore100(input: {
  trackKey: Etec2026TrackKey;
  assessments: Readonly<
    Record<
      string,
      | {
          level: SelfEvaluationLevel | null;
          rationale: string;
          evidenceAssetIds?: readonly number[];
        }
      | undefined
    >
  >;
  compliance8?: Readonly<Record<string, EtecCompliance8InputEntry | undefined>> | null;
}): EtecEstimatedScore100Result {
  const track = ETEC_2026_ED2_TRACKS[input.trackKey];
  const totalIndicators = track.indicators.length;
  let ratedIndicators = 0;
  let weightedSum = 0;
  let ratedWeightSum = 0;

  const domainBreakdown = SELF_EVALUATION_DOMAINS.map(domain => {
    const domainIndicators = track.indicators.filter(ind => ind.domainKey === domain.key);
    let ratedCount = 0;
    let levelSum = 0;

    for (const ind of domainIndicators) {
      const candidate = input.assessments[ind.key];
      const level = candidate?.level ?? null;
      const rationale = typeof candidate?.rationale === "string" ? candidate.rationale.trim() : "";
      if (level !== null && isValidLevel(level) && rationale.length >= 5) {
        ratedCount += 1;
        ratedIndicators += 1;
        levelSum += level;
      }
    }

    const averageLevel = ratedCount > 0 ? Math.round((levelSum / ratedCount) * 100) / 100 : null;
    const domainScore100 =
      averageLevel !== null ? Math.round(((averageLevel / 4) * 100) * 100) / 100 : null;
    const weightedContribution =
      domainScore100 !== null
        ? Math.round((domainScore100 * (domain.weightPercent / 100)) * 100) / 100
        : null;

    if (domainScore100 !== null) {
      weightedSum += domainScore100 * (domain.weightPercent / 100);
      ratedWeightSum += domain.weightPercent;
    }

    return {
      domainKey: domain.key,
      title: domain.title,
      weightPercent: domain.weightPercent,
      ratedCount,
      totalCount: domainIndicators.length,
      averageLevel,
      domainScore100,
      weightedContribution,
    };
  });

  const coveragePercent =
    totalIndicators > 0 ? Math.round((ratedIndicators / totalIndicators) * 10000) / 100 : 0;
  const isComplete = ratedIndicators === totalIndicators && totalIndicators > 0;
  const provisionalScore100 =
    ratedWeightSum > 0 ? Math.round(((weightedSum / (ratedWeightSum / 100))) * 100) / 100 : null;
  const score100 = isComplete ? Math.round(weightedSum * 100) / 100 : null;
  const compliance8 = evaluateEtecCompliance8(input.compliance8);

  return {
    trackKey: input.trackKey,
    frameworkVersionId: ETEC_2026_ED2_FRAMEWORK_ID,
    totalIndicators,
    ratedIndicators,
    coveragePercent,
    isComplete,
    score100,
    provisionalScore100,
    estimatedBandAr: resolveEtecBandLabel(score100),
    provisionalBandAr: resolveEtecBandLabel(provisionalScore100),
    domainBreakdown,
    compliance8,
    disclaimerAr:
      "تقدير جاهزية مدرسي داخلي استرشادي من 100 مبني على الشواهد والمبررات الموثقة، ولا يُعد بديلًا عن قرار الاعتماد الخارجي الرسمي الصادر من هيئة تقويم التعليم والتدريب (منصة تميز).",
  };
}

export type EtecDeltaCycleInput = {
  cycleLabel: string;
  frameworkVersionId: string;
  trackKey?: Etec2026TrackKey;
  schoolCategory?: SelfEvaluationSchoolCategory;
  assessments: Readonly<
    Record<
      string,
      | {
          level: SelfEvaluationLevel | null;
          rationale?: string;
        }
      | undefined
    >
  >;
};

export type EtecIndicatorDeltaStatus =
  | "improved"
  | "declined"
  | "unchanged"
  | "newly_rated"
  | "unrated"
  | "added_in_new_version"
  | "only_in_previous_version";

export type EtecIndicatorDeltaItem = {
  indicatorKey: string;
  domainKey: SelfEvaluationDomainKey;
  title: string;
  previousLevel: SelfEvaluationLevel | null;
  currentLevel: SelfEvaluationLevel | null;
  deltaLevel: number | null;
  status: EtecIndicatorDeltaStatus;
};

export type EtecDeltaResult = {
  previousCycleLabel: string;
  currentCycleLabel: string;
  previousFrameworkVersionId: string;
  currentFrameworkVersionId: string;
  historicalDenominatorPreserved: true;
  previousIndicatorCount: number;
  currentIndicatorCount: number;
  sharedIndicatorCount: number;
  previousScore100: number | null;
  currentScore100: number | null;
  deltaScore100: number | null;
  improvedKeys: string[];
  declinedKeys: string[];
  unchangedKeys: string[];
  addedInTargetKeys: string[];
  onlyInPreviousKeys: string[];
  domainDeltas: Array<{
    domainKey: SelfEvaluationDomainKey;
    title: string;
    previousAverageLevel: number | null;
    currentAverageLevel: number | null;
    deltaAverageLevel: number | null;
  }>;
  items: EtecIndicatorDeltaItem[];
};

function resolveCycleIndicatorsForDelta(
  cycle: EtecDeltaCycleInput,
): readonly { key: string; domainKey: SelfEvaluationDomainKey; title: string }[] {
  if (cycle.trackKey && cycle.trackKey in ETEC_2026_ED2_TRACKS) {
    return ETEC_2026_ED2_TRACKS[cycle.trackKey].indicators;
  }
  const cat = cycle.schoolCategory ?? "government";
  return getApplicableIndicators(cat);
}

function computeCycleWeightedAverageScore100(
  indicators: readonly { key: string; domainKey: SelfEvaluationDomainKey }[],
  assessments: EtecDeltaCycleInput["assessments"],
): number | null {
  let weightedSum = 0;
  let weightCovered = 0;
  for (const domain of SELF_EVALUATION_DOMAINS) {
    const domInds = indicators.filter(i => i.domainKey === domain.key);
    let sum = 0;
    let count = 0;
    for (const ind of domInds) {
      const a = assessments[ind.key];
      if (a && isValidLevel(a.level)) {
        sum += a.level;
        count += 1;
      }
    }
    if (count > 0) {
      const domPct = ((sum / count) / 4) * 100;
      weightedSum += domPct * (domain.weightPercent / 100);
      weightCovered += domain.weightPercent;
    }
  }
  if (weightCovered === 0) return null;
  return Math.round((weightedSum / (weightCovered / 100)) * 100) / 100;
}

export function computeEtecDelta(
  previousCycle: EtecDeltaCycleInput,
  currentCycle: EtecDeltaCycleInput,
): EtecDeltaResult {
  const prevIndicators = resolveCycleIndicatorsForDelta(previousCycle);
  const currIndicators = resolveCycleIndicatorsForDelta(currentCycle);
  const prevMap = new Map(prevIndicators.map(i => [i.key, i]));
  const currMap = new Map(currIndicators.map(i => [i.key, i]));

  const items: EtecIndicatorDeltaItem[] = [];
  const improvedKeys: string[] = [];
  const declinedKeys: string[] = [];
  const unchangedKeys: string[] = [];
  const addedInTargetKeys: string[] = [];
  const onlyInPreviousKeys: string[] = [];
  let sharedIndicatorCount = 0;

  for (const currInd of currIndicators) {
    const prevInd = prevMap.get(currInd.key);
    const currLevel = isValidLevel(currentCycle.assessments[currInd.key]?.level)
      ? currentCycle.assessments[currInd.key]!.level!
      : null;

    if (!prevInd) {
      addedInTargetKeys.push(currInd.key);
      items.push({
        indicatorKey: currInd.key,
        domainKey: currInd.domainKey,
        title: currInd.title,
        previousLevel: null,
        currentLevel: currLevel,
        deltaLevel: null,
        status: "added_in_new_version",
      });
      continue;
    }

    sharedIndicatorCount += 1;
    const prevLevel = isValidLevel(previousCycle.assessments[currInd.key]?.level)
      ? previousCycle.assessments[currInd.key]!.level!
      : null;
    const deltaLevel =
      prevLevel !== null && currLevel !== null ? currLevel - prevLevel : null;

    let status: EtecIndicatorDeltaStatus;
    if (prevLevel !== null && currLevel !== null) {
      if (deltaLevel! > 0) {
        status = "improved";
        improvedKeys.push(currInd.key);
      } else if (deltaLevel! < 0) {
        status = "declined";
        declinedKeys.push(currInd.key);
      } else {
        status = "unchanged";
        unchangedKeys.push(currInd.key);
      }
    } else if (prevLevel === null && currLevel !== null) {
      status = "newly_rated";
    } else {
      status = "unrated";
    }

    items.push({
      indicatorKey: currInd.key,
      domainKey: currInd.domainKey,
      title: currInd.title,
      previousLevel: prevLevel,
      currentLevel: currLevel,
      deltaLevel,
      status,
    });
  }

  for (const prevInd of prevIndicators) {
    if (currMap.has(prevInd.key)) continue;
    onlyInPreviousKeys.push(prevInd.key);
    const prevLevel = isValidLevel(previousCycle.assessments[prevInd.key]?.level)
      ? previousCycle.assessments[prevInd.key]!.level!
      : null;
    items.push({
      indicatorKey: prevInd.key,
      domainKey: prevInd.domainKey,
      title: prevInd.title,
      previousLevel: prevLevel,
      currentLevel: null,
      deltaLevel: null,
      status: "only_in_previous_version",
    });
  }

  const domainDeltas = SELF_EVALUATION_DOMAINS.map(domain => {
    const prevDom = prevIndicators.filter(i => i.domainKey === domain.key);
    const currDom = currIndicators.filter(i => i.domainKey === domain.key);
    const prevVals = prevDom
      .map(i => previousCycle.assessments[i.key]?.level)
      .filter((v): v is SelfEvaluationLevel => isValidLevel(v));
    const currVals = currDom
      .map(i => currentCycle.assessments[i.key]?.level)
      .filter((v): v is SelfEvaluationLevel => isValidLevel(v));
    const previousAverageLevel =
      prevVals.length > 0
        ? Math.round((prevVals.reduce((s, v) => s + v, 0) / prevVals.length) * 100) / 100
        : null;
    const currentAverageLevel =
      currVals.length > 0
        ? Math.round((currVals.reduce((s, v) => s + v, 0) / currVals.length) * 100) / 100
        : null;
    const deltaAverageLevel =
      previousAverageLevel !== null && currentAverageLevel !== null
        ? Math.round((currentAverageLevel - previousAverageLevel) * 100) / 100
        : null;
    return {
      domainKey: domain.key,
      title: domain.title,
      previousAverageLevel,
      currentAverageLevel,
      deltaAverageLevel,
    };
  });

  const previousScore100 = computeCycleWeightedAverageScore100(
    prevIndicators,
    previousCycle.assessments,
  );
  const currentScore100 = computeCycleWeightedAverageScore100(
    currIndicators,
    currentCycle.assessments,
  );
  const deltaScore100 =
    previousScore100 !== null && currentScore100 !== null
      ? Math.round((currentScore100 - previousScore100) * 100) / 100
      : null;

  return {
    previousCycleLabel: previousCycle.cycleLabel,
    currentCycleLabel: currentCycle.cycleLabel,
    previousFrameworkVersionId: previousCycle.frameworkVersionId,
    currentFrameworkVersionId: currentCycle.frameworkVersionId,
    historicalDenominatorPreserved: true,
    previousIndicatorCount: prevIndicators.length,
    currentIndicatorCount: currIndicators.length,
    sharedIndicatorCount,
    previousScore100,
    currentScore100,
    deltaScore100,
    improvedKeys,
    declinedKeys,
    unchangedKeys,
    addedInTargetKeys,
    onlyInPreviousKeys,
    domainDeltas,
    items,
  };
}

export type AlternativePlanPriority = "critical" | "high" | "medium";

export type AlternativeImprovementPlanItem = {
  id: string;
  indicatorKey: string;
  indicatorTitle: string;
  domainKey: SelfEvaluationDomainKey;
  priority: AlternativePlanPriority;
  triggerType: "declined_indicator" | "missed_action_target" | "stagnant_low_level" | "compliance_gap";
  triggerReasonAr: string;
  recommendedInterventionAr: string;
  escalationOwnerRoleAr: string;
  suggestedHorizonWeeks: 4 | 6 | 8;
  verificationMethodAr: string;
  requiresPrincipalSignoff: boolean;
};

export type AlternativeImprovementPlanResult = {
  planTitleAr: string;
  trackKey: Etec2026TrackKey;
  generatedAt: string;
  items: AlternativeImprovementPlanItem[];
  summary: {
    totalItems: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
  };
};

export function computeAlternativeImprovementPlan(input: {
  trackKey: Etec2026TrackKey;
  assessments: Readonly<
    Record<
      string,
      | {
          level: SelfEvaluationLevel | null;
          rationale?: string;
        }
      | undefined
    >
  >;
  improvementActions?: readonly Pick<
    ImprovementAction,
    "id" | "indicatorKey" | "goal" | "action" | "status" | "baseline" | "target" | "postMeasure"
  >[];
  delta?: EtecDeltaResult | null;
  compliance8?: Readonly<Record<string, EtecCompliance8InputEntry | undefined>> | null;
}): AlternativeImprovementPlanResult {
  const track = ETEC_2026_ED2_TRACKS[input.trackKey];
  const indicatorByKey = new Map(track.indicators.map(ind => [ind.key, ind]));
  const items: AlternativeImprovementPlanItem[] = [];
  const seenKeys = new Set<string>();

  const pushItem = (item: AlternativeImprovementPlanItem) => {
    const dedupeKey = `${item.triggerType}:${item.indicatorKey}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    items.push(item);
  };

  // 1. Compliance-8 gaps -> critical priority
  if (input.compliance8) {
    const compSummary = evaluateEtecCompliance8(input.compliance8);
    for (const comp of compSummary.items) {
      if (comp.status === "met") continue;
      const def = ETEC_COMPLIANCE_8.find(c => c.key === comp.key)!;
      const linkedIndKey = def.linkedIndicatorKeys[0] ?? "1-5-1-1";
      const linkedInd = indicatorByKey.get(linkedIndKey);
      pushItem({
        id: `alt-comp-${comp.key}`,
        indicatorKey: comp.key,
        indicatorTitle: def.titleAr,
        domainKey: linkedInd?.domainKey ?? "administration",
        priority: comp.status === "not_met" ? "critical" : "high",
        triggerType: "compliance_gap",
        triggerReasonAr:
          comp.status === "not_met"
            ? `فجوة التزام إلزامية في ملف الالتزام الـ 8 (${def.titleAr})`
            : `استيفاء جزئي لبند ملف الالتزام الـ 8 (${def.titleAr}) يتطلب استكمال الشاهد`,
        recommendedInterventionAr: `تفعيل مسار تصحيحي فوري لاستيفاء متطلبات «${def.titleAr}» وتوثيق الشواهد المطلوبة: ${def.requiredEvidenceHintAr}`,
        escalationOwnerRoleAr: "مدير المدرسة ولجنة التميز والجودة",
        suggestedHorizonWeeks: 4,
        verificationMethodAr: "مراجعة شاهد التنفيذ واعتماد الإغلاق من مدير المدرسة",
        requiresPrincipalSignoff: true,
      });
    }
  }

  // 2. Missed or extended original improvement actions
  for (const act of input.improvementActions ?? []) {
    const missedTarget =
      typeof act.target === "number" &&
      typeof act.postMeasure === "number" &&
      act.postMeasure < act.target;
    const isExtended = act.status === "extended";
    if (!missedTarget && !isExtended) continue;
    const ind = indicatorByKey.get(act.indicatorKey);
    pushItem({
      id: `alt-act-${act.id}`,
      indicatorKey: act.indicatorKey,
      indicatorTitle: ind?.title ?? act.goal,
      domainKey: ind?.domainKey ?? "teaching_learning",
      priority: missedTarget ? "critical" : "high",
      triggerType: "missed_action_target",
      triggerReasonAr: missedTarget
        ? `تعثر تحقيق المستهدف في الخطة الأصلية (القياس البعدي ${act.postMeasure} أقل من المستهدف ${act.target})`
        : `تمديد إجراء التحسين الأصلي «${act.goal}» دون إغلاق ناجح`,
      recommendedInterventionAr: `اعتماد إجراء بديل مركّز بدعم إشرافي مباشر وتجزئة المستهدف لمرحلتين مع قياس تتبّعي مرحلي لمعالجة: ${act.goal}`,
      escalationOwnerRoleAr: "وكيل المدرسة ورئيس لجنة التحسين",
      suggestedHorizonWeeks: 6,
      verificationMethodAr: "قياس قبلي/بعدي موثّق عبر أداة التحليل (DIAG-PAIR) ودليل تنفيذ فعلي",
      requiresPrincipalSignoff: true,
    });
  }

  // 3. Declined indicators compared to previous cycle
  if (input.delta) {
    for (const key of input.delta.declinedKeys) {
      const ind = indicatorByKey.get(key);
      const deltaRow = input.delta.items.find(i => i.indicatorKey === key);
      pushItem({
        id: `alt-decline-${key}`,
        indicatorKey: key,
        indicatorTitle: ind?.title ?? deltaRow?.title ?? key,
        domainKey: ind?.domainKey ?? deltaRow?.domainKey ?? "administration",
        priority: (deltaRow?.currentLevel ?? 2) <= 1 ? "critical" : "high",
        triggerType: "declined_indicator",
        triggerReasonAr: `تراجع مستوى المؤشر من المستوى ${deltaRow?.previousLevel ?? "—"} إلى المستوى ${deltaRow?.currentLevel ?? "—"} مقارنة بالدورة السابقة`,
        recommendedInterventionAr: `إعادة تشخيص أسباب التراجع في المؤشر (${key}) وتكليف فريق تدخل بديل مع متابعة أسبوعية وتوفير شواهد: ${ind?.suggestedEvidenceHint ?? "شواهد تنفيذ وأثر موثقة"}`,
        escalationOwnerRoleAr: "لجنة التميز والجودة ووكيل المجال",
        suggestedHorizonWeeks: 6,
        verificationMethodAr: "تقرير أثر بعدي ومقارنة دورية على نفس المؤشر",
        requiresPrincipalSignoff: true,
      });
    }
  }

  // 4. Stagnant low-level indicators (level 1 or 2)
  for (const ind of track.indicators) {
    const assessment = input.assessments[ind.key];
    const level = assessment?.level ?? null;
    if (level !== 1 && level !== 2) continue;
    pushItem({
      id: `alt-low-${ind.key}`,
      indicatorKey: ind.key,
      indicatorTitle: ind.title,
      domainKey: ind.domainKey,
      priority: level === 1 ? "high" : "medium",
      triggerType: "stagnant_low_level",
      triggerReasonAr:
        level === 1
          ? `المؤشر في مستوى التهيئة (1 من 4) ويحتاج خطة تدخل بديلة مكثفة`
          : `المؤشر في مستوى الانطلاق (2 من 4) ويحتاج تدخلًا منظمًا للانتقال إلى التقدم`,
      recommendedInterventionAr: `تنفيذ مبادرة تحسين بديلة ومزمنة لمعالجة فجوة المؤشر (${ind.code}) وتوثيق: ${ind.suggestedEvidenceHint}`,
      escalationOwnerRoleAr: "عضو لجنة التقويم الذاتي المختص بالمجال",
      suggestedHorizonWeeks: level === 1 ? 6 : 8,
      verificationMethodAr: "مراجعة شواهد التنفيذ الدورية واعتماد المراجع الداخلي",
      requiresPrincipalSignoff: level === 1,
    });
  }

  const priorityRank: Record<AlternativePlanPriority, number> = {
    critical: 0,
    high: 1,
    medium: 2,
  };
  items.sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]);

  return {
    planTitleAr: `الخطة البديلة للتدخل التحسيني — ${track.schoolTypeLabelAr}`,
    trackKey: input.trackKey,
    generatedAt: new Date().toISOString(),
    items,
    summary: {
      totalItems: items.length,
      criticalCount: items.filter(i => i.priority === "critical").length,
      highCount: items.filter(i => i.priority === "high").length,
      mediumCount: items.filter(i => i.priority === "medium").length,
    },
  };
}


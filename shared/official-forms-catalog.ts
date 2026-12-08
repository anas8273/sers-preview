export type OfficialFormRole =
  | "teacher"
  | "principal"
  | "vice-principal"
  | "counselor"
  | "activity"
  | "health"
  | "lab-lrc"
  | "kg"
  | "special-ed";

export const OFFICIAL_FORM_ROLES: ReadonlyArray<{ id: OfficialFormRole; label: string }> = [
  { id: "teacher", label: "معلم / معلمة" },
  { id: "principal", label: "مدير المدرسة" },
  { id: "vice-principal", label: "وكيل المدرسة" },
  { id: "counselor", label: "موجه طلابي" },
  { id: "activity", label: "رائد النشاط" },
  { id: "health", label: "الموجه الصحي" },
  { id: "lab-lrc", label: "المختبر ومصادر التعلم" },
  { id: "kg", label: "رياض الأطفال" },
  { id: "special-ed", label: "التربية الخاصة" },
] as const;

export type OfficialFormCategory =
  | "reports"
  | "teaching"
  | "records"
  | "counseling-safety"
  | "leadership-admin"
  | "specialist"
  | "covers-letters";

export const OFFICIAL_FORM_CATEGORIES: ReadonlyArray<{ id: OfficialFormCategory; label: string }> = [
  { id: "reports", label: "التقارير والتغطيات" },
  { id: "teaching", label: "التدريس والزيارات والمهني" },
  { id: "records", label: "السجلات والمتابعة" },
  { id: "counseling-safety", label: "التوجيه والصحة والسلامة" },
  { id: "leadership-admin", label: "القيادة والإدارة والميزانية" },
  { id: "specialist", label: "الطفولة والموهبة والتربية الخاصة والمختبر" },
  { id: "covers-letters", label: "الأغلفة والفواصل والخطابات" },
] as const;

export type OfficialFormLayout =
  | "compact-1page"
  | "photo-grid-2"
  | "photo-grid-4"
  | "photo-appendix-6"
  | "cover";

export type OfficialA4ThemeId =
  | "moe-teal"
  | "vision-emerald"
  | "royal-navy"
  | "classic-charcoal"
  | "national-gold"
  | "modern-violet";

export interface OfficialA4Theme {
  id: OfficialA4ThemeId;
  label: string;
  primary: string;
  primaryDark: string;
  softBg: string;
  border: string;
  accentText: string;
}

export const OFFICIAL_A4_THEMES: ReadonlyArray<OfficialA4Theme> = [
  {
    id: "moe-teal",
    label: "أخضر وزارة التعليم",
    primary: "#0D6E6E",
    primaryDark: "#0B4F4F",
    softBg: "#F0FDFA",
    border: "#99F6E4",
    accentText: "#115E59",
  },
  {
    id: "vision-emerald",
    label: "أخضر رؤية 2030",
    primary: "#047857",
    primaryDark: "#065F46",
    softBg: "#ECFDF5",
    border: "#A7F3D0",
    accentText: "#065F46",
  },
  {
    id: "royal-navy",
    label: "كحلي ملكي",
    primary: "#1E3A5F",
    primaryDark: "#0F294A",
    softBg: "#EFF6FF",
    border: "#BFDBFE",
    accentText: "#1E3A8A",
  },
  {
    id: "classic-charcoal",
    label: "رمادي كلاسيكي",
    primary: "#334155",
    primaryDark: "#1E293B",
    softBg: "#F8FAFC",
    border: "#CBD5E1",
    accentText: "#1E293B",
  },
  {
    id: "national-gold",
    label: "ذهبي وطني",
    primary: "#92600A",
    primaryDark: "#78350F",
    softBg: "#FFFBEB",
    border: "#FDE68A",
    accentText: "#78350F",
  },
  {
    id: "modern-violet",
    label: "بنفسجي عصري",
    primary: "#5B21B6",
    primaryDark: "#4C1D95",
    softBg: "#F5F3FF",
    border: "#DDD6FE",
    accentText: "#4C1D95",
  },
] as const;

export interface OfficialFormField {
  key: string;
  label: string;
  placeholder: string;
  defaultValue?: string;
  type?: "text" | "date" | "select";
  options?: readonly string[];
  rows?: number;
}

export interface OfficialFormSigner {
  roleTitle: string;
  name: string;
}

export interface OfficialFormDefinition {
  slug: string;
  code: string;
  title: string;
  category: OfficialFormCategory;
  roles: readonly OfficialFormRole[];
  description: string;
  defaultLayout: OfficialFormLayout;
  metaFields: readonly OfficialFormField[];
  contentFields: readonly OfficialFormField[];
  defaultSigners: readonly OfficialFormSigner[];
  photoSlots: 0 | 2 | 4 | 6;
  supportsQr: true;
  cloudTemplateId?: string;
}

export const OFFICIAL_FORMS_CATALOG: readonly OfficialFormDefinition[] = [
  // ═══ 1. التقارير والتغطيات ═══
  {
    slug: "program-execution-report",
    code: "MOE-RPT-01",
    title: "تقرير تنفيذ برنامج / نشاط مدرسي",
    category: "reports",
    roles: ["teacher", "principal", "vice-principal", "activity", "counselor"],
    description: "نموذج رسمي موحّد لتوثيق تنفيذ البرامج والفعاليات المدرسية في صفحة A4 واحدة مع شواهد مصوّرة ورمز QR.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "program-report",
    metaFields: [
      { key: "programName", label: "اسم البرنامج / الفعالية", placeholder: "مثال: برنامج القراءة الإثرائية" },
      { key: "domain", label: "المجال", placeholder: "ثقافي / علمي / تطوعي / مهني" },
      { key: "executionDate", label: "تاريخ التنفيذ", placeholder: "1447/06/15 هـ" },
      { key: "duration", label: "مدة التنفيذ", placeholder: "يوم واحد / أسبوع" },
      { key: "targetGroup", label: "الفئة المستهدفة", placeholder: "طلاب الصفوف العليا" },
      { key: "beneficiariesCount", label: "عدد المستفيدين", placeholder: "85 طالباً" },
      { key: "location", label: "مكان التنفيذ", placeholder: "مصادر التعلم / ساحة المدرسة" },
      { key: "executor", label: "المنفذ / الجهة المنفذة", placeholder: "اسم المعلم أو رائد النشاط" },
    ],
    contentFields: [
      { key: "objectives", label: "أهداف البرنامج", placeholder: "1- تنمية مهارات الفهم القرائي...\n2- تعزيز الدافعية للتعلم...", rows: 3 },
      { key: "procedures", label: "آلية وخطوات التنفيذ", placeholder: "تم الإعلان المسبق وتجهيز المواد وتنفيذ الأنشطة التفاعلية...", rows: 3 },
      { key: "outcomes", label: "النتائج ومؤشرات الأثر والتوصيات", placeholder: "تحسّن مستوى المشاركة بنسبة عالية مع التوصية بالاستمرار شهرياً.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "معد التقرير", name: "" },
      { roleTitle: "رائد النشاط / المنسق", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "program-coverage-1photo",
    code: "MOE-RPT-02",
    title: "تغطية برنامج / فعالية (صورة رئيسية واحدة)",
    category: "reports",
    roles: ["teacher", "activity", "principal"],
    description: "نموذج تغطية مختصر وعالي التركيز لفعالية مدرسية بصورة شاهد رئيسية وبيانات موجزة في صفحة A4 واحدة.",
    defaultLayout: "compact-1page",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "program-report",
    metaFields: [
      { key: "eventTitle", label: "عنوان التغطية", placeholder: "تفعيل الأسبوع المهني" },
      { key: "executionDate", label: "تاريخ التنفيذ", placeholder: "1447/07/04 هـ" },
      { key: "targetGroup", label: "الفئة المستهدفة", placeholder: "جميع طلاب المدرسة" },
      { key: "executor", label: "المشرف على التنفيذ", placeholder: "الاسم الثلاثي" },
    ],
    contentFields: [
      { key: "summary", label: "نبذة مختصرة عن التغطية", placeholder: "نفّذت المدرسة الفعالية وسط تفاعل متميز من الطلاب والمعلمين...", rows: 4 },
      { key: "highlights", label: "أبرز المنجزات والتوصيات", placeholder: "مشاركة فاعلة وتوثيق إلكتروني كامل للشواهد.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "المنفذ", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "program-coverage-4photos",
    code: "MOE-RPT-03",
    title: "تغطية برنامج مصوّرة (شبكة 4 شواهد في صفحة واحدة)",
    category: "reports",
    roles: ["teacher", "activity", "principal", "vice-principal"],
    description: "تقرير توثيق مرئي مكثف يضم جدول البيانات الأساسية مع شبكة 2×2 لـ 4 صور شواهد ورمز QR في صفحة A4 واحدة.",
    defaultLayout: "photo-grid-4",
    photoSlots: 4,
    supportsQr: true,
    cloudTemplateId: "program-report",
    metaFields: [
      { key: "programName", label: "اسم البرنامج", placeholder: "مبادرة بيئتنا مسؤوليتنا" },
      { key: "executionDate", label: "التاريخ", placeholder: "1447/07/12 هـ" },
      { key: "targetGroup", label: "المستفيدون", placeholder: "طلاب المرحلة الابتدائية" },
      { key: "executor", label: "المنفذ", placeholder: "اسم المنفذ" },
    ],
    contentFields: [
      { key: "brief", label: "وصف التنفيذ والأثر", placeholder: "تضمنت الفعالية أركاناً تطبيقية ومسابقات طلابية موثّقة في الشواهد أدناه.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "معد التقرير", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "evidence-photo-appendix-6",
    code: "MOE-RPT-04",
    title: "ملحق شواهد مصوّرة (6 صور منظّمة A4)",
    category: "reports",
    roles: ["teacher", "principal", "vice-principal", "activity", "counselor"],
    description: "صفحة ملحق رسمية لعرض 6 صور شواهد متناسقة بترتيب 2×3 مع وصف كل صورة ورابط QR للألبوم الكامل.",
    defaultLayout: "photo-appendix-6",
    photoSlots: 6,
    supportsQr: true,
    cloudTemplateId: "custom",
    metaFields: [
      { key: "appendixTitle", label: "عنوان الملحق", placeholder: "ملحق شواهد الأداء الوظيفي - المعيار الثالث" },
      { key: "referenceReport", label: "تابع لتقرير / ملف", placeholder: "ملف شواهد الفصل الدراسي الثاني" },
      { key: "date", label: "التاريخ", placeholder: "1447/08/01 هـ" },
      { key: "owner", label: "صاحب الملف", placeholder: "اسم المعلم / الموظف" },
    ],
    contentFields: [
      { key: "notes", label: "ملاحظات توثيقية", placeholder: "جميع الصور موثّقة ومرتبطة بالشواهد الرقمية عبر رمز QR أدناه.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "صاحب الشواهد", name: "" },
      { roleTitle: "اعتماد مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "school-initiative-report",
    code: "MOE-RPT-05",
    title: "تقرير مبادرة مدرسية / مجتمعية",
    category: "reports",
    roles: ["teacher", "principal", "activity", "counselor"],
    description: "نموذج توثيق المبادرات التربوية والمجتمعية متضمناً فكرة المبادرة، الشركاء، مؤشرات الأداء، والأثر القابل للقياس.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "initiative-report",
    metaFields: [
      { key: "initiativeName", label: "اسم المبادرة", placeholder: "مبادرة نافس للتميّز العلمي" },
      { key: "owner", label: "صاحب المبادرة", placeholder: "الاسم والتخصص" },
      { key: "launchDate", label: "تاريخ الإطلاق", placeholder: "1447/05/10 هـ" },
      { key: "partners", label: "الجهات الشريكة", placeholder: "الأسرة / الشراكة المجتمعية" },
      { key: "beneficiaries", label: "المستفيدون", placeholder: "طلاب الصف السادس" },
      { key: "kpi", label: "مؤشر الأثر المستهدف", placeholder: "رفع متوسط الإتقان بنسبة 20%" },
    ],
    contentFields: [
      { key: "rationale", label: "مبررات المبادرة وفكرتها", placeholder: "بناءً على تحليل نتائج الاختبارات التشخيصية...", rows: 3 },
      { key: "implementation", label: "مراحل التنفيذ والأنشطة", placeholder: "المرحلة الأولى: التشخيص، الثانية: التدريب، الثالثة: القياس البعدي.", rows: 3 },
      { key: "impact", label: "النتائج المتحققة والاستدامة", placeholder: "ارتفعت نسبة الإتقان وتحسنت دافعية الطلاب بشكل ملموس.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "صاحب المبادرة", name: "" },
      { roleTitle: "منسق المبادرات", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "weekly-term-achievement-report",
    code: "MOE-RPT-06",
    title: "تقرير إنجاز أسبوعي / فصلي",
    category: "reports",
    roles: ["teacher", "principal", "vice-principal", "counselor", "activity"],
    description: "ملخص دوري رسمي لأهم المنجزات التعليمية والإدارية والتحديات وخطط التحسين للفترة القادمة.",
    defaultLayout: "compact-1page",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "educational-report",
    metaFields: [
      { key: "period", label: "الفترة الزمنية", placeholder: "الأسبوع الخامس / الفصل الدراسي الثاني" },
      { key: "department", label: "القسم / التخصص", placeholder: "الرياضيات / الشؤون التعليمية" },
      { key: "preparer", label: "معد التقرير", placeholder: "الاسم الكامل" },
      { key: "date", label: "تاريخ الرفع", placeholder: "1447/07/20 هـ" },
    ],
    contentFields: [
      { key: "achievements", label: "أبرز المنجزات المحققة", placeholder: "1- استكمال الخطة الدراسية بنسبة 100%...\n2- تنفيذ اختبار تشخيصي وتحليل نتائجه...", rows: 4 },
      { key: "challenges", label: "التحديات والحلول المنفّذة", placeholder: "تفاوت مستويات الإتقان وتمت معالجته بمجموعات دعم مخصّصة.", rows: 3 },
      { key: "nextSteps", label: "الأولويات للفترة القادمة", placeholder: "استكمال خطط نافس ورفع تقارير الأثر البعدي.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "معد التقرير", name: "" },
      { roleTitle: "وكيل الشؤون التعليمية", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "parent-interaction-report",
    code: "MOE-RPT-07",
    title: "تقرير التواصل والتفاعل مع أولياء الأمور",
    category: "reports",
    roles: ["teacher", "counselor", "principal", "vice-principal"],
    description: "توثيق رسمي لمجالس الآباء/الأمهات وقنوات التواصل الأسري وأثرها في رفع التحصيل والانضباط (شاهد أداء وظيفي أساسي).",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "educational-report",
    metaFields: [
      { key: "channel", label: "وسيلة التواصل", placeholder: "اجتماع حضوري / منصة مدرستي / تقارير دورية" },
      { key: "date", label: "التاريخ / الفترة", placeholder: "1447/06/25 هـ" },
      { key: "participantsCount", label: "عدد أولياء الأمور المشاركين", placeholder: "42 ولي أمر" },
      { key: "grade", label: "الصف / المرحلة", placeholder: "الصف الرابع الابتدائي" },
    ],
    contentFields: [
      { key: "topics", label: "محاور التواصل والمناقشة", placeholder: "مستوى التحصيل، خطط الدعم المنزلي، والانضباط المدرسي.", rows: 3 },
      { key: "impact", label: "أثر التواصل على تعلم الطلاب", placeholder: "تحسّن متابعة الواجبات وانخفاض ملحوظ في حالات التأخر.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "المعلم / الموجه الطلابي", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "national-international-day-report",
    code: "MOE-RPT-08",
    title: "تقرير تفعيل يوم وطني / يوم عالمي",
    category: "reports",
    roles: ["activity", "teacher", "principal"],
    description: "توثيق فعاليات اليوم الوطني، يوم التأسيس، يوم العلم، يوم المعلم، والأيام العالمية المعتمدة في التقويم المدرسي.",
    defaultLayout: "photo-grid-4",
    photoSlots: 4,
    supportsQr: true,
    cloudTemplateId: "program-report",
    metaFields: [
      { key: "occasionName", label: "اسم المناسبة", placeholder: "يوم التأسيس السعودي / اليوم العالمي للغة العربية" },
      { key: "date", label: "تاريخ التفعيل", placeholder: "1447/08/22 هـ" },
      { key: "audience", label: "المشاركون والمستفيدون", placeholder: "جميع منسوبي وطلاب المدرسة" },
      { key: "coordinator", label: "منسق الفعالية", placeholder: "رائد النشاط" },
    ],
    contentFields: [
      { key: "activities", label: "الفعاليات والأنشطة المنفّذة", placeholder: "إذاعة صباحية، معرض فني، مسابقات ثقافية، وركن تعريفي.", rows: 3 },
      { key: "outcomes", label: "أبرز المخرجات التربوية والوطنية", placeholder: "تعزيز الانتماء الوطني والاعتزاز بالهوية السعودية.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "رائد النشاط", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },

  // ═══ 2. التدريس والزيارات والمهني ═══
  {
    slug: "teaching-strategy-brief",
    code: "MOE-TCH-01",
    title: "تقرير تطبيق استراتيجية تدريس حديثة",
    category: "teaching",
    roles: ["teacher"],
    description: "إيجاز رسمي لتوثيق تطبيق استراتيجية تعلم نشط (التعلم التعاوني، الصف المقلوب، KWL، العصف الذهني) مع قياس الأثر.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "strategy-report",
    metaFields: [
      { key: "strategyName", label: "اسم الاستراتيجية", placeholder: "التعلم التعاوني / الصف المقلوب / فكّر زاوج شارك" },
      { key: "subject", label: "المادة الدراسية", placeholder: "العلوم" },
      { key: "lessonTitle", label: "عنوان الدرس", placeholder: "الخلية النباتية والحيوانية" },
      { key: "grade", label: "الصف / الشعبة", placeholder: "السادس أ" },
      { key: "date", label: "تاريخ التطبيق", placeholder: "1447/06/18 هـ" },
      { key: "teacherName", label: "اسم المعلم", placeholder: "الاسم الكامل" },
    ],
    contentFields: [
      { key: "objectives", label: "أهداف توظيف الاستراتيجية", placeholder: "تفعيل دور المتعلم وتنمية مهارات التفكير العليا والعمل الجماعي.", rows: 2 },
      { key: "steps", label: "آلية التطبيق داخل الصف", placeholder: "توزيع المهام على المجموعات وتوظيف بطاقات النشاط والتقويم البنائي.", rows: 3 },
      { key: "impact", label: "الأثر على نواتج التعلم", placeholder: "ارتفاع نسبة المشاركة الصفية وتحسّن نتائج التقويم الختامي.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "معلم المادة", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "peer-exchange-visit",
    code: "MOE-TCH-02",
    title: "تقرير تبادل الزيارات الصفية بين المعلمين",
    category: "teaching",
    roles: ["teacher", "principal", "vice-principal"],
    description: "استمارة رسمية لتوثيق الزيارات الصفية التبادلية ونقل الخبرات التدريسية وممارسات إدارة الصف.",
    defaultLayout: "compact-1page",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "visit-report",
    metaFields: [
      { key: "visitorName", label: "المعلم الزائر", placeholder: "الاسم والتخصص" },
      { key: "hostName", label: "المعلم المُزار", placeholder: "الاسم والتخصص" },
      { key: "subject", label: "المادة وعنوان الدرس", placeholder: "الرياضيات — الكسور المتكافئة" },
      { key: "grade", label: "الصف / الحصة", placeholder: "الخامس / الحصة الثالثة" },
      { key: "visitDate", label: "تاريخ الزيارة", placeholder: "1447/07/09 هـ" },
      { key: "focusArea", label: "محور التبادل المستهدف", placeholder: "التقويم البنائي والتمايز الصفي" },
    ],
    contentFields: [
      { key: "strengths", label: "أبرز الممارسات التدريسية المتميزة", placeholder: "توظيف ممتاز للوسائل البصرية وإدارة وقت الحصة بكفاءة عالية.", rows: 3 },
      { key: "transferredIdeas", label: "الخبرات المكتسبة والقابلة للنقل", placeholder: "تطبيق بطاقة الخروج الرقمية في نهاية الحصة للتحقق من الفهم.", rows: 3 },
      { key: "recommendations", label: "مقترحات تطويرية", placeholder: "توسيع دائرة الزيارات لتشمل معلمي الصفوف الأولية.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "المعلم الزائر", name: "" },
      { roleTitle: "المعلم المُزار", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "plc-minutes-official",
    code: "MOE-TCH-03",
    title: "محضر جلسة مجتمع تعلم مهني (PLC)",
    category: "teaching",
    roles: ["teacher", "principal", "vice-principal"],
    description: "محضر رسمي لجلسات مجتمعات التعلم المهنية يركّز على تحليل بيانات نافس ونواتج التعلم والتدخلات التدريسية.",
    defaultLayout: "compact-1page",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "plc-minutes",
    metaFields: [
      { key: "plcName", label: "اسم مجتمع التعلم", placeholder: "مجتمع تعلم الرياضيات والعلوم" },
      { key: "sessionNo", label: "رقم الجلسة", placeholder: "الجلسة الثالثة" },
      { key: "date", label: "تاريخ الجلسة", placeholder: "1447/07/14 هـ" },
      { key: "facilitator", label: "قائد / ميسّر المجتمع", placeholder: "الاسم الكامل" },
      { key: "focusSkill", label: "ناتج التعلم المستهدف", placeholder: "حل المسائل اللفظية متعددة الخطوات" },
      { key: "attendeesCount", label: "عدد الحاضرين", placeholder: "6 معلمين" },
    ],
    contentFields: [
      { key: "dataAnalysis", label: "تحليل بيانات الطلاب ومؤشرات نافس", placeholder: "أظهرت الاختبارات التشخيصية فجوة في مهارة استخراج المعطيات...", rows: 3 },
      { key: "interventions", label: "التدخلات التدريسية المتفق عليها", placeholder: "1- نمذجة استراتيجية أفهم وأخطط وأحل وأتحقق...\n2- أوراق عمل متدرجة...", rows: 3 },
      { key: "nextFollowUp", label: "موعد المتابعة ومؤشر النجاح", placeholder: "بعد أسبوعين عبر اختبار قصير موحّد لقياس نسبة التحسن.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "ميسّر المجتمع", name: "" },
      { roleTitle: "وكيل الشؤون التعليمية", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "lesson-study-report",
    code: "MOE-TCH-04",
    title: "تقرير مشروع بحث الدرس (Lesson Study)",
    category: "teaching",
    roles: ["teacher", "principal"],
    description: "توثيق دورة بحث الدرس الكاملة: الهدف البحثي بعيد المدى، تصميم الدرس، الملاحظة الصفية، والتطوير.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "lesson-study",
    metaFields: [
      { key: "topic", label: "موضوع بحث الدرس", placeholder: "تنمية التفكير الهندسي في حساب المساحات" },
      { key: "subject", label: "المادة والصف", placeholder: "الرياضيات — الأول المتوسط" },
      { key: "date", label: "تاريخ التنفيذ", placeholder: "1447/07/18 هـ" },
      { key: "team", label: "فريق بحث الدرس", placeholder: "أ. ... / أ. ... / أ. ..." },
    ],
    contentFields: [
      { key: "researchGoal", label: "الهدف البحثي طويل المدى", placeholder: "بناء متعلم مستقل قادر على الربط بين المفاهيم والواقع.", rows: 2 },
      { key: "designAndObs", label: "تصميم الدرس ونتائج الملاحظة الصفية", placeholder: "رُصد تفاعل الطلاب مع المهمة الاستقصائية وتنوع الحلول المبتكرة.", rows: 3 },
      { key: "revisions", label: "التعديلات المقترحة للدورة القادمة", placeholder: "إضافة سؤال تحدٍّ إثرائي للمجموعات الأسرع إنجازاً.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "منسق الفريق", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "action-research-summary",
    code: "MOE-TCH-05",
    title: "ملخص بحث إجرائي تربوي",
    category: "teaching",
    roles: ["teacher", "counselor"],
    description: "بطاقة توثيق بحث إجرائي في صفحة A4: تحديد المشكلة، الفرضيات، التدخل، أدوات القياس القبلي/البعدي، والنتائج.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "action-research",
    metaFields: [
      { key: "title", label: "عنوان البحث الإجرائي", placeholder: "أثر الخرائط المفاهيمية في رفع التحصيل الدراسي..." },
      { key: "researcher", label: "الباحث / المعلم", placeholder: "الاسم والتخصص" },
      { key: "sample", label: "عينة البحث", placeholder: "طلاب الصف الخامس (28 طالباً)" },
      { key: "term", label: "الفصل الدراسي", placeholder: "الفصل الثاني 1447 هـ" },
    ],
    contentFields: [
      { key: "problem", label: "مشكلة البحث وأدلتها التشخيصية", placeholder: "تدني متوسط درجات الطلاب في مهارة التحليل الاستنتاجي.", rows: 3 },
      { key: "intervention", label: "خطة التدخل وأدوات القياس", placeholder: "تطبيق استراتيجية الخرائط الذهنية لمدة 4 أسابيع مع اختبار قبلي وبعدي.", rows: 3 },
      { key: "findings", label: "النتائج والتوصيات", placeholder: "تحقق تحسن دال إحصائياً بنسبة 24% في متوسط الاختبار البعدي.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "الباحث", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "lesson-evaluation-form",
    code: "MOE-TCH-06",
    title: "استمارة تقويم درس وملاحظة صفية",
    category: "teaching",
    roles: ["principal", "vice-principal", "teacher"],
    description: "بطاقة ملاحظة وتقويم أداء تدريسي شاملة للتخطيط، تنفيذ الدرس، التقويم، وإدارة بيئة التعلم.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "visit-report",
    metaFields: [
      { key: "teacherName", label: "اسم المعلم", placeholder: "الاسم الكامل" },
      { key: "subject", label: "المادة والدرس", placeholder: "لغتي الجميلة — الفاعل" },
      { key: "grade", label: "الصف والحصة", placeholder: "الرابع ب / الحصة الثانية" },
      { key: "date", label: "تاريخ الزيارة", placeholder: "1447/07/22 هـ" },
      { key: "evaluator", label: "المقيّم / الزائر", placeholder: "مدير المدرسة / وكيل الشؤون التعليمية" },
      { key: "overallRating", label: "التقدير العام", placeholder: "متميز / متقدم / ممارس" },
    ],
    contentFields: [
      { key: "planningAndDelivery", label: "التخطيط وتوظيف استراتيجيات التدريس", placeholder: "الأهداف واضحة ومتدرجة ومتسقة مع نواتج التعلم المستهدفة.", rows: 3 },
      { key: "classroomAndAssessment", label: "إدارة الصف والتقويم البنائي", placeholder: "مناخ صفي محفّز وتغذية راجعة فورية ومراعاة للفروق الفردية.", rows: 3 },
      { key: "growthPlan", label: "التوصيات وخطة النمو المهني", placeholder: "توثيق الممارسة المتميزة ومشاركتها في مجتمع التعلم المهني.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "المعلم", name: "" },
      { roleTitle: "الزائر / المقيّم", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "workshop-training-report",
    code: "MOE-TCH-07",
    title: "تقرير تنفيذ ورشة عمل / برنامج تدريبي",
    category: "teaching",
    roles: ["teacher", "principal", "vice-principal"],
    description: "نموذج رسمي لتوثيق الورش التدريبية واللقاءات المهنية داخل المدرسة مع المحاور وعدد الساعات والمتدربين.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "workshop-report",
    metaFields: [
      { key: "workshopTitle", label: "عنوان الورشة التدريبية", placeholder: "توظيف الذكاء الاصطناعي في التقويم البنائي" },
      { key: "trainer", label: "مقدم الورشة", placeholder: "الاسم والتخصص" },
      { key: "date", label: "التاريخ والمدة", placeholder: "1447/08/03 هـ — ساعتان" },
      { key: "traineesCount", label: "عدد المستفيدين", placeholder: "24 معلماً" },
    ],
    contentFields: [
      { key: "axes", label: "محاور الورشة والتطبيقات العملية", placeholder: "1- بناء بنوك الأسئلة...\n2- تحليل نتائج الطلاب...\n3- تطبيق عملي مباشر.", rows: 3 },
      { key: "feedback", label: "تقييم المتدربين والتوصيات", placeholder: "نسبة الرضا 96% مع التوصية بعقد ورشة متقدمة.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "مقدم الورشة", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },

  // ═══ 3. السجلات والمتابعة ═══
  {
    slug: "daily-classroom-followup",
    code: "MOE-REC-01",
    title: "سجل المتابعة اليومية للصف والمشاركة",
    category: "records",
    roles: ["teacher"],
    description: "سجل منظم لمتابعة الواجبات، المشاركة الصفية، المهام الأدائية، والاختبارات القصيرة لطلاب الصف.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "educational-report",
    metaFields: [
      { key: "subject", label: "المادة الدراسية", placeholder: "الرياضيات" },
      { key: "grade", label: "الصف / الشعبة", placeholder: "الخامس أ" },
      { key: "weekRange", label: "الأسابيع المشمولة", placeholder: "الأسابيع 1 – 6" },
      { key: "teacher", label: "معلم المادة", placeholder: "الاسم الكامل" },
    ],
    contentFields: [
      { key: "criteria", label: "معايير التقييم وتوزيع الدرجات", placeholder: "المشاركة الصفية (10) · الواجبات (10) · المهام الأدائية (20) · الاختبارات القصيرة (20).", rows: 3 },
      { key: "followupSummary", label: "ملخص حالة الصف والطلاب المتميزين والمحتاجين للدعم", placeholder: "نسبة التزام الصف 92%؛ تم تحويل 3 طلاب لخطة الدعم العلاجي (برموز PDPL).", rows: 4 },
    ],
    defaultSigners: [
      { roleTitle: "معلم المادة", name: "" },
      { roleTitle: "وكيل الشؤون التعليمية", name: "" },
    ],
  },
  {
    slug: "attendance-discipline-sheet",
    code: "MOE-REC-02",
    title: "سجل وتحليل الانضباط المدرسي والغياب",
    category: "records",
    roles: ["vice-principal", "principal", "counselor"],
    description: "تقرير أسبوعي/شهري رسمي لنسب الحضور والانضباط والتأخر الصباحي والإجراءات النظامية المتخذة.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "educational-report",
    metaFields: [
      { key: "period", label: "الفترة", placeholder: "الأسبوع السابع — الفصل الثاني" },
      { key: "totalStudents", label: "إجمالي طلاب المدرسة", placeholder: "420 طالباً" },
      { key: "attendanceRate", label: "نسبة الانضباط العام", placeholder: "97.4%" },
      { key: "tardyCount", label: "حالات التأخر الصباحي", placeholder: "9 حالات" },
    ],
    contentFields: [
      { key: "analysis", label: "تحليل أنماط الغياب والتأخر", placeholder: "انخفاض الغياب يوم الخميس بنسبة 40% بعد تفعيل مبادرة نجم الانضباط.", rows: 3 },
      { key: "actions", label: "الإجراءات المتخذة والتواصل مع الأسرة", placeholder: "إرسال إشعارات فورية لأولياء الأمور وإحالة الحالات المتكررة للتوجيه الطلابي.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "وكيل شؤون الطلاب", name: "" },
      { roleTitle: "الموجه الطلابي", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "weekly-plan-sheet",
    code: "MOE-REC-03",
    title: "نموذج الخطة الدراسية الأسبوعية للصف",
    category: "records",
    roles: ["teacher", "kg"],
    description: "ورقة خطة أسبوعية واضحة تُرسل لأولياء الأمور وتُحفظ في ملف المعلم: الدروس، الواجبات، والاختبارات القصيرة.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "educational-report",
    metaFields: [
      { key: "weekNumber", label: "رقم الأسبوع الدراسي", placeholder: "الأسبوع الثامن" },
      { key: "dateRange", label: "من تاريخ إلى تاريخ", placeholder: "1447/08/04 – 1447/08/08 هـ" },
      { key: "grade", label: "الصف / الشعبة", placeholder: "الثالث الابتدائي أ" },
      { key: "subject", label: "المادة / المعلم", placeholder: "لغتي — أ. ..." },
    ],
    contentFields: [
      { key: "dailyTopics", label: "توزيع الدروس اليومي (الأحد – الخميس)", placeholder: "الأحد: نص الاستماع\nالإثنين: الفهم القرائي\nالثلاثاء: الظاهرة الإملائية\nالأربعاء: الوظيفة النحوية\nالخميس: تقويم وتغذية راجعة", rows: 5 },
      { key: "homeworkAndNotes", label: "الواجبات وملاحظات الأسرة", placeholder: "حل التدريب ص 42 ومتابعة القراءة اليومية لمدة 10 دقائق.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "معلم المادة", name: "" },
      { roleTitle: "اعتماد الإدارة", name: "" },
    ],
  },

  // ═══ 4. التوجيه والصحة والسلامة ═══
  {
    slug: "pdpl-counseling-referral",
    code: "MOE-CNS-01",
    title: "استمارة إحالة سلوكية / إرشادية (مرمّزة PDPL)",
    category: "counseling-safety",
    roles: ["counselor", "teacher", "vice-principal", "principal"],
    description: "استمارة إحالة رسمية متوافقة مع نظام حماية البيانات الشخصية السعودي (PDPL) باستخدام الرمز الطلابي دون كشف بيانات حساسة.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "custom",
    metaFields: [
      { key: "studentCode", label: "الرمز الطلابي (PDPL)", placeholder: "STU-2026-014 (يُمنع كتابة الهوية)" },
      { key: "grade", label: "الصف / الشعبة", placeholder: "الثاني المتوسط أ" },
      { key: "referralType", label: "نوع الإحالة", placeholder: "تحصيلية / سلوكية / نفسية واجتماعية" },
      { key: "referralDate", label: "تاريخ الإحالة", placeholder: "1447/07/25 هـ" },
      { key: "referrer", label: "جهة الإحالة", placeholder: "معلم المادة / وكيل شؤون الطلاب" },
      { key: "urgency", label: "درجة الأولوية", placeholder: "عاجلة / متابعة دورية" },
    ],
    contentFields: [
      { key: "observations", label: "وصف الملاحظات الموضوعية (بدون أحكام)", placeholder: "لوحظ تراجع في تسليم المهام وتشتت انتباه خلال الحصص الأخيرة.", rows: 3 },
      { key: "priorSteps", label: "الإجراءات التربوية المسبقة", placeholder: "حديث فردي داعم وتغيير المقعد والتواصل الأولي مع ولي الأمر.", rows: 2 },
      { key: "counselorPlan", label: "خطة الموجه الطلابي والتوصيات", placeholder: "جلسة إرشادية فردية + خطة تعزيز سلوكي ومتابعة بعد أسبوعين.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "المحيل", name: "" },
      { roleTitle: "الموجه الطلابي", name: "" },
      { roleTitle: "مدير المدرسة (سري)", name: "" },
    ],
  },
  {
    slug: "health-counseling-log",
    code: "MOE-HLT-01",
    title: "سجل وتقرير التوجيه الصحي والعيادة المدرسية",
    category: "counseling-safety",
    roles: ["health", "principal", "vice-principal"],
    description: "نموذج توثيق البرامج التوعوية الصحية وفحص المقصف والحالات الطارئة اليومية وفق دليل الصحة المدرسية.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "program-report",
    metaFields: [
      { key: "reportType", label: "نوع التقرير", placeholder: "حملة توعية صحية / جولة فحص المقصف / متابعة عيادة" },
      { key: "date", label: "التاريخ", placeholder: "1447/08/05 هـ" },
      { key: "beneficiaries", label: "المستفيدون", placeholder: "طلاب المدرسة (380 طالباً)" },
      { key: "healthAdvisor", label: "الموجه الصحي", placeholder: "الاسم الكامل" },
    ],
    contentFields: [
      { key: "details", label: "تفاصيل التنفيذ والفحوصات", placeholder: "تنفيذ برنامج التغذية السليمة ومراجعة الاشتراطات الصحية للمقصف المدرسي.", rows: 3 },
      { key: "recommendations", label: "التوصيات الوقائية", placeholder: "توفير مياه مبردة إضافية وتحديث قائمة الحالات المزمنة بسرية تامة.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "الموجه الصحي", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "safety-evacuation-drill-report",
    code: "MOE-SAF-01",
    title: "تقرير خطة الإخلاء الفرضي والأمن والسلامة",
    category: "counseling-safety",
    roles: ["principal", "vice-principal", "health"],
    description: "توثيق رسمي لتنفيذ تجارب الإخلاء الوهمي وفحص طفايات الحريق ومخارج الطوارئ وزمن الإخلاء الفعلي.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "program-report",
    metaFields: [
      { key: "drillDate", label: "تاريخ ووقت الإخلاء", placeholder: "1447/07/11 هـ — الساعة 9:15 ص" },
      { key: "evacuationTime", label: "زمن الإخلاء المستغرق", placeholder: "دقيقة و38 ثانية" },
      { key: "evacuatedCount", label: "عدد المُخلَين", placeholder: "455 طالباً و38 منسوباً" },
      { key: "assemblyPoint", label: "نقطة التجمع المعتمدة", placeholder: "الساحة الخارجية الشمالية" },
    ],
    contentFields: [
      { key: "executionSteps", label: "سير الخطة وتوزيع المهام", placeholder: "أُطلق جرس الإنذار وتولى فريق السلامة توجيه الصفوف عبر 4 مخارج طوارئ دون تدافع.", rows: 3 },
      { key: "notes", label: "ملاحظات التحسين وجاهزية المعدات", placeholder: "جميع طفايات الحريق صالحة؛ يُوصى بإضافة لوحة إرشادية إضافية بالدور الثاني.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "منسق الأمن والسلامة", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },

  // ═══ 5. القيادة والإدارة والميزانية ═══
  {
    slug: "school-budget-summary",
    code: "MOE-ADM-01",
    title: "ملخص الميزانية التشغيلية المدرسية والمصروفات",
    category: "leadership-admin",
    roles: ["principal", "vice-principal"],
    description: "تقرير مالي إداري موحّد لبنود الميزانية التشغيلية (النظافة، الصيانة، النشاط، المستلزمات) ونسب الصرف والمتبقي.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "educational-report",
    metaFields: [
      { key: "fiscalPeriod", label: "الفترة المالية / الفصل", placeholder: "الفصل الدراسي الثاني 1447 هـ" },
      { key: "totalAllocation", label: "إجمالي المخصص المالي", placeholder: "45,000 ريال" },
      { key: "totalSpent", label: "إجمالي المصروف الفعلي", placeholder: "31,250 ريال" },
      { key: "remainingBalance", label: "الرصيد المتبقي", placeholder: "13,750 ريال" },
    ],
    contentFields: [
      { key: "breakdown", label: "تفصيل الصرف حسب البنود المعتمدة", placeholder: "• بند المستلزمات التعليمية والقرطاسية: 14,500 ريال\n• بند الصيانة والنظافة: 10,250 ريال\n• بند النشاط الطلابي والتجهيزات: 6,500 ريال", rows: 4 },
      { key: "complianceNotes", label: "ملاحظات الحوكمة والفواتير", placeholder: "جميع المصروفات موثّقة بفواتير ضريبية ومحاضر لجنة الميزانية التشغيلية.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "أمين الصندوق / المنسق المالي", name: "" },
      { roleTitle: "لجنة الميزانية", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "school-committee-meeting-minutes",
    code: "MOE-ADM-02",
    title: "محضر اجتماع مجلس / لجنة مدرسية رسمي",
    category: "leadership-admin",
    roles: ["principal", "vice-principal", "counselor", "activity"],
    description: "محضر رسمي لاجتماعات لجنة التميز، لجنة التوجيه الطلابي، أو مجلس المدرسة مع جدول الأعمال والقرارات والتكليفات.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "meeting-report",
    metaFields: [
      { key: "committeeName", label: "اسم اللجنة / المجلس", placeholder: "لجنة التميز المدرسي والتقويم الذاتي" },
      { key: "meetingNo", label: "رقم الاجتماع", placeholder: "الاجتماع الرابع" },
      { key: "date", label: "تاريخ الاجتماع", placeholder: "1447/08/10 هـ" },
      { key: "chair", label: "رئيس الاجتماع", placeholder: "مدير المدرسة" },
    ],
    contentFields: [
      { key: "agenda", label: "جدول الأعمال", placeholder: "1- مراجعة مؤشرات التقويم الذاتي...\n2- متابعة خطة التحسين البعدي...\n3- توزيع مهام الاختبارات الوطنية نافس.", rows: 3 },
      { key: "decisions", label: "القرارات والتوصيات وبنود المتابعة", placeholder: "اعتماد خطة التدريب الصباحي لطلاب نافس ورفع تقرير أسبوعي كل خميس.", rows: 4 },
    ],
    defaultSigners: [
      { roleTitle: "مقرر اللجنة", name: "" },
      { roleTitle: "رئيس اللجنة / مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "administrative-assignment-letter",
    code: "MOE-ADM-03",
    title: "قرار تكليف بمهام / لجنة مدرسية",
    category: "leadership-admin",
    roles: ["principal"],
    description: "خطاب قرار تكليف إداري رسمي بمهام الإشراف أو عضوية اللجان المدرسية وفق الصلاحيات المعتمدة.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "custom",
    metaFields: [
      { key: "decisionNo", label: "رقم القرار", placeholder: "47/112" },
      { key: "date", label: "التاريخ", placeholder: "1447/06/02 هـ" },
      { key: "assignee", label: "المكلّف بالعمل", placeholder: "الاسم والتخصص" },
      { key: "assignmentRole", label: "المهمة / اللجنة", placeholder: "منسق الاختبارات الوطنية نافس" },
    ],
    contentFields: [
      { key: "body", label: "نص القرار والمهام المسندة", placeholder: "بناءً على الصلاحيات الممنوحة لمدير المدرسة، يُكلّف المذكور أعلاه بالمهام التالية طوال العام الدراسي...", rows: 5 },
    ],
    defaultSigners: [
      { roleTitle: "استلام المكلّف بالتوقيع", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },

  // ═══ 6. الطفولة والموهبة والتربية الخاصة والمختبر والمصادر ═══
  {
    slug: "lab-experiment-custody-log",
    code: "MOE-SPC-01",
    title: "سجل تنفيذ التجارب وعهدة المختبر المدرسي",
    category: "specialist",
    roles: ["lab-lrc", "teacher"],
    description: "سجل رسمي لتوثيق التجارب العملية المنفّذة في مختبرات العلوم ومتابعة سلامة المواد والأدوات والعهدة.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "program-report",
    metaFields: [
      { key: "labName", label: "اسم المختبر", placeholder: "مختبر العلوم / الكيمياء" },
      { key: "experimentTitle", label: "عنوان التجربة", placeholder: "الكشف عن الأحماض والقواعد" },
      { key: "teacherAndGrade", label: "المعلم والصف", placeholder: "أ. ... — الثاني المتوسط" },
      { key: "date", label: "تاريخ التنفيذ", placeholder: "1447/07/16 هـ" },
    ],
    contentFields: [
      { key: "materials", label: "الأدوات والمواد المستخدمة وحالة العهدة", placeholder: "أنابيب اختبار، ورق تباع الشمس، محاليل قياسية — أُعيدت الأدوات سليمة بالكامل.", rows: 3 },
      { key: "safetyNotes", label: "إجراءات السلامة ومخرجات التجربة", placeholder: "التزم جميع الطلاب بارتداء المعطف والنظارات الواقية وحققوا أهداف التجربة.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "محضّر المختبر", name: "" },
      { roleTitle: "معلم المادة", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "lrc-booking-reading-log",
    code: "MOE-SPC-02",
    title: "سجل حجز مركز مصادر التعلم ومبادرات القراءة",
    category: "specialist",
    roles: ["lab-lrc", "teacher"],
    description: "توثيق إشغال مركز مصادر التعلم، الدروس الرقمية المنفّذة، الاستعارة، ومبادرات القراءة والبحث الطلابي.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "program-report",
    metaFields: [
      { key: "period", label: "الفترة / التاريخ", placeholder: "شهر رجب 1447 هـ" },
      { key: "bookingsCount", label: "عدد الحصص المحجوزة", placeholder: "28 حصة" },
      { key: "loansCount", label: "عدد عمليات الاستعارة", placeholder: "115 كتاباً" },
      { key: "lrcSpecialist", label: "أمين مصادر التعلم", placeholder: "الاسم الكامل" },
    ],
    contentFields: [
      { key: "activities", label: "أبرز الدروس والأنشطة القرائية", placeholder: "تنفيذ مسابقة تحدي القراءة العربي واستضافة دروس تطبيقية باستخدام السبورة التفاعلية.", rows: 3 },
      { key: "recommendations", label: "الاحتياجات والتوصيات", placeholder: "تحديث ركن القصص العلمية المصورة للمرحلة الابتدائية.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "أمين مصادر التعلم", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "kindergarten-weekly-observation",
    code: "MOE-KG-01",
    title: "بطاقة الملاحظة الأسبوعية لطفل رياض الأطفال",
    category: "specialist",
    roles: ["kg"],
    description: "نموذج ملاحظة نمائية أسبوعية للطفل عبر مجالات النمو (اللغوي، الحركي، الاجتماعي، المعرفي) ومشاركتها مع الأسرة.",
    defaultLayout: "photo-grid-2",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "educational-report",
    metaFields: [
      { key: "childCode", label: "اسم / رمز الطفل", placeholder: "الطفل / الفصل" },
      { key: "unitName", label: "الوحدة التعليمية", placeholder: "وحدة صحتي وسلامتي" },
      { key: "level", label: "المستوى", placeholder: "المستوى الثالث (تمهيدي)" },
      { key: "weekDate", label: "الأسبوع", placeholder: "الأسبوع السادس — 1447 هـ" },
    ],
    contentFields: [
      { key: "domains", label: "ملاحظات مجالات النمو والأركان التعليمية", placeholder: "• اللغوي والمعرفي: يشارك بطلاقة في الحلقة الصباحية.\n• الاجتماعي: يتعاون مع أقرانه في ركن البناء والهدم.\n• الحركي: تآزر بصري حركي ممتاز في الركن الفني.", rows: 4 },
      { key: "homePartner", label: "رسالة إثرائية لولي الأمر", placeholder: "نرجو تشجيعه على سرد قصة قصيرة قبل النوم لتعزيز الثروة اللغوية.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "معلمة الروضة", name: "" },
      { roleTitle: "مديرة الروضة", name: "" },
    ],
  },
  {
    slug: "special-ed-iep-summary",
    code: "MOE-SPD-01",
    title: "بطاقة ملخص الخطة التربوية الفردية (IEP)",
    category: "specialist",
    roles: ["special-ed", "counselor"],
    description: "ملخص تنفيذي رسمي للخطة التربوية الفردية (مستوى الأداء الحالي، الأهداف قصيرة المدى، التكييفات، ومعايير الإتقان) برمز PDPL.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "educational-report",
    metaFields: [
      { key: "studentCode", label: "الرمز الطلابي (PDPL)", placeholder: "IEP-2026-009" },
      { key: "programType", label: "المسار / البرنامج", placeholder: "صعوبات تعلم / تربية فكرية / توحد" },
      { key: "grade", label: "الصف الدراسي", placeholder: "الرابع الابتدائي" },
      { key: "specialist", label: "معلم التربية الخاصة", placeholder: "الاسم الكامل" },
    ],
    contentFields: [
      { key: "currentLevel", label: "مستوى الأداء الحالي ونقاط القوة", placeholder: "يمتلك قدرة بصرية عالية؛ يحتاج دعماً منظماً في الطلاقة القرائية والإملاء.", rows: 3 },
      { key: "shortTermGoals", label: "الأهداف التدريسية قصيرة المدى والتكييفات", placeholder: "1- قراءة نص من 40 كلمة بدقة 85% مع تكييف حجم الخط والوقت الإضافي.\n2- استخدام البطاقات المصورة.", rows: 3 },
      { key: "evaluation", label: "نسبة التقدم وتوصية الفريق متعدد التخصصات", placeholder: "تحقق 75% من أهداف الفترة الأولى مع استمرار خطة الدعم الأسري.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "معلم التربية الخاصة", name: "" },
      { roleTitle: "الموجه الطلابي", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "gifted-student-nomination",
    code: "MOE-GFT-01",
    title: "بطاقة ترشيح ورعاية طالب موهوب",
    category: "specialist",
    roles: ["teacher", "counselor", "principal"],
    description: "استمارة ترشيح وتوثيق برامج الإثراء والمسابقات (موهبة، إبداع، كانجارو، بيبراس) للطلبة الموهوبين.",
    defaultLayout: "compact-1page",
    photoSlots: 2,
    supportsQr: true,
    cloudTemplateId: "initiative-report",
    metaFields: [
      { key: "studentName", label: "اسم / رمز الطالب", placeholder: "الاسم أو الرمز المعتمد" },
      { key: "grade", label: "الصف", placeholder: "الأول الثانوي" },
      { key: "talentDomain", label: "مجال الموهبة", placeholder: "الابتكار العلمي / البرمجة / الرياضيات" },
      { key: "competitions", label: "المسابقات المستهدفة", placeholder: "أولمبياد إبداع / كانجارو" },
    ],
    contentFields: [
      { key: "indicators", label: "شواهد التميّز ومؤشرات الموهبة", placeholder: "ابتكار نموذج عملي وحصوله على المركز الأول في مسابقة المدرسة العلمية.", rows: 3 },
      { key: "enrichmentPlan", label: "برنامج الرعاية والإثراء المقترح", placeholder: "إلحاقه بنادي الروبوت وتخصيص مرشد علمي لمتابعة مشروعه البحثي.", rows: 3 },
    ],
    defaultSigners: [
      { roleTitle: "منسق الموهوبين", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },

  // ═══ 7. الأغلفة والفواصل والخطابات ═══
  {
    slug: "official-portfolio-cover",
    code: "MOE-CVR-01",
    title: "غلاف رسمي لملف الإنجاز / السجل المدرسي",
    category: "covers-letters",
    roles: ["teacher", "principal", "vice-principal", "counselor", "activity", "health", "lab-lrc", "kg", "special-ed"],
    description: "غلاف A4 فخم بهوية وزارة التعليم السعودية لملفات الإنجاز والسجلات الرسمية وملفات الشواهد.",
    defaultLayout: "cover",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "custom",
    metaFields: [
      { key: "coverTitle", label: "العنوان الرئيسي للغلاف", placeholder: "ملف شواهد الأداء الوظيفي" },
      { key: "coverSubtitle", label: "العنوان الفرعي", placeholder: "وفق المعايير المهنية ونموذج الأداء المعتمد" },
      { key: "ownerName", label: "إعداد / صاحب الملف", placeholder: "أ. الاسم الكامل" },
      { key: "jobTitle", label: "المسمى الوظيفي / التخصص", placeholder: "معلم رياضيات" },
      { key: "academicYear", label: "العام الدراسي", placeholder: "1447 – 1448 هـ" },
      { key: "principalName", label: "مدير المدرسة", placeholder: "أ. الاسم الكامل" },
    ],
    contentFields: [
      { key: "dedication", label: "عبارة / رؤية الملف (اختياري)", placeholder: "إيماناً برسالة التعليم السامية وتحقيقاً لمستهدفات رؤية المملكة 2030.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "صاحب الملف", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "official-divider-index",
    code: "MOE-CVR-02",
    title: "فاصل قسم وفهرس محتويات رسمي",
    category: "covers-letters",
    roles: ["teacher", "principal", "vice-principal", "counselor", "activity"],
    description: "صفحة فهرس وفاصل تنظيمي أنيق للأقسام والشواهد مع ترقيم واضح ورمز QR للأرشيف الرقمي.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "custom",
    metaFields: [
      { key: "sectionNumber", label: "رقم القسم / المعيار", placeholder: "القسم الأول / المعيار 1" },
      { key: "sectionTitle", label: "عنوان القسم", placeholder: "أداء الواجبات الوظيفية والتطوير المهني" },
      { key: "ownerName", label: "صاحب السجل", placeholder: "الاسم الكامل" },
      { key: "academicYear", label: "العام الدراسي", placeholder: "1447 هـ" },
    ],
    contentFields: [
      { key: "indexItems", label: "قائمة المحتويات والشواهد المدرجة", placeholder: "1- سجل الدوام والانضباط الوظيفي\n2- شهادات الدورات والورش المهنية\n3- تقارير تبادل الزيارات ومجتمعات التعلم\n4- خطة النمو المهني", rows: 6 },
    ],
    defaultSigners: [
      { roleTitle: "معد الفهرس", name: "" },
      { roleTitle: "اعتماد الإدارة", name: "" },
    ],
  },
  {
    slug: "appreciation-excellence-letter",
    code: "MOE-LTR-01",
    title: "خطاب شكر وتقدير وتميّز رسمي",
    category: "covers-letters",
    roles: ["principal", "vice-principal", "teacher", "activity"],
    description: "خطاب رسمي أنيق لتكريم المعلمين المتميزين أو الطلاب المتفوقين أو أولياء الأمور والشركاء المجتمعيين.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "custom",
    metaFields: [
      { key: "recipientName", label: "المكرّم / المكرمّة", placeholder: "الأستاذ / الطالب ..." },
      { key: "recipientRole", label: "الصفة / الصف", placeholder: "معلم اللغة العربية / ولي أمر" },
      { key: "occasion", label: "مناسبة التكريم", placeholder: "التميّز في تطبيق استراتيجيات التعلم النشط" },
      { key: "date", label: "التاريخ", placeholder: "1447/08/15 هـ" },
    ],
    contentFields: [
      { key: "letterBody", label: "نص خطاب الشكر والتقدير", placeholder: "تتقدم إدارة المدرسة بخالص الشكر وعظيم التقدير لجهودكم المتميزة وعطائكم الملموس الذي أسهم في الارتقاء بمستوى طلابنا وتحقيق أهداف المدرسة، سائلين الله لكم دوام التوفيق والسداد.", rows: 5 },
    ],
    defaultSigners: [
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
  {
    slug: "guardian-notification-letter",
    code: "MOE-LTR-02",
    title: "خطاب إشعار رسمي لولي الأمر (تميّز / متابعة)",
    category: "covers-letters",
    roles: ["teacher", "counselor", "vice-principal", "principal"],
    description: "خطاب مدرسي موحّد للتواصل الرسمي مع ولي الأمر بشأن تميّز الطالب أو خطة دعم تحصيلي أو دعوة لاجتماع.",
    defaultLayout: "compact-1page",
    photoSlots: 0,
    supportsQr: true,
    cloudTemplateId: "custom",
    metaFields: [
      { key: "guardianName", label: "المكرم ولي أمر الطالب", placeholder: "الأستاذ ..." },
      { key: "studentLabel", label: "الطالب والصف", placeholder: "الطالب ... — الصف الخامس" },
      { key: "subject", label: "الموضوع", placeholder: "إشعار تميّز / دعوة لمتابعة خطة دعم" },
      { key: "date", label: "التاريخ", placeholder: "1447/08/16 هـ" },
    ],
    contentFields: [
      { key: "message", label: "نص الإشعار", placeholder: "السلام عليكم ورحمة الله وبركاته، انطلاقاً من مبدأ الشراكة الفاعلة بين الأسرة والمدرسة نود إشعاركم بـ...", rows: 4 },
      { key: "guardianReply", label: "مرئيات وتوقيع ولي الأمر", placeholder: "اطلعت على الإشعار وأشكر المدرسة على تواصلها ومتابعتها.", rows: 2 },
    ],
    defaultSigners: [
      { roleTitle: "المعلم / الموجه", name: "" },
      { roleTitle: "مدير المدرسة", name: "" },
    ],
  },
] as const;

export function getOfficialFormBySlug(slug: string): OfficialFormDefinition | undefined {
  return OFFICIAL_FORMS_CATALOG.find(item => item.slug === slug);
}

export function getOfficialA4Theme(themeId: string): OfficialA4Theme {
  return OFFICIAL_A4_THEMES.find(theme => theme.id === themeId) ?? OFFICIAL_A4_THEMES[0];
}

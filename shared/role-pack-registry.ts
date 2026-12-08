export const ROLE_PACK_IDS = [
  "teacher-general",
  "teacher-distinguished",
  "deputy-academic",
  "deputy-student",
  "deputy-school",
  "principal",
  "reviewer-supervisor",
  "counselor-student",
  "counselor-health",
  "activity-leader",
  "gifted-coordinator",
  "kindergarten-teacher",
  "special-ed-teacher",
  "admin-assistant",
  "lab-technician",
  "lrc-librarian",
] as const;

export const ROLE_PACK_ALIAS_IDS = [
  "reviewer-internal",
  "teacher-remedial",
  "deputy-school-affairs",
] as const;

export const ACCEPTED_ROLE_PACK_IDS = [
  ...ROLE_PACK_IDS,
  ...ROLE_PACK_ALIAS_IDS,
] as const;

export type RolePackId = (typeof ROLE_PACK_IDS)[number];
export type RolePackAliasId = (typeof ROLE_PACK_ALIAS_IDS)[number];
export type AcceptedRolePackId = (typeof ACCEPTED_ROLE_PACK_IDS)[number];

export type RolePackCategory =
  | "teaching"
  | "leadership"
  | "counseling"
  | "specialist"
  | "support";

export type AssignmentScopeKey =
  | "stage"
  | "grade"
  | "subject"
  | "domainKey"
  | "moduleCodes";

export type AssignmentScope = {
  stage?: string;
  grade?: string;
  subject?: string;
  domainKey?: string;
  moduleCodes?: string[];
  note?: string;
};

export type RolePackDefinition = {
  id: AcceptedRolePackId;
  titleAr: string;
  category: RolePackCategory;
  allowedScopeKeys: readonly AssignmentScopeKey[];
  moduleCodes: readonly string[];
  isSpecialistRestricted: boolean;
  descriptionAr: string;
};

export const ROLE_PACK_REGISTRY: Readonly<Record<RolePackId, RolePackDefinition>> = {
  "teacher-general": {
    id: "teacher-general",
    titleAr: "معلم / معلمة",
    category: "teaching",
    allowedScopeKeys: ["stage", "grade", "subject", "moduleCodes"],
    moduleCodes: ["PRG-REPORT", "TCH-EVID", "PORT-ACH", "DIAG-PAIR", "DIAG-PLAN", "PLAN-CURR", "EXAM-SPEC", "GRADE-ANALYZE", "DEV-IND", "WAIT-DUTY"],
    isSpecialistRestricted: false,
    descriptionAr: "إعداد التقارير الصفية وخطط العلاج والإثراء وشواهد الأداء الوظيفي وملف الإنجاز.",
  },
  "teacher-distinguished": {
    id: "teacher-distinguished",
    titleAr: "معلم متميز / مرشح للتميز",
    category: "teaching",
    allowedScopeKeys: ["stage", "grade", "subject", "moduleCodes"],
    moduleCodes: ["TCH-EVID", "PORT-ACH", "DEV-IND", "TRN-KIT", "PRG-REPORT"],
    isSpecialistRestricted: false,
    descriptionAr: "ملفات الترشح للتميز والمجتمعات المهنية والإنتاج المعرفي والدرس التطبيقي.",
  },
  "deputy-academic": {
    id: "deputy-academic",
    titleAr: "وكيل الشؤون التعليمية",
    category: "leadership",
    allowedScopeKeys: ["stage", "grade", "domainKey", "moduleCodes"],
    moduleCodes: ["PLAN-CURR", "DIAG-PAIR", "DIAG-PLAN", "NAFS-PLAN", "EXAM-SPEC", "GRADE-ANALYZE", "SUP-VISIT", "WAIT-DUTY", "MTG-MINUTES"],
    isSpecialistRestricted: false,
    descriptionAr: "متابعة الخطط الدراسية والتحصيل الدراسي ونواتج التعلم والزيارات الإشرافية وحصص الانتظار.",
  },
  "deputy-student": {
    id: "deputy-student",
    titleAr: "وكيل شؤون الطلاب",
    category: "leadership",
    allowedScopeKeys: ["stage", "grade", "domainKey", "moduleCodes"],
    moduleCodes: ["BEH-CASE", "MTG-MINUTES", "PRG-REPORT", "SURV-POLL", "SAFE-LOG"],
    isSpecialistRestricted: false,
    descriptionAr: "الانتظام والانضباط المدرسي والمجالس ولجان شؤون الطلاب والإحالة للتوجيه.",
  },
  "deputy-school": {
    id: "deputy-school",
    titleAr: "وكيل الشؤون المدرسية",
    category: "leadership",
    allowedScopeKeys: ["stage", "domainKey", "moduleCodes"],
    moduleCodes: ["SCH-OPERATE", "SCH-CAL", "WAIT-DUTY", "LAB-INV", "LRC-INV", "SAFE-LOG", "MTG-MINUTES"],
    isSpecialistRestricted: false,
    descriptionAr: "التشغيل المدرسي والجدول والتجهيزات والأمن والسلامة والمحاضر الإدارية.",
  },
  principal: {
    id: "principal",
    titleAr: "مدير / مديرة المدرسة",
    category: "leadership",
    allowedScopeKeys: ["stage", "domainKey", "moduleCodes"],
    moduleCodes: ["SCH-OPERATE", "SE-CYCLE", "SE-IMPROVE", "ORD-ASSIGN", "MTG-MINUTES", "SCH-CAL", "DEV-IND"],
    isSpecialistRestricted: false,
    descriptionAr: "قيادة الخطة التشغيلية والتقويم الذاتي وإصدار التكليفات واعتماد المخرجات.",
  },
  "reviewer-supervisor": {
    id: "reviewer-supervisor",
    titleAr: "مراجع داخلي / مشرف",
    category: "leadership",
    allowedScopeKeys: ["stage", "subject", "domainKey", "moduleCodes"],
    moduleCodes: ["SUP-VISIT", "SE-CYCLE", "SE-IMPROVE", "TCH-EVID"],
    isSpecialistRestricted: false,
    descriptionAr: "مراجعة النسخ الثابتة وتوثيق الشواهد ومتابعة إغلاق فجوات التحسين بالقياس البعدي.",
  },
  "counselor-student": {
    id: "counselor-student",
    titleAr: "موجه / موجهة طلابية",
    category: "counseling",
    allowedScopeKeys: ["stage", "grade", "moduleCodes"],
    moduleCodes: ["BEH-CASE", "PRG-REPORT", "MTG-MINUTES", "SURV-POLL"],
    isSpecialistRestricted: true,
    descriptionAr: "برامج التوجيه ودراسة الحالات الفردية ومتابعة السلوك وفق ضوابط الخصوصية.",
  },
  "counselor-health": {
    id: "counselor-health",
    titleAr: "موجه / موجهة صحية",
    category: "counseling",
    allowedScopeKeys: ["stage", "grade", "moduleCodes"],
    moduleCodes: ["SAFE-LOG", "PRG-REPORT", "BEH-CASE"],
    isSpecialistRestricted: true,
    descriptionAr: "برامج الصحة المدرسية والحالات الصحية الطارئة وسجلات التوعية الوقائية.",
  },
  "activity-leader": {
    id: "activity-leader",
    titleAr: "رائد / رائدة النشاط الطلابي",
    category: "specialist",
    allowedScopeKeys: ["stage", "grade", "moduleCodes"],
    moduleCodes: ["PRG-REPORT", "CERT-BATCH", "MTG-MINUTES", "SCH-CAL"],
    isSpecialistRestricted: false,
    descriptionAr: "خطة النشاط الطلابي والإذاعة المدرسية والمبادرات والمناسبات الوطنية والشهادات.",
  },
  "gifted-coordinator": {
    id: "gifted-coordinator",
    titleAr: "منسق / منسقة الموهبة",
    category: "specialist",
    allowedScopeKeys: ["stage", "grade", "moduleCodes"],
    moduleCodes: ["GIFT-NOM", "PRG-REPORT", "CERT-BATCH", "PORT-ACH"],
    isSpecialistRestricted: false,
    descriptionAr: "اكتشاف ورعاية الموهوبين ومتابعة برامج الإثراء والمشاركات والمسابقات.",
  },
  "kindergarten-teacher": {
    id: "kindergarten-teacher",
    titleAr: "معلمة رياض أطفال",
    category: "specialist",
    allowedScopeKeys: ["stage", "grade", "moduleCodes"],
    moduleCodes: ["OBS-CHILD", "PRG-REPORT", "PORT-ACH", "SAFE-LOG"],
    isSpecialistRestricted: true,
    descriptionAr: "سجلات الملاحظة النمائية للطفل وبرامج الطفولة المبكرة بضوابط حماية بيانات القاصرين.",
  },
  "special-ed-teacher": {
    id: "special-ed-teacher",
    titleAr: "معلم / معلمة التربية الخاصة",
    category: "specialist",
    allowedScopeKeys: ["stage", "grade", "subject", "moduleCodes"],
    moduleCodes: ["SPED-IEP", "DIAG-PAIR", "DIAG-PLAN", "OBS-CHILD"],
    isSpecialistRestricted: true,
    descriptionAr: "الخطط التربوية الفردية وصعوبات التعلم والتدخل المبكر بخصوصية مشددة.",
  },
  "admin-assistant": {
    id: "admin-assistant",
    titleAr: "مساعد إداري / سكرتارية",
    category: "support",
    allowedScopeKeys: ["stage", "moduleCodes"],
    moduleCodes: ["ADM-CORR", "MTG-MINUTES", "WAIT-DUTY", "CERT-BATCH"],
    isSpecialistRestricted: false,
    descriptionAr: "المعاملات والصادر والوارد ومحاضر اللجان وسجلات الحضور والتوثيق الإداري.",
  },
  "lab-technician": {
    id: "lab-technician",
    titleAr: "محضر / محضرة مختبر",
    category: "support",
    allowedScopeKeys: ["stage", "subject", "moduleCodes"],
    moduleCodes: ["LAB-INV", "SAFE-LOG", "PRG-REPORT"],
    isSpecialistRestricted: false,
    descriptionAr: "عهد المختبرات والكيماويات وجدول التجارب العملية وتقارير السلامة المخبرية.",
  },
  "lrc-librarian": {
    id: "lrc-librarian",
    titleAr: "أمين / أمينة مصادر التعلم",
    category: "support",
    allowedScopeKeys: ["stage", "moduleCodes"],
    moduleCodes: ["LRC-INV", "PRG-REPORT", "TRN-KIT"],
    isSpecialistRestricted: false,
    descriptionAr: "فهرسة وعهد مركز مصادر التعلم وجدول الحجوزات ومبادرات القراءة والبحث.",
  },
};

export const ROLE_PACK_ALIAS_REGISTRY: Readonly<Record<RolePackAliasId, RolePackDefinition>> = {
  "teacher-remedial": {
    id: "teacher-remedial",
    titleAr: "معلم خطط علاجية وتدخل",
    category: "teaching",
    allowedScopeKeys: ["stage", "grade", "subject", "moduleCodes"],
    moduleCodes: ["DIAG-PAIR", "DIAG-PLAN", "GRADE-ANALYZE", "PRG-REPORT", "TCH-EVID"],
    isSpecialistRestricted: false,
    descriptionAr: "تشخيص الفاقد التعليمي وبناء الخطط العلاجية والإثرائية وقياس الأثر البعدي.",
  },
  "deputy-school-affairs": {
    id: "deputy-school-affairs",
    titleAr: "وكيل الشؤون المدرسية",
    category: "leadership",
    allowedScopeKeys: ["stage", "domainKey", "moduleCodes"],
    moduleCodes: ["SCH-OPERATE", "SCH-CAL", "WAIT-DUTY", "LAB-INV", "LRC-INV", "SAFE-LOG", "MTG-MINUTES"],
    isSpecialistRestricted: false,
    descriptionAr: "التشغيل المدرسي والجدول والتجهيزات والأمن والسلامة والمحاضر الإدارية.",
  },
  "reviewer-internal": {
    id: "reviewer-internal",
    titleAr: "مراجع داخلي",
    category: "leadership",
    allowedScopeKeys: ["stage", "subject", "domainKey", "moduleCodes"],
    moduleCodes: ["SE-CYCLE", "SE-IMPROVE", "TCH-EVID", "MTG-MINUTES"],
    isSpecialistRestricted: false,
    descriptionAr: "فحص النسخ الثابتة والتحقق من الشواهد واعتماد إغلاق فجوات التحسين وفق ضوابط الاستقلالية.",
  },
};

export const ROLE_PACK_LIST: readonly RolePackDefinition[] = ROLE_PACK_IDS.map(
  id => ROLE_PACK_REGISTRY[id],
);

export function isValidRolePackId(value: string): value is AcceptedRolePackId {
  return (
    Object.prototype.hasOwnProperty.call(ROLE_PACK_REGISTRY, value) ||
    Object.prototype.hasOwnProperty.call(ROLE_PACK_ALIAS_REGISTRY, value)
  );
}

export function getRolePack(rolePackId: string): RolePackDefinition | undefined {
  if (Object.prototype.hasOwnProperty.call(ROLE_PACK_REGISTRY, rolePackId)) {
    return ROLE_PACK_REGISTRY[rolePackId as RolePackId];
  }
  if (Object.prototype.hasOwnProperty.call(ROLE_PACK_ALIAS_REGISTRY, rolePackId)) {
    return ROLE_PACK_ALIAS_REGISTRY[rolePackId as RolePackAliasId];
  }
  return undefined;
}

export const TEAM_PACK_IDS = [
  "team-eval-quality",
  "team-nafs-outcomes",
  "team-pd-plc",
  "team-safety-awareness",
  "team-partnership-vol",
] as const;

export type TeamPackId = (typeof TEAM_PACK_IDS)[number];
export type TeamPackCode = "T-01" | "T-02" | "T-03" | "T-04" | "T-05";

export type TeamPackDefinition = {
  id: TeamPackId;
  code: TeamPackCode;
  titleAr: string;
  descriptionAr: string;
  route: string;
  leadRolePacks: readonly AcceptedRolePackId[];
  memberRolePacks: readonly AcceptedRolePackId[];
  moduleCodes: readonly string[];
  ownerBoundaryAr: string;
};

export const TEAM_PACK_REGISTRY: Readonly<Record<TeamPackId, TeamPackDefinition>> = {
  "team-eval-quality": {
    id: "team-eval-quality",
    code: "T-01",
    titleAr: "فريق التقويم الذاتي والجودة والتميز",
    descriptionAr: "إدارة دورة التقويم الذاتي، توزيع المجالات، تبرير التقديرات، وخطة التحسين ومتابعة الأثر.",
    route: "/self-evaluation",
    leadRolePacks: ["principal", "reviewer-supervisor", "reviewer-internal"],
    memberRolePacks: ["deputy-academic", "deputy-student", "deputy-school", "teacher-distinguished"],
    moduleCodes: ["SE-CYCLE", "SE-IMPROVE", "MTG-MINUTES"],
    ownerBoundaryAr: "المدير يفتح الدورة ويسند المجالات ويعتمد النسخة؛ عضو اللجنة يحرر مجاله المفوض فقط.",
  },
  "team-nafs-outcomes": {
    id: "team-nafs-outcomes",
    code: "T-02",
    titleAr: "فريق نافس ونواتج التعلم",
    descriptionAr: "قياس نافس المؤرخ، فصل القياس الرسمي عن التدريبي، تحليل الفجوات، وخطط التدخل والعلاج.",
    route: "/modules/diagnostics",
    leadRolePacks: ["principal", "deputy-academic"],
    memberRolePacks: ["teacher-general", "teacher-distinguished", "teacher-remedial", "special-ed-teacher"],
    moduleCodes: ["NAFS-PLAN", "DIAG-PAIR", "DIAG-PLAN", "GRADE-ANALYZE", "EXAM-SPEC"],
    ownerBoundaryAr: "منسق نافس/التحصيل يدير الخطة التجميعية؛ معلم المادة يدير قياس صفه وتدخلاته.",
  },
  "team-pd-plc": {
    id: "team-pd-plc",
    code: "T-03",
    titleAr: "فريق التطوير المهني ومجتمعات التعلم",
    descriptionAr: "خطة التطوير الفردية (DEV-IND)، مجتمعات التعلم المهنية (PLC)، والحقائب والورش التدريبية.",
    route: "/modules/support?tab=trn-kit",
    leadRolePacks: ["principal", "deputy-academic"],
    memberRolePacks: ["teacher-general", "teacher-distinguished", "lrc-librarian", "activity-leader", "reviewer-supervisor"],
    moduleCodes: ["DEV-IND", "TRN-KIT", "SUP-VISIT", "PRG-REPORT"],
    ownerBoundaryAr: "خطة التطوير الفردية تُقر باتفاق الموظف ومديره وتنفصل عن IEP الطالب.",
  },
  "team-safety-awareness": {
    id: "team-safety-awareness",
    code: "T-04",
    titleAr: "فريق الأمن والسلامة والوعي الفكري",
    descriptionAr: "سجل السلامة والطوارئ والفحوص الدورية (SAFE-LOG) وبرامج الوعي الفكري (THOUGHT-PLAN).",
    route: "/modules/support?tab=safe-log",
    leadRolePacks: ["principal", "deputy-school", "deputy-school-affairs", "deputy-student"],
    memberRolePacks: ["counselor-health", "counselor-student", "lab-technician", "kindergarten-teacher", "activity-leader"],
    moduleCodes: ["SAFE-LOG", "THOUGHT-PLAN", "SURV-POLL"],
    ownerBoundaryAr: "المدير والوكيل يملكان السجلات التشغيلية والإجماليات مع حصر تفاصيل القاصرين بالمختصين (PDPL).",
  },
  "team-partnership-vol": {
    id: "team-partnership-vol",
    code: "T-05",
    titleAr: "فريق الشراكة المجتمعية والتطوع",
    descriptionAr: "مبادرات النشاط الطلابي والشراكة المجتمعية والشهادات الموثقة بمعرّف واحد دون تكرار.",
    route: "/modules/diagnostics?tab=cert-batch",
    leadRolePacks: ["principal", "activity-leader"],
    memberRolePacks: ["deputy-student", "teacher-general", "gifted-coordinator", "admin-assistant"],
    moduleCodes: ["PRG-REPORT", "CERT-BATCH", "SCH-CAL", "GIFT-NOM"],
    ownerBoundaryAr: "رائد النشاط/منسق المبادرة يوثق الشراكة بمعرّف واحد مرتبط بالمبادرة والمخرجات.",
  },
};

export const TEAM_PACK_LIST: readonly TeamPackDefinition[] = TEAM_PACK_IDS.map(
  id => TEAM_PACK_REGISTRY[id],
);

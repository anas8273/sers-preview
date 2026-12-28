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

// ── A03: Unified Canonical Role Identity Registry (14 onboarding roles ↔ 16+3 role packs ↔ 12 evidence jobs ↔ 8 MoE models) ──

export type OnboardingRoleId =
  | "teacher"
  | "principal"
  | "vice_principal"
  | "counselor"
  | "activity_leader"
  | "health_counselor"
  | "lab_tech"
  | "lrc_specialist"
  | "kindergarten"
  | "sped_teacher"
  | "gifted_coord"
  | "trainer"
  | "admin_staff"
  | "supervisor";

export type EvidenceJobId =
  | "teacher"
  | "principal"
  | "vice_principal"
  | "counselor"
  | "health_counselor"
  | "activity_leader"
  | "lab_technician"
  | "supervisor"
  | "kindergarten"
  | "librarian"
  | "special_ed"
  | "admin_assistant";

export type OfficialEvaluationModelKey =
  | "teacher"
  | "activity_leader"
  | "health_counselor"
  | "kindergarten"
  | "lab_technician"
  | "counselor"
  | "vice_principal"
  | "principal";

export type EducatorGrammarRoleKey = "teacher" | "principal" | "vice_principal" | "counselor";

export type RoleEvaluationBinding = {
  readonly canonicalRolePackId: RolePackId | null;
  readonly onboardingRoleId: OnboardingRoleId | null;
  readonly evidenceJobId: EvidenceJobId | null;
  readonly educatorRoleKey: EducatorGrammarRoleKey;
  readonly titleAr: string;
  readonly assignedModelKey: OfficialEvaluationModelKey | null;
  readonly specialtyOverlayId: "special_ed" | "gifted" | "trainer" | null;
  readonly validationStatus: "verified_official" | "guidance_only";
  readonly officialScoringEnabled: boolean;
  readonly guidanceOnlyReasonAr: string | null;
};

export type OnboardingRoleCatalogEntry = {
  readonly id: OnboardingRoleId;
  readonly label: string;
  readonly canonicalRolePackId: RolePackId | null;
  readonly evidenceJobId: EvidenceJobId | null;
  readonly educatorRoleKey: EducatorGrammarRoleKey;
  readonly assignedModelKey: OfficialEvaluationModelKey | null;
  readonly validationStatus: "verified_official" | "guidance_only";
  readonly officialScoringEnabled: boolean;
  readonly badgeAr: string;
};

export const ONBOARDING_ROLE_CATALOG: readonly OnboardingRoleCatalogEntry[] = [
  {
    id: "teacher",
    label: "معلم / معلمة",
    canonicalRolePackId: "teacher-general",
    evidenceJobId: "teacher",
    educatorRoleKey: "teacher",
    assignedModelKey: "teacher",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج رسمي (ص 14)",
  },
  {
    id: "principal",
    label: "مدير / مديرة مدرسة",
    canonicalRolePackId: "principal",
    evidenceJobId: "principal",
    educatorRoleKey: "principal",
    assignedModelKey: "principal",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج رسمي (ص 50)",
  },
  {
    id: "vice_principal",
    label: "وكيل / وكيلة مدرسة",
    canonicalRolePackId: "deputy-academic",
    evidenceJobId: "vice_principal",
    educatorRoleKey: "vice_principal",
    assignedModelKey: "vice_principal",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج رسمي (ص 49)",
  },
  {
    id: "counselor",
    label: "موجّه / موجّهة طلابية",
    canonicalRolePackId: "counselor-student",
    evidenceJobId: "counselor",
    educatorRoleKey: "counselor",
    assignedModelKey: "counselor",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج رسمي (ص 42)",
  },
  {
    id: "activity_leader",
    label: "رائد / رائدة نشاط",
    canonicalRolePackId: "activity-leader",
    evidenceJobId: "activity_leader",
    educatorRoleKey: "teacher",
    assignedModelKey: "activity_leader",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج رسمي (ص 26)",
  },
  {
    id: "health_counselor",
    label: "موجّه / موجّهة صحية",
    canonicalRolePackId: "counselor-health",
    evidenceJobId: "health_counselor",
    educatorRoleKey: "teacher",
    assignedModelKey: "health_counselor",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج رسمي (ص 29)",
  },
  {
    id: "lab_tech",
    label: "محضّر / محضّرة مختبر",
    canonicalRolePackId: "lab-technician",
    evidenceJobId: "lab_technician",
    educatorRoleKey: "teacher",
    assignedModelKey: "lab_technician",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج رسمي (ص 38)",
  },
  {
    id: "lrc_specialist",
    label: "أمين / أمينة مصادر التعلم",
    canonicalRolePackId: "lrc-librarian",
    evidenceJobId: "librarian",
    educatorRoleKey: "teacher",
    assignedModelKey: null,
    validationStatus: "guidance_only",
    officialScoringEnabled: false,
    badgeAr: "تنظيم استرشادي",
  },
  {
    id: "kindergarten",
    label: "معلمة رياض أطفال",
    canonicalRolePackId: "kindergarten-teacher",
    evidenceJobId: "kindergarten",
    educatorRoleKey: "teacher",
    assignedModelKey: "kindergarten",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج رسمي (ص 32)",
  },
  {
    id: "sped_teacher",
    label: "معلم / معلمة تربية خاصة",
    canonicalRolePackId: "special-ed-teacher",
    evidenceJobId: "special_ed",
    educatorRoleKey: "teacher",
    assignedModelKey: "teacher",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج المعلم الرسمي (ص 14) + شواهد تخصصية",
  },
  {
    id: "gifted_coord",
    label: "منسق / منسقة الموهوبين",
    canonicalRolePackId: "gifted-coordinator",
    evidenceJobId: "teacher",
    educatorRoleKey: "teacher",
    assignedModelKey: "teacher",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    badgeAr: "نموذج المعلم الرسمي (ص 14) + شواهد الموهبة",
  },
  {
    id: "trainer",
    label: "مدرب / مدربة تطوير مهني",
    canonicalRolePackId: null,
    evidenceJobId: null,
    educatorRoleKey: "teacher",
    assignedModelKey: null,
    validationStatus: "guidance_only",
    officialScoringEnabled: false,
    badgeAr: "تنظيم استرشادي",
  },
  {
    id: "admin_staff",
    label: "كادر إداري / مساند",
    canonicalRolePackId: "admin-assistant",
    evidenceJobId: "admin_assistant",
    educatorRoleKey: "teacher",
    assignedModelKey: null,
    validationStatus: "guidance_only",
    officialScoringEnabled: false,
    badgeAr: "تنظيم استرشادي",
  },
  {
    id: "supervisor",
    label: "مشرف / مشرفة دعم التميز",
    canonicalRolePackId: "reviewer-supervisor",
    evidenceJobId: "supervisor",
    educatorRoleKey: "principal",
    assignedModelKey: null,
    validationStatus: "guidance_only",
    officialScoringEnabled: false,
    badgeAr: "ميثاق إشرافي استرشادي",
  },
] as const;

export const ROLE_ID_TO_CANONICAL_PACK: Readonly<Record<string, RolePackId>> = {
  // Canonical 16 role packs
  "teacher-general": "teacher-general",
  "teacher-distinguished": "teacher-distinguished",
  "deputy-academic": "deputy-academic",
  "deputy-student": "deputy-student",
  "deputy-school": "deputy-school",
  principal: "principal",
  "reviewer-supervisor": "reviewer-supervisor",
  "counselor-student": "counselor-student",
  "counselor-health": "counselor-health",
  "activity-leader": "activity-leader",
  "gifted-coordinator": "gifted-coordinator",
  "kindergarten-teacher": "kindergarten-teacher",
  "special-ed-teacher": "special-ed-teacher",
  "admin-assistant": "admin-assistant",
  "lab-technician": "lab-technician",
  "lrc-librarian": "lrc-librarian",
  // Legacy role pack aliases (3)
  "reviewer-internal": "reviewer-supervisor",
  "teacher-remedial": "teacher-general",
  "deputy-school-affairs": "deputy-school",
  // Onboarding IDs (13 mapped to packs; `trainer` is explicitly guidance_only with null pack)
  teacher: "teacher-general",
  vice_principal: "deputy-academic",
  counselor: "counselor-student",
  activity_leader: "activity-leader",
  health_counselor: "counselor-health",
  lab_tech: "lab-technician",
  lrc_specialist: "lrc-librarian",
  kindergarten: "kindergarten-teacher",
  sped_teacher: "special-ed-teacher",
  gifted_coord: "gifted-coordinator",
  admin_staff: "admin-assistant",
  supervisor: "reviewer-supervisor",
  // Evidence / all-jobs-standards IDs
  lab_technician: "lab-technician",
  librarian: "lrc-librarian",
  special_ed: "special-ed-teacher",
  admin_assistant: "admin-assistant",
} as const;

const CANONICAL_PACK_BINDINGS: Readonly<Record<RolePackId, RoleEvaluationBinding>> = {
  "teacher-general": {
    canonicalRolePackId: "teacher-general",
    onboardingRoleId: "teacher",
    evidenceJobId: "teacher",
    educatorRoleKey: "teacher",
    titleAr: "معلم / معلمة",
    assignedModelKey: "teacher",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "teacher-distinguished": {
    canonicalRolePackId: "teacher-distinguished",
    onboardingRoleId: "teacher",
    evidenceJobId: "teacher",
    educatorRoleKey: "teacher",
    titleAr: "معلم متميز / مرشح للتميز",
    assignedModelKey: "teacher",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "deputy-academic": {
    canonicalRolePackId: "deputy-academic",
    onboardingRoleId: "vice_principal",
    evidenceJobId: "vice_principal",
    educatorRoleKey: "vice_principal",
    titleAr: "وكيل الشؤون التعليمية",
    assignedModelKey: "vice_principal",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "deputy-student": {
    canonicalRolePackId: "deputy-student",
    onboardingRoleId: "vice_principal",
    evidenceJobId: "vice_principal",
    educatorRoleKey: "vice_principal",
    titleAr: "وكيل شؤون الطلاب",
    assignedModelKey: "vice_principal",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "deputy-school": {
    canonicalRolePackId: "deputy-school",
    onboardingRoleId: "vice_principal",
    evidenceJobId: "vice_principal",
    educatorRoleKey: "vice_principal",
    titleAr: "وكيل الشؤون المدرسية",
    assignedModelKey: "vice_principal",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  principal: {
    canonicalRolePackId: "principal",
    onboardingRoleId: "principal",
    evidenceJobId: "principal",
    educatorRoleKey: "principal",
    titleAr: "مدير / مديرة المدرسة",
    assignedModelKey: "principal",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "reviewer-supervisor": {
    canonicalRolePackId: "reviewer-supervisor",
    onboardingRoleId: "supervisor",
    evidenceJobId: "supervisor",
    educatorRoleKey: "principal",
    titleAr: "مراجع داخلي / مشرف",
    assignedModelKey: null,
    specialtyOverlayId: null,
    validationStatus: "guidance_only",
    officialScoringEnabled: false,
    guidanceOnlyReasonAr: "تُقيَّم التشكيلات الإشرافية بميثاق أهداف وجدارات مخصص (ص 62–63) ولا تُحسب بدرجة نموذج أوزان ثابتة.",
  },
  "counselor-student": {
    canonicalRolePackId: "counselor-student",
    onboardingRoleId: "counselor",
    evidenceJobId: "counselor",
    educatorRoleKey: "counselor",
    titleAr: "موجه / موجهة طلابية",
    assignedModelKey: "counselor",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "counselor-health": {
    canonicalRolePackId: "counselor-health",
    onboardingRoleId: "health_counselor",
    evidenceJobId: "health_counselor",
    educatorRoleKey: "teacher",
    titleAr: "موجه / موجهة صحية",
    assignedModelKey: "health_counselor",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "activity-leader": {
    canonicalRolePackId: "activity-leader",
    onboardingRoleId: "activity_leader",
    evidenceJobId: "activity_leader",
    educatorRoleKey: "teacher",
    titleAr: "رائد / رائدة النشاط الطلابي",
    assignedModelKey: "activity_leader",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "gifted-coordinator": {
    canonicalRolePackId: "gifted-coordinator",
    onboardingRoleId: "gifted_coord",
    evidenceJobId: "teacher",
    educatorRoleKey: "teacher",
    titleAr: "منسق / منسقة الموهبة",
    assignedModelKey: "teacher",
    specialtyOverlayId: "gifted",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "kindergarten-teacher": {
    canonicalRolePackId: "kindergarten-teacher",
    onboardingRoleId: "kindergarten",
    evidenceJobId: "kindergarten",
    educatorRoleKey: "teacher",
    titleAr: "معلمة رياض أطفال",
    assignedModelKey: "kindergarten",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "special-ed-teacher": {
    canonicalRolePackId: "special-ed-teacher",
    onboardingRoleId: "sped_teacher",
    evidenceJobId: "special_ed",
    educatorRoleKey: "teacher",
    titleAr: "معلم / معلمة التربية الخاصة",
    assignedModelKey: "teacher",
    specialtyOverlayId: "special_ed",
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "admin-assistant": {
    canonicalRolePackId: "admin-assistant",
    onboardingRoleId: "admin_staff",
    evidenceJobId: "admin_assistant",
    educatorRoleKey: "teacher",
    titleAr: "مساعد إداري / سكرتارية",
    assignedModelKey: null,
    specialtyOverlayId: null,
    validationStatus: "guidance_only",
    officialScoringEnabled: false,
    guidanceOnlyReasonAr: "لا يوجد نموذج أوزان تعليمي ثابت للمساعد الإداري؛ يُستخدم للتنظيم الاسترشادي فقط.",
  },
  "lab-technician": {
    canonicalRolePackId: "lab-technician",
    onboardingRoleId: "lab_tech",
    evidenceJobId: "lab_technician",
    educatorRoleKey: "teacher",
    titleAr: "محضر / محضرة مختبر",
    assignedModelKey: "lab_technician",
    specialtyOverlayId: null,
    validationStatus: "verified_official",
    officialScoringEnabled: true,
    guidanceOnlyReasonAr: null,
  },
  "lrc-librarian": {
    canonicalRolePackId: "lrc-librarian",
    onboardingRoleId: "lrc_specialist",
    evidenceJobId: "librarian",
    educatorRoleKey: "teacher",
    titleAr: "أمين / أمينة مصادر التعلم",
    assignedModelKey: null,
    specialtyOverlayId: null,
    validationStatus: "guidance_only",
    officialScoringEnabled: false,
    guidanceOnlyReasonAr: "لا يوجد نموذج أوزان وزاري مستقل لأمين مصادر التعلم ضمن الإصدار الثاني؛ يُستخدم للتنظيم الاسترشادي فقط.",
  },
};

const TRAINER_GUIDANCE_BINDING: RoleEvaluationBinding = {
  canonicalRolePackId: null,
  onboardingRoleId: "trainer",
  evidenceJobId: null,
  educatorRoleKey: "teacher",
  titleAr: "مدرب / مدربة تطوير مهني",
  assignedModelKey: null,
  specialtyOverlayId: "trainer",
  validationStatus: "guidance_only",
  officialScoringEnabled: false,
  guidanceOnlyReasonAr: "لا يوجد نموذج أوزان مدرسي ثابت لمدرب التطوير المهني ضمن الإصدار الثاني؛ يُستخدم للتنظيم الاسترشادي فقط.",
};

/**
 * Resolves any onboarding role ID, role pack ID/alias, or evidence job ID to its canonical `RolePackId`.
 * Uses explicit stable ID lookup — NEVER array indices.
 */
export function resolveCanonicalRolePackId(rawId: string | null | undefined): RolePackId | null {
  if (!rawId) return null;
  const trimmed = rawId.trim();
  if (!trimmed) return null;
  if (Object.prototype.hasOwnProperty.call(ROLE_ID_TO_CANONICAL_PACK, trimmed)) {
    return ROLE_ID_TO_CANONICAL_PACK[trimmed]!;
  }
  const lower = trimmed.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(ROLE_ID_TO_CANONICAL_PACK, lower)) {
    return ROLE_ID_TO_CANONICAL_PACK[lower]!;
  }
  return null;
}

/**
 * Resolves any role identifier (onboarding ID, role pack ID/alias, evidence job ID, or onboarding Arabic label)
 * to its unified canonical binding, official MoE model (if verified), or `guidance_only` designation.
 */
export function resolveRoleEvaluationBinding(
  rawIdOrLabel: string | null | undefined,
): RoleEvaluationBinding | null {
  if (!rawIdOrLabel) return null;
  const trimmed = rawIdOrLabel.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower === "trainer") {
    return TRAINER_GUIDANCE_BINDING;
  }

  const canonical = resolveCanonicalRolePackId(trimmed);
  if (canonical) {
    return CANONICAL_PACK_BINDINGS[canonical];
  }

  // Fallback by exact onboarding Arabic display label (never fuzzy substring or index!)
  const byOnboardingLabel = ONBOARDING_ROLE_CATALOG.find(entry => entry.label === trimmed);
  if (byOnboardingLabel) {
    if (byOnboardingLabel.id === "trainer") return TRAINER_GUIDANCE_BINDING;
    if (byOnboardingLabel.canonicalRolePackId) {
      return CANONICAL_PACK_BINDINGS[byOnboardingLabel.canonicalRolePackId];
    }
  }

  // Exact RolePackRegistry titleAr fallback
  const byPackTitle = ROLE_PACK_LIST.find(pack => pack.titleAr === trimmed);
  if (byPackTitle && byPackTitle.id in CANONICAL_PACK_BINDINGS) {
    return CANONICAL_PACK_BINDINGS[byPackTitle.id as RolePackId];
  }

  return null;
}

// ── v8.0-S2 Role Unification: 18 Named Saudi School Roles ↔ 24 Registry Entries (16 primary + 3 aliases + 5 teams) ──

export const CANONICAL_SAUDI_ROLE_IDS_18 = [
  "teacher-general",
  "teacher-distinguished",
  "principal",
  "deputy-academic",
  "deputy-student",
  "deputy-school",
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
  "pe-teacher",
  "career-guidance",
] as const;

export type CanonicalSaudiRoleId = (typeof CANONICAL_SAUDI_ROLE_IDS_18)[number];

export type CanonicalSaudiRoleDefinition = {
  readonly id: CanonicalSaudiRoleId;
  readonly order: number;
  readonly titleAr: string;
  readonly titleMaleAr: string;
  readonly titleFemaleAr: string;
  readonly category: RolePackCategory;
  readonly primaryRolePackId: RolePackId;
  readonly mappedRolePackIds: readonly AcceptedRolePackId[];
  readonly mappedTeamPackIds: readonly TeamPackId[];
  readonly onboardingRoleId: OnboardingRoleId | null;
  readonly officialEvaluationModelKey: OfficialEvaluationModelKey | null;
  readonly isSpecialistRestricted: boolean;
  readonly isV8Addition: boolean;
  readonly descriptionAr: string;
};

/**
 * Total count of existing role-pack & committee registry entries in this file:
 * 16 primary `ROLE_PACK_IDS` + 3 legacy `ROLE_PACK_ALIAS_IDS` + 5 `TEAM_PACK_IDS` = 24.
 */
export const ROLE_PACK_REGISTRY_ENTRY_COUNT =
  ROLE_PACK_IDS.length + ROLE_PACK_ALIAS_IDS.length + TEAM_PACK_IDS.length;

/**
 * Unified v8 canonical registry of all 18 named Saudi school roles mapped cleanly
 * onto the 24 existing registry entries (16 primary packs + 3 aliases + 5 committees)
 * while preserving 100% backward compatibility with `ROLE_PACK_IDS`, `TEAM_PACK_LIST`,
 * and `ONBOARDING_ROLE_CATALOG`.
 */
export const CANONICAL_SAUDI_ROLES_18: readonly CanonicalSaudiRoleDefinition[] = [
  {
    id: "teacher-general",
    order: 1,
    titleAr: "معلم / معلمة",
    titleMaleAr: "المعلم",
    titleFemaleAr: "المعلمة",
    category: "teaching",
    primaryRolePackId: "teacher-general",
    mappedRolePackIds: ["teacher-general", "teacher-remedial"],
    mappedTeamPackIds: ["team-nafs-outcomes", "team-pd-plc", "team-partnership-vol"],
    onboardingRoleId: "teacher",
    officialEvaluationModelKey: "teacher",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "التدريس الصفي وتوزيع المنهج والاختبارات والقياس القبلي والبعدي والخطط العلاجية وملف الإنجاز.",
  },
  {
    id: "teacher-distinguished",
    order: 2,
    titleAr: "معلم متميز / معلمة متميزة",
    titleMaleAr: "المعلم المتميز",
    titleFemaleAr: "المعلمة المتميزة",
    category: "teaching",
    primaryRolePackId: "teacher-distinguished",
    mappedRolePackIds: ["teacher-distinguished"],
    mappedTeamPackIds: ["team-eval-quality", "team-nafs-outcomes", "team-pd-plc"],
    onboardingRoleId: "teacher",
    officialEvaluationModelKey: "teacher",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "ملفات الترشح لجوائز التميز ومجتمعات التعلم المهنية والإنتاج المعرفي والدرس التطبيقي.",
  },
  {
    id: "principal",
    order: 3,
    titleAr: "مدير / مديرة المدرسة",
    titleMaleAr: "مدير المدرسة",
    titleFemaleAr: "مديرة المدرسة",
    category: "leadership",
    primaryRolePackId: "principal",
    mappedRolePackIds: ["principal"],
    mappedTeamPackIds: [
      "team-eval-quality",
      "team-nafs-outcomes",
      "team-pd-plc",
      "team-safety-awareness",
      "team-partnership-vol",
    ],
    onboardingRoleId: "principal",
    officialEvaluationModelKey: "principal",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "القيادة المدرسية والخطة التشغيلية والتقويم الذاتي (ETEC) واللجان والتكليفات واعتماد المخرجات.",
  },
  {
    id: "deputy-academic",
    order: 4,
    titleAr: "وكيل / وكيلة الشؤون التعليمية",
    titleMaleAr: "وكيل الشؤون التعليمية",
    titleFemaleAr: "وكيلة الشؤون التعليمية",
    category: "leadership",
    primaryRolePackId: "deputy-academic",
    mappedRolePackIds: ["deputy-academic"],
    mappedTeamPackIds: ["team-eval-quality", "team-nafs-outcomes", "team-pd-plc"],
    onboardingRoleId: "vice_principal",
    officialEvaluationModelKey: "vice_principal",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "إدارة التعليم والتحصيل الدراسي ونافس والاختبارات والزيارات الإشرافية والخطط الدراسية.",
  },
  {
    id: "deputy-student",
    order: 5,
    titleAr: "وكيل / وكيلة شؤون الطلاب",
    titleMaleAr: "وكيل شؤون الطلاب",
    titleFemaleAr: "وكيلة شؤون الطالبات",
    category: "leadership",
    primaryRolePackId: "deputy-student",
    mappedRolePackIds: ["deputy-student"],
    mappedTeamPackIds: ["team-eval-quality", "team-safety-awareness", "team-partnership-vol"],
    onboardingRoleId: "vice_principal",
    officialEvaluationModelKey: "vice_principal",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "الانتظام والانضباط المدرسي وأعذار الغياب ولجان شؤون الطلبة والتكامل مع التوجيه.",
  },
  {
    id: "deputy-school",
    order: 6,
    titleAr: "وكيل / وكيلة الشؤون المدرسية",
    titleMaleAr: "وكيل الشؤون المدرسية",
    titleFemaleAr: "وكيلة الشؤون المدرسية",
    category: "leadership",
    primaryRolePackId: "deputy-school",
    mappedRolePackIds: ["deputy-school", "deputy-school-affairs"],
    mappedTeamPackIds: ["team-eval-quality", "team-safety-awareness"],
    onboardingRoleId: "vice_principal",
    officialEvaluationModelKey: "vice_principal",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "التشغيل المدرسي والجدول والمناوبة والانتظار العادل والميزانية والتجهيزات والأمن والسلامة.",
  },
  {
    id: "reviewer-supervisor",
    order: 7,
    titleAr: "مراجع داخلي / مشرف تربوي",
    titleMaleAr: "المشرف التربوي",
    titleFemaleAr: "المشرفة التربوية",
    category: "leadership",
    primaryRolePackId: "reviewer-supervisor",
    mappedRolePackIds: ["reviewer-supervisor", "reviewer-internal"],
    mappedTeamPackIds: ["team-eval-quality", "team-pd-plc"],
    onboardingRoleId: "supervisor",
    officialEvaluationModelKey: null,
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "المراجعة الداخلية المستقلة وفحص جاهزية التقويم الذاتي واعتماد الشواهد والزيارات الإشرافية.",
  },
  {
    id: "counselor-student",
    order: 8,
    titleAr: "موجه / موجهة طلابية",
    titleMaleAr: "الموجه الطلابي",
    titleFemaleAr: "الموجهة الطلابية",
    category: "counseling",
    primaryRolePackId: "counselor-student",
    mappedRolePackIds: ["counselor-student"],
    mappedTeamPackIds: ["team-safety-awareness"],
    onboardingRoleId: "counselor",
    officialEvaluationModelKey: "counselor",
    isSpecialistRestricted: true,
    isV8Addition: false,
    descriptionAr: "خطة التوجيه الطلابي ودراسة الحالات الفردية ومتابعة السلوك والمواظبة وفق ضوابط الخصوصية.",
  },
  {
    id: "counselor-health",
    order: 9,
    titleAr: "موجه / موجهة صحية",
    titleMaleAr: "الموجه الصحي",
    titleFemaleAr: "الموجهة الصحية",
    category: "counseling",
    primaryRolePackId: "counselor-health",
    mappedRolePackIds: ["counselor-health"],
    mappedTeamPackIds: ["team-safety-awareness"],
    onboardingRoleId: "health_counselor",
    officialEvaluationModelKey: "health_counselor",
    isSpecialistRestricted: true,
    isV8Addition: false,
    descriptionAr: "الصحة المدرسية وحصر الحالات الصحية والعيادة والمقصف وبرامج التوعية الوقائية بخصوصية تامة.",
  },
  {
    id: "activity-leader",
    order: 10,
    titleAr: "رائد / رائدة النشاط الطلابي",
    titleMaleAr: "رائد النشاط الطلابي",
    titleFemaleAr: "رائدة النشاط الطلابي",
    category: "specialist",
    primaryRolePackId: "activity-leader",
    mappedRolePackIds: ["activity-leader"],
    mappedTeamPackIds: ["team-pd-plc", "team-safety-awareness", "team-partnership-vol"],
    onboardingRoleId: "activity_leader",
    officialEvaluationModelKey: "activity_leader",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "خطة النشاط الطلابي والأندية والإذاعة المدرسية وتوثيق ساعات التطوع والمناسبات الوطنية.",
  },
  {
    id: "gifted-coordinator",
    order: 11,
    titleAr: "منسق / منسقة الموهبة",
    titleMaleAr: "منسق الموهوبين",
    titleFemaleAr: "منسقة الموهوبات",
    category: "specialist",
    primaryRolePackId: "gifted-coordinator",
    mappedRolePackIds: ["gifted-coordinator"],
    mappedTeamPackIds: ["team-partnership-vol"],
    onboardingRoleId: "gifted_coord",
    officialEvaluationModelKey: "teacher",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "اكتشاف ورعاية الموهوبين وبرامج الإثراء والمسابقات الوطنية والدولية وتوثيق الإنجازات.",
  },
  {
    id: "kindergarten-teacher",
    order: 12,
    titleAr: "معلمة رياض أطفال",
    titleMaleAr: "معلم الطفولة المبكرة",
    titleFemaleAr: "معلمة رياض الأطفال",
    category: "specialist",
    primaryRolePackId: "kindergarten-teacher",
    mappedRolePackIds: ["kindergarten-teacher"],
    mappedTeamPackIds: ["team-safety-awareness"],
    onboardingRoleId: "kindergarten",
    officialEvaluationModelKey: "kindergarten",
    isSpecialistRestricted: true,
    isV8Addition: false,
    descriptionAr: "وحدات الطفولة المبكرة وملاحظات النمو النمائي للطفل وملف الإنجاز التراكمي للبراعم.",
  },
  {
    id: "special-ed-teacher",
    order: 13,
    titleAr: "معلم / معلمة التربية الخاصة",
    titleMaleAr: "معلم التربية الخاصة",
    titleFemaleAr: "معلمة التربية الخاصة",
    category: "specialist",
    primaryRolePackId: "special-ed-teacher",
    mappedRolePackIds: ["special-ed-teacher"],
    mappedTeamPackIds: ["team-nafs-outcomes"],
    onboardingRoleId: "sped_teacher",
    officialEvaluationModelKey: "teacher",
    isSpecialistRestricted: true,
    isV8Addition: false,
    descriptionAr: "الخطط التربوية الفردية (IEP) وصعوبات التعلم والتدخل المبكر والتكييفات الصفية الوقائية.",
  },
  {
    id: "admin-assistant",
    order: 14,
    titleAr: "مساعد إداري / سكرتارية",
    titleMaleAr: "المساعد الإداري",
    titleFemaleAr: "المساعدة الإدارية",
    category: "support",
    primaryRolePackId: "admin-assistant",
    mappedRolePackIds: ["admin-assistant"],
    mappedTeamPackIds: ["team-partnership-vol"],
    onboardingRoleId: "admin_staff",
    officialEvaluationModelKey: null,
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "الصادر والوارد والتعاميم وسجلات الاستئذان والمحاضر والتوثيق الإداري المدرسي.",
  },
  {
    id: "lab-technician",
    order: 15,
    titleAr: "محضر / محضرة مختبر",
    titleMaleAr: "محضر المختبر",
    titleFemaleAr: "محضرة المختبر",
    category: "support",
    primaryRolePackId: "lab-technician",
    mappedRolePackIds: ["lab-technician"],
    mappedTeamPackIds: ["team-safety-awareness"],
    onboardingRoleId: "lab_tech",
    officialEvaluationModelKey: "lab_technician",
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "تجهيز التجارب العملية وجرد العهد والكيماويات وسجلات الأمن والسلامة المخبرية.",
  },
  {
    id: "lrc-librarian",
    order: 16,
    titleAr: "أمين / أمينة مصادر التعلم",
    titleMaleAr: "أمين مصادر التعلم",
    titleFemaleAr: "أمينة مصادر التعلم",
    category: "support",
    primaryRolePackId: "lrc-librarian",
    mappedRolePackIds: ["lrc-librarian"],
    mappedTeamPackIds: ["team-pd-plc"],
    onboardingRoleId: "lrc_specialist",
    officialEvaluationModelKey: null,
    isSpecialistRestricted: false,
    isV8Addition: false,
    descriptionAr: "إدارة مركز مصادر التعلم والحجوزات والإعارة ومبادرات القراءة والبحث والمحتوى التعليمي.",
  },
  {
    id: "pe-teacher",
    order: 17,
    titleAr: "معلم / معلمة التربية البدنية",
    titleMaleAr: "معلم التربية البدنية",
    titleFemaleAr: "معلمة التربية البدنية",
    category: "teaching",
    primaryRolePackId: "teacher-general",
    mappedRolePackIds: ["teacher-general"],
    mappedTeamPackIds: ["team-safety-awareness", "team-partnership-vol"],
    onboardingRoleId: "teacher",
    officialEvaluationModelKey: "teacher",
    isSpecialistRestricted: false,
    isV8Addition: true,
    descriptionAr: "التربية البدنية والدوري المدرسي واختبارات اللياقة وسلامة الملاعب بضوابط الإعفاء الطبي الوقائي.",
  },
  {
    id: "career-guidance",
    order: 18,
    titleAr: "منسق / منسقة التوجيه المهني والمسارات",
    titleMaleAr: "منسق التوجيه المهني والمسارات",
    titleFemaleAr: "منسقة التوجيه المهني والمسارات",
    category: "counseling",
    primaryRolePackId: "counselor-student",
    mappedRolePackIds: ["counselor-student"],
    mappedTeamPackIds: ["team-partnership-vol", "team-pd-plc"],
    onboardingRoleId: "counselor",
    officialEvaluationModelKey: "counselor",
    isSpecialistRestricted: false,
    isV8Addition: true,
    descriptionAr: "التوجيه المهني ومسارات المرحلة الثانوية ومعارض المهن ومواءمة الميول الجامعية والمهنية.",
  },
] as const;

export const CANONICAL_SAUDI_ROLES_18_BY_ID: Readonly<
  Record<CanonicalSaudiRoleId, CanonicalSaudiRoleDefinition>
> = Object.freeze(
  Object.fromEntries(
    CANONICAL_SAUDI_ROLES_18.map(role => [role.id, role]),
  ) as Record<CanonicalSaudiRoleId, CanonicalSaudiRoleDefinition>,
);

/**
 * Resolves any canonical 18-role ID, primary/alias role-pack ID, onboarding ID, or evidence job ID
 * to its `CanonicalSaudiRoleDefinition` in `CANONICAL_SAUDI_ROLES_18`.
 */
export function resolveCanonicalSaudiRole18(
  rawId: string | null | undefined,
): CanonicalSaudiRoleDefinition | null {
  if (!rawId) return null;
  const trimmed = rawId.trim().toLowerCase();
  if (!trimmed) return null;
  if (Object.prototype.hasOwnProperty.call(CANONICAL_SAUDI_ROLES_18_BY_ID, trimmed)) {
    return CANONICAL_SAUDI_ROLES_18_BY_ID[trimmed as CanonicalSaudiRoleId];
  }
  const canonicalPack = resolveCanonicalRolePackId(trimmed);
  if (
    canonicalPack &&
    Object.prototype.hasOwnProperty.call(CANONICAL_SAUDI_ROLES_18_BY_ID, canonicalPack)
  ) {
    return CANONICAL_SAUDI_ROLES_18_BY_ID[canonicalPack as CanonicalSaudiRoleId];
  }
  return null;
}


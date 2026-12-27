import { TEACHER_PERFORMANCE_MODEL } from "../shared/teacher-performance-model";
import { neutralizeUntrustedAiContent } from "./ai-data-policy";
import { extractDigitalPdfProvenance } from "./pdf-import-reader";

export type ClassificationSignalType =
  | "native_text"
  | "table_cells"
  | "ocr_text"
  | "filename_only_limited";

export type ClassificationConfidenceCategory = "high" | "medium" | "low" | "abstained";

export type ProposedEvidenceRole =
  | "execution_proof"
  | "supporting_material"
  | "impact_measurement";

export type AllowedCriterionOption = {
  id: string;
  titleAr: string;
  clauses: Array<{
    id: string;
    titleAr: string;
    keywords?: string[];
  }>;
};

export type ProposalBindingContext = {
  schoolId: number | null;
  userId: number;
  role: string;
  modelVersion: string;
  workRevision: number;
  selectedAssetId: number;
};

export type ClassificationTableCell = {
  page: number;
  row: number;
  col: number;
  text: string;
};

export type ContentClassificationInput = {
  assetId: number;
  assetRevision: string;
  fileName: string;
  mimeType?: string;
  pdfBuffer?: Buffer;
  extractedText?: string;
  tableCells?: ClassificationTableCell[];
  ocrText?: string;
  ocrAllowed?: boolean;
  allowedCriteria: readonly AllowedCriterionOption[];
  bindingContext: ProposalBindingContext;
  supportedRoles?: readonly string[];
};

export type ClassificationProvenance = {
  assetId: number;
  assetRevision: string;
  page: number | null;
  cell?: { row: number; col: number } | null;
  excerpt: string | null;
  signalUsed: ClassificationSignalType;
};

export type ContentClassificationProposal = {
  status: "proposed" | "needs_clarification" | "abstained";
  criterionId: string | null;
  clauseId: string | null;
  criterionTitleAr: string | null;
  clauseTitleAr: string | null;
  modelVersion: string;
  proposedEvidenceRole: ProposedEvidenceRole | null;
  signalType: ClassificationSignalType;
  limitedSignalDisclosed: boolean;
  limitedSignalNoticeAr: string | null;
  provenance: ClassificationProvenance;
  supportedFact: string | null;
  reasonAr: string;
  confidenceCategory: ClassificationConfidenceCategory;
  confidenceScore: number;
  missingFactAr: string | null;
  recommendedActionAr: string;
  abstentionReasonAr: string | null;
  clarificationQuestionAr: string | null;
  injectionAttemptDetected: boolean;
  requiresHumanReview: true;
  reviewState: "pending_review";
  bindingContext: ProposalBindingContext;
  /** Total characters extracted from readable document content (including digital PDFs & tables). */
  extractedCharCount?: number;
  /** Ranked non-winning alternative criteria scored on the same normalized content. */
  rankedAlternatives?: Array<{ criterionId: string; titleAr: string; score: number }>;
};

export type ReviewedClassificationDecision = {
  decision: "accepted" | "edited" | "rejected";
  decidedByUserId: number;
  decidedAt: string;
  criterionId: string | null;
  clauseId: string | null;
  evidenceRole: ProposedEvidenceRole | null;
  noteAr?: string;
  sourceProposalAssetId: number;
  sourceAssetRevision: string;
};

const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g;

function normalizeArabicText(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06f0))
    .toLowerCase();
}

/**
 * Curated semantic signal lexicon per MoE performance criterion theme across ALL 12 roles
 * (teacher, principal, vice_principal, health_counselor, lab_technician, counselor,
 * activity_leader, kindergarten, special_ed, supervisor, librarian, admin_assistant)
 * + bilingual English signals for digital PDFs (A24/V05/NEW-AI-004).
 * Content is scored strictly from actual extracted document/cell text — NEVER filename when content exists.
 */
const CRITERION_SEMANTIC_SIGNALS: ReadonlyArray<{
  themeKey: string;
  titleMatches: RegExp;
  strongTerms: readonly string[];
  supportTerms: readonly string[];
}> = [
  {
    themeKey: "duties",
    titleMatches: /الواجبات الوظيفيه|الالتزام بالانظمه|المسؤوليه|الاعمال الاداريه/,
    strongTerms: ["الواجبات الوظيفيه", "سجل الدوام", "الحضور والانصراف", "جدول الحصص", "الاشراف اليومي", "متابعه الواجبات", "خطه اسبوعيه", "المناوبه", "اللوائح الاداريه", "attendance log", "duty schedule"],
    supportTerms: ["انتظام", "انضباط", "التكليف", "مسؤوليه", "دوام", "سلوك وظيفي"],
  },
  {
    themeKey: "plc",
    titleMatches: /المجتمع المهني|التعلم المهني|العمل الجماعي/,
    strongTerms: ["مجتمع التعلم المهني", "مجتمعات التعلم المهنيه", "plc", "تبادل الزيارات", "درس تطبيقي", "بحث الدرس", "تبادل الخبرات", "مشاركه مورد", "محضر لقاء مهني", "peer observation", "professional learning community"],
    supportTerms: ["الزملاء", "المعلمات", "المعلمين", "تطوير مهني", "ورشه تربويه", "دورات"],
  },
  {
    themeKey: "parents",
    titleMatches: /اولياء الامور|ولي الامر|الشراكه الاسريه|الاسره/,
    strongTerms: ["اولياء الامور", "ولي الامر", "اتفاقيه دعم", "اتفاق دعم", "مجلس الاباء", "مجلس الامهات", "تواصل مع الاسره", "اشعار ولي الامر", "استجابه ولي الامر", "parent communication", "family meeting", "guardian support", "parent-teacher"],
    supportTerms: ["الاسره", "متابعه منزليه", "لقاء اولياء", "parents", "guardian", "family"],
  },
  {
    themeKey: "strategies",
    titleMatches: /استراتيجيات|تنويع التدريس|التدريس|التعلم باللعب|برامج.*الطفوله/,
    strongTerms: ["استراتيجيه", "التعلم التعاوني", "التعلم النشط", "التدريس المتمايز", "فكر زاوج شارك", "سقالات التعلم", "تنويع التدريس", "التفكير الناقد", "القراءه الموجهه", "صعوبات التعلم", "التكييفات التربويه", "الوسائل المسانده", "differentiated instruction", "active learning", "cooperative learning"],
    supportTerms: ["طريقتين", "حاجتين مختلفتين", "تكييف النشاط", "تمايز", "استقصاء"],
  },
  {
    themeKey: "results_improvement",
    titleMatches: /تحسين نتائج|تحسين النتائج|تحسين مستوي اداء المدرسه|نواتج التعلم/,
    strongTerms: ["تحسين النتائج", "القياس القبلي", "القياس البعدي", "خطه علاجيه", "تدخل علاجي", "اعاده القياس", "ارتفاع نسبه الاتقان", "الفاقد التعليمي", "نافس", "pre-post", "learning outcomes", "remedial plan"],
    supportTerms: ["تحسن", "متابعه", "علاجي", "اثرائي", "تحصيل"],
  },
  {
    themeKey: "learning_plan",
    titleMatches: /خطه التعلم|التخطيط|الخطط المدرسيه|الخطه التشغيليه|خطط التوجيه/,
    strongTerms: ["خطه التعلم", "تحضير الدرس", "توزيع المنهج", "تعديل الخطه", "دوره التعلم الخماسيه", "تصنيف بلوم", "نواتج التعلم", "الخطه التشغيليه", "خطط الطوارئ", "الخطه التربويه الفرديه", "الخطه التعليميه الفرديه", "iep", "الاهداف الفرديه", "lesson plan", "operational plan"],
    supportTerms: ["اهداف الدرس", "التمهيد", "التهيئه", "خطه سنويه", "متابعه الخطط"],
  },
  {
    themeKey: "learning_tech",
    titleMatches: /تقنيات|وسائل التعلم|التقنيه|المنصات الرقميه/,
    strongTerms: ["تقنيات التعلم", "منصه مدرستي", "نشاط رقمي", "تطبيق تفاعلي", "محاكاه رقميه", "سبوره ذكيه", "اداه رقميه", "كبسوله تفاعليه", "المنصات الرقميه", "تفعيل المنصات", "digital platform", "interactive learning"],
    supportTerms: ["رقمي", "الكتروني", "تقني", "تفاعلي", "منصه"],
  },
  {
    themeKey: "environment",
    titleMatches: /بيئه تعليميه|البيئه التعليميه|البيئه المدرسيه|البيئه الامنه|الاركان/,
    strongTerms: ["البيئه التعليميه", "تنظيم الفصل", "الاركان التعليميه", "السلامه الصفيه", "تهيئه البيئه", "الوصول الشامل", "مصادر التعلم", "البيئه المدرسيه الامنه", "safe learning environment"],
    supportTerms: ["تنظيم المقاعد", "بيئه جاذبه", "مناخ صفي", "بيئه امنه"],
  },
  {
    themeKey: "classroom_mgmt",
    titleMatches: /الاداره الصفيه|الانضباط المدرسي|السلوك الايجابي/,
    strongTerms: ["الاداره الصفيه", "الروتين الصفي", "اداره وقت التعلم", "تعزيز السلوك الايجابي", "قواعد الصف", "الانضباط الصفي", "الانضباط المدرسي", "لائحه السلوك والمواظبه", "classroom management", "positive behavior"],
    supportTerms: ["سلوك", "اداره الحصه", "ضبط الصف", "مواظبه"],
  },
  {
    themeKey: "diagnostics",
    titleMatches: /تحليل.*نتائج|التحليل والتشخيص|تشخيص|تقييم.*التشخيص/,
    strongTerms: ["تحليل النتائج", "تشخيص الاخطاء", "الاخطاء الشائعه", "مصفوفه المهارات", "اختبار تشخيصي", "تحليل حسب المهاره", "جدول المواصفات", "درجه الاتقان", "diagnostic assessment", "error analysis"],
    supportTerms: ["تشخيص", "تحليل", "مهاره", "توزيع الدرجات"],
  },
  {
    themeKey: "assessment",
    titleMatches: /تنوع.*التقويم|اساليب التقويم|التقويم|تقييم اداء المنسوبين|التغذيه الراجعه/,
    strongTerms: ["تنوع التقويم", "التقويم التكويني", "التقويم البنائي", "سلم تقدير", "قائمه شطب", "ملف انجاز الطالب", "التغذيه الراجعه", "مهمه ادائيه", "تقييم اداء المنسوبين", "مؤشرات الاداء", "formative assessment", "rubric"],
    supportTerms: ["معيار تصحيح", "تقويم ذاتي", "تقويم الاقران", "تقييم دوري"],
  },
  // Leadership / Principal / Vice Principal themes
  {
    themeKey: "resources_mgmt",
    titleMatches: /اداره الموارد|الموارد الماليه|الميزانيه|العهد|تنظيم مصادر التعلم/,
    strongTerms: ["اداره الموارد", "جرد العهد", "التقرير المالي", "الميزانيه التشغيليه", "الموارد الماليه والماديه", "توزيع المهام والمسؤوليات", "فهرسه المصادر", "سجل الاعاره"],
    supportTerms: ["الموارد", "الميزانيه", "العهد", "الماليه", "تجهيزات", "مصادر"],
  },
  {
    themeKey: "initiatives_dev",
    titleMatches: /المبادرات النوعيه|التطوير المهني|المرونه|اداره الازمات/,
    strongTerms: ["مبادره نوعيه", "مبادرات تطويريه", "خطه التطوير المهني", "الاحتياجات التدريبيه", "التدريب الداخلي", "اداره الازمات", "خطه الطوارئ والاخلاء", "مبادرات وزاريه"],
    supportTerms: ["مبادره", "تدريب", "تطوير", "طوارئ", "ازمات"],
  },
  // Health Counselor themes (separated so programs, cases, and environment do not tie)
  {
    themeKey: "health_programs",
    titleMatches: /البرامج الصحيه|التوعيه الصحيه|التوجيه الصحي|الوقائيه/,
    strongTerms: ["التوعيه الصحيه", "البرامج الصحيه المدرسيه", "الوقايه الصحيه", "مكافحه العدوي", "التطعيم", "حمله توعيه صحيه", "الخطه المشتركه للبرامج الصحيه"],
    supportTerms: ["توعيه صحيه", "وقايه", "تثقيف صحي"],
  },
  {
    themeKey: "health_cases",
    titleMatches: /حصر الحالات الصحيه|الحالات الصحيه|العياده|الاسعاف/,
    strongTerms: ["حصر الحالات الصحيه", "الحالات الصحيه المزمنه", "الملف الصحي", "العياده المدرسيه", "الاسعافات الاوليه", "المركز الصحي"],
    supportTerms: ["حالات صحيه", "اسعاف", "عياده", "طبي"],
  },
  {
    themeKey: "health_environment",
    titleMatches: /البيئه الصحيه|المقصف/,
    strongTerms: ["البيئه الصحيه المدرسيه", "فحص المقصف", "المقصف المدرسي", "سلامه المياه", "مياه الشرب", "نظافه البيئه الصحيه"],
    supportTerms: ["مقصف", "بيئه صحيه", "مياه", "نظافه"],
  },
  // Lab Technician themes (separated so prep/supplies, safety, and devices/reports do not tie)
  {
    themeKey: "lab_prep_supplies",
    titleMatches: /تحضير وتجهيز المختبر|المستلزمات|التجارب العلميه|خطه يوميه لانشطه المختبر/,
    strongTerms: ["تحضير وتجهيز المختبر", "تجهيز المختبر", "جرد اطقم المختبر", "اطقم المختبر", "جدول التجارب العمليه", "تجهيز التجارب العلميه", "المستلزمات اللازمه للتجارب", "الادوات المخبريه"],
    supportTerms: ["تجهيز", "اطقم", "تجارب", "مستلزمات", "مخبريه"],
  },
  {
    themeKey: "lab_safety",
    titleMatches: /السلامه المهنيه|السلامه المخبريه|المواد الكيميائيه/,
    strongTerms: ["السلامه المهنيه", "السلامه المخبريه", "المواد الكيميائيه", "تخزين الكيماويات", "طفايه الحريق", "خزانه الغازات", "اشتراطات السلامه"],
    supportTerms: ["سلامه", "كيميائيه", "طفايه", "مخاطر"],
  },
  {
    themeKey: "lab_devices_reports",
    titleMatches: /تهيئه وتسليم الاجهزه|تقارير دوريه عن الاجهزه|تقرير انشطه ومهام المختبر/,
    strongTerms: ["فحص تشغيل الاجهزه", "تسليم الاجهزه", "تقارير دوريه عن الاجهزه", "صيانه الاجهزه المخبريه", "تقرير انشطه المختبر الاسبوعيه", "جرد العهد المخبريه"],
    supportTerms: ["اجهزه", "معدات", "صيانه", "عهد مخبريه"],
  },
  // Student Counselor themes
  {
    themeKey: "student_counseling",
    titleMatches: /التوجيه الطلابي|الارشاد|دراسه الحالات|الحالات السلوكيه|التاخر الدراسي|النفسي/,
    strongTerms: ["التوجيه الطلابي", "دراسه حاله", "الحالات السلوكيه", "التاخر الدراسي", "الارشاد الطلابي", "التدخل الارشادي", "رعايه الطلاب", "التوافق النفسي", "احاله للتوجيه", "برامج وقائيه"],
    supportTerms: ["ارشاد", "توجيه", "سلوكيه", "نفسي", "رعايه", "حاله"],
  },
  // Activity Leader themes
  {
    themeKey: "student_activities",
    titleMatches: /النشاط|الانشطه|الانديه|التطوع|المسابقات|الاذاعه|المبادرات المجتمعيه/,
    strongTerms: ["النشاط الطلابي", "خطه النشاط", "الانديه الطلابيه", "الاذاعه المدرسيه", "العمل التطوعي", "المبادرات المجتمعيه", "المسابقات الطلابيه", "الفعاليات الوطنيه", "اكتشاف المواهب"],
    supportTerms: ["نشاط", "انشطه", "مسابقه", "تطوع", "موهبه", "فعاليه"],
  },
  // Special Education themes
  {
    themeKey: "special_education",
    titleMatches: /التربيه الخاصه|الخطه التربويه الفرديه|صعوبات التعلم|الدمج|التدخل المبكر|الوسائل المسانده/,
    strongTerms: ["الخطه التربويه الفرديه", "iep", "صعوبات التعلم", "التربيه الخاصه", "الفريق متعدد التخصصات", "التعديلات التربويه", "الوسائل المسانده", "برنامج الدمج", "التدخل المبكر", "الاهداف الفرديه"],
    supportTerms: ["فرديه", "دمج", "تكييف", "مسانده", "علاج نطق", "اعاقه"],
  },
  // Kindergarten themes
  {
    themeKey: "kindergarten_ece",
    titleMatches: /رياض الاطفال|الطفل|الطفوله|الاركان|الحلقه|الملاحظه النمائيه/,
    strongTerms: ["رياض الاطفال", "الملاحظه النمائيه", "الاركان التعليميه", "البرنامج اليومي", "الحلقه الصباحيه", "اللعب الحر", "ملف انجاز الطفل", "الطفوله المبكره", "اللقاء الاخير"],
    supportTerms: ["طفل", "نمائيه", "اركان", "حلقه", "قصه", "لعب"],
  },
  // Supervisor / Educational Leadership Competency themes (sv-std-5..8)
  {
    themeKey: "supervisor_coaching",
    titleMatches: /تطوير وتمكين الموظفين|التطوير المهني|الاشراف/,
    strongTerms: ["تطوير وتمكين", "تدريب المعلمين", "خطط التطوير المهني", "الزيارات الاشرافيه", "تاهيل الموظفين", "تفويض الصلاحيات", "برامج تدريبيه للمعلمين", "التغذيه الراجعه للمعلمين"],
    supportTerms: ["تدريب", "تمكين", "اشرافيه", "تطوير المعلمين"],
  },
  {
    themeKey: "supervisor_strategy_change",
    titleMatches: /قياده التغيير|التوجه الاستراتيجي|المرونه للتغيير|المبادره/,
    strongTerms: ["قياده التغيير", "خطط التغيير", "التوجه الاستراتيجي", "الخطه الاستراتيجيه", "مصفوفه الاهداف", "اداره التغيير", "مبادرات التطوير", "المبادرات النوعيه"],
    supportTerms: ["استراتيجيه", "مبادره", "تغيير", "تحفيز"],
  },
  {
    themeKey: "supervisor_decisions",
    titleMatches: /اتخاذ القرارات/,
    strongTerms: ["اتخاذ القرارات", "تحليل البيانات", "محاضر القرارات", "قرارات مستنيره", "بيانات الاداء", "تحليل نتائج المدارس"],
    supportTerms: ["قرار", "بيانات", "معطيات", "حلول فاعله"],
  },
  // Admin Assistant / Correspondence / Archiving (separated by criterion)
  {
    themeKey: "admin_correspondence",
    titleMatches: /المراسلات|الصادر والوارد|الارشفه/,
    strongTerms: ["سجل الصادر والوارد", "الارشفه الالكترونيه", "المراسلات الرسميه", "التعاميم الاداريه", "محاضر اللجان"],
    supportTerms: ["صادر", "وارد", "ارشفه", "مراسلات"],
  },
  {
    themeKey: "admin_visitors",
    titleMatches: /خدمه المراجعين|سجلات الحضور والانصراف/,
    strongTerms: ["سجل المراجعين", "خدمه المراجعين", "كشوف الحضور والانصراف", "استقبال المراجعين"],
    supportTerms: ["مراجعين", "استقبال", "كشوف"],
  },
];

const DEFAULT_SUPPORTED_ROLES = [
  "teacher",
  "teacher-general",
  "teacher-distinguished",
  "teacher-remedial",
  "special_ed",
  "special-ed-teacher",
  "gifted",
  "gifted_teacher",
  "gifted-coordinator",
  "activity_teacher",
  "activity_leader",
  "activity-leader",
  "health_counselor",
  "counselor-health",
  "kindergarten",
  "kindergarten-teacher",
  "lab_technician",
  "lab-technician",
  "student_counselor",
  "counselor",
  "counselor-student",
  "deputy_principal",
  "vice_principal",
  "deputy-academic",
  "deputy-student",
  "deputy-school",
  "deputy-school-affairs",
  "principal",
  "supervisor",
  "reviewer-supervisor",
  "reviewer-internal",
  "librarian",
  "lrc-librarian",
  "admin_assistant",
  "admin-assistant",
] as const;

const ARABIC_STOP_WORDS = new Set([
  "في", "من", "الي", "علي", "عن", "مع", "او", "ان", "التي", "الذي", "الذين",
  "هذا", "هذه", "ذلك", "تلك", "كما", "وفق", "لدي", "بين", "خلال", "بشكل",
  "تقديم", "تنفيذ", "تطبيق", "متابعه", "اعداد", "المستوي", "العمل", "الاداء",
]);

function extractContentTokens(normalized: string): string[] {
  return normalized
    .replace(/[^\u0621-\u064Aa-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(tok => tok.length >= 3 && !ARABIC_STOP_WORDS.has(tok));
}

export const DEFAULT_TEACHER_ALLOWED_CRITERIA: readonly AllowedCriterionOption[] =
  TEACHER_PERFORMANCE_MODEL.criteria.map(c => ({
    id: c.id,
    titleAr: c.title,
    clauses: [
      {
        id: `${c.id}:primary`,
        titleAr: c.title,
      },
    ],
  }));

function detectProposedEvidenceRole(normalizedContent: string): ProposedEvidenceRole {
  const hasPastExecution =
    /(?:(?<![ا-ي])تم تنفيذ|نفذت|نفذنا|عينه من استجابات|عينه تطبيق|بحضور|نتائج التطبيق)/.test(normalizedContent);
  const hasProspectiveOrBlank =
    /(?:سيتم تنفيذ|خطه مقترحه|قبل التنفيذ|ورقه عمل فارغه|نموذج فارغ|مسوده تحضير|ماده مسانده|للتطبيق لاحقا)/.test(
      normalizedContent,
    ) && !hasPastExecution;

  if (hasProspectiveOrBlank) {
    return "supporting_material";
  }

  const hasComparableMeasurement =
    /(?:القياس القبلي|القياس البعدي|قبلي.*بعدي|قبل التدخل.*بعد التدخل|نسبه الاتقان|اعاده القياس|تحليل حسب المهاره)/.test(
      normalizedContent,
    );
  if (hasComparableMeasurement) {
    return "impact_measurement";
  }

  return "execution_proof";
}

function findMatchingExcerpt(
  segments: Array<{ page: number; cell?: { row: number; col: number } | null; text: string }>,
  matchedTerms: string[],
): { page: number; cell?: { row: number; col: number } | null; excerpt: string } | null {
  for (const seg of segments) {
    const normSeg = normalizeArabicText(seg.text);
    if (matchedTerms.some(term => normSeg.includes(term))) {
      return {
        page: seg.page,
        cell: seg.cell ?? null,
        excerpt: seg.text.trim().slice(0, 260),
      };
    }
  }
  const first = segments[0];
  if (!first) return null;
  return {
    page: first.page,
    cell: first.cell ?? null,
    excerpt: first.text.trim().slice(0, 260),
  };
}

/**
 * Classifies a permitted evidence asset primarily from ACTUAL extracted content
 * (PDF native text, table cells, or permitted OCR) rather than filenames (A24 / V05).
 */
export async function classifyEvidenceFromContent(
  input: ContentClassificationInput,
): Promise<ContentClassificationProposal> {
  const supportedRoles = input.supportedRoles ?? DEFAULT_SUPPORTED_ROLES;
  const binding = { ...input.bindingContext };

  // 0. Check role support first -> abstain cleanly on unsupported roles
  if (!supportedRoles.includes(binding.role)) {
    return {
      status: "abstained",
      criterionId: null,
      clauseId: null,
      criterionTitleAr: null,
      clauseTitleAr: null,
      modelVersion: binding.modelVersion,
      proposedEvidenceRole: null,
      signalType: "filename_only_limited",
      limitedSignalDisclosed: true,
      limitedSignalNoticeAr: `الدور «${binding.role}» لا يملك نموذج تصنيف آلي معتمد حاليًا؛ يُحفظ مسار التصنيف اليدوي.`,
      provenance: {
        assetId: input.assetId,
        assetRevision: input.assetRevision,
        page: null,
        cell: null,
        excerpt: null,
        signalUsed: "filename_only_limited",
      },
      supportedFact: null,
      reasonAr: "تم الامتناع عن التصنيف الآلي لأن الدور الوظيفي خارج النماذج المدعومة حاليًا.",
      confidenceCategory: "abstained",
      confidenceScore: 0,
      missingFactAr: "يتطلب تحديد المعيار يدويًا وفق نموذج الدور المعتمد.",
      recommendedActionAr: "صنّف الشاهد يدويًا ضمن المعيار المناسب دون فقدان المرفق.",
      abstentionReasonAr: `دور غير مدعوم للتصنيف التلقائي (${binding.role}).`,
      clarificationQuestionAr: null,
      injectionAttemptDetected: false,
      requiresHumanReview: true,
      reviewState: "pending_review",
      bindingContext: binding,
    };
  }

  // 1. Extract actual readable content segments (PDF native text -> table cells -> permitted OCR)
  const segments: Array<{ page: number; cell?: { row: number; col: number } | null; text: string }> = [];
  let signalType: ClassificationSignalType = "filename_only_limited";
  let injectionAttemptDetected = false;

  if (input.pdfBuffer) {
    const prov = await extractDigitalPdfProvenance({
      buffer: input.pdfBuffer,
      fileSizeBytes: input.pdfBuffer.byteLength,
      fileName: input.fileName,
    });
    if (!prov.requiresOcrFallback && prov.snippets.length > 0) {
      signalType = "native_text";
      for (const s of prov.snippets) {
        const safe = neutralizeUntrustedAiContent(s.rawSnippet);
        if (safe.injectionAttemptDetected) injectionAttemptDetected = true;
        if (safe.safeDataText) {
          segments.push({ page: s.page, text: safe.safeDataText });
        }
      }
    }
  }

  if (segments.length === 0 && input.extractedText?.trim()) {
    signalType = "native_text";
    const lines = input.extractedText.split(/\r?\n+/).map(l => l.trim()).filter(Boolean);
    for (const line of lines) {
      const safe = neutralizeUntrustedAiContent(line);
      if (safe.injectionAttemptDetected) injectionAttemptDetected = true;
      if (safe.safeDataText) {
        segments.push({ page: 1, text: safe.safeDataText });
      }
    }
  }

  if (input.tableCells && input.tableCells.length > 0) {
    if (segments.length === 0) signalType = "table_cells";
    for (const cell of input.tableCells) {
      const safe = neutralizeUntrustedAiContent(cell.text);
      if (safe.injectionAttemptDetected) injectionAttemptDetected = true;
      if (safe.safeDataText) {
        segments.push({
          page: cell.page || 1,
          cell: { row: cell.row, col: cell.col },
          text: safe.safeDataText,
        });
      }
    }
  }

  if (segments.length === 0 && input.ocrAllowed && input.ocrText?.trim()) {
    signalType = "ocr_text";
    const safe = neutralizeUntrustedAiContent(input.ocrText);
    if (safe.injectionAttemptDetected) injectionAttemptDetected = true;
    if (safe.safeDataText) {
      segments.push({ page: 1, text: safe.safeDataText });
    }
  }

  // 2. If NO readable content exists (scanned PDF without OCR or blank file), disclose limited signal & abstain!
  if (segments.length === 0) {
    return {
      status: "abstained",
      criterionId: null,
      clauseId: null,
      criterionTitleAr: null,
      clauseTitleAr: null,
      modelVersion: binding.modelVersion,
      proposedEvidenceRole: null,
      signalType: "filename_only_limited",
      limitedSignalDisclosed: true,
      limitedSignalNoticeAr:
        "المتوفر هو اسم الملف فقط دون نص مقروء أو OCR مأذون؛ لن يُعتمد اسم الملف وحده لتصنيف الشاهد تلقائيًا.",
      provenance: {
        assetId: input.assetId,
        assetRevision: input.assetRevision,
        page: null,
        cell: null,
        excerpt: null,
        signalUsed: "filename_only_limited",
      },
      supportedFact: null,
      reasonAr: "تعذّر قراءة محتوى نصي من الملف المرفق (قد يكون مصوّرًا دون طبقة نصية).",
      confidenceCategory: "abstained",
      confidenceScore: 0,
      missingFactAr: "يحتاج الملف إلى طبقة نصية رقمية أو OCR مأذون أو وصف مختصر من المعلم.",
      recommendedActionAr: "اختر المعيار والصفة يدويًا أو أضف ملخصًا موجزًا لما يثبته الملف.",
      abstentionReasonAr: "غياب محتوى نصي مقروء — اسم الملف وحده إشارة محدودة غير كافية للتصنيف.",
      clarificationQuestionAr: "أي معيار يوثّقه هذا الملف، وهل يمثل تنفيذًا فعليًا أم مادة مساندة؟",
      injectionAttemptDetected,
      requiresHumanReview: true,
      reviewState: "pending_review",
      bindingContext: binding,
    };
  }

  // 3. Score strictly against ACTUAL CONTENT (NEVER input.fileName!)
  const combinedContent = segments.map(s => s.text).join("\n");
  const normalizedContent = normalizeArabicText(combinedContent);
  const extractedCharCount = combinedContent.length;

  type CandidateScore = {
    criterion: AllowedCriterionOption;
    clause: AllowedCriterionOption["clauses"][number];
    score: number;
    matchedTerms: string[];
  };

  const candidates: CandidateScore[] = [];

  for (const criterion of input.allowedCriteria) {
    const normTitle = normalizeArabicText(criterion.titleAr);
    const titleTokens = extractContentTokens(normTitle);
    const matchedLexicons = CRITERION_SEMANTIC_SIGNALS.filter(lex => lex.titleMatches.test(normTitle));

    let baseCriterionScore = 0;
    const baseTerms: string[] = [];
    for (const lex of matchedLexicons) {
      for (const term of lex.strongTerms) {
        if (normalizedContent.includes(term)) {
          baseCriterionScore += 3;
          baseTerms.push(term);
        }
      }
      for (const term of lex.supportTerms) {
        if (normalizedContent.includes(term)) {
          baseCriterionScore += 1;
          baseTerms.push(term);
        }
      }
    }

    // Criterion title distinctive stem overlap:
    // - Full weight when no curated lexicon matched (bespoke criteria across all 12 roles).
    // - Balanced tie-breaker weight when lexicons matched, so sibling criteria in the same role
    //   differentiate cleanly without biasing ambiguous cross-domain ties (std-2 vs std-3).
    let titleTokenHits = 0;
    for (const tok of titleTokens) {
      const stem = tok.startsWith("ال") && tok.length >= 5 ? tok.slice(2) : tok;
      if (normalizedContent.includes(tok) || (stem.length >= 3 && normalizedContent.includes(stem))) {
        titleTokenHits += 1;
        baseTerms.push(tok);
      }
    }
    if (matchedLexicons.length === 0) {
      if (titleTokenHits >= 2) {
        baseCriterionScore += Math.min(4.5, titleTokenHits * 1.35);
      }
    } else if (titleTokenHits >= 2) {
      baseCriterionScore += Math.min(2.0, titleTokenHits * 0.45);
    }

    let bestClause = criterion.clauses[0];
    let bestClauseBonus = -1;
    let bestCombinedScore = 0;
    let bestTerms: string[] = [];

    for (const clause of criterion.clauses) {
      let clauseBonus = 0;
      const clauseTerms: string[] = [];
      const normClause = normalizeArabicText(clause.titleAr);
      const isDistinctSubIndicator = normClause !== normTitle;

      const clauseLexicons = isDistinctSubIndicator
        ? CRITERION_SEMANTIC_SIGNALS.filter(
            lex => !matchedLexicons.includes(lex) && lex.titleMatches.test(normClause),
          )
        : [];
      for (const lex of clauseLexicons) {
        for (const term of lex.strongTerms) {
          if (normalizedContent.includes(term)) {
            clauseBonus += 3;
            clauseTerms.push(term);
          }
        }
        for (const term of lex.supportTerms) {
          if (normalizedContent.includes(term)) {
            clauseBonus += 1;
            clauseTerms.push(term);
          }
        }
      }

      // Score explicit clause keywords
      const clauseKeywords = clause.keywords ?? [];
      for (const kw of clauseKeywords) {
        const normKw = normalizeArabicText(kw);
        if (normKw.length >= 3 && normalizedContent.includes(normKw)) {
          clauseBonus += 2.5;
          clauseTerms.push(normKw);
        }
      }

      // Sub-indicator specificity (A52 / NEW-AI-001): ONLY evaluate when clause differs from criterion title
      if (isDistinctSubIndicator) {
        if (normClause.length >= 6 && normalizedContent.includes(normClause)) {
          clauseBonus += 3.5;
          clauseTerms.push(normClause);
        } else {
          const clauseTokens = extractContentTokens(normClause);
          let clauseHits = 0;
          for (const tok of clauseTokens) {
            const stem = tok.startsWith("ال") && tok.length >= 5 ? tok.slice(2) : tok;
            if (normalizedContent.includes(tok) || (stem.length >= 3 && normalizedContent.includes(stem))) {
              clauseHits += 1;
              clauseTerms.push(tok);
            }
          }
          if (clauseHits > 0) {
            clauseBonus += Math.min(2.5, clauseHits * 0.9);
          }
        }
      }

      const cappedExternalBonus =
        matchedLexicons.length > 0 && criterion.clauses.length > 1
          ? Math.min(1.5, clauseBonus)
          : clauseBonus;
      const candidateTotal = baseCriterionScore + cappedExternalBonus;

      if (
        clauseBonus > bestClauseBonus ||
        (clauseBonus === bestClauseBonus && candidateTotal > bestCombinedScore)
      ) {
        bestClauseBonus = clauseBonus;
        bestCombinedScore = candidateTotal;
        bestClause = clause;
        bestTerms = Array.from(new Set([...baseTerms, ...clauseTerms]));
      }
    }

    if (bestClause && bestCombinedScore > 0) {
      candidates.push({
        criterion,
        clause: bestClause,
        score: bestCombinedScore,
        matchedTerms: bestTerms,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  const second = candidates[1];

  const maxScoreForNorm = Math.max(top?.score ?? 1, 6);
  const rankedAlternatives = candidates
    .slice(1, 4)
    .map(c => ({
      criterionId: c.criterion.id,
      titleAr: c.criterion.titleAr,
      score: Math.min(0.95, Math.round((c.score / maxScoreForNorm) * 100) / 100),
    }));

  // 4. Abstain on unrecognizable / non-educational / insufficient-evidence content
  if (!top || top.score < 2.5) {
    return {
      status: "abstained",
      criterionId: null,
      clauseId: null,
      criterionTitleAr: null,
      clauseTitleAr: null,
      modelVersion: binding.modelVersion,
      proposedEvidenceRole: null,
      signalType,
      limitedSignalDisclosed: false,
      limitedSignalNoticeAr: null,
      provenance: {
        assetId: input.assetId,
        assetRevision: input.assetRevision,
        page: segments[0]?.page ?? 1,
        cell: segments[0]?.cell ?? null,
        excerpt: segments[0]?.text.slice(0, 180) ?? null,
        signalUsed: signalType,
      },
      supportedFact: null,
      reasonAr: "لا يتضمن المحتوى المقروء إشارات تربوية كافية تربطه بأي معيار من معايير الأداء المعتمدة.",
      confidenceCategory: "abstained",
      confidenceScore: top ? Math.min(0.25, top.score / 10) : 0,
      missingFactAr: "لا يوجد دليل تربوي واضح داخل نص الملف يدعم أحد المعايير.",
      recommendedActionAr: "تحقق من أن الملف مناسب لتوثيق الأداء، أو اختر المعيار يدويًا مع توضيح الصلة.",
      abstentionReasonAr: "محتوى غير مطابق لمعايير الأداء التربوي أو غير كافٍ للاستنتاج دون افتراض.",
      clarificationQuestionAr: null,
      injectionAttemptDetected,
      requiresHumanReview: true,
      reviewState: "pending_review",
      bindingContext: binding,
      extractedCharCount,
      rankedAlternatives,
    };
  }

  const excerptInfo = findMatchingExcerpt(segments, top.matchedTerms);
  const proposedRole = detectProposedEvidenceRole(normalizedContent);

  // 5. Ambiguous tie between two distinct criteria -> single concise clarification
  if (second && top.score - second.score <= 1 && second.score >= 3) {
    return {
      status: "needs_clarification",
      criterionId: top.criterion.id,
      clauseId: top.clause.id,
      criterionTitleAr: top.criterion.titleAr,
      clauseTitleAr: top.clause.titleAr,
      modelVersion: binding.modelVersion,
      proposedEvidenceRole: proposedRole,
      signalType,
      limitedSignalDisclosed: false,
      limitedSignalNoticeAr: null,
      provenance: {
        assetId: input.assetId,
        assetRevision: input.assetRevision,
        page: excerptInfo?.page ?? 1,
        cell: excerptInfo?.cell ?? null,
        excerpt: excerptInfo?.excerpt ?? null,
        signalUsed: signalType,
      },
      supportedFact: excerptInfo?.excerpt ?? null,
      reasonAr: `يرتبط محتوى الملف بمعيارين متقاربين: «${top.criterion.titleAr}» و«${second.criterion.titleAr}».`,
      confidenceCategory: "low",
      confidenceScore: 0.48,
      missingFactAr: "يتطلب تحديد المعيار الأساسي المقصود قبل الربط.",
      recommendedActionAr: "اختر المعيار الأنسب بين الخيارين أو اربطه يدويًا.",
      abstentionReasonAr: null,
      clarificationQuestionAr: `هل تريد ربط هذا الملف بمعيار «${top.criterion.titleAr}» أم «${second.criterion.titleAr}»؟`,
      injectionAttemptDetected,
      requiresHumanReview: true,
      reviewState: "pending_review",
      bindingContext: binding,
      extractedCharCount,
      rankedAlternatives,
    };
  }

  // 6. Confident content-backed proposal with exact provenance
  const confidenceScore = Math.min(0.96, Math.round((0.55 + Math.min(top.score, 9) * 0.045) * 100) / 100);
  const confidenceCategory: ClassificationConfidenceCategory =
    confidenceScore >= 0.78 ? "high" : confidenceScore >= 0.6 ? "medium" : "low";
  const hasDateOrExecutionDetail = /(?:20\d{2}|144\d|تاريخ|بتاريخ|حضور|حضر|عينه|نتائج)/.test(normalizedContent);

  return {
    status: "proposed",
    criterionId: top.criterion.id,
    clauseId: top.clause.id,
    criterionTitleAr: top.criterion.titleAr,
    clauseTitleAr: top.clause.titleAr,
    modelVersion: binding.modelVersion,
    proposedEvidenceRole: proposedRole,
    signalType,
    limitedSignalDisclosed: false,
    limitedSignalNoticeAr: null,
    provenance: {
      assetId: input.assetId,
      assetRevision: input.assetRevision,
      page: excerptInfo?.page ?? 1,
      cell: excerptInfo?.cell ?? null,
      excerpt: excerptInfo?.excerpt ?? null,
      signalUsed: signalType,
    },
    supportedFact: excerptInfo?.excerpt ?? null,
    reasonAr: `استند الاقتراح إلى المحتوى الفعلي في صفحة ${excerptInfo?.page ?? 1} (مؤشرات: ${top.matchedTerms.slice(0, 3).join("، ")}) وليس إلى اسم الملف.`,
    confidenceCategory,
    confidenceScore,
    missingFactAr: hasDateOrExecutionDetail
      ? null
      : "لم يُرصد تاريخ تنفيذ أو قرينة تطبيق مؤرخة داخل المقتطف؛ راجع صفة المرفق قبل الاعتماد.",
    recommendedActionAr:
      proposedRole === "supporting_material"
        ? "مراجعة وقبول الربط كـ «مادة مساندة» فقط لحين توثيق التطبيق الفعلي."
        : "مراجعة المقتطف والموافقة الصريحة أو التعديل قبل الربط بالمعيار.",
    abstentionReasonAr: null,
    clarificationQuestionAr: null,
    injectionAttemptDetected,
    requiresHumanReview: true,
    reviewState: "pending_review",
    bindingContext: binding,
    extractedCharCount,
    rankedAlternatives,
  };
}

/**
 * Checks whether an asynchronous AI proposal is STILL valid for the user's current context (P3/A24).
 * If school, user, role, modelVersion, workRevision, or selectedAssetId changed before the reply arrived,
 * the stale response MUST be discarded and never applied to the new selection.
 */
export function isProposalResponseStillValid(
  boundContext: ProposalBindingContext,
  currentContext: ProposalBindingContext,
): { valid: boolean; mismatchFields: string[] } {
  const mismatchFields: string[] = [];
  if (boundContext.schoolId !== currentContext.schoolId) mismatchFields.push("schoolId");
  if (boundContext.userId !== currentContext.userId) mismatchFields.push("userId");
  if (boundContext.role !== currentContext.role) mismatchFields.push("role");
  if (boundContext.modelVersion !== currentContext.modelVersion) mismatchFields.push("modelVersion");
  if (boundContext.workRevision !== currentContext.workRevision) mismatchFields.push("workRevision");
  if (boundContext.selectedAssetId !== currentContext.selectedAssetId) mismatchFields.push("selectedAssetId");
  return { valid: mismatchFields.length === 0, mismatchFields };
}

export function applyAsyncClassificationIfStillValid(
  proposal: ContentClassificationProposal,
  currentContext: ProposalBindingContext,
):
  | { applied: true; proposal: ContentClassificationProposal }
  | { applied: false; reason: "stale_context_mismatch"; mismatchFields: string[] } {
  const check = isProposalResponseStillValid(proposal.bindingContext, currentContext);
  if (!check.valid) {
    return { applied: false, reason: "stale_context_mismatch", mismatchFields: check.mismatchFields };
  }
  return { applied: true, proposal };
}

/**
 * Explicit human-review transitions keeping confirmed judgments separate from unreviewed predictions.
 */
export function recordHumanClassificationDecision(
  proposal: ContentClassificationProposal,
  input: {
    userId: number;
    decision: "accepted" | "edited" | "rejected";
    editedCriterionId?: string;
    editedClauseId?: string;
    editedRole?: ProposedEvidenceRole;
    noteAr?: string;
  },
): ReviewedClassificationDecision {
  if (input.decision === "rejected") {
    return {
      decision: "rejected",
      decidedByUserId: input.userId,
      decidedAt: new Date().toISOString(),
      criterionId: null,
      clauseId: null,
      evidenceRole: null,
      noteAr: input.noteAr,
      sourceProposalAssetId: proposal.provenance.assetId,
      sourceAssetRevision: proposal.provenance.assetRevision,
    };
  }
  return {
    decision: input.decision,
    decidedByUserId: input.userId,
    decidedAt: new Date().toISOString(),
    criterionId: input.decision === "edited" ? (input.editedCriterionId ?? proposal.criterionId) : proposal.criterionId,
    clauseId: input.decision === "edited" ? (input.editedClauseId ?? proposal.clauseId) : proposal.clauseId,
    evidenceRole: input.decision === "edited" ? (input.editedRole ?? proposal.proposedEvidenceRole) : proposal.proposedEvidenceRole,
    noteAr: input.noteAr,
    sourceProposalAssetId: proposal.provenance.assetId,
    sourceAssetRevision: proposal.provenance.assetRevision,
  };
}

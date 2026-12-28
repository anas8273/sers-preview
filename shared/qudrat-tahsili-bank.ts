/**
 * SERS v8.1-S6 (M-11) — Saudi Qiyas Qudrat & Tahsili Taxonomy, Diagnostic Readiness
 * Calculator, Weekly 4–12 Week Study Plan Generator, and Targeted Remedial Exercises.
 *
 * Pure shared module (used on both server router/PDF exporter and React UI).
 * Uses `shared/arabic-plural.ts` for grammatically accurate Saudi Arabic counts.
 */
import {
  formatArabicCount,
  formatNumeralString,
  type ArabicCountForms,
  type NumeralMode,
} from "./arabic-plural";

// ─── Arabic Count Forms Specific to Qudrat & Tahsili ─────────────────────────

export const WEEK_COUNT_FORMS: ArabicCountForms = {
  zero: "0 أسابيع",
  one: "أسبوع واحد",
  singular: "أسبوع",
  dual: "أسبوعان",
  plural: "أسابيع",
  accusativeSingular: "أسبوعًا",
  genitiveSingular: "أسبوع",
};

export const QUESTION_COUNT_FORMS: ArabicCountForms = {
  zero: "0 أسئلة",
  one: "سؤال واحد",
  singular: "سؤال",
  dual: "سؤالان",
  plural: "أسئلة",
  accusativeSingular: "سؤالًا",
  genitiveSingular: "سؤال",
};

export const SKILL_COUNT_FORMS: ArabicCountForms = {
  zero: "0 مهارات",
  one: "مهارة واحدة",
  singular: "مهارة",
  dual: "مهارتان",
  plural: "مهارات",
  accusativeSingular: "مهارةً",
  genitiveSingular: "مهارة",
};

export const MILESTONE_COUNT_FORMS: ArabicCountForms = {
  zero: "0 مهام",
  one: "مهمة واحدة",
  singular: "مهمة",
  dual: "مهمتان",
  plural: "مهام",
  accusativeSingular: "مهمةً",
  genitiveSingular: "مهمة",
};

export const MINUTE_COUNT_FORMS: ArabicCountForms = {
  zero: "0 دقائق",
  one: "دقيقة واحدة",
  singular: "دقيقة",
  dual: "دقيقتان",
  plural: "دقائق",
  accusativeSingular: "دقيقةً",
  genitiveSingular: "دقيقة",
};

// ─── Track & Domain Types ────────────────────────────────────────────────────

export const QUDRAT_TRACK_IDS = [
  "qudrat_quant",
  "qudrat_verbal",
  "qudrat_both",
  "tahsili",
] as const;

export type QudratTrackId = (typeof QUDRAT_TRACK_IDS)[number];

export type QudratSectionId = "quant" | "verbal" | "tahsili";

export type RemedialDifficulty = "foundational" | "intermediate" | "advanced";

export interface QudratRemedialExercise {
  readonly id: string;
  readonly domainId: string;
  readonly titleAr: string;
  readonly promptAr: string;
  readonly strategyAr: string;
  readonly estimatedMinutes: number;
  readonly difficulty: RemedialDifficulty;
}

export interface QudratSkillDomain {
  readonly id: string;
  readonly section: QudratSectionId;
  readonly sectionLabelAr: string;
  readonly titleAr: string;
  readonly officialQiyasTagAr: string;
  readonly weightPercent: number;
  readonly subSkills: readonly string[];
  readonly remedialExercises: readonly QudratRemedialExercise[];
}

export interface QudratTrackMeta {
  readonly id: QudratTrackId;
  readonly titleAr: string;
  readonly shortLabelAr: string;
  readonly subtitleAr: string;
  readonly sections: readonly QudratSectionId[];
  readonly officialExamQuestions: number;
  readonly officialExamMinutes: number;
  readonly hoursPerPointFactor: number;
}

export const QUDRAT_TRACKS: readonly QudratTrackMeta[] = [
  {
    id: "qudrat_both",
    titleAr: "القدرات العامة (الكمي واللفظي)",
    shortLabelAr: "القدرات الشامل",
    subtitleAr: "خطة متوازنة تغطي مهارات القسم الكمي الأربعة واللفظي الخمسة وفق مواصفات قياس.",
    sections: ["quant", "verbal"],
    officialExamQuestions: 120,
    officialExamMinutes: 125,
    hoursPerPointFactor: 2.8,
  },
  {
    id: "qudrat_quant",
    titleAr: "القدرات العامة — القسم الكمي",
    shortLabelAr: "القدرات الكمي",
    subtitleAr: "تركيز مكثّف على الحساب، الجبر، الهندسة، والإحصاء والتحليل مع مهارات الحل السريع.",
    sections: ["quant"],
    officialExamQuestions: 60,
    officialExamMinutes: 65,
    hoursPerPointFactor: 2.4,
  },
  {
    id: "qudrat_verbal",
    titleAr: "القدرات العامة — القسم اللفظي",
    shortLabelAr: "القدرات اللفظي",
    subtitleAr: "إتقان التناظر اللفظي، إكمال الجمل، الخطأ السياقي، استيعاب المقروء، والارتباط والاختلاف.",
    sections: ["verbal"],
    officialExamQuestions: 60,
    officialExamMinutes: 60,
    hoursPerPointFactor: 2.2,
  },
  {
    id: "tahsili",
    titleAr: "الاختبار التحصيلي (التخصصات العلمية)",
    shortLabelAr: "التحصيلي العلمي",
    subtitleAr: "مراجعة منهجية لمواد الرياضيات، الفيزياء، الكيمياء، الأحياء، والتقنية الرقمية للمرحلة الثانوية.",
    sections: ["tahsili"],
    officialExamQuestions: 110,
    officialExamMinutes: 120,
    hoursPerPointFactor: 3.1,
  },
] as const;

export const QUDRAT_SKILL_DOMAINS: readonly QudratSkillDomain[] = [
  // ── القسم الكمي (4 مجالات رئيسة) ──
  {
    id: "q_arith",
    section: "quant",
    sectionLabelAr: "القسم الكمي",
    titleAr: "الحساب",
    officialQiyasTagAr: "قياس — الكمي: العمليات والنسب والأنماط",
    weightPercent: 40,
    subSkills: [
      "الكسور الاعتيادية والعشرية والمقارنة السريعة",
      "النسبة المئوية والتخفيض والزيادة والزكاة",
      "التناسب الطردي والعكسي والتناسب المركّب",
      "الأنماط العددية وقابلية القسمة والباقي",
    ],
    remedialExercises: [
      {
        id: "ex-q-arith-1",
        domainId: "q_arith",
        titleAr: "تدريب النسب والتناسب السريع",
        promptAr: "حل 15 مسألة متدرجة في النسبة المئوية والتناسب الطردي والعكسي خلال 15 دقيقة دون آلة حاسبة.",
        strategyAr: "استخدم التدرّج المنتظم والتقريب الذكي واستبعاد الخيارات المستحيلة لتقليل زمن السؤال إلى 45 ثانية.",
        estimatedMinutes: 25,
        difficulty: "foundational",
      },
      {
        id: "ex-q-arith-2",
        domainId: "q_arith",
        titleAr: "مقارنات الكسور والأنماط المركّبة",
        promptAr: "حل 12 سؤال مقارنة بين قيمتين (أ / ب / متساويتان / المعطيات غير كافية) على الكسور والأعداد الدورية.",
        strategyAr: "طبّق الضرب التبادلي وتوحيد القيم المرجعية (0.5 و 1) قبل إجراء العمليات المطوّلة.",
        estimatedMinutes: 30,
        difficulty: "intermediate",
      },
    ],
  },
  {
    id: "q_alg",
    section: "quant",
    sectionLabelAr: "القسم الكمي",
    titleAr: "الجبر",
    officialQiyasTagAr: "قياس — الكمي: المعادلات والأسس والجذور",
    weightPercent: 23,
    subSkills: [
      "المعادلات الخطية والمتباينات وتجريب الخيارات",
      "قوانين الأسس والجذور وتبسيط المقادير الجبرية",
      "المتطابقات الشهيرة (الفرق بين مربعين ومربع مجموع)",
      "المسائل اللفظية (الأعمار، الحركة والسرعة، العمل المشترك)",
    ],
    remedialExercises: [
      {
        id: "ex-q-alg-1",
        domainId: "q_alg",
        titleAr: "ورشة الأسس والجذور والمتطابقات",
        promptAr: "طبّق قوانين الأسس والجذور على 15 مسألة مقارنة وتبسيط جبري خلال 20 دقيقة.",
        strategyAr: "وحّد الأساسات إلى عوامل أولية (2، 3، 5) واستبدل المتغيرات بأعداد صغيرة موجبة وسالبة عند المقارنة.",
        estimatedMinutes: 25,
        difficulty: "foundational",
      },
      {
        id: "ex-q-alg-2",
        domainId: "q_alg",
        titleAr: "ترجمة المسائل اللفظية والحركة",
        promptAr: "حل 10 مسائل في الأعمار والسرعة المتوسطة وزمن الالتقاء باستخدام استراتيجية تجريب الخيارات.",
        strategyAr: "ابدأ بتجريب الخيار الأوسط عدديًا وتحقّق من شرط قابلية القسمة في نص المسألة.",
        estimatedMinutes: 30,
        difficulty: "advanced",
      },
    ],
  },
  {
    id: "q_geom",
    section: "quant",
    sectionLabelAr: "القسم الكمي",
    titleAr: "الهندسة",
    officialQiyasTagAr: "قياس — الكمي: الأشكال والزوايا والمساحات",
    weightPercent: 24,
    subSkills: [
      "الزوايا والمستقيمات المتوازية والمضلعات",
      "المثلثات الشهيرة (3-4-5، 30-60-90، 45-45-90)",
      "مساحة الدائرة والقطاعات والأجزاء المظللة",
      "المحيط والحجم للمجسمات (المكعب، الأسطوانة، متوازي المستطيلات)",
    ],
    remedialExercises: [
      {
        id: "ex-q-geom-1",
        domainId: "q_geom",
        titleAr: "خريطة المثلثات الشهيرة والزوايا",
        promptAr: "أكمل 14 سؤالًا حول زوايا المثلثات والتوازي ومثلثات فيثاغورس المشهورة دون استخدام الحسابات المطوّلة.",
        strategyAr: "احفظ الثلاثيات الفيثاغورية (3-4-5، 5-12-13، 6-8-10) وحدّد الزوايا المتبادلة والمتناظرة فورًا على الرسم.",
        estimatedMinutes: 25,
        difficulty: "foundational",
      },
      {
        id: "ex-q-geom-2",
        domainId: "q_geom",
        titleAr: "استراتيجيات حساب المساحات المظللة",
        promptAr: "حل 10 مسائل لمساحات مظللة داخل مربعات ودوائر ومثلثات متداخلة.",
        strategyAr: "استخدم قاعدة (المساحة الكلية − غير المظللة) أو التناظر وإعادة تجميع الأجزاء المظللة.",
        estimatedMinutes: 30,
        difficulty: "intermediate",
      },
    ],
  },
  {
    id: "q_stat",
    section: "quant",
    sectionLabelAr: "القسم الكمي",
    titleAr: "الإحصاء والتحليل",
    officialQiyasTagAr: "قياس — الكمي: الرسوم البيانية والمقاييس والاحتمالات",
    weightPercent: 13,
    subSkills: [
      "قراءة الأعمدة البيانية والقطاعات الدائرية والجداول",
      "المتوسط الحسابي والوسيط والمنوال والمدى",
      "مبدأ العد الأساسي والاحتمال البسيط",
      "حساب نسب التغيّر والفرق بين السنوات في الرسوم",
    ],
    remedialExercises: [
      {
        id: "ex-q-stat-1",
        domainId: "q_stat",
        titleAr: "القراءة السريعة للرسوم البيانية",
        promptAr: "استخرج 12 إجابة من 4 رسوم بيانية (أعمدة، قطاعات دائرية، خطوط زمنية) بدقة وزمن لا يتجاوز 50 ثانية للسؤال.",
        strategyAr: "اقرأ عنوان المحورين ومفتاح الرسم أولًا، واحسب النسب التقريبية بدل القسمة الدقيقة عند تباعد الخيارات.",
        estimatedMinutes: 20,
        difficulty: "foundational",
      },
      {
        id: "ex-q-stat-2",
        domainId: "q_stat",
        titleAr: "تطبيقات المتوسط الحسابي والاحتمالات",
        promptAr: "حل 10 مسائل في المتوسط الحسابي عند إضافة أو حذف قيمة ومسائل الاحتمال ومبدأ العد.",
        strategyAr: "حوّل كل مسألة متوسط إلى معادلة (المجموع = المتوسط × العدد) لتبسيط خطوات الحل.",
        estimatedMinutes: 25,
        difficulty: "intermediate",
      },
    ],
  },

  // ── القسم اللفظي (5 مجالات رئيسة) ──
  {
    id: "v_analogy",
    section: "verbal",
    sectionLabelAr: "القسم اللفظي",
    titleAr: "التناظر اللفظي",
    officialQiyasTagAr: "قياس — اللفظي: العلاقات الدلالية بين المفردات",
    weightPercent: 24,
    subSkills: [
      "تحديد اتجاه العلاقة بدقة (من اليمين إلى اليسار)",
      "العلاقات الأساسية (جزء من كل، سبب ونتيجة، مكانية، زمانية)",
      "علاقات التدرّج والمرحلة والوظيفة والمصدر",
      "التفريق بين العلاقات المتقاربة عند تشابه خيارين",
    ],
    remedialExercises: [
      {
        id: "ex-v-analogy-1",
        domainId: "v_analogy",
        titleAr: "تصنيف 20 زوجًا من العلاقات الدلالية",
        promptAr: "حدّد نوع العلاقة واتجاهها في 20 سؤال تناظر لفظي مع صياغة جملة رابطة قصيرة لكل زوج.",
        strategyAr: "كوّن جملة قصيرة تربط الكلمة الأولى بالثانية (مثل: أ جزء من ب)، ثم اختبر الخيارات بالاتجاه نفسه تمامًا.",
        estimatedMinutes: 20,
        difficulty: "foundational",
      },
    ],
  },
  {
    id: "v_completion",
    section: "verbal",
    sectionLabelAr: "القسم اللفظي",
    titleAr: "إكمال الجمل",
    officialQiyasTagAr: "قياس — اللفظي: الاتساق اللغوي والمنطقي",
    weightPercent: 18,
    subSkills: [
      "توظيف أدوات الربط (لكن، غير أن، بينما، لذلك)",
      "التوافق الصرفي والنحوي والدلالي للفراغين",
      "استبعاد الخيار الذي يفسد الفراغ الثاني سريعًا",
    ],
    remedialExercises: [
      {
        id: "ex-v-completion-1",
        domainId: "v_completion",
        titleAr: "تحليل مفاتيح السياق وأدوات الاستدراك",
        promptAr: "أكمل 15 جملة ذات فراغين بالتركيز على علامات التضاد والتعليل في الجملة.",
        strategyAr: "حدّد اتجاه الجملة (إيجابي/سلبي) وتحقّق من الفراغ الثاني أولًا لأنه يقصي خيارين غالبًا.",
        estimatedMinutes: 20,
        difficulty: "foundational",
      },
    ],
  },
  {
    id: "v_context_err",
    section: "verbal",
    sectionLabelAr: "القسم اللفظي",
    titleAr: "الخطأ السياقي",
    officialQiyasTagAr: "قياس — اللفظي: اكتشاف المفردة المناقضة للمعنى",
    weightPercent: 18,
    subSkills: [
      "تقسيم الجملة إلى شطرين (حقيقة عامة / نتيجة)",
      "مقارنة الكلمات المظللة بالسياق الكلي لا بالمعنى المعجمي المفرد",
      "استبدال الكلمة المشتبه بها بضدها للتحقق من استقامة المعنى",
    ],
    remedialExercises: [
      {
        id: "ex-v-ctx-1",
        domainId: "v_context_err",
        titleAr: "اختبار الاستبدال بالضد في الخطأ السياقي",
        promptAr: "حل 15 عبارة حكمية وعلمية لاكتشاف الكلمة الخاطئة سياقيًا وكتابة التصويب المناسب لها.",
        strategyAr: "اقرأ الجزء غير المظلّل أولًا فهو صحيح دائمًا، ثم اختبر استبدال الكلمة المشتبه بها بضدّها.",
        estimatedMinutes: 20,
        difficulty: "intermediate",
      },
    ],
  },
  {
    id: "v_reading",
    section: "verbal",
    sectionLabelAr: "القسم اللفظي",
    titleAr: "استيعاب المقروء",
    officialQiyasTagAr: "قياس — اللفظي: الفهم والتحليل والاستنتاج",
    weightPercent: 28,
    subSkills: [
      "تحديد الفكرة الرئيسة والعنوان الأنسب للنص",
      "العلاقات الضمنية (تعليل، نتيجة، تفصيل، استدراك)",
      "الربط الزمني وحساب القرون والعقود والألفية",
      "استنتاج موقف الكاتب ومعاني المفردات من السياق",
    ],
    remedialExercises: [
      {
        id: "ex-v-read-1",
        domainId: "v_reading",
        titleAr: "القراءة الماسحة لنصوص قياس القصيرة والطويلة",
        promptAr: "حل نصّين كاملين (16 سؤالًا) خلال 18 دقيقة مع تظليل الكلمات المفتاحية والروابط الزمنية.",
        strategyAr: "اقرأ الأسئلة أولًا لتحديد الفقرة المستهدفة، وطبّق قاعدة (القرن = خانة المئات + 1) لأسئلة التواريخ.",
        estimatedMinutes: 30,
        difficulty: "intermediate",
      },
    ],
  },
  {
    id: "v_odd_one",
    section: "verbal",
    sectionLabelAr: "القسم اللفظي",
    titleAr: "الارتباط والاختلاف",
    officialQiyasTagAr: "قياس — اللفظي: التصنيف المفاهيمي والمفردة الشاذة",
    weightPercent: 12,
    subSkills: [
      "استخراج الرابط المشترك بين ثلاث مفردات بدقة",
      "التمييز بين الجنس والنوع والوظيفة والمكان",
      "التحقق من عدم وجود تصنيف أعمق قبل الحسم",
    ],
    remedialExercises: [
      {
        id: "ex-v-odd-1",
        domainId: "v_odd_one",
        titleAr: "تمارين التصنيف الدلالي السريع",
        promptAr: "حدّد المفردة المختلفة في 18 مجموعة مع كتابة الصفة الجامعة للمفردات الثلاث الأخرى.",
        strategyAr: "ابحث عن أضيق رابط يجمع 3 كلمات (مثلاً: وظيفة واحدة أو بيئة واحدة) واستبعد الشاذة بوضوح.",
        estimatedMinutes: 15,
        difficulty: "foundational",
      },
    ],
  },

  // ── التحصيلي العلمي (5 مواد رئيسة) ──
  {
    id: "t_math",
    section: "tahsili",
    sectionLabelAr: "التحصيلي العلمي",
    titleAr: "الرياضيات",
    officialQiyasTagAr: "التحصيلي — رياضيات المسار العام (1–3 ثانوي)",
    weightPercent: 25,
    subSkills: [
      "الدوال والتحويلات الهندسية واللوغاريتمات",
      "المصفوفات والمحددات والمتجهات",
      "القطوع المخروطية وحساب المثلثات",
      "النهايات والاشتقاق والتكامل والاحتمالات",
    ],
    remedialExercises: [
      {
        id: "ex-t-math-1",
        domainId: "t_math",
        titleAr: "تجميعات الدوال والنهايات والمشتقات",
        promptAr: "حل 20 سؤالًا تحصيليًا في النهايات والاشتقاق والقطوع المخروطية مع مراجعة القوانين الأساسية.",
        strategyAr: "أنشئ بطاقة ملخّصة لقوانين الاشتقاق والقطوع والمتطابقات المثلثية وراجعها قبل كل جلسة تدريب.",
        estimatedMinutes: 35,
        difficulty: "intermediate",
      },
    ],
  },
  {
    id: "t_phys",
    section: "tahsili",
    sectionLabelAr: "التحصيلي العلمي",
    titleAr: "الفيزياء",
    officialQiyasTagAr: "التحصيلي — الميكانيكا والكهرباء والبصريات والحديثة",
    weightPercent: 22,
    subSkills: [
      "الحركة وقوانين نيوتن والشغل والطاقة والزخم",
      "الكهرباء الساكنة والتيارية والمجالات المغناطيسية",
      "الموجات والصوت والمرايا والعدسات",
      "الفيزياء الحديثة والذرية والنووية",
    ],
    remedialExercises: [
      {
        id: "ex-t-phys-1",
        domainId: "t_phys",
        titleAr: "خريطة القوانين والوحدات الفيزيائية",
        promptAr: "حل 18 سؤالًا يجمع بين الميكانيكا ودوائر التوالي والتوازي وتحليل الوحدات الدولية (SI).",
        strategyAr: "تحقّق من التناسب الطردي والعكسي في القانون الفيزيائي قبل التعويض الرقمي.",
        estimatedMinutes: 35,
        difficulty: "intermediate",
      },
    ],
  },
  {
    id: "t_chem",
    section: "tahsili",
    sectionLabelAr: "التحصيلي العلمي",
    titleAr: "الكيمياء",
    officialQiyasTagAr: "التحصيلي — البنية الذرية والاتزان والعضوية",
    weightPercent: 22,
    subSkills: [
      "التوزيع الإلكتروني والجدول الدوري والروابط",
      "الحسابات الكيميائية والمول وقوانين الغازات",
      "الاتزان الكيميائي والأحماض والقواعد والأكسدة والاختزال",
      "المجموعات الوظيفية وتسمية المركبات العضوية",
    ],
    remedialExercises: [
      {
        id: "ex-t-chem-1",
        domainId: "t_chem",
        titleAr: "مراجعة المجموعات الوظيفية والاتزان",
        promptAr: "طبّق قواعد التسمية العضوية ومبدأ لوتشاتلييه على 18 سؤالًا تحصيليًا موقّتًا.",
        strategyAr: "اربط كل مجموعة وظيفية بالمقطع اللاحق في التسمية (-ول، -ال، -ون، -ويك) لرفع سرعة التمييز.",
        estimatedMinutes: 30,
        difficulty: "foundational",
      },
    ],
  },
  {
    id: "t_bio",
    section: "tahsili",
    sectionLabelAr: "التحصيلي العلمي",
    titleAr: "الأحياء",
    officialQiyasTagAr: "التحصيلي — الخلية والتصنيف والأجهزة والوراثة",
    weightPercent: 21,
    subSkills: [
      "تصنيف الممالك الحيوية والبكتيريا والفيروسات والفطريات",
      "تركيب الخلية والانقسام المتساوي والمنصف",
      "أجهزة جسم الإنسان (العصبي، الدوري، المناعي، الغدد)",
      "الوراثة المندلية والجزيئية وعلم البيئة",
    ],
    remedialExercises: [
      {
        id: "ex-t-bio-1",
        domainId: "t_bio",
        titleAr: "مقارنة الممالك وأجهزة جسم الإنسان",
        promptAr: "أكمل جدول مقارنة للممالك الخمس ووظائف أجهزة الجسم ثم حل 20 سؤال اختيار من متعدد.",
        strategyAr: "استخدم المقارنات الثنائية (بدائية/حقيقية، متساوي/منصف) لتثبيت المصطلحات المتشابهة.",
        estimatedMinutes: 30,
        difficulty: "foundational",
      },
    ],
  },
  {
    id: "t_digital",
    section: "tahsili",
    sectionLabelAr: "التحصيلي العلمي",
    titleAr: "التقنية الرقمية",
    officialQiyasTagAr: "التحصيلي — الخوارزميات والشبكات والبيانات",
    weightPercent: 10,
    subSkills: [
      "تمثيل البيانات والأنظمة العددية (ثنائي/عشري/ست عشري)",
      "الخوارزميات والبرمجة وهياكل التحكم المنطقية",
      "الشبكات وبروتوكولات الإنترنت والأمن السيبراني",
      "قواعد البيانات العلائقية والذكاء الاصطناعي التطبيقي",
    ],
    remedialExercises: [
      {
        id: "ex-t-digital-1",
        domainId: "t_digital",
        titleAr: "تدريب الأنظمة العددية والمنطق البرمجي",
        promptAr: "حل 15 سؤالًا في التحويل بين الثنائي والعشري وتتبع المخرجات البرمجية ومفاهيم الأمن السيبراني.",
        strategyAr: "احفظ قوى العدد 2 حتى 256 لتنفيذ التحويل الثنائي ذهنيًا خلال ثوانٍ.",
        estimatedMinutes: 25,
        difficulty: "foundational",
      },
    ],
  },
] as const;

export function getQudratTrackMeta(trackId: QudratTrackId): QudratTrackMeta {
  return QUDRAT_TRACKS.find(t => t.id === trackId) ?? QUDRAT_TRACKS[0]!;
}

export function getDomainsForTrack(trackId: QudratTrackId): QudratSkillDomain[] {
  const track = getQudratTrackMeta(trackId);
  return QUDRAT_SKILL_DOMAINS.filter(d => track.sections.includes(d.section));
}

// ─── Diagnostic Readiness Calculator ─────────────────────────────────────────

export type SkillGapPriority = "critical" | "high" | "moderate" | "maintain";
export type ReadinessLevel = "ambitious" | "realistic" | "strong" | "mastery";

export interface SkillGapItem {
  readonly domainId: string;
  readonly titleAr: string;
  readonly section: QudratSectionId;
  readonly sectionLabelAr: string;
  readonly weightPercent: number;
  readonly currentScore: number;
  readonly targetScore: number;
  readonly gap: number;
  readonly priority: SkillGapPriority;
  readonly priorityLabelAr: string;
  readonly recommendedHours: number;
}

export interface QudratReadinessInput {
  readonly track: QudratTrackId;
  readonly baselineScore: number;
  readonly targetScore: number;
  readonly weeklyHours: number;
  readonly durationWeeks: number;
  readonly skillScores?: Readonly<Record<string, number>>;
}

export interface QudratReadinessReport {
  readonly track: QudratTrackId;
  readonly baselineScore: number;
  readonly targetScore: number;
  readonly scoreGap: number;
  readonly weeklyHours: number;
  readonly durationWeeks: number;
  readonly totalStudyHours: number;
  readonly requiredHoursEstimate: number;
  readonly readinessPercent: number;
  readonly readinessLevel: ReadinessLevel;
  readonly readinessLabelAr: string;
  readonly readinessAdviceAr: string;
  readonly projectedScore: number;
  readonly skillGaps: readonly SkillGapItem[];
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function classifyGapPriority(gap: number, currentScore: number): {
  priority: SkillGapPriority;
  labelAr: string;
} {
  if (gap >= 25 || currentScore < 55) {
    return { priority: "critical", labelAr: "أولوية قصوى (فجوة حرجة)" };
  }
  if (gap >= 15 || currentScore < 70) {
    return { priority: "high", labelAr: "أولوية عالية" };
  }
  if (gap >= 6) {
    return { priority: "moderate", labelAr: "تطوير متدرّج" };
  }
  return { priority: "maintain", labelAr: "تثبيت وإثراء" };
}

export function computeQudratReadiness(input: QudratReadinessInput): QudratReadinessReport {
  const trackMeta = getQudratTrackMeta(input.track);
  const baselineScore = Math.round(clamp(input.baselineScore, 0, 100));
  const targetScore = Math.round(clamp(input.targetScore, 1, 100));
  const weeklyHours = Math.round(clamp(input.weeklyHours, 2, 35));
  const durationWeeks = Math.round(clamp(input.durationWeeks, 4, 12));
  const scoreGap = Math.max(0, targetScore - baselineScore);
  const totalStudyHours = weeklyHours * durationWeeks;

  // Baseline remediation overhead when starting below 65
  const remediationBonus = baselineScore < 65 ? Math.round((65 - baselineScore) * 0.45) : 0;
  const requiredHoursEstimate =
    scoreGap === 0
      ? Math.max(12, durationWeeks * 3)
      : Math.max(16, Math.round(scoreGap * trackMeta.hoursPerPointFactor + remediationBonus));

  const coverageRatio = requiredHoursEstimate > 0 ? totalStudyHours / requiredHoursEstimate : 1;
  const readinessPercent = Math.round(clamp(coverageRatio * 100, 12, 100));

  let readinessLevel: ReadinessLevel;
  let readinessLabelAr: string;
  let readinessAdviceAr: string;

  if (scoreGap === 0 && baselineScore >= 85) {
    readinessLevel = "mastery";
    readinessLabelAr = "جاهزية تميّز وتثبيت";
    readinessAdviceAr =
      "مستواك الأساسي مرتفع؛ ركّز الخطة على الاختبارات المحاكية الموقّتة وسجل الأخطاء المتكررة للحفاظ على القمة.";
  } else if (coverageRatio >= 1.05) {
    readinessLevel = "strong";
    readinessLabelAr = "خطة قوية ومريحة";
    readinessAdviceAr =
      "الساعات الأسبوعية المخصّصة كافية جدًا لتغطية التأسيس والتدريب الموقّت والاختبارات التجريبية قبل موعد قياس.";
  } else if (coverageRatio >= 0.75) {
    readinessLevel = "realistic";
    readinessLabelAr = "خطة واقعية قابلة للتحقيق";
    readinessAdviceAr =
      "توازن جيد بين الوقت والفجوة المطلوبة؛ التزم بمهام الأسبوع وتقليل الأخطاء في المهارات ذات الأولوية القصوى.";
  } else {
    readinessLevel = "ambitious";
    readinessLabelAr = "هدف طموح يتطلب تكثيفًا";
    readinessAdviceAr =
      "الفجوة بين الدرجة الحالية والمستهدفة كبيرة نسبةً إلى الساعات المتاحة؛ يُنصح بزيادة ساعات التدريب الأسبوعية أو تمديد المدة.";
  }

  const expectedGain =
    scoreGap === 0
      ? Math.min(100 - baselineScore, Math.round(Math.min(4, totalStudyHours / 20)))
      : Math.round(scoreGap * Math.min(1, coverageRatio * 0.96 + 0.06));
  const projectedScore = Math.round(clamp(baselineScore + expectedGain, baselineScore, Math.min(100, Math.max(targetScore, baselineScore))));

  const domains = getDomainsForTrack(input.track);
  const rawGaps = domains.map(domain => {
    const rawCurrent = input.skillScores?.[domain.id];
    const currentScore =
      typeof rawCurrent === "number" && Number.isFinite(rawCurrent)
        ? Math.round(clamp(rawCurrent, 0, 100))
        : baselineScore;
    const gap = Math.max(0, targetScore - currentScore);
    const { priority, labelAr } = classifyGapPriority(gap, currentScore);
    const priorityWeight =
      priority === "critical" ? 1.55 : priority === "high" ? 1.25 : priority === "moderate" ? 1.0 : 0.6;
    const weightedDemand = (gap + 8) * (domain.weightPercent / 100) * priorityWeight;
    return {
      domain,
      currentScore,
      gap,
      priority,
      priorityLabelAr: labelAr,
      weightedDemand,
    };
  });

  const demandSum = rawGaps.reduce((acc, g) => acc + g.weightedDemand, 0) || 1;
  const skillGaps: SkillGapItem[] = rawGaps
    .map(g => ({
      domainId: g.domain.id,
      titleAr: g.domain.titleAr,
      section: g.domain.section,
      sectionLabelAr: g.domain.sectionLabelAr,
      weightPercent: g.domain.weightPercent,
      currentScore: g.currentScore,
      targetScore,
      gap: g.gap,
      priority: g.priority,
      priorityLabelAr: g.priorityLabelAr,
      recommendedHours: Math.max(1, Math.round((g.weightedDemand / demandSum) * totalStudyHours)),
    }))
    .sort((a, b) => {
      if (b.gap !== a.gap) return b.gap - a.gap;
      return b.weightPercent - a.weightPercent;
    });

  return {
    track: input.track,
    baselineScore,
    targetScore,
    scoreGap,
    weeklyHours,
    durationWeeks,
    totalStudyHours,
    requiredHoursEstimate,
    readinessPercent,
    readinessLevel,
    readinessLabelAr,
    readinessAdviceAr,
    projectedScore,
    skillGaps,
  };
}

// ─── Weekly Study Plan Generator (4–12 Weeks) ────────────────────────────────

export type StudyPhaseId = "foundation" | "skill_building" | "simulation" | "final_review";
export type MilestoneKind = "concept" | "drill" | "mock" | "review";

export interface StudyPlanMilestone {
  readonly id: string;
  readonly weekNumber: number;
  readonly titleAr: string;
  readonly domainId: string;
  readonly estimatedMinutes: number;
  readonly kind: MilestoneKind;
}

export interface StudyPlanWeek {
  readonly weekNumber: number;
  readonly phaseId: StudyPhaseId;
  readonly phaseLabelAr: string;
  readonly focusDomains: readonly { readonly id: string; readonly titleAr: string }[];
  readonly weeklyHours: number;
  readonly targetPracticeQuestions: number;
  readonly mockTestLabelAr: string;
  readonly milestones: readonly StudyPlanMilestone[];
  readonly remedialExercises: readonly QudratRemedialExercise[];
}

export interface GeneratedQudratPlan {
  readonly titleAr: string;
  readonly track: QudratTrackId;
  readonly trackTitleAr: string;
  readonly studentLabel?: string;
  readonly schoolName?: string;
  readonly readiness: QudratReadinessReport;
  readonly weeks: readonly StudyPlanWeek[];
  readonly totalMilestones: number;
  readonly totalPracticeQuestions: number;
}

export interface GeneratePlanInput extends QudratReadinessInput {
  readonly titleAr?: string;
  readonly studentLabel?: string;
  readonly schoolName?: string;
}

function resolvePhaseForWeek(
  weekNumber: number,
  totalWeeks: number,
): { phaseId: StudyPhaseId; phaseLabelAr: string } {
  const ratio = weekNumber / totalWeeks;
  if (weekNumber === totalWeeks) {
    return { phaseId: "final_review", phaseLabelAr: "المراجعة المركّزة والاستعداد النهائي" };
  }
  if (ratio <= 0.34) {
    return { phaseId: "foundation", phaseLabelAr: "التأسيس ومعالجة الفجوات الحرجة" };
  }
  if (ratio <= 0.68) {
    return { phaseId: "skill_building", phaseLabelAr: "بناء المهارات وتسريع الاستراتيجيات" };
  }
  return { phaseId: "simulation", phaseLabelAr: "المحاكاة الموقّتة وسجل الأخطاء" };
}

export function generateQudratStudyPlan(input: GeneratePlanInput): GeneratedQudratPlan {
  const readiness = computeQudratReadiness(input);
  const trackMeta = getQudratTrackMeta(readiness.track);
  const domains = getDomainsForTrack(readiness.track);
  const domainById = new Map(domains.map(d => [d.id, d]));

  // Order domains by highest priority gap first so early weeks repair critical gaps
  const orderedDomainIds = readiness.skillGaps.map(g => g.domainId);
  const totalWeeks = readiness.durationWeeks;
  const weeks: StudyPlanWeek[] = [];
  let totalMilestones = 0;
  let totalPracticeQuestions = 0;

  for (let w = 1; w <= totalWeeks; w++) {
    const { phaseId, phaseLabelAr } = resolvePhaseForWeek(w, totalWeeks);
    const focusCount = Math.min(orderedDomainIds.length, phaseId === "final_review" ? 3 : 2);
    const focusIds: string[] = [];
    for (let k = 0; k < focusCount; k++) {
      const idx = ((w - 1) * 2 + k) % orderedDomainIds.length;
      const dId = orderedDomainIds[idx]!;
      if (!focusIds.includes(dId)) focusIds.push(dId);
    }

    const focusDomains = focusIds.map(id => {
      const d = domainById.get(id)!;
      return { id: d.id, titleAr: d.titleAr };
    });

    const primaryDomain = domainById.get(focusIds[0]!)!;
    const secondaryDomain = domainById.get(focusIds[1] ?? focusIds[0]!)!;

    const questionsPerHour =
      phaseId === "foundation" ? 12 : phaseId === "skill_building" ? 18 : phaseId === "simulation" ? 22 : 16;
    const targetPracticeQuestions = Math.max(25, Math.round(readiness.weeklyHours * questionsPerHour));
    totalPracticeQuestions += targetPracticeQuestions;

    const mockTestLabelAr =
      phaseId === "foundation"
        ? `اختبار تشخيصي مرحلي (${formatArabicCount(30, QUESTION_COUNT_FORMS, "western")})`
        : phaseId === "skill_building"
          ? `اختبار محاكي نصفي (${formatArabicCount(60, QUESTION_COUNT_FORMS, "western")})`
          : phaseId === "simulation"
            ? `اختبار محاكي كامل بزمن قياس (${formatArabicCount(trackMeta.officialExamQuestions, QUESTION_COUNT_FORMS, "western")})`
            : `محاكاة نهائية هادئة + مراجعة الأخطاء الشائعة (${formatArabicCount(50, QUESTION_COUNT_FORMS, "western")})`;

    const totalMinutes = readiness.weeklyHours * 60;
    const conceptMin = Math.max(30, Math.round(totalMinutes * 0.3));
    const drillMin = Math.max(35, Math.round(totalMinutes * 0.35));
    const mockMin = Math.max(25, Math.round(totalMinutes * 0.2));
    const reviewMin = Math.max(20, totalMinutes - conceptMin - drillMin - mockMin);

    const milestones: StudyPlanMilestone[] = [
      {
        id: `w${w}-m1`,
        weekNumber: w,
        titleAr:
          phaseId === "final_review"
            ? `مراجعة ملخص القوانين والمفاتيح لمجال ${primaryDomain.titleAr}`
            : `تأسيس مفاهيم ${primaryDomain.titleAr}: ${primaryDomain.subSkills[(w - 1) % primaryDomain.subSkills.length]}`,
        domainId: primaryDomain.id,
        estimatedMinutes: conceptMin,
        kind: "concept",
      },
      {
        id: `w${w}-m2`,
        weekNumber: w,
        titleAr: `تدريب موقّت على ${secondaryDomain.titleAr} (${formatArabicCount(Math.round(targetPracticeQuestions * 0.55), QUESTION_COUNT_FORMS, "western")})`,
        domainId: secondaryDomain.id,
        estimatedMinutes: drillMin,
        kind: "drill",
      },
      {
        id: `w${w}-m3`,
        weekNumber: w,
        titleAr: mockTestLabelAr,
        domainId: primaryDomain.id,
        estimatedMinutes: mockMin,
        kind: "mock",
      },
      {
        id: `w${w}-m4`,
        weekNumber: w,
        titleAr: `تحليل دفتر الأخطاء وإعادة حل الأسئلة المتعثّرة في ${focusDomains.map(f => f.titleAr).join(" و ")}`,
        domainId: secondaryDomain.id,
        estimatedMinutes: reviewMin,
        kind: "review",
      },
    ];

    totalMilestones += milestones.length;

    const remedialExercises: QudratRemedialExercise[] = [];
    for (const dId of focusIds) {
      const dom = domainById.get(dId);
      if (dom && dom.remedialExercises.length > 0) {
        const picked = dom.remedialExercises[(w - 1) % dom.remedialExercises.length]!;
        remedialExercises.push(picked);
      }
    }

    weeks.push({
      weekNumber: w,
      phaseId,
      phaseLabelAr,
      focusDomains,
      weeklyHours: readiness.weeklyHours,
      targetPracticeQuestions,
      mockTestLabelAr,
      milestones,
      remedialExercises,
    });
  }

  const defaultTitle = `خطة ${trackMeta.shortLabelAr} (${formatArabicCount(totalWeeks, WEEK_COUNT_FORMS, "western")})`;

  return {
    titleAr: input.titleAr?.trim() || defaultTitle,
    track: readiness.track,
    trackTitleAr: trackMeta.titleAr,
    studentLabel: input.studentLabel?.trim() || undefined,
    schoolName: input.schoolName?.trim() || undefined,
    readiness,
    weeks,
    totalMilestones,
    totalPracticeQuestions,
  };
}

// ─── Progress Helper ─────────────────────────────────────────────────────────

export interface PlanProgressSummary {
  readonly completedCount: number;
  readonly totalCount: number;
  readonly percent: number;
  readonly perWeek: Readonly<Record<number, { completed: number; total: number }>>;
}

export function computePlanProgress(
  plan: GeneratedQudratPlan,
  completedMilestoneIds: readonly string[],
): PlanProgressSummary {
  const validIds = new Set<string>();
  for (const week of plan.weeks) {
    for (const m of week.milestones) {
      validIds.add(m.id);
    }
  }
  const completedSet = new Set(completedMilestoneIds.filter(id => validIds.has(id)));
  const perWeek: Record<number, { completed: number; total: number }> = {};

  for (const week of plan.weeks) {
    let done = 0;
    for (const m of week.milestones) {
      if (completedSet.has(m.id)) done++;
    }
    perWeek[week.weekNumber] = { completed: done, total: week.milestones.length };
  }

  const totalCount = validIds.size;
  const completedCount = completedSet.size;
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  return { completedCount, totalCount, percent, perWeek };
}

export function formatPlanSummaryArabic(
  plan: GeneratedQudratPlan,
  numeralMode: NumeralMode = "western",
): string {
  const weeksStr = formatArabicCount(plan.readiness.durationWeeks, WEEK_COUNT_FORMS, numeralMode);
  const hoursStr = formatArabicCount(plan.readiness.totalStudyHours, "hour", numeralMode);
  const questionsStr = formatArabicCount(plan.totalPracticeQuestions, QUESTION_COUNT_FORMS, numeralMode);
  return formatNumeralString(
    `${plan.trackTitleAr} · ${weeksStr} · ${hoursStr} · ${questionsStr}`,
    numeralMode,
  );
}

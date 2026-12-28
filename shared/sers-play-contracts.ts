/**
 * SERS v8.2-S14 — SERS-PLAY, SERS-Cards, PhET, QR Whiteboard (`C-04`),
 * Flipbook, Nafis Challenge (`KS-15`), Dual PPTX, `D007` Evidence,
 * and Zero-Login Family/Student Portals (`/p/family`, `/p/student`) Shared Contracts.
 *
 * Locked compliance rules:
 * - MySQL 8.4 only; strict Saudi PDPL zero-diagnosis on Family/Student Portals & Whiteboard (`C-04`).
 * - Strictly allowlisted `https://phet.colorado.edu/sims/html/...` simulation URLs.
 * - Saudi MoE official terminology (`مدير / مديرة المدرسة`), zero legacy terms.
 */

import { z } from "zod";

export const BYOG_SCOPE_TYPES = ["user", "organization"] as const;
export type ByogScopeType = (typeof BYOG_SCOPE_TYPES)[number];

// ─── 1. SERS-PLAY 6 Game Kinds & Nafis (`KS-15`) ─────────────────────────────

export const SERS_PLAY_GAME_KINDS_6 = [
  "quiz_race",
  "memory_match",
  "word_scramble",
  "true_false_sprint",
  "flashcards_srs",
  "nafis_challenge",
] as const;

export type SersPlayGameKind = (typeof SERS_PLAY_GAME_KINDS_6)[number];

export interface SersPlayGameKindMeta {
  readonly kind: SersPlayGameKind;
  readonly titleAr: string;
  readonly shortLabelAr: string;
  readonly descriptionAr: string;
  readonly badgeAr: string;
  readonly defaultDurationMinutes: number;
  readonly supportsDualPptx: boolean;
}

export const SERS_PLAY_GAME_KIND_META: Readonly<
  Record<SersPlayGameKind, SersPlayGameKindMeta>
> = {
  quiz_race: {
    kind: "quiz_race",
    titleAr: "سباق الاختبار التفاعلي",
    shortLabelAr: "سباق الاختبار",
    descriptionAr: "أسئلة اختيار من متعدد بمؤقت سريع وتعزيز فوري للصف الدراسي.",
    badgeAr: "تفاعلي",
    defaultDurationMinutes: 8,
    supportsDualPptx: true,
  },
  memory_match: {
    kind: "memory_match",
    titleAr: "تحدي مطابقة الذاكرة",
    shortLabelAr: "مطابقة الذاكرة",
    descriptionAr: "مطابقة المصطلحات والتعاريف أو القوانين والنتائج ببطاقات مقلوبة.",
    badgeAr: "ذاكرة بصرية",
    defaultDurationMinutes: 7,
    supportsDualPptx: true,
  },
  word_scramble: {
    kind: "word_scramble",
    titleAr: "ترتيب الكلمات والمفاهيم",
    shortLabelAr: "ترتيب الكلمات",
    descriptionAr: "إعادة ترتيب الكلمات والمفاهيم العلمية واللغوية مع تلميحات ذكية.",
    badgeAr: "مهارات لغوية",
    defaultDurationMinutes: 6,
    supportsDualPptx: true,
  },
  true_false_sprint: {
    kind: "true_false_sprint",
    titleAr: "سباق صح أم خطأ السريع",
    shortLabelAr: "صح أم خطأ",
    descriptionAr: "مراجعة سريعة للحقائق والمفاهيم الأساسية مع تبرير فوري للإجابة.",
    badgeAr: "مراجعة سريعة",
    defaultDurationMinutes: 5,
    supportsDualPptx: true,
  },
  flashcards_srs: {
    kind: "flashcards_srs",
    titleAr: "بطاقات الاستذكار المتباعد (SERS-Cards)",
    shortLabelAr: "بطاقات SERS-Cards",
    descriptionAr: "بطاقات وجهين بنظام التكرار المتباعد لتثبيت المفاهيم طويلة المدى.",
    badgeAr: "SERS-Cards",
    defaultDurationMinutes: 10,
    supportsDualPptx: true,
  },
  nafis_challenge: {
    kind: "nafis_challenge",
    titleAr: "تحدي اختبارات نافس الوطنية (KS-15)",
    shortLabelAr: "تحدي نافس",
    descriptionAr: "تدريب وطني موجّه لمجالات نافس الثلاثة: الرياضيات والعلوم والقراءة.",
    badgeAr: "KS-15 نافس",
    defaultDurationMinutes: 12,
    supportsDualPptx: true,
  },
};

export const NAFIS_DOMAINS = ["math", "science", "reading"] as const;
export type NafisDomain = (typeof NAFIS_DOMAINS)[number];

export const NAFIS_DOMAIN_LABELS_AR: Readonly<Record<NafisDomain, string>> = {
  math: "الرياضيات",
  science: "العلوم",
  reading: "القراءة والفهم القرائي",
};

// ─── 2. Deck Content, SRS Cards & Flipbook Schemas ───────────────────────────

export const sersPlayQuestionSchema = z.object({
  id: z.string().trim().min(1).max(64),
  promptAr: z.string().trim().min(2).max(500),
  optionsAr: z.array(z.string().trim().min(1).max(200)).min(2).max(6),
  correctIndex: z.number().int().min(0).max(5),
  explanationAr: z.string().trim().max(400).optional(),
  nafisDomain: z.enum(NAFIS_DOMAINS).optional(),
});

export type SersPlayQuestionItem = z.infer<typeof sersPlayQuestionSchema>;

export const sersPlayTrueFalseItemSchema = z.object({
  id: z.string().trim().min(1).max(64),
  statementAr: z.string().trim().min(2).max(400),
  isTrue: z.boolean(),
  rationaleAr: z.string().trim().max(350).optional(),
});

export type SersPlayTrueFalseItem = z.infer<typeof sersPlayTrueFalseItemSchema>;

export const sersPlayMemoryPairSchema = z.object({
  id: z.string().trim().min(1).max(64),
  termAr: z.string().trim().min(1).max(160),
  matchAr: z.string().trim().min(1).max(220),
});

export type SersPlayMemoryPair = z.infer<typeof sersPlayMemoryPairSchema>;

export const sersPlayWordScrambleItemSchema = z.object({
  id: z.string().trim().min(1).max(64),
  targetWordAr: z.string().trim().min(2).max(120),
  hintAr: z.string().trim().min(2).max(260),
  scrambledSegmentsAr: z.array(z.string().trim().min(1).max(40)).min(2).max(16).optional(),
});

export type SersPlayWordScrambleItem = z.infer<typeof sersPlayWordScrambleItemSchema>;

export const sersPlayFlashcardSchema = z.object({
  id: z.string().trim().min(1).max(64),
  frontAr: z.string().trim().min(1).max(320),
  backAr: z.string().trim().min(1).max(500),
  hintAr: z.string().trim().max(220).optional(),
  srsBox: z.number().int().min(1).max(5).default(1),
});

export type SersPlayFlashcardItem = z.infer<typeof sersPlayFlashcardSchema>;

export const flipbookPageSchema = z.object({
  pageNumber: z.number().int().min(1).max(40),
  titleAr: z.string().trim().min(2).max(180),
  bodyAr: z.string().trim().min(2).max(1500),
  calloutAr: z.string().trim().max(300).optional(),
  footerNoteAr: z.string().trim().max(180).optional(),
});

export type FlipbookPage = z.infer<typeof flipbookPageSchema>;

export const sersPlayDeckPayloadSchema = z.object({
  questions: z.array(sersPlayQuestionSchema).max(40).default([]),
  trueFalseItems: z.array(sersPlayTrueFalseItemSchema).max(40).default([]),
  memoryPairs: z.array(sersPlayMemoryPairSchema).max(24).default([]),
  scrambleItems: z.array(sersPlayWordScrambleItemSchema).max(30).default([]),
  flashcards: z.array(sersPlayFlashcardSchema).max(60).default([]),
  flipbookPages: z.array(flipbookPageSchema).max(30).default([]),
  teacherNotesAr: z.string().trim().max(1500).optional(),
  phetSimulationId: z.string().trim().max(80).optional(),
});

export type SersPlayDeckPayload = z.infer<typeof sersPlayDeckPayloadSchema>;

export const saveSersPlayDeckInputSchema = z.object({
  organizationId: z.number().int().positive(),
  deckId: z.number().int().positive().optional(),
  titleAr: z.string().trim().min(2).max(180),
  subjectAr: z.string().trim().min(2).max(120),
  gradeAr: z.string().trim().min(2).max(120),
  gameKind: z.enum(SERS_PLAY_GAME_KINDS_6),
  descriptionAr: z.string().trim().max(600).optional(),
  payload: sersPlayDeckPayloadSchema,
});

export type SaveSersPlayDeckInput = z.infer<typeof saveSersPlayDeckInputSchema>;

export const exportDualPptxInputSchema = z.object({
  organizationId: z.number().int().positive(),
  deckId: z.number().int().positive(),
  orientation: z.enum(["landscape", "portrait"]).default("landscape"),
  includeTeacherNotesSlide: z.boolean().default(true),
  themeId: z.string().trim().max(64).optional(),
});

export type ExportDualPptxInput = z.infer<typeof exportDualPptxInputSchema>;

export const linkDeckEvidenceD007InputSchema = z.object({
  organizationId: z.number().int().positive(),
  deckId: z.number().int().positive(),
  classroomSummaryAr: z.string().trim().max(600).optional(),
  participatingStudentsCount: z.number().int().min(1).max(500).optional(),
});

export type LinkDeckEvidenceD007Input = z.infer<typeof linkDeckEvidenceD007InputSchema>;

// ─── 3. Built-in Sample Saudi K-12 Arabic Decks (Incl. Nafis KS-15) ──────────

export interface SersPlaySampleDeck {
  readonly sampleKey: string;
  readonly titleAr: string;
  readonly subjectAr: string;
  readonly gradeAr: string;
  readonly gameKind: SersPlayGameKind;
  readonly descriptionAr: string;
  readonly payload: SersPlayDeckPayload;
}

export const SERS_PLAY_SAMPLE_FLIPBOOK_PAGES: readonly FlipbookPage[] = [
  {
    pageNumber: 1,
    titleAr: "مدخل إلى استراتيجيات التفوق في اختبارات نافس",
    bodyAr:
      "تركّز الاختبارات الوطنية «نافس» على قياس نواتج التعلّم الأساسية في الرياضيات والعلوم والقراءة بأسئلة تطبيقية تحاكي الحياة اليومية في المملكة العربية السعودية.",
    calloutAr: "قاعدة ذهبية: اقرأ المعطيات بدقة وحدّد المطلوب قبل اختيار الإجابة.",
    footerNoteAr: "ملخص صفّي تفاعلي — منصة SERS",
  },
  {
    pageNumber: 2,
    titleAr: "مهارة القراءة والاستدلال في نصوص نافس",
    bodyAr:
      "عند قراءة نص معلوماتي أو قصصي، ميّز بين الفكرة الرئيسة والتفاصيل الداعمة، وانتبه للعلاقات السببية والزمنية التي تربط فقرات النص.",
    calloutAr: "تطبيق سريع: لخّص كل فقرة في عبارة واحدة من 5 كلمات.",
    footerNoteAr: "محور القراءة — KS-15",
  },
  {
    pageNumber: 3,
    titleAr: "الاستقصاء العلمي والتمثيل الرياضي",
    bodyAr:
      "في العلوم اربط المتغير المستقل بالمتغير التابع، وفي الرياضيات تحقّق من معقولية الناتج عبر التقدير والوحدات القياسية قبل اعتماد الحل النهائي.",
    calloutAr: "تذكّر: التحقّق بالتقدير يمنع 80% من أخطاء الحساب المتسرّع.",
    footerNoteAr: "محور الرياضيات والعلوم — KS-15",
  },
];

export const SERS_PLAY_SAMPLE_DECKS: readonly SersPlaySampleDeck[] = [
  {
    sampleKey: "nafis-ks15-pack",
    titleAr: "حزمة تحدي نافس الوطنية (رياضيات · علوم · قراءة)",
    subjectAr: "متعدد المجالات — نافس",
    gradeAr: "الصف السادس الابتدائي / الثالث المتوسط",
    gameKind: "nafis_challenge",
    descriptionAr:
      "حقيبة تدريبية جاهزة تحاكي أسئلة الاختبارات الوطنية نافس عبر المجالات الثلاثة مع تغذية راجعة تربوية فورية وكتاب تفاعلي مصاحب.",
    payload: {
      questions: [
        {
          id: "nafis-m1",
          promptAr:
            "اشترت مدرسة 12 حقيبة تجارب علمية، في كل حقيبة 15 أداة قياس. إذا وُزّعت الأدوات بالتساوي على 6 معامل، فكم أداة يحصل عليها كل معمل؟",
          optionsAr: ["25 أداة", "30 أداة", "36 أداة", "45 أداة"],
          correctIndex: 1,
          explanationAr: "12 × 15 = 180 أداة، وعند قسمتها على 6 معامل يصبح النصيب 30 أداة لكل معمل.",
          nafisDomain: "math",
        },
        {
          id: "nafis-m2",
          promptAr:
            "حديقة مدرسية مستطيلة الشكل طولها 18 مترًا وعرضها 12 مترًا، ما محيط السياج اللازم لإحاطتها بالكامل؟",
          optionsAr: ["30 مترًا", "54 مترًا", "60 مترًا", "216 مترًا"],
          correctIndex: 2,
          explanationAr: "محيط المستطيل = 2 × (الطول + العرض) = 2 × (18 + 12) = 60 مترًا.",
          nafisDomain: "math",
        },
        {
          id: "nafis-m3",
          promptAr:
            "إذا كان 3/5 من طلاب صف يضم 30 طالبًا شاركوا في مسابقة الابتكار العلمي، فما عدد الطلاب المشاركين؟",
          optionsAr: ["12 طالبًا", "15 طالبًا", "18 طالبًا", "20 طالبًا"],
          correctIndex: 2,
          explanationAr: "(3 ÷ 5) × 30 = 18 طالبًا.",
          nafisDomain: "math",
        },
        {
          id: "nafis-s1",
          promptAr:
            "في تجربة لقياس أثر الضوء في نمو نباتين متماثلين، زُوّد النبات الأول بضوء الشمس ووُضع الثاني في مكان مظلم مع تساوي كمية الماء والتربة. ما المتغير المستقل؟",
          optionsAr: ["كمية الماء", "نوع التربة", "توفّر الضوء", "طول النبات بعد أسبوع"],
          correctIndex: 2,
          explanationAr: "المتغير المستقل هو العامل الذي يغيّره الباحث عمدًا لاختبار أثره، وهو هنا توفّر الضوء.",
          nafisDomain: "science",
        },
        {
          id: "nafis-s2",
          promptAr:
            "أي تحوّل للطاقة يحدث عند تشغيل مصباح كهربائي موصول ببطارية داخل دائرة كهربائية مغلقة؟",
          optionsAr: [
            "من طاقة حركية إلى كيميائية",
            "من طاقة كيميائية إلى كهربائية ثم ضوئية وحرارية",
            "من طاقة ضوئية إلى نووية",
            "من طاقة حرارية إلى صوتية فقط",
          ],
          correctIndex: 1,
          explanationAr: "تتحول الطاقة الكيميائية في البطارية إلى كهربائية في الأسلاك ثم إلى ضوئية وحرارية في المصباح.",
          nafisDomain: "science",
        },
        {
          id: "nafis-s3",
          promptAr:
            "لماذا يطفو الجليد فوق سطح الماء السائل في الطبيعة؟",
          optionsAr: [
            "لأن كثافة الجليد أقل من كثافة الماء السائل",
            "لأن كتلة الجليد تساوي صفرًا",
            "لأن الجليد لا يتكوّن من جزيئات ماء",
            "لأن درجة حرارة الجليد أعلى من الماء",
          ],
          correctIndex: 0,
          explanationAr: "عند تجمّد الماء يزداد حجمه فتقل كثافته مقارنة بالماء السائل مما يجعله يطفو.",
          nafisDomain: "science",
        },
        {
          id: "nafis-r1",
          promptAr:
            "«أسهمت مبادرة السعودية الخضراء في التوسع في زراعة الأشجار المحلية الملائمة للبيئة الصحراوية؛ مما يعزّز الغطاء النباتي ويقلّل العواصف الغبارية». ما العلاقة بين الجملتين؟",
          optionsAr: ["علاقة تضاد", "علاقة سبب ونتيجة", "علاقة مقارنة زمنية", "علاقة استثناء"],
          correctIndex: 1,
          explanationAr: "أداة الربط «مما» تشير بوضوح إلى نتيجة مباشرة مترتبة على السبب المذكور قبلها.",
          nafisDomain: "reading",
        },
        {
          id: "nafis-r2",
          promptAr:
            "ما المقصود بعبارة «القراءة الناقدة» عند التعامل مع النصوص المعلوماتية؟",
          optionsAr: [
            "قراءة النص بصوت مرتفع فقط",
            "حفظ النص دون فهم معانيه",
            "تحليل الأفكار وتمييز الحقائق من الآراء والتحقّق من الأدلة",
            "تجاهل العناوين الفرعية والرسوم البيانية",
          ],
          correctIndex: 2,
          explanationAr: "القراءة الناقدة تعتمد على التحليل والتمييز بين الحقيقة والرأي وتقويم الأدلة.",
          nafisDomain: "reading",
        },
        {
          id: "nafis-r3",
          promptAr:
            "أي عنوان يُعد الأنسب لنص يشرح دور الدرعية التاريخي وتراثها المعماري ومكانتها الثقافية؟",
          optionsAr: [
            "رحلة في الفضاء العميق",
            "الدرعية: إرث تاريخي وعمارة سعودية أصيلة",
            "أساسيات صناعة السفن الحديثة",
            "أنواع الصخور البركانية",
          ],
          correctIndex: 1,
          explanationAr: "العنوان يجمع العناصر الرئيسة الثلاثة للنص بدقة وإيجاز.",
          nafisDomain: "reading",
        },
      ],
      trueFalseItems: [],
      memoryPairs: [],
      scrambleItems: [],
      flashcards: [
        {
          id: "nafis-fc1",
          frontAr: "المتغير المستقل في التجربة العلمية",
          backAr: "العامل الذي يتحكم فيه المجرب ويغيّره لقياس أثره على المتغير التابع.",
          hintAr: "تذكّر: هو السبب المختبر.",
          srsBox: 1,
        },
        {
          id: "nafis-fc2",
          frontAr: "قانون محيط المستطيل",
          backAr: "محيط المستطيل = 2 × (الطول + العرض).",
          hintAr: "مجموع الأضلاع الأربعة.",
          srsBox: 1,
        },
      ],
      flipbookPages: [...SERS_PLAY_SAMPLE_FLIPBOOK_PAGES],
      teacherNotesAr:
        "يُنصح بتقسيم الحصة إلى 3 جولات (رياضيات ثم علوم ثم قراءة) ومناقشة التغذية الراجعة الجماعية بعد كل سؤالين لتعزيز مهارات التفكير العليا وفق نواتج نافس.",
      phetSimulationId: "circuit-construction-kit-dc",
    },
  },
  {
    sampleKey: "quiz-race-science-g6",
    titleAr: "سباق العلوم: المادة والطاقة والتغيرات الفيزيائية",
    subjectAr: "العلوم",
    gradeAr: "الصف السادس الابتدائي",
    gameKind: "quiz_race",
    descriptionAr: "أسئلة سباق سريعة لتمييز التغيرات الفيزيائية والكيميائية وحالات المادة.",
    payload: {
      questions: [
        {
          id: "qr-1",
          promptAr: "أي مما يلي يُعد تغيّرًا كيميائيًا؟",
          optionsAr: ["انصهار الجليد", "صدأ الحديد", "تقطيع الورق", "تبخر الماء"],
          correctIndex: 1,
          explanationAr: "صدأ الحديد يُنتج مادة جديدة هي أكسيد الحديد، لذا فهو تغيّر كيميائي.",
        },
        {
          id: "qr-2",
          promptAr: "ما الأداة الأنسب لقياس حجم سائل بدقة في المختبر المدرسي؟",
          optionsAr: ["المسطرة", "المخبار المدرّج", "الميزان النابضي", "البوصلة"],
          correctIndex: 1,
          explanationAr: "المخبار المدرّج مخصص لقياس حجوم السوائل بدقة عالية.",
        },
        {
          id: "qr-3",
          promptAr: "تنتقل الحرارة من الشمس إلى الأرض عبر الفضاء بطريقة:",
          optionsAr: ["التوصيل", "الحمل", "الإشعاع", "الاحتكاك"],
          correctIndex: 2,
          explanationAr: "الإشعاع الحراري لا يحتاج إلى وسط مادي للانتقال عبر الفضاء.",
        },
      ],
      trueFalseItems: [],
      memoryPairs: [],
      scrambleItems: [],
      flashcards: [],
      flipbookPages: [],
      teacherNotesAr: "يمكن ربط هذا السباق بمحاكاة PhET «حالات المادة» قبل بدء الجولة الثانية.",
      phetSimulationId: "states-of-matter-basics",
    },
  },
  {
    sampleKey: "memory-match-arabic-grammar",
    titleAr: "مطابقة الذاكرة: الأساليب النحوية وعلامات الإعراب",
    subjectAr: "لغتي الخالدة",
    gradeAr: "الصف الأول المتوسط",
    gameKind: "memory_match",
    descriptionAr: "بطاقات مطابقة تفاعلية لربط المفهوم النحوي بمثاله وعلامته الإعرابية.",
    payload: {
      questions: [],
      trueFalseItems: [],
      memoryPairs: [
        { id: "mm-1", termAr: "المبتدأ المرفوع", matchAr: "الاسم الذي تبدأ به الجملة الاسمية" },
        { id: "mm-2", termAr: "جمع المذكر السالم", matchAr: "يُرفع بالواو ويُنصب ويُجر بالياء" },
        { id: "mm-3", termAr: "الفعل المضارع المجزوم", matchAr: "يسبقه حرف جزم مثل «لم» أو «لا الناهية»" },
        { id: "mm-4", termAr: "المفعول به", matchAr: "اسم منصوب يقع عليه فعل الفاعل" },
      ],
      scrambleItems: [],
      flashcards: [],
      flipbookPages: [],
      teacherNotesAr: "اطلب من كل مجموعة قراءة الزوج المطابق بصوت واضح وذكر مثال جديد من إنشائهم.",
    },
  },
  {
    sampleKey: "word-scramble-science-terms",
    titleAr: "ترتيب المفاهيم: مصطلحات الفضاء والبيئة",
    subjectAr: "العلوم",
    gradeAr: "الصف الخامس الابتدائي",
    gameKind: "word_scramble",
    descriptionAr: "لعبة تركيب الكلمات والمفاهيم العلمية الأساسية مع تلميحات تعليمية.",
    payload: {
      questions: [],
      trueFalseItems: [],
      memoryPairs: [],
      scrambleItems: [
        {
          id: "ws-1",
          targetWordAr: "الجاذبية",
          hintAr: "قوة تجذب الأجسام نحو مركز الأرض وتحفظ الكواكب في مداراتها.",
          scrambledSegmentsAr: ["الـ", "جا", "ذبـ", "ية"],
        },
        {
          id: "ws-2",
          targetWordAr: "البناء الضوئي",
          hintAr: "عملية يصنع بها النبات غذاءه باستخدام ضوء الشمس والماء وثاني أكسيد الكربون.",
          scrambledSegmentsAr: ["الضوئي", "البناء"],
        },
        {
          id: "ws-3",
          targetWordAr: "النظام البيئي",
          hintAr: "تفاعل المخلوقات الحية مع الأشياء غير الحية في بيئة معينة.",
          scrambledSegmentsAr: ["البيئي", "النظام"],
        },
      ],
      flashcards: [],
      flipbookPages: [],
      teacherNotesAr: "مثالية للتهيئة الحافزة خلال أول 5 دقائق من الحصة.",
    },
  },
  {
    sampleKey: "true-false-sprint-math",
    titleAr: "سباق صح أم خطأ: الكسور والهندسة الذهنية",
    subjectAr: "الرياضيات",
    gradeAr: "الصف الخامس الابتدائي",
    gameKind: "true_false_sprint",
    descriptionAr: "جولة سريعة لتصحيح الأخطاء الشائعة في الكسور والزوايا الهندسية.",
    payload: {
      questions: [],
      trueFalseItems: [
        {
          id: "tf-1",
          statementAr: "مجموع قياسات زوايا أي مثلث يساوي 180 درجة.",
          isTrue: true,
          rationaleAr: "قاعدة هندسية ثابتة لجميع المثلثات في المستوى الإقليدي.",
        },
        {
          id: "tf-2",
          statementAr: "الكسر 2/6 أكبر من الكسر 1/2.",
          isTrue: false,
          rationaleAr: "2/6 يساوي 1/3 وهو أصغر من النصف (1/2).",
        },
        {
          id: "tf-3",
          statementAr: "العدد 17 يُعد عددًا أوليًا لأن له عاملين فقط هما 1 و17.",
          isTrue: true,
          rationaleAr: "العدد الأولي أكبر من 1 ولا يقبل القسمة إلا على نفسه وعلى الواحد.",
        },
        {
          id: "tf-4",
          statementAr: "مساحة المربع الذي طول ضلعه 5 سم تساوي 20 سم مربع.",
          isTrue: false,
          rationaleAr: "المساحة = الضلع × نفسه = 5 × 5 = 25 سم مربع، أما 20 سم فهي المحيط.",
        },
      ],
      memoryPairs: [],
      scrambleItems: [],
      flashcards: [],
      flipbookPages: [],
      teacherNotesAr: "اعرض التبرير بعد كل عبارة لتصحيح المفاهيم البديلة فورًا.",
    },
  },
  {
    sampleKey: "sers-cards-chemistry-srs",
    titleAr: "بطاقات SERS-Cards المتباعدة: الجدول الدوري والروابط",
    subjectAr: "الكيمياء",
    gradeAr: "الصف الأول الثانوي",
    gameKind: "flashcards_srs",
    descriptionAr: "بطاقات استذكار متباعد (SRS) لمراجعة الروابط الكيميائية والتفاعلات الأساسية.",
    payload: {
      questions: [],
      trueFalseItems: [],
      memoryPairs: [],
      scrambleItems: [],
      flashcards: [
        {
          id: "fc-1",
          frontAr: "الرابطة الأيونية",
          backAr: "قوة تجاذب كهروستاتيكي تنشأ بين أيون موجب (فلز) وأيون سالب (لافلز) نتيجة انتقال الإلكترونات.",
          hintAr: "مثال شائع: كلوريد الصوديوم NaCl.",
          srsBox: 1,
        },
        {
          id: "fc-2",
          frontAr: "الرابطة التساهمية",
          backAr: "رابطة كيميائية تنشأ نتيجة مشاركة ذرتين أو أكثر بزوج أو أكثر من الإلكترونات.",
          hintAr: "مثال شائع: جزيء الماء H2O.",
          srsBox: 1,
        },
        {
          id: "fc-3",
          frontAr: "قانون حفظ الكتلة",
          backAr: "الكتلة لا تفنى ولا تُستحدث في التفاعل الكيميائي؛ بل تساوي كتلة المواد المتفاعلة كتلة النواتج.",
          hintAr: "أساس موازنة المعادلات الكيميائية.",
          srsBox: 2,
        },
        {
          id: "fc-4",
          frontAr: "العدد الذري للعنصر",
          backAr: "عدد البروتونات الموجبة الموجودة في نواة ذرة العنصر، وهو يحدّد هوية العنصر.",
          hintAr: "يساوي عدد الإلكترونات في الذرة المتعادلة.",
          srsBox: 2,
        },
      ],
      flipbookPages: [
        {
          pageNumber: 1,
          titleAr: "كيف تذاكر ببطاقات التكرار المتباعد (SRS)؟",
          bodyAr:
            "اقرأ وجه البطاقة واسترجع الإجابة ذهنيًا قبل قلبها؛ صنّف البطاقة «متقنة» لترتفع للصندوق التالي، أو «تحتاج مراجعة» لتعود لك في أقرب جولة.",
          calloutAr: "الاسترجاع النشط يرفع ثبات المعلومة مقارنة بالقراءة الصامتة المتكررة.",
          footerNoteAr: "دليل SERS-Cards",
        },
      ],
      teacherNotesAr: "تُستخدم في المراجعة الختامية وتصدير العرض المزدوج للطلاب قبل الاختبار الفصلي.",
      phetSimulationId: "build-an-atom",
    },
  },
];

// ─── 4. PhET HTML5 Interactive Simulations Catalog (Strictly Allowlisted) ───

export const PHET_SUBJECT_KEYS = [
  "physics",
  "chemistry",
  "math",
  "biology",
  "earth_science",
] as const;

export type PhetSubjectKey = (typeof PHET_SUBJECT_KEYS)[number];

export const PHET_SUBJECT_LABELS_AR: Readonly<Record<PhetSubjectKey, string>> = {
  physics: "الفيزياء",
  chemistry: "الكيمياء",
  math: "الرياضيات",
  biology: "الأحياء",
  earth_science: "علوم الأرض والفضاء",
};

export interface PhetSimulationEntry {
  readonly id: string;
  readonly slug: string;
  readonly titleAr: string;
  readonly titleEn: string;
  readonly subjectKey: PhetSubjectKey;
  readonly subjectAr: string;
  readonly gradeBandAr: string;
  readonly summaryAr: string;
  readonly learningObjectivesAr: readonly string[];
  readonly embedUrl: string;
}

const PHET_STRICT_PATH_RE =
  /^\/sims\/html\/[a-z0-9-]+\/(?:latest|[0-9]+(?:\.[0-9]+){1,2})\/[a-z0-9_-]+\.html$/i;

/**
 * Strictly validates that a simulation URL points ONLY to an official HTTPS
 * PhET HTML5 simulation under `https://phet.colorado.edu/sims/html/...`.
 */
export function isAllowedPhetUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 300) return false;
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.hostname.toLowerCase() !== "phet.colorado.edu") return false;
  if (parsed.port !== "" || parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.search !== "" || parsed.hash !== "") return false;

  const decodedPath = (() => {
    try {
      return decodeURIComponent(parsed.pathname);
    } catch {
      return "";
    }
  })();

  if (!decodedPath || decodedPath.includes("..") || decodedPath.includes("//") || decodedPath.includes("\\")) {
    return false;
  }

  return PHET_STRICT_PATH_RE.test(parsed.pathname);
}

export const PHET_SIMULATIONS_CATALOG: readonly PhetSimulationEntry[] = [
  {
    id: "circuit-construction-kit-dc",
    slug: "circuit-construction-kit-dc",
    titleAr: "مختبر بناء الدوائر الكهربائية (تيار مستمر)",
    titleEn: "Circuit Construction Kit: DC",
    subjectKey: "physics",
    subjectAr: "الفيزياء",
    gradeBandAr: "المتوسطة والثانوية",
    summaryAr: "تركيب البطاريات والمصابيح والمقاومات وقياس شدة التيار والجهد بأجهزة افتراضية.",
    learningObjectivesAr: [
      "التمييز بين التوصيل على التوالي والتوازي.",
      "التحقق العملي من قانون أوم باستخدام الأميتر والفولتميتر.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/circuit-construction-kit-dc/latest/circuit-construction-kit-dc_ar.html",
  },
  {
    id: "forces-and-motion-basics",
    slug: "forces-and-motion-basics",
    titleAr: "القوى والحركة: الأساسيات والاحتكاك",
    titleEn: "Forces and Motion: Basics",
    subjectKey: "physics",
    subjectAr: "الفيزياء",
    gradeBandAr: "الابتدائية والمتوسطة",
    summaryAr: "استكشاف محصلة القوى والاحتكاك والتسارع في لعبة شدّ الحبل وعربة المختبر.",
    learningObjectivesAr: [
      "حساب القوة المحصلة وتحديد اتجاه الحركة.",
      "تحليل أثر الكتلة والاحتكاك في التسارع.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/forces-and-motion-basics/latest/forces-and-motion-basics_ar.html",
  },
  {
    id: "energy-skate-park-basics",
    slug: "energy-skate-park-basics",
    titleAr: "تحولات الطاقة وحفظها (حديقة التزلج)",
    titleEn: "Energy Skate Park: Basics",
    subjectKey: "physics",
    subjectAr: "الفيزياء",
    gradeBandAr: "المتوسطة والثانوية",
    summaryAr: "تمثيل بياني حي لتحوّل الطاقة الحركية وطاقة الوضع والطاقة الحرارية.",
    learningObjectivesAr: [
      "إثبات قانون حفظ الطاقة الميكانيكية.",
      "مقارنة أثر الاحتكاك في توليد الطاقة الحرارية.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/energy-skate-park-basics/latest/energy-skate-park-basics_ar.html",
  },
  {
    id: "wave-on-a-string",
    slug: "wave-on-a-string",
    titleAr: "الموجات على وتر: التردد والسعة والطول الموجي",
    titleEn: "Wave on a String",
    subjectKey: "physics",
    subjectAr: "الفيزياء",
    gradeBandAr: "الثانوية",
    summaryAr: "استكشاف الموجات المستعرضة والانعكاس والشد والتخميد بدقة بصرية عالية.",
    learningObjectivesAr: [
      "الربط بين التردد والطول الموجي وسرعة الموجة.",
      "ملاحظة انعكاس الموجة عند طرف ثابت وطرف حر.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/wave-on-a-string/latest/wave-on-a-string_ar.html",
  },
  {
    id: "bending-light",
    slug: "bending-light",
    titleAr: "انكسار الضوء وانعكاسه والمناشير",
    titleEn: "Bending Light",
    subjectKey: "physics",
    subjectAr: "الفيزياء",
    gradeBandAr: "الثانوية",
    summaryAr: "تطبيق قانون سنيل ودراسة الزاوية الحرجة وتشتّت الضوء عبر المنشور.",
    learningObjectivesAr: [
      "قياس زاوية السقوط وزاوية الانكسار بين أوساط مختلفة.",
      "تفسير الانعكاس الكلي الداخلي.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/bending-light/latest/bending-light_ar.html",
  },
  {
    id: "build-an-atom",
    slug: "build-an-atom",
    titleAr: "بناء الذرة والعدد الذري والكتلي",
    titleEn: "Build an Atom",
    subjectKey: "chemistry",
    subjectAr: "الكيمياء",
    gradeBandAr: "المتوسطة والثانوية",
    summaryAr: "إضافة البروتونات والنيوترونات والإلكترونات لتكوين العناصر والنظائر والأيونات.",
    learningObjectivesAr: [
      "تحديد هوية العنصر من عدد البروتونات.",
      "حساب الشحنة الصافية والعدد الكتلي للذرة.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/build-an-atom/latest/build-an-atom_ar.html",
  },
  {
    id: "states-of-matter-basics",
    slug: "states-of-matter-basics",
    titleAr: "حالات المادة وتغيرات الطور",
    titleEn: "States of Matter: Basics",
    subjectKey: "chemistry",
    subjectAr: "الكيمياء",
    gradeBandAr: "الابتدائية والمتوسطة",
    summaryAr: "تسخين وتبريد الذرات والجزيئات لمشاهدة التحول بين الصلب والسائل والغاز.",
    learningObjectivesAr: [
      "وصف حركة الجسيمات في الحالات الثلاث للمادة.",
      "ربط درجة الحرارة بطاقة حركة الجزيئات.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/states-of-matter-basics/latest/states-of-matter-basics_ar.html",
  },
  {
    id: "balancing-chemical-equations",
    slug: "balancing-chemical-equations",
    titleAr: "موازنة المعادلات الكيميائية التفاعلية",
    titleEn: "Balancing Chemical Equations",
    subjectKey: "chemistry",
    subjectAr: "الكيمياء",
    gradeBandAr: "المتوسطة والثانوية",
    summaryAr: "موازنة المعادلات مع ميزان ذري حي يؤكد تطبيق قانون حفظ الكتلة.",
    learningObjectivesAr: [
      "التمييز بين المعاملات والأرقام السفلية في الصيغ.",
      "تطبيق قانون حفظ الكتلة في التفاعلات الكيميائية.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/balancing-chemical-equations/latest/balancing-chemical-equations_ar.html",
  },
  {
    id: "ph-scale-basics",
    slug: "ph-scale-basics",
    titleAr: "مقياس الرقم الهيدروجيني (الأحماض والقواعد)",
    titleEn: "pH Scale: Basics",
    subjectKey: "chemistry",
    subjectAr: "الكيمياء",
    gradeBandAr: "المتوسطة والثانوية",
    summaryAr: "اختبار حمضية وقاعدية السوائل اليومية وملاحظة أثر التخفيف بالماء.",
    learningObjectivesAr: [
      "تصنيف المحاليل إلى حمضية ومتعادلة وقاعدية.",
      "استنتاج أثر التخفيف على قيمة pH.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/ph-scale-basics/latest/ph-scale-basics_ar.html",
  },
  {
    id: "fractions-intro",
    slug: "fractions-intro",
    titleAr: "مقدمة الكسور والتمثيل البصري",
    titleEn: "Fractions: Intro",
    subjectKey: "math",
    subjectAr: "الرياضيات",
    gradeBandAr: "الابتدائية",
    summaryAr: "بناء الكسور ومقارنتها بالأشكال الهندسية وخط الأعداد لتعزيز مهارات نافس.",
    learningObjectivesAr: [
      "ربط البسط والمقام بتمثيلات بصرية متعددة.",
      "اكتشاف الكسور المتكافئة عمليًا.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/fractions-intro/latest/fractions-intro_ar.html",
  },
  {
    id: "area-model-multiplication",
    slug: "area-model-multiplication",
    titleAr: "نموذج المساحة للضرب وتجزئة الأعداد",
    titleEn: "Area Model Multiplication",
    subjectKey: "math",
    subjectAr: "الرياضيات",
    gradeBandAr: "الابتدائية والمتوسطة",
    summaryAr: "فهم خاصية التوزيع والضرب متعدد المنازل عبر تقسيم المساحات الهندسية.",
    learningObjectivesAr: [
      "تطبيق خاصية التوزيع في ضرب الأعداد الكبيرة.",
      "ربط الجبر بالتمثيل الهندسي للمساحة.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/area-model-multiplication/latest/area-model-multiplication_ar.html",
  },
  {
    id: "graphing-lines",
    slug: "graphing-lines",
    titleAr: "تمثيل المعادلات الخطية والميل والمقطع",
    titleEn: "Graphing Lines",
    subjectKey: "math",
    subjectAr: "الرياضيات",
    gradeBandAr: "المتوسطة والثانوية",
    summaryAr: "استكشاف الميل والمقطع الصادي في المستوى الإحداثي بتفاعل فوري.",
    learningObjectivesAr: [
      "حساب ميل المستقيم من نقطتين.",
      "كتابة معادلة المستقيم بصيغة الميل والمقطع.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/graphing-lines/latest/graphing-lines_ar.html",
  },
  {
    id: "gravity-and-orbits",
    slug: "gravity-and-orbits",
    titleAr: "الجاذبية ومدارات الكواكب والأقمار",
    titleEn: "Gravity and Orbits",
    subjectKey: "earth_science",
    subjectAr: "علوم الأرض والفضاء",
    gradeBandAr: "الابتدائية والمتوسطة",
    summaryAr: "تعديل كتلة الشمس والأرض وملاحظة المسار المداري وقوة الجاذبية.",
    learningObjectivesAr: [
      "تفسير دوران الأرض حول الشمس والقمر حول الأرض.",
      "استنتاج العلاقة بين الكتلة والجاذبية.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/gravity-and-orbits/latest/gravity-and-orbits_ar.html",
  },
  {
    id: "natural-selection",
    slug: "natural-selection",
    titleAr: "التكيّف والانتخاب الطبيعي في البيئة",
    titleEn: "Natural Selection",
    subjectKey: "biology",
    subjectAr: "الأحياء",
    gradeBandAr: "الثانوية",
    summaryAr: "مراقبة أثر الصفات الوراثية والبيئة على بقاء الجماعات الحيوية عبر الأجيال.",
    learningObjectivesAr: [
      "تفسير دور التكيّف البيئي في بقاء الكائنات الحية.",
      "قراءة المنحنيات البيانية لتغيّر الجماعة الحيوية.",
    ],
    embedUrl:
      "https://phet.colorado.edu/sims/html/natural-selection/latest/natural-selection_ar.html",
  },
];

// ─── 5. QR Classroom Whiteboard (`C-04`) Contracts ───────────────────────────

export const WHITEBOARD_CARD_COLORS = [
  "emerald",
  "gold",
  "sky",
  "rose",
  "amber",
  "slate",
] as const;

export type WhiteboardCardColor = (typeof WHITEBOARD_CARD_COLORS)[number];

export const WHITEBOARD_LOCKED_ERROR_CODE = "WHITEBOARD_LOCKED";
export const WHITEBOARD_PDPL_BLOCKED_CODE = "WHITEBOARD_PDPL_BLOCKED";

export interface WhiteboardCard {
  readonly id: string;
  readonly studentAlias: string;
  readonly content: string;
  readonly color: WhiteboardCardColor;
  readonly createdAtIso: string;
  readonly pinned?: boolean;
}

export const whiteboardCardSchema = z.object({
  id: z.string().trim().min(1).max(64),
  studentAlias: z.string().trim().min(1).max(60),
  content: z.string().trim().min(1).max(280),
  color: z.enum(WHITEBOARD_CARD_COLORS).default("emerald"),
  createdAtIso: z.string().trim().min(10).max(40),
  pinned: z.boolean().optional(),
});

export const createWhiteboardInputSchema = z.object({
  organizationId: z.number().int().positive(),
  titleAr: z.string().trim().min(2).max(160),
  promptAr: z.string().trim().min(2).max(400),
  subjectAr: z.string().trim().max(100).optional(),
  gradeAr: z.string().trim().max(100).optional(),
  maxCards: z.number().int().min(5).max(150).default(60),
});

export type CreateWhiteboardInput = z.infer<typeof createWhiteboardInputSchema>;

export const submitWhiteboardCardInputSchema = z.object({
  joinToken: z.string().trim().min(8).max(96),
  studentAlias: z.string().trim().min(1).max(60),
  content: z.string().trim().min(1).max(280),
  color: z.enum(WHITEBOARD_CARD_COLORS).default("emerald"),
});

export type SubmitWhiteboardCardInput = z.infer<typeof submitWhiteboardCardInputSchema>;

export const toggleWhiteboardLockInputSchema = z.object({
  organizationId: z.number().int().positive(),
  whiteboardId: z.number().int().positive(),
  isLocked: z.boolean(),
});

export type ToggleWhiteboardLockInput = z.infer<typeof toggleWhiteboardLockInputSchema>;

/**
 * Strips any HTML tags, script payloads, dangerous URL schemes, and control chars
 * from public whiteboard student submissions to prevent XSS injection.
 */
export function sanitizeWhiteboardText(raw: string, maxLength = 280): string {
  return raw
    .normalize("NFKC")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/(?:javascript|vbscript|data)\s*:/gi, "")
    .replace(/on[a-z]+\s*=/gi, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function buildPublicWhiteboardPath(joinToken: string): string {
  return `/p/board/${encodeURIComponent(joinToken)}`;
}

// ─── 6. Family & Student Portals (`/p/family/:token` & `/p/student/:token`) ─

export const FAMILY_STUDENT_PORTAL_KINDS = ["family", "student"] as const;
export type FamilyStudentPortalKind = (typeof FAMILY_STUDENT_PORTAL_KINDS)[number];

export const FAMILY_STUDENT_PORTAL_KIND_LABELS_AR: Readonly<
  Record<FamilyStudentPortalKind, string>
> = {
  family: "بوابة الأسرة وولي الأمر",
  student: "بوابة الطالب التفاعلية",
};

export const PORTAL_UNAVAILABLE_ERROR_CODE = "PORTAL_TOKEN_UNAVAILABLE";

export const PORTAL_PDPL_GUARD_BANNER_AR =
  "تخضع هذه البوابة لضوابط نظام حماية البيانات الشخصية السعودي (PDPL): تُعرض مؤشرات الدعم التربوي والأنشطة والتنبيهات الوقائية العامة فقط، ويُحظر عرض أي تشخيص طبي أو سجل سريري أو رقم هوية وطنية.";

export const createPortalTokenInputSchema = z.object({
  organizationId: z.number().int().positive(),
  portalKind: z.enum(FAMILY_STUDENT_PORTAL_KINDS),
  studentAliasId: z.number().int().positive(),
  expiresInDays: z.number().int().min(1).max(180).default(30),
  labelAr: z.string().trim().max(120).optional(),
});

export type CreatePortalTokenInput = z.infer<typeof createPortalTokenInputSchema>;

export const revokePortalTokenInputSchema = z.object({
  organizationId: z.number().int().positive(),
  tokenId: z.number().int().positive(),
});

export type RevokePortalTokenInput = z.infer<typeof revokePortalTokenInputSchema>;

export function buildFamilyOrStudentPortalPath(
  portalKind: FamilyStudentPortalKind,
  token: string,
): string {
  return `/p/${portalKind}/${encodeURIComponent(token)}`;
}

export interface PortalSafeSafetyBadgeDto {
  readonly badgeCategory: string;
  readonly badgeLabelAr: string;
  readonly safeActionGuidanceAr: string;
}

export interface PortalRecommendedDeckDto {
  readonly id: number;
  readonly titleAr: string;
  readonly subjectAr: string;
  readonly gradeAr: string;
  readonly gameKind: SersPlayGameKind;
  readonly gameKindLabelAr: string;
}

export interface PublicFamilyPortalDto {
  readonly portalKind: "family";
  readonly schoolNameAr: string;
  readonly studentAliasCode: string;
  readonly gradeAr: string;
  readonly sectionAr: string;
  readonly labelAr: string | null;
  readonly accessCount: number;
  readonly expiresAtIso: string;
  readonly pdplNoticeAr: string;
  readonly zeroDiagnosisVerified: true;
  readonly safetyGuidanceBadges: readonly PortalSafeSafetyBadgeDto[];
  readonly engagementSummary: {
    readonly activeInteractiveDecksCount: number;
    readonly activeClubMembershipsCount: number;
    readonly positiveCareSupportCount: number;
  };
  readonly featuredDecks: readonly PortalRecommendedDeckDto[];
}

export interface PublicStudentPortalDto {
  readonly portalKind: "student";
  readonly schoolNameAr: string;
  readonly studentAliasCode: string;
  readonly gradeAr: string;
  readonly sectionAr: string;
  readonly labelAr: string | null;
  readonly accessCount: number;
  readonly expiresAtIso: string;
  readonly pdplNoticeAr: string;
  readonly zeroDiagnosisVerified: true;
  readonly activeChallengeDecks: readonly PortalRecommendedDeckDto[];
  readonly curatedPhetSimulations: readonly {
    readonly id: string;
    readonly titleAr: string;
    readonly subjectAr: string;
    readonly embedUrl: string;
  }[];
  readonly motivationSummary: {
    readonly availableDecksCount: number;
    readonly nafisDecksCount: number;
    readonly activeClubsCount: number;
  };
}

// ─── 7. D007 Teaching Strategy Evidence Helper ───────────────────────────────

export const D007_EVIDENCE_STANDARD_CODE = "D007";
export const D007_EVIDENCE_INDICATOR_CODE = "MOE-1447-D007-PLAY";
export const D007_EVIDENCE_FRAMEWORK = "moe_teacher_1447" as const;

export interface SersPlayD007EvidenceSummary {
  readonly standardCode: typeof D007_EVIDENCE_STANDARD_CODE;
  readonly indicatorCode: typeof D007_EVIDENCE_INDICATOR_CODE;
  readonly framework: typeof D007_EVIDENCE_FRAMEWORK;
  readonly titleAr: string;
  readonly summaryAr: string;
  readonly suggestedStandardCodes: readonly string[];
}

export function buildSersPlayD007EvidenceSummary(params: {
  readonly deckTitleAr: string;
  readonly subjectAr: string;
  readonly gradeAr: string;
  readonly gameKind: SersPlayGameKind;
  readonly itemCount: number;
  readonly participatingStudentsCount?: number;
  readonly classroomSummaryAr?: string;
}): SersPlayD007EvidenceSummary {
  const kindMeta = SERS_PLAY_GAME_KIND_META[params.gameKind];
  const participantsPart = params.participatingStudentsCount
    ? ` بمشاركة ${params.participatingStudentsCount} طالبًا وطالبة`
    : "";
  const extraPart = params.classroomSummaryAr?.trim()
    ? ` — ملاحظة التطبيق الصفي: ${params.classroomSummaryAr.trim()}`
    : "";

  const titleAr = `شاهد D007: تطبيق «${kindMeta.shortLabelAr}» — ${params.deckTitleAr}`.slice(
    0,
    250,
  );
  const summaryAr =
    `توظيف استراتيجية تعلم نشط تفاعلي عبر SERS-PLAY (${kindMeta.titleAr}) في مادة ${params.subjectAr} (${params.gradeAr}) بعدد ${params.itemCount} عنصرًا تعليميًا${participantsPart}${extraPart}.`;

  return {
    standardCode: D007_EVIDENCE_STANDARD_CODE,
    indicatorCode: D007_EVIDENCE_INDICATOR_CODE,
    framework: D007_EVIDENCE_FRAMEWORK,
    titleAr,
    summaryAr,
    suggestedStandardCodes: [
      D007_EVIDENCE_STANDARD_CODE,
      "MOE-1447-C03",
      "ETEC-2026-TL-04",
    ],
  };
}

/**
 * SERS v8.3-S15 — 3D Interactive Classroom Lab Shared Contracts
 *
 * Pure TypeScript constants, types, Saudi K-12 procedural 3D model catalog,
 * GLB/glTF asset budget validation gate, adaptive quality-tier resolver,
 * and WebGL context-loss recovery SLA planner.
 */

export const SERS_3D_MAX_ASSET_BYTES = 4 * 1024 * 1024; // 4 MB strict cap (4,194,304 bytes)
export const SERS_3D_MAX_TRIANGLES = 50_000;
export const SERS_3D_MAX_TEXTURE_PX = 1024;
export const SERS_3D_CONTEXT_RECOVERY_SLA_MS = 300;
export const SERS_3D_MIN_EVIDENCE_DURATION_SECONDS = 180; // 3 minutes real classroom proof (D007)

export const SERS_3D_DEFAULT_STANDARDS = [
  "SA-TEACHER-PERF-04",
  "SA-TEACHER-PERF-07",
  "SA-TEACHER-PERF-08",
] as const;

export type Sers3dQualityTier =
  | "tier3_full_3d"
  | "tier2_lite_3d"
  | "tier1_interactive_svg"
  | "tier0_static_print";

export type Sers3dQualityPreference = "auto" | Sers3dQualityTier;

export type Sers3dSubjectCategory =
  | "biology"
  | "chemistry"
  | "physics"
  | "astronomy"
  | "earth_science"
  | "geometry";

export type Sers3dAssetFormat =
  | "procedural"
  | "glb_optimized"
  | "gltf_optimized";

export type Sers3dCompressionCodec =
  | "meshopt"
  | "draco"
  | "procedural"
  | "uncompressed";

export type Sers3dSceneStatus =
  | "draft"
  | "teacher_approved"
  | "classroom_ready";

export type Sers3dSessionStatus =
  | "active"
  | "completed"
  | "documented";

export interface Sers3dHotspot {
  id: string;
  labelAr: string;
  descriptionAr: string;
  position: [number, number, number];
  svgPos: { x: number; y: number };
  colorHex: string;
}

export interface Sers3dExitTicketQuestion {
  id: string;
  questionAr: string;
  optionsAr: [string, string, string, string];
  correctIndex: number;
}

export interface Sers3dCatalogModel {
  id: string;
  titleAr: string;
  subtitleAr: string;
  subject: Sers3dSubjectCategory;
  subjectLabelAr: string;
  gradeBandAr: string;
  curriculumUnitAr: string;
  learningObjectivesAr: string[];
  estimatedTriangles: number;
  compressedBudgetBytes: number;
  maxTexturePx: number;
  explodedViewSupported: boolean;
  crossSectionSupported: boolean;
  turntableAngles: 12;
  hotspots: Sers3dHotspot[];
  exitTicketQuestions: Sers3dExitTicketQuestion[];
  suggestedStandards: string[];
  accentHex: string;
}

export interface Sers3dGlbAssetBudgetInput {
  fileName: string;
  byteSize: number;
  triangleCount: number;
  maxTexturePx: number;
  compressionCodec: Sers3dCompressionCodec;
  headerMagicHex?: string;
}

export interface Sers3dGlbAssetBudgetResult {
  passed: boolean;
  errorsAr: string[];
  warningsAr: string[];
  optimizeCommand: string;
  budgetRatioPct: number;
}

export interface Sers3dAdaptiveQualitySignals {
  preference?: Sers3dQualityPreference;
  webgl2Supported: boolean;
  webgl1Supported: boolean;
  deviceMemoryGb?: number;
  hardwareConcurrency?: number;
  prefersReducedMotion?: boolean;
  batteryLow?: boolean;
  projectorMode?: boolean;
  contextLossCount?: number;
}

export interface Sers3dAdaptiveQualityResolution {
  tier: Sers3dQualityTier;
  dpr: number;
  frameloop: "always" | "demand" | "none";
  shadowsEnabled: boolean;
  reasonAr: string;
}

export interface Sers3dContextRecoveryPlan {
  fallbackTier: "tier1_interactive_svg";
  withinSla: boolean;
  elapsedMs: number;
  noticeAr: string;
}

export const SERS_3D_QUALITY_TIER_LABELS_AR: Record<Sers3dQualityTier, string> = {
  tier3_full_3d: "ثلاثي الأبعاد كامل (Full 3D)",
  tier2_lite_3d: "ثلاثي الأبعاد خفيف للعرض الصفي (Lite 3D)",
  tier1_interactive_svg: "مخطط تفاعلي ثنائي الأبعاد (SVG Fallback)",
  tier0_static_print: "نسخة طباعة ثابتة (Print / Static)",
};

export const SERS_3D_SUBJECT_LABELS_AR: Record<Sers3dSubjectCategory, string> = {
  biology: "الأحياء والعلوم الحياتية",
  chemistry: "الكيمياء",
  physics: "الفيزياء",
  astronomy: "علوم الفضاء والفلك",
  earth_science: "علوم الأرض",
  geometry: "الهندسة والرياضيات",
};

export const SERS_3D_MODELS_CATALOG: readonly Sers3dCatalogModel[] = [
  {
    id: "cell-biology",
    titleAr: "الخلية النباتية والحيوانية",
    subtitleAr: "مقارنة العضيات الخلوية والغشاء البلازمي والجدار الخلوي بالمقطع العرضي",
    subject: "biology",
    subjectLabelAr: "الأحياء والعلوم الحياتية",
    gradeBandAr: "السادس الابتدائي — الأول المتوسط",
    curriculumUnitAr: "الوحدة الأولى: تنوع الحياة وبنية الخلية",
    learningObjectivesAr: [
      "التمييز بين مكونات الخلية النباتية والخلية الحيوانية في نموذج مجسم",
      "تفسير وظيفة النواة والميتوكوندريا والبلاستيدات الخضراء في إنتاج الطاقة",
      "وصف دور الجدار الخلوي والغشاء البلازمي في حماية الخلية وتنظيم النقل",
    ],
    estimatedTriangles: 14_200,
    compressedBudgetBytes: 860_000,
    maxTexturePx: 1024,
    explodedViewSupported: true,
    crossSectionSupported: true,
    turntableAngles: 12,
    hotspots: [
      {
        id: "cell-nucleus",
        labelAr: "النواة",
        descriptionAr: "مركز التحكم الوراثي في الخلية، تحتوي على الحمض النووي DNA وتنظم الانقسام وبناء البروتين.",
        position: [0, 0.15, 0],
        svgPos: { x: 50, y: 46 },
        colorHex: "#7C3AED",
      },
      {
        id: "cell-mitochondria",
        labelAr: "الميتوكوندريا",
        descriptionAr: "مصنع الطاقة في الخلية حيث يحدث التنفس الخلوي لإنتاج جزيئات ATP اللازمة للعمليات الحيوية.",
        position: [1.05, -0.2, 0.55],
        svgPos: { x: 72, y: 60 },
        colorHex: "#EA580C",
      },
      {
        id: "cell-chloroplast",
        labelAr: "البلاستيدة الخضراء",
        descriptionAr: "عضية مميزة للخلية النباتية تحتوي على الكلوروفيل للقيام بعملية البناء الضوئي.",
        position: [-1.05, 0.35, 0.45],
        svgPos: { x: 28, y: 38 },
        colorHex: "#16A34A",
      },
      {
        id: "cell-wall",
        labelAr: "الجدار الخلوي والغشاء",
        descriptionAr: "غلاف سليلوزي يمنح الخلية النباتية دعامة وشكلًا ثابتًا ويحيط بالغشاء البلازمي شبه المنفذ.",
        position: [0.1, -1.1, 0.8],
        svgPos: { x: 52, y: 82 },
        colorHex: "#0D9488",
      },
    ],
    exitTicketQuestions: [
      {
        id: "cell-q1",
        questionAr: "ما العضية المسؤولة عن تحويل الغذاء إلى طاقة كيميائية (ATP) داخل الخلية؟",
        optionsAr: ["الميتوكوندريا", "الجدار الخلوي", "الفجوة العصارية", "السيتوبلازم"],
        correctIndex: 0,
      },
      {
        id: "cell-q2",
        questionAr: "أي التركيبين التاليين يوجد في الخلية النباتية ويغيب عن الخلية الحيوانية؟",
        optionsAr: [
          "النواة والرايبوسومات",
          "الجدار الخلوي والبلاستيدات الخضراء",
          "الغشاء البلازمي والسيتوبلازم",
          "الميتوكوندريا وجهاز جولجي",
        ],
        correctIndex: 1,
      },
      {
        id: "cell-q3",
        questionAr: "ما الوظيفة الأساسية للغشاء البلازمي المحيط بالخلية؟",
        optionsAr: [
          "تخزين الكلوروفيل",
          "تنظيم دخول وخروج المواد من وإلى الخلية",
          "انقسام الكروموسومات مباشرة",
          "تصنيع السليلوز فقط",
        ],
        correctIndex: 1,
      },
    ],
    suggestedStandards: [...SERS_3D_DEFAULT_STANDARDS],
    accentHex: "#16A34A",
  },
  {
    id: "human-heart",
    titleAr: "القلب والدورة الدموية",
    subtitleAr: "تشريح الحجرات الأربع والصمامات وتدفق الدم المؤكسج وغير المؤكسج",
    subject: "biology",
    subjectLabelAr: "الأحياء والعلوم الحياتية",
    gradeBandAr: "الثاني المتوسط — الثاني الثانوي",
    curriculumUnitAr: "أجهزة جسم الإنسان: جهاز الدوران",
    learningObjectivesAr: [
      "تتبع مسار الدم في الدورة الدموية الصغرى والكبرى بدقة",
      "تحديد وظيفة الأذينين والبطينين والصمامات القلبية في منع ارتجاع الدم",
      "المقارنة بين الشريان الأورطي والشريان الرئوي من حيث نوع الدم والضغط",
    ],
    estimatedTriangles: 18_600,
    compressedBudgetBytes: 1_240_000,
    maxTexturePx: 1024,
    explodedViewSupported: true,
    crossSectionSupported: true,
    turntableAngles: 12,
    hotspots: [
      {
        id: "heart-aorta",
        labelAr: "الشريان الأورطي (الأبهر)",
        descriptionAr: "أكبر شريان في الجسم ينقل الدم المؤكسج من البطين الأيسر إلى جميع أنسجة الجسم.",
        position: [0.15, 1.2, 0.25],
        svgPos: { x: 52, y: 20 },
        colorHex: "#DC2626",
      },
      {
        id: "heart-left-ventricle",
        labelAr: "البطين الأيسر",
        descriptionAr: "الحجرة ذات الجدار العضلي الأسمك لضخ الدم بقوة عالية عبر الدورة الدموية الكبرى.",
        position: [0.65, -0.55, 0.45],
        svgPos: { x: 64, y: 66 },
        colorHex: "#EF4444",
      },
      {
        id: "heart-right-atrium",
        labelAr: "الأذين الأيمن",
        descriptionAr: "يستقبل الدم غير المؤكسج العائد من الجسم عبر الوريدين الأجوفين العلوي والسفلي.",
        position: [-0.75, 0.35, 0.4],
        svgPos: { x: 34, y: 42 },
        colorHex: "#2563EB",
      },
      {
        id: "heart-valves",
        labelAr: "الصمامات القلبية",
        descriptionAr: "تسمح بمرور الدم في اتجاه واحد فقط من الأذينين إلى البطينين وتمنع ارتداده.",
        position: [0, -0.05, 0.65],
        svgPos: { x: 49, y: 51 },
        colorHex: "#F59E0B",
      },
    ],
    exitTicketQuestions: [
      {
        id: "heart-q1",
        questionAr: "لماذا يكون جدار البطين الأيسر أكثر سمكًا من جدار البطين الأيمن؟",
        optionsAr: [
          "لأنه يضخ الدم إلى الرئتين فقط",
          "لأنه يضخ الدم المؤكسج إلى جميع أنحاء الجسم لمسافة أبعد",
          "لأنه يستقبل الدم من الوريد الأجوف",
          "لأنه لا يحتوي على صمامات",
        ],
        correctIndex: 1,
      },
      {
        id: "heart-q2",
        questionAr: "أي حجرة قلبية تستقبل الدم غير المؤكسج القادم من الجسم؟",
        optionsAr: ["الأذين الأيسر", "البطين الأيسر", "الأذين الأيمن", "الشريان الأورطي"],
        correctIndex: 2,
      },
      {
        id: "heart-q3",
        questionAr: "ما الدور الحيوي للصمامات الموجودة داخل القلب؟",
        optionsAr: [
          "إنتاج كريات الدم الحمراء",
          "منع ارتجاع الدم وضمان تدفقه في اتجاه واحد",
          "تبادل غاز الأكسجين مع الهواء",
          "تقليل سرعة النبض إلى الصفر",
        ],
        correctIndex: 1,
      },
    ],
    suggestedStandards: [...SERS_3D_DEFAULT_STANDARDS],
    accentHex: "#DC2626",
  },
  {
    id: "solar-system",
    titleAr: "المجموعة الشمسية وحركة الكواكب",
    subtitleAr: "المدارات الإهليلجية للكواكب الداخلية والخارجية وحلقات زحل حول الشمس",
    subject: "astronomy",
    subjectLabelAr: "علوم الفضاء والفلك",
    gradeBandAr: "الرابع الابتدائي — الأول الثانوي",
    curriculumUnitAr: "الفضاء: النظام الشمسي والجاذبية المدارية",
    learningObjectivesAr: [
      "ترتيب الكواكب الصخرية والغازية حسب بعدها عن الشمس",
      "تفسير العلاقة بين قوة الجاذبية الشمسية وسرعة دوران الكواكب",
      "مقارنة خصائص الأرض والمريخ والمشتري وزحل داخل النموذج ثلاثي الأبعاد",
    ],
    estimatedTriangles: 16_400,
    compressedBudgetBytes: 1_120_000,
    maxTexturePx: 1024,
    explodedViewSupported: true,
    crossSectionSupported: false,
    turntableAngles: 12,
    hotspots: [
      {
        id: "solar-sun",
        labelAr: "الشمس",
        descriptionAr: "نجم متوسط الحجم يشكل أكثر من 99% من كتلة المجموعة الشمسية ويبقي الكواكب في مداراتها بجاذبيته.",
        position: [0, 0, 0],
        svgPos: { x: 24, y: 50 },
        colorHex: "#F59E0B",
      },
      {
        id: "solar-earth",
        labelAr: "كوكب الأرض",
        descriptionAr: "ثالث الكواكب بُعدًا عن الشمس، يتميز بوجود الماء السائل والغلاف الجوي الداعم للحياة.",
        position: [1.15, 0.08, 0.35],
        svgPos: { x: 46, y: 48 },
        colorHex: "#2563EB",
      },
      {
        id: "solar-jupiter",
        labelAr: "كوكب المشتري",
        descriptionAr: "أكبر كواكب المجموعة الشمسية وهو عملاق غازي يتميز بالبقعة الحمراء العظيمة وأقماره المتعددة.",
        position: [1.85, -0.1, -0.55],
        svgPos: { x: 66, y: 54 },
        colorHex: "#D97706",
      },
      {
        id: "solar-saturn",
        labelAr: "زحل وحلقاته",
        descriptionAr: "عملاق غازي يحيط به نظام حلقات واسع مكوّن من الجليد والغبار والصخور الكونية.",
        position: [2.45, 0.14, 0.6],
        svgPos: { x: 84, y: 42 },
        colorHex: "#CA8A04",
      },
    ],
    exitTicketQuestions: [
      {
        id: "solar-q1",
        questionAr: "ما القوة الأساسية التي تُبقي الكواكب تدور في مداراتها حول الشمس؟",
        optionsAr: ["الاحتكاك الجوي", "قوة الجاذبية", "القوة المغناطيسية فقط", "الضغط الجوي"],
        correctIndex: 1,
      },
      {
        id: "solar-q2",
        questionAr: "أي مما يلي يُصنَّف ضمن الكواكب الداخلية الصخرية؟",
        optionsAr: ["المشتري وزحل", "أورانوس ونبتون", "الأرض والمريخ", "زحل ونبتون"],
        correctIndex: 2,
      },
      {
        id: "solar-q3",
        questionAr: "ما المكون الرئيسي لحلقات كوكب زحل اللامعة؟",
        optionsAr: [
          "حمم بركانية منصهرة",
          "جسيمات من الجليد والصخور والغبار",
          "غاز الهيليوم السائل فقط",
          "صفائح معدنية متصلة",
        ],
        correctIndex: 1,
      },
    ],
    suggestedStandards: [...SERS_3D_DEFAULT_STANDARDS],
    accentHex: "#D97706",
  },
  {
    id: "carbon-molecule",
    titleAr: "ذرة الكربون والروابط التساهمية",
    subtitleAr: "التركيب الإلكتروني لذرة الكربون وشكل جزيء الميثان رباعي الأوجه (109.5°)",
    subject: "chemistry",
    subjectLabelAr: "الكيمياء",
    gradeBandAr: "الثالث المتوسط — الثاني الثانوي",
    curriculumUnitAr: "الروابط الكيميائية والكيمياء العضوية",
    learningObjectivesAr: [
      "تفسير قدرة ذرة الكربون على تكوين أربع روابط تساهمية متكافئة",
      "تمييز الشكل الهندسي رباعي الأوجه وزاوية الرابطة 109.5 درجة في جزيء الميثان",
      "الربط بين إلكترونات التكافؤ واستقرار الجزيئات العضوية",
    ],
    estimatedTriangles: 11_800,
    compressedBudgetBytes: 680_000,
    maxTexturePx: 1024,
    explodedViewSupported: true,
    crossSectionSupported: false,
    turntableAngles: 12,
    hotspots: [
      {
        id: "carbon-core",
        labelAr: "ذرة الكربون المركزية (C)",
        descriptionAr: "تحتوي على 6 بروتونات و4 إلكترونات تكافؤ في المستوى الخارجي، ما يمنحها تنوعًا فريدًا في الترابط.",
        position: [0, 0, 0],
        svgPos: { x: 50, y: 50 },
        colorHex: "#334155",
      },
      {
        id: "carbon-covalent-bond",
        labelAr: "الرابطة التساهمية الأحادية",
        descriptionAr: "تنشأ بتشارك زوج من الإلكترونات بين ذرة الكربون وذرة الهيدروجين لتحقيق قاعدة الثمانية.",
        position: [0.55, 0.55, 0.45],
        svgPos: { x: 64, y: 36 },
        colorHex: "#0284C7",
      },
      {
        id: "carbon-hydrogen",
        labelAr: "ذرات الهيدروجين الطرفية (H)",
        descriptionAr: "أربع ذرات هيدروجين تتوزع في الفراغ بأقصى تباعد ممكن لتقليل التنافر الإلكتروني.",
        position: [-0.95, 0.95, -0.45],
        svgPos: { x: 26, y: 26 },
        colorHex: "#38BDF8",
      },
      {
        id: "carbon-angle",
        labelAr: "الزاوية رباعية الأوجه (109.5°)",
        descriptionAr: "التوزيع الفراغي الأمثل لأربع أزواج رابطة حول الذرة المركزية وفق نظرية تنافر أزواج الإلكترونات VSEPR.",
        position: [0.85, -0.75, 0.55],
        svgPos: { x: 74, y: 74 },
        colorHex: "#8B5CF6",
      },
    ],
    exitTicketQuestions: [
      {
        id: "carbon-q1",
        questionAr: "كم عدد إلكترونات التكافؤ في ذرة الكربون (العدد الذري 6)؟",
        optionsAr: ["2", "4", "6", "8"],
        correctIndex: 1,
      },
      {
        id: "carbon-q2",
        questionAr: "ما الشكل الفراغي لجزيء الميثان CH4؟",
        optionsAr: ["خطي", "مثلث مستوٍ", "رباعي الأوجه منتظم", "منحنٍ"],
        correctIndex: 2,
      },
      {
        id: "carbon-q3",
        questionAr: "ما نوع الروابط بين ذرة الكربون وذرات الهيدروجين في الميثان؟",
        optionsAr: ["روابط أيونية", "روابط تساهمية", "روابط فلزية", "روابط هيدروجينية"],
        correctIndex: 1,
      },
    ],
    suggestedStandards: [...SERS_3D_DEFAULT_STANDARDS],
    accentHex: "#0284C7",
  },
  {
    id: "volcano-layers",
    titleAr: "البركان وطبقات الأرض",
    subtitleAr: "مقطع جيولوجي ثلاثي الأبعاد لغرفة الصهارة والمدخنة والفوهة والطبقات الصخرية",
    subject: "earth_science",
    subjectLabelAr: "علوم الأرض",
    gradeBandAr: "الخامس الابتدائي — الأول المتوسط",
    curriculumUnitAr: "العمليات الداخلية للأرض: الصفائح والبراكين",
    learningObjectivesAr: [
      "تسمية الأجزاء الرئيسية للبركان من غرفة الصهارة حتى الفوهة",
      "التمييز بين الصهارة (الماغما) تحت السطح واللابة المتدفقة فوق السطح",
      "شرح أثر تراكم الطبقات البركانية في تشكيل الجبال والتربة الخصبة",
    ],
    estimatedTriangles: 19_500,
    compressedBudgetBytes: 1_390_000,
    maxTexturePx: 1024,
    explodedViewSupported: true,
    crossSectionSupported: true,
    turntableAngles: 12,
    hotspots: [
      {
        id: "volcano-magma-chamber",
        labelAr: "غرفة الصهارة (الماغما)",
        descriptionAr: "خزان صخري منصهر عميق تحت القشرة الأرضية يتجمع فيه الضغط والغازات قبل الثوران.",
        position: [0, -1.05, 0.25],
        svgPos: { x: 50, y: 82 },
        colorHex: "#DC2626",
      },
      {
        id: "volcano-conduit",
        labelAr: "المدخنة البركانية",
        descriptionAr: "القناة الرأسية التي تندفع عبرها الصهارة والغازات الساخنة صعودًا نحو سطح الأرض.",
        position: [0, -0.1, 0.35],
        svgPos: { x: 50, y: 54 },
        colorHex: "#EA580C",
      },
      {
        id: "volcano-crater",
        labelAr: "الفوهة وتدفق اللابة",
        descriptionAr: "فتحة قمة البركان التي تخرج منها اللابة والرماد البركاني لتبرد وتكوّن صخورًا نارية.",
        position: [0.1, 1.05, 0.1],
        svgPos: { x: 52, y: 24 },
        colorHex: "#F97316",
      },
      {
        id: "volcano-crust-strata",
        labelAr: "طبقات القشرة الصخرية",
        descriptionAr: "طبقات متعاقبة من الصخور الرسوبية واللابة المتصلبة توضح تاريخ النشاط الجيولوجي.",
        position: [-1.15, -0.45, 0.4],
        svgPos: { x: 24, y: 66 },
        colorHex: "#78716C",
      },
    ],
    exitTicketQuestions: [
      {
        id: "volcano-q1",
        questionAr: "بماذا تُسمى الصخور المنصهرة عندما تصل إلى سطح الأرض وتتدفق من الفوهة؟",
        optionsAr: ["اللابة", "الصخور الرسوبية", "الوشاح الصلب", "اللب الداخلي"],
        correctIndex: 0,
      },
      {
        id: "volcano-q2",
        questionAr: "ما القناة التي تربط غرفة الصهارة بفوهة البركان؟",
        optionsAr: ["الصدع البحري", "المدخنة البركانية", "المخروط الرملي", "الطبقة السطحية"],
        correctIndex: 1,
      },
      {
        id: "volcano-q3",
        questionAr: "أي نوع من الصخور يتكون عند تبريد اللابة البركانية على سطح الأرض؟",
        optionsAr: ["صخور نارية سطحية", "صخور رسوبية كيميائية", "صخور طينية", "صخور جيرية عضوية"],
        correctIndex: 0,
      },
    ],
    suggestedStandards: [...SERS_3D_DEFAULT_STANDARDS],
    accentHex: "#EA580C",
  },
  {
    id: "geometric-solids",
    titleAr: "المجسمات الهندسية والفراغية",
    subtitleAr: "استكشاف الأوجه والأحرف والرؤوس وعلاقات الحجم والمساحة السطحية (منشور، هرم، أسطوانة، كرة)",
    subject: "geometry",
    subjectLabelAr: "الهندسة والرياضيات",
    gradeBandAr: "الخامس الابتدائي — الثاني المتوسط",
    curriculumUnitAr: "الهندسة الفراغية: المساحة السطحية والحجوم",
    learningObjectivesAr: [
      "تحديد عدد الأوجه والأحرف والرؤوس للمكعب والهرم الرباعي بدقة",
      "استنتاج علاقة الحجم بين الأسطوانة والمخروط متساويي القاعدة والارتفاع",
      "تطبيق قانون المساحة السطحية والحجم على مجسمات ثلاثية الأبعاد قابلة للتفكيك",
    ],
    estimatedTriangles: 9_600,
    compressedBudgetBytes: 520_000,
    maxTexturePx: 1024,
    explodedViewSupported: true,
    crossSectionSupported: true,
    turntableAngles: 12,
    hotspots: [
      {
        id: "geo-cube",
        labelAr: "المكعب (منشور رباعي منتظم)",
        descriptionAr: "يتكوّن من 6 أوجه مربعة متطابقة و12 حرفًا و8 رؤوس؛ حجمه يساوي طول الحرف تكعيب.",
        position: [-1.1, 0.25, 0.3],
        svgPos: { x: 26, y: 44 },
        colorHex: "#4F46E5",
      },
      {
        id: "geo-pyramid",
        labelAr: "الهرم الرباعي القائم",
        descriptionAr: "قاعدته مربعة وأوجهه الجانبية أربعة مثلثات تلتقي في قمة واحدة؛ حجمه ثلث مساحة القاعدة في الارتفاع.",
        position: [0, 0.55, -0.35],
        svgPos: { x: 50, y: 34 },
        colorHex: "#7C3AED",
      },
      {
        id: "geo-cylinder",
        labelAr: "الأسطوانة الدائرية القائمة",
        descriptionAr: "تضم قاعدتين دائريتين متوازيتين وسطحًا جانبيًا منحنيًا؛ حجمها يساوي π × نق² × ع.",
        position: [1.1, 0.15, 0.25],
        svgPos: { x: 75, y: 46 },
        colorHex: "#0891B2",
      },
      {
        id: "geo-sphere",
        labelAr: "الكرة والقطاع الدائري",
        descriptionAr: "مجسم متماثل تمامًا تبعد جميع نقاط سطحه بمسافة متساوية عن المركز (نصف القطر نق).",
        position: [0.1, -0.85, 0.7],
        svgPos: { x: 52, y: 74 },
        colorHex: "#EC4899",
      },
    ],
    exitTicketQuestions: [
      {
        id: "geo-q1",
        questionAr: "كم عدد الأحرف في المكعب؟",
        optionsAr: ["6 أحرف", "8 أحرف", "12 حرفًا", "16 حرفًا"],
        correctIndex: 2,
      },
      {
        id: "geo-q2",
        questionAr: "إذا تساوت مساحة قاعدة وارتفاع هرم مع منشور، فكم يبلغ حجم الهرم مقارنة بالمنشور؟",
        optionsAr: ["نصف حجم المنشور", "ثلث حجم المنشور", "مساوٍ لحجم المنشور", "ضعف حجم المنشور"],
        correctIndex: 1,
      },
      {
        id: "geo-q3",
        questionAr: "ما قانون حساب حجم الأسطوانة التي نصف قطر قاعدتها نق وارتفاعها ع؟",
        optionsAr: ["2 × π × نق × ع", "π × نق² × ع", "π × نق × ع", "4/3 × π × نق³"],
        correctIndex: 1,
      },
    ],
    suggestedStandards: [...SERS_3D_DEFAULT_STANDARDS],
    accentHex: "#4F46E5",
  },
  {
    id: "electromagnet-circuit",
    titleAr: "الدائرة الكهربائية والمجال المغناطيسي",
    subtitleAr: "مصدر الجهد والملف اللولبي وخطوط الفيض المغناطيسي وتأثير التيار الكهربائي",
    subject: "physics",
    subjectLabelAr: "الفيزياء",
    gradeBandAr: "الثالث المتوسط — الثالث الثانوي",
    curriculumUnitAr: "الكهرباء والمغناطيسية: الكهرومغناطيسية",
    learningObjectivesAr: [
      "وصف مكونات الدائرة الكهربائية المغلقة وعلاقة التيار بالمقاومة وفق قانون أوم",
      "تفسير نشوء المجال المغناطيسي حول ملف لولبي يمر فيه تيار كهربائي",
      "تحديد العوامل المؤثرة في شدة المغناطيس الكهربائي (عدد اللفات وشدة التيار والقلب الحديدي)",
    ],
    estimatedTriangles: 15_100,
    compressedBudgetBytes: 940_000,
    maxTexturePx: 1024,
    explodedViewSupported: true,
    crossSectionSupported: false,
    turntableAngles: 12,
    hotspots: [
      {
        id: "em-battery",
        labelAr: "مصدر فرق الجهد (البطارية)",
        descriptionAr: "يوفر القوة الدافعة الكهربائية التي تدفع الشحنات الكهربائية للحركة في الدائرة المغلقة.",
        position: [-1.2, -0.25, 0.2],
        svgPos: { x: 22, y: 58 },
        colorHex: "#EAB308",
      },
      {
        id: "em-solenoid",
        labelAr: "الملف اللولبي والقلب الحديدي",
        descriptionAr: "ملف نحاسي معزول ملفوف حول قلب من الحديد المطاوع يضاعف شدة المجال المغناطيسي.",
        position: [0.15, 0.25, 0],
        svgPos: { x: 54, y: 42 },
        colorHex: "#B45309",
      },
      {
        id: "em-field-lines",
        labelAr: "خطوط المجال المغناطيسي",
        descriptionAr: "حلقات مغلقة تخرج من القطب الشمالي وتدخل في القطب الجنوبي وتحدد اتجاهها قاعدة اليد اليمنى.",
        position: [0.25, 1.0, 0.4],
        svgPos: { x: 56, y: 20 },
        colorHex: "#06B6D4",
      },
      {
        id: "em-switch",
        labelAr: "المفتاح الكهربائي والمصباح",
        descriptionAr: "يتحكم المفتاح في فتح وإغلاق الدائرة بينما يدل توهج المصباح على سريان التيار الكهربائي.",
        position: [1.15, -0.45, 0.35],
        svgPos: { x: 80, y: 66 },
        colorHex: "#22C55E",
      },
    ],
    exitTicketQuestions: [
      {
        id: "em-q1",
        questionAr: "كيف يمكن زيادة شدة المجال المغناطيسي لمغناطيس كهربائي؟",
        optionsAr: [
          "تقليل عدد لفات الملف",
          "زيادة عدد لفات الملف وإدخال قلب حديدي",
          "فتح المفتاح الكهربائي",
          "استخدام سلك بلاستيكي عازل",
        ],
        correctIndex: 1,
      },
      {
        id: "em-q2",
        questionAr: "ما الذي يحدث للمجال المغناطيسي للملف اللولبي عند فتح المفتاح الكهربائي؟",
        optionsAr: [
          "يتضاعف فورًا",
          "يتلاشى تقريبًا بتوقف مرور التيار",
          "ينعكس قطباه إلى الأبد",
          "لا يتأثر أبدًا",
        ],
        correctIndex: 1,
      },
      {
        id: "em-q3",
        questionAr: "ما القاعدة المستخدمة لتحديد اتجاه القطب الشمالي في ملف لولبي يمر به تيار؟",
        optionsAr: ["قاعدة اليد اليمنى", "مبدأ باسكال", "قانون بويل", "قاعدة أرخميدس"],
        correctIndex: 0,
      },
    ],
    suggestedStandards: [...SERS_3D_DEFAULT_STANDARDS],
    accentHex: "#0891B2",
  },
  {
    id: "respiratory-lungs",
    titleAr: "الجهاز التنفسي وتبادل الغازات",
    subtitleAr: "القصبة الهوائية والشعب الهوائية والحويصلات الرئوية وحركة الحجاب الحاجز",
    subject: "biology",
    subjectLabelAr: "الأحياء والعلوم الحياتية",
    gradeBandAr: "الثاني المتوسط — الثاني الثانوي",
    curriculumUnitAr: "أجهزة جسم الإنسان: الجهاز التنفسي",
    learningObjectivesAr: [
      "تتبع مسار الهواء من القصبة الهوائية حتى الحويصلات الرئوية",
      "تفسير آلية تبادل الأكسجين وثاني أكسيد الكربون عبر جدران الحويصلات والشعيرات الدموية",
      "توضيح دور عضلة الحجاب الحاجز في عمليتي الشهيق والزفير",
    ],
    estimatedTriangles: 17_400,
    compressedBudgetBytes: 1_180_000,
    maxTexturePx: 1024,
    explodedViewSupported: true,
    crossSectionSupported: true,
    turntableAngles: 12,
    hotspots: [
      {
        id: "resp-trachea",
        labelAr: "القصبة الهوائية",
        descriptionAr: "أنبوب مدعّم بحلقات غضروفية غير مكتملة الاستدارة تبقيه مفتوحًا لمرور الهواء باستمرار.",
        position: [0, 1.1, 0.15],
        svgPos: { x: 50, y: 20 },
        colorHex: "#0EA5E9",
      },
      {
        id: "resp-bronchi",
        labelAr: "الشعب والشعيبات الهوائية",
        descriptionAr: "تفرعات شجرية توزع الهواء الداخل بالتساوي إلى الرئتين اليمنى واليسرى.",
        position: [-0.55, 0.35, 0.3],
        svgPos: { x: 38, y: 42 },
        colorHex: "#3B82F6",
      },
      {
        id: "resp-alveoli",
        labelAr: "الحويصلات الهوائية",
        descriptionAr: "أكياس هوائية دقيقة محاطة بشبكة كثيفة من الشعيرات الدموية يحدث فيها تبادل الغازات بالانتشار.",
        position: [0.85, -0.1, 0.4],
        svgPos: { x: 70, y: 54 },
        colorHex: "#EC4899",
      },
      {
        id: "resp-diaphragm",
        labelAr: "عضلة الحجاب الحاجز",
        descriptionAr: "تنقبض وتهبط للأسفل أثناء الشهيق لزيادة حجم التجويف الصدري وتنبسط للأعلى أثناء الزفير.",
        position: [0, -1.05, 0.25],
        svgPos: { x: 50, y: 82 },
        colorHex: "#8B5CF6",
      },
    ],
    exitTicketQuestions: [
      {
        id: "resp-q1",
        questionAr: "أين تحدث عملية تبادل غازي الأكسجين وثاني أكسيد الكربون مع الدم؟",
        optionsAr: ["الحنجرة", "الحويصلات الهوائية", "القصبة الهوائية", "البلعوم"],
        correctIndex: 1,
      },
      {
        id: "resp-q2",
        questionAr: "ما الذي يحدث لعضلة الحجاب الحاجز أثناء عملية الشهيق؟",
        optionsAr: [
          "تنقبض وتتحرك للأسفل فيتسع التجويف الصدري",
          "تنبسط وتتحرك للأعلى",
          "تتوقف عن الحركة تمامًا",
          "تغلق القصبة الهوائية",
        ],
        correctIndex: 0,
      },
      {
        id: "resp-q3",
        questionAr: "ما فائدة الحلقات الغضروفية في جدار القصبة الهوائية؟",
        optionsAr: [
          "إنتاج كريات الدم البيضاء",
          "إبقاء مجرى الهواء مفتوحًا ومنع انطباقه",
          "هضم المواد النشوية",
          "ضخ الدم نحو القلب",
        ],
        correctIndex: 1,
      },
    ],
    suggestedStandards: [...SERS_3D_DEFAULT_STANDARDS],
    accentHex: "#EC4899",
  },
] as const;

export function getSers3dCatalogModelById(id: string): Sers3dCatalogModel | undefined {
  return SERS_3D_MODELS_CATALOG.find((item) => item.id === id);
}

function sanitizeCliFileName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? "model.glb";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned.length > 0 ? cleaned : "model.glb";
}

/**
 * Validates a 3D asset (GLB / glTF) against strict SERS classroom network & GPU budgets.
 * - Extension must be `.glb` or `.gltf`
 * - Optional GLB magic header check (`676c5446` / `46546c67` / `"glTF"`)
 * - Strict byteSize <= 4,194,304 (4 MB)
 * - Strict triangleCount <= 50,000
 * - Strict maxTexturePx <= 1024
 */
export function validateGlbAssetBudget(
  input: Sers3dGlbAssetBudgetInput,
): Sers3dGlbAssetBudgetResult {
  const errorsAr: string[] = [];
  const warningsAr: string[] = [];

  const safeInput = sanitizeCliFileName(input.fileName);
  const stem = safeInput.replace(/\.(glb|gltf)$/i, "");
  const safeOutput = `${stem || "model"}.optimized.glb`;
  const optimizeCommand = `npx @gltf-transform/cli optimize ${safeInput} ${safeOutput} --compress meshopt --texture-compress webp --texture-size 1024`;

  const lowerName = input.fileName.trim().toLowerCase();
  const hasValidExt = lowerName.endsWith(".glb") || lowerName.endsWith(".gltf");
  if (!hasValidExt) {
    errorsAr.push(
      "صيغة الملف غير مدعومة؛ يجب أن يكون الملف بامتداد .glb أو .gltf فقط لضمان الأداء الصفي.",
    );
  }

  if (input.headerMagicHex !== undefined && input.headerMagicHex.trim().length > 0) {
    const rawMagic = input.headerMagicHex.trim();
    const normalizedHex = rawMagic.toLowerCase().replace(/^0x/, "").replace(/\s+/g, "");
    const validMagic =
      normalizedHex === "676c5446" ||
      normalizedHex === "46546c67" ||
      rawMagic === "glTF";
    if (!validMagic) {
      errorsAr.push(
        "ترويسة ملف GLB غير صالحة (المتوقع magic glTF: 676c5446 / 0x46546C67).",
      );
    }
  }

  if (!Number.isFinite(input.byteSize) || input.byteSize < 0) {
    errorsAr.push("حجم الملف غير صالح؛ يجب إدخال قيمة موجبة بالبايت.");
  } else if (input.byteSize > SERS_3D_MAX_ASSET_BYTES) {
    const mb = (input.byteSize / (1024 * 1024)).toFixed(2);
    errorsAr.push(
      `حجم الملف (${mb} ميجابايت) يتجاوز الحد الأقصى المسموح به للعرض الصفي (4 ميجابايت).`,
    );
  } else if (input.byteSize > SERS_3D_MAX_ASSET_BYTES * 0.85) {
    warningsAr.push(
      "حجم الملف قريب من الحد الأقصى (أكثر من 85% من 4 ميجابايت)؛ يُنصح بضغط النسيج بصيغة WebP.",
    );
  }

  if (!Number.isFinite(input.triangleCount) || input.triangleCount < 0) {
    errorsAr.push("عدد المثلثات غير صالح.");
  } else if (input.triangleCount > SERS_3D_MAX_TRIANGLES) {
    errorsAr.push(
      `عدد المثلثات (${input.triangleCount.toLocaleString("en-US")}) يتجاوز سقف الأداء المسموح به (${SERS_3D_MAX_TRIANGLES.toLocaleString("en-US")} مثلث).`,
    );
  } else if (input.triangleCount > 30_000) {
    warningsAr.push(
      "عدد المثلثات مرتفع نسبيًا لأجهزة العرض المدرسية؛ يُفضل تبسيط الشبكة لأقل من 30,000 مثلث.",
    );
  }

  if (!Number.isFinite(input.maxTexturePx) || input.maxTexturePx < 0) {
    errorsAr.push("دقة الإكساء (Texture) غير صالحة.");
  } else if (input.maxTexturePx > SERS_3D_MAX_TEXTURE_PX) {
    errorsAr.push(
      `دقة الإكساء (${input.maxTexturePx}px) تتجاوز الحد الأقصى المسموح (${SERS_3D_MAX_TEXTURE_PX}px).`,
    );
  }

  if (input.compressionCodec === "uncompressed") {
    warningsAr.push(
      "الملف غير مضغوط (uncompressed)؛ يُوصى بضغطه باستخدام meshopt لتقليل وقت التحميل على شبكات المدارس.",
    );
  }

  const safeBytes = Number.isFinite(input.byteSize) && input.byteSize >= 0 ? input.byteSize : 0;
  const rawRatioPct = Math.round((safeBytes / SERS_3D_MAX_ASSET_BYTES) * 1000) / 10;
  const budgetRatioPct =
    safeBytes > SERS_3D_MAX_ASSET_BYTES ? Math.max(100.1, rawRatioPct) : rawRatioPct;

  return {
    passed: errorsAr.length === 0,
    errorsAr,
    warningsAr,
    optimizeCommand,
    budgetRatioPct,
  };
}

/**
 * Resolves the optimal rendering quality tier across heterogeneous Saudi school hardware:
 * smartboards, low-RAM Chromebooks, classroom projectors, and print handouts.
 */
export function resolveAdaptive3dQualityTier(
  signals: Sers3dAdaptiveQualitySignals,
): Sers3dAdaptiveQualityResolution {
  const preference: Sers3dQualityPreference = signals.preference ?? "auto";
  const contextLossCount = signals.contextLossCount ?? 0;
  const hasAnyWebgl = signals.webgl2Supported || signals.webgl1Supported;

  if (preference === "tier0_static_print") {
    return {
      tier: "tier0_static_print",
      dpr: 1,
      frameloop: "none",
      shadowsEnabled: false,
      reasonAr: "تم اختيار وضع الطباعة الثابتة (Tier 0) لإعداد ورقة العمل أو دليل الحصة.",
    };
  }

  if (preference === "tier1_interactive_svg") {
    return {
      tier: "tier1_interactive_svg",
      dpr: 1,
      frameloop: "none",
      shadowsEnabled: false,
      reasonAr: "تم اختيار المخطط التفاعلي الثنائي الأبعاد (Tier 1 SVG) بناءً على تفضيل المعلم.",
    };
  }

  if (!hasAnyWebgl) {
    return {
      tier: "tier1_interactive_svg",
      dpr: 1,
      frameloop: "none",
      shadowsEnabled: false,
      reasonAr: "المتصفح لا يدعم WebGL؛ تم التحويل التلقائي الآمن إلى المخطط التفاعلي (SVG).",
    };
  }

  if (contextLossCount >= 2 || (preference === "auto" && contextLossCount >= 1)) {
    return {
      tier: "tier1_interactive_svg",
      dpr: 1,
      frameloop: "none",
      shadowsEnabled: false,
      reasonAr: "تم رصد فقدان سياق الرسوميات WebGL؛ تم تثبيت الوضع التفاعلي المستقر (SVG) لحماية الحصة.",
    };
  }

  if (preference === "tier2_lite_3d") {
    return {
      tier: "tier2_lite_3d",
      dpr: signals.projectorMode ? 1.25 : 1,
      frameloop: "demand",
      shadowsEnabled: false,
      reasonAr: "تم تفعيل وضع ثلاثي الأبعاد الخفيف (Lite 3D) مع رسم عند الطلب لتوفير طاقة الجهاز.",
    };
  }

  if (preference === "tier3_full_3d") {
    if (!signals.webgl2Supported) {
      return {
        tier: "tier2_lite_3d",
        dpr: 1,
        frameloop: "demand",
        shadowsEnabled: false,
        reasonAr: "الجهاز يدعم WebGL 1 فقط؛ تم ضبط الجودة تلقائيًا على ثلاثي الأبعاد الخفيف (Lite 3D).",
      };
    }
    return {
      tier: "tier3_full_3d",
      dpr: 1.5,
      frameloop: signals.prefersReducedMotion ? "demand" : "always",
      shadowsEnabled: !signals.projectorMode,
      reasonAr: "تم تفعيل العرض ثلاثي الأبعاد الكامل (Full 3D) بدعم WebGL 2.",
    };
  }

  // Auto adaptive negotiation
  if (signals.deviceMemoryGb !== undefined && signals.deviceMemoryGb <= 2) {
    return {
      tier: "tier1_interactive_svg",
      dpr: 1,
      frameloop: "none",
      shadowsEnabled: false,
      reasonAr: "ذاكرة الجهاز محدودة (≤ 2 جيجابايت)؛ تم اختيار المخطط التفاعلي (SVG) لضمان سلاسة الشرح.",
    };
  }

  if (!signals.webgl2Supported) {
    return {
      tier: "tier2_lite_3d",
      dpr: 1,
      frameloop: "demand",
      shadowsEnabled: false,
      reasonAr: "تم اكتشاف WebGL 1؛ تم اختيار وضع ثلاثي الأبعاد الخفيف (Lite 3D) بدون ظلال ثقيلة.",
    };
  }

  const isConstrainedOrProjector =
    (signals.deviceMemoryGb !== undefined && signals.deviceMemoryGb <= 4) ||
    (signals.hardwareConcurrency !== undefined && signals.hardwareConcurrency <= 4) ||
    Boolean(signals.batteryLow) ||
    Boolean(signals.prefersReducedMotion) ||
    Boolean(signals.projectorMode);

  if (isConstrainedOrProjector) {
    const reasonAr = signals.projectorMode
      ? "وضع السبورة التفاعلية والبروجكتر مفعل؛ تم اختيار Lite 3D بتباين عالٍ ورسم عند الطلب."
      : signals.prefersReducedMotion
        ? "تفضيل تقليل الحركة مفعل؛ تم اختيار Lite 3D مع رسم عند الطلب فقط."
        : signals.batteryLow
          ? "مستوى البطارية منخفض؛ تم خفض الرسوميات تلقائيًا إلى Lite 3D."
          : "تمت موازنة الأداء لموارد الجهاز المتوسطة عبر وضع ثلاثي الأبعاد الخفيف (Lite 3D).";
    return {
      tier: "tier2_lite_3d",
      dpr: signals.projectorMode ? 1.25 : 1,
      frameloop: "demand",
      shadowsEnabled: false,
      reasonAr,
    };
  }

  return {
    tier: "tier3_full_3d",
    dpr: 1.5,
    frameloop: "always",
    shadowsEnabled: true,
    reasonAr: "الجهاز يدعم WebGL 2 بقدرات عالية؛ تم تفعيل العرض ثلاثي الأبعاد الكامل (Full 3D).",
  };
}

/**
 * Computes the WebGL context-loss recovery plan under the strict <300ms classroom SLA.
 */
export function computeContextLossRecoveryPlan(
  elapsedMs: number,
  prevTier: Sers3dQualityTier,
): Sers3dContextRecoveryPlan {
  const normalizedMs =
    Number.isFinite(elapsedMs) && elapsedMs >= 0
      ? Math.round(elapsedMs)
      : SERS_3D_CONTEXT_RECOVERY_SLA_MS;
  const withinSla = normalizedMs < SERS_3D_CONTEXT_RECOVERY_SLA_MS;
  const prevLabel = SERS_3D_QUALITY_TIER_LABELS_AR[prevTier];

  const noticeAr = withinSla
    ? `تم التحويل الآمن تلقائيًا من «${prevLabel}» إلى المخطط التفاعلي ثنائي الأبعاد خلال ${normalizedMs} مللي ثانية (ضمن حد الاستجابة < 300ms) دون انقطاع الشرح.`
    : `تم التحويل الآمن من «${prevLabel}» إلى المخطط التفاعلي ثنائي الأبعاد خلال ${normalizedMs} مللي ثانية لاستعادة استقرار العرض الصفي.`;

  return {
    fallbackTier: "tier1_interactive_svg",
    withinSla,
    elapsedMs: normalizedMs,
    noticeAr,
  };
}

/**
 * Canonical Visual Identity Registry for SERS v8 (MoE Visual Identity v1.4 Compliant).
 *
 * Single source of truth for:
 * - 8 canonical print-safe Saudi MoE-compliant visual themes (`CANONICAL_VISUAL_THEMES_8`)
 * - 5 structural layout masters (`LAYOUT_MASTERS_5`: L1..L5)
 * - 6 genuinely distinct certificate structures (`CERTIFICATE_STRUCTURES_6`: S1..S6)
 * - WCAG AA contrast math helpers and CSS custom property generator
 */

export const VISUAL_THEME_IDS = [
  "diriyah-emerald",
  "moe-formal-teal",
  "royal-heritage-gold",
  "modern-academic-slate",
  "early-childhood-warmth",
  "stem-innovation-blue",
  "guidance-calm-sage",
  "sports-energy-emerald",
] as const;

export type VisualThemeId = (typeof VISUAL_THEME_IDS)[number];

export const DEFAULT_VISUAL_THEME_ID: VisualThemeId = "moe-formal-teal";

export interface VisualThemePalette {
  /** Primary brand hex (print-safe, WCAG AA >= 4.5:1 with `onPrimary`) */
  readonly primary: string;
  /** Deeper primary shade for headers/emphasis (WCAG AA >= 7:1 with `onPrimary`) */
  readonly primaryDark: string;
  /** Secondary accent hex (WCAG AA >= 4.5:1 with `onAccent`) */
  readonly accent: string;
  /** Foreground text color on `primary` / `primaryDark` */
  readonly onPrimary: string;
  /** Foreground text color on `accent` */
  readonly onAccent: string;
  /** Main printable page surface */
  readonly surface: string;
  /** Tinted card/band background */
  readonly surfaceMuted: string;
  /** Subtle hairline border */
  readonly border: string;
  /** Strong structural border */
  readonly borderStrong: string;
  /** Primary body ink on `surface` and `surfaceMuted` */
  readonly textPrimary: string;
  /** Secondary muted ink on `surface` and `surfaceMuted` */
  readonly textSecondary: string;
  /** Accent text safe on `surface` and `surfaceMuted` */
  readonly accentText: string;
  /** Header CSS gradient */
  readonly headerGradient: string;
  /** Single solid print-safe color for DOCX/XLSX/PPTX/B&W fallback */
  readonly printSafeHex: string;
}

export interface VisualThemeDefinition {
  readonly id: VisualThemeId;
  readonly order: number;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly descriptionAr: string;
  readonly palette: VisualThemePalette;
  readonly fontFamily: string;
  readonly borderRadiusPx: number;
  readonly motif: "ministerial-stripe" | "vision-gold-rule" | "najdi-sadu-frame" | "editorial-clean" | "soft-rounded" | "tech-grid" | "calm-botanical" | "dynamic-chevron";
  /** Official ministerial letters & administrative decisions prohibit ceremonial/playful themes */
  readonly allowedOnOfficialLetters: boolean;
  /** Optimized for school black-and-white laser printers */
  readonly lowInkFriendly: boolean;
  readonly recommendedDomains: readonly string[];
  readonly legacyAliases: readonly string[];
}

export const CANONICAL_VISUAL_THEMES_8: readonly VisualThemeDefinition[] = [
  {
    id: "diriyah-emerald",
    order: 1,
    nameEn: "Diriyah Emerald",
    nameAr: "زمرد الدرعية (رؤية 2030)",
    descriptionAr: "طابع قيادي زمردي داكن بلمسة ذهبية مستلهمة من رؤية 2030، مثالي للخطط الاستراتيجية وETEC وشهادات الأداء الوظيفي.",
    palette: {
      primary: "#0B4F4A",
      primaryDark: "#063330",
      accent: "#C8A951",
      onPrimary: "#FFFFFF",
      onAccent: "#1A1404",
      surface: "#FFFFFF",
      surfaceMuted: "#F6F9F4",
      border: "#B7CEB8",
      borderStrong: "#0B4F4A",
      textPrimary: "#0C1F1D",
      textSecondary: "#2D4541",
      accentText: "#735208",
      headerGradient: "linear-gradient(135deg, #063330 0%, #0B4F4A 100%)",
      printSafeHex: "#0B4F4A",
    },
    fontFamily: "'Cairo', 'Tajawal', sans-serif",
    borderRadiusPx: 8,
    motif: "vision-gold-rule",
    allowedOnOfficialLetters: true,
    lowInkFriendly: false,
    recommendedDomains: ["etec_quality", "admin_leadership", "certificates", "diagnostics_nafs"],
    legacyAliases: ["vision-2030-forest-gold", "vision-emerald", "diriyah"],
  },
  {
    id: "moe-formal-teal",
    order: 2,
    nameEn: "MoE Formal Teal",
    nameAr: "أخضر وزارة التعليم الرسمي",
    descriptionAr: "الهوية البصرية الرسمية المتزنة لوزارة التعليم؛ الافتراضي المعتمد للخطابات والخطط والسجلات والتقارير المدرسية.",
    palette: {
      primary: "#006D5E",
      primaryDark: "#004D42",
      accent: "#0E7490",
      onPrimary: "#FFFFFF",
      onAccent: "#FFFFFF",
      surface: "#FFFFFF",
      surfaceMuted: "#F0FAF8",
      border: "#99D5CB",
      borderStrong: "#006D5E",
      textPrimary: "#0F172A",
      textSecondary: "#334155",
      accentText: "#005A4D",
      headerGradient: "linear-gradient(135deg, #004D42 0%, #006D5E 100%)",
      printSafeHex: "#006D5E",
    },
    fontFamily: "'Cairo', 'Tajawal', sans-serif",
    borderRadiusPx: 6,
    motif: "ministerial-stripe",
    allowedOnOfficialLetters: true,
    lowInkFriendly: false,
    recommendedDomains: ["covers_letters", "admin_leadership", "teacher_classroom", "etec_quality", "certificates"],
    legacyAliases: ["moe-emerald-heritage", "moe-teal", "moe-primary", "moe-formal", "classic", "formal"],
  },
  {
    id: "royal-heritage-gold",
    order: 3,
    nameEn: "Royal Heritage Gold",
    nameAr: "الذهبي التراثي الملكي",
    descriptionAr: "إطار احتفالي نجدي ذهبي فاخر مخصص لشهادات التميز والتفوق وأسر نافس والأغلفة التقديرية (محظور على الخطابات الإدارية).",
    palette: {
      primary: "#7A5208",
      primaryDark: "#523504",
      accent: "#D4AF37",
      onPrimary: "#FFFFFF",
      onAccent: "#1F1603",
      surface: "#FFFFFF",
      surfaceMuted: "#FDF9EE",
      border: "#DFC88A",
      borderStrong: "#7A5208",
      textPrimary: "#1C1508",
      textSecondary: "#4A3A1B",
      accentText: "#6B4605",
      headerGradient: "linear-gradient(135deg, #523504 0%, #7A5208 100%)",
      printSafeHex: "#7A5208",
    },
    fontFamily: "'Cairo', 'Tajawal', sans-serif",
    borderRadiusPx: 8,
    motif: "najdi-sadu-frame",
    allowedOnOfficialLetters: false,
    lowInkFriendly: false,
    recommendedDomains: ["certificates", "covers_letters"],
    legacyAliases: ["ceremonial-najdi-gold", "national-gold", "royal-gold"],
  },
  {
    id: "modern-academic-slate",
    order: 4,
    nameEn: "Modern Academic Slate",
    nameAr: "الأردوازي الأكاديمي العصري",
    descriptionAr: "تصميم أكاديمي هادئ عالي الوضوح وموفّر لحبر الطابعات الليزرية في السجلات والجداول الرسمية والكنترول.",
    palette: {
      primary: "#1E293B",
      primaryDark: "#0F172A",
      accent: "#475569",
      onPrimary: "#FFFFFF",
      onAccent: "#FFFFFF",
      surface: "#FFFFFF",
      surfaceMuted: "#F8FAFC",
      border: "#CBD5E1",
      borderStrong: "#334155",
      textPrimary: "#0F172A",
      textSecondary: "#334155",
      accentText: "#1E293B",
      headerGradient: "linear-gradient(135deg, #0F172A 0%, #334155 100%)",
      printSafeHex: "#1E293B",
    },
    fontFamily: "'Cairo', 'Tajawal', sans-serif",
    borderRadiusPx: 4,
    motif: "editorial-clean",
    allowedOnOfficialLetters: true,
    lowInkFriendly: true,
    recommendedDomains: ["admin_leadership", "safety_emergency", "teacher_classroom", "covers_letters"],
    legacyAliases: ["low-ink-laser-official", "classic-charcoal", "minimal", "slate"],
  },
  {
    id: "early-childhood-warmth",
    order: 5,
    nameEn: "Early Childhood Warmth",
    nameAr: "دفء الطفولة المبكرة",
    descriptionAr: "لوحة دافئة لطيفة بزوايا ناعمة لرياض الأطفال وتقارير أسر البراعم وشهادات الصفوف الأولية (محظور على الخطابات الإدارية).",
    palette: {
      primary: "#9A4A06",
      primaryDark: "#6E3303",
      accent: "#236B5B",
      onPrimary: "#FFFFFF",
      onAccent: "#FFFFFF",
      surface: "#FFFFFF",
      surfaceMuted: "#FFFBF2",
      border: "#F1D09B",
      borderStrong: "#9A4A06",
      textPrimary: "#24170B",
      textSecondary: "#573D22",
      accentText: "#1E5C4E",
      headerGradient: "linear-gradient(135deg, #6E3303 0%, #9A4A06 100%)",
      printSafeHex: "#9A4A06",
    },
    fontFamily: "'Tajawal', 'Cairo', sans-serif",
    borderRadiusPx: 14,
    motif: "soft-rounded",
    allowedOnOfficialLetters: false,
    lowInkFriendly: false,
    recommendedDomains: ["teacher_classroom", "certificates"],
    legacyAliases: ["early-childhood-warm", "kindergarten-warm"],
  },
  {
    id: "stem-innovation-blue",
    order: 6,
    nameEn: "STEM Innovation Blue",
    nameAr: "أزرق الابتكار العلمي والرقمي",
    descriptionAr: "أزرق أكاديمي متزن للتشخيص ونافس وتحليل الدرجات والموهوبين والمختبرات والتحضير التفاعلي.",
    palette: {
      primary: "#1D4E89",
      primaryDark: "#12335C",
      accent: "#0369A1",
      onPrimary: "#FFFFFF",
      onAccent: "#FFFFFF",
      surface: "#FFFFFF",
      surfaceMuted: "#F3F8FE",
      border: "#B4D0F0",
      borderStrong: "#1D4E89",
      textPrimary: "#0E1D33",
      textSecondary: "#2D4563",
      accentText: "#154378",
      headerGradient: "linear-gradient(135deg, #12335C 0%, #1D4E89 100%)",
      printSafeHex: "#1D4E89",
    },
    fontFamily: "'Cairo', 'Tajawal', sans-serif",
    borderRadiusPx: 6,
    motif: "tech-grid",
    allowedOnOfficialLetters: true,
    lowInkFriendly: false,
    recommendedDomains: ["diagnostics_nafs", "teacher_classroom", "etec_quality", "certificates"],
    legacyAliases: ["royal-executive-navy", "royal-navy", "modern-violet", "stem-blue"],
  },
  {
    id: "guidance-calm-sage",
    order: 7,
    nameEn: "Guidance Calm Sage",
    nameAr: "الميرمية الهادئ للتوجيه والصحة",
    descriptionAr: "ألوان ميرمية وفيروزية مريحة للعين مخصصة لملفات التوجيه الطلابي والصحة المدرسية والتربية الخاصة وحقوق المتعلم.",
    palette: {
      primary: "#2F5D50",
      primaryDark: "#1F4037",
      accent: "#0E7490",
      onPrimary: "#FFFFFF",
      onAccent: "#FFFFFF",
      surface: "#FFFFFF",
      surfaceMuted: "#F4FAF7",
      border: "#B7D8CC",
      borderStrong: "#2F5D50",
      textPrimary: "#132620",
      textSecondary: "#334E45",
      accentText: "#244B40",
      headerGradient: "linear-gradient(135deg, #1F4037 0%, #2F5D50 100%)",
      printSafeHex: "#2F5D50",
    },
    fontFamily: "'Cairo', 'Tajawal', sans-serif",
    borderRadiusPx: 8,
    motif: "calm-botanical",
    allowedOnOfficialLetters: true,
    lowInkFriendly: false,
    recommendedDomains: ["counseling_guidance", "health_core", "etec_quality"],
    legacyAliases: ["modern-editorial-cards", "health-vitality-aqua", "calm-sage"],
  },
  {
    id: "sports-energy-emerald",
    order: 8,
    nameEn: "Sports Energy Emerald",
    nameAr: "زمرد النشاط والحيوية الرياضية",
    descriptionAr: "زمرد حيوي متزن للنشاط الطلابي والتربية البدنية والأندية وساعات التطوع وتغطية الفعاليات والمبادرات.",
    palette: {
      primary: "#046C4E",
      primaryDark: "#034C37",
      accent: "#0F766E",
      onPrimary: "#FFFFFF",
      onAccent: "#FFFFFF",
      surface: "#FFFFFF",
      surfaceMuted: "#F0FDF6",
      border: "#A7E3C6",
      borderStrong: "#046C4E",
      textPrimary: "#0B221B",
      textSecondary: "#2A4D41",
      accentText: "#045B42",
      headerGradient: "linear-gradient(135deg, #034C37 0%, #046C4E 100%)",
      printSafeHex: "#046C4E",
    },
    fontFamily: "'Cairo', 'Tajawal', sans-serif",
    borderRadiusPx: 8,
    motif: "dynamic-chevron",
    allowedOnOfficialLetters: true,
    lowInkFriendly: false,
    recommendedDomains: ["teacher_classroom", "admin_leadership", "certificates"],
    legacyAliases: ["pe-energy", "activity-emerald", "sports-emerald"],
  },
] as const;

export const VISUAL_THEMES_BY_ID: Readonly<Record<VisualThemeId, VisualThemeDefinition>> =
  Object.freeze(
    Object.fromEntries(
      CANONICAL_VISUAL_THEMES_8.map(theme => [theme.id, theme]),
    ) as Record<VisualThemeId, VisualThemeDefinition>,
  );

const VISUAL_THEME_ALIAS_MAP: Readonly<Record<string, VisualThemeId>> = Object.freeze(
  Object.fromEntries(
    CANONICAL_VISUAL_THEMES_8.flatMap(theme => [
      [theme.id, theme.id],
      ...theme.legacyAliases.map(alias => [alias.toLowerCase(), theme.id] as const),
    ]),
  ),
);

export function getVisualThemeById(
  themeId: string | null | undefined,
): VisualThemeDefinition {
  if (!themeId) return VISUAL_THEMES_BY_ID[DEFAULT_VISUAL_THEME_ID];
  const normalized = themeId.trim().toLowerCase();
  const resolvedId = VISUAL_THEME_ALIAS_MAP[normalized] ?? DEFAULT_VISUAL_THEME_ID;
  return VISUAL_THEMES_BY_ID[resolvedId];
}

export function isValidVisualThemeId(themeId: string | null | undefined): themeId is VisualThemeId {
  if (!themeId) return false;
  return Object.prototype.hasOwnProperty.call(VISUAL_THEMES_BY_ID, themeId);
}

/**
 * Generates CSS custom properties for print-accurate HTML/PDF/UI rendering.
 */
export function resolveVisualThemeCssVars(
  themeId?: string | null,
): Record<string, string> {
  const theme = getVisualThemeById(themeId);
  const { palette } = theme;
  return {
    "--sers-theme-id": theme.id,
    "--sers-primary": palette.primary,
    "--sers-primary-dark": palette.primaryDark,
    "--sers-accent": palette.accent,
    "--sers-on-primary": palette.onPrimary,
    "--sers-on-accent": palette.onAccent,
    "--sers-surface": palette.surface,
    "--sers-surface-muted": palette.surfaceMuted,
    "--sers-border": palette.border,
    "--sers-border-strong": palette.borderStrong,
    "--sers-text-primary": palette.textPrimary,
    "--sers-text-secondary": palette.textSecondary,
    "--sers-accent-text": palette.accentText,
    "--sers-header-gradient": palette.headerGradient,
    "--sers-print-safe": palette.printSafeHex,
    "--sers-font-family": theme.fontFamily,
    "--sers-radius": `${theme.borderRadiusPx}px`,
  };
}

export interface ThemeCompatibilityResult {
  readonly allowed: boolean;
  readonly resolvedThemeId: VisualThemeId;
  readonly reasonAr?: string;
}

/**
 * Enforces Saudi MoE Brand v1.4 guardrails: ceremonial / early-childhood themes
 * are blocked on formal ministerial letters and administrative decisions.
 */
export function evaluateThemeCompatibility(
  themeId: string | null | undefined,
  options: { readonly isOfficialLetterOrDecision?: boolean } = {},
): ThemeCompatibilityResult {
  const theme = getVisualThemeById(themeId);
  if (options.isOfficialLetterOrDecision && !theme.allowedOnOfficialLetters) {
    return {
      allowed: false,
      resolvedThemeId: DEFAULT_VISUAL_THEME_ID,
      reasonAr: `الثيم «${theme.nameAr}» مخصص للشهادات أو الطفولة المبكرة ولا يُستخدم في الخطابات والقرارات الإدارية الرسمية.`,
    };
  }
  return {
    allowed: true,
    resolvedThemeId: theme.id,
  };
}

// ─── WCAG 2.1 AA Contrast Math Helpers ────────────────────────────────────────

function hexToRgbChannels(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, "");
  const expanded =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map(ch => ch + ch)
          .join("")
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const r = parseInt(expanded.slice(0, 2), 16) / 255;
  const g = parseInt(expanded.slice(2, 4), 16) / 255;
  const b = parseInt(expanded.slice(4, 6), 16) / 255;
  return [r, g, b];
}

function linearizeChannel(channel: number): number {
  return channel <= 0.03928
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}

export function computeRelativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgbChannels(hex);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

export function computeContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = computeRelativeLuminance(foregroundHex);
  const l2 = computeRelativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function isWcagAaCompliant(
  foregroundHex: string,
  backgroundHex: string,
  largeText = false,
): boolean {
  return computeContrastRatio(foregroundHex, backgroundHex) >= (largeText ? 3.0 : 4.5);
}

// ─── 5 Structural Layout Masters (`L1..L5`) ───────────────────────────────────

export const LAYOUT_MASTER_IDS = [
  "L1_OFFICIAL_LETTERHEAD",
  "L2_EXECUTIVE_KPI_REPORT",
  "L3_EVIDENCE_GALLERY_GRID",
  "L4_STRUCTURED_REGISTER_TABLE",
  "L5_OPERATIONAL_PLAN_MATRIX",
] as const;

export type LayoutMasterId = (typeof LAYOUT_MASTER_IDS)[number];

export interface LayoutMasterDefinition {
  readonly id: LayoutMasterId;
  readonly code: "L1" | "L2" | "L3" | "L4" | "L5";
  readonly order: number;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly descriptionAr: string;
  readonly defaultOrientation: "portrait" | "landscape";
  readonly supportsBothOrientations: boolean;
  /** Safe printable height budget in mm for A4 single-page overflow prevention */
  readonly safePrintableHeightMm: number;
  readonly headerStructure: "triple-ministerial" | "sidebar-editorial" | "compact-ribbon" | "table-banner" | "matrix-strip";
  readonly repeatTableHeaders: boolean;
  readonly adaptivePhotoGrid: boolean;
  readonly kpiStripEnabled: boolean;
  readonly cssClass: string;
}

export const LAYOUT_MASTERS_5: readonly LayoutMasterDefinition[] = [
  {
    id: "L1_OFFICIAL_LETTERHEAD",
    code: "L1",
    order: 1,
    nameEn: "Official MoE Letterhead",
    nameAr: "الترويسة الوزارية الرسمية الموحّدة",
    descriptionAr: "ترويسة ثلاثية سعودية أصيلة مع جدول بيانات رباعي ومحتوى رسمي متدفق وشريط توقيعات وختم مدرسي وQR.",
    defaultOrientation: "portrait",
    supportsBothOrientations: false,
    safePrintableHeightMm: 275,
    headerStructure: "triple-ministerial",
    repeatTableHeaders: true,
    adaptivePhotoGrid: false,
    kpiStripEnabled: false,
    cssClass: "sers-layout-l1-letterhead",
  },
  {
    id: "L2_EXECUTIVE_KPI_REPORT",
    code: "L2",
    order: 2,
    nameEn: "Executive KPI Report",
    nameAr: "التقرير التنفيذي ومؤشرات الأداء",
    descriptionAr: "عمود هوية جانبي أنيق مع شريط بطاقات مؤشرات رقمية (KPI) وتوزيع تحريري واضح للتقارير الختامية وملفات الشواهد.",
    defaultOrientation: "portrait",
    supportsBothOrientations: true,
    safePrintableHeightMm: 275,
    headerStructure: "sidebar-editorial",
    repeatTableHeaders: true,
    adaptivePhotoGrid: false,
    kpiStripEnabled: true,
    cssClass: "sers-layout-l2-executive-kpi",
  },
  {
    id: "L3_EVIDENCE_GALLERY_GRID",
    code: "L3",
    order: 3,
    nameEn: "Evidence Gallery Grid",
    nameAr: "شبكة الشواهد المرئية التكيّفية",
    descriptionAr: "شبكة صور وشواهد تتكيّف تلقائياً لعدد الصور المرفقة (1/2/3/4/5/6) مع حماية الأبعاد دون قص وتعليقات توثيقية.",
    defaultOrientation: "portrait",
    supportsBothOrientations: true,
    safePrintableHeightMm: 275,
    headerStructure: "compact-ribbon",
    repeatTableHeaders: false,
    adaptivePhotoGrid: true,
    kpiStripEnabled: false,
    cssClass: "sers-layout-l3-evidence-grid",
  },
  {
    id: "L4_STRUCTURED_REGISTER_TABLE",
    code: "L4",
    order: 4,
    nameEn: "Structured Register Table",
    nameAr: "السجل الجدولي المهيكل",
    descriptionAr: "تخطيط جدولي عريض للسجلات والكشوف والمقصف والمناوبة مع تكرار تلقائي لصف العناوين وتظليل متناوب وصف إجماليات.",
    defaultOrientation: "landscape",
    supportsBothOrientations: true,
    safePrintableHeightMm: 190,
    headerStructure: "table-banner",
    repeatTableHeaders: true,
    adaptivePhotoGrid: false,
    kpiStripEnabled: false,
    cssClass: "sers-layout-l4-register-table",
  },
  {
    id: "L5_OPERATIONAL_PLAN_MATRIX",
    code: "L5",
    order: 5,
    nameEn: "Operational Plan Matrix",
    nameAr: "مصفوفة الخطط التشغيلية والمشاريع",
    descriptionAr: "مصفوفة تخطيط متقدمة للأهداف والمبادرات ومؤشرات القياس والزمن والمسؤول والخطة البديلة للبرامج غير المنفذة.",
    defaultOrientation: "landscape",
    supportsBothOrientations: true,
    safePrintableHeightMm: 190,
    headerStructure: "matrix-strip",
    repeatTableHeaders: true,
    adaptivePhotoGrid: false,
    kpiStripEnabled: true,
    cssClass: "sers-layout-l5-plan-matrix",
  },
] as const;

export const LAYOUT_MASTERS_BY_ID: Readonly<Record<LayoutMasterId, LayoutMasterDefinition>> =
  Object.freeze(
    Object.fromEntries(
      LAYOUT_MASTERS_5.map(master => [master.id, master]),
    ) as Record<LayoutMasterId, LayoutMasterDefinition>,
  );

const LAYOUT_MASTER_ALIAS_MAP: Readonly<Record<string, LayoutMasterId>> = Object.freeze({
  l1: "L1_OFFICIAL_LETTERHEAD",
  "l1_official_letterhead": "L1_OFFICIAL_LETTERHEAD",
  "formal-grid-a4": "L1_OFFICIAL_LETTERHEAD",
  l2: "L2_EXECUTIVE_KPI_REPORT",
  "l2_executive_kpi_report": "L2_EXECUTIVE_KPI_REPORT",
  "editorial-sidebar": "L2_EXECUTIVE_KPI_REPORT",
  l3: "L3_EVIDENCE_GALLERY_GRID",
  "l3_evidence_gallery_grid": "L3_EVIDENCE_GALLERY_GRID",
  "visual-evidence-cards": "L3_EVIDENCE_GALLERY_GRID",
  l4: "L4_STRUCTURED_REGISTER_TABLE",
  "l4_structured_register_table": "L4_STRUCTURED_REGISTER_TABLE",
  "ledger-table-landscape": "L4_STRUCTURED_REGISTER_TABLE",
  l5: "L5_OPERATIONAL_PLAN_MATRIX",
  "l5_operational_plan_matrix": "L5_OPERATIONAL_PLAN_MATRIX",
  "operational-matrix": "L5_OPERATIONAL_PLAN_MATRIX",
});

export function getLayoutMasterById(
  layoutId: string | null | undefined,
): LayoutMasterDefinition {
  if (!layoutId) return LAYOUT_MASTERS_BY_ID.L1_OFFICIAL_LETTERHEAD;
  const resolved = LAYOUT_MASTER_ALIAS_MAP[layoutId.trim().toLowerCase()];
  return LAYOUT_MASTERS_BY_ID[resolved ?? "L1_OFFICIAL_LETTERHEAD"];
}

// ─── 6 Distinct Certificate Structures (`S1..S6`) ─────────────────────────────

export const CERTIFICATE_STRUCTURE_IDS = [
  "S1_ROYAL_MINISTERIAL_BORDER",
  "S2_MODERN_GEOMETRIC_RIBBON",
  "S3_JOB_PERFORMANCE_OFFICIAL",
  "S4_NAFIS_EXCELLENCE_MEDALLION",
  "S5_TRAINING_HOURS_TRANSCRIPT",
  "S6_FAMILY_PARTNERSHIP_HONOR",
] as const;

export type CertificateStructureId = (typeof CERTIFICATE_STRUCTURE_IDS)[number];

export interface CertificateStructureDefinition {
  readonly id: CertificateStructureId;
  readonly code: "S1" | "S2" | "S3" | "S4" | "S5" | "S6";
  readonly order: number;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly descriptionAr: string;
  readonly orientation: "landscape" | "portrait";
  /** Distinct structural geometry identifier ensuring 6 genuinely different layouts */
  readonly geometry:
    | "symmetric-double-border"
    | "asymmetric-right-ribbon"
    | "official-performance-dossier"
    | "arched-medallion-crest"
    | "structured-hours-transcript"
    | "warm-sadu-partnership-frame";
  readonly frameStyle: "double-ornamental" | "sidebar-ribbon" | "ministerial-band" | "medallion-arch" | "transcript-grid" | "rounded-sadu";
  readonly headerAlignment: "center" | "right" | "split";
  readonly hasSidebarRibbon: boolean;
  readonly hasMedallionSeal: boolean;
  readonly hasMetricsStrip: boolean;
  readonly hasTranscriptTable: boolean;
  readonly defaultThemeId: VisualThemeId;
  readonly recommendedCertificateCodes: readonly string[];
  readonly cssClass: string;
}

export const CERTIFICATE_STRUCTURES_6: readonly CertificateStructureDefinition[] = [
  {
    id: "S1_ROYAL_MINISTERIAL_BORDER",
    code: "S1",
    order: 1,
    nameEn: "Royal Ministerial Border",
    nameAr: "الإطار الوزاري الملكي المزدوج",
    descriptionAr: "إطار مزدوج متناظر بزوايا هندسية كلاسيكية وترويسة مركزية بشعار وزارة التعليم وختم دائري متوازن للشكر والتقدير والانضباط.",
    orientation: "landscape",
    geometry: "symmetric-double-border",
    frameStyle: "double-ornamental",
    headerAlignment: "center",
    hasSidebarRibbon: false,
    hasMedallionSeal: false,
    hasMetricsStrip: false,
    hasTranscriptTable: false,
    defaultThemeId: "moe-formal-teal",
    recommendedCertificateCodes: ["SERS-CRT-02", "SERS-CRT-05"],
    cssClass: "sers-cert-s1-royal-border",
  },
  {
    id: "S2_MODERN_GEOMETRIC_RIBBON",
    code: "S2",
    order: 2,
    nameEn: "Modern Geometric Ribbon",
    nameAr: "الشريط الهندسي العصري الجانبي",
    descriptionAr: "شريط عمودي هندسي على الجهة اليمنى (22% من العرض) يحمل الشعار ورمز التحقق QR مع محاذاة تحريرية عصرية للتميز واللجان.",
    orientation: "landscape",
    geometry: "asymmetric-right-ribbon",
    frameStyle: "sidebar-ribbon",
    headerAlignment: "right",
    hasSidebarRibbon: true,
    hasMedallionSeal: false,
    hasMetricsStrip: false,
    hasTranscriptTable: false,
    defaultThemeId: "diriyah-emerald",
    recommendedCertificateCodes: ["SERS-CRT-03", "SERS-CRT-07"],
    cssClass: "sers-cert-s2-geometric-ribbon",
  },
  {
    id: "S3_JOB_PERFORMANCE_OFFICIAL",
    code: "S3",
    order: 3,
    nameEn: "Official Job Performance Dossier",
    nameAr: "هيكل شهادة الأداء الوظيفي الرسمية",
    descriptionAr: "تصميم توثيقي خاص بشهادة تميّز وإنجاز الأداء الوظيفي (SERS-CRT-01) يتضمن شريط بطاقات للدورة والنموذج وتغطية الشواهد وإفصاح الاستقلالية عن فارس.",
    orientation: "landscape",
    geometry: "official-performance-dossier",
    frameStyle: "ministerial-band",
    headerAlignment: "split",
    hasSidebarRibbon: false,
    hasMedallionSeal: false,
    hasMetricsStrip: true,
    hasTranscriptTable: false,
    defaultThemeId: "diriyah-emerald",
    recommendedCertificateCodes: ["SERS-CRT-01"],
    cssClass: "sers-cert-s3-job-performance",
  },
  {
    id: "S4_NAFIS_EXCELLENCE_MEDALLION",
    code: "S4",
    order: 4,
    nameEn: "Nafis Excellence Medallion",
    nameAr: "وسام التميز والتفوق الوطني",
    descriptionAr: "وسام شرفي دائري مركزي أعلى اسم المكرّم مع قوس علوي وشريط تكريمي سفلي للتفوق الطلابي ومسابقات الموهبة والبطولات.",
    orientation: "landscape",
    geometry: "arched-medallion-crest",
    frameStyle: "medallion-arch",
    headerAlignment: "center",
    hasSidebarRibbon: false,
    hasMedallionSeal: true,
    hasMetricsStrip: false,
    hasTranscriptTable: false,
    defaultThemeId: "royal-heritage-gold",
    recommendedCertificateCodes: ["SERS-CRT-04", "SERS-CRT-08"],
    cssClass: "sers-cert-s4-nafis-medallion",
  },
  {
    id: "S5_TRAINING_HOURS_TRANSCRIPT",
    code: "S5",
    order: 5,
    nameEn: "Training & Volunteering Hours Transcript",
    nameAr: "كشف وشهادة ساعات التطوير والتطوع",
    descriptionAr: "هيكل طولي رسمي يتضمن جدولاً تفصيلياً للمحاور وعدد الساعات التدريبية أو التطوعية (مسار 40 ساعة / PLC) وإخلاء الاعتماد الداخلي.",
    orientation: "portrait",
    geometry: "structured-hours-transcript",
    frameStyle: "transcript-grid",
    headerAlignment: "split",
    hasSidebarRibbon: false,
    hasMedallionSeal: false,
    hasMetricsStrip: true,
    hasTranscriptTable: true,
    defaultThemeId: "stem-innovation-blue",
    recommendedCertificateCodes: ["SERS-CRT-06", "SERS-CRT-09"],
    cssClass: "sers-cert-s5-hours-transcript",
  },
  {
    id: "S6_FAMILY_PARTNERSHIP_HONOR",
    code: "S6",
    order: 6,
    nameEn: "Family & Community Partnership Honor",
    nameAr: "وسام الشراكة الأسرية وأسر نافس",
    descriptionAr: "إطار دافئ بزخارف سدو ناعمة وزوايا مستديرة وشارة تقدير أسرية لشهادات أسر نافس والشراكة المجتمعية (ارتقاء) وتكريم الطفولة.",
    orientation: "landscape",
    geometry: "warm-sadu-partnership-frame",
    frameStyle: "rounded-sadu",
    headerAlignment: "center",
    hasSidebarRibbon: false,
    hasMedallionSeal: true,
    hasMetricsStrip: false,
    hasTranscriptTable: false,
    defaultThemeId: "royal-heritage-gold",
    recommendedCertificateCodes: ["SERS-CRT-10"],
    cssClass: "sers-cert-s6-family-partnership",
  },
] as const;

export const CERTIFICATE_STRUCTURES_BY_ID: Readonly<
  Record<CertificateStructureId, CertificateStructureDefinition>
> = Object.freeze(
  Object.fromEntries(
    CERTIFICATE_STRUCTURES_6.map(structure => [structure.id, structure]),
  ) as Record<CertificateStructureId, CertificateStructureDefinition>,
);

const CERTIFICATE_STRUCTURE_ALIAS_MAP: Readonly<Record<string, CertificateStructureId>> =
  Object.freeze({
    s1: "S1_ROYAL_MINISTERIAL_BORDER",
    "s1_royal_ministerial_border": "S1_ROYAL_MINISTERIAL_BORDER",
    "classic-moe-double": "S1_ROYAL_MINISTERIAL_BORDER",
    s2: "S2_MODERN_GEOMETRIC_RIBBON",
    "s2_modern_geometric_ribbon": "S2_MODERN_GEOMETRIC_RIBBON",
    "vision-sidebar-ribbon": "S2_MODERN_GEOMETRIC_RIBBON",
    s3: "S3_JOB_PERFORMANCE_OFFICIAL",
    "s3_job_performance_official": "S3_JOB_PERFORMANCE_OFFICIAL",
    "performance-dossier-badge": "S3_JOB_PERFORMANCE_OFFICIAL",
    s4: "S4_NAFIS_EXCELLENCE_MEDALLION",
    "s4_nafis_excellence_medallion": "S4_NAFIS_EXCELLENCE_MEDALLION",
    "crest-medallion-center": "S4_NAFIS_EXCELLENCE_MEDALLION",
    s5: "S5_TRAINING_HOURS_TRANSCRIPT",
    "s5_training_hours_transcript": "S5_TRAINING_HOURS_TRANSCRIPT",
    s6: "S6_FAMILY_PARTNERSHIP_HONOR",
    "s6_family_partnership_honor": "S6_FAMILY_PARTNERSHIP_HONOR",
    "early-childhood-stars": "S6_FAMILY_PARTNERSHIP_HONOR",
  });

export function getCertificateStructureById(
  structureId: string | null | undefined,
): CertificateStructureDefinition {
  if (!structureId) return CERTIFICATE_STRUCTURES_BY_ID.S1_ROYAL_MINISTERIAL_BORDER;
  const resolved = CERTIFICATE_STRUCTURE_ALIAS_MAP[structureId.trim().toLowerCase()];
  return CERTIFICATE_STRUCTURES_BY_ID[resolved ?? "S1_ROYAL_MINISTERIAL_BORDER"];
}

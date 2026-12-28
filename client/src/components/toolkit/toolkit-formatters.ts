/**
 * SERS v8.1-S8 (TOOLKIT-VIRAL-UI) — Saudi Arabic Formatters, Numeral Mode (`١٢٣ ⇄ 123`),
 * Pure Interactive Tool Calculators (Absence 10%, Weighted GPA, Hijri <-> Gregorian,
 * Bulk Name Formatter, Spoken Arabic Grade Parser, Brochure Printable HTML, SVG Card Builder,
 * WhatsApp & YouTube Helpers).
 *
 * Strictly zero raw browser storage, zero banned branding, zero deprecated titles.
 */
import {
  formatArabicCount,
  formatNumeralString,
  shortenSaudiName,
  toWesternDigits,
  type ArabicCountForms,
  type NumeralMode,
} from "@shared/arabic-plural";
import {
  addDaysToIsoDate,
  formatSaudiHijriDate,
  normalizeHijriDayOffset,
  RIYADH_TIMEZONE,
  RIYADH_UTC_OFFSET,
  toRiyadhIsoDate,
} from "@shared/saudi-calendar-2026";
import {
  containsDiagnosticTerm,
  type Brochure6ColDocument,
} from "@shared/teacher-toolkit-2026";

export const TOOLKIT_ARABIC_COUNT_FORMS = {
  day: {
    zero: "لا توجد أيام",
    one: "يوم واحد",
    singular: "يوم",
    dual: "يومان",
    plural: "أيام",
    accusativeSingular: "يومًا",
    genitiveSingular: "يوم",
  },
  hour: {
    zero: "٠ ساعات",
    one: "ساعة واحدة",
    singular: "ساعة",
    dual: "ساعتان",
    plural: "ساعات",
    accusativeSingular: "ساعةً",
    genitiveSingular: "ساعة",
  },
  student: {
    zero: "لا يوجد طلاب",
    one: "طالب واحد",
    singular: "طالب",
    dual: "طالبان",
    plural: "طلاب",
    accusativeSingular: "طالبًا",
    genitiveSingular: "طالب",
  },
  phrase: {
    zero: "لا توجد عبارات",
    one: "عبارة واحدة",
    singular: "عبارة",
    dual: "عبارتان",
    plural: "عبارات",
    accusativeSingular: "عبارةً",
    genitiveSingular: "عبارة",
  },
  scan: {
    zero: "٠ مسحات",
    one: "مسحة واحدة",
    singular: "مسحة",
    dual: "مسحتان",
    plural: "مسحات",
    accusativeSingular: "مسحةً",
    genitiveSingular: "مسحة",
  },
  standard: {
    zero: "لا توجد معايير",
    one: "معيار واحد",
    singular: "معيار",
    dual: "معياران",
    plural: "معايير",
    accusativeSingular: "معيارًا",
    genitiveSingular: "معيار",
  },
  evidence: {
    zero: "لا توجد شواهد",
    one: "شاهد واحد",
    singular: "شاهد",
    dual: "شاهدان",
    plural: "شواهد",
    accusativeSingular: "شاهدًا",
    genitiveSingular: "شاهد",
  },
  year: {
    zero: "٠ أعوام",
    one: "عام واحد",
    singular: "عام",
    dual: "عامان",
    plural: "أعوام",
    accusativeSingular: "عامًا",
    genitiveSingular: "عام",
  },
  lesson: {
    zero: "٠ حصص",
    one: "حصة واحدة",
    singular: "حصة",
    dual: "حصتان",
    plural: "حصص",
    accusativeSingular: "حصةً",
    genitiveSingular: "حصة",
  },
  name: {
    zero: "لا توجد أسماء",
    one: "اسم واحد",
    singular: "اسم",
    dual: "اسمان",
    plural: "أسماء",
    accusativeSingular: "اسمًا",
    genitiveSingular: "اسم",
  },
  tool: {
    zero: "٠ أدوات",
    one: "أداة واحدة",
    singular: "أداة",
    dual: "أداتان",
    plural: "أدوات",
    accusativeSingular: "أداةً",
    genitiveSingular: "أداة",
  },
  plan: {
    zero: "لا توجد خطط",
    one: "خطة واحدة",
    singular: "خطة",
    dual: "خطتان",
    plural: "خطط",
    accusativeSingular: "خطةً",
    genitiveSingular: "خطة",
  },
  sheet: {
    zero: "لا توجد كشوف",
    one: "كشف واحد",
    singular: "كشف",
    dual: "كشفان",
    plural: "كشوف",
    accusativeSingular: "كشفًا",
    genitiveSingular: "كشف",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type ToolkitCountKey = keyof typeof TOOLKIT_ARABIC_COUNT_FORMS;

export function formatToolkitCount(
  n: number,
  key: ToolkitCountKey,
  numeralMode: NumeralMode,
): string {
  return formatArabicCount(n, TOOLKIT_ARABIC_COUNT_FORMS[key], numeralMode);
}

export function formatToolkitNumber(
  value: number | string,
  numeralMode: NumeralMode,
): string {
  return formatNumeralString(String(value), numeralMode, { smartPreserve: false });
}

export function formatToolkitPercent(
  value: number,
  numeralMode: NumeralMode,
  decimals: number = 0,
): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = decimals > 0 ? safe.toFixed(decimals) : String(Math.round(safe));
  return `${formatToolkitNumber(rounded, numeralMode)}%`;
}

export function formatToolkitText(text: string, numeralMode: NumeralMode): string {
  return formatNumeralString(text, numeralMode, { smartPreserve: true });
}

export function normalizeArabicSearch(input: string): string {
  return toWesternDigits(String(input ?? ""))
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ");
}

// ============================================================================
// WhatsApp & YouTube Helpers
// ============================================================================

/**
 * Normalizes a Saudi mobile number (`05xxxxxxxx`, `5xxxxxxxx`, `+9665xxxxxxxx`, `009665xxxxxxxx`)
 * into international E.164 digits (`9665xxxxxxxx`) suitable for `https://wa.me/`.
 */
export function normalizeSaudiWhatsAppPhone(rawPhone: string): string {
  const digits = toWesternDigits(String(rawPhone ?? "")).replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00966") && digits.length >= 14) {
    return digits.slice(2);
  }
  if (digits.startsWith("966") && digits.length >= 12) {
    return digits;
  }
  if (digits.startsWith("05") && digits.length === 10) {
    return `966${digits.slice(1)}`;
  }
  if (digits.startsWith("5") && digits.length === 9) {
    return `966${digits}`;
  }
  return digits;
}

export function buildWhatsAppShareUrl(message: string, rawPhone?: string): string {
  const phone = rawPhone ? normalizeSaudiWhatsAppPhone(rawPhone) : "";
  const encoded = encodeURIComponent(message.trim());
  if (phone) {
    return `https://wa.me/${phone}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export function parseYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "youtu.be") {
      const id = url.pathname.replace(/^\//, "").split("/")[0] ?? "";
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      const v = url.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      const markerIdx = parts.findIndex((p) => p === "embed" || p === "shorts" || p === "live");
      if (markerIdx !== -1 && parts[markerIdx + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[markerIdx + 1])) {
        return parts[markerIdx + 1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function buildYouTubeCanonicalUrl(rawUrl: string): string | null {
  const id = parseYouTubeVideoId(rawUrl);
  if (!id) return null;
  return `https://youtu.be/${id}`;
}

export function buildPublicPortfolioUrl(token: string, origin?: string): string {
  const safeToken = encodeURIComponent(String(token ?? "").trim());
  const base =
    origin?.replace(/\/+$/, "") ||
    (typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://sers.edu.sa");
  return `${base}/p/portfolio/${safeToken}`;
}

// ============================================================================
// Tool 1 (KS-11): Saudi MoE 10% Absence Regulation Calculator
// ============================================================================

export type AbsenceRiskLevel = "safe" | "notice" | "warning_1" | "warning_2" | "exceeded_10pct";

export interface Absence10Result {
  totalStudyDays: number;
  unexcusedDays: number;
  excusedDays: number;
  totalAbsenceDays: number;
  unexcusedPercent: number;
  totalAbsencePercent: number;
  maxAllowedDays10Pct: number;
  remainingBefore10Pct: number;
  remainingBefore5Pct: number;
  riskLevel: AbsenceRiskLevel;
  headlineAr: string;
  actionRequiredAr: string;
  regulationRefAr: string;
}

export function calculateSaudiAbsence10(input: {
  totalStudyDays: number;
  unexcusedDays: number;
  excusedDays?: number;
}): Absence10Result {
  const totalStudyDays = Math.max(1, Math.min(365, Math.round(input.totalStudyDays || 180)));
  const unexcusedDays = Math.max(0, Math.min(totalStudyDays, Math.round(input.unexcusedDays || 0)));
  const excusedDays = Math.max(
    0,
    Math.min(totalStudyDays - unexcusedDays, Math.round(input.excusedDays || 0)),
  );
  const totalAbsenceDays = unexcusedDays + excusedDays;
  const unexcusedPercent = Number(((unexcusedDays / totalStudyDays) * 100).toFixed(2));
  const totalAbsencePercent = Number(((totalAbsenceDays / totalStudyDays) * 100).toFixed(2));
  const maxAllowedDays10Pct = Math.floor(totalStudyDays * 0.1);
  const threshold5PctDays = Math.max(5, Math.floor(totalStudyDays * 0.05));
  const remainingBefore10Pct = Math.max(0, maxAllowedDays10Pct - unexcusedDays);
  const remainingBefore5Pct = Math.max(0, threshold5PctDays - unexcusedDays);

  let riskLevel: AbsenceRiskLevel = "safe";
  let headlineAr = "انتظام آمن ضمن الحد النظامي";
  let actionRequiredAr =
    "حالة المواظبة منتظمة ولا توجد مؤشرات خطر؛ يُوصى بتعزيز الانضباط الإيجابي ببطاقة شكر لولي الأمر.";

  if (unexcusedPercent >= 10 || unexcusedDays >= Math.max(1, maxAllowedDays10Pct)) {
    riskLevel = "exceeded_10pct";
    headlineAr = "تجاوز الحد النظامي للغياب بدون عذر (10% فأكثر)";
    actionRequiredAr =
      "تصعيد فوري للجنة التوجيه والانضباط، رفع تقرير لإدارة التعليم/حماية الطفل، واستكمال إجراءات الإنذار النهائي واحتمال الحرمان وفق لائحة المواظبة.";
  } else if (unexcusedDays >= 10 || unexcusedPercent >= 5) {
    riskLevel = "warning_2";
    headlineAr = "إنذار ثانٍ — اقتراب حرج من حد 10%";
    actionRequiredAr =
      "استدعاء رسمي لولي الأمر وتوقيع تعهد خطي، إحالة فورية للموجه الطلابي لوضع خطة علاجية للغياب، وتوثيق الإجراء في نظام نور.";
  } else if (unexcusedDays >= 5) {
    riskLevel = "warning_1";
    headlineAr = "إنذار أول (5 أيام غياب بدون عذر)";
    actionRequiredAr =
      "إصدار إنذار أول مكتوب لولي الأمر، دراسة أسباب الغياب مع الموجه الطلابي، وتفعيل المتابعة اليومية للحضور.";
  } else if (unexcusedDays >= 3) {
    riskLevel = "notice";
    headlineAr = "تنبيه أولي مبكر (3 أيام بدون عذر)";
    actionRequiredAr =
      "التواصل الهاتفي أو عبر بطاقة واتساب المدرسية مع ولي الأمر للاستفسار عن أسباب الغياب والتنبيه بلوائح المواظبة.";
  }

  return {
    totalStudyDays,
    unexcusedDays,
    excusedDays,
    totalAbsenceDays,
    unexcusedPercent,
    totalAbsencePercent,
    maxAllowedDays10Pct,
    remainingBefore10Pct,
    remainingBefore5Pct,
    riskLevel,
    headlineAr,
    actionRequiredAr,
    regulationRefAr: "لائحة تقويم الطالب وقواعد السلوك والمواظبة — وزارة التعليم السعودية",
  };
}

// ============================================================================
// Tool 2 (KS-11): 6-Column Double-Sided Tri-Fold Brochure HTML Generator
// ============================================================================

export interface Brochure6PanelData {
  titleAr: string;
  subtitleAr: string;
  schoolNameAr: string;
  authorNameAr: string;
  themeColor: string;
  accentColor: string;
  panels: {
    frontCoverBody: string;
    backCoverContact: string;
    innerFlapSummary: string;
    insideCol1Title: string;
    insideCol1Body: string;
    insideCol2Title: string;
    insideCol2Body: string;
    insideCol3Title: string;
    insideCol3Body: string;
  };
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function hasBrochureDiagnosticTerm(doc: Brochure6ColDocument): boolean {
  const combined = [
    doc.titleAr,
    doc.subtitleAr ?? "",
    doc.schoolName,
    doc.educationDepartment ?? "",
    doc.authorName ?? "",
    doc.qrCaptionAr ?? "",
    ...doc.panels.flatMap((p) => [
      p.headingAr,
      p.bodyAr,
      p.highlightBadgeAr ?? "",
      ...(p.bullets ?? []),
    ]),
  ].join(" ");
  return containsDiagnosticTerm(combined);
}

const NON_FALLBACK_TRPC_CODES = new Set([
  "BAD_REQUEST",
  "TOO_MANY_REQUESTS",
  "FORBIDDEN",
  "UNAUTHORIZED",
  "UNPROCESSABLE_CONTENT",
  "CONFLICT",
]);

/**
 * Determines whether a failed `viralTools.exportBrochure6ColPdf` mutation may safely
 * fall back to client-side A4 print preview.
 * NEVER falls back on PDPL blocks (`NON_DIAGNOSTIC_CARD_BLOCKED`), validation (`BAD_REQUEST`),
 * rate limiting (`TOO_MANY_REQUESTS`), or when brochure text contains a clinical diagnosis term.
 */
export function shouldFallbackToClientBrochurePrint(
  err: unknown,
  doc: Brochure6ColDocument,
): boolean {
  if (hasBrochureDiagnosticTerm(doc)) {
    return false;
  }
  const errObj = err as
    | {
        message?: string;
        data?: { code?: string; httpStatus?: number };
        shape?: { data?: { code?: string; httpStatus?: number } };
      }
    | null
    | undefined;

  const code = String(errObj?.data?.code ?? errObj?.shape?.data?.code ?? "").toUpperCase();
  if (code && NON_FALLBACK_TRPC_CODES.has(code)) {
    return false;
  }
  const httpStatus = errObj?.data?.httpStatus ?? errObj?.shape?.data?.httpStatus;
  if (typeof httpStatus === "number" && httpStatus >= 400 && httpStatus < 500) {
    return false;
  }
  const msg = String(errObj?.message ?? "");
  if (
    /NON_DIAGNOSTIC_CARD_BLOCKED|TOO_MANY_REQUESTS|BAD_REQUEST|تم تجاوز الحد|تشخيص طبي/i.test(msg)
  ) {
    return false;
  }
  return true;
}

export function buildBrochure6PrintableHtml(data: Brochure6PanelData): string {
  const safePrimary = /^#[0-9A-Fa-f]{6}$/.test(data.themeColor) ? data.themeColor : "#0D5C46";
  const safeAccent = /^#[0-9A-Fa-f]{6}$/.test(data.accentColor) ? data.accentColor : "#C8A24B";
  const schoolBadge = data.schoolNameAr.trim() || "المدرسة — منصة سيرس SERS المستقلة";
  const schoolFooter = data.schoolNameAr.trim() || "منصة سيرس SERS المستقلة";
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(data.titleAr)} — مطوية 6 أعمدة</title>
<style>
  @page { size: A4 landscape; margin: 8mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Tajawal', 'Cairo', system-ui, sans-serif; margin: 0; color: #0f172a; background: #fff; }
  .sheet { width: 100%; min-height: 185mm; display: grid; grid-template-columns: repeat(3, 1fr); gap: 6mm; page-break-after: always; }
  .sheet:last-child { page-break-after: auto; }
  .panel { border: 1.5px solid ${safeAccent}; border-radius: 14px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; background: #fcfdfc; }
  .cover { background: linear-gradient(160deg, ${safePrimary}, #093d2f); color: #fff; border-color: ${safeAccent}; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; background: ${safeAccent}; color: #1a1404; }
  h1 { font-size: 22px; margin: 12px 0 8px; line-height: 1.4; }
  h2 { font-size: 16px; margin: 0 0 8px; color: ${safePrimary}; border-bottom: 2px solid ${safeAccent}; padding-bottom: 6px; }
  p { font-size: 13px; line-height: 1.85; white-space: pre-line; margin: 0; }
  .footer { margin-top: 12px; padding-top: 8px; border-top: 1px dashed #cbd5e1; font-size: 11px; color: #475569; }
  .cover .footer { border-color: rgba(255,255,255,0.25); color: #f3dfa2; }
</style>
</head>
<body>
  <!-- الوجه الأول (الخارجي): الغلاف الأمامي | اللسان الداخلي | الغلاف الخلفي -->
  <section class="sheet" aria-label="الوجه الخارجي للمطوية">
    <article class="panel cover">
      <div>
        <span class="badge">${escapeHtml(schoolBadge)}</span>
        <h1>${escapeHtml(data.titleAr)}</h1>
        <p style="color:#e2f5ee;font-weight:700;">${escapeHtml(data.subtitleAr)}</p>
        <p style="margin-top:12px;color:#f8faf9;">${escapeHtml(data.panels.frontCoverBody)}</p>
      </div>
      <div class="footer">إعداد: ${escapeHtml(data.authorNameAr || "منصة سيرس SERS المستقلة")}</div>
    </article>
    <article class="panel">
      <div>
        <h2>نبذة سريعة وأهداف المطوية</h2>
        <p>${escapeHtml(data.panels.innerFlapSummary)}</p>
      </div>
      <div class="footer">اللسان الداخلي — الوجه الخارجي</div>
    </article>
    <article class="panel">
      <div>
        <h2>التواصل والاعتماد المدرسي</h2>
        <p>${escapeHtml(data.panels.backCoverContact)}</p>
      </div>
      <div class="footer">${escapeHtml(schoolFooter)} — SERS</div>
    </article>
  </section>
  <!-- الوجه الثاني (الداخلي): الأعمدة الثلاثة -->
  <section class="sheet" aria-label="الوجه الداخلي للمطوية">
    <article class="panel">
      <div>
        <h2>${escapeHtml(data.panels.insideCol1Title)}</h2>
        <p>${escapeHtml(data.panels.insideCol1Body)}</p>
      </div>
      <div class="footer">العمود الداخلي ١</div>
    </article>
    <article class="panel">
      <div>
        <h2>${escapeHtml(data.panels.insideCol2Title)}</h2>
        <p>${escapeHtml(data.panels.insideCol2Body)}</p>
      </div>
      <div class="footer">العمود الداخلي ٢</div>
    </article>
    <article class="panel">
      <div>
        <h2>${escapeHtml(data.panels.insideCol3Title)}</h2>
        <p>${escapeHtml(data.panels.insideCol3Body)}</p>
      </div>
      <div class="footer">العمود الداخلي ٣</div>
    </article>
  </section>
</body>
</html>`;
}

// ============================================================================
// Tool 3 & Tab 3 (M-05 + C-03): Luxury Diriyah Emerald/Gold SVG Card Generator
// ============================================================================

export type LuxuryCardThemeId = "diriyah_emerald" | "royal_gold" | "moe_teal" | "heritage_burgundy";

export interface LuxuryCardTheme {
  id: LuxuryCardThemeId;
  labelAr: string;
  bgStart: string;
  bgEnd: string;
  border: string;
  accent: string;
  textPrimary: string;
  textSecondary: string;
}

export const LUXURY_CARD_THEMES: readonly LuxuryCardTheme[] = [
  {
    id: "diriyah_emerald",
    labelAr: "زمرد الدرعية والذهب",
    bgStart: "#0D5C46",
    bgEnd: "#07382B",
    border: "#C8A24B",
    accent: "#F3DFA2",
    textPrimary: "#FFFFFF",
    textSecondary: "#D1FAE5",
  },
  {
    id: "royal_gold",
    labelAr: "لؤلؤي وذهبي ملكي",
    bgStart: "#FFFDF7",
    bgEnd: "#F7F1DF",
    border: "#B88A2E",
    accent: "#0D5C46",
    textPrimary: "#132A23",
    textSecondary: "#475569",
  },
  {
    id: "moe_teal",
    labelAr: "أخضر الهوية التعليمية",
    bgStart: "#006D5E",
    bgEnd: "#004D43",
    border: "#5EEAD4",
    accent: "#CCFBF1",
    textPrimary: "#FFFFFF",
    textSecondary: "#E0F2FE",
  },
  {
    id: "heritage_burgundy",
    labelAr: "عنابي تراثي فاخر",
    bgStart: "#5B1A2A",
    bgEnd: "#380D18",
    border: "#D4AF37",
    accent: "#FDE68A",
    textPrimary: "#FFFFFF",
    textSecondary: "#FCE7F3",
  },
] as const;

export interface WhatsAppCardSvgInput {
  badgeAr: string;
  headlineAr: string;
  bodyAr: string;
  senderAr: string;
  schoolNameAr: string;
  dateLabelAr: string;
  themeId: LuxuryCardThemeId;
}

function wrapArabicSvgLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = String(text ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

export function buildLuxuryCardSvgMarkup(input: WhatsAppCardSvgInput): string {
  const theme =
    LUXURY_CARD_THEMES.find((t) => t.id === input.themeId) ?? LUXURY_CARD_THEMES[0];
  const bodyLines = wrapArabicSvgLines(input.bodyAr, 42, 4);
  const bodyMarkup = bodyLines
    .map(
      (line, idx) =>
        `<text x="400" y="${250 + idx * 38}" text-anchor="middle" fill="${theme.textPrimary}" font-size="24" font-weight="600" font-family="Tajawal, Cairo, sans-serif">${escapeHtml(line)}</text>`,
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500" direction="rtl" lang="ar">
  <defs>
    <linearGradient id="cardBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${theme.bgStart}" />
      <stop offset="100%" stop-color="${theme.bgEnd}" />
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="800" height="500" rx="28" fill="url(#cardBg)" />
  <rect x="18" y="18" width="764" height="464" rx="20" fill="none" stroke="${theme.border}" stroke-width="3" opacity="0.85" />
  <rect x="30" y="30" width="740" height="440" rx="14" fill="none" stroke="${theme.border}" stroke-width="1" stroke-dasharray="6 6" opacity="0.45" />
  <rect x="260" y="54" width="280" height="40" rx="20" fill="${theme.border}" fill-opacity="0.22" stroke="${theme.border}" stroke-width="1.2" />
  <text x="400" y="80" text-anchor="middle" fill="${theme.accent}" font-size="18" font-weight="800" font-family="Tajawal, Cairo, sans-serif">${escapeHtml(input.badgeAr || "بطاقة مدرسية")}</text>
  <text x="400" y="156" text-anchor="middle" fill="${theme.textPrimary}" font-size="38" font-weight="900" font-family="Tajawal, Cairo, sans-serif">${escapeHtml(input.headlineAr)}</text>
  <line x1="250" y1="184" x2="550" y2="184" stroke="${theme.border}" stroke-width="2" opacity="0.7" />
  ${bodyMarkup}
  <line x1="80" y1="408" x2="720" y2="408" stroke="${theme.border}" stroke-width="1" opacity="0.4" />
  <text x="700" y="446" text-anchor="start" fill="${theme.accent}" font-size="17" font-weight="700" font-family="Tajawal, Cairo, sans-serif">${escapeHtml(input.schoolNameAr)}</text>
  <text x="100" y="446" text-anchor="end" fill="${theme.textSecondary}" font-size="16" font-weight="600" font-family="Tajawal, Cairo, sans-serif">${escapeHtml(input.senderAr)} • ${escapeHtml(input.dateLabelAr)}</text>
</svg>`;
}

// ============================================================================
// Tool 5 (KS-11): Hijri <-> Gregorian Umm al-Qura Converter
// ============================================================================

export const HIJRI_MONTHS_AR = [
  "محرم",
  "صفر",
  "ربيع الأول",
  "ربيع الآخر",
  "جمادى الأولى",
  "جمادى الآخرة",
  "رجب",
  "شعبان",
  "رمضان",
  "شوال",
  "ذو القعدة",
  "ذو الحجة",
] as const;

export interface HijriParts {
  year: number;
  month: number;
  day: number;
  monthNameAr: string;
  formattedAr: string;
}

export function extractUmmAlQuraParts(isoDate: string, hijriDayOffset: number = 0): HijriParts {
  const offset = normalizeHijriDayOffset(hijriDayOffset);
  const adjustedIso = offset === 0 ? isoDate : addDaysToIsoDate(isoDate, offset);
  const noon = new Date(`${adjustedIso}T12:00:00${RIYADH_UTC_OFFSET}`);
  const fmt = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", {
    timeZone: RIYADH_TIMEZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });
  const parts = fmt.formatToParts(noon);
  const year = Number(parts.find((p) => p.type === "year")?.value ?? 1448);
  const month = Number(parts.find((p) => p.type === "month")?.value ?? 1);
  const day = Number(parts.find((p) => p.type === "day")?.value ?? 1);
  const monthNameAr = HIJRI_MONTHS_AR[Math.max(0, Math.min(11, month - 1))] ?? "محرم";
  const formattedAr = formatSaudiHijriDate(isoDate, offset);
  return { year, month, day, monthNameAr, formattedAr };
}

export function convertGregorianToHijri(isoDate: string, hijriDayOffset: number = 0): {
  gregorianIso: string;
  gregorianFormattedAr: string;
  hijri: HijriParts;
} {
  const safeIso = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : toRiyadhIsoDate(new Date());
  const noon = new Date(`${safeIso}T12:00:00${RIYADH_UTC_OFFSET}`);
  const gregorianFormattedAr = new Intl.DateTimeFormat("ar-SA", {
    timeZone: RIYADH_TIMEZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(noon);
  return {
    gregorianIso: safeIso,
    gregorianFormattedAr,
    hijri: extractUmmAlQuraParts(safeIso, hijriDayOffset),
  };
}

function compareHijriTuple(
  a: { year: number; month: number; day: number },
  b: { year: number; month: number; day: number },
): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

/**
 * Exact Umm al-Qura Hijri -> Gregorian conversion by monotonic binary search over Gregorian days.
 * Guarantees 100% agreement with `Intl.DateTimeFormat('en-u-ca-islamic-umalqura')`.
 */
export function convertHijriToGregorian(input: {
  year: number;
  month: number;
  day: number;
  hijriDayOffset?: number;
}): {
  gregorianIso: string;
  gregorianFormattedAr: string;
  hijri: HijriParts;
} {
  const targetYear = Math.max(1356, Math.min(1500, Math.trunc(input.year || 1448)));
  const targetMonth = Math.max(1, Math.min(12, Math.trunc(input.month || 1)));
  const targetDay = Math.max(1, Math.min(30, Math.trunc(input.day || 1)));
  const offset = normalizeHijriDayOffset(input.hijriDayOffset ?? 0);

  // Approximate Gregorian year: H * 0.970224 + 621.57
  const approxGregYear = Math.round(targetYear * 0.970224 + 621.57);
  let lowMs = Date.UTC(approxGregYear - 2, 0, 1);
  let highMs = Date.UTC(approxGregYear + 2, 11, 31);
  const target = { year: targetYear, month: targetMonth, day: targetDay };
  let bestIso = `${approxGregYear}-01-01`;

  for (let i = 0; i < 20 && lowMs <= highMs; i++) {
    const midMs = Math.floor((lowMs + highMs) / 2 / 86_400_000) * 86_400_000;
    const midIso = new Date(midMs).toISOString().slice(0, 10);
    const midHijri = extractUmmAlQuraParts(midIso, offset);
    const cmp = compareHijriTuple(midHijri, target);
    bestIso = midIso;
    if (cmp === 0) break;
    if (cmp < 0) {
      lowMs = midMs + 86_400_000;
    } else {
      highMs = midMs - 86_400_000;
    }
  }

  return convertGregorianToHijri(bestIso, offset);
}

// ============================================================================
// Tool 6 (KS-11): Saudi Weighted Ratio Calculator (الثانوية + القدرات + التحصيلي)
// ============================================================================

export interface WeightedRatioInput {
  highSchoolPercent: number;
  qudratScore: number;
  tahsiliScore: number;
  weightHighSchool: number;
  weightQudrat: number;
  weightTahsili: number;
}

export interface WeightedRatioResult {
  weightedPercent: number;
  weightsTotal: number;
  isValidWeights: boolean;
  highSchoolContribution: number;
  qudratContribution: number;
  tahsiliContribution: number;
  bandLabelAr: string;
}

export function calculateSaudiWeightedRatio(input: WeightedRatioInput): WeightedRatioResult {
  const clamp100 = (n: number) => Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0));
  const hs = clamp100(input.highSchoolPercent);
  const q = clamp100(input.qudratScore);
  const t = clamp100(input.tahsiliScore);
  const wHs = clamp100(input.weightHighSchool);
  const wQ = clamp100(input.weightQudrat);
  const wT = clamp100(input.weightTahsili);
  const weightsTotal = Math.round((wHs + wQ + wT) * 100) / 100;
  const isValidWeights = Math.abs(weightsTotal - 100) < 0.01;

  const highSchoolContribution = Number(((hs * wHs) / 100).toFixed(2));
  const qudratContribution = Number(((q * wQ) / 100).toFixed(2));
  const tahsiliContribution = Number(((t * wT) / 100).toFixed(2));
  const weightedPercent = Number(
    (highSchoolContribution + qudratContribution + tahsiliContribution).toFixed(2),
  );

  let bandLabelAr = "مقبول — يُوصى برفع التحصيلي والقدرات";
  if (weightedPercent >= 95) {
    bandLabelAr = "منافسة عالية جدًا (التخصصات الصحية والهندسية النوعية)";
  } else if (weightedPercent >= 88) {
    bandLabelAr = "ممتاز — مؤهل لمعظم الكليات العلمية والتقنية";
  } else if (weightedPercent >= 78) {
    bandLabelAr = "جيد جدًا — مؤهل للعديد من المسارات الجامعية";
  }

  return {
    weightedPercent,
    weightsTotal,
    isValidWeights,
    highSchoolContribution,
    qudratContribution,
    tahsiliContribution,
    bandLabelAr,
  };
}

// ============================================================================
// Tool 7 (KS-11): Bulk Certificate Name Formatter
// ============================================================================

export type BulkNameShortenMode = "full" | "3" | "4";

export interface BulkNameFormatResult {
  formattedNames: string[];
  rawCount: number;
  duplicatesRemoved: number;
  emptyLinesRemoved: number;
}

export function formatBulkCertificateNames(input: {
  rawText: string;
  shortenMode: BulkNameShortenMode;
  prefixAr?: string;
  deduplicate?: boolean;
}): BulkNameFormatResult {
  const lines = String(input.rawText ?? "").split(/\r?\n/);
  const prefix = String(input.prefixAr ?? "").trim();
  const dedup = input.deduplicate !== false;
  const seen = new Set<string>();
  const formattedNames: string[] = [];
  let rawCount = 0;
  let duplicatesRemoved = 0;
  let emptyLinesRemoved = 0;

  for (const rawLine of lines) {
    // Strip leading list markers like "1-", "١.", "•", "-" and normalize internal spaces
    const cleaned = rawLine
      .replace(/^[\s•*\-–—]+/, "")
      .replace(/^[0-9٠-٩]+[\s.)\-–:]+/, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleaned) {
      emptyLinesRemoved += 1;
      continue;
    }
    rawCount += 1;

    const shortened =
      input.shortenMode === "3"
        ? shortenSaudiName(cleaned, 3)
        : input.shortenMode === "4"
          ? shortenSaudiName(cleaned, 4)
          : cleaned;

    const finalName = prefix ? `${prefix} ${shortened}` : shortened;
    const dedupKey = normalizeArabicSearch(finalName);
    if (dedup && seen.has(dedupKey)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.add(dedupKey);
    formattedNames.push(finalName);
  }

  return {
    formattedNames,
    rawCount,
    duplicatesRemoved,
    emptyLinesRemoved,
  };
}

// ============================================================================
// Tab 6 (C-05): Voice-to-Grade Arabic Dictation & Barcode Parser
// ============================================================================

const ARABIC_SPOKEN_NUMBERS: Readonly<Record<string, number>> = {
  "صفر": 0,
  "واحد": 1,
  "واحده": 1,
  "اثنان": 2,
  "اثنين": 2,
  "ثلاث": 3,
  "ثلاثه": 3,
  "اربع": 4,
  "اربعه": 4,
  "خمس": 5,
  "خمسه": 5,
  "ست": 6,
  "سته": 6,
  "سبع": 7,
  "سبعه": 7,
  "ثمان": 8,
  "ثمانيه": 8,
  "تسع": 9,
  "تسعه": 9,
  "عشر": 10,
  "عشره": 10,
  "احد عشر": 11,
  "احدى عشر": 11,
  "اثنا عشر": 12,
  "اثني عشر": 12,
  "ثلاثه عشر": 13,
  "اربعه عشر": 14,
  "خمسه عشر": 15,
  "سته عشر": 16,
  "سبعه عشر": 17,
  "ثمانيه عشر": 18,
  "تسعه عشر": 19,
  "عشرين": 20,
  "عشرون": 20,
  "ثلاثين": 30,
  "ثلاثون": 30,
  "اربعين": 40,
  "اربعون": 40,
  "خمسين": 50,
  "خمسون": 50,
  "ستين": 60,
  "ستون": 60,
  "سبعين": 70,
  "سبعون": 70,
  "ثمانين": 80,
  "ثمانون": 80,
  "تسعين": 90,
  "تسعون": 90,
  "مئه": 100,
  "ميه": 100,
  "مائه": 100,
};

export interface ParsedSpokenGrade {
  rawTranscript: string;
  studentQuery: string;
  barcode: string | null;
  score: number | null;
  maxScore: number | null;
  confidence: "high" | "medium" | "low";
}

/**
 * Parses Arabic voice dictation or keyboard quick-entry such as:
 * - "أحمد العتيبي 19 من 20"
 * - "سارة الشهري ثمانية عشر ونصف"
 * - "باركود 1042 خمسة عشر"
 */
export function parseSpokenArabicGrade(rawTranscript: string): ParsedSpokenGrade {
  const original = String(rawTranscript ?? "").trim();
  const normalized = normalizeArabicSearch(original);

  // Extract explicit barcode/student code if present (4+ digit code or STU-xxx)
  const barcodeMatch =
    /\b(?:STU-[A-Za-z0-9-]+|(?:رقم|باركود|كود)\s*([0-9]{3,12})|([0-9]{4,12}))\b/i.exec(
      toWesternDigits(original),
    );
  const barcode = barcodeMatch
    ? (barcodeMatch[1] ?? barcodeMatch[2] ?? barcodeMatch[0]).toUpperCase()
    : null;

  // Check numeric "X من Y" or "X / Y"
  const western = toWesternDigits(original);
  const withoutBarcode = barcode ? western.replace(barcode, " ") : western;
  const fractionMatch = /(\d+(?:\.\d+)?)\s*(?:من|\/)\s*(\d+(?:\.\d+)?)/.exec(withoutBarcode);
  let score: number | null = null;
  let maxScore: number | null = null;
  let remainingText = withoutBarcode;

  if (fractionMatch) {
    score = Number(fractionMatch[1]);
    maxScore = Number(fractionMatch[2]);
    remainingText = withoutBarcode.replace(fractionMatch[0], " ");
  } else {
    const singleNumMatch = /(\d+(?:\.\d+)?)/.exec(withoutBarcode);
    if (singleNumMatch) {
      score = Number(singleNumMatch[1]);
      remainingText = withoutBarcode.replace(singleNumMatch[0], " ");
    } else {
      // Try Arabic spoken number words (longest phrases first)
      const hasHalf = /(?:^|\s)(?:ونص|ونصف)(?:\s|$)/.test(normalized);
      const keys = Object.keys(ARABIC_SPOKEN_NUMBERS).sort((a, b) => b.length - a.length);
      for (const word of keys) {
        const re = new RegExp(`(?:^|\\s)${word}(?:\\s|$)`);
        if (re.test(normalized)) {
          score = ARABIC_SPOKEN_NUMBERS[word] + (hasHalf ? 0.5 : 0);
          remainingText = normalized
            .replace(word, " ")
            .replace(/(?:^|\s)(?:ونص|ونصف)(?:\s|$)/g, " ");
          break;
        }
      }
    }
  }

  const studentQuery = remainingText
    .replace(/(?:^|\s)(?:الطالب|الطالبه|الطالبة|الدرجه|الدرجة|درجة|رقم|باركود|كود|حصل|على|من)(?=\s|$)/gi, " ")
    .replace(/[،,:;\/\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const confidence: "high" | "medium" | "low" =
    score !== null && (studentQuery.length >= 2 || Boolean(barcode))
      ? "high"
      : score !== null || studentQuery.length >= 2 || Boolean(barcode)
        ? "medium"
        : "low";

  return {
    rawTranscript: original,
    studentQuery,
    barcode,
    score,
    maxScore,
    confidence,
  };
}

// ============================================================================
// Client Download / Print Helpers (Pure Blob & Print Preview)
// ============================================================================

export function downloadToolkitPdfBase64(pdfBase64: string, filename: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const clean = pdfBase64.replace(/^data:application\/pdf;base64,/, "");
  const binStr = window.atob(clean);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadTextFile(content: string, filename: string, mimeType = "text/plain;charset=utf-8"): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function openPrintableHtmlWindow(html: string): boolean {
  if (typeof window === "undefined") return false;
  const popup = window.open("", "_blank", "noopener,noreferrer");
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  window.setTimeout(() => {
    try {
      popup.print();
    } catch {
      // User can print directly from preview window
    }
  }, 250);
  return true;
}

export async function downloadSvgMarkupAsPng(
  svgMarkup: string,
  filename: string,
  width = 1600,
  height = 1000,
): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("SVG render failed"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, width, height);
    const pngUrl = canvas.toDataURL("image/png");
    const anchor = document.createElement("a");
    anchor.href = pngUrl;
    anchor.download = filename.endsWith(".png") ? filename : `${filename}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}

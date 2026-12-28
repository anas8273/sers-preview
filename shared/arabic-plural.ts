/**
 * SERS v8.0-S3 — Saudi Arabic Count Inflector, Numeral Mode Switcher (C-11: ١٢٣ ⇄ 123),
 * and Compound-Aware 3/4-Part Saudi Arabic Name Shortener.
 */

export type NumeralMode = "arabic_indic" | "western";
export type NumeralSystem = NumeralMode;

export interface ArabicCountForms {
  /** Optional custom phrase when n === 0 (defaults to `<0> <plural>` formatted with numeralMode). */
  zero?: string;
  /** Optional natural singular phrase for n === 1 (e.g. "معلم واحد" / "حصة واحدة"). Falls back to `singular`. */
  one?: string;
  /** Singular nominative/standalone form (e.g. "معلم", "حصة"). */
  singular: string;
  /** Dual form used for n === 2 (e.g. "معلمان", "حصتان"). */
  dual: string;
  /** Plural genitive form used for 3..10 (e.g. "معلمين", "حصص", "شواهد"). */
  plural: string;
  /** Accusative singular form used for 11..99 (e.g. "معلمًا", "حصةً"). */
  accusativeSingular: string;
  /** Genitive singular form used for 100, 200, 1000, ... (defaults to `singular`). */
  genitiveSingular?: string;
}

export const ARABIC_COUNT_DICTIONARY = {
  teacher_male: {
    one: "معلم واحد",
    singular: "معلم",
    dual: "معلمان",
    plural: "معلمين",
    accusativeSingular: "معلمًا",
    genitiveSingular: "معلم",
  },
  teacher_female: {
    one: "معلمة واحدة",
    singular: "معلمة",
    dual: "معلمتان",
    plural: "معلمات",
    accusativeSingular: "معلمةً",
    genitiveSingular: "معلمة",
  },
  student_male: {
    one: "طالب واحد",
    singular: "طالب",
    dual: "طالبان",
    plural: "طلاب",
    accusativeSingular: "طالبًا",
    genitiveSingular: "طالب",
  },
  student_female: {
    one: "طالبة واحدة",
    singular: "طالبة",
    dual: "طالبتان",
    plural: "طالبات",
    accusativeSingular: "طالبةً",
    genitiveSingular: "طالبة",
  },
  evidence: {
    one: "شاهد واحد",
    singular: "شاهد",
    dual: "شاهدان",
    plural: "شواهد",
    accusativeSingular: "شاهدًا",
    genitiveSingular: "شاهد",
  },
  criterion: {
    one: "معيار واحد",
    singular: "معيار",
    dual: "معياران",
    plural: "معايير",
    accusativeSingular: "معيارًا",
    genitiveSingular: "معيار",
  },
  indicator: {
    one: "مؤشر واحد",
    singular: "مؤشر",
    dual: "مؤشران",
    plural: "مؤشرات",
    accusativeSingular: "مؤشرًا",
    genitiveSingular: "مؤشر",
  },
  lesson: {
    one: "حصة واحدة",
    singular: "حصة",
    dual: "حصتان",
    plural: "حصص",
    accusativeSingular: "حصةً",
    genitiveSingular: "حصة",
  },
  day: {
    one: "يوم واحد",
    singular: "يوم",
    dual: "يومان",
    plural: "أيام",
    accusativeSingular: "يومًا",
    genitiveSingular: "يوم",
  },
  hour: {
    one: "ساعة واحدة",
    singular: "ساعة",
    dual: "ساعتان",
    plural: "ساعات",
    accusativeSingular: "ساعةً",
    genitiveSingular: "ساعة",
  },
  certificate: {
    one: "شهادة واحدة",
    singular: "شهادة",
    dual: "شهادتان",
    plural: "شهادات",
    accusativeSingular: "شهادةً",
    genitiveSingular: "شهادة",
  },
  document: {
    one: "وثيقة واحدة",
    singular: "وثيقة",
    dual: "وثيقتان",
    plural: "وثائق",
    accusativeSingular: "وثيقةً",
    genitiveSingular: "وثيقة",
  },
  report: {
    one: "تقرير واحد",
    singular: "تقرير",
    dual: "تقريران",
    plural: "تقارير",
    accusativeSingular: "تقريرًا",
    genitiveSingular: "تقرير",
  },
  activity: {
    one: "فعالية واحدة",
    singular: "فعالية",
    dual: "فعاليتان",
    plural: "فعاليات",
    accusativeSingular: "فعاليةً",
    genitiveSingular: "فعالية",
  },
  service: {
    one: "خدمة واحدة",
    singular: "خدمة",
    dual: "خدمتان",
    plural: "خدمات",
    accusativeSingular: "خدمةً",
    genitiveSingular: "خدمة",
  },
  form: {
    one: "نموذج واحد",
    singular: "نموذج",
    dual: "نموذجان",
    plural: "نماذج",
    accusativeSingular: "نموذجًا",
    genitiveSingular: "نموذج",
  },
} as const satisfies Record<string, ArabicCountForms>;

export type ArabicCountDictionaryKey = keyof typeof ARABIC_COUNT_DICTIONARY;

const ARABIC_NOUN_ALIASES: Readonly<Record<string, ArabicCountDictionaryKey>> = {
  teacher: "teacher_male",
  "معلم": "teacher_male",
  "معلمة": "teacher_female",
  student: "student_male",
  "طالب": "student_male",
  "طالبة": "student_female",
  "شاهد": "evidence",
  "معيار": "criterion",
  "مؤشر": "indicator",
  "حصة": "lesson",
  "يوم": "day",
  "ساعة": "hour",
  "شهادة": "certificate",
  "وثيقة": "document",
  "تقرير": "report",
  "فعالية": "activity",
  "خدمة": "service",
  "نموذج": "form",
};

export type ArabicCountFormsInput =
  | ArabicCountForms
  | ArabicCountDictionaryKey
  | keyof typeof ARABIC_NOUN_ALIASES;

const ARABIC_INDIC_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"] as const;

/**
 * Converts Western (0-9) and Extended Arabic-Indic (۰-۹) digits into Saudi Arabic-Indic digits (٠-٩).
 */
export function toArabicIndicDigits(input: string | number): string {
  const text = String(input);
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x30 && code <= 0x39) {
      out += ARABIC_INDIC_DIGITS[code - 0x30];
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      out += ARABIC_INDIC_DIGITS[code - 0x06f0];
    } else {
      out += text[i];
    }
  }
  return out;
}

/**
 * Converts Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits into Western ASCII digits (0-9).
 */
export function toWesternDigits(input: string | number): string {
  const text = String(input);
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x0660 && code <= 0x0669) {
      out += String(code - 0x0660);
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      out += String(code - 0x06f0);
    } else {
      out += text[i];
    }
  }
  return out;
}

/**
 * Protected technical segments that MUST remain untouched in smart text mode when converting to Arabic-Indic digits:
 * - HTML tags (`<...>`), Truth Slots (`[[...]]`), Mustache tokens (`{{...}}`)
 * - URLs (`https://...`, `http://...`, `www....`, `/verify/...`)
 * - Email addresses
 * - Hex colors (`#B91C1C`)
 * - ISO-8601 timestamps (`2026-12-28T01:41:29Z`)
 * - Alphanumeric ISO/blueprint/standard/verification codes containing Latin letters & digits (e.g. `SERS-CRT-01`, `ISO-9001`, `v8.0-S3`, `L1`, `A4`, `M-12`, `STU-47-0088`)
 */
const SMART_PRESERVE_TOKEN_RE =
  /(<[^>]+>|\[\[[^\]]+\]\]|\{\{[^}]+\}\}|https?:\/\/[^\s<>"')]+|www\.[^\s<>"')]+|\/verify\/[A-Za-z0-9_-]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|#[0-9A-Fa-f]{3,8}\b|\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b|\b[A-Za-z][A-Za-z0-9_./-]*\d[A-Za-z0-9_./-]*\b|\b\d+[A-Za-z][A-Za-z0-9_./-]*\b)/g;

export interface FormatNumeralOptions {
  /**
   * When true (default), preserves URLs, emails, HTML tags, hex colors, ISO-8601 timestamps,
   * and Latin-prefixed/alphanumeric codes (`SERS-CRT-01`, `ISO-8601`, `v8.0`) untouched.
   */
  smartPreserve?: boolean;
}

/**
 * Formats numerals in a string or number according to `mode` ("arabic_indic" | "western").
 * In smart text mode (default), preserves URLs, emails, ISO timestamps, HTML tags, and Latin codes untouched.
 */
export function formatNumeralString(
  input: string | number,
  mode: NumeralMode = "western",
  options: FormatNumeralOptions = {},
): string {
  const text = String(input);
  if (mode === "western") {
    return toWesternDigits(text);
  }
  const smartPreserve = options.smartPreserve ?? true;
  if (!smartPreserve) {
    return toArabicIndicDigits(text);
  }
  let result = "";
  let lastIndex = 0;
  SMART_PRESERVE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SMART_PRESERVE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result += toArabicIndicDigits(text.slice(lastIndex, match.index));
    }
    result += match[0];
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    result += toArabicIndicDigits(text.slice(lastIndex));
  }
  return result;
}

/** Alias matching architecture specification (`formatLocalizedDigits`). */
export const formatLocalizedDigits = formatNumeralString;

export function normalizeNumeralMode(value: unknown): NumeralMode {
  return value === "arabic_indic" ? "arabic_indic" : "western";
}

function resolveCountForms(forms: ArabicCountFormsInput): ArabicCountForms {
  if (typeof forms !== "string") {
    return forms;
  }
  if (Object.prototype.hasOwnProperty.call(ARABIC_COUNT_DICTIONARY, forms)) {
    return ARABIC_COUNT_DICTIONARY[forms as ArabicCountDictionaryKey];
  }
  const aliased = ARABIC_NOUN_ALIASES[forms.trim()];
  if (aliased) {
    return ARABIC_COUNT_DICTIONARY[aliased];
  }
  return {
    singular: forms,
    dual: `${forms}ان`,
    plural: forms,
    accusativeSingular: forms,
    genitiveSingular: forms,
  };
}

/**
 * Exact Saudi Arabic countable noun inflector (قواعد العدد والمعدود):
 * - 0: custom `forms.zero` if provided, else `0 <plural>` (respecting `numeralMode`)
 * - 1: `forms.one` (e.g. "معلم واحد" / "حصة واحدة") or `forms.singular`
 * - 2: `forms.dual` (e.g. "معلمان" / "حصتان")
 * - 3..10: `<n> <plural>` (جمع مجرور)
 * - 11..99: `<n> <accusativeSingular>` (مفرد منصوب)
 * - 100+: follows exact Arabic compound rule:
 *     - n % 100 === 0, 1, 2 (e.g. 100, 200, 1000, 101, 102): `<n> <genitiveSingular>` (مفرد مجرور)
 *     - n % 100 in 3..10 (e.g. 105): `<n> <plural>`
 *     - n % 100 in 11..99 (e.g. 125): `<n> <accusativeSingular>`
 */
export function formatArabicCount(
  n: number,
  forms: ArabicCountFormsInput,
  numeralMode: NumeralMode = "western",
): string {
  const resolved = resolveCountForms(forms);
  const safeMode = normalizeNumeralMode(numeralMode);
  const intValue = Number.isFinite(n) ? Math.trunc(n) : 0;
  const isNegative = intValue < 0;
  const absValue = Math.abs(intValue);
  const fmt = (val: number) =>
    formatNumeralString(isNegative ? `-${val}` : String(val), safeMode, {
      smartPreserve: false,
    });

  if (absValue === 0) {
    if (resolved.zero) {
      return formatNumeralString(resolved.zero, safeMode);
    }
    return `${fmt(0)} ${resolved.plural}`;
  }

  if (absValue === 1 && !isNegative) {
    return resolved.one ?? resolved.singular;
  }

  if (absValue === 2 && !isNegative) {
    return resolved.dual;
  }

  if (absValue >= 3 && absValue <= 10) {
    return `${fmt(absValue)} ${resolved.plural}`;
  }

  if (absValue >= 11 && absValue <= 99) {
    return `${fmt(absValue)} ${resolved.accusativeSingular}`;
  }

  // 100+ (exact Arabic تمييز العدد rules)
  const mod100 = absValue % 100;
  const genitiveSingular = resolved.genitiveSingular ?? resolved.singular;
  if (mod100 === 0 || mod100 === 1 || mod100 === 2) {
    return `${fmt(absValue)} ${genitiveSingular}`;
  }
  if (mod100 >= 3 && mod100 <= 10) {
    return `${fmt(absValue)} ${resolved.plural}`;
  }
  return `${fmt(absValue)} ${resolved.accusativeSingular}`;
}

// ─── 3/4-Part Compound-Aware Saudi Arabic Name Shortener ─────────────────────

const COMPOUND_LEADING_PREFIXES = new Set([
  "عبد",
  "أبو",
  "ابو",
  "أبي",
  "ابي",
  "أبا",
  "ابا",
  "آل",
  "ذو",
  "ذي",
]);

const COMPOUND_UMM_PREFIXES = new Set(["أم", "ام"]);

const COMPOUND_SECOND_TOKENS_DIN_ALLAH = new Set([
  "الدين",
  "الله",
  "الهدى",
  "الإسلام",
  "الاسلام",
  "الحق",
  "الرحمن",
]);

const COMPOUND_DIN_ALLAH_FIRST_TOKENS = new Set([
  "سيف",
  "نور",
  "صلاح",
  "عز",
  "بدر",
  "جمال",
  "شمس",
  "عماد",
  "ناصر",
  "علاء",
  "حسام",
  "تقي",
  "فخر",
  "ضياء",
  "بهاء",
  "زين",
  "كمال",
  "محيي",
  "سعد",
  "أمين",
  "امين",
  "وجيه",
  "محمود",
  "ضيف",
  "عوض",
  "عطا",
  "عطاء",
  "عطية",
  "جار",
  "رزق",
  "فتح",
  "فضل",
  "هبة",
  "نعمة",
  "خير",
  "أمان",
  "امان",
  "حبيب",
  "فرج",
  "خلف",
  "دخيل",
  "نصر",
  "حمد",
  "عابد",
  "خالد",
]);

const PATRONYMIC_CONNECTORS = new Set(["بن", "بنت", "ابن"]);

function cleanArabicNameSpacing(raw: string): string {
  return raw
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u0640]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Splits a full Saudi Arabic name into logical name units, keeping compound names
 * (`عبد الله`, `عبد الرحمن`, `عبد العزيز`, `أبو بكر`, `آل سعود`, `صلاح الدين`, `ضيف الله`,
 * and surname-final `بن باز` / `بن لادن`) together as single indivisible units while stripping
 * intermediate patronymic connectors (`بن` / `بنت` / `ابن`).
 */
export function parseSaudiNameUnits(fullName: string): string[] {
  const cleaned = cleanArabicNameSpacing(fullName);
  if (!cleaned) return [];

  const rawTokens = cleaned.split(" ").filter(Boolean);
  if (rawTokens.length <= 1) return rawTokens;

  // Pass 1: Bind multi-word compound name tokens into single units.
  const boundTokens: string[] = [];
  let i = 0;
  while (i < rawTokens.length) {
    const token = rawTokens[i];
    const next = rawTokens[i + 1];

    if (next && COMPOUND_LEADING_PREFIXES.has(token)) {
      // e.g. "عبد الله", "عبد الرحمن", "أبو بكر", "آل سعود", "آل الشيخ"
      boundTokens.push(`${token} ${next}`);
      i += 2;
      continue;
    }

    if (
      next &&
      COMPOUND_UMM_PREFIXES.has(token) &&
      !PATRONYMIC_CONNECTORS.has(next)
    ) {
      boundTokens.push(`${token} ${next}`);
      i += 2;
      continue;
    }

    if (
      next &&
      COMPOUND_SECOND_TOKENS_DIN_ALLAH.has(next) &&
      COMPOUND_DIN_ALLAH_FIRST_TOKENS.has(token)
    ) {
      // e.g. "صلاح الدين", "ضيف الله", "نور الهدى"
      boundTokens.push(`${token} ${next}`);
      i += 2;
      continue;
    }

    boundTokens.push(token);
    i += 1;
  }

  // Pass 2: Handle patronymic connectors (`بن` / `بنت` / `ابن`).
  // - If `بن` / `ابن` immediately precedes the FINAL token (e.g. "... بن باز", "... بن لادن")
  //   and there are at least 2 tokens before it, bind `بن <surname>` as one family-name unit.
  // - Intermediate `بن` / `بنت` / `ابن` between given/father/grandfather names are omitted as connectors.
  const units: string[] = [];
  for (let idx = 0; idx < boundTokens.length; idx++) {
    const current = boundTokens[idx];
    if (PATRONYMIC_CONNECTORS.has(current)) {
      const isFinalSurnamePrefix =
        idx === boundTokens.length - 2 &&
        idx >= 1 &&
        (current === "بن" || current === "ابن");
      if (isFinalSurnamePrefix) {
        units.push(`${current} ${boundTokens[idx + 1]}`);
        idx += 1; // consume surname token
      }
      continue;
    }
    units.push(current);
  }

  return units;
}

/**
 * Shortens a Saudi Arabic full name cleanly to `maxParts` (3 or 4 logical parts, default 3)
 * preserving compound first/middle/family names (`عبد الله`, `عبد الرحمن`, `أبو بكر`, `آل سعود`, `بن لادن`)
 * intact without ever chopping a compound prefix from its companion word.
 *
 * Example:
 *   shortenSaudiName("عبد الله بن محمد بن سعيد القحطاني", 3) => "عبد الله محمد القحطاني"
 *   shortenSaudiName("عبد الله بن محمد بن سعيد القحطاني", 4) => "عبد الله محمد سعيد القحطاني"
 */
export function shortenSaudiName(
  fullName: string,
  maxParts: 3 | 4 | number = 3,
): string {
  const safeMaxParts = Number.isFinite(maxParts) ? Math.max(2, Math.trunc(maxParts)) : 3;
  const units = parseSaudiNameUnits(fullName);
  if (units.length === 0) return "";
  if (units.length <= safeMaxParts) {
    return units.join(" ");
  }
  const leading = units.slice(0, safeMaxParts - 1);
  const last = units[units.length - 1];
  return [...leading, last].join(" ");
}

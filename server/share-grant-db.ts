import { and, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { nanoid } from "nanoid";
import {
  assets,
  contentBlocks,
  memberships,
  notifications,
  organizations,
  reviews,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import { shareGrants, type ShareGrant } from "../drizzle/school-modules";
import { uploadIntents } from "../drizzle/upload-intents";
import { PORTFOLIO_SCHEMA_VERSION } from "../shared/portfolio-projection";
import { getDb } from "./db";
import {
  hashProtectedOutputPassword,
  verifyProtectedOutputPassword,
} from "./output-password";
import { projectPortfolioSnapshot } from "./public-output-service";

export class ShareGrantAccessError extends Error {
  constructor(message = "لا تملك صلاحية إنشاء أو استخدام هذا الإذن") {
    super(message);
    this.name = "ShareGrantAccessError";
  }
}

export class ShareGrantValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShareGrantValidationError";
  }
}

export class ShareGrantNotFoundError extends Error {
  constructor(message = "منحة المشاركة غير موجودة أو منتهية أو ملغاة") {
    super(message);
    this.name = "ShareGrantNotFoundError";
  }
}

export class ShareGrantPasswordRequiredError extends Error {
  constructor(message = "منحة المشاركة محمية بكلمة مرور") {
    super(message);
    this.name = "ShareGrantPasswordRequiredError";
  }
}

export class ShareGrantPasswordInvalidError extends Error {
  constructor(message = "كلمة المرور غير صحيحة") {
    super(message);
    this.name = "ShareGrantPasswordInvalidError";
  }
}

const PII_ZERO_WIDTH_RE =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const PII_TATWEEL_RE = /\u0640/g;
const PII_DIACRITICS_RE = /[\u064B-\u065F\u0670]/g;
const PII_ARABIC_LETTERS_ONLY_RE = /^[\u0621-\u064A]+$/;

const STUDENT_TRIGGER_TOKENS = new Set([
  "الطالب",
  "الطالبة",
  "للطالب",
  "للطالبة",
  "المتعلم",
  "المتعلمة",
  "للمتعلم",
  "للمتعلمة",
]);

const GUARDIAN_TRIGGER_FIRST_TOKENS = new Set(["ولي", "لولي"]);

const DEFINITE_GIVEN_NAMES = new Set([
  "الوليد",
  "البراء",
  "العنود",
  "الهنوف",
  "الجوهرة",
  "البندري",
  "المها",
  "البتول",
  "الشيماء",
  "المهند",
  "المعتز",
]);

const AMBIGUOUS_DEFINITE_GIVEN_NAMES = new Set([
  "الحسن",
  "الحسين",
  "العباس",
  "القاسم",
  "الفيصل",
  "الزبير",
  "الجازي",
  "الدانة",
  "الدانه",
]);

const HOMOGRAPH_GIVEN_NAMES_RAW = [
  "حصة",
  "سعيد",
  "سعيدة",
  "أمل",
  "فرح",
  "نور",
  "صالح",
  "عادل",
  "سالم",
  "كريم",
  "مبارك",
  "منصور",
  "ناجح",
  "ناجحة",
  "بدر",
  "بدور",
  "حسن",
  "صادق",
  "راضي",
  "نجاح",
  "رجاء",
  "هدى",
  "إيمان",
  "كمال",
];

function normalizePiiLookupKey(token: string): string {
  return token.replace(/[أإآ]/g, "ا").replace(/ة$/g, "ه");
}

function isGenealogicalConnector(normToken: string): boolean {
  if (normToken === "آل") return true;
  const bare = normToken.replace(/[أإآ]/g, "ا");
  return bare === "بن" || bare === "بنت" || bare === "ابو" || bare === "ام";
}

const DEFINITE_GIVEN_NAMES_SET = new Set(
  Array.from(DEFINITE_GIVEN_NAMES, normalizePiiLookupKey),
);
const AMBIGUOUS_DEFINITE_GIVEN_NAMES_SET = new Set(
  Array.from(AMBIGUOUS_DEFINITE_GIVEN_NAMES, normalizePiiLookupKey),
);
const HOMOGRAPH_GIVEN_NAMES_SET = new Set(
  HOMOGRAPH_GIVEN_NAMES_RAW.map(normalizePiiLookupKey),
);

const BLK_INITIAL_PERSONAL_NAMES_SET = new Set(
  ["باسم", "بشار", "بشير", "بدور", "كمال", "لطيف"].map(normalizePiiLookupKey),
);

const NON_NAME_STOPWORDS = new Set([
  // Trigger nouns (stop span swallowing on e.g. "والطالب")
  "طالب", "طالبة", "الطالب", "الطالبة", "للطالب", "للطالبة",
  "متعلم", "متعلمة", "المتعلم", "المتعلمة", "للمتعلم", "للمتعلمة",
  // Prepositions, particles, relatives, quantifiers, demonstratives
  "في", "من", "على", "إلى", "الى", "عن", "مع", "حول", "داخل", "خارج",
  "أثناء", "اثناء", "خلال", "قبل", "بعد", "نحو", "تجاه", "ضد", "بين", "عند",
  "لدى", "دون", "بدون", "عبر", "منذ", "حتى", "وفق", "حسب", "بسبب", "بشأن",
  "بشكل", "بصورة", "بطريقة", "بمعدل", "بنسبة", "بدرجة", "الذي", "التي", "الذين",
  "اللواتي", "ما", "قد", "لم", "لن", "لا", "إن", "ان", "أن", "كان", "كانت",
  "يكون", "تكون", "ليس", "ليست", "تم", "تتم", "يتم", "سيتم", "سوف", "هل",
  "أو", "او", "ثم", "لكن", "بل", "حيث", "كما", "مثل", "أي", "اي", "كل",
  "جميع", "بعض", "معظم", "أغلب", "كافة", "نفس", "ذات", "غير", "سوى", "فقط",
  "جدا", "أيضا", "ايضا", "هذا", "هذه", "ذلك", "تلك", "هو", "هي", "هم", "هن",
  "هنا", "هناك", "اليوم", "أمس", "امس", "غدا",
  "رقم", "كثير", "كثيرة", "كثيرا", "قليل", "قليلة", "قليلا",
  "واحد", "واحدة", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة",
  "جميعا", "معا", "سوية", "للغاية", "الأمر",
  // Reflexives & indefinite adverbs
  "نفسه", "نفسها", "ذاته", "ذاتها", "عينه", "عينها", "وحده", "وحدها",
  "كله", "كلها", "جميعه", "جميعها",
  "دائم", "دائمة", "دائما", "غالبا", "احيانا", "أحيانا",
  // Possessive school-record nouns
  "هويته", "وهويته", "جواله", "وجواله", "بريده", "وبريده", "أداؤه", "اداؤه",
  "مستواه", "حضوره", "مشاركته", "تفاعله", "تحصيله", "سلوكه", "انضباطه",
  "التزامه", "تقدمه", "واجباته", "مهاراته", "نتائجه", "درجاته", "تعاونه",
  "قدرته", "استجابته", "ملاحظاته", "مهامه", "ابنه", "نجله", "صفه", "فصله",
  // Indefinite educational predicates, adjectives, nouns, structures & verbs
  "ممتاز", "ممتازة", "جيد", "جيدة", "مقبول", "مقبولة", "ضعيف", "ضعيفة",
  "متوسط", "متوسطة", "متقدم", "متقدمة", "متفوق", "متفوقة", "متميز", "متميزة",
  "مبدع", "مبدعة", "موهوب", "موهوبة", "مشارك", "مشاركة", "مستهدف", "مستهدفة",
  "متعاون", "متعاونة", "منضبط", "منضبطة", "غائب", "غائبة", "حاضر", "حاضرة",
  "متأخر", "متأخرة", "مستجد", "مستجدة", "منتظم", "منتظمة", "فعال", "فعالة",
  "مستمر", "مستمرة", "نشيط", "نشيطة", "مجتهد", "مجتهدة", "مثابر", "مثابرة",
  "متعثر", "متعثرة", "مواظب", "مواظبة", "منظم", "منظمة", "عالي", "عالية",
  "متواصل", "متواصلة", "مبادر", "مبادرة", "شغوف", "شغوفة", "مسرور", "مسرورة",
  "سعيد", "سعيدة", "راغب", "راغبة", "مستعد", "مستعدة", "جاهز", "جاهزة",
  "مهذب", "مهذبة", "خلوق", "خلوقة", "متفهم", "متفهمة", "مستقل", "مستقلة",
  "متوازن", "متوازنة",
  "إيجابي", "ايجابي", "إيجابية", "ايجابية", "سلبي", "سلبية", "ملحوظ", "ملحوظة",
  "كبير", "كبيرة", "واضح", "واضحة", "مهم", "مهمة", "أساسي", "اساسي",
  "أساسية", "اساسية", "ضروري", "ضرورية", "مطلوب", "مطلوبة", "قادر", "قادرة",
  "مهتم", "مهتمة", "حريص", "حريصة", "متحسن", "متحسنة", "متقن", "متقنة",
  "بصفة", "بنشاط", "بتفاعل", "بالتزام", "بحضور", "بجد", "باجتهاد",
  "بانتظام", "بمهارة", "بفاعلية",
  "برمجة", "دراسات", "تفكير", "خلق", "أخلاق", "إملاء", "هندسة", "إحصاء", "تجويد",
  "صف", "لصف", "فصل", "شعبة", "مجموعة", "حصة", "نشاط", "برنامج", "مشروع",
  "ورشة", "مبادرة", "خطة", "تقرير", "سجل", "ملف", "كشف", "بيان", "جدول",
  "أمر", "امر", "ولي", "قراءة", "كتابة", "حفظ", "فهم", "إتقان", "اتقان",
  "حضور", "غياب", "تفاعل", "تعاون", "أداء", "اداء", "مستوى", "سلوك",
  "انضباط", "تقدم", "تحسن", "رغبة", "قدرة", "مهارة", "مهارات", "دروس",
  "حصص", "مهام", "واجبات", "أنشطة", "انشطة", "اختبار", "اختبارات",
  "تقييم", "تقويم", "متابعة", "موافقة", "توقيع", "شكر", "دور",
  // Educational verbs (masculine, feminine, dual & plural)
  "يقرأ", "يكتب", "يحفظ", "يفهم", "يتقن", "يشارك", "يحضر", "يتفاعل",
  "يلتزم", "يستطيع", "يحتاج", "يبدي", "يحقق", "يظهر", "يساهم", "ينجز",
  "يتعاون", "يواصل", "يتابع", "يقدم", "يجيد", "يمارس", "يتعلم",
  "تقرأ", "تكتب", "تحفظ", "تفهم", "تتقن", "تشارك", "تحضر", "تتفاعل",
  "تلتزم", "تستطيع", "تحتاج", "تبدي", "تحقق", "تظهر", "تساهم", "تنجز",
  "تتعاون", "تواصل", "تتابع", "تقدم", "تجيد", "تمارس", "تتعلم",
  "حصل", "نال", "حقق", "شارك", "حضر", "غاب", "أبدى", "ابدى", "أظهر", "اظهر",
  "أنجز", "انجز", "التزم", "ساهم", "تفاعل", "تعاون", "واصل", "تابع", "قدم",
  "أجاد", "اجاد", "مارس", "تعلم", "فاز", "تفوق", "تميز",
  "حصلت", "نالت", "حققت", "شاركت", "حضرت", "غابت", "أبدت", "ابدت",
  "أظهرت", "اظهرت", "أنجزت", "انجزت", "التزمت", "ساهمت", "تفاعلت",
  "تعاونت", "واصلت", "تابعت", "قدمت", "أجادت", "اجادت", "مارست", "تعلمت",
  "فازت", "تفوقت", "تميزت",
  "حصلا", "حصلتا", "حصلوا", "نالا", "نالتا", "نالوا", "حققا", "حققتا", "حققوا",
  "شاركا", "شاركتا", "شاركوا", "حضرا", "حضرتا", "حضروا", "غابا", "غابتا", "غابوا",
  "أبديا", "ابديا", "أظهرا", "اظهرا", "أنجزا", "انجزا", "التزما", "ساهما",
  "تفاعلا", "تعاونا", "واصلا", "تابعا", "قدما", "أجادا", "اجادا", "مارسا", "تعلما",
  "فازا", "فازوا", "تفوقا", "تفوقوا", "تميزا", "تميزوا",
]);

const NON_NAME_STOPWORDS_SET = new Set(
  Array.from(NON_NAME_STOPWORDS, normalizePiiLookupKey),
);

const DEFINITE_NON_SURNAME_SET = new Set(
  [
    // School subjects
    "الرياضيات", "العلوم", "الفيزياء", "الكيمياء", "الأحياء", "التاريخ", "الجغرافيا",
    "الحاسب", "القرآن", "التوحيد", "الفقه", "الحديث", "التفسير", "العربية",
    "الإنجليزية", "الفرنسية", "التربية", "الفنية", "البدنية", "الرياضية",
    "الأسرية", "المهنية", "الوطنية", "الاجتماعية", "الاجتماعيات", "الرقمية",
    "اللغة", "لغتي", "القراءة", "الكتابة", "الإملاء", "النحو", "الأدب", "البلاغة",
    "التعبير", "الإسلامية", "العلم", "المعرفة", "التقنية", "التقوية", "الموهبة", "الإرشاد",
    "البرمجة", "الدراسات", "التفكير", "الهندسة", "الجبر", "الإحصاء", "التجويد", "الخط",
    // Ordinals & sequence descriptors
    "الأولى", "الثانية", "الثالثة", "الرابعة", "الخامسة", "السادسة", "السابعة",
    "الثامنة", "التاسعة", "العاشرة", "الأخيرة", "الأول", "الثاني", "الثالث",
    "الرابع", "الخامس", "السادس", "السابع", "الثامن", "التاسع", "العاشر", "الأخير",
    // Instructional / schedule / educational descriptors
    "الدراسية", "الدراسي", "التطبيقية", "التطبيقي", "الإضافية", "الإضافي",
    "التدريبية", "التدريبي", "العلاجية", "العلاجي", "الإثرائية", "الإثرائي",
    "التفاعلية", "التفاعلي", "التعزيزية", "التعزيزي", "التقييمية", "التقويمية",
    "النهائية", "المبكرة", "الصباحية", "المسائية", "اليومية", "الأسبوعية",
    "الشهرية", "الفصلية", "السنوية", "الحالية", "السابقة", "القادمة", "المقبلة",
    "التالية", "الماضية", "المباشرة", "الافتراضية", "الحضورية", "التعاونية",
    "المستمرة", "المتميزة", "المتميز", "الفاعلة", "الفاعل", "المبدعة", "المبدع",
    "المتفوقة", "المتفوق", "التحصيلي", "المتعثر", "المتعثرة", "المتعاون",
    "المنضبط", "المجتهد", "النشيط", "النشطة", "المثابر",
    // Definite school / prose nouns
    "المدرسة", "الصف", "الفصل", "الشعبة", "المجموعة", "الحصة", "الحصص",
    "الدرس", "الدروس", "النشاط", "الأنشطة", "الورشة", "البرنامج", "المشروع",
    "المبادرة", "الخطة", "التقرير", "السجل", "الملف", "الكشف", "البيان",
    "الجدول", "الاختبار", "الاختبارات", "الواجب", "الواجبات", "المهام",
    "المهارات", "المهارة", "الخلق", "الأخلاق", "السلوك", "الحضور", "الغياب", "التفاعل",
    "التعاون", "الأداء", "المستوى", "الانضباط", "التقدم", "التحسن", "التحصيل",
    "النجاح", "التفوق", "التميز", "الإنجاز", "الإتقان", "الحفظ", "الفهم",
    "التقييم", "التقويم", "المتابعة", "النتيجة", "النتائج", "الدرجة", "الدرجات",
    "التقدير", "المشاركة", "المشاركات", "المستقبل", "المسابقة", "الجائزة",
    "الإذاعة", "المنصة", "المعمل", "المختبر", "المكتبة", "المصادر", "الجميع",
    "الانتظار", "المراجعة",
  ].map(normalizePiiLookupKey),
);

const PROSE_POSSESSIVE_STEM_RE = new RegExp(
  `^(?:${[
    "مشاركت", "حضور", "غياب", "اداء", "ادائ", "اداؤ", "تفاعل", "تحصيل",
    "سلوك", "انضباط", "التزام", "تقدم", "تحسن", "نجاح", "تفوق", "تميز",
    "انجاز", "اتقان", "قدرت", "نتيجت", "نتائج", "درجت", "درجات", "واجبات",
    "مهارات", "مهام", "عمل", "جهد", "تعاون", "استجابت", "ملاحظات", "نفس",
    "ذات", "عين", "مستوا", "صف", "فصل", "درس", "حصت", "قراءت", "كتابت",
    "اختبار", "نشاط", "حفظ", "فهم",
  ].join("|")})(?:ه|ها|هم|هن|ك|كم|نا)?$`,
);

function isProcliticOrPossessiveProseToken(normToken: string): boolean {
  const lookupRaw = normalizePiiLookupKey(normToken);
  if (BLK_INITIAL_PERSONAL_NAMES_SET.has(lookupRaw)) {
    return false;
  }
  const noConj =
    /^[وف]/.test(normToken) && normToken.length > 3
      ? normToken.slice(1)
      : normToken;
  const bareNoConj = noConj.replace(/[أإآ]/g, "ا");
  if (
    bareNoConj.startsWith("لل") ||
    bareNoConj.startsWith("بال") ||
    bareNoConj.startsWith("كال")
  ) {
    return true;
  }
  if (noConj !== normToken) {
    const lookupNoConj = normalizePiiLookupKey(noConj);
    if (
      NON_NAME_STOPWORDS_SET.has(lookupNoConj) ||
      DEFINITE_NON_SURNAME_SET.has(lookupNoConj)
    ) {
      return true;
    }
  }
  if (/^[بلك]/.test(noConj) && noConj.length > 3) {
    const stem = normalizePiiLookupKey(noConj.slice(1));
    if (
      stem !== "اسم" &&
      (NON_NAME_STOPWORDS_SET.has(stem) ||
        DEFINITE_NON_SURNAME_SET.has(stem) ||
        PROSE_POSSESSIVE_STEM_RE.test(stem))
    ) {
      return true;
    }
  }
  return false;
}

function stripPiiFormatAndTatweel(raw: string): string {
  return raw.replace(PII_ZERO_WIDTH_RE, "").replace(PII_TATWEEL_RE, "");
}

function normalizePiiCandidateToken(raw: string): string {
  return stripPiiFormatAndTatweel(raw)
    .replace(PII_DIACRITICS_RE, "")
    .replace(/\u0671/g, "ا");
}

function normalizePiiTriggerToken(raw: string): string {
  return normalizePiiCandidateToken(raw).replace(/[أإآ]/g, "ا");
}

function isPlausibleSurnameToken(rawToken: string, normToken: string): boolean {
  if (normToken.length < 2 || !PII_ARABIC_LETTERS_ONLY_RE.test(normToken)) {
    return false;
  }
  const rawClean = stripPiiFormatAndTatweel(rawToken);
  if (/\u064B$/.test(rawClean) || /\u0627\u064B$/.test(rawClean)) {
    return false;
  }
  const lookup = normalizePiiLookupKey(normToken);
  if (NON_NAME_STOPWORDS_SET.has(lookup) || DEFINITE_NON_SURNAME_SET.has(lookup)) {
    return false;
  }
  if (isProcliticOrPossessiveProseToken(normToken)) {
    return false;
  }
  return true;
}

function isPlausibleToken1Name(
  rawToken1: string,
  normToken1: string,
  rawToken2?: string,
  normToken2?: string,
  rawToken3?: string,
  normToken3?: string,
): boolean {
  if (normToken1.length < 2 || !PII_ARABIC_LETTERS_ONLY_RE.test(normToken1)) {
    return false;
  }
  const rawClean = stripPiiFormatAndTatweel(rawToken1);
  if (/\u064B$/.test(rawClean) || /\u0627\u064B$/.test(rawClean)) {
    return false;
  }
  if (isProcliticOrPossessiveProseToken(normToken1)) {
    return false;
  }
  const lookup1 = normalizePiiLookupKey(normToken1);
  const hasValidNext = Boolean(
    rawToken2 &&
      normToken2 &&
      (isGenealogicalConnector(normToken2)
        ? Boolean(rawToken3 && normToken3 && isPlausibleSurnameToken(rawToken3, normToken3))
        : isPlausibleSurnameToken(rawToken2, normToken2)),
  );
  if (HOMOGRAPH_GIVEN_NAMES_SET.has(lookup1)) {
    return hasValidNext;
  }
  if (NON_NAME_STOPWORDS_SET.has(lookup1) || DEFINITE_NON_SURNAME_SET.has(lookup1)) {
    return false;
  }
  if (normToken1.startsWith("ال")) {
    if (DEFINITE_GIVEN_NAMES_SET.has(lookup1)) {
      return true;
    }
    if (AMBIGUOUS_DEFINITE_GIVEN_NAMES_SET.has(lookup1)) {
      return hasValidNext;
    }
    return false;
  }
  if (normToken1 === "عبد") {
    return Boolean(
      rawToken2 &&
      normToken2 &&
      PII_ARABIC_LETTERS_ONLY_RE.test(normToken2) &&
      (normToken2.startsWith("ال") || normToken2 === "ربه"),
    );
  }
  return true;
}

type PiiTextToken = {
  raw: string;
  start: number;
  end: number;
  kind: "word" | "space" | "newline" | "punct";
};

function tokenizeArabicTextForPii(text: string): PiiTextToken[] {
  const tokens: PiiTextToken[] = [];
  const tokenRegex =
    /([\u0621-\u064A\u064B-\u065F\u0670\u0671\u0640\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]+)|([ \t\u00A0]+)|([\r\n]+)|([^\u0621-\u064A\u064B-\u065F\u0670\u0671\u0640\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF \t\u00A0\r\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(text)) !== null) {
    const raw = match[0];
    let kind: PiiTextToken["kind"] = match[1]
      ? "word"
      : match[2]
        ? "space"
        : match[3]
          ? "newline"
          : "punct";
    if (kind === "word" && normalizePiiCandidateToken(raw).length === 0) {
      kind = "space";
    }
    const prev = tokens[tokens.length - 1];
    if (kind === "space" && prev && prev.kind === "space") {
      prev.raw += raw;
      prev.end = match.index + raw.length;
    } else {
      tokens.push({
        raw,
        start: match.index,
        end: match.index + raw.length,
        kind,
      });
    }
  }
  return tokens;
}

function findOffsetAfterFirstArabicLetter(rawWord: string): number {
  let seenBaseLetter = false;
  for (let idx = 0; idx < rawWord.length; idx += 1) {
    const code = rawWord.charCodeAt(idx);
    const isBaseArabic = (code >= 0x0621 && code <= 0x064a) || code === 0x0671;
    if (isBaseArabic) {
      if (seenBaseLetter) {
        return idx;
      }
      seenBaseLetter = true;
    }
  }
  return 0;
}

export function resolveRedactedShareGrantTitle(
  sanitizedTitle: string | null | undefined,
  fallback = "شاهد مدرسي مأذون",
): string {
  const trimmed = sanitizedTitle?.trim();
  if (!trimmed) return fallback;
  const cleaned = sanitizeStudentPiiText(trimmed).sanitized.trim();
  return cleaned || fallback;
}

export function sanitizeStudentPiiText(raw: string): {
  sanitized: string;
  hadPii: boolean;
} {
  let text = raw.trim();
  let hadPii = false;

  const diacriticTol =
    "[\\u064B-\\u065F\\u0670\\u0640\\u00AD\\u034F\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\uFEFF]*";
  const arTrigger = (word: string) =>
    word
      .split("")
      .map(ch => `${ch}${diacriticTol}`)
      .join("");
  const colonPrefixedMentionPattern = new RegExp(
    `(?:${arTrigger("اسم")}\\s+)?(?:(?:${arTrigger("ال")}|${arTrigger("لل")})?${arTrigger("طالب")}(?:${arTrigger("ة")})?|(?:${arTrigger("ال")}|${arTrigger("لل")})?${arTrigger("متعلم")}(?:${arTrigger("ة")})?|(?:${arTrigger("ل")})?${arTrigger("ولي")}\\s+${arTrigger("الأمر")}|(?:${arTrigger("ل")})?${arTrigger("ولي")}\\s+${arTrigger("الامر")})\\s*[:：]\\s*\\S[^\\n،,;؛]*`,
    "gi",
  );

  const tier1Patterns: Array<[RegExp, string]> = [
    [/(?<![0-9٠-٩۰-۹])[12١٢۱۱۲][0-9٠-٩۰-۹]{9}(?![0-9٠-٩۰-۹])/g, "[هوية محجوبة]"],
    [/(?<![0-9٠-٩۰-۹])(?:\+?(?:966|٩٦٦|۹۶۶)|[0٠۰])?[5٥۵][0-9٠-٩۰-۹]{8}(?![0-9٠-٩۰-۹])/g, "[جوال محجوب]"],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[بريد محجوب]"],
    [colonPrefixedMentionPattern, "[بيانات طالب محجوبة]"],
  ];

  for (const [pattern, replacement] of tier1Patterns) {
    const next = text.replace(pattern, replacement);
    if (next !== text) {
      hadPii = true;
      text = next;
    }
  }

  // Tier 2: Grammar-aware Arabic token-stream colonless scanner
  const tokens = tokenizeArabicTextForPii(text);
  const spans: Array<{ start: number; end: number }> = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind !== "word") continue;

    const normTok = normalizePiiTriggerToken(tok.raw);
    let hasProclitic = false;
    let baseTriggerNorm = normTok;

    if (
      !STUDENT_TRIGGER_TOKENS.has(baseTriggerNorm) &&
      !GUARDIAN_TRIGGER_FIRST_TOKENS.has(baseTriggerNorm) &&
      baseTriggerNorm.length > 3 &&
      /^[وفبك]/.test(baseTriggerNorm)
    ) {
      const stripped = baseTriggerNorm.slice(1);
      if (STUDENT_TRIGGER_TOKENS.has(stripped) || GUARDIAN_TRIGGER_FIRST_TOKENS.has(stripped)) {
        hasProclitic = true;
        baseTriggerNorm = stripped;
      }
    }

    let afterTriggerIdx = -1;
    if (STUDENT_TRIGGER_TOKENS.has(baseTriggerNorm)) {
      afterTriggerIdx = i + 1;
    } else if (
      GUARDIAN_TRIGGER_FIRST_TOKENS.has(baseTriggerNorm) &&
      tokens[i + 1]?.kind === "space" &&
      tokens[i + 2]?.kind === "word" &&
      normalizePiiTriggerToken(tokens[i + 2]!.raw) === "الامر"
    ) {
      afterTriggerIdx = i + 3;
    } else {
      continue;
    }

    if (tokens[afterTriggerIdx]?.kind !== "space" || tokens[afterTriggerIdx + 1]?.kind !== "word") {
      continue;
    }

    const token1 = tokens[afterTriggerIdx + 1]!;
    const raw1 = token1.raw;
    const w1 = normalizePiiCandidateToken(raw1);
    const token2 =
      tokens[afterTriggerIdx + 2]?.kind === "space" && tokens[afterTriggerIdx + 3]?.kind === "word"
        ? tokens[afterTriggerIdx + 3]
        : undefined;
    const raw2 = token2?.raw;
    const w2 = raw2 ? normalizePiiCandidateToken(raw2) : undefined;
    const token3 =
      token2 &&
      tokens[afterTriggerIdx + 4]?.kind === "space" &&
      tokens[afterTriggerIdx + 5]?.kind === "word"
        ? tokens[afterTriggerIdx + 5]
        : undefined;
    const raw3 = token3?.raw;
    const w3 = raw3 ? normalizePiiCandidateToken(raw3) : undefined;

    if (!isPlausibleToken1Name(raw1, w1, raw2, w2, raw3, w3)) {
      continue;
    }

    let triggerStart = hasProclitic
      ? tok.start + findOffsetAfterFirstArabicLetter(tok.raw)
      : tok.start;
    if (
      !hasProclitic &&
      i >= 2 &&
      tokens[i - 1]?.kind === "space" &&
      tokens[i - 2]?.kind === "word" &&
      normalizePiiTriggerToken(tokens[i - 2]!.raw) === "اسم"
    ) {
      triggerStart = tokens[i - 2]!.start;
    }

    let lastEnd = token1.end;
    let cursor = afterTriggerIdx + 2;
    let segmentsConsumed = 0;

    while (segmentsConsumed < 3) {
      if (tokens[cursor]?.kind !== "space" || tokens[cursor + 1]?.kind !== "word") {
        break;
      }
      const cand = tokens[cursor + 1]!;
      const candNorm = normalizePiiCandidateToken(cand.raw);
      if (isGenealogicalConnector(candNorm)) {
        if (tokens[cursor + 2]?.kind !== "space" || tokens[cursor + 3]?.kind !== "word") {
          break;
        }
        const afterConn = tokens[cursor + 3]!;
        const afterConnNorm = normalizePiiCandidateToken(afterConn.raw);
        if (!isPlausibleSurnameToken(afterConn.raw, afterConnNorm)) {
          break;
        }
        lastEnd = afterConn.end;
        cursor += 4;
        segmentsConsumed += 1;
        continue;
      }
      if (isPlausibleSurnameToken(cand.raw, candNorm)) {
        lastEnd = cand.end;
        cursor += 2;
        segmentsConsumed += 1;
        continue;
      }
      break;
    }

    spans.push({ start: triggerStart, end: lastEnd });
    i = cursor - 1;
  }

  if (spans.length > 0) {
    hadPii = true;
    let rebuilt = "";
    let prev = 0;
    for (const span of spans) {
      rebuilt += text.slice(prev, span.start) + "[بيانات طالب محجوبة]";
      prev = span.end;
    }
    rebuilt += text.slice(prev);
    text = rebuilt;
  }

  return { sanitized: text, hadPii };
}

export async function hasActiveShareGrantForAsset(
  txOrDb: any,
  userId: number,
  assetId: number,
  purpose: "personal_performance_reuse" = "personal_performance_reuse",
): Promise<(ShareGrant & { assetOrganizationId: number }) | undefined> {
  const now = new Date();
  const [row] = await txOrDb
    .select({
      grant: shareGrants,
      assetOrgId: assets.ownerOrganizationId,
    })
    .from(shareGrants)
    .innerJoin(assets, eq(shareGrants.sourceId, assets.id))
    .innerJoin(organizations, eq(organizations.id, assets.ownerOrganizationId))
    .innerJoin(
      memberships,
      and(
        eq(memberships.organizationId, assets.ownerOrganizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .where(
      and(
        eq(shareGrants.sourceType, "asset"),
        eq(shareGrants.sourceId, assetId),
        eq(shareGrants.granteeType, "user"),
        eq(shareGrants.granteeUserId, userId),
        eq(shareGrants.purpose, purpose),
        eq(shareGrants.piiStripped, true),
        isNull(shareGrants.revokedAt),
        or(isNull(shareGrants.expiresAt), gt(shareGrants.expiresAt, now)),
        isNull(assets.deletedAt),
        eq(assets.ownerType, "organization"),
        eq(organizations.status, "active"),
      ),
    )
    .limit(1);

  if (!row || !row.assetOrgId) return undefined;
  // O010 isolation: grant organization must match asset organization.
  if (row.grant.organizationId !== row.assetOrgId) return undefined;
  return { ...row.grant, assetOrganizationId: row.assetOrgId };
}

export async function createAssetPersonalReuseGrantForUser(
  actorUserId: number,
  input: {
    assetId: number;
    granteeUserId: number;
    piiStripped: boolean;
    sanitizedTitle?: string;
    sanitizedSummary?: string;
    expiresAt?: Date;
  },
) {
  if (input.piiStripped !== true) {
    throw new ShareGrantValidationError(
      "يشترط لنقل الشاهد المدرسي إلى الأداء الشخصي إقرار خلوّه من بيانات الطلاب (piiStripped = true)",
    );
  }
  if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) {
    throw new ShareGrantValidationError("تاريخ انتهاء المنحة يجب أن يكون في المستقبل");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const grantId = await db.transaction(async tx => {
    const [asset] = await tx
      .select()
      .from(assets)
      .where(and(eq(assets.id, input.assetId), isNull(assets.deletedAt)))
      .limit(1)
      .for("update");
    if (!asset) {
      throw new ShareGrantNotFoundError("الشاهد غير موجود");
    }
    if (asset.ownerType !== "organization" || !asset.ownerOrganizationId) {
      throw new ShareGrantValidationError(
        "منحة إعادة الاستخدام للأداء الشخصي مخصصة للأصول المدرسية فقط",
      );
    }

    const orgId = asset.ownerOrganizationId;
    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1)
      .for("update");
    if (!org || org.status !== "active") {
      throw new ShareGrantAccessError("المدرسة المالكة للشاهد غير نشطة");
    }

    const [actorMembership] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, orgId),
          eq(memberships.userId, actorUserId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1)
      .for("update");
    if (
      !actorMembership ||
      (actorMembership.role !== "owner" && actorMembership.role !== "admin")
    ) {
      throw new ShareGrantAccessError(
        "الموافقة على إعادة استخدام شاهد مدرسي في الأداء الشخصي متاحة لمدير المدرسة أو مالكها فقط",
      );
    }

    // O010: grantee MUST be an active member of the exact same school.
    const [granteeMembership] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, orgId),
          eq(memberships.userId, input.granteeUserId),
          eq(memberships.status, "active"),
        ),
      )
      .limit(1)
      .for("update");
    if (!granteeMembership) {
      throw new ShareGrantAccessError(
        "المستفيد يجب أن يكون عضوًا نشطًا في المدرسة نفسها (ممنوع نقل الأصول لمدارس أخرى)",
      );
    }

    const rawText =
      asset.kind === "text" && typeof asset.metadata?.text === "string"
        ? asset.metadata.text
        : "";
    const titleSanitized = sanitizeStudentPiiText(
      input.sanitizedTitle?.trim() || asset.title,
    );
    const summarySource = input.sanitizedSummary?.trim() || rawText;
    const summarySanitized = summarySource
      ? sanitizeStudentPiiText(summarySource)
      : { sanitized: "", hadPii: false };

    const [inserted] = await tx.insert(shareGrants).values({
      organizationId: orgId,
      createdByUserId: actorUserId,
      sourceType: "asset",
      sourceId: asset.id,
      granteeType: "user",
      granteeUserId: input.granteeUserId,
      token: null,
      passwordHash: null,
      purpose: "personal_performance_reuse",
      selectedItemIds: null,
      sanitizedTitle: titleSanitized.sanitized.slice(0, 255) || "شاهد مدرسي مأذون",
      sanitizedSummary: summarySanitized.sanitized
        ? summarySanitized.sanitized.slice(0, 4000)
        : null,
      piiStripped: true,
      approvedByUserId: actorUserId,
      expiresAt: input.expiresAt ?? null,
    });
    const id = Number(inserted.insertId);

    await tx.insert(auditLogs).values({
      actorUserId,
      action: "share_grant.asset_personal_reuse_created",
      resourceType: "share_grant",
      resourceId: String(id),
      metadata: {
        organizationId: orgId,
        assetId: asset.id,
        granteeUserId: input.granteeUserId,
        piiStripped: true,
      },
    });

    await tx
      .insert(notifications)
      .values({
        userId: input.granteeUserId,
        type: "share_grant_issued",
        dedupeKey: `share-grant:${id}:issued`,
        title: "تمت الموافقة على استخدام شاهد مدرسي في أدائك الشخصي",
        body: titleSanitized.sanitized.slice(0, 255),
        targetType: "share_grant",
        targetId: String(id),
      })
      .onDuplicateKeyUpdate({ set: { readAt: null, createdAt: new Date() } });

    return id;
  });

  const [grant] = await db
    .select()
    .from(shareGrants)
    .where(eq(shareGrants.id, grantId))
    .limit(1);
  return grant;
}

export async function createPortfolioShareGrantForUser(
  actorUserId: number,
  input: {
    workItemId: number;
    workVersionId?: number;
    purpose: "portfolio_item_read" | "portfolio_template_clone";
    selectedItemIds?: string[];
    granteeUserId?: number;
    password?: string;
    expiresAt?: Date;
    sanitizedTitle?: string;
    sanitizedSummary?: string;
  },
) {
  if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) {
    throw new ShareGrantValidationError("تاريخ انتهاء المنحة يجب أن يكون في المستقبل");
  }
  if (input.purpose === "portfolio_item_read" && (!input.selectedItemIds || input.selectedItemIds.length === 0)) {
    throw new ShareGrantValidationError("اختر بندًا واحدًا على الأقل للمشاركة الانتقائية");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.transaction(async tx => {
    const [work] = await tx
      .select()
      .from(workItems)
      .where(and(eq(workItems.id, input.workItemId), isNull(workItems.deletedAt)))
      .limit(1)
      .for("update");
    if (!work || work.type !== "portfolio" || work.metadata?.module === "self_evaluation") {
      throw new ShareGrantValidationError("العمل المختار ليس ملف إنجاز صالحًا للمشاركة");
    }

    if (work.ownerType === "personal") {
      if (work.ownerUserId !== actorUserId) {
        throw new ShareGrantAccessError();
      }
    } else {
      if (!work.ownerOrganizationId) throw new ShareGrantAccessError();
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, work.ownerOrganizationId))
        .limit(1)
        .for("update");
      if (!org || org.status !== "active") throw new ShareGrantAccessError();
      const [member] = await tx
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, work.ownerOrganizationId),
            eq(memberships.userId, actorUserId),
            eq(memberships.status, "active"),
          ),
        )
        .limit(1)
        .for("update");
      if (!member || (member.role !== "owner" && member.role !== "admin" && work.creatorUserId !== actorUserId)) {
        throw new ShareGrantAccessError();
      }
    }

    const [version] = input.workVersionId
      ? await tx
          .select()
          .from(workVersions)
          .where(
            and(
              eq(workVersions.id, input.workVersionId),
              eq(workVersions.workItemId, work.id),
            ),
          )
          .limit(1)
      : await tx
          .select()
          .from(workVersions)
          .where(eq(workVersions.workItemId, work.id))
          .orderBy(desc(workVersions.versionNumber))
          .limit(1);

    if (!version) {
      throw new ShareGrantValidationError("ثبّت نسخة من ملف الإنجاز أولًا قبل مشاركة بنود منتقاة أو قالب");
    }

    if (work.ownerType === "organization" && input.purpose === "portfolio_item_read") {
      const [approved] = await tx
        .select({ id: reviews.id })
        .from(reviews)
        .where(and(eq(reviews.workVersionId, version.id), eq(reviews.status, "approved")))
        .limit(1);
      if (!approved) {
        throw new ShareGrantValidationError(
          "مشاركة بنود ملف الإنجاز المدرسي تتطلب اعتماد النسخة من المراجع أولًا",
        );
      }
    }

    const snapshot = version.snapshot as Record<string, unknown> | null;
    const draft = snapshot?.portfolioDraft as
      | { entries?: Array<{ id?: string; sectionTitle?: string }> }
      | undefined;
    const availableIds = new Set(
      (draft?.entries ?? [])
        .map(e => e?.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    );
    const selectedItemIds = input.selectedItemIds
      ? Array.from(new Set(input.selectedItemIds)).filter(id => availableIds.has(id))
      : [];

    if (input.purpose === "portfolio_item_read" && selectedItemIds.length === 0) {
      throw new ShareGrantValidationError("البنود المحددة غير موجودة في هذه النسخة");
    }

    const granteeType = input.granteeUserId ? "user" : "token";
    const token = nanoid(32);
    const passwordHash = input.password
      ? hashProtectedOutputPassword(input.password)
      : null;

    const rawTitleSource = input.sanitizedTitle?.trim() || work.title;
    const titleSanitized = sanitizeStudentPiiText(rawTitleSource).sanitized.trim();
    const rawSummarySource = input.sanitizedSummary?.trim() || "";
    const summarySanitized = rawSummarySource
      ? sanitizeStudentPiiText(rawSummarySource).sanitized.trim()
      : "";

    const [inserted] = await tx.insert(shareGrants).values({
      organizationId: work.ownerOrganizationId ?? null,
      createdByUserId: actorUserId,
      sourceType:
        input.purpose === "portfolio_item_read" ? "portfolio_items" : "work_version",
      sourceId: version.id,
      granteeType,
      granteeUserId: input.granteeUserId ?? null,
      token,
      passwordHash,
      purpose: input.purpose,
      selectedItemIds: selectedItemIds.length > 0 ? selectedItemIds : null,
      sanitizedTitle: (titleSanitized || "بند ملف إنجاز").slice(0, 255),
      sanitizedSummary: summarySanitized ? summarySanitized.slice(0, 4000) : null,
      piiStripped: true,
      approvedByUserId: actorUserId,
      expiresAt: input.expiresAt ?? null,
    });
    const id = Number(inserted.insertId);

    await tx.insert(auditLogs).values({
      actorUserId,
      action: `share_grant.${input.purpose}_created`,
      resourceType: "share_grant",
      resourceId: String(id),
      metadata: {
        workItemId: work.id,
        workVersionId: version.id,
        selectedItemCount: selectedItemIds.length,
        granteeType,
      },
    });

    return { id, token };
  });

  const [grant] = await db
    .select()
    .from(shareGrants)
    .where(eq(shareGrants.id, result.id))
    .limit(1);
  return grant
    ? {
        id: grant.id,
        sourceType: grant.sourceType,
        sourceId: grant.sourceId,
        purpose: grant.purpose,
        granteeType: grant.granteeType,
        granteeUserId: grant.granteeUserId,
        selectedItemIds: grant.selectedItemIds,
        sanitizedTitle: grant.sanitizedTitle,
        token: grant.token,
        hasPassword: Boolean(grant.passwordHash),
        expiresAt: grant.expiresAt,
        createdAt: grant.createdAt,
      }
    : undefined;
}

export async function listReusableAssetsForPersonalForUser(userId: number) {
  const db = await getDb();
  if (!db) return [];
  const now = new Date();

  const rows = await db
    .select({
      grant: shareGrants,
      asset: assets,
      orgName: organizations.name,
      approverName: users.name,
      intentState: uploadIntents.state,
      intentTombstonedAt: uploadIntents.tombstonedAt,
    })
    .from(shareGrants)
    .innerJoin(assets, eq(shareGrants.sourceId, assets.id))
    .innerJoin(organizations, eq(organizations.id, assets.ownerOrganizationId))
    .innerJoin(
      memberships,
      and(
        eq(memberships.organizationId, assets.ownerOrganizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .leftJoin(users, eq(users.id, shareGrants.approvedByUserId))
    .leftJoin(uploadIntents, eq(uploadIntents.assetId, assets.id))
    .where(
      and(
        eq(shareGrants.sourceType, "asset"),
        eq(shareGrants.granteeType, "user"),
        eq(shareGrants.granteeUserId, userId),
        eq(shareGrants.purpose, "personal_performance_reuse"),
        eq(shareGrants.piiStripped, true),
        isNull(shareGrants.revokedAt),
        or(isNull(shareGrants.expiresAt), gt(shareGrants.expiresAt, now)),
        isNull(assets.deletedAt),
        eq(assets.ownerType, "organization"),
        eq(organizations.status, "active"),
      ),
    )
    .orderBy(desc(shareGrants.createdAt));

  return rows
    .filter(row => row.grant.organizationId === row.asset.ownerOrganizationId)
    .map(row => ({
      grantId: row.grant.id,
      assetId: row.asset.id,
      title: resolveRedactedShareGrantTitle(row.grant.sanitizedTitle, "شاهد مدرسي مأذون"),
      sanitizedSummary: row.grant.sanitizedSummary?.trim()
        ? sanitizeStudentPiiText(row.grant.sanitizedSummary).sanitized
        : null,
      kind: row.asset.kind,
      mimeType: row.asset.mimeType,
      scanStatus:
        row.asset.kind !== "file"
          ? ("not_applicable" as const)
          : row.intentState === "ready" && !row.intentTombstonedAt
            ? ("clean" as const)
            : row.intentState === "rejected" || row.intentState === "quarantined"
              ? ("rejected" as const)
              : ("pending" as const),
      organizationId: row.asset.ownerOrganizationId!,
      organizationName: row.orgName,
      approvedByUserId: row.grant.approvedByUserId,
      approvedByName: row.approverName ?? null,
      approvedAt: row.grant.approvedAt,
      expiresAt: row.grant.expiresAt,
      piiStripped: true as const,
      viaShareGrant: true as const,
      ...(row.asset.metadata?.materialRole === "supporting_material" ? { materialRole: "supporting_material" as const } : {}),
      ...(row.asset.metadata?.countsAsExecutionProof === false ? { countsAsExecutionProof: false as const } : {}),
    }));
}

export async function listShareGrantsForUser(userId: number, organizationId?: number) {
  const db = await getDb();
  if (!db) return [];

  const adminOrgs = await db
    .select({ organizationId: memberships.organizationId })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(organizations.status, "active"),
        inArray(memberships.role, ["owner", "admin"]),
      ),
    );
  const adminOrgIds = adminOrgs.map(m => m.organizationId);

  const filterCondition = organizationId
    ? and(
        eq(shareGrants.organizationId, organizationId),
        adminOrgIds.includes(organizationId)
          ? undefined
          : or(eq(shareGrants.createdByUserId, userId), eq(shareGrants.granteeUserId, userId)),
      )
    : adminOrgIds.length > 0
      ? or(
          eq(shareGrants.createdByUserId, userId),
          eq(shareGrants.granteeUserId, userId),
          inArray(shareGrants.organizationId, adminOrgIds),
        )
      : or(eq(shareGrants.createdByUserId, userId), eq(shareGrants.granteeUserId, userId));

  const rows = await db
    .select()
    .from(shareGrants)
    .where(filterCondition)
    .orderBy(desc(shareGrants.createdAt));

  return rows.map(row => ({
    id: row.id,
    organizationId: row.organizationId,
    createdByUserId: row.createdByUserId,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    granteeType: row.granteeType,
    granteeUserId: row.granteeUserId,
    purpose: row.purpose,
    selectedItemIds: row.selectedItemIds,
    sanitizedTitle: resolveRedactedShareGrantTitle(
      row.sanitizedTitle,
      row.sourceType === "asset" ? "شاهد مدرسي مأذون" : "بند ملف إنجاز",
    ),
    sanitizedSummary: row.sanitizedSummary,
    piiStripped: row.piiStripped,
    approvedByUserId: row.approvedByUserId,
    approvedAt: row.approvedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
  }));
}

export async function revokeShareGrantForUser(actorUserId: number, grantId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return db.transaction(async tx => {
    const [grant] = await tx
      .select()
      .from(shareGrants)
      .where(eq(shareGrants.id, grantId))
      .limit(1)
      .for("update");
    if (!grant) return undefined;

    let authorized = grant.createdByUserId === actorUserId;
    if (!authorized && grant.organizationId) {
      const [member] = await tx
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, grant.organizationId),
            eq(memberships.userId, actorUserId),
            eq(memberships.status, "active"),
          ),
        )
        .limit(1)
        .for("update");
      authorized = Boolean(member && (member.role === "owner" || member.role === "admin"));
    }
    if (!authorized) {
      throw new ShareGrantAccessError("لا تملك صلاحية إبطال هذه المنحة");
    }

    if (!grant.revokedAt) {
      await tx
        .update(shareGrants)
        .set({ revokedAt: new Date(), revokedByUserId: actorUserId })
        .where(eq(shareGrants.id, grant.id));
      await tx.insert(auditLogs).values({
        actorUserId,
        action: "share_grant.revoked",
        resourceType: "share_grant",
        resourceId: String(grant.id),
        metadata: {
          sourceType: grant.sourceType,
          sourceId: grant.sourceId,
          purpose: grant.purpose,
        },
      });
    }

    return { revoked: true as const, id: grant.id };
  });
}

export async function resolvePortfolioShareGrant(
  token: string,
  password?: string,
  actorUserId?: number | null,
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [grant] = await db
    .select()
    .from(shareGrants)
    .where(eq(shareGrants.token, token))
    .limit(1);

  if (
    !grant ||
    grant.revokedAt ||
    (grant.expiresAt && grant.expiresAt.getTime() <= Date.now()) ||
    grant.purpose !== "portfolio_item_read" ||
    (grant.sourceType !== "portfolio_items" && grant.sourceType !== "work_version")
  ) {
    throw new ShareGrantNotFoundError();
  }

  if (grant.granteeType === "user" || grant.granteeUserId != null) {
    if (actorUserId == null || grant.granteeUserId == null || actorUserId !== grant.granteeUserId) {
      throw new ShareGrantAccessError(
        "منحة القراءة هذه مخصصة لمستخدم محدد؛ يلزم تسجيل الدخول بالحساب المستفيد",
      );
    }
  }

  if (grant.passwordHash) {
    if (!password) throw new ShareGrantPasswordRequiredError();
    if (!verifyProtectedOutputPassword(password, grant.passwordHash)) {
      throw new ShareGrantPasswordInvalidError();
    }
  }

  const [versionRow] = await db
    .select({ version: workVersions, work: workItems })
    .from(workVersions)
    .innerJoin(workItems, eq(workVersions.workItemId, workItems.id))
    .where(and(eq(workVersions.id, grant.sourceId), isNull(workItems.deletedAt)))
    .limit(1);

  if (!versionRow) throw new ShareGrantNotFoundError();

  if (versionRow.work.ownerType === "organization") {
    const [approved] = await db
      .select({ id: reviews.id })
      .from(reviews)
      .where(and(eq(reviews.workVersionId, versionRow.version.id), eq(reviews.status, "approved")))
      .limit(1);
    if (!approved) throw new ShareGrantNotFoundError();
  }

  const projected = projectPortfolioSnapshot(
    versionRow.version.snapshot,
    grant.selectedItemIds,
  );
  if (!projected) throw new ShareGrantNotFoundError();

  return {
    grantId: grant.id,
    purpose: grant.purpose,
    versionNumber: versionRow.version.versionNumber,
    expiresAt: grant.expiresAt,
    items: projected.items,
    portfolio: {
      ...projected,
      title: resolveRedactedShareGrantTitle(grant.sanitizedTitle, "بند ملف إنجاز"),
    },
  };
}

export async function clonePortfolioFromGrantForUser(
  userId: number,
  input: { grantId?: number; token?: string; password?: string; title?: string },
) {
  if (!input.grantId && !input.token) {
    throw new ShareGrantValidationError("حدد معرّف المنحة أو رمز القالب للاستنساخ");
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const newWorkId = await db.transaction(async tx => {
    const [grant] = await tx
      .select()
      .from(shareGrants)
      .where(input.grantId ? eq(shareGrants.id, input.grantId) : eq(shareGrants.token, input.token!))
      .limit(1)
      .for("update");

    if (
      !grant ||
      grant.revokedAt ||
      (grant.expiresAt && grant.expiresAt.getTime() <= Date.now()) ||
      grant.purpose !== "portfolio_template_clone" ||
      (grant.sourceType !== "work_version" && grant.sourceType !== "portfolio_items")
    ) {
      throw new ShareGrantNotFoundError("منحة استنساخ القالب غير صالحة أو منتهية");
    }

    if (grant.granteeType === "user" && grant.granteeUserId !== userId) {
      throw new ShareGrantAccessError();
    }
    if (grant.passwordHash) {
      if (!input.password) throw new ShareGrantPasswordRequiredError();
      if (!verifyProtectedOutputPassword(input.password, grant.passwordHash)) {
        throw new ShareGrantPasswordInvalidError();
      }
    }

    const [versionRow] = await tx
      .select({ version: workVersions, work: workItems })
      .from(workVersions)
      .innerJoin(workItems, eq(workVersions.workItemId, workItems.id))
      .where(and(eq(workVersions.id, grant.sourceId), isNull(workItems.deletedAt)))
      .limit(1);
    if (!versionRow) throw new ShareGrantNotFoundError();

    const snapshot = versionRow.version.snapshot as Record<string, unknown> | null;
    if (!snapshot || snapshot.kind !== "portfolio") {
      throw new ShareGrantValidationError("المصدر ليس قالب ملف إنجاز");
    }

    const draft = snapshot.portfolioDraft as
      | { entries?: Array<{ id?: string; sectionTitle?: string }> }
      | undefined;
    const selectedSet =
      Array.isArray(grant.selectedItemIds) && grant.selectedItemIds.length > 0
        ? new Set(grant.selectedItemIds)
        : null;

    // Extract ONLY structural section headings — zero entries, zero refIds, zero assets,
    // zero introduction text, and zero previous-owner contact/personal details.
    const sectionTitles = Array.from(
      new Set(
        (draft?.entries ?? [])
          .filter(entry => !selectedSet || (entry.id && selectedSet.has(entry.id)))
          .map(entry => (typeof entry.sectionTitle === "string" ? entry.sectionTitle.trim() : ""))
          .filter(Boolean),
      ),
    );

    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .for("update");
    if (!user) throw new ShareGrantAccessError();

    const cleanTitle = (input.title?.trim() || `ملف إنجاز من قالب: ${resolveRedactedShareGrantTitle(grant.sanitizedTitle, "جديد")}`).slice(0, 255);
    const [insertedWork] = await tx.insert(workItems).values({
      creatorUserId: userId,
      ownerType: "personal",
      ownerUserId: userId,
      ownerOrganizationId: null,
      type: "portfolio",
      title: cleanTitle,
      status: "draft",
      currentVersionNumber: 0,
      academicYearId: null,
      academicTermId: null,
      academicContext: null,
      metadata: {
        clonedFromTemplateGrantId: grant.id,
        templateSections: sectionTitles,
      },
    });
    const createdWorkId = Number(insertedWork.insertId);

    await tx.insert(contentBlocks).values({
      workItemId: createdWorkId,
      blockType: "portfolio_document",
      sortOrder: 0,
      data: {
        schemaVersion: PORTFOLIO_SCHEMA_VERSION,
        revision: 1,
        introduction: "",
        entries: [],
        updatedAt: new Date().toISOString(),
      },
    });

    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "share_grant.portfolio_template_cloned",
      resourceType: "work_item",
      resourceId: String(createdWorkId),
      metadata: {
        grantId: grant.id,
        sectionCount: sectionTitles.length,
      },
    });

    return {
      workItemId: createdWorkId,
      title: cleanTitle,
      templateSections: sectionTitles,
      entries: [] as unknown[],
    };
  });

  return newWorkId;
}

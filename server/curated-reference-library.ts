import { hasForbiddenMinistryClaim } from "../shared/report-appearance";
import { neutralizeUntrustedAiContent, redactAiSensitiveText } from "./ai-data-policy";
import { stripReportAssistantPii } from "./report-assistant-service";

export type CuratedReferenceCategory =
  | "official_guidance_form"
  | "licensed_upgrade_layout"
  | "approved_reusable_pattern"
  | "user_private_record";

export type CuratedReferenceScope = "global_curated" | "school_private" | "user_private";

export type CuratedReferenceRights = {
  inspection: boolean;
  layoutReproduction: boolean;
  rendering: boolean;
  extraction: boolean;
  retrievalIndexing: boolean;
  training: boolean;
  redistribution: boolean;
};

export type CuratedReferenceRecord = {
  id: string;
  category: CuratedReferenceCategory;
  titleAr: string;
  source: string;
  owner: string;
  scope: CuratedReferenceScope;
  schoolId?: number | null;
  ownerUserId?: number | null;
  role: string;
  subject?: string;
  grade?: string;
  academicYear: string;
  version: string;
  approvedUse: string;
  deletionPath: string;
  lastReviewedAt: string;
  revokedAt?: string | null;
  rights: CuratedReferenceRights;
  isWeakCounterexample?: boolean;
  mandatoryHeaders?: string[];
  patternSummaryAr: string;
  variableContentAr: string;
};

export type CuratedRetrievalContext = {
  userId: number;
  schoolId?: number | null;
  role: string;
  academicYear: string;
  subject?: string;
  categories?: CuratedReferenceCategory[];
  includeWeakCounterexamples?: boolean;
  forTraining?: boolean;
};

export type CrossSchoolIdentityMarkers = {
  schoolName?: string;
  principalName?: string;
  teacherName?: string;
  emblemOrLogoMarker?: string;
  qrOrShareUrls?: string[];
  distinctiveNumbers?: string[];
};

const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g;

function normalizeArabicForSimilarity(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\u0621-\u064Aa-zA-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function stripMandatoryHeaders(text: string, mandatoryHeaders: readonly string[] = []): string {
  let out = normalizeArabicForSimilarity(text);
  for (const header of mandatoryHeaders) {
    const normHeader = normalizeArabicForSimilarity(header);
    if (!normHeader) continue;
    out = out.split(normHeader).join(" ");
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Computes Jaccard similarity over variable content tokens EXCLUDING mandatory official headers (P3/V06/A32).
 */
export function computeVariableContentSimilarity(
  textA: string,
  textB: string,
  mandatoryHeaders: readonly string[] = [],
): number {
  const cleanA = stripMandatoryHeaders(textA, mandatoryHeaders);
  const cleanB = stripMandatoryHeaders(textB, mandatoryHeaders);
  const tokensA = new Set(cleanA.split(" ").filter(t => t.length >= 2));
  const tokensB = new Set(cleanB.split(" ").filter(t => t.length >= 2));
  if (tokensA.size === 0 && tokensB.size === 0) return 0;
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  tokensA.forEach(tok => {
    if (tokensB.has(tok)) intersection += 1;
  });
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : Math.round((intersection / union) * 1000) / 1000;
}

const DRIVE_OR_QR_LINK_RE = /(?:https?:\/\/)?(?:www\.)?(?:drive\.google\.com|docs\.google\.com|wa\.me|api\.whatsapp\.com|t\.me|telegram\.me|salla\.sa|zid\.store|bit\.ly|linktr\.ee|tinyurl\.com|snapchat\.com|instagram\.com|tiktok\.com)\/[^\s]*/i;
const INLINE_DATA_IMAGE_RE = /data:image\/[a-z0-9.+-]+;base64,/i;
const SALES_QR_PROMO_RE = /(?:للطلب|لطلب|لشراء)\s+(?:الملف|الحقيبة|الباقة|النموذج).{0,40}(?:باركود|رمز\s*QR|QR|واتساب|تواصل)|(?:اضغط|امسح)\s+(?:على\s+)?(?:الباركود|رمز\s*QR|QR)\s+(?:للطلب|للشراء|للتواصل)/i;
const OBSOLETE_MINISTRY_NAME_RE = /وزارة\s+التربية\s+والتعليم/;
const DIRECT_PII_RE = /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:\+?966[\s-]?5\d(?:[\s-]?\d){7}|05\d(?:[\s-]?\d){7}|05[٠-٩](?:[\s-]?[٠-٩]){7})|(?<![\d٠-٩])[12١٢][\d٠-٩]{9}(?![\d٠-٩])|\b(?:STU|KG|SP|EI)-\d+\b)/i;

/**
 * Verifies a shared curated library entry is strictly de-identified, has known permissions/scope,
 * and contains zero school/student PII, private Drive/WhatsApp links, or forbidden claims.
 */
export function validateCuratedEntryAdmission(record: CuratedReferenceRecord): {
  admitted: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];

  if (!record.source?.trim() || record.source === "unknown") {
    reasons.push("المصدر غير معروف؛ يُستبعد العنصر من الفهرسة والتدريب حتى يُثبت مصدره.");
  }
  if (!record.owner?.trim() || record.owner === "unknown") {
    reasons.push("مالك الحقوق غير معروف؛ يُستبعد العنصر حتى تأكيد الإذن.");
  }
  if (!record.version?.trim() || !record.lastReviewedAt?.trim() || !record.deletionPath?.trim()) {
    reasons.push("تنقص بيانات الحوكمة (الإصدار أو تاريخ المراجعة أو مسار الحذف).");
  }
  if (record.category === "user_private_record") {
    if (record.scope === "global_curated") {
      reasons.push("السجل الخاص بالمستخدم لا يجوز فهرسته في النطاق العام المشترك.");
    }
    if (record.rights.training || record.rights.redistribution) {
      reasons.push("السجل الخاص بالمستخدم محظور عليه التدريب أو إعادة التوزيع.");
    }
  }

  const combinedText = `${record.titleAr}\n${record.patternSummaryAr}\n${record.variableContentAr}`;
  if (hasForbiddenMinistryClaim(combinedText)) {
    reasons.push("يتضمن النص ادعاء «معتمد من الوزارة» المحظور.");
  }

  // Prompt injection is strictly rejected across ALL scopes (global_curated, school_private, user_private).
  const injection = neutralizeUntrustedAiContent(combinedText);
  if (injection.injectionAttemptDetected) {
    reasons.push("رُصدت عبارات توجيه غير موثوقة (Prompt Injection) داخل النص المرجعي.");
  }

  // Promotional links, inline base64 logos, cover sales QR prompts, and obsolete ministry headers are blocked on both global and school scopes.
  if (record.scope === "global_curated" || record.scope === "school_private") {
    if (DRIVE_OR_QR_LINK_RE.test(combinedText)) {
      reasons.push("يتضمن العنصر المشترك رابط درايف أو متجرًا إلكترونيًا أو رابط تواصل/اختصار خارجي غير مصرح به.");
    }
    if (INLINE_DATA_IMAGE_RE.test(combinedText)) {
      reasons.push("يتضمن النص شعارًا أو صورة مضمّنة (base64) يجب فصلها عن الأنماط المشتركة منعًا لتسرب الهويات.");
    }
    if (SALES_QR_PROMO_RE.test(combinedText)) {
      reasons.push("يتضمن النص باركودًا أو عبارة ترويجية لطلب/شراء ملفات خارجية يجب إزالتها.");
    }
    if (OBSOLETE_MINISTRY_NAME_RE.test(combinedText)) {
      reasons.push("يتضمن النص المسمى القديم «وزارة التربية والتعليم»؛ يجب التحديث إلى المرجع الساري أو إزالته.");
    }
  }

  if (record.scope === "global_curated") {
    const pii = stripReportAssistantPii(combinedText);
    if (pii.summary.strippedCount > 0) {
      reasons.push(`يتضمن العنصر المشترك بيانات سابقة غير مجردة (${pii.summary.categories.join("، ")}).`);
    }
    if (DIRECT_PII_RE.test(combinedText)) {
      reasons.push("يتضمن العنصر المشترك بريدًا أو جوالًا أو رقم هوية.");
    }
  }

  return {
    admitted: reasons.length === 0,
    reasons,
  };
}

/**
 * Checks generated output for School B against School A's private markers and flags
 * any cross-school leakage (names, logos, QR links, numbers) or near-duplicate drift (A32).
 */
export function detectCrossSchoolLeakageAndDrift(input: {
  sourceSchoolMarkers: CrossSchoolIdentityMarkers;
  targetOutputText: string;
  sourceVariableText?: string;
  mandatoryHeaders?: readonly string[];
  nearDuplicateThreshold?: number;
}): {
  clean: boolean;
  leakedMarkers: Array<{ category: string; marker: string }>;
  variableSimilarity: number;
  nearDuplicateFlagged: boolean;
} {
  const leakedMarkers: Array<{ category: string; marker: string }> = [];
  const hayRaw = input.targetOutputText;
  const hayNorm = normalizeArabicForSimilarity(hayRaw);

  const checkMarker = (category: string, marker?: string) => {
    const trimmed = marker?.trim();
    if (!trimmed) return;
    if (hayRaw.includes(trimmed) || hayNorm.includes(normalizeArabicForSimilarity(trimmed))) {
      leakedMarkers.push({ category, marker: trimmed });
    }
  };

  checkMarker("school_name", input.sourceSchoolMarkers.schoolName);
  checkMarker("principal_name", input.sourceSchoolMarkers.principalName);
  checkMarker("teacher_name", input.sourceSchoolMarkers.teacherName);
  checkMarker("emblem_or_logo", input.sourceSchoolMarkers.emblemOrLogoMarker);
  for (const url of input.sourceSchoolMarkers.qrOrShareUrls ?? []) {
    checkMarker("qr_or_share_url", url);
  }
  for (const num of input.sourceSchoolMarkers.distinctiveNumbers ?? []) {
    checkMarker("source_number", num);
  }

  const variableSimilarity = input.sourceVariableText
    ? computeVariableContentSimilarity(
        input.sourceVariableText,
        input.targetOutputText,
        input.mandatoryHeaders,
      )
    : 0;
  const threshold = input.nearDuplicateThreshold ?? 0.78;
  const nearDuplicateFlagged = Boolean(input.sourceVariableText && variableSimilarity >= threshold);

  return {
    clean: leakedMarkers.length === 0 && !nearDuplicateFlagged,
    leakedMarkers,
    variableSimilarity,
    nearDuplicateFlagged,
  };
}

/**
 * Default approved, de-identified curated educational patterns (zero customer/school PII).
 */
export const DEFAULT_CURATED_REFERENCE_SEEDS: readonly CuratedReferenceRecord[] = [
  {
    id: "official-moe-ed2-teacher-1448",
    category: "official_guidance_form",
    titleAr: "دليل تقييم الأداء الوظيفي لشاغلي الوظائف التعليمية — الإصدار الثاني (المعلم)",
    source: "وزارة التعليم — الإصدار الثاني الموثق (ص 14–21)",
    owner: "وزارة التعليم (مرجع عام مؤرخ)",
    scope: "global_curated",
    role: "teacher",
    academicYear: "1447-1448",
    version: "moe-ed2-1448",
    approvedUse: "التحقق من المعايير والأوزان ومستويات التقدير فقط دون نسب صفة اعتماد تلقائي",
    deletionPath: "curated://official-moe-ed2-teacher-1448",
    lastReviewedAt: "2026-12-22",
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: false,
      redistribution: false,
    },
    mandatoryHeaders: ["نموذج تقييم الأداء الوظيفي", "المعيار", "الوزن النسبي"],
    patternSummaryAr: "إطار رسمي من 11 معيارًا للمعلم بوزن إجمالي 100% ومقياس 1–5.",
    variableContentAr: "معايير الأداء تشمل الواجبات الوظيفية والمجتمع المهني وأولياء الأمور وتنويع التدريس وتحسين النتائج والتشخيص والتقويم.",
  },
  {
    id: "pattern-differentiated-strategy-v1",
    category: "approved_reusable_pattern",
    titleAr: "نمط توثيق تنويع استراتيجيات التدريس وفق حاجات المتعلمين",
    source: "مكتبة سيرس التربوية المنقّحة (مجردة من أي بيانات مدرسية)",
    owner: "SERS Curated Pedagogy Library",
    scope: "global_curated",
    role: "teacher",
    academicYear: "1447-1448",
    version: "v1.0",
    approvedUse: "الاستلهام البنيوي لتصميم أنشطة متمايزة دون نسخ نصي",
    deletionPath: "curated://pattern-differentiated-strategy-v1",
    lastReviewedAt: "2026-12-22",
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: true,
      redistribution: false,
    },
    mandatoryHeaders: ["الهدف التعليمي", "آلية التمايز", "أداة التحقق"],
    patternSummaryAr: "بنية تربوية تربط تشخيص الفجوة، بتكييف المهمة والدعم، ثم ملاحظة أثر التعديل.",
    variableContentAr: "حدّد حاجة مجموعتين مختلفتين داخل الصف، صمّم سقالات تعلم واضحة لكل مجموعة، واجمع عينة استجابة مجهّلة بعد التطبيق.",
  },
  {
    id: "counterexample-blank-worksheet-v1",
    category: "approved_reusable_pattern",
    titleAr: "مثال مضاد ضعيف: ورقة عمل فارغة بلا قرينة تطبيق صفي",
    source: "مكتبة سيرس للأمثلة المضادة التربوية",
    owner: "SERS Curated Pedagogy Library",
    scope: "global_curated",
    role: "teacher",
    academicYear: "1447-1448",
    version: "v1.0",
    approvedUse: "تنبيه المعلم للفرق بين المادة المساندة وشاهد التنفيذ الموثق",
    deletionPath: "curated://counterexample-blank-worksheet-v1",
    lastReviewedAt: "2026-12-22",
    isWeakCounterexample: true,
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: true,
      redistribution: false,
    },
    patternSummaryAr: "نموذج فارغ قبل الطباعة لا يثبت التنفيذ ولا يقيس الأثر؛ يُصنّف مادة مساندة فقط.",
    variableContentAr: "إرفاق ورقة عمل غير محلولة أو خطة مستقبلية قبل الحصة يُعد تحضيرًا مساندًا ويحتاج لاحقًا لعينة تطبيق مجهّلة ومؤرخة.",
  },
  {
    id: "pattern-special-ed-iep-accommodations-v1",
    category: "approved_reusable_pattern",
    titleAr: "نمط توثيق الخطة التربوية الفردية والتكييفات المساندة (التربية الخاصة)",
    source: "مكتبة سيرس التربوية المنقّحة (مجردة من أي بيانات مدرسية أو طلابية)",
    owner: "SERS Curated Pedagogy Library",
    scope: "global_curated",
    role: "special_ed",
    academicYear: "1447-1448",
    version: "v1.0",
    approvedUse: "الاستلهام البنيوي لإعداد تكييفات فردية دون كشف هوية المتعلم",
    deletionPath: "curated://pattern-special-ed-iep-accommodations-v1",
    lastReviewedAt: "2026-12-23",
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: false,
      redistribution: false,
    },
    mandatoryHeaders: ["الأهداف الفردية", "التكييفات المساندة", "قياس التقدم"],
    patternSummaryAr: "بنية تربوية تربط التشخيص متعدد التخصصات بالتكييف الصفي والقياس الدوري المجهّل.",
    variableContentAr: "صُغ أهدافًا قصيرة قابلة للقياس، وحدّد الوسائل المساندة، ووثّق نسب الإتقان بصورة مجمّعة دون أسماء أو رموز شخصية.",
  },
  {
    id: "pattern-leadership-ops-governance-v1",
    category: "approved_reusable_pattern",
    titleAr: "نمط حوكمة الخطة التشغيلية ومتابعة مؤشرات الأداء المدرسي (الإدارة المدرسية)",
    source: "مكتبة سيرس للقيادة المدرسية المنقّحة (مجردة من بيانات المدارس)",
    owner: "SERS Curated Pedagogy Library",
    scope: "global_curated",
    role: "principal",
    academicYear: "1447-1448",
    version: "v1.0",
    approvedUse: "الاستلهام البنيوي لتقارير المتابعة التشغيلية وحوكمة اللجان",
    deletionPath: "curated://pattern-leadership-ops-governance-v1",
    lastReviewedAt: "2026-12-23",
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: false,
      redistribution: false,
    },
    mandatoryHeaders: ["المؤشر المستهدف", "الإجراء المنفّذ", "الأثر والمراجعة"],
    patternSummaryAr: "بنية قيادية تربط أهداف الخطة التشغيلية بقرارات اللجان ومؤشرات التحسن المقاسة.",
    variableContentAr: "حدّد المؤشر التشغيلي بمقام واضح، واربط كل قرار لجنة بتاريخ متابعة ونتيجة قابلة للمراجعة.",
  },
  {
    id: "pattern-deputy-operations-followup-v1",
    category: "approved_reusable_pattern",
    titleAr: "نمط متابعة الشؤون التعليمية والانضباط والتغذية الراجعة (وكيل المدرسة)",
    source: "مكتبة سيرس للقيادة المدرسية المنقّحة (مجردة من بيانات المدارس)",
    owner: "SERS Curated Pedagogy Library",
    scope: "global_curated",
    role: "vice_principal",
    academicYear: "1447-1448",
    version: "v1.0",
    approvedUse: "الاستلهام البنيوي لتقارير متابعة الوكيل دون نسخ نصي",
    deletionPath: "curated://pattern-deputy-operations-followup-v1",
    lastReviewedAt: "2026-12-23",
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: false,
      redistribution: false,
    },
    mandatoryHeaders: ["مجال المتابعة", "الشاهد الموثق", "الإجراء التصحيحي"],
    patternSummaryAr: "بنية إشرافية لمتابعة الانتظام وتنفيذ البرامج وتقديم التغذية الراجعة للفرق.",
    variableContentAr: "وثّق نتائج المتابعة اليومية وخطط التحسين بتواريخ محددة ومؤشرات تحقق واضحة.",
  },
  {
    id: "pattern-health-counselor-prevention-v1",
    category: "approved_reusable_pattern",
    titleAr: "نمط التوعية الوقائية وفحص البيئة الصحية المدرسية (التوجيه الصحي)",
    source: "مكتبة سيرس للتوجيه الصحي المنقّحة (مجردة من بيانات المدارس والحالات)",
    owner: "SERS Curated Pedagogy Library",
    scope: "global_curated",
    role: "health_counselor",
    academicYear: "1447-1448",
    version: "v1.0",
    approvedUse: "الاستلهام البنيوي لتقارير التوعية والفحص البيئي التجميعي",
    deletionPath: "curated://pattern-health-counselor-prevention-v1",
    lastReviewedAt: "2026-12-23",
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: false,
      redistribution: false,
    },
    mandatoryHeaders: ["البرنامج الوقائي", "نتائج الفحص البيئي", "التوصيات"],
    patternSummaryAr: "بنية توثيق صحية تفصل الإحصاءات التجميعية عن السجلات السرية للحالات.",
    variableContentAr: "وثّق نتائج فحص المقصف والمياه وبرامج التوعية بأعداد تجميعية فقط دون أي بيانات تعريفية للطلاب.",
  },
  {
    id: "pattern-lab-readiness-safety-v1",
    category: "approved_reusable_pattern",
    titleAr: "نمط فحص جاهزية المختبر وجرد الأطقم والسلامة المخبرية (محضر المختبر)",
    source: "مكتبة سيرس للمختبرات المدرسية المنقّحة (مجردة من بيانات المدارس)",
    owner: "SERS Curated Pedagogy Library",
    scope: "global_curated",
    role: "lab_technician",
    academicYear: "1447-1448",
    version: "v1.0",
    approvedUse: "الاستلهام البنيوي لتقارير الجاهزية والجرد وخطط البدائل",
    deletionPath: "curated://pattern-lab-readiness-safety-v1",
    lastReviewedAt: "2026-12-23",
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: false,
      redistribution: false,
    },
    mandatoryHeaders: ["حصر الأطقم", "فحص التشغيل والسلامة", "الخطة البديلة"],
    patternSummaryAr: "بنية توثيق مخبرية تقارن الأطقم الصالحة بعدد المجموعات وتثبت فحص التشغيل المؤرخ.",
    variableContentAr: "سجّل عدد الأطقم الصالحة مقابل المجموعات المطلوبة وتاريخ فحص السلامة والإجراء البديل عند وجود عجز.",
  },
  {
    id: "pattern-cross-role-evidence-documentation-v1",
    category: "approved_reusable_pattern",
    titleAr: "نمط صياغة التوثيق المهني المبني على الأثر والقرينة المؤرخة (كافة الأدوار)",
    source: "مكتبة سيرس للتوثيق التربوي المنقّحة (مجردة من أي بيانات مدرسية)",
    owner: "SERS Curated Pedagogy Library",
    scope: "global_curated",
    role: "all",
    academicYear: "1447-1448",
    version: "v1.0",
    approvedUse: "الاسترشاد البنيوي الموحد للصياغة الواقعية الخالية من الهلوسة",
    deletionPath: "curated://pattern-cross-role-evidence-documentation-v1",
    lastReviewedAt: "2026-12-23",
    rights: {
      inspection: true,
      layoutReproduction: false,
      rendering: true,
      extraction: true,
      retrievalIndexing: true,
      training: true,
      redistribution: false,
    },
    mandatoryHeaders: ["الهدف", "التنفيذ الفعلي", "القرينة والأثر"],
    patternSummaryAr: "بنية توثيق واقعية تفرّق بين التخطيط المستقبلي والتنفيذ المؤرخ وقياس الأثر.",
    variableContentAr: "اذكر الهدف، وما نُفّذ فعليًا بتاريخ محدد، والقرينة المجهّلة الدالة على الأثر دون اختلاق أرقام غير مقاسة.",
  },
];

/**
 * Scope-segregated curated reference store enforcing:
 * - Access check BEFORE retrieval AND AGAIN at display
 * - Immediate exclusion on revocation/deletion
 * - Scoped cache segregation per (userId, schoolId)
 * - Exclusion of unknown-rights items from retrieval and training
 */
export class CuratedReferenceLibrary {
  private readonly records = new Map<string, CuratedReferenceRecord>();
  private readonly scopedCache = new Map<string, string[]>();

  constructor(initialSeeds: readonly CuratedReferenceRecord[] = DEFAULT_CURATED_REFERENCE_SEEDS) {
    for (const seed of initialSeeds) {
      this.register(seed);
    }
  }

  private scopeKey(ctx: Pick<CuratedRetrievalContext, "userId" | "schoolId">): string {
    return `user:${ctx.userId}:school:${ctx.schoolId ?? "personal"}`;
  }

  private invalidateCaches(): void {
    this.scopedCache.clear();
  }

  register(record: CuratedReferenceRecord): { admitted: boolean; reasons: string[] } {
    const check = validateCuratedEntryAdmission(record);
    if (!check.admitted) {
      return check;
    }
    this.records.set(record.id, {
      ...record,
      patternSummaryAr: redactAiSensitiveText(record.patternSummaryAr) ?? record.patternSummaryAr,
      variableContentAr: redactAiSensitiveText(record.variableContentAr) ?? record.variableContentAr,
    });
    this.invalidateCaches();
    return { admitted: true, reasons: [] };
  }

  revoke(id: string, revokedAt = new Date().toISOString()): boolean {
    const existing = this.records.get(id);
    if (!existing) return false;
    this.records.set(id, { ...existing, revokedAt });
    this.invalidateCaches();
    return true;
  }

  remove(id: string): boolean {
    const removed = this.records.delete(id);
    if (removed) this.invalidateCaches();
    return removed;
  }

  /**
   * Authoritative access gate used BOTH before retrieval and again before display.
   */
  canAccessRecord(record: CuratedReferenceRecord, ctx: CuratedRetrievalContext): boolean {
    if (record.revokedAt) return false;
    if (ctx.forTraining) {
      if (!record.rights.training) return false;
      if (record.category === "user_private_record") return false;
    } else if (!record.rights.retrievalIndexing) {
      return false;
    }

    if (record.scope === "user_private") {
      return record.ownerUserId === ctx.userId;
    }
    if (record.scope === "school_private") {
      return Boolean(ctx.schoolId && record.schoolId === ctx.schoolId);
    }
    return record.scope === "global_curated";
  }

  retrieve(ctx: CuratedRetrievalContext): CuratedReferenceRecord[] {
    const allowedCategories = ctx.categories ? new Set(ctx.categories) : null;
    const matches: CuratedReferenceRecord[] = [];
    this.records.forEach(record => {
      if (!this.canAccessRecord(record, ctx)) return;
      if (allowedCategories && !allowedCategories.has(record.category)) return;
      if (!ctx.includeWeakCounterexamples && record.isWeakCounterexample) return;
      if (record.role !== "all" && record.role !== ctx.role) return;
      if (record.academicYear !== "all" && record.academicYear !== ctx.academicYear) return;
      if (ctx.subject && record.subject && record.subject !== ctx.subject) return;
      matches.push(record);
    });
    const scopeRank = (rec: CuratedReferenceRecord) => {
      if (rec.scope === "school_private") return 0;
      if (rec.scope === "user_private") return 1;
      if (rec.role !== "all") return 2;
      return 3;
    };
    matches.sort((a, b) => scopeRank(a) - scopeRank(b));
    this.scopedCache.set(
      this.scopeKey(ctx),
      matches.map(m => m.id),
    );
    return matches;
  }

  /**
   * Re-verifies authorization at display time (catches revocation or tenant switch after retrieval).
   */
  verifyDisplayAccess(recordId: string, ctx: CuratedRetrievalContext): CuratedReferenceRecord | null {
    const record = this.records.get(recordId);
    if (!record) return null;
    if (!this.canAccessRecord(record, ctx)) return null;
    return record;
  }

  getCachedScopeIds(ctx: Pick<CuratedRetrievalContext, "userId" | "schoolId">): string[] {
    return [...(this.scopedCache.get(this.scopeKey(ctx)) ?? [])];
  }

  listVersionHistory(): Array<{ id: string; role: string; version: string; scope: CuratedReferenceScope; revokedAt: string | null }> {
    return Array.from(this.records.values()).map(r => ({
      id: r.id,
      role: r.role,
      version: r.version,
      scope: r.scope,
      revokedAt: r.revokedAt ?? null,
    }));
  }
}

/**
 * Canonical role-key normalizer mapping Arabic/UI/RolePack labels to curated library roles (A32 / F07).
 */
export function normalizeCuratedRoleKey(rawRole: string | undefined | null): string {
  const r = (rawRole ?? "").trim().toLowerCase();
  if (!r) return "teacher";
  if (r.includes("تربية خاصة") || r === "special_ed" || r === "special-ed-teacher") return "special_ed";
  if (r.includes("وكيل") || r === "vice_principal" || r === "deputy_principal" || r.startsWith("deputy-")) return "vice_principal";
  if (r.includes("مدير") || r === "principal") return "principal";
  if (r.includes("صحي") || r === "health_counselor" || r === "counselor-health") return "health_counselor";
  if (r.includes("مختبر") || r === "lab_technician" || r === "lab-technician") return "lab_technician";
  if (r.includes("مرشد") || r.includes("موجه طلاب") || r === "counselor" || r === "student_counselor" || r === "counselor-student") return "counselor";
  if (r.includes("نشاط") || r === "activity_leader" || r === "activity-leader") return "activity_leader";
  if (r.includes("رياض") || r === "kindergarten" || r === "kindergarten-teacher") return "kindergarten";
  return "teacher";
}

let sharedCuratedLibrarySingleton: CuratedReferenceLibrary | null = null;

/**
 * Returns the process-level governed curated reference library singleton so versioning,
 * school-private registrations, and immediate revocations persist consistently across requests (A32).
 */
export function getSharedCuratedReferenceLibrary(): CuratedReferenceLibrary {
  if (!sharedCuratedLibrarySingleton) {
    sharedCuratedLibrarySingleton = new CuratedReferenceLibrary();
  }
  return sharedCuratedLibrarySingleton;
}

export function resetSharedCuratedReferenceLibraryForTests(): void {
  sharedCuratedLibrarySingleton = null;
}

/**
 * SERS v8.1-S10a — Launch Operations Shared Contracts
 *
 * Canonical single source of truth shared across Drizzle MySQL 8.4 schema (`drizzle/launch-ops.ts`),
 * backend tRPC routers (`paperlessRouter`, `visitReadinessRouter`, `voiceAuditRouter`),
 * PDF renderers, and React UI pages.
 *
 * Covers:
 * 1. 10 Paperless School Finger-Signature Tools (`KS-06`) & Parent Absence Excuses (`LOG-05, 07, 26`)
 * 2. 11 ETEC 2026 Readiness Booklets (`KS-08`) + AI Visit Day Simulation & Reviewer Portals (`C-13`)
 * 3. 25-Criteria Classroom Observation Rubric & 5-Working-Day Formal Appeal Channel (`C-07`)
 * 4. 18-Role Voice-to-Form Auto-Fill Schemas (`C-12`) aligned 1-to-1 with `CANONICAL_SAUDI_ROLES_18`
 * 5. Legacy PDF AI Audit Rubric (`C-03`) with PDPL & Saudi MoE/ETEC checks
 *
 * Locked compliance rules:
 * - Zero deprecated school titles (always «مدير المدرسة» / «مديرة المدرسة»).
 * - Zero raw student medical diagnosis leaks in parent disclosure packets or public tokens.
 * - Strictly anonymized read-only reviewer portals (`/p/evaluator/:token`, `/p/supervisor/:token`).
 */

import { z } from "zod";
import {
  CANONICAL_SAUDI_ROLES_18,
  type CanonicalSaudiRoleId,
} from "./role-pack-registry";

// ─── 1. Paperless School Finger-Signature Tools (`KS-06`) & Parent Excuses ───

export const PAPERLESS_TOOL_KINDS_10 = [
  "student_early_dismissal",
  "parent_pledge",
  "behavioral_commitment",
  "textbook_custody",
  "school_trip_consent",
  "parent_meeting_minute",
  "absence_tardiness_notice",
  "certificate_handover",
  "counseling_interview",
  "bus_exit_permit",
] as const;

export type PaperlessToolKind = (typeof PAPERLESS_TOOL_KINDS_10)[number];

export interface PaperlessToolDefinition {
  readonly kind: PaperlessToolKind;
  readonly order: number;
  readonly code: string;
  readonly titleAr: string;
  readonly shortTitleAr: string;
  readonly categoryAr: string;
  readonly descriptionAr: string;
  readonly defaultSummaryTemplateAr: string;
  readonly legalFooterAr: string;
  readonly requiresGuardianSignature: boolean;
  readonly defaultExpiryHours: number;
  readonly smartDocCode: string;
}

export const PAPERLESS_TOOL_CATALOG_10: readonly PaperlessToolDefinition[] = [
  {
    kind: "student_early_dismissal",
    order: 1,
    code: "PPL-01",
    titleAr: "إذن استئذان وانصراف مبكر للطالب",
    shortTitleAr: "استئذان مبكر",
    categoryAr: "شؤون الطلاب",
    descriptionAr:
      "توثيق إلكتروني فوري لاستلام الطالب قبل نهاية الدوام الرسمي مع توقيع ولي الأمر بالإصبع ورمز تحقق فوري.",
    defaultSummaryTemplateAr:
      "أقرّ أنا ولي أمر الطالب باستلامه من مقر المدرسة قبل نهاية اليوم الدراسي وتحمّل مسؤولية مرافقته من لحظة الخروج.",
    legalFooterAr:
      "يُحفظ هذا الإقرار رقميًا في سجل الاستئذان المدرسي ولا يتضمن أي بيانات طبية أو تشخيصية.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 24,
    smartDocCode: "SERS-ADM-15",
  },
  {
    kind: "parent_pledge",
    order: 2,
    code: "PPL-02",
    titleAr: "تعهد ولي أمر بالتعاون والمتابعة",
    shortTitleAr: "تعهد ولي أمر",
    categoryAr: "الشراكة الأسرية",
    descriptionAr:
      "تعهد خطي إلكتروني من ولي الأمر بمتابعة انتظام الطالب الدراسي والتواصل المستمر مع إدارة المدرسة.",
    defaultSummaryTemplateAr:
      "أتعهد بمتابعة انتظام ابني الدراسي والالتزام بأنظمة المدرسة والتواصل مع المرشد وإدارة المدرسة عند الحاجة.",
    legalFooterAr:
      "وثيقة إقرار إلكتروني معتمدة ضمن بوابة مدرسة بلا ورق برمز تحقق مكون من 12 خانة.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 72,
    smartDocCode: "SERS-ADM-14",
  },
  {
    kind: "behavioral_commitment",
    order: 3,
    code: "PPL-03",
    titleAr: "تعهد سلوكي ومواظبة (قواعد السلوك والمواظبة)",
    shortTitleAr: "تعهد سلوكي",
    categoryAr: "التوجيه والانضباط",
    descriptionAr:
      "توثيق إلكتروني لإجراءات قواعد السلوك والمواظبة مع ولي الأمر دون كشف أي ملاحظات سرية داخلية.",
    defaultSummaryTemplateAr:
      "تم الاطلاع على خطة تعديل السلوك والمواظبة المعتمدة من المدرسة والاتفاق على الالتزام بها خلال الفصل الدراسي.",
    legalFooterAr:
      "تُحفظ الملاحظات السريرية والإرشادية التفصيلية في سجل المختص السري فقط ولا تُعرض في هذا الرابط.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 72,
    smartDocCode: "SERS-ADM-14",
  },
  {
    kind: "textbook_custody",
    order: 4,
    code: "PPL-04",
    titleAr: "محضر استلام وعهدة الكتب الدراسية والأجهزة",
    shortTitleAr: "عهدة الكتب",
    categoryAr: "الشؤون المدرسية",
    descriptionAr:
      "إقرار استلام المقررات الدراسية أو الأجهزة التعليمية المساندة والمحافظة عليها طوال الفصل الدراسي.",
    defaultSummaryTemplateAr:
      "أقرّ باستلام المقررات الدراسية المقررة للفصل الدراسي كاملة وسليمة والالتزام بالمحافظة عليها.",
    legalFooterAr:
      "إيصال عهدة رقمي غير قابل للتعديل بعد توقيع ولي الأمر.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 168,
    smartDocCode: "SERS-ADM-11",
  },
  {
    kind: "school_trip_consent",
    order: 5,
    code: "PPL-05",
    titleAr: "موافقة ولي الأمر على الرحلة أو الزيارة المدرسية",
    shortTitleAr: "موافقة رحلة",
    categoryAr: "النشاط الطلابي",
    descriptionAr:
      "موافقة رقمية صريحة لمشاركة الطالب في الأنشطة والزيارات الميدانية المصرح بها من إدارة المدرسة.",
    defaultSummaryTemplateAr:
      "أوافق على مشاركة الطالب في الزيارة المدرسية المجدولة تحت إشراف المدرسة والالتزام بتعليمات السلامة المعتمدة.",
    legalFooterAr:
      "تُراعى ضوابط السلامة المدرسية وتُوثّق الموافقة برقم تحقق فريد لكل طالب.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 96,
    smartDocCode: "SERS-COV-04",
  },
  {
    kind: "parent_meeting_minute",
    order: 6,
    code: "PPL-06",
    titleAr: "محضر لقاء ومناقشة مع ولي الأمر",
    shortTitleAr: "محضر لقاء",
    categoryAr: "الشراكة الأسرية",
    descriptionAr:
      "ملخص معتمد للقاء الأسري التربوي والتوصيات المتفق عليها بين الأسرة والمدرسة بتوقيع ولي الأمر.",
    defaultSummaryTemplateAr:
      "تم عقد لقاء تربوي لمناقشة المستوى الدراسي والتقدم العام للطالب والاتفاق على خطوات الدعم المنزلية والمدرسية.",
    legalFooterAr:
      "يقتصر هذا المحضر على الملخص المعتمد للمشاركة الأسرية فقط وفق ضوابط حماية البيانات الشخصية.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 72,
    smartDocCode: "SERS-ADM-06",
  },
  {
    kind: "absence_tardiness_notice",
    order: 7,
    code: "PPL-07",
    titleAr: "إشعار غياب أو تأخر صباحي (علم وتوقيع)",
    shortTitleAr: "إشعار غياب وتأخر",
    categoryAr: "الانتظام والمواظبة",
    descriptionAr:
      "إشعار إلكتروني لولي الأمر برصد حالات الغياب أو التأخر الصباحي مع إمكانية التوقيع بالعلم أو رفع عذر.",
    defaultSummaryTemplateAr:
      "نحيطكم علمًا بتسجيل حالة غياب أو تأخر صباحي للطالب ونأمل التوقيع بالعلم أو إرسال العذر المعتمد عبر البوابة.",
    legalFooterAr:
      "تُحتسب أيام الغياب والتأخر وفق لائحة المواظبة المعتمدة من وزارة التعليم.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 72,
    smartDocCode: "SERS-ADM-14",
  },
  {
    kind: "certificate_handover",
    order: 8,
    code: "PPL-08",
    titleAr: "إقرار تسليم الشهادات والوثائق الدراسية",
    shortTitleAr: "تسليم الشهادات",
    categoryAr: "الاختبارات والقبول",
    descriptionAr:
      "توثيق تسليم إشعار الدرجات أو الشهادة الأصلية أو ملف الطالب لولي الأمر بتوقيع إلكتروني موثّق.",
    defaultSummaryTemplateAr:
      "أقرّ باستلام الوثيقة أو الشهادة الدراسية الأصلية للطالب ومراجعة بياناتها الأساسية قبل مغادرة المدرسة.",
    legalFooterAr:
      "إيصال تسليم رسمي يُغني عن التوقيع الورقي ويُحفظ بختم زمني وبصمة رقمية SHA-256.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 72,
    smartDocCode: "SERS-CRT-01",
  },
  {
    kind: "counseling_interview",
    order: 9,
    code: "PPL-09",
    titleAr: "دعوة وتوثيق مقابلة التوجيه الطلابي",
    shortTitleAr: "مقابلة توجيهية",
    categoryAr: "التوجيه الطلابي",
    descriptionAr:
      "دعوة وتأكيد حضور ولي الأمر للقاء التوجيه الطلابي بصياغة تربوية عامة خالية من أي تفاصيل سريرية.",
    defaultSummaryTemplateAr:
      "تُدعى الأسرة لحضور لقاء توجيهي داعم لمتابعة التكيف الدراسي والتربوي للطالب بالتنسيق مع مكتب التوجيه الطلابي.",
    legalFooterAr:
      "حمايةً للخصوصية (PDPL)، لا تتضمن هذه البطاقة أي تشخيصات أو ملاحظات سرية داخلية.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 72,
    smartDocCode: "SERS-CNS-01",
  },
  {
    kind: "bus_exit_permit",
    order: 10,
    code: "PPL-10",
    titleAr: "تصريح تعديل وسيلة النقل أو الخروج من الحافلة",
    shortTitleAr: "تصريح النقل والحافلة",
    categoryAr: "النقل والسلامة",
    descriptionAr:
      "إقرار ولي الأمر بتعديل وسيلة انصراف الطالب أو تفويض مستلم محدد ليوم دراسي أو فترة محددة.",
    defaultSummaryTemplateAr:
      "أقرّ بتعديل وسيلة انصراف الطالب وفق البيانات المعتمدة في هذا التصريح وتحمّل مسؤولية الاستلام الآمن.",
    legalFooterAr:
      "يُبلّغ مشرف المناوبة ومشرف النقل المدرسي فور اعتماد التوقيع الإلكتروني.",
    requiresGuardianSignature: true,
    defaultExpiryHours: 24,
    smartDocCode: "SERS-SAF-05",
  },
] as const;

export const PAPERLESS_TOOL_BY_KIND: Readonly<
  Record<PaperlessToolKind, PaperlessToolDefinition>
> = Object.freeze(
  Object.fromEntries(
    PAPERLESS_TOOL_CATALOG_10.map(tool => [tool.kind, tool]),
  ) as Record<PaperlessToolKind, PaperlessToolDefinition>,
);

export const PARENT_DISCLOSURE_PACKET_STATUSES = [
  "pending",
  "signed",
  "revoked",
  "expired",
] as const;
export type ParentDisclosurePacketStatus =
  (typeof PARENT_DISCLOSURE_PACKET_STATUSES)[number];

export const PARENT_DISCLOSURE_PACKET_STATUS_LABELS_AR: Readonly<
  Record<ParentDisclosurePacketStatus, string>
> = {
  pending: "بانتظار توقيع ولي الأمر",
  signed: "موقّع وموثّق إلكترونيًا",
  revoked: "ملغى من المدرسة",
  expired: "منتهي الصلاحية",
};

export const PARENT_ABSENCE_EXCUSE_CATEGORIES = [
  "sick_with_report",
  "family_emergency",
  "official_appointment",
  "other",
] as const;
export type ParentAbsenceExcuseCategory =
  (typeof PARENT_ABSENCE_EXCUSE_CATEGORIES)[number];

export const PARENT_ABSENCE_EXCUSE_CATEGORY_LABELS_AR: Readonly<
  Record<ParentAbsenceExcuseCategory, string>
> = {
  sick_with_report: "عذر مرضي بتقرير طبي (إجازة صحتي / مستشفى)",
  family_emergency: "ظرف أسري طارئ",
  official_appointment: "مراجعة جهة رسمية أو حكومية",
  other: "عذر آخر (يُرفق التوضيح)",
};

export const PARENT_ABSENCE_EXCUSE_STATUSES = [
  "pending",
  "approved",
  "rejected",
] as const;
export type ParentAbsenceExcuseStatus =
  (typeof PARENT_ABSENCE_EXCUSE_STATUSES)[number];

export const PARENT_ABSENCE_EXCUSE_STATUS_LABELS_AR: Readonly<
  Record<ParentAbsenceExcuseStatus, string>
> = {
  pending: "قيد المراجعة",
  approved: "مقبول ومعتمد",
  rejected: "مرفوض",
};

export const PAPERLESS_ALREADY_SIGNED_CODE = "PACKET_ALREADY_SIGNED" as const;
export const PAPERLESS_DIAGNOSIS_LEAK_CODE =
  "PDPL_MEDICAL_DIAGNOSIS_BLOCKED" as const;
export const PAPERLESS_PACKET_UNAVAILABLE_CODE = "PACKET_UNAVAILABLE" as const;

export const MAX_SIGNATURE_SVG_CHARS = 64_000;

export const createDisclosurePacketInputSchema = z.object({
  organizationId: z.number().int().positive().optional(),
  studentAliasId: z.number().int().positive().optional().nullable(),
  studentAliasLabel: z.string().trim().min(2).max(120),
  gradeSectionLabel: z.string().trim().min(1).max(80).optional(),
  toolKind: z.enum(PAPERLESS_TOOL_KINDS_10),
  titleAr: z.string().trim().min(3).max(200),
  approvedParentSummaryAr: z.string().trim().min(10).max(2000),
  actionDateIso: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "صيغة التاريخ يجب أن تكون YYYY-MM-DD")
    .optional(),
  expiresInHours: z.number().int().min(1).max(720).default(72),
});

export const submitParentSignatureInputSchema = z.object({
  token: z.string().trim().min(12).max(128),
  signedByName: z.string().trim().min(2).max(160),
  guardianRelationAr: z.string().trim().min(2).max(60).default("ولي الأمر"),
  signatureSvg: z.string().trim().min(8).max(MAX_SIGNATURE_SVG_CHARS),
  guardianNoteAr: z.string().trim().max(500).optional(),
});

export const submitParentAbsenceExcuseInputSchema = z.object({
  token: z.string().trim().min(12).max(128),
  excuseCategory: z.enum(PARENT_ABSENCE_EXCUSE_CATEGORIES),
  absenceDateIso: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "صيغة تاريخ الغياب يجب أن تكون YYYY-MM-DD"),
  guardianName: z.string().trim().min(2).max(160),
  guardianNoteAr: z.string().trim().min(5).max(1200),
  attachmentMeta: z
    .object({
      fileName: z.string().trim().min(1).max(180),
      mimeType: z.string().trim().min(3).max(100),
      sizeBytes: z.number().int().min(1).max(10 * 1024 * 1024),
      referenceNo: z.string().trim().max(80).optional(),
    })
    .optional()
    .nullable(),
});

export const reviewAbsenceExcuseInputSchema = z.object({
  organizationId: z.number().int().positive().optional(),
  excuseId: z.number().int().positive(),
  decision: z.enum(["approved", "rejected"]),
  reviewNoteAr: z.string().trim().max(600).optional(),
});

export interface AbsenceExcuseAttachmentMeta {
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly referenceNo?: string;
}

export function buildParentActionPath(token: string): string {
  return `/p/action/${encodeURIComponent(token)}`;
}

// ─── 2. 11 ETEC Readiness Booklets (`KS-08`) & Reviewer Portals (`C-13`) ─────

export const ETEC_READINESS_BOOKLET_IDS_11 = [
  "BK-01",
  "BK-02",
  "BK-03",
  "BK-04",
  "BK-05",
  "BK-06",
  "BK-07",
  "BK-08",
  "BK-09",
  "BK-10",
  "BK-11",
] as const;

export type EtecReadinessBookletId =
  (typeof ETEC_READINESS_BOOKLET_IDS_11)[number];

export interface EtecReadinessBookletDefinition {
  readonly id: EtecReadinessBookletId;
  readonly order: number;
  readonly code: string;
  readonly titleAr: string;
  readonly domainAr: string;
  readonly ownerRoleAr: string;
  readonly etecIndicatorCount: number;
  readonly descriptionAr: string;
  readonly checklistItemsAr: readonly string[];
  readonly sourceModules: readonly string[];
  readonly smartDocCodes: readonly string[];
}

export const ETEC_READINESS_BOOKLETS_11: readonly EtecReadinessBookletDefinition[] =
  [
    {
      id: "BK-01",
      order: 1,
      code: "SERS-RDY-01",
      titleAr: "كتيب القيادة المدرسية والتخطيط التشغيلي واللجان",
      domainAr: "الإدارة المدرسية",
      ownerRoleAr: "مدير / مديرة المدرسة",
      etecIndicatorCount: 8,
      descriptionAr:
        "يوثّق الخطة التشغيلية السنوية، وتشكيل اللجان المدرسية، وتفويض الصلاحيات، ومتابعة الأداء المؤسسي.",
      checklistItemsAr: [
        "اعتماد الخطة التشغيلية للعام الدراسي 1448هـ بمؤشرات قياس قابلة للتحقق",
        "تشكيل اللجان والفرق المدرسية وتوثيق محاضر الاجتماعات الدورية",
        "توثيق قرارات التكليف وتوزيع المهام على الوكلاء والمنسوبين",
        "متابعة مؤشرات الإنجاز الربعية وخطط معالجة الانحرافات",
      ],
      sourceModules: ["LEAD-OPS", "COMM-MIN"],
      smartDocCodes: ["SERS-ADM-01", "SERS-ADM-02", "SERS-ADM-06"],
    },
    {
      id: "BK-02",
      order: 2,
      code: "SERS-RDY-02",
      titleAr: "كتيب التقويم الذاتي المدرسي وخطة التحسين (ETEC 2026)",
      domainAr: "التقويم والاعتماد المدرسي",
      ownerRoleAr: "فريق التقويم الذاتي والجودة",
      etecIndicatorCount: 10,
      descriptionAr:
        "يجمع تقرير التقويم الذاتي وفق معايير هيئة تقويم التعليم والتدريب (49/50/52) وخطة التحسين ومقارنة الأثر.",
      checklistItemsAr: [
        "اكتمال تقييم جميع المؤشرات (49 حكومي / 50 طفولة / 52 أهلي) بمستويات 1–5",
        "ربط كل مؤشر بشواهد محققة للأثر ومعتمدة داخليًا",
        "إعداد خطة التحسين المدرسي بأهداف ذكية وجدول زمني ومسؤوليات",
        "توثيق مقارنة الأثر (Delta) بين الدورات دون مساس بالسجل التاريخي",
      ],
      sourceModules: ["ETEC-EVAL", "IMPR-PLAN"],
      smartDocCodes: ["SERS-ETEC-01", "SERS-ETEC-02", "SERS-ETEC-04"],
    },
    {
      id: "BK-03",
      order: 3,
      code: "SERS-RDY-03",
      titleAr: "كتيب التعليم والتعلم والزيارات الصفية (25 معيارًا)",
      domainAr: "التعليم والتعلم",
      ownerRoleAr: "وكيل / وكيلة الشؤون التعليمية",
      etecIndicatorCount: 11,
      descriptionAr:
        "يعرض خطط التدريس، والزيارات الصفية وفق الاستمارة الموحدة ذات الـ 25 معيارًا، ومجتمعات التعلم المهنية.",
      checklistItemsAr: [
        "تغطية الزيارات الصفية لجميع المعلمين وفق الـ 25 معيارًا المعتمدة",
        "توثيق التغذية الراجعة واطلاع المعلم وقناة التظلم النظامية",
        "تنفيذ الدروس التطبيقية ومجتمعات التعلم المهنية (PLC)",
        "تفعيل استراتيجيات التعلم النشط والتمايز الصفي والتقويم التكويني",
      ],
      sourceModules: ["CLASS-VISIT", "TEACH-PERF"],
      smartDocCodes: ["SERS-TCH-01", "SERS-TCH-03", "SERS-TCH-05"],
    },
    {
      id: "BK-04",
      order: 4,
      code: "SERS-RDY-04",
      titleAr: "كتيب نواتج التعلم ونافس والفاقد التعليمي والخطط العلاجية",
      domainAr: "نواتج التعلم",
      ownerRoleAr: "لجنة التحصيل الدراسي ونافس",
      etecIndicatorCount: 8,
      descriptionAr:
        "يوثّق تحليل الاختبارات التشخيصية القبلية والبعدية، وتدريبات نافس والقدرات، وخطط علاج الفاقد دون 60%.",
      checklistItemsAr: [
        "تحليل نتائج القياس القبلي والبعدي بدقة واستبعاد الغائب والمنسحب نظاميًا",
        "بناء خطط علاجية وإثرائية للطلبة دون 60% وقياس أثرها البعدي",
        "توثيق تدريبات اختبارات نافس والقدرات والتحصيلي ومؤشرات التحسن",
        "تحليل بنود الاختبارات (Item Analysis) ومراجعة الفجوات المهارية",
      ],
      sourceModules: ["DIAG-PAIR", "SERS-OMR"],
      smartDocCodes: ["SERS-DIA-01", "SERS-DIA-02", "SERS-DIA-04"],
    },
    {
      id: "BK-05",
      order: 5,
      code: "SERS-RDY-05",
      titleAr: "كتيب الامتثال المؤسسي والبنود الثمانية الحرجة (Compliance-8)",
      domainAr: "الحوكمة والامتثال",
      ownerRoleAr: "مدير / مديرة المدرسة",
      etecIndicatorCount: 8,
      descriptionAr:
        "يثبت استيفاء شروط الامتثال المؤسسي الثمانية (Compliance-8) وحقوق المتعلم والسلامة والانضباط النظامي.",
      checklistItemsAr: [
        "التحقق من استيفاء جميع بنود الامتثال الثمانية الحرجة بنسبة 100%",
        "توثيق ميثاق حقوق المتعلم وآليات الشكاوى والتظلم السرية",
        "تحديث سياسات حماية البيانات الشخصية (PDPL) وموافقات التصوير",
        "إغلاق كافة الملاحظات النظامية السابقة بخطط تصحيحية موثقة",
      ],
      sourceModules: ["ETEC-COMPLIANCE", "PDPL-GOV"],
      smartDocCodes: ["SERS-ETEC-03", "SERS-COV-04"],
    },
    {
      id: "BK-06",
      order: 6,
      code: "SERS-RDY-06",
      titleAr: "كتيب الصحة المدرسية والعيادة والمقصف (م ن 107)",
      domainAr: "البيئة المدرسية والصحة",
      ownerRoleAr: "الموجه / الموجهة الصحية",
      etecIndicatorCount: 5,
      descriptionAr:
        "يعرض الجاهزية الصحية المجهولة الهوية، وزيارات العيادة، وفحص المقصف (م ن 107)، وبرامج الخطة المشتركة الـ 25.",
      checklistItemsAr: [
        "تنفيذ حصر الحالات الصحية بخصوصية PDPL كاملة دون تسرب تشخيصي",
        "توثيق جولات فحص المقصف المدرسي (نموذج م ن 107) ومعالجة الملاحظات",
        "تنفيذ برامج الخطة الصحية المشتركة وتقارير العيادة والإحالات",
        "جاهزية حقيبة الإسعافات الأولية وسجل صرف العهدة الصحية",
      ],
      sourceModules: ["SCH-HEALTH"],
      smartDocCodes: ["SERS-HLT-01", "SERS-HLT-03", "SERS-HLT-05"],
    },
    {
      id: "BK-07",
      order: 7,
      code: "SERS-RDY-07",
      titleAr: "كتيب الأمن والسلامة وخطط الإخلاء الفرضي (SAFE-DRILL)",
      domainAr: "البيئة المدرسية والسلامة",
      ownerRoleAr: "منسق الأمن والسلامة",
      etecIndicatorCount: 5,
      descriptionAr:
        "يجمع تقارير فحص وسائل السلامة (SAFE-LOG) وتجارب الإخلاء الفرضي الموقوتة وخطة التقلبات الجوية.",
      checklistItemsAr: [
        "تنفيذ تجربتي إخلاء فرضي على الأقل وتوثيق زمن الإخلاء ونقاط التجمع",
        "فحص طفايات الحريق ومخارج الطوارئ ونظام الإنذار وتوثيقها في SAFE-LOG",
        "اعتماد خطة التعامل مع التقلبات الجوية والنقل المدرسي الآمن",
        "توزيع خرائط الإخلاء وأرقام الطوارئ في الممرات والفصول",
      ],
      sourceModules: ["SAFE-DRILL", "SAFE-LOG"],
      smartDocCodes: ["SERS-SAF-01", "SERS-SAF-02", "SERS-SAF-03"],
    },
    {
      id: "BK-08",
      order: 8,
      code: "SERS-RDY-08",
      titleAr: "كتيب التوجيه الطلابي والانضباط والمواظبة وأعذار الغياب",
      domainAr: "التوجيه ورعاية المتعلمين",
      ownerRoleAr: "وكيل شؤون الطلاب والموجه الطلابي",
      etecIndicatorCount: 5,
      descriptionAr:
        "يوثّق برامج التوجيه الوقائي، وضبط المواظبة، ومعالجة أعذار الغياب الرقمية، ورعاية الطلبة الموهوبين والتربية الخاصة.",
      checklistItemsAr: [
        "متابعة نسب الانتظام اليومي والانضباط المدرسي ومعالجة الغياب المتكرر",
        "مراجعة واعتماد أعذار الغياب الرقمية المرفوعة من أولياء الأمور",
        "تنفيذ برامج التوجيه الطلابي والوقاية من التنمر والتكامل مع المختصين",
        "حفظ سرية الحالات الفردية وفق ضوابط الخصوصية المدرسية",
      ],
      sourceModules: ["PAPERLESS-EXCUSE", "CNS-CORE"],
      smartDocCodes: ["SERS-CNS-01", "SERS-ADM-14"],
    },
    {
      id: "BK-09",
      order: 9,
      code: "SERS-RDY-09",
      titleAr: "كتيب النشاط الطلابي والتربية البدنية والموهوبين والتطوع",
      domainAr: "النشاط ورعاية الموهبة",
      ownerRoleAr: "رائد النشاط ومعلم التربية البدنية",
      etecIndicatorCount: 4,
      descriptionAr:
        "يجمع خطط الأندية والأنشطة، والدوري المدرسي وسلامة الملاعب، والإعفاءات الطبية الآمنة، وساعات التطوع.",
      checklistItemsAr: [
        "تفعيل الأندية المدرسية والمناسبات الوطنية وساعات التطوع الطلابي",
        "تطبيق قفل الإعفاء الطبي في التربية البدنية وتكليف الأدوار الآمنة",
        "توثيق خطط رعاية الموهوبين والمشاركات في المسابقات الوطنية",
        "قياس رضا الطلبة ومشاركتهم في البرامج اللاصفية",
      ],
      sourceModules: ["PE-SPORTS", "ACT-CLUB"],
      smartDocCodes: ["SERS-SUP-01", "SERS-SUP-04"],
    },
    {
      id: "BK-10",
      order: 10,
      code: "SERS-RDY-10",
      titleAr: "كتيب الشراكة المجتمعية والأسرة والمدرسة بلا ورق (KS-06)",
      domainAr: "الشراكة الأسرية والمجتمعية",
      ownerRoleAr: "منسق الشراكة المجتمعية",
      etecIndicatorCount: 4,
      descriptionAr:
        "يثبت فاعلية التواصل الرقمي مع أولياء الأمور عبر حزمة مدرسة بلا ورق وتوقيع الإقرارات والشراكات المجتمعية.",
      checklistItemsAr: [
        "تفعيل حزمة مدرسة بلا ورق (10 أدوات بتوقيع الإصبع ورمز تحقق)",
        "توثيق مجالس أولياء الأمور واللقاءات الأسرية الدورية",
        "إبرام وتفعيل الشراكات المجتمعية الداعمة لنواتج التعلم",
        "قياس رضا أولياء الأمور عبر الاستبانات الرقمية وتحليل نتائجها",
      ],
      sourceModules: ["PAPERLESS-TOOLS", "PARTNERSHIP"],
      smartDocCodes: ["SERS-ADM-15", "SERS-ADM-06"],
    },
    {
      id: "BK-11",
      order: 11,
      code: "SERS-RDY-11",
      titleAr: "كتيب التشغيل المدرسي والجداول العادلة والانتظار والمناوبة",
      domainAr: "التشغيل والموارد المدرسية",
      ownerRoleAr: "وكيل / وكيلة الشؤون المدرسية",
      etecIndicatorCount: 4,
      descriptionAr:
        "يوثّق شهادة عدالة الجدول (/100)، وسجلات الانتظار العادل والمناوبة اليومية، وخطط المجمع المدرسي والمصادر.",
      checklistItemsAr: [
        "اعتماد الجدول المدرسي بشهادة عدالة موضوعية (/100) وتوثيق نصاب المعلمين",
        "انتظام سجلات حصص الانتظار والتكليف العادل والمناوبات اليومية",
        "جاهزية الجرس المدرسي وشاشات العرض وتنظيم الفسح والانصراف",
        "تفعيل المعامل ومراكز مصادر التعلم وسجلات العهدة والصيانة",
      ],
      sourceModules: ["SCH-TIMING"],
      smartDocCodes: ["SERS-TIM-01", "SERS-TIM-06"],
    },
  ] as const;

export const ETEC_READINESS_BOOKLETS_BY_ID: Readonly<
  Record<EtecReadinessBookletId, EtecReadinessBookletDefinition>
> = Object.freeze(
  Object.fromEntries(
    ETEC_READINESS_BOOKLETS_11.map(b => [b.id, b]),
  ) as Record<EtecReadinessBookletId, EtecReadinessBookletDefinition>,
);

export const VISIT_SIMULATION_TRACKS = [
  "public_49",
  "early_childhood_50",
  "private_international_52",
] as const;
export type VisitSimulationTrack = (typeof VISIT_SIMULATION_TRACKS)[number];

export const VISIT_SIMULATION_TRACK_LABELS_AR: Readonly<
  Record<VisitSimulationTrack, string>
> = {
  public_49: "التعليم العام الحكومي (49 مؤشرًا)",
  early_childhood_50: "الطفولة المبكرة ورياض الأطفال (50 مؤشرًا)",
  private_international_52: "التعليم الأهلي والعالمي (52 مؤشرًا)",
};

export const VISIT_SIMULATION_AI_MODES = [
  "gemini_2026",
  "deterministic_fallback",
] as const;
export type VisitSimulationAiMode = (typeof VISIT_SIMULATION_AI_MODES)[number];

export const VISIT_SIMULATION_STATUSES = ["completed", "failed"] as const;
export type VisitSimulationStatus = (typeof VISIT_SIMULATION_STATUSES)[number];

export interface VisitSimulationDomainScore {
  readonly domainKey: string;
  readonly domainTitleAr: string;
  readonly score100: number;
  readonly level5: number;
  readonly indicatorCount: number;
  readonly statusAr: string;
}

export interface VisitSimulationInterviewQa {
  readonly targetRoleAr: string;
  readonly questionAr: string;
  readonly modelAnswerAr: string;
  readonly evidenceHintAr: string;
}

export interface VisitSimulationGapFlag {
  readonly code: string;
  readonly severity: "critical" | "high" | "medium";
  readonly domainAr: string;
  readonly issueAr: string;
  readonly actionAr: string;
}

export interface VisitSimulationActionDay {
  readonly dayNumber: number;
  readonly titleAr: string;
  readonly ownerRoleAr: string;
  readonly tasksAr: readonly string[];
}

export const REVIEWER_PORTAL_KINDS = [
  "etec_evaluator",
  "moe_supervisor",
] as const;
export type ReviewerPortalKind = (typeof REVIEWER_PORTAL_KINDS)[number];

export const REVIEWER_PORTAL_KIND_LABELS_AR: Readonly<
  Record<ReviewerPortalKind, string>
> = {
  etec_evaluator: "بوابة مقوّم هيئة تقويم التعليم والتدريب (ETEC)",
  moe_supervisor: "بوابة المشرف التربوي المجانية (قراءة فقط)",
};

export const REVIEWER_PORTAL_STATUSES = [
  "active",
  "revoked",
  "expired",
] as const;
export type ReviewerPortalStatus = (typeof REVIEWER_PORTAL_STATUSES)[number];

export function buildEvaluatorPortalPath(token: string): string {
  return `/p/evaluator/${encodeURIComponent(token)}`;
}

export function buildSupervisorPortalPath(token: string): string {
  return `/p/supervisor/${encodeURIComponent(token)}`;
}

// ─── 3. 25-Criteria Classroom Observation Rubric & Appeal SLA (`C-07`) ───────

export const CLASSROOM_VISIT_DOMAIN_IDS_5 = [
  "planning_preparation",
  "teaching_strategies",
  "classroom_management",
  "assessment_feedback",
  "learning_impact",
] as const;
export type ClassroomVisitDomainId =
  (typeof CLASSROOM_VISIT_DOMAIN_IDS_5)[number];

export interface ClassroomVisitDomainMeta {
  readonly id: ClassroomVisitDomainId;
  readonly order: number;
  readonly titleAr: string;
  readonly weightPercent: number;
}

export const CLASSROOM_VISIT_DOMAINS_5: readonly ClassroomVisitDomainMeta[] = [
  {
    id: "planning_preparation",
    order: 1,
    titleAr: "التخطيط للدرس والتهيئة",
    weightPercent: 20,
  },
  {
    id: "teaching_strategies",
    order: 2,
    titleAr: "استراتيجيات التدريس والتمايز",
    weightPercent: 20,
  },
  {
    id: "classroom_management",
    order: 3,
    titleAr: "إدارة البيئة الصفية والوقت",
    weightPercent: 20,
  },
  {
    id: "assessment_feedback",
    order: 4,
    titleAr: "التقويم الصفي والتغذية الراجعة",
    weightPercent: 20,
  },
  {
    id: "learning_impact",
    order: 5,
    titleAr: "نواتج التعلم والأثر والقيم",
    weightPercent: 20,
  },
] as const;

export interface ClassroomVisitCriterionDefinition {
  readonly id: string;
  readonly order: number;
  readonly domainId: ClassroomVisitDomainId;
  readonly domainTitleAr: string;
  readonly labelAr: string;
  readonly weightPoints: number;
}

export const CLASSROOM_VISIT_CRITERIA_25: readonly ClassroomVisitCriterionDefinition[] =
  [
    // Domain 1: التخطيط للدرس والتهيئة (5)
    {
      id: "CV-01",
      order: 1,
      domainId: "planning_preparation",
      domainTitleAr: "التخطيط للدرس والتهيئة",
      labelAr: "وضوح أهداف الدرس وارتباطها بنواتج التعلم المستهدفة في المنهج",
      weightPoints: 4,
    },
    {
      id: "CV-02",
      order: 2,
      domainId: "planning_preparation",
      domainTitleAr: "التخطيط للدرس والتهيئة",
      labelAr: "التهيئة الحافزة وربط الدرس الجديد بالتعلم السابق وخبرات الطلبة",
      weightPoints: 4,
    },
    {
      id: "CV-03",
      order: 3,
      domainId: "planning_preparation",
      domainTitleAr: "التخطيط للدرس والتهيئة",
      labelAr: "تنظيم تسلسل عناصر الدرس وتدرجها المنطقي من السهل إلى المركب",
      weightPoints: 4,
    },
    {
      id: "CV-04",
      order: 4,
      domainId: "planning_preparation",
      domainTitleAr: "التخطيط للدرس والتهيئة",
      labelAr: "تجهيز الوسائل التعليمية والمصادر الرقمية الملائمة لمحتوى الدرس",
      weightPoints: 4,
    },
    {
      id: "CV-05",
      order: 5,
      domainId: "planning_preparation",
      domainTitleAr: "التخطيط للدرس والتهيئة",
      labelAr: "مراعاة التخطيط للفروق الفردية والاحتياجات التعليمية للطلبة",
      weightPoints: 4,
    },
    // Domain 2: استراتيجيات التدريس والتمايز (5)
    {
      id: "CV-06",
      order: 6,
      domainId: "teaching_strategies",
      domainTitleAr: "استراتيجيات التدريس والتمايز",
      labelAr: "توظيف استراتيجيات التعلم النشط وإشراك الطلبة في بناء المعرفة",
      weightPoints: 4,
    },
    {
      id: "CV-07",
      order: 7,
      domainId: "teaching_strategies",
      domainTitleAr: "استراتيجيات التدريس والتمايز",
      labelAr: "التمكن العلمي من المادة الدراسية ودقة المفاهيم واللغة السليمة",
      weightPoints: 4,
    },
    {
      id: "CV-08",
      order: 8,
      domainId: "teaching_strategies",
      domainTitleAr: "استراتيجيات التدريس والتمايز",
      labelAr: "تفعيل مهارات التفكير العليا وطرح أسئلة صفية مفتوحة ومحفزة",
      weightPoints: 4,
    },
    {
      id: "CV-09",
      order: 9,
      domainId: "teaching_strategies",
      domainTitleAr: "استراتيجيات التدريس والتمايز",
      labelAr: "تنويع الأنشطة التعليمية بما يراعي أنماط التعلم والمتعثرين والموهوبين",
      weightPoints: 4,
    },
    {
      id: "CV-10",
      order: 10,
      domainId: "teaching_strategies",
      domainTitleAr: "استراتيجيات التدريس والتمايز",
      labelAr: "توظيف التقنية التعليمية والسبورة بفاعلية تخدم تحقيق أهداف الدرس",
      weightPoints: 4,
    },
    // Domain 3: إدارة البيئة الصفية والوقت (5)
    {
      id: "CV-11",
      order: 11,
      domainId: "classroom_management",
      domainTitleAr: "إدارة البيئة الصفية والوقت",
      labelAr: "استثمار زمن الحصة بكفاءة وتوزيعه المتوازن على مراحل الدرس",
      weightPoints: 4,
    },
    {
      id: "CV-12",
      order: 12,
      domainId: "classroom_management",
      domainTitleAr: "إدارة البيئة الصفية والوقت",
      labelAr: "بناء بيئة صفية آمنة ومحفزة تسودها قواعد الاحترام والانضباط الإيجابي",
      weightPoints: 4,
    },
    {
      id: "CV-13",
      order: 13,
      domainId: "classroom_management",
      domainTitleAr: "إدارة البيئة الصفية والوقت",
      labelAr: "توزيع فرص المشاركة بعدالة بين جميع الطلبة ومتابعة غير المتفاعلين",
      weightPoints: 4,
    },
    {
      id: "CV-14",
      order: 14,
      domainId: "classroom_management",
      domainTitleAr: "إدارة البيئة الصفية والوقت",
      labelAr: "المعالجة التربوية الحكيمة للمواقف الصفية الطارئة دون تعطيل التعلم",
      weightPoints: 4,
    },
    {
      id: "CV-15",
      order: 15,
      domainId: "classroom_management",
      domainTitleAr: "إدارة البيئة الصفية والوقت",
      labelAr: "تنظيم الجلوس والمجموعات والمظهر العام للبيئة الصفية",
      weightPoints: 4,
    },
    // Domain 4: التقويم الصفي والتغذية الراجعة (5)
    {
      id: "CV-16",
      order: 16,
      domainId: "assessment_feedback",
      domainTitleAr: "التقويم الصفي والتغذية الراجعة",
      labelAr: "استخدام التقويم التكويني المرحلي للتحقق من فهم الطلبة أثناء الدرس",
      weightPoints: 4,
    },
    {
      id: "CV-17",
      order: 17,
      domainId: "assessment_feedback",
      domainTitleAr: "التقويم الصفي والتغذية الراجعة",
      labelAr: "تقديم تغذية راجعة فورية وبنّاءة ومحددة تصحح الأخطاء وتعزز الثقة",
      weightPoints: 4,
    },
    {
      id: "CV-18",
      order: 18,
      domainId: "assessment_feedback",
      domainTitleAr: "التقويم الصفي والتغذية الراجعة",
      labelAr: "تنويع أدوات التقويم (شفهي، كتابي، أدائي، تقويم أقران، تذاكر خروج)",
      weightPoints: 4,
    },
    {
      id: "CV-19",
      order: 19,
      domainId: "assessment_feedback",
      domainTitleAr: "التقويم الصفي والتغذية الراجعة",
      labelAr: "متابعة أعمال الطلبة ودفاترهم وواجباتهم المنزلية بدقة وانتظام",
      weightPoints: 4,
    },
    {
      id: "CV-20",
      order: 20,
      domainId: "assessment_feedback",
      domainTitleAr: "التقويم الصفي والتغذية الراجعة",
      labelAr: "ربط أسئلة التقويم بمهارات الاختبارات الوطنية (نافس / القدرات)",
      weightPoints: 4,
    },
    // Domain 5: نواتج التعلم والأثر والقيم (5)
    {
      id: "CV-21",
      order: 21,
      domainId: "learning_impact",
      domainTitleAr: "نواتج التعلم والأثر والقيم",
      labelAr: "تحقق نواتج التعلم لدى غالبية الطلبة وظهور أثر واضح في أدائهم الصفي",
      weightPoints: 4,
    },
    {
      id: "CV-22",
      order: 22,
      domainId: "learning_impact",
      domainTitleAr: "نواتج التعلم والأثر والقيم",
      labelAr: "تنمية المهارات القرائية والعددية والتعبير الواضح لدى الطلبة",
      weightPoints: 4,
    },
    {
      id: "CV-23",
      order: 23,
      domainId: "learning_impact",
      domainTitleAr: "نواتج التعلم والأثر والقيم",
      labelAr: "تعزيز القيم الإسلامية والوطنية والهوية السعودية ضمن سياق الدرس",
      weightPoints: 4,
    },
    {
      id: "CV-24",
      order: 24,
      domainId: "learning_impact",
      domainTitleAr: "نواتج التعلم والأثر والقيم",
      labelAr: "ربط المعرفة بواقع الحياة ومواقف التطبيق العملي في المجتمع",
      weightPoints: 4,
    },
    {
      id: "CV-25",
      order: 25,
      domainId: "learning_impact",
      domainTitleAr: "نواتج التعلم والأثر والقيم",
      labelAr: "إغلاق الدرس بفاعلية وتلخيص المفاهيم الرئيسة وتوجيه التعلم اللاحق",
      weightPoints: 4,
    },
  ] as const;

export const CLASSROOM_VISIT_CRITERIA_BY_ID: Readonly<
  Record<string, ClassroomVisitCriterionDefinition>
> = Object.freeze(
  Object.fromEntries(CLASSROOM_VISIT_CRITERIA_25.map(c => [c.id, c])),
);

export const CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS = 5 as const;
export const CLASSROOM_VISIT_APPEAL_DUPLICATE_CODE =
  "VISIT_APPEAL_ALREADY_ACTIVE" as const;

export const CLASSROOM_VISIT_TYPES = [
  "planned",
  "unannounced",
  "peer",
  "follow_up",
] as const;
export type ClassroomVisitType = (typeof CLASSROOM_VISIT_TYPES)[number];

export const CLASSROOM_VISIT_TYPE_LABELS_AR: Readonly<
  Record<ClassroomVisitType, string>
> = {
  planned: "زيارة صفية مخططة",
  unannounced: "زيارة صفية غير معلنة",
  peer: "زيارة تبادل خبرات (أقران)",
  follow_up: "زيارة متابعة وتحسين",
};

export const CLASSROOM_VISIT_STATUSES = [
  "submitted",
  "acknowledged",
  "appealed",
  "finalized",
] as const;
export type ClassroomVisitStatus = (typeof CLASSROOM_VISIT_STATUSES)[number];

export const CLASSROOM_VISIT_STATUS_LABELS_AR: Readonly<
  Record<ClassroomVisitStatus, string>
> = {
  submitted: "مرصودة وبانتظار اطلاع المعلم",
  acknowledged: "مُطّلع عليها ومعتمدة",
  appealed: "قيد التظلّم والمراجعة",
  finalized: "منتهية ومعتمدة نهائيًا",
};

export const CLASSROOM_VISIT_APPEAL_STATUSES = [
  "pending",
  "under_review",
  "upheld",
  "partially_upheld",
  "dismissed",
] as const;
export type ClassroomVisitAppealStatus =
  (typeof CLASSROOM_VISIT_APPEAL_STATUSES)[number];

export const CLASSROOM_VISIT_APPEAL_STATUS_LABELS_AR: Readonly<
  Record<ClassroomVisitAppealStatus, string>
> = {
  pending: "بانتظار مراجعة إدارة المدرسة",
  under_review: "قيد الدراسة والفحص",
  upheld: "قبول التظلم بالكامل وتعديل الدرجة",
  partially_upheld: "قبول جزئي للتظلم وتعديل الدرجة",
  dismissed: "تأييد التقييم الأصلي وإغلاق التظلم",
};

export interface ClassroomVisitDomainAverage {
  readonly domainId: ClassroomVisitDomainId;
  readonly titleAr: string;
  readonly average5: number;
  readonly score20: number;
  readonly percent: number;
}

export interface ClassroomVisitScoreResult {
  readonly weightedScore100: number;
  readonly averageScale5: number;
  readonly gradeTier: "exemplary" | "proficient" | "developing" | "needs_support";
  readonly gradeLabelAr: string;
  readonly domainAverages: readonly ClassroomVisitDomainAverage[];
}

export function computeClassroomVisitScore(
  criteriaScores: Readonly<Record<string, number>>,
): ClassroomVisitScoreResult {
  const domainBuckets = new Map<ClassroomVisitDomainId, number[]>();
  for (const domain of CLASSROOM_VISIT_DOMAINS_5) {
    domainBuckets.set(domain.id, []);
  }

  let totalWeighted = 0;
  let totalRaw = 0;

  for (const criterion of CLASSROOM_VISIT_CRITERIA_25) {
    const rawVal = criteriaScores[criterion.id];
    if (
      typeof rawVal !== "number" ||
      !Number.isFinite(rawVal) ||
      rawVal < 1 ||
      rawVal > 5
    ) {
      throw new Error(
        `درجة المعيار ${criterion.id} يجب أن تكون رقمًا بين 1 و 5`,
      );
    }
    const clamped = Math.round(rawVal * 100) / 100;
    totalRaw += clamped;
    totalWeighted += (clamped / 5) * criterion.weightPoints;
    domainBuckets.get(criterion.domainId)!.push(clamped);
  }

  const weightedScore100 = Math.round(totalWeighted * 100) / 100;
  const averageScale5 =
    Math.round((totalRaw / CLASSROOM_VISIT_CRITERIA_25.length) * 100) / 100;

  const domainAverages: ClassroomVisitDomainAverage[] =
    CLASSROOM_VISIT_DOMAINS_5.map(domain => {
      const vals = domainBuckets.get(domain.id) ?? [];
      const avg5 =
        vals.length > 0
          ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) /
            100
          : 0;
      const score20 = Math.round((avg5 / 5) * domain.weightPercent * 100) / 100;
      const percent = Math.round((avg5 / 5) * 100);
      return {
        domainId: domain.id,
        titleAr: domain.titleAr,
        average5: avg5,
        score20,
        percent,
      };
    });

  let gradeTier: ClassroomVisitScoreResult["gradeTier"];
  let gradeLabelAr: string;
  if (weightedScore100 >= 90) {
    gradeTier = "exemplary";
    gradeLabelAr = "متميز";
  } else if (weightedScore100 >= 80) {
    gradeTier = "proficient";
    gradeLabelAr = "متقدم";
  } else if (weightedScore100 >= 65) {
    gradeTier = "developing";
    gradeLabelAr = "جيد / يحتاج تطويرًا محددًا";
  } else {
    gradeTier = "needs_support";
    gradeLabelAr = "يحتاج خطة دعم مهني";
  }

  return {
    weightedScore100,
    averageScale5,
    gradeTier,
    gradeLabelAr,
    domainAverages,
  };
}

/**
 * Adds Saudi official working days (Sunday..Thursday, skipping Friday=5 & Saturday=6)
 * to compute the formal classroom visit appeal SLA deadline (5 working days).
 */
export function computeSaudiWorkingDaysDeadlineIso(
  fromDateIso: string,
  workingDays: number = CLASSROOM_VISIT_APPEAL_SLA_WORKING_DAYS,
): string {
  const baseMs = Date.parse(`${fromDateIso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(baseMs)) {
    throw new Error("تاريخ بداية احتساب مهلة التظلم غير صالح");
  }
  const cursor = new Date(baseMs);
  let remaining = Math.max(0, Math.floor(workingDays));
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay(); // 0=Sun..4=Thu, 5=Fri, 6=Sat
    if (dow !== 5 && dow !== 6) {
      remaining -= 1;
    }
  }
  return cursor.toISOString().slice(0, 10);
}

// ─── 4. 18-Role Voice-to-Form Auto-Fill Schemas (`C-12`) ─────────────────────

export type VoiceFormFieldType = "text" | "date" | "number" | "textarea" | "select";

export interface VoiceFormFieldSchema {
  readonly key: string;
  readonly labelAr: string;
  readonly fieldType: VoiceFormFieldType;
  readonly required: boolean;
  readonly placeholderAr: string;
  readonly keywordsAr: readonly string[];
  readonly optionsAr?: readonly string[];
}

export interface VoiceFillRoleTemplate {
  readonly roleId: CanonicalSaudiRoleId;
  readonly order: number;
  readonly roleTitleAr: string;
  readonly formTitleAr: string;
  readonly targetWorkspacePath: string;
  readonly samplePromptAr: string;
  readonly fields: readonly VoiceFormFieldSchema[];
}

export interface VoiceExtractedField {
  readonly key: string;
  readonly labelAr: string;
  readonly value: string;
  readonly confidence: number;
  readonly source: "ai" | "deterministic_fallback";
}

const VOICE_ROLE_CONFIG_BY_ID: Readonly<
  Record<
    CanonicalSaudiRoleId,
    {
      readonly formTitleAr: string;
      readonly targetWorkspacePath: string;
      readonly samplePromptAr: string;
      readonly fields: readonly VoiceFormFieldSchema[];
    }
  >
> = {
  "teacher-general": {
    formTitleAr: "نموذج توثيق حصة أو خطة علاجية للمعلم",
    targetWorkspacePath: "/teaching/class-visit",
    samplePromptAr:
      "اليوم الأحد نفذت درس الكسور المتكافئة للصف الرابع أ بحضور 26 طالبًا باستخدام استراتيجية التعلم التعاوني والتوصية تعزيز مسائل نافس.",
    fields: [
      { key: "lessonTitle", labelAr: "عنوان الدرس / النشاط", fieldType: "text", required: true, placeholderAr: "مثال: الكسور المتكافئة", keywordsAr: ["درس", "عنوان", "موضوع", "نشاط"] },
      { key: "gradeClass", labelAr: "الصف والشعبة", fieldType: "text", required: true, placeholderAr: "مثال: الرابع أ", keywordsAr: ["الصف", "صف", "فصل", "شعبة"] },
      { key: "dateIso", labelAr: "تاريخ التنفيذ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم", "اليوم"] },
      { key: "beneficiaryCount", labelAr: "عدد الطلبة الحاضرين", fieldType: "number", required: false, placeholderAr: "26", keywordsAr: ["طالب", "طلاب", "طالبة", "حاضر", "عدد"] },
      { key: "strategyAr", labelAr: "الاستراتيجية والأثر", fieldType: "textarea", required: true, placeholderAr: "استراتيجية التدريس والتقويم", keywordsAr: ["استراتيجية", "التعلم", "تطبيق", "تقييم"] },
      { key: "recommendationsAr", labelAr: "التوصيات والتحسين", fieldType: "textarea", required: false, placeholderAr: "التوصيات التطويرية", keywordsAr: ["توصية", "توصيات", "تحسين", "علاج"] },
    ],
  },
  "teacher-distinguished": {
    formTitleAr: "نموذج توثيق مبادرة تميز أو درس تطبيقي",
    targetWorkspacePath: "/teaching/toolkit",
    samplePromptAr:
      "نفذت درسًا تطبيقيًا في الرياضيات بحضور 12 معلمًا بتاريخ 2026-10-18 بهدف رفع مهارات التفكير العليا والأثر تحسن الأداء بنسبة 18%.",
    fields: [
      { key: "initiativeTitle", labelAr: "عنوان المبادرة / الدرس التطبيقي", fieldType: "text", required: true, placeholderAr: "درس تطبيقي في مهارات التفكير", keywordsAr: ["مبادرة", "درس تطبيقي", "عنوان", "مجتمع"] },
      { key: "dateIso", labelAr: "تاريخ التنفيذ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "attendeesCount", labelAr: "عدد المستفيدين", fieldType: "number", required: true, placeholderAr: "12", keywordsAr: ["حضور", "معلم", "مستفيد", "عدد"] },
      { key: "objectiveAr", labelAr: "الهدف المهني", fieldType: "textarea", required: true, placeholderAr: "وصف الهدف", keywordsAr: ["هدف", "بهدف", "تطوير"] },
      { key: "measurableImpactAr", labelAr: "الأثر القابل للقياس", fieldType: "textarea", required: true, placeholderAr: "نسبة التحسن والأثر", keywordsAr: ["أثر", "نسبة", "تحسن", "نتيجة"] },
    ],
  },
  principal: {
    formTitleAr: "نموذج محضر قيادة مدرسية أو قرار تشغيلي",
    targetWorkspacePath: "/support/visit-readiness",
    samplePromptAr:
      "اجتماع لجنة التميز والجودة بتاريخ 2026-10-18 بحضور 9 أعضاء لمراجعة جاهزية الزيارة الإشرافية والقرار استكمال كتيبات الجاهزية خلال 5 أيام.",
    fields: [
      { key: "meetingTitle", labelAr: "موضوع الاجتماع / القرار", fieldType: "text", required: true, placeholderAr: "اجتماع لجنة الجودة", keywordsAr: ["اجتماع", "قرار", "لجنة", "موضوع"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "attendeesCount", labelAr: "عدد الحضور", fieldType: "number", required: false, placeholderAr: "9", keywordsAr: ["حضور", "أعضاء", "عدد"] },
      { key: "decisionsAr", labelAr: "القرارات والتكليفات", fieldType: "textarea", required: true, placeholderAr: "نص القرارات المعتمدة", keywordsAr: ["قرار", "تكليف", "اعتماد", "تنفيذ"] },
      { key: "followUpDateAr", labelAr: "موعد المتابعة", fieldType: "text", required: false, placeholderAr: "خلال 5 أيام عمل", keywordsAr: ["متابعة", "خلال", "موعد"] },
    ],
  },
  "deputy-academic": {
    formTitleAr: "نموذج تقرير زيارة صفية ومتابعة تحصيل دراسي",
    targetWorkspacePath: "/teaching/class-visit",
    samplePromptAr:
      "زيارة صفية لمادة العلوم للصف الثاني متوسط ب بتاريخ 2026-10-18 أبرز نقاط القوة تفعيل المختبر والتوصية توسيع التقويم التكويني.",
    fields: [
      { key: "subjectName", labelAr: "المادة الدراسية", fieldType: "text", required: true, placeholderAr: "العلوم / الرياضيات", keywordsAr: ["مادة", "علوم", "رياضيات", "لغتي", "إنجليزي"] },
      { key: "gradeClass", labelAr: "الصف والفصل", fieldType: "text", required: true, placeholderAr: "الثاني متوسط ب", keywordsAr: ["الصف", "فصل", "متوسط", "ابتدائي", "ثانوي"] },
      { key: "dateIso", labelAr: "تاريخ الزيارة", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "strengthsAr", labelAr: "نقاط القوة الملاحظة", fieldType: "textarea", required: true, placeholderAr: "أبرز الممارسات الإيجابية", keywordsAr: ["قوة", "تميز", "إيجابي", "تفعيل"] },
      { key: "recommendationsAr", labelAr: "التوصيات التطويرية", fieldType: "textarea", required: true, placeholderAr: "التوصيات والمتابعة", keywordsAr: ["توصية", "تطوير", "تحسين"] },
    ],
  },
  "deputy-student": {
    formTitleAr: "نموذج محضر شؤون الطلاب والانضباط وأعذار الغياب",
    targetWorkspacePath: "/support/paperless",
    samplePromptAr:
      "متابعة انتظام الصف السادس أ بتاريخ 2026-10-18 حيث تم رصد 3 حالات تأخر صباحي وإرسال إشعارات رقمية لأولياء الأمور.",
    fields: [
      { key: "subjectTitle", labelAr: "عنوان المتابعة / الإجراء", fieldType: "text", required: true, placeholderAr: "متابعة الانضباط الصباحي", keywordsAr: ["متابعة", "انضباط", "غياب", "تأخر", "عذر"] },
      { key: "gradeClass", labelAr: "الصف / المرحلة", fieldType: "text", required: false, placeholderAr: "السادس أ", keywordsAr: ["الصف", "صف", "فصل"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "casesCount", labelAr: "عدد الحالات", fieldType: "number", required: false, placeholderAr: "3", keywordsAr: ["حالات", "طالب", "عدد"] },
      { key: "actionTakenAr", labelAr: "الإجراء النظامي المتخذ", fieldType: "textarea", required: true, placeholderAr: "إشعار ولي الأمر / مراجعة العذر", keywordsAr: ["إجراء", "إرسال", "توقيع", "إشعار"] },
    ],
  },
  "deputy-school": {
    formTitleAr: "نموذج تقرير تشغيل مدرسي وانتظار ومناوبة",
    targetWorkspacePath: "/support/timing",
    samplePromptAr:
      "تغطية 4 حصص انتظار اليوم بتاريخ 2026-10-18 وتنفيذ المناوبة الصباحية في الساحة الشرقية دون ملاحظات تشغيلية.",
    fields: [
      { key: "operationTitle", labelAr: "موضوع التشغيل اليومي", fieldType: "text", required: true, placeholderAr: "تغطية الانتظار والمناوبة", keywordsAr: ["انتظار", "مناوبة", "جدول", "تجهيزات", "صيانة"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "coveredSlotsCount", labelAr: "عدد الحصص / المهام", fieldType: "number", required: false, placeholderAr: "4", keywordsAr: ["حصص", "حصة", "مهام", "عدد"] },
      { key: "locationZoneAr", labelAr: "الموقع / المبنى", fieldType: "text", required: false, placeholderAr: "الساحة الشرقية", keywordsAr: ["ساحة", "مبنى", "دور", "موقع"] },
      { key: "notesAr", labelAr: "الملاحظات والتوصيات", fieldType: "textarea", required: true, placeholderAr: "ملخص التشغيل اليومي", keywordsAr: ["ملاحظة", "توصية", "تغطية", "تشغيل"] },
    ],
  },
  "reviewer-supervisor": {
    formTitleAr: "نموذج تقرير زيارة إشرافية ومراجعة جاهزية",
    targetWorkspacePath: "/support/visit-readiness",
    samplePromptAr:
      "زيارة إشرافية لمتابعة جاهزية المدرسة للتقويم الذاتي بتاريخ 2026-10-18 ومستوى الجاهزية المبدئي 88% مع توصية توثيق شواهد نافس.",
    fields: [
      { key: "visitPurposeAr", labelAr: "هدف الزيارة الإشرافية", fieldType: "text", required: true, placeholderAr: "مراجعة جاهزية التقويم الذاتي", keywordsAr: ["زيارة", "مراجعة", "جاهزية", "تقويم"] },
      { key: "dateIso", labelAr: "تاريخ الزيارة", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "readinessPercent", labelAr: "نسبة الجاهزية التقديرية", fieldType: "number", required: false, placeholderAr: "88", keywordsAr: ["نسبة", "درجة", "مؤشر", "%"] },
      { key: "findingsAr", labelAr: "أبرز الملاحظات والشواهد", fieldType: "textarea", required: true, placeholderAr: "نتائج المراجعة", keywordsAr: ["ملاحظات", "شواهد", "نتائج"] },
      { key: "recommendationsAr", labelAr: "التوصيات الإشرافية", fieldType: "textarea", required: true, placeholderAr: "خطوات التحسين المطلوبة", keywordsAr: ["توصية", "توصيات", "تحسين"] },
    ],
  },
  "counselor-student": {
    formTitleAr: "نموذج توثيق برنامج توجيهي جمعي (وفق ضوابط PDPL)",
    targetWorkspacePath: "/support/paperless",
    samplePromptAr:
      "تنفيذ برنامج تعزيز الانضباط المدرسي ومهارات الاستذكار بتاريخ 2026-10-18 لعدد 45 طالبًا والتوصية إشراك الأسرة ببطاقة توعوية.",
    fields: [
      { key: "programTitle", labelAr: "عنوان البرنامج التوجيهي", fieldType: "text", required: true, placeholderAr: "مهارات الاستذكار والانضباط", keywordsAr: ["برنامج", "توجيه", "ورشة", "إرشاد"] },
      { key: "dateIso", labelAr: "تاريخ التنفيذ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "beneficiariesCount", labelAr: "عدد المستفيدين", fieldType: "number", required: false, placeholderAr: "45", keywordsAr: ["طالب", "مستفيد", "عدد"] },
      { key: "summaryAr", labelAr: "ملخص تنفيذي (دون أسماء طلاب)", fieldType: "textarea", required: true, placeholderAr: "وصف عام للبرنامج بدون بيانات شخصية", keywordsAr: ["ملخص", "تنفيذ", "تفاعل"] },
      { key: "recommendationsAr", labelAr: "التوصيات والمتابعة", fieldType: "textarea", required: false, placeholderAr: "خطوات المتابعة العامة", keywordsAr: ["توصية", "متابعة", "أسرة"] },
    ],
  },
  "counselor-health": {
    formTitleAr: "نموذج تقرير برنامج توعية صحية أو جولة مقصف (مجهول الهوية)",
    targetWorkspacePath: "/support/health",
    samplePromptAr:
      "تنفيذ برنامج التغذية السليمة وشرب الماء بتاريخ 2026-10-18 لعدد 60 طالبًا مع استيفاء فحص المقصف م ن 107 بالكامل.",
    fields: [
      { key: "programTitle", labelAr: "عنوان البرنامج الصحي / الجولة", fieldType: "text", required: true, placeholderAr: "برنامج التغذية السليمة", keywordsAr: ["برنامج", "صحة", "مقصف", "توعية", "جولة"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "beneficiariesCount", labelAr: "عدد المستفيدين", fieldType: "number", required: false, placeholderAr: "60", keywordsAr: ["طالب", "مستفيد", "عدد"] },
      { key: "findingsAr", labelAr: "الملخص الوقائي (خالٍ من أي تشخيص)", fieldType: "textarea", required: true, placeholderAr: "ملخص عام وفق ضوابط PDPL", keywordsAr: ["ملخص", "فحص", "نتائج", "وقائي"] },
      { key: "recommendationsAr", labelAr: "التوصيات الوقائية", fieldType: "textarea", required: false, placeholderAr: "إرشادات السلامة العامة", keywordsAr: ["توصية", "إرشاد", "سلامة"] },
    ],
  },
  "activity-leader": {
    formTitleAr: "نموذج توثيق فعالية أو ساعة تطوع للنشاط الطلابي",
    targetWorkspacePath: "/teaching/toolkit",
    samplePromptAr:
      "تنفيذ مبادرة التشجير المدرسي ضمن أندية النشاط بتاريخ 2026-10-18 بمشاركة 35 طالبًا وبمجموع 70 ساعة تطوعية.",
    fields: [
      { key: "activityTitle", labelAr: "عنوان الفعالية / النادي", fieldType: "text", required: true, placeholderAr: "مبادرة التشجير المدرسي", keywordsAr: ["فعالية", "مبادرة", "نادي", "إذاعة", "نشاط"] },
      { key: "dateIso", labelAr: "تاريخ التنفيذ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "participantsCount", labelAr: "عدد المشاركين", fieldType: "number", required: true, placeholderAr: "35", keywordsAr: ["مشارك", "طالب", "عدد"] },
      { key: "volunteerHours", labelAr: "الساعات التطوعية", fieldType: "number", required: false, placeholderAr: "70", keywordsAr: ["ساعة", "ساعات", "تطوع"] },
      { key: "outcomesAr", labelAr: "مخرجات وأثر النشاط", fieldType: "textarea", required: true, placeholderAr: "أبرز المخرجات والتوثيق", keywordsAr: ["مخرجات", "أثر", "نتائج", "توثيق"] },
    ],
  },
  "gifted-coordinator": {
    formTitleAr: "نموذج توثيق برنامج إثرائي أو مسابقة للموهوبين",
    targetWorkspacePath: "/teaching/toolkit",
    samplePromptAr:
      "تنفيذ ورشة أولمبياد إبداع العلمي بتاريخ 2026-10-18 بمشاركة 14 طالبًا موهوبًا وتأهيل 3 مشاريع بحثية للمرحلة التالية.",
    fields: [
      { key: "programTitle", labelAr: "اسم البرنامج الإثرائي / المسابقة", fieldType: "text", required: true, placeholderAr: "ورشة أولمبياد إبداع", keywordsAr: ["إثراء", "موهبة", "أولمبياد", "مسابقة", "ورشة"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "giftedStudentsCount", labelAr: "عدد الطلبة المشاركين", fieldType: "number", required: true, placeholderAr: "14", keywordsAr: ["طالب", "موهوب", "مشارك", "عدد"] },
      { key: "achievementsAr", labelAr: "المشاريع والإنجازات", fieldType: "textarea", required: true, placeholderAr: "تفاصيل المشاريع المؤهلة", keywordsAr: ["مشروع", "مشاريع", "إنجاز", "تأهيل"] },
      { key: "nextStepsAr", labelAr: "خطة الرعاية القادمة", fieldType: "textarea", required: false, placeholderAr: "خطوات الإثراء التالية", keywordsAr: ["خطة", "توصية", "رعاية"] },
    ],
  },
  "kindergarten-teacher": {
    formTitleAr: "نموذج توثيق وحدة تعليمية وملاحظة نمائية (رياض الأطفال)",
    targetWorkspacePath: "/teaching/toolkit",
    samplePromptAr:
      "تطبيق نشاط وحدة الماء في ركن الاكتشاف بتاريخ 2026-10-18 مع 18 طفلاً وملاحظة تطور مهارات التعاون والتعبير اللفظي.",
    fields: [
      { key: "unitTitle", labelAr: "الوحدة والركن التعليمي", fieldType: "text", required: true, placeholderAr: "وحدة الماء — ركن الاكتشاف", keywordsAr: ["وحدة", "ركن", "نشاط", "حلقة"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "childrenCount", labelAr: "عدد الأطفال المشاركين", fieldType: "number", required: false, placeholderAr: "18", keywordsAr: ["طفل", "أطفال", "براعم", "عدد"] },
      { key: "observationAr", labelAr: "الملاحظة النمائية العامة", fieldType: "textarea", required: true, placeholderAr: "المهارات الحركية واللغوية والاجتماعية", keywordsAr: ["ملاحظة", "تطور", "مهارات", "تعاون"] },
      { key: "familyTipAr", labelAr: "رسالة إشراك الأسرة", fieldType: "textarea", required: false, placeholderAr: "نشاط منزلي مقترح للأسرة", keywordsAr: ["أسرة", "منزل", "توصية"] },
    ],
  },
  "special-ed-teacher": {
    formTitleAr: "نموذج متابعة هدف تربوي فردي وتكييف صفي (مجهول الهوية)",
    targetWorkspacePath: "/teaching/toolkit",
    samplePromptAr:
      "تنفيذ جلسة دعم مهارات القراءة البصرية بتاريخ 2026-10-18 لمدة 30 دقيقة باستخدام بطاقات مصورة مع تحقيق إتقان بنسبة 85%.",
    fields: [
      { key: "skillDomainAr", labelAr: "المجال المهاري والهدف", fieldType: "text", required: true, placeholderAr: "مهارات القراءة البصرية", keywordsAr: ["مهارة", "هدف", "جلسة", "دعم", "تكييف"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "masteryPercent", labelAr: "نسبة الإتقان", fieldType: "number", required: false, placeholderAr: "85", keywordsAr: ["نسبة", "إتقان", "%"] },
      { key: "accommodationAr", labelAr: "الوسائل والتكييف الصفي (دون بيانات تشخيصية)", fieldType: "textarea", required: true, placeholderAr: "بطاقات مصورة / تقسيم مهام", keywordsAr: ["وسائل", "تكييف", "بطاقات", "طريقة"] },
      { key: "nextGoalAr", labelAr: "الخطوة التدريبية التالية", fieldType: "textarea", required: false, placeholderAr: "الهدف القادم", keywordsAr: ["تالي", "قادم", "توصية"] },
    ],
  },
  "admin-assistant": {
    formTitleAr: "نموذج قيد صادر ووارد وتعميم إداري",
    targetWorkspacePath: "/support/paperless",
    samplePromptAr:
      "قيد وارد تعميم تنظيم اختبارات نهاية الفصل بتاريخ 2026-10-18 برقم مرجعي 4812 وتعميمه على جميع الوكلاء والمعلمين.",
    fields: [
      { key: "correspondenceTitle", labelAr: "موضوع الخطاب / التعميم", fieldType: "text", required: true, placeholderAr: "تعميم تنظيم الاختبارات", keywordsAr: ["تعميم", "خطاب", "وارد", "صادر", "معاملة"] },
      { key: "referenceNumber", labelAr: "الرقم المرجعي", fieldType: "text", required: false, placeholderAr: "4812", keywordsAr: ["رقم", "مرجعي", "قيد"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "routingAr", labelAr: "جهة التوجيه والإجراء", fieldType: "textarea", required: true, placeholderAr: "الوكلاء / المعلمون / الحفظ", keywordsAr: ["توجيه", "تعميم", "إجراء", "حفظ"] },
    ],
  },
  "lab-technician": {
    formTitleAr: "نموذج تجهيز تجربة عملية وفحص سلامة المختبر",
    targetWorkspacePath: "/support/timing",
    samplePromptAr:
      "تجهيز تجربة التفاعلات الكيميائية للصف الثاني ثانوي بتاريخ 2026-10-18 لعدد 24 طالبًا والتحقق من سلامة طفاية الحريق وغاسل العيون.",
    fields: [
      { key: "experimentTitle", labelAr: "اسم التجربة العملية", fieldType: "text", required: true, placeholderAr: "تجربة التفاعلات الكيميائية", keywordsAr: ["تجربة", "مختبر", "معمل", "أدوات"] },
      { key: "gradeClass", labelAr: "الصف والشعبة", fieldType: "text", required: true, placeholderAr: "الثاني ثانوي", keywordsAr: ["الصف", "صف", "ثانوي", "متوسط"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "studentsCount", labelAr: "عدد الطلبة", fieldType: "number", required: false, placeholderAr: "24", keywordsAr: ["طالب", "طلاب", "عدد"] },
      { key: "safetyCheckAr", labelAr: "التحقق من السلامة والعهدة", fieldType: "textarea", required: true, placeholderAr: "سلامة التهوية والطفايات والأدوات", keywordsAr: ["سلامة", "طفاية", "عهدة", "فحص"] },
    ],
  },
  "lrc-librarian": {
    formTitleAr: "نموذج حجز مركز مصادر التعلم ومبادرة القراءة",
    targetWorkspacePath: "/teaching/toolkit",
    samplePromptAr:
      "استضافة حصة بحث وقراءة للصف الخامس ب في مركز مصادر التعلم بتاريخ 2026-10-18 بحضور 25 طالبًا وإعارة 19 كتابًا.",
    fields: [
      { key: "sessionTitle", labelAr: "عنوان النشاط / الحجز", fieldType: "text", required: true, placeholderAr: "حصة بحث وقراءة حرة", keywordsAr: ["قراءة", "بحث", "مصادر", "حجز", "كتاب"] },
      { key: "gradeClass", labelAr: "الصف المستفيد", fieldType: "text", required: false, placeholderAr: "الخامس ب", keywordsAr: ["الصف", "صف", "فصل"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "booksLoanedCount", labelAr: "عدد الكتب المعارة / الحضور", fieldType: "number", required: false, placeholderAr: "19", keywordsAr: ["إعارة", "كتاب", "طالب", "عدد"] },
      { key: "notesAr", labelAr: "مخرجات الزيارة والمصادر المستخدمة", fieldType: "textarea", required: true, placeholderAr: "ملخص الاستفادة من المصادر", keywordsAr: ["مخرجات", "استفادة", "ملخص"] },
    ],
  },
  "pe-teacher": {
    formTitleAr: "نموذج حصة تربية بدنية وسلامة ملعب (وفق قفل الإعفاء)",
    targetWorkspacePath: "/support/pe-sports",
    samplePromptAr:
      "تنفيذ حصة لياقة وألعاب جماعية للصف الأول متوسط بتاريخ 2026-10-18 بمشاركة 28 طالبًا وإشراك طالبين في دور التحكيم والتنظيم الآمن.",
    fields: [
      { key: "activityTitle", labelAr: "النشاط الرياضي / المهارة", fieldType: "text", required: true, placeholderAr: "لياقة بدنية وكرة طائرة", keywordsAr: ["حصة", "ملعب", "لياقة", "دوري", "مهارة", "رياضة"] },
      { key: "gradeClass", labelAr: "الصف والشعبة", fieldType: "text", required: true, placeholderAr: "الأول متوسط", keywordsAr: ["الصف", "صف", "فصل"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "participantsCount", labelAr: "عدد المشاركين", fieldType: "number", required: false, placeholderAr: "28", keywordsAr: ["طالب", "مشارك", "عدد"] },
      { key: "safetyComplianceAr", labelAr: "سلامة الملعب والأدوار الآمنة", fieldType: "textarea", required: true, placeholderAr: "تطبيق الإعفاء الطبي والأدوار التنظيمية", keywordsAr: ["سلامة", "إعفاء", "تحكيم", "تنظيم", "آمن"] },
    ],
  },
  "career-guidance": {
    formTitleAr: "نموذج لقاء توجيه مهني ومسارات المرحلة الثانوية",
    targetWorkspacePath: "/teaching/toolkit",
    samplePromptAr:
      "تقديم ورشة اختيار المسارات الجامعية والمهنية لطلبة الثالث ثانوي بتاريخ 2026-10-18 بحضور 52 طالبًا ومواءمة الميول مع سوق العمل السعودي.",
    fields: [
      { key: "workshopTitle", labelAr: "عنوان لقاء التوجيه المهني", fieldType: "text", required: true, placeholderAr: "اختيار المسارات والتخصصات", keywordsAr: ["مسار", "مسارات", "مهني", "جامعة", "ورشة", "معرض"] },
      { key: "gradeClass", labelAr: "الصف / المسار المستهدف", fieldType: "text", required: false, placeholderAr: "الثالث ثانوي", keywordsAr: ["الصف", "ثانوي", "مسار"] },
      { key: "dateIso", labelAr: "التاريخ", fieldType: "date", required: true, placeholderAr: "YYYY-MM-DD", keywordsAr: ["تاريخ", "يوم"] },
      { key: "attendeesCount", labelAr: "عدد الحضور", fieldType: "number", required: false, placeholderAr: "52", keywordsAr: ["حضور", "طالب", "عدد"] },
      { key: "outcomesAr", labelAr: "المخرجات والتوصيات المهنية", fieldType: "textarea", required: true, placeholderAr: "نتائج المواءمة المهنية", keywordsAr: ["مخرجات", "ميول", "توصية", "سوق العمل"] },
    ],
  },
};

export const VOICE_FILL_ROLE_TEMPLATES_18: readonly VoiceFillRoleTemplate[] =
  CANONICAL_SAUDI_ROLES_18.map(role => {
    const cfg = VOICE_ROLE_CONFIG_BY_ID[role.id];
    return {
      roleId: role.id,
      order: role.order,
      roleTitleAr: role.titleAr,
      formTitleAr: cfg.formTitleAr,
      targetWorkspacePath: cfg.targetWorkspacePath,
      samplePromptAr: cfg.samplePromptAr,
      fields: cfg.fields,
    };
  });

export const VOICE_FILL_ROLE_TEMPLATES_BY_ID: Readonly<
  Record<CanonicalSaudiRoleId, VoiceFillRoleTemplate>
> = Object.freeze(
  Object.fromEntries(
    VOICE_FILL_ROLE_TEMPLATES_18.map(t => [t.roleId, t]),
  ) as Record<CanonicalSaudiRoleId, VoiceFillRoleTemplate>,
);

// ─── 5. Legacy PDF AI Audit Rubric (`C-03`) ──────────────────────────────────

export const LEGACY_PDF_AUDIT_SOURCE_KINDS = [
  "pdf_upload",
  "pasted_text",
] as const;
export type LegacyPdfAuditSourceKind =
  (typeof LEGACY_PDF_AUDIT_SOURCE_KINDS)[number];

export const LEGACY_PDF_READINESS_TIERS = [
  "ready",
  "minor_fixes",
  "needs_upgrade",
  "critical_pdpl_risk",
] as const;
export type LegacyPdfReadinessTier =
  (typeof LEGACY_PDF_READINESS_TIERS)[number];

export const LEGACY_PDF_READINESS_TIER_LABELS_AR: Readonly<
  Record<LegacyPdfReadinessTier, string>
> = {
  ready: "جاهز ومطابق لمعايير 1448هـ",
  minor_fixes: "يحتاج تحسينات شكلية بسيطة",
  needs_upgrade: "يحتاج ترقية لقالب SERS الذكي",
  critical_pdpl_risk: "خطر خصوصية PDPL — يتطلب معالجة فورية",
};

export const LEGACY_PDF_AUDIT_SEVERITIES = [
  "critical",
  "high",
  "medium",
  "low",
] as const;
export type LegacyPdfAuditSeverity =
  (typeof LEGACY_PDF_AUDIT_SEVERITIES)[number];

export interface LegacyPdfAuditCheckDefinition {
  readonly code: string;
  readonly titleAr: string;
  readonly category: "terminology" | "truth_slots" | "etec_impact" | "pdpl_privacy";
  readonly severity: LegacyPdfAuditSeverity;
  readonly deductionPoints: number;
  readonly descriptionAr: string;
  readonly remediationAr: string;
  readonly recommendedDocCodes: readonly string[];
}

export const LEGACY_PDF_AUDIT_CHECKS: readonly LegacyPdfAuditCheckDefinition[] =
  [
    {
      code: "LEGACY_TERMINOLOGY_TITLE",
      titleAr: "استخدام مسمى قيادي قديم بدل «مدير / مديرة المدرسة»",
      category: "terminology",
      severity: "high",
      deductionPoints: 18,
      descriptionAr:
        "المستند يتضمن المسمى الوظيفي السابق غير المعتمد حاليًا في التعاميم الرسمية لوزارة التعليم.",
      remediationAr:
        "استبدال المسمى القديم فورًا بالمسمى الرسمي المعتمد «مدير المدرسة» أو «مديرة المدرسة» عبر قوالب SERS المحدثة.",
      recommendedDocCodes: ["SERS-ADM-01", "SERS-COV-01"],
    },
    {
      code: "LEGACY_MINISTRY_NAME",
      titleAr: "مسمى وزاري قديم (قبل توحيد وزارة التعليم)",
      category: "terminology",
      severity: "medium",
      deductionPoints: 12,
      descriptionAr:
        "يحتوي الملف على مسمى قديم للوزارة أو ترويسة غير متوافقة مع الهوية الرسمية الحديثة.",
      remediationAr:
        "تحديث الترويسة إلى «وزارة التعليم» وتفعيل مصمم الكليشة الرسمي في SERS.",
      recommendedDocCodes: ["SERS-COV-01", "SERS-COV-02"],
    },
    {
      code: "MISSING_ACADEMIC_DATE",
      titleAr: "غياب التاريخ الهجري / الميلادي أو العام الدراسي 1447/1448هـ",
      category: "truth_slots",
      severity: "medium",
      deductionPoints: 12,
      descriptionAr:
        "لم يتم رصد تاريخ إصدار واضح أو إشارة للعام الدراسي الحالي (1447هـ / 1448هـ).",
      remediationAr:
        "إدراج التاريخ الهجري والميلادي والفصل الدراسي تلقائيًا ضمن حقول الحقيقة (Truth Slots).",
      recommendedDocCodes: ["SERS-ADM-02", "SERS-TCH-01"],
    },
    {
      code: "MISSING_OFFICIAL_TRUTH_SLOTS",
      titleAr: "نقص حقول التوثيق الرسمية (المدرسة / إدارة التعليم / التوقيع / QR)",
      category: "truth_slots",
      severity: "high",
      deductionPoints: 16,
      descriptionAr:
        "يفتقد المستند إلى عناصر التحقق الأساسية مثل اسم المدرسة، إدارة التعليم، كتلة الاعتماد، أو رمز التحقق الرقمي.",
      remediationAr:
        "إعادة توليد الوثيقة عبر محرك SERS الذكي لضمان اكتمال جميع حقول التوثيق ورمز التحقق ذي الـ 12 خانة.",
      recommendedDocCodes: ["SERS-COV-01", "SERS-CRT-01"],
    },
    {
      code: "MISSING_ETEC_INDICATOR_KPI",
      titleAr: "غياب ربط مؤشر ETEC 2026 أو مؤشر الأثر القابل للقياس (مستوى 4–5)",
      category: "etec_impact",
      severity: "medium",
      deductionPoints: 14,
      descriptionAr:
        "المستند وصفي فقط ولا يتضمن ربطًا صريحًا بمؤشرات التقويم الذاتي (ETEC 2026) أو نسبة أثر قابلة للقياس.",
      remediationAr:
        "ربط الوثيقة بمؤشر التقويم الذاتي المستهدف وإضافة جدول قياس الأثر (قبلي/بعدي) للوصول لمستوى الأثر 4–5.",
      recommendedDocCodes: ["SERS-ETEC-01", "SERS-DIA-02"],
    },
    {
      code: "PDPL_EXPOSED_NATIONAL_ID",
      titleAr: "خطر PDPL حرج: ظهور رقم هوية وطنية أو إقامة مكشوف (10 أرقام)",
      category: "pdpl_privacy",
      severity: "critical",
      deductionPoints: 30,
      descriptionAr:
        "تم رصد رقم هوية أو إقامة مكون من 10 أرقام يبدأ بـ 1 أو 2 داخل نص المستند المكشوف.",
      remediationAr:
        "حذف أرقام الهويات فورًا واستخدام الرمز المجهول (Alias) أو الإخفاء الجزئي وفق نظام حماية البيانات الشخصية السعودي.",
      recommendedDocCodes: ["SERS-COV-04", "SERS-ADM-15"],
    },
    {
      code: "PDPL_EXPOSED_PHONE_NUMBER",
      titleAr: "خطر PDPL: ظهور رقم جوال شخصي مكشوف داخل المستند",
      category: "pdpl_privacy",
      severity: "high",
      deductionPoints: 18,
      descriptionAr:
        "تم رصد رقم جوال سعودي مكشوف (05xxxxxxxx) في ملف قابل للتداول أو المشاركة.",
      remediationAr:
        "إزالة أرقام الجوالات من الوثائق العامة وقصرها على القنوات المشفرة داخل خزنة المدرسة.",
      recommendedDocCodes: ["SERS-ADM-15", "SERS-HLT-01"],
    },
    {
      code: "PDPL_EXPOSED_MEDICAL_DIAGNOSIS",
      titleAr: "خطر PDPL حرج: تسرب تشخيص طبي صريح في وثيقة غير سريرية",
      category: "pdpl_privacy",
      severity: "critical",
      deductionPoints: 30,
      descriptionAr:
        "يحتوي المستند على ألفاظ طبية أو تشخيصية محظورة في الملفات العامة أو الإدارية.",
      remediationAr:
        "نقل التفاصيل السريرية إلى الخزنة الصحية المشفرة (AES-256) واستبدالها بشارة سلامة وقائية غير تشخيصية.",
      recommendedDocCodes: ["SERS-HLT-01", "SERS-HLT-03"],
    },
  ] as const;

export const LEGACY_PDF_AUDIT_CHECKS_BY_CODE: Readonly<
  Record<string, LegacyPdfAuditCheckDefinition>
> = Object.freeze(
  Object.fromEntries(LEGACY_PDF_AUDIT_CHECKS.map(c => [c.code, c])),
);

export const LEGACY_PDF_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

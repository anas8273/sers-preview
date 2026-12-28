/**
 * SERS v8.1-S10b — Launch Commerce, Drive RAG (4 File-Search Stores), PDPL Redaction
 * & Enterprise Governance Shared Contracts
 *
 * Canonical single source of truth shared across:
 * - Drizzle MySQL 8.4 schema (`drizzle/launch-commerce.ts`, migration `0042`)
 * - Drive RAG & Local PDPL Redaction / Face-Blur (`server/v8-rag-redaction.ts`, `server/v8-rag-router.ts`)
 * - Billing & Dual-Mode ZATCA Adapter (`server/v8-zatca-adapter.ts`, `server/v8-billing-router.ts`)
 * - Enterprise Governance & 30-Min Setup Wizard (`server/v8-enterprise-ops-router.ts`)
 * - React UI pages (`/billing`, `/account/setup-wizard`, `/support/ai-knowledge`)
 *
 * Locked compliance rules:
 * - Zero deprecated school titles (strictly «مدير المدرسة» / «مديرة المدرسة»).
 * - Zero raw Saudi National IDs/Iqamas, Saudi mobile numbers, IBANs, emails,
 *   student medical diagnoses, or unblurred face photos may ever escape to external AI (`LOG-26, 35`).
 * - Permanent Read-Only Faris Evidence Archive (`farisArchiveReadOnlyAlwaysAccessible = true`).
 * - 21-day grace period on subscription expiry (`BILLING_GRACE_DAYS = 21`).
 */

// ─── 1. Drive RAG Knowledge Stores (4 Stores closing `O009` / `GAP013`) ───────

export const RAG_STORE_KINDS_4 = [
  "moe_regulations_1448",
  "etec_evidence_rubrics",
  "school_operational_templates",
  "teacher_private_corpus",
] as const;

export type RagStoreKind = (typeof RAG_STORE_KINDS_4)[number];

export const RAG_STORE_SCOPES = [
  "global_official",
  "school_tenant",
  "user_private",
] as const;

export type RagStoreScope = (typeof RAG_STORE_SCOPES)[number];

export const RAG_AUTHORITY_TIERS = [
  "official_moe_etec",
  "sers_curated_template",
  "school_approved",
  "teacher_private",
] as const;

export type RagAuthorityTier = (typeof RAG_AUTHORITY_TIERS)[number];

export const RAG_DOCUMENT_SOURCE_KINDS = [
  "drive_curated",
  "official_pdf",
  "school_template",
  "teacher_upload",
  "manual_entry",
] as const;

export type RagDocumentSourceKind = (typeof RAG_DOCUMENT_SOURCE_KINDS)[number];

export const RAG_QUERY_EXECUTION_MODES = [
  "local_deterministic",
  "ai_grounded_redacted",
  "ai_opt_out_local_only",
] as const;

export type RagQueryExecutionMode = (typeof RAG_QUERY_EXECUTION_MODES)[number];

export interface RagStoreDefinition {
  readonly kind: RagStoreKind;
  readonly order: number;
  readonly code: string;
  readonly titleAr: string;
  readonly shortTitleAr: string;
  readonly descriptionAr: string;
  readonly scope: RagStoreScope;
  readonly defaultAuthorityTier: RagAuthorityTier;
  readonly defaultEditionHijri: string;
  readonly fileSearchStoreSlug: string;
  readonly requiresOrgMembership: boolean;
  readonly closesO009: boolean;
  readonly closesGap013: boolean;
  readonly allowedRoleSummaryAr: string;
}

export const RAG_STORE_CATALOG_4: readonly RagStoreDefinition[] = Object.freeze([
  {
    kind: "moe_regulations_1448",
    order: 1,
    code: "RAG-01",
    titleAr: "الأنظمة واللوائح والخطط الرسمية",
    shortTitleAr: "الأنظمة واللوائح 1448",
    descriptionAr:
      "الأدلة الإجرائية الرسمية المعتمدة من وزارة التعليم لعام 1448 هـ (الأداء الوظيفي، التوجيه الطلابي، التربية الخاصة، المختبرات، التقويم المدرسي) مع إغلاق مرجعية الأدوار التسعة غير التعليمية.",
    scope: "global_official",
    defaultAuthorityTier: "official_moe_etec",
    defaultEditionHijri: "1448",
    fileSearchStoreSlug: "sers-store-moe-regulations-1448",
    requiresOrgMembership: false,
    closesO009: true,
    closesGap013: true,
    allowedRoleSummaryAr: "متاح للقراءة لجميع المنسوبين؛ الإضافة لمشرفي المنصة فقط.",
  },
  {
    kind: "etec_evidence_rubrics",
    order: 2,
    code: "RAG-02",
    titleAr: "معايير هيئة تقويم التعليم ومؤشرات 49/50/52",
    shortTitleAr: "معايير تقويم التعليم",
    descriptionAr:
      "مصفوفة مؤشرات التقويم المدرسي الخارجي والذاتي (49 حكومي، 50 طفولة مبكرة، 52 أهلي) ومحكات شواهد الالتزام الثمانية واختبارات نافس.",
    scope: "global_official",
    defaultAuthorityTier: "official_moe_etec",
    defaultEditionHijri: "1448",
    fileSearchStoreSlug: "sers-store-etec-evidence-rubrics",
    requiresOrgMembership: false,
    closesO009: true,
    closesGap013: true,
    allowedRoleSummaryAr: "متاح للقراءة لجميع المنسوبين؛ الإضافة لمشرفي المنصة فقط.",
  },
  {
    kind: "school_operational_templates",
    order: 3,
    code: "RAG-03",
    titleAr: "نماذج وخطط المدرسة التشغيلية",
    shortTitleAr: "نماذج المدرسة التشغيلية",
    descriptionAr:
      "مخزن معزول خاص بكل مدرسة لحفظ الخطط التشغيلية، السياسات الداخلية، والنماذج المعتمدة بعد تنقيح البيانات الشخصية تلقائيًا قبل الفهرسة.",
    scope: "school_tenant",
    defaultAuthorityTier: "school_approved",
    defaultEditionHijri: "1448",
    fileSearchStoreSlug: "sers-store-school-operational-templates",
    requiresOrgMembership: true,
    closesO009: false,
    closesGap013: true,
    allowedRoleSummaryAr: "معزول على مستوى المدرسة النشطة فقط (عضوية نشطة إلزامية).",
  },
  {
    kind: "teacher_private_corpus",
    order: 4,
    code: "RAG-04",
    titleAr: "حقيبة المعلم الخاصة المعزولة",
    shortTitleAr: "حقيبة المعلم الخاصة",
    descriptionAr:
      "مخزن فردي معزول تمامًا لكل معلم أو مختص لخطط الدروس وأوراق العمل ومسودات الشواهد المنقّحة محليًا، لا يطّلع عليه أي مستخدم آخر.",
    scope: "user_private",
    defaultAuthorityTier: "teacher_private",
    defaultEditionHijri: "1448",
    fileSearchStoreSlug: "sers-store-teacher-private-corpus",
    requiresOrgMembership: false,
    closesO009: false,
    closesGap013: true,
    allowedRoleSummaryAr: "معزول بالكامل لصاحب الحساب فقط.",
  },
]);

export const RAG_STORE_CATALOG_BY_KIND: Readonly<Record<RagStoreKind, RagStoreDefinition>> =
  Object.freeze(
    RAG_STORE_CATALOG_4.reduce(
      (acc, def) => {
        acc[def.kind] = def;
        return acc;
      },
      {} as Record<RagStoreKind, RagStoreDefinition>,
    ),
  );

// ─── 2. PDPL Redaction, Face-Blur & Citation Grounding DTOs ──────────────────

export const PDPL_REDACTION_CATEGORIES = [
  "national_id",
  "saudi_mobile",
  "saudi_iban",
  "email",
  "medical_diagnosis",
] as const;

export type PdplRedactionCategory = (typeof PDPL_REDACTION_CATEGORIES)[number];

export const PDPL_REDACTION_CATEGORY_LABELS_AR: Readonly<Record<PdplRedactionCategory, string>> =
  Object.freeze({
    national_id: "رقم هوية وطنية / إقامة",
    saudi_mobile: "رقم جوال سعودي",
    saudi_iban: "رقم حساب بنكي IBAN",
    email: "بريد إلكتروني",
    medical_diagnosis: "تشخيص أو معلومة طبية حساسة",
  });

export interface RagRedactionStats {
  readonly nationalIds: number;
  readonly saudiMobiles: number;
  readonly ibans: number;
  readonly emails: number;
  readonly medicalDiagnoses: number;
  readonly totalRedactions: number;
  readonly hadRedactions: boolean;
  readonly faceBlurApplied?: boolean;
  readonly facesDetectedCount?: number;
}

export interface RagCitationDto {
  readonly documentId: number;
  readonly storeKind: RagStoreKind;
  readonly storeTitleAr: string;
  readonly documentTitleAr: string;
  readonly sourceLabelAr: string;
  readonly editionHijri: string;
  readonly authorityTier: RagAuthorityTier;
  readonly excerptAr: string;
  readonly relevanceScore: number;
  readonly matchedTerms: readonly string[];
  readonly chunkIndex: number;
  readonly contentHashSha256: string;
}

export interface RagQueryResponseDto {
  readonly auditLogId: number | null;
  readonly executionMode: RagQueryExecutionMode;
  readonly aiOptOutActive: boolean;
  readonly egressClean: boolean;
  readonly externalAiCalled: boolean;
  readonly answerAr: string;
  readonly citations: readonly RagCitationDto[];
  readonly storesSearched: readonly RagStoreKind[];
  readonly totalDocumentsScanned: number;
  readonly latencyMs: number;
}

export interface FaceBoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly confidence: number;
  readonly detector: "onnx_yunet" | "skin_region_fallback";
}

export interface FaceBlurSummaryDto {
  readonly facesDetected: number;
  readonly regionsBlurred: number;
  readonly detectorUsed: "onnx_yunet" | "skin_region_fallback";
  readonly externalCloudCalls: 0;
  readonly irreversiblePixelation: true;
  readonly blockSizePx: number;
  readonly boundingBoxes: readonly FaceBoundingBox[];
  readonly beforeSha256: string;
  readonly afterSha256: string;
}

/**
 * Curated Drive RAG seed references closing `O009` (dated 1448H official edition grounding)
 * & `GAP013` (multi-store grounded citations) without mutating locked historical standards packs.
 */
export interface CuratedOfficialRagSeed {
  readonly slug: string;
  readonly storeKind: "moe_regulations_1448" | "etec_evidence_rubrics";
  readonly titleAr: string;
  readonly sourceLabelAr: string;
  readonly editionHijri: string;
  readonly roleTags: readonly string[];
  readonly contentAr: string;
}

export const O009_GAP013_OFFICIAL_RAG_SEEDS: readonly CuratedOfficialRagSeed[] = Object.freeze([
  {
    slug: "moe-ed2-performance-guide-1448",
    storeKind: "moe_regulations_1448",
    titleAr: "الدليل الإرشادي لإدارة الأداء الوظيفي لشاغلي الوظائف التعليمية — الإصدار الثاني 1448 هـ",
    sourceLabelAr: "وزارة التعليم — الدليل الإرشادي الإصدار الثاني 1448 هـ (المعايير والأوزان)",
    editionHijri: "1448",
    roleTags: ["teacher", "principal", "vice_principal", "supervisor"],
    contentAr:
      "يحدد الدليل الإرشادي لإدارة الأداء الوظيفي لشاغلي الوظائف التعليمية الإصدار الثاني 1448 هـ إحدى عشرة معياراً موزوناً للمعلم بمجموع 100%، ويؤكد على التمييز الصارم بين دليل التنفيذ الفعلي والمادة المساندة، واعتماد المسمى النظامي مدير المدرسة أو مديرة المدرسة، وتوثيق الشواهد وفق نظام فارس دون اختلاق تواريخ أو أعداد حضور غير مثبتة.",
  },
  {
    slug: "moe-student-counseling-guide-1448",
    storeKind: "moe_regulations_1448",
    titleAr: "الدليل الاسترشادي لتحقيق مؤشرات التقويم في التوجيه الطلابي 1448 هـ",
    sourceLabelAr: "وزارة التعليم — التوجيه الطلابي 1448 هـ (مرجعية O009)",
    editionHijri: "1448",
    roleTags: ["counselor", "counselor-student", "deputy-student"],
    contentAr:
      "ينظم الدليل الاسترشادي للتوجيه الطلابي 1448 هـ خطط رعاية السلوك والمواظبة، متابعة التأخر الدراسي، الإرشاد المهني والأكاديمي، والشراكة الأسرية مع الالتزام التام بسرية الحالات الإرشادية وفق نظام حماية البيانات الشخصية السعودي PDPL وحظر إفشاء التشخيصات أو الملاحظات النفسية لغير المختص المصرح له.",
  },
  {
    slug: "moe-special-ed-and-kg-guides-1448",
    storeKind: "moe_regulations_1448",
    titleAr: "الدليل التنظيمي لبرامج ذوي الإعاقة والطفولة المبكرة والمختبرات المدرسية 1448 هـ",
    sourceLabelAr: "وزارة التعليم — الأدلة التنظيمية 1448 هـ (التربية الخاصة · الطفولة المبكرة · المختبرات · الصحة)",
    editionHijri: "1448",
    roleTags: [
      "special_ed",
      "kindergarten",
      "lab_technician",
      "health_counselor",
      "activity_leader",
    ],
    contentAr:
      "تشمل الأدلة التنظيمية لعام 1448 هـ ضوابط الخطط التربوية الفردية IEP لذوي الإعاقة، ومؤشرات التقويم الذاتي لرياض الأطفال والطفولة المبكرة، وإجراءات السلامة في المختبرات المدرسية، والخطة المشتركة للصحة المدرسية المكونة من 25 برنامجاً ومطابقة المقصف المدرسي وفق نموذج م ن 107، وضوابط النشاط الطلابي المعتمد.",
  },
  {
    slug: "etec-2026-rubrics-49-50-52",
    storeKind: "etec_evidence_rubrics",
    titleAr: "مصفوفة مؤشرات هيئة تقويم التعليم والتدريب 2026 (49 حكومي / 50 طفولة مبكرة / 52 أهلي)",
    sourceLabelAr: "هيئة تقويم التعليم والتدريب — الدليل الإجرائي للتقويم المدرسي 2026 (مؤشرات 49/50/52)",
    editionHijri: "1448",
    roleTags: ["principal", "vice_principal", "teacher", "supervisor", "all"],
    contentAr:
      "يعتمد التقويم المدرسي لعام 2026 على أربعة مجالات رئيسة: الإدارة المدرسية (بما فيها الخطة التشغيلية 1-1-1-1 ومتابعتها 1-1-1-2)، التعليم والتعلم، نواتج التعلم واختبارات نافس للصفوف الثالث والسادس والتاسع، والبيئة المدرسية والأمن والسلامة. يتألف مسار التعليم الحكومي من 49 مؤشراً، والطفولة المبكرة من 50 مؤشراً، والتعليم الأهلي من 52 مؤشراً، مع ثمانية مؤشرات امتثال إلزامية ومقياس تقدير من 1 إلى 5.",
  },
]);

// ─── 3. Billing, Subscription Lifecycle & Dual-Mode ZATCA Contracts ──────────

export const PAYMENT_PROVIDERS = ["moyasar", "tamara", "bank_po"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_PROVIDER_LABELS_AR: Readonly<Record<PaymentProvider, string>> = Object.freeze({
  moyasar: "ميسّر — مدى / فيزا / ماستركارد / آبل باي",
  tamara: "تمارا — تقسيط على 4 دفعات بدون فوائد",
  bank_po: "أمر شراء / تحويل بنكي للمدارس والجهات (PO)",
});

export const SUBSCRIPTION_STATUSES = [
  "trial",
  "active",
  "grace_21d",
  "faris_archive_readonly",
  "canceled",
] as const;

export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_STATUS_LABELS_AR: Readonly<Record<SubscriptionStatus, string>> =
  Object.freeze({
    trial: "فترة تجريبية",
    active: "اشتراك نشط",
    grace_21d: "فترة سماح 21 يوماً للتجديد",
    faris_archive_readonly: "أرشيف شواهد فارس الدائم (للقراءة والتنزيل فقط)",
    canceled: "ملغى — أرشيف فارس متاح دائماً للقراءة",
  });

export const ZATCA_MODES = ["phase1_tlv_qr", "phase2_ubl_sandbox"] as const;
export type ZatcaMode = (typeof ZATCA_MODES)[number];

export const ZATCA_MODE_LABELS_AR: Readonly<Record<ZatcaMode, string>> = Object.freeze({
  phase1_tlv_qr: "المرحلة الأولى — فاتورة ضريبية برمز QR بتشفير TLV",
  phase2_ubl_sandbox: "المرحلة الثانية (بيئة الاختبار) — UBL 2.1 XML + سلسلة PIH",
});

export const BILLING_INVOICE_KINDS = ["simplified", "standard"] as const;
export type BillingInvoiceKind = (typeof BILLING_INVOICE_KINDS)[number];

export interface BillingConsentsSnapshot {
  terms: boolean;
  refund: boolean;
  digital_exception: boolean;
  acceptedAtIso: string;
  ipHash?: string | null;
}

export const BILLING_INVOICE_STATUSES = [
  "pending_payment",
  "issued_paid",
  "voided",
  "refunded",
] as const;
export type BillingInvoiceStatus = (typeof BILLING_INVOICE_STATUSES)[number];

export const BILLING_WEBHOOK_STATUSES = [
  "processed",
  "ignored_duplicate",
  "rejected_signature",
  "failed",
] as const;
export type BillingWebhookStatus = (typeof BILLING_WEBHOOK_STATUSES)[number];

/** Mandatory 21-day commercial grace period before transitioning to permanent read-only Faris archive. */
export const BILLING_GRACE_DAYS = 21 as const;

export interface SubscriptionLifecycleComputed {
  readonly effectiveStatus: SubscriptionStatus;
  readonly isWritable: boolean;
  readonly inGracePeriod: boolean;
  readonly graceDaysRemaining: number;
  readonly graceEndsAtIso: string | null;
  readonly farisArchiveReadOnlyAlwaysAccessible: true;
  readonly bannerMessageAr: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pure deterministic lifecycle evaluator for 21-day grace period & permanent Faris read-only archive.
 * Guarantee: `farisArchiveReadOnlyAlwaysAccessible` is ALWAYS `true` regardless of status or expiry.
 */
export function computeSubscriptionLifecycleState(input: {
  status: SubscriptionStatus;
  currentPeriodEndAt: Date | string | null | undefined;
  graceEndsAt?: Date | string | null | undefined;
  now?: Date;
}): SubscriptionLifecycleComputed {
  const now = input.now ?? new Date();
  const periodEnd = input.currentPeriodEndAt ? new Date(input.currentPeriodEndAt) : null;
  const explicitGraceEnd = input.graceEndsAt ? new Date(input.graceEndsAt) : null;
  const derivedGraceEnd =
    explicitGraceEnd ?? (periodEnd ? new Date(periodEnd.getTime() + BILLING_GRACE_DAYS * DAY_MS) : null);

  if (input.status === "canceled") {
    return {
      effectiveStatus: "canceled",
      isWritable: false,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      graceEndsAtIso: derivedGraceEnd ? derivedGraceEnd.toISOString() : null,
      farisArchiveReadOnlyAlwaysAccessible: true,
      bannerMessageAr:
        "الاشتراك ملغى حالياً؛ جميع شواهدك المعتمدة في أرشيف فارس تبقى متاحة للقراءة والتنزيل دائماً بلا إغلاق.",
    };
  }

  if (input.status === "faris_archive_readonly") {
    return {
      effectiveStatus: "faris_archive_readonly",
      isWritable: false,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      graceEndsAtIso: derivedGraceEnd ? derivedGraceEnd.toISOString() : null,
      farisArchiveReadOnlyAlwaysAccessible: true,
      bannerMessageAr:
        "انتهت فترة السماح — حسابك في وضع «أرشيف شواهد فارس الدائم» المتاح دائماً للقراءة والتنزيل، ويمكنك التجديد في أي وقت.",
    };
  }

  if (periodEnd && now.getTime() > periodEnd.getTime()) {
    if (derivedGraceEnd && now.getTime() <= derivedGraceEnd.getTime()) {
      const daysLeft = Math.max(1, Math.ceil((derivedGraceEnd.getTime() - now.getTime()) / DAY_MS));
      return {
        effectiveStatus: "grace_21d",
        isWritable: true,
        inGracePeriod: true,
        graceDaysRemaining: daysLeft,
        graceEndsAtIso: derivedGraceEnd.toISOString(),
        farisArchiveReadOnlyAlwaysAccessible: true,
        bannerMessageAr: `اشتراكك في فترة سماح التجديد (${daysLeft} يوماً متبقياً من أصل ${BILLING_GRACE_DAYS} يوماً). أرشيف شواهد فارس محفوظ ومتاح دائماً.`,
      };
    }
    return {
      effectiveStatus: "faris_archive_readonly",
      isWritable: false,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      graceEndsAtIso: derivedGraceEnd ? derivedGraceEnd.toISOString() : null,
      farisArchiveReadOnlyAlwaysAccessible: true,
      bannerMessageAr:
        "انتهت فترة السماح البالغة 21 يوماً؛ تم التحويل التلقائي إلى وضع أرشيف شواهد فارس الدائم للقراءة والتنزيل بلا فقدان لأي وثيقة.",
    };
  }

  if (input.status === "grace_21d") {
    const fallbackGraceEnd = derivedGraceEnd ?? new Date(now.getTime() + BILLING_GRACE_DAYS * DAY_MS);
    const daysLeft = Math.max(0, Math.ceil((fallbackGraceEnd.getTime() - now.getTime()) / DAY_MS));
    if (daysLeft <= 0) {
      return {
        effectiveStatus: "faris_archive_readonly",
        isWritable: false,
        inGracePeriod: false,
        graceDaysRemaining: 0,
        graceEndsAtIso: fallbackGraceEnd.toISOString(),
        farisArchiveReadOnlyAlwaysAccessible: true,
        bannerMessageAr:
          "انتهت فترة السماح؛ أرشيف شواهد فارس متاح دائماً للقراءة والتنزيل.",
      };
    }
    return {
      effectiveStatus: "grace_21d",
      isWritable: true,
      inGracePeriod: true,
      graceDaysRemaining: daysLeft,
      graceEndsAtIso: fallbackGraceEnd.toISOString(),
      farisArchiveReadOnlyAlwaysAccessible: true,
      bannerMessageAr: `فترة سماح التجديد نشطة (${daysLeft} يوماً متبقياً).`,
    };
  }

  return {
    effectiveStatus: input.status,
    isWritable: true,
    inGracePeriod: false,
    graceDaysRemaining: 0,
    graceEndsAtIso: derivedGraceEnd ? derivedGraceEnd.toISOString() : null,
    farisArchiveReadOnlyAlwaysAccessible: true,
    bannerMessageAr:
      input.status === "trial"
        ? "الحساب في الفترة التجريبية النشطة مع ضمان بقاء أرشيف شواهد فارس متاحاً للقراءة دائماً."
        : "الاشتراك نشط ومفعّل بالكامل مع ضمان حفظ أرشيف شواهد فارس للقراءة الدائمة.",
  };
}

// ─── 4. Enterprise Governance (`S-03..S-06`) & 30-Min School Setup Wizard ────

/** Exact mandatory Arabic confirmation phrase for irreversible `S-03` Crypto-Shredding. */
export const CRYPTO_SHRED_CONFIRM_PHRASE = "إتلاف مفاتيح المدرسة نهائياً" as const;

export const AI_OPT_OUT_SCOPES = ["organization", "user"] as const;
export type AiOptOutScope = (typeof AI_OPT_OUT_SCOPES)[number];

export const AI_OPT_OUT_SCOPE_LABELS_AR: Readonly<Record<AiOptOutScope, string>> = Object.freeze({
  organization: "على مستوى المدرسة بالكامل (إلزامي لجميع المنسوبين)",
  user: "على مستوى الحساب الشخصي فقط",
});

export const VACATION_MODES = ["off", "scheduled", "active"] as const;
export type VacationMode = (typeof VACATION_MODES)[number];

export const VACATION_MODE_LABELS_AR: Readonly<Record<VacationMode, string>> = Object.freeze({
  off: "العمل الدراسي المعتاد (الإشعارات والتصعيد نشطة)",
  scheduled: "إجازة مدرسية مجدولة",
  active: "وضع الإجازة المدرسية نشط الآن (التذكيرات غير الحرجة متوقفة)",
});

export const EXPORT_FORMATS = ["json", "csv"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const SETUP_WIZARD_STEP_IDS_6 = [
  "school_profile",
  "roles_structure",
  "timing_adhan",
  "health_compliance",
  "pdpl_ai_policy",
  "etec_baseline",
] as const;

export type SetupWizardStepId = (typeof SETUP_WIZARD_STEP_IDS_6)[number];

export interface SetupWizardStepDefinition {
  readonly stepId: SetupWizardStepId;
  readonly order: number;
  readonly titleAr: string;
  readonly shortTitleAr: string;
  readonly descriptionAr: string;
  readonly estimatedMinutes: number;
  readonly targetRoute: string;
  readonly ctaLabelAr: string;
}

export const SETUP_WIZARD_TOTAL_MINUTES = 30 as const;

export const SETUP_WIZARD_STEPS_6: readonly SetupWizardStepDefinition[] = Object.freeze([
  {
    stepId: "school_profile",
    order: 1,
    titleAr: "بيانات المدرسة والمرحلة ووضع المجمع المدرسي",
    shortTitleAr: "بيانات المدرسة والمجمع",
    descriptionAr:
      "تحديد اسم المدرسة، إدارة التعليم، الجنس (بنين/بنات)، المرحلة الدراسية، وتفعيل وضع المجمع المدرسي متعدد المراحل إن وجد.",
    estimatedMinutes: 5,
    targetRoute: "/account",
    ctaLabelAr: "تحديث بيانات المدرسة والكليشة",
  },
  {
    stepId: "roles_structure",
    order: 2,
    titleAr: "تعيين الهيكل والأدوار الـ 18 وصلاحيات المنسوبين",
    shortTitleAr: "الأدوار الـ 18 والصلاحيات",
    descriptionAr:
      "إسناد مدير المدرسة أو مديرة المدرسة والوكلاء والموجهين الطلابي والصحي ورائد النشاط ومعلمي الصفوف وفق الأدوار الـ 18 المعتمدة.",
    estimatedMinutes: 5,
    targetRoute: "/account",
    ctaLabelAr: "إدارة فريق المدرسة والأدوار",
  },
  {
    stepId: "timing_adhan",
    order: 3,
    titleAr: "رفع الجدول المدرسي وضبط التوقيت الشتوي/الصيفي وأذان المدينة",
    shortTitleAr: "الجدول والتوقيت والأذان",
    descriptionAr:
      "استيراد الجدول من aSc أو العرف أو Excel، وتفعيل التوقيت الموسمي ومواقيت الصلاة وجرس الحصص الصامت.",
    estimatedMinutes: 5,
    targetRoute: "/support/timing",
    ctaLabelAr: "ضبط الجدول والتوقيت المدرسي",
  },
  {
    stepId: "health_compliance",
    order: 4,
    titleAr: "تفعيل حملة الصحة QR الـ 16 حالة وملف الالتزام الـ 8",
    shortTitleAr: "الصحة QR والالتزام الـ 8",
    descriptionAr:
      "إطلاق نموذج الحصر الصحي المشفّر للأسر بـ 16 حالة مزمنة وتهيئة قائمة التحقق من مؤشرات الامتثال الثمانية.",
    estimatedMinutes: 5,
    targetRoute: "/support/health",
    ctaLabelAr: "فتح وحدة الصحة المدرسية",
  },
  {
    stepId: "pdpl_ai_policy",
    order: 5,
    titleAr: "إعداد سياسة PDPL وحوكمة الذكاء الاصطناعي ووضع الإجازة",
    shortTitleAr: "سياسة PDPL والذكاء",
    descriptionAr:
      "ضبط خيار تعطيل الذكاء الاصطناعي الخارجي (AI Opt-Out)، وتفعيل التنقيح المحلي الإلزامي، وجدولة إجازات العام الدراسي.",
    estimatedMinutes: 5,
    targetRoute: "/support/ai-knowledge",
    ctaLabelAr: "ضبط سياسات الخصوصية والحوكمة",
  },
  {
    stepId: "etec_baseline",
    order: 6,
    titleAr: "توليد خط الأساس لتقويم التعليم ETEC والانطلاق الفعلي",
    shortTitleAr: "خط الأساس والانطلاق",
    descriptionAr:
      "إنشاء لقطة التقييم الذاتي الأولى وفق مسار المدرسة (49/50/52 مؤشراً) وبدء توثيق الشواهد والعمل اليومي بلا ورق.",
    estimatedMinutes: 5,
    targetRoute: "/support/visit-readiness",
    ctaLabelAr: "توليد خط الأساس وبدء العمل",
  },
]);

export const SETUP_WIZARD_STEPS_BY_ID: Readonly<Record<SetupWizardStepId, SetupWizardStepDefinition>> =
  Object.freeze(
    SETUP_WIZARD_STEPS_6.reduce(
      (acc, step) => {
        acc[step.stepId] = step;
        return acc;
      },
      {} as Record<SetupWizardStepId, SetupWizardStepDefinition>,
    ),
  );

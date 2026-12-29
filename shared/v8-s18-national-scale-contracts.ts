/**
 * SERS v8.3-S18 — National Scale, Cryptographic WebAuthn Passkeys (`KS-15`) &
 * Saudi Regulatory Compliance Pack (SDAIA PDPL / NCA ECC / SAIP & MoE) Shared Contracts.
 *
 * Strict TypeScript — ZERO `any`.
 */

// ─── 1. WebAuthn Passkeys (`KS-15`) ─────────────────────────────────────────

export const PASSKEY_CHALLENGE_TTL_SECONDS = 300 as const;

/** COSE algorithm identifiers supported by SERS WebAuthn verification: ES256 (-7) & RS256 (-257). */
export const PASSKEY_SUPPORTED_ALGS = [-7, -257] as const;
export type PasskeySupportedAlg = (typeof PASSKEY_SUPPORTED_ALGS)[number];

export const PASSKEY_TRANSPORTS = [
  "internal",
  "hybrid",
  "usb",
  "nfc",
  "ble",
] as const;
export type PasskeyTransport = (typeof PASSKEY_TRANSPORTS)[number];

export const WEBAUTHN_CHALLENGE_PURPOSES = [
  "registration",
  "authentication",
] as const;
export type WebAuthnChallengePurpose =
  (typeof WEBAUTHN_CHALLENGE_PURPOSES)[number];

export const PASSKEY_ALG_LABELS: Readonly<Record<number, string>> = {
  [-7]: "ES256 (ECDSA P-256)",
  [-257]: "RS256 (RSA PKCS#1 v1.5)",
};

export interface UserPasskeyDto {
  id: number;
  credentialId: string;
  deviceLabelAr: string;
  coseAlgorithm: number;
  signCount: number;
  transports: PasskeyTransport[];
  backedUp: boolean;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface PasskeyRegistrationChallengeDto {
  challenge: string;
  rpId: string;
  rpName: string;
  userIdBase64Url: string;
  userEmail: string;
  userDisplayName: string;
  timeoutMs: number;
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  excludeCredentialIds: string[];
}

export interface PasskeyAssertionChallengeDto {
  challenge: string;
  rpId: string;
  timeoutMs: number;
  allowCredentialIds: string[];
}

export interface PasskeyAuthSuccessDto {
  authenticated: true;
  passkeyId: number;
  signCount: number;
  user: {
    id: number;
    name: string | null;
    email: string | null;
    role: string;
  };
}

// ─── 2. National Scale Vector & Distributed Cache Adapters ──────────────────

export const VECTOR_BACKEND_KINDS = [
  "qdrant",
  "mysql_hybrid_fallback",
] as const;
export type VectorBackendKind = (typeof VECTOR_BACKEND_KINDS)[number];

export const CACHE_BACKEND_KINDS = ["redis", "memory_lru_fallback"] as const;
export type CacheBackendKind = (typeof CACHE_BACKEND_KINDS)[number];

export interface VectorDocumentRecord {
  id: string;
  organizationId: number;
  isArchived: boolean;
  editionYear: string;
  titleAr: string;
  contentAr: string;
  embedding: number[];
  metadata?: Record<string, string | number | boolean>;
}

export interface VectorSearchQuery {
  queryTextAr: string;
  queryEmbedding: number[];
  organizationId: number;
  includeGlobal?: boolean;
  includeArchived?: boolean;
  topK: number;
}

export interface VectorSearchHit {
  id: string;
  organizationId: number;
  titleAr: string;
  score: number;
  vectorScore: number;
  bm25Score: number;
}

export interface NationalScaleAdapterStatusDto {
  vectorBackend: VectorBackendKind;
  cacheBackend: CacheBackendKind;
  vectorHealthy: boolean;
  cacheHealthy: boolean;
  indexedDocumentsCount: number;
  cacheEntriesCount: number;
  multiReplicaReady: boolean;
  notesAr: string;
}

export interface FarisWeekLoadReportDto {
  teachersSimulated: number;
  totalOperations: number;
  succeededOperations: number;
  failedOperations: number;
  crossSchoolLeaks: number;
  pdfQueueMaxConcurrent: number;
  pdfQueueCompleted: number;
  pdfQueueRejectedBackpressure: number;
  vectorQueriesCompleted: number;
  rateLimitChecksCompleted: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  heapBeforeMb: number;
  heapPeakMb: number;
  heapAfterMb: number;
  oomEvents: number;
  passedAllGates: boolean;
  executedAtIso: string;
}

// ─── 3. SDAIA PDPL / NCA ECC / SAIP & MoE Compliance Pack (18 Controls) ────

export const COMPLIANCE_PILLARS = [
  "sdaia_pdpl",
  "nca_ecc",
  "saip_moe",
] as const;
export type CompliancePillar = (typeof COMPLIANCE_PILLARS)[number];

export const COMPLIANCE_STATUSES = [
  "verified",
  "in_review",
  "pending_external",
] as const;
export type ComplianceStatus = (typeof COMPLIANCE_STATUSES)[number];

export const COMPLIANCE_PILLAR_LABELS_AR: Readonly<
  Record<CompliancePillar, string>
> = {
  sdaia_pdpl: "حماية البيانات الشخصية (SDAIA PDPL)",
  nca_ecc: "الضوابط الأساسية للأمن السيبراني (NCA ECC)",
  saip_moe: "الملكية الفكرية والهوية التنظيمية (SAIP / MoE)",
};

export const COMPLIANCE_STATUS_LABELS_AR: Readonly<
  Record<ComplianceStatus, string>
> = {
  verified: "مُتحقق برمجياً",
  in_review: "قيد المراجعة",
  pending_external: "بانتظار إجراء خارجي من المالك",
};

export interface ComplianceControlSpec {
  controlId: string;
  pillar: CompliancePillar;
  codeLabel: string;
  titleAr: string;
  descriptionAr: string;
  evidenceAnchor: string;
  defaultStatus: ComplianceStatus;
  ownerActionAr?: string;
}

export interface ComplianceAttestationDto {
  controlId: string;
  pillar: CompliancePillar;
  codeLabel: string;
  titleAr: string;
  descriptionAr: string;
  evidenceAnchor: string;
  status: ComplianceStatus;
  evidenceRef: string;
  notesAr: string | null;
  ownerActionAr?: string;
  updatedByUserId: number | null;
  updatedAt: string | null;
}

export interface CompliancePillarSummaryDto {
  pillar: CompliancePillar;
  labelAr: string;
  total: number;
  verified: number;
  inReview: number;
  pendingExternal: number;
  readinessPercent: number;
}

export interface ComplianceSummaryDto {
  organizationId: number;
  totalControls: number;
  verifiedCount: number;
  inReviewCount: number;
  pendingExternalCount: number;
  readinessPercent: number;
  pillars: CompliancePillarSummaryDto[];
  controls: ComplianceAttestationDto[];
}

export interface CompliancePackPdfExportDto {
  fileName: string;
  mimeType: "application/pdf";
  base64: string;
  byteLength: number;
  generatedAtIso: string;
  readinessPercent: number;
}

/**
 * 18 concrete Saudi regulatory controls anchored to real verified SERS source modules:
 * - 7 SDAIA PDPL controls
 * - 7 NCA ECC / CCC controls
 * - 4 SAIP & MoE Regulatory Integrity controls
 */
export const SERS_COMPLIANCE_CONTROLS_CATALOG: readonly ComplianceControlSpec[] = [
  // ── SDAIA PDPL (7 Controls) ────────────────────────────────────────────────
  {
    controlId: "PDPL-01",
    pillar: "sdaia_pdpl",
    codeLabel: "PDPL-ART-11",
    titleAr: "إخفاء الهوية المحلي للبيانات الشخصية قبل الذكاء الاصطناعي والبحث",
    descriptionAr:
      "تنقيح أرقام الهوية والإقامة والجوال والبريد ورموز الآيبان وطمس الوجوه محلياً قبل إرسال أي محتوى لنماذج الذكاء الاصطناعي أو فهرسة المعرفة.",
    evidenceAnchor: "server/v8-rag-redaction.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "PDPL-02",
    pillar: "sdaia_pdpl",
    codeLabel: "PDPL-ART-19",
    titleAr: "التشفير المخصص للبيانات الصحية الحساسة للطلبة (AES-256-GCM)",
    descriptionAr:
      "حفظ بيانات الحالات الصحية للطلبة داخل خزنة مشفرة بمفتاح مستقل مع بطاقات طوارئ مقيدة الغرض ومنع كشف التفاصيل السريرية لغير المخولين.",
    evidenceAnchor: "server/v8-health-vault.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "PDPL-03",
    pillar: "sdaia_pdpl",
    codeLabel: "PDPL-ART-04",
    titleAr: "حقوق صاحب البيانات: التصدير والحذف وسحب الموافقة",
    descriptionAr:
      "تمكين المستخدم من استعراض بياناته وتصديرها وطلب الحذف وإدارة تفضيلات الخصوصية وفق حقوق أصحاب البيانات الشخصية.",
    evidenceAnchor: "server/v8-privacy-router.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "PDPL-04",
    pillar: "sdaia_pdpl",
    codeLabel: "PDPL-ART-15",
    titleAr: "جدار خصوصية الإفصاح لولي الأمر وعزل سجلات الموجهين",
    descriptionAr:
      "منع تسرب بيانات الطلاب غير المصرح بها في إيصالات وتقارير أولياء الأمور وتطبيق صلاحيات عزل صارمة لملفات الموجه الطلابي والتربية الخاصة.",
    evidenceAnchor: "server/specialist-privacy.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "PDPL-05",
    pillar: "sdaia_pdpl",
    codeLabel: "PDPL-ART-10",
    titleAr: "مبدأ تقليل البيانات في إضافة المتصفح (SERS Companion)",
    descriptionAr:
      "رفض أي بيانات شخصية خام أو كلمات مرور أو ملفات تعريف ارتباط من بوابات الوزارة وتفعيل الإخفاء البصري المحلي قبل الرفع.",
    evidenceAnchor: "server/v8-s17-companion-http.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "PDPL-06",
    pillar: "sdaia_pdpl",
    codeLabel: "PDPL-ART-29",
    titleAr: "توطين التخزين السحابي السيادي داخل المملكة (KSA me-central2)",
    descriptionAr:
      "بنية تخزين متوافقة مع S3 تدعم التوجيه إلى منطقة الرياض السيادية وعزل مسارات المدارس دون خلط الملفات عبر الجهات.",
    evidenceAnchor: "server/v8-sovereign-s3-storage.ts",
    defaultStatus: "pending_external",
    ownerActionAr:
      "تفعيل حساب الاستضافة والتخزين السيادي في منطقة الرياض (me-central2) وربط مفاتيح الإنتاج.",
  },
  {
    controlId: "PDPL-07",
    pillar: "sdaia_pdpl",
    codeLabel: "PDPL-ART-32",
    titleAr: "القيد في السجل الوطني لجهات التحكم وتعيين مسؤول حماية البيانات",
    descriptionAr:
      "توثيق سجل أنشطة المعالجة وإجراءات الإبلاغ عن التسريبات خلال 72 ساعة وإتمام القيد الرسمي في بوابة سدايا الوطنية.",
    evidenceAnchor: "server/v8-s16-media-studio-db.ts",
    defaultStatus: "pending_external",
    ownerActionAr:
      "استكمال التسجيل في السجل الوطني لحماية البيانات لدى سدايا بعد إصدار السجل التجاري وتعيين مسؤول الخصوصية.",
  },

  // ── NCA ECC / CCC (7 Controls) ─────────────────────────────────────────────
  {
    controlId: "NCA-01",
    pillar: "nca_ecc",
    codeLabel: "NCA-ECC-2-2-1",
    titleAr: "المصادقة القوية بمفاتيح المرور المشفرة (WebAuthn Passkeys)",
    descriptionAr:
      "دعم مفاتيح المرور المتوافقة مع معيار FIDO2/WebAuthn بتحقق تشفيري فعلي (ES256/RS256)، ومنع إعادة الاستخدام، وكشف استنساخ العداد.",
    evidenceAnchor: "server/v8-s18-passkeys-db.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "NCA-02",
    pillar: "nca_ecc",
    codeLabel: "NCA-ECC-2-2-3",
    titleAr: "حماية الجلسات وتجزئة كلمات المرور وحدود محاولات الدخول",
    descriptionAr:
      "تطبيق حدود معدل ذكية لمحاولات الدخول، وتشفير كلمات المرور بمعيار scrypt، وإدارة جلسات آمنة قابلة للإلغاء الفوري على الأجهزة المشتركة.",
    evidenceAnchor: "server/auth-standalone.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "NCA-03",
    pillar: "nca_ecc",
    codeLabel: "NCA-ECC-2-1-2",
    titleAr: "عزل المستأجرين (Multi-Tenant Isolation) ومنع الثغرات العابرة للمدارس",
    descriptionAr:
      "فرض ترشيح إلزامي بمعرّف المدرسة في الاستعلامات العلائقية والمتجهة مع التحقق البرمجي من صفر تسرب بين المدارس تحت الحمل الكثيف.",
    evidenceAnchor: "server/v8-s18-vector-cache-adapter.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "NCA-04",
    pillar: "nca_ecc",
    codeLabel: "NCA-ECC-2-6-2",
    titleAr: "حماية التوافر واستيعاب ذروة أسبوع فارس دون انهيار الذاكرة",
    descriptionAr:
      "طوابير طباعة PDF محكومة التزامن وذاكرة تخزين مؤقت محدودة الحجم (LRU) واختبار ضغط فعلي لـ 500 معلم متزامن دون نفاد الذاكرة.",
    evidenceAnchor: "server/v8-pdf-queue.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "NCA-05",
    pillar: "nca_ecc",
    codeLabel: "NCA-ECC-2-9-1",
    titleAr: "سلامة السجلات التدقيقية والتوقيع الإلكتروني المقاوم للتلاعب",
    descriptionAr:
      "توثيق العمليات الحساسة وتوليد بصمة SHA-256 للإيصالات والوثائق الموقعة ومفاتيح المحددات الموقعة بـ HMAC-SHA256.",
    evidenceAnchor: "server/v8-parent-paperless-router.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "NCA-06",
    pillar: "nca_ecc",
    codeLabel: "NCA-ECC-2-10-1",
    titleAr: "تقييد معالجة نماذج الاختبارات والتصحيح البصري بحدود آمنة",
    descriptionAr:
      "تنفيذ التصحيح البصري OMR وتحليل الفقرات ومعالجة الوسائط ضمن حدود حجم ومهلة مقيدة لمنع هجمات استنزاف الموارد.",
    evidenceAnchor: "server/v8-omr-router.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "NCA-07",
    pillar: "nca_ecc",
    codeLabel: "NCA-CCC-1-4",
    titleAr: "اختبار الاختراق المستقل والتسجيل في بوابة حصين قبل الإطلاق التجاري",
    descriptionAr:
      "توثيق معمارية الأمن السحابي وتنفيذ اختبار اختراق خارجي مرخص من الهيئة الوطنية للأمن السيبراني ورفع شهادة التوافق.",
    evidenceAnchor: "server/v8-s18-faris-load-harness.ts",
    defaultStatus: "pending_external",
    ownerActionAr:
      "التعاقد مع مزود اختبار اختراق مرخص من NCA وإتمام التقييم الأمني السحابي قبل الفتح العام.",
  },

  // ── SAIP & MoE Regulatory Integrity (4 Controls) ───────────────────────────
  {
    controlId: "SAIP-01",
    pillar: "saip_moe",
    codeLabel: "MOE-BRAND-01",
    titleAr: "فصل الهوية التجارية المستقلة ومنع الاستخدام غير المصرح لشعار الوزارة",
    descriptionAr:
      "تطبيق وضع الترويسة التجارية المستقلة (headerMode: commercial, showMinistryLogo: false) في كافة تقارير ومستندات منصة سيرس التجارية.",
    evidenceAnchor: "server/pdf-renderer.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "SAIP-02",
    pillar: "saip_moe",
    codeLabel: "MOE-STD-02",
    titleAr: "حفظ الدورات المعيارية التاريخية غير الإتلافي وسلامة لوائح الاختبارات",
    descriptionAr:
      "عدم إتلاف بيانات الدورات المعيارية السابقة مع فرض قواعد منع تضارب التخصص والقرابة في لجان الاختبارات (رمز 409).",
    evidenceAnchor: "server/v8-exam-proctor-router.ts",
    defaultStatus: "verified",
  },
  {
    controlId: "SAIP-03",
    pillar: "saip_moe",
    codeLabel: "ZATCA-PHASE2",
    titleAr: "جاهزية الفوترة الإلكترونية المرحلتين الأولى والثانية (ZATCA TLV/XML)",
    descriptionAr:
      "توليد رمز الاستجابة السريعة بترميز TLV وهياكل الفاتورة الضريبية المتوافقة مع هيئة الزكاة والضريبة والجمارك.",
    evidenceAnchor: "server/v8-zatca-adapter.ts",
    defaultStatus: "in_review",
    ownerActionAr:
      "ربط شهادة الإنتاج (Production CSID) وتفعيل بوابة الدفع التجارية (Moyasar / Tamara) بعد السجل التجاري.",
  },
  {
    controlId: "SAIP-04",
    pillar: "saip_moe",
    codeLabel: "SAIP-IP-01",
    titleAr: "أصالة المحتوى التعليمي والوسائط التفاعلية وإيداع العلامة التجارية",
    descriptionAr:
      "استخدام أصول تعليمية ومجسمات ثلاثية الأبعاد مولدة برمجياً ومرخصة أصولياً مع حفظ توثيق حقوق الملكية الفكرية لدى SAIP.",
    evidenceAnchor: "server/v8-s15-3d-lab-router.ts",
    defaultStatus: "pending_external",
    ownerActionAr:
      "إيداع العلامة التجارية (SERS / سيرس) وحقوق البرمجية لدى الهيئة السعودية للملكية الفكرية (SAIP).",
  },
] as const;

export function getComplianceControlById(
  controlId: string,
): ComplianceControlSpec | undefined {
  return SERS_COMPLIANCE_CONTROLS_CATALOG.find(c => c.controlId === controlId);
}

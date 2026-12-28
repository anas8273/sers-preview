/**
 * SERS v8.1-S7 — School Health (`SCH-HEALTH`) Shared Contracts & PDPL Guards
 *
 * Canonical source of truth shared across Drizzle schema, Vault crypto, tRPC API,
 * PDF renderers (`KS-07` 11-second report, `م ن 107`, Committee Minutes, QR Poster),
 * and React UI.
 *
 * Locked compliance rules:
 * - Strict Saudi PDPL zero-diagnosis leak (`LOG-09`, `LOG-11`) for non-clinical views
 *   (teachers, PE teachers, canteen operators, principal summary).
 * - Saudi MoE official terminology (`مدير / مديرة المدرسة`, zero legacy terms).
 * - MoE + MoH Joint Plan 1448H (25 named programs) + MoE `م ن 107` (32 items)
 *   + 16 canonical chronic/emergency conditions (`HC-01`..`HC-16`)
 *   + 5 Health Committee Minutes + 14 official standards (`REF003` p. 29 / ETEC 2026 Ed.2).
 */

// ─── Shared Enums (Consumed by Drizzle MySQL 8.4 + Zod + UI) ─────────────────

export const STUDENT_ALIAS_GENDERS = ["male", "female"] as const;
export type StudentAliasGender = (typeof STUDENT_ALIAS_GENDERS)[number];

export const STUDENT_ALIAS_STATUSES = [
  "active",
  "transferred",
  "graduated",
  "withdrawn",
] as const;
export type StudentAliasStatus = (typeof STUDENT_ALIAS_STATUSES)[number];

export const SAFETY_BADGE_SOURCE_MODULES = ["SCH-HEALTH", "SPED-IEP"] as const;
export type SafetyBadgeSourceModule = (typeof SAFETY_BADGE_SOURCE_MODULES)[number];

export const SAFETY_BADGE_CATEGORIES = [
  "health_safety_alert",
  "pe_medical_exemption",
  "pe_modified_activity",
  "classroom_accommodation",
  "emergency_action_card",
] as const;
export type SafetyBadgeCategory = (typeof SAFETY_BADGE_CATEGORIES)[number];

export const PE_EXEMPTION_LEVELS = [
  "none",
  "modified",
  "full_exemption",
] as const;
export type PeExemptionLevel = (typeof PE_EXEMPTION_LEVELS)[number];

export const HEALTH_QR_CAMPAIGN_TYPES = [
  "intake_16_conditions",
  "vaccination_consent",
] as const;
export type HealthQrCampaignType = (typeof HEALTH_QR_CAMPAIGN_TYPES)[number];

export const HEALTH_CASE_SEVERITIES = [
  "low",
  "moderate",
  "high",
  "critical",
] as const;
export type HealthCaseSeverity = (typeof HEALTH_CASE_SEVERITIES)[number];

export const HEALTH_CASE_TRIAGE_STATUSES = [
  "pending_triage",
  "verified_active",
  "resolved",
  "rejected_invalid",
] as const;
export type HealthCaseTriageStatus = (typeof HEALTH_CASE_TRIAGE_STATUSES)[number];

export const CLINIC_VISIT_SOURCE_MODULES = [
  "SCH-HEALTH",
  "PE-SPORTS",
  "CLASSROOM",
] as const;
export type ClinicVisitSourceModule = (typeof CLINIC_VISIT_SOURCE_MODULES)[number];

export const CLINIC_VISIT_COMPLAINTS = [
  "fainting_dizziness",
  "respiratory_distress",
  "metabolic_fatigue",
  "injury_yard",
  "injury_classroom",
  "fever_infectious",
  "abdominal_pain",
  "headache_dehydration",
  "allergic_reaction",
  "other",
] as const;
export type ClinicVisitComplaint = (typeof CLINIC_VISIT_COMPLAINTS)[number];

export const CLINIC_VISIT_SEVERITIES = [
  "mild",
  "moderate",
  "urgent_emergency",
] as const;
export type ClinicVisitSeverity = (typeof CLINIC_VISIT_SEVERITIES)[number];

export const CLINIC_VISIT_DISPOSITIONS = [
  "returned_to_class",
  "clinic_rest",
  "guardian_pickup",
  "phc_referral",
  "ems_997",
] as const;
export type ClinicVisitDisposition = (typeof CLINIC_VISIT_DISPOSITIONS)[number];

export const PHC_REFERRAL_STATUSES = [
  "issued",
  "guardian_received",
  "awaiting_phc_reply",
  "overdue_followup",
  "reply_received",
  "closed",
] as const;
export type PhcReferralStatus = (typeof PHC_REFERRAL_STATUSES)[number];

export const CANTEEN_ESCALATION_STATUSES = [
  "none",
  "operator_warning",
  "escalated_to_principal",
  "resolved_verified",
] as const;
export type CanteenEscalationStatus = (typeof CANTEEN_ESCALATION_STATUSES)[number];

export const HEALTH_INVENTORY_TX_TYPES = [
  "initial_stock",
  "restock",
  "dispense",
  "expired_disposal",
  "adjustment",
] as const;
export type HealthInventoryTxType = (typeof HEALTH_INVENTORY_TX_TYPES)[number];

export const JOINT_PLAN_PROGRAM_STATUSES = [
  "planned",
  "in_progress",
  "completed",
  "completed_with_impact",
] as const;
export type JointPlanProgramStatus = (typeof JOINT_PLAN_PROGRAM_STATUSES)[number];

export const VACCINATION_CONSENT_DECISIONS = [
  "consented",
  "declined",
  "already_vaccinated",
  "medical_deferral",
] as const;
export type VaccinationConsentDecision =
  (typeof VACCINATION_CONSENT_DECISIONS)[number];

export const COMMITTEE_MINUTE_STATUSES = [
  "draft",
  "approved",
  "archived",
] as const;
export type CommitteeMinuteStatus = (typeof COMMITTEE_MINUTE_STATUSES)[number];

// ─── JSON Column Payload Interfaces ──────────────────────────────────────────

export interface StudentIdentityVaultPayload {
  readonly studentFullName: string;
  readonly guardianPhone: string;
  readonly guardianName?: string;
  readonly emergencyContactPhone?: string;
}

export interface HealthInventoryBatch {
  readonly batchNo: string;
  readonly qty: number;
  readonly expiryDate: string; // YYYY-MM-DD
}

export interface CanteenChecklistEntry {
  readonly code: string;
  readonly passed: boolean;
  readonly isCritical: boolean;
  readonly noteAr?: string;
}

export interface ClinicTriggeredAlert {
  readonly alertType:
    | "PATTERN_ALERT_MEDICAL"
    | "PATTERN_ALERT_SAFEGUARDING"
    | "CLUSTER_ALERT_INFECTIOUS";
  readonly severity: "high" | "critical";
  readonly messageAr: string;
  readonly count: number;
  readonly windowHours: number;
  readonly createdAtIso: string;
}

export interface HealthCommitteeAttendee {
  readonly name: string;
  readonly roleAr: string;
  readonly attended: boolean;
}

// ─── Strict PDPL Non-Diagnostic Guard & Sanitizer (`LOG-09`, `LOG-11`) ───────

const ARABIC_DIACRITICS_AND_TATWEEL_RE =
  /[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7-\u06E8\u06EA-\u06ED]/g;

/**
 * Normalizes Arabic and Latin strings before scanning for leaked medical diagnoses
 * so diacritics, tatweel, hamza variations, or mixed case cannot evade detection.
 */
export function normalizeForMedicalLeakScan(text: string): string {
  return text
    .normalize("NFKC")
    .replace(ARABIC_DIACRITICS_AND_TATWEEL_RE, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Exhaustive list of Arabic & English clinical/diagnostic terms forbidden from
 * appearing in teacher/PE safety badges, anonymous canteen allergen notices,
 * or executive/principal PDPL-anonymized reports.
 */
export const FORBIDDEN_MEDICAL_DIAGNOSIS_PATTERNS: readonly RegExp[] = [
  // HC-01 Asthma / respiratory diagnoses
  /(?:^|[\s،,.;:()\-_/])(?:و|ف|ب|ل|ك)?(?:ال)?ربو(?=$|[\s،,.;:()\-_/])/i,
  /حساسيه\s*(?:ال)?صدر/i,
  /\basthma\b/i,
  // HC-02 Diabetes / insulin
  /(?:ال)?سكري/i,
  /سكر\s*(?:ال)?دم/i,
  /هبوط\s*(?:ال)?سكر/i,
  /(?:ا|إ)نسولين/i,
  /\b(?:diabetes|diabetic|insulin|hypoglycemi[ac])\b/i,
  // HC-03 Epilepsy / seizures
  /(?:ال)?صرع/i,
  /تشنج(?:ات)?/i,
  /\b(?:epilepsy|epileptic|seizure|convulsion)\b/i,
  // HC-04 Severe food/drug allergy / anaphylaxis / peanut / EpiPen
  /فول\s*سوداني/i,
  /(?:ال)?صدمه\s*(?:ال)?تاقيه/i,
  /تاقي/i,
  /ابي\s*بن/i,
  /\b(?:peanut|anaphylaxis|anaphylactic|epipen)\b/i,
  // HC-05 Congenital / acquired heart disease
  /ثقب\s*(?:في\s+|ب)?(?:ال)?قلب/i,
  /امراض\s*(?:ال)?قلب/i,
  /قلب\s*خلقي/i,
  /\b(?:congenital\s+heart|cardiomyopathy|arrhythmia|heart\s+defect)\b/i,
  // HC-06 Sickle cell / thalassemia
  /فقر\s*(?:ال)?دم\s*(?:ال)?منجلي/i,
  /(?:ال)?منجلي/i,
  /(?:ال)?ثلاسيميا/i,
  /\b(?:sickle\s*cell|thalassemia)\b/i,
  // HC-07 G6PD / favism
  /انيميا\s*(?:ال)?فول/i,
  /تفول/i,
  /\b(?:g6pd|favism)\b/i,
  // HC-08 Hemophilia / bleeding disorders
  /(?:ال)?هيموفيليا/i,
  /سيوله\s*(?:ال)?دم/i,
  /نزف\s*وراثي/i,
  /\b(?:hemophilia|haemophilia|bleeding\s+disorder)\b/i,
  // HC-09 Chronic kidney disease
  /فشل\s*كلوي/i,
  /امراض\s*(?:ال)?كلي/i,
  /غسيل\s*كلي/i,
  /\b(?:renal\s+failure|kidney\s+disease|dialysis)\b/i,
  // HC-10 Celiac
  /(?:ال)?سيلياك/i,
  /حساسيه\s*(?:ال)?قمح/i,
  /\b(?:celiac|coeliac)\b/i,
  // HC-11/12/13/14/15/16 Specific clinical diagnoses
  /زراعه\s*(?:ال)?قوقعه/i,
  /(?:ال)?توحد/i,
  /طيف\s*(?:ال)?توحد/i,
  /فرط\s*(?:ال)?حركه/i,
  /تشتت\s*(?:ال)?انتباه/i,
  /(?:ال)?اكزيما/i,
  /(?:ال)?صدفيه/i,
  /(?:ال)?اكتئاب/i,
  /اضطراب\s*نفسي/i,
  /(?:ال)?فصام/i,
  /ثنائي\s*(?:ال)?قطب/i,
  /(?:ال)?سرطان/i,
  /(?:ال)?لوكيميا/i,
  /\b(?:autism|autistic|adhd|eczema|psoriasis|depression|bipolar|schizophrenia|cancer|leukemia)\b/i,
] as const;

export const NON_DIAGNOSTIC_BADGE_ALLOWLIST: Readonly<
  Record<
    SafetyBadgeCategory,
    {
      readonly badgeLabelAr: string;
      readonly defaultSafeGuidanceAr: string;
      readonly defaultPeExemptionLevel: PeExemptionLevel;
    }
  >
> = {
  health_safety_alert: {
    badgeLabelAr: "تنبيه سلامة صحي — راجع بطاقة الطوارئ لدى الموجه الصحي",
    defaultSafeGuidanceAr:
      "يُراعى متابعة الطالب بصريًا أثناء الحصص والأنشطة وإرساله فورًا للعيادة المدرسية مع مرافق عند ظهور أي علامات إرهاق، دون الإفصاح عن أي تفاصيل طبية.",
    defaultPeExemptionLevel: "none",
  },
  pe_medical_exemption: {
    badgeLabelAr: "إعفاء طبي ساري من المجهود البدني",
    defaultSafeGuidanceAr:
      "يُستثنى الطالب من التمارين والمنافسات البدنية المجهدة ويُشرك في دور تنظيمي أو تحكيمي آمن حتى صدور إخلاء خطي من الموجه الصحي.",
    defaultPeExemptionLevel: "full_exemption",
  },
  pe_modified_activity: {
    badgeLabelAr: "تعديل نشاط بدني مأذون — راجع الموجه الصحي",
    defaultSafeGuidanceAr:
      "يُسمح بالمشاركة في الأنشطة البدنية الخفيفة فقط مع فترات راحة وتجنب الإجهاد العالي أو الحرارة المرتفعة، مع إتاحة شرب الماء والراحة فورًا.",
    defaultPeExemptionLevel: "modified",
  },
  classroom_accommodation: {
    badgeLabelAr: "تكييف صفي معتمد — راجع خطة الدعم لدى المختص",
    defaultSafeGuidanceAr:
      "تطبيق التكييفات الصفية المعتمدة (المقعد المناسب / تعليمات واضحة / مرونة الوقوف أو الراحة) بالتنسيق المباشر مع المختص دون الإفصاح عن أي تشخيص.",
    defaultPeExemptionLevel: "none",
  },
  emergency_action_card: {
    badgeLabelAr: "بطاقة استجابة طارئة معتمدة لدى العيادة المدرسية",
    defaultSafeGuidanceAr:
      "في حال ملاحظة أي طارئ أو إعياء مفاجئ يُستدعى الموجه الصحي فورًا ويُرافق الطالب للعيادة مع الالتزام ببطاقة الطوارئ المعتمدة.",
    defaultPeExemptionLevel: "modified",
  },
};

export function findMedicalDiagnosisLeaks(text: string | null | undefined): string[] {
  if (!text) return [];
  const normalized = normalizeForMedicalLeakScan(text);
  if (!normalized) return [];
  const matches: string[] = [];
  for (const pattern of FORBIDDEN_MEDICAL_DIAGNOSIS_PATTERNS) {
    const found = normalized.match(pattern);
    if (found?.[0]) {
      matches.push(found[0].trim());
    }
  }
  return Array.from(new Set(matches));
}

export function containsMedicalDiagnosisLeak(text: string | null | undefined): boolean {
  return findMedicalDiagnosisLeaks(text).length > 0;
}

export function sanitizeNonDiagnosticGuidanceAr(
  rawText: string | null | undefined,
  fallbackCategory: SafetyBadgeCategory = "health_safety_alert",
): string {
  const allowlisted = NON_DIAGNOSTIC_BADGE_ALLOWLIST[fallbackCategory];
  const trimmed = (rawText ?? "").trim();
  if (!trimmed) {
    return allowlisted.defaultSafeGuidanceAr;
  }
  if (containsMedicalDiagnosisLeak(trimmed)) {
    return allowlisted.defaultSafeGuidanceAr;
  }
  return trimmed.slice(0, 300);
}

export function assertZeroMedicalDiagnosisLeak(
  text: string | null | undefined,
  contextLabel = "non_diagnostic_output",
): void {
  const leaks = findMedicalDiagnosisLeaks(text);
  if (leaks.length > 0) {
    throw new Error(
      `PDPL_DIAGNOSIS_LEAK_BLOCKED (${contextLabel}): يُحظر تضمين ألفاظ طبية أو تشخيصية في المخرجات غير السريرية`,
    );
  }
}

// ─── 16 Canonical Medical Conditions (`HC-01` .. `HC-16`) ─────────────────────

export const HEALTH_CONDITION_IDS = [
  "HC-01",
  "HC-02",
  "HC-03",
  "HC-04",
  "HC-05",
  "HC-06",
  "HC-07",
  "HC-08",
  "HC-09",
  "HC-10",
  "HC-11",
  "HC-12",
  "HC-13",
  "HC-14",
  "HC-15",
  "HC-16",
] as const;

export type HealthConditionId = (typeof HEALTH_CONDITION_IDS)[number];

export interface CanonicalHealthCondition {
  readonly id: HealthConditionId;
  readonly nameAr: string;
  readonly defaultSeverity: HealthCaseSeverity;
  readonly suggestsPeAdjustment: boolean;
  readonly defaultPeExemptionLevel: PeExemptionLevel;
  readonly defaultBadgeCategory: SafetyBadgeCategory;
  readonly triggersAnonymousCanteenAlert: boolean;
  /** Strictly school-wide, anonymous, zero student alias/name, zero diagnosis leak */
  readonly canteenAnonymousNoticeAr: string | null;
  /** Strictly non-diagnostic operational guidance for classroom/PE badges */
  readonly defaultSafeGuidanceAr: string;
  readonly requiresEmergencyMedication: boolean;
}

export const CANONICAL_HEALTH_CONDITIONS: readonly CanonicalHealthCondition[] = [
  {
    id: "HC-01",
    nameAr: "الربو وحساسية الصدر المزمنة",
    defaultSeverity: "high",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "pe_modified_activity",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "تجنب المجهود الشديد أو الأنشطة في الأجواء المغبرة مع السماح بالتوقف الفوري للراحة والتوجه للعيادة المدرسية مع مرافق عند الحاجة.",
    requiresEmergencyMedication: true,
  },
  {
    id: "HC-02",
    nameAr: "داء السكري (النوع الأول / الثاني)",
    defaultSeverity: "critical",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "emergency_action_card",
    triggersAnonymousCanteenAlert: true,
    canteenAnonymousNoticeAr:
      "تنبيه تغذية مدرسية عام (بدون بيانات طلاب): الالتزام بتوفير خيارات غذائية متوازنة قليلة المحليات المضافة ومياه شرب متاحة باستمرار داخل المقصف المدرسي.",
    defaultSafeGuidanceAr:
      "السماح الفوري بتناول وجبة خفيفة أو شرب الماء وزيارة العيادة قبل النشاط البدني أو عند ظهور أي دوار أو تعرق أو إرهاق، مع مراجعة بطاقة الطوارئ لدى الموجه الصحي.",
    requiresEmergencyMedication: true,
  },
  {
    id: "HC-03",
    nameAr: "الصرع ونوبات التشنج",
    defaultSeverity: "critical",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "emergency_action_card",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "تجنب الأنشطة ذات المرتفعات أو السباحة أو الأجهزة الحادة، وتأمين محيط الطالب واستدعاء الموجه الصحي فورًا عند أي طارئ وفق بطاقة الاستجابة المعتمدة.",
    requiresEmergencyMedication: true,
  },
  {
    id: "HC-04",
    nameAr: "الحساسية الغذائية أو الدوائية الشديدة (الصدمة التأقية)",
    defaultSeverity: "critical",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "emergency_action_card",
    triggersAnonymousCanteenAlert: true,
    canteenAnonymousNoticeAr:
      "تنبيه سلامة غذائية مدرسي عام (بدون بيانات طلاب): تطبيق ضوابط منع المكسرات ومسببات التحسس الغذائي الشديد في المقصف المدرسي والالتزام التام ببطاقة المكونات ومنع تبادل الأطعمة.",
    defaultSafeGuidanceAr:
      "الالتزام الصارم بعدم تقديم أي أطعمة خارجية أو مكافآت غذائية غير معتمدة، واستدعاء الموجه الصحي فورًا عند ظهور أي إعياء طارئ وفق بطاقة الاستجابة في العيادة.",
    requiresEmergencyMedication: true,
  },
  {
    id: "HC-05",
    nameAr: "أمراض القلب الخلقية أو المكتسبة",
    defaultSeverity: "critical",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "full_exemption",
    defaultBadgeCategory: "pe_medical_exemption",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "إعفاء طبي كامل من الجري والمنافسات والمجهود البدني العالي وإشراك الطالب في أدوار تنظيمية آمنة فقط، مع التوجه الفوري للعيادة عند أي إجهاد.",
    requiresEmergencyMedication: true,
  },
  {
    id: "HC-06",
    nameAr: "فقر الدم المنجلي / الثلاسيميا",
    defaultSeverity: "high",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "pe_modified_activity",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "إتاحة شرب الماء باستمرار وتجنب التعرض للشمس المباشرة أو الإجهاد البدني الشديد أو البرد القارس، والتواصل الفوري مع العيادة عند الشعور بالتعب.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-07",
    nameAr: "أنيميا الفول (نقص إنزيم G6PD)",
    defaultSeverity: "high",
    suggestsPeAdjustment: false,
    defaultPeExemptionLevel: "none",
    defaultBadgeCategory: "health_safety_alert",
    triggersAnonymousCanteenAlert: true,
    canteenAnonymousNoticeAr:
      "تنبيه سلامة غذائية مدرسي عام (بدون بيانات طلاب): يُمنع تداول أو بيع البقوليات المحظورة ومشتقاتها داخل المقصف المدرسي طوال العام الدراسي وفق تعميم السلامة الغذائية.",
    defaultSafeGuidanceAr:
      "مراعاة عدم مشاركة الوجبات أو الأطعمة غير المعتمدة داخل الفصل، وإرسال الطالب للعيادة مع مرافق عند ظهور شحوب أو إرهاق مفاجئ.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-08",
    nameAr: "اضطرابات النزف وتخثر الدم (الهيموفيليا)",
    defaultSeverity: "critical",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "full_exemption",
    defaultBadgeCategory: "pe_medical_exemption",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "يُمنع منعًا باتًا إشراك الطالب في الألعاب الالتحامية أو التنافسية ذات الاحتكاك الجسدي، وتُحوّل أي إصابة مهما بدت بسيطة إلى العيادة المدرسية فورًا.",
    requiresEmergencyMedication: true,
  },
  {
    id: "HC-09",
    nameAr: "أمراض الكلى المزمنة",
    defaultSeverity: "high",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "pe_modified_activity",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "السماح المرن باستخدام دورة المياه وشرب الماء حسب الحاجة وتخفيف المجهود البدني، والتنسيق مع الموجه الصحي عند ملاحظة أي إجهاد.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-10",
    nameAr: "أمراض الجهاز الهضمي المزمنة / السيلياك (حساسية القمح)",
    defaultSeverity: "moderate",
    suggestsPeAdjustment: false,
    defaultPeExemptionLevel: "none",
    defaultBadgeCategory: "health_safety_alert",
    triggersAnonymousCanteenAlert: true,
    canteenAnonymousNoticeAr:
      "تنبيه سلامة غذائية مدرسي عام (بدون بيانات طلاب): توفير خيارات غذائية آمنة خالية من الغلوتين وفصل أدوات العرض والتقديم داخل المقصف المدرسي.",
    defaultSafeGuidanceAr:
      "التأكد من تناول الطالب لوجبته المخصصة فقط وعدم تبادل الوجبات الصفية، وإتاحة زيارة العيادة عند الشعور بأي إعياء.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-11",
    nameAr: "ضعف البصر الشديد / النظارة الطبية الدائمة",
    defaultSeverity: "moderate",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "classroom_accommodation",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "تخصيص مقعد أمامي مناسب الإضاءة مع وضوح خط العرض والسبورة، ومراعاة السلامة الوقائية في الأنشطة الحركية والرياضية.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-12",
    nameAr: "ضعف السمع / السماعات / زراعة القوقعة",
    defaultSeverity: "moderate",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "classroom_accommodation",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "الجلوس في الصف الأمامي مع التواصل البصري الواضح أثناء الشرح، وتجنب الأنشطة الالتحامية التي قد تسبب صدمات للرأس.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-13",
    nameAr: "الإعاقات الحركية أو إصابات العظام والمفاصل المزمنة",
    defaultSeverity: "high",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "full_exemption",
    defaultBadgeCategory: "pe_medical_exemption",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "توفير سهولة الحركة والتنقل في الدور الأرضي وتكييف أو إعفاء النشاط البدني وفق التوصية المعتمدة لدى الموجه الصحي.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-14",
    nameAr: "اضطرابات نمائية أو عصبية بمتابعة طبية",
    defaultSeverity: "moderate",
    suggestsPeAdjustment: false,
    defaultPeExemptionLevel: "none",
    defaultBadgeCategory: "classroom_accommodation",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "تطبيق التكييفات الصفية المعتمدة وتقسيم المهام بوضوح وإتاحة بيئة صفية هادئة ومنظمة بالتنسيق مع المختص التربوي والصحي.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-15",
    nameAr: "الأمراض الجلدية المزمنة غير المعدية",
    defaultSeverity: "moderate",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "health_safety_alert",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "تجنب التعرض المطول لأشعة الشمس المباشرة أو التعرق الشديد أو المواد المهيجة، ومراعاة بيئة صفية معتدلة الحرارة.",
    requiresEmergencyMedication: false,
  },
  {
    id: "HC-16",
    nameAr: "حالات صحية أخرى تستلزم دواءً منتظمًا أو رعاية طارئة أو إعفاءً بدنيًا",
    defaultSeverity: "moderate",
    suggestsPeAdjustment: true,
    defaultPeExemptionLevel: "modified",
    defaultBadgeCategory: "health_safety_alert",
    triggersAnonymousCanteenAlert: false,
    canteenAnonymousNoticeAr: null,
    defaultSafeGuidanceAr:
      "مراعاة إرشادات السلامة الوقائية والرجوع لبطاقة المتابعة لدى الموجه الصحي عند الحاجة لأي إجراء طارئ أو تكييف.",
    requiresEmergencyMedication: false,
  },
] as const;

export const CANONICAL_HEALTH_CONDITIONS_BY_ID: Readonly<
  Record<HealthConditionId, CanonicalHealthCondition>
> = Object.freeze(
  Object.fromEntries(
    CANONICAL_HEALTH_CONDITIONS.map(condition => [condition.id, condition]),
  ) as Record<HealthConditionId, CanonicalHealthCondition>,
);

/**
 * Condition IDs that trigger an anonymous, school-wide canteen food safety alert
 * (strictly ZERO student alias, ZERO student name, ZERO medical diagnosis term).
 */
export const CANTEEN_ALERT_CONDITION_IDS: readonly HealthConditionId[] = [
  "HC-02",
  "HC-04",
  "HC-07",
  "HC-10",
] as const;

// ─── 32 Structured MoE Canteen `م ن 107` Checklist Items ─────────────────────

export interface CanteenMn107ChecklistItem {
  readonly code: string;
  readonly sectionId:
    | "facility_ventilation"
    | "hygiene_sanitation"
    | "staff_health"
    | "food_compliance"
    | "storage_temperature";
  readonly sectionAr: string;
  readonly labelAr: string;
  readonly isCritical: boolean;
  readonly weight: number;
}

export const CANTEEN_MN107_CHECKLIST: readonly CanteenMn107ChecklistItem[] = [
  // Section 1: الموقع والمبنى والتهوية والإنارة (6 items)
  {
    code: "MN107-01",
    sectionId: "facility_ventilation",
    sectionAr: "الموقع والمبنى والتهوية والإنارة",
    labelAr: "بعد موقع المقصف عن مصادر التلوث ودورات المياه ومجمعات النفايات",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-02",
    sectionId: "facility_ventilation",
    sectionAr: "الموقع والمبنى والتهوية والإنارة",
    labelAr: "سلامة الأرضيات والجدران والأسقف وسهولة تنظيفها وخلوها من التشققات",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-03",
    sectionId: "facility_ventilation",
    sectionAr: "الموقع والمبنى والتهوية والإنارة",
    labelAr: "كفاءة التكييف والتهوية داخل المقصف ومنع ارتفاع درجة الحرارة الداخلية",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-04",
    sectionId: "facility_ventilation",
    sectionAr: "الموقع والمبنى والتهوية والإنارة",
    labelAr: "تغطية مصابيح الإنارة بأغطية واقية ضد الكسر وتوفير إضاءة كافية",
    isCritical: false,
    weight: 2,
  },
  {
    code: "MN107-05",
    sectionId: "facility_ventilation",
    sectionAr: "الموقع والمبنى والتهوية والإنارة",
    labelAr: "توفر شبك سلكي ضيق على النوافذ وستائر هوائية مانعة لدخول الحشرات والأتربة",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-06",
    sectionId: "facility_ventilation",
    sectionAr: "الموقع والمبنى والتهوية والإنارة",
    labelAr: "وجود نوافذ بيع منظمة ومظللة تمنع الازدحام وتكفل سلامة الطلبة أثناء الشراء",
    isCritical: false,
    weight: 2,
  },

  // Section 2: النظافة العامة ومكافحة الآفات والنفايات (6 items)
  {
    code: "MN107-07",
    sectionId: "hygiene_sanitation",
    sectionAr: "النظافة العامة ومكافحة الآفات والنفايات",
    labelAr: "خلو المقصف ومستودعه تمامًا من الحشرات والقوارض أو أي آثار لها",
    isCritical: true,
    weight: 5,
  },
  {
    code: "MN107-08",
    sectionId: "hygiene_sanitation",
    sectionAr: "النظافة العامة ومكافحة الآفات والنفايات",
    labelAr: "توافر حاويات نفايات محكمة الإغلاق تُفتح بالقدم ومبطنة بأكياس وتُفرغ يوميًا",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-09",
    sectionId: "hygiene_sanitation",
    sectionAr: "النظافة العامة ومكافحة الآفات والنفايات",
    labelAr: "نظافة الأرفف والطاولات والأسطح الملامسة للغذاء وتعقيمها يوميًا",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-10",
    sectionId: "hygiene_sanitation",
    sectionAr: "النظافة العامة ومكافحة الآفات والنفايات",
    labelAr: "حفظ مواد التنظيف والمطهرات في خزانة مغلقة ومعزولة تمامًا عن المواد الغذائية",
    isCritical: true,
    weight: 4,
  },
  {
    code: "MN107-11",
    sectionId: "hygiene_sanitation",
    sectionAr: "النظافة العامة ومكافحة الآفات والنفايات",
    labelAr: "توفر حوض غسل أيدٍ عامل مزود بالماء الجاري والصابون السائل والمناديل الورقية",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-12",
    sectionId: "hygiene_sanitation",
    sectionAr: "النظافة العامة ومكافحة الآفات والنفايات",
    labelAr: "سلامة الصرف الصحي وخلو الأرضيات من تجمعات المياه أو الروائح الكريهة",
    isCritical: false,
    weight: 3,
  },

  // Section 3: العاملون والشهادات الصحية والنظافة الشخصية (6 items)
  {
    code: "MN107-13",
    sectionId: "staff_health",
    sectionAr: "العاملون والشهادات الصحية والنظافة الشخصية",
    labelAr: "حصول جميع العاملين على شهادات صحية سارية المفعول ومعتمدة ومعلّقة بوضوح",
    isCritical: true,
    weight: 5,
  },
  {
    code: "MN107-14",
    sectionId: "staff_health",
    sectionAr: "العاملون والشهادات الصحية والنظافة الشخصية",
    labelAr: "خلو العاملين من الجروح المكشوفة أو الأمراض الجلدية أو أعراض الأمراض المعدية",
    isCritical: true,
    weight: 5,
  },
  {
    code: "MN107-15",
    sectionId: "staff_health",
    sectionAr: "العاملون والشهادات الصحية والنظافة الشخصية",
    labelAr: "التزام العاملين بالزي الموحد النظيف وغطاء الرأس والقفازات الصحية أحادية الاستخدام",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-16",
    sectionId: "staff_health",
    sectionAr: "العاملون والشهادات الصحية والنظافة الشخصية",
    labelAr: "تخصيص عامل منفصل لتحصيل النقود أو تغيير القفازات فورًا قبل ملامسة الغذاء",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-17",
    sectionId: "staff_health",
    sectionAr: "العاملون والشهادات الصحية والنظافة الشخصية",
    labelAr: "تقليم الأظافر والنظافة الشخصية للعاملين وعدم ارتداء الحلي أثناء تداول الغذاء",
    isCritical: false,
    weight: 2,
  },
  {
    code: "MN107-18",
    sectionId: "staff_health",
    sectionAr: "العاملون والشهادات الصحية والنظافة الشخصية",
    labelAr: "عدم استخدام المقصف للنوم أو تخزين الأغراض الشخصية للعاملين",
    isCritical: false,
    weight: 2,
  },

  // Section 4: الأغذية المسموحة والممنوعة وتواريخ الصلاحية (8 items)
  {
    code: "MN107-19",
    sectionId: "food_compliance",
    sectionAr: "الأغذية المسموحة والممنوعة وتواريخ الصلاحية",
    labelAr: "خلو المقصف تمامًا من أي منتجات غذائية أو مشروبات منتهية الصلاحية",
    isCritical: true,
    weight: 6,
  },
  {
    code: "MN107-20",
    sectionId: "food_compliance",
    sectionAr: "الأغذية المسموحة والممنوعة وتواريخ الصلاحية",
    labelAr: "الالتزام التام بقائمة الأغذية المسموحة ومنع المشروبات الغازية ومشروبات الطاقة والسكاكر الممنوعة",
    isCritical: true,
    weight: 5,
  },
  {
    code: "MN107-21",
    sectionId: "food_compliance",
    sectionAr: "الأغذية المسموحة والممنوعة وتواريخ الصلاحية",
    labelAr: "تغليف الشطائر والفطائر تغليفًا صحيًا آمنًا ومحكمًا ببيان تاريخ الإنتاج والانتهاء",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-22",
    sectionId: "food_compliance",
    sectionAr: "الأغذية المسموحة والممنوعة وتواريخ الصلاحية",
    labelAr: "وضوح البطاقة الغذائية والمكونات والسعرات الحرارية ومسببات التحسس الغذائي على المنتجات",
    isCritical: true,
    weight: 4,
  },
  {
    code: "MN107-23",
    sectionId: "food_compliance",
    sectionAr: "الأغذية المسموحة والممنوعة وتواريخ الصلاحية",
    labelAr: "توفير الحليب والألبان والعصائر الطبيعية 100% الخالية من السكر المضاف والألوان الصناعية",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-24",
    sectionId: "food_compliance",
    sectionAr: "الأغذية المسموحة والممنوعة وتواريخ الصلاحية",
    labelAr: "توفر خيارات غذائية صحية (فواكه طازجة، تمور، مخبوزات الحبوب الكاملة، وجبات متوازنة)",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-25",
    sectionId: "food_compliance",
    sectionAr: "الأغذية المسموحة والممنوعة وتواريخ الصلاحية",
    labelAr: "توريد الوجبات من مصادر ومخابز مرخصة نظاميًا مع وجود فواتير توريد يومية محدثة",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-26",
    sectionId: "food_compliance",
    sectionAr: "الأغذية المسموحة والممنوعة وتواريخ الصلاحية",
    labelAr: "إعلان قائمة الأسعار المعتمدة بوضوح وعدم بيع أغذية تالفة أو منتفخة العبوات",
    isCritical: false,
    weight: 2,
  },

  // Section 5: التبريد والتسخين وحفظ الأغذية وسلامة المياه (6 items)
  {
    code: "MN107-27",
    sectionId: "storage_temperature",
    sectionAr: "التبريد والتسخين وحفظ الأغذية وسلامة المياه",
    labelAr: "كفاءة ثلاجات التبريد والالتزام بدرجة حرارة لا تتجاوز 5 درجات مئوية مع وجود ميزان حرارة ظاهر",
    isCritical: true,
    weight: 5,
  },
  {
    code: "MN107-28",
    sectionId: "storage_temperature",
    sectionAr: "التبريد والتسخين وحفظ الأغذية وسلامة المياه",
    labelAr: "كفاءة أجهزة التجميد بدرجة حرارة (-18 مئوية فأقل) وعدم إعادة تجميد المنتجات المذابة",
    isCritical: true,
    weight: 4,
  },
  {
    code: "MN107-29",
    sectionId: "storage_temperature",
    sectionAr: "التبريد والتسخين وحفظ الأغذية وسلامة المياه",
    labelAr: "حفظ الأغذية الساخنة في حافظات حرارية معتمدة بدرجة 60 مئوية فأعلى حتى البيع",
    isCritical: false,
    weight: 3,
  },
  {
    code: "MN107-30",
    sectionId: "storage_temperature",
    sectionAr: "التبريد والتسخين وحفظ الأغذية وسلامة المياه",
    labelAr: "رفع المواد الغذائية عن الأرضية بمقدار لا يقل عن 15 سم على أرفف غير قابلة للصدأ",
    isCritical: false,
    weight: 2,
  },
  {
    code: "MN107-31",
    sectionId: "storage_temperature",
    sectionAr: "التبريد والتسخين وحفظ الأغذية وسلامة المياه",
    labelAr: "سلامة عبوات مياه الشرب وتخزينها بعيدًا عن أشعة الشمس المباشرة ومصادر الحرارة",
    isCritical: true,
    weight: 4,
  },
  {
    code: "MN107-32",
    sectionId: "storage_temperature",
    sectionAr: "التبريد والتسخين وحفظ الأغذية وسلامة المياه",
    labelAr: "توفر طفاية حريق صالحة ومجموعة إسعافات أولية مصغرة وإجراءات سلامة كهربائية داخل المقصف",
    isCritical: false,
    weight: 2,
  },
] as const;

export const CANTEEN_MN107_BY_CODE: Readonly<Record<string, CanteenMn107ChecklistItem>> =
  Object.freeze(
    Object.fromEntries(CANTEEN_MN107_CHECKLIST.map(item => [item.code, item])),
  );

export interface CanteenChecklistEvaluation {
  readonly scorePercent: number;
  readonly earnedWeight: number;
  readonly maxWeight: number;
  readonly passedCount: number;
  readonly totalCount: number;
  readonly criticalFailuresCount: number;
  readonly failedItemCodes: readonly string[];
  readonly isPass: boolean;
}

export function evaluateCanteenChecklist(
  entries: readonly { code: string; passed: boolean; isCritical?: boolean }[],
): CanteenChecklistEvaluation {
  let earnedWeight = 0;
  let maxWeight = 0;
  let passedCount = 0;
  let criticalFailuresCount = 0;
  const failedItemCodes: string[] = [];

  for (const entry of entries) {
    const def = CANTEEN_MN107_BY_CODE[entry.code];
    const weight = def?.weight ?? 1;
    const isCritical = def?.isCritical ?? Boolean(entry.isCritical);
    maxWeight += weight;
    if (entry.passed) {
      earnedWeight += weight;
      passedCount += 1;
    } else {
      failedItemCodes.push(entry.code);
      if (isCritical) {
        criticalFailuresCount += 1;
      }
    }
  }

  const scorePercent =
    maxWeight > 0 ? Math.round((earnedWeight / maxWeight) * 100) : 0;
  const isPass = criticalFailuresCount === 0 && scorePercent >= 80;

  return {
    scorePercent,
    earnedWeight,
    maxWeight,
    passedCount,
    totalCount: entries.length,
    criticalFailuresCount,
    failedItemCodes,
    isPass,
  };
}

// ─── 25 Named Joint-Plan 1448H (MoE + MoH) School Health Programs ────────────

export interface JointPlan1448ProgramDef {
  readonly programCode: string;
  readonly ordinal: number;
  readonly titleAr: string;
  readonly domainAr:
    | "الفحص والوقاية"
    | "التغذية والبيئة الصحية"
    | "الأمراض المزمنة والطوارئ"
    | "التحصين والعدوى"
    | "الصحة النفسية والسلوكية"
    | "التوعية والشراكة الأسرية";
  readonly targetGroupAr: string;
  readonly recommendedTerm: "term1" | "term2" | "year_round";
  readonly linkedStandardCodes: readonly string[];
  readonly defaultKpiLabelAr: string;
  readonly requiresPrePostImpact: boolean;
}

export const JOINT_PLAN_1448H_PROGRAMS: readonly JointPlan1448ProgramDef[] = [
  {
    programCode: "JP1448-01",
    ordinal: 1,
    titleAr: "برنامج الفحص الاستكشافي الشامل للطلبة المستجدين",
    domainAr: "الفحص والوقاية",
    targetGroupAr: "الأول الابتدائي والرابع الابتدائي والأول المتوسط والأول الثانوي",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-10", "ETEC 3-2-1-3"],
    defaultKpiLabelAr: "نسبة الطلبة المفحوصين من إجمالي الفئة المستهدفة (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-02",
    ordinal: 2,
    titleAr: "برنامج صحة الفم والأسنان وتطبيق الفلورايد الوقائي",
    domainAr: "الفحص والوقاية",
    targetGroupAr: "طلبة المرحلة الابتدائية والطفولة المبكرة",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "ETEC 3-2-1-3"],
    defaultKpiLabelAr: "عدد الطلبة المستفيدين من الفحص والتوعية بصحة الفم والأسنان",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-03",
    ordinal: 3,
    titleAr: "برنامج فحص حدة الإبصار والكشف المبكر عن عيوب البصر",
    domainAr: "الفحص والوقاية",
    targetGroupAr: "جميع الصفوف المستهدفة بالفحص الاستكشافي",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-10"],
    defaultKpiLabelAr: "نسبة الحالات المحولة والمتابعة بعد فحص حدة الإبصار (%)",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-04",
    ordinal: 4,
    titleAr: "برنامج فحص السمع والكشف المبكر عن ضعف السمع",
    domainAr: "الفحص والوقاية",
    targetGroupAr: "الصفوف الأولية والمستجدون",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-10"],
    defaultKpiLabelAr: "عدد الطلبة المفحوصين والمحالين للمتابعة التخصصية",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-05",
    ordinal: 5,
    titleAr: "برنامج حصر وتصنيف ومتابعة الحالات الصحية المزمنة الـ 16",
    domainAr: "الأمراض المزمنة والطوارئ",
    targetGroupAr: "جميع طلبة المدرسة وأولياء الأمور",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-13", "ETEC 1-5-1-1", "ETEC 3-2-1-3"],
    defaultKpiLabelAr: "نسبة استكمال استمارة الحصر وتغطية شارات السلامة غير التشخيصية (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-06",
    ordinal: 6,
    titleAr: "برنامج التحصينات الأساسية والموسمية وموافقات أولياء الأمور (QR)",
    domainAr: "التحصين والعدوى",
    targetGroupAr: "الفئات المستهدفة بالتطعيمات وفق جدول وزارة الصحة",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-03"],
    defaultKpiLabelAr: "نسبة استكمال نماذج موافقات أولياء الأمور والتطعيم (%)",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-07",
    ordinal: 7,
    titleAr: "برنامج الرقابة اليومية على المقصف المدرسي وسلامة الغذاء (م ن 107)",
    domainAr: "التغذية والبيئة الصحية",
    targetGroupAr: "المقصف المدرسي ومشغلو التغذية",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-14", "ETEC 4-2-1-1"],
    defaultKpiLabelAr: "متوسط نسبة التزام المقصف المدرسي في جولات م ن 107 (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-08",
    ordinal: 8,
    titleAr: "برنامج تعزيز التغذية السليمة والإفطار الصحي اليومي",
    domainAr: "التغذية والبيئة الصحية",
    targetGroupAr: "جميع الطلبة وأولياء الأمور",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-03"],
    defaultKpiLabelAr: "نسبة تحسن ممارسة الإفطار الصحي في القياس القبلي/البعدي (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-09",
    ordinal: 9,
    titleAr: "برنامج مكافحة السمنة وتعزيز النشاط البدني واللياقة الصحية",
    domainAr: "التغذية والبيئة الصحية",
    targetGroupAr: "جميع الطلبة بالتنسيق مع معلمي التربية البدنية",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "ETEC 3-2-1-3"],
    defaultKpiLabelAr: "عدد الأنشطة البدنية التوعوية ونسبة مشاركة الطلبة (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-10",
    ordinal: 10,
    titleAr: "برنامج الوقاية من فقر الدم ونقص الفيتامينات والحديد",
    domainAr: "التغذية والبيئة الصحية",
    targetGroupAr: "طلبة المرحلتين المتوسطة والثانوية والصفوف العليا",
    recommendedTerm: "term2",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-13"],
    defaultKpiLabelAr: "نسبة الوعي الغذائي الوقائي بعد البرنامج (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-11",
    ordinal: 11,
    titleAr: "برنامج جاهزية العيادة المدرسية وجرد صناديق الإسعافات الأولية (HLT-INV)",
    domainAr: "الأمراض المزمنة والطوارئ",
    targetGroupAr: "العيادة المدرسية ومرافق المدرسة",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-14", "ETEC 4-2-1-1"],
    defaultKpiLabelAr: "نسبة جاهزية مستلزمات الإسعاف الصالحة للاستخدام (%)",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-12",
    ordinal: 12,
    titleAr: "برنامج التدريب على الإسعافات الأولية والإنعاش القلبي الرئوي",
    domainAr: "الأمراض المزمنة والطوارئ",
    targetGroupAr: "منسوبو المدرسة وفريق السلامة والطلبة",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-02", "SA-HEALTH-PERF-14"],
    defaultKpiLabelAr: "عدد المتدربين المعتمدين على مبادئ الإسعافات الأولية",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-13",
    ordinal: 13,
    titleAr: "برنامج خطط الاستجابة الطارئة الفردية والإخلاء الطبي المدرسي",
    domainAr: "الأمراض المزمنة والطوارئ",
    targetGroupAr: "اللجنة الصحية وفريق الطوارئ والمعلمون",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-13", "SA-HEALTH-PERF-14", "ETEC 4-2-1-1"],
    defaultKpiLabelAr: "نسبة إقرار المعلمين بالاطلاع على شارات السلامة الوقائية (%)",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-14",
    ordinal: 14,
    titleAr: "برنامج مكافحة العدوى والنظافة الشخصية وغسل اليدين السليم",
    domainAr: "التحصين والعدوى",
    targetGroupAr: "جميع طلبة المدرسة",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-14"],
    defaultKpiLabelAr: "نسبة الالتزام بتطبيق خطوات غسل اليدين ومستلزمات النظافة (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-15",
    ordinal: 15,
    titleAr: "برنامج الرصد الوبائي المبكر للأمراض المعدية والتبليغ الفوري",
    domainAr: "التحصين والعدوى",
    targetGroupAr: "العيادة المدرسية ومركز الرعاية الصحية الأولية",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-10", "SA-HEALTH-PERF-13"],
    defaultKpiLabelAr: "نسبة الالتزام بمهلة متابعة إحالات المركز الصحي خلال 3 أيام عمل (%)",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-16",
    ordinal: 16,
    titleAr: "برنامج سلامة مياه الشرب ونظافة الخزانات والبيئة المدرسية الصحية",
    domainAr: "التغذية والبيئة الصحية",
    targetGroupAr: "برادات المياه وخزانات المدرسة والفصول ودورات المياه",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-14", "ETEC 4-2-1-1"],
    defaultKpiLabelAr: "عدد جولات فحص المياه والبيئة الصحية المستوفاة شهريًا",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-17",
    ordinal: 17,
    titleAr: "برنامج الوقاية من الإجهاد الحراري وضربات الشمس وتعزيز الترطيب",
    domainAr: "التغذية والبيئة الصحية",
    targetGroupAr: "جميع الطلبة خلال فصول الحرارة والأنشطة الخارجية",
    recommendedTerm: "term2",
    linkedStandardCodes: ["SA-HEALTH-PERF-14", "ETEC 4-2-1-1"],
    defaultKpiLabelAr: "نسبة الالتزام بإرشادات الأنشطة الخارجية والترطيب المائي (%)",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-18",
    ordinal: 18,
    titleAr: "برنامج الوقاية من أضرار التبغ والتدخين والبدائل الإلكترونية (مدارس بلا تدخين)",
    domainAr: "الصحة النفسية والسلوكية",
    targetGroupAr: "طلبة المرحلتين المتوسطة والثانوية",
    recommendedTerm: "term2",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "ETEC 3-2-1-3"],
    defaultKpiLabelAr: "نسبة تحسن الوعي الوقائي ضد التدخين ومشتقاته (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-19",
    ordinal: 19,
    titleAr: "برنامج تعزيز الصحة النفسية والمرونة وجودة الحياة المدرسية",
    domainAr: "الصحة النفسية والسلوكية",
    targetGroupAr: "جميع الطلبة بالتعاون مع التوجيه الطلابي",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "ETEC 3-2-1-2"],
    defaultKpiLabelAr: "عدد ورش التوعية النفسية والمهارات الحياتية المنفذة",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-20",
    ordinal: 20,
    titleAr: "برنامج الاستخدام الصحي للأجهزة الذكية وسلامة الحقيبة المدرسية والقوام",
    domainAr: "الصحة النفسية والسلوكية",
    targetGroupAr: "جميع الطلبة وأولياء الأمور",
    recommendedTerm: "term1",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-03"],
    defaultKpiLabelAr: "نسبة مطابقة وزن الحقيبة المدرسية للمعدل الآمن (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-21",
    ordinal: 21,
    titleAr: "برنامج السلامة المرورية والوقاية من الحوادث والإصابات المدرسية",
    domainAr: "الأمراض المزمنة والطوارئ",
    targetGroupAr: "جميع الطلبة وسائقي النقل المدرسي",
    recommendedTerm: "term2",
    linkedStandardCodes: ["SA-HEALTH-PERF-14", "ETEC 4-2-1-1"],
    defaultKpiLabelAr: "نسبة انخفاض الإصابات المدرسية المسجلة في العيادة (%)",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-22",
    ordinal: 22,
    titleAr: "برنامج الشراكة الأسرية والتثقيف الصحي لأولياء الأمور والمجتمع",
    domainAr: "التوعية والشراكة الأسرية",
    targetGroupAr: "أولياء الأمور والمجتمع المحلي",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-03", "SA-HEALTH-PERF-12"],
    defaultKpiLabelAr: "عدد الرسائل التوعوية واللقاءات الأسرية الصحية المنفذة",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-23",
    ordinal: 23,
    titleAr: "برنامج تفعيل الأيام والمناسبات الصحية العالمية والوطنية المعتمدة",
    domainAr: "التوعية والشراكة الأسرية",
    targetGroupAr: "المجتمع المدرسي كاملًا",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-02"],
    defaultKpiLabelAr: "عدد الأيام الصحية المفعّلة والموثقة بشواهد أثر",
    requiresPrePostImpact: false,
  },
  {
    programCode: "JP1448-24",
    ordinal: 24,
    titleAr: "برنامج سفراء الصحة المدرسية والقيادة الصحية الطلابية",
    domainAr: "التوعية والشراكة الأسرية",
    targetGroupAr: "الطالبات والطلاب المتطوعون في جماعة الصحة المدرسية",
    recommendedTerm: "year_round",
    linkedStandardCodes: ["SA-HEALTH-PERF-12", "SA-HEALTH-PERF-05"],
    defaultKpiLabelAr: "عدد المبادرات الطلابية الصحية المنفذة بقيادة سفراء الصحة",
    requiresPrePostImpact: true,
  },
  {
    programCode: "JP1448-25",
    ordinal: 25,
    titleAr: "برنامج قياس الأثر القبلي والبعدي والتقييم الختامي لجاهزية الصحة المدرسية",
    domainAr: "التوعية والشراكة الأسرية",
    targetGroupAr: "لجنة الصحة المدرسية وإدارة المدرسة",
    recommendedTerm: "term2",
    linkedStandardCodes: ["SA-HEALTH-PERF-10", "SA-HEALTH-PERF-12", "SA-HEALTH-PERF-14"],
    defaultKpiLabelAr: "نسبة إنجاز الخطة المشتركة وتوثيق الأثر في المعايير الـ 14 (%)",
    requiresPrePostImpact: true,
  },
] as const;

// ─── 5 Health Committee Minutes Templates ────────────────────────────────────

export const HEALTH_COMMITTEE_MINUTE_CODES = [
  "HCM-01",
  "HCM-02",
  "HCM-03",
  "HCM-04",
  "HCM-05",
] as const;

export type HealthCommitteeMinuteCode =
  (typeof HEALTH_COMMITTEE_MINUTE_CODES)[number];

export interface HealthCommitteeMinuteTemplate {
  readonly code: HealthCommitteeMinuteCode;
  readonly ordinal: number;
  readonly titleAr: string;
  readonly meetingPeriodAr: string;
  readonly defaultAttendeeRolesAr: readonly string[];
  readonly defaultAgendaAr: readonly string[];
  readonly defaultDecisionsTemplateAr: readonly string[];
  readonly linkedStandardCodes: readonly string[];
}

export const HEALTH_COMMITTEE_MINUTE_TEMPLATES: readonly HealthCommitteeMinuteTemplate[] = [
  {
    code: "HCM-01",
    ordinal: 1,
    titleAr: "محضر الاجتماع التأسيسي للجنة الصحة المدرسية وإقرار الخطة المشتركة 1448هـ",
    meetingPeriodAr: "الأسبوع الأول من العام الدراسي",
    defaultAttendeeRolesAr: [
      "مدير / مديرة المدرسة (رئيس اللجنة)",
      "الموجه / الموجهة الصحية (مقرر اللجنة)",
      "وكيل / وكيلة الشؤون الطلابية",
      "الموجه / الموجهة الطلابية",
      "منسق / منسقة الأمن والسلامة المدرسية",
      "معلم / معلمة التربية البدنية",
    ],
    defaultAgendaAr: [
      "تشكيل لجنة الصحة المدرسية وتوزيع المهام والمسؤوليات",
      "استعراض واعتماد برامج الخطة المشتركة 1448هـ (25 برنامجًا صحيًا)",
      "إطلاق حملة استمارة الحصر الصحي للـ 16 حالة عبر رمز QR لأولياء الأمور",
      "مراجعة ضوابط سرية بيانات الطلبة وفق نظام حماية البيانات الشخصية (PDPL)",
    ],
    defaultDecisionsTemplateAr: [
      "اعتماد تشكيل لجنة الصحة المدرسية للعام الدراسي 1448هـ",
      "إطلاق رابط وباركود الحصر الصحي لأولياء الأمور مع تعميم التنبيهات الوقائية غير التشخيصية",
      "تحديد جدول الجولات اليومية للمقصف المدرسي (م ن 107) وفحص العيادة",
    ],
    linkedStandardCodes: ["SA-HEALTH-PERF-01", "SA-HEALTH-PERF-12"],
  },
  {
    code: "HCM-02",
    ordinal: 2,
    titleAr: "محضر مراجعة نتائج الحصر الصحي (الـ 16 حالة) وجاهزية العيادة والإسعافات",
    meetingPeriodAr: "الأسبوع الرابع من الفصل الدراسي الأول",
    defaultAttendeeRolesAr: [
      "مدير / مديرة المدرسة",
      "الموجه / الموجهة الصحية",
      "وكيل / وكيلة الشؤون الطلابية",
      "معلم / معلمة التربية البدنية",
      "رائد / رائدة النشاط الطلابي",
    ],
    defaultAgendaAr: [
      "عرض الإحصائيات الإجمالية المنزوعة الهوية لنتائج حصر الحالات الصحية الـ 16",
      "التحقق من تفعيل شارات السلامة الوقائية والإعفاءات البدنية دون إفشاء أي تشخيص طبي",
      "مراجعة جرد العيادة المدرسية وتواريخ صلاحية مستلزمات الإسعاف الأولي (HLT-INV)",
      "التأكد من تعميم التنبيهات الغذائية العامة المجهولة على مشغل المقصف عند اللزوم",
    ],
    defaultDecisionsTemplateAr: [
      "اعتماد التقرير الإحصائي المنزوع الهوية للحصر الصحي ورفعه لشواهد المعيار 13",
      "تعويض النواقص وإتلاف أي مستلزمات قريبة الانتهاء في العيادة وفق الإجراء النظامي",
      "إلزام إقرار المعلمين بالاطلاع على شارات السلامة الوقائية خلال 48 ساعة",
    ],
    linkedStandardCodes: ["SA-HEALTH-PERF-13", "SA-HEALTH-PERF-14"],
  },
  {
    code: "HCM-03",
    ordinal: 3,
    titleAr: "محضر متابعة الفحص الاستكشافي والتحصينات وإحالات المركز الصحي",
    meetingPeriodAr: "منتصف الفصل الدراسي الأول",
    defaultAttendeeRolesAr: [
      "مدير / مديرة المدرسة",
      "الموجه / الموجهة الصحية",
      "ممثل مركز الرعاية الصحية الأولية (عند التنسيق)",
      "وكيل / وكيلة الشؤون الطلابية",
      "الموجه / الموجهة الطلابية",
    ],
    defaultAgendaAr: [
      "مراجعة نسب إنجاز الفحص الاستكشافي (الإبصار، السمع، الأسنان، القياسات الحيوية)",
      "متابعة موافقات أولياء الأمور لحملات التطعيم والتحصينات عبر QR",
      "تحليل مؤشر التزام عودة ردود إحالات مركز الرعاية الصحية الأولية خلال 3 أيام عمل",
      "مراجعة تنبيهات أنماط زيارات العيادة المدرسية والإجراءات الوقائية المتخذة",
    ],
    defaultDecisionsTemplateAr: [
      "استكمال متابعة الإحالات المتأخرة بالتواصل المباشر مع أولياء الأمور",
      "توثيق نتائج الفحص الاستكشافي والتحليل الإحصائي في شواهد المعيار 10",
      "تحديد موعد حملة التوعية الأسرية المصاحبة للتطعيمات الموسمية",
    ],
    linkedStandardCodes: ["SA-HEALTH-PERF-03", "SA-HEALTH-PERF-10", "SA-HEALTH-PERF-12"],
  },
  {
    code: "HCM-04",
    ordinal: 4,
    titleAr: "محضر تقييم البيئة الصحية المدرسية وتقارير المقصف (م ن 107)",
    meetingPeriodAr: "نهاية الفصل الدراسي الأول / بداية الفصل الثاني",
    defaultAttendeeRolesAr: [
      "مدير / مديرة المدرسة",
      "الموجه / الموجهة الصحية",
      "وكيل / وكيلة الشؤون المدرسية",
      "منسق / منسقة الأمن والسلامة المدرسية",
    ],
    defaultAgendaAr: [
      "استعراض متوسط درجات الالتزام في فحوصات المقصف اليومية (م ن 107)",
      "مراجعة البلاغات المصعّدة إلى سجل الأمن والسلامة (SAFE-LOG) والتحقق من إغلاقها بشاهد",
      "تقييم جودة مياه الشرب ونظافة المرافق والتهوية والإنارة والوقاية من الإجهاد الحراري",
      "اعتماد التوصيات التصحيحية الموجهة لمشغل المقصف المدرسي",
    ],
    defaultDecisionsTemplateAr: [
      "توثيق إغلاق جميع ملاحظات المقصف الحرجة بإعادة فحص ناجح وموثق بالصور",
      "تنفيذ جولة صيانة وقائية لبرادات المياه ومخارج التهوية قبل ارتفاع درجات الحرارة",
      "إدراج تقرير البيئة الصحية ضمن شواهد المعيار 14 ومؤشر الامتثال في التقويم الذاتي",
    ],
    linkedStandardCodes: ["SA-HEALTH-PERF-14", "ETEC 4-2-1-1"],
  },
  {
    code: "HCM-05",
    ordinal: 5,
    titleAr: "محضر قياس الأثر الختامي واعتماد التقرير السنوي للصحة المدرسية 1448هـ",
    meetingPeriodAr: "نهاية العام الدراسي",
    defaultAttendeeRolesAr: [
      "مدير / مديرة المدرسة (رئيس اللجنة)",
      "الموجه / الموجهة الصحية (مقرر اللجنة)",
      "وكيل / وكيلة الشؤون الطلابية",
      "وكيل / وكيلة الشؤون المدرسية",
      "الموجه / الموجهة الطلابية",
    ],
    defaultAgendaAr: [
      "مراجعة نسب إنجاز الـ 25 برنامجًا في الخطة المشتركة 1448هـ ونتائج القياس القبلي/البعدي",
      "اعتماد التقرير التنفيذي الشامل للصحة المدرسية المنزوع الهوية (PDPL)",
      "تقييم جاهزية شواهد معايير الأداء الوظيفي الـ 14 ومؤشرات هيئة تقويم التعليم والتدريب",
      "توثيق التوصيات التطويرية لخطة العام الدراسي القادم 1449هـ",
    ],
    defaultDecisionsTemplateAr: [
      "اعتماد التقرير السنوي الختامي للصحة المدرسية ورفعه لإدارة المدرسة وملف الشواهد",
      "تكريم سفراء الصحة المدرسية والمنسوبين المشاركين في المبادرات الصحية",
      "حفظ الأرشيف الصحي المرمّز وتحديث قائمة النواقص لتجهيز بداية العام القادم",
    ],
    linkedStandardCodes: ["SA-HEALTH-PERF-10", "SA-HEALTH-PERF-12", "SA-HEALTH-PERF-13", "SA-HEALTH-PERF-14"],
  },
] as const;

// ─── 14 Official MoE Health Counselor / ETEC Standard Links (`REF003` p. 29) ─

export interface HealthStandardLinkDef {
  readonly ordinal: number;
  readonly standardCode: string;
  readonly titleAr: string;
  readonly weightPct: number;
  readonly etecIndicatorCodes: readonly string[];
  readonly smartDocCodes: readonly string[];
  readonly automatedEvidenceSourceAr: string;
  readonly isHealthSpecialized: boolean;
}

export const HEALTH_14_STANDARD_LINKS: readonly HealthStandardLinkDef[] = [
  {
    ordinal: 1,
    standardCode: "SA-HEALTH-PERF-01",
    titleAr: "أداء الواجبات الوظيفية",
    weightPct: 10,
    etecIndicatorCodes: ["ETEC 1-1-1-1"],
    smartDocCodes: ["SERS-HLT-01", "SERS-HLT-07"],
    automatedEvidenceSourceAr: "انتظام اجتماعات لجنة الصحة المدرسية (5 محاضر) وتنفيذ الجدول الزمني",
    isHealthSpecialized: false,
  },
  {
    ordinal: 2,
    standardCode: "SA-HEALTH-PERF-02",
    titleAr: "التفاعل مع المجتمع المهني",
    weightPct: 10,
    etecIndicatorCodes: ["ETEC 1-4-1-1"],
    smartDocCodes: ["SERS-HLT-09", "SERS-HLT-12"],
    automatedEvidenceSourceAr: "ورش الإسعافات الأولية للمنسوبين ومجتمعات التعلم الصحية مع المعلمين والبدنية",
    isHealthSpecialized: false,
  },
  {
    ordinal: 3,
    standardCode: "SA-HEALTH-PERF-03",
    titleAr: "التفاعل مع أولياء الأمور",
    weightPct: 10,
    etecIndicatorCodes: ["ETEC 1-3-1-1", "ETEC 3-2-1-3"],
    smartDocCodes: ["SERS-HLT-05", "SERS-HLT-08", "SERS-HLT-11"],
    automatedEvidenceSourceAr: "استجابات حملات QR للـ 16 حالة والتطعيم وإشعارات الزيارات والإحالات الأسرية",
    isHealthSpecialized: false,
  },
  {
    ordinal: 4,
    standardCode: "SA-HEALTH-PERF-04",
    titleAr: "التنويع في استراتيجيات التدريس",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 2-1-1-2"],
    smartDocCodes: ["SERS-HLT-09"],
    automatedEvidenceSourceAr: "تنويع أساليب التوعية والتثقيف الصحي التفاعلي للطلبة",
    isHealthSpecialized: false,
  },
  {
    ordinal: 5,
    standardCode: "SA-HEALTH-PERF-05",
    titleAr: "تحسين نتائج المتعلمين",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 3-1-1-1", "ETEC 3-2-1-3"],
    smartDocCodes: ["SERS-HLT-10", "SERS-HLT-13"],
    automatedEvidenceSourceAr: "إزالة المعوقات الصحية (الإبصار، السمع، الأمراض المزمنة) الداعمة للتحصيل الدراسي",
    isHealthSpecialized: false,
  },
  {
    ordinal: 6,
    standardCode: "SA-HEALTH-PERF-06",
    titleAr: "إعداد وتنفيذ خطة التعلم",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 2-1-1-1"],
    smartDocCodes: ["SERS-HLT-01"],
    automatedEvidenceSourceAr: "التخطيط الفصلي المنظم للأنشطة التوعوية والوقائية وفق التقويم الدراسي 1448هـ",
    isHealthSpecialized: false,
  },
  {
    ordinal: 7,
    standardCode: "SA-HEALTH-PERF-07",
    titleAr: "توظيف تقنيات ووسائل التعلم المناسبة",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 2-1-1-3"],
    smartDocCodes: ["SERS-HLT-02", "SERS-HLT-08", "SERS-HLT-14"],
    automatedEvidenceSourceAr: "توظيف بوابات QR الرقمية والتقارير الفورية والوسائط التوعوية التفاعلية",
    isHealthSpecialized: false,
  },
  {
    ordinal: 8,
    standardCode: "SA-HEALTH-PERF-08",
    titleAr: "تهيئة بيئة تعليمية",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 4-1-1-1", "ETEC 4-2-1-1"],
    smartDocCodes: ["SERS-HLT-03", "SERS-HLT-06"],
    automatedEvidenceSourceAr: "ضمان التكييفات الصفية والشارات الوقائية غير التشخيصية لبيئة آمنة وداعمة",
    isHealthSpecialized: false,
  },
  {
    ordinal: 9,
    standardCode: "SA-HEALTH-PERF-09",
    titleAr: "الإدارة الصفية",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 2-1-1-4"],
    smartDocCodes: ["SERS-HLT-03"],
    automatedEvidenceSourceAr: "تنظيم إجراءات السلامة والاستجابة السريعة داخل الفصول وساحات الأنشطة",
    isHealthSpecialized: false,
  },
  {
    ordinal: 10,
    standardCode: "SA-HEALTH-PERF-10",
    titleAr: "تحليل نتائج المتعلمين وتشخيص مستوياتهم",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 2-2-1-1", "ETEC 3-2-1-3"],
    smartDocCodes: ["SERS-HLT-04", "SERS-HLT-05", "SERS-HLT-10", "SERS-HLT-14"],
    automatedEvidenceSourceAr: "تحليل أنماط زيارات العيادة ونتائج الفحص الاستكشافي ونسبة إغلاق إحالات المركز الصحي",
    isHealthSpecialized: false,
  },
  {
    ordinal: 11,
    standardCode: "SA-HEALTH-PERF-11",
    titleAr: "تنوع أساليب التقويم",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 2-2-1-2"],
    smartDocCodes: ["SERS-HLT-13"],
    automatedEvidenceSourceAr: "استخدام أدوات القياس القبلي والبعدي لقياس الأثر الصحي والتوعوي للبرامج",
    isHealthSpecialized: false,
  },
  {
    ordinal: 12,
    standardCode: "SA-HEALTH-PERF-12",
    titleAr: "تنفيذ الخطة المشتركة للبرامج الصحية المدرسية",
    weightPct: 15,
    etecIndicatorCodes: ["ETEC 3-2-1-3", "ETEC-COMP-05"],
    smartDocCodes: ["SERS-HLT-01", "SERS-HLT-08", "SERS-HLT-09", "SERS-HLT-13", "SERS-HLT-14"],
    automatedEvidenceSourceAr: "تنفيذ الـ 25 برنامجًا مسمّى للخطة المشتركة 1448هـ مع تقارير الإنجاز وقياس الأثر",
    isHealthSpecialized: true,
  },
  {
    ordinal: 13,
    standardCode: "SA-HEALTH-PERF-13",
    titleAr: "حصر الحالات الصحية للمتعلمين",
    weightPct: 5,
    etecIndicatorCodes: ["ETEC 1-5-1-1", "ETEC 3-2-1-3", "ETEC-COMP-05"],
    smartDocCodes: ["SERS-HLT-02", "SERS-HLT-03", "SERS-HLT-04", "SERS-HLT-10"],
    automatedEvidenceSourceAr: "حملة الحصر الـ 16 حالة عبر QR والتصنيف والمتابعة الدورية وشارات السلامة PDPL",
    isHealthSpecialized: true,
  },
  {
    ordinal: 14,
    standardCode: "SA-HEALTH-PERF-14",
    titleAr: "تهيئة البيئة الصحية المدرسية",
    weightPct: 10,
    etecIndicatorCodes: ["ETEC 4-2-1-1", "ETEC-COMP-05"],
    smartDocCodes: ["SERS-HLT-04", "SERS-HLT-06", "SERS-HLT-11", "SERS-HLT-12"],
    automatedEvidenceSourceAr: "جولات المقصف اليومية (م ن 107) والتصعيد لـ SAFE-LOG وجرد العيادة (HLT-INV) وسلامة المياه",
    isHealthSpecialized: true,
  },
] as const;

// ─── Deterministic Health Utility Helpers ────────────────────────────────────

/**
 * Formats a deterministic PDPL student alias code (`STU-<org>-<seq>`).
 */
export function formatStudentAliasCode(organizationId: number, sequenceNumber: number): string {
  const paddedSeq = String(Math.max(1, Math.trunc(sequenceNumber))).padStart(4, "0");
  return `STU-${Math.max(1, Math.trunc(organizationId))}-${paddedSeq}`;
}

/**
 * Computes the PHC referral follow-up SLA deadline adding N Saudi school working days
 * (Sunday=0 .. Thursday=4; skips Friday=5 and Saturday=6).
 */
export function computePhcDueFollowUpAt(
  issuedAt: Date,
  schoolWorkingDays = 3,
): Date {
  const result = new Date(issuedAt.getTime());
  let added = 0;
  while (added < schoolWorkingDays) {
    result.setUTCDate(result.getUTCDate() + 1);
    const day = result.getUTCDay();
    if (day !== 5 && day !== 6) {
      added += 1;
    }
  }
  return result;
}

/**
 * Returns true if an inventory batch expiry date (YYYY-MM-DD or Date) is expired
 * as of the reference date (UTC date comparison, inclusive of expiry date <= today).
 */
export function isHealthBatchExpired(
  expiryDate: string | Date | null | undefined,
  referenceDate: Date = new Date(),
): boolean {
  if (!expiryDate) return false;
  const parsed =
    expiryDate instanceof Date ? expiryDate : new Date(`${expiryDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return true;
  const refUtcMidnight = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );
  const expUtcMidnight = Date.UTC(
    parsed.getUTCFullYear(),
    parsed.getUTCMonth(),
    parsed.getUTCDate(),
  );
  return expUtcMidnight <= refUtcMidnight;
}

/**
 * Computes the nearest non-zero batch expiry date for an `HLT-INV` item.
 */
export function computeNearestExpiryDate(
  batches: readonly HealthInventoryBatch[],
): Date | null {
  let nearest: Date | null = null;
  for (const batch of batches) {
    if (batch.qty <= 0) continue;
    const d = new Date(`${batch.expiryDate.slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime())) continue;
    if (!nearest || d.getTime() < nearest.getTime()) {
      nearest = d;
    }
  }
  return nearest;
}

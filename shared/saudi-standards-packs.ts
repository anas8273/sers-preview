import {
  ARCHIVED_LEGACY_PERFORMANCE_MODELS,
  GUIDANCE_ONLY_ROLE_MODELS,
  OFFICIAL_MOE_ED2_MODELS,
  OFFICIAL_MOE_ED2_MODELS_LIST,
  resolveCanonicalCriterionForModel,
  TEACHER_PERFORMANCE_MODEL,
  type OfficialPerformanceModelKey,
} from "./teacher-performance-model";
import type { AssetScanStatus, AssetVerificationStatus } from "./evidence-readiness";

export const OFFICIAL_STANDARD_PACK_IDS = [
  "saudi-teacher-performance-11",
  "saudi-activity-leader-performance-15",
  "saudi-health-counselor-performance-14",
  "saudi-kindergarten-performance-19",
  "saudi-lab-technician-performance-13",
  "saudi-counselor-performance-13",
  "saudi-vice-principal-performance-19",
  "saudi-principal-performance-19",
  "saudi-teacher-eval-7",
  "saudi-teacher-standards-11",
  "etec-school-accreditation-10",
] as const;

export type OfficialStandardPackId = (typeof OFFICIAL_STANDARD_PACK_IDS)[number];

export const ARCHIVED_LEGACY_PACK_IDS = [
  "legacy-health-counselor-v1",
  "legacy-special-ed-v1",
] as const;

export type ArchivedLegacyPackId = (typeof ARCHIVED_LEGACY_PACK_IDS)[number];

export type OfficialStandardSeed = {
  packId: OfficialStandardPackId;
  packTitle: string;
  standardKey: string;
  version: string;
  title: string;
  weightPercent?: number;
  domainLabel: string;
  modelKey?: OfficialPerformanceModelKey;
  roleAr?: string;
  canonicalCriterionId?: string;
  sourcePage?: number;
  coveredSpecialtyRoles?: readonly string[];
};

export type ArchivedLegacyStandardSeed = {
  packId: ArchivedLegacyPackId;
  packTitle: string;
  standardKey: string;
  version: string;
  title: string;
  weightPercent: number;
  domainLabel: string;
  archivedSuperseded: true;
  supersededBy: string;
  supersededAt: string;
  targetStandardKey: string;
};

// Same purpose for these seven rows only. Reusing a link is an explicit decision by its owner.
export const LEGACY_TEACHER_PERFORMANCE_LINKS: Readonly<Record<string, string>> = {
  "SA-EVAL7-01": "SA-TEACHER-PERF-01",
  "SA-EVAL7-02": "SA-TEACHER-PERF-02",
  "SA-EVAL7-03": "SA-TEACHER-PERF-03",
  "SA-EVAL7-04": "SA-TEACHER-PERF-04",
  "SA-EVAL7-05": "SA-TEACHER-PERF-05",
  "SA-EVAL7-06": "SA-TEACHER-PERF-06",
  "SA-EVAL7-07": "SA-TEACHER-PERF-07",
};

// Non-destructive historical mappings from pre-MoE-Ed.2 archived models (A01/A02/A37).
export const LEGACY_HEALTH_COUNSELOR_LINKS: Readonly<Record<string, string>> = Object.fromEntries(
  OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria.map(criterion => [
    `LEGACY-HC-V1-${String(criterion.ordinal).padStart(2, "0")}`,
    criterion.key,
  ]),
);

export const LEGACY_SPECIAL_ED_LINKS: Readonly<Record<string, string>> = Object.fromEntries(
  OFFICIAL_MOE_ED2_MODELS.teacher.criteria.map(criterion => [
    `LEGACY-SE-V1-${String(criterion.ordinal).padStart(2, "0")}`,
    criterion.key,
  ]),
);

export const OFFICIAL_SAUDI_STANDARD_SEEDS: readonly OfficialStandardSeed[] = [
  ...TEACHER_PERFORMANCE_MODEL.criteria.map((criterion, idx) => {
    const officialTeacherCriterion = OFFICIAL_MOE_ED2_MODELS.teacher.criteria[idx];
    return {
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      packTitle: TEACHER_PERFORMANCE_MODEL.title,
      standardKey: criterion.key,
      version: TEACHER_PERFORMANCE_MODEL.version,
      title: criterion.title,
      weightPercent: criterion.weight,
      domainLabel: "نموذج المعلم · صفحة 14",
      modelKey: "teacher" as const,
      roleAr: OFFICIAL_MOE_ED2_MODELS.teacher.roleAr,
      canonicalCriterionId: officialTeacherCriterion?.id,
      sourcePage: OFFICIAL_MOE_ED2_MODELS.teacher.sourcePage,
      coveredSpecialtyRoles: OFFICIAL_MOE_ED2_MODELS.teacher.coveredSpecialtyRoles,
    };
  }),
  ...OFFICIAL_MOE_ED2_MODELS_LIST.filter(m => m.modelKey !== "teacher").flatMap(model =>
    model.criteria.map(criterion => ({
      packId: model.packId as OfficialStandardPackId,
      packTitle: `نموذج تقييم أداء ${model.roleAr} · الإصدار الثاني`,
      standardKey: criterion.key,
      version: model.version,
      title: criterion.titleAr,
      weightPercent: criterion.weightPct,
      domainLabel: `${model.roleAr} · صفحة ${model.sourcePage}`,
      modelKey: model.modelKey,
      roleAr: model.roleAr,
      canonicalCriterionId: criterion.id,
      sourcePage: model.sourcePage,
    })),
  ),
  // Historical identifiers, titles and weights remain addressable for existing links.
  {
    packId: "saudi-teacher-eval-7",
    packTitle: "عناصر تقييم الأداء الوظيفي للمعلم (7 عناصر)",
    standardKey: "SA-EVAL7-01",
    version: "2026.1",
    title: "أداء الواجبات الوظيفية",
    weightPercent: 10,
    domainLabel: "الانضباط والمسؤولية المهنية",
  },
  {
    packId: "saudi-teacher-eval-7",
    packTitle: "عناصر تقييم الأداء الوظيفي للمعلم (7 عناصر)",
    standardKey: "SA-EVAL7-02",
    version: "2026.1",
    title: "التفاعل مع المجتمع المهني",
    weightPercent: 10,
    domainLabel: "مجتمعات التعلم المهنية وتبادل الخبرات",
  },
  {
    packId: "saudi-teacher-eval-7",
    packTitle: "عناصر تقييم الأداء الوظيفي للمعلم (7 عناصر)",
    standardKey: "SA-EVAL7-03",
    version: "2026.1",
    title: "التفاعل مع أولياء الأمور",
    weightPercent: 10,
    domainLabel: "الشراكة الأسرية والتواصل التربوي",
  },
  {
    packId: "saudi-teacher-eval-7",
    packTitle: "عناصر تقييم الأداء الوظيفي للمعلم (7 عناصر)",
    standardKey: "SA-EVAL7-04",
    version: "2026.1",
    title: "التنوع في استراتيجيات التدريس",
    weightPercent: 20,
    domainLabel: "الممارسة التدريسية الفاعلة",
  },
  {
    packId: "saudi-teacher-eval-7",
    packTitle: "عناصر تقييم الأداء الوظيفي للمعلم (7 عناصر)",
    standardKey: "SA-EVAL7-05",
    version: "2026.1",
    title: "تحسين نتائج المتعلمين",
    weightPercent: 20,
    domainLabel: "الفاقد التعليمي والإثراء وقياس الأثر",
  },
  {
    packId: "saudi-teacher-eval-7",
    packTitle: "عناصر تقييم الأداء الوظيفي للمعلم (7 عناصر)",
    standardKey: "SA-EVAL7-06",
    version: "2026.1",
    title: "إعداد وتنفيذ خطة التعلم",
    weightPercent: 10,
    domainLabel: "التخطيط وتوزيع المنهج والأهداف",
  },
  {
    packId: "saudi-teacher-eval-7",
    packTitle: "عناصر تقييم الأداء الوظيفي للمعلم (7 عناصر)",
    standardKey: "SA-EVAL7-07",
    version: "2026.1",
    title: "توظيف تقنيات ووسائل التعلم المناسبة",
    weightPercent: 20,
    domainLabel: "التعليم الرقمي والوسائل المساندة",
  },

  // 2. المعايير المهنية للمعلمين (11 معيارًا)
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-01",
    version: "2026.1",
    title: "الالتزام بالقيم الإسلامية الوسطية وأخلاقيات المهنة",
    domainLabel: "القيم والمسؤوليات المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-02",
    version: "2026.1",
    title: "التطوير المهني المستمر",
    domainLabel: "القيم والمسؤوليات المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-03",
    version: "2026.1",
    title: "التفاعل المهني مع التربويين والمجتمع",
    domainLabel: "القيم والمسؤوليات المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-04",
    version: "2026.1",
    title: "الإلمام بالمهارات اللغوية والكمية",
    domainLabel: "المعرفة المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-05",
    version: "2026.1",
    title: "معرفة المتعلم وكيفية تعلمه",
    domainLabel: "المعرفة المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-06",
    version: "2026.1",
    title: "معرفة محتوى التخصص وطرق تدريسه",
    domainLabel: "المعرفة المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-07",
    version: "2026.1",
    title: "التخطيط للتدريس وتنفيذه",
    domainLabel: "الممارسة المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-08",
    version: "2026.1",
    title: "تهيئة بيئات تعلم تفاعلية وداعمة للمتعلم",
    domainLabel: "الممارسة المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-09",
    version: "2026.1",
    title: "تقويم أداء المتعلمين وتوظيف نتائجه",
    domainLabel: "الممارسة المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-10",
    version: "2026.1",
    title: "دعم التعلم الشامل ومراعاة الفروق الفردية",
    domainLabel: "الممارسة المهنية",
  },
  {
    packId: "saudi-teacher-standards-11",
    packTitle: "المعايير المهنية للمعلمين (11 معيارًا)",
    standardKey: "SA-STD11-11",
    version: "2026.1",
    title: "المبادرات التربوية والقيادة المدرسية المساندة",
    domainLabel: "الممارسة المهنية",
  },

  // Preserve the school pack keys and versions already linked to evidence.
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-1-1",
    version: "2026.2",
    title: "1-1 التخطيط (الخطة التشغيلية ومتابعة تنفيذها وتطويرها)",
    domainLabel: "المجال الأول: الإدارة المدرسية",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-1-2",
    version: "2026.2",
    title: "1-2 قيادة العملية التعليمية (القيم والهوية والانضباط والسلوك والمواهب)",
    domainLabel: "المجال الأول: الإدارة المدرسية",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-1-3",
    version: "2026.2",
    title: "1-3 المجتمع المدرسي (العلاقات الإيجابية ومشاركة الأسرة والشراكة المجتمعية)",
    domainLabel: "المجال الأول: الإدارة المدرسية",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-1-4",
    version: "2026.2",
    title: "1-4 التطوير المؤسسي (الرخص المهنية والتطوير المهني والتقويم الذاتي وخطة التحسين)",
    domainLabel: "المجال الأول: الإدارة المدرسية",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-2-1",
    version: "2026.2",
    title: "2-1 بناء خبرات التعلم (تكافؤ الفرص وتنويع الاستراتيجيات والتقنية والمهارات العليا)",
    domainLabel: "المجال الثاني: التعليم والتعلم",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-2-2",
    version: "2026.2",
    title: "2-2 تقويم التعلم (تنوع أدوات التقويم وتحليل النتائج والتغذية الراجعة)",
    domainLabel: "المجال الثاني: التعليم والتعلم",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-3-1",
    version: "2026.2",
    title: "3-1 التحصيل التعليمي (مستوى الأداء والتقدم في القراءة والرياضيات والعلوم — نافس)",
    domainLabel: "المجال الثالث: نواتج التعلم",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-3-2",
    version: "2026.2",
    title: "3-2 التطور الشخصي والصحي والاجتماعي (القيم والممارسات الصحية والتطوع والتعلم الذاتي)",
    domainLabel: "المجال الثالث: نواتج التعلم",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-4-1",
    version: "2026.2",
    title: "4-1 المبنى المدرسي (ملاءمة المبنى والفصول والمعامل ومصادر التعلم والوصول الشامل)",
    domainLabel: "المجال الرابع: البيئة المدرسية",
  },
  {
    packId: "etec-school-accreditation-10",
    packTitle: "معايير التقويم المدرسي الداخلي",
    standardKey: "ETEC-SCH-4-2",
    version: "2026.2",
    title: "4-2 الأمن والسلامة (متطلبات السلامة والصيانة الدورية ونظافة المرافق)",
    domainLabel: "المجال الرابع: البيئة المدرسية",
  },
];

const ARCHIVED_HEALTH_META = ARCHIVED_LEGACY_PERFORMANCE_MODELS.find(
  m => m.legacyModelId === "legacy-health-counselor-v1",
)!;
const ARCHIVED_SPECIAL_ED_META = ARCHIVED_LEGACY_PERFORMANCE_MODELS.find(
  m => m.legacyModelId === "legacy-special-ed-v1",
)!;

/**
 * Non-destructive read-only archive of superseded pre-MoE-Ed.2 performance packs
 * (`legacy-health-counselor-v1` and `legacy-special-ed-v1`).
 * Kept separate from active `OFFICIAL_SAUDI_STANDARD_SEEDS` so historical cycles remain
 * addressable and auditable without activating superseded weights for new cycles (A01/A02/A37).
 */
export const ARCHIVED_LEGACY_STANDARD_SEEDS: readonly ArchivedLegacyStandardSeed[] = [
  ...OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria.map((criterion, idx) => ({
    packId: "legacy-health-counselor-v1" as const,
    packTitle: "النموذج التاريخي المؤرشف للموجّه الصحي (ما قبل الإصدار الثاني)",
    standardKey: `LEGACY-HC-V1-${String(criterion.ordinal).padStart(2, "0")}`,
    version: ARCHIVED_HEALTH_META.version,
    title: criterion.titleAr,
    weightPercent: ARCHIVED_HEALTH_META.historicalWeightsPct[idx] ?? criterion.weightPct,
    domainLabel: "أرشيف تاريخي · مستبدل بالإصدار الثاني ص 29",
    archivedSuperseded: true as const,
    supersededBy: ARCHIVED_HEALTH_META.supersededBy,
    supersededAt: ARCHIVED_HEALTH_META.supersededAt,
    targetStandardKey: criterion.key,
  })),
  ...OFFICIAL_MOE_ED2_MODELS.teacher.criteria.map((criterion, idx) => ({
    packId: "legacy-special-ed-v1" as const,
    packTitle: "النموذج التاريخي المؤرشف للتربية الخاصة (ما قبل الإصدار الثاني)",
    standardKey: `LEGACY-SE-V1-${String(criterion.ordinal).padStart(2, "0")}`,
    version: ARCHIVED_SPECIAL_ED_META.version,
    title:
      criterion.ordinal === 9
        ? "التقييم التشخيصي وإعداد الخطط التربوية الفردية"
        : criterion.titleAr,
    weightPercent: ARCHIVED_SPECIAL_ED_META.historicalWeightsPct[idx] ?? criterion.weightPct,
    domainLabel: "أرشيف تاريخي · مستبدل بنموذج المعلم الإصدار الثاني ص 14",
    archivedSuperseded: true as const,
    supersededBy: ARCHIVED_SPECIAL_ED_META.supersededBy,
    supersededAt: ARCHIVED_SPECIAL_ED_META.supersededAt,
    targetStandardKey: criterion.key,
  })),
];

export const GUIDANCE_ONLY_PACK_SUMMARIES = GUIDANCE_ONLY_ROLE_MODELS.map(model => ({
  roleKey: model.roleKey,
  roleAr: model.roleAr,
  packId: model.packId,
  version: model.version,
  validationStatus: model.validationStatus,
  officialScoringEnabled: model.officialScoringEnabled,
})) as ReadonlyArray<{
  roleKey: string;
  roleAr: string;
  packId: string;
  version: string;
  validationStatus: "guidance_only";
  officialScoringEnabled: false;
}>;

export function getOfficialStandardSeedsByPack(
  packId: OfficialStandardPackId,
): readonly OfficialStandardSeed[] {
  return OFFICIAL_SAUDI_STANDARD_SEEDS.filter(seed => seed.packId === packId);
}

export function getOfficialMoEEd2SeedSummary() {
  const models = OFFICIAL_MOE_ED2_MODELS_LIST.map(model => {
    const seeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(s => s.packId === model.packId);
    const weightSum = seeds.reduce((sum, s) => sum + (s.weightPercent ?? 0), 0);
    return {
      modelNumber: model.modelNumber,
      modelKey: model.modelKey,
      roleAr: model.roleAr,
      packId: model.packId as OfficialStandardPackId,
      version: model.version,
      sourcePage: model.sourcePage,
      criteriaCount: model.criteria.length,
      seededCount: seeds.length,
      weightSum,
      ...(model.coveredSpecialtyRoles ? { coveredSpecialtyRoles: [...model.coveredSpecialtyRoles] } : {}),
    };
  });
  return {
    officialModelsCount: models.length,
    totalOfficialCriteria: models.reduce((sum, m) => sum + m.criteriaCount, 0),
    totalSeededOfficialCriteria: models.reduce((sum, m) => sum + m.seededCount, 0),
    models,
    historicalPacks: {
      teacherEval7Count: getOfficialStandardSeedsByPack("saudi-teacher-eval-7").length,
      teacherProfessionalStandards11Count: getOfficialStandardSeedsByPack("saudi-teacher-standards-11").length,
      etecSchoolAccreditation10Count: getOfficialStandardSeedsByPack("etec-school-accreditation-10").length,
      archivedLegacyPackIds: [...ARCHIVED_LEGACY_PACK_IDS],
      archivedLegacySeedCount: ARCHIVED_LEGACY_STANDARD_SEEDS.length,
    },
    guidanceOnlyRolesCount: GUIDANCE_ONLY_PACK_SUMMARIES.length,
  };
}

export function assetMatchesEvidenceMatrix(
  packId: OfficialStandardPackId | "all",
  schoolId: number | undefined,
  asset: { ownerType?: "personal" | "organization"; ownerOrganizationId?: number | null },
) {
  const schoolScope = packId === "etec-school-accreditation-10" || (packId === "all" && schoolId !== undefined);
  return schoolScope
    ? schoolId !== undefined && asset.ownerType === "organization" && asset.ownerOrganizationId === schoolId
    : asset.ownerType === "personal";
}

export type SmartEvidenceAssetRole =
  | "execution_proof"
  | "supporting_material"
  | "impact_measurement";

export type SmartEvidenceStandardRow = {
  standardVersionId: number;
  standardKey: string;
  version: string;
  title: string;
  packId: string | null;
  weightPercent: number | null;
  domainLabel: string | null;
  status: "verified_proof" | "file_linked" | "supporting" | "rejected_relevance" | "missing";
  verificationStatus: AssetVerificationStatus;
  linkedAssets: Array<{
    assetId: number;
    title: string;
    kind: string;
    isFile: boolean;
    role?: SmartEvidenceAssetRole;
    note: string | null;
    scanStatus?: AssetScanStatus;
    verificationStatus: AssetVerificationStatus;
    verifiedByName?: string | null;
    verifiedAt?: string | null;
    observedAt?: string | null;
    viaShareGrant?: boolean;
  }>;
};

export type SeparatedCoverageMetric = {
  count: number;
  denominator: number;
  percent: number;
  labelAr: string;
};

export type SmartEvidenceMatrixSummary = {
  totalStandards: number;
  denominator: number;
  coveredStandards: number;
  executionProofStandards: number;
  supportingOnlyStandards: number;
  pendingReviewStandards: number;
  rejectedOnlyStandards: number;
  missingStandards: number;
  verifiedStandards: number;
  selfRatedStandards: number;
  standardsWithFile: number;
  coveragePercent: number;
  verifiedCoveragePercent: number;
  weightedCoveragePercent: number | null;
  metricsSummary: {
    selfRating: SeparatedCoverageMetric;
    linkedCoverage: SeparatedCoverageMetric;
    supportingOnly: SeparatedCoverageMetric;
    verified: SeparatedCoverageMetric;
  };
  rows: SmartEvidenceStandardRow[];
};

export function buildSmartEvidenceCoverage(input: {
  packId?: OfficialStandardPackId | "all";
  allowNonDefaultVersion?: boolean;
  academicYear?: string;
  selfRatings?: Readonly<Record<string, { score?: number } | undefined>>;
  standards: Array<{
    id: number;
    standardKey: string;
    version: string;
    title: string;
    data?: Record<string, unknown> | null;
  }>;
  assets: Array<{
    id: number;
    title: string;
    kind: string;
    scanStatus?: AssetScanStatus;
    viaShareGrant?: boolean;
    materialRole?: SmartEvidenceAssetRole;
    countsAsExecutionProof?: boolean;
  }>;
  links: Array<{
    assetId: number;
    standardVersionId: number;
    role?: SmartEvidenceAssetRole;
    note: string | null;
    verificationStatus?: AssetVerificationStatus;
    verifiedByName?: string | null;
    verifiedAt?: string | null;
    observedAt?: string | null;
  }>;
}): SmartEvidenceMatrixSummary {
  const assetById = new Map(input.assets.map(asset => [asset.id, asset]));
  const seedByKey = new Map(OFFICIAL_SAUDI_STANDARD_SEEDS.map(seed => [seed.standardKey, seed]));
  const linksByStandard = new Map<
    number,
    Array<{
      assetId: number;
      role?: SmartEvidenceAssetRole;
      note: string | null;
      verificationStatus: AssetVerificationStatus;
      verifiedByName?: string | null;
      verifiedAt?: string | null;
      observedAt?: string | null;
    }>
  >();

  for (const link of input.links) {
    if (!assetById.has(link.assetId)) continue;
    const list = linksByStandard.get(link.standardVersionId) ?? [];
    list.push({
      assetId: link.assetId,
      role: link.role,
      note: link.note,
      verificationStatus: link.verificationStatus ?? "pending_review",
      verifiedByName: link.verifiedByName ?? null,
      verifiedAt: link.verifiedAt ?? null,
      observedAt: link.observedAt ?? null,
    });
    linksByStandard.set(link.standardVersionId, list);
  }

  let coveredStandards = 0;
  let executionProofStandards = 0;
  let supportingOnlyStandards = 0;
  let pendingReviewStandards = 0;
  let rejectedOnlyStandards = 0;
  let missingStandards = 0;
  let verifiedStandards = 0;
  let standardsWithFile = 0;
  let totalWeight = 0;
  let earnedWeight = 0;

  const officialModel = OFFICIAL_MOE_ED2_MODELS_LIST.find(m => m.packId === input.packId) ?? null;
  const isDefaultOfficialModel =
    Boolean(officialModel) && !input.allowNonDefaultVersion && !input.academicYear?.trim();
  const standards = isDefaultOfficialModel && officialModel
    ? input.standards.filter(
        std =>
          std.version === officialModel.version &&
          seedByKey.get(std.standardKey)?.packId === officialModel.packId,
      )
    : input.standards;
  const rows: SmartEvidenceStandardRow[] = standards.map(std => {
    const seed = seedByKey.get(std.standardKey);
    const data = std.data && typeof std.data === "object" ? std.data : undefined;
    const packId = typeof data?.packId === "string" ? data.packId : seed?.packId ?? null;
    const weightPercent = isDefaultOfficialModel
      ? seed?.weightPercent ?? null
      : typeof data?.weightPercent === "number" ? data.weightPercent : seed?.weightPercent ?? null;
    const storedDomainLabel = typeof data?.domainLabel === "string" ? data.domainLabel : null;
    const domainLabel = seed?.packId === "etec-school-accreditation-10" && seed.version === std.version
      ? seed.domainLabel
      : storedDomainLabel ?? seed?.domainLabel ?? null;

    const rawLinks = linksByStandard.get(std.id) ?? [];
    const linkedAssets = rawLinks
      .map(link => {
        const asset = assetById.get(link.assetId);
        if (!asset) return null;
        const effectiveRole =
          link.role === "supporting_material" ||
          asset.materialRole === "supporting_material" ||
          asset.countsAsExecutionProof === false
            ? ("supporting_material" as const)
            : link.role;
        return {
          assetId: asset.id,
          title: asset.title,
          kind: asset.kind,
          isFile: asset.kind === "file",
          ...(effectiveRole ? { role: effectiveRole } : {}),
          note: link.note,
          ...(asset.scanStatus ? { scanStatus: asset.scanStatus } : {}),
          verificationStatus: link.verificationStatus,
          verifiedByName: link.verifiedByName ?? null,
          verifiedAt: link.verifiedAt ?? null,
          observedAt: link.observedAt ?? null,
          ...(asset.viaShareGrant ? { viaShareGrant: true } : {}),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    // Rejected-for-relevance and explicit supporting_material-only links MUST NOT count toward execution coverage.
    // Direct standards.linkAsset rows omit `role` (undefined) and retain existing matrix semantics.
    const nonRejectedAssets = linkedAssets.filter(item => item.verificationStatus !== "rejected_relevance");
    const effectiveAssets = nonRejectedAssets.filter(item => item.role !== "supporting_material");
    const hasVerified = effectiveAssets.some(item => item.verificationStatus === "verified");
    const hasFile = effectiveAssets.some(item => item.isFile);
    const hasSupportingOnly = effectiveAssets.length === 0 && nonRejectedAssets.length > 0;
    const onlyRejected = linkedAssets.length > 0 && nonRejectedAssets.length === 0;

    const status: SmartEvidenceStandardRow["status"] = hasVerified
      ? "verified_proof"
      : hasFile
        ? "file_linked"
        : effectiveAssets.length > 0 || hasSupportingOnly
          ? "supporting"
          : onlyRejected
            ? "rejected_relevance"
            : "missing";

    const verificationStatus: AssetVerificationStatus = hasVerified
      ? "verified"
      : onlyRejected
        ? "rejected_relevance"
        : "pending_review";

    if (effectiveAssets.length > 0) {
      coveredStandards += 1;
      executionProofStandards += 1;
      if (!hasVerified) pendingReviewStandards += 1;
    } else if (hasSupportingOnly) {
      supportingOnlyStandards += 1;
    } else if (onlyRejected) {
      rejectedOnlyStandards += 1;
    } else {
      missingStandards += 1;
    }
    if (hasVerified) verifiedStandards += 1;
    if (hasFile) standardsWithFile += 1;
    if (typeof weightPercent === "number" && weightPercent > 0) {
      totalWeight += weightPercent;
      if (effectiveAssets.length > 0) earnedWeight += weightPercent;
    }

    return {
      standardVersionId: std.id,
      standardKey: std.standardKey,
      version: std.version,
      title: std.title,
      packId,
      weightPercent,
      domainLabel,
      status,
      verificationStatus,
      linkedAssets,
    };
  });

  // A disabled or missing row still belongs to the denominator of this published model.
  const totalStandards =
    isDefaultOfficialModel && officialModel ? officialModel.criteria.length : rows.length;
  if (isDefaultOfficialModel) totalWeight = 100;
  const coveragePercent = totalStandards > 0 ? Math.round((coveredStandards / totalStandards) * 100) : 0;
  const verifiedCoveragePercent = totalStandards > 0 ? Math.round((verifiedStandards / totalStandards) * 100) : 0;
  const supportingOnlyPercent = totalStandards > 0 ? Math.round((supportingOnlyStandards / totalStandards) * 100) : 0;
  const weightedCoveragePercent = totalWeight > 0 && input.packId !== "all" ? Math.round((earnedWeight / totalWeight) * 100) : null;

  // A05: Self-ratings are tracked strictly separately from evidence coverage and NEVER increment coveredStandards.
  let selfRatedStandards = 0;
  if (input.selfRatings) {
    const validKeys = new Set<string>(
      officialModel
        ? officialModel.criteria.flatMap(c => [c.id, c.key])
        : rows.map(r => r.standardKey),
    );
    const countedCriteria = new Set<string>();
    for (const [k, v] of Object.entries(input.selfRatings)) {
      const score = v?.score;
      if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) continue;
      if (officialModel) {
        const resolved = resolveCanonicalCriterionForModel(officialModel.modelKey, k);
        if (resolved) {
          countedCriteria.add(resolved.key);
          continue;
        }
      }
      if (!validKeys.has(k)) continue;
      countedCriteria.add(k);
    }
    selfRatedStandards = countedCriteria.size;
  }
  const selfRatingPercent = totalStandards > 0 ? Math.round((selfRatedStandards / totalStandards) * 100) : 0;

  return {
    totalStandards,
    denominator: totalStandards,
    coveredStandards,
    executionProofStandards,
    supportingOnlyStandards,
    pendingReviewStandards,
    rejectedOnlyStandards,
    missingStandards,
    verifiedStandards,
    selfRatedStandards,
    standardsWithFile,
    coveragePercent,
    verifiedCoveragePercent,
    weightedCoveragePercent,
    metricsSummary: {
      selfRating: {
        count: selfRatedStandards,
        denominator: totalStandards,
        percent: selfRatingPercent,
        labelAr: "التقدير الذاتي (منفصل عن الشواهد)",
      },
      linkedCoverage: {
        count: executionProofStandards,
        denominator: totalStandards,
        percent: coveragePercent,
        labelAr: "تغطية شواهد التنفيذ المرتبطة",
      },
      supportingOnly: {
        count: supportingOnlyStandards,
        denominator: totalStandards,
        percent: supportingOnlyPercent,
        labelAr: "معايير بمواد مساندة فقط (لا تُحسب تنفيذًا)",
      },
      verified: {
        count: verifiedStandards,
        denominator: totalStandards,
        percent: verifiedCoveragePercent,
        labelAr: "المعايير المتحقق منها بشريًا",
      },
    },
    rows,
  };
}

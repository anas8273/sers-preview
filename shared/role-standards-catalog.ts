import {
  ACTIVITY_LEADER_STANDARDS,
  COUNSELOR_STANDARDS,
  HEALTH_COUNSELOR_STANDARDS,
  KINDERGARTEN_STANDARDS,
  LAB_TECHNICIAN_STANDARDS,
  PRINCIPAL_STANDARDS,
  SPECIAL_ED_STANDARDS,
  SUPERVISOR_STANDARDS,
  VICE_PRINCIPAL_STANDARDS,
} from "../client/src/lib/all-jobs-standards";
import type { Standard } from "../client/src/lib/standards-data";
import {
  ARCHIVED_LEGACY_PERFORMANCE_MODELS,
  MOE_GUIDE_ED2_EDITION,
  MOE_GUIDE_ED2_EFFECTIVE_FROM,
  MOE_GUIDE_ED2_VERSION,
  MOE_RTL_RATING_SCALE_DIRECTION,
  OFFICIAL_MOE_ED2_MODELS,
  TEACHER_PERFORMANCE_MODEL,
  type OfficialPerformanceModelKey,
  type RatingScaleDirectionMetadata,
} from "./teacher-performance-model";
import {
  resolveRoleEvaluationBinding,
  type RoleEvaluationBinding,
} from "./role-pack-registry";

export const UNVERIFIED_ROLE_STANDARDS_NOTE_AR =
  "نموذج سيرس — غير موثق بإصدار رسمي مؤرخ (O009)" as const;

export type NonTeacherJobPackId =
  | "principal"
  | "vice_principal"
  | "counselor"
  | "health_counselor"
  | "activity_leader"
  | "lab_technician"
  | "kindergarten"
  | "supervisor"
  | "special_ed";

export type NonTeacherRoleStandardPack = {
  id: NonTeacherJobPackId;
  rolePackIds: readonly string[];
  titleAr: string;
  referenceStatus: "reference_unverified";
  sourceNoteAr: typeof UNVERIFIED_ROLE_STANDARDS_NOTE_AR;
  criteriaCount: number;
  totalWeightPercent: number;
  standards: readonly Standard[];
};

function buildPack(
  id: NonTeacherJobPackId,
  rolePackIds: readonly string[],
  titleAr: string,
  standards: readonly Standard[],
): NonTeacherRoleStandardPack {
  return {
    id,
    rolePackIds,
    titleAr,
    referenceStatus: "reference_unverified",
    sourceNoteAr: UNVERIFIED_ROLE_STANDARDS_NOTE_AR,
    criteriaCount: standards.length,
    totalWeightPercent: standards.reduce((sum, s) => sum + s.weight, 0),
    standards,
  };
}

/**
 * O009: The 9 non-teacher role packs imported from `all-jobs-standards.ts`
 * are explicitly tagged `reference_unverified` because they lack a dated MOE
 * edition citation (unlike `TEACHER_PERFORMANCE_MODEL` @ `moe-ed2`).
 */
export const NON_TEACHER_ROLE_STANDARD_PACKS: readonly NonTeacherRoleStandardPack[] = [
  buildPack("principal", ["principal"], "مدير / مديرة المدرسة", PRINCIPAL_STANDARDS),
  buildPack(
    "vice_principal",
    ["deputy-academic", "deputy-student", "deputy-school", "deputy-school-affairs"],
    "وكيل / وكيلة المدرسة",
    VICE_PRINCIPAL_STANDARDS,
  ),
  buildPack("counselor", ["counselor-student"], "الموجه / الموجهة الطلابية", COUNSELOR_STANDARDS),
  buildPack("health_counselor", ["counselor-health"], "الموجه / الموجهة الصحية", HEALTH_COUNSELOR_STANDARDS),
  buildPack("activity_leader", ["activity-leader"], "رائد / رائدة النشاط الطلابي", ACTIVITY_LEADER_STANDARDS),
  buildPack("lab_technician", ["lab-technician"], "محضر / محضرة المختبر", LAB_TECHNICIAN_STANDARDS),
  buildPack("kindergarten", ["kindergarten-teacher"], "معلمة رياض الأطفال", KINDERGARTEN_STANDARDS),
  buildPack("supervisor", ["reviewer-supervisor"], "المشرف التربوي / المراجع", SUPERVISOR_STANDARDS),
  buildPack("special_ed", ["special-ed-teacher"], "معلم / معلمة التربية الخاصة", SPECIAL_ED_STANDARDS),
] as const;

export function getNonTeacherRoleStandardPack(
  jobOrRolePackId: string,
): NonTeacherRoleStandardPack | undefined {
  return NON_TEACHER_ROLE_STANDARD_PACKS.find(
    pack => pack.id === jobOrRolePackId || pack.rolePackIds.includes(jobOrRolePackId),
  );
}

export function getRoleStandardPackStatus(jobOrRolePackId: string): {
  referenceStatus: "official" | "reference_unverified";
  sourceNoteAr: string;
  version: string;
} {
  if (jobOrRolePackId === "teacher" || jobOrRolePackId === "teacher-general" || jobOrRolePackId === "teacher-distinguished") {
    return {
      referenceStatus: "official",
      sourceNoteAr: "الدليل الإرشادي لإدارة الأداء الوظيفي لشاغلي الوظائف التعليمية — الإصدار الثاني ص 14",
      version: TEACHER_PERFORMANCE_MODEL.version,
    };
  }
  const nonTeacher = getNonTeacherRoleStandardPack(jobOrRolePackId);
  if (nonTeacher) {
    return {
      referenceStatus: nonTeacher.referenceStatus,
      sourceNoteAr: nonTeacher.sourceNoteAr,
      version: "unverified-o009",
    };
  }
  return {
    referenceStatus: "reference_unverified",
    sourceNoteAr: UNVERIFIED_ROLE_STANDARDS_NOTE_AR,
    version: "unverified-o009",
  };
}

export type VersionedRoleStandardStatus = {
  readonly validationStatus: "verified_official" | "guidance_only";
  readonly officialScoringEnabled: boolean;
  readonly version: string;
  readonly sourceEdition: string;
  readonly sourcePage: number | null;
  readonly effectiveFrom: string | null;
  readonly modelKey: OfficialPerformanceModelKey | null;
  readonly specialtyOverlayId: RoleEvaluationBinding["specialtyOverlayId"];
  readonly canonicalRolePackId: RoleEvaluationBinding["canonicalRolePackId"];
  readonly criteriaCount: number;
  readonly totalWeightPercent: number | null;
  readonly ratingScaleDirection: RatingScaleDirectionMetadata | null;
  readonly sourceNoteAr: string;
  readonly guidanceOnlyReasonAr: string | null;
};

/**
 * Non-destructive historical archive metadata for pre-correction legacy models (A01/A02/A37).
 */
export const LEGACY_ROLE_STANDARD_ARCHIVES = ARCHIVED_LEGACY_PERFORMANCE_MODELS;

/**
 * P1 / A01 / A02 / A03: Versioned role-standards lookup backed by the verified 8-model / 123-weight
 * MoE 2nd Edition registry (`moe-ed2`). Resolves onboarding IDs, RolePackIds, aliases, and evidence job IDs
 * via stable canonical ID lookup — never array index.
 *
 * Unverified roles (`lrc-librarian`, `admin-assistant`, `trainer`, `reviewer-supervisor`, or unknown IDs)
 * ALWAYS return `validationStatus: "guidance_only"` and `officialScoringEnabled: false`.
 */
export function getVersionedRoleStandardStatus(
  jobOrRolePackOrOnboardingId: string,
): VersionedRoleStandardStatus {
  const binding = resolveRoleEvaluationBinding(jobOrRolePackOrOnboardingId);
  if (binding?.assignedModelKey && binding.validationStatus === "verified_official") {
    const model = OFFICIAL_MOE_ED2_MODELS[binding.assignedModelKey];
    const overlayNote =
      binding.specialtyOverlayId === "special_ed"
        ? " · معلم التربية الخاصة (مربوط بنموذج المعلم الرسمي ص 14 مع شواهد تخصصية)"
        : binding.specialtyOverlayId === "gifted"
          ? " · معلم/منسق الموهوبين (مربوط بنموذج المعلم الرسمي ص 14 مع شواهد تخصصية)"
          : "";
    return {
      validationStatus: "verified_official",
      officialScoringEnabled: true,
      version: MOE_GUIDE_ED2_VERSION,
      sourceEdition: MOE_GUIDE_ED2_EDITION,
      sourcePage: model.sourcePage,
      effectiveFrom: MOE_GUIDE_ED2_EFFECTIVE_FROM,
      modelKey: model.modelKey,
      specialtyOverlayId: binding.specialtyOverlayId,
      canonicalRolePackId: binding.canonicalRolePackId,
      criteriaCount: model.criteria.length,
      totalWeightPercent: model.criteria.reduce((sum, c) => sum + c.weightPct, 0),
      ratingScaleDirection: MOE_RTL_RATING_SCALE_DIRECTION,
      sourceNoteAr: `${MOE_GUIDE_ED2_EDITION} — ص ${model.sourcePage}${overlayNote}`,
      guidanceOnlyReasonAr: null,
    };
  }

  return {
    validationStatus: "guidance_only",
    officialScoringEnabled: false,
    version: "guidance-v1",
    sourceEdition: "إطار تنظيمي استرشادي داخلي (SERS)",
    sourcePage: null,
    effectiveFrom: null,
    modelKey: null,
    specialtyOverlayId: binding?.specialtyOverlayId ?? null,
    canonicalRolePackId: binding?.canonicalRolePackId ?? null,
    criteriaCount: 0,
    totalWeightPercent: null,
    ratingScaleDirection: null,
    sourceNoteAr:
      binding?.guidanceOnlyReasonAr ??
      "هذا الدور غير مدرج ضمن نماذج الأوزان الثابتة الثمانية؛ يُستخدم للتنظيم الاسترشادي فقط دون درجة رسمية.",
    guidanceOnlyReasonAr:
      binding?.guidanceOnlyReasonAr ??
      "لا يوجد نموذج أوزان وزاري موثق لهذا الدور؛ الدرجة الرسمية معطّلة.",
  };
}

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
import { TEACHER_PERFORMANCE_MODEL } from "./teacher-performance-model";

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

import {
  REPORT_IDENTITY_TEXT_LIMIT,
  type ReportIdentity,
} from "./report-appearance";
import {
  CANONICAL_SAUDI_ROLES_18,
  resolveCanonicalSaudiRole18,
  type CanonicalSaudiRoleId,
} from "./role-pack-registry";

export type EducatorGender = "male" | "female";
export type EducatorRoleKey = "teacher" | "principal" | "vice_principal" | "counselor";
export type SchoolGenderMode = "boys" | "girls" | "early_childhood";
export type IndividualRecipientGender = "male" | "female" | "plural";

export const SCHOOL_GENDER_MODES: readonly SchoolGenderMode[] = [
  "boys",
  "girls",
  "early_childhood",
] as const;

export const EDUCATOR_ROLE_KEYS: readonly EducatorRoleKey[] = [
  "teacher",
  "principal",
  "vice_principal",
  "counselor",
] as const;

export const EDUCATOR_ROLE_LABELS: Record<EducatorRoleKey, { male: string; female: string }> = {
  teacher: { male: "معلم", female: "معلمة" },
  principal: { male: "مدير المدرسة", female: "مديرة المدرسة" },
  vice_principal: { male: "وكيل مدرسة", female: "وكيلة مدرسة" },
  counselor: { male: "موجه طلابي", female: "موجهة طلابية" },
};

export interface SchoolGenderModeVocabulary {
  readonly mode: SchoolGenderMode;
  readonly labelAr: string;
  readonly studentSingular: string;
  readonly studentPlural: "الطلاب" | "الطالبات" | "الأطفال";
  readonly studentPluralAlt: string;
  readonly parentPlural: string;
  readonly schoolLeaderTitle: string;
  readonly appreciationClause: string;
  readonly defaultEducatorGender: EducatorGender;
}

export const SCHOOL_GENDER_VOCABULARY: Readonly<
  Record<SchoolGenderMode, SchoolGenderModeVocabulary>
> = Object.freeze({
  boys: {
    mode: "boys",
    labelAr: "مدارس البنين",
    studentSingular: "الطالب",
    studentPlural: "الطلاب",
    studentPluralAlt: "الطلبة",
    parentPlural: "أولياء الأمور",
    schoolLeaderTitle: "مدير المدرسة",
    appreciationClause: "تقديرًا لجهوده وعطائه",
    defaultEducatorGender: "male",
  },
  girls: {
    mode: "girls",
    labelAr: "مدارس البنات",
    studentSingular: "الطالبة",
    studentPlural: "الطالبات",
    studentPluralAlt: "الطالبات",
    parentPlural: "أولياء الأمور والأمهات",
    schoolLeaderTitle: "مديرة المدرسة",
    appreciationClause: "تقديرًا لجهودها وعطائها",
    defaultEducatorGender: "female",
  },
  early_childhood: {
    mode: "early_childhood",
    labelAr: "رياض الأطفال والطفولة المبكرة",
    studentSingular: "الطفل / الطفلة",
    studentPlural: "الأطفال",
    studentPluralAlt: "البراعم",
    parentPlural: "الأسر الكريمة",
    schoolLeaderTitle: "مديرة الروضة",
    appreciationClause: "تقديرًا لتألقه وتميزه في الأركان التعليمية",
    defaultEducatorGender: "female",
  },
});

/**
 * Full 18 Canonical Saudi School Roles × 3 School Gender Modes (`boys` / `girls` / `early_childhood`)
 * aligned 1-to-1 with `CANONICAL_SAUDI_ROLES_18` from `shared/role-pack-registry.ts`.
 * Uses official MoE Saudi terminology ("مدير المدرسة" / "مديرة المدرسة" / "مديرة الروضة").
 */
export const ROLE_GRAMMAR_18_MATRIX: Readonly<
  Record<CanonicalSaudiRoleId, Readonly<Record<SchoolGenderMode, string>>>
> = Object.freeze({
  "teacher-general": {
    boys: "المعلم",
    girls: "المعلمة",
    early_childhood: "معلمة الطفولة المبكرة",
  },
  "teacher-distinguished": {
    boys: "المعلم المتميز",
    girls: "المعلمة المتميزة",
    early_childhood: "معلمة الطفولة المبكرة المتميزة",
  },
  principal: {
    boys: "مدير المدرسة",
    girls: "مديرة المدرسة",
    early_childhood: "مديرة الروضة",
  },
  "deputy-academic": {
    boys: "وكيل الشؤون التعليمية",
    girls: "وكيلة الشؤون التعليمية",
    early_childhood: "وكيلة الشؤون التعليمية للطفولة المبكرة",
  },
  "deputy-student": {
    boys: "وكيل شؤون الطلاب",
    girls: "وكيلة شؤون الطالبات",
    early_childhood: "وكيلة شؤون الأطفال والطفولة المبكرة",
  },
  "deputy-school": {
    boys: "وكيل الشؤون المدرسية",
    girls: "وكيلة الشؤون المدرسية",
    early_childhood: "وكيلة الشؤون الإدارية بالروضة",
  },
  "reviewer-supervisor": {
    boys: "المشرف التربوي",
    girls: "المشرفة التربوية",
    early_childhood: "مشرفة الطفولة المبكرة",
  },
  "counselor-student": {
    boys: "الموجه الطلابي",
    girls: "الموجهة الطلابية",
    early_childhood: "الموجهة الطلابية للطفولة المبكرة",
  },
  "counselor-health": {
    boys: "الموجه الصحي",
    girls: "الموجهة الصحية",
    early_childhood: "الموجهة الصحية للطفولة المبكرة",
  },
  "activity-leader": {
    boys: "رائد النشاط الطلابي",
    girls: "رائدة النشاط الطلابي",
    early_childhood: "منسقة الأنشطة والأركان التعليمية",
  },
  "gifted-coordinator": {
    boys: "منسق الموهوبين",
    girls: "منسقة الموهوبات",
    early_childhood: "منسقة رعاية الموهبة المبكرة",
  },
  "kindergarten-teacher": {
    boys: "معلم الصفوف الأولية",
    girls: "معلمة رياض الأطفال",
    early_childhood: "معلمة رياض الأطفال",
  },
  "special-ed-teacher": {
    boys: "معلم التربية الخاصة",
    girls: "معلمة التربية الخاصة",
    early_childhood: "معلمة التدخل المبكر والتربية الخاصة",
  },
  "admin-assistant": {
    boys: "المساعد الإداري",
    girls: "المساعدة الإدارية",
    early_childhood: "المساعدة الإدارية بالروضة",
  },
  "lab-technician": {
    boys: "محضر المختبر",
    girls: "محضرة المختبر",
    early_childhood: "مسؤولة الوسائل والتجهيزات التعليمية",
  },
  "lrc-librarian": {
    boys: "أمين مصادر التعلم",
    girls: "أمينة مصادر التعلم",
    early_childhood: "أمينة مكتبة الطفل ومصادر التعلم",
  },
  "pe-teacher": {
    boys: "معلم التربية البدنية",
    girls: "معلمة التربية البدنية",
    early_childhood: "معلمة الأنشطة الحركية للطفولة المبكرة",
  },
  "career-guidance": {
    boys: "منسق التوجيه المهني والمسارات",
    girls: "منسقة التوجيه المهني والمسارات",
    early_childhood: "منسقة التوعية بالمهن للطفولة المبكرة",
  },
});

export const CANONICAL_GRAMMAR_ROLE_IDS: readonly CanonicalSaudiRoleId[] =
  CANONICAL_SAUDI_ROLES_18.map(role => role.id);

export function normalizeEducatorGender(value: unknown): EducatorGender {
  return value === "female" ? "female" : "male";
}

export function normalizeSchoolGenderMode(value: unknown): SchoolGenderMode {
  if (value === "girls" || value === "female") return "girls";
  if (value === "early_childhood" || value === "kindergarten" || value === "kg") {
    return "early_childhood";
  }
  return "boys";
}

export function normalizeEducatorRoleKey(value: unknown): EducatorRoleKey {
  return EDUCATOR_ROLE_KEYS.includes(value as EducatorRoleKey)
    ? (value as EducatorRoleKey)
    : "teacher";
}

export function formatEducatorRoleLabel(roleKey: EducatorRoleKey, gender: EducatorGender): string {
  const safeRole = normalizeEducatorRoleKey(roleKey);
  const safeGender = normalizeEducatorGender(gender);
  return EDUCATOR_ROLE_LABELS[safeRole][safeGender];
}

export function formatBeneficiaryPlural(gender: EducatorGender): "الطلاب" | "الطالبات" {
  return normalizeEducatorGender(gender) === "female" ? "الطالبات" : "الطلاب";
}

export function getSchoolGenderVocabulary(mode: SchoolGenderMode | unknown): SchoolGenderModeVocabulary {
  return SCHOOL_GENDER_VOCABULARY[normalizeSchoolGenderMode(mode)];
}

export function formatBeneficiaryBySchoolMode(
  mode: SchoolGenderMode | unknown,
): "الطلاب" | "الطالبات" | "الأطفال" {
  return getSchoolGenderVocabulary(mode).studentPlural;
}

/**
 * Resolves any of the 18 canonical Saudi role IDs (or legacy aliases like `vice_principal`,
 * `counselor`, `teacher`, `deputy-school-affairs`) into its grammatically inflected Arabic
 * title for the specified school gender mode (`boys` | `girls` | `early_childhood`).
 */
export function formatCanonicalRoleLabel(
  roleId: CanonicalSaudiRoleId | string,
  mode: SchoolGenderMode | unknown = "boys",
): string {
  const safeMode = normalizeSchoolGenderMode(mode);
  const resolved = resolveCanonicalSaudiRole18(roleId);
  const canonicalId: CanonicalSaudiRoleId = resolved?.id ?? "teacher-general";
  return ROLE_GRAMMAR_18_MATRIX[canonicalId][safeMode];
}

export interface RoleGrammarBundle {
  readonly roleId: CanonicalSaudiRoleId;
  readonly mode: SchoolGenderMode;
  readonly roleTitleAr: string;
  readonly leaderTitleAr: string;
  readonly beneficiarySingularAr: string;
  readonly beneficiaryPluralAr: "الطلاب" | "الطالبات" | "الأطفال";
  readonly parentPluralAr: string;
  readonly appreciationClauseAr: string;
}

export function formatRoleGrammarBundle(
  roleId: CanonicalSaudiRoleId | string,
  mode: SchoolGenderMode | unknown = "boys",
): RoleGrammarBundle {
  const safeMode = normalizeSchoolGenderMode(mode);
  const resolved = resolveCanonicalSaudiRole18(roleId);
  const canonicalId: CanonicalSaudiRoleId = resolved?.id ?? "teacher-general";
  const vocab = SCHOOL_GENDER_VOCABULARY[safeMode];
  return {
    roleId: canonicalId,
    mode: safeMode,
    roleTitleAr: ROLE_GRAMMAR_18_MATRIX[canonicalId][safeMode],
    leaderTitleAr: vocab.schoolLeaderTitle,
    beneficiarySingularAr: vocab.studentSingular,
    beneficiaryPluralAr: vocab.studentPlural,
    parentPluralAr: vocab.parentPlural,
    appreciationClauseAr: vocab.appreciationClause,
  };
}

export interface RecipientHonorificPhrases {
  readonly gender: IndividualRecipientGender;
  readonly honorificAr: string;
  readonly appreciationClauseAr: string;
  readonly pronounPossessiveAr: string;
}

/**
 * Supports per-recipient gender override inside certificates & letters
 * (e.g. honoring a female parent or visiting supervisor inside a boys' school).
 */
export function formatRecipientHonorific(
  recipientGender?: IndividualRecipientGender | null,
  schoolMode: SchoolGenderMode | unknown = "boys",
): RecipientHonorificPhrases {
  const resolvedGender: IndividualRecipientGender =
    recipientGender === "male" || recipientGender === "female" || recipientGender === "plural"
      ? recipientGender
      : normalizeSchoolGenderMode(schoolMode) === "boys"
        ? "male"
        : "female";

  if (resolvedGender === "female") {
    return {
      gender: "female",
      honorificAr: "الأستاذة",
      appreciationClauseAr: "تقديرًا لجهودها المتميزة وعطائها المثمر",
      pronounPossessiveAr: "ها",
    };
  }
  if (resolvedGender === "plural") {
    return {
      gender: "plural",
      honorificAr: "السادة",
      appreciationClauseAr: "تقديرًا لجهودهم المتميزة وعطائهم المثمر",
      pronounPossessiveAr: "هم",
    };
  }
  return {
    gender: "male",
    honorificAr: "الأستاذ",
    appreciationClauseAr: "تقديرًا لجهوده المتميزة وعطائه المثمر",
    pronounPossessiveAr: "ه",
  };
}

export function extractSchoolNameFromDepartment(department?: string | null): string {
  if (!department) return "";
  const lines = department
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(
      line =>
        Boolean(line) &&
        line !== "مدرسة..." &&
        line !== "المملكة العربية السعودية" &&
        line !== "وزارة التعليم" &&
        !line.startsWith("الإدارة العامة للتعليم بمنطقة..."),
    );
  return lines[lines.length - 1] ?? "";
}

export interface BuildReportIdentityDefaultsInput {
  organizationName?: string | null;
  department?: string | null;
  fullName?: string | null;
  preparer?: string | null;
  principalName?: string | null;
  gender?: EducatorGender;
  roleKey?: EducatorRoleKey;
  schoolGenderMode?: SchoolGenderMode;
  canonicalRoleId?: CanonicalSaudiRoleId | string;
  existing?: Partial<Omit<ReportIdentity, "version">>;
}

export function buildReportIdentityDefaults(
  input: BuildReportIdentityDefaultsInput,
): Partial<Omit<ReportIdentity, "version">> {
  const patch: Partial<Omit<ReportIdentity, "version">> = {};
  const schoolCandidate = (
    input.organizationName?.trim() || extractSchoolNameFromDepartment(input.department)
  ).slice(0, REPORT_IDENTITY_TEXT_LIMIT);

  if (!input.existing?.schoolName?.trim() && schoolCandidate) {
    patch.schoolName = schoolCandidate;
  }

  const rawPreparer = input.fullName?.trim() || input.preparer?.trim() || "";
  if (!input.existing?.reportPreparer?.trim() && rawPreparer) {
    let roleSuffix = "";
    if (input.canonicalRoleId) {
      const mode =
        input.schoolGenderMode ?? (normalizeEducatorGender(input.gender) === "female" ? "girls" : "boys");
      roleSuffix = formatCanonicalRoleLabel(input.canonicalRoleId, mode);
    } else if (input.roleKey) {
      roleSuffix = formatEducatorRoleLabel(input.roleKey, normalizeEducatorGender(input.gender));
    }
    const preparerValue =
      roleSuffix && !rawPreparer.includes(roleSuffix)
        ? `${rawPreparer} — ${roleSuffix}`
        : rawPreparer;
    patch.reportPreparer = preparerValue.slice(0, REPORT_IDENTITY_TEXT_LIMIT);
  }

  const principalCandidate = (input.principalName?.trim() || "").slice(0, REPORT_IDENTITY_TEXT_LIMIT);
  if (!input.existing?.schoolPrincipal?.trim() && principalCandidate) {
    patch.schoolPrincipal = principalCandidate;
  }

  return patch;
}

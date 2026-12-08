import {
  buildReportIdentityDefaults,
  normalizeEducatorGender,
  normalizeEducatorRoleKey,
} from "@shared/arabic-grammar";
import {
  hasForbiddenMinistryClaim,
  REPORT_IDENTITY_TEXT_LIMIT,
  type ReportIdentity,
} from "@shared/report-appearance";
import { useUserStore } from "@/stores/userStore";

export type OrganizationIdentitySource = {
  id?: number;
  name?: string | null;
  reportIdentity?: Partial<Omit<ReportIdentity, "version">> | null;
  educationOffice?: string | null;
};

function cleanNonClaimText(value: string | null | undefined): string {
  if (!value || typeof value !== "string") return "";
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, REPORT_IDENTITY_TEXT_LIMIT);
  if (!trimmed || hasForbiddenMinistryClaim(trimmed)) return "";
  return trimmed;
}

export function resolveAutoFillIdentity(input: {
  org?: OrganizationIdentitySource | null;
  current?: Partial<Omit<ReportIdentity, "version">> | null;
}): Partial<Omit<ReportIdentity, "version">> {
  const { personalInfo, profile } = useUserStore.getState();
  const orgIdentity = input.org?.reportIdentity;
  const current = input.current ?? {};

  const fromDefaults = buildReportIdentityDefaults({
    organizationName: cleanNonClaimText(orgIdentity?.schoolName) || cleanNonClaimText(input.org?.name),
    department: personalInfo.department,
    fullName: cleanNonClaimText(profile.fullName),
    preparer: cleanNonClaimText(orgIdentity?.reportPreparer) || cleanNonClaimText(personalInfo.preparer),
    principalName: cleanNonClaimText(orgIdentity?.schoolPrincipal) || cleanNonClaimText(personalInfo.principalName),
    gender: normalizeEducatorGender(personalInfo.gender),
    roleKey: personalInfo.roleKey ? normalizeEducatorRoleKey(personalInfo.roleKey) : undefined,
    existing: current,
  });

  const patch: Partial<Omit<ReportIdentity, "version">> = {};
  if (!current.schoolName?.trim() && fromDefaults.schoolName && !hasForbiddenMinistryClaim(fromDefaults.schoolName)) {
    patch.schoolName = fromDefaults.schoolName;
  }
  if (!current.reportPreparer?.trim() && fromDefaults.reportPreparer && !hasForbiddenMinistryClaim(fromDefaults.reportPreparer)) {
    patch.reportPreparer = fromDefaults.reportPreparer;
  }
  if (!current.schoolPrincipal?.trim() && fromDefaults.schoolPrincipal && !hasForbiddenMinistryClaim(fromDefaults.schoolPrincipal)) {
    patch.schoolPrincipal = fromDefaults.schoolPrincipal;
  }
  if (current.ministryLogo === undefined && orgIdentity?.ministryLogo) {
    patch.ministryLogo = true;
  }
  if (!current.schoolLogoPng && orgIdentity?.schoolLogoPng) {
    patch.schoolLogoPng = orgIdentity.schoolLogoPng;
  }

  return patch;
}

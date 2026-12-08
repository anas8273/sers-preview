import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { REPORT_IDENTITY_TEXT_LIMIT, REPORT_SCHOOL_LOGO_MAX_BASE64 } from "../shared/report-appearance";
import { assertWithinScopeBoundary, isForbiddenInviteRole, ScopeBoundaryError } from "../shared/scope-boundaries";
import { protectedProcedure, router } from "./_core/trpc";
import { AccountAccessError, AccountConflictError, AccountValidationError, acceptInvitationTokenForUser, acceptSchoolInvitationForUser, createAcademicYearForUser, createSchoolForUser, exportAccountDataForUser, getAccountOverviewForUser, inviteSchoolMemberForUser, listAcademicYearsForUser, listSchoolMembersForUser, saveReportIdentityForUser, setSchoolMemberForUser } from "./account-db";
const id = z.number().int().positive();
const role = z.enum(["owner", "admin", "reviewer", "member"]);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
async function run<T>(operation: () => Promise<T>) {
  try { return await operation(); } catch (error) {
    if (error instanceof AccountAccessError) throw new TRPCError({ code: "FORBIDDEN", message: "العملية غير متاحة لهذا الحساب أو المدرسة" });
    if (error instanceof AccountValidationError || error instanceof ScopeBoundaryError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
    if (error instanceof AccountConflictError) throw new TRPCError({ code: "CONFLICT", message: error.message });
    throw error;
  }
}
export const accountRouter = router({
  overview: protectedProcedure.query(({ ctx }) => run(() => getAccountOverviewForUser(ctx.user.id))),
  createSchool: protectedProcedure.input(z.object({ name: z.string().trim().min(2).max(255) })).mutation(({ ctx, input }) => run(() => createSchoolForUser(ctx.user.id, input.name))),
  members: protectedProcedure.input(z.object({ organizationId: id })).query(({ ctx, input }) => run(() => listSchoolMembersForUser(ctx.user.id, input.organizationId))),
  inviteMember: protectedProcedure
    .input(z.object({
      organizationId: id,
      targetUserId: id.optional(),
      email: z.string().trim().email().max(320).optional(),
      role: z.string().trim().min(1).max(64),
      accountType: z.string().trim().max(64).optional(),
      memberType: z.string().trim().max(64).optional(),
    }))
    .mutation(({ ctx, input }) => run(async () => {
      assertWithinScopeBoundary(
        "ADJ-03",
        isForbiddenInviteRole(input.role) ||
          isForbiddenInviteRole(input.accountType ?? "") ||
          isForbiddenInviteRole(input.memberType ?? ""),
        "لا يدعم النظام حسابات الطلاب أو أولياء الأمور أو دعوتهم؛ الدعوات محصورة في منسوبي المدرسة فقط.",
      );
      if (!["owner", "admin", "reviewer", "member"].includes(input.role)) {
        throw new AccountValidationError("الدور غير صالح");
      }
      if (!input.targetUserId && !input.email) {
        throw new AccountValidationError("حدد معرّف الحساب أو البريد الإلكتروني للعضو المدعو");
      }
      return inviteSchoolMemberForUser(ctx.user.id, {
        organizationId: input.organizationId,
        targetUserId: input.targetUserId,
        email: input.email,
        role: input.role as "owner" | "admin" | "reviewer" | "member",
      });
    })),
  acceptInvitation: protectedProcedure.input(z.object({ organizationId: id })).mutation(({ ctx, input }) => run(() => acceptSchoolInvitationForUser(ctx.user.id, input.organizationId))),
  acceptInvitationToken: protectedProcedure
    .input(z.object({ organizationId: id.optional(), token: z.string().trim().min(1).max(128) }).strict())
    .mutation(({ ctx, input }) => run(() => acceptInvitationTokenForUser(ctx.user.id, input))),
  setMember: protectedProcedure.input(z.object({ organizationId: id, membershipId: id, role, status: z.enum(["active", "suspended", "left"]) })).mutation(({ ctx, input }) => run(() => setSchoolMemberForUser(ctx.user.id, input))),
  academicYears: protectedProcedure.query(({ ctx }) => run(() => listAcademicYearsForUser(ctx.user.id))),
  createAcademicYear: protectedProcedure.input(z.object({ ownerType: z.enum(["personal", "organization"]), organizationId: id.optional(), label: z.string().trim().min(2).max(100), startsOn: date, endsOn: date, terms: z.array(z.object({ label: z.string().trim().min(2).max(100), startsOn: date, endsOn: date })).min(1).max(3) })).mutation(({ ctx, input }) => run(() => createAcademicYearForUser(ctx.user.id, input))),
  exportMyData: protectedProcedure.mutation(({ ctx }) => run(() => exportAccountDataForUser(ctx.user.id))),
  saveReportIdentity: protectedProcedure
    .input(
      z.object({
        organizationId: id.optional(),
        version: z.literal("1").default("1"),
        schoolName: z.string().max(REPORT_IDENTITY_TEXT_LIMIT).optional(),
        reportPreparer: z.string().max(REPORT_IDENTITY_TEXT_LIMIT).optional(),
        schoolPrincipal: z.string().max(REPORT_IDENTITY_TEXT_LIMIT).optional(),
        educationOffice: z.string().max(REPORT_IDENTITY_TEXT_LIMIT).optional(),
        ministryLogo: z.boolean().optional(),
        schoolLogoPng: z.string().max(REPORT_SCHOOL_LOGO_MAX_BASE64).optional(),
      }).strict(),
    )
    .mutation(({ ctx, input }) => run(() => saveReportIdentityForUser(ctx.user.id, input))),
});

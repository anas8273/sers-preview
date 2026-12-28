import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, ne, notLike, sql } from "drizzle-orm";
import {
  academicTerms,
  academicYears,
  assets,
  assetStandardLinks,
  contentBlocks,
  entitlements,
  memberships,
  notifications,
  organizations,
  purchases,
  standardVersions,
  workAssetLinks,
  workItems,
  workVersions,
  type AcademicContext,
} from "../drizzle/domain-core";
import { authSessions } from "../drizzle/auth";
import { organizationInvitationTokens } from "../drizzle/school-modules";
import { auditLogs, users } from "../drizzle/schema";
import {
  hasForbiddenMinistryClaim,
  normalizeReportIdentity,
  REPORT_IDENTITY_TEXT_LIMIT,
  REPORT_IDENTITY_VERSION,
  type ReportIdentity,
} from "../shared/report-appearance";
import {
  sanitizeModuleReportIdentity,
  stripForbiddenMinistryClaims,
} from "../shared/school-modules-contracts";
import { assertWithinScopeBoundary, isForbiddenInviteRole } from "../shared/scope-boundaries";
import { getDb } from "./db";
import { sendSchoolInviteEmail } from "./email-service";
import { sanitizeReportSchoolLogo } from "./work-version-report-assets";

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type SchoolRole = "owner" | "admin" | "reviewer" | "member";
export class AccountAccessError extends Error { constructor() { super("Account operation unavailable"); this.name = "AccountAccessError"; } }
export class AccountValidationError extends Error { constructor(message: string) { super(message); this.name = "AccountValidationError"; } }
export class AccountConflictError extends Error { constructor(message: string) { super(message); this.name = "AccountConflictError"; } }
const actor = (id: number) => { if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new AccountValidationError("معرّف الحساب غير صالح"); };
const label = (value: string, max = 100) => { if (typeof value !== "string" || value.trim().length < 2 || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new AccountValidationError("الاسم غير صالح"); return value.trim(); };
async function database() { const db = await getDb(); if (!db) throw new Error("Database not available"); return db; }

/** Serializes every membership change on the organization row, including two
 * concurrent last-owner removals. There is no route that bypasses this check. */
async function schoolMembership(tx: Transaction, userId: number, organizationId: number) {
  const [school] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1).for("update");
  if (!school || school.status !== "active") throw new AccountAccessError();
  const [member] = await tx.select().from(memberships).where(and(eq(memberships.organizationId, organizationId), eq(memberships.userId, userId), eq(memberships.status, "active"))).limit(1).for("update");
  if (!member) throw new AccountAccessError();
  return member;
}

export async function getAccountOverviewForUser(userId: number) {
  actor(userId); const db = await database();
  const [user] = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new AccountAccessError();
  const rows = await db.select({
    id: organizations.id,
    name: organizations.name,
    settings: organizations.settings,
    role: memberships.role,
    status: memberships.status,
    membershipId: memberships.id,
  }).from(memberships)
    .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
    .where(and(eq(memberships.userId, userId), inArray(memberships.status, ["active", "invited"]), eq(organizations.status, "active"))).orderBy(organizations.name);
  const schools = rows.map(row => {
    if (row.status !== "active") {
      return {
        id: row.id,
        name: row.name,
        role: row.role,
        status: row.status,
        membershipId: row.membershipId,
        reportIdentity: null as ReportIdentity | null,
        educationOffice: null as string | null,
      };
    }
    const settings =
      row.settings && typeof row.settings === "object" && !Array.isArray(row.settings)
        ? (row.settings as Record<string, unknown>)
        : null;
    const rawIdentity = settings?.reportIdentity;
    const reportIdentity =
      rawIdentity && typeof rawIdentity === "object" && !Array.isArray(rawIdentity)
        ? (sanitizeModuleReportIdentity(rawIdentity, row.name).reportIdentity ?? null)
        : null;
    const rawOffice =
      typeof settings?.educationOffice === "string"
        ? stripForbiddenMinistryClaims(settings.educationOffice).trim().slice(0, REPORT_IDENTITY_TEXT_LIMIT)
        : "";
    return {
      id: row.id,
      name: row.name,
      role: row.role,
      status: row.status,
      membershipId: row.membershipId,
      reportIdentity,
      educationOffice: rawOffice || null,
    };
  });
  return { user, schools };
}

export type SaveReportIdentityInput = {
  organizationId?: number;
  version?: "1";
  schoolName?: string;
  reportPreparer?: string;
  schoolPrincipal?: string;
  educationOffice?: string;
  ministryLogo?: boolean;
  schoolLogoPng?: string;
};

export async function saveReportIdentityForUser(userId: number, input: SaveReportIdentityInput) {
  actor(userId);
  if (input.organizationId !== undefined) actor(input.organizationId);

  const cleanText = (value: unknown, fieldLabel: string): string | undefined => {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value !== "string") throw new AccountValidationError(`الحقل ${fieldLabel} يجب أن يكون نصًا`);
    const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, REPORT_IDENTITY_TEXT_LIMIT);
    if (!cleaned) return undefined;
    if (hasForbiddenMinistryClaim(cleaned)) {
      throw new AccountValidationError(`لا يجوز إدراج ادعاء «معتمد من الوزارة» أو «معتمد من وزارة التعليم» في ${fieldLabel}`);
    }
    return cleaned;
  };

  const schoolName = cleanText(input.schoolName, "اسم المدرسة");
  const reportPreparer = cleanText(input.reportPreparer, "معد التقرير");
  const schoolPrincipal = cleanText(input.schoolPrincipal, "مدير المدرسة");
  const educationOffice = cleanText(input.educationOffice, "مكتب التعليم");

  let sanitizedLogo: string | undefined;
  if (input.schoolLogoPng !== undefined && input.schoolLogoPng !== null && input.schoolLogoPng !== "") {
    if (typeof input.schoolLogoPng !== "string") {
      throw new AccountValidationError("شعار المدرسة غير صالح");
    }
    try {
      sanitizedLogo = sanitizeReportSchoolLogo(input.schoolLogoPng).bytes.toString("base64");
    } catch {
      throw new AccountValidationError("تعذّر حفظ شعار المدرسة. اختر صورة PNG صالحة ضمن الحجم المسموح.");
    }
  }

  let normalizedIdentity: ReportIdentity | undefined;
  try {
    normalizedIdentity = normalizeReportIdentity({
      version: REPORT_IDENTITY_VERSION,
      ...(schoolName ? { schoolName } : {}),
      ...(reportPreparer ? { reportPreparer } : {}),
      ...(schoolPrincipal ? { schoolPrincipal } : {}),
      ...(input.ministryLogo ? { ministryLogo: true } : {}),
      ...(sanitizedLogo ? { schoolLogoPng: sanitizedLogo } : {}),
    });
  } catch (error) {
    throw new AccountValidationError(error instanceof Error ? error.message : "بيانات هوية التقرير غير صالحة");
  }

  if (input.organizationId === undefined) {
    return {
      organizationId: null,
      schoolName: normalizedIdentity?.schoolName ?? "",
      reportPreparer: normalizedIdentity?.reportPreparer ?? "",
      schoolPrincipal: normalizedIdentity?.schoolPrincipal ?? "",
      educationOffice: educationOffice ?? "",
      ministryLogo: Boolean(normalizedIdentity?.ministryLogo),
      reportIdentity: normalizedIdentity ?? null,
    };
  }

  const db = await database();
  return db.transaction(async tx => {
    const member = await schoolMembership(tx, userId, input.organizationId!);
    if (!["owner", "admin"].includes(member.role)) {
      throw new AccountAccessError();
    }
    const [org] = await tx
      .select({ id: organizations.id, name: organizations.name, settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, input.organizationId!))
      .limit(1)
      .for("update");
    if (!org) throw new AccountAccessError();

    const prevSettings =
      org.settings && typeof org.settings === "object" && !Array.isArray(org.settings)
        ? (org.settings as Record<string, unknown>)
        : {};
    const nextSettings: Record<string, unknown> = {
      ...prevSettings,
      reportIdentity: normalizedIdentity ?? null,
      educationOffice: educationOffice ?? null,
    };

    await tx
      .update(organizations)
      .set({ settings: nextSettings })
      .where(eq(organizations.id, org.id));

    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "organization.report_identity_updated",
      resourceType: "organization",
      resourceId: String(org.id),
      metadata: {
        organizationId: org.id,
        hasSchoolName: Boolean(normalizedIdentity?.schoolName),
        hasPrincipal: Boolean(normalizedIdentity?.schoolPrincipal),
        hasPreparer: Boolean(normalizedIdentity?.reportPreparer),
        hasEducationOffice: Boolean(educationOffice),
        hasMinistryLogo: Boolean(normalizedIdentity?.ministryLogo),
        hasSchoolLogo: Boolean(normalizedIdentity?.schoolLogoPng),
      },
    });

    return {
      organizationId: org.id,
      schoolName: normalizedIdentity?.schoolName ?? org.name,
      reportPreparer: normalizedIdentity?.reportPreparer ?? "",
      schoolPrincipal: normalizedIdentity?.schoolPrincipal ?? "",
      educationOffice: educationOffice ?? "",
      ministryLogo: Boolean(normalizedIdentity?.ministryLogo),
      reportIdentity: normalizedIdentity ?? null,
    };
  });
}

export async function createSchoolForUser(userId: number, name: string) {
  actor(userId); const schoolName = label(name, 255); const db = await database();
  return db.transaction(async tx => {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    if (!user) throw new AccountAccessError();
    const [inserted] = await tx.insert(organizations).values({ name: schoolName });
    const id = Number(inserted.insertId);
    await tx.insert(memberships).values({ organizationId: id, userId, role: "owner", status: "active" });
    return { id, name: schoolName };
  });
}

export async function listSchoolMembersForUser(userId: number, organizationId: number) {
  actor(userId); actor(organizationId); const db = await database();
  return db.transaction(async tx => {
    const membership = await schoolMembership(tx, userId, organizationId);
    if (!["owner", "admin"].includes(membership.role)) throw new AccountAccessError();
    return tx.select({ id: memberships.id, userId: memberships.userId, name: users.name, role: memberships.role, status: memberships.status, invitationAccepted: memberships.invitationAccepted }).from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id)).where(eq(memberships.organizationId, organizationId)).orderBy(memberships.id);
  });
}

const SCHOOL_ROLE_LABELS_AR: Record<SchoolRole, string> = {
  owner: "مدير المدرسة (المالك)",
  admin: "وكيل / إداري المدرسة",
  reviewer: "مراجع تربوي",
  member: "معلم / عضو",
};

export async function inviteSchoolMemberForUser(userId: number, input: { organizationId: number; targetUserId?: number; email?: string; role: SchoolRole | string }) {
  actor(userId); actor(input.organizationId);
  if (isForbiddenInviteRole(String(input.role))) {
    assertWithinScopeBoundary("ADJ-03", true, "لا يدعم النظام حسابات الطلاب أو أولياء الأمور أو دعوتهم");
  }
  if (!["owner", "admin", "reviewer", "member"].includes(input.role)) throw new AccountValidationError("الدور غير صالح");
  if (input.targetUserId !== undefined) actor(input.targetUserId);
  else if (!input.email) throw new AccountValidationError("حدد معرّف الحساب أو البريد الإلكتروني للعضو المدعو");
  const typedRole = input.role as SchoolRole;
  const db = await database();
  const outcome = await db.transaction(async tx => {
    const requester = await schoolMembership(tx, userId, input.organizationId);
    if (!["owner", "admin"].includes(requester.role) || (requester.role === "admin" && ["owner", "admin"].includes(typedRole))) throw new AccountAccessError();
    const [target] = input.targetUserId !== undefined
      ? await tx.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.id, input.targetUserId)).limit(1)
      : await tx.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.email, input.email!.trim())).limit(1);
    if (!target) throw new AccountAccessError();
    const [schoolRow] = await tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, input.organizationId)).limit(1);
    const [inviterRow] = await tx.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
    const targetUserId = target.id;
    const [existing] = await tx.select().from(memberships).where(and(eq(memberships.organizationId, input.organizationId), eq(memberships.userId, targetUserId))).limit(1).for("update");
    const issueToken = async (membershipId: number) => {
      const invitationToken = `invite-${randomBytes(16).toString("hex")}`;
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      await tx.insert(organizationInvitationTokens).values({
        organizationId: input.organizationId,
        membershipId,
        targetUserId,
        token: invitationToken,
        expiresAt,
      });
      return { invitationToken, expiresAt: expiresAt.toISOString() };
    };
    if (existing) {
      if (!existing.invitationAccepted && ["suspended", "left"].includes(existing.status)) {
        if (requester.role !== "owner" && ["owner", "admin"].includes(existing.role)) throw new AccountAccessError();
        await tx.update(memberships).set({ role: typedRole, status: "invited", leftAt: null }).where(eq(memberships.id, existing.id));
        const issued = await issueToken(existing.id);
        return {
          result: { id: existing.id, status: "invited" as const, ...issued },
          emailContext: target.email ? { to: target.email, recipientName: target.name, schoolName: schoolRow?.name ?? "المدرسة", inviterName: inviterRow?.name ?? null } : null,
        };
      }
      throw new AccountConflictError("هذا الحساب لديه عضوية أو دعوة مسجلة؛ استخدم إدارة العضوية");
    }
    const [inserted] = await tx.insert(memberships).values({ organizationId: input.organizationId, userId: targetUserId, role: typedRole, status: "invited", invitationAccepted: false });
    const membershipId = Number(inserted.insertId);
    const issued = await issueToken(membershipId);
    return {
      result: { id: membershipId, status: "invited" as const, ...issued },
      emailContext: target.email ? { to: target.email, recipientName: target.name, schoolName: schoolRow?.name ?? "المدرسة", inviterName: inviterRow?.name ?? null } : null,
    };
  });

  if (outcome.emailContext?.to) {
    const publicOrigin = (process.env.APP_PUBLIC_ORIGIN ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
    const inviteUrl = `${publicOrigin}/account?inviteToken=${encodeURIComponent(outcome.result.invitationToken)}`;
    await sendSchoolInviteEmail({
      to: outcome.emailContext.to,
      recipientName: outcome.emailContext.recipientName,
      schoolName: outcome.emailContext.schoolName,
      inviterName: outcome.emailContext.inviterName,
      roleLabelAr: SCHOOL_ROLE_LABELS_AR[typedRole],
      inviteUrl,
      expiresDays: 7,
    }).catch(() => undefined);
  }

  return outcome.result;
}

export async function acceptSchoolInvitationForUser(userId: number, organizationId: number) {
  actor(userId); actor(organizationId); const db = await database();
  return db.transaction(async tx => {
    const [school] = await tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1).for("update");
    if (!school || school.status !== "active") throw new AccountAccessError();
    const [invitation] = await tx.select().from(memberships).where(and(eq(memberships.organizationId, organizationId), eq(memberships.userId, userId))).limit(1).for("update");
    if (!invitation || !["active", "invited"].includes(invitation.status)) throw new AccountAccessError();
    if (invitation.status === "invited") {
      await tx.update(memberships).set({ status: "active", invitationAccepted: true, joinedAt: sql`CURRENT_TIMESTAMP`, leftAt: null }).where(eq(memberships.id, invitation.id));
      await tx.update(organizationInvitationTokens).set({ consumedAt: sql`CURRENT_TIMESTAMP` }).where(and(eq(organizationInvitationTokens.membershipId, invitation.id), isNull(organizationInvitationTokens.consumedAt)));
    }
    return { id: invitation.id, status: "active" as const };
  });
}

export async function acceptInvitationTokenForUser(userId: number, input: { organizationId?: number; token: string }) {
  actor(userId);
  if (input.organizationId !== undefined) actor(input.organizationId);
  const cleanToken = input.token.trim();
  if (!cleanToken) {
    throw new AccountValidationError("رمز الدعوة غير صالح أو منتهي الصلاحية");
  }
  const db = await database();
  return db.transaction(async tx => {
    const [tokenRow] = await tx
      .select()
      .from(organizationInvitationTokens)
      .where(eq(organizationInvitationTokens.token, cleanToken))
      .limit(1)
      .for("update");
    if (!tokenRow) throw new AccountValidationError("رمز الدعوة غير صالح أو منتهي الصلاحية");
    if (tokenRow.targetUserId !== userId) throw new AccountAccessError();
    if (input.organizationId !== undefined && tokenRow.organizationId !== input.organizationId) {
      throw new AccountAccessError();
    }
    if (tokenRow.consumedAt) {
      throw new AccountConflictError("تم قبول هذه الدعوة مسبقًا");
    }
    if (tokenRow.expiresAt.getTime() <= Date.now()) {
      throw new AccountValidationError("انتهت صلاحية رمز الدعوة");
    }

    const [school] = await tx.select().from(organizations).where(eq(organizations.id, tokenRow.organizationId)).limit(1).for("update");
    if (!school || school.status !== "active") throw new AccountAccessError();

    const [invitation] = await tx
      .select()
      .from(memberships)
      .where(and(eq(memberships.id, tokenRow.membershipId), eq(memberships.organizationId, tokenRow.organizationId), eq(memberships.userId, userId)))
      .limit(1)
      .for("update");
    if (!invitation || !["active", "invited"].includes(invitation.status)) throw new AccountAccessError();
    if (invitation.status === "active" && invitation.invitationAccepted) {
      await tx.update(organizationInvitationTokens).set({ consumedAt: sql`CURRENT_TIMESTAMP` }).where(eq(organizationInvitationTokens.id, tokenRow.id));
      throw new AccountConflictError("العضوية نشطة مسبقًا");
    }

    await tx
      .update(memberships)
      .set({ status: "active", invitationAccepted: true, joinedAt: sql`CURRENT_TIMESTAMP`, leftAt: null })
      .where(eq(memberships.id, invitation.id));
    await tx
      .update(organizationInvitationTokens)
      .set({ consumedAt: sql`CURRENT_TIMESTAMP` })
      .where(eq(organizationInvitationTokens.id, tokenRow.id));

    return { id: invitation.id, organizationId: tokenRow.organizationId, status: "active" as const };
  });
}

export async function setSchoolMemberForUser(userId: number, input: { organizationId: number; membershipId: number; role: SchoolRole; status: "active" | "suspended" | "left" }) {
  actor(userId); actor(input.organizationId); actor(input.membershipId);
  if (!["owner", "admin", "reviewer", "member"].includes(input.role) || !["active", "suspended", "left"].includes(input.status)) throw new AccountValidationError("حالة العضوية غير صالحة");
  const db = await database();
  return db.transaction(async tx => {
    const requester = await schoolMembership(tx, userId, input.organizationId);
    if (!["owner", "admin"].includes(requester.role)) throw new AccountAccessError();
    const [target] = await tx.select().from(memberships).where(and(eq(memberships.id, input.membershipId), eq(memberships.organizationId, input.organizationId))).limit(1).for("update");
    if (!target) throw new AccountAccessError();
    if (requester.role !== "owner" && (["owner", "admin"].includes(target.role) || ["owner", "admin"].includes(input.role))) throw new AccountAccessError();
    // Invitations require the invited user's acceptance, never administrator activation.
    if ((!target.invitationAccepted || target.status === "invited") && input.status === "active") throw new AccountConflictError("يجب أن يقبل صاحب الحساب الدعوة بنفسه");
    if (target.role === "owner" && target.status === "active" && (input.role !== "owner" || input.status !== "active")) {
      const remaining = await tx.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.organizationId, input.organizationId), eq(memberships.role, "owner"), eq(memberships.status, "active"))).for("update");
      if (remaining.length <= 1) throw new AccountConflictError("لا يمكن إزالة أو تعطيل آخر مالك نشط للمدرسة");
    }
    await tx.update(memberships).set({ role: input.role, status: input.status, leftAt: input.status === "left" ? sql`CURRENT_TIMESTAMP` : null }).where(eq(memberships.id, target.id));
    return { id: target.id, role: input.role, status: input.status };
  });
}

export type NewAcademicYear = { ownerType: "personal" | "organization"; organizationId?: number; label: string; startsOn: string; endsOn: string; terms: Array<{ label: string; startsOn: string; endsOn: string }> };
function validDate(value: string) { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value; }
export function validateAcademicYearInput(input: NewAcademicYear) {
  if (!["personal", "organization"].includes(input.ownerType) || (input.ownerType === "personal" && input.organizationId !== undefined)) throw new AccountValidationError("نطاق السنة غير صالح");
  if (input.ownerType === "organization") actor(input.organizationId!);
  const yearLabel = label(input.label);
  if (!validDate(input.startsOn) || !validDate(input.endsOn) || input.startsOn >= input.endsOn) throw new AccountValidationError("تواريخ السنة غير صالحة");
  if (!Array.isArray(input.terms) || input.terms.length < 1 || input.terms.length > 3) throw new AccountValidationError("حدد فصلًا واحدًا إلى ثلاثة فصول");
  const terms = input.terms.map(term => ({ ...term, label: label(term.label) }));
  for (let i = 0; i < terms.length; i++) {
    const term = terms[i];
    if (!validDate(term.startsOn) || !validDate(term.endsOn) || term.startsOn > term.endsOn || term.startsOn < input.startsOn || term.endsOn > input.endsOn || (i > 0 && terms[i - 1].endsOn >= term.startsOn)) throw new AccountValidationError("الفصول يجب أن تكون متتابعة وغير متداخلة وداخل السنة");
  }
  if (new Set(terms.map(term => term.label)).size !== terms.length) throw new AccountValidationError("أسماء الفصول يجب أن تكون مختلفة");
  return { ...input, label: yearLabel, terms };
}

export async function createAcademicYearForUser(userId: number, request: NewAcademicYear) {
  actor(userId); const input = validateAcademicYearInput(request); const db = await database();
  return db.transaction(async tx => {
    if (input.ownerType === "organization") {
      const member = await schoolMembership(tx, userId, input.organizationId!);
      if (!["owner", "admin"].includes(member.role)) throw new AccountAccessError();
    } else {
      const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
      if (!user) throw new AccountAccessError();
    }
    const scopeKey = input.ownerType === "personal" ? `personal:${userId}` : `organization:${input.organizationId}`;
    const [existing] = await tx.select({ id: academicYears.id }).from(academicYears).where(and(eq(academicYears.scopeKey, scopeKey), eq(academicYears.label, input.label))).limit(1);
    if (existing) throw new AccountConflictError("اسم السنة مسجل في هذه المساحة");
    const [inserted] = await tx.insert(academicYears).values({ scopeKey, ownerUserId: input.ownerType === "personal" ? userId : null, organizationId: input.organizationId ?? null, label: input.label, startsOn: input.startsOn, endsOn: input.endsOn });
    const id = Number(inserted.insertId);
    await tx.insert(academicTerms).values(input.terms.map((term, index) => ({ ...term, ordinal: index + 1, academicYearId: id })));
    return { id, label: input.label };
  });
}

export async function listAcademicYearsForUser(userId: number) {
  actor(userId); const db = await database();
  const scopes = await db.select({ id: organizations.id }).from(memberships).innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.userId, userId), eq(memberships.status, "active"), eq(organizations.status, "active")));
  const keys = [`personal:${userId}`, ...scopes.map(row => `organization:${row.id}`)];
  const years = await db.select().from(academicYears).where(inArray(academicYears.scopeKey, keys)).orderBy(desc(academicYears.startsOn), desc(academicYears.id));
  if (!years.length) return [];
  const terms = await db.select().from(academicTerms).where(inArray(academicTerms.academicYearId, years.map(year => year.id))).orderBy(asc(academicTerms.ordinal));
  return years.map(year => ({ ...year, terms: terms.filter(term => term.academicYearId === year.id) }));
}

/** Called from work creation's ownership transaction; cross-scope IDs are rejected.
 * Academic settings have no update API. Copy labels/dates so historical versions
 * remain stable if a trusted migration later renames a year. */
export async function captureAcademicContext(tx: Transaction, scopeKey: string, yearId?: number, termId?: number): Promise<AcademicContext | null> {
  if (!yearId) { if (termId) throw new AccountValidationError("اختر السنة قبل الفصل"); return null; }
  actor(yearId); if (termId) actor(termId);
  const [year] = await tx.select().from(academicYears).where(and(eq(academicYears.id, yearId), eq(academicYears.scopeKey, scopeKey))).limit(1).for("update");
  if (!year) throw new AccountAccessError();
  const [term] = termId ? await tx.select().from(academicTerms).where(and(eq(academicTerms.id, termId), eq(academicTerms.academicYearId, yearId))).limit(1).for("update") : [];
  if (termId && !term) throw new AccountAccessError();
  return { yearId: year.id, yearLabel: year.label, yearStartsOn: year.startsOn, yearEndsOn: year.endsOn, termId: term?.id ?? null, termLabel: term?.label ?? null, termStartsOn: term?.startsOn ?? null, termEndsOn: term?.endsOn ?? null };
}

export type AccountDataExportBundle = {
  schemaVersion: 1;
  exportedAt: string;
  scopePolicy: "personal_owned_only";
  user: {
    id: number;
    name: string | null;
    email: string | null;
    createdAt: string | null;
  };
  schoolMemberships: Array<{
    organizationId: number;
    organizationName: string;
    role: SchoolRole;
    status: string;
  }>;
  personalAcademicYears: Array<{
    id: number;
    label: string;
    startsOn: string;
    endsOn: string;
    terms: Array<{ label: string; ordinal: number; startsOn: string; endsOn: string }>;
  }>;
  personalWorks: Array<{
    id: number;
    type: string;
    title: string;
    status: string;
    currentVersionNumber: number;
    academicContext: AcademicContext | null;
    createdAt: string | null;
    updatedAt: string | null;
    blocks: Array<{ blockType: string; sortOrder: number; data: Record<string, unknown> }>;
    versions: Array<{ versionNumber: number; reason: string | null; createdAt: string | null }>;
    linkedAssetIds?: number[];
  }>;
  personalAssets: Array<{
    id: number;
    kind: string;
    title: string;
    mimeType: string | null;
    fileSize: number | null;
    externalUrl: string | null;
    textNote: string | null;
    linkedStandards: Array<{ standardKey: string; version: string; title: string; note: string | null }>;
    createdAt: string | null;
  }>;
  personalPurchases: Array<{
    id: number;
    productId: number;
    state: string;
    amountMinor: number;
    currency: string;
    createdAt: string | null;
  }>;
  personalEntitlements: Array<{
    id: number;
    productId: number;
    status: string;
    grantedAt: string | null;
    expiresAt: string | null;
  }>;
  personalNotifications: Array<{
    id: number;
    type: string;
    title: string;
    body: string | null;
    readAt: string | null;
    createdAt: string | null;
  }>;
};

/**
 * Pure serializer for R18 / P0-021 personal data export.
 * Explicitly allowlists safe fields so auth secrets (`openId`), private object
 * `storageKey`s, and school-owned data can never leak into exported JSON.
 */
export function buildSanitizedAccountExportBundle(raw: {
  exportedAt?: string;
  user: { id: number; name: string | null; email: string | null; createdAt?: Date | string | null; openId?: unknown };
  schools: Array<{ id: number; name: string; role: SchoolRole; status: string }>;
  years: Array<{
    id: number;
    label: string;
    startsOn: string;
    endsOn: string;
    terms: Array<{ label: string; ordinal: number; startsOn: string; endsOn: string }>;
  }>;
  works: Array<{
    id: number;
    type: string;
    title: string;
    status: string;
    currentVersionNumber: number;
    academicContext: AcademicContext | null;
    createdAt?: Date | string | null;
    updatedAt?: Date | string | null;
    blocks: Array<{ blockType: string; sortOrder: number; data: Record<string, unknown> }>;
    versions?: Array<{ versionNumber: number; reason: string | null; createdAt?: Date | string | null }>;
    linkedAssetIds?: number[];
  }>;
  assets: Array<{
    id: number;
    kind: string;
    title: string;
    mimeType: string | null;
    fileSize: number | null;
    externalUrl: string | null;
    metadata: Record<string, unknown> | null;
    storageKey?: unknown;
    createdAt?: Date | string | null;
    linkedStandards: Array<{ standardKey: string; version: string; title: string; note: string | null }>;
  }>;
  purchases?: Array<{
    id: number;
    productId: number;
    state: string;
    amountMinor: number;
    currency: string;
    createdAt?: Date | string | null;
  }>;
  entitlements?: Array<{
    id: number;
    productId: number;
    status: string;
    grantedAt?: Date | string | null;
    expiresAt?: Date | string | null;
  }>;
  notifications?: Array<{
    id: number;
    type: string;
    title: string;
    body: string | null;
    readAt?: Date | string | null;
    createdAt?: Date | string | null;
  }>;
}): AccountDataExportBundle {
  const toIso = (val: Date | string | null | undefined) =>
    val instanceof Date ? val.toISOString() : typeof val === "string" ? val : null;

  return {
    schemaVersion: 1,
    exportedAt: raw.exportedAt ?? new Date().toISOString(),
    scopePolicy: "personal_owned_only",
    user: {
      id: raw.user.id,
      name: raw.user.name ?? null,
      email: raw.user.email ?? null,
      createdAt: toIso(raw.user.createdAt),
    },
    schoolMemberships: raw.schools.map(s => ({
      organizationId: s.id,
      organizationName: s.name,
      role: s.role,
      status: s.status,
    })),
    personalAcademicYears: raw.years.map(y => ({
      id: y.id,
      label: y.label,
      startsOn: y.startsOn,
      endsOn: y.endsOn,
      terms: y.terms.map(t => ({
        label: t.label,
        ordinal: t.ordinal,
        startsOn: t.startsOn,
        endsOn: t.endsOn,
      })),
    })),
    personalWorks: raw.works.map(w => ({
      id: w.id,
      type: w.type,
      title: w.title,
      status: w.status,
      currentVersionNumber: w.currentVersionNumber,
      academicContext: w.academicContext ?? null,
      createdAt: toIso(w.createdAt),
      updatedAt: toIso(w.updatedAt),
      blocks: w.blocks
        .filter(b => b.blockType !== "report_template_history")
        .map(b => {
          const dataCopy = b.data && typeof b.data === "object" ? { ...b.data } : {};
          if (dataCopy.reportIdentity && typeof dataCopy.reportIdentity === "object") {
            const { schoolLogoPng: _droppedLogo, ...restIdentity } = dataCopy.reportIdentity as Record<string, unknown>;
            dataCopy.reportIdentity = restIdentity;
          }
          return {
            blockType: b.blockType,
            sortOrder: b.sortOrder,
            data: dataCopy,
          };
        }),
      versions: (w.versions ?? []).map(v => ({
        versionNumber: v.versionNumber,
        reason: v.reason ?? null,
        createdAt: toIso(v.createdAt),
      })),
      ...(w.linkedAssetIds ? { linkedAssetIds: w.linkedAssetIds } : {}),
    })),
    personalAssets: raw.assets.map(a => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      mimeType: a.mimeType ?? null,
      fileSize: a.fileSize ?? null,
      externalUrl: a.kind === "link" && typeof a.externalUrl === "string" && /^https?:\/\//i.test(a.externalUrl)
        ? a.externalUrl
        : null,
      textNote: a.kind === "text" && typeof a.metadata?.text === "string" ? a.metadata.text : null,
      linkedStandards: a.linkedStandards,
      createdAt: toIso(a.createdAt),
    })),
    personalPurchases: (raw.purchases ?? []).map(p => ({
      id: p.id,
      productId: p.productId,
      state: p.state,
      amountMinor: p.amountMinor,
      currency: p.currency,
      createdAt: toIso(p.createdAt),
    })),
    personalEntitlements: (raw.entitlements ?? []).map(e => ({
      id: e.id,
      productId: e.productId,
      status: e.status,
      grantedAt: toIso(e.grantedAt),
      expiresAt: toIso(e.expiresAt),
    })),
    personalNotifications: (raw.notifications ?? []).map(n => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body ?? null,
      readAt: toIso(n.readAt),
      createdAt: toIso(n.createdAt),
    })),
  };
}

const EXPORT_WINDOW_MS = 10 * 60 * 1000;
const EXPORT_MAX_PER_WINDOW = 5;

export async function exportAccountDataForUser(userId: number): Promise<AccountDataExportBundle> {
  actor(userId);
  const db = await database();
  const [user] = await db
    .select({ id: users.id, name: users.name, email: users.email, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new AccountAccessError();

  // Fast pre-check before running data queries; final atomic reservation happens right before returning.
  const preWindowStart = new Date(Date.now() - EXPORT_WINDOW_MS);
  const preCheck = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(and(
      eq(auditLogs.actorUserId, userId),
      eq(auditLogs.action, "account.data_exported"),
      gte(auditLogs.createdAt, preWindowStart),
    ))
    .limit(EXPORT_MAX_PER_WINDOW);
  if (preCheck.length >= EXPORT_MAX_PER_WINDOW) {
    throw new AccountConflictError("تم تجاوز الحد المسموح لتصدير البيانات مؤقتًا؛ حاول مرة أخرى بعد دقائق");
  }

  const schools = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
    .where(and(
      eq(memberships.userId, userId),
      inArray(memberships.status, ["active", "invited"]),
      eq(organizations.status, "active"),
    ))
    .orderBy(organizations.name);

  const personalYears = await db
    .select()
    .from(academicYears)
    .where(eq(academicYears.scopeKey, `personal:${userId}`))
    .orderBy(desc(academicYears.startsOn));
  const personalTerms = personalYears.length > 0
    ? await db
      .select()
      .from(academicTerms)
      .where(inArray(academicTerms.academicYearId, personalYears.map(y => y.id)))
      .orderBy(asc(academicTerms.ordinal))
    : [];

  const personalWorksRows = await db
    .select()
    .from(workItems)
    .where(and(
      eq(workItems.ownerType, "personal"),
      eq(workItems.ownerUserId, userId),
      isNull(workItems.deletedAt),
    ))
    .orderBy(desc(workItems.updatedAt));

  const workBlocks = personalWorksRows.length > 0
    ? await db
        .select()
        .from(contentBlocks)
        .where(and(
          inArray(contentBlocks.workItemId, personalWorksRows.map(w => w.id)),
          ne(contentBlocks.blockType, "report_template_history"),
        ))
        .orderBy(asc(contentBlocks.sortOrder), asc(contentBlocks.id))
    : [];

  const personalWorkAssetLinkRows = personalWorksRows.length > 0
    ? await db
        .select({ workItemId: workAssetLinks.workItemId, assetId: workAssetLinks.assetId })
        .from(workAssetLinks)
        .where(inArray(workAssetLinks.workItemId, personalWorksRows.map(w => w.id)))
    : [];

  const personalWorkVersions = personalWorksRows.length > 0
    ? await db
        .select({
          workItemId: workVersions.workItemId,
          versionNumber: workVersions.versionNumber,
          reason: workVersions.reason,
          createdAt: workVersions.createdAt,
        })
        .from(workVersions)
        .where(inArray(workVersions.workItemId, personalWorksRows.map(w => w.id)))
        .orderBy(asc(workVersions.versionNumber))
    : [];

  const personalAssetRows = await db
    .select()
    .from(assets)
    .where(and(
      eq(assets.ownerType, "personal"),
      eq(assets.ownerUserId, userId),
      isNull(assets.deletedAt),
    ))
    .orderBy(desc(assets.createdAt));

  const standardLinks = personalAssetRows.length > 0
    ? await db
      .select({
        assetId: assetStandardLinks.assetId,
        note: assetStandardLinks.note,
        standardKey: standardVersions.standardKey,
        version: standardVersions.version,
        title: standardVersions.title,
      })
      .from(assetStandardLinks)
      .innerJoin(standardVersions, eq(assetStandardLinks.standardVersionId, standardVersions.id))
      .where(inArray(assetStandardLinks.assetId, personalAssetRows.map(a => a.id)))
    : [];

  const personalPurchaseRows = await db
    .select({
      id: purchases.id,
      productId: purchases.productId,
      state: purchases.state,
      amountMinor: purchases.amountMinor,
      currency: purchases.currency,
      createdAt: purchases.createdAt,
    })
    .from(purchases)
    .where(eq(purchases.userId, userId))
    .orderBy(desc(purchases.createdAt));

  const personalEntitlementRows = await db
    .select({
      id: entitlements.id,
      productId: entitlements.productId,
      status: entitlements.status,
      grantedAt: entitlements.grantedAt,
      expiresAt: entitlements.expiresAt,
    })
    .from(entitlements)
    .where(and(eq(entitlements.userId, userId), isNull(entitlements.organizationId)))
    .orderBy(desc(entitlements.grantedAt));

  // Exclude organization-scoped `review_*` notifications so school work titles never leak into personal export
  const personalNotificationRows = await db
    .select({
      id: notifications.id,
      type: notifications.type,
      title: notifications.title,
      body: notifications.body,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), notLike(notifications.type, "review_%")))
    .orderBy(desc(notifications.createdAt))
    .limit(500);

  const bundle = buildSanitizedAccountExportBundle({
    user,
    schools,
    years: personalYears.map(year => ({
      id: year.id,
      label: year.label,
      startsOn: year.startsOn,
      endsOn: year.endsOn,
      terms: personalTerms.filter(t => t.academicYearId === year.id),
    })),
    works: personalWorksRows.map(work => ({
      ...work,
      blocks: workBlocks.filter(b => b.workItemId === work.id),
      versions: personalWorkVersions.filter(v => v.workItemId === work.id),
      linkedAssetIds: personalWorkAssetLinkRows.filter(l => l.workItemId === work.id).map(l => l.assetId),
    })),
    assets: personalAssetRows.map(asset => ({
      ...asset,
      linkedStandards: standardLinks
        .filter(link => link.assetId === asset.id)
        .map(link => ({
          standardKey: link.standardKey,
          version: link.version,
          title: link.title,
          note: link.note,
        })),
    })),
    purchases: personalPurchaseRows,
    entitlements: personalEntitlementRows,
    notifications: personalNotificationRows,
  });

  // Commit atomic quota reservation + audit log AFTER data queries succeed.
  await db.transaction(async tx => {
    const [lockedUser] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    if (!lockedUser) throw new AccountAccessError();
    const windowStart = new Date(Date.now() - EXPORT_WINDOW_MS);
    const recentExports = await tx
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(
        eq(auditLogs.actorUserId, userId),
        eq(auditLogs.action, "account.data_exported"),
        gte(auditLogs.createdAt, windowStart),
      ))
      .limit(EXPORT_MAX_PER_WINDOW);
    if (recentExports.length >= EXPORT_MAX_PER_WINDOW) {
      throw new AccountConflictError("تم تجاوز الحد المسموح لتصدير البيانات مؤقتًا؛ حاول مرة أخرى بعد دقائق");
    }
    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "account.data_exported",
      resourceType: "user",
      resourceId: String(userId),
      metadata: {
        scopePolicy: "personal_owned_only",
        personalWorksCount: bundle.personalWorks.length,
        personalAssetsCount: bundle.personalAssets.length,
      },
    });
  });

  return bundle;
}

// ============================================================================
// LOG-23 / LOG-25 / LOG-27 — Atomic School Ownership Transfer & Shared-Device Revocation
// ============================================================================

export type OwnershipTransferInput = {
  organizationId: number;
  targetUserId: number;
  demoteCurrentOwnerTo?: "admin" | "member";
  reason?: string;
  isPlatformAdminRecovery?: boolean;
};

export type OwnershipTransferPreconditionMember = {
  userId: number;
  role: SchoolRole;
  status: string;
  invitationAccepted: boolean;
};

export function validateOwnershipTransferPreconditions(input: {
  actorUserId: number;
  targetUserId: number;
  demoteCurrentOwnerTo: "admin" | "member";
  isPlatformAdminRecovery: boolean;
  reason: string;
  actorMembership: OwnershipTransferPreconditionMember | null;
  targetMembership: OwnershipTransferPreconditionMember | null;
  activeOwnerUserIds: readonly number[];
}): {
  projectedActiveOwnerCount: number;
  willDemoteActor: boolean;
} {
  actor(input.actorUserId);
  actor(input.targetUserId);

  if (!["admin", "member"].includes(input.demoteCurrentOwnerTo)) {
    throw new AccountValidationError("الدور البديل للمالك السابق يجب أن يكون وكيلًا (admin) أو عضوًا (member)");
  }

  if (input.isPlatformAdminRecovery) {
    if (input.reason.trim().length < 10) {
      throw new AccountValidationError(
        "يتطلب استرداد ملكية المدرسة عبر مشرف المنصة تدوين سبب أو مرجع رسمي واضح (10 أحرف على الأقل)",
      );
    }
  } else {
    if (
      !input.actorMembership ||
      input.actorMembership.status !== "active" ||
      input.actorMembership.role !== "owner"
    ) {
      throw new AccountAccessError();
    }
    if (input.actorUserId === input.targetUserId) {
      throw new AccountValidationError("لا يمكن نقل ملكية المدرسة إلى نفس الحساب الحالي");
    }
  }

  if (!input.targetMembership) {
    throw new AccountValidationError("المستخدم المستهدف بنقل الملكية ليس عضوًا في هذه المدرسة");
  }
  if (input.targetMembership.status !== "active" || !input.targetMembership.invitationAccepted) {
    throw new AccountConflictError(
      "لا يمكن نقل الملكية إلا إلى عضو نشط قبل دعوته بالفعل؛ لا يجوز ترك المدرسة بدون مالك نشط",
    );
  }

  const willDemoteActor =
    !input.isPlatformAdminRecovery &&
    Boolean(
      input.actorMembership &&
        input.actorMembership.role === "owner" &&
        input.actorMembership.status === "active",
    );

  const nextOwnerSet = new Set<number>(input.activeOwnerUserIds);
  nextOwnerSet.add(input.targetUserId);
  if (willDemoteActor) {
    nextOwnerSet.delete(input.actorUserId);
  }

  const projectedActiveOwnerCount = nextOwnerSet.size;
  if (projectedActiveOwnerCount < 1) {
    throw new AccountConflictError(
      "عملية مرفوضة: لا يمكن ترك المدرسة يتيمة بدون أي مالك نشط (0 مالكين)",
    );
  }

  return {
    projectedActiveOwnerCount,
    willDemoteActor,
  };
}

function extractAffectedRows(result: unknown): number {
  const candidate = Array.isArray(result) ? result[0] : result;
  if (candidate && typeof candidate === "object" && "affectedRows" in candidate) {
    return Number((candidate as { affectedRows?: number }).affectedRows ?? 0);
  }
  return 0;
}

/**
 * Atomically transfers school `owner` role to an active school member (`Wave 2 D1` / `LOG-23` / `LOG-25`):
 * 1. Serializes on the `organizations` row + all active `owner` rows via `FOR UPDATE`.
 * 2. Promotes `targetUserId` to `owner` BEFORE demoting the previous owner (zero-owner invariant).
 * 3. Re-verifies inside the transaction that active owners >= 1, rolling back on any anomaly.
 * 4. Writes an immutable `organization.ownership_transferred` audit log + notifications.
 */
export async function transferOwnershipForUser(
  actorUserId: number,
  input: OwnershipTransferInput,
) {
  actor(actorUserId);
  actor(input.organizationId);
  actor(input.targetUserId);

  const demoteTo = input.demoteCurrentOwnerTo ?? "admin";
  const cleanReason =
    typeof input.reason === "string"
      ? input.reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500)
      : "";
  const isPlatformAdminRecovery = Boolean(input.isPlatformAdminRecovery);

  const db = await database();
  return db.transaction(async tx => {
    const [school] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1)
      .for("update");
    if (!school || school.status !== "active") {
      throw new AccountAccessError();
    }

    const lockedMembers = await tx
      .select()
      .from(memberships)
      .where(eq(memberships.organizationId, input.organizationId))
      .for("update");

    const actorMembership =
      lockedMembers.find(m => m.userId === actorUserId) ?? null;
    const targetMembership =
      lockedMembers.find(m => m.userId === input.targetUserId) ?? null;
    const activeOwnerUserIds = lockedMembers
      .filter(m => m.role === "owner" && m.status === "active")
      .map(m => m.userId);

    const check = validateOwnershipTransferPreconditions({
      actorUserId,
      targetUserId: input.targetUserId,
      demoteCurrentOwnerTo: demoteTo,
      isPlatformAdminRecovery,
      reason: cleanReason,
      actorMembership: actorMembership
        ? {
            userId: actorMembership.userId,
            role: actorMembership.role as SchoolRole,
            status: actorMembership.status,
            invitationAccepted: Boolean(actorMembership.invitationAccepted),
          }
        : null,
      targetMembership: targetMembership
        ? {
            userId: targetMembership.userId,
            role: targetMembership.role as SchoolRole,
            status: targetMembership.status,
            invitationAccepted: Boolean(targetMembership.invitationAccepted),
          }
        : null,
      activeOwnerUserIds,
    });

    // Step 1: Promote target to `owner` FIRST so active owners count never drops to 0.
    await tx
      .update(memberships)
      .set({ role: "owner", status: "active", leftAt: null })
      .where(
        and(
          eq(memberships.id, targetMembership!.id),
          eq(memberships.organizationId, input.organizationId),
        ),
      );

    // Step 2: Demote previous owner (when not a platform-admin orphan recovery).
    if (check.willDemoteActor && actorMembership) {
      await tx
        .update(memberships)
        .set({ role: demoteTo })
        .where(
          and(
            eq(memberships.id, actorMembership.id),
            eq(memberships.organizationId, input.organizationId),
          ),
        );
    }

    // Step 3: Post-swap safety invariant check inside the same transaction.
    const postOwners = await tx
      .select({ id: memberships.id, userId: memberships.userId })
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, input.organizationId),
          eq(memberships.role, "owner"),
          eq(memberships.status, "active"),
        ),
      )
      .for("update");
    if (postOwners.length < 1 || !postOwners.some(o => o.userId === input.targetUserId)) {
      throw new AccountConflictError(
        "تعذر إتمام نقل الملكية: انتهاك شرط بقاء مالك نشط واحد على الأقل للمدرسة",
      );
    }

    // Step 4: Immutable audit log entry.
    await tx.insert(auditLogs).values({
      actorUserId,
      action: isPlatformAdminRecovery
        ? "organization.ownership_recovered_by_admin"
        : "organization.ownership_transferred",
      resourceType: "organization",
      resourceId: String(input.organizationId),
      metadata: {
        organizationId: input.organizationId,
        previousOwnerUserId: check.willDemoteActor ? actorUserId : null,
        newOwnerUserId: input.targetUserId,
        previousOwnerNewRole: check.willDemoteActor ? demoteTo : null,
        activeOwnersCountAfterSwap: postOwners.length,
        isPlatformAdminRecovery,
        reason: cleanReason || null,
      },
    });

    // Step 5: Notify new owner (and previous owner when distinct).
    const transferStamp = Date.now();
    await tx.insert(notifications).values({
      userId: input.targetUserId,
      type: "organization_ownership_transferred",
      dedupeKey: `org:${input.organizationId}:owner-to:${input.targetUserId}:${transferStamp}`,
      title: "تم نقل ملكية المدرسة إلى حسابك",
      body: `أصبحت الآن المالك النشط (مدير المدرسة) لـ ${school.name}.`,
      targetType: "organization",
      targetId: String(input.organizationId),
    });

    if (actorUserId !== input.targetUserId) {
      await tx.insert(notifications).values({
        userId: actorUserId,
        type: "organization_ownership_transferred",
        dedupeKey: `org:${input.organizationId}:owner-from:${actorUserId}:${transferStamp}`,
        title: "تم تأكيد نقل ملكية المدرسة",
        body: `نُقلت ملكية ${school.name} بنجاح وأصبح دورك الحالي: ${SCHOOL_ROLE_LABELS_AR[demoteTo]}.`,
        targetType: "organization",
        targetId: String(input.organizationId),
      });
    }

    return {
      organizationId: input.organizationId,
      organizationName: school.name,
      previousOwnerUserId: check.willDemoteActor ? actorUserId : null,
      newOwnerUserId: input.targetUserId,
      previousOwnerNewRole: check.willDemoteActor ? demoteTo : null,
      activeOwnersCount: postOwners.length,
      auditLogged: true as const,
      transferredAt: new Date().toISOString(),
    };
  });
}

export const transferOwnership = transferOwnershipForUser;

/**
 * Shared-Device Sign-Out-Everywhere (`LOG-27` / Shared-PC Safety Mode):
 * Revokes ALL active server-side `auth_sessions` rows for `userId` atomically,
 * writes an audit log entry, and returns cleanup directives for the client shell.
 */
export async function revokeAllUserSessionsForSharedDevice(
  userId: number,
  options: {
    reason?: string;
    keepSessionIdHash?: string;
  } = {},
) {
  actor(userId);
  const cleanReason =
    typeof options.reason === "string" && options.reason.trim()
      ? options.reason.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 250)
      : "shared_device_sign_out_all";

  const db = await database();
  return db.transaction(async tx => {
    const [lockedUser] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .for("update");
    if (!lockedUser) {
      throw new AccountAccessError();
    }

    const whereClause = options.keepSessionIdHash
      ? and(
          eq(authSessions.userId, userId),
          isNull(authSessions.revokedAt),
          ne(authSessions.idHash, options.keepSessionIdHash),
        )
      : and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt));

    const updateResult = await tx
      .update(authSessions)
      .set({ revokedAt: sql`CURRENT_TIMESTAMP` })
      .where(whereClause);

    const revokedSessionsCount = extractAffectedRows(updateResult);
    const revokedAt = new Date().toISOString();

    await tx.insert(auditLogs).values({
      actorUserId: userId,
      action: "auth.sessions_revoked_all",
      resourceType: "user",
      resourceId: String(userId),
      metadata: {
        revokedSessionsCount,
        reason: cleanReason,
        sharedDeviceMode: true,
        keptCurrentSession: Boolean(options.keepSessionIdHash),
      },
    });

    return {
      userId,
      revokedSessionsCount,
      revokedAt,
      auditLogged: true as const,
      sharedDeviceCleanupDirective: {
        clearSessionStorage: true as const,
        clearLocalStorageKeys: true as const,
        clearSessionCookie: !options.keepSessionIdHash,
      },
    };
  });
}


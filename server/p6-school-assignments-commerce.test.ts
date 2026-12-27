import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  entitlements,
  memberships,
  notifications,
  organizations,
  outputs,
  products,
  purchases,
  reviews,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import { schoolExecutiveHubStates, workAssignments } from "../drizzle/school-modules";
import { createInitialCommitteesState } from "../shared/school-committees";

type DbMockFn = () => Promise<any>;

const hoisted = vi.hoisted(() => ({
  getDbImpl: (async () => null) as DbMockFn,
  renderPdfMock: vi.fn(async () => Buffer.from("%PDF-1.4\n%synthetic-draft\n%%EOF")),
  renderDocxMock: vi.fn(async () => Buffer.from("PK\x03\x04synthetic-docx")),
}));

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return {
    ...actual,
    getDb: vi.fn(() => hoisted.getDbImpl()),
  };
});

vi.mock("./pdf-renderer", () => ({
  renderHtmlToPdf: hoisted.renderPdfMock,
}));

vi.mock("./work-version-docx-renderer", () => ({
  renderReportWorkVersionDocx: hoisted.renderDocxMock,
}));

import {
  approveAssignmentLetterForUser,
  assertActiveAssignmentInTx,
  AssignmentAccessError,
  AssignmentValidationError,
  buildCanonicalOutputUrl,
  effectiveAssignmentStatus,
  exportAssignmentLetterForUser,
  formatRiyadhCalendarDate,
  isAssignmentWritableNow,
  isExecutionCapableOrgRole,
  normalizeAssignmentWindowToRiyadh,
  parseRiyadhCalendarDateEnd,
  parseRiyadhCalendarDateStart,
  publishAssignmentLetterShareForUser,
  reassignAssignmentForUser,
  resolveCanonicalPublicOrigin,
  revokeAssignmentLetterShareForUser,
} from "./assignment-db";
import {
  cancelEntitlementForUser,
  changePlanForUser,
  CommerceAccessError,
  computeEntitlementExpiry,
  executeSandboxPurchaseForUser,
  getSubscriptionLifecycleStateForUser,
  handleSandboxWebhookForUser,
  resolveProductBillingCycle,
} from "./commerce-sandbox";
import {
  cancelContextualRemindersForTarget,
  getNotificationPreferencesForUser,
  isWithinQuietHours,
  listNotificationsForUser,
  nextAllowedDeliveryTime,
  NotificationAccessError,
  resetNotificationRuntimeStateForTests,
  resolveNotificationTargetPath,
  scheduleContextualReminderForUser,
  snoozeNotificationForUser,
  updateNotificationPreferencesForUser,
} from "./notification-db";
import {
  getSchoolHubStateForUser,
  resolveSchoolHubScope,
  saveSchoolHubStateForUser,
  SchoolHubAccessError,
  SchoolHubConflictError,
  SchoolHubScopeRequiredError,
  type SchoolHubState,
} from "./school-hub-db";
import { computeVerifiedSchoolHubMetrics } from "../client/src/pages/SchoolExecutiveHubPage";
import { targetPath as notificationsTargetPath } from "../client/src/pages/NotificationsHub";

function makeQueryable<T>(rows: T[]) {
  const promise = Promise.resolve(rows);
  const chain: any = {
    innerJoin: () => chain,
    leftJoin: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    for: async () => rows,
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
  return chain;
}

describe("Slice P6 — A44: Asia/Riyadh (UTC+3) calendar date boundaries for assignments", () => {
  it("formats Riyadh calendar dates without UTC 3-hour drift around midnight", () => {
    // 2026-09-01 00:00 Riyadh === 2026-08-31 21:00 UTC
    expect(formatRiyadhCalendarDate(new Date("2026-08-31T20:59:00Z"))).toBe("2026-08-31");
    expect(formatRiyadhCalendarDate(new Date("2026-08-31T21:00:00Z"))).toBe("2026-09-01");
    expect(formatRiyadhCalendarDate(new Date("2026-08-31T21:30:00Z"))).toBe("2026-09-01");
  });

  it("enforces exact 23:59 / 00:00 / 00:30 Riyadh boundaries on start day and day after end", () => {
    const startRiyadh = parseRiyadhCalendarDateStart("2026-09-01");
    const endRiyadh = parseRiyadhCalendarDateEnd("2026-09-10");
    const assignment = { status: "active" as const, startsAt: startRiyadh, endsAt: endRiyadh };

    // Before start day: 2026-08-31 23:59 Riyadh
    const beforeStart2359 = new Date("2026-08-31T23:59:00+03:00");
    expect(isAssignmentWritableNow(assignment, beforeStart2359)).toBe(false);

    // Start day: 2026-09-01 00:00 and 00:30 Riyadh (still Aug 31 in UTC!)
    const startDay0000 = new Date("2026-09-01T00:00:00+03:00");
    const startDay0030 = new Date("2026-09-01T00:30:00+03:00");
    expect(isAssignmentWritableNow(assignment, startDay0000)).toBe(true);
    expect(isAssignmentWritableNow(assignment, startDay0030)).toBe(true);
    expect(effectiveAssignmentStatus(assignment, startDay0000)).toBe("active");

    // End day: 2026-09-10 23:59 Riyadh
    const endDay2359 = new Date("2026-09-10T23:59:00+03:00");
    expect(isAssignmentWritableNow(assignment, endDay2359)).toBe(true);
    expect(effectiveAssignmentStatus(assignment, endDay2359)).toBe("active");

    // Day after end: 2026-09-11 00:00 and 00:30 Riyadh (still Sep 10 in UTC!)
    const afterEnd0000 = new Date("2026-09-11T00:00:00+03:00");
    const afterEnd0030 = new Date("2026-09-11T00:30:00+03:00");
    expect(isAssignmentWritableNow(assignment, afterEnd0000)).toBe(false);
    expect(isAssignmentWritableNow(assignment, afterEnd0030)).toBe(false);
    expect(effectiveAssignmentStatus(assignment, afterEnd0000)).toBe("expired");
    expect(effectiveAssignmentStatus(assignment, afterEnd0030)).toBe("expired");
  });

  it("normalizes legacy UTC date-picker bounds (00:00:00Z .. 23:59:59Z) into Asia/Riyadh days and enforces them in assertActiveAssignmentInTx", async () => {
    const normalized = normalizeAssignmentWindowToRiyadh(
      new Date("2026-09-01T00:00:00.000Z"),
      new Date("2026-09-10T23:59:59.000Z"),
    );
    expect(normalized.startsOnRiyadh).toBe("2026-09-01");
    expect(normalized.endsOnRiyadh).toBe("2026-09-10");
    expect(normalized.startsAt.toISOString()).toBe("2026-08-31T21:00:00.000Z");
    expect(normalized.endsAt.toISOString()).toBe("2026-09-10T20:59:59.000Z");

    const row = {
      id: 55,
      organizationId: 10,
      assigneeUserId: 7,
      issuerUserId: 1,
      rolePackId: "teacher-general",
      status: "active" as const,
      startsAt: new Date("2026-09-01T00:00:00.000Z"),
      endsAt: new Date("2026-09-10T23:59:59.000Z"),
    };
    const fakeTx = {
      select: () => ({
        from: (table: unknown) => {
          if (table === workAssignments) return makeQueryable([row]);
          if (table === organizations) return makeQueryable([{ id: 10, status: "active" }]);
          if (table === memberships) {
            return makeQueryable([{ organizationId: 10, userId: 7, role: "member", status: "active", invitationAccepted: true }]);
          }
          return makeQueryable([]);
        },
      }),
    };

    // 23:59 before start day -> rejected
    await expect(
      assertActiveAssignmentInTx(fakeTx, 7, {
        assignmentId: 55,
        organizationId: 10,
        now: new Date("2026-08-31T23:59:00+03:00"),
      }),
    ).rejects.toBeInstanceOf(AssignmentAccessError);

    // 00:00 and 00:30 on start day Riyadh -> accepted
    const ok0000 = await assertActiveAssignmentInTx(fakeTx, 7, {
      assignmentId: 55,
      organizationId: 10,
      now: new Date("2026-09-01T00:00:00+03:00"),
    });
    expect(ok0000?.id).toBe(55);

    const ok0030 = await assertActiveAssignmentInTx(fakeTx, 7, {
      assignmentId: 55,
      organizationId: 10,
      now: new Date("2026-09-01T00:30:00+03:00"),
    });
    expect(ok0030?.id).toBe(55);

    // 23:59 on end day Riyadh -> accepted
    const okEnd2359 = await assertActiveAssignmentInTx(fakeTx, 7, {
      assignmentId: 55,
      organizationId: 10,
      now: new Date("2026-09-10T23:59:00+03:00"),
    });
    expect(okEnd2359?.id).toBe(55);

    // 00:00 and 00:30 day after end Riyadh -> rejected
    await expect(
      assertActiveAssignmentInTx(fakeTx, 7, {
        assignmentId: 55,
        organizationId: 10,
        now: new Date("2026-09-11T00:00:00+03:00"),
      }),
    ).rejects.toBeInstanceOf(AssignmentAccessError);

    await expect(
      assertActiveAssignmentInTx(fakeTx, 7, {
        assignmentId: 55,
        organizationId: 10,
        now: new Date("2026-09-11T00:30:00+03:00"),
      }),
    ).rejects.toBeInstanceOf(AssignmentAccessError);

    // Invalid calendar date throws validation error
    expect(() => parseRiyadhCalendarDateStart("2026-02-31")).toThrow(AssignmentValidationError);
  });
});

describe("Slice P6 — A13 & X007: Assignment letter export separation (no self-approval, no public leak, no sers.local)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exports assignment letter strictly as private draft with zero reviews, private output, Riyadh dates, and no sers.local", async () => {
    const insertedWorkItems: Array<Record<string, unknown>> = [];
    const insertedReviews: Array<Record<string, unknown>> = [];
    const insertedOutputs: Array<Record<string, unknown>> = [];
    const insertedVersions: Array<Record<string, unknown>> = [];
    const insertedAudits: Array<Record<string, unknown>> = [];

    const assignmentRow = {
      id: 42,
      organizationId: 10,
      assigneeUserId: 7,
      issuerUserId: 1,
      academicYearId: 1,
      academicTermId: 1,
      rolePackId: "teacher-general",
      title: "تكليف معلم رياضيات",
      decisionRef: "DEC-1448-42",
      startsAt: new Date("2026-08-31T21:00:00.000Z"), // 2026-09-01 00:00 Riyadh
      endsAt: new Date("2026-09-10T20:59:59.000Z"),   // 2026-09-10 23:59:59 Riyadh
      status: "active" as const,
    };

    let userSelectCall = 0;
    const fakeDb: any = {
      select: () => ({
        from: (table: unknown) => {
          if (table === workAssignments) return makeQueryable([assignmentRow]);
          if (table === memberships) return makeQueryable([{ role: "owner" }]);
          if (table === organizations) return makeQueryable([{ name: "مدرسة البيان", settings: null }]);
          if (table === users) {
            userSelectCall += 1;
            return makeQueryable([{ name: userSelectCall === 1 ? "أ. سالم المعلم" : "أ. فهد المدير" }]);
          }
          if (table === workVersions) {
            return makeQueryable([{ snapshot: insertedVersions[0]?.snapshot }]);
          }
          return makeQueryable([]);
        },
      }),
      insert: (table: unknown) => ({
        values: async (vals: Record<string, unknown>) => {
          if (table === workItems) {
            insertedWorkItems.push(vals);
            return [{ insertId: 501 }];
          }
          if (table === workVersions) {
            insertedVersions.push(vals);
            return [{ insertId: 601 }];
          }
          if (table === reviews) {
            insertedReviews.push(vals);
            return [{ insertId: 701 }];
          }
          if (table === outputs) {
            insertedOutputs.push(vals);
            return [{ insertId: 801 }];
          }
          if (table === auditLogs) {
            insertedAudits.push(vals);
            return [{ insertId: 901 }];
          }
          return [{ insertId: 1 }];
        },
      }),
      transaction: async (fn: (tx: any) => Promise<unknown>) => fn(fakeDb),
    };
    hoisted.getDbImpl = async () => fakeDb;

    const exported = await exportAssignmentLetterForUser(1, { assignmentId: 42, format: "both" });
    expect(exported).toBeDefined();
    expect(exported!.status).toBe("draft");
    expect(exported!.visibility).toBe("private");
    expect(exported!.requiresApprovalBeforeSharing).toBe(true);
    expect(exported!.outputToken).toBeNull();
    expect(exported!.qrUrl).toBeNull();
    expect(exported!.startsOnRiyadh).toBe("2026-09-01");
    expect(exported!.endsOnRiyadh).toBe("2026-09-10");

    // Critical A13 invariants
    expect(insertedWorkItems).toHaveLength(1);
    expect(insertedWorkItems[0]!.status).toBe("draft");
    expect(insertedReviews).toHaveLength(0); // ZERO self-approval row!
    expect(insertedOutputs).toHaveLength(1);
    expect(insertedOutputs[0]!.visibility).toBe("private");
    expect(insertedOutputs[0]!.token).toBeNull();

    // Critical X007 invariant: no sers.local anywhere in snapshot or return payload
    const snapshotJson = JSON.stringify(insertedVersions[0]?.snapshot ?? {});
    expect(snapshotJson).not.toContain("sers.local");
    expect(snapshotJson).toContain("2026-09-01");
    expect(snapshotJson).toContain("2026-09-10");
    expect(insertedAudits[0]?.action).toBe("assignment.letter_draft_exported");
  });

  it("validates canonical APP_PUBLIC_ORIGIN (rejecting sers.local) and enforces separate approval, publish & revoke", async () => {
    expect(resolveCanonicalPublicOrigin({ APP_PUBLIC_ORIGIN: "https://sers.local" } as NodeJS.ProcessEnv)).toBeNull();
    expect(resolveCanonicalPublicOrigin({ APP_PUBLIC_ORIGIN: "https://school.local" } as NodeJS.ProcessEnv)).toBeNull();
    expect(resolveCanonicalPublicOrigin({ APP_PUBLIC_ORIGIN: "" } as NodeJS.ProcessEnv)).toBeNull();
    expect(resolveCanonicalPublicOrigin({ APP_PUBLIC_ORIGIN: "https://sers.edu.sa/" } as NodeJS.ProcessEnv)).toBe("https://sers.edu.sa");
    expect(buildCanonicalOutputUrl("tok_abc", { APP_PUBLIC_ORIGIN: "https://sers.edu.sa/" } as NodeJS.ProcessEnv)).toBe(
      "https://sers.edu.sa/output/tok_abc",
    );

    const reviewRows: Array<Record<string, unknown>> = [];
    const outputRows: Array<Record<string, unknown>> = [];
    let revokedOutputId: number | null = null;

    const fakeDb: any = {
      select: () => ({
        from: (table: unknown) => {
          if (table === workVersions) {
            return makeQueryable([
              {
                version: { id: 601, workItemId: 501, createdByUserId: 1, versionNumber: 1 },
                work: { id: 501, creatorUserId: 1, ownerType: "organization", ownerOrganizationId: 10 },
              },
            ]);
          }
          if (table === organizations) return makeQueryable([{ id: 10, status: "active" }]);
          if (table === memberships) {
            return makeQueryable([{ organizationId: 10, userId: 2, role: "admin", status: "active" }]);
          }
          if (table === reviews) return makeQueryable(reviewRows);
          if (table === outputs) {
            return makeQueryable([
              {
                output: { id: 805, workVersionId: 601, revokedAt: null },
                version: { id: 601, workItemId: 501 },
                work: { id: 501, ownerType: "organization", ownerOrganizationId: 10 },
              },
            ]);
          }
          return makeQueryable([]);
        },
      }),
      insert: (table: unknown) => ({
        values: async (vals: Record<string, unknown>) => {
          if (table === reviews) {
            reviewRows.push({ id: 702, ...vals });
            return [{ insertId: 702 }];
          }
          if (table === outputs) {
            outputRows.push({ id: 805, ...vals });
            return [{ insertId: 805 }];
          }
          return [{ insertId: 1 }];
        },
      }),
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: async () => {
            if (table === outputs && vals.revokedAt) revokedOutputId = 805;
            return [{ affectedRows: 1 }];
          },
        }),
      }),
      transaction: async (fn: (tx: any) => Promise<unknown>) => fn(fakeDb),
    };
    hoisted.getDbImpl = async () => fakeDb;

    // Self-approval by creator (user 1) MUST fail
    await expect(
      approveAssignmentLetterForUser(1, { workVersionId: 601 }),
    ).rejects.toBeInstanceOf(AssignmentAccessError);

    // Publishing before independent approval MUST fail
    await expect(
      publishAssignmentLetterShareForUser(
        2,
        { workVersionId: 601, visibility: "public" },
        { APP_PUBLIC_ORIGIN: "https://sers.edu.sa" } as NodeJS.ProcessEnv,
      ),
    ).rejects.toBeInstanceOf(AssignmentAccessError);

    // Independent admin (user 2) approves
    const approved = await approveAssignmentLetterForUser(2, {
      workVersionId: 601,
      decisionNote: "معتمد وفق قرار التشكيل",
    });
    expect(approved.status).toBe("approved");
    expect(approved.approvedByUserId).toBe(2);

    // Publishing without APP_PUBLIC_ORIGIN or with sers.local MUST fail
    await expect(
      publishAssignmentLetterShareForUser(
        2,
        { workVersionId: 601, visibility: "public" },
        { APP_PUBLIC_ORIGIN: "https://sers.local" } as NodeJS.ProcessEnv,
      ),
    ).rejects.toBeInstanceOf(AssignmentValidationError);

    // Publishing with canonical origin succeeds
    const published = await publishAssignmentLetterShareForUser(
      2,
      { workVersionId: 601, visibility: "public" },
      { APP_PUBLIC_ORIGIN: "https://sers.edu.sa" } as NodeJS.ProcessEnv,
    );
    expect(published.shareUrl).toMatch(/^https:\/\/sers\.edu\.sa\/output\//);
    expect(published.shareUrl).not.toContain("sers.local");

    // Revocation succeeds
    const revoked = await revokeAssignmentLetterShareForUser(2, { outputId: published.outputId });
    expect(revoked.revoked).toBe(true);
    expect(revokedOutputId).toBe(805);
  });
});

describe("Slice P6 — A49: Reassign only to active execution-capable roles atomically with single audit log", () => {
  it("recognizes execution-capable org roles strictly (owner/admin/member only, never reviewer)", () => {
    expect(isExecutionCapableOrgRole("owner")).toBe(true);
    expect(isExecutionCapableOrgRole("admin")).toBe(true);
    expect(isExecutionCapableOrgRole("member")).toBe(true);
    expect(isExecutionCapableOrgRole("reviewer")).toBe(false);
    expect(isExecutionCapableOrgRole(null)).toBe(false);
  });

  it("rejects reviewer-only, invited/pending, and suspended targets without mutating prior assignment, then succeeds for active member with 1 audit log", async () => {
    const oldAssignment = {
      id: 100,
      organizationId: 10,
      assigneeUserId: 7,
      issuerUserId: 1,
      academicYearId: 1,
      academicTermId: 1,
      rolePackId: "teacher-general",
      title: "تكليف صف سادس",
      scopeJson: null,
      decisionRef: "DEC-100",
      startsAt: new Date("2026-09-01T00:00:00+03:00"),
      endsAt: new Date("2026-12-30T23:59:59+03:00"),
      status: "active" as const,
    };

    const runWithTargetMember = async (
      targetMember: { organizationId: number; userId: number; role: string; status: string; invitationAccepted: boolean } | undefined,
    ) => {
      let currentStatus: string = oldAssignment.status;
      const insertedAssignments: Array<Record<string, unknown>> = [];
      const auditEntries: Array<Record<string, unknown>> = [];
      let memberLookupCount = 0;

      const fakeDb: any = {
        select: () => ({
          from: (table: unknown) => {
            if (table === workAssignments) {
              if (insertedAssignments.length > 0) {
                return makeQueryable([{ id: 101, ...insertedAssignments[0] }]);
              }
              return makeQueryable([{ ...oldAssignment, status: currentStatus }]);
            }
            if (table === organizations) return makeQueryable([{ id: 10, status: "active" }]);
            if (table === memberships) {
              memberLookupCount += 1;
              if (memberLookupCount === 1) {
                // actor (owner)
                return makeQueryable([{ organizationId: 10, userId: 1, role: "owner", status: "active", invitationAccepted: true }]);
              }
              return makeQueryable(targetMember ? [targetMember] : []);
            }
            if (table === workItems) return makeQueryable([{ id: 301 }, { id: 302 }]);
            return makeQueryable([]);
          },
        }),
        insert: (table: unknown) => ({
          values: (vals: Record<string, unknown>) => {
            const p: any = (async () => {
              if (table === workAssignments) {
                insertedAssignments.push(vals);
                return [{ insertId: 101 }];
              }
              if (table === auditLogs) {
                auditEntries.push(vals);
                return [{ insertId: 1 }];
              }
              return [{ insertId: 1 }];
            })();
            p.onDuplicateKeyUpdate = async () => [{ insertId: 1 }];
            return p;
          },
        }),
        update: (table: unknown) => ({
          set: (vals: Record<string, unknown>) => ({
            where: async () => {
              if (table === workAssignments && typeof vals.status === "string") {
                currentStatus = vals.status;
              }
              return [{ affectedRows: 1 }];
            },
          }),
        }),
        transaction: async (fn: (tx: any) => Promise<unknown>) => fn(fakeDb),
      };
      hoisted.getDbImpl = async () => fakeDb;

      return {
        getStatus: () => currentStatus,
        getAuditEntries: () => auditEntries,
        getInsertedAssignments: () => insertedAssignments,
      };
    };

    // 1) reviewer-only -> rejected, prior assignment remains active, zero audit logs
    const reviewerRun = await runWithTargetMember({
      organizationId: 10,
      userId: 8,
      role: "reviewer",
      status: "active",
      invitationAccepted: true,
    });
    await expect(
      reassignAssignmentForUser(1, { assignmentId: 100, newAssigneeUserId: 8 }),
    ).rejects.toThrow(/مراجع فقط/);
    expect(reviewerRun.getStatus()).toBe("active");
    expect(reviewerRun.getInsertedAssignments()).toHaveLength(0);
    expect(reviewerRun.getAuditEntries()).toHaveLength(0);

    // 2) pending/invited member -> rejected, prior assignment remains active
    const invitedRun = await runWithTargetMember({
      organizationId: 10,
      userId: 9,
      role: "member",
      status: "invited",
      invitationAccepted: false,
    });
    await expect(
      reassignAssignmentForUser(1, { assignmentId: 100, newAssigneeUserId: 9 }),
    ).rejects.toThrow(/معلّقة/);
    expect(invitedRun.getStatus()).toBe("active");
    expect(invitedRun.getAuditEntries()).toHaveLength(0);

    // 3) suspended member -> rejected, prior assignment remains active
    const suspendedRun = await runWithTargetMember({
      organizationId: 10,
      userId: 10,
      role: "member",
      status: "suspended",
      invitationAccepted: true,
    });
    await expect(
      reassignAssignmentForUser(1, { assignmentId: 100, newAssigneeUserId: 10 }),
    ).rejects.toThrow(/غير نشطة/);
    expect(suspendedRun.getStatus()).toBe("active");
    expect(suspendedRun.getAuditEntries()).toHaveLength(0);

    // 4) eligible active member -> succeeds atomically, transfers 2 works, logs exactly once
    const memberRun = await runWithTargetMember({
      organizationId: 10,
      userId: 11,
      role: "member",
      status: "active",
      invitationAccepted: true,
    });
    const transferred = await reassignAssignmentForUser(1, {
      assignmentId: 100,
      newAssigneeUserId: 11,
      startsAt: new Date("2026-09-02T00:00:00+03:00"),
      endsAt: new Date("2026-12-30T23:59:59+03:00"),
    });
    expect(transferred?.newAssignmentId).toBe(101);
    expect(transferred?.transferredOpenWorkCount).toBe(2);
    expect(memberRun.getStatus()).toBe("reassigned");
    expect(memberRun.getAuditEntries()).toHaveLength(1);
    expect(memberRun.getAuditEntries()[0]?.action).toBe("assignment.reassigned");
  });
});

describe("Slice P6 — A14, X003 & A30: School Hub multi-school isolation, write RBAC, CAS concurrency & real denominators", () => {
  const validHubState: SchoolHubState = {
    header: {
      educationDepartment: "تعليم الرياض",
      schoolName: "مدرسة الوفاق",
      principalName: "أ. عبدالله",
      academicTerm: "الفصل الأول 1448 هـ",
      hijriDate: "1448/02/10 هـ",
    },
    circulars: [],
    committees: createInitialCommitteesState(),
    permissions: [],
  };

  it("enforces explicit school selection, rejects reviewer/member writes (X003), and blocks concurrent CAS overwrites (A14)", async () => {
    const hubRows = new Map<string, { scopeKey: string; organizationId: number | null; updatedByUserId: number; stateJson: unknown; version: number; updatedAt: Date }>();
    const orgMemberships = [
      { userId: 1, organizationId: 10, role: "owner", status: "active" },
      { userId: 1, organizationId: 20, role: "admin", status: "active" },
      { userId: 2, organizationId: 10, role: "admin", status: "active" },
      { userId: 3, organizationId: 10, role: "reviewer", status: "active" },
      { userId: 4, organizationId: 10, role: "member", status: "active" },
      { userId: 5, organizationId: 10, role: "admin", status: "suspended" },
    ];

    let activeActorId = 1;
    let activeReqOrgId: number | undefined = undefined;
    let activeScopeKey = "org:10";

    const fakeDb: any = {
      select: () => ({
        from: (table: unknown) => {
          if (table === schoolExecutiveHubStates) {
            const row = hubRows.get(activeScopeKey);
            return makeQueryable(row ? [row] : []);
          }
          if (table === memberships) {
            const rows = orgMemberships
              .filter(m => m.userId === activeActorId && m.status === "active")
              .filter(m => activeReqOrgId === undefined || m.organizationId === activeReqOrgId)
              .map(m => ({ organizationId: m.organizationId, role: m.role }));
            return makeQueryable(rows);
          }
          return makeQueryable([]);
        },
      }),
      insert: () => ({
        values: async (vals: any) => {
          hubRows.set(vals.scopeKey, { ...vals, updatedAt: new Date("2026-12-21T10:00:00Z") });
          activeScopeKey = vals.scopeKey;
          return [{ insertId: 1, affectedRows: 1 }];
        },
      }),
      update: () => ({
        set: (vals: any) => ({
          where: async () => {
            const existing = hubRows.get(activeScopeKey);
            if (!existing) return [{ affectedRows: 0 }];
            hubRows.set(activeScopeKey, {
              ...existing,
              ...vals,
              version: existing.version + 1,
              updatedAt: new Date("2026-12-21T10:05:00Z"),
            });
            return [{ affectedRows: 1 }];
          },
        }),
      }),
      transaction: async (fn: (tx: any) => Promise<unknown>) => fn(fakeDb),
    };
    hoisted.getDbImpl = async () => fakeDb;

    // 1) User 1 has memberships in 2 schools (10 & 20): omitting requestedOrgId MUST fail (A14)
    activeActorId = 1;
    activeReqOrgId = undefined;
    await expect(resolveSchoolHubScope(1)).rejects.toBeInstanceOf(SchoolHubScopeRequiredError);

    // 2) Explicit org 10 works for owner (user 1)
    activeReqOrgId = 10;
    activeScopeKey = "org:10";
    const s1 = await saveSchoolHubStateForUser(1, validHubState, 10, 0);
    expect(s1.version).toBe(1);
    expect(s1.canWrite).toBe(true);

    // 3) Concurrent editor (admin user 2) saves on expectedVersion=1 -> version becomes 2
    activeActorId = 2;
    const s2 = await saveSchoolHubStateForUser(2, validHubState, 10, 1);
    expect(s2.version).toBe(2);

    // 4) Stale owner (user 1) tries saving with old expectedVersion=1 -> CONFLICT (no silent overwrite!)
    activeActorId = 1;
    await expect(saveSchoolHubStateForUser(1, validHubState, 10, 1)).rejects.toBeInstanceOf(
      SchoolHubConflictError,
    );
    // Omitting expectedVersion on an existing row also throws CONFLICT
    await expect(saveSchoolHubStateForUser(1, validHubState, 10)).rejects.toBeInstanceOf(
      SchoolHubConflictError,
    );

    // 5) X003: reviewer (user 3) and ordinary member (user 4) can read (canWrite=false) but CANNOT write
    activeActorId = 3;
    const revRead = await getSchoolHubStateForUser(3, 10);
    expect(revRead.canWrite).toBe(false);
    await expect(saveSchoolHubStateForUser(3, validHubState, 10, 2)).rejects.toBeInstanceOf(
      SchoolHubAccessError,
    );

    activeActorId = 4;
    const memRead = await getSchoolHubStateForUser(4, 10);
    expect(memRead.canWrite).toBe(false);
    await expect(saveSchoolHubStateForUser(4, validHubState, 10, 2)).rejects.toBeInstanceOf(
      SchoolHubAccessError,
    );

    // 6) Suspended admin (user 5) rejected on both read & write
    activeActorId = 5;
    await expect(getSchoolHubStateForUser(5, 10)).rejects.toBeInstanceOf(SchoolHubAccessError);
    await expect(saveSchoolHubStateForUser(5, validHubState, 10, 2)).rejects.toBeInstanceOf(
      SchoolHubAccessError,
    );
  });

  it("removes artificial formulas (cloudWorksCount * 15, / 36, / 12) and fake seeded defaults from SchoolExecutiveHubPage (A30)", () => {
    const pageSrc = readFileSync(
      resolve("client/src/pages/SchoolExecutiveHubPage.tsx"),
      "utf8",
    );
    // Forbidden artificial formulas & fake seeded data
    expect(pageSrc).not.toContain("cloudWorksCount * 15");
    expect(pageSrc).not.toContain("/ 36");
    expect(pageSrc).not.toContain("activeCommitteesCount / 12");
    expect(pageSrc).not.toContain("المدرسة النموذجية");
    expect(pageSrc).not.toContain("فهد بن سعد القحطاني");
    expect(pageSrc).not.toContain("DEFAULT_STAFF");

    // Required A14 + A30 features present
    expect(pageSrc).toContain("school-hub-org-switcher");
    expect(pageSrc).toContain("school-hub-select-school-prompt");
    expect(pageSrc).toContain("expectedVersion:");
    expect(pageSrc).toContain("ConflictRecoveryAlert");
    expect(pageSrc).toContain("غير محدد");
    expect(pageSrc).toContain("computeVerifiedSchoolHubMetrics");

    // Runtime verification of A30 verified-denominator math:
    // 7 cloud works MUST NOT become 100% completion (7 * 15 = 105 -> 100%)!
    const rows = computeVerifiedSchoolHubMetrics({
      cloudWorksCount: 7,
      approvedReviewsCount: 3,
      pendingReviewsCount: 1,
      totalReviewsCount: 4,
      circularsCount: 2,
      ackReceiptsCount: 0,
      totalReceiptsCount: 0,
      activeCommitteesCount: 2,
      totalCommitteesCount: 12,
      totalCommitteeMeetings: 6,
      plannedCommitteeMeetingsForActive: 10,
      permissionsCount: 3,
      periodLabel: "الفصل الأول 1448 هـ",
    });

    const worksRow = rows.find(r => r.key === "cloud_works")!;
    expect(worksRow.rawCount).toBe(7);
    expect(worksRow.denominator).toBeNull();
    expect(worksRow.percent).toBeNull();
    expect(worksRow.percentDisplay).toBe("غير محدد");

    const reviewsRow = rows.find(r => r.key === "reviews")!;
    expect(reviewsRow.rawCount).toBe(3);
    expect(reviewsRow.denominator).toBe(4);
    expect(reviewsRow.percent).toBe(75);
    expect(reviewsRow.percentDisplay).toBe("75%");

    const receiptsRow = rows.find(r => r.key === "circular_receipts")!;
    expect(receiptsRow.denominator).toBeNull();
    expect(receiptsRow.percent).toBeNull();
    expect(receiptsRow.percentDisplay).toBe("غير محدد");

    const meetingsRow = rows.find(r => r.key === "committee_meetings")!;
    expect(meetingsRow.rawCount).toBe(6);
    expect(meetingsRow.denominator).toBe(10); // real active-committee planned target, NOT hardcoded 36
    expect(meetingsRow.percent).toBe(60);

    // Zero active committees -> unavailable meetings denominator ("غير محدد")
    const emptyRows = computeVerifiedSchoolHubMetrics({
      cloudWorksCount: 0,
      approvedReviewsCount: 0,
      pendingReviewsCount: 0,
      totalReviewsCount: 0,
      circularsCount: 0,
      ackReceiptsCount: 0,
      totalReceiptsCount: 0,
      activeCommitteesCount: 0,
      totalCommitteesCount: 12,
      totalCommitteeMeetings: 0,
      plannedCommitteeMeetingsForActive: 0,
      permissionsCount: 0,
    });
    expect(emptyRows.find(r => r.key === "committee_meetings")?.percentDisplay).toBe("غير محدد");
    expect(emptyRows.find(r => r.key === "reviews")?.percentDisplay).toBe("غير محدد");
  });
});

describe("Slice P6 — A29 & X006: Deep links & quiet contextual reminders", () => {
  beforeEach(() => {
    resetNotificationRuntimeStateForTests();
  });

  it("maps work_assignment, review, asset, and work targets to exact deep links (A29 & X006)", () => {
    expect(resolveNotificationTargetPath("work_assignment", "42")).toBe("/modules/leadership?assignmentId=42");
    expect(resolveNotificationTargetPath("review", "88")).toBe("/reviews?reviewId=88");
    expect(resolveNotificationTargetPath("asset", "19")).toBe("/evidence?assetId=19");
    expect(resolveNotificationTargetPath("work", "7")).toBe("/work/7");
    expect(resolveNotificationTargetPath("organization", "3")).toBe("/account");

    // Client targetPath matches server deep-link contract exactly
    expect(notificationsTargetPath("work_assignment", "42")).toBe("/modules/leadership?assignmentId=42");
    expect(notificationsTargetPath("review", "88")).toBe("/reviews?reviewId=88");
    expect(notificationsTargetPath("asset", "19")).toBe("/evidence?assetId=19");
    expect(notificationsTargetPath("work", "7")).toBe("/work/7");
    expect(notificationsTargetPath("membership", "3")).toBe("/account");

    // Client NotificationsHub.tsx uses exact deep links as well
    const hubSrc = readFileSync(resolve("client/src/pages/NotificationsHub.tsx"), "utf8");
    expect(hubSrc).toContain("/modules/leadership?assignmentId=");
    expect(hubSrc).toContain("/reviews?reviewId=");
    expect(hubSrc).toContain("/evidence?assetId=");
    expect(hubSrc).toContain("notification-preferences-panel");
    expect(hubSrc).toContain("تأجيل ساعة");
  });

  it("enforces Riyadh quiet hours, due-date source labels, deduplication, opt-out, snooze, and auto-cancel on completion/revocation/reassignment", async () => {
    const dbRows: Array<any> = [];
    let nextId = 1;
    const fakeDb: any = {
      select: () => ({
        from: () => makeQueryable(dbRows),
      }),
      insert: () => ({
        values: async (vals: any) => {
          const id = nextId++;
          dbRows.push({ id, ...vals, readAt: null, createdAt: new Date("2026-09-05T06:00:00Z") });
          return [{ insertId: id }];
        },
      }),
      update: () => ({
        set: (vals: any) => ({
          where: async () => {
            let count = 0;
            for (const row of dbRows) {
              if (!row.readAt && (row.type === "contextual_reminder" || String(row.type).startsWith("reminder_"))) {
                row.readAt = vals.readAt ?? new Date();
                count += 1;
              }
            }
            return [{ affectedRows: count }];
          },
        }),
      }),
    };
    hoisted.getDbImpl = async () => fakeDb;

    // 1) Quiet hours (default 22:00 - 07:00 Asia/Riyadh)
    const prefs = getNotificationPreferencesForUser(15);
    const lateRiyadh = new Date("2026-09-05T23:30:00+03:00");
    const morningRiyadh = new Date("2026-09-06T09:00:00+03:00");
    expect(isWithinQuietHours(lateRiyadh, prefs)).toBe(true);
    expect(isWithinQuietHours(morningRiyadh, prefs)).toBe(false);
    expect(nextAllowedDeliveryTime(lateRiyadh, prefs).toISOString()).toBe(
      new Date("2026-09-06T07:00:00+03:00").toISOString(),
    );

    const deferred = await scheduleContextualReminderForUser({
      userId: 15,
      dedupeKey: "assign:42:due-24h",
      title: "موعد تسليم التكليف غدًا",
      targetType: "work_assignment",
      targetId: "42",
      dueAt: new Date("2026-09-06T23:59:59+03:00"),
      dueDateSourceLabel: "تاريخ نهاية التكليف المدرسي",
      now: lateRiyadh,
    });
    expect(deferred.status).toBe("deferred_quiet_hours");
    expect(deferred.delivered).toBe(false);
    expect(deferred.targetPath).toBe("/modules/leadership?assignmentId=42");

    // 2) Normal daytime delivery + deduplication
    const delivered = await scheduleContextualReminderForUser({
      userId: 15,
      dedupeKey: "assign:42:due-morning",
      title: "تذكير بتكليف نشط",
      targetType: "work_assignment",
      targetId: "42",
      dueDateSourceLabel: "تاريخ نهاية التكليف المدرسي",
      now: morningRiyadh,
    });
    expect(delivered.status).toBe("delivered");
    expect(delivered.delivered).toBe(true);
    expect(delivered.notificationId).toBe(1);

    const duplicate = await scheduleContextualReminderForUser({
      userId: 15,
      dedupeKey: "assign:42:due-morning",
      title: "تذكير بتكليف نشط",
      targetType: "work_assignment",
      targetId: "42",
      dueDateSourceLabel: "تاريخ نهاية التكليف المدرسي",
      now: morningRiyadh,
    });
    expect(duplicate.status).toBe("deduplicated");
    expect(duplicate.delivered).toBe(false);
    expect(dbRows).toHaveLength(1);

    // 3) Snooze hides from active inbox until snooze expires
    const snoozed = await snoozeNotificationForUser(15, {
      id: 1,
      minutes: 60,
      now: morningRiyadh,
    });
    expect(snoozed.success).toBe(true);
    const activeOnly = await listNotificationsForUser(15, {
      includeSnoozed: false,
      now: new Date(morningRiyadh.getTime() + 10 * 60_000),
    });
    expect(activeOnly).toHaveLength(0);
    const afterSnooze = await listNotificationsForUser(15, {
      includeSnoozed: false,
      now: new Date(morningRiyadh.getTime() + 65 * 60_000),
    });
    expect(afterSnooze).toHaveLength(1);
    expect(afterSnooze[0]?.targetPath).toBe("/modules/leadership?assignmentId=42");
    expect(afterSnooze[0]?.dueDateSourceLabel).toBe("تاريخ نهاية التكليف المدرسي");

    // 4) Auto-cancellation on revocation/reassignment/completion stops reminders permanently for target
    const cancelled = await cancelContextualRemindersForTarget({
      targetType: "work_assignment",
      targetId: "42",
      userId: 15,
      reason: "revoked",
      now: morningRiyadh,
    });
    expect(cancelled.cancelledCount).toBeGreaterThanOrEqual(1);
    const afterCancel = await scheduleContextualReminderForUser({
      userId: 15,
      dedupeKey: "assign:42:stale-followup",
      title: "تذكير متأخر بعد السحب",
      targetType: "work_assignment",
      targetId: "42",
      dueDateSourceLabel: "تاريخ نهاية التكليف المدرسي",
      now: morningRiyadh,
    });
    expect(afterCancel.status).toBe("cancelled_target");
    expect(afterCancel.delivered).toBe(false);

    // 5) Opt-out preference suppresses reminders cleanly
    updateNotificationPreferencesForUser(16, { remindersEnabled: false });
    const optedOut = await scheduleContextualReminderForUser({
      userId: 16,
      dedupeKey: "review:88:pending",
      title: "مراجعة بانتظار قرارك",
      targetType: "review",
      targetId: "88",
      dueDateSourceLabel: "موعد المراجعة المعلق",
      now: morningRiyadh,
    });
    expect(optedOut.status).toBe("suppressed_opt_out");
    expect(optedOut.delivered).toBe(false);

    // 6) Cross-user snooze denied
    hoisted.getDbImpl = async () => ({
      select: () => ({ from: () => makeQueryable([]) }),
    });
    await expect(snoozeNotificationForUser(99, { id: 1, minutes: 60 })).rejects.toBeInstanceOf(
      NotificationAccessError,
    );
  });
});

describe("Slice P6 — A43: ReviewsHub prominently displays decisionNote even with 0 comments", () => {
  it("renders decisionNote panel independently of comments.length === 0 with frozen version ID, clause ref, and revision link", () => {
    const src = readFileSync(resolve("client/src/pages/ReviewsHub.tsx"), "utf8");
    expect(src).toContain('data-testid="review-decision-note-panel"');
    expect(src).toContain('data-testid="review-decision-note-text"');
    expect(src).toContain("reviewQuery.data.decisionNote");
    expect(src).toContain("reviewQuery.data.workVersionId");
    expect(src).toContain("مرجع البند:");
    expect(src).toContain('data-testid="review-submit-revision-link"');
    expect(src).toContain("readReviewIdFromUrl");
    expect(src).toContain("لا توجد تعليقات إضافية (ملاحظة القرار معروضة أعلاه بوضوح).");

    // Ensure decision panel appears BEFORE comments block and is NOT gated by comments.length > 0
    const decisionIdx = src.indexOf('data-testid="review-decision-note-panel"');
    const commentsIdx = src.indexOf("reviewQuery.data.comments.length === 0");
    expect(decisionIdx).toBeGreaterThan(0);
    expect(commentsIdx).toBeGreaterThan(decisionIdx);
  });
});

describe("Slice P6 — A51: Commerce sandbox explicit expiresAt, renewal, idempotency, cancellation, downgrade & retained works", () => {
  it("computes explicit non-null expiresAt from billing cycle on initial purchase and renewal", () => {
    const t0 = new Date("2026-09-01T10:00:00.000Z");

    const annualExp = computeEntitlementExpiry({ billingCycle: "annual", now: t0 });
    expect(annualExp).toBeInstanceOf(Date);
    expect(annualExp!.toISOString()).toBe("2027-09-01T10:00:00.000Z");

    const monthlyExp = computeEntitlementExpiry({ billingCycle: "monthly", now: t0 });
    expect(monthlyExp!.toISOString()).toBe("2026-10-01T10:00:00.000Z");

    // Early renewal extends from existingExpiresAt rather than forfeiting remaining days
    const renewedEarly = computeEntitlementExpiry({
      billingCycle: "monthly",
      existingExpiresAt: monthlyExp,
      now: new Date("2026-09-15T10:00:00.000Z"),
    });
    expect(renewedEarly!.toISOString()).toBe("2026-10-31T10:00:00.000Z");

    // Expired renewal restarts from now
    const afterExpiry = new Date("2026-11-01T10:00:00.000Z");
    const renewedAfterExpiry = computeEntitlementExpiry({
      billingCycle: "annual",
      existingExpiresAt: monthlyExp,
      now: afterExpiry,
    });
    expect(renewedAfterExpiry!.toISOString()).toBe("2027-11-01T10:00:00.000Z");

    // Default product compatibility resolves to annual (365 days), never perpetual by accident
    expect(resolveProductBillingCycle({ compatibility: null })).toEqual({
      billingCycle: "annual",
      durationDays: 365,
      planTier: null,
    });
    expect(resolveProductBillingCycle({ compatibility: { billingCycle: "quarterly" } })).toEqual({
      billingCycle: "quarterly",
      durationDays: 90,
      planTier: null,
    });
  });

  it("enforces full lifecycle: webhook purchase with expiresAt -> duplicate webhook idempotency -> expiry -> renewal with new expiresAt -> downgrade -> cancel while retaining existing works", async () => {
    const prevSandbox = process.env.SERS_COMMERCE_SANDBOX;
    const prevSecret = process.env.SERS_COMMERCE_WEBHOOK_SECRET;
    process.env.SERS_COMMERCE_SANDBOX = "1";
    process.env.SERS_COMMERCE_WEBHOOK_SECRET = "p6-commerce-test-secret";

    try {
      const productStore = new Map<number, any>([
        [
          101,
          {
            id: 101,
            name: "باقة المدرسة السنوية المتقدمة",
            productType: "package",
            priceMinor: 49900,
            currency: "SAR",
            compatibility: { billingCycle: "annual", planTier: "pro" },
            isActive: true,
          },
        ],
        [
          102,
          {
            id: 102,
            name: "باقة المعلم الأساسية الشهرية",
            productType: "package",
            priceMinor: 4900,
            currency: "SAR",
            compatibility: { billingCycle: "monthly", planTier: "basic" },
            isActive: true,
          },
        ],
      ]);
      const purchaseStore: Array<any> = [];
      const entitlementStore: Array<any> = [];
      let nextPurchaseId = 1;
      let nextEntId = 1;

      // Stateful mock DB keyed by current operation context
      let currentNow = new Date("2026-09-01T08:00:00.000Z");
      let currentTargetProductId = 101;
      let currentIdemKey = "";
      let currentSelectPhase: "idem" | "active" | "post" = "idem";

      const makeCommerceDb = () => {
        const db: any = {
          select: (fields?: any) => ({
            from: (table: unknown) => {
              if (table === workItems) {
                return makeQueryable([{ cnt: 5 }]); // 5 existing user works
              }
              if (table === products) {
                const p = productStore.get(currentTargetProductId);
                return makeQueryable(p ? [p] : []);
              }
              if (table === purchases) {
                const hit = purchaseStore.find(p => p.idempotencyKey === currentIdemKey);
                return makeQueryable(hit ? [hit] : []);
              }
              if (table === entitlements) {
                // Distinguish lifecycle query (innerJoin with products) vs scoped lookups
                if (fields && typeof fields === "object" && "productName" in fields) {
                  return makeQueryable(
                    entitlementStore.map(e => ({
                      ...e,
                      productName: productStore.get(e.productId)?.name ?? "",
                      productType: productStore.get(e.productId)?.productType ?? "package",
                      compatibility: productStore.get(e.productId)?.compatibility ?? null,
                    })),
                  );
                }
                if (currentSelectPhase === "active") {
                  return makeQueryable(
                    entitlementStore.filter(
                      e =>
                        e.productId === currentTargetProductId &&
                        e.status === "active" &&
                        (!e.expiresAt || e.expiresAt.getTime() > currentNow.getTime()),
                    ),
                  );
                }
                return makeQueryable(
                  entitlementStore.filter(e => e.productId === currentTargetProductId),
                );
              }
              return makeQueryable([]);
            },
          }),
          insert: (table: unknown) => ({
            values: (vals: any) => {
              const runInsert = async () => {
                if (table === purchases) {
                  const id = nextPurchaseId++;
                  purchaseStore.push({ id, ...vals });
                  return [{ insertId: id }];
                }
                if (table === entitlements) {
                  const existing = entitlementStore.find(
                    e => e.userId === vals.userId && e.organizationId === vals.organizationId && e.productId === vals.productId,
                  );
                  if (existing) {
                    Object.assign(existing, vals);
                    return [{ insertId: existing.id }];
                  }
                  const id = nextEntId++;
                  entitlementStore.push({ id, ...vals });
                  return [{ insertId: id }];
                }
                return [{ insertId: 1 }];
              };
              const p: any = runInsert();
              p.onDuplicateKeyUpdate = async ({ set }: { set: any }) => {
                const existing = entitlementStore.find(
                  e => e.userId === vals.userId && e.organizationId === vals.organizationId && e.productId === vals.productId,
                );
                if (existing) {
                  Object.assign(existing, set);
                  return [{ insertId: existing.id }];
                }
                return runInsert();
              };
              return p;
            },
          }),
          update: (table: unknown) => ({
            set: (vals: any) => ({
              where: async () => {
                if (table === entitlements) {
                  const target = entitlementStore.find(e => e.productId === currentTargetProductId) ?? entitlementStore[0];
                  if (target) Object.assign(target, vals);
                }
                return [{ affectedRows: 1 }];
              },
            }),
          }),
          transaction: async (fn: (tx: any) => Promise<unknown>) => fn(db),
        };
        return db;
      };

      hoisted.getDbImpl = async () => makeCommerceDb();

      // 1) Initial signed webhook purchase -> explicit non-null expiresAt (+365 days)
      currentIdemKey = "wh-buy-1";
      currentTargetProductId = 101;
      currentSelectPhase = "active";
      const sig1 = createHmac("sha256", "p6-commerce-test-secret")
        .update("101:wh-buy-1", "utf8")
        .digest("hex");

      const buy1 = await handleSandboxWebhookForUser(7, {
        productId: 101,
        idempotencyKey: "wh-buy-1",
        signature: sig1,
        now: currentNow,
      });
      expect(buy1.deduplicated).toBe(false);
      expect(buy1.expiresAt).toBeInstanceOf(Date);
      expect(buy1.expiresAt!.toISOString()).toBe("2027-09-01T08:00:00.000Z");
      expect(entitlementStore).toHaveLength(1);
      expect(entitlementStore[0].expiresAt).not.toBeNull();

      // 2) Duplicate webhook with same idempotencyKey -> deduplicated, zero extra purchases
      const dupBuy = await handleSandboxWebhookForUser(7, {
        productId: 101,
        idempotencyKey: "wh-buy-1",
        signature: sig1,
        now: currentNow,
      });
      expect(dupBuy.deduplicated).toBe(true);
      expect(purchaseStore).toHaveLength(1);

      // 3) Advance clock past expiry -> lifecycle reports expired while existing works remain readable
      const afterExpiry = new Date("2027-09-05T08:00:00.000Z");
      currentNow = afterExpiry;
      const expiredState = await getSubscriptionLifecycleStateForUser(7, { now: afterExpiry });
      expect(expiredState.hasActiveSubscription).toBe(false);
      expect(expiredState.items[0]?.effectiveStatus).toBe("expired");
      expect(expiredState.existingDocsReadable).toBe(true);
      expect(expiredState.personalAssetsRetained).toBe(true);
      expect(expiredState.existingWorkCount).toBe(5);

      // 4) Renewal after expiry via executeSandboxPurchaseForUser -> NEW explicit non-null expiresAt (+365d from renewal)
      currentIdemKey = "renew-2";
      const renewed = await executeSandboxPurchaseForUser(7, {
        productId: 101,
        idempotencyKey: "renew-2",
        now: afterExpiry,
      });
      expect(renewed?.deduplicated).toBe(false);
      expect(renewed?.expiresAt).toBeInstanceOf(Date);
      expect(renewed!.expiresAt!.toISOString()).toBe("2028-09-04T08:00:00.000Z"); // 2028 is leap year -> 365 days

      // 5) Downgrade from annual Pro (101) -> monthly Basic (102)
      currentIdemKey = "downgrade-3";
      currentSelectPhase = "post";
      // During changePlanForUser: first entitlement query looks up fromProductId (101), product query looks up toProductId (102)
      const prevSelectDb = makeCommerceDb();
      let entLookup = 0;
      const downgradeDb: any = {
        ...prevSelectDb,
        select: (fields?: any) => ({
          from: (table: unknown) => {
            if (table === products) return makeQueryable([productStore.get(102)]);
            if (table === purchases) {
              const hit = purchaseStore.find(p => p.idempotencyKey === "downgrade-3");
              return makeQueryable(hit ? [hit] : []);
            }
            if (table === entitlements) {
              entLookup += 1;
              if (entLookup === 1) return makeQueryable(entitlementStore.filter(e => e.productId === 101));
              return makeQueryable(entitlementStore.filter(e => e.productId === 102));
            }
            if (table === workItems) return makeQueryable([{ cnt: 5 }]);
            return prevSelectDb.select(fields).from(table);
          },
        }),
        update: () => ({
          set: (vals: any) => ({
            where: async () => {
              const oldEnt = entitlementStore.find(e => e.productId === 101);
              if (oldEnt) Object.assign(oldEnt, vals);
              return [{ affectedRows: 1 }];
            },
          }),
        }),
        transaction: async (fn: (tx: any) => Promise<unknown>) => fn(downgradeDb),
      };
      hoisted.getDbImpl = async () => downgradeDb;

      const downgraded = await changePlanForUser(7, {
        fromProductId: 101,
        toProductId: 102,
        idempotencyKey: "downgrade-3",
        mode: "downgrade",
        now: afterExpiry,
      });
      expect(downgraded.deduplicated).toBe(false);
      expect(downgraded.toProductId).toBe(102);
      expect(downgraded.expiresAt).toBeInstanceOf(Date);
      expect(downgraded.expiresAt!.toISOString()).toBe("2027-10-05T08:00:00.000Z"); // 30 days monthly
      expect(downgraded.existingDocsReadable).toBe(true);
      expect(downgraded.existingWorkCount).toBe(5);
      expect(entitlementStore.find(e => e.productId === 101)?.status).toBe("revoked");
      expect(entitlementStore.find(e => e.productId === 102)?.status).toBe("active");

      // 6) Cancel active monthly plan -> revoked immediately, existing 5 works retained
      currentTargetProductId = 102;
      hoisted.getDbImpl = async () => makeCommerceDb();
      const cancelled = await cancelEntitlementForUser(7, { productId: 102, now: afterExpiry });
      expect(cancelled.status).toBe("revoked");
      expect(cancelled.canCreateNewFromLicensedTemplates).toBe(false);
      expect(cancelled.existingDocsReadable).toBe(true);
      expect(cancelled.personalAssetsRetained).toBe(true);
      expect(cancelled.existingWorkCount).toBe(5);
    } finally {
      if (prevSandbox === undefined) delete process.env.SERS_COMMERCE_SANDBOX;
      else process.env.SERS_COMMERCE_SANDBOX = prevSandbox;
      if (prevSecret === undefined) delete process.env.SERS_COMMERCE_WEBHOOK_SECRET;
      else process.env.SERS_COMMERCE_WEBHOOK_SECRET = prevSecret;
    }
  });

  it("blocks sandbox plan switch when sandbox is disabled", async () => {
    const prev = process.env.SERS_COMMERCE_SANDBOX;
    process.env.SERS_COMMERCE_SANDBOX = "0";
    try {
      await expect(
        changePlanForUser(7, {
          fromProductId: 101,
          toProductId: 102,
          idempotencyKey: "blocked-switch",
        }),
      ).rejects.toBeInstanceOf(CommerceAccessError);
    } finally {
      if (prev === undefined) delete process.env.SERS_COMMERCE_SANDBOX;
      else process.env.SERS_COMMERCE_SANDBOX = prev;
    }
  });
});

describe("Slice P6 — A55 & X009: CI workflow parity and stale comment remediation", () => {
  it("re-enables server/image-proxy.test.ts in hermetic CI and server/performance-evidence.test.ts in MySQL integration", () => {
    const ciYaml = readFileSync(resolve(".github/workflows/ci.yml"), "utf8");
    const integrationYaml = readFileSync(resolve(".github/workflows/integration.yml"), "utf8");

    expect(ciYaml).not.toContain("--exclude server/image-proxy.test.ts");
    expect(ciYaml).not.toContain("requires a running app server on localhost:3000");

    expect(integrationYaml).toContain("pnpm exec vitest run server/performance-evidence.test.ts");
    expect(integrationYaml).not.toContain("assumes a silent no-op for forbidden deletes");
  });
});

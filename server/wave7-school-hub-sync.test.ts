import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import {
  SCHOOL_HUB_LIMITS,
  SchoolHubAccessError,
  SchoolHubUnavailableError,
  getSchoolHubStateForUser,
  resolveSchoolHubScope,
  saveSchoolHubStateForUser,
  schoolHubStateSchema,
  type SchoolHubState,
} from "./school-hub-db";
import { schoolExecutiveHubStates } from "../drizzle/school-modules";
import { createInitialCommitteesState } from "../shared/school-committees";

type MockMembership = { userId: number; organizationId: number; orgName: string; active: boolean };
type MockHubRow = {
  scopeKey: string;
  organizationId: number | null;
  updatedByUserId: number;
  stateJson: unknown;
  version: number;
  updatedAt: Date | string;
};

const mockState = vi.hoisted(() => ({
  dbAvailable: true,
  memberships: [] as MockMembership[],
  hubRows: new Map<string, MockHubRow>(),
}));

function createFakeDb() {
  return {
    select: (_fields?: unknown) => ({
      from: (table: unknown) => {
        if (table === schoolExecutiveHubStates) {
          return {
            where: (_cond: unknown) => ({
              limit: async (_n: number) => {
                // Locate the single matching scopeKey via current lookup helper
                const key = mockState.lastScopeKey;
                const row = key ? mockState.hubRows.get(key) : undefined;
                return row ? [row] : [];
              },
            }),
          };
        }
        // memberships + organizations join
        return {
          innerJoin: (_other: unknown, _on: unknown) => ({
            where: (_cond: unknown) => {
              const runLookup = () => {
                const { userId, requestedOrgId } = mockState.lastMembershipQuery;
                const active = mockState.memberships
                  .filter(m => m.active && m.userId === userId)
                  .sort((a, b) => a.orgName.localeCompare(b.orgName) || a.organizationId - b.organizationId);
                if (requestedOrgId !== undefined) {
                  const hit = active.find(m => m.organizationId === requestedOrgId);
                  return hit ? [{ organizationId: hit.organizationId }] : [];
                }
                return active[0] ? [{ organizationId: active[0].organizationId }] : [];
              };
              return {
                limit: async (_n: number) => runLookup(),
                orderBy: (..._args: unknown[]) => ({
                  limit: async (_n: number) => runLookup(),
                }),
              };
            },
          }),
        };
      },
    }),
    insert: (_table: unknown) => ({
      values: (vals: {
        scopeKey: string;
        organizationId: number | null;
        updatedByUserId: number;
        stateJson: unknown;
        version: number;
      }) => ({
        onDuplicateKeyUpdate: async (_cfg: unknown) => {
          const existing = mockState.hubRows.get(vals.scopeKey);
          const nextRow: MockHubRow = {
            scopeKey: vals.scopeKey,
            organizationId: vals.organizationId,
            updatedByUserId: vals.updatedByUserId,
            stateJson: vals.stateJson,
            version: existing ? existing.version + 1 : vals.version,
            updatedAt: new Date("2026-12-09T02:15:00.000Z"),
          };
          mockState.hubRows.set(vals.scopeKey, nextRow);
          mockState.lastScopeKey = vals.scopeKey;
        },
      }),
    }),
  };
}

// Track query parameters cleanly by spying on eq() inputs or passing explicit context
Object.assign(mockState, {
  lastScopeKey: null as string | null,
  lastMembershipQuery: { userId: 0, requestedOrgId: undefined as number | undefined },
});

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return {
    ...actual,
    getDb: vi.fn(async () => (mockState.dbAvailable ? createFakeDb() : null)),
  };
});

import { appRouter } from "./root-router";

function buildValidState(): SchoolHubState {
  return {
    header: {
      educationDepartment: "الإدارة العامة للتعليم بمنطقة الرياض",
      schoolName: "مدرسة الملك عبدالعزيز الابتدائية",
      principalName: "أ. فهد بن سعد القحطاني",
      academicTerm: "الفصل الدراسي الثاني",
      hijriDate: "1447/08/15 هـ",
    },
    circulars: [
      {
        id: "circ-1",
        number: "1447/18",
        date: "1447/08/14 هـ",
        title: "الاستعداد المبكر لاختبارات نافس الوطنية",
        targetAudience: "جميع المعلمين",
        body: "نأمل تكثيف التدريبات الأسبوعية وتوثيق الشواهد عبر المنصة.",
        receipts: [
          {
            id: "rcpt-1",
            staffName: "أ. عبدالله العتيبي",
            role: "وكيل الشؤون التعليمية",
            acknowledged: true,
            acknowledgedAt: "1447/08/14 هـ",
          },
        ],
      },
    ],
    committees: createInitialCommitteesState(),
    permissions: [
      {
        id: "perm-1",
        staffName: "أ. سعد الشمري",
        specialty: "رياضيات",
        date: "1447/08/15 هـ",
        exitTime: "10:30 ص",
        returnTime: "12:00 م",
        reason: "مراجعة طبية موثقة",
        substituteTeacher: "أ. محمد الغامدي",
        waitingPeriod: "الحصة الخامسة",
        status: "معتمد",
      },
    ],
  };
}

function unauthenticatedContext(): TrpcContext {
  return {
    user: null,
    req: {
      protocol: "https",
      headers: { host: "sers.local" },
    } as unknown as TrpcContext["req"],
    res: {} as unknown as TrpcContext["res"],
  };
}

function authenticatedContext(userId: number): TrpcContext {
  return {
    user: {
      id: userId,
      openId: `open-${userId}`,
      name: `User ${userId}`,
      email: `user${userId}@school.edu.sa`,
      role: "user",
      loginMethod: "local",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    } as TrpcContext["user"],
    req: {
      protocol: "https",
      headers: { host: "sers.local" },
    } as unknown as TrpcContext["req"],
    res: {} as unknown as TrpcContext["res"],
  };
}

describe("Wave 7 — School Executive Hub Multi-User MySQL Cloud Sync", () => {
  beforeEach(() => {
    mockState.dbAvailable = true;
    mockState.memberships = [
      { userId: 10, organizationId: 7, orgName: "مدرسة الملك عبدالعزيز", active: true },
      { userId: 11, organizationId: 7, orgName: "مدرسة الملك عبدالعزيز", active: true },
      { userId: 20, organizationId: 9, orgName: "مدرسة أخرى", active: true },
    ];
    mockState.hubRows.clear();
    (mockState as { lastScopeKey: string | null }).lastScopeKey = null;
  });
  it("validates well-formed hub states with and without optional header", () => {
    const valid = buildValidState();
    const parsedWithHeader = schoolHubStateSchema.safeParse(valid);
    expect(parsedWithHeader.success).toBe(true);

    const { header: _omitted, ...withoutHeader } = valid;
    const parsedWithoutHeader = schoolHubStateSchema.safeParse(withoutHeader);
    expect(parsedWithoutHeader.success).toBe(true);
  });

  it("rejects oversized arrays and string payloads to prevent payload abuse", () => {
    const base = buildValidState();

    const tooManyCirculars = {
      ...base,
      circulars: Array.from({ length: SCHOOL_HUB_LIMITS.maxCirculars + 1 }, (_, i) => ({
        ...base.circulars[0],
        id: `c-${i}`,
      })),
    };
    expect(schoolHubStateSchema.safeParse(tooManyCirculars).success).toBe(false);

    const tooManyCommittees = {
      ...base,
      committees: Array.from({ length: SCHOOL_HUB_LIMITS.maxCommittees + 1 }, (_, i) => ({
        ...base.committees[0],
        id: `com-${i}`,
      })),
    };
    expect(schoolHubStateSchema.safeParse(tooManyCommittees).success).toBe(false);

    const tooManyPermissions = {
      ...base,
      permissions: Array.from({ length: SCHOOL_HUB_LIMITS.maxPermissions + 1 }, (_, i) => ({
        ...base.permissions[0],
        id: `p-${i}`,
      })),
    };
    expect(schoolHubStateSchema.safeParse(tooManyPermissions).success).toBe(false);

    const oversizedBody = {
      ...base,
      circulars: [{ ...base.circulars[0], body: "أ".repeat(8001) }],
    };
    expect(schoolHubStateSchema.safeParse(oversizedBody).success).toBe(false);
  });

  it("rejects malformed fields (invalid permission status, empty title, negative meetings)", () => {
    const base = buildValidState();

    expect(
      schoolHubStateSchema.safeParse({
        ...base,
        permissions: [{ ...base.permissions[0], status: "ملغي" }],
      }).success,
    ).toBe(false);

    expect(
      schoolHubStateSchema.safeParse({
        ...base,
        circulars: [{ ...base.circulars[0], title: "" }],
      }).success,
    ).toBe(false);

    expect(
      schoolHubStateSchema.safeParse({
        ...base,
        committees: [{ ...base.committees[0], meetingsCount: -1 }],
      }).success,
    ).toBe(false);
  });

  it("defines school_executive_hub_states table and official Drizzle migration 0029 + snapshot", () => {
    expect(schoolExecutiveHubStates).toBeDefined();

    const sqlPath = resolve("drizzle/0029_school_executive_hub_states.sql");
    const snapshotPath = resolve("drizzle/meta/0029_snapshot.json");
    const journalPath = resolve("drizzle/meta/_journal.json");

    expect(existsSync(sqlPath)).toBe(true);
    expect(existsSync(snapshotPath)).toBe(true);

    const sqlText = readFileSync(sqlPath, "utf8");
    expect(sqlText).toContain("CREATE TABLE `school_executive_hub_states`");
    expect(sqlText).toContain("`scopeKey` varchar(96) NOT NULL");
    expect(sqlText).toContain("UNIQUE(`scopeKey`)");
    expect(sqlText).toContain("`stateJson` json NOT NULL");
    expect(sqlText).toContain("`version` int NOT NULL DEFAULT 1");

    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as {
      tables?: Record<string, unknown>;
    };
    expect(snapshot.tables?.school_executive_hub_states).toBeDefined();

    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ tag: string }>;
    };
    expect(
      journal.entries.some(e => e.tag === "0029_school_executive_hub_states"),
    ).toBe(true);
  });

  it("wires domain.schoolHub.getState and saveState on appRouter and enforces authentication", async () => {
    const procedures = (
      appRouter as unknown as { _def: { procedures: Record<string, unknown> } }
    )._def.procedures;
    expect(procedures["domain.schoolHub.getState"]).toBeDefined();
    expect(procedures["domain.schoolHub.saveState"]).toBeDefined();

    const caller = appRouter.createCaller(unauthenticatedContext());
    await expect(caller.domain.schoolHub.getState()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      caller.domain.schoolHub.saveState({ state: buildValidState() }),
    ).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("wires trpc.domain.schoolHub in SchoolExecutiveHubPage with RTL status badges and localStorage fallback", () => {
    const pageSrc = readFileSync(
      resolve("client/src/pages/SchoolExecutiveHubPage.tsx"),
      "utf8",
    );
    expect(pageSrc).toContain("trpc.domain.schoolHub.getState.useQuery");
    expect(pageSrc).toContain("trpc.domain.schoolHub.saveState.useMutation");
    expect(pageSrc).toContain("متزامن سحابياً");
    expect(pageSrc).toContain("جاري الحفظ السحابي...");
    expect(pageSrc).toContain("وضع المعاينة المحلي (سجّل الدخول للمزامنة)");
    expect(pageSrc).toContain("حفظ سحابي الآن");
    expect(pageSrc).toContain("window.localStorage.getItem(STORAGE_KEY)");
    expect(pageSrc).toContain("window.localStorage.setItem(STORAGE_KEY");
  });

  it("enforces org membership isolation, supports multi-user org sharing, and increments version on save", async () => {
    const valid = buildValidState();

    // Principal (user 10) saves to org 7
    (mockState as { lastMembershipQuery: { userId: number; requestedOrgId?: number } }).lastMembershipQuery = {
      userId: 10,
      requestedOrgId: 7,
    };
    const save1 = await saveSchoolHubStateForUser(10, valid, 7);
    expect(save1.scopeKey).toBe("org:7");
    expect(save1.organizationId).toBe(7);
    expect(save1.scopeLabel).toBe("سحابة المدرسة المشتركة");
    expect(save1.version).toBe(1);

    // Vice Principal (user 11) in the same org reads the shared state
    (mockState as { lastMembershipQuery: { userId: number; requestedOrgId?: number } }).lastMembershipQuery = {
      userId: 11,
      requestedOrgId: 7,
    };
    (mockState as { lastScopeKey: string | null }).lastScopeKey = "org:7";
    const readByVp = await getSchoolHubStateForUser(11, 7);
    expect(readByVp.scopeKey).toBe("org:7");
    expect(readByVp.version).toBe(1);
    expect(readByVp.updatedByUserId).toBe(10);
    expect(readByVp.state?.circulars[0]?.title).toBe(valid.circulars[0].title);

    // Vice Principal updates state -> version increments to 2
    const updatedState: SchoolHubState = {
      ...valid,
      circulars: [{ ...valid.circulars[0], title: "تعميم محدث من الوكيل" }],
    };
    const save2 = await saveSchoolHubStateForUser(11, updatedState, 7);
    expect(save2.version).toBe(2);

    // Outsider (user 20, member of org 9 only) tries to access org 7 -> FORBIDDEN
    (mockState as { lastMembershipQuery: { userId: number; requestedOrgId?: number } }).lastMembershipQuery = {
      userId: 20,
      requestedOrgId: 7,
    };
    await expect(resolveSchoolHubScope(20, 7)).rejects.toBeInstanceOf(SchoolHubAccessError);
    const outsiderCaller = appRouter.createCaller(authenticatedContext(20));
    await expect(outsiderCaller.domain.schoolHub.getState({ organizationId: 7 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      outsiderCaller.domain.schoolHub.saveState({ organizationId: 7, state: valid }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("falls back to personal user scope when user has no organization and fails closed when DB is unavailable", async () => {
    // User 99 has no org membership -> personal scope
    (mockState as { lastMembershipQuery: { userId: number; requestedOrgId?: number } }).lastMembershipQuery = {
      userId: 99,
      requestedOrgId: undefined,
    };
    const personalScope = await resolveSchoolHubScope(99);
    expect(personalScope).toEqual({
      scopeKey: "user:99",
      organizationId: null,
      scopeLabel: "سحابة حسابك الشخصية",
    });

    // Corrupted JSON + string timestamp in DB does not crash getSchoolHubStateForUser
    mockState.hubRows.set("user:99", {
      scopeKey: "user:99",
      organizationId: null,
      updatedByUserId: 99,
      stateJson: { broken: true },
      version: 3,
      updatedAt: "2026-12-09T02:20:00.000Z",
    });
    (mockState as { lastScopeKey: string | null }).lastScopeKey = "user:99";
    const corruptedRead = await getSchoolHubStateForUser(99);
    expect(corruptedRead.state).toBeNull();
    expect(corruptedRead.version).toBe(3);
    expect(corruptedRead.updatedAt).toBe("2026-12-09T02:20:00.000Z");

    // DB unavailable -> BOTH getState and saveState fail closed with SERVICE_UNAVAILABLE
    mockState.dbAvailable = false;
    await expect(getSchoolHubStateForUser(99)).rejects.toBeInstanceOf(SchoolHubUnavailableError);
    const personalCaller = appRouter.createCaller(authenticatedContext(99));
    await expect(personalCaller.domain.schoolHub.getState()).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE",
    });
    await expect(
      personalCaller.domain.schoolHub.saveState({ state: buildValidState() }),
    ).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE",
    });
  });
});

import { eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import { featureFlags, saasAnnouncements, supportTickets } from "../drizzle/saas-ops";
import { auditLogs, users } from "../drizzle/schema";
import { runLiveWiringCheck } from "../scripts/qa/check-live-wiring.mjs";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  generateSupportTicketNumber,
  normalizeArabicSearchText,
  resetV8OpsMemoryStoresForTests,
} from "./v8-ops-router";

function makeCallerCtx(role: "user" | "admin", id: number) {
  return {
    user: {
      id,
      openId: `s4-ops-${role}-${id}`,
      name: role === "admin" ? "مشرف النظام" : `مستخدم اختبار ${id}`,
      email: `s4-${role}-${id}@school.edu.sa`,
      role,
    } as never,
    req: {
      ip: `10.40.0.${id % 250}`,
      headers: { host: "localhost:3000" },
      socket: { remoteAddress: `10.40.0.${id % 250}` },
    } as never,
    res: {
      clearCookie: vi.fn(),
      cookie: vi.fn(),
      setHeader: vi.fn(),
    } as never,
  };
}

function makePublicCtx(ip = "10.40.1.5") {
  return {
    user: null,
    req: {
      ip,
      headers: { host: "localhost:3000" },
      socket: { remoteAddress: ip },
    } as never,
    res: {
      clearCookie: vi.fn(),
      cookie: vi.fn(),
      setHeader: vi.fn(),
    } as never,
  };
}

afterEach(() => {
  resetV8OpsMemoryStoresForTests();
});

describe("v8.0-S4 Track B — Arabic Normalization & Global Search (M-07)", () => {
  it("normalizes Arabic hamza variants, taa marbuta, alif maqsura, tashkeel/tatweel, and Arabic-Indic digits", () => {
    expect(normalizeArabicSearchText("إقرار")).toBe("اقرار");
    expect(normalizeArabicSearchText("أقرار")).toBe("اقرار");
    expect(normalizeArabicSearchText("آقرار")).toBe("اقرار");
    expect(normalizeArabicSearchText("إقرار")).toBe(normalizeArabicSearchText("اقرار"));

    expect(normalizeArabicSearchText("الشهادة")).toBe("الشهاده");
    expect(normalizeArabicSearchText("الشهادة")).toBe(normalizeArabicSearchText("الشهاده"));

    expect(normalizeArabicSearchText("١٢٣")).toBe("123");
    expect(normalizeArabicSearchText("۰۱۲۳")).toBe("0123");
    expect(normalizeArabicSearchText("١٢٣")).toBe(normalizeArabicSearchText("123"));

    expect(normalizeArabicSearchText("تَشْكِيلٌ وَتَطْــــوِيلٌ")).toBe("تشكيل وتطويل");
    expect(normalizeArabicSearchText("موسى")).toBe(normalizeArabicSearchText("موسي"));
    expect(normalizeArabicSearchText("آلية")).toBe(normalizeArabicSearchText("اليه"));
  });

  it("matches Smart Docs, Official MoE Forms, and Core Routes across Arabic variants with zero PII", async () => {
    const publicCaller = appRouter.createCaller(makePublicCtx());

    // 1. Hamza normalization: `اقرار` matches `إقرار` in Smart Docs (SERS-LTR-02)
    const iqrarPlain = await publicCaller.search.global({ query: "اقرار" });
    const iqrarHamza = await publicCaller.search.global({ query: "إقرار" });
    expect(iqrarPlain.normalizedQuery).toBe("اقرار");
    expect(iqrarHamza.normalizedQuery).toBe("اقرار");
    expect(iqrarPlain.items.some(i => i.kind === "smart_doc" && i.id === "smart-doc:SERS-LTR-02")).toBe(true);
    expect(iqrarHamza.items.map(i => i.id)).toEqual(iqrarPlain.items.map(i => i.id));

    // 2. Taa marbuta normalization: `شهاده` matches `شهادة` identically
    const certTaaPlain = await publicCaller.search.global({ query: "شهاده" });
    const certTaaMarbuta = await publicCaller.search.global({ query: "شهادة" });
    expect(certTaaPlain.items.some(i => i.kind === "smart_doc" && i.id.startsWith("smart-doc:SERS-CRT-"))).toBe(true);
    expect(certTaaPlain.items.map(i => i.id)).toEqual(certTaaMarbuta.items.map(i => i.id));

    // 3. Arabic-Indic digits: `١١` matches `11` معياراً and `SERS-CRT-٠١` matches `SERS-CRT-01`
    const criteriaArabicDigits = await publicCaller.search.global({ query: "١١ معيار" });
    expect(criteriaArabicDigits.normalizedQuery).toBe("11 معيار");
    expect(criteriaArabicDigits.items.length).toBeGreaterThan(0);

    const codeArabicDigits = await publicCaller.search.global({ query: "SERS-CRT-٠١" });
    expect(codeArabicDigits.normalizedQuery).toBe("sers-crt-01");
    expect(codeArabicDigits.items.some(i => i.id === "smart-doc:SERS-CRT-01")).toBe(true);

    // 4. Core routes coverage (الرئيسية, الشهادات, التحقق, التقويم الذاتي, المراجعات, المتجر, الأدوات, المختصون)
    const coreQueries: Array<[string, string]> = [
      ["الرئيسيه", "/"],
      ["الشهادات", "/certificates"],
      ["التحقق", "/verify"],
      ["التقويم الذاتي", "/self-evaluation"],
      ["المراجعات", "/reviews"],
      ["المتجر", "/store"],
      ["الادوات", "/edu-tools"],
      ["المختصون", "/modules/specialist"],
    ];
    for (const [query, expectedRoute] of coreQueries) {
      const res = await publicCaller.search.global({ query });
      expect(
        res.items.some(i => i.kind === "route" && i.route === expectedRoute),
        `Expected route ${expectedRoute} for query "${query}"`,
      ).toBe(true);
    }

    // 5. Official MoE Forms searchable by Arabic title or code
    const officialRes = await publicCaller.search.global({ query: "MOE-RPT-01" });
    expect(
      officialRes.items.some(
        i => i.kind === "official_form" && i.route === "/forms/program-execution-report",
      ),
    ).toBe(true);

    // 6. Strict zero PII & admin-only route protection
    const adminRouteQueryPublic = await publicCaller.search.global({ query: "سوبر ادمن" });
    expect(adminRouteQueryPublic.items.some(i => i.route === "/super-admin")).toBe(false);

    const adminCaller = appRouter.createCaller(makeCallerCtx("admin", 9001));
    const adminRouteQueryAdmin = await adminCaller.search.global({ query: "سوبر ادمن" });
    expect(adminRouteQueryAdmin.items.some(i => i.route === "/super-admin")).toBe(true);

    // Punctuation-only query degrades cleanly to curated defaults without error
    const punctRes = await publicCaller.search.global({ query: "   !!!   ", limit: 10 });
    expect(punctRes.normalizedQuery).toBe("");
    expect(punctRes.items.length).toBeGreaterThan(0);

    // Every result item contains ONLY the 6 clean fields (no PII keys)
    const emptyRes = await publicCaller.search.global({ query: "", limit: 15 });
    expect(emptyRes.items.length).toBeGreaterThan(0);
    expect(emptyRes.items.length).toBeLessThanOrEqual(15);
    for (const item of emptyRes.items) {
      expect(Object.keys(item).sort()).toEqual([
        "badgeAr",
        "id",
        "kind",
        "route",
        "subtitleAr",
        "titleAr",
      ]);
    }
  });
});

describe("v8.0-S4 Track B — Public Health Summary (S-07)", () => {
  it("returns version 8.0.0, component statuses, and zero secrets or internal paths", async () => {
    const publicCaller = appRouter.createCaller(makePublicCtx());
    const health = await publicCaller.status.healthSummary();

    expect(health.version).toBe("8.0.0");
    expect(["operational", "degraded"]).toContain(health.status);
    expect(Number.isNaN(Date.parse(health.checkedAt))).toBe(false);
    expect(health.components.length).toBeGreaterThanOrEqual(4);

    const dbComp = health.components.find(c => c.id === "database");
    expect(dbComp).toBeDefined();
    expect(["operational", "degraded", "offline"]).toContain(dbComp?.status);

    const db = await getDb();
    if (db) {
      expect(dbComp?.status).toBe("operational");
      expect(health.status).toBe("operational");
      expect(typeof dbComp?.latencyMs).toBe("number");
    } else {
      expect(dbComp?.status).toBe("offline");
      expect(health.status).toBe("degraded");
    }

    // Zero secret/path/credential leakage
    const serialized = JSON.stringify(health);
    expect(serialized).not.toMatch(/mysql:\/\//i);
    expect(serialized).not.toMatch(/DATABASE_URL|JWT_SECRET|sers_qa_pass|password/i);
    expect(serialized).not.toMatch(/\/home\/|\/var\/|\/etc\/|127\.0\.0\.1:3306/);
  });
});

describe("v8.0-S4 Track B — Support Tickets & Super Admin AuthZ (Unit / Memory Fallback)", () => {
  it("generates canonical SERS-TKT-XXXXXX ticket numbers", () => {
    const numbers = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const num = generateSupportTicketNumber();
      expect(num).toMatch(/^SERS-TKT-[A-Z0-9]{6}$/);
      numbers.add(num);
    }
    expect(numbers.size).toBe(30);
  });

  it("rejects anonymous & non-admin users on protected/admin procedures with UNAUTHORIZED/FORBIDDEN", async () => {
    const publicCaller = appRouter.createCaller(makePublicCtx());
    const userCaller = appRouter.createCaller(makeCallerCtx("user", 4001));

    // Anonymous -> UNAUTHORIZED on protected supportTickets endpoints
    await expect(
      publicCaller.supportTickets.create({
        subjectAr: "مشكلة في تصدير ملف",
        descriptionAr: "لا يظهر الختم الشفاف عند التصدير بصيغة PDF في التقرير.",
        category: "exports",
        priority: "normal",
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    await expect(publicCaller.supportTickets.listMine()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    // Anonymous & regular user -> FORBIDDEN on ALL admin procedures
    for (const caller of [publicCaller, userCaller]) {
      await expect(caller.supportTickets.adminList()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        caller.supportTickets.adminUpdateStatus({ id: 1, status: "resolved" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(caller.superAdmin.overview()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(caller.superAdmin.listFeatureFlags()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        caller.superAdmin.upsertFeatureFlag({
          flagKey: "s4.forbidden.test",
          descriptionAr: "محاولة غير مصرح بها",
          enabledGlobally: true,
          rolloutPercent: 100,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller.superAdmin.listAnnouncements()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        caller.superAdmin.upsertAnnouncement({
          titleAr: "إعلان غير مصرح به",
          bodyAr: "لا يجوز للمستخدم العادي إنشاء إعلان عام.",
          severity: "info",
          isActive: true,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("enforces support ticket isolation and superAdmin feature-flag/announcement CRUD in memory mode when DB is absent", async () => {
    const db = await getDb();
    if (db) return; // Full MySQL test below exercises DB mode end-to-end

    const userA = appRouter.createCaller(makeCallerCtx("user", 5101));
    const userB = appRouter.createCaller(makeCallerCtx("user", 5102));
    const admin = appRouter.createCaller(makeCallerCtx("admin", 5199));
    const pub = appRouter.createCaller(makePublicCtx());

    const ticketA = await userA.supportTickets.create({
      subjectAr: "استفسار حول الشهادات الرسمية",
      descriptionAr: "أرغب في تفعيل رمز التحقق ذي الـ 12 خانة لدفعة شهادات التفوق.",
      category: "certificates",
      priority: "high",
    });
    expect(ticketA.ticketNumber).toMatch(/^SERS-TKT-[A-Z0-9]{6}$/);
    expect(ticketA.userId).toBe(5101);
    expect(ticketA.status).toBe("open");

    const ticketB = await userB.supportTickets.create({
      subjectAr: "مشكلة في طباعة التقرير",
      descriptionAr: "الترويسة تظهر بدون الشعار عند الطباعة على ورق A4.",
      category: "exports",
      priority: "normal",
    });
    expect(ticketB.userId).toBe(5102);

    // User A sees ONLY User A's tickets
    const listA = await userA.supportTickets.listMine();
    expect(listA.tickets.map(t => t.id)).toEqual([ticketA.id]);

    // User B sees ONLY User B's tickets
    const listB = await userB.supportTickets.listMine();
    expect(listB.tickets.map(t => t.id)).toEqual([ticketB.id]);

    // Admin sees both and updates status
    const allAdmin = await admin.supportTickets.adminList();
    expect(allAdmin.tickets.length).toBe(2);

    const resolvedA = await admin.supportTickets.adminUpdateStatus({
      id: ticketA.id,
      status: "resolved",
      resolutionAr: "تم تفعيل رمز التحقق وتحديث إعدادات المدرسة.",
    });
    expect(resolvedA.status).toBe("resolved");
    expect(resolvedA.resolutionAr).toContain("تم تفعيل");

    // Feature flag create + idempotent update
    const flag1 = await admin.superAdmin.upsertFeatureFlag({
      flagKey: "S4.Command_Palette",
      descriptionAr: "تفعيل لوحة البحث السريع العربية",
      enabledGlobally: false,
      rolloutPercent: 25,
      targetOrgIds: [10, 20],
      targetPlans: ["school_pro"],
    });
    expect(flag1.flagKey).toBe("s4.command_palette");
    expect(flag1.rolloutPercent).toBe(25);

    const flagUpdated = await admin.superAdmin.upsertFeatureFlag({
      flagKey: "s4.command_palette",
      descriptionAr: "تفعيل شامل للبحث السريع",
      enabledGlobally: true,
      rolloutPercent: 100,
    });
    expect(flagUpdated.id).toBe(flag1.id);
    expect(flagUpdated.enabledGlobally).toBe(true);
    // Major 3 regression: omitting targetOrgIds/targetPlans on toggle preserves existing targeting
    expect(flagUpdated.targetOrgIds).toEqual([10, 20]);
    expect(flagUpdated.targetPlans).toEqual(["school_pro"]);

    // Explicitly passing null / [] clears targeting
    const flagCleared = await admin.superAdmin.upsertFeatureFlag({
      flagKey: "s4.command_palette",
      descriptionAr: "تفعيل شامل للبحث السريع",
      enabledGlobally: true,
      rolloutPercent: 100,
      targetOrgIds: [],
      targetPlans: null,
    });
    expect(flagCleared.targetOrgIds).toEqual([]);
    expect(flagCleared.targetPlans).toEqual([]);

    const flagsList = await admin.superAdmin.listFeatureFlags();
    expect(flagsList.flags).toHaveLength(1);

    // Announcements CRUD + active filtering + Major 3 targetRoles preservation
    const pastIso = new Date(Date.now() - 3600_000).toISOString();
    const expiredEndIso = new Date(Date.now() - 1800_000).toISOString();
    const futureStartIso = new Date(Date.now() + 3600_000).toISOString();
    const futureEndIso = new Date(Date.now() + 7200_000).toISOString();

    const activeAnn = await admin.superAdmin.upsertAnnouncement({
      titleAr: "إطلاق الإصدار 8.0 من منصة سيرس",
      bodyAr: "تم تفعيل البحث العربي السريع وبوابة الحالة والدعم الفني.",
      severity: "release",
      targetRoles: ["principal"],
      startsAt: pastIso,
      endsAt: futureEndIso,
      isActive: true,
    });

    // Major 3 regression: toggling isActive without passing targetRoles MUST preserve ["principal"]
    const pausedAnn = await admin.superAdmin.upsertAnnouncement({
      id: activeAnn.id,
      titleAr: activeAnn.titleAr,
      bodyAr: activeAnn.bodyAr,
      severity: activeAnn.severity,
      isActive: false,
    });
    expect(pausedAnn.targetRoles).toEqual(["principal"]);
    expect(pausedAnn.isActive).toBe(false);

    const resumedAnn = await admin.superAdmin.upsertAnnouncement({
      id: activeAnn.id,
      titleAr: activeAnn.titleAr,
      bodyAr: activeAnn.bodyAr,
      severity: activeAnn.severity,
      isActive: true,
    });
    expect(resumedAnn.targetRoles).toEqual(["principal"]);

    // Still scoped strictly to principal (never widened to teacher!)
    const activeTeacherMem = await pub.announcements.active({ role: "teacher" });
    expect(activeTeacherMem.announcements.some(a => a.id === activeAnn.id)).toBe(false);
    const activePrincipalMem = await pub.announcements.active({ role: "principal" });
    expect(activePrincipalMem.announcements.map(a => a.id)).toEqual([activeAnn.id]);

    // Explicitly passing targetRoles: [] clears targeting to broadcast
    const broadcastAnn = await admin.superAdmin.upsertAnnouncement({
      id: activeAnn.id,
      titleAr: activeAnn.titleAr,
      bodyAr: activeAnn.bodyAr,
      severity: activeAnn.severity,
      targetRoles: [],
      isActive: true,
    });
    expect(broadcastAnn.targetRoles).toEqual([]);

    await admin.superAdmin.upsertAnnouncement({
      titleAr: "صيانة منتهية",
      bodyAr: "انتهت أعمال الصيانة المجدولة بنجاح.",
      severity: "maintenance",
      startsAt: pastIso,
      endsAt: expiredEndIso,
      isActive: true,
    });

    await admin.superAdmin.upsertAnnouncement({
      titleAr: "تحديث قادم",
      bodyAr: "سيبدأ التحديث الأسبوع القادم.",
      severity: "info",
      startsAt: futureStartIso,
      endsAt: futureEndIso,
      isActive: true,
    });

    const publicActive = await pub.announcements.active();
    expect(publicActive.announcements.map(a => a.id)).toEqual([activeAnn.id]);

    // Expiring an existing announcement by setting endsAt between existing.startsAt and now works cleanly
    await admin.superAdmin.upsertAnnouncement({
      id: activeAnn.id,
      titleAr: activeAnn.titleAr,
      bodyAr: activeAnn.bodyAr,
      severity: activeAnn.severity,
      endsAt: expiredEndIso,
      isActive: true,
    });
    const afterExpire = await pub.announcements.active();
    expect(afterExpire.announcements).toHaveLength(0);

    // Updating a nonexistent ticket or announcement throws NOT_FOUND
    await expect(
      admin.supportTickets.adminUpdateStatus({ id: 999_999, status: "closed" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      admin.superAdmin.upsertAnnouncement({
        id: 999_999,
        titleAr: "إعلان غير موجود",
        bodyAr: "اختبار عدم العثور على الإعلان.",
        severity: "info",
        isActive: false,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Overview counts
    const overview = await admin.superAdmin.overview();
    expect(overview.storageMode).toBe("memory");
    expect(overview.openTicketsCount).toBe(1);
    expect(overview.totalTicketsCount).toBe(2);
    expect(overview.activeFeatureFlagsCount).toBe(1);
    expect(overview.totalAnnouncementsCount).toBe(3);
    expect(overview.activeAnnouncementsCount).toBe(0);
  });
});

describe("v8.0-S4 Track B — Live MySQL 8.4 End-to-End Verification (sers_qa)", () => {
  it("verifies search.global cross-user work_items isolation, supportTickets persistence, and superAdmin CRUD against MySQL", async () => {
    const db = await getDb();
    if (!db) {
      // Skipped only when running pure unit mode without DATABASE_URL
      return;
    }

    const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const createdUserIds: number[] = [];
    const createdOrgIds: number[] = [];
    const createdWorkItemIds: number[] = [];
    const createdTicketIds: number[] = [];
    const createdFlagKeys: string[] = [];
    const createdAnnouncementIds: number[] = [];

    try {
      // 1. Seed real users (User A, User B, Admin C) and two organizations
      const [uA] = await db.insert(users).values({
        openId: `s4_mysql_user_a_${suffix}`,
        name: "المعلم أحمد السالم",
        email: `s4-a-${suffix}@school.edu.sa`,
        role: "user",
      });
      const userAId = Number(uA.insertId);
      createdUserIds.push(userAId);

      const [uB] = await db.insert(users).values({
        openId: `s4_mysql_user_b_${suffix}`,
        name: "المعلمة سارة العتيبي",
        email: `s4-b-${suffix}@school.edu.sa`,
        role: "user",
      });
      const userBId = Number(uB.insertId);
      createdUserIds.push(userBId);

      const [uAdmin] = await db.insert(users).values({
        openId: `s4_mysql_admin_${suffix}`,
        name: "مدير المنصة الأعلى",
        email: `s4-admin-${suffix}@sers.edu.sa`,
        role: "admin",
      });
      const adminId = Number(uAdmin.insertId);
      createdUserIds.push(adminId);

      const [orgA] = await db.insert(organizations).values({
        name: `مدرسة اختبار S4 أ ${suffix}`,
      });
      const orgAId = Number(orgA.insertId);
      createdOrgIds.push(orgAId);

      const [orgB] = await db.insert(organizations).values({
        name: `مدرسة اختبار S4 ب ${suffix}`,
      });
      const orgBId = Number(orgB.insertId);
      createdOrgIds.push(orgBId);

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: userAId, role: "member", status: "active" },
        { organizationId: orgBId, userId: userBId, role: "member", status: "active" },
      ]);

      const callerA = appRouter.createCaller(makeCallerCtx("user", userAId));
      const callerB = appRouter.createCaller(makeCallerCtx("user", userBId));
      const callerAdmin = appRouter.createCaller(makeCallerCtx("admin", adminId));
      const callerPublic = appRouter.createCaller(makePublicCtx());

      // 2. Seed personal work_items for User A (active, soft-deleted, + 12 batch items for limit(10)) and User B
      const [wiA1] = await db.insert(workItems).values({
        creatorUserId: userAId,
        ownerType: "personal",
        ownerUserId: userAId,
        type: "report",
        title: `إقرار الشهادة المدرسية ١٢٣ ${suffix}`,
        status: "draft",
      });
      const wiA1Id = Number(wiA1.insertId);
      createdWorkItemIds.push(wiA1Id);

      const [wiADeleted] = await db.insert(workItems).values({
        creatorUserId: userAId,
        ownerType: "personal",
        ownerUserId: userAId,
        type: "report",
        title: `إقرار الشهادة المدرسية ١٢٣ محذوف ${suffix}`,
        status: "archived",
        deletedAt: new Date(),
      });
      createdWorkItemIds.push(Number(wiADeleted.insertId));

      const [wiB1] = await db.insert(workItems).values({
        creatorUserId: userBId,
        ownerType: "personal",
        ownerUserId: userBId,
        type: "portfolio",
        title: `إقرار الشهادة المدرسية ١٢٣ خاص بالمستخدم الثاني ${suffix}`,
        status: "approved",
      });
      const wiB1Id = Number(wiB1.insertId);
      createdWorkItemIds.push(wiB1Id);

      // 12 matching personal works for User A to verify bounded limit(10) on work_item search results
      const bulkToken = `نطاقس4_${suffix}`;
      for (let i = 1; i <= 12; i++) {
        const [ins] = await db.insert(workItems).values({
          creatorUserId: userAId,
          ownerType: "personal",
          ownerUserId: userAId,
          type: "report",
          title: `تقرير ${bulkToken} رقم ${i}`,
          status: "draft",
        });
        createdWorkItemIds.push(Number(ins.insertId));
      }

      // 2a. User A searches with Arabic-normalized query (`اقرار الشهاده 123`) -> finds ONLY User A's active work!
      const searchA = await callerA.search.global({
        query: `اقرار الشهاده 123 ${suffix}`,
        limit: 20,
      });
      const workItemsA = searchA.items.filter(i => i.kind === "work_item");
      expect(workItemsA.map(i => i.id)).toEqual([`work:${wiA1Id}`]);
      expect(workItemsA[0]?.route).toBe(`/work/${wiA1Id}/report`);
      expect(JSON.stringify(searchA)).not.toContain("خاص بالمستخدم الثاني");
      expect(JSON.stringify(searchA)).not.toContain("محذوف");
      expect(JSON.stringify(searchA)).not.toContain(`s4-a-${suffix}@school.edu.sa`);

      // 2b. User B searches same query -> finds ONLY User B's work (never User A's)
      const searchB = await callerB.search.global({
        query: `اقرار الشهاده 123 ${suffix}`,
        limit: 20,
      });
      const workItemsB = searchB.items.filter(i => i.kind === "work_item");
      expect(workItemsB.map(i => i.id)).toEqual([`work:${wiB1Id}`]);
      expect(workItemsB[0]?.route).toBe(`/work/${wiB1Id}`);

      // 2c. Anonymous user searching same suffix -> ZERO work_items returned
      const searchAnon = await callerPublic.search.global({
        query: `اقرار الشهاده 123 ${suffix}`,
        limit: 20,
      });
      expect(searchAnon.items.filter(i => i.kind === "work_item")).toHaveLength(0);

      // 2d. Bounded limit(10) on authenticated user's work_items even when 12 exist
      const boundedSearch = await callerA.search.global({
        query: bulkToken,
        limit: 50,
      });
      const boundedWorks = boundedSearch.items.filter(i => i.kind === "work_item");
      expect(boundedWorks.length).toBe(10);

      // 3. Health Summary against live MySQL
      const health = await callerPublic.status.healthSummary();
      expect(health.status).toBe("operational");
      expect(health.version).toBe("8.0.0");
      const dbComp = health.components.find(c => c.id === "database");
      expect(dbComp?.status).toBe("operational");
      expect(typeof dbComp?.latencyMs).toBe("number");
      expect(JSON.stringify(health)).not.toMatch(/sers_qa_pass|mysql:\/\/|127\.0\.0\.1/);

      // 4. Support Tickets MySQL CRUD + cross-user & cross-org isolation + admin triage
      // User A cannot bind ticket to Org B (not a member)
      await expect(
        callerA.supportTickets.create({
          subjectAr: "محاولة ربط مدرسة أخرى",
          descriptionAr: "هذه المحاولة يجب رفضها لعدم وجود عضوية فعالة في المدرسة.",
          category: "account",
          priority: "normal",
          organizationId: orgBId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const ticketA = await callerA.supportTickets.create({
        subjectAr: `تذكرة دعم مستخدم أ ${suffix}`,
        descriptionAr: "تفاصيل تذكرة الدعم الخاصة بالمستخدم الأول في الاختبار الحي.",
        category: "technical",
        priority: "high",
        organizationId: orgAId,
      });
      createdTicketIds.push(ticketA.id);
      expect(ticketA.ticketNumber).toMatch(/^SERS-TKT-[A-Z0-9]{6}$/);
      expect(ticketA.organizationId).toBe(orgAId);
      expect(ticketA.userId).toBe(userAId);

      const ticketB = await callerB.supportTickets.create({
        subjectAr: `تذكرة دعم مستخدم ب ${suffix}`,
        descriptionAr: "تفاصيل تذكرة الدعم الخاصة بالمستخدم الثاني في الاختبار الحي.",
        category: "billing",
        priority: "urgent",
      });
      createdTicketIds.push(ticketB.id);

      const mineA = await callerA.supportTickets.listMine();
      expect(mineA.tickets.map(t => t.id)).toEqual([ticketA.id]);

      const mineB = await callerB.supportTickets.listMine();
      expect(mineB.tickets.map(t => t.id)).toEqual([ticketB.id]);

      // Non-admin rejected with FORBIDDEN
      await expect(callerA.supportTickets.adminList()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        callerA.supportTickets.adminUpdateStatus({ id: ticketA.id, status: "closed" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Admin triages ticket A -> in_progress -> resolved
      const adminTickets = await callerAdmin.supportTickets.adminList({ limit: 50 });
      const adminTicketIds = new Set(adminTickets.tickets.map(t => t.id));
      expect(adminTicketIds.has(ticketA.id)).toBe(true);
      expect(adminTicketIds.has(ticketB.id)).toBe(true);

      const resolvedA = await callerAdmin.supportTickets.adminUpdateStatus({
        id: ticketA.id,
        status: "resolved",
        resolutionAr: "تمت معالجة التذكرة بنجاح عبر الدعم الفني.",
      });
      expect(resolvedA.status).toBe("resolved");
      expect(resolvedA.assignedAdminUserId).toBe(adminId);
      expect(resolvedA.resolutionAr).toBe("تمت معالجة التذكرة بنجاح عبر الدعم الفني.");

      // 5. SuperAdmin Feature Flags & Announcements live MySQL CRUD
      const flagKey = `s4.mysql.flag.${suffix}`;
      createdFlagKeys.push(flagKey);

      const createdFlag = await callerAdmin.superAdmin.upsertFeatureFlag({
        flagKey: flagKey.toUpperCase(),
        descriptionAr: "ميزة اختبار حي للبحث العربي",
        enabledGlobally: false,
        rolloutPercent: 40,
        targetOrgIds: [orgAId],
        targetPlans: ["school_plus"],
      });
      expect(createdFlag.flagKey).toBe(flagKey);
      expect(createdFlag.rolloutPercent).toBe(40);
      expect(createdFlag.targetOrgIds).toEqual([orgAId]);
      expect(createdFlag.updatedByUserId).toBe(adminId);

      // Major 3 regression (MySQL): toggling enabledGlobally without targetOrgIds/targetPlans preserves existing DB targeting
      const toggledFlag = await callerAdmin.superAdmin.upsertFeatureFlag({
        flagKey,
        descriptionAr: "ميزة اختبار حي مفعّلة مع الحفاظ على الاستهداف",
        enabledGlobally: true,
        rolloutPercent: 50,
      });
      expect(toggledFlag.id).toBe(createdFlag.id);
      expect(toggledFlag.enabledGlobally).toBe(true);
      expect(toggledFlag.targetOrgIds).toEqual([orgAId]);
      expect(toggledFlag.targetPlans).toEqual(["school_plus"]);

      const updatedFlag = await callerAdmin.superAdmin.upsertFeatureFlag({
        flagKey,
        descriptionAr: "ميزة اختبار حي مفعّلة بالكامل",
        enabledGlobally: true,
        rolloutPercent: 100,
        targetOrgIds: [orgAId, orgBId],
        targetPlans: ["school_plus", "enterprise"],
      });
      expect(updatedFlag.id).toBe(createdFlag.id);
      expect(updatedFlag.enabledGlobally).toBe(true);
      expect(updatedFlag.rolloutPercent).toBe(100);
      expect(updatedFlag.targetOrgIds).toEqual([orgAId, orgBId]);
      expect(updatedFlag.targetPlans).toEqual(["school_plus", "enterprise"]);

      // Explicit null / [] clears targeting in MySQL
      const clearedFlag = await callerAdmin.superAdmin.upsertFeatureFlag({
        flagKey,
        descriptionAr: "ميزة اختبار حي عامة بدون استهداف",
        enabledGlobally: true,
        rolloutPercent: 100,
        targetOrgIds: null,
        targetPlans: [],
      });
      expect(clearedFlag.targetOrgIds).toEqual([]);
      expect(clearedFlag.targetPlans).toEqual([]);

      const listedFlags = await callerAdmin.superAdmin.listFeatureFlags({ limit: 200 });
      expect(listedFlags.flags.some(f => f.flagKey === flagKey && f.enabledGlobally)).toBe(true);

      // Announcements: active vs expired vs role-targeted
      const pastStart = new Date(Date.now() - 120_000).toISOString();
      const expiredEnd = new Date(Date.now() - 60_000).toISOString();
      const futureEnd = new Date(Date.now() + 3600_000).toISOString();

      const liveAnn = await callerAdmin.superAdmin.upsertAnnouncement({
        titleAr: `إعلان حي S4 ${suffix}`,
        bodyAr: "جميع خدمات منصة سيرس تعمل بكفاءة عالية.",
        severity: "release",
        startsAt: pastStart,
        endsAt: futureEnd,
        isActive: true,
      });
      createdAnnouncementIds.push(liveAnn.id);

      const expiredAnn = await callerAdmin.superAdmin.upsertAnnouncement({
        titleAr: `إعلان منتهي S4 ${suffix}`,
        bodyAr: "إعلان قديم لا يجب أن يظهر للعامة.",
        severity: "maintenance",
        startsAt: pastStart,
        endsAt: expiredEnd,
        isActive: true,
      });
      createdAnnouncementIds.push(expiredAnn.id);

      const roleAnn = await callerAdmin.superAdmin.upsertAnnouncement({
        titleAr: `إعلان خاص بالمديرين ${suffix}`,
        bodyAr: "تذكير بمراجعة تقارير التقويم الذاتي.",
        severity: "info",
        targetRoles: ["principal"],
        startsAt: pastStart,
        endsAt: futureEnd,
        isActive: true,
      });
      createdAnnouncementIds.push(roleAnn.id);

      // Major 3 regression (MySQL): toggling isActive without targetRoles preserves ["principal"]
      const toggledOffRoleAnn = await callerAdmin.superAdmin.upsertAnnouncement({
        id: roleAnn.id,
        titleAr: roleAnn.titleAr,
        bodyAr: roleAnn.bodyAr,
        severity: roleAnn.severity,
        isActive: false,
      });
      expect(toggledOffRoleAnn.targetRoles).toEqual(["principal"]);
      expect(toggledOffRoleAnn.isActive).toBe(false);

      const toggledOnRoleAnn = await callerAdmin.superAdmin.upsertAnnouncement({
        id: roleAnn.id,
        titleAr: roleAnn.titleAr,
        bodyAr: roleAnn.bodyAr,
        severity: roleAnn.severity,
        isActive: true,
      });
      expect(toggledOnRoleAnn.targetRoles).toEqual(["principal"]);
      expect(toggledOnRoleAnn.isActive).toBe(true);

      // Invalid window rejected
      await expect(
        callerAdmin.superAdmin.upsertAnnouncement({
          titleAr: "نافذة غير صالحة",
          bodyAr: "تاريخ الانتهاء قبل البداية.",
          severity: "warning",
          startsAt: futureEnd,
          endsAt: pastStart,
          isActive: true,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      const activeForTeacher = await callerPublic.announcements.active({ role: "teacher" });
      expect(activeForTeacher.announcements.some(a => a.id === liveAnn.id)).toBe(true);
      expect(activeForTeacher.announcements.some(a => a.id === expiredAnn.id)).toBe(false);
      expect(activeForTeacher.announcements.some(a => a.id === roleAnn.id)).toBe(false);

      const activeForPrincipal = await callerPublic.announcements.active({ role: "principal" });
      expect(activeForPrincipal.announcements.some(a => a.id === roleAnn.id)).toBe(true);

      // Overview reflects live MySQL counts
      const overview = await callerAdmin.superAdmin.overview();
      expect(overview.storageMode).toBe("mysql");
      expect(overview.usersCount).toBeGreaterThanOrEqual(3);
      expect(overview.organizationsCount).toBeGreaterThanOrEqual(2);
      expect(overview.workItemsCount).toBeGreaterThanOrEqual(14);
      expect(overview.openTicketsCount).toBeGreaterThanOrEqual(1);
      expect(overview.activeFeatureFlagsCount).toBeGreaterThanOrEqual(1);
      expect(overview.activeAnnouncementsCount).toBeGreaterThanOrEqual(2);
    } finally {
      if (createdTicketIds.length > 0) {
        await db.delete(supportTickets).where(inArray(supportTickets.id, createdTicketIds));
      }
      if (createdFlagKeys.length > 0) {
        await db.delete(featureFlags).where(inArray(featureFlags.flagKey, createdFlagKeys));
      }
      if (createdAnnouncementIds.length > 0) {
        await db
          .delete(saasAnnouncements)
          .where(inArray(saasAnnouncements.id, createdAnnouncementIds));
      }
      if (createdWorkItemIds.length > 0) {
        await db.delete(workItems).where(inArray(workItems.id, createdWorkItemIds));
      }
      if (createdOrgIds.length > 0) {
        await db
          .delete(memberships)
          .where(inArray(memberships.organizationId, createdOrgIds));
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds));
      }
      if (createdUserIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    }
  });

  it("passes check-live-wiring with server/v8-ops-router.ts live-reachable and 0 orphaned modules", () => {
    const wiring = runLiveWiringCheck();
    expect(wiring.ok).toBe(true);
    expect(wiring.orphaned).toHaveLength(0);
    const reachable = new Set(wiring.reachable.map((r: { file: string }) => r.file));
    expect(reachable.has("server/v8-ops-router.ts")).toBe(true);
  });
});

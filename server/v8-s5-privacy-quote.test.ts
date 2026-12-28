import { randomUUID } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { authLocalCredentials } from "../drizzle/auth";
import { notifications } from "../drizzle/domain-core";
import { dataLifecycleRequests, schoolQuotes } from "../drizzle/privacy-quotes";
import { auditLogs, passwordResetTokens, userThemes, users } from "../drizzle/schema";
import { getPricingPlan, PRICING_PLANS_2026 } from "../shared/pricing-plans-2026";
import { hashStandalonePasswordAsync } from "./auth-standalone";
import { getDb } from "./db";
import { closeBrowser, renderHtmlToPdf } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import { appRouter } from "./routers";
import {
  buildSchoolQuoteHtml,
  computeSchoolQuoteAmounts,
  createSchoolQuoteRouter,
  generateQuoteVerifyCode12,
  generateSchoolQuoteNumber,
  isQuoteEligiblePlanId,
  listQuoteEligiblePlans,
  recommendQuotePlanForTeachers,
  schoolQuoteInputSchema,
  SCHOOL_QUOTE_VALIDITY_DAYS,
  type SchoolQuoteRecord,
} from "./school-quote";
import {
  ACCOUNT_DELETION_CONFIRM_PHRASE_AR,
  ACCOUNT_DELETION_GRACE_DAYS,
  buildExportArtifact,
  computeScheduledPurgeAt,
  daysUntilPurge,
  isOAuthSignInFresh,
  normalizeConfirmPhrase,
  PRIVACY_AUDIT_ACTIONS,
  PRIVACY_EXPORT_MAX_PER_HOUR,
  processDueAccountDeletions,
  redactSensitiveExportValue,
} from "./v8-privacy-router";

function makeCtx(user: { id: number; role?: "user" | "admin" } | null, ip = "10.55.0.1") {
  return {
    user: user
      ? ({ id: user.id, openId: `s5-${user.id}`, name: `مستخدم ${user.id}`, email: null, role: user.role ?? "user" } as never)
      : null,
    req: { ip, headers: { host: "localhost:3000" }, socket: { remoteAddress: ip } } as never,
    res: { clearCookie: vi.fn(), cookie: vi.fn(), setHeader: vi.fn() } as never,
  };
}

function countPdfPages(pdfBuf: Buffer): number {
  const txt = pdfBuf.toString("latin1");
  const m = /\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)/.exec(txt);
  if (m) return Number(m[1]);
  return (txt.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

function sampleQuoteRecord(overrides: Partial<SchoolQuoteRecord> = {}): SchoolQuoteRecord {
  const plan = getPricingPlan("school_full_ops_40");
  const issuedAt = new Date("2026-12-28T08:00:00Z");
  return {
    quoteNumber: "SQ-202612-ABCDEF",
    verifyCode12: "ABCD2345EFGH",
    schoolName: "ابتدائية الملك فهد",
    educationDepartment: "إدارة تعليم جدة",
    stage: "primary",
    studentCount: 620,
    teacherCount: 38,
    plan,
    amounts: computeSchoolQuoteAmounts(plan),
    contactName: "مدير المدرسة",
    issuedAt,
    validUntil: new Date(issuedAt.getTime() + SCHOOL_QUOTE_VALIDITY_DAYS * 86_400_000),
    ...overrides,
  };
}

// ─── Hermetic ────────────────────────────────────────────────────────────────

describe("v8.0-S5 PRIVACY — pure helpers", () => {
  it("redacts credential-like keys deeply and serializes dates", () => {
    const out = redactSensitiveExportValue({
      name: "أ. سارة",
      passwordHash: "x",
      nested: { idHash: "y", tokenValue: "z", ok: 1, signatureDataUrl: "data:..." },
      when: new Date("2026-01-01T00:00:00Z"),
      list: [{ apiKey: "k", keep: true }],
    }) as Record<string, any>;
    expect(out.passwordHash).toBeUndefined();
    expect(out.nested).toEqual({ ok: 1 });
    expect(out.when).toBe("2026-01-01T00:00:00.000Z");
    expect(out.list).toEqual([{ keep: true }]);
    expect(out.name).toBe("أ. سارة");
  });

  it("schedules purge exactly 30 days later and counts remaining days", () => {
    const t = new Date("2026-12-01T00:00:00Z");
    const purge = computeScheduledPurgeAt(t);
    expect(ACCOUNT_DELETION_GRACE_DAYS).toBe(30);
    expect(purge.toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(daysUntilPurge(purge, t)).toBe(30);
    expect(daysUntilPurge(purge, new Date("2027-02-01T00:00:00Z"))).toBe(0);
  });

  it("normalizes the confirmation phrase (tashkeel/tatweel/spaces) but keeps it exact", () => {
    expect(normalizeConfirmPhrase("  حَذْف   حسـابي ")).toBe(ACCOUNT_DELETION_CONFIRM_PHRASE_AR);
    expect(normalizeConfirmPhrase("حذف")).not.toBe(ACCOUNT_DELETION_CONFIRM_PHRASE_AR);
  });

  it("treats OAuth sign-in as fresh only within 15 minutes", () => {
    const now = new Date("2026-12-28T10:00:00Z");
    expect(isOAuthSignInFresh(new Date("2026-12-28T09:50:00Z"), now)).toBe(true);
    expect(isOAuthSignInFresh(new Date("2026-12-28T09:40:00Z"), now)).toBe(false);
    expect(isOAuthSignInFresh(null, now)).toBe(false);
  });

  it("builds a valid ZIP and JSON export artifact with sha256", async () => {
    const doc = {
      schema: "sers-pdpl-export/1" as const,
      generatedAt: "2026-12-28T00:00:00.000Z",
      subjectUserId: 7,
      legalBasisAr: "اختبار",
      sections: [{ key: "profile", titleAr: "الملف الشخصي", rowCount: 1, truncated: false, rows: [{ id: 7 }] }],
    };
    const zip = await buildExportArtifact(doc, "zip");
    expect(zip.mimeType).toBe("application/zip");
    expect(zip.sha256).toMatch(/^[0-9a-f]{64}$/);
    const loaded = await JSZip.loadAsync(Buffer.from(zip.base64, "base64"));
    expect(Object.keys(loaded.files)).toEqual(expect.arrayContaining(["sers-my-data.json", "sections/profile.json", "README-AR.txt"]));
    const json = await buildExportArtifact(doc, "json");
    expect(JSON.parse(Buffer.from(json.base64, "base64").toString("utf8")).subjectUserId).toBe(7);
  });

  it("rejects unauthenticated privacy calls", async () => {
    const caller = appRouter.createCaller(makeCtx(null));
    await expect(caller.privacy.overview()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.privacy.exportMyData({ format: "zip" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.privacy.cancelAccountDeletion({ requestId: 1 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("does not accept any target user id (strict input → no IDOR surface)", async () => {
    const caller = appRouter.createCaller(makeCtx({ id: 999_001 }));
    await expect(
      caller.privacy.exportMyData({ format: "zip", userId: 5 } as never),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("v8.0-S5 QUOTE — pricing, VAT and rendering", () => {
  it("uses only quote-eligible plans from the shared pricing source", () => {
    const ids = listQuoteEligiblePlans().map(p => p.id);
    expect(ids).toEqual(PRICING_PLANS_2026.filter(p => p.ctaKind === "quote").map(p => p.id));
    expect(ids.length).toBeGreaterThan(0);
    expect(isQuoteEligiblePlanId("pro")).toBe(false);
    expect(isQuoteEligiblePlanId("free")).toBe(false);
    expect(isQuoteEligiblePlanId("nope")).toBe(false);
  });

  it("splits VAT-inclusive prices halala-exact (15%)", () => {
    const a = computeSchoolQuoteAmounts(getPricingPlan("school_full_ops_40"));
    expect(a).toMatchObject({ totalHalalas: 149_500, netHalalas: 130_000, vatHalalas: 19_500 });
    for (const plan of listQuoteEligiblePlans()) {
      const x = computeSchoolQuoteAmounts(plan);
      expect(x.netHalalas + x.vatHalalas).toBe(plan.priceSar * 100);
      expect(Math.abs(x.vatHalalas - x.netHalalas * 0.15)).toBeLessThanOrEqual(1);
    }
  });

  it("recommends the smallest plan that covers the teacher count", () => {
    expect(recommendQuotePlanForTeachers(5)?.maxSeats).toBeGreaterThanOrEqual(5);
    expect(recommendQuotePlanForTeachers(60)?.id).toBe("school_full_ops_80");
    expect(recommendQuotePlanForTeachers(10_000)).toBeNull();
  });

  it("generates quote numbers and unambiguous 12-char verification codes", () => {
    expect(generateSchoolQuoteNumber(new Date("2026-12-28T00:00:00Z"))).toMatch(/^SQ-202612-[A-Z2-9]{6}$/);
    const codes = new Set(Array.from({ length: 200 }, () => generateQuoteVerifyCode12()));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
  });

  it("validates public input strictly (honeypot field allowed, HTML rejected, non-quote plan rejected)", () => {
    const base = { schoolName: "متوسطة الفيصلية", stage: "intermediate", studentCount: 400, teacherCount: 30, planId: "school_full_ops_40" };
    expect(schoolQuoteInputSchema.safeParse(base).success).toBe(true);
    expect(schoolQuoteInputSchema.safeParse({ ...base, schoolName: "<script>x</script>" }).success).toBe(false);
    expect(schoolQuoteInputSchema.safeParse({ ...base, planId: "pro" }).success).toBe(false);
    expect(schoolQuoteInputSchema.safeParse({ ...base, teacherCount: 0 }).success).toBe(false);
    expect(schoolQuoteInputSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });

  it("renders an Arabic RTL commercial quote with SERS header (zero Ministry letterhead), VAT breakdown, validity, quote number and QR verify", () => {
    const html = buildSchoolQuoteHtml(sampleQuoteRecord(), "https://sers.sa");
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain("منصة سيرس التقنية — SERS");
    expect(html).toContain("[يستكمله المالك: رقم السجل التجاري]");
    expect(html).not.toContain("وزارة التعليم");
    expect(html).not.toContain("المملكة العربية السعودية");
    expect(html).toContain("عرض سعر رسمي");
    expect(html).toContain("SQ-202612-ABCDEF");
    expect(html).toContain("1,495.00 ر.س");
    expect(html).toContain("1,300.00 ر.س");
    expect(html).toContain("195.00 ر.س");
    expect(html).toContain("ضريبة القيمة المضافة 15%");
    expect(html).toContain('class="sers-nowrap"');
    expect(html).toContain('<span dir="ltr" style="unicode-bidi:isolate">/legal/refund</span>');
    expect(html).toContain("2027-01-27");
    expect(html).toContain("ABCD-2345-EFGH");
    expect(html).toContain("https://sers.sa/school-quote/verify?code=ABCD2345EFGH");
    expect(html).not.toMatch(/قائد\s*(ة)?\s*مدرسة|إبلاس|إي بلس/);
  });

  it("produces a single-page A4 PDF through the shared renderer", async () => {
    const pdf = await renderHtmlToPdf(buildSchoolQuoteHtml(sampleQuoteRecord(), "https://sers.sa"), {
      format: "A4",
      printBackground: true,
    });
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(countPdfPages(pdf)).toBe(1);
    await closeBrowser();
  }, 60_000);
});

// ─── Live MySQL 8.4 (disposable QA/test DB only) ─────────────────────────────

function isDisposableLoopbackDb(): boolean {
  if (process.env.SERS_INTEGRATION !== "1" || !process.env.DATABASE_URL) return false;
  try {
    const url = new URL(process.env.DATABASE_URL);
    return ["127.0.0.1", "localhost"].includes(url.hostname) && ["/sers_qa", "/sers_test"].includes(url.pathname);
  } catch {
    return false;
  }
}

const mysqlSuite = isDisposableLoopbackDb() ? describe : describe.skip;

mysqlSuite("v8.0-S5 PRIVACY + QUOTE on live MySQL 8.4", () => {
  const userIds: number[] = [];
  const tag = `s5pq-${randomUUID().slice(0, 8)}`;
  let alice = 0, bob = 0, carol = 0, dave = 0, erin = 0;

  async function db() {
    return (await getDb())!;
  }

  async function makeUser(label: string, lastSignedIn = new Date()) {
    const [row] = await (await db()).insert(users).values({
      openId: `${tag}-${label}-${randomUUID().slice(0, 8)}`,
      name: `اختبار ${label}`,
      email: `${tag}-${label}@school.edu.sa`,
      lastSignedIn,
    });
    const id = Number(row.insertId);
    userIds.push(id);
    return id;
  }

  beforeAll(async () => {
    const d = await db();
    const [res] = await d.execute(`SELECT VERSION() AS v`);
    expect((res as any)[0].v).toMatch(/^8\.4\./);
    alice = await makeUser("alice");
    bob = await makeUser("bob");
    carol = await makeUser("carol", new Date(Date.now() - 2 * 60 * 60_000)); // stale OAuth sign-in
    dave = await makeUser("dave"); // password user
    erin = await makeUser("erin"); // purge target
    await d.insert(authLocalCredentials).values({
      userId: dave,
      emailNormalized: `${tag}-dave@school.edu.sa`,
      passwordHash: await hashStandalonePasswordAsync("Correct-Horse-9"),
    });
    await d.insert(notifications).values([
      { userId: alice, type: "test", dedupeKey: `${tag}-a1`, title: "إشعار أليس" },
      { userId: bob, type: "test", dedupeKey: `${tag}-b1`, title: "إشعار سري لبوب" },
    ]);
    await d.insert(userThemes).values({ userId: bob, name: "سمة بوب", themeData: { c: "#000" } });
  });

  afterAll(async () => {
    const d = await db();
    if (userIds.length) {
      await d.delete(auditLogs).where(inArray(auditLogs.actorUserId, userIds));
      await d.delete(schoolQuotes).where(inArray(schoolQuotes.requestedByUserId, userIds));
      await d.delete(userThemes).where(inArray(userThemes.userId, userIds));
      await d.delete(users).where(inArray(users.id, userIds));
    }
    await d.delete(schoolQuotes).where(like(schoolQuotes.schoolName, `${tag}%`));
  });

  it("exports ONLY the caller's own data (ZIP), excludes secrets, and audit-logs it", async () => {
    const result = await appRouter.createCaller(makeCtx({ id: alice }, "10.55.1.1")).privacy.exportMyData({ format: "zip" });
    const zip = await JSZip.loadAsync(Buffer.from(result.base64, "base64"));
    const doc = JSON.parse(await zip.file("sers-my-data.json")!.async("string"));
    expect(doc.subjectUserId).toBe(alice);
    const text = JSON.stringify(doc);
    expect(text).toContain("إشعار أليس");
    expect(text).not.toContain("إشعار سري لبوب");
    expect(text).not.toContain("سمة بوب");
    expect(text).not.toMatch(/passwordHash|idHash|signatureDataUrl/);
    const profile = doc.sections.find((s: any) => s.key === "profile").rows[0];
    expect(profile.id).toBe(alice);
    const logs = await (await db())
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.actorUserId, alice), eq(auditLogs.action, PRIVACY_AUDIT_ACTIONS.export)));
    expect(logs).toHaveLength(1);
  });

  it("enforces the durable hourly export window", async () => {
    const d = await db();
    await d.insert(auditLogs).values(
      Array.from({ length: PRIVACY_EXPORT_MAX_PER_HOUR }, () => ({
        actorUserId: bob,
        action: PRIVACY_AUDIT_ACTIONS.export,
        resourceType: "user",
        resourceId: String(bob),
      })),
    );
    await expect(
      appRouter.createCaller(makeCtx({ id: bob }, "10.55.1.2")).privacy.exportMyData({ format: "json" }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });

  it("requires the exact phrase and fresh re-auth, then creates one pending 30-day request", async () => {
    const aliceCaller = appRouter.createCaller(makeCtx({ id: alice }, "10.55.2.1"));
    await expect(aliceCaller.privacy.requestAccountDeletion({ confirmPhrase: "احذف" })).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      appRouter.createCaller(makeCtx({ id: carol }, "10.55.2.3")).privacy.requestAccountDeletion({ confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE_AR }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    const first = await aliceCaller.privacy.requestAccountDeletion({ confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE_AR, reasonCode: "other" });
    expect(first.created).toBe(true);
    expect(first.request.status).toBe("pending");
    expect(first.request.daysRemaining).toBe(30);
    expect(first.request.reAuthMethod).toBe("recent_sign_in");
    const second = await aliceCaller.privacy.requestAccountDeletion({ confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE_AR });
    expect(second.created).toBe(false);
    expect(second.request.id).toBe(first.request.id);

    const overview = await aliceCaller.privacy.overview();
    expect(overview.pendingDeletion?.id).toBe(first.request.id);
  });

  it("verifies the current password for local-credential accounts", async () => {
    const daveCaller = appRouter.createCaller(makeCtx({ id: dave }, "10.55.2.4"));
    await expect(daveCaller.privacy.requestAccountDeletion({ confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE_AR })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(daveCaller.privacy.requestAccountDeletion({ confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE_AR, password: "wrong-pass" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const ok = await daveCaller.privacy.requestAccountDeletion({ confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE_AR, password: "Correct-Horse-9" });
    expect(ok.request.reAuthMethod).toBe("password");
    const failed = await (await db())
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.actorUserId, dave), eq(auditLogs.action, PRIVACY_AUDIT_ACTIONS.deletionReauthFailed)));
    expect(failed.length).toBe(2);
  });

  it("IDOR: another user cannot see or cancel someone else's deletion request", async () => {
    const pending = await appRouter.createCaller(makeCtx({ id: alice }, "10.55.3.1")).privacy.overview();
    const aliceRequestId = pending.pendingDeletion!.id;
    const bobCaller = appRouter.createCaller(makeCtx({ id: bob }, "10.55.3.2"));
    await expect(bobCaller.privacy.cancelAccountDeletion({ requestId: aliceRequestId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(bobCaller.privacy.cancelAccountDeletion({ requestId: 2_000_000_000 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const bobView = await bobCaller.privacy.overview();
    expect(bobView.pendingDeletion).toBeNull();
    expect(bobView.history.map(h => h.id)).not.toContain(aliceRequestId);
    const [row] = await (await db()).select().from(dataLifecycleRequests).where(eq(dataLifecycleRequests.id, aliceRequestId));
    expect(row!.status).toBe("pending");
    expect(row!.userId).toBe(alice);
  });

  it("lets the owner cancel within the grace period (and re-request afterwards)", async () => {
    const aliceCaller = appRouter.createCaller(makeCtx({ id: alice }, "10.55.4.1"));
    const before = await aliceCaller.privacy.overview();
    const cancelled = await aliceCaller.privacy.cancelAccountDeletion({ requestId: before.pendingDeletion!.id });
    expect(cancelled.request.status).toBe("cancelled");
    await expect(aliceCaller.privacy.cancelAccountDeletion({ requestId: before.pendingDeletion!.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await aliceCaller.privacy.overview()).pendingDeletion).toBeNull();
  });

  it("purges (anonymizes) only accounts whose grace elapsed; idempotent; admin-only trigger", async () => {
    const d = await db();
    await d.insert(passwordResetTokens).values({
      userId: erin,
      tokenHash: `${tag}-${randomUUID()}`.padEnd(64, "0").slice(0, 64),
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    await appRouter.createCaller(makeCtx({ id: erin }, "10.55.5.1")).privacy.requestAccountDeletion({ confirmPhrase: ACCOUNT_DELETION_CONFIRM_PHRASE_AR });
    await expect(
      appRouter.createCaller(makeCtx({ id: erin }, "10.55.5.1")).privacy.adminProcessDuePurges(),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Nothing due yet.
    const notYet = await processDueAccountDeletions(d, new Date());
    expect(notYet.userIds).not.toContain(erin);

    const future = new Date(Date.now() + (ACCOUNT_DELETION_GRACE_DAYS + 1) * 86_400_000);
    const run = await processDueAccountDeletions(d, future, 200);
    expect(run.userIds).toContain(erin);
    expect(run.userIds).toContain(dave); // dave's pending request is also past due in the future clock
    const [erinRow] = await d.select().from(users).where(eq(users.id, erin));
    expect(erinRow!.email).toBeNull();
    expect(erinRow!.name).toBeNull();
    expect(erinRow!.openId).toMatch(/^deleted-/);
    const erinResetTokens = await d.select().from(passwordResetTokens).where(eq(passwordResetTokens.userId, erin));
    expect(erinResetTokens).toHaveLength(0);
    const daveCred = await d.select().from(authLocalCredentials).where(eq(authLocalCredentials.userId, dave));
    expect(daveCred).toHaveLength(0);
    const [aliceRow] = await d.select().from(users).where(eq(users.id, alice));
    expect(aliceRow!.email).not.toBeNull(); // cancelled request → untouched

    const again = await processDueAccountDeletions(d, future, 200);
    expect(again.userIds).not.toContain(erin);
  });

  it("issues a persisted public quote (rate-limited) and verifies it without exposing contact data", async () => {
    const renderPdf = vi.fn(async () => Buffer.from("%PDF-1.7 stub"));
    let clock = new Date();
    const quoteRouter = createSchoolQuoteRouter({
      renderPdf,
      now: () => clock,
      generateLimiter: createPublicOutputRateLimiter({ windowMs: 60_000, maxIpAttempts: 2, maxTokenAttempts: 2 }),
    });
    const anon = quoteRouter.createCaller(makeCtx(null, "10.55.6.1"));
    const input = {
      schoolName: `${tag} ثانوية الأمل`,
      stage: "secondary" as const,
      studentCount: 700,
      teacherCount: 45,
      planId: "school_full_ops_80",
      contactName: "مديرة المدرسة",
      contactEmail: "principal@school.edu.sa",
    };
    const issued = await anon.generate(input);
    expect(issued.quoteNumber).toMatch(/^SQ-\d{6}-/);
    expect(issued.totalSar).toBe(2300);
    expect(issued.netSar + issued.vatSar).toBeCloseTo(2300, 2);
    expect(renderPdf).toHaveBeenCalledTimes(1);
    const html = (renderPdf.mock.calls[0] as unknown as [string])[0];
    expect(html).toContain(issued.quoteNumber);

    const [row] = await (await db()).select().from(schoolQuotes).where(eq(schoolQuotes.quoteNumber, issued.quoteNumber));
    expect(row!.totalHalalas).toBe(230_000);
    expect(row!.vatHalalas + row!.netHalalas).toBe(230_000);
    expect(row!.requesterIpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.validUntil.getTime() - row!.issuedAt.getTime()).toBe(SCHOOL_QUOTE_VALIDITY_DAYS * 86_400_000);

    const verified = await anon.verify({ code: issued.verifyCodeDisplay });
    expect(verified.status).toBe("valid");
    expect(JSON.stringify(verified)).not.toMatch(/principal@|مديرة المدرسة|requesterIpHash/);

    await expect(anon.generate({ ...input, planId: "pro" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(anon.generate({ ...input, website: "http://spam" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(anon.generate(input)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });

    clock = new Date(Date.now() + (SCHOOL_QUOTE_VALIDITY_DAYS + 1) * 86_400_000);
    expect((await anon.verify({ code: issued.verifyCode12 })).status).toBe("expired");
    expect((await anon.verify({ code: "ZZZZZZZZZZZZ" })).status).toBe("not_found");
    expect((await anon.verify({ code: "bad" })).status).toBe("invalid_format");
  });

  it("links quotes to a signed-in requester and includes them only in that user's export", async () => {
    const quoteRouter = createSchoolQuoteRouter({ renderPdf: async () => Buffer.from("%PDF-1.7") });
    const issued = await quoteRouter.createCaller(makeCtx({ id: bob }, "10.55.7.1")).generate({
      schoolName: `${tag} ابتدائية النور`,
      stage: "primary",
      studentCount: 300,
      teacherCount: 8,
      planId: "school_leadership",
    });
    const d = await db();
    await d.delete(auditLogs).where(and(eq(auditLogs.actorUserId, bob), eq(auditLogs.action, PRIVACY_AUDIT_ACTIONS.export)));
    const bobExport = await appRouter.createCaller(makeCtx({ id: bob }, "10.55.7.2")).privacy.exportMyData({ format: "json" });
    expect(Buffer.from(bobExport.base64, "base64").toString("utf8")).toContain(issued.quoteNumber);
    await d.delete(auditLogs).where(and(eq(auditLogs.actorUserId, alice), eq(auditLogs.action, PRIVACY_AUDIT_ACTIONS.export)));
    const aliceExport = await appRouter.createCaller(makeCtx({ id: alice }, "10.55.7.3")).privacy.exportMyData({ format: "json" });
    expect(Buffer.from(aliceExport.base64, "base64").toString("utf8")).not.toContain(issued.quoteNumber);
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { TrpcContext } from "./_core/context";
import { appRouter } from "./root-router";
import {
  createDemoRouter,
  DemoSandboxStore,
  DEMO_MAX_NOTES,
  DEMO_SESSION_TTL_MS,
} from "./v8-demo-router";
import {
  DEMO_ORGANIZATION_ID,
  DEMO_ROLES,
  getDemoSnapshot,
  listDemoRoleProfiles,
} from "./v8-demo-data";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

function importSpecifiers(source: string): string[] {
  const out: string[] = [];
  const re = /(?:import|export)\s[^"']*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of source.matchAll(re)) out.push((m[1] ?? m[2] ?? m[3])!);
  return out;
}

const REAL_TENANT_USER = {
  id: 4242,
  openId: "real-tenant-open-id",
  name: "مستخدم حقيقي سري",
  email: "real.tenant.secret@school.example",
  role: "admin",
} as unknown as NonNullable<TrpcContext["user"]>;

function makeCtx(user: TrpcContext["user"] = null, ip = "203.0.113.7") {
  const cookieCalls: unknown[] = [];
  const res = {
    cookie: (...args: unknown[]) => { cookieCalls.push(args); },
    clearCookie: (...args: unknown[]) => { cookieCalls.push(args); },
    setHeader: (...args: unknown[]) => { cookieCalls.push(args); },
  };
  const ctx = { user, req: { ip, headers: {}, socket: { remoteAddress: ip } }, res } as unknown as TrpcContext;
  return { ctx, cookieCalls };
}

describe("v8.0-S5 live demo — static isolation contract", () => {
  const ALLOWED_ROUTER_IMPORTS = new Set([
    "node:crypto",
    "@trpc/server",
    "zod",
    "./_core/trpc",
    "./public-output-rate-limit",
    "./v8-demo-data",
  ]);

  it("demo router imports nothing that can reach the database or tenant services", () => {
    const specs = importSpecifiers(read("server/v8-demo-router.ts"));
    expect(specs.length).toBeGreaterThan(0);
    for (const spec of specs) expect(ALLOWED_ROUTER_IMPORTS.has(spec), `unexpected import ${spec}`).toBe(true);
  });

  it("demo dataset is a pure module with zero imports", () => {
    expect(importSpecifiers(read("server/v8-demo-data.ts"))).toEqual([]);
  });

  it("transitive helpers stay DB-free (rate limiter + trpc core)", () => {
    for (const rel of ["server/public-output-rate-limit.ts", "server/_core/trpc.ts"]) {
      const specs = importSpecifiers(read(rel));
      expect(specs.some(s => /(^|\/)db$|drizzle|mysql/.test(s)), `${rel} -> ${specs.join(",")}`).toBe(false);
    }
  });

  it("demo router never reads ctx.user (a real login cannot widen demo access)", () => {
    expect(read("server/v8-demo-router.ts")).not.toMatch(/ctx\.user|protectedProcedure|adminProcedure/);
  });

  it("copy is compliant: no «قائد مدرسة» and no banned brand mentions", () => {
    for (const rel of [
      "server/v8-demo-data.ts",
      "server/v8-demo-router.ts",
      "client/src/pages/LiveDemoPage.tsx",
      "client/src/components/tours/role-tours.ts",
      "client/src/components/tours/GuidedTour.tsx",
    ]) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/قائد\s*(ال)?مدرسة/);
      expect(src, rel).not.toMatch(/إبلاس|إي بلس/);
    }
  });
});

describe("v8.0-S5 live demo — runtime sandbox isolation", () => {
  it("serves only the fictional demo tenant even when a real user is logged in, and never sets cookies", async () => {
    const store = new DemoSandboxStore();
    const { ctx, cookieCalls } = makeCtx(REAL_TENANT_USER);
    const caller = createDemoRouter(store).createCaller(ctx);
    for (const role of DEMO_ROLES) {
      const view = await caller.start({ role });
      expect(view.organizationId).toBe(DEMO_ORGANIZATION_ID);
      expect(view.organizationId).toBeLessThan(1);
      expect(view.isFictional).toBe(true);
      expect(view.sandbox.ephemeral).toBe(true);
      const json = JSON.stringify(view);
      expect(json).not.toContain(REAL_TENANT_USER.email as string);
      expect(json).not.toContain("real-tenant-open-id");
      expect(json).not.toContain("4242");
    }
    expect(cookieCalls).toEqual([]);
  });

  it("one demo session can never read another session's ephemeral writes", async () => {
    const store = new DemoSandboxStore();
    const a = createDemoRouter(store).createCaller(makeCtx(null, "198.51.100.1").ctx);
    const b = createDemoRouter(store).createCaller(makeCtx(null, "198.51.100.2").ctx);
    const sa = await a.start({ role: "teacher" });
    const sb = await b.start({ role: "teacher" });
    expect(sa.sessionId).not.toBe(sb.sessionId);
    await a.addNote({ sessionId: sa.sessionId, text: "ملاحظة الجلسة أ" });
    await a.setTaskStatus({ sessionId: sa.sessionId, taskId: "demo-task-t2", status: "done" });
    const viewB = await b.session({ sessionId: sb.sessionId });
    expect(viewB.notes).toEqual([]);
    expect(viewB.tasks.find(t => t.id === "demo-task-t2")?.status).toBe("todo");
  });

  it("rejects guessed, malformed, or ended session ids", async () => {
    const store = new DemoSandboxStore();
    const caller = createDemoRouter(store).createCaller(makeCtx().ctx);
    await expect(caller.session({ sessionId: "1" })).rejects.toBeTruthy();
    await expect(caller.session({ sessionId: `demo_${"A".repeat(32)}` })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const s = await caller.start({ role: "principal" });
    expect(await caller.end({ sessionId: s.sessionId })).toEqual({ ended: true });
    await expect(caller.session({ sessionId: s.sessionId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("auto-purges sessions and their writes after the TTL", async () => {
    let now = 1_000_000;
    const store = new DemoSandboxStore(() => now);
    const caller = createDemoRouter(store).createCaller(makeCtx().ctx);
    const s = await caller.start({ role: "counselor" });
    await caller.addNote({ sessionId: s.sessionId, text: "مؤقت" });
    expect(store.size).toBe(1);
    now += DEMO_SESSION_TTL_MS + 1;
    expect(store.size).toBe(0);
    await expect(caller.session({ sessionId: s.sessionId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("ephemeral writes never mutate the seeded dataset and are bounded", async () => {
    const before = JSON.stringify(getDemoSnapshot("deputy"));
    const store = new DemoSandboxStore();
    const caller = createDemoRouter(store).createCaller(makeCtx().ctx);
    const s = await caller.start({ role: "deputy" });
    await caller.setTaskStatus({ sessionId: s.sessionId, taskId: "demo-task-d2", status: "done" });
    await expect(caller.setTaskStatus({ sessionId: s.sessionId, taskId: "demo-task-t1", status: "done" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    for (let i = 0; i < DEMO_MAX_NOTES; i++) await caller.addNote({ sessionId: s.sessionId, text: `ن${i}` });
    await expect(caller.addNote({ sessionId: s.sessionId, text: "زائدة" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(JSON.stringify(getDemoSnapshot("deputy"))).toBe(before);
    expect(Object.isFrozen(getDemoSnapshot("deputy").tasks)).toBe(true);
  });

  it("caps live sessions by evicting the oldest", async () => {
    const store = new DemoSandboxStore(Date.now, DEMO_SESSION_TTL_MS, 3);
    const ids = [0, 1, 2, 3].map(() => store.create("teacher").id);
    expect(store.size).toBe(3);
    expect(store.get(ids[0]!)).toBeNull();
    expect(store.get(ids[3]!)).not.toBeNull();
  });

  it("exposes the four required Arabic roles", () => {
    expect(listDemoRoleProfiles().map(p => p.labelAr)).toEqual(["معلم", "مدير المدرسة", "وكيل", "موجه طلابي"]);
  });

  it("end-to-end via appRouter: starting a demo session never grants auth or access to real tenant procedures", async () => {
    const { ctx, cookieCalls } = makeCtx(null, "198.51.100.77");
    const caller = appRouter.createCaller(ctx);
    const demoView = await caller.demo.start({ role: "principal" });
    expect(demoView.organizationId).toBe(DEMO_ORGANIZATION_ID);
    expect(demoView.isFictional).toBe(true);
    expect(cookieCalls).toEqual([]);
    expect(await caller.auth.me()).toBeNull();
    await expect(caller.portfolio.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.account.overview()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.domain.work.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await caller.demo.end({ sessionId: demoView.sessionId });
  });
});

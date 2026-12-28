import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LIVE_DEMO_ROLE_OPTIONS, nextDemoTaskStatus } from "../pages/LiveDemoPage";
import {
  resolveActiveWorkspaceNavId,
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
} from "../components/WorkspaceShell";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("v8.0-S5 — WorkspaceShell S5 aliases & M-08 tour mount", () => {
  it("highlights store nav on /pricing and /school-quote while keeping 7+3 nav exact", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);
    expect(resolveActiveWorkspaceNavId("/store")).toBe("store");
    expect(resolveActiveWorkspaceNavId("/pricing")).toBe("store");
    expect(resolveActiveWorkspaceNavId("/school-quote")).toBe("store");
    expect(resolveActiveWorkspaceNavId("/school-quote/verify")).toBe("store");
  });

  it("mounts GuidedTour and accessible «جولة سريعة» trigger in WorkspaceShell for signed-in users", () => {
    const src = read("client/src/components/WorkspaceShell.tsx");
    expect(src).toContain("<GuidedTour");
    expect(src).toContain('data-testid="workspace-tour-trigger"');
    expect(src).toContain("جولة سريعة");
    expect(src).toContain("isWorkspaceTourAutoEligibleRoute");
  });
});

describe("v8.0-S5 — /demo page contract", () => {
  it("offers the four required roles with compliant labels", () => {
    expect(LIVE_DEMO_ROLE_OPTIONS.map(o => o.labelAr)).toEqual(["معلم", "مدير المدرسة", "وكيل", "موجه طلابي"]);
  });

  it("cycles task status through the sandbox", () => {
    expect(nextDemoTaskStatus("todo")).toBe("in_progress");
    expect(nextDemoTaskStatus("in_progress")).toBe("done");
    expect(nextDemoTaskStatus("done")).toBe("todo");
  });

  it("shows a clear «نسخة تجريبية» banner, store CTA, and uses only the demo router", () => {
    const src = read("client/src/pages/LiveDemoPage.tsx");
    expect(src).toContain("نسخة تجريبية");
    expect(src).toContain('href="/store"');
    const trpcCalls = Array.from(src.matchAll(/trpc\.([a-zA-Z]+)\./g)).map(m => m[1]);
    expect(new Set(trpcCalls)).toEqual(new Set(["demo"]));
  });
});

describe("v8.0-S5 — dead/no-op button sweep", () => {
  it("login social buttons render only when OAuth is configured (no toast-only fallback)", () => {
    const src = read("client/src/pages/LoginPage.tsx");
    expect(src).toContain("trpc.auth.providers.useQuery");
    expect(src).toContain("oauthAvailable ? (");
    expect(src).not.toContain("غير مفعّل حالياً");
    expect(src).toContain("navigate('/demo')");
  });

  it("admin panels have no toast-only fake actions", () => {
    const users = read("client/src/components/admin/panels/UsersPanel.tsx");
    expect(users).not.toMatch(/onClick=\{\(\) => toast\.info/);
    expect(users).toContain('href="/account"');
    const sections = read("client/src/components/admin/panels/SectionsPanel.tsx");
    expect(sections).not.toContain("حذف البند المدمج غير متاح");
    expect(sections).not.toContain("حذف نوع مدمج غير متاح");
  });

  it("no routed page or component uses href=\"#\" or an empty onClick", () => {
    const files = [
      "client/src/pages/LiveDemoPage.tsx",
      "client/src/pages/LoginPage.tsx",
      "client/src/components/tours/GuidedTour.tsx",
      "client/src/components/admin/panels/UsersPanel.tsx",
      "client/src/components/admin/panels/SectionsPanel.tsx",
    ];
    for (const rel of files) {
      const src = read(rel);
      expect(src, rel).not.toMatch(/href=["{]"?#"?["}]/);
      expect(src, rel).not.toMatch(/onClick=\{\(\)\s*=>\s*\{\s*\}\}/);
    }
  });
});

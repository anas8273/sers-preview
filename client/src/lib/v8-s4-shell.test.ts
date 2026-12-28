import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  WORKSPACE_PRIMARY_NAV_7,
  WORKSPACE_UTILITY_NAV_3,
  isCommandPaletteBlockedRoute,
  resolveActiveWorkspaceNavId,
  shouldHideWorkspaceShell,
} from "../components/WorkspaceShell";
import { isPrivateWorkspacePath } from "../components/PrivateWorkspace";
import { normalizeArabicCommandQuery } from "../components/CommandPalette";

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

describe("Sprint v8.0-S4 Track C — Luxury Saudi RTL 7+3 WorkspaceShell, CommandPalette & Ops Routes", () => {
  it("defines exactly 7 primary workspaces and 3 utility footer destinations with exact Arabic labels & paths", () => {
    expect(WORKSPACE_PRIMARY_NAV_7).toHaveLength(7);
    expect(WORKSPACE_UTILITY_NAV_3).toHaveLength(3);

    expect(
      WORKSPACE_PRIMARY_NAV_7.map((item) => ({ label: item.label, path: item.path })),
    ).toEqual([
      { label: "الرئيسية", path: "/" },
      { label: "أعمالي وتقاريري", path: "/work" },
      { label: "النماذج والاستوديو", path: "/official-forms" },
      { label: "الشواهد والإنجاز", path: "/evidence" },
      { label: "المدرسة والتقويم", path: "/school-hub" },
      { label: "المراجعات والاعتمادات", path: "/reviews" },
      { label: "المتجر والباقات", path: "/store" },
    ]);

    expect(
      WORKSPACE_UTILITY_NAV_3.map((item) => ({ label: item.label, path: item.path })),
    ).toEqual([
      { label: "الإشعارات", path: "/notifications" },
      { label: "الحساب والمدرسة", path: "/account" },
      { label: "الحالة والدعم", path: "/status" },
    ]);
  });

  it("maps 25+ application routes and nested sub-routes cleanly to their parent 7+3 workspace", () => {
    const expectedMappings: Array<[string, string]> = [
      ["/", "home"],
      ["/?tab=recent", "home"],
      ["/work", "work"],
      ["/work/42", "work"],
      ["/work/42/report", "work"],
      ["/reports", "work"],
      ["/reports/assistant", "work"],
      ["/reports/legacy", "work"],
      ["/assistant", "work"],
      ["/audit-log", "work"],
      ["/official-forms", "official-forms"],
      ["/forms", "official-forms"],
      ["/forms/program-execution-report", "official-forms"],
      ["/studio", "official-forms"],
      ["/edu-tools", "official-forms"],
      ["/catalog", "official-forms"],
      ["/certificates", "official-forms"],
      ["/covers", "official-forms"],
      ["/treatment-plans", "official-forms"],
      ["/grade-analysis", "official-forms"],
      ["/exams", "official-forms"],
      ["/school-radio", "official-forms"],
      ["/smart-cv", "official-forms"],
      ["/section/12", "official-forms"],
      ["/discovery", "official-forms"],
      ["/evidence", "evidence"],
      ["/performance-evidence", "evidence"],
      ["/portfolio", "evidence"],
      ["/school-hub", "school-hub"],
      ["/self-evaluation", "school-hub"],
      ["/modules/leadership", "school-hub"],
      ["/modules/diagnostics", "school-hub"],
      ["/modules/specialist", "school-hub"],
      ["/modules/support", "school-hub"],
      ["/reviews", "reviews"],
      ["/reviews?reviewId=501", "reviews"],
      ["/store", "store"],
      ["/notifications", "notifications"],
      ["/account", "account"],
      ["/super-admin", "account"],
      ["/status", "status"],
    ];

    for (const [pathname, expectedId] of expectedMappings) {
      expect(resolveActiveWorkspaceNavId(pathname), `route ${pathname}`).toBe(expectedId);
    }
  });

  it("strictly blocks Ctrl+K CommandPalette on /exam/*, /shared-exam/*, and /online-exam/* routes", () => {
    const blockedRoutes = [
      "/exam/abc123",
      "/exam/session-99?student=1",
      "/shared-exam/token-42",
      "/shared-exam",
      "/online-exam/quiz-7",
      "/online-exam",
    ];
    for (const route of blockedRoutes) {
      expect(isCommandPaletteBlockedRoute(route), `must block ${route}`).toBe(true);
    }

    const allowedRoutes = [
      "/",
      "/exams",
      "/work",
      "/official-forms",
      "/status",
      "/super-admin",
      "/school-hub",
    ];
    for (const route of allowedRoutes) {
      expect(isCommandPaletteBlockedRoute(route), `must allow ${route}`).toBe(false);
    }
  });

  it("preserves public-route shell bypasses while keeping /status and /super-admin inside WorkspaceShell", () => {
    for (const hiddenRoute of [
      "/output/token123",
      "/verify",
      "/verify/A1B2C3D4E5F6",
      "/share/portfolio-token",
      "/shared-template/tpl-1",
      "/exam/exam-token",
      "/shared-exam/exam-token",
      "/login",
      "/register",
      "/reset-password",
      "/admin",
      "/admin/templates",
    ]) {
      expect(shouldHideWorkspaceShell(hiddenRoute), `shell hidden on ${hiddenRoute}`).toBe(true);
    }

    for (const shellRoute of [
      "/",
      "/work",
      "/official-forms",
      "/forms",
      "/evidence",
      "/school-hub",
      "/reviews",
      "/store",
      "/notifications",
      "/account",
      "/status",
      "/super-admin",
    ]) {
      expect(shouldHideWorkspaceShell(shellRoute), `shell shown on ${shellRoute}`).toBe(false);
    }
  });

  it("keeps /status and /official-forms non-blocking inside PrivateWorkspace so authenticated sessions never unmount", () => {
    expect(isPrivateWorkspacePath("/status")).toBe(false);
    expect(isPrivateWorkspacePath("/status/tickets")).toBe(false);
    expect(isPrivateWorkspacePath("/official-forms")).toBe(false);
    expect(isPrivateWorkspacePath("/official-forms/preview")).toBe(false);
    expect(isPrivateWorkspacePath("/work")).toBe(true);
    expect(isPrivateWorkspacePath("/super-admin")).toBe(true);

    const appSrc = readRepo("client/src/App.tsx");
    expect(appSrc).not.toContain("isPublicWorkspaceShellRoute");
  });

  it("normalizes Arabic command queries across Alef, Taa Marbuta, Alef Maqsura, diacritics, and Arabic-Indic digits", () => {
    expect(normalizeArabicCommandQuery("إقرارُ وَلِيّ أَمْر")).toBe("اقرار ولي امر");
    expect(normalizeArabicCommandQuery("الشهادة المدرسية ١٢٣")).toBe("الشهاده المدرسيه 123");
    expect(normalizeArabicCommandQuery("مُتَابَعَةُ مَستَوىٰ")).toBe("متابعه مستوي");
  });

  it("maintains exact App.tsx <-> manus-routes.json parity including /official-forms, /status, and /super-admin", () => {
    const appSrc = readRepo("client/src/App.tsx");
    const manifest = JSON.parse(readRepo("client/public/manus-routes.json")) as {
      routes: Array<{ path: string; title?: string }>;
    };

    const appRoutes = [...appSrc.matchAll(/<Route\s+path=\{\s*["']([^"']+)["']\s*\}/g)]
      .map((m) => m[1])
      .filter((p) => p !== "/404");

    expect(manifest.routes.map((r) => r.path)).toEqual(appRoutes);
    expect(appRoutes).toContain("/official-forms");
    expect(appRoutes).toContain("/status");
    expect(appRoutes).toContain("/super-admin");

    expect(appSrc).toContain("WorkspaceShell");
    expect(appSrc).toContain("CommandPalette");
    expect(appSrc).toContain("installPwaChunkRecovery");
    expect(appSrc).toContain('if (location.startsWith("/output/")) return null');
  });

  it("ensures high-contrast GitHub icon, ARIA combobox, targeting preservation, toggle toasts, and single #sers-sidebar deduplication", () => {
    const loginSrc = readRepo("client/src/pages/LoginPage.tsx");
    expect(loginSrc).toContain('w-5 h-5 fill-current text-white');
    expect(loginSrc).not.toContain('w-5 h-5 fill-current text-gray-800');

    const shellSrc = readRepo("client/src/components/WorkspaceShell.tsx");
    expect(shellSrc).toContain("data-legacy-sers-sidebar");
    expect(shellSrc).toContain('el.removeAttribute("id")');

    const paletteSrc = readRepo("client/src/components/CommandPalette.tsx");
    expect(paletteSrc).toContain("trpc.search.global.useQuery");
    expect(paletteSrc).toContain('role="combobox"');
    expect(paletteSrc).toContain("aria-expanded");
    expect(paletteSrc).toContain("isCommandPaletteBlockedRoute");
    expect(paletteSrc).toContain("200");

    const statusSrc = readRepo("client/src/pages/StatusSupportPage.tsx");
    expect(statusSrc).toContain("trpc.status.healthSummary.useQuery");
    expect(statusSrc).toContain("trpc.announcements.active.useQuery");
    expect(statusSrc).toContain("trpc.supportTickets.create.useMutation");
    expect(statusSrc).toContain("trpc.supportTickets.listMine.useQuery");

    const superAdminSrc = readRepo("client/src/pages/SuperAdminConsolePage.tsx");
    expect(superAdminSrc).toContain("trpc.superAdmin.listFeatureFlags.useQuery");
    expect(superAdminSrc).toContain("trpc.superAdmin.upsertFeatureFlag.useMutation");
    expect(superAdminSrc).toContain("trpc.superAdmin.listAnnouncements.useQuery");
    expect(superAdminSrc).toContain("trpc.superAdmin.upsertAnnouncement.useMutation");
    expect(superAdminSrc).toContain("trpc.supportTickets.adminList.useQuery");
    expect(superAdminSrc).toContain("trpc.supportTickets.adminUpdateStatus.useMutation");
    expect(superAdminSrc).toContain("super-admin-access-denied");
    expect(superAdminSrc).toContain("targetOrgIds: flag.targetOrgIds");
    expect(superAdminSrc).toContain("targetPlans: flag.targetPlans");
    expect(superAdminSrc).toContain("targetRoles: ann.targetRoles");
    expect(superAdminSrc).toContain("تم إيقاف الإعلان بنجاح");
    expect(superAdminSrc).toContain("تم تفعيل الإعلان بنجاح");
  });
});

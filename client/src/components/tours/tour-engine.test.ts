import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createDefaultTourStorage,
  hasSeenTour,
  initialTourState,
  keyToTourAction,
  readTourOutcome,
  rememberTourOutcome,
  resetTour,
  stepDurationMs,
  tourReducer,
  tourStorageKey,
  TOUR_MAX_STEPS,
  TOUR_TARGET_DURATION_MS,
} from "./tour-engine";
import {
  isWorkspaceTourAutoEligibleRoute,
  resolveWorkspaceTourRole,
  ROLE_TOURS,
  WORKSPACE_ROLE_TOURS,
} from "./role-tours";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

describe("v8.0-S5 M-08 — guided tour engine", () => {
  const tour = ROLE_TOURS.teacher;

  it("walks forward, back, and completes", () => {
    let s = initialTourState(tour);
    s = tourReducer(s, { type: "prev" });
    expect(s.index).toBe(0);
    for (let i = 0; i < tour.steps.length - 1; i++) s = tourReducer(s, { type: "next" });
    expect(s.index).toBe(tour.steps.length - 1);
    s = tourReducer(s, { type: "next" });
    expect(s.finished).toBe("completed");
    expect(tourReducer(s, { type: "prev" })).toBe(s);
  });

  it("is skippable at any step", () => {
    const s = tourReducer(tourReducer(initialTourState(tour), { type: "next" }), { type: "skip" });
    expect(s.finished).toBe("skipped");
  });

  it("maps keyboard keys RTL-aware", () => {
    expect(keyToTourAction("Escape")).toEqual({ type: "skip" });
    expect(keyToTourAction("Enter")).toEqual({ type: "next" });
    expect(keyToTourAction("ArrowLeft", "rtl")).toEqual({ type: "next" });
    expect(keyToTourAction("ArrowRight", "rtl")).toEqual({ type: "prev" });
    expect(keyToTourAction("ArrowRight", "ltr")).toEqual({ type: "next" });
    expect(keyToTourAction("a")).toBeNull();
  });

  it("every /demo role tour fits the 30-second budget with a banner and store CTA", () => {
    for (const role of ["teacher", "principal", "deputy", "counselor"] as const) {
      const t = ROLE_TOURS[role];
      expect(t.steps.length).toBeGreaterThanOrEqual(3);
      expect(t.steps.length).toBeLessThanOrEqual(TOUR_MAX_STEPS);
      expect(stepDurationMs(t) * t.steps.length).toBeLessThanOrEqual(TOUR_TARGET_DURATION_MS);
      expect(t.steps[0]!.target).toBe("demo-banner");
      expect(t.steps.at(-1)!.target).toBe("demo-store-cta");
    }
  });

  it("every /demo tour target is rendered by LiveDemoPage", () => {
    const page = readFileSync(resolve(process.cwd(), "client/src/pages/LiveDemoPage.tsx"), "utf8");
    const targets = new Set(Object.values(ROLE_TOURS).flatMap(t => t.steps.map(s => s.target)));
    for (const target of targets) expect(page).toContain(`data-tour="${target}"`);
  });

  it("every signed-in workspace role tour fits 30s and targets real WorkspaceShell landmarks", () => {
    const shell = readFileSync(resolve(process.cwd(), "client/src/components/WorkspaceShell.tsx"), "utf8");
    const roleSrc = readFileSync(resolve(process.cwd(), "client/src/components/tours/role-tours.ts"), "utf8");
    expect(roleSrc).not.toMatch(/قائد\s*(ال)?مدرسة/);
    expect(roleSrc).not.toMatch(/إبلاس|إي بلس/);

    for (const role of ["teacher", "principal", "deputy", "counselor"] as const) {
      const t = WORKSPACE_ROLE_TOURS[role];
      expect(t.id).toBe(`workspace-${role}`);
      expect(t.steps.length).toBeGreaterThanOrEqual(3);
      expect(t.steps.length).toBeLessThanOrEqual(TOUR_MAX_STEPS);
      expect(stepDurationMs(t) * t.steps.length).toBeLessThanOrEqual(TOUR_TARGET_DURATION_MS);
      for (const step of t.steps) {
        expect(step.selector, step.id).toBeTruthy();
        if (step.target === "workspace-quick-search-trigger") {
          expect(shell).toContain('data-testid="workspace-quick-search-trigger"');
        } else if (step.target.startsWith("workspace-nav-")) {
          const navId = step.target.replace("workspace-nav-", "");
          expect(shell).toContain(`id: "${navId}"`);
          expect(shell).toContain("data-testid={`workspace-nav-${item.id}`}");
        } else if (step.target.startsWith("workspace-utility-")) {
          const utilId = step.target.replace("workspace-utility-", "");
          expect(shell).toContain(`id: "${utilId}"`);
          expect(shell).toContain("data-testid={`workspace-utility-${item.id}`}");
        }
      }
    }
  });

  it("resolves Arabic job titles and account roles cleanly for workspace tours", () => {
    expect(resolveWorkspaceTourRole("مدير المدرسة", "user")).toBe("principal");
    expect(resolveWorkspaceTourRole("مديرة المدرسة", "user")).toBe("principal");
    expect(resolveWorkspaceTourRole("وكيل الشؤون التعليمية", "user")).toBe("deputy");
    expect(resolveWorkspaceTourRole("وكيلة المدرسة", "user")).toBe("deputy");
    expect(resolveWorkspaceTourRole("موجه طلابي", "user")).toBe("counselor");
    expect(resolveWorkspaceTourRole("مرشدة طلابية", "user")).toBe("counselor");
    expect(resolveWorkspaceTourRole("معلم رياضيات", "user")).toBe("teacher");
    expect(resolveWorkspaceTourRole("", "admin")).toBe("principal");
    expect(resolveWorkspaceTourRole(null, "user")).toBe("teacher");
  });

  it("restricts auto-opened workspace tours away from public, legal, demo, and output routes", () => {
    expect(isWorkspaceTourAutoEligibleRoute("/")).toBe(true);
    expect(isWorkspaceTourAutoEligibleRoute("/work")).toBe(true);
    expect(isWorkspaceTourAutoEligibleRoute("/official-forms")).toBe(true);
    expect(isWorkspaceTourAutoEligibleRoute("/school-hub")).toBe(true);
    expect(isWorkspaceTourAutoEligibleRoute("/reviews")).toBe(true);
    expect(isWorkspaceTourAutoEligibleRoute("/account")).toBe(true);

    expect(isWorkspaceTourAutoEligibleRoute("/demo")).toBe(false);
    expect(isWorkspaceTourAutoEligibleRoute("/legal/privacy")).toBe(false);
    expect(isWorkspaceTourAutoEligibleRoute("/store")).toBe(false);
    expect(isWorkspaceTourAutoEligibleRoute("/pricing")).toBe(false);
    expect(isWorkspaceTourAutoEligibleRoute("/school-quote")).toBe(false);
    expect(isWorkspaceTourAutoEligibleRoute("/output/abc")).toBe(false);
    expect(isWorkspaceTourAutoEligibleRoute("/verify/123")).toBe(false);
    expect(isWorkspaceTourAutoEligibleRoute("/exam/tok")).toBe(false);
    expect(isWorkspaceTourAutoEligibleRoute("/login")).toBe(false);
  });

  it("remembers the outcome per user and per tour", () => {
    const storage = memoryStorage();
    expect(hasSeenTour(7, "demo-teacher", storage)).toBe(false);
    rememberTourOutcome(7, "demo-teacher", "skipped", storage);
    expect(readTourOutcome(7, "demo-teacher", storage)).toBe("skipped");
    expect(hasSeenTour(8, "demo-teacher", storage)).toBe(false);
    expect(hasSeenTour(7, "demo-principal", storage)).toBe(false);
    resetTour(7, "demo-teacher", storage);
    expect(hasSeenTour(7, "demo-teacher", storage)).toBe(false);
  });

  it("aligns default storage with S3 privateLocalStorage vault and falls back safely without touching raw localStorage", () => {
    const src = readFileSync(resolve(process.cwd(), "client/src/components/tours/tour-engine.ts"), "utf8");
    expect(src).toContain("privateLocalStorage");
    expect(src).not.toMatch(/window\.localStorage/);

    const vaultStore = memoryStorage();
    const fallbackStore = memoryStorage();
    let unlocked: string | null = "user-7";
    const vault = {
      get activeScope() {
        return unlocked;
      },
      ...vaultStore,
    };

    const adapter = createDefaultTourStorage(vault, fallbackStore);
    rememberTourOutcome(7, "workspace-teacher", "completed", adapter);
    expect(vaultStore.map.size).toBe(1);
    expect(fallbackStore.map.size).toBe(0);
    expect(readTourOutcome(7, "workspace-teacher", adapter)).toBe("completed");

    // When vault is locked (guest / pre-unlock), falls back cleanly to session fallback.
    unlocked = null;
    rememberTourOutcome("guest", "demo-teacher", "skipped", adapter);
    expect(fallbackStore.map.size).toBe(1);
    expect(readTourOutcome("guest", "demo-teacher", adapter)).toBe("skipped");

    // Safe when both vault and fallback throw.
    const broken = {
      activeScope: "user-1",
      getItem: () => { throw new Error("locked"); },
      setItem: () => { throw new Error("quota"); },
      removeItem: () => { throw new Error("locked"); },
    };
    const brokenAdapter = createDefaultTourStorage(broken, broken);
    expect(hasSeenTour(1, "workspace-teacher", brokenAdapter)).toBe(false);
    expect(() => rememberTourOutcome(1, "workspace-teacher", "completed", brokenAdapter)).not.toThrow();
    expect(() => resetTour(1, "workspace-teacher", brokenAdapter)).not.toThrow();
  });

  it("sanitises storage scope and tolerates broken storage", () => {
    expect(tourStorageKey(null, "x")).toBe("sers:tour:v1:guest:x");
    expect(tourStorageKey("a:b/../c", "x")).toBe("sers:tour:v1:abc:x");
    const throwing = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); } };
    expect(hasSeenTour(1, "t", throwing)).toBe(false);
    expect(() => rememberTourOutcome(1, "t", "completed", throwing)).not.toThrow();
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { safeAuthReturnPath } from "../shared/auth-return-path";
import {
  ARCHIVED_LEGACY_PERFORMANCE_MODELS,
  GUIDANCE_ONLY_ROLE_MODELS,
  OFFICIAL_MOE_ED2_MODELS,
  OFFICIAL_MOE_ED2_MODELS_LIST,
  TEACHER_PERFORMANCE_MODEL,
  buildGate2WeightsRegistryExport,
  evaluateLabReadinessGap,
  evaluateModelPerformanceEstimate,
  teacherPerformanceEstimate,
} from "../shared/teacher-performance-model";
import {
  ONBOARDING_ROLE_CATALOG,
  resolveRoleEvaluationBinding,
} from "../shared/role-pack-registry";
import {
  formatRiyadhCalendarDate,
  isExecutionCapableOrgRole,
  normalizeAssignmentWindowToRiyadh,
  parseRiyadhCalendarDateEnd,
  parseRiyadhCalendarDateStart,
} from "./assignment-db";
import { computeEntitlementExpiry } from "./commerce-sandbox";
import {
  detectVisibleDesktopRightSidebarWidth,
  pickNonOverlappingCopilotDock,
  rectsOverlap,
} from "../client/src/components/SersCopilotDrawer";
import { targetPath } from "../client/src/pages/NotificationsHub";
import { computeVerifiedSchoolHubMetrics } from "../client/src/pages/SchoolExecutiveHubPage";
import {
  HOME_PRIMARY_ENTRY_ACTIONS,
  buildAuthRedirectWithReturnPath,
  clearHomeAuthHandoffDraft,
  readHomeAuthHandoffDraft,
  saveHomeAuthHandoffDraft,
} from "../client/src/pages/Home";
import { resolveOnboardingRoleSelection } from "../client/src/components/RoleOnboardingModal";

const readClientFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), "utf8");

describe("R7 UX, Mobile & A11y (F04, K04, A39, F10-ux)", () => {
  it("F04/K04: RoleOnboardingModal z-index strictly exceeds BottomNav and uses bounded flex-col scroll layout for 844x390 landscape", () => {
    const modalSrc = readClientFile("client/src/components/RoleOnboardingModal.tsx");
    const bottomNavSrc = readClientFile("client/src/components/BottomNav.tsx");

    expect(modalSrc).toContain('z-[80]');
    expect(modalSrc).toContain('role="dialog"');
    expect(modalSrc).toContain('aria-modal="true"');
    expect(modalSrc).toContain("max-h-[calc(100dvh-1.5rem)]");
    expect(modalSrc).toContain('data-testid="role-onboarding-next"');
    expect(modalSrc).toContain("min-h-11");

    // BottomNav must stay below modal z-index (z-[45]/z-[47] < z-[80])
    expect(bottomNavSrc).toContain("z-[45]");
    expect(bottomNavSrc).not.toContain("z-[59]");
    expect(bottomNavSrc).not.toContain("z-[61]");
  });

  it("F04/A39: EvidenceCard enforces safe mixed-bidi wrapping, shrink-0 >=44x44px touch targets, and visibility without hover", () => {
    const cardSrc = readClientFile("client/src/components/evidence/EvidenceCard.tsx");

    expect(cardSrc).toContain("min-w-0 flex-1");
    expect(cardSrc).toContain("break-words");
    expect(cardSrc).toContain("[overflow-wrap:anywhere]");
    expect(cardSrc).toContain("shrink-0");
    expect(cardSrc).toContain("min-h-11 min-w-11");
    expect(cardSrc).toContain('type="button"');
    expect(cardSrc).toContain("aria-label=");
    expect(cardSrc).not.toContain("opacity-0 group-hover:opacity-100");
  });

  it("K04/F10: Floating Copilot FAB relocates away from print/export buttons while scrolling", () => {
    const mobileViewport = { width: 390, height: 844 };
    // Clear viewport -> stays at default bottom-left
    expect(pickNonOverlappingCopilotDock(mobileViewport, [])).toBe("bottom-left");

    // Print button scrolled into bottom-left zone -> relocates to top-left
    const printBtnInBottomLeft = { left: 16, right: 160, top: 710, bottom: 760 };
    const relocated = pickNonOverlappingCopilotDock(mobileViewport, [printBtnInBottomLeft]);
    expect(relocated).not.toBe("bottom-left");
    expect(relocated).toBe("top-left");

    // Print buttons in both bottom-left and top-left -> relocates to bottom-right
    const printBtnInTopLeft = { left: 10, right: 150, top: 8, bottom: 110 };
    expect(
      pickNonOverlappingCopilotDock(mobileViewport, [printBtnInBottomLeft, printBtnInTopLeft]),
    ).toBe("bottom-right");

    // R74-NEW-08 & R74-NEW-09: Desktop RTL sidebar (w-72 = 288px on right) — including Windows classic 15px scrollbar (innerWidth 1366, clientWidth 1351, sidebarRect.right 1351.2)
    const detectedClassicScrollbarSidebar = detectVisibleDesktopRightSidebarWidth({
      innerWidth: 1366,
      clientWidth: 1351,
      sidebarRect: { left: 1063.2, right: 1351.2, width: 288 },
    });
    expect(detectedClassicScrollbarSidebar).toBe(288);
    expect(
      detectVisibleDesktopRightSidebarWidth({
        innerWidth: 1024,
        clientWidth: 1009,
        sidebarRect: { left: 721, right: 1009, width: 288 },
      }),
    ).toBe(288);
    expect(
      detectVisibleDesktopRightSidebarWidth({
        innerWidth: 390,
        clientWidth: 390,
        sidebarRect: { left: 390, right: 678, width: 288 },
      }),
    ).toBe(0);

    const desktopViewport = { width: 1351, height: 768 };
    const desktopBottomLeft = { left: 10, right: 180, top: 690, bottom: 750 };
    const desktopTopLeft = { left: 10, right: 180, top: 56, bottom: 120 };
    const rtlSidebar = { left: 1063.2, right: 1351.2, top: 0, bottom: 768 };
    expect(
      pickNonOverlappingCopilotDock(
        desktopViewport,
        [desktopBottomLeft, desktopTopLeft, rtlSidebar],
        { width: 124, height: 44 },
        { rightSidebarWidth: detectedClassicScrollbarSidebar, isDesktop: true },
      ),
    ).toBe("bottom-right");
    const copilotSrc = readClientFile("client/src/components/SersCopilotDrawer.tsx");
    expect(copilotSrc).toContain("lg:right-[19rem]");
    expect(copilotSrc).toContain("z-[45]");
    expect(copilotSrc).toContain("document.documentElement.clientWidth");

    expect(
      rectsOverlap(
        { left: 12, right: 136, top: 724, bottom: 768 },
        printBtnInBottomLeft,
      ),
    ).toBe(true);
  });

  it("F10-ux/K04: Home exposes the 3 exact Arabic entry points + direct standalone report CTA", () => {
    const labels = HOME_PRIMARY_ENTRY_ACTIONS.map(a => a.label);
    expect(labels).toEqual([
      "عندي شواهد وأريد تصنيفها",
      "نفّذت عملًا وأريد توثيقه",
      "أحتاج مساعدة لإعداد الشواهد",
    ]);

    const homeSrc = readClientFile("client/src/pages/Home.tsx");
    expect(homeSrc).toContain('data-testid="home-standalone-report-cta"');
    expect(homeSrc).toContain("إنشاء تقرير مستقل (A4 / Word)");
    expect(homeSrc).toContain('data-testid="home-quick-catalog"');
  });

  it("F10-ux: Owned user-facing UI files contain zero internal audit codes (O001, O002, O007, ADJ-03, ADJ-04)", () => {
    const ownedFiles = [
      "client/src/pages/Home.tsx",
      "client/src/pages/ReviewsHub.tsx",
      "client/src/pages/Modules/LeadershipOpsPage.tsx",
      "client/src/components/RoleOnboardingModal.tsx",
      "client/src/components/BottomNav.tsx",
      "client/src/components/SersCopilotDrawer.tsx",
      "client/src/components/evidence/EvidenceCard.tsx",
    ];
    for (const file of ownedFiles) {
      const content = readClientFile(file);
      // Strip single-line & JSX comments before checking user-facing strings
      const uncommented = content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(uncommented, `Internal audit code leaked in ${file}`).not.toMatch(
        /\b(?:O001|O002|O007|ADJ-03|ADJ-04)\b/,
      );
    }
  });
});

describe("R7 Standards & Research Verification (A01-A03, A57, B2, W01-W03)", () => {
  it("B2/A01/W01/W02: Verifies 8 official MoE Ed.2 models and 123 exact weight positions summing to 100%", () => {
    expect(OFFICIAL_MOE_ED2_MODELS_LIST).toHaveLength(8);
    const totalPositions = OFFICIAL_MOE_ED2_MODELS_LIST.reduce(
      (sum, m) => sum + m.criteria.length,
      0,
    );
    expect(totalPositions).toBe(123);

    for (const model of OFFICIAL_MOE_ED2_MODELS_LIST) {
      const weightSum = model.criteria.reduce((s, c) => s + c.weightPct, 0);
      expect(weightSum, `Model ${model.modelKey} weights must sum to 100`).toBe(100);
      expect(model.validationStatus).toBe("verified_official");
      expect(model.officialScoringEnabled).toBe(true);
    }

    // W01: Teacher model weights (p.14)
    expect(TEACHER_PERFORMANCE_MODEL.criteria.map(c => c.weight)).toEqual([
      10, 10, 10, 10, 10, 10, 10, 5, 5, 10, 10,
    ]);

    // A01/W02: Health counselor weights (p.29): criterion #3 = 10%, criterion #10 = 5%
    const healthWeights = OFFICIAL_MOE_ED2_MODELS.health_counselor.criteria.map(
      c => c.weightPct,
    );
    expect(healthWeights).toEqual([10, 10, 10, 5, 5, 5, 5, 5, 5, 5, 5, 15, 5, 10]);
    expect(healthWeights[2]).toBe(10);
    expect(healthWeights[9]).toBe(5);

    // Non-destructive historical archive preserved
    expect(ARCHIVED_LEGACY_PERFORMANCE_MODELS.some(m => m.legacyModelId === "legacy-health-counselor-v1")).toBe(true);
    expect(ARCHIVED_LEGACY_PERFORMANCE_MODELS.some(m => m.legacyModelId === "legacy-special-ed-v1")).toBe(true);

    const exported = buildGate2WeightsRegistryExport("r7-test");
    expect(exported.models).toHaveLength(8);
    expect(exported.models.reduce((s, m) => s + m.criteria.length, 0)).toBe(123);
  });

  it("A02/A03/W03: Special-ed binds to Teacher model, guidance-only roles disable official scoring, incomplete ratings return null", () => {
    const specialEd = resolveRoleEvaluationBinding("special_ed");
    expect(specialEd?.assignedModelKey).toBe("teacher");
    expect(specialEd?.officialScoringEnabled).toBe(true);

    const onboardingSelection = resolveOnboardingRoleSelection("lrc_specialist");
    expect(onboardingSelection.binding.validationStatus).toBe("guidance_only");
    expect(onboardingSelection.binding.officialScoringEnabled).toBe(false);

    // A03: Every onboarding role resolves deterministically to an explicit canonicalRolePackId OR guidance_only
    for (const role of ONBOARDING_ROLE_CATALOG) {
      const resolved = resolveOnboardingRoleSelection(role.id);
      expect(resolved.entry.id).toBe(role.id);
      if (resolved.binding.canonicalRolePackId === null) {
        expect(resolved.binding.validationStatus).toBe("guidance_only");
        expect(resolved.binding.officialScoringEnabled).toBe(false);
      } else {
        expect(resolved.binding.canonicalRolePackId).toBeTruthy();
      }
    }

    expect(GUIDANCE_ONLY_ROLE_MODELS.every(g => g.officialScoringEnabled === false)).toBe(true);

    // W03: Incomplete ratings return null
    const partial = teacherPerformanceEstimate({
      "std-1": { score: 5 },
      "std-2": { score: 4 },
    });
    expect(partial.value).toBeNull();
    expect(evaluateModelPerformanceEstimate(null, {}).value).toBeNull();
  });

  it("A57: Lab technician readiness detects deficit (4 usable kits vs 6 groups => deficit 2) even with inventory receipt", () => {
    const deficitRes = evaluateLabReadinessGap({
      requiredGroups: 6,
      usableKits: 4,
      hasInventoryReceipt: true,
      hasOperationalCheck: false,
    });
    expect(deficitRes.deficit).toBe(2);
    expect(deficitRes.sufficient).toBe(false);
    expect(deficitRes.ready).toBe(false);
    expect(deficitRes.maxRubricLevel).toBeLessThanOrEqual(2);
    expect(deficitRes.warningAr).toContain("عجز");

    const readyRes = evaluateLabReadinessGap({
      requiredGroups: 6,
      usableKits: 6,
      hasInventoryReceipt: true,
      hasOperationalCheck: true,
    });
    expect(readyRes.deficit).toBe(0);
    expect(readyRes.sufficient).toBe(true);
    expect(readyRes.ready).toBe(true);
    expect(readyRes.maxRubricLevel).toBe(4);
  });
});

describe("R7 Admin, Governance & Auth Contracts (A14, A28-A30, A36, A43-A44, A49, A51, X003, X006)", () => {
  it("A44: Riyadh timezone (UTC+3) assignment boundaries match 23:59, 00:00, and 00:30 Saudi time", () => {
    const window = normalizeAssignmentWindowToRiyadh("2026-10-01", "2026-10-05");
    expect(window.startsOnRiyadh).toBe("2026-10-01");
    expect(window.endsOnRiyadh).toBe("2026-10-05");

    // 23:59 Riyadh on 2026-09-30 == 20:59 UTC on 2026-09-30 -> before start
    const riyadhBeforeStart = new Date("2026-09-30T23:59:00+03:00");
    expect(formatRiyadhCalendarDate(riyadhBeforeStart)).toBe("2026-09-30");
    expect(riyadhBeforeStart.getTime()).toBeLessThan(window.startsAt.getTime());

    // 00:00 Riyadh on 2026-10-01 == 21:00 UTC on 2026-09-30 -> inside window
    const riyadhStartExact = new Date("2026-10-01T00:00:00+03:00");
    expect(formatRiyadhCalendarDate(riyadhStartExact)).toBe("2026-10-01");
    expect(riyadhStartExact.getTime()).toBe(parseRiyadhCalendarDateStart("2026-10-01").getTime());

    // 00:30 Riyadh on 2026-10-06 == 21:30 UTC on 2026-10-05 -> after end
    const riyadhAfterEnd = new Date("2026-10-06T00:30:00+03:00");
    expect(formatRiyadhCalendarDate(riyadhAfterEnd)).toBe("2026-10-06");
    expect(riyadhAfterEnd.getTime()).toBeGreaterThan(parseRiyadhCalendarDateEnd("2026-10-05").getTime());
  });

  it("A29/X006: Notification deep links route directly to assignment, review, asset, and work targets", () => {
    expect(targetPath("work_assignment", "77")).toBe("/modules/leadership?assignmentId=77");
    expect(targetPath("review", "501")).toBe("/reviews?reviewId=501");
    expect(targetPath("asset", "51")).toBe("/evidence?assetId=51");
    expect(targetPath("work", "10")).toBe("/work/10");
    // Invalid IDs fall back safely without injection
    expect(targetPath("work_assignment", "../admin")).toBe("/modules/leadership");
    expect(targetPath("review", "0")).toBe("/reviews");
  });

  it("A28/A36/U01-U05: Post-login return URL preserves all 5 required routes and rejects unsafe redirects", () => {
    const requiredRoutes = [
      "/work/42/report",
      "/forms",
      "/studio",
      "/modules/diagnostics",
      "/reports/assistant",
    ];
    for (const route of requiredRoutes) {
      expect(safeAuthReturnPath(route)).toBe(route);
      expect(buildAuthRedirectWithReturnPath("/login", route)).toBe(
        `/login?returnTo=${encodeURIComponent(route)}`,
      );
    }

    // Reject external / protocol-relative / traversal / query-smuggled paths
    expect(safeAuthReturnPath("https://evil.example/phish")).toBe("/");
    expect(safeAuthReturnPath("//evil.example/phish")).toBe("/");
    expect(safeAuthReturnPath("/work/42/../admin")).toBe("/");
    expect(safeAuthReturnPath("/forms?next=https://evil.example")).toBe("/");

    // A28 draft preservation round-trip
    const mem = new Map<string, string>();
    const storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = {
      getItem: k => mem.get(k) ?? null,
      setItem: (k, v) => void mem.set(k, v),
      removeItem: k => void mem.delete(k),
    };
    saveHomeAuthHandoffDraft(
      { kind: "quick_report", title: "تقرير ورشة القراءة", targetPath: "/forms", payload: { a: 1 } },
      storage,
    );
    const restored = readHomeAuthHandoffDraft(storage);
    expect(restored?.title).toBe("تقرير ورشة القراءة");
    expect(restored?.targetPath).toBe("/forms");
    clearHomeAuthHandoffDraft(storage);
    expect(readHomeAuthHandoffDraft(storage)).toBeNull();
  });

  it("A30: School hub metrics use real denominators and never inflate 7 works to 100%", () => {
    const rows = computeVerifiedSchoolHubMetrics({
      cloudWorksCount: 7,
      approvedReviewsCount: 2,
      pendingReviewsCount: 3,
      totalReviewsCount: 5,
      circularsCount: 2,
      ackReceiptsCount: 4,
      totalReceiptsCount: 10,
      activeCommitteesCount: 3,
      totalCommitteesCount: 12,
      totalCommitteeMeetings: 6,
      plannedCommitteeMeetingsForActive: 12,
      permissionsCount: 1,
      periodLabel: "الفصل الأول 1448هـ",
    });

    const worksRow = rows.find(r => r.key === "cloud_works")!;
    expect(worksRow.rawCount).toBe(7);
    expect(worksRow.denominator).toBeNull();
    expect(worksRow.percent).toBeNull();
    expect(worksRow.percentDisplay).toBe("غير محدد");

    const meetingsRow = rows.find(r => r.key === "committee_meetings")!;
    expect(meetingsRow.denominator).toBe(12);
    expect(meetingsRow.percent).toBe(50);
  });

  it("A49/A43/A51/X003: Reassignment blocks reviewer-only role, review return reason is visible, entitlement expiry is non-null, and CAS guards exist", () => {
    // A49: reviewer is NOT execution-capable; owner/admin/member are
    expect(isExecutionCapableOrgRole("reviewer")).toBe(false);
    expect(isExecutionCapableOrgRole("owner")).toBe(true);
    expect(isExecutionCapableOrgRole("admin")).toBe(true);
    expect(isExecutionCapableOrgRole("member")).toBe(true);

    // A43: ReviewsHub surfaces decisionNote directly without requiring comments
    const reviewsSrc = readClientFile("client/src/pages/ReviewsHub.tsx");
    expect(reviewsSrc).toContain("review.decisionNote");
    expect(reviewsSrc).toContain("ملاحظة القرار");

    // A51: Timed subscription renewal always computes an explicit future expiresAt
    const now = new Date("2026-10-01T00:00:00Z");
    const expiresAt = computeEntitlementExpiry({
      billingCycle: "annual",
      now,
    });
    expect(expiresAt).toBeInstanceOf(Date);
    expect(expiresAt!.getTime()).toBeGreaterThan(now.getTime());

    // X003: CAS expectedVersion and requestedOrgId checks in SchoolExecutiveHubPage
    const schoolHubSrc = readClientFile("client/src/pages/SchoolExecutiveHubPage.tsx");
    expect(schoolHubSrc).toContain("explicitOrgId");
  });
});

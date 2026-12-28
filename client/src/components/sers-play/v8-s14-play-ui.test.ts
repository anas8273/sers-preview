import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  PHET_SIMULATIONS_CATALOG,
  PORTAL_PDPL_GUARD_BANNER_AR,
  SERS_PLAY_GAME_KINDS_6,
  SERS_PLAY_SAMPLE_DECKS,
  WHITEBOARD_LOCKED_ERROR_CODE,
  WHITEBOARD_PDPL_BLOCKED_CODE,
  type PublicFamilyPortalDto,
  type PublicStudentPortalDto,
} from "@shared/sers-play-contracts";
import { isPrivateWorkspacePath } from "../PrivateWorkspace";
import { shouldHideWorkspaceShell } from "../WorkspaceShell";
import { PlayableMiniGamesTab } from "./PlayableMiniGamesTab";
import { NafisFlipbookTab } from "./NafisFlipbookTab";
import { ClassroomWhiteboardTab } from "./ClassroomWhiteboardTab";
import { PhetLabsTab } from "./PhetLabsTab";
import { FamilyStudentPortalsTab } from "./FamilyStudentPortalsTab";
import { PlatformInfraByogTab } from "./PlatformInfraByogTab";
import { PublicFamilyStudentPortalView } from "../../pages/PublicFamilyStudentPortalPage";
import {
  countDeckItems,
  extractSersPlayError,
  formatS14Count,
  formatS14Number,
  isSafePhetIframeUrl,
} from "./sers-play-formatters";

// Classic JSX runtime safety in Node Vitest SSR
(globalThis as unknown as { React: typeof React }).React = React;

const repoRoot = resolve(process.cwd());
const readRepo = (relPath: string) => readFileSync(resolve(repoRoot, relPath), "utf8");

const S14_PLAY_UI_FILES = [
  "client/src/pages/SersPlayStudioPage.tsx",
  "client/src/pages/PublicWhiteboardPage.tsx",
  "client/src/pages/PublicFamilyStudentPortalPage.tsx",
  "client/src/components/sers-play/sers-play-formatters.ts",
  "client/src/components/sers-play/PlayableMiniGamesTab.tsx",
  "client/src/components/sers-play/NafisFlipbookTab.tsx",
  "client/src/components/sers-play/ClassroomWhiteboardTab.tsx",
  "client/src/components/sers-play/PhetLabsTab.tsx",
  "client/src/components/sers-play/FamilyStudentPortalsTab.tsx",
  "client/src/components/sers-play/PlatformInfraByogTab.tsx",
] as const;

const SAMPLE_FAMILY_DTO: PublicFamilyPortalDto = {
  portalKind: "family",
  schoolNameAr: "مدرسة الدرعية النموذجية",
  studentAliasCode: "STD-FAM-101",
  gradeAr: "السادس الابتدائي",
  sectionAr: "أ",
  labelAr: "متابعة الفصل الثاني",
  accessCount: 4,
  expiresAtIso: "2027-01-28T00:00:00.000Z",
  pdplNoticeAr: PORTAL_PDPL_GUARD_BANNER_AR,
  zeroDiagnosisVerified: true,
  safetyGuidanceBadges: [
    {
      badgeCategory: "hydration_reminder",
      badgeLabelAr: "تذكير وقائي عام بالترطيب والراحة",
      safeActionGuidanceAr: "توفير عبوة ماء باردة أثناء حصص النشاط الخارجي دون أي تفاصيل صحية.",
    },
  ],
  engagementSummary: {
    activeInteractiveDecksCount: 6,
    activeClubMembershipsCount: 2,
    positiveCareSupportCount: 5,
  },
  featuredDecks: [
    {
      id: 1,
      titleAr: "حزمة تحدي نافس الوطنية",
      subjectAr: "متعدد المجالات — نافس",
      gradeAr: "السادس الابتدائي",
      gameKind: "nafis_challenge",
      gameKindLabelAr: "تحدي اختبارات نافس الوطنية (KS-15)",
    },
  ],
};

const SAMPLE_STUDENT_DTO: PublicStudentPortalDto = {
  portalKind: "student",
  schoolNameAr: "مدرسة الدرعية النموذجية",
  studentAliasCode: "STD-STU-202",
  gradeAr: "الأول المتوسط",
  sectionAr: "ب",
  labelAr: "تحدي الأسبوع",
  accessCount: 7,
  expiresAtIso: "2027-01-28T00:00:00.000Z",
  pdplNoticeAr: PORTAL_PDPL_GUARD_BANNER_AR,
  zeroDiagnosisVerified: true,
  activeChallengeDecks: [
    {
      id: 2,
      titleAr: "سباق العلوم التفاعلي",
      subjectAr: "العلوم",
      gradeAr: "الأول المتوسط",
      gameKind: "quiz_race",
      gameKindLabelAr: "سباق الاختبار التفاعلي",
    },
  ],
  curatedPhetSimulations: PHET_SIMULATIONS_CATALOG.slice(0, 2).map((s) => ({
    id: s.id,
    titleAr: s.titleAr,
    subjectAr: s.subjectAr,
    embedUrl: s.embedUrl,
  })),
  motivationSummary: {
    availableDecksCount: 8,
    nafisDecksCount: 3,
    activeClubsCount: 2,
  },
};

describe("SERS v8.2-S14 — PLAY-UI Route Wiring, Security, Formatters & SSR Suite", () => {
  it("enforces private /teaching/play and public zero-login /p/board, /p/family, /p/student routes with zero sidebar chrome", () => {
    expect(isPrivateWorkspacePath("/teaching/play")).toBe(true);
    expect(isPrivateWorkspacePath("/teaching/play/decks")).toBe(true);
    expect(isPrivateWorkspacePath("/p/board/board-token-1234")).toBe(false);
    expect(isPrivateWorkspacePath("/p/family/family-token-123456")).toBe(false);
    expect(isPrivateWorkspacePath("/p/student/student-token-123456")).toBe(false);

    expect(shouldHideWorkspaceShell("/p/board/board-token-1234")).toBe(true);
    expect(shouldHideWorkspaceShell("/p/family/family-token-123456")).toBe(true);
    expect(shouldHideWorkspaceShell("/p/student/student-token-123456")).toBe(true);
    expect(shouldHideWorkspaceShell("/teaching/play")).toBe(false);

    const appSrc = readRepo("client/src/App.tsx");
    expect(appSrc).toContain('path={"/teaching/play"}');
    expect(appSrc).toContain('path={"/p/board/:token"}');
    expect(appSrc).toContain('path={"/p/family/:token"}');
    expect(appSrc).toContain('path={"/p/student/:token"}');
    expect(appSrc).toContain('location.startsWith("/p/")');

    const routesJson = readRepo("client/public/manus-routes.json");
    expect(routesJson).toContain('"/teaching/play"');
    expect(routesJson).toContain('"/p/board/:token"');
    expect(routesJson).toContain('"/p/family/:token"');
    expect(routesJson).toContain('"/p/student/:token"');

    const studioSrc = readRepo("client/src/pages/TeacherStudioPage.tsx");
    expect(studioSrc).toContain('href="/teaching/play"');
    expect(studioSrc).toContain("SERS-PLAY");
  });

  it("strictly validates PhET simulation iframe URLs against phet.colorado.edu origin and blocks spoofing", () => {
    for (const sim of PHET_SIMULATIONS_CATALOG) {
      expect(isSafePhetIframeUrl(sim.embedUrl)).toBe(true);
    }

    expect(
      isSafePhetIframeUrl("https://phet.colorado.edu.evil.example/sims/html/x/latest/x_ar.html"),
    ).toBe(false);
    expect(
      isSafePhetIframeUrl("http://phet.colorado.edu/sims/html/build-an-atom/latest/build-an-atom_ar.html"),
    ).toBe(false);
    expect(isSafePhetIframeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafePhetIframeUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(
      isSafePhetIframeUrl("https://phet.colorado.edu/sims/html/../secret/latest/x.html"),
    ).toBe(false);
    expect(isSafePhetIframeUrl("")).toBe(false);
  });

  it("formats Arabic/Western numerals, Arabic plurals, and classifies S14 errors (409 lock, PDPL, 404, 429)", () => {
    expect(formatS14Number(1448, "arabic_indic")).toBe("١٤٤٨");
    expect(formatS14Number(1448, "western")).toBe("1448");
    expect(formatS14Count(0, "deck", "arabic_indic")).toBe("لا توجد حقائب محفوظة");
    expect(formatS14Count(2, "board", "arabic_indic")).toBe("سبورتان");
    expect(countDeckItems(SERS_PLAY_SAMPLE_DECKS[0].payload)).toBeGreaterThan(10);

    const lockedErr = extractSersPlayError({
      message: `${WHITEBOARD_LOCKED_ERROR_CODE}: السبورة مقفلة`,
      data: { code: "CONFLICT", httpStatus: 409 },
    });
    expect(lockedErr.kind).toBe("whiteboard_locked_409");
    expect(lockedErr.httpStatus).toBe(409);

    const pdplErr = extractSersPlayError({
      message: `${WHITEBOARD_PDPL_BLOCKED_CODE}: محتوى تشخيصي مرفوض`,
      data: { code: "BAD_REQUEST", httpStatus: 400 },
    });
    expect(pdplErr.kind).toBe("whiteboard_pdpl_400");

    const notFoundErr = extractSersPlayError({
      message: "PORTAL_TOKEN_UNAVAILABLE",
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });
    expect(notFoundErr.kind).toBe("portal_unavailable_404");

    const rateErr = extractSersPlayError({
      message: "rate limited",
      data: { code: "TOO_MANY_REQUESTS", httpStatus: 429 },
    });
    expect(rateErr.kind).toBe("rate_limited_429");
  });

  it("renders Tab 1 (6 Games + SERS-Cards + Dual PPTX + D007) and Tab 2 (Nafis KS-15 + Flipbook) cleanly via SSR", () => {
    const tab1Html = renderToStaticMarkup(
      createElement(PlayableMiniGamesTab, {
        numeralMode: "arabic_indic",
        savedDecks: [
          {
            id: 10,
            organizationId: 1,
            titleAr: "سباق العلوم المحفوظ",
            subjectAr: "العلوم",
            gradeAr: "السادس الابتدائي",
            gameKind: "quiz_race",
            descriptionAr: "وصف اختباري",
            payload: SERS_PLAY_SAMPLE_DECKS[1].payload,
            linkedEvidenceId: 77,
            updatedAtIso: "2026-12-28T10:00:00.000Z",
          },
        ],
        activeOrgId: 1,
        onSaveDeck: async () => 10,
        onDeleteDeck: () => undefined,
        onExportDualPptx: () => undefined,
        onLinkEvidenceD007: () => undefined,
      }),
    );

    for (const kind of SERS_PLAY_GAME_KINDS_6) {
      expect(tab1Html).toContain(`game-kind-btn-${kind}`);
    }
    expect(tab1Html).toContain("توثيق كشاهد أداء D007");
    expect(tab1Html).toContain("PPTX");
    expect(tab1Html).toContain("سباق العلوم المحفوظ");

    const tab2Html = renderToStaticMarkup(
      createElement(NafisFlipbookTab, {
        numeralMode: "arabic_indic",
        activeOrgId: 1,
      }),
    );
    expect(tab2Html).toContain("تحدي الاختبارات الوطنية نافس");
    expect(tab2Html).toContain("الكتاب التفاعلي العربي");
    expect(tab2Html).toContain("الرياضيات");
    expect(tab2Html).toContain("العلوم");
    expect(tab2Html).toContain("القراءة والفهم القرائي");
  });

  it("renders Tab 3 (QR Whiteboard C-04), Tab 4 (PhET Labs), Tab 5 (Family/Student Portals) and Tab 6 (BYOG + S3 + PDF Queue) cleanly via SSR", () => {
    const tab3Html = renderToStaticMarkup(
      createElement(ClassroomWhiteboardTab, {
        numeralMode: "arabic_indic",
        activeOrgId: 1,
        whiteboards: [
          {
            id: 5,
            organizationId: 1,
            joinToken: "board-live-token-9988",
            publicPath: "/p/board/board-live-token-9988",
            titleAr: "سبورة مراجعة الطاقة",
            promptAr: "اذكر مثالًا على تحوّل الطاقة.",
            subjectAr: "العلوم",
            gradeAr: "السادس",
            isLocked: false,
            maxCards: 60,
            cards: [
              {
                id: "c1",
                studentAlias: "طالب ١",
                content: "تحول الطاقة الكهربائية إلى ضوئية في المصباح.",
                color: "emerald",
                createdAtIso: "2026-12-28T10:00:00.000Z",
              },
            ],
            createdAtIso: "2026-12-28T09:00:00.000Z",
          },
        ],
        onCreateWhiteboard: async () => 5,
        onToggleLock: () => undefined,
        onRefreshBoards: () => undefined,
      }),
    );
    expect(tab3Html).toContain("/p/board/board-live-token-9988");
    expect(tab3Html).toContain("data:image/");
    expect(tab3Html).toContain("قفل السبورة");
    expect(tab3Html).toContain("طالب ١");

    const tab4Html = renderToStaticMarkup(
      createElement(PhetLabsTab, {
        numeralMode: "arabic_indic",
      }),
    );
    expect(tab4Html).toContain("معامل PhET العربية");
    expect(tab4Html).toContain("circuit-construction-kit-dc");
    const phetSrc = readRepo("client/src/components/sers-play/PhetLabsTab.tsx");
    expect(phetSrc).toContain('sandbox="allow-scripts allow-same-origin"');

    const tab5Html = renderToStaticMarkup(
      createElement(FamilyStudentPortalsTab, {
        numeralMode: "arabic_indic",
        activeOrgId: 1,
        studentAliases: [{ id: 1, aliasCode: "STD-01", gradeAr: "السادس", sectionAr: "أ" }],
        tokens: [
          {
            id: 9,
            token: "family-tok-1234567890",
            publicPath: "/p/family/family-tok-1234567890",
            portalKind: "family",
            studentAliasId: 1,
            studentAliasCode: "STD-01",
            labelAr: "ولي أمر",
            isRevoked: false,
            accessCount: 3,
            expiresAtIso: "2027-01-20T00:00:00.000Z",
            createdAtIso: "2026-12-28T08:00:00.000Z",
          },
        ],
        onCreateToken: () => undefined,
        onRevokeToken: () => undefined,
      }),
    );
    expect(tab5Html).toContain("PDPL");
    expect(tab5Html).toContain("/p/family/family-tok-1234567890");
    expect(tab5Html).toContain("إبطال الرابط");

    const tab6Html = renderToStaticMarkup(
      createElement(PlatformInfraByogTab, {
        numeralMode: "arabic_indic",
        activeOrgId: 1,
        activeOrgName: "مدرسة الدرعية",
        scopeType: "user",
        onScopeTypeChange: () => undefined,
        storageStatus: {
          driver: "local_disk",
          region: "me-central2",
          endpointHost: "s3.me-central2.amazonaws.com",
          bucketConfigured: false,
          residencyLabelAr: "المملكة العربية السعودية — الدمام (me-central2)",
          encryptionStandard: "SigV4 + SHA-256",
          fallbackReasonAr: null,
        },
        pdfQueueStats: {
          active: 1,
          pending: 0,
          completed: 14,
          rejected: 0,
          timedOut: 0,
          maxConcurrent: 2,
          maxQueueSize: 24,
          timeoutMs: 25000,
          heapUsedMb: 120,
          rssMb: 240,
          healthStatus: "healthy",
        },
        byogStatus: {
          configured: true,
          isActive: true,
          scopeType: "user",
          organizationId: null,
          provider: "gemini",
          keyLast4Mask: "AIza••••9xQ2",
          label: "مفتاح المعلم",
          keyVersion: 1,
          updatedAt: "2026-12-28T10:00:00.000Z",
          revokedAt: null,
          canManageOrgScope: true,
        },
        onSaveByogKey: () => undefined,
        onRevokeByogKey: () => undefined,
        onRefreshTelemetry: () => undefined,
      }),
    );
    expect(tab6Html).toContain("AIza••••9xQ2");
    expect(tab6Html).toContain("me-central2");
    expect(tab6Html).toContain("O006");
    expect(tab6Html).toContain("Anti-OOM");
  });

  it("renders both standalone Family and Student Portals with prominent PDPL zero-diagnosis assurance", () => {
    const familyHtml = renderToStaticMarkup(
      createElement(PublicFamilyStudentPortalView, {
        portalKind: "family",
        familyData: SAMPLE_FAMILY_DTO,
        numeralMode: "arabic_indic",
        onNumeralModeChange: () => undefined,
      }),
    );
    expect(familyHtml).toContain("public-family-portal-page");
    expect(familyHtml).toContain("STD-FAM-101");
    expect(familyHtml).toContain("صفر تشخيص طبي");
    expect(familyHtml).toContain(PORTAL_PDPL_GUARD_BANNER_AR);

    const studentHtml = renderToStaticMarkup(
      createElement(PublicFamilyStudentPortalView, {
        portalKind: "student",
        studentData: SAMPLE_STUDENT_DTO,
        numeralMode: "arabic_indic",
        onNumeralModeChange: () => undefined,
      }),
    );
    expect(studentHtml).toContain("public-student-portal-page");
    expect(studentHtml).toContain("STD-STU-202");
    expect(studentHtml).toContain("معامل PhET التفاعلية");
    expect(studentHtml).toContain(PORTAL_PDPL_GUARD_BANNER_AR);
  });

  it("enforces all SERS v8.2-S14 locked hygiene, mobile-safe, dark-mode, and strict-DTO rules across every PLAY-UI file", () => {
    for (const relPath of S14_PLAY_UI_FILES) {
      const src = readRepo(relPath);
      expect(src, `${relPath} must not mention deprecated terms`).not.toMatch(
        /إبلاس|إي بلس|قائد مدرسة|قائدة مدرسة/,
      );
      expect(src, `${relPath} must not use raw localStorage or sessionStorage`).not.toMatch(
        /\blocalStorage\b|\bsessionStorage\b/,
      );
      expect(src, `${relPath} must not use unknown as Record casts`).not.toMatch(
        /unknown\s+as\s+Record\s*</,
      );
      expect(src, `${relPath} must not use raw browser alert/confirm/prompt`).not.toMatch(
        /\bwindow\.(alert|confirm|prompt)\s*\(/,
      );
      expect(src, `${relPath} must not contain glued و + Latin acronym`).not.toMatch(
        /و(?:PDF|PPTX|QR|SERS|BYOG|PhET|S3|Word|Excel)/,
      );
    }

    const playPageSrc = readRepo("client/src/pages/SersPlayStudioPage.tsx");
    expect(playPageSrc).toContain("pt-16");
    expect(playPageSrc).toContain("lg:pt-6");
    expect(playPageSrc).toContain("flex-col gap-4 md:flex-row");
    expect(playPageSrc).toContain("overflow-x-hidden");
    expect(playPageSrc).toContain("trpc.sersPlay.");
    expect(playPageSrc).toContain("trpc.platformInfra.");
    expect(playPageSrc).toContain("dark:bg-slate-950");
  });
});

import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberships, organizations, workItems } from "../drizzle/domain-core";
import {
  evidenceCaptureInbox,
  evidenceMultiStandardLinks,
} from "../drizzle/evidence-interlink";
import { auditLogs, users } from "../drizzle/schema";
import {
  schoolStudentAliases,
  studentSafetyBadges,
} from "../drizzle/school-health";
import {
  familyStudentPortalTokens,
  sersPlayDecks,
  sersPlayWhiteboards,
} from "../drizzle/sers-play";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import {
  buildFamilyOrStudentPortalPath,
  buildPublicWhiteboardPath,
  buildSersPlayD007EvidenceSummary,
  D007_EVIDENCE_STANDARD_CODE,
  FAMILY_STUDENT_PORTAL_KINDS,
  isAllowedPhetUrl,
  PHET_SIMULATIONS_CATALOG,
  sanitizeWhiteboardText,
  SERS_PLAY_GAME_KIND_META,
  SERS_PLAY_GAME_KINDS_6,
  SERS_PLAY_SAMPLE_DECKS,
  WHITEBOARD_LOCKED_ERROR_CODE,
  WHITEBOARD_PDPL_BLOCKED_CODE,
} from "../shared/sers-play-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import { resetSersPlayRateLimitersForTests } from "./v8-sers-play-router";

function makeAuthCtx(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}): TrpcContext {
  return {
    user: {
      id: user.id,
      openId: `s14-test-${user.id}`,
      name: user.name,
      email: `s14-${user.id}@sers.test`,
      role: user.role ?? "user",
      loginMethod: "standalone",
      signatureAssetId: null,
      signatureDataUrl: null,
      preferredVisualThemeId: null,
      preferredNumeralMode: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: {
      headers: {},
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function makePublicCtx(ip = "198.51.100.14"): TrpcContext {
  return {
    user: null,
    req: {
      headers: { "x-forwarded-for": ip },
      ip,
      socket: { remoteAddress: ip },
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function callSersPlayAuth(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}) {
  return appRouter.createCaller(makeAuthCtx(user)).sersPlay;
}

function callSersPlayPublic(ip = "198.51.100.14") {
  return appRouter.createCaller(makePublicCtx(ip)).sersPlay;
}

// ─── 1. Hermetic Contract, PhET Allowlist, XSS Sanitizer & Copy Guards ──────

describe("v8.2-S14 PLAY-PORTALS-API — Hermetic Contracts, PhET Allowlist & Sanitization", () => {
  it("exports all 6 canonical SERS-PLAY game kinds, Nafis KS-15 sample pack, and zero forbidden terms", () => {
    expect(SERS_PLAY_GAME_KINDS_6).toEqual([
      "quiz_race",
      "memory_match",
      "word_scramble",
      "true_false_sprint",
      "flashcards_srs",
      "nafis_challenge",
    ]);

    for (const kind of SERS_PLAY_GAME_KINDS_6) {
      expect(SERS_PLAY_GAME_KIND_META[kind].titleAr.length).toBeGreaterThan(4);
      expect(SERS_PLAY_SAMPLE_DECKS.some(d => d.gameKind === kind)).toBe(true);
    }

    const nafisPack = SERS_PLAY_SAMPLE_DECKS.find(
      d => d.gameKind === "nafis_challenge",
    );
    expect(nafisPack).toBeDefined();
    expect(nafisPack!.payload.questions.length).toBeGreaterThanOrEqual(9);
    const domains = new Set(
      nafisPack!.payload.questions.map(q => q.nafisDomain),
    );
    expect(domains).toEqual(new Set(["math", "science", "reading"]));
    expect(nafisPack!.payload.flipbookPages.length).toBeGreaterThanOrEqual(3);

    const serialized = JSON.stringify({
      SERS_PLAY_GAME_KIND_META,
      SERS_PLAY_SAMPLE_DECKS,
      PHET_SIMULATIONS_CATALOG,
      FAMILY_STUDENT_PORTAL_KINDS,
    });
    expect(serialized).not.toMatch(/إبلاس|اي بلس|إي بلس|قائد مدرسة/);
  });

  it("curates 12+ Arabic PhET HTML5 simulations and enforces strict phet.colorado.edu/sims/html allowlist", async () => {
    expect(PHET_SIMULATIONS_CATALOG.length).toBeGreaterThanOrEqual(12);
    for (const sim of PHET_SIMULATIONS_CATALOG) {
      expect(isAllowedPhetUrl(sim.embedUrl)).toBe(true);
      expect(sim.embedUrl.startsWith("https://phet.colorado.edu/sims/html/")).toBe(
        true,
      );
    }

    // Strict allowlist rejection tests
    expect(isAllowedPhetUrl("http://phet.colorado.edu/sims/html/build-an-atom/latest/build-an-atom_ar.html")).toBe(false);
    expect(isAllowedPhetUrl("https://phet.colorado.edu.evil.com/sims/html/build-an-atom/latest/build-an-atom_ar.html")).toBe(false);
    expect(isAllowedPhetUrl("https://phet.colorado.edu/sims/html/../../etc/passwd.html")).toBe(false);
    expect(isAllowedPhetUrl("https://phet.colorado.edu/sims/html/build-an-atom/latest/build-an-atom_ar.html?x=1")).toBe(false);
    expect(isAllowedPhetUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedPhetUrl("https://example.com/sims/html/test/latest/test.html")).toBe(false);

    const publicCatalog = await callSersPlayPublic().phet.listSimulations({
      subjectKey: "physics",
    });
    expect(publicCatalog.simulations.length).toBeGreaterThanOrEqual(4);
    expect(publicCatalog.simulations.every(s => s.subjectKey === "physics")).toBe(
      true,
    );
  });

  it("sanitizes whiteboard XSS payloads and builds deterministic D007 evidence summary & portal paths", () => {
    const cleaned = sanitizeWhiteboardText(
      `<script>alert('xss')</script><img src=x onerror=alert(1)> إجابة ممتازة javascript:void(0)`,
    );
    expect(cleaned).not.toContain("<script>");
    expect(cleaned).not.toContain("<img");
    expect(cleaned).not.toContain("javascript:");
    expect(cleaned).not.toContain("onerror=");
    expect(cleaned).toContain("إجابة ممتازة");

    expect(buildPublicWhiteboardPath("wb_abc")).toBe("/p/board/wb_abc");
    expect(buildFamilyOrStudentPortalPath("family", "fam_123")).toBe(
      "/p/family/fam_123",
    );
    expect(buildFamilyOrStudentPortalPath("student", "stu_123")).toBe(
      "/p/student/stu_123",
    );

    const d007 = buildSersPlayD007EvidenceSummary({
      deckTitleAr: "تحدي نافس",
      subjectAr: "العلوم",
      gradeAr: "السادس الابتدائي",
      gameKind: "nafis_challenge",
      itemCount: 9,
      participatingStudentsCount: 28,
    });
    expect(d007.standardCode).toBe(D007_EVIDENCE_STANDARD_CODE);
    expect(d007.suggestedStandardCodes).toContain("D007");
    expect(d007.summaryAr).toContain("28");
  });
});

// ─── 2. Live MySQL 8.4 (`sers_qa`) End-to-End Integration & Security Suite ───

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.2-S14 PLAY-PORTALS-API — Live MySQL 8.4 (sers_qa) End-to-End, Dual PPTX, D007, C-04 & PDPL Portals",
  () => {
    const suffix = randomUUID().slice(0, 8);
    let orgAId = 0;
    let orgBId = 0;
    let teacherAId = 0;
    let teacherBId = 0;
    let suspendedUserId = 0;
    let studentAliasAId = 0;
    let studentAliasBId = 0;

    beforeAll(async () => {
      resetSersPlayRateLimitersForTests();
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

      const [orgARes] = await db.insert(organizations).values({
        name: `مدرسة التميز التفاعلي أ ${suffix}`,
        status: "active",
      });
      orgAId = Number((orgARes as { insertId?: number }).insertId);

      const [orgBRes] = await db.insert(organizations).values({
        name: `مدرسة التميز التفاعلي ب ${suffix}`,
        status: "active",
      });
      orgBId = Number((orgBRes as { insertId?: number }).insertId);

      const [uARes] = await db.insert(users).values({
        openId: `s14-teacher-a-${suffix}`,
        name: "أ. سالم الحربي",
        email: `s14-a-${suffix}@sers.test`,
        role: "user",
      });
      teacherAId = Number((uARes as { insertId?: number }).insertId);

      const [uBRes] = await db.insert(users).values({
        openId: `s14-teacher-b-${suffix}`,
        name: "أ. فهد القحطاني",
        email: `s14-b-${suffix}@sers.test`,
        role: "user",
      });
      teacherBId = Number((uBRes as { insertId?: number }).insertId);

      const [uSRes] = await db.insert(users).values({
        openId: `s14-suspended-${suffix}`,
        name: "أ. مستخدم موقوف",
        email: `s14-susp-${suffix}@sers.test`,
        role: "user",
      });
      suspendedUserId = Number((uSRes as { insertId?: number }).insertId);

      await db.insert(memberships).values([
        {
          organizationId: orgAId,
          userId: teacherAId,
          role: "admin",
          status: "active",
        },
        {
          organizationId: orgBId,
          userId: teacherBId,
          role: "admin",
          status: "active",
        },
        {
          organizationId: orgAId,
          userId: suspendedUserId,
          role: "member",
          status: "suspended",
        },
      ]);

      const [stuARes] = await db.insert(schoolStudentAliases).values({
        organizationId: orgAId,
        aliasCode: `STU-S14-A-${suffix}`,
        grade: "الصف السادس الابتدائي",
        section: "أ",
        gender: "male",
        status: "active",
      });
      studentAliasAId = Number((stuARes as { insertId?: number }).insertId);

      const [stuBRes] = await db.insert(schoolStudentAliases).values({
        organizationId: orgBId,
        aliasCode: `STU-S14-B-${suffix}`,
        grade: "الصف الأول المتوسط",
        section: "ب",
        gender: "male",
        status: "active",
      });
      studentAliasBId = Number((stuBRes as { insertId?: number }).insertId);

      // Seed both a clean non-diagnostic badge AND a simulated bad row with a diagnosis word
      // to prove the Family Portal strips/sanitizes diagnosis leaks unconditionally.
      await db.insert(studentSafetyBadges).values([
        {
          organizationId: orgAId,
          studentAliasId: studentAliasAId,
          sourceModuleCode: "SCH-HEALTH",
          badgeCategory: "health_safety_alert",
          badgeLabelAr: "تنبيه سلامة صحي — راجع بطاقة الطوارئ لدى الموجه الصحي",
          safeActionGuidanceAr:
            "إتاحة شرب الماء والراحة الفورية عند الحاجة دون الإفصاح عن تفاصيل طبية.",
          peExemptionLevel: "none",
          isActive: true,
        },
        {
          organizationId: orgAId,
          studentAliasId: studentAliasAId,
          sourceModuleCode: "SCH-HEALTH",
          badgeCategory: "classroom_accommodation",
          badgeLabelAr: "تكييف صفي معتمد — راجع خطة الدعم لدى المختص",
          safeActionGuidanceAr: "تشخيص مسرّب بالخطأ: الربو والسكري والصرع",
          peExemptionLevel: "none",
          isActive: true,
        },
      ]);
    });

    afterAll(async () => {
      resetSersPlayRateLimitersForTests();
      const db = await getDb();
      if (!db) return;

      const orgIds = [orgAId, orgBId].filter(Boolean);
      const userIds = [teacherAId, teacherBId, suspendedUserId].filter(Boolean);

      if (orgIds.length > 0) {
        await db
          .delete(evidenceMultiStandardLinks)
          .where(inArray(evidenceMultiStandardLinks.organizationId, orgIds));
        await db
          .delete(evidenceCaptureInbox)
          .where(inArray(evidenceCaptureInbox.organizationId, orgIds));
        await db
          .delete(familyStudentPortalTokens)
          .where(inArray(familyStudentPortalTokens.organizationId, orgIds));
        await db
          .delete(sersPlayWhiteboards)
          .where(inArray(sersPlayWhiteboards.organizationId, orgIds));
        await db
          .delete(sersPlayDecks)
          .where(inArray(sersPlayDecks.organizationId, orgIds));
        await db
          .delete(studentSafetyBadges)
          .where(inArray(studentSafetyBadges.organizationId, orgIds));
        await db
          .delete(schoolStudentAliases)
          .where(inArray(schoolStudentAliases.organizationId, orgIds));
        await db
          .delete(workItems)
          .where(inArray(workItems.ownerOrganizationId, orgIds));
      }
      if (userIds.length > 0) {
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, userIds));
      }
      if (orgIds.length > 0) {
        await db
          .delete(memberships)
          .where(inArray(memberships.organizationId, orgIds));
        await db
          .delete(organizations)
          .where(inArray(organizations.id, orgIds));
      }
      if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
      }
    });

    it("supports full Decks CRUD, generates real Dual RTL PPTX (PK zip magic bytes + teacher notes slide), and links real D007 evidence", async () => {
      const apiA = callSersPlayAuth({ id: teacherAId, name: "أ. سالم الحربي" });
      const nafisSample = SERS_PLAY_SAMPLE_DECKS.find(
        s => s.gameKind === "nafis_challenge",
      )!;

      // 1. Create deck
      const created = await apiA.decks.save({
        organizationId: orgAId,
        titleAr: nafisSample.titleAr,
        subjectAr: nafisSample.subjectAr,
        gradeAr: nafisSample.gradeAr,
        gameKind: "nafis_challenge",
        descriptionAr: nafisSample.descriptionAr,
        payload: nafisSample.payload,
      });
      expect(created.deck.id).toBeGreaterThan(0);
      expect(created.deck.gameKind).toBe("nafis_challenge");
      expect(created.deck.itemCount).toBeGreaterThanOrEqual(10);

      // 2. List decks
      const listed = await apiA.decks.list({ organizationId: orgAId });
      expect(listed.decks.some(d => d.id === created.deck.id)).toBe(true);

      // 3. Export Dual PPTX with teacher-notes slide & verify real PK ZIP binary + XML
      const dualPptx = await apiA.decks.exportDualPptx({
        organizationId: orgAId,
        deckId: created.deck.id,
        orientation: "landscape",
        includeTeacherNotesSlide: true,
      });
      const buf = Buffer.from(dualPptx.base64, "base64");
      expect(buf[0]).toBe(0x50); // 'P'
      expect(buf[1]).toBe(0x4b); // 'K'
      expect(dualPptx.byteLength).toBe(buf.byteLength);
      expect(dualPptx.includesTeacherNotesSlide).toBe(true);
      expect(dualPptx.slideCount).toBeGreaterThanOrEqual(5);

      const zip = await JSZip.loadAsync(buf);
      expect(zip.file("ppt/slides/slide1.xml")).toBeTruthy();
      expect(zip.file("ppt/notesSlides/notesSlide1.xml")).toBeTruthy();

      // Compare slide count when teacher-notes slide is excluded
      const studentOnlyPptx = await apiA.decks.exportDualPptx({
        organizationId: orgAId,
        deckId: created.deck.id,
        orientation: "portrait",
        includeTeacherNotesSlide: false,
      });
      expect(studentOnlyPptx.slideCount).toBe(dualPptx.slideCount - 1);

      // 4. Link real D007 Evidence & verify persisted DB rows
      const linked = await apiA.decks.linkEvidenceD007({
        organizationId: orgAId,
        deckId: created.deck.id,
        participatingStudentsCount: 27,
        classroomSummaryAr: "تطبيق جولات تحدي نافس بنجاح وتفاعل مرتفع.",
      });
      expect(linked.ok).toBe(true);
      expect(linked.standardCode).toBe("D007");
      expect(linked.workItemId).toBeGreaterThan(0);
      expect(linked.inboxId).toBeGreaterThan(0);
      expect(linked.multiStandardLinkId).toBeGreaterThan(0);

      const db = (await getDb())!;
      const [linkRow] = await db
        .select()
        .from(evidenceMultiStandardLinks)
        .where(eq(evidenceMultiStandardLinks.id, linked.multiStandardLinkId))
        .limit(1);
      expect(linkRow?.standardCode).toBe("D007");
      expect(linkRow?.framework).toBe("moe_teacher_1447");

      // Idempotent re-link keeps same IDs without unique-constraint failure
      const relinked = await apiA.decks.linkEvidenceD007({
        organizationId: orgAId,
        deckId: created.deck.id,
        participatingStudentsCount: 30,
      });
      expect(relinked.workItemId).toBe(linked.workItemId);
      expect(relinked.multiStandardLinkId).toBe(linked.multiStandardLinkId);

      // 5. Delete deck
      const deleted = await apiA.decks.delete({
        organizationId: orgAId,
        deckId: created.deck.id,
      });
      expect(deleted.ok).toBe(true);
    });

    it("enforces C-04 QR Whiteboard public submit, XSS/PDPL sanitization, teacher lock 409 CONFLICT, and rate limiting", async () => {
      resetSersPlayRateLimitersForTests();
      const apiA = callSersPlayAuth({ id: teacherAId, name: "أ. سالم الحربي" });
      const pub = callSersPlayPublic("198.51.100.21");

      const { whiteboard } = await apiA.whiteboard.create({
        organizationId: orgAId,
        titleAr: "سبورة العصف الذهني — الطاقة المتجددة",
        promptAr: "اذكر مثالًا لمصدر طاقة متجددة في المملكة العربية السعودية",
        subjectAr: "العلوم",
        gradeAr: "السادس الابتدائي",
      });
      expect(whiteboard.joinToken.startsWith("wb_")).toBe(true);
      expect(whiteboard.publicPath).toBe(`/p/board/${whiteboard.joinToken}`);

      // Public read
      const initialPublic = await pub.whiteboard.getPublicBoard({
        joinToken: whiteboard.joinToken,
      });
      expect(initialPublic.whiteboard.isLocked).toBe(false);
      expect(initialPublic.whiteboard.cardCount).toBe(0);

      // Clean student submit with HTML/XSS payload stripped
      const submitOk = await pub.whiteboard.submitStudentCard({
        joinToken: whiteboard.joinToken,
        studentAlias: "<b>طالب-01</b>",
        content: "<script>alert(1)</script>الطاقة الشمسية في مشروع سكاكا",
        color: "emerald",
      });
      expect(submitOk.ok).toBe(true);
      expect(submitOk.card.studentAlias).toBe("طالب-01");
      expect(submitOk.card.content).toBe("الطاقة الشمسية في مشروع سكاكا");
      expect(submitOk.card.content).not.toContain("<script>");

      // PDPL diagnosis leak rejected on whiteboard
      await expect(
        pub.whiteboard.submitStudentCard({
          joinToken: whiteboard.joinToken,
          studentAlias: "طالب-02",
          content: "زميلي لديه الربو والسكري",
          color: "gold",
        }),
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: expect.stringContaining(WHITEBOARD_PDPL_BLOCKED_CODE),
      });

      // Saudi 10-digit National ID rejected on whiteboard
      await expect(
        pub.whiteboard.submitStudentCard({
          joinToken: whiteboard.joinToken,
          studentAlias: "طالب-03",
          content: "رقم هويتي 1098765432",
          color: "sky",
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // Teacher locks whiteboard -> public submission MUST return 409 CONFLICT
      const locked = await apiA.whiteboard.toggleLock({
        organizationId: orgAId,
        whiteboardId: whiteboard.id,
        isLocked: true,
      });
      expect(locked.whiteboard.isLocked).toBe(true);

      await expect(
        pub.whiteboard.submitStudentCard({
          joinToken: whiteboard.joinToken,
          studentAlias: "طالب-04",
          content: "طاقة الرياح في دومة الجندل",
          color: "amber",
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(WHITEBOARD_LOCKED_ERROR_CODE),
      });

      // Teacher unlocks whiteboard -> submission succeeds again
      await apiA.whiteboard.toggleLock({
        organizationId: orgAId,
        whiteboardId: whiteboard.id,
        isLocked: false,
      });
      const submitAfterUnlock = await pub.whiteboard.submitStudentCard({
        joinToken: whiteboard.joinToken,
        studentAlias: "طالب-04",
        content: "طاقة الرياح في دومة الجندل",
        color: "amber",
      });
      expect(submitAfterUnlock.totalCards).toBe(2);

      // Rate-limit enforcement on public whiteboard submit
      resetSersPlayRateLimitersForTests({
        whiteboardWriteMaxIp: 1,
        whiteboardWriteMaxToken: 1,
      });
      const ratePub = callSersPlayPublic("198.51.100.77");
      await ratePub.whiteboard.submitStudentCard({
        joinToken: whiteboard.joinToken,
        studentAlias: "طالب-05",
        content: "إجابة سريعة قبل الحد",
        color: "slate",
      });
      await expect(
        ratePub.whiteboard.submitStudentCard({
          joinToken: whiteboard.joinToken,
          studentAlias: "طالب-06",
          content: "إجابة تتجاوز الحد",
          color: "slate",
        }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      resetSersPlayRateLimitersForTests();
    });

    it("enforces Family & Student Portals PDPL zero-diagnosis, atomic accessCount + 1, kind mismatch, revocation, expiry & rate limit", async () => {
      resetSersPlayRateLimitersForTests();
      const apiA = callSersPlayAuth({ id: teacherAId, name: "أ. سالم الحربي" });
      const pub = callSersPlayPublic("198.51.100.33");

      // Create Family & Student tokens
      const famCreated = await apiA.portals.createToken({
        organizationId: orgAId,
        portalKind: "family",
        studentAliasId: studentAliasAId,
        expiresInDays: 30,
        labelAr: "رابط متابعة الفصل الثاني",
      });
      const stuCreated = await apiA.portals.createToken({
        organizationId: orgAId,
        portalKind: "student",
        studentAliasId: studentAliasAId,
        expiresInDays: 30,
        labelAr: "رابط تحدي نافس للطالب",
      });

      expect(famCreated.portalToken.publicPath).toBe(
        `/p/family/${famCreated.portalToken.token}`,
      );
      expect(stuCreated.portalToken.publicPath).toBe(
        `/p/student/${stuCreated.portalToken.token}`,
      );

      // 1. Atomic accessCount + 1 & strict PDPL zero-diagnosis on Family Portal
      const famView1 = await pub.portals.getPublicFamilyPortal({
        token: famCreated.portalToken.token,
      });
      expect(famView1.portalKind).toBe("family");
      expect(famView1.accessCount).toBe(1);
      expect(famView1.zeroDiagnosisVerified).toBe(true);
      expect(famView1.studentAliasCode).toBe(`STU-S14-A-${suffix}`);
      // Even though DB had a simulated diagnosis-leaking badge row, output MUST have ZERO diagnosis terms!
      expect(containsMedicalDiagnosisLeak(JSON.stringify(famView1))).toBe(false);
      expect(JSON.stringify(famView1)).not.toContain("الربو");
      expect(JSON.stringify(famView1)).not.toContain("السكري");

      const famView2 = await pub.portals.getPublicFamilyPortal({
        token: famCreated.portalToken.token,
      });
      expect(famView2.accessCount).toBe(2);

      // 2. Student Portal access & strict PhET URL allowlist
      const stuView1 = await pub.portals.getPublicStudentPortal({
        token: stuCreated.portalToken.token,
      });
      expect(stuView1.portalKind).toBe("student");
      expect(stuView1.accessCount).toBe(1);
      expect(stuView1.zeroDiagnosisVerified).toBe(true);
      expect(stuView1.curatedPhetSimulations.length).toBeGreaterThan(0);
      expect(
        stuView1.curatedPhetSimulations.every(s => isAllowedPhetUrl(s.embedUrl)),
      ).toBe(true);
      expect(containsMedicalDiagnosisLeak(JSON.stringify(stuView1))).toBe(false);

      // 3. Strict portalKind mismatch MUST return NOT_FOUND
      await expect(
        pub.portals.getPublicFamilyPortal({
          token: stuCreated.portalToken.token,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        pub.portals.getPublicStudentPortal({
          token: famCreated.portalToken.token,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // 4. Revocation MUST return NOT_FOUND
      await apiA.portals.revokeToken({
        organizationId: orgAId,
        tokenId: famCreated.portalToken.id,
      });
      await expect(
        pub.portals.getPublicFamilyPortal({
          token: famCreated.portalToken.token,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // 5. Expired token MUST return NOT_FOUND
      const db = (await getDb())!;
      const expiredToken = `stu_expired_${suffix}`;
      await db.insert(familyStudentPortalTokens).values({
        organizationId: orgAId,
        createdByUserId: teacherAId,
        studentAliasId: studentAliasAId,
        portalKind: "student",
        token: expiredToken,
        isRevoked: false,
        expiresAt: new Date(Date.now() - 60_000),
        accessCount: 0,
      });
      await expect(
        pub.portals.getPublicStudentPortal({ token: expiredToken }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // 6. Rate limiting on public portal endpoint
      resetSersPlayRateLimitersForTests({
        portalReadMaxIp: 1,
        portalReadMaxToken: 1,
      });
      const ratePub = callSersPlayPublic("198.51.100.88");
      await ratePub.portals.getPublicStudentPortal({
        token: stuCreated.portalToken.token,
      });
      await expect(
        ratePub.portals.getPublicStudentPortal({
          token: stuCreated.portalToken.token,
        }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
      resetSersPlayRateLimitersForTests();
    });

    it("blocks cross-org IDOR attacks and suspended org memberships across decks, whiteboards, and portals", async () => {
      const apiA = callSersPlayAuth({ id: teacherAId, name: "أ. سالم الحربي" });
      const apiB = callSersPlayAuth({ id: teacherBId, name: "أ. فهد القحطاني" });
      const apiSuspended = callSersPlayAuth({
        id: suspendedUserId,
        name: "أ. مستخدم موقوف",
      });

      const { deck: deckA } = await apiA.decks.save({
        organizationId: orgAId,
        titleAr: "حقيبة خاصة بالمدرسة أ",
        subjectAr: "الرياضيات",
        gradeAr: "الخامس الابتدائي",
        gameKind: "true_false_sprint",
        payload: SERS_PLAY_SAMPLE_DECKS.find(
          s => s.gameKind === "true_false_sprint",
        )!.payload,
      });

      const { whiteboard: wbA } = await apiA.whiteboard.create({
        organizationId: orgAId,
        titleAr: "سبورة خاصة بالمدرسة أ",
        promptAr: "اكتب مثالًا لعدد أولي",
      });

      const { portalToken: tokenA } = await apiA.portals.createToken({
        organizationId: orgAId,
        portalKind: "family",
        studentAliasId: studentAliasAId,
      });

      // Suspended member in Org A is strictly FORBIDDEN
      await expect(
        apiSuspended.decks.list({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // User B trying to access Org A directly is FORBIDDEN
      await expect(
        apiB.decks.list({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // User B passing their own orgBId with Org A's resource IDs MUST get NOT_FOUND (cross-org IDOR blocked!)
      await expect(
        apiB.decks.delete({ organizationId: orgBId, deckId: deckA.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        apiB.decks.exportDualPptx({
          organizationId: orgBId,
          deckId: deckA.id,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        apiB.decks.linkEvidenceD007({
          organizationId: orgBId,
          deckId: deckA.id,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        apiB.whiteboard.toggleLock({
          organizationId: orgBId,
          whiteboardId: wbA.id,
          isLocked: true,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        apiB.portals.createToken({
          organizationId: orgBId,
          portalKind: "family",
          studentAliasId: studentAliasAId, // Org A's student!
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        apiB.portals.revokeToken({
          organizationId: orgBId,
          tokenId: tokenA.id, // Org A's token!
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Ensure Org B can still issue tokens for its own studentAliasBId cleanly
      const tokenB = await apiB.portals.createToken({
        organizationId: orgBId,
        portalKind: "student",
        studentAliasId: studentAliasBId,
      });
      expect(tokenB.portalToken.studentAliasId).toBe(studentAliasBId);

      // Verify Org A's resources remain intact
      const db = (await getDb())!;
      const [stillThere] = await db
        .select({ id: sersPlayDecks.id })
        .from(sersPlayDecks)
        .where(
          and(
            eq(sersPlayDecks.id, deckA.id),
            eq(sersPlayDecks.organizationId, orgAId),
          ),
        )
        .limit(1);
      expect(stillThere?.id).toBe(deckA.id);
    });
  },
);

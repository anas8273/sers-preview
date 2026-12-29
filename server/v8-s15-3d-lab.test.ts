import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  assetStandardLinks,
  memberships,
  organizations,
  standardVersions,
  workAssetLinks,
  workItems,
} from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import {
  sers3dAssetAudits,
  sers3dScenes,
  sers3dSessions,
} from "../drizzle/v8-s15-3d-lab";
import {
  computeContextLossRecoveryPlan,
  getSers3dCatalogModelById,
  resolveAdaptive3dQualityTier,
  SERS_3D_CONTEXT_RECOVERY_SLA_MS,
  SERS_3D_DEFAULT_STANDARDS,
  SERS_3D_MAX_ASSET_BYTES,
  SERS_3D_MAX_TEXTURE_PX,
  SERS_3D_MAX_TRIANGLES,
  SERS_3D_MIN_EVIDENCE_DURATION_SECONDS,
  SERS_3D_MODELS_CATALOG,
  validateGlbAssetBudget,
} from "../shared/v8-s15-3d-lab-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import { buildSceneGuideHtml } from "./v8-s15-3d-lab-db";

function makeAuthCtx(user: {
  id: number;
  name: string;
  role?: "user" | "admin";
}): TrpcContext {
  return {
    user: {
      id: user.id,
      openId: `s15-test-${user.id}`,
      name: user.name,
      email: `s15-${user.id}@sers.test`,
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

function callLab3d(user: { id: number; name: string; role?: "user" | "admin" }) {
  return appRouter.createCaller(makeAuthCtx(user)).lab3d;
}

// ─── 1. Hermetic Contract, Budget Gate, Quality Tier & Commercial HTML Tests ──

describe("v8.3-S15 3D Lab — Hermetic Contracts, Asset Budget, Quality Tiers & Recovery SLA", () => {
  it("exposes all 8 Saudi K-12 catalog models within strict geometry/byte/texture budgets and zero banned terms", () => {
    expect(SERS_3D_MAX_ASSET_BYTES).toBe(4 * 1024 * 1024);
    expect(SERS_3D_MAX_TRIANGLES).toBe(50_000);
    expect(SERS_3D_MAX_TEXTURE_PX).toBe(1024);
    expect(SERS_3D_CONTEXT_RECOVERY_SLA_MS).toBe(300);
    expect(SERS_3D_MIN_EVIDENCE_DURATION_SECONDS).toBe(180);

    expect(SERS_3D_MODELS_CATALOG).toHaveLength(8);
    const expectedIds = [
      "cell-biology",
      "human-heart",
      "solar-system",
      "carbon-molecule",
      "volcano-layers",
      "geometric-solids",
      "electromagnet-circuit",
      "respiratory-lungs",
    ];
    expect(SERS_3D_MODELS_CATALOG.map((m) => m.id)).toEqual(expectedIds);

    for (const model of SERS_3D_MODELS_CATALOG) {
      expect(getSers3dCatalogModelById(model.id)?.id).toBe(model.id);
      expect(model.hotspots).toHaveLength(4);
      expect(model.exitTicketQuestions).toHaveLength(3);
      expect(model.estimatedTriangles).toBeLessThanOrEqual(24_000);
      expect(model.compressedBudgetBytes).toBeLessThanOrEqual(1_800_000);
      expect(model.maxTexturePx).toBeLessThanOrEqual(1024);
      expect(model.turntableAngles).toBe(12);
      expect(model.suggestedStandards).toEqual([...SERS_3D_DEFAULT_STANDARDS]);
      for (const q of model.exitTicketQuestions) {
        expect(q.optionsAr).toHaveLength(4);
        expect(q.correctIndex).toBeGreaterThanOrEqual(0);
        expect(q.correctIndex).toBeLessThan(4);
      }
    }

    const serializedCatalog = JSON.stringify(SERS_3D_MODELS_CATALOG);
    expect(serializedCatalog).not.toContain("قائد مدرسة");
    expect(serializedCatalog).not.toContain("قائدة مدرسة");
    expect(serializedCatalog).not.toContain("إبلاس");
    expect(serializedCatalog).not.toContain("إي بلس");
  });

  it("enforces GLB/glTF extension, magic bytes, 4MB, 50k triangles, 1024px texture, and warns on uncompressed", () => {
    const valid = validateGlbAssetBudget({
      fileName: "human-heart.glb",
      byteSize: 1_500_000,
      triangleCount: 18_600,
      maxTexturePx: 1024,
      compressionCodec: "meshopt",
      headerMagicHex: "676c5446",
    });
    expect(valid.passed).toBe(true);
    expect(valid.errorsAr).toHaveLength(0);
    expect(valid.optimizeCommand).toContain("npx @gltf-transform/cli optimize");
    expect(valid.optimizeCommand).toContain("--compress meshopt --texture-compress webp --texture-size 1024");
    expect(valid.budgetRatioPct).toBeCloseTo(35.8, 1);

    const validLittleEndianMagic = validateGlbAssetBudget({
      fileName: "cell.glb",
      byteSize: 900_000,
      triangleCount: 12_000,
      maxTexturePx: 512,
      compressionCodec: "draco",
      headerMagicHex: "0x46546C67",
    });
    expect(validLittleEndianMagic.passed).toBe(true);

    const oversized = validateGlbAssetBudget({
      fileName: "heavy-scan.glb",
      byteSize: SERS_3D_MAX_ASSET_BYTES + 1,
      triangleCount: 50_001,
      maxTexturePx: 2048,
      compressionCodec: "uncompressed",
      headerMagicHex: "deadbeef",
    });
    expect(oversized.passed).toBe(false);
    expect(oversized.errorsAr.length).toBeGreaterThanOrEqual(4);
    expect(oversized.warningsAr.some((w) => w.includes("uncompressed"))).toBe(true);
    expect(oversized.budgetRatioPct).toBeGreaterThan(100);

    const badExt = validateGlbAssetBudget({
      fileName: "volcano.fbx",
      byteSize: 500_000,
      triangleCount: 8_000,
      maxTexturePx: 512,
      compressionCodec: "meshopt",
    });
    expect(badExt.passed).toBe(false);
    expect(badExt.errorsAr[0]).toContain(".glb");
  });

  it("resolves 4 adaptive quality tiers deterministically across hardware & classroom signals", () => {
    expect(
      resolveAdaptive3dQualityTier({
        webgl2Supported: true,
        webgl1Supported: true,
        deviceMemoryGb: 8,
        hardwareConcurrency: 8,
      }),
    ).toMatchObject({
      tier: "tier3_full_3d",
      frameloop: "always",
      shadowsEnabled: true,
    });

    expect(
      resolveAdaptive3dQualityTier({
        webgl2Supported: true,
        webgl1Supported: true,
        deviceMemoryGb: 8,
        projectorMode: true,
      }),
    ).toMatchObject({
      tier: "tier2_lite_3d",
      frameloop: "demand",
      shadowsEnabled: false,
    });

    expect(
      resolveAdaptive3dQualityTier({
        webgl2Supported: false,
        webgl1Supported: false,
      }),
    ).toMatchObject({
      tier: "tier1_interactive_svg",
      frameloop: "none",
      shadowsEnabled: false,
    });

    expect(
      resolveAdaptive3dQualityTier({
        webgl2Supported: true,
        webgl1Supported: true,
        deviceMemoryGb: 2,
      }).tier,
    ).toBe("tier1_interactive_svg");

    expect(
      resolveAdaptive3dQualityTier({
        preference: "tier0_static_print",
        webgl2Supported: true,
        webgl1Supported: true,
      }),
    ).toMatchObject({
      tier: "tier0_static_print",
      frameloop: "none",
    });

    expect(
      resolveAdaptive3dQualityTier({
        webgl2Supported: true,
        webgl1Supported: true,
        contextLossCount: 1,
      }).tier,
    ).toBe("tier1_interactive_svg");
  });

  it("enforces strict <300ms WebGL context-loss recovery SLA", () => {
    const fast = computeContextLossRecoveryPlan(142, "tier3_full_3d");
    expect(fast.fallbackTier).toBe("tier1_interactive_svg");
    expect(fast.withinSla).toBe(true);
    expect(fast.elapsedMs).toBe(142);

    const boundary = computeContextLossRecoveryPlan(300, "tier2_lite_3d");
    expect(boundary.withinSla).toBe(false);
    expect(boundary.fallbackTier).toBe("tier1_interactive_svg");
  });

  it("builds commercial Arabic RTL scene guide HTML with zero Ministry logo impersonation and zero banned terms", () => {
    const model = getSers3dCatalogModelById("cell-biology")!;
    const html = buildSceneGuideHtml({
      titleAr: model.titleAr,
      subtitleAr: model.subtitleAr,
      subjectLabelAr: model.subjectLabelAr,
      gradeBandAr: model.gradeBandAr,
      curriculumUnitAr: model.curriculumUnitAr,
      learningObjectivesAr: model.learningObjectivesAr,
      hotspots: model.hotspots,
      exitTicketQuestions: model.exitTicketQuestions,
      estimatedTriangles: model.estimatedTriangles,
      assetBytes: model.compressedBudgetBytes,
      suggestedStandards: model.suggestedStandards,
      schoolNameAr: "مدرسة الدرعية المتوسطة",
      teacherNameAr: "أ. عبدالله الحربي",
    });

    expect(html).toContain('dir="rtl"');
    expect(html).toContain("الخلية النباتية والحيوانية");
    expect(html).toContain("الميتوكوندريا");
    expect(html).toContain("بطاقة الخروج التكوينية");
    expect(html).toContain("مدير/مديرة المدرسة");
    // Commercial mode: zero Ministry letterhead & zero Ministry logo image
    expect(html).not.toContain("وزارة التعليم");
    expect(html).not.toContain("المملكة العربية السعودية");
    expect(html).not.toContain("قائد مدرسة");
    expect(html).not.toContain("قائدة مدرسة");
    expect(html).not.toContain("إبلاس");
    expect(html).not.toContain("إي بلس");
  });
});

// ─── 2. Live MySQL Integration Tests (CRUD, IDOR, GLB >4MB, D007 Race, PDF) ──

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.3-S15 3D Lab — Live MySQL CRUD, IDOR, GLB Budget Gate, D007 Race & Commercial PDF",
  () => {
    const suffix = randomUUID().slice(0, 8);
    let orgAId = 0;
    let orgBId = 0;
    let teacherA = { id: 0, name: `معلم أ ${suffix}` };
    let teacherB = { id: 0, name: `معلم ب ${suffix}` };
    let outsiderC = { id: 0, name: `معلم خارجي ${suffix}` };
    const createdWorkIds: number[] = [];
    const createdAssetIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL is set but getDb() returned null");

      const [orgARes] = await db.insert(organizations).values({
        name: `مدرسة مختبر 3D أ ${suffix}`,
        status: "active",
      });
      orgAId = Number((orgARes as { insertId: number }).insertId);

      const [orgBRes] = await db.insert(organizations).values({
        name: `مدرسة مختبر 3D ب ${suffix}`,
        status: "active",
      });
      orgBId = Number((orgBRes as { insertId: number }).insertId);

      const insertUser = async (tag: string, name: string) => {
        const [res] = await db.insert(users).values({
          openId: `s15-${tag}-${suffix}`,
          name,
          email: `s15-${tag}-${suffix}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        return Number((res as { insertId: number }).insertId);
      };

      teacherA.id = await insertUser("a", teacherA.name);
      teacherB.id = await insertUser("b", teacherB.name);
      outsiderC.id = await insertUser("c", outsiderC.name);

      await db.insert(memberships).values([
        {
          organizationId: orgAId,
          userId: teacherA.id,
          role: "member",
          status: "active",
        },
        {
          organizationId: orgAId,
          userId: teacherB.id,
          role: "member",
          status: "active",
        },
        {
          organizationId: orgBId,
          userId: outsiderC.id,
          role: "owner",
          status: "active",
        },
      ]);
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;

      const userIds = [teacherA.id, teacherB.id, outsiderC.id].filter((id) => id > 0);
      const orgIds = [orgAId, orgBId].filter((id) => id > 0);

      if (userIds.length > 0) {
        await db.delete(sers3dAssetAudits).where(inArray(sers3dAssetAudits.ownerUserId, userIds));
        await db.delete(sers3dSessions).where(inArray(sers3dSessions.ownerUserId, userIds));
        await db.delete(sers3dScenes).where(inArray(sers3dScenes.ownerUserId, userIds));
        await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, userIds));
      }

      if (createdAssetIds.length > 0) {
        await db
          .delete(assetStandardLinks)
          .where(inArray(assetStandardLinks.assetId, createdAssetIds));
        await db
          .delete(workAssetLinks)
          .where(inArray(workAssetLinks.assetId, createdAssetIds));
        await db.delete(assets).where(inArray(assets.id, createdAssetIds));
      }

      if (createdWorkIds.length > 0) {
        await db.delete(workItems).where(inArray(workItems.id, createdWorkIds));
      }

      if (orgIds.length > 0) {
        await db.delete(memberships).where(inArray(memberships.organizationId, orgIds));
        await db.delete(organizations).where(inArray(organizations.id, orgIds));
      }

      if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
      }
    });

    it("enforces GLB >4MB rejection on scene creation, supports CRUD & draft->teacher_approved->classroom_ready workflow, and blocks cross-org/cross-user IDOR", async () => {
      const callerA = callLab3d(teacherA);
      const callerB = callLab3d(teacherB);
      const callerC = callLab3d(outsiderC);

      // 1. Reject >4MB GLB on createScene
      await expect(
        callerA.createScene({
          organizationId: orgAId,
          modelCatalogId: "human-heart",
          assetFormat: "glb_optimized",
          assetFileName: "oversized-heart.glb",
          assetBytes: SERS_3D_MAX_ASSET_BYTES + 256,
          triangleCount: 18_000,
          maxTexturePx: 1024,
          compressionCodec: "meshopt",
          headerMagicHex: "676c5446",
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // 2. Create valid scene for Teacher A in Org A
      const scene = await callerA.createScene({
        organizationId: orgAId,
        modelCatalogId: "human-heart",
        titleAr: "القلب والدورة الدموية — الصف الثاني المتوسط",
        assetFormat: "glb_optimized",
        assetFileName: "heart-opt.glb",
        assetBytes: 1_240_000,
        triangleCount: 18_600,
        maxTexturePx: 1024,
        compressionCodec: "meshopt",
        headerMagicHex: "676c5446",
      });
      expect(scene.status).toBe("draft");
      expect(scene.organizationId).toBe(orgAId);
      expect(scene.ownerUserId).toBe(teacherA.id);

      // 3. Cannot jump directly draft -> classroom_ready
      await expect(
        callerA.approveScene({
          sceneId: scene.id,
          organizationId: orgAId,
          targetStatus: "classroom_ready",
        }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

      // 4. Proper workflow progression: draft -> teacher_approved -> classroom_ready
      const approved = await callerA.approveScene({
        sceneId: scene.id,
        organizationId: orgAId,
      });
      expect(approved.status).toBe("teacher_approved");

      const ready = await callerA.approveScene({
        sceneId: scene.id,
        organizationId: orgAId,
      });
      expect(ready.status).toBe("classroom_ready");

      // 5. Cross-org IDOR blocked (Outsider C in Org B)
      await expect(
        callerC.listScenes({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        callerC.approveScene({ sceneId: scene.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        callerC.deleteScene({ sceneId: scene.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        callerC.startSession({ sceneId: scene.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        callerC.generateSceneGuidePdf({ sceneId: scene.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 6. Cross-user IDOR within the SAME org blocked (Teacher B cannot access Teacher A's scene)
      const listB = await callerB.listScenes({ organizationId: orgAId });
      expect(listB.some((s) => s.id === scene.id)).toBe(false);
      await expect(
        callerB.approveScene({ sceneId: scene.id, organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        callerB.deleteScene({ sceneId: scene.id, organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 7. Teacher A lists & deletes a temporary scene
      const tempScene = await callerA.createScene({
        organizationId: orgAId,
        modelCatalogId: "geometric-solids",
      });
      const listA = await callerA.listScenes({ organizationId: orgAId });
      expect(listA.some((s) => s.id === tempScene.id)).toBe(true);

      const deleted = await callerA.deleteScene({
        sceneId: tempScene.id,
        organizationId: orgAId,
      });
      expect(deleted.deletedId).toBe(tempScene.id);
    });

    it("persists GLB budget audits (both failed >4MB and passed <=4MB) with strict isolation", async () => {
      const callerA = callLab3d(teacherA);
      const callerC = callLab3d(outsiderC);

      const failedAudit = await callerA.auditAssetBudget({
        organizationId: orgAId,
        fileName: "volcano-raw.glb",
        rawBytes: 6_400_000,
        triangleCount: 72_000,
        maxTexturePx: 2048,
        compressionCodec: "uncompressed",
        headerMagicHex: "676c5446",
      });
      expect(failedAudit.validation.passed).toBe(false);
      expect(failedAudit.audit.gatePassed).toBe(false);
      expect(failedAudit.validation.optimizeCommand).toContain("--compress meshopt");

      const passedAudit = await callerA.auditAssetBudget({
        organizationId: orgAId,
        fileName: "volcano-opt.glb",
        rawBytes: 6_400_000,
        optimizedBytes: 1_350_000,
        triangleCount: 19_500,
        maxTexturePx: 1024,
        compressionCodec: "meshopt",
        headerMagicHex: "676c5446",
      });
      expect(passedAudit.validation.passed).toBe(true);
      expect(passedAudit.audit.gatePassed).toBe(true);

      const auditsA = await callerA.listAssetAudits({ organizationId: orgAId });
      expect(auditsA.length).toBeGreaterThanOrEqual(2);

      await expect(
        callerC.listAssetAudits({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("enforces D007 (<180s refusal, >=180s real Work+Asset+asset_standard_links) and serializes concurrent duplicate documentation with 409 CONFLICT", async () => {
      const callerA = callLab3d(teacherA);
      const callerB = callLab3d(teacherB);

      const scene = await callerA.createScene({
        organizationId: orgAId,
        modelCatalogId: "cell-biology",
        titleAr: "الخلية النباتية — حصة تطبيقية",
      });

      // 1. Short session (< 180s) -> refused with 412 PRECONDITION_FAILED
      const shortSession = await callerA.startSession({
        organizationId: orgAId,
        sceneId: scene.id,
        qualityTierUsed: "tier2_lite_3d",
      });

      // Active (uncompleted) session must also refuse documentation with 412
      await expect(
        callerA.documentSessionAsEvidence({
          sessionId: shortSession.id,
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

      const completedShort = await callerA.completeSession({
        sessionId: shortSession.id,
        organizationId: orgAId,
        durationSeconds: 110,
        hotspotsInspectedCount: 2,
      });
      expect(completedShort.d007EvidenceEligible).toBe(false);
      expect(completedShort.evidenceClassification).toBe("preparatory_asset");

      await expect(
        callerA.documentSessionAsEvidence({
          sessionId: completedShort.id,
          organizationId: orgAId,
        }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

      // 2. Real classroom session (>= 180s) with telemetry & exit ticket
      const realSession = await callerA.startSession({
        organizationId: orgAId,
        sceneId: scene.id,
        qualityTierUsed: "tier3_full_3d",
        projectorModeUsed: true,
      });

      const updatedTelemetry = await callerA.recordSessionTelemetry({
        sessionId: realSession.id,
        organizationId: orgAId,
        hotspotsInspectedCount: 4,
        explodedViewUsed: true,
        contextLossCount: 1,
        lastRecoveryMs: 118,
        qualityTierUsed: "tier1_interactive_svg",
        exitTicketResponsesCount: 26,
        exitTicketAvgScorePct: 88,
        durationSeconds: 215,
      });
      expect(updatedTelemetry.lastRecoveryMs).toBe(118);
      expect(updatedTelemetry.exitTicketAvgScorePct).toBe(88);

      // Cross-user IDOR on session telemetry & completion
      await expect(
        callerB.completeSession({ sessionId: realSession.id }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const completedReal = await callerA.completeSession({
        sessionId: realSession.id,
        organizationId: orgAId,
        durationSeconds: 240,
      });
      expect(completedReal.status).toBe("completed");
      expect(completedReal.d007EvidenceEligible).toBe(true);
      expect(completedReal.evidenceClassification).toBe("classroom_execution_proof");

      // 3. Concurrent duplicate documentation race test (InnoDB SELECT ... FOR UPDATE)
      const raceResults = await Promise.allSettled([
        callerA.documentSessionAsEvidence({
          sessionId: completedReal.id,
          organizationId: orgAId,
          teacherReflectionAr: "تفاعل الطلاب مع تفكيك الخلية وحققوا 88% في بطاقة الخروج.",
        }),
        callerA.documentSessionAsEvidence({
          sessionId: completedReal.id,
          organizationId: orgAId,
          teacherReflectionAr: "محاولة توثيق متزامنة 2",
        }),
        callerA.documentSessionAsEvidence({
          sessionId: completedReal.id,
          organizationId: orgAId,
          teacherReflectionAr: "محاولة توثيق متزامنة 3",
        }),
        callerA.documentSessionAsEvidence({
          sessionId: completedReal.id,
          organizationId: orgAId,
          teacherReflectionAr: "محاولة توثيق متزامنة 4",
        }),
      ]);

      const fulfilled = raceResults.filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof callerA.documentSessionAsEvidence>>> =>
          r.status === "fulfilled",
      );
      const rejected = raceResults.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(3);

      for (const rej of rejected) {
        expect((rej.reason as { code?: string })?.code).toBe("CONFLICT");
      }

      const docResult = fulfilled[0]!.value;
      createdWorkIds.push(docResult.evidenceWorkId);
      createdAssetIds.push(docResult.evidenceAssetId);

      expect(docResult.status).toBe("documented");
      expect(docResult.verificationStatus).toBe("pending_review");
      expect(docResult.linkedStandards).toEqual([
        "SA-TEACHER-PERF-04",
        "SA-TEACHER-PERF-07",
        "SA-TEACHER-PERF-08",
      ]);

      // 4. Verify persisted DB rows in work_items, assets, work_asset_links, asset_standard_links & sers_3d_sessions
      const db = (await getDb())!;
      const [dbWork] = await db
        .select()
        .from(workItems)
        .where(eq(workItems.id, docResult.evidenceWorkId))
        .limit(1);
      expect(dbWork?.ownerType).toBe("organization");
      expect(dbWork?.ownerOrganizationId).toBe(orgAId);

      const [dbAsset] = await db
        .select()
        .from(assets)
        .where(eq(assets.id, docResult.evidenceAssetId))
        .limit(1);
      expect(dbAsset?.ownerType).toBe("organization");
      expect(dbAsset?.ownerOrganizationId).toBe(orgAId);

      const stdLinks = await db
        .select({
          verificationStatus: assetStandardLinks.verificationStatus,
          standardKey: standardVersions.standardKey,
        })
        .from(assetStandardLinks)
        .innerJoin(
          standardVersions,
          eq(standardVersions.id, assetStandardLinks.standardVersionId),
        )
        .where(eq(assetStandardLinks.assetId, docResult.evidenceAssetId));

      expect(stdLinks).toHaveLength(3);
      expect(stdLinks.map((l) => l.standardKey).sort()).toEqual([
        "SA-TEACHER-PERF-04",
        "SA-TEACHER-PERF-07",
        "SA-TEACHER-PERF-08",
      ]);
      for (const link of stdLinks) {
        expect(link.verificationStatus).toBe("pending_review");
      }

      const [dbSession] = await db
        .select()
        .from(sers3dSessions)
        .where(eq(sers3dSessions.id, completedReal.id))
        .limit(1);
      expect(dbSession?.status).toBe("documented");
      expect(dbSession?.evidenceWorkId).toBe(docResult.evidenceWorkId);
      expect(dbSession?.evidenceAssetId).toBe(docResult.evidenceAssetId);
    });

    it("exports a real commercial Arabic RTL PDF guide (headerMode=commercial, showMinistryLogo=false)", async () => {
      const callerA = callLab3d(teacherA);
      const scene = await callerA.createScene({
        organizationId: orgAId,
        modelCatalogId: "solar-system",
        titleAr: "المجموعة الشمسية — دليل الحصة",
      });

      const pdf = await callerA.generateSceneGuidePdf({
        organizationId: orgAId,
        sceneId: scene.id,
      });

      expect(pdf.mimeType).toBe("application/pdf");
      expect(pdf.fileName).toBe("sers-3d-guide-solar-system.pdf");
      expect(pdf.headerMode).toBe("commercial");
      expect(pdf.showMinistryLogo).toBe(false);
      expect(pdf.byteLength).toBeGreaterThan(5_000);

      const buf = Buffer.from(pdf.base64, "base64");
      expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    }, 30_000);

    it("supports public getCatalog filtering and personal-workspace session auto-scene + D007 personal evidence", async () => {
      const callerA = callLab3d(teacherA);

      const allCatalog = await callerA.getCatalog();
      expect(allCatalog.totalModels).toBe(8);
      expect(allCatalog.models).toHaveLength(8);

      const bioCatalog = await callerA.getCatalog({ subject: "biology" });
      expect(bioCatalog.models.length).toBe(3);
      expect(bioCatalog.models.every((m) => m.subject === "biology")).toBe(true);

      // Personal workspace (organizationId omitted): auto-creates procedural scene & runs full D007 flow
      const personalSession = await callerA.startSession({
        modelCatalogId: "carbon-molecule",
        qualityTierUsed: "tier2_lite_3d",
      });
      expect(personalSession.organizationId).toBeNull();
      expect(personalSession.status).toBe("active");

      const doneSession = await callerA.completeSession({
        sessionId: personalSession.id,
        durationSeconds: 185,
        hotspotsInspectedCount: 4,
        exitTicketResponsesCount: 18,
        exitTicketAvgScorePct: 92,
      });
      expect(doneSession.d007EvidenceEligible).toBe(true);

      const documented = await callerA.documentSessionAsEvidence({
        sessionId: doneSession.id,
      });
      createdWorkIds.push(documented.evidenceWorkId);
      createdAssetIds.push(documented.evidenceAssetId);
      expect(documented.status).toBe("documented");
      expect(documented.verificationStatus).toBe("pending_review");

      const db = (await getDb())!;
      const [dbWork] = await db
        .select()
        .from(workItems)
        .where(eq(workItems.id, documented.evidenceWorkId))
        .limit(1);
      expect(dbWork?.ownerType).toBe("personal");
      expect(dbWork?.ownerUserId).toBe(teacherA.id);
      expect(dbWork?.ownerOrganizationId).toBeNull();

      const sessionsList = await callerA.listSessions({
        sceneId: personalSession.sceneId,
      });
      expect(sessionsList.some((s) => s.id === personalSession.id && s.status === "documented")).toBe(true);
    });
  },
);

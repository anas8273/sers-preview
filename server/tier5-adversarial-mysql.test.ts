import { createHmac, randomUUID } from "node:crypto";
import { and, eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  assetStandardLinks,
  contentBlocks,
  entitlements,
  memberships,
  notifications,
  organizations,
  products,
  purchases,
  reviews,
  standardVersions,
  workAssetLinks,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users, type User } from "../drizzle/schema";
import {
  certBatches,
  certItems,
  diagnosticPairEntries,
  diagnosticPairs,
  examSpecs,
  giftedNominations,
  inventoryItems,
  schoolModuleRecords,
  shareGrants,
  specialistCaseEvents,
  specialistRecords,
  surveyPolls,
  surveyResponses,
  waitDutyExecutions,
  waitDutyRecords,
  workAssignments,
} from "../drizzle/school-modules";
import { SELF_EVALUATION_INDICATORS } from "../shared/self-evaluation";
import { TEACHER_PERFORMANCE_MODEL } from "../shared/teacher-performance-model";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { reportDraftSaveInput } from "../tests/fixtures/report-draft-contract";
import { assignmentRouter } from "./assignment-router";
import { commerceRouter } from "./commerce-router";
import { executeSandboxPurchaseForUser } from "./commerce-sandbox";
import { getDb } from "./db";
import { domainRouter } from "./domain-router";
import { getWorkItemForUser, linkAssetToWorkForUser } from "./domain-db";
import {
  createExamSpecForUser,
  createSupVisitForUser,
  generateCertBatchForUser,
  getExamSpecAnswerKeyForUser,
  recordDiagnosticPairForUser,
} from "./m7a-diagnostics-db";
import {
  createBehaviorCaseForUser,
  createHealthNoticeForUser,
  createKgObservationForUser,
  createSpedIepForUser,
  getBehaviorCaseForUser,
  getHealthNoticeForUser,
  getPdplPrincipalAggregateForUser,
  nominateGiftedStudentsForUser,
  suggestSpedAiDraftForUser,
  updateKgObservationForUser,
} from "./m7b-specialist-db";
import {
  createInventoryItemForUser,
  registerCorrespondenceForUser,
} from "./m7b-support-db";
import { portfolioDraftRouter } from "./portfolio-draft-router";
import { reportDraftRouter } from "./report-draft-router";
import { getRoleDiscoveryItems } from "./role-discovery-service";
import {
  assignWaitDutyForUser,
  createModuleRecord,
  getWaitDutyForUser,
  listWaitDutiesForUser,
  SchoolModuleAccessError,
  SchoolModuleValidationError,
  submitWaitDutyExecutionForUser,
} from "./school-modules-db";
import {
  createPortfolioShareGrantForUser,
  listReusableAssetsForPersonalForUser,
  resolvePortfolioShareGrant,
} from "./share-grant-db";
import { shareGrantRouter } from "./share-grant-router";
import { smartEvidenceRouter } from "./smart-evidence-router";
import { assertMinorPrivacyScope } from "./specialist-privacy";
import { seedOfficialStandardsPacks } from "./standards-db";
import { standardsRouter } from "./standards-router";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("Tier 5 Adversarial MySQL Integration — Candidates 1/2 & Gaps G-01..G-08", () => {
  let ownerA!: User;
  let teacherA!: User;
  let teacherB!: User;
  let reviewerA!: User;
  let ownerB!: User;
  let outsider!: User;
  let synCounselor!: User;
  let synHealth!: User;
  let synActivity!: User;
  let synTeacher2!: User;
  let synLab!: User;
  let synAdm!: User;

  let orgAId = 0;
  let orgBId = 0;
  let suspendedOrgId = 0;
  let stdVersionId = 0;

  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];
  const createdProductIds: number[] = [];

  const callers = (user: User) => {
    const ctx = { user, req: { ip: "127.0.0.1" } as any, res: {} as any };
    return {
      assignment: assignmentRouter.createCaller(ctx),
      commerce: commerceRouter.createCaller(ctx),
      domain: domainRouter.createCaller(ctx),
      portfolioDraft: portfolioDraftRouter.createCaller(ctx),
      reportDraft: reportDraftRouter.createCaller(ctx),
      shareGrant: shareGrantRouter.createCaller(ctx),
      smartEvidence: smartEvidenceRouter.createCaller(ctx),
      standards: standardsRouter.createCaller(ctx),
    };
  };

  async function cleanup() {
    const db = await getDb();
    if (!db) return;

    if (createdOrgIds.length) {
      await db.delete(waitDutyExecutions).where(inArray(waitDutyExecutions.organizationId, createdOrgIds));
      await db.delete(waitDutyRecords).where(inArray(waitDutyRecords.organizationId, createdOrgIds));
      await db.delete(certItems).where(inArray(certItems.organizationId, createdOrgIds));
      await db.delete(certBatches).where(inArray(certBatches.organizationId, createdOrgIds));
      await db.delete(examSpecs).where(inArray(examSpecs.organizationId, createdOrgIds));
      await db.delete(diagnosticPairEntries).where(inArray(diagnosticPairEntries.organizationId, createdOrgIds));
      await db.delete(diagnosticPairs).where(inArray(diagnosticPairs.organizationId, createdOrgIds));
      await db.delete(specialistCaseEvents).where(inArray(specialistCaseEvents.organizationId, createdOrgIds));
      await db.delete(specialistRecords).where(inArray(specialistRecords.organizationId, createdOrgIds));
      await db.delete(giftedNominations).where(inArray(giftedNominations.organizationId, createdOrgIds));
      await db.delete(surveyResponses).where(inArray(surveyResponses.organizationId, createdOrgIds));
      await db.delete(surveyPolls).where(inArray(surveyPolls.organizationId, createdOrgIds));
      await db.delete(inventoryItems).where(inArray(inventoryItems.organizationId, createdOrgIds));
      await db.delete(schoolModuleRecords).where(
        or(
          inArray(schoolModuleRecords.organizationId, createdOrgIds),
          createdUserIds.length ? inArray(schoolModuleRecords.creatorUserId, createdUserIds) : eq(schoolModuleRecords.id, -1),
        ),
      );
      await db.delete(shareGrants).where(
        or(
          inArray(shareGrants.organizationId, createdOrgIds),
          createdUserIds.length ? inArray(shareGrants.createdByUserId, createdUserIds) : eq(shareGrants.id, -1),
        ),
      );
    } else if (createdUserIds.length) {
      await db.delete(schoolModuleRecords).where(inArray(schoolModuleRecords.creatorUserId, createdUserIds));
      await db.delete(shareGrants).where(inArray(shareGrants.createdByUserId, createdUserIds));
    }

    const allInvolvedUserIds = Array.from(
      new Set(
        [
          ownerA?.id,
          teacherA?.id,
          teacherB?.id,
          reviewerA?.id,
          ownerB?.id,
          outsider?.id,
          synCounselor?.id,
          synHealth?.id,
          synActivity?.id,
          synTeacher2?.id,
          synLab?.id,
          synAdm?.id,
        ].filter((id): id is number => typeof id === "number" && id > 0),
      ),
    );

    if (createdProductIds.length) {
      await db.delete(entitlements).where(inArray(entitlements.productId, createdProductIds));
      await db.delete(purchases).where(inArray(purchases.productId, createdProductIds));
      await db.delete(products).where(inArray(products.id, createdProductIds));
    }

    const scopedWorks = createdOrgIds.length || createdUserIds.length
      ? await db
          .select({ id: workItems.id })
          .from(workItems)
          .where(
            or(
              createdUserIds.length ? inArray(workItems.creatorUserId, createdUserIds) : eq(workItems.id, -1),
              createdOrgIds.length ? inArray(workItems.ownerOrganizationId, createdOrgIds) : eq(workItems.id, -1),
            ),
          )
      : [];
    const workIds = scopedWorks.map(w => w.id);
    if (workIds.length) {
      const vers = await db.select({ id: workVersions.id }).from(workVersions).where(inArray(workVersions.workItemId, workIds));
      const vIds = vers.map(v => v.id);
      if (vIds.length) {
        await db.delete(shareGrants).where(and(inArray(shareGrants.sourceId, vIds), inArray(shareGrants.sourceType, ["work_version", "portfolio_items"])));
        await db.delete(reviews).where(inArray(reviews.workVersionId, vIds));
        await db.delete(workVersions).where(inArray(workVersions.id, vIds));
      }
      await db.delete(workAssetLinks).where(inArray(workAssetLinks.workItemId, workIds));
      await db.delete(contentBlocks).where(inArray(contentBlocks.workItemId, workIds));
      await db.delete(workItems).where(inArray(workItems.id, workIds));
    }

    const scopedAssets = createdOrgIds.length || createdUserIds.length
      ? await db
          .select({ id: assets.id })
          .from(assets)
          .where(
            or(
              createdUserIds.length ? inArray(assets.creatorUserId, createdUserIds) : eq(assets.id, -1),
              createdOrgIds.length ? inArray(assets.ownerOrganizationId, createdOrgIds) : eq(assets.id, -1),
            ),
          )
      : [];
    const assetIds = scopedAssets.map(a => a.id);
    if (assetIds.length) {
      await db.delete(assetStandardLinks).where(inArray(assetStandardLinks.assetId, assetIds));
      await db.delete(workAssetLinks).where(inArray(workAssetLinks.assetId, assetIds));
      await db.delete(assets).where(inArray(assets.id, assetIds));
    }

    if (createdOrgIds.length) {
      await db.delete(workAssignments).where(inArray(workAssignments.organizationId, createdOrgIds));
    }
    if (allInvolvedUserIds.length && createdOrgIds.length) {
      await db.delete(memberships).where(inArray(memberships.organizationId, createdOrgIds));
    }
    if (createdUserIds.length) {
      await db.delete(notifications).where(inArray(notifications.userId, createdUserIds));
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
    }
    if (createdOrgIds.length) {
      await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  }

  beforeAll(async () => {
    await assertDisposableMySQL();
    const db = (await getDb())!;
    await seedOfficialStandardsPacks("saudi-teacher-performance-11");
    const [std] = await db
      .select({ id: standardVersions.id })
      .from(standardVersions)
      .where(eq(standardVersions.isActive, true))
      .limit(1);
    stdVersionId = std!.id;

    const suffix = randomUUID().slice(0, 8);
    const makeFreshUser = async (name: string) => {
      const openId = `t5-${suffix}-${Math.random().toString(36).slice(2, 8)}`;
      const [res] = await db.insert(users).values({
        openId,
        name,
        email: `${openId}@example.test`,
        role: "user",
      });
      const id = Number(res.insertId);
      createdUserIds.push(id);
      const [u] = await db.select().from(users).where(eq(users.id, id));
      return u!;
    };
    const makeOrLoadSyntheticUser = async (openId: string, name: string) => {
      const [existing] = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
      if (existing) return existing;
      const [res] = await db.insert(users).values({
        openId,
        name,
        email: `${openId}-${suffix}@example.test`,
        role: "user",
      });
      const id = Number(res.insertId);
      createdUserIds.push(id);
      const [u] = await db.select().from(users).where(eq(users.id, id));
      return u!;
    };

    ownerA = await makeFreshUser("مدير السهل T5");
    teacherA = await makeFreshUser("معلم أ T5");
    teacherB = await makeFreshUser("معلم ب T5");
    reviewerA = await makeFreshUser("مراجع T5");
    ownerB = await makeFreshUser("مدير الأفق T5");
    outsider = await makeFreshUser("خارجي T5");

    synCounselor = await makeOrLoadSyntheticUser("sahl-open-u-csl", "موجه طلابي");
    synHealth = await makeOrLoadSyntheticUser("sahl-open-u-hlt", "موجه صحي");
    synActivity = await makeOrLoadSyntheticUser("sahl-open-u-act", "رائد نشاط");
    synTeacher2 = await makeOrLoadSyntheticUser("sahl-open-u-tch2", "معلم متميز");
    synLab = await makeOrLoadSyntheticUser("sahl-open-u-lab", "محضر مختبر");
    synAdm = await makeOrLoadSyntheticUser("sahl-open-u-adm", "مساعد إداري");

    const [orgARes] = await db.insert(organizations).values({ name: `مدرسة السهل T5 ${suffix}`, status: "active" });
    orgAId = Number(orgARes.insertId);
    createdOrgIds.push(orgAId);

    const [orgBRes] = await db.insert(organizations).values({ name: `مدرسة الأفق T5 ${suffix}`, status: "active" });
    orgBId = Number(orgBRes.insertId);
    createdOrgIds.push(orgBId);

    const [orgSuspRes] = await db.insert(organizations).values({ name: `مدرسة مؤرشفة T5 ${suffix}`, status: "archived" });
    suspendedOrgId = Number(orgSuspRes.insertId);
    createdOrgIds.push(suspendedOrgId);

    await db.insert(memberships).values([
      { organizationId: orgAId, userId: ownerA.id, role: "owner", status: "active" },
      { organizationId: orgAId, userId: teacherA.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: teacherB.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: reviewerA.id, role: "reviewer", status: "active" },
      { organizationId: orgAId, userId: synCounselor.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: synHealth.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: synActivity.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: synTeacher2.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: synLab.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: synAdm.id, role: "member", status: "active" },
      { organizationId: orgBId, userId: ownerB.id, role: "owner", status: "active" },
      { organizationId: orgBId, userId: outsider.id, role: "member", status: "active" },
      { organizationId: suspendedOrgId, userId: teacherA.id, role: "member", status: "active" },
    ]);
  });

  afterAll(async () => {
    await cleanup();
  });

  it("Candidate 1 + G-03: ShareGrant never falls back to raw org/portfolio title and sanitizes portfolio title/summary", async () => {
    const db = (await getDb())!;
    const oA = callers(ownerA);
    const tA = callers(teacherA);

    const piiOrgAsset = await oA.domain.asset.createReference({
      title: "تقرير سلوك الطالب أحمد محمد علي 1012345678",
      kind: "text",
      text: "سلوك الطالب أحمد محمد علي في الفسحة",
      ownerType: "organization",
      organizationId: orgAId,
    });
    expect(piiOrgAsset).toBeTruthy();

    const grant = await oA.shareGrant.createAssetPersonalReuse({
      assetId: piiOrgAsset!.id,
      granteeUserId: teacherA.id,
      piiStripped: true,
      sanitizedTitle: "   ",
    });

    // Simulate blank/null sanitizedTitle directly in DB (defense-in-depth test for Candidate 1)
    await db
      .update(shareGrants)
      .set({ sanitizedTitle: "" })
      .where(eq(shareGrants.id, grant.id));

    const reusable = await listReusableAssetsForPersonalForUser(teacherA.id);
    const matched = reusable.find(r => r.grantId === grant.id);
    expect(matched?.title).toBe("شاهد مدرسي مأذون");
    expect(matched?.title).not.toContain("أحمد محمد علي");
    expect(matched?.title).not.toContain("1012345678");

    const personalReport = await tA.domain.work.create({
      title: "تقرير أداء شخصي T5",
      type: "report",
      ownerType: "personal",
    });
    await linkAssetToWorkForUser(teacherA.id, {
      workItemId: personalReport!.id,
      assetId: piiOrgAsset!.id,
      role: "execution_proof",
      caption: "إثبات تنفيذ",
    });
    const resolvedWork = await getWorkItemForUser(teacherA.id, personalReport!.id);
    const linkedFromWork = resolvedWork?.assets.find(a => a.id === piiOrgAsset!.id);
    expect(linkedFromWork?.title).toBe("شاهد مدرسي مأذون");

    const personalPortfolio = await tA.domain.work.create({
      title: "ملف إنجاز الطالب خالد 1098765432 جوال 0551234567",
      type: "portfolio",
      ownerType: "personal",
    });
    await tA.portfolioDraft.save({
      workItemId: personalPortfolio!.id,
      expectedRevision: 0,
      introduction: "مقدمة مهنية",
      entries: [
        {
          id: "entry-pii-1",
          sectionTitle: "شواهد الأداء",
          kind: "asset",
          refId: piiOrgAsset!.id,
        },
      ],
    });
    const draftAfter = await tA.portfolioDraft.get({ workItemId: personalPortfolio!.id });
    const draftEntry = draftAfter.resolvedEntries.find(e => e.refId === piiOrgAsset!.id);
    expect(draftEntry?.title).toBe("شاهد مدرسي مأذون");

    await tA.portfolioDraft.createVersion({
      workItemId: personalPortfolio!.id,
      expectedRevision: 1,
      reason: "إصدار للمشاركة",
    });

    const pGrant = await createPortfolioShareGrantForUser(teacherA.id, {
      workItemId: personalPortfolio!.id,
      purpose: "portfolio_item_read",
      selectedItemIds: ["entry-pii-1"],
      sanitizedSummary: "ملخص الطالب خالد 1098765432 ورقم 0551234567",
    });
    expect(pGrant?.sanitizedTitle).not.toContain("1098765432");
    expect(pGrant?.sanitizedTitle).not.toContain("0551234567");

    const resolvedGrant = await resolvePortfolioShareGrant(pGrant!.token!);
    expect(resolvedGrant.portfolio.title).not.toContain("1098765432");
    expect(resolvedGrant.portfolio.title).not.toContain("0551234567");

    await db
      .update(shareGrants)
      .set({ sanitizedTitle: "" })
      .where(eq(shareGrants.id, pGrant!.id));
    const resolvedBlank = await resolvePortfolioShareGrant(pGrant!.token!);
    expect(resolvedBlank.portfolio.title).toBe("بند ملف إنجاز");
  });

  it("Candidate 2 + G-04: Real DB backdated expiresAt blocks redirect/template, renewal clears expiresAt without ER_DUP_ENTRY, and prevents personal/suspended org bleed", async () => {
    const db = (await getDb())!;
    const prevSandbox = process.env.SERS_COMMERCE_SANDBOX;
    const prevSecret = process.env.SERS_COMMERCE_WEBHOOK_SECRET;
    process.env.SERS_COMMERCE_SANDBOX = "1";
    process.env.SERS_COMMERCE_WEBHOOK_SECRET = "tier5-webhook-secret-999";

    try {
      const [prod1Res] = await db.insert(products).values({
        name: "قالب شخصي متقدم T5",
        productType: "template",
        priceMinor: 2500,
        currency: "SAR",
        isActive: true,
        licenseKey: `lic-pers-${randomUUID().slice(0, 8)}`,
      });
      const personalProdId = Number(prod1Res.insertId);
      createdProductIds.push(personalProdId);

      const [prod2Res] = await db.insert(products).values({
        name: "قالب مدرسي متقدم T5",
        productType: "template",
        priceMinor: 5000,
        currency: "SAR",
        isActive: true,
        licenseKey: `lic-org-${randomUUID().slice(0, 8)}`,
      });
      const orgProdId = Number(prod2Res.insertId);
      createdProductIds.push(orgProdId);

      const tA = callers(teacherA);
      const oA = callers(ownerA);

      // 1) Personal purchase -> backdate expiresAt -> verify blocked -> renew via executeSandboxPurchaseForUser
      const kPers1 = `pers-buy-1-${randomUUID().slice(0, 8)}`;
      const p1 = await executeSandboxPurchaseForUser(teacherA.id, {
        productId: personalProdId,
        idempotencyKey: kPers1,
      });
      expect(p1?.state).toBe("paid");

      const pastDate = new Date(Date.now() - 86_400_000);
      await db
        .update(entitlements)
        .set({ expiresAt: pastDate })
        .where(and(eq(entitlements.userId, teacherA.id), eq(entitlements.productId, personalProdId)));

      await expect(
        tA.commerce.createFromLicensedTemplate({ productId: personalProdId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const redirectExpired = await tA.commerce.verifyPaymentRedirect({
        sessionId: `sandbox:${kPers1}`,
        idempotencyKey: kPers1,
      });
      expect(redirectExpired.granted).toBe(false);

      // Personal entitlement cannot bleed into Org A work creation even when active
      await db
        .update(entitlements)
        .set({ expiresAt: null })
        .where(and(eq(entitlements.userId, teacherA.id), eq(entitlements.productId, personalProdId)));

      await expect(
        tA.commerce.createFromLicensedTemplate({
          organizationId: orgAId,
          productId: personalProdId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Backdate again, then renew via executeSandboxPurchaseForUser
      await db
        .update(entitlements)
        .set({ expiresAt: pastDate })
        .where(and(eq(entitlements.userId, teacherA.id), eq(entitlements.productId, personalProdId)));

      const kPers2 = `pers-buy-2-${randomUUID().slice(0, 8)}`;
      const p2 = await executeSandboxPurchaseForUser(teacherA.id, {
        productId: personalProdId,
        idempotencyKey: kPers2,
      });
      expect(p2?.deduplicated).toBe(false);

      const createdAfterRenew = await tA.commerce.createFromLicensedTemplate({
        productId: personalProdId,
        title: "عمل من قالب مجدد",
      });
      expect(createdAfterRenew.workItemId).toBeGreaterThan(0);

      // 2) Webhook org purchase -> backdate expiresAt -> verify blocked -> renew via handleSandboxWebhook without ER_DUP_ENTRY
      const kOrg1 = `wh-org-1-${randomUUID().slice(0, 8)}`;
      const sig1 = createHmac("sha256", process.env.SERS_COMMERCE_WEBHOOK_SECRET)
        .update(`${orgProdId}:${kOrg1}`, "utf8")
        .digest("hex");
      const wh1 = await oA.commerce.handleSandboxWebhook({
        organizationId: orgAId,
        productId: orgProdId,
        idempotencyKey: kOrg1,
        signature: sig1,
      });
      expect(wh1.deduplicated).toBe(false);

      await db
        .update(entitlements)
        .set({ expiresAt: pastDate })
        .where(and(eq(entitlements.organizationId, orgAId), eq(entitlements.productId, orgProdId)));

      await expect(
        oA.commerce.createFromLicensedTemplate({
          organizationId: orgAId,
          productId: orgProdId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const redirectOrgExpired = await oA.commerce.verifyPaymentRedirect({
        sessionId: `wh:${kOrg1}`,
        idempotencyKey: kOrg1,
      });
      expect(redirectOrgExpired.granted).toBe(false);

      const kOrg2 = `wh-org-2-${randomUUID().slice(0, 8)}`;
      const sig2 = createHmac("sha256", process.env.SERS_COMMERCE_WEBHOOK_SECRET)
        .update(`${orgProdId}:${kOrg2}`, "utf8")
        .digest("hex");
      const wh2 = await oA.commerce.handleSandboxWebhook({
        organizationId: orgAId,
        productId: orgProdId,
        idempotencyKey: kOrg2,
        signature: sig2,
      });
      expect(wh2.deduplicated).toBe(false);

      const createdOrgAfterRenew = await oA.commerce.createFromLicensedTemplate({
        organizationId: orgAId,
        productId: orgProdId,
        title: "عمل مدرسي من قالب مجدد",
      });
      expect(createdOrgAfterRenew.workItemId).toBeGreaterThan(0);

      // 3) Suspended organization entitlement must NOT allow creation when organizationId is omitted
      const [suspProdRes] = await db.insert(products).values({
        name: "قالب مدرسة معلقة T5",
        productType: "template",
        priceMinor: 1000,
        currency: "SAR",
        isActive: true,
        licenseKey: `lic-susp-${randomUUID().slice(0, 8)}`,
      });
      const suspProdId = Number(suspProdRes.insertId);
      createdProductIds.push(suspProdId);

      await db.insert(entitlements).values({
        userId: null,
        organizationId: suspendedOrgId,
        productId: suspProdId,
        purchaseId: null,
        status: "active",
        expiresAt: null,
      });

      await expect(
        tA.commerce.createFromLicensedTemplate({ productId: suspProdId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      if (prevSandbox === undefined) delete process.env.SERS_COMMERCE_SANDBOX;
      else process.env.SERS_COMMERCE_SANDBOX = prevSandbox;
      if (prevSecret === undefined) delete process.env.SERS_COMMERCE_WEBHOOK_SECRET;
      else process.env.SERS_COMMERCE_WEBHOOK_SECRET = prevSecret;
    }
  });

  it("G-01 [CRITICAL]: Revoking or expiring work_assignments permanently blocks synthetic persona fallback for BEH-CASE, GIFT-NOM, LAB-INV & ADM-CORR", async () => {
    const db = (await getDb())!;
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 86_400_000);
    const yesterday = new Date(now.getTime() - 86_400_000);
    const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);

    // Ensure clean slate of assignments in orgA for these synthetic users
    await db
      .delete(workAssignments)
      .where(
        and(
          eq(workAssignments.organizationId, orgAId),
          inArray(workAssignments.assigneeUserId, [
            synCounselor.id,
            synHealth.id,
            synActivity.id,
            synTeacher2.id,
            synLab.id,
            synAdm.id,
          ]),
        ),
      );

    // Give synHealth an active counselor-health assignment, create BEH-CASE via synCounselor
    const [healthAssign] = await db.insert(workAssignments).values({
      organizationId: orgAId,
      issuerUserId: ownerA.id,
      assigneeUserId: synHealth.id,
      rolePackId: "counselor-health",
      startsAt: twoDaysAgo,
      endsAt: nextWeek,
      status: "active",
    });
    const healthAssignId = Number(healthAssign.insertId);

    const beh = await createBehaviorCaseForUser(synCounselor.id, {
      organizationId: orgAId,
      studentCode: "STU-T5-01",
      ruleBook: "1447",
      incidentType: "absence_unclassified",
    });

    // While healthAssign is active, synHealth can read beh
    const readableWhileActive = await getBehaviorCaseForUser(synHealth.id, beh.id);
    expect(readableWhileActive.id).toBe(beh.id);

    // Revoke healthAssign -> synHealth MUST NOT fall back to SYNTHETIC_SPECIALIST_OPEN_ID_PACKS!
    await db
      .update(workAssignments)
      .set({ status: "revoked", revokedAt: now, revokedByUserId: ownerA.id })
      .where(eq(workAssignments.id, healthAssignId));

    await expect(getBehaviorCaseForUser(synHealth.id, beh.id)).rejects.toThrow(
      SchoolModuleAccessError,
    );
    await expect(getPdplPrincipalAggregateForUser(synHealth.id, orgAId)).rejects.toThrow(
      SchoolModuleAccessError,
    );

    // Seed a real gifted nomination opportunity in orgA so discovery omission is non-vacuous
    const discOppKey = `opp-t5-disc-${randomUUID().slice(0, 6)}`;
    await nominateGiftedStudentsForUser(ownerA.id, {
      organizationId: orgAId,
      opportunityKey: discOppKey,
      opportunityTitle: "أولمبياد الموهبة T5",
      studentCodes: ["STU-G0"],
    });
    const ownerDiscovery = await getRoleDiscoveryItems(ownerA.id, orgAId);
    expect(ownerDiscovery.items.some(i => i.id === `gifted-opp:${discOppKey}`)).toBe(true);

    // Also test GIFT-NOM + role discovery after expired assignment
    const [actAssign] = await db.insert(workAssignments).values({
      organizationId: orgAId,
      issuerUserId: ownerA.id,
      assigneeUserId: synActivity.id,
      rolePackId: "activity-leader",
      startsAt: twoDaysAgo,
      endsAt: yesterday, // expired!
      status: "active",
    });
    expect(Number(actAssign.insertId)).toBeGreaterThan(0);

    await expect(
      nominateGiftedStudentsForUser(synActivity.id, {
        organizationId: orgAId,
        opportunityKey: `opp-t5-${randomUUID().slice(0, 6)}`,
        studentCodes: ["STU-G1"],
      }),
    ).rejects.toThrow(SchoolModuleAccessError);

    const synActivityDiscovery = await getRoleDiscoveryItems(synActivity.id, orgAId);
    expect(synActivityDiscovery.items.some(i => i.id.startsWith("gifted-opp:"))).toBe(false);

    // Also test LAB-INV after revoked assignment
    const [labAssign] = await db.insert(workAssignments).values({
      organizationId: orgAId,
      issuerUserId: ownerA.id,
      assigneeUserId: synLab.id,
      rolePackId: "lab-technician",
      startsAt: twoDaysAgo,
      endsAt: nextWeek,
      status: "revoked",
      revokedAt: now,
      revokedByUserId: ownerA.id,
    });
    expect(Number(labAssign.insertId)).toBeGreaterThan(0);

    await expect(
      createInventoryItemForUser(synLab.id, "LAB-INV", {
        organizationId: orgAId,
        itemCode: "LAB-T5-1",
        name: "مجهر اختبار",
        openingBalance: 2,
      }),
    ).rejects.toThrow(SchoolModuleAccessError);

    // Also test ADM-CORR after expired assignment
    await db.insert(workAssignments).values({
      organizationId: orgAId,
      issuerUserId: ownerA.id,
      assigneeUserId: synAdm.id,
      rolePackId: "admin-assistant",
      startsAt: twoDaysAgo,
      endsAt: yesterday,
      status: "active",
    });

    await expect(
      registerCorrespondenceForUser(synAdm.id, {
        organizationId: orgAId,
        registryNumber: `ADM-T5-${randomUUID().slice(0, 6)}`,
        subject: "خطاب تجريبي",
      }),
    ).rejects.toThrow(SchoolModuleAccessError);

    // Also verify NODE_ENV === "production" blocks synthetic fallback even with 0 assignments
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(
        assertMinorPrivacyScope(
          { userId: synCounselor.id },
          { organizationId: orgAId, moduleCode: "BEH-CASE" },
        ),
      ).rejects.toThrow(SchoolModuleAccessError);
      await expect(
        getPdplPrincipalAggregateForUser(synCounselor.id, orgAId),
      ).rejects.toThrow(SchoolModuleAccessError);
      const prodGiftedDiscovery = await getRoleDiscoveryItems(synTeacher2.id, orgAId);
      expect(prodGiftedDiscovery.items.some(i => i.id.startsWith("gifted-opp:"))).toBe(false);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it("G-02 [HIGH]: Blocks future-dated startsAt, non-admin colleague assignmentId hijack, cross-tenant diag/exam/cert IDs, and out-of-org health referrals", async () => {
    const db = (await getDb())!;
    const now = new Date();
    const tomorrow = new Date(now.getTime() + 86_400_000);
    const nextMonth = new Date(now.getTime() + 30 * 86_400_000);
    const yesterday = new Date(now.getTime() - 86_400_000);

    const [futureRes] = await db.insert(workAssignments).values({
      organizationId: orgAId,
      issuerUserId: ownerA.id,
      assigneeUserId: teacherA.id,
      rolePackId: "teacher",
      startsAt: tomorrow,
      endsAt: nextMonth,
      status: "active",
    });
    const futureAssignmentId = Number(futureRes.insertId);

    const [activeTeacherARes] = await db.insert(workAssignments).values({
      organizationId: orgAId,
      issuerUserId: ownerA.id,
      assigneeUserId: teacherA.id,
      rolePackId: "teacher",
      startsAt: yesterday,
      endsAt: nextMonth,
      status: "active",
    });
    const teacherAAssignmentId = Number(activeTeacherARes.insertId);

    const [orgBAssignRes] = await db.insert(workAssignments).values({
      organizationId: orgBId,
      issuerUserId: ownerB.id,
      assigneeUserId: outsider.id,
      rolePackId: "teacher",
      startsAt: yesterday,
      endsAt: nextMonth,
      status: "active",
    });
    const orgBAssignmentId = Number(orgBAssignRes.insertId);

    const orgBWork = await callers(ownerB).domain.work.create({
      title: "عمل مدرسة الأفق B",
      type: "report",
      ownerType: "organization",
      organizationId: orgBId,
    });

    // Future-dated startsAt rejected
    await expect(
      createModuleRecord({
        actorUserId: teacherA.id,
        moduleCode: "SCH-CAL",
        organizationId: orgAId,
        assignmentId: futureAssignmentId,
        title: "سجل بتكليف مستقبلي",
        status: "draft",
        payloadJson: {},
      }),
    ).rejects.toThrow(SchoolModuleAccessError);

    // Non-admin member teacherB cannot attach teacherA's assignmentId
    await expect(
      createModuleRecord({
        actorUserId: teacherB.id,
        moduleCode: "SCH-CAL",
        organizationId: orgAId,
        assignmentId: teacherAAssignmentId,
        title: "محاولة انتحال تكليف زميل",
        status: "draft",
        payloadJson: {},
      }),
    ).rejects.toThrow(SchoolModuleAccessError);

    // Cross-tenant Org B assignmentId rejected in diagPair, examSpec, and certBatch
    await expect(
      recordDiagnosticPairForUser(ownerA.id, {
        organizationId: orgAId,
        assignmentId: orgBAssignmentId,
        scaleMax: 10,
        rows: [{ studentCode: "STU-1", pre: "5", post: "8" }],
      }),
    ).rejects.toThrow(SchoolModuleValidationError);

    await expect(
      createExamSpecForUser(ownerA.id, {
        organizationId: orgAId,
        assignmentId: orgBAssignmentId,
        maxScore: 20,
        skills: [{ name: "الفهم", weightPercent: 100 }],
      }),
    ).rejects.toThrow(SchoolModuleValidationError);

    await expect(
      generateCertBatchForUser(ownerA.id, {
        organizationId: orgAId,
        assignmentId: orgBAssignmentId,
        rows: [{ name: "أ. سالم", role: "معلم", title: "شكر", date: "1448-01-01" }],
      }),
    ).rejects.toThrow(SchoolModuleValidationError);

    // Cross-tenant Org B workItemId rejected in certBatch
    await expect(
      generateCertBatchForUser(ownerA.id, {
        organizationId: orgAId,
        workItemId: orgBWork!.id,
        rows: [{ name: "أ. سالم", role: "معلم", title: "شكر", date: "1448-01-01" }],
      }),
    ).rejects.toThrow(SchoolModuleValidationError);

    // Out-of-org referralToUserId in HEALTH-NOTICE resolves to null, while in-org referral grants access
    const hnOut = await createHealthNoticeForUser(synCounselor.id, {
      organizationId: orgAId,
      studentCode: "STU-H1",
      note: "حالة صحية سرية",
      referralToUserId: outsider.id,
    });
    expect(hnOut.assignedSpecialistUserId).toBeNull();

    const hnIn = await createHealthNoticeForUser(synCounselor.id, {
      organizationId: orgAId,
      studentCode: "STU-H2",
      note: "إحالة داخلية",
      referralToUserId: teacherA.id,
    });
    expect(hnIn.assignedSpecialistUserId).toBe(teacherA.id);
    const readByReferred = await getHealthNoticeForUser(teacherA.id, hnIn.id);
    expect(readByReferred.id).toBe(hnIn.id);
  });

  it("G-06: Enforces idempotency in updateKgObservationForUser & suggestSpedAiDraftForUser and atomic rollback in smartEvidenceRouter", async () => {
    const db = (await getDb())!;
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    const nextMonth = new Date(now.getTime() + 30 * 86_400_000);

    // Grant teacherA temporary KG & SPED access via active assignment
    await db.insert(workAssignments).values([
      {
        organizationId: orgAId,
        issuerUserId: ownerA.id,
        assigneeUserId: teacherA.id,
        rolePackId: "kindergarten-teacher",
        startsAt: yesterday,
        endsAt: nextMonth,
        status: "active",
      },
      {
        organizationId: orgAId,
        issuerUserId: ownerA.id,
        assigneeUserId: teacherA.id,
        rolePackId: "special-ed-teacher",
        startsAt: yesterday,
        endsAt: nextMonth,
        status: "active",
      },
    ]);

    const kg = await createKgObservationForUser(teacherA.id, {
      organizationId: orgAId,
      childCode: "KG-T5-01",
      indicators: [{ key: "k1", title: "التعاون", state: "achieved" }],
    });

    const obsKey = `obs-idem-${randomUUID().slice(0, 8)}`;
    const upd1 = await updateKgObservationForUser(teacherA.id, {
      id: kg.id,
      idempotencyKey: obsKey,
      indicators: [{ key: "k1", title: "التعاون", state: "not_shown" }],
    });
    expect(upd1.revision).toBe(2);
    expect(upd1.achievedCount).toBe(0);

    // Second call with same idempotencyKey & different payload (without expectedRevision) must NOT bump revision or overwrite
    const upd2 = await updateKgObservationForUser(teacherA.id, {
      id: kg.id,
      idempotencyKey: obsKey,
      indicators: [{ key: "k1", title: "التعاون", state: "achieved" }],
    });
    expect(upd2.revision).toBe(2);
    expect(upd2.achievedCount).toBe(0);

    const sped = await createSpedIepForUser(teacherA.id, {
      organizationId: orgAId,
      studentCode: "SP-T5-01",
      track: "iep",
    });
    const draftKey = `sped-idem-${randomUUID().slice(0, 8)}`;
    const ai1 = await suggestSpedAiDraftForUser(teacherA.id, {
      recordId: sped.id,
      focusArea: "القراءة",
      idempotencyKey: draftKey,
    });
    const ai2 = await suggestSpedAiDraftForUser(teacherA.id, {
      recordId: sped.id,
      focusArea: "القراءة",
      idempotencyKey: draftKey,
    });
    expect(ai2.eventId).toBe(ai1.eventId);

    // Atomic smartEvidence.commitLink & rejectAndAttachManual rollback on unauthorized workItemId
    const tACaller = callers(teacherA);
    const orgAAsset = await tACaller.domain.asset.createReference({
      title: "شاهد تنفيذ للربط الذري T5",
      kind: "text",
      text: "محضر ورشة عمل",
      ownerType: "organization",
      organizationId: orgAId,
    });
    const outsiderWork = await callers(outsider).domain.work.create({
      title: "عمل خارجي غير مصرح",
      type: "report",
      ownerType: "personal",
    });

    await expect(
      tACaller.smartEvidence.commitLink({
        assetId: orgAAsset!.id,
        standardVersionId: stdVersionId,
        workItemId: outsiderWork!.id,
        role: "execution_proof",
        note: "ربط متوقع فشله ذريًا",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const leftAfterCommit = await db
      .select()
      .from(assetStandardLinks)
      .where(and(eq(assetStandardLinks.assetId, orgAAsset!.id), eq(assetStandardLinks.standardVersionId, stdVersionId)));
    expect(leftAfterCommit).toHaveLength(0);

    await expect(
      tACaller.smartEvidence.rejectAndAttachManual({
        assetId: orgAAsset!.id,
        standardVersionId: stdVersionId,
        workItemId: outsiderWork!.id,
        role: "execution_proof",
        note: "رفض متوقع فشله ذريًا",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const leftAfterReject = await db
      .select()
      .from(assetStandardLinks)
      .where(and(eq(assetStandardLinks.assetId, orgAAsset!.id), eq(assetStandardLinks.standardVersionId, stdVersionId)));
    expect(leftAfterReject).toHaveLength(0);
  });

  it("G-07 [HIGH]: Reviewer with personal_performance_reuse ShareGrant cannot mutate org assetStandardLinks", async () => {
    const oA = callers(ownerA);
    const rev = callers(reviewerA);

    const orgAsset = await oA.domain.asset.createReference({
      title: "شاهد مدرسي للمراجعة فقط T5",
      kind: "text",
      text: "محتوى الشاهد المدرسي",
      ownerType: "organization",
      organizationId: orgAId,
    });
    await oA.shareGrant.createAssetPersonalReuse({
      assetId: orgAsset!.id,
      granteeUserId: reviewerA.id,
      piiStripped: true,
      sanitizedTitle: "شاهد مأذون للقراءة فقط",
    });

    await expect(
      rev.standards.linkAsset({
        assetId: orgAsset!.id,
        standardVersionId: stdVersionId,
        note: "محاولة تعديل غير مصرحة",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const db = (await getDb())!;
    const links = await db
      .select()
      .from(assetStandardLinks)
      .where(eq(assetStandardLinks.assetId, orgAsset!.id));
    expect(links).toHaveLength(0);
  });

  it("G-08 [MEDIUM]: Wait-duty get and list({ dutyId }) isolate records from other non-admin teachers in the same school", async () => {
    const duty = await assignWaitDutyForUser(ownerA.id, {
      organizationId: orgAId,
      day: "Monday",
      period: 3,
      classRoom: "5/ب",
      teacherUserId: teacherA.id,
      absentTeacherLabel: "أ. غائب سري",
    });
    await submitWaitDutyExecutionForUser(teacherA.id, {
      dutyId: duty.id,
      idempotencyKey: `wd-exec-${randomUUID().slice(0, 8)}`,
      activityTitle: "نشاط قرائي",
    });

    await expect(getWaitDutyForUser(teacherB.id, duty.id)).rejects.toThrow(
      SchoolModuleAccessError,
    );
    await expect(
      listWaitDutiesForUser(teacherB.id, { organizationId: orgAId, dutyId: duty.id }),
    ).rejects.toThrow(SchoolModuleAccessError);

    const teacherAOwn = await getWaitDutyForUser(teacherA.id, duty.id);
    expect(teacherAOwn.id).toBe(duty.id);
    const ownerView = await listWaitDutiesForUser(ownerA.id, {
      organizationId: orgAId,
      dutyId: duty.id,
    });
    expect(ownerView.items).toHaveLength(1);
  });

  it("Gap 1 [HIGH]: Report snapshot freeze and portfolio template clone enforce resolveRedactedShareGrantTitle", async () => {
    const db = (await getDb())!;
    const oA = callers(ownerA);
    const tA = callers(teacherA);
    const tB = callers(teacherB);

    // 1a) Report snapshot freeze via ShareGrant with "" and "   " sanitizedTitle
    const piiOrgAsset = await oA.domain.asset.createReference({
      title: "محضر حالة الطالب سالم القحطاني 1087654321",
      kind: "text",
      text: "سلوك الطالب سالم القحطاني في المختبر",
      ownerType: "organization",
      organizationId: orgAId,
    });
    expect(piiOrgAsset).toBeTruthy();

    const assetGrant = await oA.shareGrant.createAssetPersonalReuse({
      assetId: piiOrgAsset!.id,
      granteeUserId: teacherA.id,
      piiStripped: true,
      sanitizedTitle: "شاهد مأذون",
    });

    const personalReport = await tA.domain.work.create({
      title: "تقرير أداء شخصي — فحص تجميد النسخة",
      type: "report",
      ownerType: "personal",
    });
    await linkAssetToWorkForUser(teacherA.id, {
      workItemId: personalReport!.id,
      assetId: piiOrgAsset!.id,
      role: "execution_proof",
      caption: "إثبات تنفيذ عبر منحة",
    });

    const draftState1 = await tA.reportDraft.get({ workItemId: personalReport!.id });
    const saved1 = await tA.reportDraft.save({
      ...reportDraftSaveInput(draftState1.draft, {
        workItemId: personalReport!.id,
        expectedRevision: draftState1.draft.revision,
        fields: { summary: "ملخص الأداء" },
        evidenceAssetIds: [piiOrgAsset!.id],
      }),
      fieldDefinitions: draftState1.draft.fieldDefinitions.map(f => ({
        key: f.key,
        label: f.label,
        type: f.type,
        ...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {}),
        ...(f.options !== undefined ? { options: [...f.options] } : {}),
        ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
        ...(f.rows !== undefined ? { rows: f.rows } : {}),
      })),
    });

    // Simulate empty sanitizedTitle in DB -> MUST freeze as "شاهد مدرسي مأذون", never raw asset.title
    await db.update(shareGrants).set({ sanitizedTitle: "" }).where(eq(shareGrants.id, assetGrant.id));
    const v1 = await tA.reportDraft.createVersion({
      workItemId: personalReport!.id,
      expectedRevision: saved1.revision,
      reason: "تثبيت مع عنوان فارغ",
    });
    const snap1 = v1.version.snapshot as { assets: Array<{ title: string }> };
    expect(snap1.assets[0]?.title).toBe("شاهد مدرسي مأذون");
    expect(snap1.assets[0]?.title).not.toContain("سالم القحطاني");
    expect(snap1.assets[0]?.title).not.toContain("1087654321");

    // Simulate whitespace-only sanitizedTitle in DB -> MUST also fall back to "شاهد مدرسي مأذون"
    await db.update(shareGrants).set({ sanitizedTitle: "   " }).where(eq(shareGrants.id, assetGrant.id));
    const draftState2 = await tA.reportDraft.get({ workItemId: personalReport!.id });
    const saved2 = await tA.reportDraft.save({
      ...reportDraftSaveInput(draftState2.draft, {
        workItemId: personalReport!.id,
        expectedRevision: draftState2.draft.revision,
        fields: { summary: "ملخص الأداء محدث" },
        evidenceAssetIds: [piiOrgAsset!.id],
      }),
      fieldDefinitions: draftState2.draft.fieldDefinitions.map(f => ({
        key: f.key,
        label: f.label,
        type: f.type,
        ...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {}),
        ...(f.options !== undefined ? { options: [...f.options] } : {}),
        ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
        ...(f.rows !== undefined ? { rows: f.rows } : {}),
      })),
    });
    const v2 = await tA.reportDraft.createVersion({
      workItemId: personalReport!.id,
      expectedRevision: saved2.revision,
      reason: "تثبيت مع عنوان مسافات",
    });
    const snap2 = v2.version.snapshot as { assets: Array<{ title: string }> };
    expect(snap2.assets[0]?.title).toBe("شاهد مدرسي مأذون");

    // 1b) Portfolio template clone with PII or whitespace sanitizedTitle in DB
    const srcPersonalAsset = await tA.domain.asset.createReference({
      title: "شاهد شخصي للقالب T5",
      kind: "text",
      text: "محتوى الشاهد الشخصي",
      ownerType: "personal",
    });
    const srcPortfolio = await tA.domain.work.create({
      title: "ملف إنجاز معلم للنسخ T5",
      type: "portfolio",
      ownerType: "personal",
    });
    await tA.portfolioDraft.save({
      workItemId: srcPortfolio!.id,
      expectedRevision: 0,
      introduction: "مقدمة القالب",
      entries: [
        {
          id: "sec-1",
          sectionTitle: "الإنجازات المهنية",
          kind: "asset",
          refId: srcPersonalAsset!.id,
        },
      ],
    });
    await tA.portfolioDraft.createVersion({
      workItemId: srcPortfolio!.id,
      expectedRevision: 1,
      reason: "نسخة قالب",
    });
    const cloneGrant = await createPortfolioShareGrantForUser(teacherA.id, {
      workItemId: srcPortfolio!.id,
      purpose: "portfolio_template_clone",
      sanitizedTitle: "قالب نظيف",
    });

    await db
      .update(shareGrants)
      .set({ sanitizedTitle: "قالب الطالب فهد 1098765432" })
      .where(eq(shareGrants.id, cloneGrant!.id));
    const clonedPii = await tB.shareGrant.clonePortfolioTemplate({ token: cloneGrant!.token! });
    expect(clonedPii.title).not.toContain("1098765432");
    expect(clonedPii.title).toContain("[هوية محجوبة]");

    await db
      .update(shareGrants)
      .set({ sanitizedTitle: "   " })
      .where(eq(shareGrants.id, cloneGrant!.id));
    const clonedWs = await tB.shareGrant.clonePortfolioTemplate({ token: cloneGrant!.token! });
    expect(clonedWs.title).toBe("ملف إنجاز من قالب: جديد");
  });

  it("Gap 2 [HIGH]: performanceEvidence.save blocks ShareGrant write escalation and resets verification on caption edit", async () => {
    const db = (await getDb())!;
    const oA = callers(ownerA);
    const tA = callers(teacherA);
    const rev = callers(reviewerA);

    const firstCriterion = TEACHER_PERFORMANCE_MODEL.criteria[0]!;
    const [teacherStdRow] = await db
      .select({ id: standardVersions.id })
      .from(standardVersions)
      .where(
        and(
          eq(standardVersions.standardKey, firstCriterion.key),
          eq(standardVersions.version, TEACHER_PERFORMANCE_MODEL.version),
        ),
      )
      .limit(1);
    expect(teacherStdRow).toBeTruthy();

    // 2a) Reviewer with personal_performance_reuse ShareGrant CANNOT write org assetStandardLinks via performanceEvidence.save
    const revOrgAsset = await oA.domain.asset.createReference({
      title: "شاهد مدرسي للمراجعة T5 Gap2",
      kind: "text",
      text: "محتوى الشاهد",
      ownerType: "organization",
      organizationId: orgAId,
    });
    await oA.shareGrant.createAssetPersonalReuse({
      assetId: revOrgAsset!.id,
      granteeUserId: reviewerA.id,
      piiStripped: true,
      sanitizedTitle: "شاهد مأذون للمراجعة فقط",
    });

    await rev.domain.performanceEvidence.save({
      organizationId: orgAId,
      ratings: { [firstCriterion.id]: { score: 4 } },
      assetLinks: [
        { standardKey: firstCriterion.key, assetId: revOrgAsset!.id, caption: "محاولة ربط من مراجع بوجود منحة" },
      ],
    });
    await rev.domain.performanceEvidence.save({
      ratings: { [firstCriterion.id]: { score: 4 } },
      assetLinks: [
        { standardKey: firstCriterion.key, assetId: revOrgAsset!.id, caption: "محاولة ربط دون تحديد المدرسة" },
      ],
    });
    const escalatedLinks = await db
      .select()
      .from(assetStandardLinks)
      .where(eq(assetStandardLinks.assetId, revOrgAsset!.id));
    expect(escalatedLinks).toHaveLength(0);

    // 2b) Changing caption on a verified link via performanceEvidence.save resets verificationStatus to pending_review
    const memberOrgAsset = await tA.domain.asset.createReference({
      title: "شاهد معلم أ للتحقق T5 Gap2",
      kind: "text",
      text: "شاهد تطبيق عملي",
      ownerType: "organization",
      organizationId: orgAId,
    });
    await tA.domain.performanceEvidence.save({
      organizationId: orgAId,
      ratings: { [firstCriterion.id]: { score: 5 } },
      assetLinks: [
        { standardKey: firstCriterion.key, assetId: memberOrgAsset!.id, caption: "وصف أولي موثق" },
      ],
    });

    await oA.standards.verifyAssetLink({
      assetId: memberOrgAsset!.id,
      standardVersionId: teacherStdRow!.id,
      decision: "verified",
      note: "تم التحقق البشري",
    });

    const [verifiedLink] = await db
      .select()
      .from(assetStandardLinks)
      .where(
        and(
          eq(assetStandardLinks.assetId, memberOrgAsset!.id),
          eq(assetStandardLinks.standardVersionId, teacherStdRow!.id),
        ),
      )
      .limit(1);
    expect(verifiedLink?.verificationStatus).toBe("verified");
    expect(verifiedLink?.verifiedByUserId).toBe(ownerA.id);

    // Re-saving with unchanged caption preserves verified status
    await tA.domain.performanceEvidence.save({
      organizationId: orgAId,
      ratings: { [firstCriterion.id]: { score: 5 } },
      assetLinks: [
        { standardKey: firstCriterion.key, assetId: memberOrgAsset!.id, caption: "وصف أولي موثق" },
      ],
    });
    const [unchangedLink] = await db
      .select()
      .from(assetStandardLinks)
      .where(eq(assetStandardLinks.id, verifiedLink!.id))
      .limit(1);
    expect(unchangedLink?.verificationStatus).toBe("verified");

    // Re-saving with modified caption MUST reset verificationStatus & clear verifier metadata
    await tA.domain.performanceEvidence.save({
      organizationId: orgAId,
      ratings: { [firstCriterion.id]: { score: 5 } },
      assetLinks: [
        { standardKey: firstCriterion.key, assetId: memberOrgAsset!.id, caption: "وصف معدل بعد التحقق" },
      ],
    });
    const [tamperedLink] = await db
      .select()
      .from(assetStandardLinks)
      .where(eq(assetStandardLinks.id, verifiedLink!.id))
      .limit(1);
    expect(tamperedLink?.note).toBe("وصف معدل بعد التحقق");
    expect(tamperedLink?.verificationStatus).toBe("pending_review");
    expect(tamperedLink?.verifiedByUserId).toBeNull();
    expect(tamperedLink?.verifiedAt).toBeNull();
    expect(tamperedLink?.verificationNote).toBeNull();
  });

  it("Gap 3 [MEDIUM-HIGH]: Enforces startsAt/endsAt validity window in hasAcademicRoleInTx and getExamSpecAnswerKeyForUser", async () => {
    const db = (await getDb())!;
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    const twoWeeksAgo = new Date(now.getTime() - 14 * 86_400_000);
    const oneWeekAgo = new Date(now.getTime() - 7 * 86_400_000);
    const nextWeek = new Date(now.getTime() + 7 * 86_400_000);
    const nextMonth = new Date(now.getTime() + 30 * 86_400_000);

    const exam = await createExamSpecForUser(ownerA.id, {
      organizationId: orgAId,
      title: "اختبار سري التوقيت T5 Gap3",
      subject: "العلوم",
      grade: "السادس",
      maxScore: 20,
      skills: [{ name: "الاستنتاج", weightPercent: 100 }],
      answerKey: { q1: "أ" },
    });

    // 3a) Member with future-dated startsAt deputy-academic assignment CANNOT read answerKey or create supVisit
    await db.insert(workAssignments).values({
      organizationId: orgAId,
      issuerUserId: ownerA.id,
      assigneeUserId: teacherB.id,
      rolePackId: "deputy-academic",
      startsAt: nextWeek,
      endsAt: nextMonth,
      status: "active",
    });

    await expect(getExamSpecAnswerKeyForUser(teacherB.id, exam.id)).rejects.toThrow(
      SchoolModuleAccessError,
    );
    await expect(
      callers(teacherB).domain.schoolModules.examSpec.getAnswerKey({ id: exam.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      createSupVisitForUser(teacherB.id, {
        organizationId: orgAId,
        teacherUserId: teacherA.id,
        toolScore: 8,
        toolMax: 10,
        recommendation: "محاولة زيارة بتكليف مستقبلي",
      }),
    ).rejects.toThrow(SchoolModuleAccessError);
    await expect(
      callers(teacherB).domain.schoolModules.supVisit.create({
        organizationId: orgAId,
        teacherUserId: teacherA.id,
        toolScore: 8,
        toolMax: 10,
        recommendation: "محاولة زيارة عبر الراوتر بتكليف مستقبلي",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // 3b) Admin holding an EXPIRED deputy-academic assignment + ACTIVE student-counselor assignment CANNOT unlock answerKey
    const adminOpenId = `t5-adm-${randomUUID().slice(0, 8)}`;
    const [admIns] = await db.insert(users).values({
      openId: adminOpenId,
      name: "إداري بتكليف منتهٍ T5",
      email: `${adminOpenId}@example.test`,
      role: "user",
    });
    const adminUserId = Number(admIns.insertId);
    createdUserIds.push(adminUserId);
    const [adminUser] = await db.select().from(users).where(eq(users.id, adminUserId));

    await db.insert(memberships).values({
      organizationId: orgAId,
      userId: adminUserId,
      role: "admin",
      status: "active",
    });
    await db.insert(workAssignments).values([
      {
        organizationId: orgAId,
        issuerUserId: ownerA.id,
        assigneeUserId: adminUserId,
        rolePackId: "deputy-academic",
        startsAt: twoWeeksAgo,
        endsAt: oneWeekAgo, // expired while status remains "active"
        status: "active",
      },
      {
        organizationId: orgAId,
        issuerUserId: ownerA.id,
        assigneeUserId: adminUserId,
        rolePackId: "student-counselor",
        startsAt: yesterday,
        endsAt: nextWeek,
        status: "active",
      },
    ]);

    await expect(getExamSpecAnswerKeyForUser(adminUserId, exam.id)).rejects.toThrow(
      SchoolModuleAccessError,
    );
    await expect(
      callers(adminUser!).domain.schoolModules.examSpec.getAnswerKey({ id: exam.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("Gap 4 [MEDIUM]: createActionReport rejects out-of-org, suspended, and personal ownerUserId without leaking names or locking saveCycle", async () => {
    const db = (await getDb())!;
    const oA = callers(ownerA);
    const tA = callers(teacherA);
    const indicatorKey = SELF_EVALUATION_INDICATORS[0]!.key;

    const orgCycle = (await oA.domain.selfEvaluation.createCycle({
      title: "دورة تقويم مدرسية T5 Gap4",
      ownerType: "organization",
      organizationId: orgAId,
      schoolCategory: "government",
    }))!;

    // Out-of-org user (outsider is only in orgB) rejected
    await expect(
      oA.domain.selfEvaluation.createActionReport({
        workItemId: orgCycle.work.id,
        indicatorKey,
        goal: "رفع نواتج التعلم بنسبة 10%",
        action: "تطبيق خطة إثرائية",
        ownerUserId: outsider.id,
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("مسؤول إجراء التحسين يجب أن يكون عضوًا نشطًا في المدرسة"),
    });

    // Suspended member of orgA rejected
    const suspOpenId = `t5-susp-${randomUUID().slice(0, 8)}`;
    const [suspIns] = await db.insert(users).values({
      openId: suspOpenId,
      name: "عضو معلق سري T5",
      email: `${suspOpenId}@example.test`,
      role: "user",
    });
    const suspendedMemberId = Number(suspIns.insertId);
    createdUserIds.push(suspendedMemberId);
    await db.insert(memberships).values({
      organizationId: orgAId,
      userId: suspendedMemberId,
      role: "member",
      status: "suspended",
    });

    await expect(
      oA.domain.selfEvaluation.createActionReport({
        workItemId: orgCycle.work.id,
        indicatorKey,
        goal: "هدف بمعلق",
        action: "إجراء بمعلق",
        ownerUserId: suspendedMemberId,
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("مسؤول إجراء التحسين يجب أن يكون عضوًا نشطًا في المدرسة"),
    });

    // Verify no broken action was appended and saveCycle still works cleanly
    const cycleAfterRejects = await oA.domain.selfEvaluation.getCycle({ workItemId: orgCycle.work.id });
    expect(cycleAfterRejects.draft.improvementActions).toHaveLength(0);
    const savedCycle = await oA.domain.selfEvaluation.saveCycle({
      workItemId: orgCycle.work.id,
      expectedRevision: cycleAfterRejects.draft.revision,
      executiveSummary: "ملخص تنفيذي سليم بعد رفض الإسناد الخارجي",
      assessments: {},
      improvementActions: [],
    });
    expect(savedCycle.draft.revision).toBe(cycleAfterRejects.draft.revision + 1);

    // Personal cycle rejects ownerUserId
    const personalCycle = (await tA.domain.selfEvaluation.createCycle({
      title: "دورة تقويم شخصية T5 Gap4",
      ownerType: "personal",
    }))!;
    await expect(
      tA.domain.selfEvaluation.createActionReport({
        workItemId: personalCycle.work.id,
        indicatorKey,
        goal: "هدف شخصي",
        action: "إجراء شخصي",
        ownerUserId: ownerA.id,
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("لا يمكن إسناد إجراء التحسين الشخصي لمستخدم آخر"),
    });
  });

  it("Iteration 4 Gap 1 [MEDIUM]: surveyPoll.linkToReport updates active reports and rejects archived reports with CONFLICT without mutating draft or revision", async () => {
    const db = (await getDb())!;
    const oA = callers(ownerA);

    const report = await oA.domain.work.create({
      title: "تقرير فعالية معياري لربط الاستبانة T5",
      type: "report",
      ownerType: "organization",
      organizationId: orgAId,
    });
    expect(report).toBeTruthy();

    const initialDraft = await oA.reportDraft.get({ workItemId: report!.id });
    const saved = await oA.reportDraft.save({
      ...reportDraftSaveInput(initialDraft.draft, {
        workItemId: report!.id,
        expectedRevision: initialDraft.draft.revision,
        fields: {
          summary: "ملخص تنفيذي أولي",
          results: "النتيجة الأساسية قبل الربط",
          impact: "أثر مثبت لا يتبدل",
        },
      }),
      fieldDefinitions: initialDraft.draft.fieldDefinitions.map(f => ({
        key: f.key,
        label: f.label,
        type: f.type,
        ...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {}),
        ...(f.options !== undefined ? { options: [...f.options] } : {}),
        ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
        ...(f.rows !== undefined ? { rows: f.rows } : {}),
      })),
    });

    const activePoll = await oA.domain.schoolModules.surveyPoll.create({
      organizationId: orgAId,
      title: "استبانة رضا التقرير النشط T5",
      invitedCount: 20,
      anonymous: true,
    });
    await oA.domain.schoolModules.surveyPoll.submitResponse({
      surveyId: activePoll.id,
      responsesCount: 15,
      satisfactionPercent: 90,
    });

    // 1) Active organization report succeeds: fields.results updated and revision increments
    const linkedActive = await oA.domain.schoolModules.surveyPoll.linkToReport({
      pollId: activePoll.id,
      workItemId: report!.id,
    });
    expect(linkedActive.linkedField).toBe("results");
    expect(linkedActive.satisfactionPercent).toBe(90);

    const afterActiveLink = await oA.reportDraft.get({ workItemId: report!.id });
    expect(afterActiveLink.draft.revision).toBe(saved.revision + 1);
    expect(afterActiveLink.draft.fields.results).toContain("النتيجة الأساسية قبل الربط");
    expect(afterActiveLink.draft.fields.results).toContain("استبانة رضا التقرير النشط T5");
    expect(afterActiveLink.draft.fields.results).toContain("90%");
    expect(afterActiveLink.draft.fields.impact).toBe("أثر مثبت لا يتبدل");

    // 2) Archive the report -> subsequent linkToReport MUST reject with CONFLICT and leave fields & revision unchanged
    await db
      .update(workItems)
      .set({ status: "archived" })
      .where(eq(workItems.id, report!.id));

    const secondPoll = await oA.domain.schoolModules.surveyPoll.create({
      organizationId: orgAId,
      title: "استبانة محاولة تعديل تقرير مؤرشف T5",
      invitedCount: 10,
      anonymous: true,
    });
    await oA.domain.schoolModules.surveyPoll.submitResponse({
      surveyId: secondPoll.id,
      responsesCount: 8,
      satisfactionPercent: 85,
    });

    await expect(
      oA.domain.schoolModules.surveyPoll.linkToReport({
        pollId: secondPoll.id,
        workItemId: report!.id,
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
    });

    const afterArchivedAttempt = await oA.reportDraft.get({ workItemId: report!.id });
    expect(afterArchivedAttempt.draft.revision).toBe(afterActiveLink.draft.revision);
    expect(afterArchivedAttempt.draft.fields).toEqual(afterActiveLink.draft.fields);
    expect(afterArchivedAttempt.draft.fields.results).not.toContain(
      "استبانة محاولة تعديل تقرير مؤرشف T5",
    );

    const secondPollState = await oA.domain.schoolModules.surveyPoll.getResults({
      pollId: secondPoll.id,
    });
    expect(secondPollState.linkedWorkItemId).toBeNull();
  });

  it("Iteration 5 Gap 1 [HIGH]: surveyPoll.submitResponse requires SURV-POLL scope for batch aggregate fields and rejects partial satisfactionPercent without responsesCount", async () => {
    const db = (await getDb())!;
    const oA = callers(ownerA);
    const tA = callers(teacherA);
    const lab = callers(synLab);

    const poll = await oA.domain.schoolModules.surveyPoll.create({
      organizationId: orgAId,
      title: "استبانة اختبار منع التجاوز الإجمالي T5",
      invitedCount: 20,
      anonymous: true,
    });

    // Individual responses from teacherA and ownerA (score=20 each -> 2/20 valid, 20% satisfaction, 10% response rate)
    await tA.domain.schoolModules.surveyPoll.submitResponse({
      pollId: poll.id,
      score: 20,
      answers: { q1: "ممتاز" },
    });
    await oA.domain.schoolModules.surveyPoll.submitResponse({
      pollId: poll.id,
      score: 20,
      answers: { q1: "جيد جداً" },
    });

    const beforeAttempt = await oA.domain.schoolModules.surveyPoll.getResults({
      pollId: poll.id,
    });
    expect(beforeAttempt.validResponseCount).toBe(2);
    expect(beforeAttempt.satisfactionPercent).toBe(20);
    expect(beforeAttempt.responseRatePercent).toBe(10);

    // Unauthorized org members (plain teacher & LAB-INV specialist without SURV-POLL scope)
    // MUST be rejected with FORBIDDEN for both full batch override and partial satisfactionPercent.
    for (const unauth of [tA, lab]) {
      await expect(
        unauth.domain.schoolModules.surveyPoll.submitResponse({
          pollId: poll.id,
          responsesCount: 20,
          satisfactionPercent: 100,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        unauth.domain.schoolModules.surveyPoll.submitResponse({
          pollId: poll.id,
          satisfactionPercent: 100,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }

    // Genuine individual metrics and batchSummaryJson remain completely untouched
    const afterUnauth = await oA.domain.schoolModules.surveyPoll.getResults({
      pollId: poll.id,
    });
    expect(afterUnauth.validResponseCount).toBe(2);
    expect(afterUnauth.satisfactionPercent).toBe(20);
    expect(afterUnauth.responseRatePercent).toBe(10);

    const [pollRowAfterUnauth] = await db
      .select({ batchSummaryJson: surveyPolls.batchSummaryJson })
      .from(surveyPolls)
      .where(eq(surveyPolls.id, poll.id))
      .limit(1);
    expect(pollRowAfterUnauth?.batchSummaryJson).toBeNull();

    // Authorized SURV-POLL user omitting responsesCount when sending satisfactionPercent gets BAD_REQUEST
    await expect(
      oA.domain.schoolModules.surveyPoll.submitResponse({
        pollId: poll.id,
        satisfactionPercent: 85,
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("حدد عدد الاستجابات عند إرسال الملخص الإجمالي"),
    });

    // Authorized SURV-POLL batch submission succeeds and updates aggregate metrics
    const batchRes = await oA.domain.schoolModules.surveyPoll.submitResponse({
      pollId: poll.id,
      responsesCount: 20,
      satisfactionPercent: 95,
    });
    expect(batchRes.responsesCount).toBe(20);
    expect(batchRes.satisfactionPercent).toBe(95);

    const afterAuthBatch = await oA.domain.schoolModules.surveyPoll.getResults({
      pollId: poll.id,
    });
    expect(afterAuthBatch.validResponseCount).toBe(20);
    expect(afterAuthBatch.satisfactionPercent).toBe(95);
    expect(afterAuthBatch.responseRatePercent).toBe(100);
  });

  it("Iteration 6 Gap 1 [HIGH]: devInd.transition blocks agreed_active principal-approval bypass, enforces principalApproved before evaluated, and blocks reopening evaluated plans", async () => {
    const db = (await getDb())!;
    const oA = callers(ownerA);
    const tA = callers(teacherA);

    const proofAsset = await tA.domain.asset.createReference({
      title: "شاهد إنجاز خطة التطوير T5 Iter6",
      kind: "text",
      text: "تطبيق استراتيجيات التقويم التكويني في الصف.",
      ownerType: "organization",
      organizationId: orgAId,
    });
    expect(proofAsset).toBeTruthy();

    const plan = await tA.domain.schoolModules.devInd.create({
      organizationId: orgAId,
      userId: teacherA.id,
      standardKey: "SA-TEACHER-PERF-11",
      title: "خطة تطوير فردية محمية من التجاوز T5",
      dueDate: "2026-12-25",
    });
    expect(plan.status).toBe("proposed");
    expect(plan.principalApproved).toBe(false);

    // (a) Plain teacher calling devInd.transition({ nextStatus: "agreed_active" }) on "proposed" rejects
    // and preserves status === "proposed" and principalApproved === false
    await expect(
      tA.domain.schoolModules.devInd.transition({
        id: plan.id,
        nextStatus: "agreed_active",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Even owner/admin calling transition({ nextStatus: "agreed_active" }) rejects (must use devInd.approve)
    await expect(
      oA.domain.schoolModules.devInd.transition({
        id: plan.id,
        nextStatus: "agreed_active",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const [rowAfterBypass] = await db
      .select({
        status: schoolModuleRecords.status,
        payloadJson: schoolModuleRecords.payloadJson,
      })
      .from(schoolModuleRecords)
      .where(eq(schoolModuleRecords.id, plan.id))
      .limit(1);
    expect(rowAfterBypass?.status).toBe("proposed");
    expect((rowAfterBypass?.payloadJson as Record<string, unknown>)?.principalApproved).toBe(false);

    // (b) devInd.transition({ nextStatus: "evaluated", proofAssetId }) without prior two-party agreed_active rejects with CONFLICT
    await expect(
      tA.domain.schoolModules.devInd.transition({
        id: plan.id,
        nextStatus: "evaluated",
        proofAssetId: proofAsset!.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const [rowAfterEvalAttempt] = await db
      .select({ status: schoolModuleRecords.status })
      .from(schoolModuleRecords)
      .where(eq(schoolModuleRecords.id, plan.id))
      .limit(1);
    expect(rowAfterEvalAttempt?.status).toBe("proposed");

    // Also test tampered/unapproved agreed_active row (status="agreed_active" but principalApproved=false)
    const tamperedPlan = await tA.domain.schoolModules.devInd.create({
      organizationId: orgAId,
      userId: teacherA.id,
      standardKey: "SA-TEACHER-PERF-04",
      title: "خطة غير معتمدة من المدير",
    });
    await db
      .update(schoolModuleRecords)
      .set({ status: "agreed_active" })
      .where(eq(schoolModuleRecords.id, tamperedPlan.id));

    await expect(
      tA.domain.schoolModules.devInd.transition({
        id: tamperedPlan.id,
        nextStatus: "evaluated",
        proofAssetId: proofAsset!.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // (c) Legitimate two-party approval: teacher approves -> proposed, owner approves -> agreed_active (principalApproved: true)
    const step1 = await tA.domain.schoolModules.devInd.approve({ id: plan.id });
    expect(step1.status).toBe("proposed");
    expect(step1.employeeApproved).toBe(true);
    expect(step1.principalApproved).toBe(false);

    const step2 = await oA.domain.schoolModules.devInd.approve({ id: plan.id });
    expect(step2.status).toBe("agreed_active");
    expect(step2.employeeApproved).toBe(true);
    expect(step2.principalApproved).toBe(true);

    // Legitimate transition to "evaluated" with proofAssetId succeeds
    const evaluated = await tA.domain.schoolModules.devInd.transition({
      id: plan.id,
      nextStatus: "evaluated",
      proofAssetId: proofAsset!.id,
    });
    expect(evaluated.status).toBe("evaluated");
    expect(evaluated.proofAssetId).toBe(proofAsset!.id);

    // Reopening from terminal "evaluated" via transition OR approve MUST reject with CONFLICT
    await expect(
      tA.domain.schoolModules.devInd.transition({
        id: plan.id,
        nextStatus: "agreed_active",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      oA.domain.schoolModules.devInd.transition({
        id: plan.id,
        nextStatus: "agreed_active",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      tA.domain.schoolModules.devInd.approve({ id: plan.id }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      oA.domain.schoolModules.devInd.approve({ id: plan.id }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const [finalRow] = await db
      .select({
        status: schoolModuleRecords.status,
        payloadJson: schoolModuleRecords.payloadJson,
      })
      .from(schoolModuleRecords)
      .where(eq(schoolModuleRecords.id, plan.id))
      .limit(1);
    expect(finalRow?.status).toBe("evaluated");
    expect((finalRow?.payloadJson as Record<string, unknown>)?.principalApproved).toBe(true);
    expect((finalRow?.payloadJson as Record<string, unknown>)?.proofAssetId).toBe(proofAsset!.id);
  });

  it("Iteration 6 Sibling Sweep [MEDIUM]: SAFE-LOG closed state immutability, BEH-CASE action_applied non-downgrade, and SE-IMPROVE double-closure rejection", async () => {
    const db = (await getDb())!;
    const oA = callers(ownerA);
    const rA = callers(reviewerA);
    const csl = callers(synCounselor);

    // 1) SAFE-LOG: closed safety log rejects assignHazard and second close with CONFLICT
    const safeProof1 = await oA.domain.asset.createReference({
      title: "شاهد إغلاق السلامة الأول T5",
      kind: "text",
      text: "تم استبدال الطفاية وتوثيق الفحص.",
      ownerType: "organization",
      organizationId: orgAId,
    });
    const safeProof2 = await oA.domain.asset.createReference({
      title: "شاهد إغلاق ثانٍ مرفوض T5",
      kind: "text",
      text: "محاولة استبدال شاهد الإغلاق.",
      ownerType: "organization",
      organizationId: orgAId,
    });
    const hazard = await oA.domain.schoolModules.safetyLog.create({
      organizationId: orgAId,
      finding: "ملاحظة سلامة لاختبار الإغلاق النهائي T5",
      assigneeUserId: teacherA.id,
    });
    const closedHazard = await oA.domain.schoolModules.safetyLog.close({
      id: hazard.id,
      proofAssetId: safeProof1!.id,
    });
    expect(closedHazard.status).toBe("closed");

    await expect(
      oA.domain.schoolModules.safetyLog.assignHazard({
        id: hazard.id,
        assigneeUserId: teacherB.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      oA.domain.schoolModules.safetyLog.close({
        id: hazard.id,
        proofAssetId: safeProof2!.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const [hazardRow] = await db
      .select({
        status: schoolModuleRecords.status,
        assigneeUserId: schoolModuleRecords.assigneeUserId,
        payloadJson: schoolModuleRecords.payloadJson,
      })
      .from(schoolModuleRecords)
      .where(eq(schoolModuleRecords.id, hazard.id))
      .limit(1);
    expect(hazardRow?.status).toBe("closed");
    expect(hazardRow?.assigneeUserId).toBe(teacherA.id);
    expect((hazardRow?.payloadJson as Record<string, unknown>)?.proofAssetId).toBe(safeProof1!.id);

    // 2) BEH-CASE: action_applied status cannot be downgraded back to classified
    const beh = await csl.domain.schoolModules.behaviorCase.create({
      organizationId: orgAId,
      studentCode: "STU-ITER6-BEH",
      incidentType: "absence_unclassified",
    });
    await csl.domain.schoolModules.behaviorCase.logEvent({
      recordId: beh.id,
      eventType: "classify_absence",
      idempotencyKey: `iter6-cls-${beh.id}`,
      classification: "unexcused",
    });
    const applied = await csl.domain.schoolModules.behaviorCase.logEvent({
      recordId: beh.id,
      eventType: "discipline_action",
      idempotencyKey: `iter6-act-${beh.id}`,
      actionTitle: "توجيه سلوكي",
    });
    expect(applied.status).toBe("action_applied");

    const followUp = await csl.domain.schoolModules.behaviorCase.logEvent({
      recordId: beh.id,
      eventType: "follow_up_note",
      idempotencyKey: `iter6-fup-${beh.id}`,
      classification: "excused",
      notes: "ملاحظة متابعة لاحقة",
    });
    expect(followUp.status).toBe("action_applied");

    // 3) SE-IMPROVE: closed improvement action rejects a second approveActionClosure call with CONFLICT
    const indicatorKey = SELF_EVALUATION_INDICATORS[0]!.key;
    const seCycle = (await oA.domain.selfEvaluation.createCycle({
      title: "دورة تقويم لاختبار منع إعادة الإغلاق T5",
      ownerType: "organization",
      organizationId: orgAId,
      schoolCategory: "government",
    }))!;
    const savedSe = await oA.domain.selfEvaluation.saveCycle({
      workItemId: seCycle.work.id,
      expectedRevision: seCycle.draft.revision,
      schoolCategory: "government",
      executiveSummary: "ملخص دورة",
      assessments: {},
      improvementActions: [
        {
          id: "act-iter6-close-once",
          indicatorKey,
          goal: "رفع الإتقان 6/10 إلى 9/10",
          action: "حصص إثرائية",
          ownerName: teacherA.name ?? "معلم",
          ownerUserId: teacherA.id,
          dueDate: "2026-12-30",
          status: "executed_pending_measure",
          linkedWorkItemId: null,
          unit: "٪",
          baseline: 60,
          target: 90,
          postMeasure: 90,
          executionProofAssetId: safeProof1!.id,
          postMeasureEvidenceAssetId: safeProof2!.id,
        },
      ],
    });
    const firstClosure = await rA.domain.selfEvaluation.approveActionClosure({
      workItemId: seCycle.work.id,
      expectedRevision: savedSe.draft.revision,
      actionId: "act-iter6-close-once",
      note: "الاعتماد الأول الأصيل",
    });
    expect(firstClosure.status).toBe("closed");

    await expect(
      rA.domain.selfEvaluation.approveActionClosure({
        workItemId: seCycle.work.id,
        expectedRevision: firstClosure.draft.revision,
        actionId: "act-iter6-close-once",
        note: "محاولة تعديل الاعتماد",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const reloadedSe = await oA.domain.selfEvaluation.getCycle({ workItemId: seCycle.work.id });
    expect(reloadedSe?.draft.improvementActions[0]?.closureApproval?.note).toBe("الاعتماد الأول الأصيل");
  });
});

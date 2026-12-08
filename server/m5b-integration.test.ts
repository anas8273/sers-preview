import { randomUUID } from "node:crypto";
import { eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, users, type User } from "../drizzle/schema";
import {
  assets,
  assetStandardLinks,
  contentBlocks,
  memberships,
  notifications,
  organizations,
  outputs,
  reviewComments,
  reviews,
  standardVersions,
  workAssetLinks,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { shareGrants, workAssignments } from "../drizzle/school-modules";
import { uploadIntents, uploadQuotaBudgets } from "../drizzle/upload-intents";
import { getDb } from "./db";
import { assignmentRouter } from "./assignment-router";
import { shareGrantRouter } from "./share-grant-router";
import { domainRouter } from "./domain-router";
import { reportDraftRouter } from "./report-draft-router";
import { portfolioDraftRouter } from "./portfolio-draft-router";
import { reviewSupportRouter } from "./review-support-router";
import { standardsRouter } from "./standards-router";
import { selfEvaluationRouter } from "./self-evaluation-router";
import { beginUploadIntentForUser } from "./upload-intent-db";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { SELF_EVALUATION_INDICATORS } from "../shared/self-evaluation";
import { reportDraftSaveInput } from "../tests/fixtures/report-draft-contract";

function mutableReportSaveInput(
  draft: Parameters<typeof reportDraftSaveInput>[0],
  overrides: Parameters<typeof reportDraftSaveInput>[1],
) {
  const payload = reportDraftSaveInput(draft, overrides);
  return {
    ...payload,
    fieldDefinitions: payload.fieldDefinitions?.map(f => ({
      key: f.key,
      label: f.label,
      type: f.type,
      ...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {}),
      ...(f.options !== undefined ? { options: [...f.options] } : {}),
      ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
      ...(f.rows !== undefined ? { rows: f.rows } : {}),
    })),
  };
}
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import {
  generatePrivateDocxForWorkVersion,
  generatePrivatePdfForWorkVersion,
} from "./work-version-output-service";
import { inspectNativeDocx } from "../scripts/output-acceptance-helpers";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("M5b MySQL integration — WorkAssignment, ShareGrant, Verification, SE-CYCLE & SE-IMPROVE", () => {
  let principalUser!: User;
  let teacherAUser!: User;
  let teacherBUser!: User;
  let reviewerUser!: User;
  let orgAId = 0;
  let orgBId = 0;

  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];

  const callers = (user: User) => {
    const ctx = { user, req: { ip: "127.0.0.1" } as any, res: {} as any };
    return {
      assignment: assignmentRouter.createCaller(ctx),
      shareGrant: shareGrantRouter.createCaller(ctx),
      domain: domainRouter.createCaller(ctx),
      reportDraft: reportDraftRouter.createCaller(ctx),
      portfolioDraft: portfolioDraftRouter.createCaller(ctx),
      reviewSupport: reviewSupportRouter.createCaller(ctx),
      standards: standardsRouter.createCaller(ctx),
      se: selfEvaluationRouter.createCaller(ctx),
    };
  };

  async function cleanup() {
    if (!createdUserIds.length && !createdOrgIds.length) return;
    const db = (await getDb())!;

    const scopedWorks = await db
      .select({ id: workItems.id })
      .from(workItems)
      .where(
        or(
          inArray(workItems.creatorUserId, createdUserIds),
          inArray(workItems.ownerUserId, createdUserIds),
          createdOrgIds.length
            ? inArray(workItems.ownerOrganizationId, createdOrgIds)
            : eq(workItems.id, -1),
        ),
      );
    const workIds = scopedWorks.map(w => w.id);

    if (workIds.length) {
      const vers = await db
        .select({ id: workVersions.id })
        .from(workVersions)
        .where(inArray(workVersions.workItemId, workIds));
      const vIds = vers.map(v => v.id);
      if (vIds.length) {
        const revRows = await db
          .select({ id: reviews.id })
          .from(reviews)
          .where(inArray(reviews.workVersionId, vIds));
        if (revRows.length) {
          await db
            .delete(reviewComments)
            .where(inArray(reviewComments.reviewId, revRows.map(r => r.id)));
          await db
            .delete(reviews)
            .where(inArray(reviews.id, revRows.map(r => r.id)));
        }
        await db.delete(outputs).where(inArray(outputs.workVersionId, vIds));
        await db.delete(workVersions).where(inArray(workVersions.id, vIds));
      }
      await db.delete(workAssetLinks).where(inArray(workAssetLinks.workItemId, workIds));
      await db.delete(contentBlocks).where(inArray(contentBlocks.workItemId, workIds));
      await db
        .delete(uploadIntents)
        .where(inArray(uploadIntents.workId, workIds));
      await db.delete(workItems).where(inArray(workItems.id, workIds));
    }

    if (createdOrgIds.length) {
      await db
        .delete(shareGrants)
        .where(inArray(shareGrants.organizationId, createdOrgIds));
      await db
        .delete(workAssignments)
        .where(inArray(workAssignments.organizationId, createdOrgIds));
      const scopeKeys = createdOrgIds.map(id => `organization:${id}`);
      await db
        .delete(uploadQuotaBudgets)
        .where(inArray(uploadQuotaBudgets.scopeKey, scopeKeys));
    }

    const scopedAssets = await db
      .select({ id: assets.id })
      .from(assets)
      .where(
        or(
          inArray(assets.creatorUserId, createdUserIds),
          createdOrgIds.length
            ? inArray(assets.ownerOrganizationId, createdOrgIds)
            : eq(assets.id, -1),
        ),
      );
    if (scopedAssets.length) {
      const aIds = scopedAssets.map(a => a.id);
      await db
        .delete(assetStandardLinks)
        .where(inArray(assetStandardLinks.assetId, aIds));
      await db.delete(uploadIntents).where(inArray(uploadIntents.assetId, aIds));
      await db.delete(assets).where(inArray(assets.id, aIds));
    }

    if (createdUserIds.length) {
      await db
        .delete(uploadIntents)
        .where(inArray(uploadIntents.actorUserId, createdUserIds));
      await db
        .delete(shareGrants)
        .where(inArray(shareGrants.createdByUserId, createdUserIds));
      await db
        .delete(auditLogs)
        .where(inArray(auditLogs.actorUserId, createdUserIds));
      await db
        .delete(notifications)
        .where(inArray(notifications.userId, createdUserIds));
    }
    if (createdOrgIds.length) {
      await db
        .delete(memberships)
        .where(inArray(memberships.organizationId, createdOrgIds));
      await db
        .delete(organizations)
        .where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  }

  beforeAll(async () => {
    assertDisposableMySQL();
    const db = (await getDb())!;
    const tag = randomUUID().slice(0, 8);

    for (const u of [
      { openId: `m5b-prin-${tag}`, name: "قائد المدرسة", email: `prin-${tag}@example.com` },
      { openId: `m5b-ta-${tag}`, name: "المعلم الأول", email: `ta-${tag}@example.com` },
      { openId: `m5b-tb-${tag}`, name: "المعلم البديل", email: `tb-${tag}@example.com` },
      { openId: `m5b-rev-${tag}`, name: "المشرف المراجع", email: `rev-${tag}@example.com` },
    ]) {
      const [ins] = await db.insert(users).values(u);
      createdUserIds.push(Number(ins.insertId));
    }
    const rows = await db.select().from(users).where(inArray(users.id, createdUserIds));
    const map = new Map(rows.map(r => [r.id, r]));
    principalUser = map.get(createdUserIds[0]!)!;
    teacherAUser = map.get(createdUserIds[1]!)!;
    teacherBUser = map.get(createdUserIds[2]!)!;
    reviewerUser = map.get(createdUserIds[3]!)!;

    const [insOrgA] = await db.insert(organizations).values({
      name: `مدرسة التميز ${tag}`,
      status: "active",
    });
    orgAId = Number(insOrgA.insertId);
    createdOrgIds.push(orgAId);

    const [insOrgB] = await db.insert(organizations).values({
      name: `مدرسة أخرى ${tag}`,
      status: "active",
    });
    orgBId = Number(insOrgB.insertId);
    createdOrgIds.push(orgBId);

    await db.insert(memberships).values([
      { organizationId: orgAId, userId: principalUser.id, role: "owner", status: "active" },
      { organizationId: orgAId, userId: teacherAUser.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: teacherBUser.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: reviewerUser.id, role: "reviewer", status: "active" },
      { organizationId: orgBId, userId: principalUser.id, role: "owner", status: "active" },
      { organizationId: orgBId, userId: teacherAUser.id, role: "member", status: "active" },
    ]);

    await db.insert(uploadQuotaBudgets).values({
      scopeKey: `organization:${orgAId}`,
      limitBytes: 50 * 1024 * 1024,
      maxActiveIntents: 10,
      reservedBytes: 0,
      retainedBytes: 0,
      storedBytes: 0,
      activeIntents: 0,
    });
  });

  afterAll(async () => {
    await cleanup();
  });

  it("enforces multi-role WorkAssignment, write-path & upload-intent guards after revoke/reassign, and preserves historical outputs", async () => {
    const p = callers(principalUser);
    const tA = callers(teacherAUser);
    const tB = callers(teacherBUser);

    const now = Date.now();
    const startsAt = new Date(now - 60_000);
    const endsAt = new Date(now + 86_400_000);

    // Same user holds two distinct role packs in the same organization simultaneously
    const assign1 = (await p.assignment.create({
      organizationId: orgAId,
      assigneeUserId: teacherAUser.id,
      rolePackId: "teacher-general",
      title: "تكليف تدريس الرياضيات",
      startsAt,
      endsAt,
    }))!;
    const assign2 = (await p.assignment.create({
      organizationId: orgAId,
      assigneeUserId: teacherAUser.id,
      rolePackId: "gifted-coordinator",
      title: "منسق الموهوبين",
      startsAt,
      endsAt,
    }))!;
    expect(assign1.id).not.toBe(assign2.id);

    const mine = await tA.assignment.listMine({ organizationId: orgAId, activeOnly: true });
    expect(mine.map(a => a.id)).toEqual(expect.arrayContaining([assign1.id, assign2.id]));

    // Create report tied to assign1, save draft, freeze v1
    const reportWork = (await tA.domain.work.create({
      title: "تقرير تنفيذ مسابقة الرياضيات",
      type: "report",
      ownerType: "organization",
      organizationId: orgAId,
      assignmentId: assign1.id,
    }))!;
    const draftRes = await tA.reportDraft.get({ workItemId: reportWork.id });
    const saved = await tA.reportDraft.save(
      mutableReportSaveInput(draftRes.draft, {
        workItemId: reportWork.id,
        expectedRevision: draftRes.draft.revision,
        fields: { summary: "تنفيذ البرنامج الصفي للموهوبين" },
      }),
    );
    const frozen = await tA.reportDraft.createVersion({
      workItemId: reportWork.id,
      expectedRevision: saved.revision,
      reason: "تثبيت قبل السحب",
    });
    expect(frozen.versionNumber).toBe(1);

    // Portfolio work tied to assign2
    const portfolioWork = (await tA.domain.work.create({
      title: "ملف منسق الموهوبين",
      type: "portfolio",
      ownerType: "organization",
      organizationId: orgAId,
      assignmentId: assign2.id,
    }))!;
    const pfDraft = await tA.portfolioDraft.get({ workItemId: portfolioWork.id });
    await tA.portfolioDraft.save({
      workItemId: portfolioWork.id,
      expectedRevision: pfDraft.draft.revision,
      introduction: "ملف أعمال الموهوبين",
      entries: [],
    });

    // Reassign assign1 -> teacherB transfers open draft reportWork to teacherB, blocks teacherA writes
    await p.assignment.reassign({
      assignmentId: assign1.id,
      newAssigneeUserId: teacherBUser.id,
      reason: "انتقال التكليف",
    });

    await expect(
      tA.reportDraft.save(
        mutableReportSaveInput(saved, {
          workItemId: reportWork.id,
          expectedRevision: saved.revision,
          fields: { summary: "محاولة تعديل بعد إعادة الإسناد" },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      tA.domain.work.createVersion({
        id: reportWork.id,
        snapshot: { kind: "report" },
        reason: "تثبيت بعد السحب",
      }),
    ).rejects.toThrow();

    // Historical work & version remain readable and attributed to original creator (teacherA)
    const detail = await p.domain.work.get({ id: reportWork.id });
    const versions = await p.reviewSupport.versions({ workItemId: reportWork.id });
    expect(versions).toHaveLength(1);
    expect(detail.creatorUserId).toBe(teacherAUser.id);

    // New assignee teacherB can write on the transferred open report under the replacement assignment
    const tBDraft = await tB.reportDraft.get({ workItemId: reportWork.id });
    const tBSaved = await tB.reportDraft.save(
      mutableReportSaveInput(tBDraft.draft, {
        workItemId: reportWork.id,
        expectedRevision: tBDraft.draft.revision,
        fields: { summary: "استكمال المعلم البديل للعمل" },
      }),
    );
    expect(tBSaved.revision).toBeGreaterThan(saved.revision);

    // Revoking assign2 blocks portfolioDraft.save AND beginUploadIntentForUser for teacherA
    await p.assignment.revoke({ assignmentId: assign2.id, reason: "نهاية التكليف" });
    const pfAfter = await tA.portfolioDraft.get({ workItemId: portfolioWork.id });
    await expect(
      tA.portfolioDraft.save({
        workItemId: portfolioWork.id,
        expectedRevision: pfAfter.draft.revision,
        introduction: "تعديل محظور بعد سحب التكليف",
        entries: [],
      }),
    ).rejects.toThrow();

    await expect(
      beginUploadIntentForUser(teacherAUser.id, {
        idempotencyKey: `revoked-assign-${randomUUID()}`,
        fileName: "blocked.pdf",
        mimeType: "application/pdf",
        expectedBytes: 1024,
        ownerType: "organization",
        organizationId: orgAId,
        workId: portfolioWork.id,
      }),
    ).rejects.toThrow();
  });

  it("enforces ShareGrant PII-stripped reuse + note sanitization, cross-org O010, user-scoped portfolio read, and clean clone", async () => {
    const p = callers(principalUser);
    const tA = callers(teacherAUser);
    const tB = callers(teacherBUser);
    const rev = callers(reviewerUser);
    const anonShareGrant = shareGrantRouter.createCaller({
      user: null,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });
    const db = (await getDb())!;

    // Seed school A asset + org B work (cross-org link must ALWAYS fail O010)
    const orgAAsset = (await p.domain.asset.createReference({
      title: "مبادرة التميز المدرسي — الصف الخامس",
      kind: "text",
      text: "ملخص مبادرة التميز دون بيانات طلاب.",
      ownerType: "organization",
      organizationId: orgAId,
    }))!;
    const orgBWork = (await p.domain.work.create({
      title: "عمل في مدرسة أخرى",
      type: "report",
      ownerType: "organization",
      organizationId: orgBId,
    }))!;

    await expect(
      p.domain.asset.linkToWork({
        workItemId: orgBWork.id,
        assetId: orgAAsset.id,
        role: "supporting_material",
      }),
    ).rejects.toThrow();

    // Before ShareGrant, teacherA cannot link orgAAsset into personal report
    const personalWork = (await tA.domain.work.create({
      title: "ملف شواهد الأداء الشخصي للمعلم",
      type: "report",
      ownerType: "personal",
    }))!;
    await expect(
      tA.domain.asset.linkToWork({
        workItemId: personalWork.id,
        assetId: orgAAsset.id,
        role: "supporting_material",
      }),
    ).rejects.toThrow();

    // Principal issues ShareGrant with piiStripped=false -> rejected
    await expect(
      p.shareGrant.createAssetPersonalReuse({
        assetId: orgAAsset.id,
        granteeUserId: teacherAUser.id,
        piiStripped: false,
      }),
    ).rejects.toThrow();

    // Principal links orgAAsset to a teacher standard with student PII in note, then grants orgAAsset to teacherA
    await p.standards.seedOfficialPacks({ packId: "saudi-teacher-performance-11" });
    const [stdRow] = await db
      .select()
      .from(standardVersions)
      .where(eq(standardVersions.isActive, true))
      .limit(1);
    await p.standards.linkAsset({
      assetId: orgAAsset.id,
      standardVersionId: stdRow!.id,
      note: "اسم الطالب: سعد القحطاني، 0501234567",
    });

    const grant = (await p.shareGrant.createAssetPersonalReuse({
      assetId: orgAAsset.id,
      granteeUserId: teacherAUser.id,
      piiStripped: true,
      sanitizedTitle: "شاهد مبادرة مدرسية — منزوع بيانات الطلاب",
    }))!;
    expect(grant.piiStripped).toBe(true);

    const reusable = await tA.shareGrant.listReusableForPersonal();
    expect(reusable.some(r => r.assetId === orgAAsset.id)).toBe(true);

    // coverageMatrix for teacherA must sanitize student PII from asset_standard_links.note
    const matrix = await tA.standards.coverageMatrix({
      packId: "saudi-teacher-performance-11",
    });
    expect(matrix.coveredStandards).toBeGreaterThanOrEqual(1);
    const matrixJson = JSON.stringify(matrix);
    expect(matrixJson).not.toContain("سعد القحطاني");
    expect(matrixJson).not.toContain("0501234567");

    // Teacher links granted school asset into personal work & reportDraft
    await tA.domain.asset.linkToWork({
      workItemId: personalWork.id,
      assetId: orgAAsset.id,
      role: "supporting_material",
    });
    const pDraft = await tA.reportDraft.get({ workItemId: personalWork.id });
    await tA.reportDraft.save(
      mutableReportSaveInput(pDraft.draft, {
        workItemId: personalWork.id,
        expectedRevision: pDraft.draft.revision,
        fields: pDraft.draft.fields,
        evidenceAssetIds: [orgAAsset.id],
      }),
    );

    // Portfolio selective read (both public-token & user-targeted granteeType=user) & clean template clone
    const pfWork = (await p.domain.work.create({
      title: "ملف إنجاز مدرسي للمشاركة",
      type: "portfolio",
      ownerType: "organization",
      organizationId: orgAId,
    }))!;
    const a1 = (await p.domain.asset.createReference({
      title: "شاهد مسابقة القراءة",
      kind: "text",
      text: "وصف مسابقة القراءة",
      ownerType: "organization",
      organizationId: orgAId,
    }))!;
    const a2 = (await p.domain.asset.createReference({
      title: "ملف سري خاص باللجنة",
      kind: "text",
      text: "بيانات خاصة غير مشاركة",
      ownerType: "organization",
      organizationId: orgAId,
    }))!;
    const pfDraft1 = await p.portfolioDraft.get({ workItemId: pfWork.id });
    const pfSaved = await p.portfolioDraft.save({
      workItemId: pfWork.id,
      expectedRevision: pfDraft1.draft.revision,
      introduction: "مقدمة تحتوي بيانات خاصة باللجنة",
      entries: [
        { id: "item-share", kind: "asset", refId: a1.id, sectionTitle: "المبادرات" },
        { id: "item-hidden", kind: "asset", refId: a2.id, sectionTitle: "سري" },
      ],
    });
    const pfFrozen = await p.portfolioDraft.createVersion({
      workItemId: pfWork.id,
      expectedRevision: pfSaved.draft.revision,
    });
    const revReq = (await p.domain.review.request({
      workVersionId: pfFrozen.id,
      reviewerUserId: reviewerUser.id,
    }))!;
    await rev.domain.review.decide({ reviewId: revReq.id, decision: "approved" });

    // User-restricted portfolio_item_read grant: must reject anonymous & other users!
    const userScopedGrant = (await p.shareGrant.createPortfolioShare({
      workItemId: pfWork.id,
      workVersionId: pfFrozen.id,
      purpose: "portfolio_item_read",
      selectedItemIds: ["item-share"],
      granteeUserId: teacherAUser.id,
    }))!;
    await expect(
      anonShareGrant.resolve({ token: userScopedGrant.token! }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      tB.shareGrant.resolve({ token: userScopedGrant.token! }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const resolved = await tA.shareGrant.resolve({ token: userScopedGrant.token! });
    expect(resolved.portfolio.items.map(i => i.id)).toEqual(["item-share"]);
    expect(resolved.portfolio.introduction).toBeUndefined();
    expect(JSON.stringify(resolved)).not.toContain("ملف سري خاص باللجنة");

    const cloneGrant = (await p.shareGrant.createPortfolioShare({
      workItemId: pfWork.id,
      workVersionId: pfFrozen.id,
      purpose: "portfolio_template_clone",
    }))!;
    const cloned = await tA.shareGrant.clonePortfolioTemplate({
      token: cloneGrant.token!,
      title: "ملف إنجاز نظيف لمعلم",
    });
    const clonedDraft = await tA.portfolioDraft.get({ workItemId: cloned.workItemId });
    expect(clonedDraft.draft.entries).toHaveLength(0);
    expect(clonedDraft.draft.introduction).toBe("");
  });

  it("enforces human verification separation (BR01 no self-verify) and reset on role or caption edit", async () => {
    const p = callers(principalUser);
    const tA = callers(teacherAUser);
    const rev = callers(reviewerUser);
    const db = (await getDb())!;

    const assign = (await p.assignment.create({
      organizationId: orgAId,
      assigneeUserId: teacherAUser.id,
      rolePackId: "teacher-general",
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 86_400_000),
    }))!;

    const work = (await tA.domain.work.create({
      title: "تقرير توثيق الشاهد",
      type: "report",
      ownerType: "organization",
      organizationId: orgAId,
      assignmentId: assign.id,
    }))!;
    const [insertedAsset] = await db.insert(assets).values({
      creatorUserId: teacherAUser.id,
      ownerType: "organization",
      ownerOrganizationId: orgAId,
      title: "محضر ورشة تطبيقية",
      kind: "file",
      mimeType: "application/pdf",
      fileSize: 1024,
      storageKey: `tests/${randomUUID()}.pdf`,
    });
    const assetId = Number(insertedAsset.insertId);
    const sha = randomUUID().replace(/-/g, "").padEnd(64, "0");
    await db.insert(uploadIntents).values({
      id: randomUUID(),
      actorUserId: teacherAUser.id,
      ownerType: "organization",
      organizationId: orgAId,
      workId: work.id,
      scopeKey: `organization:${orgAId}`,
      idempotencyKeyHash: sha,
      requestFingerprint: sha,
      fileName: "workshop.pdf",
      declaredMimeType: "application/pdf",
      expectedBytes: 1024,
      state: "ready",
      assetId,
      objectKey: `tests/${randomUUID()}.pdf`,
      expiresAt: new Date(Date.now() + 600_000),
    });

    await tA.domain.asset.linkToWork({
      workItemId: work.id,
      assetId,
      role: "execution_proof",
      caption: "وصف أولي",
    });

    // BR01: teacherA (creator of asset & work) cannot self-verify
    await expect(
      tA.domain.work.verifyAssetLink({
        workItemId: work.id,
        assetId,
        decision: "verified",
      }),
    ).rejects.toThrow();

    // Reviewer verifies the link
    const verified = await rev.domain.work.verifyAssetLink({
      workItemId: work.id,
      assetId,
      decision: "verified",
      note: "تمت مراجعة الشاهد والتحقق من صلته",
    });
    expect(verified.verificationStatus).toBe("verified");

    // Save report draft and freeze via reportDraft.createVersion so snapshot records asset verification
    const rDraft = await tA.reportDraft.get({ workItemId: work.id });
    const rSaved = await tA.reportDraft.save(
      mutableReportSaveInput(rDraft.draft, {
        workItemId: work.id,
        expectedRevision: rDraft.draft.revision,
        fields: { summary: "تنفيذ الورشة" },
        evidenceAssetIds: [assetId],
      }),
    );
    const frozen = await tA.reportDraft.createVersion({
      workItemId: work.id,
      expectedRevision: rSaved.revision,
      reason: "إصدار موثق",
    });
    const [verRow] = await db
      .select()
      .from(workVersions)
      .where(eq(workVersions.id, frozen.id))
      .limit(1);
    const snap = verRow!.snapshot as any;
    expect(snap.assets[0].scanStatus).toBe("clean");
    expect(snap.assets[0].verificationStatus).toBe("verified");

    // Updating caption alone resets verificationStatus to pending_review
    await tA.domain.asset.linkToWork({
      workItemId: work.id,
      assetId,
      role: "execution_proof",
      caption: "وصف معدّل بعد التوثيق",
    });
    const workAfterCaption = await tA.domain.work.get({ id: work.id });
    expect(workAfterCaption.assets[0]?.verificationStatus).toBe("pending_review");

    // Re-verify then change role -> also resets verificationStatus to pending_review
    await rev.domain.work.verifyAssetLink({
      workItemId: work.id,
      assetId,
      decision: "verified",
    });
    await tA.domain.asset.linkToWork({
      workItemId: work.id,
      assetId,
      role: "supporting_material",
      caption: "وصف معدّل بعد التوثيق",
    });
    const workAfterRole = await tA.domain.work.get({ id: work.id });
    expect(workAfterRole.assets[0]?.verificationStatus).toBe("pending_review");
  });

  it("enforces SE-CYCLE frozen PDF/DOCX export, action.assignmentId org validation, and SE-IMPROVE post-measure + BR01 closure", async () => {
    const p = callers(principalUser);
    const rev = callers(reviewerUser);

    const orgAAssign = (await p.assignment.create({
      organizationId: orgAId,
      assigneeUserId: teacherAUser.id,
      rolePackId: "teacher-general",
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 86_400_000),
    }))!;
    const orgBAssign = (await p.assignment.create({
      organizationId: orgBId,
      assigneeUserId: teacherAUser.id,
      rolePackId: "teacher-general",
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 86_400_000),
    }))!;

    const cycle = (await p.se.createCycle({
      title: "التقويم الذاتي المدرسي — تجربة التحقق",
      ownerType: "organization",
      organizationId: orgAId,
      schoolCategory: "government",
    }))!;

    const proofAsset = (await p.domain.asset.createReference({
      title: "شاهد تنفيذ الخطة العلاجية",
      kind: "text",
      text: "تم تنفيذ الحصص العلاجية.",
      ownerType: "organization",
      organizationId: orgAId,
    }))!;
    const postAsset = (await p.domain.asset.createReference({
      title: "نتائج القياس البعدي الموثقة",
      kind: "text",
      text: "ارتفعت نسبة الإتقان إلى 88%.",
      ownerType: "organization",
      organizationId: orgAId,
    }))!;

    const indicatorKey = SELF_EVALUATION_INDICATORS[0]!.key;

    // Cross-org assignmentId on ImprovementAction is rejected
    await expect(
      p.se.saveCycle({
        workItemId: cycle.work.id,
        expectedRevision: cycle.draft.revision,
        schoolCategory: "government",
        executiveSummary: "محاولة ربط تكليف مدرسة أخرى.",
        assessments: {},
        improvementActions: [
          {
            id: "act-cross-org",
            indicatorKey,
            goal: "هدف تجريبي",
            action: "إجراء تجريبي",
            ownerName: "أ. المعلم الأول",
            ownerUserId: teacherAUser.id,
            assignmentId: orgBAssign.id,
            dueDate: "2026-06-15",
            status: "planned",
            linkedWorkItemId: null,
          },
        ],
      }),
    ).rejects.toThrow();

    const saved1 = await p.se.saveCycle({
      workItemId: cycle.work.id,
      expectedRevision: cycle.draft.revision,
      schoolCategory: "government",
      executiveSummary: "دورة تجريبية متكاملة.",
      assessments: {
        [indicatorKey]: {
          indicatorKey,
          level: 2,
          rationale: "بحاجة إلى خطة تحسين",
          evidenceAssetIds: [proofAsset.id],
        },
      },
      improvementActions: [
        {
          id: "act-se-1",
          indicatorKey,
          goal: "رفع مهارة الفهم القرائي",
          action: "برنامج القراءة المركزة",
          ownerName: "أ. المعلم الأول",
          ownerUserId: teacherAUser.id,
          assignmentId: orgAAssign.id,
          dueDate: "2026-06-15",
          status: "planned",
          linkedWorkItemId: null,
          unit: "٪",
          baseline: 60,
          target: 85,
          postMeasure: null,
          executionProofAssetId: null,
          postMeasureEvidenceAssetId: null,
        },
      ],
    });

    // createActionReport creates linked work while keeping action status "planned"
    const reportCreated = await p.se.createActionReport({
      workItemId: cycle.work.id,
      expectedRevision: saved1.draft.revision,
      actionId: "act-se-1",
    });
    expect(reportCreated.draft.improvementActions[0]?.status).toBe("planned");
    expect(reportCreated.draft.improvementActions[0]?.linkedWorkItemId).toBeGreaterThan(0);

    // Direct status="closed" via saveCycle is blocked
    await expect(
      p.se.saveCycle({
        workItemId: cycle.work.id,
        expectedRevision: reportCreated.draft.revision,
        schoolCategory: "government",
        executiveSummary: "دورة تجريبية متكاملة.",
        assessments: saved1.draft.assessments,
        improvementActions: [
          {
            ...reportCreated.draft.improvementActions[0]!,
            status: "closed",
          },
        ],
      }),
    ).rejects.toThrow();

    // Closure blocked before postMeasure + both evidence assets
    await expect(
      rev.se.approveActionClosure({
        workItemId: cycle.work.id,
        expectedRevision: reportCreated.draft.revision,
        actionId: "act-se-1",
      }),
    ).rejects.toThrow();

    // Save executed_pending_measure with postMeasure + executionProofAssetId + postMeasureEvidenceAssetId
    const saved2 = await p.se.saveCycle({
      workItemId: cycle.work.id,
      expectedRevision: reportCreated.draft.revision,
      schoolCategory: "government",
      executiveSummary: "دورة تجريبية متكاملة.",
      assessments: saved1.draft.assessments,
      improvementActions: [
        {
          ...reportCreated.draft.improvementActions[0]!,
          status: "executed_pending_measure",
          postMeasure: 88,
          executionProofAssetId: proofAsset.id,
          postMeasureEvidenceAssetId: postAsset.id,
        },
      ],
    });

    // Separate reviewer approves closure
    const closedRes = await rev.se.approveActionClosure({
      workItemId: cycle.work.id,
      expectedRevision: saved2.draft.revision,
      actionId: "act-se-1",
      note: "تحقق الأثر المستهدف 88٪",
    });
    expect(closedRes.draft.improvementActions[0]?.status).toBe("closed");
    expect(closedRes.draft.improvementActions[0]?.closureApproval?.approvedByUserId).toBe(
      reviewerUser.id,
    );

    // domain.work.createVersion blocks self_evaluation, while domain.selfEvaluation.freezeVersion freezes & renders PDF/DOCX
    await expect(
      p.domain.work.createVersion({
        id: cycle.work.id,
        snapshot: { kind: "self_evaluation" },
      }),
    ).rejects.toThrow();

    const frozenSe = await p.se.freezeVersion({
      workItemId: cycle.work.id,
      expectedRevision: closedRes.draft.revision,
      reason: "إصدار رسمي للدورة",
    });
    expect(frozenSe.versionNumber).toBe(1);

    const db = (await getDb())!;
    const [verRow] = await db
      .select()
      .from(workVersions)
      .where(eq(workVersions.id, frozenSe.id))
      .limit(1);
    const docxBytes = await renderReportWorkVersionDocx(verRow!.snapshot, frozenSe.versionNumber);
    const inspected = await inspectNativeDocx(docxBytes);
    expect(inspected.text).toContain("1 / 48");
    expect(inspected.text).toContain("reference_unverified");

    const memStorage = new Map<string, { data: Buffer; contentType: string }>();
    const storageDeps = {
      putStorage: async (
        key: string,
        data: Buffer | Uint8Array | string,
        contentType = "application/octet-stream",
      ) => {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        memStorage.set(key, { data: buf, contentType });
        return { key, url: `https://storage.local/${key}` };
      },
      getStorage: async (key: string) => ({ key, url: `https://storage.local/${key}` }),
    };
    const docxOut = await generatePrivateDocxForWorkVersion(principalUser.id, frozenSe.id, {
      ...storageDeps,
      renderDocx: renderReportWorkVersionDocx,
    });
    expect(docxOut?.versionNumber).toBe(1);

    const pdfOut = await generatePrivatePdfForWorkVersion(principalUser.id, frozenSe.id, {
      ...storageDeps,
      renderPdf: async html => {
        expect(html).toContain("1 / 48");
        expect(html).toContain("reference_unverified");
        return Buffer.from("%PDF-1.4\n%M5b SE-CYCLE\n%%EOF");
      },
    });
    expect(pdfOut?.versionNumber).toBe(1);
  });
});

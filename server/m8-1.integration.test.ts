import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  assetStandardLinks,
  contentBlocks,
  memberships,
  notifications,
  organizations,
  outputs,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users, type User } from "../drizzle/schema";
import {
  admCorrespondence,
  certBatches,
  certItems,
  inventoryItems,
  schoolModuleRecords,
  shareGrants,
  specialistRecords,
  workAssignments,
} from "../drizzle/school-modules";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { accountRouter } from "./account-router";
import { assignmentRouter } from "./assignment-router";
import { getDb } from "./db";
import { domainRouter } from "./domain-router";
import { shareGrantRouter } from "./share-grant-router";
import { seedOfficialStandardsPacks } from "./standards-db";
import { REPORT_TEMPLATE_DEFINITIONS } from "../shared/report-projection";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("M8-1 MySQL integration — saveReportIdentity, auto-fill, roleDiscovery/teams, standards & ADM-CORR/CERT-BATCH", () => {
  let ownerUser!: User;
  let adminUser!: User;
  let memberUser!: User;
  let invitedUser!: User;
  let reviewerUser!: User;
  let emptyUser!: User;
  let orgId = 0;

  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];

  const callers = (user: User) => {
    const ctx = { user, req: { ip: "127.0.0.1" } as any, res: {} as any };
    return {
      account: accountRouter.createCaller(ctx),
      assignment: assignmentRouter.createCaller(ctx),
      domain: domainRouter.createCaller(ctx),
      shareGrant: shareGrantRouter.createCaller(ctx),
    };
  };

  async function cleanup() {
    if (!createdUserIds.length && !createdOrgIds.length) return;
    const db = (await getDb())!;
    if (createdOrgIds.length) {
      await db.delete(shareGrants).where(inArray(shareGrants.organizationId, createdOrgIds));
      await db.delete(admCorrespondence).where(inArray(admCorrespondence.organizationId, createdOrgIds));
      await db.delete(certItems).where(inArray(certItems.organizationId, createdOrgIds));
      await db.delete(certBatches).where(inArray(certBatches.organizationId, createdOrgIds));
      await db.delete(inventoryItems).where(inArray(inventoryItems.organizationId, createdOrgIds));
      await db.delete(specialistRecords).where(inArray(specialistRecords.organizationId, createdOrgIds));
      await db.delete(schoolModuleRecords).where(inArray(schoolModuleRecords.organizationId, createdOrgIds));
      await db.delete(workAssignments).where(inArray(workAssignments.organizationId, createdOrgIds));
    }
    const workRows = createdUserIds.length
      ? await db
          .select({ id: workItems.id })
          .from(workItems)
          .where(inArray(workItems.creatorUserId, createdUserIds))
      : [];
    const workIds = workRows.map(w => w.id);
    if (workIds.length) {
      const verRows = await db
        .select({ id: workVersions.id })
        .from(workVersions)
        .where(inArray(workVersions.workItemId, workIds));
      const verIds = verRows.map(v => v.id);
      if (verIds.length) {
        await db.delete(outputs).where(inArray(outputs.workVersionId, verIds));
      }
      await db.delete(workVersions).where(inArray(workVersions.workItemId, workIds));
      await db.delete(contentBlocks).where(inArray(contentBlocks.workItemId, workIds));
      await db.delete(workItems).where(inArray(workItems.id, workIds));
    }
    const assetRows = createdUserIds.length
      ? await db
          .select({ id: assets.id })
          .from(assets)
          .where(inArray(assets.creatorUserId, createdUserIds))
      : [];
    const assetIds = assetRows.map(a => a.id);
    if (assetIds.length) {
      await db.delete(assetStandardLinks).where(inArray(assetStandardLinks.assetId, assetIds));
      await db.delete(assets).where(inArray(assets.id, assetIds));
    }
    if (createdUserIds.length) {
      await db.delete(notifications).where(inArray(notifications.userId, createdUserIds));
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
    }
    if (createdOrgIds.length) {
      await db.delete(memberships).where(inArray(memberships.organizationId, createdOrgIds));
      await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  }

  beforeAll(async () => {
    assertDisposableMySQL();
    const db = (await getDb())!;
    await seedOfficialStandardsPacks("saudi-teacher-performance-11");

    const suffix = randomUUID().slice(0, 8);
    const makeUser = async (openId: string, name: string) => {
      const [ins] = await db.insert(users).values({
        openId: `m8-1-${openId}-${suffix}`,
        name,
        email: `${openId}-${suffix}@example.test`,
      });
      const id = Number(ins.insertId);
      createdUserIds.push(id);
      const [row] = await db.select().from(users).where(eq(users.id, id));
      return row!;
    };

    ownerUser = await makeUser("owner", "أ. عبدالله الشهري");
    adminUser = await makeUser("admin", "أ. فهد العتيبي");
    memberUser = await makeUser("member", "أ. نورة القحطاني");
    invitedUser = await makeUser("invited", "أ. مها الدوسري");
    reviewerUser = await makeUser("reviewer", "أ. خالد المراجع");
    emptyUser = await makeUser("empty", "مستخدم مستقل");

    const [orgIns] = await db.insert(organizations).values({
      name: `مدرسة السهل الموحدة ${suffix}`,
      status: "active",
    });
    orgId = Number(orgIns.insertId);
    createdOrgIds.push(orgId);

    await db.insert(memberships).values([
      { organizationId: orgId, userId: ownerUser.id, role: "owner", status: "active", invitationAccepted: true },
      { organizationId: orgId, userId: adminUser.id, role: "admin", status: "active", invitationAccepted: true },
      { organizationId: orgId, userId: memberUser.id, role: "member", status: "active", invitationAccepted: true },
      { organizationId: orgId, userId: reviewerUser.id, role: "reviewer", status: "active", invitationAccepted: true },
      { organizationId: orgId, userId: invitedUser.id, role: "member", status: "invited", invitationAccepted: false },
    ]);
  });

  afterAll(async () => {
    await cleanup();
  });

  it("checks empty school principalHub (zero '0/0' strings), RBAC role-isolation & empty-user roleDiscovery before seeding cycles", async () => {
    const ownerC = callers(ownerUser);
    const adminC = callers(adminUser);
    const memberC = callers(memberUser);
    const reviewerC = callers(reviewerUser);
    const emptyC = callers(emptyUser);

    const emptyDisc = await emptyC.domain.roleDiscovery.list();
    expect(emptyDisc.groups).toEqual([]);

    const emptyTeams = await emptyC.domain.roleDiscovery.teams();
    expect(emptyTeams.teams).toEqual([]);

    const hub = await ownerC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    expect(hub.organizationId).toBe(orgId);
    expect(hub.sections).toHaveLength(6);
    expect(hub.sections.every(s => s.countLabel !== "0/0")).toBe(true);
    expect(hub.sections.every(s => s.countLabel === "غير محسوبة")).toBe(true);

    const adminHub = await adminC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    expect(adminHub.organizationId).toBe(orgId);
    expect(adminHub.sections).toHaveLength(6);

    // Non-leadership member & reviewer without an active "principal" WorkAssignment receive null/[]
    const memberHubExplicit = await memberC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    expect(memberHubExplicit).toEqual({ organizationId: null, sections: [] });
    const memberHubImplicit = await memberC.domain.roleDiscovery.principalHub();
    expect(memberHubImplicit).toEqual({ organizationId: null, sections: [] });

    const reviewerHubExplicit = await reviewerC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    expect(reviewerHubExplicit).toEqual({ organizationId: null, sections: [] });
    const reviewerHubImplicit = await reviewerC.domain.roleDiscovery.principalHub();
    expect(reviewerHubImplicit).toEqual({ organizationId: null, sections: [] });

    // An active "principal" WorkAssignment unlocks principalHub for that member, and revoking restores isolation
    const principalAssign = await ownerC.assignment.create({
      organizationId: orgId,
      assigneeUserId: memberUser.id,
      rolePackId: "principal",
      decisionNumber: "DEC-PRIN-TEMP",
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 86_400_000),
    });
    const memberHubAssigned = await memberC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    expect(memberHubAssigned.organizationId).toBe(orgId);
    expect(memberHubAssigned.sections).toHaveLength(6);

    await ownerC.assignment.revoke({ assignmentId: principalAssign!.id });
    const memberHubRevoked = await memberC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    expect(memberHubRevoked).toEqual({ organizationId: null, sections: [] });
  });

  it("enforces RBAC & ministry-claim validation on account.saveReportIdentity and returns sanitized identity in overview & listMine", async () => {
    const ownerC = callers(ownerUser);
    const memberC = callers(memberUser);
    const reviewerC = callers(reviewerUser);
    const invitedC = callers(invitedUser);

    await expect(
      memberC.account.saveReportIdentity({
        organizationId: orgId,
        schoolName: "محاولة عضو",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      reviewerC.account.saveReportIdentity({
        organizationId: orgId,
        schoolName: "محاولة مراجع",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      ownerC.account.saveReportIdentity({
        organizationId: orgId,
        schoolName: "مدرسة السهل — معتمد من الوزارة",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const saved = await ownerC.account.saveReportIdentity({
      organizationId: orgId,
      schoolName: "مدرسة السهل التجريبية",
      schoolPrincipal: "أ. عبدالله الشهري",
      educationOffice: "تعليم السهل",
      ministryLogo: true,
    });
    expect(saved.organizationId).toBe(orgId);
    expect(saved.schoolName).toBe("مدرسة السهل التجريبية");
    expect(saved.schoolPrincipal).toBe("أ. عبدالله الشهري");
    expect(saved.educationOffice).toBe("تعليم السهل");
    expect(saved.ministryLogo).toBe(true);

    const overview = await memberC.account.overview();
    const activeSchool = overview.schools.find(s => s.id === orgId);
    expect(activeSchool?.reportIdentity?.schoolName).toBe("مدرسة السهل التجريبية");
    expect(activeSchool?.reportIdentity?.schoolPrincipal).toBe("أ. عبدالله الشهري");
    expect(activeSchool?.educationOffice).toBe("تعليم السهل");

    const invitedOverview = await invitedC.account.overview();
    const invitedSchool = invitedOverview.schools.find(s => s.id === orgId);
    expect(invitedSchool?.status).toBe("invited");
    expect(invitedSchool?.reportIdentity).toBeNull();
    expect(invitedSchool?.educationOffice).toBeNull();

    const orgs = await memberC.domain.organization.listMine();
    expect(orgs[0]?.reportIdentity?.schoolName).toBe("مدرسة السهل التجريبية");
    expect(orgs[0]?.educationOffice).toBe("تعليم السهل");
  });

  it("auto-fills org reportIdentity into unsaved reportDraft.get, createVersion, save envelope, ADM-CORR & CERT-BATCH", async () => {
    const ownerC = callers(ownerUser);
    const memberC = callers(memberUser);
    const adminC = callers(adminUser);

    // 1. Fresh organization report without prior save
    const freshWork = await ownerC.domain.work.create({
      title: "تقرير برنامج بالهوية الموحدة",
      type: "report",
      ownerType: "organization",
      organizationId: orgId,
    });
    expect(freshWork?.id).toBeGreaterThan(0);

    const draftRes = await ownerC.domain.reportDraft.get({ workItemId: freshWork!.id });
    expect(draftRes.draft.reportIdentity?.schoolName).toBe("مدرسة السهل التجريبية");
    expect(draftRes.draft.reportIdentity?.schoolPrincipal).toBe("أ. عبدالله الشهري");

    // createVersion directly after domain.work.create (expectedRevision: 1)
    const ver1 = await ownerC.domain.reportDraft.createVersion({
      workItemId: freshWork!.id,
      expectedRevision: 1,
      reason: "تثبيت باختبار الهوية",
    });
    expect(ver1.id).toBeGreaterThan(0);
    expect(ver1.version.id).toBe(ver1.id);
    expect((ver1.version.snapshot as any).reportDraft.reportIdentity.schoolName).toBe("مدرسة السهل التجريبية");
    expect((ver1.version.snapshot as any).reportDraft.reportIdentity.schoolPrincipal).toBe("أ. عبدالله الشهري");

    // 2. Non-overwriting behavior on reportDraft.save + { draft } envelope
    const customWork = await memberC.domain.work.create({
      title: "تقرير معلم بهوية مخصصة جزئياً",
      type: "report",
      ownerType: "organization",
      organizationId: orgId,
    });
    const customDef = REPORT_TEMPLATE_DEFINITIONS.custom;
    const saveRes = await memberC.domain.reportDraft.save({
      workItemId: customWork!.id,
      expectedRevision: 0,
      schemaVersion: 2,
      templateId: customDef.id,
      templateVersionId: `${customDef.id}@${customDef.version}`,
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: customDef.fields.map(f => ({ ...f })),
      fields: { summary: "ملخص تنفيذي" },
      reportIdentity: {
        version: "1",
        schoolPrincipal: "أ. مدير مخصص 1447هـ",
      },
      evidenceAssetIds: [],
    });
    expect(saveRes.revision).toBe(1);
    expect(saveRes.draft.revision).toBe(1);

    const verCustom = await memberC.domain.reportDraft.createVersion({
      workItemId: customWork!.id,
      expectedRevision: 1,
    });
    expect((verCustom.version.snapshot as any).reportDraft.reportIdentity.schoolPrincipal).toBe("أ. مدير مخصص 1447هـ");
    // R7.2 A12/A56: explicitly saved custom reportIdentity locks the snapshot and does NOT silently overwrite blank schoolName
    expect((verCustom.version.snapshot as any).reportDraft.reportIdentity.schoolName).toBeUndefined();

    // 3. ADM-CORR inherits sanitized org reportIdentity
    const admAssign = await ownerC.assignment.create({
      organizationId: orgId,
      assigneeUserId: adminUser.id,
      rolePackId: "admin-assistant",
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 86_400_000),
    });
    expect(admAssign?.id).toBeGreaterThan(0);

    const corr = await adminC.domain.schoolModules.adminCorr.register({
      organizationId: orgId,
      registryNumber: `CORR-${randomUUID().slice(0, 6)}`,
      subject: "معاملة تعميم بداية الفصل",
    });
    expect(corr.schoolName).toBe("مدرسة السهل التجريبية");
    expect(corr.reportIdentity?.schoolPrincipal).toBe("أ. عبدالله الشهري");

    const corrFetched = await adminC.domain.schoolModules.adminCorr.get({ id: corr.id });
    expect(corrFetched.schoolName).toBe("مدرسة السهل التجريبية");
    expect(corrFetched.reportIdentity?.schoolName).toBe("مدرسة السهل التجريبية");

    const corrList = await adminC.domain.schoolModules.adminCorr.list({ organizationId: orgId });
    expect(corrList.items[0]?.schoolName).toBe("مدرسة السهل التجريبية");

    // 4. CERT-BATCH uses sanitized org reportIdentity
    const certRes = await ownerC.domain.schoolModules.certBatch.generate({
      organizationId: orgId,
      title: "دفعة تكريم",
      rows: [{ name: "أ. سارة الحربي", title: "شهادة تميز", date: "2026-10-15" }],
    });
    expect(certRes.certificates).toHaveLength(1);
    expect(JSON.stringify(certRes)).not.toContain("معتمد من الوزارة");
  });

  it("computes principalHub improvement_plan from self_evaluation_cycle, fixes INV 0/0, surfaces Hijri/O009 & filters teams T-01..T-05 + PDPL", async () => {
    const ownerC = callers(ownerUser);
    const memberC = callers(memberUser);
    const db = (await getDb())!;

    // Create SE cycle with 2 improvementActions (1 open, 1 closed via reviewer approval)
    const ownerProof = await ownerC.domain.asset.createReference({
      title: "شاهد تنفيذ إجراء التحسين",
      kind: "link",
      externalUrl: "https://example.edu.sa/exec-proof",
      ownerType: "organization",
      organizationId: orgId,
    });
    const ownerPostProof = await ownerC.domain.asset.createReference({
      title: "شاهد القياس البعدي لإجراء التحسين",
      kind: "link",
      externalUrl: "https://example.edu.sa/post-proof",
      ownerType: "organization",
      organizationId: orgId,
    });

    const cycle = await ownerC.domain.selfEvaluation.createCycle({
      title: "دورة M8-1 للتحقق من خطة التحسين",
      ownerType: "organization",
      schoolCategory: "government",
      organizationId: orgId,
    });
    await ownerC.domain.selfEvaluation.saveCycle({
      workItemId: cycle!.work.id,
      expectedRevision: 1,
      executiveSummary: "ملخص",
      assessments: {},
      improvementActions: [
        {
          id: "act-1",
          indicatorKey: "2-1-1-6",
          goal: "هدف مفتوح",
          action: "إجراء مفتوح",
          ownerName: "أ. نورة",
          ownerUserId: memberUser.id,
          dueDate: "2026-12-20",
          status: "planned",
          linkedWorkItemId: null,
        },
        {
          id: "act-2",
          indicatorKey: "2-1-1-6",
          goal: "هدف سيُغلق",
          action: "إجراء بالقياس البعدي",
          ownerName: "أ. نورة",
          ownerUserId: memberUser.id,
          dueDate: "2026-12-20",
          status: "executed_pending_measure",
          linkedWorkItemId: null,
          unit: "طالب",
          baseline: 10,
          target: 15,
          postMeasure: 16,
          executionProofAssetId: ownerProof!.id,
          postMeasureEvidenceAssetId: ownerPostProof!.id,
        },
      ],
    });
    const revC = callers(reviewerUser);
    await revC.domain.selfEvaluation.approveActionClosure({
      workItemId: cycle!.work.id,
      actionId: "act-2",
      postMeasurePassed: 16,
      postMeasureTotal: 20,
      note: "تحقق القياس البعدي",
    });

    // Zero-balance LAB-INV item must NOT emit "0/0"
    await ownerC.domain.schoolModules.labInventory.createItem({
      organizationId: orgId,
      itemCode: `LAB-ZERO-${randomUUID().slice(0, 6)}`,
      name: "جهاز مختبر رصيد صفر",
      openingBalance: 0,
    });

    // Confidential minor record must NOT leak into teams items
    await db.insert(specialistRecords).values({
      organizationId: orgId,
      moduleCode: "BEH-CASE",
      creatorUserId: ownerUser.id,
      studentAliasCode: "STU-SECRET-99",
      pathway: "behavior",
      status: "open",
      accessUserIdsJson: [ownerUser.id],
      payloadJson: { title: "حالة سرية جداً للقاصر", note: "سري للغاية" },
    });

    const hub = await ownerC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    const imp = hub.sections.find(s => s.key === "improvement_plan")!;
    expect(imp.totalCount).toBe(2);
    expect(imp.openCount).toBe(1);
    expect(imp.countLabel).toBe("1/2");
    expect(hub.sections.every(s => s.countLabel !== "0/0")).toBe(true);

    const ownerDisc = await ownerC.domain.roleDiscovery.list({ organizationId: orgId });
    // R7.3 NEW-011/R73-NEW-04: Principal pack is one of the 8 verified official MoE Ed.2 packs
    expect(ownerDisc.groups.some(g => g.standardsStatus?.referenceStatus === "official")).toBe(true);
    const ownerItems = (await ownerC.domain.roleDiscovery.listItems({ organizationId: orgId })).items;
    expect(ownerItems.some(i => i.sourceKind === "calendar_trigger")).toBe(true);
    expect(ownerItems.every(i => i.denominatorBadge.includes("/"))).toBe(true);
    expect(ownerItems.every(i => i.denominatorBadge !== "0/0")).toBe(true);

    const memberDisc = await memberC.domain.roleDiscovery.list({ organizationId: orgId });
    expect(memberDisc.groups.some(g => g.rolePackId === "teacher-general" && g.standardsStatus?.referenceStatus === "official")).toBe(true);

    const ownerTeams = await ownerC.domain.roleDiscovery.teams({ organizationId: orgId });
    expect(ownerTeams.teams).toHaveLength(5);
    expect(ownerTeams.teams.map(t => t.code)).toEqual(["T-01", "T-02", "T-03", "T-04", "T-05"]);
    const safetyTeam = ownerTeams.teams.find(t => t.code === "T-04")!;
    expect(safetyTeam.pdplAggregateNote).toContain("PDPL");
    expect(JSON.stringify(ownerTeams)).not.toContain("حالة سرية جداً للقاصر");
    expect(JSON.stringify(ownerTeams)).not.toContain("STU-SECRET-99");

    const memberTeams = await memberC.domain.roleDiscovery.teams({ organizationId: orgId });
    expect(memberTeams.teams.map(t => t.code)).toEqual(["T-02", "T-03", "T-05"]);
  });

  it("verifies standards.verifyAssetLink with standardKey + observedAt and reflects verificationStatus in coverageMatrix", async () => {
    const ownerC = callers(ownerUser);
    const memberC = callers(memberUser);
    const reviewerC = callers(reviewerUser);

    const asset = await memberC.domain.asset.createReference({
      title: "شاهد استراتيجيات التدريس 04",
      kind: "link",
      externalUrl: "https://example.edu.sa/strategy-04",
      ownerType: "organization",
      organizationId: orgId,
    });
    expect(asset?.id).toBeGreaterThan(0);

    const reuseGrant = await ownerC.shareGrant.createAssetPersonalReuse({
      assetId: asset!.id,
      granteeUserId: memberUser.id,
      purpose: "personal_performance_reuse",
      piiStripped: true,
    });
    expect(reuseGrant.id).toBeGreaterThan(0);

    const standards = await memberC.domain.standards.list({ activeOnly: true });
    const std04 =
      standards.find(s => s.standardKey === "SA-TEACHER-PERF-04" && s.version === "moe-ed2") ??
      standards.find(s => s.standardKey === "SA-TEACHER-PERF-04")!;
    expect(std04).toBeDefined();

    await memberC.domain.standards.linkAsset({
      assetId: asset!.id,
      standardVersionId: std04.id,
      note: "تطبيق في الصف السادس",
    });

    const pendingMatrix = await memberC.domain.standards.coverageMatrix({
      packId: "saudi-teacher-performance-11",
    });
    const rowPending = pendingMatrix.rows.find(r => r.standardKey === std04.standardKey)!;
    expect(rowPending.verificationStatus).toBe("pending_review");

    const verifiedRes = await reviewerC.domain.standards.verifyAssetLink({
      assetId: asset!.id,
      standardKey: std04.standardKey,
      decision: "verified",
      observedAt: "2026-10-15" as any,
      note: "تطبيق موثق",
    });
    expect(verifiedRes.verificationStatus).toBe("verified");
    expect(verifiedRes.observedAt).toContain("2026-10-15");

    const verifiedMatrix = await memberC.domain.standards.coverageMatrix({
      packId: "saudi-teacher-performance-11",
    });
    const rowVerified = verifiedMatrix.rows.find(r => r.standardKey === std04.standardKey)!;
    expect(rowVerified.verificationStatus).toBe("verified");
    expect(rowVerified.linkedAssets[0]?.observedAt).toContain("2026-10-15");
  });

  it("computes operational_plan openCount accurately and isolates getRoleDiscoveryTeams across multiple schools when organizationId is omitted", async () => {
    const ownerC = callers(ownerUser);
    const memberC = callers(memberUser);
    const db = (await getDb())!;

    // 1. Operational plans: 1 draft + 1 approved => openCount=1, totalCount=2, countLabel="1/2"
    const draftPlan = await ownerC.domain.schoolModules.operationalPlan.create({
      organizationId: orgId,
      title: "خطة تشغيلية مسودة",
      goals: [{ id: "G1", title: "هدف 1" }],
      programs: [],
    });
    const approvedPlan = await ownerC.domain.schoolModules.operationalPlan.create({
      organizationId: orgId,
      title: "خطة تشغيلية معتمدة",
      goals: [{ id: "G2", title: "هدف 2" }],
      programs: [],
    });
    expect(draftPlan.id).toBeGreaterThan(0);
    await db
      .update(schoolModuleRecords)
      .set({ status: "approved" })
      .where(eq(schoolModuleRecords.id, approvedPlan.id));

    const hubAfterPlans = await ownerC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    const opSection = hubAfterPlans.sections.find(s => s.key === "operational_plan")!;
    expect(opSection.totalCount).toBe(2);
    expect(opSection.openCount).toBe(1);
    expect(opSection.countLabel).toBe("1/2");

    // 1b. Future-dated active workAssignment must NOT be counted in assignments openCount
    const assignBefore = hubAfterPlans.sections.find(s => s.key === "assignments")!;
    await ownerC.assignment.create({
      organizationId: orgId,
      assigneeUserId: memberUser.id,
      rolePackId: "teacher-general",
      decisionNumber: "DEC-FUTURE-ONLY",
      startsAt: new Date(Date.now() + 10 * 86_400_000),
      endsAt: new Date(Date.now() + 40 * 86_400_000),
    });
    const hubAfterFutureAssign = await ownerC.domain.roleDiscovery.principalHub({ organizationId: orgId });
    const assignAfter = hubAfterFutureAssign.sections.find(s => s.key === "assignments")!;
    expect(assignAfter.totalCount).toBe(assignBefore.totalCount + 1);
    expect(assignAfter.openCount).toBe(assignBefore.openCount);

    // 2. Multi-org team item isolation when organizationId is omitted
    const suffix = randomUUID().slice(0, 6);
    const [orgBIns] = await db.insert(organizations).values({
      name: `مدرسة ب المستقلة ${suffix}`,
      status: "active",
    });
    const orgBId = Number(orgBIns.insertId);
    createdOrgIds.push(orgBId);

    await db.insert(memberships).values({
      organizationId: orgBId,
      userId: memberUser.id,
      role: "member",
      status: "active",
      invitationAccepted: true,
    });

    const orgBWork = await memberC.domain.work.create({
      title: `عمل خاص بالمدرسة ب ${suffix}`,
      type: "report",
      ownerType: "organization",
      organizationId: orgBId,
    });
    expect(orgBWork?.id).toBeGreaterThan(0);

    const allTeams = await memberC.domain.roleDiscovery.teams();
    const orgATeams = allTeams.teams.filter(t => t.organizationId === orgId);
    const orgBTeams = allTeams.teams.filter(t => t.organizationId === orgBId);
    expect(orgATeams.length).toBeGreaterThan(0);
    expect(orgBTeams.length).toBeGreaterThan(0);

    const orgAItemIds = orgATeams.flatMap(t => t.items.map(i => i.id));
    const orgBItemIds = orgBTeams.flatMap(t => t.items.map(i => i.id));

    expect(orgAItemIds).not.toContain(`work:${orgBWork!.id}`);
    expect(orgAItemIds.some(id => id.startsWith(`calendar:${orgBId}:`))).toBe(false);
    expect(orgBItemIds).toContain(`work:${orgBWork!.id}`);
    expect(orgBItemIds.some(id => id.startsWith(`calendar:${orgId}:`))).toBe(false);
  });
});

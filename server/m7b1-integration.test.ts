import { randomUUID } from "node:crypto";
import { eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  assetStandardLinks,
  contentBlocks,
  memberships,
  notifications,
  organizations,
  outputs,
  reviews,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users, type User } from "../drizzle/schema";
import {
  giftedNominations,
  schoolModuleRecords,
  specialistCaseEvents,
  specialistRecords,
  workAssignments,
} from "../drizzle/school-modules";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { assignmentRouter } from "./assignment-router";
import { getDb } from "./db";
import { domainRouter } from "./domain-router";
import { createOutputForUser, OutputValidationError } from "./review-output-db";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("M7b-1 MySQL integration — BEH-CASE, OBS-CHILD, SPED-IEP, GIFT-NOM & PDPL isolation", () => {
  let principal!: User;
  let deputyStudent!: User;
  let teacher1!: User;
  let teacher2!: User;
  let activityLeader!: User;
  let kgTeacher!: User;
  let spedTeacher!: User;
  let assignedCounselor!: User;
  let ofoqTeacher!: User;
  let orgAId = 0;
  let orgBId = 0;

  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];

  const callers = (user: User) => {
    const ctx = { user, req: { ip: "127.0.0.1" } as any, res: {} as any };
    return {
      assignment: assignmentRouter.createCaller(ctx),
      domain: domainRouter.createCaller(ctx),
    };
  };

  async function cleanup() {
    if (!createdUserIds.length && !createdOrgIds.length) return;
    const db = (await getDb())!;
    if (createdOrgIds.length) {
      await db
        .delete(specialistCaseEvents)
        .where(inArray(specialistCaseEvents.organizationId, createdOrgIds));
      await db
        .delete(specialistRecords)
        .where(inArray(specialistRecords.organizationId, createdOrgIds));
      await db
        .delete(giftedNominations)
        .where(inArray(giftedNominations.organizationId, createdOrgIds));
      await db
        .delete(schoolModuleRecords)
        .where(inArray(schoolModuleRecords.organizationId, createdOrgIds));
    }

    const scopedAssets = await db
      .select({ id: assets.id })
      .from(assets)
      .where(inArray(assets.creatorUserId, createdUserIds));
    const assetIds = scopedAssets.map(a => a.id);
    if (assetIds.length) {
      await db.delete(assetStandardLinks).where(inArray(assetStandardLinks.assetId, assetIds));
      await db.delete(assets).where(inArray(assets.id, assetIds));
    }

    const scopedWorks = await db
      .select({ id: workItems.id })
      .from(workItems)
      .where(
        or(
          inArray(workItems.creatorUserId, createdUserIds),
          createdOrgIds.length ? inArray(workItems.ownerOrganizationId, createdOrgIds) : eq(workItems.id, -1),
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
        await db.delete(reviews).where(inArray(reviews.workVersionId, vIds));
        await db.delete(outputs).where(inArray(outputs.workVersionId, vIds));
        await db.delete(workVersions).where(inArray(workVersions.id, vIds));
      }
      await db.delete(contentBlocks).where(inArray(contentBlocks.workItemId, workIds));
      await db.delete(workItems).where(inArray(workItems.id, workIds));
    }

    if (createdOrgIds.length) {
      await db.delete(workAssignments).where(inArray(workAssignments.organizationId, createdOrgIds));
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
    await assertDisposableMySQL();
    const db = (await getDb())!;
    const suffix = randomUUID().slice(0, 8);

    const makeOrLoadUser = async (openId: string, name: string) => {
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

    principal = await makeOrLoadUser(`m7b1-${suffix}-prin`, "مدير السهل");
    deputyStudent = await makeOrLoadUser(`sahl-open-u-dep-st`, "وكيل شؤون الطلاب");
    teacher1 = await makeOrLoadUser(`sahl-open-u-tch1`, "معلم أول");
    teacher2 = await makeOrLoadUser(`sahl-open-u-tch2`, "معلم موهبة");
    activityLeader = await makeOrLoadUser(`sahl-open-u-act`, "رائد النشاط");
    kgTeacher = await makeOrLoadUser(`sahl-open-u-kg`, "معلمة رياض الأطفال");
    spedTeacher = await makeOrLoadUser(`sahl-open-u-sped`, "معلمة التربية الخاصة");
    assignedCounselor = await makeOrLoadUser(`m7b1-${suffix}-csl-assigned`, "موجه مكلف");
    ofoqTeacher = await makeOrLoadUser(`ofoq-open-u-tch`, "معلم الأفق");

    const [orgARes] = await db.insert(organizations).values({
      name: `مدرسة السهل التجريبية ${suffix}`,
      status: "active",
    });
    orgAId = Number(orgARes.insertId);
    createdOrgIds.push(orgAId);

    const [orgBRes] = await db.insert(organizations).values({
      name: `مدرسة الأفق التجريبية ${suffix}`,
      status: "active",
    });
    orgBId = Number(orgBRes.insertId);
    createdOrgIds.push(orgBId);

    await db.insert(memberships).values([
      { organizationId: orgAId, userId: principal.id, role: "owner", status: "active" },
      { organizationId: orgAId, userId: deputyStudent.id, role: "admin", status: "active" },
      { organizationId: orgAId, userId: teacher1.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: teacher2.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: activityLeader.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: kgTeacher.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: spedTeacher.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: assignedCounselor.id, role: "member", status: "active" },
      { organizationId: orgBId, userId: ofoqTeacher.id, role: "member", status: "active" },
    ]);

    await callers(principal).assignment.create({
      organizationId: orgAId,
      assigneeUserId: assignedCounselor.id,
      rolePackId: "counselor-student",
      title: "تكليف التوجيه الطلابي",
      startsAt: new Date(Date.now() - 86_400_000),
      endsAt: new Date(Date.now() + 86_400_000 * 30),
    });
  });

  afterAll(async () => {
    await cleanup();
  });

  it("enforces BEH-CASE 1447H rules, soft referralToUserId, PDPL principal aggregate (320), and 403 isolation", async () => {
    const depCaller = callers(deputyStudent).domain.schoolModules;
    const c1 = await depCaller.behaviorCase.create({
      organizationId: orgAId,
      studentCode: "STU-01",
      ruleBook: "1447",
      incidentType: "absence_unclassified",
      referralToUserId: 1010, // non-existent synthetic user ID must not trigger FK error
    });
    expect(c1.disciplineActionBlocked).toBe(true);

    await expect(
      depCaller.behaviorCase.logEvent({
        recordId: c1.id,
        eventType: "discipline_action",
        idempotencyKey: "sanction-before-classify",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const classified = await depCaller.behaviorCase.logEvent({
      recordId: c1.id,
      eventType: "classify_absence",
      idempotencyKey: "classify-1",
      classification: "unexcused",
    });
    expect(classified.disciplineActionBlocked).toBe(false);
    expect(classified.deduplicated).toBe(false);

    const dup = await depCaller.behaviorCase.logEvent({
      recordId: c1.id,
      eventType: "classify_absence",
      idempotencyKey: "classify-1",
      classification: "unexcused",
    });
    expect(dup.deduplicated).toBe(true);

    await depCaller.behaviorCase.create({
      organizationId: orgAId,
      studentCode: "STU-01",
      incidentType: "behavior_note",
    });
    await depCaller.behaviorCase.create({
      organizationId: orgAId,
      studentCode: "STU-02",
      incidentType: "behavior_note",
    });

    const health = await depCaller.healthNotice.create({
      organizationId: orgAId,
      studentCode: "STU-01",
      note: "متابعة صحية سرية",
    });

    // Assigned counselor can read BEH-CASE via explicit workAssignment
    const readByAssigned = await callers(assignedCounselor).domain.schoolModules.behaviorCase.get({
      id: c1.id,
    });
    expect(readByAssigned.studentCode).toBe("STU-01");

    // Principal aggregate returns 3 incidents, 2 unique, 320 total, zero minor PII
    const agg = await callers(principal).domain.schoolModules.pdpl.principalAggregate({
      organizationId: orgAId,
    });
    expect(agg.incidentsCount).toBe(3);
    expect(agg.uniqueStudentsCount).toBe(2);
    expect(agg.totalSchoolStudents).toBe(320);
    const aggJson = JSON.stringify(agg);
    expect(aggJson).not.toContain("STU-01");
    expect(aggJson).not.toContain("STU-02");
    expect(aggJson).not.toContain("متابعة صحية سرية");

    // U-TCH1, unassigned principal, and cross-org caller get 403 FORBIDDEN on individual minor records
    await expect(
      callers(teacher1).domain.schoolModules.behaviorCase.get({ id: c1.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      callers(principal).domain.schoolModules.behaviorCase.get({ id: c1.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      callers(ofoqTeacher).domain.schoolModules.behaviorCase.get({ id: c1.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      callers(teacher1).domain.schoolModules.healthNotice.get({ id: health.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      callers(teacher1).domain.schoolModules.pdpl.principalAggregate({
        organizationId: orgAId,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("handles OBS-CHILD 3-state calculation, single-child family summary, and 403 isolation", async () => {
    const kgCaller = callers(kgTeacher).domain.schoolModules;
    const obs1 = await kgCaller.kgObservation.create({
      organizationId: orgAId,
      childCode: "KG-01",
      indicators: [
        { code: "I1", state: "achieved" },
        { code: "I2", state: "in_progress" },
        { code: "I3", state: "no_opportunity" },
      ],
    });
    expect(obs1.denominator).toBe(2);
    expect(obs1.achievedCount).toBe(1);
    expect(obs1.progressPercent).toBe(50);

    const obs2 = await kgCaller.kgObservation.create({
      organizationId: orgAId,
      childCode: "KG-02",
      indicators: [{ code: "I1", state: "no_opportunity" }],
    });
    expect(obs2.denominator).toBe(0);
    expect(obs2.progressPercent).toBeNull();
    expect(obs2.statusLabel).toBe("لم تتح فرصة الملاحظة");

    const familySummary = await kgCaller.kgObservation.exportFamilySummary({
      organizationId: orgAId,
      childCode: "KG-01",
    });
    expect(familySummary.childCode).toBe("KG-01");
    expect(JSON.stringify(familySummary)).not.toContain("KG-02");

    await expect(
      callers(teacher1).domain.schoolModules.kgObservation.get({ id: obs1.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("isolates SPED-IEP LD vs Model-18, requires specialist approval for AI drafts, and isolates from DEV-IND", async () => {
    const spedCaller = callers(spedTeacher).domain.schoolModules;

    const ld = await spedCaller.spedIep.create({
      organizationId: orgAId,
      studentCode: "SP-01",
      track: "learning_disabilities",
      familySummary: "خطة صعوبات التعلم",
    });
    expect(ld.model18Fields).toBeNull();

    await expect(
      spedCaller.spedIep.create({
        organizationId: orgAId,
        studentCode: "SP-02",
        track: "learning_disabilities",
        model18Fields: { pathway: "model_18" },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const ei = await spedCaller.spedIep.create({
      organizationId: orgAId,
      studentCode: "EI-01",
      track: "early_intervention_m18",
      familySummary: "خطة التدخل المبكر",
    });
    expect(ei.model18Fields).toBeTruthy();

    const aiDraft = await spedCaller.spedIep.suggestAiDraft({
      recordId: ei.id,
      focusArea: "المهارات النمائية",
      goalsCount: 2,
    });
    expect(aiDraft.aiSuggestedDraft).toBe(true);
    expect(aiDraft.approvedBySpecialistUserId).toBeNull();

    const approved = await spedCaller.spedIep.approveAiDraft({
      recordId: ei.id,
      eventId: aiDraft.eventId,
    });
    expect(approved.approvedBySpecialistUserId).toBe(spedTeacher.id);

    // Create a DEV-IND record and verify SPED-IEP list never includes it
    await callers(principal).domain.schoolModules.devInd.create({
      organizationId: orgAId,
      userId: teacher1.id,
      standardKey: "SA-TEACHER-PERF-01",
      title: "تطوير مهني لمعلم",
    });
    const spedList = await spedCaller.spedIep.list({ organizationId: orgAId });
    expect(spedList.items.some(i => i.studentCode === "SP-01")).toBe(true);
    expect(JSON.stringify(spedList)).not.toContain("تطوير مهني لمعلم");

    await expect(
      callers(teacher1).domain.schoolModules.spedIep.list({ organizationId: orgAId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      callers(teacher1).domain.schoolModules.spedIep.get({ id: ei.id, studentCode: "EI-01" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("blocks confidentialMinor WorkItem read/copy/public-output for unauthorized users", async () => {
    const db = (await getDb())!;
    const [insertedWork] = await db.insert(workItems).values({
      creatorUserId: deputyStudent.id,
      ownerType: "organization",
      ownerUserId: null,
      ownerOrganizationId: orgAId,
      type: "report",
      title: "تقرير حالة سرية",
      status: "draft",
      currentVersionNumber: 1,
      metadata: { confidentialMinor: true, module: "BEH-CASE" },
    });
    const workId = Number(insertedWork.insertId);
    const [insertedVer] = await db.insert(workVersions).values({
      workItemId: workId,
      versionNumber: 1,
      createdByUserId: deputyStudent.id,
      snapshot: { work: { id: workId, title: "تقرير حالة سرية" } },
    });
    const versionId = Number(insertedVer.insertId);

    // teacher1 cannot read via work.get or see in work.list
    await expect(
      callers(teacher1).domain.work.get({ id: workId }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const teacherWorks = await callers(teacher1).domain.work.list();
    expect(teacherWorks.some(w => w.id === workId)).toBe(false);

    // Even creator cannot copy confidentialMinor work to personal scope
    await expect(
      callers(deputyStudent).domain.work.copyToPersonal({ id: workId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Even creator cannot publish confidentialMinor work as public output
    await expect(
      createOutputForUser(deputyStudent.id, {
        workVersionId: versionId,
        type: "link",
        visibility: "public",
        token: `pub_blocked_${randomUUID().slice(0, 12)}`,
      }),
    ).rejects.toThrow(OutputValidationError);
  });

  it("enforces GIFT-NOM 3 stages, 409 absent winner, shared PRG-REPORT link, and duplicate-free role discovery", async () => {
    const prgWork = await callers(activityLeader).domain.work.create({
      title: "برنامج رعاية الموهوبين",
      type: "report",
      ownerType: "organization",
      organizationId: orgAId,
    });
    expect(prgWork).toBeDefined();

    const t2Gifted = callers(teacher2).domain.schoolModules.gifted;
    const nom = await t2Gifted.createNomination({
      organizationId: orgAId,
      workItemId: prgWork!.id,
      nominees: ["STU-01", "STU-02", "STU-03", "STU-04"],
      participants: ["STU-01", "STU-02", "STU-03"],
      winners: ["STU-01"],
    });
    expect(nom.participationPercent).toBe(75);
    expect(nom.winPercent).toBe(33.3);
    expect(nom.workItemId).toBe(prgWork!.id);

    // Same workItemId + absent winner must throw 409 CONFLICT
    await expect(
      t2Gifted.createNomination({
        organizationId: orgAId,
        workItemId: prgWork!.id,
        nominees: ["STU-01", "STU-02", "STU-03", "STU-04"],
        participants: ["STU-01", "STU-02", "STU-03"],
        winners: ["STU-04"],
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Role discovery has unique IDs and zero minor codes for teacher1
    const t1Discovery = await callers(teacher1).domain.roleDiscovery.listItems({
      organizationId: orgAId,
    });
    const ids = t1Discovery.items.map(i => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const t1DiscJson = JSON.stringify(t1Discovery);
    expect(t1DiscJson).not.toContain("STU-01");
    expect(t1DiscJson).not.toContain("KG-01");
    expect(t1DiscJson).not.toContain("SP-01");
  });
});

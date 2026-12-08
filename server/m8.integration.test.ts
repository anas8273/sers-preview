import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assets,
  contentBlocks,
  memberships,
  organizations,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { auditLogs, users, type User } from "../drizzle/schema";
import {
  schoolModuleRecords,
  surveyPolls,
  surveyResponses,
} from "../drizzle/school-modules";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { getDb } from "./db";
import { domainRouter } from "./domain-router";
import { REPORT_TEMPLATE_DEFINITIONS } from "../shared/report-projection";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("M8 cumulative MySQL integration — 409 CONFLICT enforcement across selfEvaluation, reportDraft & schoolModules", () => {
  let ownerUser!: User;
  let memberUser!: User;
  let orgId = 0;
  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];

  const callers = (user: User) => ({
    domain: domainRouter.createCaller({
      user,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    }),
  });

  async function cleanup() {
    if (!createdUserIds.length && !createdOrgIds.length) return;
    const db = (await getDb())!;
    if (createdOrgIds.length) {
      await db.delete(surveyResponses).where(inArray(surveyResponses.organizationId, createdOrgIds));
      await db.delete(surveyPolls).where(inArray(surveyPolls.organizationId, createdOrgIds));
      await db.delete(schoolModuleRecords).where(inArray(schoolModuleRecords.organizationId, createdOrgIds));
    }
    const workRows = createdUserIds.length
      ? await db
          .select({ id: workItems.id })
          .from(workItems)
          .where(inArray(workItems.creatorUserId, createdUserIds))
      : [];
    const workIds = workRows.map(w => w.id);
    if (workIds.length) {
      await db.delete(workVersions).where(inArray(workVersions.workItemId, workIds));
      await db.delete(contentBlocks).where(inArray(contentBlocks.workItemId, workIds));
      await db.delete(workItems).where(inArray(workItems.id, workIds));
    }
    if (createdUserIds.length) {
      await db.delete(assets).where(inArray(assets.creatorUserId, createdUserIds));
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
    const suffix = randomUUID().slice(0, 8);

    const makeUser = async (tag: string, name: string) => {
      const [ins] = await db.insert(users).values({
        openId: `m8-2-${tag}-${suffix}`,
        name,
        email: `m8-2-${tag}-${suffix}@example.test`,
      });
      const id = Number(ins.insertId);
      createdUserIds.push(id);
      const [row] = await db.select().from(users).where(eq(users.id, id));
      return row!;
    };

    ownerUser = await makeUser("owner", "أ. قائد M8");
    memberUser = await makeUser("member", "أ. معلم M8");

    const [orgIns] = await db.insert(organizations).values({
      name: `مدرسة M8 التجريبية ${suffix}`,
      status: "active",
    });
    orgId = Number(orgIns.insertId);
    createdOrgIds.push(orgId);

    await db.insert(memberships).values([
      { organizationId: orgId, userId: ownerUser.id, role: "owner", status: "active", invitationAccepted: true },
      { organizationId: orgId, userId: memberUser.id, role: "member", status: "active", invitationAccepted: true },
    ]);
  });

  afterAll(async () => {
    await cleanup();
  });

  it("throws CONFLICT on stale expectedRevision for selfEvaluation.saveCycle and freezeVersion while keeping server revision intact", async () => {
    const ownerC = callers(ownerUser);
    const cycle = await ownerC.domain.selfEvaluation.createCycle({
      title: "دورة M8 لاختبار التعارض 409",
      ownerType: "organization",
      schoolCategory: "government",
      organizationId: orgId,
    });
    const workItemId = cycle!.work.id;

    const saved1 = await ownerC.domain.selfEvaluation.saveCycle({
      workItemId,
      expectedRevision: 1,
      executiveSummary: "ملخص المراجعة الأولى",
      assessments: {},
      improvementActions: [],
    });
    expect(saved1.draft.revision).toBe(2);

    // Stale expectedRevision=1 must throw CONFLICT without overwriting revision 2
    await expect(
      ownerC.domain.selfEvaluation.saveCycle({
        workItemId,
        expectedRevision: 1,
        executiveSummary: "كتابة متأخرة يجب رفضها",
        assessments: {},
        improvementActions: [],
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Stale expectedRevision=1 on freezeVersion must also throw CONFLICT
    await expect(
      ownerC.domain.selfEvaluation.freezeVersion({
        workItemId,
        expectedRevision: 1,
        reason: "تجميد بمراجعة قديمة",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const current = await ownerC.domain.selfEvaluation.getCycle({ workItemId });
    expect(current.draft.revision).toBe(2);
    expect(current.draft.executiveSummary).toBe("ملخص المراجعة الأولى");
  });

  it("throws CONFLICT on stale expectedRevision for reportDraft.save while preserving newer server draft", async () => {
    const memberC = callers(memberUser);
    const work = await memberC.domain.work.create({
      title: "تقرير أداة لاختبار التعارض 409",
      type: "report",
      ownerType: "personal",
    });
    const workItemId = work!.id;
    const customDef = REPORT_TEMPLATE_DEFINITIONS.custom;

    const save1 = await memberC.domain.reportDraft.save({
      workItemId,
      expectedRevision: 0,
      schemaVersion: 2,
      templateId: customDef.id,
      templateVersionId: `${customDef.id}@${customDef.version}`,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions: customDef.fields.map(f => ({ ...f })),
      fields: { summary: "النسخة السحابية الأولى" },
      evidenceAssetIds: [],
    });
    expect(save1.revision).toBe(1);

    const save2 = await memberC.domain.reportDraft.save({
      workItemId,
      expectedRevision: 1,
      schemaVersion: 2,
      templateId: customDef.id,
      templateVersionId: `${customDef.id}@${customDef.version}`,
      themeId: "formal",
      fontFamily: "Cairo",
      fieldDefinitions: customDef.fields.map(f => ({ ...f })),
      fields: { summary: "النسخة السحابية الأحدث" },
      evidenceAssetIds: [],
    });
    expect(save2.revision).toBe(2);

    await expect(
      memberC.domain.reportDraft.save({
        workItemId,
        expectedRevision: 1,
        schemaVersion: 2,
        templateId: customDef.id,
        templateVersionId: `${customDef.id}@${customDef.version}`,
        themeId: "formal",
        fontFamily: "Cairo",
        fieldDefinitions: customDef.fields.map(f => ({ ...f })),
        fields: { summary: "تعديل قديم يجب منعه" },
        evidenceAssetIds: [],
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const current = await memberC.domain.reportDraft.get({ workItemId });
    expect(current.draft.revision).toBe(2);
    expect(current.draft.fields.summary).toBe("النسخة السحابية الأحدث");
  });

  it("throws CONFLICT on invalid state transitions in schoolModules (devInd.transition evaluated before agreed_active & duplicate surveyPoll response)", async () => {
    const ownerC = callers(ownerUser);
    const asset = await ownerC.domain.asset.createReference({
      title: "شاهد خطة التطوير M8",
      kind: "link",
      externalUrl: "https://example.edu.sa/dev-proof",
      ownerType: "organization",
      organizationId: orgId,
    });

    const devPlan = await ownerC.domain.schoolModules.devInd.create({
      organizationId: orgId,
      userId: memberUser.id,
      standardKey: "04",
      title: "خطة تطوير فردية لاختبار التعارض",
    });

    await expect(
      ownerC.domain.schoolModules.devInd.transition({
        id: devPlan.id,
        nextStatus: "evaluated",
        proofAssetId: asset!.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const poll = await ownerC.domain.schoolModules.surveyPoll.create({
      organizationId: orgId,
      title: "استبانة اختبار التكرار",
      anonymous: true,
      invitedCount: 10,
    });

    await ownerC.domain.schoolModules.surveyPoll.submitResponse({
      pollId: poll.id,
      respondentToken: "dup-token-m8",
      score: 5,
    });

    await expect(
      ownerC.domain.schoolModules.surveyPoll.submitResponse({
        pollId: poll.id,
        respondentToken: "dup-token-m8",
        score: 4,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

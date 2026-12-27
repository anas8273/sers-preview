import { randomUUID } from "node:crypto";
import { eq, inArray, or } from "drizzle-orm";
import JSZip from "jszip";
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
  admCorrespondence,
  giftedNominations,
  inventoryItems,
  inventoryTransactions,
  schoolModuleRecords,
  specialistCaseEvents,
  specialistRecords,
  surveyPolls,
  surveyResponses,
  workAssignments,
} from "../drizzle/school-modules";
import { validateDocxStructure } from "../scripts/output-acceptance-helpers";
import { INVISIBLE_BOM_AND_BIDI_RE } from "../shared/m7b-support-contracts";
import {
  REPORT_SCHEMA_VERSION,
  REPORT_TEMPLATE_DEFINITIONS,
} from "../shared/report-projection";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { assignmentRouter } from "./assignment-router";
import { getDb } from "./db";
import { domainRouter } from "./domain-router";
import { decodeXmlEntities } from "./pptx-exporter";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("M7b-2 MySQL integration — LAB-INV, LRC-INV, ADM-CORR, SURV-POLL, SAFE-LOG, THOUGHT-PLAN, TRN-KIT", () => {
  let principal!: User;
  let deputySchool!: User;
  let deputyStudent!: User;
  let adminAssistant!: User;
  let labTech!: User;
  let lrcLib!: User;
  let teacher1!: User;
  let teacher2!: User;
  let genericAdmin!: User;
  let counselor!: User;
  let ofoqUser!: User;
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
      await db.delete(surveyResponses).where(inArray(surveyResponses.organizationId, createdOrgIds));
      await db.delete(surveyPolls).where(inArray(surveyPolls.organizationId, createdOrgIds));
      await db.delete(admCorrespondence).where(inArray(admCorrespondence.organizationId, createdOrgIds));
      await db
        .delete(inventoryTransactions)
        .where(inArray(inventoryTransactions.organizationId, createdOrgIds));
      await db.delete(inventoryItems).where(inArray(inventoryItems.organizationId, createdOrgIds));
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
      .where(
        or(
          createdUserIds.length ? inArray(assets.creatorUserId, createdUserIds) : eq(assets.id, -1),
          createdOrgIds.length ? inArray(assets.ownerOrganizationId, createdOrgIds) : eq(assets.id, -1),
        ),
      );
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
          createdUserIds.length ? inArray(workItems.creatorUserId, createdUserIds) : eq(workItems.id, -1),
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

    principal = await makeOrLoadUser(`m7b2-${suffix}-prin`, "مدير المدرسة");
    deputySchool = await makeOrLoadUser(`sahl-open-u-dep-sc`, "وكيل الشؤون المدرسية");
    deputyStudent = await makeOrLoadUser(`sahl-open-u-dep-st`, "وكيل شؤون الطلاب");
    adminAssistant = await makeOrLoadUser(`sahl-open-u-adm`, "المساعد الإداري");
    labTech = await makeOrLoadUser(`sahl-open-u-lab`, "محضر المختبر");
    lrcLib = await makeOrLoadUser(`sahl-open-u-lrc`, "أمين مصادر التعلم");
    teacher1 = await makeOrLoadUser(`sahl-open-u-tch1`, "معلم أول");
    teacher2 = await makeOrLoadUser(`sahl-open-u-tch2`, "معلم متميز");
    genericAdmin = await makeOrLoadUser(`m7b2-${suffix}-gen-admin`, "إداري عام");
    counselor = await makeOrLoadUser(`sahl-open-u-csl`, "موجه طلابي");
    ofoqUser = await makeOrLoadUser(`m7b2-${suffix}-ofoq`, "مستخدم الأفق");

    const [orgARes] = await db.insert(organizations).values({
      name: `مدرسة السهل المساندة ${suffix}`,
      status: "active",
    });
    orgAId = Number(orgARes.insertId);
    createdOrgIds.push(orgAId);

    const [orgBRes] = await db.insert(organizations).values({
      name: `مدرسة الأفق المساندة ${suffix}`,
      status: "active",
    });
    orgBId = Number(orgBRes.insertId);
    createdOrgIds.push(orgBId);

    await db.insert(memberships).values([
      { organizationId: orgAId, userId: principal.id, role: "owner", status: "active" },
      { organizationId: orgAId, userId: deputySchool.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: deputyStudent.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: adminAssistant.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: labTech.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: lrcLib.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: teacher1.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: teacher2.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: genericAdmin.id, role: "admin", status: "active" },
      { organizationId: orgAId, userId: counselor.id, role: "member", status: "active" },
      { organizationId: orgBId, userId: ofoqUser.id, role: "owner", status: "active" },
    ]);
  });

  afterAll(async () => {
    await cleanup();
  });

  it("enforces LAB-INV & LRC-INV idempotent ledger, 409 INSUFFICIENT_STOCK, XLSX export, and operationalPlan.getSummary", async () => {
    const labMod = callers(labTech).domain.schoolModules;
    const lrcMod = callers(lrcLib).domain.schoolModules;
    const depMod = callers(deputySchool).domain;

    await labMod.labInventory.recordTx({
      organizationId: orgAId,
      itemCode: "TUBE-01",
      itemName: "أنابيب اختبار",
      txType: "set_opening",
      quantity: 20,
    });
    await labMod.labInventory.recordTx({
      organizationId: orgAId,
      itemCode: "TUBE-01",
      txType: "reserve",
      quantity: 5,
    });
    const afterCancel = await labMod.labInventory.recordTx({
      organizationId: orgAId,
      itemCode: "TUBE-01",
      txType: "cancel_reserve",
      quantity: 5,
    });
    expect(afterCancel.balance).toBe(20);

    const issue1 = await labMod.labInventory.recordTx({
      organizationId: orgAId,
      itemCode: "TUBE-01",
      txType: "issue",
      quantity: 10,
      idempotencyKey: "lab-issue-10",
    });
    const issueReplay = await labMod.labInventory.recordTx({
      organizationId: orgAId,
      itemCode: "TUBE-01",
      txType: "issue",
      quantity: 10,
      idempotencyKey: "lab-issue-10",
    });
    expect(issue1.balance).toBe(10);
    expect(issueReplay.balance).toBe(10);
    expect(issueReplay.deduplicated).toBe(true);

    await labMod.labInventory.recordTx({
      organizationId: orgAId,
      itemCode: "TUBE-01",
      txType: "return",
      quantity: 8,
    });
    const afterBroken = await labMod.labInventory.recordTx({
      organizationId: orgAId,
      itemCode: "TUBE-01",
      txType: "broken",
      quantity: 2,
    });
    expect(afterBroken.balance).toBe(18);

    await expect(
      labMod.labInventory.recordTx({
        organizationId: orgAId,
        itemCode: "TUBE-01",
        txType: "issue",
        quantity: 99,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await lrcMod.lrcInventory.recordTx({
      organizationId: orgAId,
      itemCode: "BOOK-01",
      itemName: "موسوعة العلوم",
      txType: "set_opening",
      quantity: 10,
    });
    await lrcMod.lrcInventory.recordTx({
      organizationId: orgAId,
      itemCode: "BOOK-01",
      txType: "borrow",
      quantity: 3,
    });
    const lrcReturned = await lrcMod.lrcInventory.recordTx({
      organizationId: orgAId,
      itemCode: "BOOK-01",
      txType: "return",
      quantity: 3,
    });
    expect(lrcReturned.balance).toBe(10);

    const xlsx = await depMod.export.xlsx({
      source: "inventory-ledger",
      organizationId: orgAId,
    });
    const zip = await JSZip.loadAsync(Buffer.from(xlsx.base64, "base64"));
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheetXml).toContain("18");
    expect(sheetXml).toContain("10");

    const opSummary = await depMod.schoolModules.operationalPlan.getSummary({
      organizationId: orgAId,
    });
    expect(opSummary.uniqueProgramsCount).toBe(0);
    expect(JSON.stringify(opSummary)).toContain("18");
    expect(JSON.stringify(opSummary)).toContain("10");
  });

  it("enforces ADM-CORR unique registryNumber (409), acknowledge/archive, confidential leave, and 403 for U-TCH1", async () => {
    const admCaller = callers(adminAssistant).domain.schoolModules;
    const depCaller = callers(deputySchool).domain.schoolModules;
    const tch1Caller = callers(teacher1).domain.schoolModules;

    const c1 = await admCaller.adminCorr.register({
      organizationId: orgAId,
      registryNumber: "IN-1448-042",
      subject: "معاملة تعميم رسمي",
      assigneeUserId: deputySchool.id,
    });
    expect(c1.registryNumber).toBe("IN-1448-042");

    await expect(
      admCaller.adminCorr.register({
        organizationId: orgAId,
        registryNumber: "IN-1448-042",
        subject: "تكرار غير مسموح",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const ackArchived = await depCaller.adminCorr.acknowledge({
      id: c1.id,
      archive: true,
    });
    expect(ackArchived.status).toBe("archived");

    await admCaller.adminCorr.register({
      organizationId: orgAId,
      registryNumber: "IN-1448-050",
      subject: "معاملة إجازة سرية",
      isConfidentialLeave: true,
    });
    const ackOnly = await depCaller.adminCorr.acknowledge({
      organizationId: orgAId,
      registryNumber: "IN-1448-050",
    });
    expect(ackOnly.status).toBe("acknowledged");

    await expect(
      tch1Caller.adminCorr.get({ registryNumber: "IN-1448-050" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("enforces SURV-POLL anonymous stripping, duplicate token 409, invitedCount: null guard, and linkToReport preserving fields.impact", async () => {
    const depStCaller = callers(deputyStudent).domain.schoolModules;
    const prinDomain = callers(principal).domain;

    const poll = await depStCaller.surveyPoll.create({
      organizationId: orgAId,
      title: "استبانة رضا المجتمع المدرسي",
      invitedCount: 12,
      anonymous: true,
    });

    for (let i = 1; i <= 10; i += 1) {
      await callers(teacher1).domain.schoolModules.surveyPoll.submitResponse({
        pollId: poll.id,
        respondentToken: `resp-${i}`,
        score: 5,
      });
    }

    await expect(
      callers(teacher1).domain.schoolModules.surveyPoll.submitResponse({
        pollId: poll.id,
        respondentToken: "resp-1",
        score: 4,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const closed = await depStCaller.surveyPoll.close({ pollId: poll.id });
    expect(closed.validResponseCount).toBe(10);
    expect(closed.responseRatePercent).toBe(83.3);
    expect(closed.respondentsAnonymous).toBe(true);
    expect(JSON.stringify(closed)).not.toContain("resp-1");

    const openPoll = await depStCaller.surveyPoll.create({
      organizationId: orgAId,
      title: "استبانة مفتوحة",
      invitedCount: null,
      anonymous: true,
    });
    const openRes = await depStCaller.surveyPoll.getResults({ pollId: openPoll.id });
    expect(openRes.responseRatePercent).toBeNull();

    // Batch mode + linkToReport preserving fields.impact
    const work = await prinDomain.work.create({
      ownerType: "organization",
      organizationId: orgAId,
      type: "report",
      title: "تقرير أثر الاستبانة",
    });
    expect(work).toBeDefined();
    await prinDomain.reportDraft.save({
      workItemId: work!.id,
      expectedRevision: 0,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: "custom",
      templateVersionId: "custom@1",
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: REPORT_TEMPLATE_DEFINITIONS.custom.fields.map(f => ({
        key: f.key,
        label: f.label,
        type: f.type,
        ...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {}),
        ...(f.options !== undefined ? { options: [...f.options] } : {}),
        ...(f.maxLength !== undefined ? { maxLength: f.maxLength } : {}),
        ...(f.rows !== undefined ? { rows: f.rows } : {}),
      })),
      fields: {
        summary: "ملخص تنفيذي أولي",
        impact: "لم يُقَس بعد",
      },
      evidenceAssetIds: [],
    });

    const batchPoll = await depStCaller.surveyPoll.create({
      organizationId: orgAId,
      title: "استبانة الرضا الفصلي",
      invitedCount: 12,
    });
    const batchSubmit = await depStCaller.surveyPoll.submitResponse({
      surveyId: batchPoll.id,
      responsesCount: 10,
      satisfactionPercent: 80,
    });
    expect(batchSubmit.responseCount).toBe(10);

    const linked = await depStCaller.surveyPoll.linkToReport({
      surveyId: batchPoll.id,
      workItemId: work!.id,
    });
    expect(linked.satisfactionPercent).toBe(80);

    const loadedDraft = await prinDomain.reportDraft.get({ workItemId: work!.id });
    expect(loadedDraft).toBeDefined();
    expect(loadedDraft!.draft.fields.impact).toBe("لم يُقَس بعد");
    expect(JSON.stringify(loadedDraft!.draft.fields)).toContain("80%");
  });

  it("enforces SAFE-LOG real asset validation (never hardcoded), THOUGHT-PLAN, and TRN-KIT 3-variant secret stripping", async () => {
    const depCaller = callers(deputySchool).domain.schoolModules;
    const lrcCaller = callers(lrcLib).domain.schoolModules;
    const tch1Caller = callers(teacher1).domain.schoolModules;

    const orgAAsset = await callers(deputySchool).domain.asset.createReference({
      title: "صورة طفايات السلامة",
      kind: "link",
      externalUrl: "https://sers-test.edu.sa/safety-proof.png",
      ownerType: "organization",
      organizationId: orgAId,
    });
    const orgBAsset = await callers(ofoqUser).domain.asset.createReference({
      title: "شاهد مدرسة أخرى",
      kind: "link",
      externalUrl: "https://sers-test.edu.sa/other-org.png",
      ownerType: "organization",
      organizationId: orgBId,
    });
    expect(orgAAsset).toBeDefined();
    expect(orgBAsset).toBeDefined();

    await expect(
      tch1Caller.safetyLog.create({
        organizationId: orgAId,
        finding: "محاولة غير مخولة",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const hazard = await depCaller.safetyLog.create({
      organizationId: orgAId,
      extinguishersReady: "12/12",
      hazardNote: "طفاية الدور الثاني تحتاج فحصاً",
      assigneeUserId: deputySchool.id,
    });
    expect(hazard.status).toBe("open");

    await expect(
      depCaller.safetyLog.close({ id: hazard.id, proofAssetId: null }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      depCaller.safetyLog.close({ id: hazard.id, proofAssetId: 999_999_991 }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      depCaller.safetyLog.close({ id: hazard.id, proofAssetId: orgBAsset!.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const closed = await depCaller.safetyLog.close({
      id: hazard.id,
      evidenceAssetId: orgAAsset!.id,
    });
    expect(closed.status).toBe("closed");
    expect(closed.evidenceAssetId).toBe(orgAAsset!.id);

    const tp = await callers(counselor).domain.schoolModules.thoughtPlan.create({
      organizationId: orgAId,
      title: "برنامج التوعية الفكرية",
    });
    const tpExec = await callers(counselor).domain.schoolModules.thoughtPlan.logExecution({
      id: tp.id,
      summary: "تم التنفيذ بحضور 40 طالباً",
    });
    expect(tpExec.status).toBe("executed");

    // TRN-KIT 3 variants & domain.export.pptx without title
    const kit = await lrcCaller.trainingKit.create({
      organizationId: orgAId,
      title: "حقيبة ورشة القراءة",
      sessions: 3,
      activities: 4,
      trainerAnswerKey: "SECRET_KIT_KEY_1448",
      answerKeys: ["إجابة سرية للمدرب"],
    });
    expect(kit.prgReportExecuted).toBe(false);

    const trainerDocx = await lrcCaller.trainingKit.exportVariant({
      kitId: kit.id,
      variant: "TRN-TRAINER",
    });
    const trainerCheck = await validateDocxStructure(
      Buffer.from(trainerDocx.base64, "base64"),
    );
    expect(trainerCheck.valid).toBe(true);
    const trainerZip = await JSZip.loadAsync(Buffer.from(trainerDocx.base64, "base64"));
    const trainerXml = await trainerZip.file("word/document.xml")!.async("string");
    expect(trainerXml).toContain("SECRET_KIT_KEY_1448");

    const learnerDocx = await lrcCaller.trainingKit.exportVariant({
      kitId: kit.id,
      variant: "TRN-LEARNER",
    });
    expect(JSON.stringify(learnerDocx)).not.toContain("SECRET_KIT_KEY_1448");
    const learnerCheck = await validateDocxStructure(
      Buffer.from(learnerDocx.base64, "base64"),
    );
    expect(learnerCheck.valid).toBe(true);
    const learnerZip = await JSZip.loadAsync(Buffer.from(learnerDocx.base64, "base64"));
    const learnerXml = await learnerZip.file("word/document.xml")!.async("string");
    expect(learnerXml).not.toContain("SECRET_KIT_KEY_1448");
    expect(learnerXml).not.toContain("إجابة سرية للمدرب");

    const deckPptx = await callers(lrcLib).domain.export.pptx({
      source: "training-kit",
      kitId: kit.id,
      variant: "TRN-DECK",
    });
    expect(deckPptx.slideCount).toBeGreaterThanOrEqual(4);
    const pptxZip = await JSZip.loadAsync(Buffer.from(deckPptx.base64, "base64"));
    const slideFiles = Object.keys(pptxZip.files).filter(f =>
      /^ppt\/slides\/slide\d+\.xml$/i.test(f),
    );
    expect(slideFiles.length).toBeGreaterThanOrEqual(4);
    let combinedSlideXml = "";
    for (const sf of slideFiles) {
      combinedSlideXml += await pptxZip.file(sf)!.async("string");
    }
    expect(combinedSlideXml).toContain("حقيبة ورشة القراءة");
    expect(combinedSlideXml).not.toContain("SECRET_KIT_KEY_1448");
    expect(combinedSlideXml).not.toContain("إجابة سرية للمدرب");

    // Role discovery isolation: U-TCH1 must not receive LAB-INV, LRC-INV, or ADM-CORR
    const tchDiscovery = await callers(teacher1).domain.roleDiscovery.listItems({
      organizationId: orgAId,
    });
    expect(
      tchDiscovery.items.some(
        i =>
          i.moduleCode === "LAB-INV" ||
          i.moduleCode === "LRC-INV" ||
          i.moduleCode === "ADM-CORR",
      ),
    ).toBe(false);

    // M7b-1 advisory verification: invalid assignmentId yields BAD_REQUEST (400), not 500
    await expect(
      callers(deputyStudent).domain.schoolModules.behaviorCase.create({
        organizationId: orgAId,
        studentCode: "STU-ADV-1",
        assignmentId: 999_999_991,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("enforces Challenger r1 remediation regressions (Bidi TRN-KIT + TRN-TRAINER RBAC, generic admin isolation, SAFE-LOG personal asset isolation, SURV-POLL fresh/custom linkToReport)", async () => {
    const depCaller = callers(deputySchool).domain.schoolModules;
    const depStCaller = callers(deputyStudent).domain.schoolModules;
    const prinCaller = callers(principal).domain;
    const genAdminCallers = callers(genericAdmin).domain;

    // 1. TRN-KIT Bidi-interleaved secrets + targetAudience + filename + TRN-TRAINER RBAC
    const bidiKit = await callers(lrcLib).domain.schoolModules.trainingKit.create({
      organizationId: orgAId,
      title: "ورشة SECRET\u2066_KIT_KEY_1448\u2069 و إجابة\u061C سرية\u2066 للمدرب\u2069",
      targetAudience: "معلمون - SECRET_KIT_KEY_1448 - إجابة سرية للمدرب",
      sessions: 3,
      activities: 4,
      trainerAnswerKey: "SECRET_KIT_KEY_1448",
      answerKeys: ["إجابة سرية للمدرب"],
    });

    const learnerDocx = await callers(teacher1).domain.schoolModules.trainingKit.exportVariant({
      kitId: bidiKit.id,
      variant: "TRN-LEARNER",
    });
    const learnerZip = await JSZip.loadAsync(Buffer.from(learnerDocx.base64, "base64"));
    const learnerPlain = decodeXmlEntities(
      (await learnerZip.file("word/document.xml")!.async("string")).replace(/<[^>]+>/g, " "),
    ).replace(INVISIBLE_BOM_AND_BIDI_RE, "");
    expect(learnerPlain).not.toContain("SECRET_KIT_KEY_1448");
    expect(learnerPlain).not.toContain("إجابة سرية للمدرب");

    const deckRes = await callers(teacher1).domain.export.pptx({
      source: "training-kit",
      kitId: bidiKit.id,
      filename: "kit-SECRET_KIT_KEY_1448.pptx",
    });
    expect(deckRes.slideCount).toBeGreaterThanOrEqual(4);
    expect(deckRes.filename).not.toContain("SECRET_KIT_KEY_1448");
    const deckZip = await JSZip.loadAsync(Buffer.from(deckRes.base64, "base64"));
    const slideFiles = Object.keys(deckZip.files).filter(f =>
      /^ppt\/slides\/slide\d+\.xml$/i.test(f),
    );
    expect(slideFiles.length).toBeGreaterThanOrEqual(4);
    for (const sf of slideFiles) {
      const slidePlain = decodeXmlEntities(
        (await deckZip.file(sf)!.async("string")).replace(/<[^>]+>/g, " "),
      ).replace(INVISIBLE_BOM_AND_BIDI_RE, "");
      expect(slidePlain).not.toContain("SECRET_KIT_KEY_1448");
      expect(slidePlain).not.toContain("إجابة سرية للمدرب");
    }

    // TRN-TRAINER RBAC: U-TCH1 must get 403, while U-TCH2 / U-DEP-SC / owner succeed
    await expect(
      callers(teacher1).domain.schoolModules.trainingKit.exportVariant({
        kitId: bidiKit.id,
        variant: "TRN-TRAINER",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const tch2Trainer = await callers(teacher2).domain.schoolModules.trainingKit.exportVariant({
      kitId: bidiKit.id,
      variant: "TRN-TRAINER",
    });
    expect(tch2Trainer.variant).toBe("TRN-TRAINER");

    // 2. Generic org admin without WorkAssignment must NOT see or access LAB-INV, LRC-INV, or ADM-CORR
    const adminDiscovery = await genAdminCallers.roleDiscovery.listItems({
      organizationId: orgAId,
    });
    expect(
      adminDiscovery.items.some(
        i =>
          i.moduleCode === "LAB-INV" ||
          i.moduleCode === "LRC-INV" ||
          i.moduleCode === "ADM-CORR",
      ),
    ).toBe(false);
    await expect(
      genAdminCallers.schoolModules.labInventory.getSummary({ organizationId: orgAId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      genAdminCallers.schoolModules.lrcInventory.getSummary({ organizationId: orgAId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      genAdminCallers.schoolModules.adminCorr.get({ registryNumber: "IN-1448-050" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Owner (principal) retains full ADM-CORR access
    const prinCorr = await prinCaller.schoolModules.adminCorr.get({
      registryNumber: "IN-1448-050",
    });
    expect(prinCorr.registryNumber).toBe("IN-1448-050");

    // 3. SAFE-LOG: reject external assigneeUserId and reject unshared cross-user personal asset even when assigneeUserId matches asset owner
    const ofoqPersonalAsset = await callers(ofoqUser).domain.asset.createReference({
      title: "شاهد شخصي خاص",
      kind: "link",
      externalUrl: "https://sers-test.edu.sa/ofoq-private.png",
      ownerType: "personal",
    });
    const tch1PersonalAsset = await callers(teacher1).domain.asset.createReference({
      title: "شاهد شخصي للمعلم الأول",
      kind: "link",
      externalUrl: "https://sers-test.edu.sa/tch1-private.png",
      ownerType: "personal",
    });
    expect(ofoqPersonalAsset).toBeDefined();
    expect(tch1PersonalAsset).toBeDefined();

    await expect(
      depCaller.safetyLog.create({
        organizationId: orgAId,
        finding: "تعيين خارجي مرفوض",
        assigneeUserId: ofoqUser.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const safeForTch1 = await depCaller.safetyLog.create({
      organizationId: orgAId,
      finding: "ملاحظة فحص الطفايات",
      assigneeUserId: teacher1.id,
    });

    await expect(
      depCaller.safetyLog.assignHazard({
        id: safeForTch1.id,
        assigneeUserId: ofoqUser.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      depCaller.safetyLog.close({
        id: safeForTch1.id,
        proofAssetId: ofoqPersonalAsset!.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      depCaller.safetyLog.close({
        id: safeForTch1.id,
        proofAssetId: tch1PersonalAsset!.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // 4. SURV-POLL linkToReport on fresh report & custom templates lacking results/summary
    const surv = await depStCaller.surveyPoll.create({
      organizationId: orgAId,
      title: "استبانة التحسين المستمر",
      invitedCount: 20,
    });
    await depStCaller.surveyPoll.submitResponse({
      pollId: surv.id,
      responsesCount: 16,
      satisfactionPercent: 90,
    });

    // 4a. Fresh report created via domain.work.create without prior reportDraft.save
    const freshWork = await prinCaller.work.create({
      ownerType: "organization",
      organizationId: orgAId,
      type: "report",
      title: "تقرير طازج دون حفظ مسبق",
    });
    const freshLinked = await depStCaller.surveyPoll.linkToReport({
      pollId: surv.id,
      workItemId: freshWork!.id,
    });
    expect(freshLinked.linkedField).toBe("results");
    const freshDraft = await prinCaller.reportDraft.get({ workItemId: freshWork!.id });
    expect(String(freshDraft!.draft.fields.results)).toContain("90%");

    // 4b. Custom template with custom field key (lacking results & summary)
    const customWork = await prinCaller.work.create({
      ownerType: "organization",
      organizationId: orgAId,
      type: "report",
      title: "تقرير مخصص بدون حقل نتائج أو ملخص",
    });
    await prinCaller.reportDraft.save({
      workItemId: customWork!.id,
      expectedRevision: 0,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: "custom",
      templateVersionId: "custom@2",
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: [
        { key: "customFindings", label: "المخرجات المخصصة", type: "textarea" },
        { key: "impact", label: "قياس الأثر", type: "textarea" },
      ],
      fields: {
        impact: "أثر محفوظ مسبقاً",
      },
      evidenceAssetIds: [],
    });
    const customLinked = await depStCaller.surveyPoll.linkToReport({
      pollId: surv.id,
      workItemId: customWork!.id,
    });
    expect(customLinked.linkedField).toBe("customFindings");
    const customDraft = await prinCaller.reportDraft.get({ workItemId: customWork!.id });
    expect(String(customDraft!.draft.fields.customFindings)).toContain("90%");
    expect(customDraft!.draft.fields.impact).toBe("أثر محفوظ مسبقاً");

    // 4c. Custom template with ONLY impact (no eligible non-impact text field) rejects cleanly
    const impactOnlyWork = await prinCaller.work.create({
      ownerType: "organization",
      organizationId: orgAId,
      type: "report",
      title: "تقرير أثر فقط",
    });
    await prinCaller.reportDraft.save({
      workItemId: impactOnlyWork!.id,
      expectedRevision: 0,
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateId: "custom",
      templateVersionId: "custom@3",
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: [{ key: "impact", label: "قياس الأثر", type: "textarea" }],
      fields: { impact: "أثر محمي" },
      evidenceAssetIds: [],
    });
    await expect(
      depStCaller.surveyPoll.linkToReport({
        pollId: surv.id,
        workItemId: impactOnlyWork!.id,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const impactOnlyDraft = await prinCaller.reportDraft.get({
      workItemId: impactOnlyWork!.id,
    });
    expect(impactOnlyDraft!.draft.fields.impact).toBe("أثر محمي");
  });
});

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
  certBatches,
  certItems,
  diagnosticPairEntries,
  diagnosticPairs,
  examSpecs,
  schoolModuleRecords,
  workAssignments,
} from "../drizzle/school-modules";
import { inspectNativeDocx, validateDocxStructure } from "../scripts/output-acceptance-helpers";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { accountRouter } from "./account-router";
import { assignmentRouter } from "./assignment-router";
import { getDb } from "./db";
import { domainRouter } from "./domain-router";
import { publicOutputRouter } from "./public-output-router";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("M7a-2 MySQL integration — #13 Diagnostics, Nafs, Exams, GradeAnalysis, CertBatch, DevInd, SupVisit & PerformanceEvidence", () => {
  let principal!: User;
  let deputyAc!: User;
  let teacher1!: User;
  let activityLeader!: User;
  let adminAssistant!: User;
  let supervisorSchoolB!: User;
  let orgAId = 0;
  let orgBId = 0;

  const createdUserIds: number[] = [];
  const createdOrgIds: number[] = [];

  const callers = (user: User) => {
    const ctx = { user, req: { ip: "127.0.0.1" } as any, res: {} as any };
    return {
      account: accountRouter.createCaller(ctx),
      assignment: assignmentRouter.createCaller(ctx),
      domain: domainRouter.createCaller(ctx),
      pub: publicOutputRouter.createCaller(ctx),
    };
  };

  async function cleanup() {
    if (!createdUserIds.length && !createdOrgIds.length) return;
    const db = (await getDb())!;
    if (createdOrgIds.length) {
      await db.delete(certItems).where(inArray(certItems.organizationId, createdOrgIds));
      await db.delete(certBatches).where(inArray(certBatches.organizationId, createdOrgIds));
      await db.delete(examSpecs).where(inArray(examSpecs.organizationId, createdOrgIds));
      await db.delete(diagnosticPairEntries).where(inArray(diagnosticPairEntries.organizationId, createdOrgIds));
      await db.delete(diagnosticPairs).where(
        or(
          inArray(diagnosticPairs.organizationId, createdOrgIds),
          inArray(diagnosticPairs.creatorUserId, createdUserIds),
        ),
      );
      await db.delete(schoolModuleRecords).where(
        or(
          inArray(schoolModuleRecords.organizationId, createdOrgIds),
          inArray(schoolModuleRecords.creatorUserId, createdUserIds),
        ),
      );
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
    const makeUser = async (name: string) => {
      const [res] = await db.insert(users).values({
        openId: `m7a2-${suffix}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        email: `m7a2-${suffix}-${Math.random().toString(36).slice(2, 6)}@example.test`,
        role: "user",
      });
      const id = Number(res.insertId);
      createdUserIds.push(id);
      const [u] = await db.select().from(users).where(eq(users.id, id));
      return u!;
    };

    principal = await makeUser("مدير المدرسة");
    deputyAc = await makeUser("الوكيل التعليمي");
    teacher1 = await makeUser("المعلمة سارة");
    activityLeader = await makeUser("رائد النشاط");
    adminAssistant = await makeUser("المساعد الإداري");
    supervisorSchoolB = await makeUser("مشرف مدرسة أخرى");

    const [orgARes] = await db.insert(organizations).values({
      name: `مدرسة السهل التجريبية أ ${suffix}`,
      status: "active",
      settings: {
        reportIdentity: {
          version: "1",
          schoolName: "مدرسة السهل التجريبية — معتمد من الوزارة",
          schoolPrincipal: "أ. عبدالله الشهري",
        },
      },
    });
    orgAId = Number(orgARes.insertId);
    createdOrgIds.push(orgAId);

    const [orgBRes] = await db.insert(organizations).values({
      name: `مدرسة ب المستقلة ${suffix}`,
      status: "active",
    });
    orgBId = Number(orgBRes.insertId);
    createdOrgIds.push(orgBId);

    await db.insert(memberships).values([
      { organizationId: orgAId, userId: principal.id, role: "owner", status: "active" },
      { organizationId: orgAId, userId: deputyAc.id, role: "admin", status: "active" },
      { organizationId: orgAId, userId: teacher1.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: activityLeader.id, role: "member", status: "active" },
      { organizationId: orgAId, userId: adminAssistant.id, role: "member", status: "active" },
      { organizationId: orgBId, userId: supervisorSchoolB.id, role: "owner", status: "active" },
    ]);

    // Assignments
    const startsAt = new Date(Date.now() - 3600_000);
    const endsAt = new Date(Date.now() + 30 * 86400_000);
    await callers(principal).assignment.create({
      organizationId: orgAId,
      assigneeUserId: deputyAc.id,
      rolePackId: "deputy-academic",
      startsAt,
      endsAt,
      decisionNumber: "DEC-AC-1",
    });
    await callers(principal).assignment.create({
      organizationId: orgAId,
      assigneeUserId: activityLeader.id,
      rolePackId: "activity-leader",
      startsAt,
      endsAt,
      decisionNumber: "DEC-ACT-1",
    });
    await callers(principal).assignment.create({
      organizationId: orgAId,
      assigneeUserId: adminAssistant.id,
      rolePackId: "admin-assistant",
      startsAt,
      endsAt,
      decisionNumber: "DEC-ADM-1",
    });
  });

  afterAll(async () => {
    await cleanup();
  });

  it("handles DIAG-PAIR (0 valid vs absent vs blank, >5000 413, scale mismatch 400) & DIAG-PLAN (<50% / 100% / closure guard)", async () => {
    const tCaller = callers(teacher1).domain;

    // > 5000 rows -> 413 PAYLOAD_TOO_LARGE
    await expect(
      tCaller.schoolModules.diagPair.record({ rowCount: 5001 }),
    ).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });

    // Record without organizationId (boundary mode) with BOM & Arabic-Indic digits
    const recorded = await tCaller.schoolModules.diagPair.record({
      organizationId: orgAId,
      title: "قياس مهارة القراءة 6/أ",
      scaleMax: 20,
      csvContent:
        "\uFEFFstudentCode,preScore,postScore,note\n" +
        "S1,٠,4,\n" +
        "S2,6,١٠,\n" +
        "S3,,8,التحاق متأخر\n" +
        "S4,5,غائب,\n",
    });
    expect(recorded.pairedCount).toBe(2);
    expect(recorded.preMean).toBe(3);
    expect(recorded.postMean).toBe(7);
    expect(recorded.delta).toBe(4);
    expect(recorded.excluded).toHaveLength(2);
    expect(recorded.workItemId).toBeGreaterThan(0);

    // Cohort mismatch -> 400 BAD_REQUEST
    await expect(
      tCaller.schoolModules.diagPair.compareCohorts({
        preScaleMax: 20,
        postScaleMax: 100,
        preCount: 10,
        postCount: 10,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // DIAG-PLAN closure blocked without postMeasureRecorded
    await expect(
      tCaller.schoolModules.diagPlan.create({
        organizationId: orgAId,
        diagPairId: recorded.id,
        scaleMax: 20,
        students: [
          { studentCode: "S1", score: 6 },
          { studentCode: "S2", score: 20 },
        ],
        closePlan: true,
        postMeasureRecorded: false,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const plan = await tCaller.schoolModules.diagPlan.generateFromScores({
      organizationId: orgAId,
      diagPairId: recorded.id,
      maxScore: 20,
      scores: [
        { studentCode: "S1", score: 6 },
        { studentCode: "S2", score: 8 },
        { studentCode: "S3", score: 20 },
      ],
    });
    expect(plan.remedialStudents).toEqual(["S1", "S2"]);
    expect(plan.enrichmentActivities[0]).toMatchObject({
      studentCode: "S3",
      actionable: true,
    });
  });

  it("enforces NAFS-PLAN official vs simulation separation and preserves null vs explicit 0%", async () => {
    const dep = callers(deputyAc).domain;

    const initial = await dep.schoolModules.nafsPlan.get({
      organizationId: orgAId,
      grade: "سادس ابتدائي",
      subject: "علوم",
    });
    expect(initial.officialPercent).toBeNull();
    expect(initial.statusLabel).toBe("لم تتوفر بيانات");

    // Reject simulation contamination into official series
    await expect(
      dep.schoolModules.nafsPlan.record({
        organizationId: orgAId,
        series: "official",
        source: "simulation",
        scorePercent: 58,
        grade: "سادس ابتدائي",
        subject: "علوم",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Record simulation first -> official stays null!
    const simOnly = await dep.schoolModules.nafsPlan.record({
      organizationId: orgAId,
      series: "simulation",
      scorePercent: 58,
      grade: "سادس ابتدائي",
      subject: "علوم",
    });
    expect(simOnly.officialPercent).toBeNull();
    expect(simOnly.simulationPercent).toBe(58);
    expect(simOnly.statusLabel).toBe("لم تتوفر بيانات");

    // Record explicit 0% official -> preserved as 0, NOT null
    const zeroOfficial = await dep.schoolModules.nafsPlan.record({
      organizationId: orgAId,
      series: "official",
      scorePercent: 0,
      grade: "سادس ابتدائي",
      subject: "علوم",
    });
    expect(zeroOfficial.officialPercent).toBe(0);
    expect(zeroOfficial.simulationPercent).toBe(58);
    expect(zeroOfficial.statusLabel).toBe("0%");
  });

  it("enforces EXAM-SPEC 100% weight, answerKey RBAC isolation (403 for U-ADM/U-ACT), GRADE-ANALYZE & RTL domain.export.xlsx", async () => {
    const tCaller = callers(teacher1).domain;

    await expect(
      tCaller.schoolModules.examSpec.create({
        organizationId: orgAId,
        subject: "لغتي",
        grade: "سادس",
        maxScore: 20,
        totalWeightPercent: 90,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      tCaller.schoolModules.examSpec.create({
        organizationId: orgAId,
        subject: "لغتي",
        grade: "سادس",
        maxScore: 20,
        sampleScore: 21,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const created = await tCaller.schoolModules.examSpec.create({
      organizationId: orgAId,
      subject: "لغتي",
      grade: "سادس",
      maxScore: 20,
      totalWeightPercent: 100,
      questions: [
        { text: "السؤال الأول", points: 10 },
        { text: "السؤال الثاني", points: 10 },
      ],
      answerKey: "SECRET_EXAM_KEY_77",
    });
    expect(typeof created.examPaper).toBe("string");
    expect(created.examPaper).not.toContain("SECRET_EXAM_KEY_77");
    expect(created.guideNotice).toContain("دليل الاختبارات 2025");

    const fetched = await callers(activityLeader).domain.schoolModules.examSpec.get({ id: created.id });
    expect(JSON.stringify(fetched)).not.toContain("SECRET_EXAM_KEY_77");

    // U-ACT and U-ADM rejected with 403 on getAnswerKey
    await expect(
      callers(activityLeader).domain.schoolModules.examSpec.getAnswerKey({ id: created.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      callers(adminAssistant).domain.schoolModules.examSpec.getAnswerKey({ id: created.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Cross-school rejected with 403
    await expect(
      callers(supervisorSchoolB).domain.schoolModules.examSpec.getAnswerKey({ id: created.id }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Allowed for creator, principal, deputy-academic
    const keyByCreator = await tCaller.schoolModules.examSpec.getAnswerKey({ id: created.id });
    expect(keyByCreator.answerKey).toBe("SECRET_EXAM_KEY_77");
    const keyByDeputy = await callers(deputyAc).domain.schoolModules.examSpec.getAnswerKey({ id: created.id });
    expect(keyByDeputy.answerKey).toBe("SECRET_EXAM_KEY_77");

    // GRADE-ANALYZE importScores linked to examId
    const imported = await tCaller.schoolModules.gradeAnalysis.importScores({
      examId: created.id,
      csvContent: "\uFEFFstudentCode,score\nS1,٠\nS2,١٦\nS3,\nS4,غائب\n",
    });
    expect(imported.presentCount).toBe(2);
    expect(imported.absentCount).toBe(1);
    expect(imported.excludedCount).toBe(2);
    expect(imported.mean).toBe(8);

    // domain.export.xlsx with optional title + source: "grade-analysis" + examId
    const xlsx = await tCaller.export.xlsx({
      source: "grade-analysis",
      organizationId: orgAId,
      examId: created.id,
    });
    const zip = await JSZip.loadAsync(Buffer.from(xlsx.base64, "base64"));
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheetXml).toContain('rightToLeft="1"');
  });

  it("executes CERT-BATCH preflight block, per-cert DOCX/QR generation, and single-QR revocation (404 vs 200)", async () => {
    const act = callers(activityLeader);

    const badPreflight = await act.domain.schoolModules.certBatch.preflight({
      organizationId: orgAId,
      csvContent: "\uFEFFname,title,date\nأ. خالد,شهادة شكر,2026-12-01\n,شهادة,2026-12-01\nأ. خالد,شهادة,2026-12-01\n",
    });
    expect(badPreflight.canIssue).toBe(false);
    expect(badPreflight.blocked).toBe(true);
    expect(badPreflight.blankCount).toBe(1);
    expect(badPreflight.duplicateCount).toBe(1);

    await expect(
      act.domain.schoolModules.certBatch.generate({
        organizationId: orgAId,
        csvContent: "\uFEFFname,title,date\nأ. خالد,شهادة شكر,2026-12-01\n,شهادة,2026-12-01\n",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const generated = await act.domain.schoolModules.certBatch.generate({
      organizationId: orgAId,
      title: "شهادات تكريم النشاط",
      csvContent:
        "\uFEFFname,title,date\n" +
        "أ. ليلى الشمري,شهادة شكر وتقدير,٢٠٢٦-١٢-٠١\n" +
        "أ. مريم القحطاني,شهادة تميز,2026-12-01\n",
    });
    expect(generated.certificates).toHaveLength(2);

    const cert1 = generated.certificates[0]!;
    const cert2 = generated.certificates[1]!;

    // Validate OpenXML DOCX + QR decoding + forbidden ministry claim stripping
    const buf1 = Buffer.from(cert1.docxBase64, "base64");
    const structure = await validateDocxStructure(buf1);
    expect(structure.valid).toBe(true);
    const inspected = await inspectNativeDocx(buf1);
    expect(inspected.text).not.toContain("معتمد من الوزارة");
    expect(inspected.decodedQr.some(qr => qr?.includes(`/output/${cert1.outputToken}`) ?? false)).toBe(true);

    // Both certificates resolve before revocation
    const pub1Before = await act.pub.resolve({ token: cert1.outputToken });
    const pub2Before = await act.pub.resolve({ token: cert2.outputToken });
    expect(pub1Before.report.title).toContain("أ. ليلى الشمري");
    expect(pub2Before.report.title).toContain("أ. مريم القحطاني");

    // Revoke cert1 ONLY -> cert1 returns 404, cert2 stays 200!
    await act.domain.output.revoke({ id: cert1.outputId });
    await expect(act.pub.resolve({ token: cert1.outputToken })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const pub2After = await act.pub.resolve({ token: cert2.outputToken });
    expect(pub2After.report.title).toContain("أ. مريم القحطاني");
  });

  it("enforces DEV-IND two-party agreement & proofAssetId, SUP-VISIT isolation & non-contamination of performanceEvidence, and #13 discovery", async () => {
    const tCaller = callers(teacher1).domain;
    const pCaller = callers(principal).domain;

    // 1. performanceEvidence: reject out-of-range rating with Arabic error
    await expect(
      tCaller.performanceEvidence.save({
        ratings: { "std-1": { score: 6 } },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const perfInitial = await tCaller.performanceEvidence.get();
    expect(perfInitial.estimate).toBeNull();
    expect(perfInitial.total).toBe(11);

    // Save all 11 ratings (std-1 = 4, std-2..11 = 5 -> 4.9)
    const ratings: Record<string, { score: number }> = { "std-1": { score: 4 } };
    for (let i = 2; i <= 11; i += 1) {
      ratings[`std-${i}`] = { score: 5 };
    }
    const perfAsset = await tCaller.asset.createReference({
      title: "تقرير استراتيجية تدريس",
      kind: "text",
      text: "شاهد تطبيق فعلي لاستراتيجيات التدريس",
      ownerType: "personal",
    });
    expect(perfAsset).toBeDefined();
    const perfAssetId = perfAsset!.id;

    // Soft-deleted personal asset + cross-school orgB asset must NOT be linked into asset_standard_links
    const deletedAsset = await tCaller.asset.createReference({
      title: "شاهد محذوف",
      kind: "text",
      text: "شاهد سيتم حذفه ناعمًا",
      ownerType: "personal",
    });
    const deletedAssetId = deletedAsset!.id;
    const db = (await getDb())!;
    await db.update(assets).set({ deletedAt: new Date() }).where(eq(assets.id, deletedAssetId));

    const crossOrgAsset = await callers(supervisorSchoolB).domain.asset.createReference({
      title: "شاهد مدرسة ب",
      kind: "text",
      text: "شاهد خاص بمدرسة أخرى",
      ownerType: "organization",
      organizationId: orgBId,
    });
    const crossOrgAssetId = crossOrgAsset!.id;

    const perfSaved = await tCaller.performanceEvidence.save({
      organizationId: orgAId,
      ratings,
      assetLinks: [
        { standardKey: "std-4", assetId: perfAssetId, caption: "دليل التنويع" },
        { standardKey: "std-5", assetId: deletedAssetId, caption: "محذوف" },
        { standardKey: "std-6", assetId: crossOrgAssetId, caption: "عبر المدارس" },
      ],
    });
    expect(perfSaved.estimate).toBe(4.9);
    expect(perfSaved.rated).toBe(11);
    expect(perfSaved.workItemId).toBeGreaterThan(0);

    const linkedRows = await db
      .select({ assetId: assetStandardLinks.assetId })
      .from(assetStandardLinks)
      .where(inArray(assetStandardLinks.assetId, [perfAssetId, deletedAssetId, crossOrgAssetId]));
    expect(linkedRows.map(r => r.assetId)).toEqual([perfAssetId]);

    // 2. SUP-VISIT: cross-school 403, valid visit doesNotAffectOfficialPerformance: true and zero contamination
    await expect(
      callers(supervisorSchoolB).domain.schoolModules.supVisit.create({
        organizationId: orgAId,
        teacherUserId: teacher1.id,
        classRoom: "6/أ",
        toolScore: 10,
        toolMax: 20,
        recommendation: "محاولة مخترقة",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const visit = await callers(deputyAc).domain.schoolModules.supVisit.create({
      organizationId: orgAId,
      teacherUserId: teacher1.id,
      classRoom: "6/أ",
      toolScore: 12,
      toolMax: 20,
      recommendation: "تنويع أسئلة التقويم البنائي",
      dueDate: "2026-12-20",
    });
    expect(visit.doesNotAffectOfficialPerformance).toBe(true);
    expect(visit.visitScore).toBe("12/20");

    // performanceEvidence estimate for orgAId MUST remain untouched (4.9), while personal unscoped stays isolated (null)
    const perfAfterVisit = await tCaller.performanceEvidence.get({ organizationId: orgAId });
    expect(perfAfterVisit.estimate).toBe(4.9);
    const perfPersonalIsolated = await tCaller.performanceEvidence.get();
    expect(perfPersonalIsolated.estimate).toBeNull();

    // 3. DEV-IND: two-party approval + proofAssetId transition + { items: [...] } + no SPED-IEP leak
    const dev = await tCaller.schoolModules.devInd.create({
      organizationId: orgAId,
      userId: teacher1.id,
      standardKey: "SA-TEACHER-PERF-11",
      title: "تطوير أدوات التقويم",
      dueDate: "2026-12-25",
    });
    expect(dev.status).toBe("proposed");

    const step1Approve = await tCaller.schoolModules.devInd.approve({ id: dev.id });
    expect(step1Approve.employeeApproved).toBe(true);
    expect(step1Approve.status).toBe("proposed");

    const step2Approve = await pCaller.schoolModules.devInd.approve({ id: dev.id });
    expect(step2Approve.principalApproved).toBe(true);
    expect(step2Approve.status).toBe("agreed_active");

    await expect(
      tCaller.schoolModules.devInd.transition({ id: dev.id, nextStatus: "evaluated" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const evaluated = await tCaller.schoolModules.devInd.transition({
      id: dev.id,
      nextStatus: "evaluated",
      proofAssetId: perfAssetId,
    });
    expect(evaluated.status).toBe("evaluated");

    const devList = await pCaller.schoolModules.devInd.list({ organizationId: orgAId });
    expect(Array.isArray(devList.items)).toBe(true);
    expect(devList.items).toHaveLength(1);
    expect(JSON.stringify(devList)).not.toContain("SPED-IEP");

    // 4. #13 Role Discovery registration
    const discovery = await tCaller.roleDiscovery.listItems({ organizationId: orgAId });
    expect(discovery.items.length).toBeGreaterThan(0);
    expect(discovery.items.every(i => i.denominatorBadge.includes("/"))).toBe(true);
    expect(discovery.items.some(i => i.moduleCode === "DIAG-PAIR")).toBe(true);
    expect(discovery.items.some(i => i.moduleCode === "EXAM-SPEC")).toBe(true);
  });
});

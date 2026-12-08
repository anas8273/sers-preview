import { randomUUID } from "node:crypto";
import { eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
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
  schoolModuleRecords,
  waitDutyExecutions,
  waitDutyRecords,
  workAssignments,
} from "../drizzle/school-modules";
import { inspectNativeDocx, validateDocxStructure } from "../scripts/output-acceptance-helpers";
import { assertDisposableMySQL } from "../tests/fixtures/assert-disposable-mysql";
import { accountRouter } from "./account-router";
import { assignmentRouter } from "./assignment-router";
import { getDb } from "./db";
import { domainRouter } from "./domain-router";
import { publicOutputRouter } from "./public-output-router";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";

const integrationEnabled = process.env.SERS_INTEGRATION === "1";
const suite = integrationEnabled ? describe : describe.skip;

suite("M7a-1 MySQL integration — #12 School Modules, #15 Scope Guards, RoleDiscovery & Core Alignments", () => {
  let principal!: User;
  let deputyAc!: User;
  let deputySt!: User;
  let teacher1!: User;
  let teacher2!: User;
  let reviewer!: User;
  let outsider!: User;
  let emptyUser!: User;
  let orgId = 0;
  let org2Id = 0;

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
      await db.delete(waitDutyExecutions).where(inArray(waitDutyExecutions.organizationId, createdOrgIds));
      await db.delete(waitDutyRecords).where(inArray(waitDutyRecords.organizationId, createdOrgIds));
      await db.delete(schoolModuleRecords).where(inArray(schoolModuleRecords.organizationId, createdOrgIds));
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
      const vers = await db.select({ id: workVersions.id }).from(workVersions).where(inArray(workVersions.workItemId, workIds));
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
        openId: `m7a1-${suffix}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        email: `m7a1-${suffix}-${Math.random().toString(36).slice(2, 6)}@example.test`,
        role: "user",
      });
      const id = Number(res.insertId);
      createdUserIds.push(id);
      const [u] = await db.select().from(users).where(eq(users.id, id));
      return u!;
    };

    principal = await makeUser("مدير المدرسة");
    deputyAc = await makeUser("الوكيل التعليمي");
    deputySt = await makeUser("وكيل شؤون الطلاب");
    teacher1 = await makeUser("أ. أحمد العتيبي");
    teacher2 = await makeUser("أ. سارة الحربي");
    reviewer = await makeUser("أ. ماجد المراجع");
    outsider = await makeUser("أ. خالد الخارجي");
    emptyUser = await makeUser("حساب جديد");

    const [orgRes] = await db.insert(organizations).values({
      name: `مدرسة السهل ${suffix}`,
      status: "active",
      settings: {
        reportIdentity: {
          version: "1",
          schoolName: "مدرسة السهل — معتمد من الوزارة",
          schoolPrincipal: principal.name,
        },
      },
    });
    orgId = Number(orgRes.insertId);
    createdOrgIds.push(orgId);

    const [org2Res] = await db.insert(organizations).values({
      name: `مدرسة الأفق ${suffix}`,
      status: "active",
    });
    org2Id = Number(org2Res.insertId);
    createdOrgIds.push(org2Id);

    await db.insert(memberships).values([
      { organizationId: orgId, userId: principal.id, role: "owner", status: "active" },
      { organizationId: orgId, userId: deputyAc.id, role: "admin", status: "active" },
      { organizationId: orgId, userId: deputySt.id, role: "admin", status: "active" },
      { organizationId: orgId, userId: teacher1.id, role: "member", status: "active" },
      { organizationId: orgId, userId: teacher2.id, role: "member", status: "active" },
      { organizationId: orgId, userId: reviewer.id, role: "reviewer", status: "active" },
      { organizationId: org2Id, userId: outsider.id, role: "member", status: "active" },
    ]);
  });

  afterAll(async () => {
    await cleanup();
  });

  it("SCH-OPERATE: deduplicates multi-goal programs, returns 'غير محسوبة' on 0 due, and enforces 403 for outsiders", async () => {
    const p = callers(principal);
    const out = callers(outsider);

    const zeroSummary = await p.domain.schoolModules.operationalPlan.getSummary({
      organizationId: orgId,
      week: 1,
    });
    expect(zeroSummary.dueProgramsCount).toBe(0);
    expect(zeroSummary.completionPercent).toBeNull();
    expect(zeroSummary.scheduleCompletionLabel).toBe("غير محسوبة");
    expect(zeroSummary.safetyReadiness.totalCount).toBe(0);

    const autoLinked = await p.domain.schoolModules.operationalPlan.linkProgram({
      organizationId: orgId,
      programTitle: "برنامج تلقائي",
      goalIds: ["G1", "G2"],
      due: false,
      executed: false,
    });
    expect(autoLinked.uniqueProgramsCount).toBe(1);

    const plan = await p.domain.schoolModules.operationalPlan.create({
      organizationId: orgId,
      title: "الخطة التشغيلية 1448هـ",
      goals: [
        { id: "G1", title: "هدف القراءة" },
        { id: "G2", title: "هدف الانضباط" },
      ],
      programs: [
        { id: "P1", title: "نادي القراءة", goalIds: ["G1"], due: true, executed: true },
        { id: "P2", title: "مبادرة المواظبة", goalIds: ["G1"], due: true, executed: false },
        { id: "P3", title: "تعزيز الإملاء", goalIds: ["G2"], due: true, executed: true },
      ],
    });
    expect(plan.id).toBeGreaterThan(0);

    const linked = await p.domain.schoolModules.operationalPlan.linkProgram({
      planId: plan.id,
      programId: "P1",
      goalIds: ["G1", "G2"],
    });
    expect(linked.uniqueProgramsCount).toBe(3);

    const summary = await p.domain.schoolModules.operationalPlan.getSummary({
      organizationId: orgId,
      planId: plan.id,
    });
    expect(summary.dueProgramsCount).toBe(3);
    expect(summary.executedProgramsCount).toBe(2);
    expect(summary.completionPercent).toBe(66.7);
    expect(summary.scheduleCompletionLabel).toBe("66.7%");

    await expect(
      out.domain.schoolModules.operationalPlan.getSummary({ organizationId: orgId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("MTG-MINUTES & WorkVersion module_record: links decisions to WorkAssignment, guards approval, renders DOCX & revocable QR", async () => {
    const p = callers(principal);
    const rev = callers(reviewer);

    const emptyMinutes = await p.domain.schoolModules.meetingMinutes.create({
      organizationId: orgId,
      title: "محضر ناقص",
      invitedCount: 5,
      actualAttendees: [],
      decisions: [{ code: "DEC-EMPTY", text: "قرار تجريبي", assigneeUserId: null }],
    });
    await expect(
      p.domain.schoolModules.meetingMinutes.approve({ id: emptyMinutes.id }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("ATTENDANCE_AND_OWNER_REQUIRED"),
    });

    const created = await p.domain.schoolModules.meetingMinutes.create({
      organizationId: orgId,
      title: "محضر لجنة التميز رقم 1",
      invitedCount: 5,
      attendees: ["أ. عبدالله", "أ. خالد", "أ. أحمد"],
      apologized: ["أ. سارة", "أ. ماجد"],
      decisions: [
        { code: "DEC-01", text: "إطلاق برنامج القراءة", assigneeUserId: teacher1.id, dueDate: "2026-12-20" },
      ],
    });
    expect(created.attendancePercent).toBe(60);
    expect(created.schoolName).not.toContain("معتمد من الوزارة");
    expect(created.decisions[0]?.assignmentId).toBeGreaterThan(0);

    const approved = await p.domain.schoolModules.meetingMinutes.approve({
      id: created.id,
    });
    expect(approved.status).toBe("approved");
    expect(approved.versionNumber).toBe(1);
    expect(approved.workVersionId).toBeGreaterThan(0);

    const fetched = await p.domain.schoolModules.meetingMinutes.get({ id: created.id });
    expect(fetched.frozenVersions).toHaveLength(1);
    expect(fetched.frozenVersions[0]?.attendancePercent).toBe(60);

    const db = (await getDb())!;
    // Reject override decisions missing owner or empty attendance BEFORE creating any work_assignments
    const assignBefore = await db
      .select({ id: workAssignments.id })
      .from(workAssignments)
      .where(eq(workAssignments.organizationId, orgId));
    await expect(
      p.domain.schoolModules.meetingMinutes.approve({
        id: created.id,
        actualAttendees: [],
        decisions: [
          { code: "DEC-FAIL", text: "قرار مرفوض", assigneeUserId: teacher2.id },
        ],
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("ATTENDANCE_AND_OWNER_REQUIRED"),
    });
    const assignAfterFail = await db
      .select({ id: workAssignments.id })
      .from(workAssignments)
      .where(eq(workAssignments.organizationId, orgId));
    expect(assignAfterFail).toHaveLength(assignBefore.length);

    // Override decisions with a new decision owner from principal creates & links work_assignments
    const approvedOverride = await p.domain.schoolModules.meetingMinutes.approve({
      id: created.id,
      attendees: ["أ. عبدالله", "أ. خالد", "أ. أحمد", "أ. سارة"],
      decisions: [
        { code: "DEC-01", text: "إطلاق برنامج القراءة", assigneeUserId: teacher1.id, dueDate: "2026-12-20" },
        { code: "DEC-02", text: "متابعة برنامج الموهوبين", ownerUserId: teacher2.id, dueDate: "2026-12-25" },
      ],
    });
    expect(approvedOverride.versionNumber).toBe(2);
    const fetchedOverride = await p.domain.schoolModules.meetingMinutes.get({ id: created.id });
    const dec02 = fetchedOverride.decisions.find(d => d.code === "DEC-02");
    expect(dec02?.assignmentId).toBeGreaterThan(0);
    expect(fetchedOverride.frozenVersions[1]?.decisions.find(d => d.code === "DEC-02")?.assignmentId).toBe(
      dec02?.assignmentId,
    );

    const [verRow] = await db
      .select()
      .from(workVersions)
      .where(eq(workVersions.id, approvedOverride.workVersionId))
      .limit(1);
    const docx = await renderReportWorkVersionDocx(verRow!.snapshot, 2);
    const validation = await validateDocxStructure(docx, {
      expectCantSplit: true,
      expectTableHeader: true,
    });
    expect(validation.valid).toBe(true);
    const inspected = await inspectNativeDocx(docx);
    expect(inspected.text).toContain("محضر لجنة التميز رقم 1");

    const review = await p.domain.review.request({
      workVersionId: approvedOverride.workVersionId,
      reviewerUserId: reviewer.id,
    });
    await rev.domain.review.decide({ reviewId: review.id, decision: "approved" });

    const qrOut = await p.domain.output.create({
      workVersionId: approvedOverride.workVersionId,
      type: "qr",
      visibility: "public",
    });
    const resolved = await callers(outsider).pub.resolve({ token: qrOut.token! });
    expect(resolved.report.title).toContain("محضر لجنة التميز رقم 1");

    await p.domain.output.revoke({ id: qrOut.id });
    await expect(callers(outsider).pub.resolve({ token: qrOut.token! })).rejects.toThrow();
  });

  it("SCH-CAL & PLAN-CURR: detects holiday warnings and shifts open drafts while preserving published versions", async () => {
    const t = callers(teacher1);
    const dep = callers(deputyAc);

    const overlapPub = await t.domain.schoolModules.curriculumPlan.publish({
      organizationId: orgId,
      weekNumber: 5,
      overlapsHoliday: true,
    });
    expect(overlapPub.holidayWarning).toBe(true);

    const pub = await t.domain.schoolModules.curriculumPlan.publish({
      organizationId: orgId,
      title: "توزيع منهج لغتي 6/أ",
      weeks: [
        { week: 4, date: "2026-10-11", topic: "وحدة 4" },
        { week: 5, date: "2026-10-18", topic: "وحدة 5" },
      ],
    });
    expect(pub.versionId).toBe(pub.publishedVersionId);
    expect(pub.openDraftId).toBeGreaterThan(0);

    const shifted = await dep.domain.schoolModules.calendar.shiftHoliday({
      organizationId: orgId,
      week: 5,
      newDate: "2026-10-25",
    });
    expect(shifted.shiftedDraftCount).toBeGreaterThanOrEqual(1);
    expect(shifted.preservedPublishedVersionCount).toBeGreaterThanOrEqual(1);

    const planAfter = await t.domain.schoolModules.curriculumPlan.get({ id: pub.id });
    expect(planAfter.publishedVersion.weeks.find(w => w.week === 5)?.date).toBe("2026-10-18");
    expect(planAfter.openDraft.weeks.find(w => w.week === 5)?.date).toBe("2026-10-25");
    expect(planAfter.openDraft.calendarChangeNotice).toBeTruthy();
    expect(planAfter.openDraft.shiftNotice).toBeTruthy();

    const byOrg = await t.domain.schoolModules.curriculumPlan.get({ organizationId: orgId });
    expect(byOrg.id).toBe(pub.id);
  });

  it("WAIT-DUTY: enforces 409 double-booking, strict (dutyId, idempotencyKey) idempotency, and 403 cross-org isolation", async () => {
    const dep = callers(deputyAc);
    const tch = callers(teacher1);
    const out = callers(outsider);

    await expect(
      tch.domain.schoolModules.waitDuty.assign({
        organizationId: orgId,
        day: "Sunday",
        period: 1,
        classRoom: "6/أ",
        teacherUserId: teacher1.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const duty = await dep.domain.schoolModules.waitDuty.assign({
      organizationId: orgId,
      day: "Sunday",
      period: 2,
      classRoom: "6/أ",
      teacherUserId: teacher1.id,
    });
    expect(duty.status).toBe("assigned");

    await expect(
      dep.domain.schoolModules.waitDuty.assign({
        organizationId: orgId,
        day: "Sunday",
        period: 2,
        classRoom: "6/ب",
        teacherUserId: teacher1.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      dep.domain.schoolModules.waitDuty.assign({
        organizationId: orgId,
        day: "Sunday",
        period: 2,
        classRoom: "6/أ",
        teacherUserId: teacher2.id,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const exec1 = await tch.domain.schoolModules.waitDuty.submitExecution({
      dutyId: duty.id,
      idempotencyKey: "wait-exec-key-1",
      activityTitle: "تحدي القراءة",
    });
    const exec2 = await tch.domain.schoolModules.waitDuty.submitExecution({
      dutyId: duty.id,
      idempotencyKey: "wait-exec-key-1",
      activityTitle: "تحدي القراءة",
    });
    expect(exec2).toEqual(exec1);
    expect(exec1.status).toBe("submitted");
    expect(exec1.executionCount).toBe(1);
    expect(exec1.reportId).toBeGreaterThan(0);

    const execList = await dep.domain.schoolModules.waitDuty.list({
      organizationId: orgId,
      dutyId: duty.id,
    });
    expect(execList.items).toHaveLength(1);

    const depView = await dep.domain.schoolModules.waitDuty.get({ id: duty.id });
    const tchView = await tch.domain.schoolModules.waitDuty.get({ id: duty.id });
    expect(depView).toEqual(tchView);
    expect(depView.activityTitle).toBe("تحدي القراءة");

    await expect(out.domain.schoolModules.waitDuty.get({ id: duty.id })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("SCOPE-ADJ & RoleDiscovery & Core Alignments (decisionNumber, rolePacks, selfEvaluation Mode 2)", async () => {
    const p = callers(principal);
    const rev = callers(reviewer);
    const tch2 = callers(teacher2);
    const depSt = callers(deputySt);
    const empty = callers(emptyUser);

    const sg = await p.domain.scopeGuards.status();
    expect(sg.card12_6).toBe("blocked");
    expect(sg.livePaymentsAllowed).toBe(false);
    await expect(
      p.account.inviteMember({
        organizationId: orgId,
        email: "student@sers-synthetic.invalid",
        role: "student",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const now = new Date();
    const endsAt = new Date(now.getTime() + 60 * 86_400_000);
    const giftedAssign = await p.assignment.create({
      organizationId: orgId,
      assigneeUserId: teacher2.id,
      rolePackId: "gifted-coordinator",
      decisionNumber: "DEC-1448-12",
      startsAt: now,
      endsAt,
    });
    expect(giftedAssign?.decisionNumber).toBe("DEC-1448-12");
    expect(giftedAssign?.decisionRef).toBe("DEC-1448-12");

    const remedialAssign = await p.assignment.create({
      organizationId: orgId,
      assigneeUserId: teacher1.id,
      rolePackId: "teacher-remedial",
      decisionNumber: "DEC-1448-15",
      startsAt: now,
      endsAt,
    });
    expect(remedialAssign?.rolePackId).toBe("teacher-remedial");

    const tch2Discovery = await tch2.domain.roleDiscovery.list({ organizationId: orgId });
    expect(tch2Discovery.groups.length).toBeGreaterThanOrEqual(2);
    expect(tch2Discovery.groups.some(g => g.rolePackId === "gifted-coordinator")).toBe(true);
    expect(tch2Discovery.groups.some(g => g.rolePackId === "teacher-general")).toBe(true);

    const depStDiscovery = await depSt.domain.roleDiscovery.listItems({ organizationId: orgId });
    expect(JSON.stringify(depStDiscovery)).not.toContain("WAIT-DUTY");
    expect(JSON.stringify(depStDiscovery)).not.toContain("LAB-INV");

    const emptyDiscovery = await empty.domain.roleDiscovery.list();
    expect(emptyDiscovery.groups).toEqual([]);

    const hub = await p.domain.roleDiscovery.principalHub({ organizationId: orgId });
    expect(hub.sections).toHaveLength(6);
    expect(hub.sections.map(s => s.title)).toEqual([
      "التقويم الذاتي",
      "خطة التحسين",
      "الخطة التشغيلية",
      "التكليفات",
      "اللجان والمحاضر",
      "متابعة التنفيذ",
    ]);

    // selfEvaluation Mode 2: createActionReport -> freezeVersion (bumps revision -> stale 409) -> approveActionClosure (BR01 + 116.7%)
    const cycle = await p.domain.selfEvaluation.createCycle({
      title: "دورة M7a-1 للتقويم الذاتي",
      ownerType: "organization",
      schoolCategory: "government",
      organizationId: orgId,
    });
    expect(cycle).toBeDefined();
    const cycleWorkId = cycle!.work.id;

    const createdAction = await p.domain.selfEvaluation.createActionReport({
      workItemId: cycleWorkId,
      indicatorKey: "2-1-1-6",
      goal: "رفع الإتقان من 8/20 إلى 14/20",
      action: "تطبيق خطة قراءة علاجية",
      unit: "طالب",
      baseline: 8,
      baselineTotal: 20,
      target: 14,
      targetTotal: 20,
      ownerUserId: teacher1.id,
      dueDate: "2026-12-20",
    });
    expect(createdAction.status).toBe("planned");
    expect(createdAction.workItemId).toBeGreaterThan(0);

    const preFreezeRev = createdAction.draft.revision;
    const frozen = await p.domain.selfEvaluation.freezeVersion({
      workItemId: cycleWorkId,
    });
    expect(frozen.versionNumber).toBe(1);
    expect(frozen.status).toBe("frozen");
    expect(frozen.referenceStatus).toBe("reference_unverified");

    await expect(
      p.domain.selfEvaluation.saveCycle({
        workItemId: cycleWorkId,
        expectedRevision: preFreezeRev,
        executiveSummary: "محاولة حفظ قديمة",
        assessments: createdAction.draft.assessments,
        improvementActions: createdAction.draft.improvementActions,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // BR01: owner (teacher1) cannot close own action (and is member so forbidden anyway); reviewer can close
    await expect(
      callers(teacher1).domain.selfEvaluation.approveActionClosure({
        workItemId: cycleWorkId,
        actionId: createdAction.id,
        postMeasurePassed: 15,
        postMeasureTotal: 20,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const closed = await rev.domain.selfEvaluation.approveActionClosure({
      workItemId: cycleWorkId,
      actionId: createdAction.id,
      postMeasurePassed: 15,
      postMeasureTotal: 20,
    });
    expect(closed.status).toBe("closed");
    expect(closed.attainmentPercent).toBe(116.7);
  });

  it("WorkAssignment TIMESTAMP(0) sub-second .800ms startsAt: immediately discoverable & writable, while future startsAt stays locked", async () => {
    const p = callers(principal);
    const tch1 = callers(teacher1);
    const tch2 = callers(teacher2);

    const baseSecMs = Math.floor(Date.now() / 1000) * 1000;
    const subSecondStartsAt = new Date(baseSecMs + 800);
    const endsAt = new Date(baseSecMs + 60 * 86_400_000);

    const immediateAssign = await p.assignment.create({
      organizationId: orgId,
      assigneeUserId: teacher1.id,
      rolePackId: "activity-leader",
      decisionNumber: "DEC-SUBSEC-800",
      startsAt: subSecondStartsAt,
      endsAt,
    });
    expect(immediateAssign).toBeDefined();

    // Immediate discovery and active assertion MUST succeed despite .800ms input
    const tch1Discovery = await tch1.domain.roleDiscovery.list({ organizationId: orgId });
    expect(
      tch1Discovery.groups.some(
        g => g.rolePackId === "activity-leader" && g.assignmentId === immediateAssign!.id,
      ),
    ).toBe(true);

    const activeCheck = await tch1.assignment.assertActiveAssignment({
      assignmentId: immediateAssign!.id,
      organizationId: orgId,
    });
    expect(activeCheck.writable).toBe(true);

    const immediateWork = await tch1.domain.work.create({
      title: "تقرير فوري بعد تكليف .800ms",
      type: "report",
      ownerType: "organization",
      organizationId: orgId,
      assignmentId: immediateAssign!.id,
    });
    expect(immediateWork?.id).toBeGreaterThan(0);

    // Reassign with explicit .800ms startsAt must also be immediately discoverable & writable
    const reassigned = await p.assignment.reassign({
      assignmentId: immediateAssign!.id,
      newAssigneeUserId: teacher2.id,
      startsAt: new Date(Math.floor(Date.now() / 1000) * 1000 + 800),
      endsAt,
    });
    expect(reassigned?.newAssignmentId).toBeGreaterThan(0);
    const tch2Immediate = await tch2.assignment.assertActiveAssignment({
      assignmentId: reassigned!.newAssignmentId,
      organizationId: orgId,
    });
    expect(tch2Immediate.writable).toBe(true);
    const tch2Discovery = await tch2.domain.roleDiscovery.list({ organizationId: orgId });
    expect(
      tch2Discovery.groups.some(
        g =>
          g.rolePackId === "activity-leader" &&
          g.assignmentId === reassigned!.newAssignmentId,
      ),
    ).toBe(true);

    // Genuinely future-dated startsAt remains strictly locked and excluded from roleDiscovery
    const futureStartsAt = new Date(baseSecMs + 86_400_000 + 800);
    const futureAssign = await p.assignment.create({
      organizationId: orgId,
      assigneeUserId: teacher1.id,
      rolePackId: "lab-technician",
      startsAt: futureStartsAt,
      endsAt: new Date(futureStartsAt.getTime() + 30 * 86_400_000),
    });
    expect(futureAssign).toBeDefined();
    await expect(
      tch1.assignment.assertActiveAssignment({
        assignmentId: futureAssign!.id,
        organizationId: orgId,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const tch1AfterFuture = await tch1.domain.roleDiscovery.list({ organizationId: orgId });
    expect(
      tch1AfterFuture.groups.some(g => g.assignmentId === futureAssign!.id),
    ).toBe(false);
  });
});

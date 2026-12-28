import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import {
  timingBellProfiles,
  timingDutyRosters,
  timingKioskDisplays,
  timingSafeDrills,
  timingStaffAbsences,
  timingStaffIqamas,
  timingStaffPolls,
  timingStaffPollVotes,
  timingTimetables,
  timingTimetableSlots,
  timingWaitingAssignments,
} from "../drizzle/sch-timing";
import { schoolModuleRecords, workAssignments } from "../drizzle/school-modules";
import {
  buildDefaultBellPeriods,
  computeTimetableFairnessScore,
  IQAMA_ADMIN_FORBIDDEN_CODE,
  normalizeArabicPersonName,
  STAFF_POLL_CLOSED_CODE,
  STAFF_POLL_DUPLICATE_VOTE_CODE,
  WAITING_SLOT_ALREADY_ASSIGNED_CODE,
  type ImportedSlot,
  type UncoveredWaitingSlot,
  type WaitingTeacherCandidate,
} from "../shared/sch-timing-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  buildConsolidatedTermPlanPdfHtml,
  buildFairnessCertificatePdfHtml,
  resetSchTimingRateLimitersForTests,
} from "./v8-sch-timing-router";

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.89.1.10",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s9-timing-${user.id}`,
          name: user.name,
          email: `s9-timing-${user.id}@sers.test`,
          loginMethod: "standalone",
          role: user.role ?? "user",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
        } as TrpcContext["user"])
      : null,
    req: {
      ip,
      protocol: "https",
      headers: { host: "sers.edu.sa" },
      socket: { remoteAddress: ip },
    } as unknown as TrpcContext["req"],
    res: {
      clearCookie: () => undefined,
      setHeader: () => undefined,
    } as unknown as TrpcContext["res"],
  };
}

function callSchTiming(ctx: TrpcContext) {
  return appRouter.createCaller(ctx).schTiming;
}

function addDaysIso(baseIso: string, offsetDays: number): string {
  const ms = Date.parse(`${baseIso}T12:00:00Z`) + offsetDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

// ─── 1. Hermetic Independent Commercial PDF HTML Checks ──────────────────────

describe("v8.1-S9 SCH-TIMING — Independent Commercial PDF HTML & Copy Safety", () => {
  it("renders Fairness Certificate (/100) HTML with headerMode='commercial' (zero MoE impersonation & zero forbidden terms)", () => {
    const sampleSlots: ImportedSlot[] = [
      { dayOfWeek: 0, periodIndex: 1, teacherName: "أ. عبدالله السبيعي", classLabel: "1/أ", subjectName: "رياضيات" },
      { dayOfWeek: 0, periodIndex: 2, teacherName: "أ. عبدالله السبيعي", classLabel: "1/ب", subjectName: "رياضيات" },
      { dayOfWeek: 1, periodIndex: 1, teacherName: "أ. فهد العتيبي", classLabel: "1/أ", subjectName: "لغتي" },
      { dayOfWeek: 1, periodIndex: 2, teacherName: "أ. فهد العتيبي", classLabel: "1/ب", subjectName: "لغتي" },
    ];
    const report = computeTimetableFairnessScore({ slots: sampleSlots });
    const html = buildFairnessCertificatePdfHtml({
      schoolNameAr: "مجمع الدرعية التعليمي النموذجي",
      timetableTitleAr: "الجدول المدرسي العام 1448هـ",
      sourceKindLabelAr: "برنامج aSc TimeTables (OmanXML)",
      stageLabelAr: "المرحلة الابتدائية",
      complexStagesLabelsAr: ["المرحلة الابتدائية", "المرحلة المتوسطة", "المرحلة الثانوية"],
      fairnessReport: report,
      issuedDateIso: "2026-10-18",
      numeralMode: "western",
    });

    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain("شهادة عدالة الجدول المدرسي");
    expect(html).toContain(`${report.totalScore} / 100`);
    expect(html).toContain("المرحلة الابتدائية");
    expect(html).toContain("المرحلة الثانوية");
    expect(html).not.toContain("قائد مدرسة");
    expect(html).not.toContain("قائدة مدرسة");
    expect(html).not.toContain("إبلاس");
    expect(html).not.toContain("إي بلس");
  });

  it("renders Consolidated Term Plan PDF HTML with headerMode='commercial', Adhan, duties, drills & poll tally", () => {
    const html = buildConsolidatedTermPlanPdfHtml({
      schoolNameAr: "ثانوية الرياض الحديثة",
      termLabelAr: "الفصل الدراسي الأول",
      academicYear: "1448هـ",
      issuedDateIso: "2026-10-18",
      activeTimetable: {
        titleAr: "جدول مسارات الثانوي",
        fairnessScore: 91,
        teacherCount: 28,
        classCount: 15,
        complexStagesLabelsAr: ["المرحلة الثانوية"],
      },
      activeBell: {
        nameAr: "التوقيت الشتوي — الرياض",
        modeLabelAr: "التوقيت الشتوي",
        cityNameAr: "الرياض",
        dhuhrTime: "11:42",
        asrTime: "14:58",
        periods: buildDefaultBellPeriods("winter", "secondary"),
      },
      duties: [
        {
          dayLabelAr: "الأحد",
          dutyKindLabelAr: "المناوبة الصباحية (الاصطفاف)",
          staffName: "أ. سالم الدوسري",
          zoneLabelAr: "الساحة الشرقية",
        },
      ],
      recentDrills: [
        {
          drillTypeLabelAr: "إخلاء حريق فرضي",
          assemblyPointAr: "الملعب الشمالي",
          status: "completed",
          durationSeconds: 112,
          safeLogRecordId: 404,
        },
      ],
      pollsSummary: [
        {
          titleAr: "موعد حصة النشاط الأسبوعية",
          totalVotes: 24,
          topOptionLabelAr: "الثلاثاء الحصة الرابعة",
          topOptionPercent: 75,
        },
      ],
    });

    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain("خطة الفصل الدراسي المجمّعة");
    expect(html).toContain("الرياض");
    expect(html).toContain("SAFE-LOG #404");
    expect(html).not.toContain("قائد مدرسة");
    expect(html).not.toContain("إبلاس");
    expect(html).not.toContain("إي بلس");
  });
});

// ─── 2. Live MySQL 8.4 (`sers_qa`) Integration, Race Lock & Security Suite ───

describe.skipIf(!process.env.DATABASE_URL)(
  "v8.1-S9 SCH-TIMING — Live MySQL 8.4 Integration, LOG-15 Race Lock & Security",
  () => {
    const createdOrgIds: number[] = [];
    const createdUserIds: number[] = [];

    let orgAId = 0;
    let orgBId = 0;

    let adminAId = 0;
    let vp1AId = 0;
    let vp2AId = 0;
    let teacherAId = 0;
    let outsiderBId = 0;

    let orgATimetableId = 0;
    let orgABellProfileId = 0;
    let orgADutyId = 0;
    let orgAKioskToken = "";
    let orgADrillId = 0;
    let orgAPollId = 0;
    let orgAPollToken = "";

    const TEST_DATE_ISO = "2026-10-18"; // Sunday (dayOfWeek = 0)
    const EARLY_EXIT_DATE_ISO = "2026-10-19"; // Monday (dayOfWeek = 1)
    const RACE_DATE_ISO = "2026-10-20"; // Tuesday (dayOfWeek = 2)

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("MySQL database required for live v8.1-S9 suite");

      const tag = randomUUID().slice(0, 8);

      const createUser = async (name: string) => {
        const [ins] = await db.insert(users).values({
          openId: `s9-u-${tag}-${randomUUID().slice(0, 6)}`,
          name,
          email: `s9-${tag}-${randomUUID().slice(0, 6)}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        const id = Number(ins.insertId);
        createdUserIds.push(id);
        return id;
      };

      adminAId = await createUser("أ. ناصر الحربي — مدير المدرسة");
      vp1AId = await createUser("أ. فهد القحطاني — وكيل الشؤون التعليمية");
      vp2AId = await createUser("أ. ماجد الغامدي — وكيل الشؤون المدرسية");
      teacherAId = await createUser("أ. عادل الزهراني — معلم رياضيات");
      outsiderBId = await createUser("أ. بندر الشمري — مدير مدرسة أخرى");

      const [insOrgA] = await db.insert(organizations).values({
        name: `مدرسة الدرعية التجريبية S9-${tag}`,
        slug: `s9-org-a-${tag}`,
        ownerId: adminAId,
      });
      orgAId = Number(insOrgA.insertId);
      createdOrgIds.push(orgAId);

      const [insOrgB] = await db.insert(organizations).values({
        name: `مدرسة خارجية معزولة S9-${tag}`,
        slug: `s9-org-b-${tag}`,
        ownerId: outsiderBId,
      });
      orgBId = Number(insOrgB.insertId);
      createdOrgIds.push(orgBId);

      // Active memberships in Org A
      await db.insert(memberships).values([
        { organizationId: orgAId, userId: adminAId, role: "owner", status: "active" },
        { organizationId: orgAId, userId: vp1AId, role: "member", status: "active" },
        { organizationId: orgAId, userId: vp2AId, role: "member", status: "active" },
        { organizationId: orgAId, userId: teacherAId, role: "member", status: "active" },
        // Active membership in Org B ONLY
        { organizationId: orgBId, userId: outsiderBId, role: "owner", status: "active" },
      ]);

      // Give VP1 & VP2 active writable vice-principal work assignments in Org A
      const startsAt = new Date(Date.now() - 86_400_000);
      const endsAt = new Date(Date.now() + 30 * 86_400_000);
      await db.insert(workAssignments).values([
        {
          organizationId: orgAId,
          issuerUserId: adminAId,
          assigneeUserId: vp1AId,
          rolePackId: "deputy-school-affairs",
          title: "وكيل الشؤون التعليمية",
          startsAt,
          endsAt,
          status: "active",
        },
        {
          organizationId: orgAId,
          issuerUserId: adminAId,
          assigneeUserId: vp2AId,
          rolePackId: "deputy-student",
          title: "وكيل الشؤون المدرسية",
          startsAt,
          endsAt,
          status: "active",
        },
      ]);
    });

    beforeEach(() => {
      resetSchTimingRateLimitersForTests();
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;

      // Cascade delete orgs first (cleans timing_* tables, memberships, workAssignments, schoolModuleRecords)
      if (createdOrgIds.length > 0) {
        await db.delete(timingStaffPollVotes).where(inArray(timingStaffPollVotes.organizationId, createdOrgIds));
        await db.delete(timingStaffPolls).where(inArray(timingStaffPolls.organizationId, createdOrgIds));
        await db.delete(timingStaffIqamas).where(inArray(timingStaffIqamas.organizationId, createdOrgIds));
        await db.delete(timingSafeDrills).where(inArray(timingSafeDrills.organizationId, createdOrgIds));
        await db.delete(timingDutyRosters).where(inArray(timingDutyRosters.organizationId, createdOrgIds));
        await db.delete(timingKioskDisplays).where(inArray(timingKioskDisplays.organizationId, createdOrgIds));
        await db.delete(timingWaitingAssignments).where(inArray(timingWaitingAssignments.organizationId, createdOrgIds));
        await db.delete(timingStaffAbsences).where(inArray(timingStaffAbsences.organizationId, createdOrgIds));
        await db.delete(timingTimetableSlots).where(inArray(timingTimetableSlots.organizationId, createdOrgIds));
        await db.delete(timingTimetables).where(inArray(timingTimetables.organizationId, createdOrgIds));
        await db.delete(timingBellProfiles).where(inArray(timingBellProfiles.organizationId, createdOrgIds));
        await db.delete(schoolModuleRecords).where(inArray(schoolModuleRecords.organizationId, createdOrgIds));
        await db.delete(workAssignments).where(inArray(workAssignments.organizationId, createdOrgIds));
        await db.delete(memberships).where(inArray(memberships.organizationId, createdOrgIds));
        await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
      }
      if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    });

    it("1. imports aSc OmanXML timetable, persists MySQL slots, computes /100 Fairness Certificate & exports commercial RTL A4 PDF", async () => {
      const adminCaller = callSchTiming(
        makeCtx({ id: adminAId, name: "أ. ناصر الحربي" }),
      );

      const xmlSample = `<?xml version="1.0" encoding="UTF-8"?>
<timetable>
  <daysdefs>
    <daysdef id="d0" days="10000" name="الأحد"/>
    <daysdef id="d1" days="01000" name="الاثنين"/>
    <daysdef id="d2" days="00100" name="الثلاثاء"/>
  </daysdefs>
  <subjects>
    <subject id="s1" name="رياضيات"/>
    <subject id="s2" name="لغتي"/>
    <subject id="s3" name="علوم"/>
  </subjects>
  <teachers>
    <teacher id="t1" name="أ. خالد العتيبي"/>
    <teacher id="t2" name="أ. سعد الدوسري"/>
    <teacher id="t3" name="أ. عمر القحطاني"/>
  </teachers>
  <classes>
    <class id="c1" name="1/أ"/>
    <class id="c2" name="1/ب"/>
  </classes>
  <lessons>
    <lesson id="l1" subjectid="s1" teacherids="t1" classids="c1" periodsperweek="2"/>
    <lesson id="l2" subjectid="s2" teacherids="t2" classids="c2" periodsperweek="2"/>
    <lesson id="l3" subjectid="s3" teacherids="t3" classids="c1" periodsperweek="2"/>
  </lessons>
  <cards>
    <card lessonid="l1" period="1" days="10000"/>
    <card lessonid="l1" period="2" days="01000"/>
    <card lessonid="l2" period="1" days="10000"/>
    <card lessonid="l2" period="2" days="01000"/>
    <card lessonid="l3" period="3" days="10000"/>
    <card lessonid="l3" period="4" days="01000"/>
  </cards>
</timetable>`;

      const imported = await adminCaller.importTimetable({
        organizationId: orgAId,
        sourceKind: "asc_oman_xml",
        titleAr: "جدول المجمع الدراسي 1448هـ",
        stageKey: "primary",
        complexStagesEnabled: ["primary", "intermediate", "secondary"],
        fileBase64: Buffer.from(xmlSample, "utf8").toString("base64"),
      });

      orgATimetableId = imported.timetable.id;
      expect(orgATimetableId).toBeGreaterThan(0);
      expect(imported.timetable.slotCount).toBe(6);
      expect(imported.timetable.teacherCount).toBe(3);
      expect(imported.timetable.complexStagesEnabled).toEqual([
        "primary",
        "intermediate",
        "secondary",
      ]);
      expect(imported.fairnessReport.totalScore).toBeGreaterThanOrEqual(0);
      expect(imported.fairnessReport.totalScore).toBeLessThanOrEqual(100);
      expect(imported.fairnessReport.dimensions).toHaveLength(5);

      const list = await adminCaller.listTimetables({ organizationId: orgAId });
      expect(list.some(t => t.id === orgATimetableId)).toBe(true);

      const pdfRes = await adminCaller.exportFairnessCertificatePdf({
        organizationId: orgAId,
        timetableId: orgATimetableId,
        numeralMode: "western",
      });
      const pdfBytes = Buffer.from(pdfRes.pdfBase64, "base64");
      expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
      expect(pdfRes.bytes).toBeGreaterThan(1000);
      expect(pdfRes.html).toContain('data-sers-header-mode="commercial"');
    }, 30_000);

    it("2. manages Bell Profiles, Saudi City Adhan (KS-10), 3-Stage Complex Mode (KS-09) & reports 114 live smart docs in overview", async () => {
      const adminCaller = callSchTiming(
        makeCtx({ id: adminAId, name: "أ. ناصر الحربي" }),
      );

      const winterBell = await adminCaller.saveBellProfile({
        organizationId: orgAId,
        nameAr: "التوقيت الشتوي — مجمع مكة",
        mode: "winter",
        stageKey: "primary",
        complexStagesEnabled: ["primary", "intermediate", "secondary"],
        cityId: "makkah",
        adhanEnabled: true,
        isActive: true,
      });
      orgABellProfileId = winterBell.id;

      expect(winterBell.cityId).toBe("makkah");
      expect(winterBell.cityNameAr).toBe("مكة المكرمة");
      expect(winterBell.dhuhrTime).toMatch(/^\d{2}:\d{2}$/);
      expect(winterBell.asrTime).toMatch(/^\d{2}:\d{2}$/);
      expect(winterBell.periods.length).toBeGreaterThanOrEqual(9);

      const ramadanBell = await adminCaller.saveBellProfile({
        organizationId: orgAId,
        nameAr: "توقيت رمضان — الرياض",
        mode: "ramadan",
        stageKey: "secondary",
        cityId: "riyadh",
        isActive: false,
      });

      const activated = await adminCaller.activateBellProfile({
        organizationId: orgAId,
        profileId: ramadanBell.id,
      });
      expect(activated.isActive).toBe(true);
      expect(activated.mode).toBe("ramadan");

      // Switch back to winter bell (standard 07:00..12:45 periods) for early-exit test clarity
      await adminCaller.activateBellProfile({
        organizationId: orgAId,
        profileId: orgABellProfileId,
      });

      const ov = await adminCaller.overview({
        organizationId: orgAId,
        dateIso: TEST_DATE_ISO,
      });
      expect(ov.kpis.liveSmartDocsCount).toBe(114);
      expect(ov.liveSmartDocsCount).toBe(114);
      expect(ov.activeBellProfile?.cityId).toBe("makkah");
      expect(ov.kpis.activeFairnessScore).not.toBeNull();
    });

    it("3. persists MySQL Duty Rosters (saveDuty, listDuties, deleteDuty)", async () => {
      const adminCaller = callSchTiming(
        makeCtx({ id: adminAId, name: "أ. ناصر الحربي" }),
      );

      const duty1 = await adminCaller.saveDuty({
        organizationId: orgAId,
        dayOfWeek: 0,
        dutyKind: "recess_supervision",
        staffName: "أ. مشعل السبيعي",
        zoneLabelAr: "الساحة الوسطى",
        adjacentPeriodIndex: 3,
        stageKey: "primary",
      });
      orgADutyId = duty1.id;

      const duty2 = await adminCaller.saveDuty({
        organizationId: orgAId,
        dayOfWeek: 1,
        dutyKind: "morning_arrival",
        staffName: "أ. سلطان العتيبي",
        zoneLabelAr: "البوابة الرئيسية",
      });

      const duties = await adminCaller.listDuties({ organizationId: orgAId });
      expect(duties.length).toBeGreaterThanOrEqual(2);
      expect(duties.some(d => d.id === orgADutyId && d.adjacentPeriodIndex === 3)).toBe(true);

      const del = await adminCaller.deleteDuty({
        organizationId: orgAId,
        dutyId: duty2.id,
      });
      expect(del.ok).toBe(true);
    });

    it("4. solves 25-period mass-absence globally in 1 transaction with 3-tier escalation + Faris reminder + Huduri CSV import", async () => {
      const vpCaller = callSchTiming(
        makeCtx({ id: vp1AId, name: "أ. فهد القحطاني" }),
      );

      // 6 absent teachers (including the 3 timetable teachers!) generating 25 uncovered periods across Periods 1..7,
      // with Period 3 heavily congested (7 uncovered classrooms vs 3 free Tier-1 + 2 Tier-2 = 5 staff)
      // so Tier 1, Tier 2, and Tier 3 ALL activate cleanly!
      const uncovered25: UncoveredWaitingSlot[] = [];
      const absentNames = [
        "أ. خالد العتيبي",
        "أ. سعد الدوسري",
        "أ. عمر القحطاني",
        "أ. غائب 4",
        "أ. غائب 5",
        "أ. غائب 6",
      ];
      // Period 3 has 7 classes; Periods 1,2,4,5,6,7 have 3 classes each => 7 + 18 = 25 periods!
      const periodCounts: Array<[number, number]> = [
        [1, 3],
        [2, 3],
        [3, 7],
        [4, 3],
        [5, 3],
        [6, 3],
        [7, 3],
      ];
      let idx = 0;
      for (const [p, count] of periodCounts) {
        for (let k = 1; k <= count; k++) {
          uncovered25.push({
            periodIndex: p,
            classLabel: `ف-${p}-${k}`,
            subjectName: k % 2 === 0 ? "رياضيات" : "علوم",
            absentTeacherName: absentNames[idx % absentNames.length]!,
            waitingReasonCode: "sick_leave",
          });
          idx += 1;
        }
      }
      expect(uncovered25).toHaveLength(25);

      // Candidate pool: 4 regular teachers (with duty-roster teacher "مشعل السبيعي" blocked on P3!),
      // 2 Tier 2 support staff (activity leader + LRC librarian), and 1 VP for Tier 3 escalation.
      const candidates: WaitingTeacherCandidate[] = [
        {
          teacherKey: "مشعل السبيعي",
          teacherName: "أ. مشعل السبيعي",
          roleKind: "teacher",
          subjectPrimaryAr: "رياضيات",
          yearWaitingCount: 1,
          todayBusyPeriods: [1],
          hasSupervisionToday: true,
          supervisionPeriods: [3], // Duty roster conflict on P3!
          maxWaitingPerDay: 3,
        },
        {
          teacherKey: "طلال الحربي",
          teacherName: "أ. طلال الحربي",
          roleKind: "teacher",
          subjectPrimaryAr: "علوم",
          yearWaitingCount: 2,
          todayBusyPeriods: [2],
          maxWaitingPerDay: 3,
        },
        {
          teacherKey: "بدر المطيري",
          teacherName: "أ. بدر المطيري",
          roleKind: "teacher",
          subjectPrimaryAr: "رياضيات",
          yearWaitingCount: 3,
          todayBusyPeriods: [4],
          maxWaitingPerDay: 3,
        },
        {
          teacherKey: "ياسر الغامدي",
          teacherName: "أ. ياسر الغامدي",
          roleKind: "teacher",
          subjectPrimaryAr: "علوم",
          yearWaitingCount: 0,
          todayBusyPeriods: [5],
          maxWaitingPerDay: 3,
        },
        {
          teacherKey: "رائد النشاط تركي",
          teacherName: "أ. تركي — رائد النشاط",
          roleKind: "activity_leader",
          yearWaitingCount: 0,
          todayBusyPeriods: [],
          maxWaitingPerDay: 4,
        },
        {
          teacherKey: "امين المصادر نايف",
          teacherName: "أ. نايف — أمين المصادر",
          roleKind: "lrc_librarian",
          yearWaitingCount: 0,
          todayBusyPeriods: [],
          maxWaitingPerDay: 4,
        },
        {
          teacherKey: "الوكيل فهد",
          teacherName: "أ. فهد القحطاني — الوكيل",
          roleKind: "vice_principal",
          yearWaitingCount: 0,
          todayBusyPeriods: [],
        },
      ];

      const res = await vpCaller.reportAbsenceAndSolveWaiting({
        organizationId: orgAId,
        dateIso: TEST_DATE_ISO,
        dayOfWeek: 0,
        absences: absentNames.map(name => ({
          teacherName: name,
          eventType: "sick_leave",
          source: "manual",
          waitingReasonCode: "sick_leave",
        })),
        uncoveredSlotsOverride: uncovered25,
        candidatesOverride: candidates,
        vicePrincipalNameAr: "أ. فهد القحطاني — الوكيل",
        includeFarisLeaveReminder: true,
        crisisMode: true,
      });

      expect(res.summary.totalUncovered).toBe(25);
      expect(res.summary.coveredCount).toBe(25);
      expect(res.persistedAssignments).toHaveLength(25);
      expect(res.summary.tier1Count).toBeGreaterThan(0);
      expect(res.summary.tier2Count).toBeGreaterThan(0);
      expect(res.summary.tier3Count).toBeGreaterThan(0);
      expect(res.farisLeaveReminderAr).toContain("فارس");

      // Duty-roster teacher ("أ. مشعل السبيعي") MUST NOT be assigned on Period 3 (supervisionPeriods: [3])!
      const p3Assignments = res.persistedAssignments.filter(a => a.periodIndex === 3);
      expect(p3Assignments).toHaveLength(7);
      expect(p3Assignments.some(a => a.assignedTeacherName.includes("مشعل"))).toBe(false);

      // Every slip contains 0 SAR WhatsApp format + Faris reminder (KS-10)
      expect(res.persistedAssignments[0]!.whatsappSlipText).toContain("تذكير فارس");
      expect(res.persistedAssignments[0]!.whatsappShareUrl).toContain("https://wa.me/");

      // Huduri CSV import test
      const huduriCsv = [
        "المعلم,التاريخ,الحالة,السبب,المصدر",
        "أ. راشد الدوسري,2026-10-21,غياب,إجازة اضطرارية,حضوري",
        "أ. فيصل العنزي,2026-10-21,إجازة مرضية,تقرير طبي,فارس",
      ].join("\n");
      const csvRes = await vpCaller.importHuduriAbsencesCsv({
        organizationId: orgAId,
        dateIso: "2026-10-21",
        csvText: huduriCsv,
        autoSolveWaiting: false,
      });
      expect(csvRes.parsedCount).toBe(2);
    });

    it("5. auto-cascades 9:00 AM Early-Exit Permission (transitions accepted waiting slot to reassigned_after_exit & assigns replacement)", async () => {
      const vpCaller = callSchTiming(
        makeCtx({ id: vp1AId, name: "أ. فهد القحطاني" }),
      );

      // Pre-assign Teacher Khalid to an accepted waiting slot in Period 3 (winter P3 ends ~09:15 > 09:00)
      const initialSlot = await vpCaller.assignWaitingSlot({
        organizationId: orgAId,
        dateIso: EARLY_EXIT_DATE_ISO,
        periodIndex: 3,
        classLabel: "6/أ",
        subjectName: "رياضيات",
        absentTeacherName: "أ. محمد الغائب",
        assignedTeacherName: "أ. خالد العتيبي",
        status: "accepted",
      });
      expect(initialSlot.status).toBe("accepted");

      // At 9:00 AM, Teacher Khalid gets approved early-exit permission!
      const cascade = await vpCaller.recordEarlyExitPermission({
        organizationId: orgAId,
        dateIso: EARLY_EXIT_DATE_ISO,
        teacherName: "أ. خالد العتيبي",
        effectiveFromTime: "09:00",
        reasonAr: "ظرف عائلي طارئ",
        dayOfWeek: 1,
        vicePrincipalNameAr: "أ. فهد القحطاني — الوكيل",
      });

      // Winter profile: P1 (07:00-07:45), P2 (07:45-08:30), P3 (08:30-09:15 > 09:00) -> P3..P7 affected, P1..P2 NOT affected
      expect(cascade.affectedPeriods).toContain(3);
      expect(cascade.affectedPeriods).not.toContain(1);
      expect(cascade.affectedPeriods).not.toContain(2);

      // The Period 3 waiting slot MUST be automatically transitioned to `reassigned_after_exit` with a DIFFERENT teacher!
      expect(cascade.reassignedWaitingSlots.length).toBeGreaterThanOrEqual(1);
      const reassignedP3 = cascade.reassignedWaitingSlots.find(
        s => s.periodIndex === 3 && s.classLabel === "6/أ",
      );
      expect(reassignedP3).toBeDefined();
      expect(reassignedP3!.status).toBe("reassigned_after_exit");
      expect(reassignedP3!.previousAssignedTeacherName).toBe("أ. خالد العتيبي");
      expect(reassignedP3!.assignedTeacherName).not.toBe("أ. خالد العتيبي");
      expect(reassignedP3!.reassignmentHistory.length).toBeGreaterThanOrEqual(1);
    });

    it("6. LOG-15: enforces atomic Two-VP concurrent Promise.all race lock (EXACTLY 1 win + 1 HTTP 409 CONFLICT, 0 500s, 1 DB row)", async () => {
      const vp1Caller = callSchTiming(
        makeCtx({ id: vp1AId, name: "أ. فهد القحطاني" }, "10.89.2.1"),
      );
      const vp2Caller = callSchTiming(
        makeCtx({ id: vp2AId, name: "أ. ماجد الغامدي" }, "10.89.2.2"),
      );

      // Fire BOTH VP assignment requests simultaneously against the exact same (org, date, period, class)!
      const [r1, r2] = await Promise.allSettled([
        vp1Caller.assignWaitingSlot({
          organizationId: orgAId,
          dateIso: RACE_DATE_ISO,
          periodIndex: 4,
          classLabel: "2/ج",
          subjectName: "فيزياء",
          absentTeacherName: "أ. عبدالله الغائب",
          assignedTeacherName: "أ. سعد الدوسري",
        }),
        vp2Caller.assignWaitingSlot({
          organizationId: orgAId,
          dateIso: RACE_DATE_ISO,
          periodIndex: 4,
          classLabel: "2/ج",
          subjectName: "فيزياء",
          absentTeacherName: "أ. عبدالله الغائب",
          assignedTeacherName: "أ. عمر القحطاني",
        }),
      ]);

      const fulfilled = [r1, r2].filter(r => r.status === "fulfilled");
      const rejected = [r1, r2].filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.reason).toMatchObject({
        code: "CONFLICT",
      });
      expect(String((rejected[0]!.reason as { message?: string })?.message ?? "")).toContain(
        WAITING_SLOT_ALREADY_ASSIGNED_CODE,
      );

      // Verify MySQL has EXACTLY 1 persisted row for (orgAId, RACE_DATE_ISO, 4, "2/ج")
      const db = (await getDb())!;
      const rows = await db
        .select()
        .from(timingWaitingAssignments)
        .where(
          and(
            eq(timingWaitingAssignments.organizationId, orgAId),
            eq(timingWaitingAssignments.dateIso, RACE_DATE_ISO),
            eq(timingWaitingAssignments.periodIndex, 4),
            eq(timingWaitingAssignments.classLabel, "2/ج"),
          ),
        );
      expect(rows).toHaveLength(1);
    });

    it("7. runs Offline Kiosk (/kiosk/:token), SAFE-DRILL override -> real SAFE-LOG record, zero PII & rate-limit enforcement", async () => {
      const adminCaller = callSchTiming(
        makeCtx({ id: adminAId, name: "أ. ناصر الحربي" }),
      );
      const publicCaller = callSchTiming(makeCtx(null, "10.89.7.77"));

      const kiosk = await adminCaller.createOrRotateKiosk({
        organizationId: orgAId,
        displayNameAr: "شاشة غرفة المعلمين — الدور الأرضي",
        bellProfileId: orgABellProfileId,
        complexStagesEnabled: ["primary", "intermediate", "secondary"],
        tickerMessagesAr: ["مرحباً بكم — الالتزام بمواعيد الحصص والمناوبة."],
      });
      orgAKioskToken = kiosk.token;
      expect(kiosk.kioskPath).toBe(`/kiosk/${orgAKioskToken}`);

      // Trigger active SAFE-DRILL
      const drill = await adminCaller.triggerSafeDrill({
        organizationId: orgAId,
        drillType: "fire_evacuation",
        assemblyPointAr: "الساحة الشمالية الكبرى",
        instructionsAr: "إخلاء فوري وهادئ عبر مخارج الطوارئ المحددة.",
      });
      orgADrillId = drill.id;
      expect(drill.status).toBe("active");

      // Public Kiosk Snapshot MUST display activeEmergencyDrill + zero sensitive PII!
      const snapWhileActive = await publicCaller.getPublicKioskSnapshot({
        token: orgAKioskToken,
        dateIso: TEST_DATE_ISO,
      });
      expect(snapWhileActive.activeEmergencyDrill).not.toBeNull();
      expect(snapWhileActive.activeEmergencyDrill!.drillId).toBe(orgADrillId);
      expect(snapWhileActive.activeEmergencyDrill!.assemblyPointAr).toBe("الساحة الشمالية الكبرى");
      expect(snapWhileActive.adhan.cityId).toBe("makkah");
      expect(snapWhileActive.waitingBoard.length).toBeGreaterThan(0);

      // Zero sensitive PII check on public kiosk JSON payload
      const serialized = JSON.stringify(snapWhileActive);
      expect(serialized).not.toContain("@sers.test");
      expect(serialized).not.toContain("iqamaLast4");
      expect(serialized).not.toContain("whatsappSlipText");
      expect(serialized).not.toContain("phoneNumber");

      // Complete SAFE-DRILL -> writes REAL `SAFE-LOG` record into `school_module_records`!
      const completed = await adminCaller.completeSafeDrill({
        organizationId: orgAId,
        drillId: orgADrillId,
        evacuatedCount: 420,
        durationSeconds: 108,
        notesAr: "تم الإخلاء بنجاح وتكامل جميع الفصول في نقطة التجمع.",
      });
      expect(completed.status).toBe("completed");
      expect(completed.safeLogRecordId).toBeGreaterThan(0);

      // Verify real SAFE-LOG row exists in MySQL `school_module_records`
      const db = (await getDb())!;
      const [safeLog] = await db
        .select()
        .from(schoolModuleRecords)
        .where(eq(schoolModuleRecords.id, completed.safeLogRecordId!))
        .limit(1);
      expect(safeLog).toBeDefined();
      expect(safeLog!.moduleCode).toBe("SAFE-LOG");
      expect(safeLog!.organizationId).toBe(orgAId);

      // Public kiosk snapshot now clears the emergency override!
      const snapAfterClear = await publicCaller.getPublicKioskSnapshot({
        token: orgAKioskToken,
        dateIso: TEST_DATE_ISO,
      });
      expect(snapAfterClear.activeEmergencyDrill).toBeNull();

      // Public kiosk rate-limit enforcement
      resetSchTimingRateLimitersForTests({ kioskMaxIp: 2, kioskMaxToken: 2 });
      const rlCaller = callSchTiming(makeCtx(null, "10.89.9.99"));
      await rlCaller.getPublicKioskSnapshot({ token: orgAKioskToken, dateIso: TEST_DATE_ISO });
      await rlCaller.getPublicKioskSnapshot({ token: orgAKioskToken, dateIso: TEST_DATE_ISO });
      await expect(
        rlCaller.getPublicKioskSnapshot({ token: orgAKioskToken, dateIso: TEST_DATE_ISO }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    });

    it("8. enforces Non-Saudi Iqama Tracker (KS-09) alerts (expired/30d/60d/90d), last-4 masking & non-admin FORBIDDEN", async () => {
      const adminCaller = callSchTiming(
        makeCtx({ id: adminAId, name: "أ. ناصر الحربي" }),
      );
      const vpCaller = callSchTiming(
        makeCtx({ id: vp1AId, name: "أ. فهد القحطاني" }),
      );
      const teacherCaller = callSchTiming(
        makeCtx({ id: teacherAId, name: "أ. عادل الزهراني" }),
      );

      const refToday = "2026-10-18";

      // Pass raw 10-digit Iqama numbers -> MUST be masked to last-4 ONLY in DB!
      const savedExpired = await adminCaller.saveIqama({
        organizationId: orgAId,
        staffNameAr: "أ. محمد المصري",
        roleTitleAr: "معلم فيزياء",
        nationalityAr: "مصري",
        iqamaLast4: "2451987654",
        expiryDateIso: addDaysIso(refToday, -5),
      });
      expect(savedExpired.iqamaLast4).toBe("7654");

      await vpCaller.saveIqama({
        organizationId: orgAId,
        staffNameAr: "أ. حسام الأردني",
        roleTitleAr: "معلم رياضيات",
        nationalityAr: "أردني",
        iqamaLast4: "2390112233",
        expiryDateIso: addDaysIso(refToday, 20),
      });
      await adminCaller.saveIqama({
        organizationId: orgAId,
        staffNameAr: "أ. طارق السوداني",
        roleTitleAr: "محضر مختبر",
        nationalityAr: "سوداني",
        iqamaLast4: "2488004455",
        expiryDateIso: addDaysIso(refToday, 50),
      });
      await adminCaller.saveIqama({
        organizationId: orgAId,
        staffNameAr: "أ. سامي اليمني",
        roleTitleAr: "معلم لغة إنجليزية",
        nationalityAr: "يمني",
        iqamaLast4: "2411778899",
        expiryDateIso: addDaysIso(refToday, 80),
      });

      const iqamaList = await adminCaller.listIqamas({
        organizationId: orgAId,
        referenceDateIso: refToday,
      });
      expect(iqamaList.summary.expired).toBe(1);
      expect(iqamaList.summary.urgent30d).toBe(1);
      expect(iqamaList.summary.warn60d).toBe(1);
      expect(iqamaList.summary.warn90d).toBe(1);

      // Confirm full Iqama number is NEVER persisted in DB!
      const db = (await getDb())!;
      const rawRows = await db
        .select()
        .from(timingStaffIqamas)
        .where(eq(timingStaffIqamas.organizationId, orgAId));
      const rawDump = JSON.stringify(rawRows);
      expect(rawDump).not.toContain("2451987654");
      expect(rawDump).not.toContain("2390112233");

      // Status update works for admin/VP
      const updated = await vpCaller.updateIqamaStatus({
        organizationId: orgAId,
        iqamaId: savedExpired.id,
        status: "renewal_in_progress",
      });
      expect(updated.status).toBe("renewal_in_progress");

      // Non-admin regular teacher MUST be HARD-BLOCKED with FORBIDDEN (`IQAMA_ADMIN_FORBIDDEN`)!
      await expect(
        teacherCaller.listIqamas({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      try {
        await teacherCaller.saveIqama({
          organizationId: orgAId,
          staffNameAr: "اختبار غير مصرح",
          roleTitleAr: "معلم",
          nationalityAr: "مصري",
          iqamaLast4: "1234",
          expiryDateIso: "2027-01-01",
        });
        expect.unreachable("Regular teacher must not save Iqama records");
      } catch (err) {
        expect((err as { code?: string; message?: string }).code).toBe("FORBIDDEN");
        expect((err as { message?: string }).message).toContain(IQAMA_ADMIN_FORBIDDEN_CODE);
      }
    });

    it("9. runs Staff QR Voting (C-06) with duplicate-vote 409 CONFLICT, close guard, rate limit & Consolidated Term Plan PDF", async () => {
      const adminCaller = callSchTiming(
        makeCtx({ id: adminAId, name: "أ. ناصر الحربي" }),
      );
      const publicCaller = callSchTiming(makeCtx(null, "10.89.5.55"));

      const poll = await adminCaller.createStaffPoll({
        organizationId: orgAId,
        titleAr: "اختيار يوم حصة النشاط في خطة الفصل الدراسي",
        descriptionAr: "تصويت سري وسريع للمنسوبين عبر رمز QR",
        category: "term_plan",
        options: [
          { id: "opt_tue", labelAr: "الثلاثاء — الحصة الرابعة" },
          { id: "opt_wed", labelAr: "الأربعاء — الحصة الخامسة" },
        ],
      });
      orgAPollId = poll.id;
      orgAPollToken = poll.token;
      expect(poll.publicVotePath).toBe(`/p/staff-vote/${orgAPollToken}`);

      // Public read works with zero login & zero PII
      const publicView = await publicCaller.getPublicStaffPoll({ token: orgAPollToken });
      expect(publicView.totalVotes).toBe(0);
      expect(publicView.options).toHaveLength(2);

      // First vote succeeds
      const vote1 = await publicCaller.submitStaffPollVote({
        token: orgAPollToken,
        optionId: "opt_tue",
        voterIdentifier: "staff-fingerprint-001",
      });
      expect(vote1.ok).toBe(true);
      expect(vote1.poll.totalVotes).toBe(1);
      expect(vote1.poll.options.find(o => o.id === "opt_tue")?.voteCount).toBe(1);

      // Duplicate vote with same voterIdentifier MUST throw 409 CONFLICT (`STAFF_POLL_DUPLICATE_VOTE`)!
      try {
        await publicCaller.submitStaffPollVote({
          token: orgAPollToken,
          optionId: "opt_wed",
          voterIdentifier: "staff-fingerprint-001",
        });
        expect.unreachable("Duplicate vote must fail with CONFLICT");
      } catch (err) {
        expect((err as { code?: string }).code).toBe("CONFLICT");
        expect((err as { message?: string }).message).toContain(STAFF_POLL_DUPLICATE_VOTE_CODE);
      }

      // Close poll -> subsequent vote from new voter MUST fail with BAD_REQUEST (`STAFF_POLL_CLOSED`)!
      const closed = await adminCaller.closeStaffPoll({
        organizationId: orgAId,
        pollId: orgAPollId,
      });
      expect(closed.status).toBe("closed");

      try {
        await publicCaller.submitStaffPollVote({
          token: orgAPollToken,
          optionId: "opt_wed",
          voterIdentifier: "staff-fingerprint-002",
        });
        expect.unreachable("Voting on a closed poll must fail");
      } catch (err) {
        expect((err as { code?: string }).code).toBe("BAD_REQUEST");
        expect((err as { message?: string }).message).toContain(STAFF_POLL_CLOSED_CODE);
      }

      // Public poll rate limiter test
      resetSchTimingRateLimitersForTests({ pollReadMaxIp: 1, pollReadMaxToken: 1 });
      const rlVoter = callSchTiming(makeCtx(null, "10.89.6.66"));
      await rlVoter.getPublicStaffPoll({ token: orgAPollToken });
      await expect(
        rlVoter.getPublicStaffPoll({ token: orgAPollToken }),
      ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });

      // Export Consolidated Term Plan PDF (real RTL A4 PDF with headerMode: "commercial")
      const planPdf = await adminCaller.exportConsolidatedTermPlanPdf({
        organizationId: orgAId,
        termLabelAr: "الفصل الدراسي الأول",
        academicYear: "1448هـ",
        numeralMode: "western",
      });
      const planBytes = Buffer.from(planPdf.pdfBase64, "base64");
      expect(planBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
      expect(planPdf.bytes).toBeGreaterThan(1000);
      expect(planPdf.html).toContain('data-sers-header-mode="commercial"');
    }, 30_000);

    it("10. enforces strict cross-org IDOR isolation across all org-scoped procedures", async () => {
      const outsiderCaller = callSchTiming(
        makeCtx({ id: outsiderBId, name: "أ. بندر الشمري" }),
      );

      // Direct orgA access by outsiderB -> FORBIDDEN
      await expect(
        outsiderCaller.overview({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        outsiderCaller.listTimetables({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        outsiderCaller.listWaitingBoard({ organizationId: orgAId, dateIso: TEST_DATE_ISO }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        outsiderCaller.listDuties({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        outsiderCaller.listIqamas({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        outsiderCaller.triggerSafeDrill({
          organizationId: orgAId,
          drillType: "fire_evacuation",
          assemblyPointAr: "محاولة اختراق",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Cross-org ID guessing under outsiderB's own orgB -> NOT_FOUND
      await expect(
        outsiderCaller.exportFairnessCertificatePdf({
          organizationId: orgBId,
          timetableId: orgATimetableId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        outsiderCaller.activateBellProfile({
          organizationId: orgBId,
          profileId: orgABellProfileId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        outsiderCaller.deleteDuty({
          organizationId: orgBId,
          dutyId: orgADutyId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        outsiderCaller.completeSafeDrill({
          organizationId: orgBId,
          drillId: orgADrillId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        outsiderCaller.closeStaffPoll({
          organizationId: orgBId,
          pollId: orgAPollId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("11. verifier regression guards: cross-org/missing absenceId NOT_FOUND, invalid Huduri CSV BAD_REQUEST, atomic single SAFE-LOG completion & double-period early-exit", async () => {
      const db = (await getDb())!;
      const adminCaller = callSchTiming(
        makeCtx({ id: adminAId, name: "أ. ناصر الحربي" }),
      );
      const vpCaller = callSchTiming(
        makeCtx({ id: vp1AId, name: "أ. فهد القحطاني" }),
      );
      const outsiderCaller = callSchTiming(
        makeCtx({ id: outsiderBId, name: "أ. بندر الشمري" }),
      );

      // (a) Blocker #1: Cross-org absenceId FK IDOR & nonexistent absenceId MUST return NOT_FOUND (never 500 or cross-org link!)
      const [orgAAbsence] = await db
        .select({ id: timingStaffAbsences.id })
        .from(timingStaffAbsences)
        .where(eq(timingStaffAbsences.organizationId, orgAId))
        .limit(1);
      expect(orgAAbsence).toBeDefined();

      await expect(
        outsiderCaller.assignWaitingSlot({
          organizationId: orgBId,
          dateIso: "2026-10-25",
          periodIndex: 1,
          classLabel: "1/ز",
          subjectName: "رياضيات",
          absentTeacherName: "أ. خارجي",
          assignedTeacherName: "أ. بديل",
          absenceId: orgAAbsence!.id,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        adminCaller.assignWaitingSlot({
          organizationId: orgAId,
          dateIso: "2026-10-25",
          periodIndex: 2,
          classLabel: "2/ز",
          subjectName: "علوم",
          absentTeacherName: "أ. غائب",
          assignedTeacherName: "أ. بديل",
          absenceId: 999_999_999,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // (b) Blocker #3a: Invalid Huduri CSV header MUST return BAD_REQUEST (400), never 500
      await expect(
        vpCaller.importHuduriAbsencesCsv({
          organizationId: orgAId,
          dateIso: "2026-10-25",
          csvText: "unknown_col1,unknown_col2\nfoo,bar",
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });

      // (c) Blocker #3b: completeSafeDrill MUST block sequential & concurrent double-completion with CONFLICT and NEVER duplicate SAFE-LOG
      await expect(
        adminCaller.completeSafeDrill({
          organizationId: orgAId,
          drillId: orgADrillId,
          evacuatedCount: 400,
          durationSeconds: 95,
        }),
      ).rejects.toMatchObject({ code: "CONFLICT" });

      const freshDrill = await adminCaller.triggerSafeDrill({
        organizationId: orgAId,
        drillType: "earthquake_drill",
        assemblyPointAr: "الساحة الغربية",
      });

      const [c1, c2] = await Promise.allSettled([
        adminCaller.completeSafeDrill({
          organizationId: orgAId,
          drillId: freshDrill.id,
          evacuatedCount: 380,
          durationSeconds: 90,
        }),
        vpCaller.completeSafeDrill({
          organizationId: orgAId,
          drillId: freshDrill.id,
          evacuatedCount: 380,
          durationSeconds: 92,
        }),
      ]);

      const won = [c1, c2].filter(r => r.status === "fulfilled");
      const lost = [c1, c2].filter(
        (r): r is PromiseRejectedResult => r.status === "rejected",
      );
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect(lost[0]!.reason).toMatchObject({ code: "CONFLICT" });

      // Total SAFE-LOG rows in school_module_records for orgAId MUST be exactly 2 (1 for orgADrillId + 1 for freshDrill)
      const safeLogs = await db
        .select({ id: schoolModuleRecords.id })
        .from(schoolModuleRecords)
        .where(
          and(
            eq(schoolModuleRecords.organizationId, orgAId),
            eq(schoolModuleRecords.moduleCode, "SAFE-LOG"),
          ),
        );
      expect(safeLogs).toHaveLength(2);

      // (d) Blocker #3c: recordEarlyExitPermission expands multi-period (durationPeriods = 2) own timetable slots!
      await db.insert(timingTimetableSlots).values({
        timetableId: orgATimetableId,
        organizationId: orgAId,
        dayOfWeek: 3, // Wednesday
        periodIndex: 4, // Covers P4 AND P5 (both end after 09:00)
        teacherKey: normalizeArabicPersonName("أ. عمر القحطاني"),
        teacherName: "أ. عمر القحطاني",
        classLabel: "معمل-3/أ",
        subjectName: "كيمياء عملي",
        stageKey: "secondary",
        durationPeriods: 2,
        isLocked: false,
        isWaitingReserve: false,
      });

      const doubleExit = await vpCaller.recordEarlyExitPermission({
        organizationId: orgAId,
        dateIso: "2026-10-28", // Wednesday (dayOfWeek = 3)
        teacherName: "أ. عمر القحطاني",
        effectiveFromTime: "09:00",
        reasonAr: "موعد طبي عاجل",
        dayOfWeek: 3,
      });

      const coveredLabPeriods = doubleExit.newlyCoveredOwnSlots
        .filter(s => s.classLabel === "معمل-3/أ")
        .map(s => s.periodIndex)
        .sort((a, b) => a - b);
      expect(coveredLabPeriods).toEqual([4, 5]);
    });
  },
);

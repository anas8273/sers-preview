import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs, users } from "../drizzle/schema";
import {
  actClubSessions,
  actRadioEpisodes,
  actVolunteerLogs,
  partnershipCultureRecords,
} from "../drizzle/specialist-deepening";
import {
  ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
  computeRadioEpisodeReadiness,
  computeStudentVolunteerProgress40h,
  evaluateActivityCeiling10Pct,
  PARTNERSHIP_FORM_CODES,
  PARTNERSHIP_FORMS_13,
  RADIO_REVISION_CONFLICT_CODE,
  validateVolunteerHoursEntry,
  VOLUNTEER_GRADUATION_TARGET_HOURS,
  VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
  VOLUNTEER_MAX_HOURS_HOLIDAY,
  VOLUNTEER_MAX_HOURS_SCHOOL_DAY,
} from "../shared/specialist-deepening-contracts";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";
import {
  activityCultureRouter,
  buildPartnershipFormPdfHtml,
  buildRadioScriptPdfHtml,
} from "./v8-activity-culture-router";

const FORBIDDEN_COPY_PATTERN = /(إبلاس|إي بلس|قائد مدرسة|قائد المدرسة)/;

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" } | null,
  ip = "10.92.13.20",
): TrpcContext {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s13-act-${user.id}`,
          name: user.name,
          email: `s13-act-${user.id}@sers.test`,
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

function callActivityCulture(ctx: TrpcContext) {
  return activityCultureRouter.createCaller(ctx);
}

// ─── 1. Hermetic Contract, Ceiling, Volunteering & KS-12 Form Tests ──────────

describe("v8.2-S13 ACTIVITY-CULTURE — Hermetic Contracts, Math & KS-12 13 Forms", () => {
  it("evaluates 10% ACT-CLUB ceiling accurately and returns 2 practical alternatives when exceeded", () => {
    const ok = evaluateActivityCeiling10Pct({
      termQuotaPeriods: 420,
      consumedPeriodsBefore: 36,
      requestedPeriods: 6,
      scheduledSlot: "class_period",
    });
    expect(ok.maxAllowedPeriods).toBe(42);
    expect(ok.projectedPeriodsAfter).toBe(42);
    expect(ok.remainingPeriodsAfter).toBe(0);
    expect(ok.exceeded).toBe(false);
    expect(ok.alternatives).toHaveLength(0);

    const blocked = evaluateActivityCeiling10Pct({
      termQuotaPeriods: 420,
      consumedPeriodsBefore: 38,
      requestedPeriods: 6,
      scheduledSlot: "class_period",
    });
    expect(blocked.exceeded).toBe(true);
    expect(blocked.code).toBe(ACTIVITY_CEILING_10PCT_EXCEEDED_CODE);
    expect(blocked.remainingPeriodsBefore).toBe(4);
    expect(blocked.alternatives).toHaveLength(2);
    expect(blocked.alternatives.map(a => a.optionCode)).toEqual([
      "move_outside_class_hours",
      "shift_to_next_term",
    ]);

    const outsideClass = evaluateActivityCeiling10Pct({
      termQuotaPeriods: 420,
      consumedPeriodsBefore: 42,
      requestedPeriods: 6,
      scheduledSlot: "after_school",
    });
    expect(outsideClass.exceeded).toBe(false);
    expect(outsideClass.effectiveRequestedPeriods).toBe(0);
  });

  it("enforces 6h school-day cap, 8h holiday cap, zero time overlap, and 40h graduation math", () => {
    expect(VOLUNTEER_GRADUATION_TARGET_HOURS).toBe(40);
    expect(VOLUNTEER_MAX_HOURS_SCHOOL_DAY).toBe(6);
    expect(VOLUNTEER_MAX_HOURS_HOLIDAY).toBe(8);

    // School day > 6h blocked
    const schoolCap = validateVolunteerHoursEntry({
      dayType: "school_day",
      startMinutes: 14 * 60,
      endMinutes: 17 * 60, // +3h
      existingSameDayLogs: [
        { startMinutes: 8 * 60, endMinutes: 12 * 60, hoursDecimal: 4, verificationStatus: "verified" },
      ],
    });
    expect(schoolCap.allowed).toBe(false);
    expect(schoolCap.violationReason).toBe("daily_cap_exceeded");
    expect(schoolCap.code).toBe(VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE);

    // Holiday 8h allowed, 8.5h blocked
    const holidayOk = validateVolunteerHoursEntry({
      dayType: "holiday",
      startMinutes: 8 * 60,
      endMinutes: 16 * 60, // 8h exact
      existingSameDayLogs: [],
    });
    expect(holidayOk.allowed).toBe(true);
    expect(holidayOk.sessionHoursDecimal).toBe(8);

    const holidayBlocked = validateVolunteerHoursEntry({
      dayType: "holiday",
      startMinutes: 16 * 60,
      endMinutes: 17 * 60, // +1h => 9h > 8h
      existingSameDayLogs: [
        { startMinutes: 8 * 60, endMinutes: 16 * 60, hoursDecimal: 8, verificationStatus: "verified" },
      ],
    });
    expect(holidayBlocked.allowed).toBe(false);
    expect(holidayBlocked.violationReason).toBe("daily_cap_exceeded");

    // Overlapping window blocked
    const overlap = validateVolunteerHoursEntry({
      dayType: "holiday",
      startMinutes: 10 * 60,
      endMinutes: 12 * 60,
      existingSameDayLogs: [
        { startMinutes: 9 * 60, endMinutes: 11 * 60, hoursDecimal: 2, verificationStatus: "verified" },
      ],
    });
    expect(overlap.allowed).toBe(false);
    expect(overlap.violationReason).toBe("time_overlap");

    // Progress toward 40 hours
    const progress = computeStudentVolunteerProgress40h([
      { hoursDecimal: 24, verificationStatus: "verified" },
      { hoursDecimal: 16, verificationStatus: "verified" },
      { hoursDecimal: 4, verificationStatus: "registered" },
      { hoursDecimal: 2, verificationStatus: "rejected" },
    ]);
    expect(progress.verifiedHours).toBe(40);
    expect(progress.pendingHours).toBe(4);
    expect(progress.rejectedHours).toBe(2);
    expect(progress.remainingHours).toBe(0);
    expect(progress.progressPercent).toBe(100);
    expect(progress.graduationCompleted).toBe(true);
    expect(progress.badgeLabelAr).toContain("40 ساعة");
  });

  it("exposes all 13 KS-12 partnership forms (PRT-01..PRT-13) via publicProcedure with zero forbidden copy & strict HTML escaping", async () => {
    expect(PARTNERSHIP_FORMS_13).toHaveLength(13);
    expect(PARTNERSHIP_FORMS_13.map(f => f.code)).toEqual([
      ...PARTNERSHIP_FORM_CODES,
    ]);

    const pack = await callActivityCulture(makeCtx(null)).listPartnershipForms13();
    expect(pack.totalCount).toBe(13);
    expect(pack.forms).toHaveLength(13);
    expect(pack.tracks).toHaveLength(4);

    const hayyakFiltered = await callActivityCulture(
      makeCtx(null),
    ).listPartnershipForms13({ track: "hayyak" });
    expect(hayyakFiltered.forms.some(f => f.code === "PRT-02")).toBe(true);
    expect(hayyakFiltered.forms.some(f => f.code === "PRT-03")).toBe(true);

    // Every single one of PRT-01..PRT-13 renders clean commercial RTL HTML with escaping & zero forbidden copy
    for (const form of PARTNERSHIP_FORMS_13) {
      expect(JSON.stringify(form)).not.toMatch(FORBIDDEN_COPY_PATTERN);
      const html = buildPartnershipFormPdfHtml({
        formCode: form.code,
        schoolNameAr: "ثانوية الدرعية النموذجية",
        partnerNameAr: `<script>alert("xss-${form.code}")</script> جمعية البر`,
        ambassadorNameAr: "أ. فهد العتيبي",
        beneficiariesCount: 45,
        summaryAr: `توثيق مبادرة ${form.code} <img src=x onerror=alert(1)>`,
        issuedDateIso: "2026-05-12",
      });
      expect(html).not.toMatch(FORBIDDEN_COPY_PATTERN);
      expect(html).not.toContain("<script>alert");
      expect(html).not.toContain("<img src=x onerror=alert(1)>");
      expect(html).toContain("&lt;script&gt;alert");
      expect(html).toContain("sers-commercial-issuer");
      expect(html).toContain("مدير المدرسة");
      expect(html).toContain(form.code);
    }
  });

  it("computes radio readiness and escapes untrusted script HTML in commercial radio PDF HTML", () => {
    const score = computeRadioEpisodeReadiness([
      {
        id: "seg-1",
        kind: "quran",
        titleAr: "القرآن الكريم",
        presenterNameAr: "الطالب عمر",
        scriptAr: "تلاوة عطرة من سورة لقمان في بر الوالدين والانضباط.",
        durationMinutes: 2,
      },
      {
        id: "seg-2",
        kind: "word",
        titleAr: "كلمة الصباح",
        presenterNameAr: "الطالب فيصل",
        scriptAr: "حديث صباحي حول ثقافة العمل التطوعي وأثره في المجتمع.",
        durationMinutes: 3,
      },
      {
        id: "seg-3",
        kind: "dua",
        titleAr: "الدعاء والختام",
        presenterNameAr: "الطالب سلطان",
        scriptAr: "اللهم احفظ وطننا الغالي وبارك في علمنا ومعلمينا.",
        durationMinutes: 1,
      },
    ]);
    expect(score).toBe(100);

    const html = buildRadioScriptPdfHtml({
      schoolNameAr: "ثانوية الدرعية النموذجية",
      episode: {
        id: 77,
        organizationId: 1,
        titleAr: `إذاعة اليوم الوطني <script>evil()</script>`,
        episodeDateIso: "2026-09-23",
        themeTopicAr: "الانتماء الوطني",
        linkedModuleCode: "ACT-CLUB",
        gradeScopeAr: "المرحلة الثانوية",
        supervisorNameAr: "أ. خالد القحطاني",
        segmentsJson: [
          {
            id: "s1",
            kind: "word",
            titleAr: "كلمة الصباح",
            presenterNameAr: "الطالب سعد",
            scriptAr: `<b>نص</b> <img src=x onerror=alert(9)> كلمة صباحية وطنية رائعة.`,
            durationMinutes: 3,
          },
        ],
        readinessScore: 100,
        status: "ready",
        revision: 2,
        createdByUserId: 1,
        updatedByUserId: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      issuedDateIso: "2026-09-23",
    });

    expect(html).not.toMatch(FORBIDDEN_COPY_PATTERN);
    expect(html).not.toContain("<script>evil()</script>");
    expect(html).not.toContain("<img src=x onerror=alert(9)>");
    expect(html).toContain("&lt;script&gt;evil()&lt;/script&gt;");
    expect(html).toContain("sers-commercial-issuer");
    expect(html).toContain("مدير المدرسة");
  });
});

// ─── 2. Live MySQL 8.4 (`sers_qa`) End-to-End Integration Suite ──────────────

const hasLiveDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasLiveDb)(
  "v8.2-S13 ACTIVITY-CULTURE — Live MySQL 8.4 Integration, 409 Guards, Real Chromium PDFs & IDOR",
  () => {
    const runTag = `s13act_${randomUUID().slice(0, 8)}`;
    let orgAId = 0;
    let orgBId = 0;
    let activeUserAId = 0;
    let suspendedUserAId = 0;
    let activeUserBId = 0;
    const createdUserIds: number[] = [];
    const createdOrgIds: number[] = [];

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL is set but getDb() returned null");

      const insertUser = async (suffix: string, name: string) => {
        const [res] = await db.insert(users).values({
          openId: `${runTag}-${suffix}`,
          name,
          email: `${runTag}-${suffix}@sers.test`,
          loginMethod: "standalone",
          role: "user",
        });
        const id = Number(res.insertId);
        createdUserIds.push(id);
        return id;
      };

      activeUserAId = await insertUser("leader-a", "أ. رائد النشاط (مدرسة أ)");
      suspendedUserAId = await insertUser("suspended-a", "أ. عضو موقوف (مدرسة أ)");
      activeUserBId = await insertUser("leader-b", "أ. رائد النشاط (مدرسة ب)");

      const [orgA] = await db.insert(organizations).values({
        name: `ثانوية النخبة الأهلية (${runTag}-A)`,
        slug: `${runTag}-org-a`,
        ownerUserId: activeUserAId,
      });
      orgAId = Number(orgA.insertId);
      createdOrgIds.push(orgAId);

      const [orgB] = await db.insert(organizations).values({
        name: `ثانوية الرواد (${runTag}-B)`,
        slug: `${runTag}-org-b`,
        ownerUserId: activeUserBId,
      });
      orgBId = Number(orgB.insertId);
      createdOrgIds.push(orgBId);

      await db.insert(memberships).values([
        {
          organizationId: orgAId,
          userId: activeUserAId,
          role: "owner",
          status: "active",
        },
        {
          organizationId: orgAId,
          userId: suspendedUserAId,
          role: "member",
          status: "suspended",
        },
        {
          organizationId: orgBId,
          userId: activeUserBId,
          role: "owner",
          status: "active",
        },
      ]);
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;

      if (createdOrgIds.length > 0) {
        await db
          .delete(actClubSessions)
          .where(inArray(actClubSessions.organizationId, createdOrgIds));
        await db
          .delete(actVolunteerLogs)
          .where(inArray(actVolunteerLogs.organizationId, createdOrgIds));
        await db
          .delete(actRadioEpisodes)
          .where(inArray(actRadioEpisodes.organizationId, createdOrgIds));
        await db
          .delete(partnershipCultureRecords)
          .where(inArray(partnershipCultureRecords.organizationId, createdOrgIds));
        await db
          .delete(memberships)
          .where(inArray(memberships.organizationId, createdOrgIds));
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds));
      }

      if (createdUserIds.length > 0) {
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.actorUserId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    });

    it("wires activityCulture cleanly onto appRouter", async () => {
      const caller = appRouter.createCaller(makeCtx(null)).activityCulture;
      const forms = await caller.listPartnershipForms13();
      expect(forms.totalCount).toBe(13);
    });

    it("enforces ACT-CLUB 10% activity ceiling (hard 409 with 2 alternatives) and allows outside-class activities at 0 periods", async () => {
      const callerA = appRouter.createCaller(
        makeCtx({ id: activeUserAId, name: "أ. رائد النشاط" }),
      ).activityCulture;

      // Quota 420 -> 10% ceiling = 42 periods.
      // 1) Log 38 periods in class_period -> PASS
      const first = await callerA.logClubActivitySession({
        organizationId: orgAId,
        gradeCode: "sec-2",
        gradeLabelAr: "الثاني الثانوي",
        academicTerm: "1448-T2",
        clubNameAr: "نادي الروبوت والابتكار",
        clubDomain: "scientific",
        activityTitleAr: "معمل البرمجة والروبوت الفصلي",
        sessionDateIso: "2026-04-10",
        scheduledSlot: "class_period",
        periodsConsumed: 38,
        termQuotaPeriods: 420,
        participantsCount: 28,
      });
      expect(first.session.periodsConsumed).toBe(38);
      expect(first.session.participantsCount).toBe(28);
      expect(first.ceiling.maxAllowedPeriods).toBe(42);
      expect(first.ceiling.remainingPeriodsAfter).toBe(4);

      // 2) Try to log +6 periods in class_period (38 + 6 = 44 > 42) -> HARD 409 with 2 alternatives
      let ceilingError: unknown = null;
      try {
        await callerA.logClubActivitySession({
          organizationId: orgAId,
          gradeCode: "sec-2",
          gradeLabelAr: "الثاني الثانوي",
          academicTerm: "1448-T2",
          clubNameAr: "نادي المسرح والثقافة",
          clubDomain: "cultural",
          activityTitleAr: "مهرجان الأندية الطلابية",
          sessionDateIso: "2026-04-15",
          scheduledSlot: "class_period",
          periodsConsumed: 6,
          termQuotaPeriods: 420,
          participantsCount: 35,
        });
      } catch (err) {
        ceilingError = err;
      }
      expect(ceilingError).toBeTruthy();
      expect((ceilingError as { code?: string }).code).toBe("CONFLICT");
      expect((ceilingError as { message?: string }).message).toContain(
        ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
      );
      expect((ceilingError as { message?: string }).message).toContain(
        "إعادة الجدولة خارج زمن الحصص الدراسية",
      );
      expect((ceilingError as { message?: string }).message).toContain(
        "ترحيل الفعالية إلى الفصل الدراسي القادم",
      );

      // 3) Reschedule the same activity to after_school -> stored with 0 consumed periods & PASS
      const afterSchool = await callerA.logClubActivitySession({
        organizationId: orgAId,
        gradeCode: "sec-2",
        gradeLabelAr: "الثاني الثانوي",
        academicTerm: "1448-T2",
        clubNameAr: "نادي المسرح والثقافة",
        clubDomain: "cultural",
        activityTitleAr: "مهرجان الأندية الطلابية (مسائي)",
        sessionDateIso: "2026-04-15",
        scheduledSlot: "after_school",
        periodsConsumed: 6,
        termQuotaPeriods: 420,
        participantsCount: 35,
      });
      expect(afterSchool.session.periodsConsumed).toBe(0);
      expect(afterSchool.ceiling.exceeded).toBe(false);

      // 4) Log exact remaining 4 periods -> 42/42 PASS
      const exactFill = await callerA.logClubActivitySession({
        organizationId: orgAId,
        gradeCode: "sec-2",
        gradeLabelAr: "الثاني الثانوي",
        academicTerm: "1448-T2",
        clubNameAr: "النادي العلمي",
        clubDomain: "scientific",
        activityTitleAr: "مسابقة الأولمبياد المدرسي",
        sessionDateIso: "2026-04-18",
        scheduledSlot: "class_period",
        periodsConsumed: 4,
        termQuotaPeriods: 420,
        participantsCount: 19,
      });
      expect(exactFill.ceiling.remainingPeriodsAfter).toBe(0);

      // 5) Verify listClubSessionsWithCeiling reflects exact consumption
      const listed = await callerA.listClubSessionsWithCeiling({
        organizationId: orgAId,
        gradeCode: "sec-2",
        academicTerm: "1448-T2",
      });
      expect(listed.sessions).toHaveLength(3);
      expect(listed.ceilingsByGradeTerm).toHaveLength(1);
      expect(listed.ceilingsByGradeTerm[0]!.consumedPeriods).toBe(42);
      expect(listed.ceilingsByGradeTerm[0]!.remainingPeriods).toBe(0);
      expect(listed.ceilingsByGradeTerm[0]!.isAtLimit).toBe(true);
      expect(listed.summary.outsideClassSessionsCount).toBe(1);
    });

    it("enforces 40h volunteering 6h school-day cap (409), 8h holiday cap (409), time-overlap (409), and exact 40h graduation badge", async () => {
      const callerA = appRouter.createCaller(
        makeCtx({ id: activeUserAId, name: "أ. رائد النشاط" }),
      ).activityCulture;

      const studentAlias = `STU-48-${runTag.slice(-4)}`;

      // Day 1 (school_day): 08:00-12:00 (4h) -> PASS
      const log1 = await callerA.logVolunteerHours({
        organizationId: orgAId,
        studentAliasId: studentAlias,
        studentGradeLabelAr: "الثالث الثانوي",
        opportunityTitleAr: "تنظيم المكتبة المدرسية",
        category: "school_service",
        activityDateIso: "2026-05-03",
        dayType: "school_day",
        startMinutes: 8 * 60,
        endMinutes: 12 * 60,
      });
      expect(log1.log.hoursDecimal).toBe(4);
      expect(log1.progress.verifiedHours).toBe(4);
      expect(log1.progress.graduationCompleted).toBe(false);

      // Day 1 overlap: 11:00-13:00 overlaps 08:00-12:00 -> HARD 409
      await expect(
        callerA.logVolunteerHours({
          organizationId: orgAId,
          studentAliasId: studentAlias,
          opportunityTitleAr: "مبادرة متداخلة زمنياً",
          activityDateIso: "2026-05-03",
          dayType: "school_day",
          startMinutes: 11 * 60,
          endMinutes: 13 * 60,
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(
          VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
        ),
      });

      // Day 1 school-day cap: 13:00-16:00 (+3h => 7h > 6h) -> HARD 409
      await expect(
        callerA.logVolunteerHours({
          organizationId: orgAId,
          studentAliasId: studentAlias,
          opportunityTitleAr: "مبادرة تتجاوز 6 ساعات في اليوم الدراسي",
          activityDateIso: "2026-05-03",
          dayType: "school_day",
          startMinutes: 13 * 60,
          endMinutes: 16 * 60,
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(
          VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
        ),
      });

      // Day 1 cap-bypass attempt claiming holiday on a date already logged as school_day -> HARD 409
      await expect(
        callerA.logVolunteerHours({
          organizationId: orgAId,
          studentAliasId: studentAlias,
          opportunityTitleAr: "محاولة تجاوز سقف اليوم الدراسي بتغيير النوع",
          activityDateIso: "2026-05-03",
          dayType: "holiday",
          startMinutes: 13 * 60,
          endMinutes: 16 * 60,
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(
          VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
        ),
      });

      // Day 1 exact 6h school-day cap: 13:00-15:00 (+2h => 6h) -> PASS
      const log2 = await callerA.logVolunteerHours({
        organizationId: orgAId,
        studentAliasId: studentAlias,
        opportunityTitleAr: "مساندة الأقران في الرياضيات",
        category: "peer_tutoring",
        activityDateIso: "2026-05-03",
        dayType: "school_day",
        startMinutes: 13 * 60,
        endMinutes: 15 * 60,
      });
      expect(log2.progress.verifiedHours).toBe(6);

      // Day 2 (holiday): 08:00-16:00 (8h exact) -> PASS
      const log3 = await callerA.logVolunteerHours({
        organizationId: orgAId,
        studentAliasId: studentAlias,
        opportunityTitleAr: "حملة التشجير المجتمعي (نهاية أسبوع)",
        category: "environmental",
        activityDateIso: "2026-05-08",
        dayType: "holiday",
        startMinutes: 8 * 60,
        endMinutes: 16 * 60,
      });
      expect(log3.log.hoursDecimal).toBe(8);
      expect(log3.progress.verifiedHours).toBe(14);

      // Day 2 (holiday) > 8h: 16:00-17:00 (+1h => 9h > 8h) -> HARD 409
      await expect(
        callerA.logVolunteerHours({
          organizationId: orgAId,
          studentAliasId: studentAlias,
          opportunityTitleAr: "تجاوز 8 ساعات في الإجازة",
          activityDateIso: "2026-05-08",
          dayType: "holiday",
          startMinutes: 16 * 60,
          endMinutes: 17 * 60,
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(
          VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
        ),
      });

      // Log 4 more holiday days (8h + 8h + 8h + 2h = +26h => 40h exact)
      const extraDays: Array<{ date: string; endH: number }> = [
        { date: "2026-05-09", endH: 16 }, // +8 => 22
        { date: "2026-05-15", endH: 16 }, // +8 => 30
        { date: "2026-05-16", endH: 16 }, // +8 => 38
        { date: "2026-05-22", endH: 10 }, // +2 => 40
      ];
      let finalRes = log3;
      for (const d of extraDays) {
        finalRes = await callerA.logVolunteerHours({
          organizationId: orgAId,
          studentAliasId: studentAlias,
          opportunityTitleAr: `مبادرة مجتمعية ${d.date}`,
          category: "community_partner",
          activityDateIso: d.date,
          dayType: "holiday",
          startMinutes: 8 * 60,
          endMinutes: d.endH * 60,
        });
      }

      expect(finalRes.progress.verifiedHours).toBe(40);
      expect(finalRes.progress.remainingHours).toBe(0);
      expect(finalRes.progress.progressPercent).toBe(100);
      expect(finalRes.progress.graduationCompleted).toBe(true);
      expect(finalRes.progress.badgeLabelAr).toContain("40 ساعة");

      const report = await callerA.listStudentVolunteerProgress({
        organizationId: orgAId,
        studentAliasId: studentAlias,
      });
      expect(report.students).toHaveLength(1);
      expect(report.students[0]!.progress.graduationCompleted).toBe(true);
      expect(report.summary.completedGraduationCount).toBe(1);
    });

    it("supports act_radio_episodes CRUD, optimistic revision lock (409), status transition, and real Chromium PDF", async () => {
      const callerA = appRouter.createCaller(
        makeCtx({ id: activeUserAId, name: "أ. رائد النشاط" }),
      ).activityCulture;

      const baseSegments = [
        {
          id: "seg-quran",
          kind: "quran",
          titleAr: "تلاوة من الذكر الحكيم",
          presenterNameAr: "الطالب عبدالله السبيعي",
          scriptAr: "تلاوة آيات مباركات من سورة العلق حول قيمة العلم والمعرفة.",
          durationMinutes: 2,
        },
        {
          id: "seg-word",
          kind: "word",
          titleAr: "كلمة الصباح عن التطوع",
          presenterNameAr: "الطالب تركي الدوسري",
          scriptAr: "العمل التطوعي ركيزة أصيلة في رؤية المملكة 2030 وبناء المجتمع.",
          durationMinutes: 3,
        },
        {
          id: "seg-dua",
          kind: "dua",
          titleAr: "الدعاء والختام",
          presenterNameAr: "الطالب نايف المطيري",
          scriptAr: "اللهم وفقنا لما تحب وترضى واحفظ بلادنا وولاة أمرنا.",
          durationMinutes: 1,
        },
      ];

      // 1) Create episode -> revision = 1
      const created = await callerA.saveRadioEpisode({
        organizationId: orgAId,
        titleAr: "إذاعة صباحية: الانضباط والعمل التطوعي",
        episodeDateIso: "2026-05-10",
        themeTopicAr: "الانضباط المدرسي",
        linkedModuleCode: "ACT-CLUB",
        gradeScopeAr: "المرحلة الثانوية",
        supervisorNameAr: "أ. بدر الشمري",
        segments: baseSegments,
      });
      expect(created.created).toBe(true);
      expect(created.episode.revision).toBe(1);
      expect(created.episode.readinessScore).toBe(100);
      expect(created.episode.status).toBe("draft");

      const epId = created.episode.id;

      // 2) Valid update with expectedRevision = 1 -> revision becomes 2
      const updated = await callerA.saveRadioEpisode({
        organizationId: orgAId,
        id: epId,
        expectedRevision: 1,
        titleAr: "إذاعة صباحية: الانضباط والعمل التطوعي (نسخة منقحة)",
        episodeDateIso: "2026-05-10",
        themeTopicAr: "الانضباط المدرسي والتطوع",
        supervisorNameAr: "أ. بدر الشمري",
        segments: baseSegments,
      });
      expect(updated.created).toBe(false);
      expect(updated.episode.revision).toBe(2);

      // 3) Stale update with expectedRevision = 1 -> HARD 409 RADIO_REVISION_CONFLICT
      await expect(
        callerA.saveRadioEpisode({
          organizationId: orgAId,
          id: epId,
          expectedRevision: 1,
          titleAr: "تعديل متعارض بنسخة قديمة",
          episodeDateIso: "2026-05-10",
          themeTopicAr: "تعارض",
          segments: baseSegments,
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(RADIO_REVISION_CONFLICT_CODE),
      });

      // 4) Status update with expectedRevision = 2 -> ready & revision = 3
      const statusRes = await callerA.updateRadioStatus({
        organizationId: orgAId,
        id: epId,
        status: "ready",
        expectedRevision: 2,
      });
      expect(statusRes.episode.status).toBe("ready");
      expect(statusRes.episode.revision).toBe(3);

      // 5) Real Chromium PDF export (commercial header, valid %PDF-)
      const pdfRes = await callerA.exportRadioScriptPdf({
        organizationId: orgAId,
        id: epId,
        numeralMode: "arabic_indic",
      });
      expect(pdfRes.mimeType).toBe("application/pdf");
      expect(pdfRes.bytes).toBeGreaterThan(5_000);
      const pdfBytes = Buffer.from(pdfRes.pdfBase64, "base64");
      expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
      expect(pdfRes.html).toContain("sers-commercial-issuer");
      expect(pdfRes.html).not.toMatch(FORBIDDEN_COPY_PATTERN);
    }, 30_000);

    it("persists KS-12 Cultural Ambassador & Partnership records and exports real Chromium PDF for PRT-01..PRT-13", async () => {
      const callerA = appRouter.createCaller(
        makeCtx({ id: activeUserAId, name: "أ. رائد النشاط" }),
      ).activityCulture;

      const created = await callerA.createPartnershipRecord({
        organizationId: orgAId,
        formCode: "PRT-02",
        titleAr: "خطة مبادرة حيّاك ونهتم بك — الفصل الثاني 1448هـ",
        eventDateIso: "2026-05-11",
        partnerNameAr: "لجنة الشراكة الأسرية والمجتمعية",
        ambassadorNameAr: "أ. سلطان الزهراني",
        beneficiariesCount: 120,
        summaryAr:
          "تفعيل استقبال المنسوبين الجدد وبطاقات الترحيب ومبادرات العناية بجودة الحياة المدرسية.",
        formFields: {
          ambassadorName: "أ. سلطان الزهراني",
          quarterlyInitiatives: "استقبال المعلمين الجدد، يوم الوفاء، لقاء الشراكة",
          satisfactionTarget: "95%",
        },
      });
      expect(created.record.formCode).toBe("PRT-02");
      expect(created.record.programTrack).toBe("hayyak");
      expect(created.record.beneficiariesCount).toBe(120);

      const listed = await callerA.listPartnershipRecords({
        organizationId: orgAId,
      });
      expect(listed.records.some(r => r.id === created.record.id)).toBe(true);
      expect(listed.summary.totalFormsCount).toBe(13);
      expect(listed.summary.coveredFormsCount).toBeGreaterThanOrEqual(1);

      // Real Chromium PDF for persisted PRT-02 record
      const pdfPrt02 = await callerA.exportPartnershipFormPdf({
        organizationId: orgAId,
        formCode: "PRT-02",
        recordId: created.record.id,
        numeralMode: "western",
      });
      expect(pdfPrt02.formCode).toBe("PRT-02");
      expect(pdfPrt02.recordId).toBe(created.record.id);
      expect(pdfPrt02.bytes).toBeGreaterThan(5_000);
      expect(
        Buffer.from(pdfPrt02.pdfBase64, "base64").subarray(0, 5).toString("ascii"),
      ).toBe("%PDF-");
      expect(pdfPrt02.html).toContain("sers-commercial-issuer");
      expect(pdfPrt02.html).toContain("أ. سلطان الزهراني");
      expect(pdfPrt02.html).not.toMatch(FORBIDDEN_COPY_PATTERN);

      // Real Chromium PDF for template-only PRT-13 (Annual Report)
      const pdfPrt13 = await callerA.exportPartnershipFormPdf({
        organizationId: orgAId,
        formCode: "PRT-13",
        beneficiariesCount: 450,
        summaryAr: "تقرير ختامي شامل لجميع الشراكات الأسرية والمجتمعية للعام 1448هـ.",
      });
      expect(pdfPrt13.formCode).toBe("PRT-13");
      expect(pdfPrt13.recordId).toBeNull();
      expect(
        Buffer.from(pdfPrt13.pdfBase64, "base64").subarray(0, 5).toString("ascii"),
      ).toBe("%PDF-");
    }, 30_000);

    it("blocks cross-org IDOR and suspended-member access with strict 403 FORBIDDEN / 404 NOT_FOUND", async () => {
      const suspendedCaller = appRouter.createCaller(
        makeCtx({ id: suspendedUserAId, name: "أ. عضو موقوف" }),
      ).activityCulture;
      const orgBCaller = appRouter.createCaller(
        makeCtx({ id: activeUserBId, name: "أ. رائد ب" }),
      ).activityCulture;
      const orgACaller = appRouter.createCaller(
        makeCtx({ id: activeUserAId, name: "أ. رائد أ" }),
      ).activityCulture;

      // Suspended member in orgA cannot read or write ANY endpoint
      await expect(
        suspendedCaller.listClubSessionsWithCeiling({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        suspendedCaller.listStudentVolunteerProgress({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        suspendedCaller.listRadioEpisodes({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        suspendedCaller.listPartnershipRecords({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Active member in orgB cannot access orgA directly
      await expect(
        orgBCaller.listClubSessionsWithCeiling({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        orgBCaller.listPartnershipRecords({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Cross-org IDOR: orgB trying to export or modify orgA's radio episode / partnership record using orgB's organizationId -> NOT_FOUND
      const epListA = await orgACaller.listRadioEpisodes({ organizationId: orgAId });
      const epAId = epListA.episodes[0]!.id;
      await expect(
        orgBCaller.updateRadioStatus({
          organizationId: orgBId,
          id: epAId,
          status: "archived",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        orgBCaller.exportRadioScriptPdf({
          organizationId: orgBId,
          id: epAId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      const recListA = await orgACaller.listPartnershipRecords({
        organizationId: orgAId,
      });
      const recAId = recListA.records[0]!.id;
      await expect(
        orgBCaller.exportPartnershipFormPdf({
          organizationId: orgBId,
          formCode: "PRT-02",
          recordId: recAId,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("serializes concurrent MySQL 8.4 transactions via FOR UPDATE preventing phantom-insert races on 10% ceiling and volunteering caps", async () => {
      const callerA = appRouter.createCaller(
        makeCtx({ id: activeUserAId, name: "أ. رائد النشاط" }),
      ).activityCulture;

      // 1) Concurrent 10% ceiling race: quota = 100 -> 10% ceiling = 10 periods.
      // Fire two concurrent 6-period class_period requests -> EXACTLY 1 succeeds (6/10) and 1 fails (409).
      const [clubR1, clubR2] = await Promise.allSettled([
        callerA.logClubActivitySession({
          organizationId: orgAId,
          gradeCode: "sec-race",
          gradeLabelAr: "الأول الثانوي (اختبار تزامن)",
          academicTerm: "1448-T3",
          clubNameAr: "نادي السباق 1",
          clubDomain: "scientific",
          activityTitleAr: "نشاط متزامن أ",
          sessionDateIso: "2026-06-01",
          scheduledSlot: "class_period",
          periodsConsumed: 6,
          termQuotaPeriods: 100,
          participantsCount: 20,
        }),
        callerA.logClubActivitySession({
          organizationId: orgAId,
          gradeCode: "sec-race",
          gradeLabelAr: "الأول الثانوي (اختبار تزامن)",
          academicTerm: "1448-T3",
          clubNameAr: "نادي السباق 2",
          clubDomain: "cultural",
          activityTitleAr: "نشاط متزامن ب",
          sessionDateIso: "2026-06-01",
          scheduledSlot: "class_period",
          periodsConsumed: 6,
          termQuotaPeriods: 100,
          participantsCount: 22,
        }),
      ]);

      const clubFulfilled = [clubR1, clubR2].filter(r => r.status === "fulfilled");
      const clubRejected = [clubR1, clubR2].filter(r => r.status === "rejected");
      expect(clubFulfilled).toHaveLength(1);
      expect(clubRejected).toHaveLength(1);
      expect((clubRejected[0] as PromiseRejectedResult).reason).toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(ACTIVITY_CEILING_10PCT_EXCEEDED_CODE),
      });

      // 2) Concurrent volunteering cap/overlap race on school_day (6h cap):
      // Fire two concurrent 4h requests (08:00-12:00 & 13:00-17:00 => 8h > 6h) -> EXACTLY 1 succeeds & 1 fails (409).
      const raceStudent = `STU-RACE-${runTag.slice(-4)}`;
      const [volR1, volR2] = await Promise.allSettled([
        callerA.logVolunteerHours({
          organizationId: orgAId,
          studentAliasId: raceStudent,
          opportunityTitleAr: "تطوع متزامن صباحي",
          activityDateIso: "2026-06-02",
          dayType: "school_day",
          startMinutes: 8 * 60,
          endMinutes: 12 * 60, // 4h
        }),
        callerA.logVolunteerHours({
          organizationId: orgAId,
          studentAliasId: raceStudent,
          opportunityTitleAr: "تطوع متزامن مسائي",
          activityDateIso: "2026-06-02",
          dayType: "school_day",
          startMinutes: 13 * 60,
          endMinutes: 17 * 60, // +4h => 8h > 6h
        }),
      ]);

      const volFulfilled = [volR1, volR2].filter(r => r.status === "fulfilled");
      const volRejected = [volR1, volR2].filter(r => r.status === "rejected");
      expect(volFulfilled).toHaveLength(1);
      expect(volRejected).toHaveLength(1);
      expect((volRejected[0] as PromiseRejectedResult).reason).toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining(
          VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
        ),
      });
    });
  },
);

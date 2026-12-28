import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { classToolPresets, qudratStudyPlans } from "../drizzle/omr";
import { users } from "../drizzle/schema";
import { formatArabicCount } from "../shared/arabic-plural";
import {
  computePlanProgress,
  computeQudratReadiness,
  generateQudratStudyPlan,
  getDomainsForTrack,
  QUDRAT_SKILL_DOMAINS,
  QUDRAT_TRACKS,
  WEEK_COUNT_FORMS,
} from "../shared/qudrat-tahsili-bank";
import { getDb } from "./db";
import { closeBrowser } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import { appRouter } from "./routers";
import {
  buildQudratPlanHtml,
  createTeachingToolsRouter,
  teachingToolsRouter,
} from "./v8-teaching-tools-router";

function makeCtx(user: { id: number; role?: "user" | "admin" } | null, ip = "10.66.0.1") {
  return {
    user: user
      ? ({
          id: user.id,
          openId: `s6-tt-${user.id}`,
          name: `معلم ${user.id}`,
          email: null,
          role: user.role ?? "user",
        } as never)
      : null,
    req: { ip, headers: { host: "localhost:3000" }, socket: { remoteAddress: ip } } as never,
    res: { clearCookie: vi.fn(), cookie: vi.fn(), setHeader: vi.fn() } as never,
  };
}

// ─── 1. Hermetic Qudrat & Tahsili Domain, Math & Plan Generation ─────────────

describe("v8.1-S6 M-11 — Saudi Qiyas Qudrat & Tahsili taxonomy & plan math", () => {
  it("covers all canonical Saudi Qudrat (4 Quant + 5 Verbal) and Tahsili (5 subjects) domains with 100% section weights", () => {
    const quant = QUDRAT_SKILL_DOMAINS.filter(d => d.section === "quant");
    const verbal = QUDRAT_SKILL_DOMAINS.filter(d => d.section === "verbal");
    const tahsili = QUDRAT_SKILL_DOMAINS.filter(d => d.section === "tahsili");

    expect(quant.map(d => d.titleAr)).toEqual([
      "الحساب",
      "الجبر",
      "الهندسة",
      "الإحصاء والتحليل",
    ]);
    expect(verbal.map(d => d.titleAr)).toEqual([
      "التناظر اللفظي",
      "إكمال الجمل",
      "الخطأ السياقي",
      "استيعاب المقروء",
      "الارتباط والاختلاف",
    ]);
    expect(tahsili.map(d => d.titleAr)).toEqual([
      "الرياضيات",
      "الفيزياء",
      "الكيمياء",
      "الأحياء",
      "التقنية الرقمية",
    ]);

    expect(quant.reduce((s, d) => s + d.weightPercent, 0)).toBe(100);
    expect(verbal.reduce((s, d) => s + d.weightPercent, 0)).toBe(100);
    expect(tahsili.reduce((s, d) => s + d.weightPercent, 0)).toBe(100);
    expect(QUDRAT_TRACKS).toHaveLength(4);
    expect(getDomainsForTrack("qudrat_both")).toHaveLength(9);
  });

  it("computes diagnostic readiness and sorts largest skill gaps first", () => {
    const report = computeQudratReadiness({
      track: "qudrat_quant",
      baselineScore: 60,
      targetScore: 90,
      weeklyHours: 8,
      durationWeeks: 8,
      skillScores: {
        q_arith: 82,
        q_alg: 45,
        q_geom: 50,
        q_stat: 75,
      },
    });

    expect(report.scoreGap).toBe(30);
    expect(report.totalStudyHours).toBe(64);
    expect(report.projectedScore).toBeGreaterThan(60);
    expect(report.projectedScore).toBeLessThanOrEqual(90);
    expect(report.skillGaps[0]!.domainId).toBe("q_alg");
    expect(report.skillGaps[0]!.priority).toBe("critical");
    expect(report.skillGaps[1]!.domainId).toBe("q_geom");
    expect(report.skillGaps[3]!.domainId).toBe("q_arith");
  });

  it("generates deterministic 4–12 week study plans with 4 structured phases, milestones, and remedial exercises", () => {
    for (const weeks of [4, 8, 12] as const) {
      const planA = generateQudratStudyPlan({
        track: "tahsili",
        baselineScore: 62,
        targetScore: 88,
        weeklyHours: 10,
        durationWeeks: weeks,
        studentLabel: "شعبة ثالث ثانوي علمي 1",
        schoolName: "ثانوية الملك فهد",
      });
      const planB = generateQudratStudyPlan({
        track: "tahsili",
        baselineScore: 62,
        targetScore: 88,
        weeklyHours: 10,
        durationWeeks: weeks,
        studentLabel: "شعبة ثالث ثانوي علمي 1",
        schoolName: "ثانوية الملك فهد",
      });

      expect(planA).toEqual(planB);
      expect(planA.weeks).toHaveLength(weeks);
      expect(planA.weeks[0]!.phaseId).toBe("foundation");
      expect(planA.weeks[weeks - 1]!.phaseId).toBe("final_review");
      expect(planA.totalMilestones).toBe(weeks * 4);
      expect(planA.weeks.every(w => w.remedialExercises.length > 0)).toBe(true);

      const prog = computePlanProgress(planA, ["w1-m1", "w1-m2", "invalid-id"]);
      expect(prog.completedCount).toBe(2);
      expect(prog.totalCount).toBe(weeks * 4);
      expect(prog.perWeek[1]).toEqual({ completed: 2, total: 4 });
    }

    // Verify clean Arabic pluralization via shared/arabic-plural.ts
    expect(formatArabicCount(1, WEEK_COUNT_FORMS, "western")).toBe("أسبوع واحد");
    expect(formatArabicCount(2, WEEK_COUNT_FORMS, "western")).toBe("أسبوعان");
    expect(formatArabicCount(4, WEEK_COUNT_FORMS, "western")).toBe("4 أسابيع");
    expect(formatArabicCount(12, WEEK_COUNT_FORMS, "western")).toBe("12 أسبوعًا");
  });

  it("builds printable A4 RTL non-ministry school HTML with zero ministry logo/branding, zero deprecated titles, and clean BiDi", () => {
    const plan = generateQudratStudyPlan({
      track: "qudrat_both",
      baselineScore: 68,
      targetScore: 92,
      weeklyHours: 9,
      durationWeeks: 6,
      schoolName: "ثانوية الدرعية",
    });

    const html = buildQudratPlanHtml(plan, {
      educationDepartment: "إدارة تعليم الرياض",
      teacherName: "أ. سالم الدوسري",
      principalTitleAr: "مدير المدرسة",
      principalName: "أ. عبدالعزيز الحربي",
      numeralMode: "arabic_indic",
      completedMilestones: ["w1-m1"],
    });

    expect(html).toContain('dir="rtl"');
    expect(html).toContain('data-sers-header-mode="commercial"');
    expect(html).toContain("ثانوية الدرعية");
    expect(html).toContain("خطة تدريبية للقدرات والتحصيلي — منصة سيرس SERS");
    expect(html).toContain("مدير المدرسة");
    expect(html).not.toContain("وزارة التعليم");
    expect(html).not.toContain("شعار وزارة التعليم");
    expect(html).not.toContain("قائد مدرسة");
    expect(html).not.toContain("قائدة مدرسة");
    expect(html).not.toContain("وPDF");
    expect(html).toContain("SERS-QDR-11");
  });

  it("rate-limits unauthenticated public qudrat.exportPlanPdf calls per IP", async () => {
    const testRouter = createTeachingToolsRouter({
      publicPdfLimiter: createPublicOutputRateLimiter({
        windowMs: 60_000,
        maxIpAttempts: 2,
        maxTokenAttempts: 2,
      }),
      renderPdf: async () => Buffer.from("%PDF-1.4\n%stub\n", "ascii"),
    });
    const guestA = testRouter.createCaller(makeCtx(null, "10.66.99.1"));
    const guestB = testRouter.createCaller(makeCtx(null, "10.66.99.2"));
    const draftPayload = {
      draft: {
        track: "qudrat_quant" as const,
        baselineScore: 60,
        targetScore: 85,
        weeklyHours: 6,
        durationWeeks: 4,
        schoolName: "ثانوية الرياض",
      },
    };

    const first = await guestA.qudrat.exportPlanPdf(draftPayload);
    const second = await guestA.qudrat.exportPlanPdf(draftPayload);
    expect(first.mimeType).toBe("application/pdf");
    expect(second.mimeType).toBe("application/pdf");

    await expect(guestA.qudrat.exportPlanPdf(draftPayload)).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });

    // Different IP still succeeds independently
    const otherIp = await guestB.qudrat.exportPlanPdf(draftPayload);
    expect(otherIp.mimeType).toBe("application/pdf");
  });

  it("is wired into top-level appRouter.teachingTools for public taxonomy & plan generation", async () => {
    const caller = appRouter.createCaller(makeCtx(null));
    const tax = await caller.teachingTools.qudrat.taxonomy();
    expect(tax.tracks).toHaveLength(4);
    expect(tax.domains).toHaveLength(14);

    const generated = await caller.teachingTools.qudrat.generatePlan({
      track: "qudrat_verbal",
      baselineScore: 70,
      targetScore: 90,
      weeklyHours: 6,
      durationWeeks: 6,
    });
    expect(generated.weeks).toHaveLength(6);
    expect(generated.readiness.scoreGap).toBe(20);
  });
});

// ─── 2. Live MySQL 8.4 CRUD, PDF Binary Export & Strict IDOR Isolation ──────

const dbAvailable = Boolean(process.env.DATABASE_URL);

describe.skipIf(!dbAvailable)(
  "v8.1-S6 TEACHING TOOLS — live MySQL 8.4 persistence, PDF export & strict IDOR isolation",
  () => {
    const createdUserIds: number[] = [];
    let userAId = 0;
    let userBId = 0;

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but DB connection unavailable");

      for (const label of ["A", "B"]) {
        const openId = `s6-teaching-${label}-${randomUUID().slice(0, 12)}`;
        const [ins] = await db
          .insert(users)
          .values({
            openId,
            name: `معلم اختبار ${label}`,
            role: "user",
          })
          .$returningId();
        createdUserIds.push(ins!.id);
      }
      userAId = createdUserIds[0]!;
      userBId = createdUserIds[1]!;
    });

    afterAll(async () => {
      try {
        const db = await getDb();
        if (db && createdUserIds.length > 0) {
          await db
            .delete(qudratStudyPlans)
            .where(inArray(qudratStudyPlans.userId, createdUserIds));
          await db
            .delete(classToolPresets)
            .where(inArray(classToolPresets.userId, createdUserIds));
          await db.delete(users).where(inArray(users.id, createdUserIds));
        }
      } finally {
        await closeBrowser();
      }
    });

    it("rejects unauthenticated access to protected endpoints and rejects rogue userId injection", async () => {
      const anon = teachingToolsRouter.createCaller(makeCtx(null));
      await expect(anon.qudrat.listPlans()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(anon.classTools.listPresets()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(
        anon.qudrat.exportPlanPdf({ planId: 1 }),
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

      const callerA = teachingToolsRouter.createCaller(makeCtx({ id: userAId }));
      await expect(
        callerA.qudrat.savePlan({
          track: "qudrat_quant",
          baselineScore: 60,
          targetScore: 85,
          weeklyHours: 6,
          durationWeeks: 6,
          userId: userBId,
        } as never),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("saves, lists, toggles milestones, exports real PDF, and enforces strict IDOR isolation on Qudrat plans", async () => {
      const callerA = teachingToolsRouter.createCaller(makeCtx({ id: userAId }));
      const callerB = teachingToolsRouter.createCaller(makeCtx({ id: userBId }));

      const saved = await callerA.qudrat.savePlan({
        track: "qudrat_both",
        baselineScore: 64,
        targetScore: 90,
        weeklyHours: 8,
        durationWeeks: 6,
        titleAr: "خطة قدرات شعبة 3/أ",
        studentLabel: "شعبة 3/أ",
        schoolName: "ثانوية الملك سلمان",
        skillScores: { q_arith: 55, v_reading: 58 },
      });

      expect(saved.id).toBeGreaterThan(0);
      expect(saved.plan.weeks).toHaveLength(6);
      expect(saved.progress.completedCount).toBe(0);

      // Toggle milestone on own plan
      const toggled = await callerA.qudrat.toggleMilestone({
        planId: saved.id,
        milestoneId: "w1-m1",
        completed: true,
      });
      expect(toggled.completed).toBe(true);
      expect(toggled.completedMilestones).toContain("w1-m1");
      expect(toggled.progress.completedCount).toBe(1);

      // Export printable A4 RTL PDF from saved plan
      const pdf = await callerA.qudrat.exportPlanPdf({
        planId: saved.id,
        educationDepartment: "إدارة تعليم جدة",
        principalTitleAr: "مدير المدرسة",
        numeralMode: "western",
      });
      expect(pdf.mimeType).toBe("application/pdf");
      expect(pdf.filename).toContain("qudrat_both");
      const buf = Buffer.from(pdf.base64, "base64");
      expect(buf.byteLength).toBeGreaterThan(5_000);
      expect(buf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

      // Strict IDOR: User B cannot see, update, toggle, export, or delete User A's plan
      const listB = await callerB.qudrat.listPlans();
      expect(listB.some(p => p.id === saved.id)).toBe(false);

      await expect(
        callerB.qudrat.toggleMilestone({ planId: saved.id, milestoneId: "w1-m1" }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callerB.qudrat.savePlan({
          planId: saved.id,
          track: "qudrat_quant",
          baselineScore: 50,
          targetScore: 80,
          weeklyHours: 5,
          durationWeeks: 4,
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callerB.qudrat.exportPlanPdf({ planId: saved.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callerB.qudrat.deletePlan({ planId: saved.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Owner can delete cleanly
      const del = await callerA.qudrat.deletePlan({ planId: saved.id });
      expect(del.deleted).toBe(true);
    }, 30_000);

    it("persists and isolates classroom tool presets per user (IDOR safe)", async () => {
      const callerA = teachingToolsRouter.createCaller(makeCtx({ id: userAId }));
      const callerB = teachingToolsRouter.createCaller(makeCtx({ id: userBId }));

      const preset = await callerA.classTools.savePreset({
        name: "طلاب ثاني ثانوي ب",
        className: "رياضيات 2",
        toolKind: "roster",
        payload: {
          students: [
            { id: "st-1", name: "خالد العتيبي", tier: "high" },
            { id: "st-2", name: "سعد القحطاني", tier: "mid" },
          ],
        },
      });

      expect(preset.id).toBeGreaterThan(0);
      expect(preset.toolKind).toBe("roster");

      const listA = await callerA.classTools.listPresets({ toolKind: "roster" });
      expect(listA.some(p => p.id === preset.id)).toBe(true);

      // Update own preset
      const updated = await callerA.classTools.savePreset({
        presetId: preset.id,
        name: "طلاب ثاني ثانوي ب — محدث",
        className: "رياضيات 2",
        toolKind: "roster",
        payload: {
          students: [{ id: "st-1", name: "خالد العتيبي", tier: "high" }],
        },
      });
      expect(updated.name).toBe("طلاب ثاني ثانوي ب — محدث");

      // Strict IDOR: User B sees 0 of User A's presets and gets NOT_FOUND on mutate/delete
      const listB = await callerB.classTools.listPresets();
      expect(listB.some(p => p.id === preset.id)).toBe(false);

      await expect(
        callerB.classTools.savePreset({
          presetId: preset.id,
          name: "اختراق",
          toolKind: "roster",
          payload: {},
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(
        callerB.classTools.deletePreset({ presetId: preset.id }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Owner delete succeeds
      const removed = await callerA.classTools.deletePreset({ presetId: preset.id });
      expect(removed.deleted).toBe(true);
    });
  },
);

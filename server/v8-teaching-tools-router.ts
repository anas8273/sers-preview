/**
 * SERS v8.1-S6 (M-11 + M-14) — Teaching Tools Router:
 *   - `qudrat`: Saudi Qiyas Qudrat & Tahsili taxonomy, diagnostic readiness,
 *     4–12 week study plan generation, DB persistence, milestone checklist toggle,
 *     and printable A4 RTL Saudi school plan PDF export (`renderSmartDocumentHtml` + `renderHtmlToPdf`).
 *   - `classTools`: Classroom toolkit presets (rosters, groups, scoreboards, exit tickets)
 *     persisted per user in MySQL 8.4 with strict IDOR isolation.
 */
import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { classToolPresets, qudratStudyPlans } from "../drizzle/omr";
import {
  formatArabicCount,
  formatNumeralString,
  normalizeNumeralMode,
  type NumeralMode,
} from "../shared/arabic-plural";
import {
  computePlanProgress,
  generateQudratStudyPlan,
  QUDRAT_SKILL_DOMAINS,
  QUDRAT_TRACK_IDS,
  QUDRAT_TRACKS,
  QUESTION_COUNT_FORMS,
  WEEK_COUNT_FORMS,
  type GeneratedQudratPlan,
  type QudratTrackId,
} from "../shared/qudrat-tahsili-bank";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";

// ─── Validation Schemas ──────────────────────────────────────────────────────

const safeArabicText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(v => !/[<>{}\u0000-\u001f]/.test(v), "يحتوي النص على رموز غير مسموح بها.");

export const CLASS_TOOL_KINDS = ["roster", "groups", "scoreboard", "exit_ticket"] as const;
export type ClassToolKind = (typeof CLASS_TOOL_KINDS)[number];

export const generateQudratPlanInputSchema = z
  .object({
    track: z.enum(QUDRAT_TRACK_IDS),
    baselineScore: z.number().int().min(0).max(100),
    targetScore: z.number().int().min(1).max(100),
    weeklyHours: z.number().int().min(2).max(35),
    durationWeeks: z.number().int().min(4).max(12),
    skillScores: z.record(z.string().max(40), z.number().min(0).max(100)).optional(),
    titleAr: safeArabicText(160).optional(),
    studentLabel: safeArabicText(120).optional(),
    schoolName: safeArabicText(160).optional(),
  })
  .strict();

export const saveQudratPlanInputSchema = generateQudratPlanInputSchema
  .extend({
    planId: z.number().int().positive().optional(),
    completedMilestones: z.array(z.string().trim().min(1).max(32)).max(200).optional(),
  })
  .strict();

export const toggleMilestoneInputSchema = z
  .object({
    planId: z.number().int().positive(),
    milestoneId: z.string().trim().min(1).max(32),
    completed: z.boolean().optional(),
  })
  .strict();

export const exportQudratPlanPdfInputSchema = z
  .object({
    planId: z.number().int().positive().optional(),
    draft: generateQudratPlanInputSchema.optional(),
    completedMilestones: z.array(z.string().trim().min(1).max(32)).max(200).optional(),
    educationDepartment: safeArabicText(120).optional(),
    teacherName: safeArabicText(120).optional(),
    principalTitleAr: z.enum(["مدير المدرسة", "مديرة المدرسة"]).optional(),
    principalName: safeArabicText(120).optional(),
    numeralMode: z.enum(["western", "arabic_indic"]).optional(),
    themeId: z.string().trim().max(48).optional(),
  })
  .strict()
  .refine(v => v.planId !== undefined || v.draft !== undefined, {
    message: "يجب تحديد معرف الخطة المحفوظة أو بيانات الخطة لتصدير PDF.",
  });

export const classToolPresetSaveInputSchema = z
  .object({
    presetId: z.number().int().positive().optional(),
    name: safeArabicText(120).pipe(z.string().min(2, "اسم المجموعة أو القائمة مطلوب.")),
    className: safeArabicText(120).optional(),
    toolKind: z.enum(CLASS_TOOL_KINDS),
    payload: z
      .record(z.string().max(64), z.unknown())
      .refine(obj => JSON.stringify(obj).length <= 64_000, "حجم بيانات القالب يتجاوز الحد المسموح."),
  })
  .strict();

// ─── DB Helpers ──────────────────────────────────────────────────────────────

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حاليًا.",
    });
  }
  return db;
}

function parseStoredPlan(raw: unknown): GeneratedQudratPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<GeneratedQudratPlan>;
  if (!Array.isArray(obj.weeks) || !obj.readiness || typeof obj.track !== "string") {
    return null;
  }
  return obj as GeneratedQudratPlan;
}

function normalizeCompletedList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0)));
}

function toSavedPlanView(row: typeof qudratStudyPlans.$inferSelect) {
  const plan =
    parseStoredPlan(row.planJson) ??
    generateQudratStudyPlan({
      track: (QUDRAT_TRACK_IDS.includes(row.track as QudratTrackId) ? row.track : "qudrat_both") as QudratTrackId,
      baselineScore: row.baselineScore,
      targetScore: row.targetScore,
      weeklyHours: row.weeklyHours,
      durationWeeks: row.durationWeeks,
      titleAr: row.title,
      studentLabel: row.studentLabel ?? undefined,
      schoolName: row.schoolName ?? undefined,
    });
  const completedMilestones = normalizeCompletedList(row.completedMilestonesJson);
  const progress = computePlanProgress(plan, completedMilestones);

  return {
    id: row.id,
    title: row.title,
    track: plan.track,
    studentLabel: row.studentLabel,
    schoolName: row.schoolName,
    baselineScore: row.baselineScore,
    targetScore: row.targetScore,
    weeklyHours: row.weeklyHours,
    durationWeeks: row.durationWeeks,
    plan,
    completedMilestones,
    progress,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPresetView(row: typeof classToolPresets.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    className: row.className,
    toolKind: row.toolKind as ClassToolKind,
    payload: row.payloadJson ?? {},
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ─── Printable A4 RTL Saudi School Plan HTML Builder ─────────────────────────

export interface QudratPlanPdfOptions {
  readonly educationDepartment?: string;
  readonly teacherName?: string;
  readonly principalTitleAr?: "مدير المدرسة" | "مديرة المدرسة";
  readonly principalName?: string;
  readonly numeralMode?: NumeralMode;
  readonly themeId?: string;
  readonly completedMilestones?: readonly string[];
}

export function buildQudratPlanHtml(
  plan: GeneratedQudratPlan,
  options: QudratPlanPdfOptions = {},
): string {
  const numeralMode = normalizeNumeralMode(options.numeralMode);
  const completed = options.completedMilestones ?? [];
  const progress = computePlanProgress(plan, completed);
  const fmt = (raw: string) =>
    numeralMode === "arabic_indic"
      ? formatNumeralString(raw, "arabic_indic", { smartPreserve: true })
      : raw;

  const weeksText = formatArabicCount(plan.readiness.durationWeeks, WEEK_COUNT_FORMS, numeralMode);
  const hoursText = formatArabicCount(plan.readiness.totalStudyHours, "hour", numeralMode);
  const questionsText = formatArabicCount(plan.totalPracticeQuestions, QUESTION_COUNT_FORMS, numeralMode);

  const topGapsSummary = plan.readiness.skillGaps
    .slice(0, 6)
    .map(
      g =>
        `• ${g.titleAr} (${g.sectionLabelAr}): المستوى الحالي ${g.currentScore}% ← المستهدف ${g.targetScore}% · الفجوة ${g.gap} نقطة · ${g.priorityLabelAr} (${formatArabicCount(g.recommendedHours, "hour", numeralMode)})`,
    )
    .join("\n");

  const remedialLines = Array.from(
    new Map(
      plan.weeks
        .flatMap(w => w.remedialExercises)
        .map(ex => [ex.id, ex]),
    ).values(),
  )
    .slice(0, 5)
    .map(ex => `• ${ex.titleAr}: ${ex.promptAr} — الاستراتيجية: ${ex.strategyAr}`)
    .join("\n");

  const tableRows: string[][] = plan.weeks.map(week => {
    const weekProg = progress.perWeek[week.weekNumber] ?? { completed: 0, total: week.milestones.length };
    const focusText = week.focusDomains.map(d => d.titleAr).join(" · ");
    const tasksText = week.milestones.map(m => m.titleAr).join(" — ");
    return [
      `الأسبوع ${week.weekNumber}`,
      week.phaseLabelAr,
      focusText,
      `${week.weeklyHours} س / ${week.targetPracticeQuestions} سؤ`,
      tasksText,
      `${weekProg.completed} / ${weekProg.total}`,
    ];
  });

  const signers: Array<{ roleTitle: string; name: string }> = [
    { roleTitle: "المعلم المشرف / المرشد الأكاديمي", name: options.teacherName?.trim() || "" },
    { roleTitle: options.principalTitleAr ?? "مدير المدرسة", name: options.principalName?.trim() || "" },
  ];

  const resolvedSchoolName = plan.schoolName?.trim() || "المدرسة الثانوية";
  const resolvedDept = options.educationDepartment?.trim();

  return renderSmartDocumentHtml({
    code: "SERS-QDR-11",
    titleAr: plan.titleAr,
    subtitleAr: `${plan.trackTitleAr} — خطة تدريب وتأهيل لاختبارات قياس`,
    schoolName: resolvedSchoolName,
    educationDepartment: resolvedDept || undefined,
    themeId: options.themeId || "diriyah-emerald",
    layoutMasterId: "L2_EXECUTIVE_KPI_REPORT",
    numeralMode,
    showMinistryLogo: false,
    headerMode: "commercial",
    commercialIssuer: {
      titleAr: resolvedSchoolName,
      subtitleAr: "خطة تدريبية للقدرات والتحصيلي — منصة سيرس SERS",
      linesAr: [
        ...(resolvedDept ? [resolvedDept] : []),
        "وثيقة تدريبية مدرسية مستقلة — برنامج التأهيل لاختبارات قياس",
      ],
    },
    metaFields: [
      { label: "المسار التدريبي", value: plan.trackTitleAr },
      { label: "مدة الخطة", value: `${weeksText} (${plan.readiness.weeklyHours} ساعات أسبوعيًا)` },
      ...(plan.studentLabel ? [{ label: "اسم الطالب / الشعبة", value: plan.studentLabel }] : []),
      { label: "حالة الجاهزية", value: plan.readiness.readinessLabelAr },
      { label: "الإنجاز الحالي", value: `${progress.completedCount} من ${progress.totalCount} (${progress.percent}%)` },
      { label: "إجمالي التدريب", value: `${hoursText} · ${questionsText}` },
    ],
    kpis: [
      { label: "الدرجة الحالية", value: fmt(`${plan.readiness.baselineScore}%`) },
      { label: "الدرجة المستهدفة", value: fmt(`${plan.readiness.targetScore}%`) },
      { label: "التوقع المرجّح", value: fmt(`${plan.readiness.projectedScore}%`) },
      { label: "مؤشر الجاهزية", value: fmt(`${plan.readiness.readinessPercent}%`) },
    ],
    table: {
      headers: [
        "الأسبوع",
        "المرحلة",
        "المهارات المستهدفة",
        "الحمل الأسبوعي",
        "المهام والمحاكاة",
        "الإنجاز",
      ],
      nowrapColumns: [0, 3, 5],
      rows: tableRows,
    },
    sections: [
      {
        title: "التشخيص السريع وتوزيع فجوات المهارات",
        body: `${plan.readiness.readinessAdviceAr}\n${topGapsSummary}`,
      },
      {
        title: "التدريبات العلاجية المستهدفة لأولويات المهارات",
        body: remedialLines || "الالتزام بمراجعة سجل الأخطاء بعد كل اختبار محاكي.",
      },
    ],
    signers,
  });
}

// ─── Router ──────────────────────────────────────────────────────────────────

export type TeachingToolsPdfRenderer = (html: string) => Promise<Buffer>;

const defaultQudratPdfRenderer: TeachingToolsPdfRenderer = html =>
  renderHtmlToPdf(html, {
    landscape: false,
    format: "A4",
    printBackground: true,
    embedOnlyFonts: true,
    margin: { top: "0mm", right: "0mm", bottom: "0mm", left: "0mm" },
  });

export interface CreateTeachingToolsRouterOptions {
  publicPdfLimiter?: ReturnType<typeof createPublicOutputRateLimiter>;
  renderPdf?: TeachingToolsPdfRenderer;
}

export function createTeachingToolsRouter(options: CreateTeachingToolsRouterOptions = {}) {
  const renderPdf = options.renderPdf ?? defaultQudratPdfRenderer;
  // Unauthenticated draft PDF exports are bounded per IP (6 exports / 10 min) to protect Chromium budget.
  const publicPdfLimiter =
    options.publicPdfLimiter ??
    createPublicOutputRateLimiter({
      windowMs: 10 * 60_000,
      maxIpAttempts: 6,
      maxTokenAttempts: 6,
    });

  return router({
  qudrat: router({
    taxonomy: publicProcedure.query(() => ({
      tracks: QUDRAT_TRACKS,
      domains: QUDRAT_SKILL_DOMAINS,
    })),

    generatePlan: publicProcedure
      .input(generateQudratPlanInputSchema)
      .mutation(({ input }) => generateQudratStudyPlan(input)),

    listPlans: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const rows = await db
        .select()
        .from(qudratStudyPlans)
        .where(eq(qudratStudyPlans.userId, ctx.user.id))
        .orderBy(desc(qudratStudyPlans.updatedAt))
        .limit(50);
      return rows.map(toSavedPlanView);
    }),

    savePlan: protectedProcedure
      .input(saveQudratPlanInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const generated = generateQudratStudyPlan(input);
        const validMilestoneIds = new Set(
          generated.weeks.flatMap(w => w.milestones.map(m => m.id)),
        );
        const completed = (input.completedMilestones ?? []).filter(id => validMilestoneIds.has(id));

        if (input.planId !== undefined) {
          const [existing] = await db
            .select()
            .from(qudratStudyPlans)
            .where(
              and(
                eq(qudratStudyPlans.id, input.planId),
                eq(qudratStudyPlans.userId, ctx.user.id),
              ),
            )
            .limit(1);

          if (!existing) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "تعذر العثور على الخطة المطلوبة أو لا تملك صلاحية تعديلها.",
            });
          }

          await db
            .update(qudratStudyPlans)
            .set({
              title: generated.titleAr,
              track: generated.track,
              studentLabel: generated.studentLabel ?? null,
              schoolName: generated.schoolName ?? null,
              baselineScore: generated.readiness.baselineScore,
              targetScore: generated.readiness.targetScore,
              weeklyHours: generated.readiness.weeklyHours,
              durationWeeks: generated.readiness.durationWeeks,
              planJson: generated as unknown as Record<string, unknown>,
              completedMilestonesJson: completed,
            })
            .where(
              and(
                eq(qudratStudyPlans.id, input.planId),
                eq(qudratStudyPlans.userId, ctx.user.id),
              ),
            );

          const [updated] = await db
            .select()
            .from(qudratStudyPlans)
            .where(
              and(
                eq(qudratStudyPlans.id, input.planId),
                eq(qudratStudyPlans.userId, ctx.user.id),
              ),
            )
            .limit(1);

          return toSavedPlanView(updated!);
        }

        const [inserted] = await db
          .insert(qudratStudyPlans)
          .values({
            userId: ctx.user.id,
            title: generated.titleAr,
            track: generated.track,
            studentLabel: generated.studentLabel ?? null,
            schoolName: generated.schoolName ?? null,
            baselineScore: generated.readiness.baselineScore,
            targetScore: generated.readiness.targetScore,
            weeklyHours: generated.readiness.weeklyHours,
            durationWeeks: generated.readiness.durationWeeks,
            planJson: generated as unknown as Record<string, unknown>,
            completedMilestonesJson: completed,
          })
          .$returningId();

        const [created] = await db
          .select()
          .from(qudratStudyPlans)
          .where(
            and(
              eq(qudratStudyPlans.id, inserted!.id),
              eq(qudratStudyPlans.userId, ctx.user.id),
            ),
          )
          .limit(1);

        return toSavedPlanView(created!);
      }),

    deletePlan: protectedProcedure
      .input(z.object({ planId: z.number().int().positive() }).strict())
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const [existing] = await db
          .select({ id: qudratStudyPlans.id })
          .from(qudratStudyPlans)
          .where(
            and(
              eq(qudratStudyPlans.id, input.planId),
              eq(qudratStudyPlans.userId, ctx.user.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الخطة غير موجودة أو لا تملك صلاحية حذفها.",
          });
        }

        await db
          .delete(qudratStudyPlans)
          .where(
            and(
              eq(qudratStudyPlans.id, input.planId),
              eq(qudratStudyPlans.userId, ctx.user.id),
            ),
          );

        return { deleted: true, planId: input.planId };
      }),

    toggleMilestone: protectedProcedure
      .input(toggleMilestoneInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const [existing] = await db
          .select()
          .from(qudratStudyPlans)
          .where(
            and(
              eq(qudratStudyPlans.id, input.planId),
              eq(qudratStudyPlans.userId, ctx.user.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الخطة غير موجودة أو لا تملك صلاحية تحديثها.",
          });
        }

        const view = toSavedPlanView(existing);
        const validIds = new Set(view.plan.weeks.flatMap(w => w.milestones.map(m => m.id)));
        if (!validIds.has(input.milestoneId)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "معرّف المهمة الأسبوعية غير صالح لهذه الخطة.",
          });
        }

        const set = new Set(view.completedMilestones);
        const shouldComplete =
          input.completed !== undefined ? input.completed : !set.has(input.milestoneId);
        if (shouldComplete) {
          set.add(input.milestoneId);
        } else {
          set.delete(input.milestoneId);
        }

        const nextCompleted = Array.from(set);
        await db
          .update(qudratStudyPlans)
          .set({ completedMilestonesJson: nextCompleted })
          .where(
            and(
              eq(qudratStudyPlans.id, input.planId),
              eq(qudratStudyPlans.userId, ctx.user.id),
            ),
          );

        const progress = computePlanProgress(view.plan, nextCompleted);
        return {
          planId: input.planId,
          milestoneId: input.milestoneId,
          completed: shouldComplete,
          completedMilestones: nextCompleted,
          progress,
        };
      }),

    exportPlanPdf: publicProcedure
      .input(exportQudratPlanPdfInputSchema)
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user) {
          const ip = ctx.req.ip || ctx.req.socket?.remoteAddress || "unknown";
          if (!publicPdfLimiter.allow(ip, "qudrat-plan-pdf")) {
            throw new TRPCError({
              code: "TOO_MANY_REQUESTS",
              message: "تجاوزت الحد المسموح لتصدير ملفات PDF للضيوف. سجّل الدخول أو حاول مجددًا بعد 10 دقائق.",
            });
          }
        }

        let plan: GeneratedQudratPlan;
        let completedMilestones: string[] = input.completedMilestones ?? [];

        if (input.planId !== undefined) {
          if (!ctx.user) {
            throw new TRPCError({
              code: "UNAUTHORIZED",
              message: "يرجى تسجيل الدخول لتصدير خطة محفوظة.",
            });
          }
          const db = await requireDb();
          const [row] = await db
            .select()
            .from(qudratStudyPlans)
            .where(
              and(
                eq(qudratStudyPlans.id, input.planId),
                eq(qudratStudyPlans.userId, ctx.user.id),
              ),
            )
            .limit(1);

          if (!row) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "تعذر العثور على الخطة المطلوبة أو لا تملك صلاحية الوصول إليها.",
            });
          }

          const view = toSavedPlanView(row);
          plan = view.plan;
          completedMilestones = input.completedMilestones ?? view.completedMilestones;
        } else {
          plan = generateQudratStudyPlan(input.draft!);
        }

        const html = buildQudratPlanHtml(plan, {
          educationDepartment: input.educationDepartment,
          teacherName: input.teacherName,
          principalTitleAr: input.principalTitleAr,
          principalName: input.principalName,
          numeralMode: input.numeralMode,
          themeId: input.themeId,
          completedMilestones,
        });

        const pdfBuffer = await renderPdf(html);

        const safeSlug = plan.track.replace(/[^a-z0-9_-]/gi, "-");
        const filename = `sers-${safeSlug}-plan-${plan.readiness.durationWeeks}w.pdf`;

        return {
          filename,
          mimeType: "application/pdf" as const,
          byteLength: pdfBuffer.byteLength,
          base64: pdfBuffer.toString("base64"),
        };
      }),
  }),

  classTools: router({
    listPresets: protectedProcedure
      .input(
        z
          .object({
            toolKind: z.enum(CLASS_TOOL_KINDS).optional(),
          })
          .strict()
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const condition = input?.toolKind
          ? and(
              eq(classToolPresets.userId, ctx.user.id),
              eq(classToolPresets.toolKind, input.toolKind),
            )
          : eq(classToolPresets.userId, ctx.user.id);

        const rows = await db
          .select()
          .from(classToolPresets)
          .where(condition)
          .orderBy(desc(classToolPresets.updatedAt))
          .limit(60);

        return rows.map(toPresetView);
      }),

    savePreset: protectedProcedure
      .input(classToolPresetSaveInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();

        if (input.presetId !== undefined) {
          const [existing] = await db
            .select({ id: classToolPresets.id })
            .from(classToolPresets)
            .where(
              and(
                eq(classToolPresets.id, input.presetId),
                eq(classToolPresets.userId, ctx.user.id),
              ),
            )
            .limit(1);

          if (!existing) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "القالب غير موجود أو لا تملك صلاحية تعديله.",
            });
          }

          await db
            .update(classToolPresets)
            .set({
              name: input.name,
              className: input.className ?? null,
              toolKind: input.toolKind,
              payloadJson: input.payload,
            })
            .where(
              and(
                eq(classToolPresets.id, input.presetId),
                eq(classToolPresets.userId, ctx.user.id),
              ),
            );

          const [updated] = await db
            .select()
            .from(classToolPresets)
            .where(
              and(
                eq(classToolPresets.id, input.presetId),
                eq(classToolPresets.userId, ctx.user.id),
              ),
            )
            .limit(1);

          return toPresetView(updated!);
        }

        const [inserted] = await db
          .insert(classToolPresets)
          .values({
            userId: ctx.user.id,
            name: input.name,
            className: input.className ?? null,
            toolKind: input.toolKind,
            payloadJson: input.payload,
          })
          .$returningId();

        const [created] = await db
          .select()
          .from(classToolPresets)
          .where(
            and(
              eq(classToolPresets.id, inserted!.id),
              eq(classToolPresets.userId, ctx.user.id),
            ),
          )
          .limit(1);

        return toPresetView(created!);
      }),

    deletePreset: protectedProcedure
      .input(z.object({ presetId: z.number().int().positive() }).strict())
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const [existing] = await db
          .select({ id: classToolPresets.id })
          .from(classToolPresets)
          .where(
            and(
              eq(classToolPresets.id, input.presetId),
              eq(classToolPresets.userId, ctx.user.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "القالب غير موجود أو لا تملك صلاحية حذفه.",
          });
        }

        await db
          .delete(classToolPresets)
          .where(
            and(
              eq(classToolPresets.id, input.presetId),
              eq(classToolPresets.userId, ctx.user.id),
            ),
          );

        return { deleted: true, presetId: input.presetId };
      }),
  }),
});
}

export const teachingToolsRouter = createTeachingToolsRouter();


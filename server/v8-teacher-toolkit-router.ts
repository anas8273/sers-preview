/**
 * SERS v8.1-S8 — Teacher Daily Toolkit, Dynamic QR Portfolio Share, & Free
 * Viral Tools Router (`M-02`, `M-03`, `M-05`, `M-13`, `C-01`, `C-02/KS-03`,
 * `C-03`, `C-05`, `C-08`, `KS-11`).
 *
 * Security & Compliance Guarantees:
 * - Strict multi-tenant & per-user IDOR isolation (`userId = ctx.user.id` on
 *   every read/update/delete/export; identical `NOT_FOUND` for missing or
 *   cross-user IDs — zero IDOR oracle).
 * - Public endpoints (`portfolioShare.getPublic`, `viralTools.exportBrochure6ColPdf`)
 *   are strictly rate-limited via `createPublicOutputRateLimiter`.
 * - Independent commercial/school PDF headers (`headerMode: "commercial"`,
 *   `showMinistryLogo: false`) — ZERO MoE logo or ministerial branding on SERS
 *   toolkit exports.
 * - Non-diagnostic PDPL guard blocks medical diagnoses in WhatsApp cards,
 *   public portfolio shares, and viral brochure exports.
 */

import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import qrcode from "qrcode-generator";
import { z } from "zod";
import { memberships } from "../drizzle/domain-core";
import {
  portfolioShareTokens,
  teacherLicenseProgress,
  teacherTrackingSheets,
  teacherWeeklyPlans,
  type TeacherLicensePdEntry,
  type TeacherTrackingColumnEntry,
  type TeacherTrackingRowEntry,
  type TeacherWeeklyPlanDayEntry,
} from "../drizzle/pe-sports";
import { portfolios } from "../drizzle/schema";
import {
  formatNumeralString,
  normalizeNumeralMode,
  type NumeralMode,
} from "../shared/arabic-plural";
import {
  assertNonDiagnosticCardText,
  calculateLicenseReadiness,
  CERTIFICATE_PHRASE_BANK_2026,
  computeTrackingRowSummary,
  DEFAULT_TRACKING_COLUMNS,
  extractYouTubeVideoId,
  formatWhatsAppCardMessage,
  getPhraseBankCategoryStats,
  LICENSE_TIER_IDS,
  maskSaudiPhone,
  normalizeYouTubeUrl,
  PHRASE_BANK_CATEGORIES,
  PHRASE_BANK_CATEGORY_IDS,
  PORTFOLIO_SHARE_VIEW_MODES,
  searchPhraseBank,
  type Brochure6ColDocument,
  type PortfolioShareSnapshot,
  type TrackingSheetColumn,
  type TrackingSheetStudentRow,
  type WeeklyPlanDayEntry,
} from "../shared/teacher-toolkit-2026";
import { getVisualThemeById } from "../shared/visual-themes-registry";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";
import { createPublicOutputRateLimiter } from "./public-output-rate-limit";
import { reportFontAssets } from "./work-version-report-assets";

// ─── Rate Limiters (Public Endpoints) ────────────────────────────────────────

function createPortfolioPublicLimiter(maxIpAttempts = 60, maxTokenAttempts = 30) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

function createBrochurePublicLimiter(maxIpAttempts = 15, maxTokenAttempts = 15) {
  return createPublicOutputRateLimiter({
    windowMs: 5 * 60_000,
    maxIpAttempts,
    maxTokenAttempts,
  });
}

let portfolioSharePublicLimiter = createPortfolioPublicLimiter();
let brochureExportPublicLimiter = createBrochurePublicLimiter();

/** Test-only helper to reset/configure public rate limiters deterministically. */
export function resetToolkitRateLimitersForTests(options?: {
  portfolioMaxIp?: number;
  portfolioMaxToken?: number;
  brochureMaxIp?: number;
  brochureMaxToken?: number;
}) {
  portfolioSharePublicLimiter = createPortfolioPublicLimiter(
    options?.portfolioMaxIp ?? 60,
    options?.portfolioMaxToken ?? 30,
  );
  brochureExportPublicLimiter = createBrochurePublicLimiter(
    options?.brochureMaxIp ?? 15,
    options?.brochureMaxToken ?? 15,
  );
}

// ─── Internal Helpers ────────────────────────────────────────────────────────

const UTF8_QR_ENCODER = new TextEncoder();
let cachedBrochureFontCss: string | null = null;

function getEmbeddedBrochureFontCss(): string {
  if (cachedBrochureFontCss !== null) return cachedBrochureFontCss;
  const rules: string[] = [];
  for (const family of ["Cairo", "Tajawal"] as const) {
    const assets = reportFontAssets(family);
    if (!assets) continue;
    rules.push(
      `@font-face { font-family: '${family}'; src: url(data:font/ttf;base64,${assets.regular.toString("base64")}) format('truetype'); font-style: normal; font-weight: 400; }`,
      `@font-face { font-family: '${family}'; src: url(data:font/ttf;base64,${assets.bold.toString("base64")}) format('truetype'); font-style: normal; font-weight: 700; }`,
    );
  }
  cachedBrochureFontCss = rules.join("\n");
  return cachedBrochureFontCss;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "document";
}

function resolveClientIp(req: unknown): string {
  const r = (req ?? {}) as {
    ip?: unknown;
    headers?: Record<string, unknown>;
    socket?: { remoteAddress?: unknown };
  };
  const forwarded = r.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  if (typeof r.ip === "string" && r.ip.trim()) {
    return r.ip.trim();
  }
  if (typeof r.socket?.remoteAddress === "string" && r.socket.remoteAddress.trim()) {
    return r.socket.remoteAddress.trim();
  }
  return "unknown";
}

function resolveBaseOrigin(req: unknown, override?: string): string {
  if (override && /^https?:\/\/[A-Za-z0-9.:-]+$/i.test(override.trim())) {
    return override.trim().replace(/\/+$/, "");
  }
  const r = (req ?? {}) as {
    protocol?: string;
    headers?: Record<string, unknown>;
  };
  const protoHeader = r.headers?.["x-forwarded-proto"];
  const hostHeader = r.headers?.["x-forwarded-host"] ?? r.headers?.host;
  const proto =
    typeof protoHeader === "string" && protoHeader.trim()
      ? protoHeader.split(",")[0]!.trim()
      : r.protocol || "https";
  const host =
    typeof hostHeader === "string" && hostHeader.trim()
      ? hostHeader.split(",")[0]!.trim()
      : "sers.sa";
  return `${proto}://${host}`;
}

export function createToolkitQrSvg(
  payload: string,
  options?: { cellSize?: number; margin?: number; darkColor?: string },
): string {
  (qrcode as unknown as { stringToBytes: (s: string) => number[] }).stringToBytes = (s: string) =>
    Array.from(UTF8_QR_ENCODER.encode(s));
  const code = qrcode(0, "M");
  code.addData(payload, "Byte");
  code.make();
  let svg = code.createSvgTag({
    cellSize: options?.cellSize ?? 3,
    margin: options?.margin ?? 3,
    scalable: true,
  });
  if (options?.darkColor && options.darkColor !== "#000000") {
    svg = svg.replace(/fill="black"/g, `fill="${escapeHtml(options.darkColor)}"`);
  }
  return svg;
}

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

async function assertOptionalOrgMembership(userId: number, organizationId?: number | null) {
  if (!organizationId) return null;
  const db = await requireDb();
  const [membership] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.organizationId, organizationId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);
  if (!membership) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "ليس لديك صلاحية ربط هذا السجل بالمدرسة المحددة.",
    });
  }
  return organizationId;
}

// ─── Validation Schemas ──────────────────────────────────────────────────────

const safeText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(v => !/[<>{}\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v), {
      message: "يحتوي النص على رموز غير مسموح بها.",
    });

const weeklyPlanDaySchema = z
  .object({
    dayKey: safeText(16).pipe(z.string().min(1)),
    dayLabelAr: safeText(32).pipe(z.string().min(1)),
    lessonTitle: safeText(200),
    learningObjectives: safeText(600),
    classActivities: safeText(600),
    homework: safeText(400),
    assessmentMethod: safeText(200).optional(),
    notes: safeText(400).optional(),
  })
  .strict();

export const weeklyPlanSaveInputSchema = z
  .object({
    planId: z.number().int().positive().optional(),
    organizationId: z.number().int().positive().nullable().optional(),
    titleAr: safeText(160).pipe(z.string().min(2, "عنوان الخطة الأسبوعية مطلوب.")),
    subjectAr: safeText(120).pipe(z.string().min(1, "اسم المادة مطلوب.")),
    gradeAr: safeText(80).pipe(z.string().min(1, "الصف الدراسي مطلوب.")),
    sectionAr: safeText(40).nullable().optional(),
    schoolName: safeText(160).nullable().optional(),
    weekNumber: z.number().int().min(1).max(40).default(1),
    academicTerm: safeText(64).nullable().optional(),
    academicYear: safeText(32).nullable().optional(),
    hijriDateRange: safeText(96).nullable().optional(),
    days: z.array(weeklyPlanDaySchema).min(1).max(7),
    generalNotes: safeText(1500).nullable().optional(),
  })
  .strict();

export const weeklyPlanExportPdfInputSchema = z
  .object({
    planId: z.number().int().positive().optional(),
    draft: weeklyPlanSaveInputSchema.omit({ planId: true, organizationId: true }).optional(),
    teacherName: safeText(120).optional(),
    educationDepartment: safeText(120).optional(),
    numeralMode: z.enum(["western", "arabic_indic"]).optional(),
    themeId: z.string().trim().max(48).optional(),
  })
  .strict()
  .refine(v => v.planId !== undefined || v.draft !== undefined, {
    message: "يجب تحديد معرف الخطة المحفوظة أو بيانات الخطة للتصدير.",
  });

const trackingColumnSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/),
    labelAr: safeText(80).pipe(z.string().min(1)),
    maxScore: z.number().positive().max(100),
    category: z.enum(["participation", "homework", "skills", "quiz", "project", "other"]).optional(),
  })
  .strict();

const trackingScoreValueSchema = z.union([
  z.number().min(0).max(100),
  z.literal("absent"),
  z.literal("excused"),
  z.null(),
]);

const trackingRowSchema = z
  .object({
    studentCode: safeText(48).pipe(z.string().min(1)),
    studentName: safeText(120).pipe(z.string().min(1)),
    scores: z.record(z.string().max(32), trackingScoreValueSchema),
    notes: safeText(300).optional(),
  })
  .strict();

export const trackingSheetSaveInputSchema = z
  .object({
    sheetId: z.number().int().positive().optional(),
    organizationId: z.number().int().positive().nullable().optional(),
    titleAr: safeText(160).pipe(z.string().min(2, "عنوان كشف المتابعة مطلوب.")),
    subjectAr: safeText(120).pipe(z.string().min(1, "اسم المادة مطلوب.")),
    gradeAr: safeText(80).pipe(z.string().min(1, "الصف الدراسي مطلوب.")),
    sectionAr: safeText(40).nullable().optional(),
    schoolName: safeText(160).nullable().optional(),
    academicTerm: safeText(64).nullable().optional(),
    academicYear: safeText(32).nullable().optional(),
    columns: z.array(trackingColumnSchema).min(1).max(12),
    rows: z.array(trackingRowSchema).max(120),
    notes: safeText(1500).nullable().optional(),
  })
  .strict();

export const trackingSheetExportPdfInputSchema = z
  .object({
    sheetId: z.number().int().positive().optional(),
    draft: trackingSheetSaveInputSchema.omit({ sheetId: true, organizationId: true }).optional(),
    teacherName: safeText(120).optional(),
    educationDepartment: safeText(120).optional(),
    numeralMode: z.enum(["western", "arabic_indic"]).optional(),
    themeId: z.string().trim().max(48).optional(),
  })
  .strict()
  .refine(v => v.sheetId !== undefined || v.draft !== undefined, {
    message: "يجب تحديد معرف كشف المتابعة أو بيانات الكشف للتصدير.",
  });

const licensePdEntrySchema = z
  .object({
    id: safeText(48).pipe(z.string().min(1)),
    titleAr: safeText(160).pipe(z.string().min(2)),
    providerAr: safeText(120).pipe(z.string().min(1)),
    hours: z.number().positive().max(200),
    domainCode: z.enum(["PL-D1", "PL-D2", "PL-D3"]),
    completedDate: safeText(32),
    certificateRef: safeText(80).optional(),
  })
  .strict();

export const licenseSaveProgressInputSchema = z
  .object({
    licenseTier: z.enum(LICENSE_TIER_IDS),
    specialtyAr: safeText(120).nullable().optional(),
    licenseNumber: safeText(64).nullable().optional(),
    issueDate: safeText(32).nullable().optional(),
    expiryDate: safeText(32).nullable().optional(),
    targetPdHours: z.number().int().min(10).max(300).default(50),
    completedPdHours: z.number().int().min(0).max(1000).optional(),
    generalScore: z.number().int().min(0).max(100).nullable().optional(),
    specialtyScore: z.number().int().min(0).max(100).nullable().optional(),
    completedStandards: z.array(z.string().trim().min(2).max(16)).max(20),
    pdEntries: z.array(licensePdEntrySchema).max(150),
    notes: safeText(1500).nullable().optional(),
  })
  .strict();

const portfolioEvidenceItemSchema = z
  .object({
    id: safeText(48).pipe(z.string().min(1)),
    titleAr: safeText(160).pipe(z.string().min(1)),
    categoryAr: safeText(80).pipe(z.string().min(1)),
    descriptionAr: safeText(600),
    academicYear: safeText(24).optional(),
    dateLabelAr: safeText(48).optional(),
    standardCode: safeText(32).optional(),
    impactMetricAr: safeText(120).optional(),
  })
  .strict();

const portfolioMilestoneSchema = z
  .object({
    id: safeText(48).pipe(z.string().min(1)),
    dateLabelAr: safeText(48).pipe(z.string().min(1)),
    academicYear: safeText(24).optional(),
    titleAr: safeText(160).pipe(z.string().min(1)),
    summaryAr: safeText(400),
  })
  .strict();

const portfolioSnapshotSchema = z
  .object({
    summaryAr: safeText(1000),
    themeId: z.string().trim().max(48).optional(),
    stats: z
      .array(
        z
          .object({
            labelAr: safeText(64).pipe(z.string().min(1)),
            value: safeText(48).pipe(z.string().min(1)),
          })
          .strict(),
      )
      .max(8)
      .default([]),
    highlights: z.array(portfolioEvidenceItemSchema).max(40).default([]),
    milestones: z.array(portfolioMilestoneSchema).max(30).default([]),
  })
  .strict();

export const portfolioShareCreateInputSchema = z
  .object({
    portfolioId: z.number().int().positive().nullable().optional(),
    titleAr: safeText(160).pipe(z.string().min(2, "عنوان ملف الإنجاز مطلوب.")),
    ownerDisplayName: safeText(120).pipe(z.string().min(2, "الاسم الظاهر مطلوب.")),
    ownerRoleAr: safeText(100).nullable().optional(),
    schoolName: safeText(160).nullable().optional(),
    defaultViewMode: z.enum(PORTFOLIO_SHARE_VIEW_MODES).default("executive"),
    isCumulativeMultiYear: z.boolean().default(false),
    academicYears: z.array(safeText(24)).max(10).default(["1448هـ"]),
    youtubeVideoUrl: z.string().trim().max(512).nullable().optional(),
    youtubeVideoTitleAr: safeText(160).nullable().optional(),
    recipientPhone: safeText(32).nullable().optional(),
    expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
    baseOrigin: z.string().trim().max(200).optional(),
    snapshot: portfolioSnapshotSchema,
  })
  .strict();

const brochurePanelSchema = z
  .object({
    panelNumber: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
    ]),
    face: z.enum(["outer", "inner"]),
    slotLabelAr: safeText(80),
    headingAr: safeText(120).pipe(z.string().min(1)),
    bodyAr: safeText(700),
    bullets: z.array(safeText(180)).max(8).default([]),
    highlightBadgeAr: safeText(64).optional(),
  })
  .strict();

export const brochure6ColExportInputSchema = z
  .object({
    brochure: z
      .object({
        titleAr: safeText(160).pipe(z.string().min(2)),
        subtitleAr: safeText(200).optional(),
        schoolName: safeText(160).pipe(z.string().min(1)),
        educationDepartment: safeText(120).optional(),
        academicYear: safeText(32).optional(),
        authorName: safeText(120).optional(),
        themeId: z.string().trim().max(48).optional(),
        numeralMode: z.enum(["western", "arabic_indic"]).optional(),
        qrUrl: z
          .string()
          .trim()
          .max(512)
          .refine(v => !v || /^https?:\/\/[^\s]+$/i.test(v), "رابط QR يجب أن يبدأ بـ https://")
          .optional(),
        qrCaptionAr: safeText(100).optional(),
        panels: z.array(brochurePanelSchema).length(6, "تتكون المطوية من 6 أعمدة بالضبط (3 للوجه الخارجي و3 للوجه الداخلي)."),
      })
      .strict(),
  })
  .strict();

// ─── Independent Commercial/School PDF HTML Builders (ZERO MoE Branding) ─────

export function buildWeeklyPlanPdfHtml(input: {
  titleAr: string;
  subjectAr: string;
  gradeAr: string;
  sectionAr?: string | null;
  schoolName?: string | null;
  weekNumber: number;
  academicTerm?: string | null;
  academicYear?: string | null;
  hijriDateRange?: string | null;
  days: readonly WeeklyPlanDayEntry[];
  generalNotes?: string | null;
  teacherName?: string | null;
  educationDepartment?: string | null;
  numeralMode?: NumeralMode;
  themeId?: string;
}): string {
  const schoolName = (input.schoolName ?? "").trim() || "المدرسة";
  const rows: string[][] = input.days.map(day => [
    day.dayLabelAr || day.dayKey,
    day.lessonTitle || "—",
    day.learningObjectives || "—",
    day.classActivities || "—",
    day.homework || "—",
    day.assessmentMethod || day.notes || "—",
  ]);

  return renderSmartDocumentHtml({
    code: `SERS-WP-W${String(input.weekNumber).padStart(2, "0")}`,
    titleAr: input.titleAr,
    subtitleAr: `الخطة الأسبوعية التعليمية — الأسبوع (${input.weekNumber})`,
    schoolName,
    educationDepartment: input.educationDepartment ?? undefined,
    academicYear: input.academicYear ?? "1448هـ",
    academicTerm: input.academicTerm ?? undefined,
    hijriDate: input.hijriDateRange ?? undefined,
    themeId: input.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: input.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: schoolName,
      subtitleAr: "الخطة الأسبوعية للمعلم — منصة SERS المستقلة",
      linesAr: [
        input.educationDepartment ? `${input.educationDepartment}` : "نموذج خطة أسبوعية للطباعة والمشاركة مع الأسر",
      ],
    },
    metaFields: [
      { label: "المادة الدراسية", value: input.subjectAr },
      { label: "الصف والشعبة", value: input.sectionAr ? `${input.gradeAr} — ${input.sectionAr}` : input.gradeAr },
      { label: "رقم الأسبوع", value: `الأسبوع ${input.weekNumber}` },
      ...(input.hijriDateRange ? [{ label: "الفترة الزمنية", value: input.hijriDateRange }] : []),
      ...(input.teacherName ? [{ label: "معلم/ة المادة", value: input.teacherName }] : []),
    ],
    table: {
      headers: ["اليوم", "عنوان الدرس", "الأهداف التعليمية", "الأنشطة الصفية", "الواجب المنزلي", "التقويم والملاحظات"],
      rows,
      nowrapColumns: [0],
    },
    sections: input.generalNotes?.trim()
      ? [{ title: "ملاحظات وتوجيهات للأسر والطلاب", body: input.generalNotes.trim() }]
      : undefined,
    signers: input.teacherName
      ? [{ roleTitle: "مُعد الخطة", name: input.teacherName }]
      : undefined,
  });
}

export function buildTrackingSheetPdfHtml(input: {
  titleAr: string;
  subjectAr: string;
  gradeAr: string;
  sectionAr?: string | null;
  schoolName?: string | null;
  academicTerm?: string | null;
  academicYear?: string | null;
  columns: readonly TrackingSheetColumn[];
  rows: readonly TrackingSheetStudentRow[];
  notes?: string | null;
  teacherName?: string | null;
  educationDepartment?: string | null;
  numeralMode?: NumeralMode;
  themeId?: string;
}): string {
  const schoolName = (input.schoolName ?? "").trim() || "المدرسة";
  const maxTotal = input.columns.reduce((sum, col) => sum + col.maxScore, 0);

  const headers = [
    "الرمز",
    "الاسم",
    ...input.columns.map(col => `${col.labelAr} (${col.maxScore})`),
    `المجموع (${maxTotal})`,
    "النسبة %",
  ];

  let totalPctSum = 0;
  let totalAbsences = 0;

  const tableRows: string[][] = input.rows.map(row => {
    const summary = computeTrackingRowSummary(row, input.columns);
    totalPctSum += summary.percentage;
    totalAbsences += summary.absentCount;
    const scoreCells = input.columns.map(col => {
      const val = row.scores?.[col.key];
      if (val === "absent") return "غائب";
      if (val === "excused") return "بعذر";
      if (typeof val === "number") return String(val);
      return "—";
    });
    return [
      row.studentCode,
      row.studentName,
      ...scoreCells,
      `${summary.totalEarned} / ${summary.totalPossible}`,
      `${summary.percentage}%`,
    ];
  });

  const avgPct = input.rows.length > 0 ? Math.round((totalPctSum / input.rows.length) * 10) / 10 : 0;

  return renderSmartDocumentHtml({
    code: "SERS-TRK-03",
    titleAr: input.titleAr,
    subtitleAr: "كشف متابعة المشاركة والواجبات والمهارات الصفية",
    schoolName,
    educationDepartment: input.educationDepartment ?? undefined,
    academicYear: input.academicYear ?? "1448هـ",
    academicTerm: input.academicTerm ?? undefined,
    themeId: input.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: input.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: schoolName,
      subtitleAr: "كشف المتابعة الصفية اليومية — منصة SERS المستقلة",
      linesAr: [input.educationDepartment || "توثيق منتظم للمشاركة والواجبات والمهارات"],
    },
    metaFields: [
      { label: "المادة الدراسية", value: input.subjectAr },
      { label: "الصف والشعبة", value: input.sectionAr ? `${input.gradeAr} — ${input.sectionAr}` : input.gradeAr },
      { label: "عدد الطلاب", value: String(input.rows.length) },
      ...(input.teacherName ? [{ label: "معلم/ة المادة", value: input.teacherName }] : []),
    ],
    kpis: [
      { label: "إجمالي الطلاب", value: String(input.rows.length) },
      { label: "متوسط الإتقان", value: `${avgPct}%` },
      { label: "مجموع الدرجات", value: String(maxTotal) },
      { label: "حالات الغياب", value: String(totalAbsences) },
    ],
    table: {
      headers,
      rows: tableRows.length > 0 ? tableRows : [["—", "لا توجد سجلات طلاب بعد", ...input.columns.map(() => "—"), "—", "—"]],
      nowrapColumns: [0, headers.length - 2, headers.length - 1],
    },
    sections: input.notes?.trim()
      ? [{ title: "ملاحظات المعلم", body: input.notes.trim() }]
      : undefined,
    signers: input.teacherName
      ? [{ roleTitle: "معلم/ة المادة", name: input.teacherName }]
      : undefined,
  });
}

export function buildBrochure6ColPdfHtml(brochure: Brochure6ColDocument): string {
  assertNonDiagnosticCardText(
    [
      brochure.titleAr,
      brochure.subtitleAr ?? "",
      brochure.schoolName,
      ...brochure.panels.flatMap(p => [p.headingAr, p.bodyAr, ...p.bullets]),
    ].join(" "),
    "brochure_6col",
  );

  const theme = getVisualThemeById(brochure.themeId ?? "diriyah-emerald");
  const palette = theme.palette;
  const numeralMode = normalizeNumeralMode(brochure.numeralMode);
  const fmt = (raw: string | number) =>
    numeralMode === "arabic_indic"
      ? formatNumeralString(String(raw), "arabic_indic", { smartPreserve: true })
      : String(raw);

  const sortedPanels = [...brochure.panels].sort((a, b) => a.panelNumber - b.panelNumber);
  const outerPanels = sortedPanels.filter(p => p.face === "outer").slice(0, 3);
  const innerPanels = sortedPanels.filter(p => p.face === "inner").slice(0, 3);
  // Ensure 3 panels per face even if caller customized face tags
  const face1 = outerPanels.length === 3 ? outerPanels : sortedPanels.slice(0, 3);
  const face2 = innerPanels.length === 3 ? innerPanels : sortedPanels.slice(3, 6);

  const qrSvg = brochure.qrUrl
    ? createToolkitQrSvg(brochure.qrUrl, { cellSize: 3, margin: 2, darkColor: palette.primaryDark })
    : "";

  const renderPanel = (panel: Brochure6ColDocument["panels"][number], idx: number) => {
    const isCover = panel.panelNumber === 1;
    const isBack = panel.panelNumber === 2;
    const bulletsHtml =
      panel.bullets.length > 0
        ? `<ul class="br-bullets">${panel.bullets
            .map(b => `<li>${escapeHtml(fmt(b))}</li>`)
            .join("")}</ul>`
        : "";

    return `<section class="br-panel ${isCover ? "br-panel-cover" : ""}" data-panel="${panel.panelNumber}">
      <div class="br-panel-top">
        <span class="br-slot-chip">${escapeHtml(fmt(panel.slotLabelAr || `العمود ${panel.panelNumber}`))}</span>
        ${
          panel.highlightBadgeAr
            ? `<span class="br-highlight-chip">${escapeHtml(fmt(panel.highlightBadgeAr))}</span>`
            : ""
        }
      </div>
      ${
        isCover
          ? `<div class="br-cover-brand" data-sers-header-mode="commercial">
              <div class="br-crest" aria-hidden="true">SERS</div>
              <div class="br-school-name">${escapeHtml(fmt(brochure.schoolName))}</div>
              ${
                brochure.educationDepartment
                  ? `<div class="br-school-dept">${escapeHtml(fmt(brochure.educationDepartment))}</div>`
                  : ""
              }
            </div>`
          : ""
      }
      <h2 class="br-heading">${escapeHtml(fmt(panel.headingAr))}</h2>
      <p class="br-body">${escapeHtml(fmt(panel.bodyAr))}</p>
      ${bulletsHtml}
      ${
        isBack && qrSvg
          ? `<div class="br-qr-box">
              <div class="br-qr-svg">${qrSvg}</div>
              <div class="br-qr-caption">${escapeHtml(fmt(brochure.qrCaptionAr || "امسح الرمز للوصول السريع"))}</div>
            </div>`
          : ""
      }
      <div class="br-panel-footer">
        <span>${escapeHtml(fmt(brochure.schoolName))}</span>
        <span>${escapeHtml(fmt(brochure.academicYear || "1448هـ"))} · ${escapeHtml(fmt(idx + 1))}/3</span>
      </div>
    </section>`;
  };

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(fmt(brochure.titleAr))}</title>
  <style>
    ${getEmbeddedBrochureFontCss()}
    @page { size: A4 landscape; margin: 8mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: 'Cairo', 'Tajawal', sans-serif;
      color: #0f172a;
      background: #ffffff;
      direction: rtl;
    }
    .br-page {
      width: 100%;
      height: 192mm;
      display: flex;
      flex-direction: column;
      page-break-after: always;
      border: 1.5px solid ${palette.border};
      border-radius: 10px;
      overflow: hidden;
      background: #ffffff;
    }
    .br-page:last-child {
      page-break-after: auto;
    }
    .br-page-strip {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 5px 14px;
      background: ${palette.primaryDark};
      color: #ffffff;
      font-size: 10.5px;
      border-bottom: 2.5px solid ${palette.accent};
    }
    .br-grid {
      flex: 1;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      height: 100%;
    }
    .br-panel {
      display: flex;
      flex-direction: column;
      padding: 14px 15px 10px;
      border-left: 1.5px dashed ${palette.accent};
      background: #ffffff;
    }
    .br-panel:last-child {
      border-left: none;
    }
    .br-panel-cover {
      background: linear-gradient(180deg, ${palette.surfaceMuted} 0%, #ffffff 65%);
    }
    .br-panel-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      margin-bottom: 10px;
    }
    .br-slot-chip {
      font-size: 9.5px;
      font-weight: 700;
      color: ${palette.primary};
      background: ${palette.surfaceMuted};
      border: 1px solid ${palette.border};
      border-radius: 999px;
      padding: 2px 8px;
    }
    .br-highlight-chip {
      font-size: 9.5px;
      font-weight: 700;
      color: ${palette.onAccent};
      background: ${palette.accent};
      border-radius: 999px;
      padding: 2px 8px;
    }
    .br-cover-brand {
      text-align: center;
      padding: 10px 8px;
      margin-bottom: 10px;
      border: 1.5px solid ${palette.accent};
      border-radius: 10px;
      background: #ffffff;
    }
    .br-crest {
      display: inline-block;
      background: ${palette.primaryDark};
      color: ${palette.accent};
      font-weight: 700;
      font-size: 11px;
      letter-spacing: 1px;
      padding: 3px 12px;
      border-radius: 6px;
      margin-bottom: 5px;
    }
    .br-school-name {
      font-size: 13px;
      font-weight: 700;
      color: ${palette.primaryDark};
    }
    .br-school-dept {
      font-size: 10px;
      color: #475569;
      margin-top: 2px;
    }
    .br-heading {
      margin: 0 0 8px;
      font-size: 15px;
      font-weight: 700;
      color: ${palette.primaryDark};
      border-bottom: 2px solid ${palette.accent};
      padding-bottom: 5px;
      line-height: 1.4;
    }
    .br-body {
      margin: 0 0 10px;
      font-size: 11.5px;
      line-height: 1.75;
      color: #1e293b;
    }
    .br-bullets {
      margin: 0 0 10px;
      padding: 0 18px 0 0;
      font-size: 11px;
      line-height: 1.7;
      color: #334155;
    }
    .br-bullets li {
      margin-bottom: 4px;
    }
    .br-qr-box {
      margin-top: 8px;
      text-align: center;
      padding: 8px;
      border: 1px solid ${palette.border};
      border-radius: 8px;
      background: ${palette.surfaceMuted};
    }
    .br-qr-svg svg {
      width: 78px;
      height: 78px;
      display: inline-block;
    }
    .br-qr-caption {
      font-size: 9.5px;
      font-weight: 700;
      color: ${palette.primaryDark};
      margin-top: 4px;
    }
    .br-panel-footer {
      margin-top: auto;
      padding-top: 8px;
      border-top: 1px solid ${palette.border};
      display: flex;
      justify-content: space-between;
      font-size: 9px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <article class="br-page" data-face="outer" data-sers-header-mode="commercial">
    <div class="br-page-strip">
      <span>${escapeHtml(fmt(brochure.titleAr))} — الوجه الخارجي (الأعمدة 1–3)</span>
      <span>مطوية 6 أعمدة للطباعة على الوجهين · منصة SERS المستقلة</span>
    </div>
    <div class="br-grid">
      ${face1.map((p, idx) => renderPanel(p, idx)).join("")}
    </div>
  </article>
  <article class="br-page" data-face="inner" data-sers-header-mode="commercial">
    <div class="br-page-strip">
      <span>${escapeHtml(fmt(brochure.titleAr))} — الوجه الداخلي (الأعمدة 4–6)</span>
      <span>${escapeHtml(fmt(brochure.schoolName))}${brochure.authorName ? ` · إعداد: ${escapeHtml(fmt(brochure.authorName))}` : ""}</span>
    </div>
    <div class="br-grid">
      ${face2.map((p, idx) => renderPanel(p, idx)).join("")}
    </div>
  </article>
</body>
</html>`;
}

// ─── Router Definition ───────────────────────────────────────────────────────

export const teacherToolkitRouter = router({
  // ── 1. Weekly Plans (`M-02`) ───────────────────────────────────────────────
  weeklyPlans: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const items = await db
        .select()
        .from(teacherWeeklyPlans)
        .where(eq(teacherWeeklyPlans.userId, ctx.user.id))
        .orderBy(desc(teacherWeeklyPlans.updatedAt), desc(teacherWeeklyPlans.id))
        .limit(100);
      return { items };
    }),

    save: protectedProcedure
      .input(weeklyPlanSaveInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const safeOrgId = await assertOptionalOrgMembership(ctx.user.id, input.organizationId);
        const daysJson: TeacherWeeklyPlanDayEntry[] = input.days.map(d => ({
          dayKey: d.dayKey,
          dayLabelAr: d.dayLabelAr,
          lessonTitle: d.lessonTitle,
          learningObjectives: d.learningObjectives,
          classActivities: d.classActivities,
          homework: d.homework,
          assessmentMethod: d.assessmentMethod,
          notes: d.notes,
        }));

        if (input.planId) {
          const [existing] = await db
            .select()
            .from(teacherWeeklyPlans)
            .where(
              and(
                eq(teacherWeeklyPlans.id, input.planId),
                eq(teacherWeeklyPlans.userId, ctx.user.id),
              ),
            )
            .limit(1);
          if (!existing) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "الخطة الأسبوعية غير موجودة.",
            });
          }

          await db
            .update(teacherWeeklyPlans)
            .set({
              organizationId: safeOrgId,
              titleAr: input.titleAr,
              subjectAr: input.subjectAr,
              gradeAr: input.gradeAr,
              sectionAr: input.sectionAr ?? null,
              schoolName: input.schoolName ?? null,
              weekNumber: input.weekNumber,
              academicTerm: input.academicTerm ?? null,
              academicYear: input.academicYear ?? null,
              hijriDateRange: input.hijriDateRange ?? null,
              daysJson,
              generalNotes: input.generalNotes ?? null,
            })
            .where(
              and(
                eq(teacherWeeklyPlans.id, input.planId),
                eq(teacherWeeklyPlans.userId, ctx.user.id),
              ),
            );

          const [updated] = await db
            .select()
            .from(teacherWeeklyPlans)
            .where(eq(teacherWeeklyPlans.id, input.planId))
            .limit(1);
          return { item: updated! };
        }

        const [inserted] = await db
          .insert(teacherWeeklyPlans)
          .values({
            userId: ctx.user.id,
            organizationId: safeOrgId,
            titleAr: input.titleAr,
            subjectAr: input.subjectAr,
            gradeAr: input.gradeAr,
            sectionAr: input.sectionAr ?? null,
            schoolName: input.schoolName ?? null,
            weekNumber: input.weekNumber,
            academicTerm: input.academicTerm ?? null,
            academicYear: input.academicYear ?? null,
            hijriDateRange: input.hijriDateRange ?? null,
            daysJson,
            generalNotes: input.generalNotes ?? null,
          })
          .$returningId();

        const [created] = await db
          .select()
          .from(teacherWeeklyPlans)
          .where(eq(teacherWeeklyPlans.id, inserted!.id))
          .limit(1);
        return { item: created! };
      }),

    delete: protectedProcedure
      .input(z.object({ planId: z.number().int().positive() }).strict())
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const [existing] = await db
          .select({ id: teacherWeeklyPlans.id })
          .from(teacherWeeklyPlans)
          .where(
            and(
              eq(teacherWeeklyPlans.id, input.planId),
              eq(teacherWeeklyPlans.userId, ctx.user.id),
            ),
          )
          .limit(1);
        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الخطة الأسبوعية غير موجودة.",
          });
        }
        await db
          .delete(teacherWeeklyPlans)
          .where(
            and(
              eq(teacherWeeklyPlans.id, input.planId),
              eq(teacherWeeklyPlans.userId, ctx.user.id),
            ),
          );
        return { deleted: true as const, planId: input.planId };
      }),

    exportPdf: protectedProcedure
      .input(weeklyPlanExportPdfInputSchema)
      .mutation(async ({ ctx, input }) => {
        let planData: {
          titleAr: string;
          subjectAr: string;
          gradeAr: string;
          sectionAr?: string | null;
          schoolName?: string | null;
          weekNumber: number;
          academicTerm?: string | null;
          academicYear?: string | null;
          hijriDateRange?: string | null;
          days: WeeklyPlanDayEntry[];
          generalNotes?: string | null;
        };

        if (input.planId) {
          const db = await requireDb();
          const [row] = await db
            .select()
            .from(teacherWeeklyPlans)
            .where(
              and(
                eq(teacherWeeklyPlans.id, input.planId),
                eq(teacherWeeklyPlans.userId, ctx.user.id),
              ),
            )
            .limit(1);
          if (!row) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "الخطة الأسبوعية غير موجودة.",
            });
          }
          planData = {
            titleAr: row.titleAr,
            subjectAr: row.subjectAr,
            gradeAr: row.gradeAr,
            sectionAr: row.sectionAr,
            schoolName: row.schoolName,
            weekNumber: row.weekNumber,
            academicTerm: row.academicTerm,
            academicYear: row.academicYear,
            hijriDateRange: row.hijriDateRange,
            days: row.daysJson,
            generalNotes: row.generalNotes,
          };
        } else {
          planData = {
            ...input.draft!,
            days: input.draft!.days,
          };
        }

        const html = buildWeeklyPlanPdfHtml({
          ...planData,
          teacherName: input.teacherName ?? ctx.user.name ?? undefined,
          educationDepartment: input.educationDepartment,
          numeralMode: input.numeralMode,
          themeId: input.themeId,
        });

        const pdfBuffer = await renderHtmlToPdf(html, {
          embedOnlyFonts: true,
          format: "A4",
          printBackground: true,
          numeralMode: input.numeralMode,
          themeId: input.themeId ?? "diriyah-emerald",
        });

        const filename = `weekly-plan-w${planData.weekNumber}-${sanitizeFilenameSegment(planData.subjectAr)}.pdf`;
        return {
          pdfBase64: pdfBuffer.toString("base64"),
          filename,
          mimeType: "application/pdf" as const,
          bytes: pdfBuffer.byteLength,
        };
      }),
  }),

  // ── 2. Tracking Sheets (`M-03`) ────────────────────────────────────────────
  trackingSheets: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const items = await db
        .select()
        .from(teacherTrackingSheets)
        .where(eq(teacherTrackingSheets.userId, ctx.user.id))
        .orderBy(desc(teacherTrackingSheets.updatedAt), desc(teacherTrackingSheets.id))
        .limit(100);
      return { items };
    }),

    save: protectedProcedure
      .input(trackingSheetSaveInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const safeOrgId = await assertOptionalOrgMembership(ctx.user.id, input.organizationId);

        // Validate score values against column maxScore
        const maxByKey = new Map(input.columns.map(c => [c.key, c.maxScore]));
        for (const row of input.rows) {
          for (const [colKey, val] of Object.entries(row.scores)) {
            const max = maxByKey.get(colKey);
            if (max !== undefined && typeof val === "number" && (val < 0 || val > max)) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `درجة الطالب (${row.studentName}) في العمود (${colKey}) تتجاوز الحد الأقصى (${max}).`,
              });
            }
          }
        }

        const columnsJson: TeacherTrackingColumnEntry[] = input.columns.map(c => ({
          key: c.key,
          labelAr: c.labelAr,
          maxScore: c.maxScore,
          category: c.category,
        }));
        const rowsJson: TeacherTrackingRowEntry[] = input.rows.map(r => ({
          studentCode: r.studentCode,
          studentName: r.studentName,
          scores: r.scores,
          notes: r.notes,
        }));

        if (input.sheetId) {
          const [existing] = await db
            .select()
            .from(teacherTrackingSheets)
            .where(
              and(
                eq(teacherTrackingSheets.id, input.sheetId),
                eq(teacherTrackingSheets.userId, ctx.user.id),
              ),
            )
            .limit(1);
          if (!existing) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "كشف المتابعة غير موجود.",
            });
          }

          await db
            .update(teacherTrackingSheets)
            .set({
              organizationId: safeOrgId,
              titleAr: input.titleAr,
              subjectAr: input.subjectAr,
              gradeAr: input.gradeAr,
              sectionAr: input.sectionAr ?? null,
              schoolName: input.schoolName ?? null,
              academicTerm: input.academicTerm ?? null,
              academicYear: input.academicYear ?? null,
              columnsJson,
              rowsJson,
              notes: input.notes ?? null,
            })
            .where(
              and(
                eq(teacherTrackingSheets.id, input.sheetId),
                eq(teacherTrackingSheets.userId, ctx.user.id),
              ),
            );

          const [updated] = await db
            .select()
            .from(teacherTrackingSheets)
            .where(eq(teacherTrackingSheets.id, input.sheetId))
            .limit(1);
          return { item: updated! };
        }

        const [inserted] = await db
          .insert(teacherTrackingSheets)
          .values({
            userId: ctx.user.id,
            organizationId: safeOrgId,
            titleAr: input.titleAr,
            subjectAr: input.subjectAr,
            gradeAr: input.gradeAr,
            sectionAr: input.sectionAr ?? null,
            schoolName: input.schoolName ?? null,
            academicTerm: input.academicTerm ?? null,
            academicYear: input.academicYear ?? null,
            columnsJson,
            rowsJson,
            notes: input.notes ?? null,
          })
          .$returningId();

        const [created] = await db
          .select()
          .from(teacherTrackingSheets)
          .where(eq(teacherTrackingSheets.id, inserted!.id))
          .limit(1);
        return { item: created! };
      }),

    delete: protectedProcedure
      .input(z.object({ sheetId: z.number().int().positive() }).strict())
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const [existing] = await db
          .select({ id: teacherTrackingSheets.id })
          .from(teacherTrackingSheets)
          .where(
            and(
              eq(teacherTrackingSheets.id, input.sheetId),
              eq(teacherTrackingSheets.userId, ctx.user.id),
            ),
          )
          .limit(1);
        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "كشف المتابعة غير موجود.",
          });
        }
        await db
          .delete(teacherTrackingSheets)
          .where(
            and(
              eq(teacherTrackingSheets.id, input.sheetId),
              eq(teacherTrackingSheets.userId, ctx.user.id),
            ),
          );
        return { deleted: true as const, sheetId: input.sheetId };
      }),

    exportPdf: protectedProcedure
      .input(trackingSheetExportPdfInputSchema)
      .mutation(async ({ ctx, input }) => {
        let sheetData: {
          titleAr: string;
          subjectAr: string;
          gradeAr: string;
          sectionAr?: string | null;
          schoolName?: string | null;
          academicTerm?: string | null;
          academicYear?: string | null;
          columns: TrackingSheetColumn[];
          rows: TrackingSheetStudentRow[];
          notes?: string | null;
        };

        if (input.sheetId) {
          const db = await requireDb();
          const [row] = await db
            .select()
            .from(teacherTrackingSheets)
            .where(
              and(
                eq(teacherTrackingSheets.id, input.sheetId),
                eq(teacherTrackingSheets.userId, ctx.user.id),
              ),
            )
            .limit(1);
          if (!row) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "كشف المتابعة غير موجود.",
            });
          }
          sheetData = {
            titleAr: row.titleAr,
            subjectAr: row.subjectAr,
            gradeAr: row.gradeAr,
            sectionAr: row.sectionAr,
            schoolName: row.schoolName,
            academicTerm: row.academicTerm,
            academicYear: row.academicYear,
            columns: (row.columnsJson as TrackingSheetColumn[]) ?? [...DEFAULT_TRACKING_COLUMNS],
            rows: row.rowsJson,
            notes: row.notes,
          };
        } else {
          sheetData = {
            ...input.draft!,
            columns: input.draft!.columns,
            rows: input.draft!.rows,
          };
        }

        const html = buildTrackingSheetPdfHtml({
          ...sheetData,
          teacherName: input.teacherName ?? ctx.user.name ?? undefined,
          educationDepartment: input.educationDepartment,
          numeralMode: input.numeralMode,
          themeId: input.themeId,
        });

        const pdfBuffer = await renderHtmlToPdf(html, {
          embedOnlyFonts: true,
          format: "A4",
          printBackground: true,
          numeralMode: input.numeralMode,
          themeId: input.themeId ?? "diriyah-emerald",
        });

        const filename = `tracking-sheet-${sanitizeFilenameSegment(sheetData.subjectAr)}.pdf`;
        return {
          pdfBase64: pdfBuffer.toString("base64"),
          filename,
          mimeType: "application/pdf" as const,
          bytes: pdfBuffer.byteLength,
        };
      }),
  }),

  // ── 3. Saudi Professional License (`M-13`) ─────────────────────────────────
  license: router({
    getProgress: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const [row] = await db
        .select()
        .from(teacherLicenseProgress)
        .where(eq(teacherLicenseProgress.userId, ctx.user.id))
        .limit(1);

      const progress = row
        ? {
            id: row.id,
            licenseTier: row.licenseTier,
            specialtyAr: row.specialtyAr ?? "",
            licenseNumber: row.licenseNumber ?? "",
            issueDate: row.issueDate ?? "",
            expiryDate: row.expiryDate ?? "",
            targetPdHours: row.targetPdHours,
            completedPdHours: row.completedPdHours,
            generalScore: row.generalScore,
            specialtyScore: row.specialtyScore,
            completedStandards: row.completedStandardsJson ?? [],
            pdEntries: row.pdEntriesJson ?? [],
            notes: row.notes ?? "",
            updatedAt: row.updatedAt,
          }
        : {
            id: null,
            licenseTier: "practitioner" as const,
            specialtyAr: "",
            licenseNumber: "",
            issueDate: "",
            expiryDate: "",
            targetPdHours: 50,
            completedPdHours: 0,
            generalScore: null,
            specialtyScore: null,
            completedStandards: [] as string[],
            pdEntries: [] as TeacherLicensePdEntry[],
            notes: "",
            updatedAt: null,
          };

      const readiness = calculateLicenseReadiness({
        licenseTier: progress.licenseTier,
        targetPdHours: progress.targetPdHours,
        completedPdHours: progress.completedPdHours,
        generalScore: progress.generalScore,
        specialtyScore: progress.specialtyScore,
        completedStandards: progress.completedStandards,
        pdEntries: progress.pdEntries,
        expiryDate: progress.expiryDate || null,
      });

      return { progress, readiness };
    }),

    saveProgress: protectedProcedure
      .input(licenseSaveProgressInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const summedHours = Math.round(
          input.pdEntries.reduce((sum, e) => sum + e.hours, 0),
        );
        const completedPdHours = Math.max(input.completedPdHours ?? 0, summedHours);

        const [existing] = await db
          .select({ id: teacherLicenseProgress.id })
          .from(teacherLicenseProgress)
          .where(eq(teacherLicenseProgress.userId, ctx.user.id))
          .limit(1);

        if (existing) {
          await db
            .update(teacherLicenseProgress)
            .set({
              licenseTier: input.licenseTier,
              specialtyAr: input.specialtyAr ?? null,
              licenseNumber: input.licenseNumber ?? null,
              issueDate: input.issueDate ?? null,
              expiryDate: input.expiryDate ?? null,
              targetPdHours: input.targetPdHours,
              completedPdHours,
              generalScore: input.generalScore ?? null,
              specialtyScore: input.specialtyScore ?? null,
              completedStandardsJson: input.completedStandards,
              pdEntriesJson: input.pdEntries,
              notes: input.notes ?? null,
            })
            .where(eq(teacherLicenseProgress.userId, ctx.user.id));
        } else {
          await db.insert(teacherLicenseProgress).values({
            userId: ctx.user.id,
            licenseTier: input.licenseTier,
            specialtyAr: input.specialtyAr ?? null,
            licenseNumber: input.licenseNumber ?? null,
            issueDate: input.issueDate ?? null,
            expiryDate: input.expiryDate ?? null,
            targetPdHours: input.targetPdHours,
            completedPdHours,
            generalScore: input.generalScore ?? null,
            specialtyScore: input.specialtyScore ?? null,
            completedStandardsJson: input.completedStandards,
            pdEntriesJson: input.pdEntries,
            notes: input.notes ?? null,
          });
        }

        const [saved] = await db
          .select()
          .from(teacherLicenseProgress)
          .where(eq(teacherLicenseProgress.userId, ctx.user.id))
          .limit(1);

        const progress = {
          id: saved!.id,
          licenseTier: saved!.licenseTier,
          specialtyAr: saved!.specialtyAr ?? "",
          licenseNumber: saved!.licenseNumber ?? "",
          issueDate: saved!.issueDate ?? "",
          expiryDate: saved!.expiryDate ?? "",
          targetPdHours: saved!.targetPdHours,
          completedPdHours: saved!.completedPdHours,
          generalScore: saved!.generalScore,
          specialtyScore: saved!.specialtyScore,
          completedStandards: saved!.completedStandardsJson ?? [],
          pdEntries: saved!.pdEntriesJson ?? [],
          notes: saved!.notes ?? "",
          updatedAt: saved!.updatedAt,
        };

        const readiness = calculateLicenseReadiness({
          licenseTier: progress.licenseTier,
          targetPdHours: progress.targetPdHours,
          completedPdHours: progress.completedPdHours,
          generalScore: progress.generalScore,
          specialtyScore: progress.specialtyScore,
          completedStandards: progress.completedStandards,
          pdEntries: progress.pdEntries,
          expiryDate: progress.expiryDate || null,
        });

        return { progress, readiness };
      }),
  }),

  // ── 4. Phrase Bank (`C-01` + `C-03`) ───────────────────────────────────────
  phraseBank: router({
    list: publicProcedure
      .input(
        z
          .object({
            category: z.union([z.literal("all"), z.enum(PHRASE_BANK_CATEGORY_IDS)]).optional(),
            query: z.string().trim().max(120).optional(),
            audience: z.enum(["all", "student", "teacher", "parent", "general"]).optional(),
            limit: z.number().int().min(1).max(200).optional(),
          })
          .strict()
          .optional(),
      )
      .query(({ input }) => {
        const items = searchPhraseBank({
          category: input?.category ?? "all",
          query: input?.query,
          audience: input?.audience ?? "all",
          limit: input?.limit ?? 200,
        });
        return {
          items,
          totalCount: CERTIFICATE_PHRASE_BANK_2026.length,
          categories: PHRASE_BANK_CATEGORIES,
          stats: getPhraseBankCategoryStats(),
        };
      }),
  }),

  // ── 5. Dynamic QR Portfolio Share (`C-02` / `KS-03` / `C-08`) ──────────────
  portfolioShare: router({
    create: protectedProcedure
      .input(portfolioShareCreateInputSchema)
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();

        // Ownership check if linked to an existing portfolio
        if (input.portfolioId) {
          const [ownedPortfolio] = await db
            .select({ id: portfolios.id })
            .from(portfolios)
            .where(
              and(
                eq(portfolios.id, input.portfolioId),
                eq(portfolios.userId, ctx.user.id),
              ),
            )
            .limit(1);
          if (!ownedPortfolio) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "ملف الإنجاز المحدد غير موجود.",
            });
          }
        }

        // Validate optional YouTube URL
        let normalizedYoutube: string | null = null;
        if (input.youtubeVideoUrl && input.youtubeVideoUrl.trim()) {
          normalizedYoutube = normalizeYouTubeUrl(input.youtubeVideoUrl);
          if (!normalizedYoutube) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "رابط فيديو YouTube غير صالح — يرجى إدخال رابط YouTube صحيح.",
            });
          }
        }

        // PDPL non-diagnostic check across public snapshot
        try {
          assertNonDiagnosticCardText(
            [
              input.titleAr,
              input.snapshot.summaryAr,
              ...input.snapshot.highlights.map(h => `${h.titleAr} ${h.descriptionAr}`),
              ...input.snapshot.milestones.map(m => `${m.titleAr} ${m.summaryAr}`),
            ].join(" "),
            "portfolio_share",
          );
        } catch (err) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: err instanceof Error ? err.message : "محتوى غير مسموح في المشاركة العامة.",
          });
        }

        const shareToken = randomBytes(24).toString("base64url");
        const sharePath = `/p/portfolio/${shareToken}`;
        const origin = resolveBaseOrigin(ctx.req, input.baseOrigin);
        const fullShareUrl = `${origin}${sharePath}`;
        const recipientPhoneMasked = maskSaudiPhone(input.recipientPhone);

        const expiresAt = input.expiresInDays
          ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
          : null;

        const [inserted] = await db
          .insert(portfolioShareTokens)
          .values({
            userId: ctx.user.id,
            portfolioId: input.portfolioId ?? null,
            shareToken,
            titleAr: input.titleAr,
            ownerDisplayName: input.ownerDisplayName,
            ownerRoleAr: input.ownerRoleAr ?? null,
            schoolName: input.schoolName ?? null,
            defaultViewMode: input.defaultViewMode,
            isCumulativeMultiYear: input.isCumulativeMultiYear,
            academicYearsJson:
              input.academicYears.length > 0 ? input.academicYears : ["1448هـ"],
            youtubeVideoUrl: normalizedYoutube,
            youtubeVideoTitleAr: input.youtubeVideoTitleAr ?? null,
            recipientPhoneMasked,
            snapshotJson: input.snapshot as unknown as Record<string, unknown>,
            qrScanCount: 0,
            isRevoked: false,
            expiresAt,
          })
          .$returningId();

        const [created] = await db
          .select()
          .from(portfolioShareTokens)
          .where(eq(portfolioShareTokens.id, inserted!.id))
          .limit(1);

        const waCard = formatWhatsAppCardMessage({
          templateId: "portfolio_share",
          recipientName: "",
          schoolName: input.schoolName ?? undefined,
          senderName: input.ownerDisplayName,
          senderRoleAr: input.ownerRoleAr ?? undefined,
          customMessageAr: `يسعدني مشاركة «${input.titleAr}» للاطلاع على الشواهد والمنجزات التربوية عبر الرابط الديناميكي التالي:`,
          shareLinkUrl: fullShareUrl,
          phoneNumber: input.recipientPhone ?? undefined,
        });

        const qrSvg = createToolkitQrSvg(fullShareUrl, {
          cellSize: 3,
          margin: 3,
          darkColor: "#063330",
        });

        return {
          item: {
            ...created!,
            sharePath,
          },
          sharePath,
          fullShareUrl,
          whatsappShareUrl: waCard.shareUrl,
          qrSvg,
        };
      }),

    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const rows = await db
        .select()
        .from(portfolioShareTokens)
        .where(eq(portfolioShareTokens.userId, ctx.user.id))
        .orderBy(desc(portfolioShareTokens.createdAt), desc(portfolioShareTokens.id))
        .limit(50);

      return {
        items: rows.map(row => ({
          id: row.id,
          portfolioId: row.portfolioId,
          shareToken: row.shareToken,
          sharePath: `/p/portfolio/${row.shareToken}`,
          titleAr: row.titleAr,
          ownerDisplayName: row.ownerDisplayName,
          ownerRoleAr: row.ownerRoleAr,
          schoolName: row.schoolName,
          defaultViewMode: row.defaultViewMode,
          isCumulativeMultiYear: row.isCumulativeMultiYear,
          academicYears: row.academicYearsJson ?? [],
          youtubeVideoUrl: row.youtubeVideoUrl,
          youtubeVideoTitleAr: row.youtubeVideoTitleAr,
          recipientPhoneMasked: row.recipientPhoneMasked,
          qrScanCount: row.qrScanCount,
          lastScannedAt: row.lastScannedAt,
          isRevoked: row.isRevoked,
          revokedAt: row.revokedAt,
          expiresAt: row.expiresAt,
          createdAt: row.createdAt,
        })),
      };
    }),

    revoke: protectedProcedure
      .input(z.object({ shareId: z.number().int().positive() }).strict())
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const [existing] = await db
          .select({ id: portfolioShareTokens.id })
          .from(portfolioShareTokens)
          .where(
            and(
              eq(portfolioShareTokens.id, input.shareId),
              eq(portfolioShareTokens.userId, ctx.user.id),
            ),
          )
          .limit(1);
        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "رابط المشاركة غير موجود.",
          });
        }

        await db
          .update(portfolioShareTokens)
          .set({
            isRevoked: true,
            revokedAt: new Date(),
          })
          .where(
            and(
              eq(portfolioShareTokens.id, input.shareId),
              eq(portfolioShareTokens.userId, ctx.user.id),
            ),
          );

        return { revoked: true as const, shareId: input.shareId };
      }),

    getPublic: publicProcedure
      .input(
        z
          .object({
            token: z
              .string()
              .trim()
              .min(16)
              .max(96)
              .regex(/^[A-Za-z0-9_-]+$/, "رمز المشاركة غير صالح."),
          })
          .strict(),
      )
      .query(async ({ ctx, input }) => {
        const ip = resolveClientIp(ctx.req);
        if (!portfolioSharePublicLimiter.allow(ip, input.token)) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "تم تجاوز الحد المسموح للوصول العام مؤقتًا — يرجى المحاولة بعد دقائق.",
          });
        }

        const db = await requireDb();
        const now = new Date();

        // Atomic increment ONLY when active and not expired
        await db
          .update(portfolioShareTokens)
          .set({
            qrScanCount: sql`${portfolioShareTokens.qrScanCount} + 1`,
            lastScannedAt: now,
          })
          .where(
            and(
              eq(portfolioShareTokens.shareToken, input.token),
              eq(portfolioShareTokens.isRevoked, false),
              or(isNull(portfolioShareTokens.expiresAt), gt(portfolioShareTokens.expiresAt, now)),
            ),
          );

        const [row] = await db
          .select()
          .from(portfolioShareTokens)
          .where(
            and(
              eq(portfolioShareTokens.shareToken, input.token),
              eq(portfolioShareTokens.isRevoked, false),
              or(isNull(portfolioShareTokens.expiresAt), gt(portfolioShareTokens.expiresAt, now)),
            ),
          )
          .limit(1);

        if (!row) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "رابط ملف الإنجاز غير صالح أو تم إلغاؤه أو انتهت صلاحيته.",
          });
        }

        const snapshot = (row.snapshotJson ?? {}) as unknown as PortfolioShareSnapshot;
        return {
          share: {
            titleAr: row.titleAr,
            ownerDisplayName: row.ownerDisplayName,
            ownerRoleAr: row.ownerRoleAr,
            schoolName: row.schoolName,
            defaultViewMode: row.defaultViewMode,
            isCumulativeMultiYear: row.isCumulativeMultiYear,
            academicYears: row.academicYearsJson ?? [],
            youtubeVideoUrl: row.youtubeVideoUrl,
            youtubeVideoId: extractYouTubeVideoId(row.youtubeVideoUrl),
            youtubeVideoTitleAr: row.youtubeVideoTitleAr,
            snapshot: {
              summaryAr: snapshot.summaryAr ?? "",
              themeId: snapshot.themeId ?? "diriyah-emerald",
              stats: Array.isArray(snapshot.stats) ? snapshot.stats : [],
              highlights: Array.isArray(snapshot.highlights) ? snapshot.highlights : [],
              milestones: Array.isArray(snapshot.milestones) ? snapshot.milestones : [],
            },
            qrScanCount: row.qrScanCount,
            lastScannedAt: row.lastScannedAt,
            createdAt: row.createdAt,
          },
        };
      }),
  }),

  // ── 6. Free Viral Tools (`KS-11`) ──────────────────────────────────────────
  viralTools: router({
    exportBrochure6ColPdf: publicProcedure
      .input(brochure6ColExportInputSchema)
      .mutation(async ({ ctx, input }) => {
        const ip = resolveClientIp(ctx.req);
        if (!brochureExportPublicLimiter.allow(ip, "brochure_6col_pdf")) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "تم تجاوز الحد المؤقت لتصدير المطويات — يرجى المحاولة بعد دقائق.",
          });
        }

        let html: string;
        try {
          html = buildBrochure6ColPdfHtml(input.brochure);
        } catch (err) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: err instanceof Error ? err.message : "تعذّر إنشاء محتوى المطوية.",
          });
        }

        const pdfBuffer = await renderHtmlToPdf(html, {
          embedOnlyFonts: true,
          landscape: true,
          format: "A4",
          printBackground: true,
          margin: { top: "8mm", right: "8mm", bottom: "8mm", left: "8mm" },
          numeralMode: input.brochure.numeralMode,
          themeId: input.brochure.themeId ?? "diriyah-emerald",
        });

        const filename = `sers-brochure-6col-${sanitizeFilenameSegment(input.brochure.titleAr)}.pdf`;
        return {
          pdfBase64: pdfBuffer.toString("base64"),
          filename,
          mimeType: "application/pdf" as const,
          bytes: pdfBuffer.byteLength,
          pageCount: 2 as const,
        };
      }),
  }),
});

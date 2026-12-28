/**
 * SERS v8.2-S12 (`SEATING-ROLLOVER-API`) — Smart Classroom Seating Charts (`M-04`)
 * & Non-Destructive Academic Year Rollover Engine (`M-06`).
 *
 * Covers:
 * 1. `M-04` Smart Classroom Seating Charts:
 *    - `listSeatingPlans`: per-user or strictly active-org scoped list.
 *    - `saveSeatingPlan`: creates/updates seating plans with strict ownership checks,
 *      active org membership checks, and PDPL zero-medical-diagnosis guard (`containsMedicalDiagnosisLeak`).
 *    - `deleteSeatingPlan`: strict ownership check before deletion + immutable audit log.
 *    - `autoArrangeSeating`: invokes `arrangeClassroomSeating` honoring front-row operational
 *      priority, separation pairs (zero separated pairs seated adjacent), and `rows` / `clusters` /
 *      `u_shape` classroom layouts while blocking any medical diagnosis text.
 *    - `exportSeatingChartPdf`: renders a visual RTL A4 classroom desk-grid PDF
 *      (`headerMode: "commercial"`, `showMinistryLogo: false`, HTML-escaped) via Chromium.
 * 2. `M-06` Non-Destructive Academic Year Rollover Engine:
 *    - `previewYearRollover`: strictly active org owner/principal/admin (`FORBIDDEN` otherwise).
 *      Scans live MySQL 8.4 tables to compute exact non-destructive Faris/ETEC historical archive
 *      counts (100% preserved untouched), carried-over operational snapshot, and readiness signals.
 *    - `executeYearRollover`: strictly active org owner/principal/admin, validates exact Arabic
 *      confirmation phrase (`ترحيل العام الدراسي وحفظ الأرشيف`), prevents duplicate
 *      `(organizationId, sourceAcademicYear, targetAcademicYear)` atomically with `409 CONFLICT`
 *      (`YEAR_ROLLOVER_DUPLICATE`), records SHA-256 integrity receipt in `academic_year_rollovers`,
 *      optionally archives carried-over operational drafts while keeping 100% of historical
 *      Faris/ETEC evidence untouched & read-only, and logs immutable `audit_logs`.
 *    - `listYearRollovers`: active org scoped history of completed academic year rollovers.
 *
 * Locked invariants:
 * - MySQL 8.4 only; strict active org membership (`memberships.status = "active"`).
 * - Official Saudi MoE terminology (`مدير المدرسة` / `مديرة المدرسة`).
 * - ZERO medical diagnosis text in seating plans (`containsMedicalDiagnosisLeak`).
 * - 100% NON-DESTRUCTIVE historical Faris/ETEC evidence preservation (NEVER delete historical
 *   portfolios, work_items, assets, uploaded_files, evidence_multi_standard_links, or standards).
 * - Commercial independent PDF header (`headerMode: "commercial"`, `showMinistryLogo: false`).
 */

import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  assets,
  memberships,
  organizations,
  standardVersions,
  workItems,
} from "../drizzle/domain-core";
import { evidenceMultiStandardLinks } from "../drizzle/evidence-interlink";
import {
  academicYearRollovers,
  classroomSeatingPlans,
  examSessions,
  type AcademicYearRollover,
  type ClassroomSeatingPlan,
} from "../drizzle/exam-proctor";
import { timingDutyRosters, timingTimetables } from "../drizzle/sch-timing";
import { auditLogs, portfolios, uploadedFiles } from "../drizzle/schema";
import { healthJointPlanPrograms } from "../drizzle/school-health";
import { waitDutyRecords, workAssignments } from "../drizzle/school-modules";
import {
  arrangeClassroomSeating,
  CLASSROOM_SEATING_LAYOUT_LABELS_AR,
  CLASSROOM_SEATING_LAYOUT_MODES,
  findClassroomSeatingMedicalLeaks,
  SEATING_MEDICAL_LEAK_BLOCKED_CODE,
  YEAR_ROLLOVER_ADMIN_FORBIDDEN_CODE,
  YEAR_ROLLOVER_CONFIRM_MISMATCH_CODE,
  YEAR_ROLLOVER_CONFIRM_PHRASE,
  YEAR_ROLLOVER_DUPLICATE_CODE,
  type ClassroomDeskSeat,
  type ClassroomSeatingLayoutMode,
  type ClassroomSeatingMetrics,
  type SeatingStudentInput,
  type YearRolloverCarriedOverSnapshot,
  type YearRolloverPreservedArchiveCounts,
} from "../shared/exam-proctor-contracts";
import {
  formatNumeralString,
  normalizeNumeralMode,
  type NumeralMode,
} from "../shared/arabic-plural";
import { toRiyadhIsoDate } from "../shared/saudi-calendar-2026";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import {
  getVisualThemeById,
  resolveVisualThemeCssVars,
} from "../shared/visual-themes-registry";
import { protectedProcedure, router } from "./_core/trpc";
import { isAssignmentWritableNow } from "./assignment-db";
import { getDb } from "./db";
import { renderHtmlToPdf, wrapWithFonts } from "./pdf-renderer";

// ─── Constants & Audit Actions ───────────────────────────────────────────────

export const SEATING_ROLLOVER_AUDIT_ACTIONS = {
  seatingPlanSaved: "seating_rollover.seating_plan_saved",
  seatingPlanDeleted: "seating_rollover.seating_plan_deleted",
  seatingChartExportedPdf: "seating_rollover.seating_chart_exported_pdf",
  yearRolloverExecuted: "seating_rollover.year_rollover_executed",
  yearRolloverRejectedPhrase: "seating_rollover.year_rollover_rejected_phrase",
} as const;

export const YEAR_ROLLOVER_GUARANTEE_AR =
  "ضمان حفظ الأرشيف غير التدميري بنسبة 100%: لا يتم حذف أو تعديل أي ملفات إنجاز أو شواهد أداء أو بنود عمل أو روابط معايير أو سجلات تدقيق تاريخية لنظام فارس وتقويم التعليم.";

// ─── Database Types & Helpers ────────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "خدمة خرائط المقاعد وترحيل العام الدراسي تتطلب قاعدة البيانات، وهي غير متاحة حالياً.",
    });
  }
  return db;
}

function sha256Hex(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function nowUtcSecond(): Date {
  return new Date(Math.floor(Date.now() / 1000) * 1000);
}

function escapeHtml(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as {
    code?: unknown;
    errno?: unknown;
    message?: unknown;
    cause?: { code?: unknown; errno?: unknown; message?: unknown };
  };
  if (e.code === "ER_DUP_ENTRY" || e.errno === 1062) return true;
  if (e.cause?.code === "ER_DUP_ENTRY" || e.cause?.errno === 1062) return true;
  const msg = String(e.message ?? "") + " " + String(e.cause?.message ?? "");
  return /ER_DUP_ENTRY|Duplicate entry/i.test(msg);
}

// ─── Strict Active Org Membership & Leadership Guards ────────────────────────

export interface ActiveSeatingOrgContext {
  readonly organizationId: number;
  readonly organizationName: string;
  readonly membershipRole: "owner" | "admin" | "reviewer" | "member";
  readonly hasActivePrincipalAssignment: boolean;
  readonly isOrgLeadership: boolean;
}

async function requireActiveOrgMembership(
  db: DbLike,
  userId: number,
  organizationId: number,
  now: Date = new Date(),
): Promise<ActiveSeatingOrgContext> {
  const [org] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      status: organizations.status,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org || org.status !== "active") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "المدرسة غير موجودة أو غير نشطة حالياً.",
    });
  }

  const [membership] = await db
    .select({
      id: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا تملك عضوية نشطة في هذه المدرسة للوصول إلى هذا المورد.",
    });
  }

  const assignments = await db
    .select()
    .from(workAssignments)
    .where(
      and(
        eq(workAssignments.organizationId, organizationId),
        eq(workAssignments.assigneeUserId, userId),
      ),
    );

  const hasActivePrincipalAssignment = assignments.some(
    row => row.rolePackId === "principal" && isAssignmentWritableNow(row, now),
  );

  const isOrgLeadership =
    membership.role === "owner" ||
    membership.role === "admin" ||
    hasActivePrincipalAssignment;

  return {
    organizationId: org.id,
    organizationName: org.name,
    membershipRole: membership.role,
    hasActivePrincipalAssignment,
    isOrgLeadership,
  };
}

async function requireYearRolloverAdmin(
  db: DbLike,
  userId: number,
  organizationId: number,
  actionLabelAr: string,
): Promise<ActiveSeatingOrgContext> {
  const ctx = await requireActiveOrgMembership(db, userId, organizationId);
  if (!ctx.isOrgLeadership) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `${YEAR_ROLLOVER_ADMIN_FORBIDDEN_CODE}: يتطلب «${actionLabelAr}» صلاحية إدارة المدرسة النشطة (مالك المدرسة أو مدير المدرسة / مديرة المدرسة أو مشرف المدرسة).`,
    });
  }
  return ctx;
}

// ─── PDPL Zero-Medical-Diagnosis Guard for Seating Plans ─────────────────────

export function assertNoSeatingMedicalLeaks(payload: {
  titleAr?: string | null;
  classNameAr?: string | null;
  notesAr?: string | null;
  students?: ReadonlyArray<{
    displayNameAr?: string | null;
    operationalNoteAr?: string | null;
  }>;
  seats?: ReadonlyArray<{
    displayNameAr?: string | null;
  }>;
}): void {
  const fields: Array<{ label: string; value?: string | null }> = [
    { label: "عنوان خطة المقاعد", value: payload.titleAr },
    { label: "اسم الفصل", value: payload.classNameAr },
    { label: "ملاحظات الخطة", value: payload.notesAr },
  ];

  (payload.students ?? []).forEach((student, idx) => {
    fields.push(
      { label: `اسم الطالب رقم ${idx + 1}`, value: student.displayNameAr },
      { label: `ملاحظة تشغيلية للطالب رقم ${idx + 1}`, value: student.operationalNoteAr },
    );
  });

  (payload.seats ?? []).forEach((seat, idx) => {
    fields.push({ label: `المقعد رقم ${idx + 1}`, value: seat.displayNameAr });
  });

  const hits = findClassroomSeatingMedicalLeaks(fields);
  if (hits.length > 0) {
    const affectedLabels = hits.map(h => h.label).slice(0, 4).join("، ");
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${SEATING_MEDICAL_LEAK_BLOCKED_CODE}: يُحظر إدراج أي تشخيصات طبية أو بيانات صحية سريرية داخل خطط مقاعد الفصل (${affectedLabels}) التزاماً بنظام حماية البيانات الشخصية. استخدم أولوية الصف الأمامي التشغيلية فقط.`,
    });
  }

  // Secondary defensive sweep over raw concatenated text
  const combined = fields.map(f => f.value ?? "").join(" ");
  if (containsMedicalDiagnosisLeak(combined)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `${SEATING_MEDICAL_LEAK_BLOCKED_CODE}: تم رصد مصطلح طبي محظور في بيانات خطة المقاعد؛ يُرجى إزالة أي توصيف صحي والاكتفاء بالتنظيم الصفي فقط.`,
    });
  }
}

// ─── M-06 Pure Helpers ───────────────────────────────────────────────────────

export function isExactYearRolloverConfirmPhrase(raw: string): boolean {
  return raw.trim() === YEAR_ROLLOVER_CONFIRM_PHRASE;
}

export function buildYearRolloverReceiptCode(): string {
  return `ROLL-${randomBytes(6).toString("hex").toUpperCase()}`;
}

export function computeYearRolloverIntegrityHash(input: {
  organizationId: number;
  sourceAcademicYear: string;
  targetAcademicYear: string;
  executedByUserId: number;
  resetOperationalDrafts: boolean;
  preservedArchiveCounts: YearRolloverPreservedArchiveCounts;
  carriedOverSnapshot: YearRolloverCarriedOverSnapshot;
  receiptCode: string;
  executedAtIso: string;
}): string {
  return sha256Hex(
    JSON.stringify({
      schema: "sers-year-rollover-receipt/1",
      organizationId: input.organizationId,
      sourceAcademicYear: input.sourceAcademicYear,
      targetAcademicYear: input.targetAcademicYear,
      executedByUserId: input.executedByUserId,
      resetOperationalDrafts: input.resetOperationalDrafts,
      preservedArchiveCounts: input.preservedArchiveCounts,
      carriedOverSnapshot: input.carriedOverSnapshot,
      receiptCode: input.receiptCode,
      executedAtIso: input.executedAtIso,
    }),
  );
}

// ─── M-04 Visual RTL A4 Classroom Seating PDF HTML Builder ───────────────────

export interface BuildSeatingChartPdfHtmlInput {
  readonly titleAr: string;
  readonly classNameAr: string;
  readonly academicYear: string;
  readonly schoolNameAr: string;
  readonly teacherNameAr?: string | null;
  readonly layoutMode: ClassroomSeatingLayoutMode;
  readonly rowsCount: number;
  readonly colsCount: number;
  readonly seats: readonly ClassroomDeskSeat[];
  readonly separationPairs?: ReadonlyArray<readonly [string, string]>;
  readonly metrics?: ClassroomSeatingMetrics | null;
  readonly notesAr?: string | null;
  readonly issuedDateIso?: string;
  readonly themeId?: string;
  readonly numeralMode?: NumeralMode;
}

/**
 * Renders a self-contained commercial RTL A4 HTML classroom desk-grid sheet for
 * `M-04` Smart Classroom Seating (`headerMode: "commercial"`, `showMinistryLogo: false`,
 * strictly HTML-escaped, zero MoE impersonation, zero clinical diagnosis text).
 */
export function buildSeatingChartPdfHtml(
  input: BuildSeatingChartPdfHtmlInput,
): string {
  // Defensive PDPL guard before any HTML rendering
  assertNoSeatingMedicalLeaks({
    titleAr: input.titleAr,
    classNameAr: input.classNameAr,
    notesAr: input.notesAr,
    seats: input.seats,
  });

  const theme = getVisualThemeById(input.themeId ?? "diriyah-emerald");
  const cssVars = Object.entries(resolveVisualThemeCssVars(theme.id))
    .map(([k, v]) => `      ${k}: ${v};`)
    .join("\n");

  const numeralMode = normalizeNumeralMode(input.numeralMode ?? "western");
  const fmt = (raw: string) =>
    numeralMode === "arabic_indic"
      ? formatNumeralString(raw, "arabic_indic", { smartPreserve: true })
      : raw;

  const rowsCount = Math.max(1, Math.min(12, Math.floor(input.rowsCount)));
  const colsCount = Math.max(1, Math.min(12, Math.floor(input.colsCount)));
  const isLandscape = colsCount >= 6;
  const layoutLabelAr = CLASSROOM_SEATING_LAYOUT_LABELS_AR[input.layoutMode];
  const issuedDateIso = input.issuedDateIso ?? toRiyadhIsoDate(new Date());

  const seatByCoord = new Map<string, ClassroomDeskSeat>();
  const nameByKey = new Map<string, string>();
  let occupiedCount = 0;
  let frontHonored = 0;
  let frontTotal = 0;

  for (const seat of input.seats) {
    seatByCoord.set(`${seat.row}:${seat.col}`, seat);
    if (seat.studentKey && seat.displayNameAr) {
      occupiedCount += 1;
      nameByKey.set(seat.studentKey, seat.displayNameAr);
      if (seat.frontRowPriority) {
        frontTotal += 1;
        const isFront =
          input.layoutMode === "u_shape" ? seat.row <= 2 : seat.row === 1;
        if (isFront) frontHonored += 1;
      }
    }
  }

  const metrics: ClassroomSeatingMetrics = input.metrics ?? {
    totalSeats: input.seats.length || rowsCount * colsCount,
    assignedCount: occupiedCount,
    unassignedCount: 0,
    frontPriorityTotal: frontTotal,
    frontPriorityHonored: frontHonored,
    separationPairsTotal: input.separationPairs?.length ?? 0,
    separationViolationsCount: 0,
    layoutMode: input.layoutMode,
    rowsCount,
    colsCount,
  };

  // Build visual desk grid cells row-by-row (Row 1 closest to teacher/board)
  const gridCellsHtml: string[] = [];
  for (let r = 1; r <= rowsCount; r += 1) {
    for (let c = 1; c <= colsCount; c += 1) {
      const seat = seatByCoord.get(`${r}:${c}`);
      if (!seat) {
        // Inner open aisle/courtyard space (e.g., center of U-shape layout)
        gridCellsHtml.push(
          `<div class="desk-aisle" aria-hidden="true">${
            input.layoutMode === "u_shape" && r === Math.ceil(rowsCount / 2) && c === Math.ceil(colsCount / 2)
              ? `<span class="aisle-label">مساحة الحوار والأنشطة</span>`
              : ""
          }</div>`,
        );
        continue;
      }

      const isOccupied = Boolean(seat.studentKey && seat.displayNameAr);
      const isFrontPriority = Boolean(seat.frontRowPriority);
      const isCluster = input.layoutMode === "clusters" && seat.clusterIndex !== undefined;
      const cardClasses = [
        "desk-card",
        isOccupied ? "desk-occupied" : "desk-empty",
        isFrontPriority ? "desk-front-priority" : "",
        isCluster ? `desk-cluster-${((seat.clusterIndex ?? 1) - 1) % 4}` : "",
      ]
        .filter(Boolean)
        .join(" ");

      const badgesHtml: string[] = [];
      if (isFrontPriority) {
        badgesHtml.push(`<span class="desk-badge badge-front">أولوية الصف الأمامي</span>`);
      }
      if (seat.locked) {
        badgesHtml.push(`<span class="desk-badge badge-locked">مثبّت</span>`);
      }
      if (isCluster) {
        badgesHtml.push(
          `<span class="desk-badge badge-cluster">${escapeHtml(fmt(`مجموعة ${seat.clusterIndex}`))}</span>`,
        );
      }

      gridCellsHtml.push(`
        <div class="${cardClasses}" data-seat-code="${escapeHtml(seat.seatCode)}">
          <div class="desk-head">
            <span class="desk-code" dir="ltr">${escapeHtml(seat.seatCode)}</span>
            <span class="desk-coord">${escapeHtml(fmt(`ص${r} · ع${c}`))}</span>
          </div>
          <div class="desk-student">
            ${
              isOccupied
                ? escapeHtml(fmt(seat.displayNameAr!))
                : `<span class="desk-vacant">مقعد شاغر</span>`
            }
          </div>
          ${badgesHtml.length > 0 ? `<div class="desk-badges">${badgesHtml.join("")}</div>` : ""}
        </div>
      `);
    }
  }

  const separationPairs = input.separationPairs ?? [];
  const separationSectionHtml =
    separationPairs.length > 0
      ? `<section class="info-box">
          <div class="info-title">قواعد التباعد التنظيمي المطبّقة (${escapeHtml(fmt(String(separationPairs.length)))}) — تعارضات التجاور: ${escapeHtml(fmt(String(metrics.separationViolationsCount)))}</div>
          <div class="pair-chips">
            ${separationPairs
              .slice(0, 20)
              .map(([k1, k2]) => {
                const n1 = nameByKey.get(k1) ?? k1;
                const n2 = nameByKey.get(k2) ?? k2;
                return `<span class="pair-chip">${escapeHtml(fmt(n1))} ⇄ ${escapeHtml(fmt(n2))}</span>`;
              })
              .join("")}
          </div>
        </section>`
      : "";

  const notesSectionHtml =
    input.notesAr && input.notesAr.trim().length > 0
      ? `<section class="info-box">
          <div class="info-title">ملاحظات تنظيمية للخطة الصفية</div>
          <p class="notes-text">${escapeHtml(fmt(input.notesAr.trim()))}</p>
        </section>`
      : "";

  const bodyHtml = `
    <main class="sheet" data-sers-header-mode="commercial" data-sers-theme="${escapeHtml(theme.id)}">
      <header class="commercial-header">
        <div class="hdr-right">
          <div class="hdr-school">${escapeHtml(fmt(input.schoolNameAr))}</div>
          <div class="hdr-sub">منصة SERS المستقلة — خريطة تنظيم المقاعد الصفية الذكية</div>
        </div>
        <div class="hdr-badge">
          <span class="doc-code" dir="ltr">SERS-SEAT-M04</span>
          <span class="doc-mode">إصدار تجاري مستقل</span>
        </div>
        <div class="hdr-left">
          <div>العام الدراسي: <strong>${escapeHtml(fmt(input.academicYear))}</strong></div>
          <div>تاريخ الإصدار: <strong dir="ltr">${escapeHtml(fmt(issuedDateIso))}</strong></div>
        </div>
      </header>

      <section class="title-banner">
        <h1>${escapeHtml(fmt(input.titleAr))}</h1>
        <p>الفصل: ${escapeHtml(fmt(input.classNameAr))} · النمط: ${escapeHtml(layoutLabelAr)}${
          input.teacherNameAr ? ` · المعلم: ${escapeHtml(fmt(input.teacherNameAr))}` : ""
        }</p>
      </section>

      <section class="kpi-strip">
        <div class="kpi-card">
          <div class="kpi-val">${escapeHtml(fmt(`${metrics.assignedCount} / ${metrics.totalSeats}`))}</div>
          <div class="kpi-lbl">المقاعد المشغولة</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val">${escapeHtml(fmt(`${metrics.frontPriorityHonored} / ${metrics.frontPriorityTotal}`))}</div>
          <div class="kpi-lbl">أولوية الصف الأمامي</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val">${escapeHtml(fmt(String(metrics.separationPairsTotal)))}</div>
          <div class="kpi-lbl">أزواج التباعد التنظيمي</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val">${escapeHtml(fmt(String(metrics.separationViolationsCount)))}</div>
          <div class="kpi-lbl">تعارضات التجاور</div>
        </div>
      </section>

      <section class="classroom-stage">
        <div class="whiteboard-bar">
          <span>السبورة الذكية وطاولة المعلم — مقدمة الفصل الدراسي (الصف 1)</span>
        </div>
        <div class="desk-grid" style="grid-template-columns: repeat(${colsCount}, minmax(0, 1fr));">
          ${gridCellsHtml.join("\n")}
        </div>
      </section>

      ${separationSectionHtml}
      ${notesSectionHtml}

      <footer class="sheet-footer">
        <div class="privacy-note">
          تُراعى ضوابط الخصوصية وحماية البيانات الشخصية: تقتصر هذه الخريطة على التنظيم الصفي ولا تتضمن أي بيانات أو تشخيصات صحية.
        </div>
        <div class="signers-row">
          <div class="signer-box">
            <div class="signer-role">معلم الفصل</div>
            <div class="signer-name">${escapeHtml(fmt(input.teacherNameAr || "........................"))}</div>
            <div class="signer-line"></div>
          </div>
          <div class="signer-box">
            <div class="signer-role">وكيل الشؤون التعليمية</div>
            <div class="signer-name">........................</div>
            <div class="signer-line"></div>
          </div>
          <div class="signer-box">
            <div class="signer-role">مدير المدرسة</div>
            <div class="signer-name">........................</div>
            <div class="signer-line"></div>
          </div>
        </div>
      </footer>
    </main>
    <style>
      :root {
${cssVars}
      }
      @page { size: A4 ${isLandscape ? "landscape" : "portrait"}; margin: 8mm 9mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 0;
        direction: rtl;
        font-family: var(--sers-font-family, 'Cairo', 'Tajawal', sans-serif);
        background: #FFFFFF;
        color: #0F172A;
        font-size: 8.6pt;
        line-height: 1.4;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .sheet {
        width: 100%;
        border: 1.5px solid var(--sers-primary, #0F5C4A);
        border-radius: 8px;
        padding: 4.5mm 5mm;
        display: flex;
        flex-direction: column;
        gap: 3mm;
      }
      .commercial-header {
        display: grid;
        grid-template-columns: 1.2fr auto 1fr;
        align-items: center;
        gap: 3mm;
        border-bottom: 2px solid var(--sers-primary, #0F5C4A);
        padding-bottom: 2.2mm;
      }
      .hdr-school { font-size: 10.5pt; font-weight: 800; color: var(--sers-primary-dark, #0B4638); }
      .hdr-sub { font-size: 7.5pt; color: #475569; margin-top: 0.5mm; }
      .hdr-badge {
        text-align: center;
        border: 1px solid #C8A24A;
        background: #FBF7EC;
        border-radius: 6px;
        padding: 1.2mm 3mm;
      }
      .doc-code { display: block; font-size: 8pt; font-weight: 800; color: #0B4638; }
      .doc-mode { display: block; font-size: 6.8pt; color: #8A6D23; font-weight: 700; }
      .hdr-left { text-align: left; font-size: 7.8pt; color: #334155; line-height: 1.5; }
      .title-banner {
        background: linear-gradient(135deg, #0F5C4A 0%, #0B4638 100%);
        color: #FFFFFF;
        text-align: center;
        padding: 2.2mm 4mm;
        border-radius: 6px;
      }
      .title-banner h1 { margin: 0; font-size: 12pt; font-weight: 800; }
      .title-banner p { margin: 0.7mm 0 0; font-size: 8pt; opacity: 0.92; }
      .kpi-strip {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 2.2mm;
      }
      .kpi-card {
        border: 1px solid #D9E5DF;
        background: #F6FAF8;
        border-radius: 6px;
        padding: 1.8mm 2mm;
        text-align: center;
      }
      .kpi-val { font-size: 11pt; font-weight: 800; color: #0B4638; }
      .kpi-lbl { font-size: 7.2pt; color: #475569; margin-top: 0.4mm; }
      .classroom-stage {
        border: 1px solid #CBD5E1;
        border-radius: 8px;
        padding: 3mm;
        background: #FAFBF9;
      }
      .whiteboard-bar {
        background: #0B4638;
        color: #FFFFFF;
        border-bottom: 3px solid #C8A24A;
        border-radius: 6px;
        text-align: center;
        padding: 1.6mm 3mm;
        font-size: 8.5pt;
        font-weight: 800;
        margin-bottom: 3mm;
      }
      .desk-grid {
        display: grid;
        gap: 2mm;
      }
      .desk-card {
        border: 1.2px solid #CBD5E1;
        border-radius: 6px;
        padding: 1.8mm 2mm;
        min-height: 16mm;
        background: #FFFFFF;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 1mm;
      }
      .desk-occupied {
        border-color: #0F5C4A;
        background: #FFFFFF;
      }
      .desk-empty {
        border-style: dashed;
        border-color: #CBD5E1;
        background: #F8FAFC;
      }
      .desk-front-priority {
        border-color: #C8A24A;
        background: #FFFDF5;
        box-shadow: inset 0 2px 0 #C8A24A;
      }
      .desk-cluster-0 { background: #F4FBF8; }
      .desk-cluster-1 { background: #FFFDF4; }
      .desk-cluster-2 { background: #F4F8FC; }
      .desk-cluster-3 { background: #FAF6FC; }
      .desk-aisle {
        min-height: 16mm;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 6px;
        background: transparent;
      }
      .aisle-label {
        font-size: 7pt;
        color: #64748B;
        border: 1px dashed #CBD5E1;
        border-radius: 999px;
        padding: 1mm 2.5mm;
      }
      .desk-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 6.6pt;
        color: #64748B;
      }
      .desk-code { font-weight: 700; color: #0B4638; }
      .desk-student {
        font-size: 8.3pt;
        font-weight: 800;
        color: #0F172A;
        text-align: center;
        word-break: break-word;
      }
      .desk-vacant { font-weight: 500; color: #94A3B8; font-size: 7.4pt; }
      .desk-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 1mm;
        justify-content: center;
      }
      .desk-badge {
        font-size: 6.2pt;
        font-weight: 700;
        border-radius: 999px;
        padding: 0.3mm 1.6mm;
      }
      .badge-front { background: #FEF3C7; color: #92400E; border: 1px solid #F59E0B; }
      .badge-locked { background: #E2E8F0; color: #334155; }
      .badge-cluster { background: #E6F4F0; color: #0B4638; }
      .info-box {
        border: 1px solid #D9E5DF;
        border-radius: 6px;
        padding: 2mm 2.8mm;
        background: #FFFFFF;
      }
      .info-title {
        font-size: 8pt;
        font-weight: 800;
        color: #0B4638;
        margin-bottom: 1.2mm;
      }
      .pair-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 1.5mm;
      }
      .pair-chip {
        font-size: 7.4pt;
        background: #FEF2F2;
        color: #991B1B;
        border: 1px solid #FECACA;
        border-radius: 999px;
        padding: 0.5mm 2.2mm;
        font-weight: 700;
      }
      .notes-text { margin: 0; font-size: 7.8pt; color: #334155; }
      .sheet-footer {
        margin-top: auto;
        border-top: 1px solid #CBD5E1;
        padding-top: 2mm;
        display: flex;
        flex-direction: column;
        gap: 2.2mm;
      }
      .privacy-note {
        font-size: 7pt;
        color: #475569;
        text-align: center;
      }
      .signers-row {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 5mm;
        text-align: center;
      }
      .signer-role { font-size: 8pt; font-weight: 800; color: #0B4638; }
      .signer-name { font-size: 7.6pt; color: #334155; margin: 0.8mm 0 1.8mm; }
      .signer-line { width: 70%; margin: 0 auto; border-bottom: 1px solid #475569; }
    </style>
  `;

  return wrapWithFonts(bodyHtml, {
    landscape: isLandscape,
    themeId: theme.id,
    numeralMode,
    embedOnlyFonts: true,
  });
}

// ─── Live MySQL Scanner for M-06 Year Rollover (100% Read-Only Scan) ─────────

interface RolloverLiveScanResult {
  readonly preservedArchiveCounts: YearRolloverPreservedArchiveCounts;
  readonly carriedOverSnapshot: YearRolloverCarriedOverSnapshot;
  readonly draftExamSessionsCount: number;
  readonly activeDutyRostersCount: number;
  readonly estimatedReadinessPct: number;
  readonly readinessChecklistAr: readonly {
    readonly code: string;
    readonly labelAr: string;
    readonly status: "ready" | "info";
    readonly count: number;
  }[];
}

async function scanOrgRolloverState(
  db: DbLike,
  organizationId: number,
  sourceAcademicYear: string,
  targetAcademicYear: string,
  appliedDraftsResetCount?: number,
): Promise<RolloverLiveScanResult> {
  // Fetch all org member userIds (active + historical) so member portfolios & uploaded files are accounted for
  const orgMembers = await db
    .select({
      userId: memberships.userId,
      status: memberships.status,
    })
    .from(memberships)
    .where(eq(memberships.organizationId, organizationId));

  const allOrgUserIds = Array.from(new Set(orgMembers.map(m => m.userId)));
  const activeMembersCount = orgMembers.filter(m => m.status === "active").length;

  // 1. Historical Faris & ETEC Evidence Counts (100% PRESERVED — NEVER DELETED!)
  const [
    portfoliosCountRes,
    workItemsCountRes,
    orgAssetsCountRes,
    uploadedFilesCountRes,
    multiStdLinksCountRes,
    standardVersionsCountRes,
    auditLogsCountRes,
  ] = await Promise.all([
    allOrgUserIds.length > 0
      ? db
          .select({ value: count() })
          .from(portfolios)
          .where(inArray(portfolios.userId, allOrgUserIds))
      : Promise.resolve([{ value: 0 }]),
    db
      .select({ value: count() })
      .from(workItems)
      .where(
        and(
          eq(workItems.ownerOrganizationId, organizationId),
          isNull(workItems.deletedAt),
        ),
      ),
    db
      .select({ value: count() })
      .from(assets)
      .where(
        and(
          eq(assets.ownerOrganizationId, organizationId),
          isNull(assets.deletedAt),
        ),
      ),
    allOrgUserIds.length > 0
      ? db
          .select({ value: count() })
          .from(uploadedFiles)
          .where(inArray(uploadedFiles.userId, allOrgUserIds))
      : Promise.resolve([{ value: 0 }]),
    db
      .select({ value: count() })
      .from(evidenceMultiStandardLinks)
      .where(eq(evidenceMultiStandardLinks.organizationId, organizationId)),
    db.select({ value: count() }).from(standardVersions),
    db
      .select({ value: count() })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceType, "organization"),
          eq(auditLogs.resourceId, String(organizationId)),
        ),
      ),
  ]);

  const portfoliosCount = Number(portfoliosCountRes[0]?.value ?? 0);
  const workItemsCount = Number(workItemsCountRes[0]?.value ?? 0);
  const evidenceAssetsCount =
    Number(orgAssetsCountRes[0]?.value ?? 0) +
    Number(uploadedFilesCountRes[0]?.value ?? 0) +
    Number(multiStdLinksCountRes[0]?.value ?? 0);
  const standardsFrameworksCount = Number(standardVersionsCountRes[0]?.value ?? 0);
  const auditLogsCount = Number(auditLogsCountRes[0]?.value ?? 0);
  const totalProtectedRecords =
    portfoliosCount +
    workItemsCount +
    evidenceAssetsCount +
    standardsFrameworksCount +
    auditLogsCount;

  const preservedArchiveCounts: YearRolloverPreservedArchiveCounts = {
    portfoliosCount,
    workItemsCount,
    evidenceAssetsCount,
    standardsFrameworksCount,
    auditLogsCount,
    totalProtectedRecords,
  };

  // 2. Operational Records to Snapshot & Carry Over
  const [
    activeTimetablesRes,
    activeDutyRostersRes,
    waitDutiesRes,
    healthProgramsRes,
    examSessionsRes,
    draftExamSessionsRes,
    seatingPlansRes,
  ] = await Promise.all([
    db
      .select({ value: count() })
      .from(timingTimetables)
      .where(
        and(
          eq(timingTimetables.organizationId, organizationId),
          eq(timingTimetables.isActive, true),
        ),
      ),
    db
      .select({ value: count() })
      .from(timingDutyRosters)
      .where(
        and(
          eq(timingDutyRosters.organizationId, organizationId),
          eq(timingDutyRosters.isActive, true),
        ),
      ),
    db
      .select({ value: count() })
      .from(waitDutyRecords)
      .where(eq(waitDutyRecords.organizationId, organizationId)),
    db
      .select({ value: count() })
      .from(healthJointPlanPrograms)
      .where(eq(healthJointPlanPrograms.organizationId, organizationId)),
    db
      .select({ value: count() })
      .from(examSessions)
      .where(eq(examSessions.organizationId, organizationId)),
    db
      .select({ value: count() })
      .from(examSessions)
      .where(
        and(
          eq(examSessions.organizationId, organizationId),
          eq(examSessions.status, "draft"),
        ),
      ),
    db
      .select({ value: count() })
      .from(classroomSeatingPlans)
      .where(eq(classroomSeatingPlans.organizationId, organizationId)),
  ]);

  const activeTimetablesCount = Number(activeTimetablesRes[0]?.value ?? 0);
  const activeDutyRostersCount = Number(activeDutyRostersRes[0]?.value ?? 0);
  const waitDutiesCount =
    activeDutyRostersCount + Number(waitDutiesRes[0]?.value ?? 0);
  const healthProgramsCount = Number(healthProgramsRes[0]?.value ?? 0);
  const examSessionsCount = Number(examSessionsRes[0]?.value ?? 0);
  const draftExamSessionsCount = Number(draftExamSessionsRes[0]?.value ?? 0);
  const classroomSeatingPlansCount = Number(seatingPlansRes[0]?.value ?? 0);

  const draftsResetCount =
    appliedDraftsResetCount ?? draftExamSessionsCount + activeDutyRostersCount;

  // Readiness calculation (transparent deterministic checklist)
  let readinessScore = 40; // Base readiness: org is active + historical protection guaranteed
  if (activeMembersCount > 0) readinessScore += 20;
  if (totalProtectedRecords > 0) readinessScore += 15;
  if (activeTimetablesCount > 0 || healthProgramsCount > 0 || examSessionsCount > 0) {
    readinessScore += 15;
  }
  if (sourceAcademicYear.trim() !== targetAcademicYear.trim()) {
    readinessScore += 10;
  }
  const estimatedReadinessPct = Math.min(100, readinessScore);

  const readinessSummaryAr = `جاهزية الترحيل من «${sourceAcademicYear}» إلى «${targetAcademicYear}» تبلغ ${estimatedReadinessPct}% — يُحفظ ${totalProtectedRecords} سجل تاريخي لملفات فارس وشواهد تقويم التعليم دون أي حذف، وتُوثّق ${activeTimetablesCount} جداول و${waitDutiesCount} مناوبات و${healthProgramsCount} برنامجاً صحياً و${examSessionsCount} فترة اختبار.`;

  const carriedOverSnapshot: YearRolloverCarriedOverSnapshot = {
    activeTimetablesCount,
    waitDutiesCount,
    healthProgramsCount,
    examSessionsCount,
    classroomSeatingPlansCount,
    activeMembersCount,
    draftsResetCount,
    readinessSummaryAr,
  };

  const readinessChecklistAr = [
    {
      code: "archive_integrity",
      labelAr: "حفظ ملفات الإنجاز والشواهد التاريخية (فارس وتقويم التعليم) دون حذف",
      status: "ready" as const,
      count: totalProtectedRecords,
    },
    {
      code: "staff_continuity",
      labelAr: "استمرارية عضويات المنسوبين النشطين للعام الدراسي الجديد",
      status: activeMembersCount > 0 ? ("ready" as const) : ("info" as const),
      count: activeMembersCount,
    },
    {
      code: "operational_timetables",
      labelAr: "توثيق الجداول المدرسية والمناوبات الحالية قبل الترحيل",
      status:
        activeTimetablesCount > 0 || waitDutiesCount > 0
          ? ("ready" as const)
          : ("info" as const),
      count: activeTimetablesCount + waitDutiesCount,
    },
    {
      code: "health_and_exams",
      labelAr: "لقطة البرامج الصحية وفترات الاختبارات وخطط المقاعد الصفية",
      status: "ready" as const,
      count: healthProgramsCount + examSessionsCount + classroomSeatingPlansCount,
    },
  ];

  return {
    preservedArchiveCounts,
    carriedOverSnapshot,
    draftExamSessionsCount,
    activeDutyRostersCount,
    estimatedReadinessPct,
    readinessChecklistAr,
  };
}

// ─── DTO Formatters ──────────────────────────────────────────────────────────

function formatSeatingPlanDto(row: ClassroomSeatingPlan) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    ownerUserId: row.ownerUserId,
    titleAr: row.titleAr,
    classNameAr: row.classNameAr,
    academicYear: row.academicYear,
    layoutMode: row.layoutMode,
    layoutLabelAr: CLASSROOM_SEATING_LAYOUT_LABELS_AR[row.layoutMode],
    rowsCount: row.rowsCount,
    colsCount: row.colsCount,
    students: row.studentsJson ?? [],
    separationPairs: row.separationPairsJson ?? [],
    seats: row.seatsJson ?? [],
    metrics: row.metricsJson ?? null,
    notesAr: row.notesAr ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function formatYearRolloverDto(row: AcademicYearRollover) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    sourceAcademicYear: row.sourceAcademicYear,
    targetAcademicYear: row.targetAcademicYear,
    status: row.status,
    executedByUserId: row.executedByUserId,
    resetOperationalDrafts: row.resetOperationalDrafts,
    preservedArchiveCounts: row.preservedArchiveCountsJson,
    carriedOverSnapshot: row.carriedOverSnapshotJson,
    integrityHashSha256: row.integrityHashSha256,
    receiptCode: row.receiptCode,
    notesAr: row.notesAr ?? null,
    executedAt: row.executedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

// ─── Shared Zod Schemas ──────────────────────────────────────────────────────

const seatingStudentInputSchema = z
  .object({
    studentKey: z.string().trim().min(1).max(64),
    displayNameAr: z.string().trim().min(1).max(160),
    frontRowPriority: z.boolean().optional(),
    operationalNoteAr: z.string().trim().max(240).nullable().optional(),
  })
  .strict();

const classroomDeskSeatSchema = z
  .object({
    seatCode: z.string().trim().min(1).max(32),
    row: z.number().int().min(1).max(12),
    col: z.number().int().min(1).max(12),
    clusterIndex: z.number().int().min(1).max(36).optional(),
    studentKey: z.string().trim().max(64).nullable(),
    displayNameAr: z.string().trim().max(160).nullable(),
    frontRowPriority: z.boolean().optional(),
    locked: z.boolean().optional(),
  })
  .strict();

const classroomSeatingMetricsSchema = z
  .object({
    totalSeats: z.number().int().min(0),
    assignedCount: z.number().int().min(0),
    unassignedCount: z.number().int().min(0),
    frontPriorityTotal: z.number().int().min(0),
    frontPriorityHonored: z.number().int().min(0),
    separationPairsTotal: z.number().int().min(0),
    separationViolationsCount: z.number().int().min(0),
    layoutMode: z.enum(CLASSROOM_SEATING_LAYOUT_MODES),
    rowsCount: z.number().int().min(1).max(12),
    colsCount: z.number().int().min(1).max(12),
  })
  .strict();

const separationPairSchema = z.tuple([
  z.string().trim().min(1).max(64),
  z.string().trim().min(1).max(64),
]);

// ─── tRPC Router (`seatingRolloverRouter`) ───────────────────────────────────

export const seatingRolloverRouter = router({
  // ═══════════════════════════════════════════════════════════════════════════
  // 1. M-04 Smart Classroom Seating Charts
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Lists seating plans scoped either to an active organization (`organizationId` provided,
   * verified via `memberships.status = "active"`) or strictly to the caller's personal plans.
   */
  listSeatingPlans: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          academicYear: z.string().trim().min(1).max(32).optional(),
          limit: z.number().int().min(1).max(100).default(50),
        })
        .strict()
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const limit = input?.limit ?? 50;

      if (input?.organizationId) {
        const orgCtx = await requireActiveOrgMembership(
          db,
          ctx.user.id,
          input.organizationId,
        );
        const conditions = [
          eq(classroomSeatingPlans.organizationId, input.organizationId),
        ];
        if (input.academicYear) {
          conditions.push(eq(classroomSeatingPlans.academicYear, input.academicYear));
        }

        const rows = await db
          .select()
          .from(classroomSeatingPlans)
          .where(and(...conditions))
          .orderBy(desc(classroomSeatingPlans.updatedAt), desc(classroomSeatingPlans.id))
          .limit(limit);

        return {
          scope: "organization" as const,
          organizationId: orgCtx.organizationId,
          organizationName: orgCtx.organizationName,
          plans: rows.map(formatSeatingPlanDto),
        };
      }

      const conditions = [eq(classroomSeatingPlans.ownerUserId, ctx.user.id)];
      if (input?.academicYear) {
        conditions.push(eq(classroomSeatingPlans.academicYear, input.academicYear));
      }

      const rows = await db
        .select()
        .from(classroomSeatingPlans)
        .where(and(...conditions))
        .orderBy(desc(classroomSeatingPlans.updatedAt), desc(classroomSeatingPlans.id))
        .limit(limit);

      return {
        scope: "personal" as const,
        organizationId: null,
        organizationName: null,
        plans: rows.map(formatSeatingPlanDto),
      };
    }),

  /**
   * Pure smart seating arrangement preview (`arrangeClassroomSeating`) honoring front-row
   * operational priority, separation pairs (zero separated pairs seated adjacent), and
   * `rows` / `clusters` / `u_shape` layouts with strict PDPL medical diagnosis guard.
   */
  autoArrangeSeating: protectedProcedure
    .input(
      z
        .object({
          layoutMode: z.enum(CLASSROOM_SEATING_LAYOUT_MODES).default("rows"),
          rowsCount: z.number().int().min(1).max(12).default(4),
          colsCount: z.number().int().min(1).max(12).default(6),
          students: z.array(seatingStudentInputSchema).max(144),
          separationPairs: z.array(separationPairSchema).max(200).optional(),
          lockedSeats: z
            .array(
              z
                .object({
                  row: z.number().int().min(1).max(12),
                  col: z.number().int().min(1).max(12),
                  studentKey: z.string().trim().min(1).max(64),
                })
                .strict(),
            )
            .max(144)
            .optional(),
          titleAr: z.string().trim().max(200).optional(),
          notesAr: z.string().trim().max(500).nullable().optional(),
        })
        .strict(),
    )
    .mutation(({ input }) => {
      assertNoSeatingMedicalLeaks({
        titleAr: input.titleAr,
        notesAr: input.notesAr,
        students: input.students,
      });

      const arranged = arrangeClassroomSeating({
        layoutMode: input.layoutMode,
        rowsCount: input.rowsCount,
        colsCount: input.colsCount,
        students: input.students,
        separationPairs: input.separationPairs,
        lockedSeats: input.lockedSeats,
      });

      return {
        ...arranged,
        layoutLabelAr: CLASSROOM_SEATING_LAYOUT_LABELS_AR[input.layoutMode],
      };
    }),

  /**
   * Creates or updates a classroom seating plan (per-user or active-org scoped).
   * Strictly enforces PDPL zero-medical-diagnosis guard (`containsMedicalDiagnosisLeak`)
   * and strict ownership on updates.
   */
  saveSeatingPlan: protectedProcedure
    .input(
      z
        .object({
          id: z.number().int().positive().optional(),
          organizationId: z.number().int().positive().nullable().optional(),
          titleAr: z.string().trim().min(2).max(200),
          classNameAr: z.string().trim().min(1).max(120),
          academicYear: z.string().trim().min(2).max(32).default("1448هـ"),
          layoutMode: z.enum(CLASSROOM_SEATING_LAYOUT_MODES).default("rows"),
          rowsCount: z.number().int().min(1).max(12).default(4),
          colsCount: z.number().int().min(1).max(12).default(6),
          students: z.array(seatingStudentInputSchema).max(144),
          separationPairs: z.array(separationPairSchema).max(200).default([]),
          seats: z.array(classroomDeskSeatSchema).max(144).optional(),
          metrics: classroomSeatingMetricsSchema.nullable().optional(),
          notesAr: z.string().trim().max(500).nullable().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();

      // Strict PDPL zero-medical-diagnosis guard BEFORE any persistence
      assertNoSeatingMedicalLeaks({
        titleAr: input.titleAr,
        classNameAr: input.classNameAr,
        notesAr: input.notesAr,
        students: input.students,
        seats: input.seats,
      });

      const targetOrgId = input.organizationId ?? null;
      if (targetOrgId !== null) {
        await requireActiveOrgMembership(db, ctx.user.id, targetOrgId);
      }

      // Auto-arrange cleanly when caller omits precomputed seats
      let seatsToSave: ClassroomDeskSeat[];
      let metricsToSave: ClassroomSeatingMetrics | null;
      if (input.seats && input.seats.length > 0) {
        seatsToSave = input.seats;
        metricsToSave = input.metrics ?? null;
      } else {
        const arranged = arrangeClassroomSeating({
          layoutMode: input.layoutMode,
          rowsCount: input.rowsCount,
          colsCount: input.colsCount,
          students: input.students,
          separationPairs: input.separationPairs,
        });
        seatsToSave = arranged.seats;
        metricsToSave = arranged.metrics;
      }

      let savedId: number;

      if (input.id) {
        const [existing] = await db
          .select()
          .from(classroomSeatingPlans)
          .where(eq(classroomSeatingPlans.id, input.id))
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "خطة مقاعد الفصل المطلوبة غير موجودة.",
          });
        }

        if (existing.ownerUserId !== ctx.user.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "لا تملك صلاحية تعديل خطة مقاعد مملوكة لمستخدم آخر.",
          });
        }

        if (existing.organizationId !== null) {
          await requireActiveOrgMembership(db, ctx.user.id, existing.organizationId);
        }

        await db
          .update(classroomSeatingPlans)
          .set({
            organizationId: targetOrgId,
            titleAr: input.titleAr,
            classNameAr: input.classNameAr,
            academicYear: input.academicYear,
            layoutMode: input.layoutMode,
            rowsCount: input.rowsCount,
            colsCount: input.colsCount,
            studentsJson: input.students as SeatingStudentInput[],
            separationPairsJson: input.separationPairs,
            seatsJson: seatsToSave,
            metricsJson: metricsToSave,
            notesAr: input.notesAr ?? null,
          })
          .where(
            and(
              eq(classroomSeatingPlans.id, input.id),
              eq(classroomSeatingPlans.ownerUserId, ctx.user.id),
            ),
          );

        savedId = input.id;
      } else {
        const [insertRes] = await db.insert(classroomSeatingPlans).values({
          organizationId: targetOrgId,
          ownerUserId: ctx.user.id,
          titleAr: input.titleAr,
          classNameAr: input.classNameAr,
          academicYear: input.academicYear,
          layoutMode: input.layoutMode,
          rowsCount: input.rowsCount,
          colsCount: input.colsCount,
          studentsJson: input.students as SeatingStudentInput[],
          separationPairsJson: input.separationPairs,
          seatsJson: seatsToSave,
          metricsJson: metricsToSave,
          notesAr: input.notesAr ?? null,
        });
        savedId = Number(insertRes.insertId);
      }

      const [saved] = await db
        .select()
        .from(classroomSeatingPlans)
        .where(eq(classroomSeatingPlans.id, savedId))
        .limit(1);

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: SEATING_ROLLOVER_AUDIT_ACTIONS.seatingPlanSaved,
        resourceType: targetOrgId ? "organization" : "classroom_seating_plan",
        resourceId: String(targetOrgId ?? savedId),
        metadata: {
          planId: savedId,
          organizationId: targetOrgId,
          layoutMode: input.layoutMode,
          studentCount: input.students.length,
          separationPairsCount: input.separationPairs.length,
        },
      });

      return {
        plan: formatSeatingPlanDto(saved!),
      };
    }),

  /**
   * Deletes a classroom seating plan with strict ownership enforcement (`ownerUserId === ctx.user.id`).
   */
  deleteSeatingPlan: protectedProcedure
    .input(
      z
        .object({
          id: z.number().int().positive(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();

      const [existing] = await db
        .select()
        .from(classroomSeatingPlans)
        .where(eq(classroomSeatingPlans.id, input.id))
        .limit(1);

      if (!existing) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "خطة مقاعد الفصل المطلوبة غير موجودة.",
        });
      }

      if (existing.ownerUserId !== ctx.user.id) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "يُسمح بحذف خطة مقاعد الفصل لمالكها الأصلي فقط.",
        });
      }

      if (existing.organizationId !== null) {
        await requireActiveOrgMembership(db, ctx.user.id, existing.organizationId);
      }

      await db
        .delete(classroomSeatingPlans)
        .where(
          and(
            eq(classroomSeatingPlans.id, input.id),
            eq(classroomSeatingPlans.ownerUserId, ctx.user.id),
          ),
        );

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: SEATING_ROLLOVER_AUDIT_ACTIONS.seatingPlanDeleted,
        resourceType: existing.organizationId ? "organization" : "classroom_seating_plan",
        resourceId: String(existing.organizationId ?? existing.id),
        metadata: {
          planId: existing.id,
          organizationId: existing.organizationId,
        },
      });

      return {
        deleted: true as const,
        id: existing.id,
      };
    }),

  /**
   * Renders a visual RTL A4 classroom desk-grid PDF (`headerMode: "commercial"`,
   * `showMinistryLogo: false`, strictly HTML-escaped) via Chromium for either a persisted
   * `planId` or a direct unsaved seating preview payload.
   */
  exportSeatingChartPdf: protectedProcedure
    .input(
      z
        .object({
          planId: z.number().int().positive().optional(),
          titleAr: z.string().trim().min(2).max(200).optional(),
          classNameAr: z.string().trim().min(1).max(120).optional(),
          academicYear: z.string().trim().min(2).max(32).optional(),
          layoutMode: z.enum(CLASSROOM_SEATING_LAYOUT_MODES).optional(),
          rowsCount: z.number().int().min(1).max(12).optional(),
          colsCount: z.number().int().min(1).max(12).optional(),
          seats: z.array(classroomDeskSeatSchema).max(144).optional(),
          separationPairs: z.array(separationPairSchema).max(200).optional(),
          metrics: classroomSeatingMetricsSchema.nullable().optional(),
          notesAr: z.string().trim().max(500).nullable().optional(),
          schoolNameAr: z.string().trim().max(200).optional(),
          teacherNameAr: z.string().trim().max(160).optional(),
          themeId: z.string().trim().max(64).optional(),
          numeralMode: z.enum(["arabic_indic", "western"]).default("western"),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();

      let planPayload: BuildSeatingChartPdfHtmlInput;
      let resolvedOrgId: number | null = null;

      if (input.planId) {
        const [plan] = await db
          .select()
          .from(classroomSeatingPlans)
          .where(eq(classroomSeatingPlans.id, input.planId))
          .limit(1);

        if (!plan) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "خطة مقاعد الفصل المطلوبة غير موجودة.",
          });
        }

        let schoolNameAr = input.schoolNameAr?.trim() || "منصة SERS التعليمية";
        if (plan.organizationId !== null) {
          const orgCtx = await requireActiveOrgMembership(
            db,
            ctx.user.id,
            plan.organizationId,
          );
          resolvedOrgId = orgCtx.organizationId;
          schoolNameAr = input.schoolNameAr?.trim() || orgCtx.organizationName;
        } else if (plan.ownerUserId !== ctx.user.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "لا تملك صلاحية تصدير خطة مقاعد شخصية مملوكة لمستخدم آخر.",
          });
        }

        planPayload = {
          titleAr: plan.titleAr,
          classNameAr: plan.classNameAr,
          academicYear: plan.academicYear,
          schoolNameAr,
          teacherNameAr: input.teacherNameAr ?? ctx.user.name ?? null,
          layoutMode: plan.layoutMode,
          rowsCount: plan.rowsCount,
          colsCount: plan.colsCount,
          seats: plan.seatsJson ?? [],
          separationPairs: plan.separationPairsJson ?? [],
          metrics: plan.metricsJson ?? null,
          notesAr: plan.notesAr ?? null,
          themeId: input.themeId ?? "diriyah-emerald",
          numeralMode: input.numeralMode,
        };
      } else {
        if (!input.titleAr || !input.classNameAr || !input.seats) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "يجب تمرير معرّف خطة محفوظة أو بيانات الخريطة والمقاعد كاملة لتصدير ملف PDF.",
          });
        }

        planPayload = {
          titleAr: input.titleAr,
          classNameAr: input.classNameAr,
          academicYear: input.academicYear ?? "1448هـ",
          schoolNameAr: input.schoolNameAr?.trim() || "منصة SERS التعليمية",
          teacherNameAr: input.teacherNameAr ?? ctx.user.name ?? null,
          layoutMode: input.layoutMode ?? "rows",
          rowsCount: input.rowsCount ?? 4,
          colsCount: input.colsCount ?? 6,
          seats: input.seats,
          separationPairs: input.separationPairs ?? [],
          metrics: input.metrics ?? null,
          notesAr: input.notesAr ?? null,
          themeId: input.themeId ?? "diriyah-emerald",
          numeralMode: input.numeralMode,
        };
      }

      const html = buildSeatingChartPdfHtml(planPayload);
      const isLandscape = planPayload.colsCount >= 6;
      const pdfBuffer = await renderHtmlToPdf(html, {
        format: "A4",
        landscape: isLandscape,
        printBackground: true,
        embedOnlyFonts: true,
        numeralMode: planPayload.numeralMode,
      });

      const sha256 = sha256Hex(pdfBuffer);
      const stamp = toRiyadhIsoDate(new Date());
      const filename = `sers-seating-chart-${input.planId ?? "preview"}-${stamp}.pdf`;

      await db.insert(auditLogs).values({
        actorUserId: ctx.user.id,
        action: SEATING_ROLLOVER_AUDIT_ACTIONS.seatingChartExportedPdf,
        resourceType: resolvedOrgId ? "organization" : "classroom_seating_plan",
        resourceId: String(resolvedOrgId ?? input.planId ?? 0),
        metadata: {
          planId: input.planId ?? null,
          organizationId: resolvedOrgId,
          layoutMode: planPayload.layoutMode,
          bytes: pdfBuffer.byteLength,
          sha256,
        },
      });

      return {
        filename,
        mimeType: "application/pdf" as const,
        base64: pdfBuffer.toString("base64"),
        bytes: pdfBuffer.byteLength,
        sha256,
        headerMode: "commercial" as const,
        showMinistryLogo: false as const,
      };
    }),

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. M-06 Non-Destructive Academic Year Rollover Engine
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Dry-Run Preview (`M-06`): Strictly active org owner/principal/admin (`FORBIDDEN` otherwise).
   * Scans live MySQL 8.4 tables for the organization and returns exact non-destructive Faris/ETEC
   * archive counts, operational records to snapshot & carry over, and new-year readiness.
   */
  previewYearRollover: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          sourceAcademicYear: z.string().trim().min(2).max(32),
          targetAcademicYear: z.string().trim().min(2).max(32),
        })
        .strict(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgCtx = await requireYearRolloverAdmin(
        db,
        ctx.user.id,
        input.organizationId,
        "معاينة ترحيل العام الدراسي",
      );

      if (input.sourceAcademicYear === input.targetAcademicYear) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "يجب أن يختلف العام الدراسي المصدر عن العام الدراسي المستهدف.",
        });
      }

      const [existing] = await db
        .select({
          id: academicYearRollovers.id,
          receiptCode: academicYearRollovers.receiptCode,
          executedAt: academicYearRollovers.executedAt,
        })
        .from(academicYearRollovers)
        .where(
          and(
            eq(academicYearRollovers.organizationId, input.organizationId),
            eq(academicYearRollovers.sourceAcademicYear, input.sourceAcademicYear),
            eq(academicYearRollovers.targetAcademicYear, input.targetAcademicYear),
          ),
        )
        .limit(1);

      const scan = await scanOrgRolloverState(
        db,
        input.organizationId,
        input.sourceAcademicYear,
        input.targetAcademicYear,
      );

      return {
        organizationId: orgCtx.organizationId,
        organizationName: orgCtx.organizationName,
        sourceAcademicYear: input.sourceAcademicYear,
        targetAcademicYear: input.targetAcademicYear,
        alreadyExecuted: Boolean(existing),
        existingRolloverId: existing?.id ?? null,
        existingReceiptCode: existing?.receiptCode ?? null,
        existingExecutedAt: existing?.executedAt ? existing.executedAt.toISOString() : null,
        confirmPhraseRequired: YEAR_ROLLOVER_CONFIRM_PHRASE,
        nonDestructiveGuaranteeAr: YEAR_ROLLOVER_GUARANTEE_AR,
        estimatedReadinessPct: scan.estimatedReadinessPct,
        readinessChecklistAr: scan.readinessChecklistAr,
        preservedArchiveCounts: scan.preservedArchiveCounts,
        carriedOverSnapshot: scan.carriedOverSnapshot,
        draftsEligibleForOptionalReset: {
          draftExamSessionsCount: scan.draftExamSessionsCount,
          activeDutyRostersCount: scan.activeDutyRostersCount,
          totalCount: scan.draftExamSessionsCount + scan.activeDutyRostersCount,
        },
      };
    }),

  /**
   * Executes Non-Destructive Academic Year Rollover (`M-06`):
   * - Strictly active org owner/principal/admin (`FORBIDDEN` otherwise).
   * - Enforces exact Arabic confirmation phrase (`ترحيل العام الدراسي وحفظ الأرشيف`).
   * - Atomically blocks duplicate `(organizationId, sourceAcademicYear, targetAcademicYear)` with
   *   `409 CONFLICT` (`YEAR_ROLLOVER_DUPLICATE`).
   * - Snapshots historical counts & carried-over operational summary into `academic_year_rollovers`
   *   with SHA-256 integrity hash + receipt code.
   * - Optionally archives carried-over operational drafts (`resetOperationalDrafts: true`) while
   *   keeping 100% of historical Faris/ETEC portfolios, workItems, assets, evidence links, and
   *   standards completely untouched & read-only!
   * - Logs immutable `audit_logs`.
   */
  executeYearRollover: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          sourceAcademicYear: z.string().trim().min(2).max(32),
          targetAcademicYear: z.string().trim().min(2).max(32),
          confirmPhrase: z.string().min(1).max(120),
          resetOperationalDrafts: z.boolean().default(false),
          notesAr: z.string().trim().max(500).nullable().optional(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgCtx = await requireYearRolloverAdmin(
        db,
        ctx.user.id,
        input.organizationId,
        "تنفيذ ترحيل العام الدراسي وحفظ الأرشيف",
      );

      if (input.sourceAcademicYear === input.targetAcademicYear) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "يجب أن يختلف العام الدراسي المصدر عن العام الدراسي المستهدف.",
        });
      }

      if (!isExactYearRolloverConfirmPhrase(input.confirmPhrase)) {
        await db
          .insert(auditLogs)
          .values({
            actorUserId: ctx.user.id,
            action: SEATING_ROLLOVER_AUDIT_ACTIONS.yearRolloverRejectedPhrase,
            resourceType: "organization",
            resourceId: String(input.organizationId),
            metadata: {
              organizationId: input.organizationId,
              sourceAcademicYear: input.sourceAcademicYear,
              targetAcademicYear: input.targetAcademicYear,
              reason: "confirmation_phrase_mismatch",
            },
          })
          .catch(() => undefined);

        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `${YEAR_ROLLOVER_CONFIRM_MISMATCH_CODE}: يجب كتابة عبارة التأكيد حرفياً: «${YEAR_ROLLOVER_CONFIRM_PHRASE}» لإتمام ترحيل العام الدراسي.`,
        });
      }

      const now = nowUtcSecond();
      const receiptCode = buildYearRolloverReceiptCode();
      const confirmationPhraseHash = sha256Hex(YEAR_ROLLOVER_CONFIRM_PHRASE);

      let createdRow: AcademicYearRollover;
      try {
        createdRow = await db.transaction(async tx => {
          const [existing] = await tx
            .select({ id: academicYearRollovers.id, receiptCode: academicYearRollovers.receiptCode })
            .from(academicYearRollovers)
            .where(
              and(
                eq(academicYearRollovers.organizationId, input.organizationId),
                eq(academicYearRollovers.sourceAcademicYear, input.sourceAcademicYear),
                eq(academicYearRollovers.targetAcademicYear, input.targetAcademicYear),
              ),
            )
            .limit(1);

          if (existing) {
            throw new TRPCError({
              code: "CONFLICT",
              message: `${YEAR_ROLLOVER_DUPLICATE_CODE}: تم تنفيذ ترحيل العام الدراسي من «${input.sourceAcademicYear}» إلى «${input.targetAcademicYear}» مسبقاً (${existing.receiptCode}) ولا يمكن تكراره.`,
            });
          }

          // Pre-archive scan so carried-over snapshot reflects live state accurately
          const preScan = await scanOrgRolloverState(
            tx,
            input.organizationId,
            input.sourceAcademicYear,
            input.targetAcademicYear,
            0,
          );

          // Optional non-destructive archival of carried-over operational drafts ONLY.
          // NEVER touches historical portfolios, workItems, assets, uploadedFiles, evidence links, or standards!
          let actualDraftsResetCount = 0;
          if (input.resetOperationalDrafts) {
            if (preScan.draftExamSessionsCount > 0) {
              await tx
                .update(examSessions)
                .set({ status: "archived" })
                .where(
                  and(
                    eq(examSessions.organizationId, input.organizationId),
                    eq(examSessions.status, "draft"),
                  ),
                );
              actualDraftsResetCount += preScan.draftExamSessionsCount;
            }
            if (preScan.activeDutyRostersCount > 0) {
              await tx
                .update(timingDutyRosters)
                .set({ isActive: false })
                .where(
                  and(
                    eq(timingDutyRosters.organizationId, input.organizationId),
                    eq(timingDutyRosters.isActive, true),
                  ),
                );
              actualDraftsResetCount += preScan.activeDutyRostersCount;
            }
          }

          const finalCarriedOverSnapshot: YearRolloverCarriedOverSnapshot = {
            ...preScan.carriedOverSnapshot,
            draftsResetCount: actualDraftsResetCount,
          };

          const integrityHashSha256 = computeYearRolloverIntegrityHash({
            organizationId: input.organizationId,
            sourceAcademicYear: input.sourceAcademicYear,
            targetAcademicYear: input.targetAcademicYear,
            executedByUserId: ctx.user.id,
            resetOperationalDrafts: input.resetOperationalDrafts,
            preservedArchiveCounts: preScan.preservedArchiveCounts,
            carriedOverSnapshot: finalCarriedOverSnapshot,
            receiptCode,
            executedAtIso: now.toISOString(),
          });

          const [insertRes] = await tx.insert(academicYearRollovers).values({
            organizationId: input.organizationId,
            sourceAcademicYear: input.sourceAcademicYear,
            targetAcademicYear: input.targetAcademicYear,
            status: "completed",
            executedByUserId: ctx.user.id,
            confirmationPhraseHash,
            resetOperationalDrafts: input.resetOperationalDrafts,
            preservedArchiveCountsJson: preScan.preservedArchiveCounts,
            carriedOverSnapshotJson: finalCarriedOverSnapshot,
            integrityHashSha256,
            receiptCode,
            notesAr: input.notesAr ?? null,
            executedAt: now,
          });

          const rolloverId = Number(insertRes.insertId);

          await tx.insert(auditLogs).values({
            actorUserId: ctx.user.id,
            action: SEATING_ROLLOVER_AUDIT_ACTIONS.yearRolloverExecuted,
            resourceType: "organization",
            resourceId: String(input.organizationId),
            metadata: {
              organizationId: input.organizationId,
              rolloverId,
              sourceAcademicYear: input.sourceAcademicYear,
              targetAcademicYear: input.targetAcademicYear,
              receiptCode,
              integrityHashSha256,
              totalProtectedRecords:
                preScan.preservedArchiveCounts.totalProtectedRecords,
              resetOperationalDrafts: input.resetOperationalDrafts,
              draftsResetCount: actualDraftsResetCount,
            },
          });

          const [saved] = await tx
            .select()
            .from(academicYearRollovers)
            .where(eq(academicYearRollovers.id, rolloverId))
            .limit(1);

          return saved!;
        });
      } catch (err) {
        if (err instanceof TRPCError) throw err;
        if (isDuplicateKeyError(err)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${YEAR_ROLLOVER_DUPLICATE_CODE}: تم تنفيذ ترحيل العام الدراسي من «${input.sourceAcademicYear}» إلى «${input.targetAcademicYear}» مسبقاً ولا يمكن تكراره.`,
          });
        }
        throw err;
      }

      const dto = formatYearRolloverDto(createdRow);
      return {
        executed: true as const,
        organizationName: orgCtx.organizationName,
        rollover: dto,
        guaranteeSummaryAr: `تم ترحيل العام الدراسي لمدرسة «${orgCtx.organizationName}» من «${dto.sourceAcademicYear}» إلى «${dto.targetAcademicYear}» بإيصال (${dto.receiptCode}) وحفظ ${dto.preservedArchiveCounts.totalProtectedRecords} سجل تاريخي دون أي حذف.`,
      };
    }),

  /**
   * Lists completed academic year rollovers for an active organization.
   * Strictly active org membership scoped (`memberships.status = "active"`).
   */
  listYearRollovers: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive(),
          limit: z.number().int().min(1).max(50).default(20),
        })
        .strict(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const orgCtx = await requireActiveOrgMembership(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const rows = await db
        .select()
        .from(academicYearRollovers)
        .where(eq(academicYearRollovers.organizationId, input.organizationId))
        .orderBy(desc(academicYearRollovers.executedAt), desc(academicYearRollovers.id))
        .limit(input.limit);

      return {
        organizationId: orgCtx.organizationId,
        organizationName: orgCtx.organizationName,
        canExecuteRollover: orgCtx.isOrgLeadership,
        confirmPhraseRequired: YEAR_ROLLOVER_CONFIRM_PHRASE,
        nonDestructiveGuaranteeAr: YEAR_ROLLOVER_GUARANTEE_AR,
        rollovers: rows.map(formatYearRolloverDto),
      };
    }),
});

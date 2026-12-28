/**
 * SERS v8.2-S13 — Activity Ceiling (10% ACT-CLUB `409`), 40-Hour High School
 * Volunteering (6h School Day / 8h Holiday Cap & Time-Overlap `409`), School
 * Radio (`act_radio_episodes` with Optimistic `revision` Lock `409` & A4 PDF),
 * and Cultural Ambassador «حيّاك / نهتم بك» + 13 Partnership Forms (`KS-12`,
 * `PRT-01..PRT-13`) tRPC Router.
 *
 * Security, Privacy & Saudi MoE Invariants:
 * - Strict active organization membership (`memberships.status = "active"`) on
 *   ALL protected routes; suspended / pending / cross-org callers receive `403`.
 * - Hard `409 CONFLICT` on:
 *   1. `ACTIVITY_CEILING_10PCT_EXCEEDED`: class-period activities exceeding 10%
 *      of the grade's term instructional quota, returning 2 actionable Arabic
 *      alternatives (reschedule outside class hours / shift to next term).
 *   2. `VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED`: exceeding 6h on a school day,
 *      exceeding 8h on a holiday, or any overlapping time window for the same
 *      `studentAliasId` on the same date (including cross-dayType cap bypass).
 *   3. `RADIO_REVISION_CONFLICT`: stale `expectedRevision` on episode update or
 *      status transition (optimistic concurrency lock).
 * - Zero `|| 20` silent participant count fallback: `participantsCount` must be
 *   an explicit positive integer (`>= 1`).
 * - Independent commercial SERS PDFs (`headerMode: "commercial"`,
 *   `showMinistryLogo: false`), strict HTML escaping via `renderSmartDocumentHtml`,
 *   official Saudi MoE terminology («مدير المدرسة»), zero forbidden legacy copy.
 */

import { and, asc, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, organizations } from "../drizzle/domain-core";
import { auditLogs } from "../drizzle/schema";
import {
  actClubSessions,
  actRadioEpisodes,
  actVolunteerLogs,
  partnershipCultureRecords,
  type ActClubSession,
  type ActRadioEpisode,
  type ActVolunteerLog,
  type PartnershipCultureRecord,
} from "../drizzle/specialist-deepening";
import type { NumeralMode } from "../shared/arabic-plural";
import {
  ACT_CLUB_DOMAIN_LABELS_AR,
  ACT_CLUB_DOMAINS,
  ACT_SCHEDULED_SLOT_LABELS_AR,
  ACT_SCHEDULED_SLOTS,
  ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
  ACTIVITY_CEILING_PERCENT_DEFAULT,
  computeRadioEpisodeReadiness,
  computeStudentVolunteerProgress40h,
  evaluateActivityCeiling10Pct,
  getPartnershipFormByCode,
  PARTNERSHIP_FORM_CODES,
  PARTNERSHIP_FORMS_13,
  PARTNERSHIP_PROGRAM_TRACK_LABELS_AR,
  PARTNERSHIP_PROGRAM_TRACKS,
  PARTNERSHIP_RECORD_STATUSES,
  RADIO_EPISODE_STATUS_LABELS_AR,
  RADIO_EPISODE_STATUSES,
  RADIO_REVISION_CONFLICT_CODE,
  validateVolunteerHoursEntry,
  VOLUNTEER_CATEGORIES,
  VOLUNTEER_CATEGORY_LABELS_AR,
  VOLUNTEER_DAY_TYPE_LABELS_AR,
  VOLUNTEER_DAY_TYPES,
  VOLUNTEER_GRADUATION_TARGET_HOURS,
  VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
  VOLUNTEER_MAX_HOURS_HOLIDAY,
  VOLUNTEER_MAX_HOURS_SCHOOL_DAY,
  VOLUNTEER_VERIFICATION_STATUSES,
  type ActClubDomain,
  type ActScheduledSlot,
  type PartnershipFormCode,
  type PartnershipProgramTrack,
  type PartnershipRecordStatus,
  type RadioEpisodeSegment,
  type RadioEpisodeStatus,
  type VolunteerCategory,
  type VolunteerDayType,
  type VolunteerVerificationStatus,
} from "../shared/specialist-deepening-contracts";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { renderHtmlToPdf, renderSmartDocumentHtml } from "./pdf-renderer";

// ─── Internal Helpers & Authorization Guards ─────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

const VOLUNTEER_VERIFICATION_STATUS_LABELS_AR: Readonly<
  Record<VolunteerVerificationStatus, string>
> = {
  registered: "مسجّل بانتظار الاعتماد",
  verified: "معتمد ومحتسب للتخرج",
  rejected: "مرفوض",
};

const PARTNERSHIP_RECORD_STATUS_LABELS_AR: Readonly<
  Record<PartnershipRecordStatus, string>
> = {
  draft: "مسودة",
  published: "منشور وموثّق",
  completed: "مكتمل التنفيذ",
  archived: "مؤرشف",
};

const RADIO_SEGMENT_KIND_LABELS_AR: Readonly<Record<string, string>> = {
  intro: "المقدمة والافتتاح",
  quran: "القرآن الكريم",
  hadith: "الحديث الشريف",
  wisdom: "حكمة اليوم",
  word: "كلمة الصباح",
  poem: "فقرة شعرية / أدبية",
  info: "هل تعلم / معلومة إثرائية",
  news: "الأخبار المدرسية",
  awareness: "فقرة توعوية",
  dua: "الدعاء والختام",
  custom: "فقرة إضافية",
};

async function requireDb(): Promise<DbInstance> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة حالياً.",
    });
  }
  return db;
}

function getTodayRiyadhDateIso(): string {
  const now = new Date();
  const riyadhMs = now.getTime() + 3 * 60 * 60 * 1000;
  return new Date(riyadhMs).toISOString().slice(0, 10);
}

function affectedRowsOf(value: unknown): number {
  const result = Array.isArray(value) ? value[0] : value;
  return result && typeof result === "object" && "affectedRows" in result
    ? Number((result as { affectedRows?: number }).affectedRows ?? 0)
    : 0;
}

function insertIdOf(value: unknown): number {
  const result = Array.isArray(value) ? value[0] : value;
  return result && typeof result === "object" && "insertId" in result
    ? Number((result as { insertId?: number }).insertId ?? 0)
    : 0;
}

function sanitizeFilenameSegment(raw: string): string {
  const ascii = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || "sers-activity";
}

function formatMinutesToHhMm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(totalMinutes)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

async function assertActiveOrgMembership(
  db: DbLike,
  organizationId: number,
  userId: number,
) {
  const [org] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "المدرسة المطلوبة غير موجودة.",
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
      message: "لا تملك عضوية نشطة في هذه المدرسة.",
    });
  }

  return { org, membership };
}

async function resolveActiveOrg(
  db: DbLike,
  userId: number,
  requestedOrganizationId?: number,
): Promise<{
  org: { id: number; name: string };
  membership: { id: number; role: string; status: string };
}> {
  if (requestedOrganizationId !== undefined) {
    return assertActiveOrgMembership(db, requestedOrganizationId, userId);
  }

  const [first] = await db
    .select({
      orgId: organizations.id,
      orgName: organizations.name,
      membershipId: memberships.id,
      role: memberships.role,
      status: memberships.status,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(eq(memberships.userId, userId), eq(memberships.status, "active")),
    )
    .orderBy(asc(memberships.id))
    .limit(1);

  if (!first) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "لا توجد مدرسة نشطة مرتبطة بحسابك حالياً.",
    });
  }

  return {
    org: { id: first.orgId, name: first.orgName },
    membership: {
      id: first.membershipId,
      role: first.role,
      status: first.status,
    },
  };
}

async function writeActivityAuditLog(
  db: DbLike,
  params: {
    userId: number;
    action: string;
    resourceType: string;
    resourceId?: string | number | null;
    metadata?: Record<string, string | number | boolean | null>;
  },
) {
  await db.insert(auditLogs).values({
    actorUserId: params.userId,
    action: params.action,
    resourceType: params.resourceType,
    resourceId:
      params.resourceId !== undefined && params.resourceId !== null
        ? String(params.resourceId)
        : null,
    metadata: params.metadata ?? null,
  });
}

// ─── Strongly Typed DTO Formatters ───────────────────────────────────────────

function formatClubSessionView(row: ActClubSession) {
  const clubDomain = row.clubDomain as ActClubDomain;
  const scheduledSlot = row.scheduledSlot as ActScheduledSlot;
  return {
    id: row.id,
    organizationId: row.organizationId,
    gradeCode: row.gradeCode,
    gradeLabelAr: row.gradeLabelAr,
    academicTerm: row.academicTerm,
    clubNameAr: row.clubNameAr,
    clubDomain,
    clubDomainLabelAr: ACT_CLUB_DOMAIN_LABELS_AR[clubDomain],
    activityTitleAr: row.activityTitleAr,
    sessionDateIso: row.sessionDateIso,
    scheduledSlot,
    scheduledSlotLabelAr: ACT_SCHEDULED_SLOT_LABELS_AR[scheduledSlot],
    periodsConsumed: row.periodsConsumed,
    termQuotaPeriods: row.termQuotaPeriods,
    participantsCount: row.participantsCount,
    notesAr: row.notesAr ?? null,
    createdByUserId: row.createdByUserId,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function formatVolunteerLogView(row: ActVolunteerLog) {
  const category = row.category as VolunteerCategory;
  const dayType = row.dayType as VolunteerDayType;
  const verificationStatus = row.verificationStatus as VolunteerVerificationStatus;
  return {
    id: row.id,
    organizationId: row.organizationId,
    studentAliasId: row.studentAliasId,
    studentGradeLabelAr: row.studentGradeLabelAr ?? null,
    academicYear: row.academicYear,
    opportunityTitleAr: row.opportunityTitleAr,
    category,
    categoryLabelAr: VOLUNTEER_CATEGORY_LABELS_AR[category],
    activityDateIso: row.activityDateIso,
    dayType,
    dayTypeLabelAr: VOLUNTEER_DAY_TYPE_LABELS_AR[dayType],
    startMinutes: row.startMinutes,
    endMinutes: row.endMinutes,
    startTimeLabel: formatMinutesToHhMm(row.startMinutes),
    endTimeLabel: formatMinutesToHhMm(row.endMinutes),
    hoursDecimal: Number(row.hoursDecimal),
    verificationStatus,
    verificationStatusLabelAr:
      VOLUNTEER_VERIFICATION_STATUS_LABELS_AR[verificationStatus],
    externalPlatformRef: row.externalPlatformRef ?? null,
    notesAr: row.notesAr ?? null,
    verifiedByUserId: row.verifiedByUserId ?? null,
    createdByUserId: row.createdByUserId,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function formatRadioEpisodeView(row: ActRadioEpisode) {
  const status = row.status as RadioEpisodeStatus;
  const segments: RadioEpisodeSegment[] = Array.isArray(row.segmentsJson)
    ? row.segmentsJson
    : [];
  const totalDurationMinutes = segments.reduce(
    (sum, s) => sum + Math.max(0, Number(s.durationMinutes) || 0),
    0,
  );
  return {
    id: row.id,
    organizationId: row.organizationId,
    titleAr: row.titleAr,
    episodeDateIso: row.episodeDateIso,
    themeTopicAr: row.themeTopicAr,
    linkedModuleCode: row.linkedModuleCode ?? null,
    gradeScopeAr: row.gradeScopeAr ?? null,
    supervisorNameAr: row.supervisorNameAr ?? null,
    segments,
    segmentsCount: segments.length,
    totalDurationMinutes,
    readinessScore: row.readinessScore,
    status,
    statusLabelAr: RADIO_EPISODE_STATUS_LABELS_AR[status],
    revision: row.revision,
    createdByUserId: row.createdByUserId,
    updatedByUserId: row.updatedByUserId,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

function formatPartnershipRecordView(row: PartnershipCultureRecord) {
  const programTrack = row.programTrack as PartnershipProgramTrack;
  const status = row.status as PartnershipRecordStatus;
  const formMeta = getPartnershipFormByCode(row.formCode);
  return {
    id: row.id,
    organizationId: row.organizationId,
    formCode: row.formCode as PartnershipFormCode,
    formTitleAr: formMeta?.titleAr ?? row.titleAr,
    etecIndicator: formMeta?.etecIndicator ?? "ETEC 1-3-1-1",
    programTrack,
    programTrackLabelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR[programTrack],
    titleAr: row.titleAr,
    academicYear: row.academicYear,
    eventDateIso: row.eventDateIso,
    partnerNameAr: row.partnerNameAr ?? null,
    ambassadorNameAr: row.ambassadorNameAr ?? null,
    beneficiariesCount: row.beneficiariesCount,
    summaryAr: row.summaryAr,
    formFields:
      row.formFieldsJson && typeof row.formFieldsJson === "object"
        ? row.formFieldsJson
        : {},
    status,
    statusLabelAr: PARTNERSHIP_RECORD_STATUS_LABELS_AR[status],
    createdByUserId: row.createdByUserId,
    createdAtIso: row.createdAt.toISOString(),
    updatedAtIso: row.updatedAt.toISOString(),
  };
}

// ─── Commercial RTL A4 PDF HTML Builders (Escaped via renderSmartDocumentHtml) ─

export function buildRadioScriptPdfHtml(params: {
  readonly schoolNameAr: string;
  readonly episode: ActRadioEpisode;
  readonly issuedDateIso: string;
  readonly numeralMode?: NumeralMode;
  readonly themeId?: string;
}): string {
  const segments: RadioEpisodeSegment[] = Array.isArray(params.episode.segmentsJson)
    ? params.episode.segmentsJson
    : [];
  const totalDurationMinutes = segments.reduce(
    (sum, seg) => sum + Math.max(0, Number(seg.durationMinutes) || 0),
    0,
  );
  const status = params.episode.status as RadioEpisodeStatus;

  const tableRows: string[][] =
    segments.length > 0
      ? segments.map((seg, idx) => [
          String(idx + 1),
          RADIO_SEGMENT_KIND_LABELS_AR[seg.kind] ?? seg.kind,
          seg.titleAr,
          seg.presenterNameAr,
          `${seg.durationMinutes} د`,
        ])
      : [["1", "—", "لا توجد فقرات مسجلة", "—", "0 د"]];

  const sections: Array<{ title: string; body: string }> = segments.map(
    (seg, idx) => ({
      title: `الفقرة ${idx + 1}: ${seg.titleAr} (${RADIO_SEGMENT_KIND_LABELS_AR[seg.kind] ?? seg.kind} — تقديم: ${seg.presenterNameAr})`,
      body: seg.scriptAr,
    }),
  );

  if (sections.length === 0) {
    sections.push({
      title: "ملاحظة الإعداد",
      body: "لم تُضف فقرات نصية مكتملة بعد لهذه الحلقة الإذاعية.",
    });
  }

  return renderSmartDocumentHtml({
    code: `ACT-RADIO-${params.episode.id}`,
    titleAr: `نص برنامج الإذاعة المدرسية: ${params.episode.titleAr}`,
    subtitleAr: `الموضوع المحوري: ${params.episode.themeTopicAr}`,
    schoolName: params.schoolNameAr,
    hijriDate: params.issuedDateIso,
    themeId: params.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: params.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: params.schoolNameAr,
      subtitleAr: "النشاط الطلابي — منظومة الإذاعة المدرسية الصباحية (ACT-RADIO)",
      linesAr: [
        `تاريخ البث: ${params.episode.episodeDateIso} · الحالة: ${RADIO_EPISODE_STATUS_LABELS_AR[status]}`,
        `المشرف: ${params.episode.supervisorNameAr || "رائد النشاط الطلابي"} · الإصدار الموثّق: v${params.episode.revision}`,
      ],
    },
    metaFields: [
      { label: "عنوان الإذاعة", value: params.episode.titleAr },
      { label: "تاريخ التنفيذ", value: params.episode.episodeDateIso },
      { label: "الموضوع المحوري", value: params.episode.themeTopicAr },
      { label: "النطاق / الصفوف", value: params.episode.gradeScopeAr || "جميع صفوف المدرسة" },
      { label: "المشرف على الإذاعة", value: params.episode.supervisorNameAr || "رائد النشاط الطلابي" },
      { label: "الوحدة المرتبطة", value: params.episode.linkedModuleCode || "ACT-CLUB" },
    ],
    kpis: [
      { label: "عدد الفقرات", value: String(segments.length) },
      { label: "المدة الإجمالية", value: `${totalDurationMinutes} دقيقة` },
      { label: "نسبة الجاهزية", value: `${params.episode.readinessScore}%` },
      { label: "رقم الإصدار", value: `v${params.episode.revision}` },
    ],
    table: {
      headers: ["م", "نوع الفقرة", "عنوان الفقرة", "الطالب المقدّم", "المدة"],
      rows: tableRows,
    },
    sections,
    signers: [
      {
        roleTitle: "مشرف الإذاعة المدرسية",
        name: params.episode.supervisorNameAr || "التوقيع والختم",
      },
      {
        roleTitle: "رائد النشاط الطلابي",
        name: "التوقيع والختم",
      },
      {
        roleTitle: "مدير المدرسة",
        name: "التوقيع والختم",
      },
    ],
  });
}

export function buildPartnershipFormPdfHtml(params: {
  readonly formCode: PartnershipFormCode;
  readonly schoolNameAr: string;
  readonly record?: PartnershipCultureRecord | null;
  readonly titleAr?: string;
  readonly academicYear?: string;
  readonly eventDateIso?: string;
  readonly partnerNameAr?: string;
  readonly ambassadorNameAr?: string;
  readonly beneficiariesCount?: number;
  readonly summaryAr?: string;
  readonly formFields?: Record<string, string>;
  readonly issuedDateIso: string;
  readonly numeralMode?: NumeralMode;
  readonly themeId?: string;
}): string {
  const form = getPartnershipFormByCode(params.formCode);
  if (!form) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `نموذج الشراكة والثقافة المؤسسية (${params.formCode}) غير موجود.`,
    });
  }

  const effectiveTitleAr =
    params.record?.titleAr ?? params.titleAr?.trim() ?? form.titleAr;
  const effectiveYear =
    params.record?.academicYear ?? params.academicYear?.trim() ?? "1448هـ";
  const effectiveEventDate =
    params.record?.eventDateIso ??
    params.eventDateIso?.trim() ??
    params.issuedDateIso;
  const effectivePartner =
    params.record?.partnerNameAr ??
    params.partnerNameAr?.trim() ??
    "الشركاء وأولياء الأمور";
  const effectiveAmbassador =
    params.record?.ambassadorNameAr ??
    params.ambassadorNameAr?.trim() ??
    "سفير الثقافة المؤسسية";
  const effectiveBeneficiaries =
    params.record?.beneficiariesCount ?? params.beneficiariesCount ?? 0;
  const effectiveSummary =
    params.record?.summaryAr ?? params.summaryAr?.trim() ?? form.summaryAr;

  const mergedFields: Record<string, string> = {
    ...(params.record?.formFieldsJson &&
    typeof params.record.formFieldsJson === "object"
      ? params.record.formFieldsJson
      : {}),
    ...(params.formFields ?? {}),
  };

  const fieldLabelMap = new Map<string, string>(
    form.defaultFieldKeys.map(f => [f.key, f.labelAr]),
  );

  const tableRows: string[][] = [];
  let rowIndex = 1;
  for (const fieldDef of form.defaultFieldKeys) {
    const val = mergedFields[fieldDef.key]?.trim();
    tableRows.push([
      String(rowIndex++),
      fieldDef.labelAr,
      val && val.length > 0 ? val : "................................................",
    ]);
  }
  for (const [key, rawVal] of Object.entries(mergedFields)) {
    if (fieldLabelMap.has(key)) continue;
    const val = rawVal.trim();
    if (!val) continue;
    tableRows.push([String(rowIndex++), key, val]);
  }

  const sections: Array<{ title: string; body: string }> = [
    {
      title: "الوصف التنظيمي للنموذج ومواءمته مع التقويم المدرسي",
      body: `${form.summaryAr}\nالفئة المستهدفة: ${form.targetAudienceAr}\nالمؤشر المرتبط: ${form.etecIndicator}`,
    },
    {
      title: "ملخص التنفيذ والمبادرة الموثّقة",
      body: effectiveSummary,
    },
  ];

  return renderSmartDocumentHtml({
    code: form.code,
    titleAr: form.titleAr,
    subtitleAr: `${effectiveTitleAr} — ${form.trackLabelAr}`,
    schoolName: params.schoolNameAr,
    academicYear: effectiveYear,
    hijriDate: params.issuedDateIso,
    themeId: params.themeId ?? "diriyah-emerald",
    layoutMasterId: "L4",
    numeralMode: params.numeralMode ?? "western",
    headerMode: "commercial",
    showMinistryLogo: false,
    commercialIssuer: {
      titleAr: params.schoolNameAr,
      subtitleAr: `حزمة سفير الثقافة المؤسسية «حيّاك / نهتم بك» والشراكة المجتمعية (13 نموذجاً — KS-12)`,
      linesAr: [
        `رمز النموذج: ${form.code} · المسار: ${form.trackLabelAr}`,
        `مؤشر الجودة المرتبط: ${form.etecIndicator} · تاريخ التنفيذ: ${effectiveEventDate}`,
      ],
    },
    metaFields: [
      { label: "رمز النموذج", value: form.code },
      { label: "المسار البرامجي", value: form.trackLabelAr },
      { label: "العام الدراسي", value: effectiveYear },
      { label: "تاريخ الفعالية / التوثيق", value: effectiveEventDate },
      { label: "الجهة الشريكة / المستفيدة", value: effectivePartner },
      { label: "سفير الثقافة / المنسق", value: effectiveAmbassador },
    ],
    kpis: [
      { label: "رمز النموذج", value: form.code },
      { label: "عدد المستفيدين", value: String(effectiveBeneficiaries) },
      { label: "مؤشر ETEC", value: form.etecIndicator },
      { label: "تاريخ الإصدار", value: params.issuedDateIso },
    ],
    table: {
      headers: ["م", "البند التوثيقي", "البيان / التفاصيل المعتمدة"],
      rows: tableRows,
    },
    sections,
    signers: [
      {
        roleTitle: "سفير الثقافة المؤسسية / منسق الشراكة",
        name: effectiveAmbassador,
      },
      {
        roleTitle: "رائد النشاط الطلابي",
        name: "التوقيع والختم",
      },
      {
        roleTitle: "مدير المدرسة",
        name: "التوقيع والختم",
      },
    ],
  });
}

// ─── Zod Validation Schemas ──────────────────────────────────────────────────

const radioSegmentSchema = z.object({
  id: z.string().trim().min(1).max(64),
  kind: z.string().trim().min(1).max(48),
  titleAr: z.string().trim().min(2).max(160),
  presenterNameAr: z.string().trim().min(1).max(120),
  scriptAr: z.string().trim().min(2).max(4000),
  durationMinutes: z.number().int().min(1).max(30).default(2),
});

// ─── Main tRPC Router (`activityCultureRouter`) ──────────────────────────────

export const activityCultureRouter = router({
  // ── 1A. ACT-CLUB: Log Club Activity Session (Hard 409 10% Ceiling Guard) ──
  logClubActivitySession: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        gradeCode: z.string().trim().min(1).max(64),
        gradeLabelAr: z.string().trim().min(2).max(120),
        academicTerm: z.string().trim().min(2).max(64).default("1448-T2"),
        clubNameAr: z.string().trim().min(2).max(180),
        clubDomain: z.enum(ACT_CLUB_DOMAINS).default("cultural"),
        activityTitleAr: z.string().trim().min(3).max(200),
        sessionDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        scheduledSlot: z.enum(ACT_SCHEDULED_SLOTS).default("class_period"),
        periodsConsumed: z.number().int().min(0).max(100),
        termQuotaPeriods: z.number().int().min(10).max(2000).default(420),
        /** Explicit positive integer — eliminates legacy silent `|| 20` fallback! */
        participantsCount: z.number().int().min(1).max(5000),
        notesAr: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const result = await db.transaction(async tx => {
        // Serialize concurrent activity-ceiling checks per organization under
        // MySQL 8.4 InnoDB REPEATABLE READ to prevent phantom-insert races.
        await tx
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, org.id))
          .limit(1)
          .for("update");

        const existing = await tx
          .select({
            id: actClubSessions.id,
            periodsConsumed: actClubSessions.periodsConsumed,
            scheduledSlot: actClubSessions.scheduledSlot,
            termQuotaPeriods: actClubSessions.termQuotaPeriods,
          })
          .from(actClubSessions)
          .where(
            and(
              eq(actClubSessions.organizationId, org.id),
              eq(actClubSessions.gradeCode, input.gradeCode),
              eq(actClubSessions.academicTerm, input.academicTerm),
            ),
          )
          .for("update");

        const consumedPeriodsBefore = existing.reduce(
          (sum, row) =>
            sum +
            (row.scheduledSlot === "class_period" ? row.periodsConsumed : 0),
          0,
        );

        const evaluation = evaluateActivityCeiling10Pct({
          termQuotaPeriods: input.termQuotaPeriods,
          consumedPeriodsBefore,
          requestedPeriods: input.periodsConsumed,
          scheduledSlot: input.scheduledSlot,
          ceilingPercent: ACTIVITY_CEILING_PERCENT_DEFAULT,
        });

        if (evaluation.exceeded) {
          const alternativesSummary = evaluation.alternatives
            .map((alt, idx) => `(${idx + 1}) ${alt.titleAr}: ${alt.descriptionAr}`)
            .join(" | ");
          throw new TRPCError({
            code: "CONFLICT",
            message: `${evaluation.messageAr ?? ACTIVITY_CEILING_10PCT_EXCEEDED_CODE} البدائل العملية المتاحة: ${alternativesSummary}`,
            cause: {
              code: ACTIVITY_CEILING_10PCT_EXCEEDED_CODE,
              evaluation,
              alternatives: evaluation.alternatives,
            },
          });
        }

        const inserted = await tx.insert(actClubSessions).values({
          organizationId: org.id,
          gradeCode: input.gradeCode,
          gradeLabelAr: input.gradeLabelAr,
          academicTerm: input.academicTerm,
          clubNameAr: input.clubNameAr,
          clubDomain: input.clubDomain,
          activityTitleAr: input.activityTitleAr,
          sessionDateIso: input.sessionDateIso,
          scheduledSlot: input.scheduledSlot,
          periodsConsumed: evaluation.effectiveRequestedPeriods,
          termQuotaPeriods: evaluation.termQuotaPeriods,
          participantsCount: input.participantsCount,
          notesAr: input.notesAr ?? null,
          createdByUserId: ctx.user.id,
        });

        const sessionId = insertIdOf(inserted);
        await writeActivityAuditLog(tx, {
          userId: ctx.user.id,
          action: "act_club.session.create",
          resourceType: "act_club_session",
          resourceId: sessionId,
          metadata: {
            organizationId: org.id,
            gradeCode: input.gradeCode,
            academicTerm: input.academicTerm,
            scheduledSlot: input.scheduledSlot,
            periodsConsumed: evaluation.effectiveRequestedPeriods,
            projectedPeriodsAfter: evaluation.projectedPeriodsAfter,
            maxAllowedPeriods: evaluation.maxAllowedPeriods,
          },
        });

        const [created] = await tx
          .select()
          .from(actClubSessions)
          .where(eq(actClubSessions.id, sessionId))
          .limit(1);

        return {
          session: formatClubSessionView(created!),
          ceiling: evaluation,
        };
      });

      return result;
    }),

  // ── 1B. ACT-CLUB: List Club Sessions with Live 10% Ceiling Breakdown ──────
  listClubSessionsWithCeiling: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          gradeCode: z.string().trim().min(1).max(64).optional(),
          academicTerm: z.string().trim().min(1).max(64).optional(),
          termQuotaPeriods: z.number().int().min(10).max(2000).default(420),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const conditions = [eq(actClubSessions.organizationId, org.id)];
      if (input?.gradeCode) {
        conditions.push(eq(actClubSessions.gradeCode, input.gradeCode));
      }
      if (input?.academicTerm) {
        conditions.push(eq(actClubSessions.academicTerm, input.academicTerm));
      }

      const rows = await db
        .select()
        .from(actClubSessions)
        .where(and(...conditions))
        .orderBy(desc(actClubSessions.sessionDateIso), desc(actClubSessions.id));

      const bucketMap = new Map<
        string,
        {
          gradeCode: string;
          gradeLabelAr: string;
          academicTerm: string;
          termQuotaPeriods: number;
          consumedPeriods: number;
          sessionsCount: number;
          totalParticipants: number;
        }
      >();

      let totalParticipants = 0;
      let totalClassPeriodsConsumed = 0;
      let outsideClassSessionsCount = 0;

      for (const row of rows) {
        totalParticipants += row.participantsCount;
        const classPeriods =
          row.scheduledSlot === "class_period" ? row.periodsConsumed : 0;
        totalClassPeriodsConsumed += classPeriods;
        if (row.scheduledSlot !== "class_period") {
          outsideClassSessionsCount += 1;
        }

        const key = `${row.gradeCode}::${row.academicTerm}`;
        const existing = bucketMap.get(key) ?? {
          gradeCode: row.gradeCode,
          gradeLabelAr: row.gradeLabelAr,
          academicTerm: row.academicTerm,
          termQuotaPeriods: row.termQuotaPeriods || input?.termQuotaPeriods || 420,
          consumedPeriods: 0,
          sessionsCount: 0,
          totalParticipants: 0,
        };
        existing.consumedPeriods += classPeriods;
        existing.sessionsCount += 1;
        existing.totalParticipants += row.participantsCount;
        existing.termQuotaPeriods =
          row.termQuotaPeriods || existing.termQuotaPeriods;
        bucketMap.set(key, existing);
      }

      const ceilingsByGradeTerm = Array.from(bucketMap.values()).map(bucket => {
        const evalResult = evaluateActivityCeiling10Pct({
          termQuotaPeriods: bucket.termQuotaPeriods,
          consumedPeriodsBefore: bucket.consumedPeriods,
          requestedPeriods: 0,
          scheduledSlot: "class_period",
          ceilingPercent: ACTIVITY_CEILING_PERCENT_DEFAULT,
        });
        return {
          gradeCode: bucket.gradeCode,
          gradeLabelAr: bucket.gradeLabelAr,
          academicTerm: bucket.academicTerm,
          termQuotaPeriods: evalResult.termQuotaPeriods,
          ceilingPercent: evalResult.ceilingPercent,
          maxAllowedPeriods: evalResult.maxAllowedPeriods,
          consumedPeriods: bucket.consumedPeriods,
          remainingPeriods: evalResult.remainingPeriodsAfter,
          utilizationPercent: evalResult.utilizationPercentAfter,
          sessionsCount: bucket.sessionsCount,
          totalParticipants: bucket.totalParticipants,
          isAtLimit: evalResult.remainingPeriodsAfter <= 0,
        };
      });

      return {
        organizationId: org.id,
        organizationNameAr: org.name,
        ceilingPercentDefault: ACTIVITY_CEILING_PERCENT_DEFAULT,
        sessions: rows.map(formatClubSessionView),
        ceilingsByGradeTerm,
        summary: {
          totalSessions: rows.length,
          totalParticipants,
          totalClassPeriodsConsumed,
          outsideClassSessionsCount,
        },
      };
    }),

  // ── 2A. 40h High School Volunteering: Log Hours (6h/8h Cap & Overlap 409) ─
  logVolunteerHours: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        studentAliasId: z.string().trim().min(2).max(64),
        studentGradeLabelAr: z.string().trim().max(120).optional(),
        academicYear: z.string().trim().min(3).max(32).default("1448هـ"),
        opportunityTitleAr: z.string().trim().min(3).max(200),
        category: z.enum(VOLUNTEER_CATEGORIES).default("school_service"),
        activityDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        dayType: z.enum(VOLUNTEER_DAY_TYPES).default("school_day"),
        startMinutes: z.number().int().min(0).max(1439),
        endMinutes: z.number().int().min(1).max(1440),
        verificationStatus: z
          .enum(VOLUNTEER_VERIFICATION_STATUSES)
          .default("verified"),
        externalPlatformRef: z.string().trim().max(120).optional(),
        notesAr: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const result = await db.transaction(async tx => {
        // Serialize concurrent volunteering cap & overlap checks per organization
        // under MySQL 8.4 InnoDB REPEATABLE READ to prevent phantom-insert races.
        await tx
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, org.id))
          .limit(1)
          .for("update");

        const sameDayLogs = await tx
          .select()
          .from(actVolunteerLogs)
          .where(
            and(
              eq(actVolunteerLogs.organizationId, org.id),
              eq(actVolunteerLogs.studentAliasId, input.studentAliasId),
              eq(actVolunteerLogs.activityDateIso, input.activityDateIso),
            ),
          )
          .for("update");

        // Prevent dayType cap bypass on the same calendar date: if any active log
        // on that date is already marked `school_day`, enforce the stricter 6h cap.
        const hasActiveSchoolDayOnDate = sameDayLogs.some(
          l => l.verificationStatus !== "rejected" && l.dayType === "school_day",
        );
        const effectiveDayType: VolunteerDayType =
          input.dayType === "school_day" || hasActiveSchoolDayOnDate
            ? "school_day"
            : "holiday";

        const validation = validateVolunteerHoursEntry({
          dayType: effectiveDayType,
          startMinutes: input.startMinutes,
          endMinutes: input.endMinutes,
          existingSameDayLogs: sameDayLogs.map(l => ({
            id: l.id,
            startMinutes: l.startMinutes,
            endMinutes: l.endMinutes,
            hoursDecimal: Number(l.hoursDecimal),
            verificationStatus: l.verificationStatus as VolunteerVerificationStatus,
          })),
        });

        if (!validation.allowed) {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              validation.messageAr ??
              `${VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE}: تعذّر تسجيل ساعات التطوع لتجاوز الحد اليومي أو وجود تداخل زمني.`,
            cause: {
              code: VOLUNTEER_HOURS_OVERLAP_OR_CAP_EXCEEDED_CODE,
              validation,
            },
          });
        }

        const inserted = await tx.insert(actVolunteerLogs).values({
          organizationId: org.id,
          studentAliasId: input.studentAliasId,
          studentGradeLabelAr: input.studentGradeLabelAr ?? null,
          academicYear: input.academicYear,
          opportunityTitleAr: input.opportunityTitleAr,
          category: input.category,
          activityDateIso: input.activityDateIso,
          dayType: effectiveDayType,
          startMinutes: input.startMinutes,
          endMinutes: input.endMinutes,
          hoursDecimal: validation.sessionHoursDecimal.toFixed(2),
          verificationStatus: input.verificationStatus,
          externalPlatformRef: input.externalPlatformRef ?? null,
          notesAr: input.notesAr ?? null,
          verifiedByUserId:
            input.verificationStatus === "verified" ? ctx.user.id : null,
          createdByUserId: ctx.user.id,
        });

        const logId = insertIdOf(inserted);

        const allStudentLogs = await tx
          .select({
            hoursDecimal: actVolunteerLogs.hoursDecimal,
            verificationStatus: actVolunteerLogs.verificationStatus,
          })
          .from(actVolunteerLogs)
          .where(
            and(
              eq(actVolunteerLogs.organizationId, org.id),
              eq(actVolunteerLogs.studentAliasId, input.studentAliasId),
            ),
          );

        const progress = computeStudentVolunteerProgress40h(
          allStudentLogs.map(l => ({
            hoursDecimal: l.hoursDecimal,
            verificationStatus: l.verificationStatus as VolunteerVerificationStatus,
          })),
        );

        await writeActivityAuditLog(tx, {
          userId: ctx.user.id,
          action: "act_volunteer.log.create",
          resourceType: "act_volunteer_log",
          resourceId: logId,
          metadata: {
            organizationId: org.id,
            studentAliasId: input.studentAliasId,
            activityDateIso: input.activityDateIso,
            dayType: effectiveDayType,
            hoursDecimal: validation.sessionHoursDecimal,
            verifiedHoursTotal: progress.verifiedHours,
            graduationCompleted: progress.graduationCompleted,
          },
        });

        const [created] = await tx
          .select()
          .from(actVolunteerLogs)
          .where(eq(actVolunteerLogs.id, logId))
          .limit(1);

        return {
          log: formatVolunteerLogView(created!),
          validation,
          progress,
        };
      });

      return result;
    }),

  // ── 2B. 40h High School Volunteering: List Logs & Graduation Progress ─────
  listStudentVolunteerProgress: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          studentAliasId: z.string().trim().min(1).max(64).optional(),
          academicYear: z.string().trim().min(1).max(32).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const conditions = [eq(actVolunteerLogs.organizationId, org.id)];
      if (input?.studentAliasId) {
        conditions.push(
          eq(actVolunteerLogs.studentAliasId, input.studentAliasId),
        );
      }
      if (input?.academicYear) {
        conditions.push(eq(actVolunteerLogs.academicYear, input.academicYear));
      }

      const rows = await db
        .select()
        .from(actVolunteerLogs)
        .where(and(...conditions))
        .orderBy(
          desc(actVolunteerLogs.activityDateIso),
          desc(actVolunteerLogs.startMinutes),
          desc(actVolunteerLogs.id),
        );

      const byStudent = new Map<
        string,
        {
          studentAliasId: string;
          studentGradeLabelAr: string | null;
          academicYear: string;
          logs: ActVolunteerLog[];
        }
      >();

      for (const row of rows) {
        const entry = byStudent.get(row.studentAliasId) ?? {
          studentAliasId: row.studentAliasId,
          studentGradeLabelAr: row.studentGradeLabelAr ?? null,
          academicYear: row.academicYear,
          logs: [],
        };
        if (!entry.studentGradeLabelAr && row.studentGradeLabelAr) {
          entry.studentGradeLabelAr = row.studentGradeLabelAr;
        }
        entry.logs.push(row);
        byStudent.set(row.studentAliasId, entry);
      }

      const students = Array.from(byStudent.values())
        .map(entry => {
          const progress = computeStudentVolunteerProgress40h(
            entry.logs.map(l => ({
              hoursDecimal: l.hoursDecimal,
              verificationStatus:
                l.verificationStatus as VolunteerVerificationStatus,
            })),
          );
          return {
            studentAliasId: entry.studentAliasId,
            studentGradeLabelAr: entry.studentGradeLabelAr,
            academicYear: entry.academicYear,
            logsCount: entry.logs.length,
            progress,
          };
        })
        .sort((a, b) => b.progress.verifiedHours - a.progress.verifiedHours);

      const completedGraduationCount = students.filter(
        s => s.progress.graduationCompleted,
      ).length;
      const totalVerifiedHours =
        Math.round(
          students.reduce((sum, s) => sum + s.progress.verifiedHours, 0) * 100,
        ) / 100;

      return {
        organizationId: org.id,
        organizationNameAr: org.name,
        targetHours: VOLUNTEER_GRADUATION_TARGET_HOURS,
        maxHoursSchoolDay: VOLUNTEER_MAX_HOURS_SCHOOL_DAY,
        maxHoursHoliday: VOLUNTEER_MAX_HOURS_HOLIDAY,
        logs: rows.map(formatVolunteerLogView),
        students,
        summary: {
          totalStudents: students.length,
          completedGraduationCount,
          totalVerifiedHours,
        },
      };
    }),

  // ── 3A. School Radio: List Episodes ───────────────────────────────────────
  listRadioEpisodes: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          status: z.enum(RADIO_EPISODE_STATUSES).optional(),
          search: z.string().trim().max(120).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const conditions = [eq(actRadioEpisodes.organizationId, org.id)];
      if (input?.status) {
        conditions.push(eq(actRadioEpisodes.status, input.status));
      }

      const rows = await db
        .select()
        .from(actRadioEpisodes)
        .where(and(...conditions))
        .orderBy(
          desc(actRadioEpisodes.episodeDateIso),
          desc(actRadioEpisodes.id),
        );

      const formatted = rows.map(formatRadioEpisodeView);
      const needle = input?.search?.trim().toLowerCase();
      const filtered = needle
        ? formatted.filter(
            ep =>
              ep.titleAr.toLowerCase().includes(needle) ||
              ep.themeTopicAr.toLowerCase().includes(needle) ||
              (ep.supervisorNameAr ?? "").toLowerCase().includes(needle),
          )
        : formatted;

      return {
        organizationId: org.id,
        organizationNameAr: org.name,
        episodes: filtered,
        summary: {
          total: filtered.length,
          draft: filtered.filter(e => e.status === "draft").length,
          ready: filtered.filter(e => e.status === "ready").length,
          aired: filtered.filter(e => e.status === "aired").length,
          archived: filtered.filter(e => e.status === "archived").length,
        },
      };
    }),

  // ── 3B. School Radio: Save Episode (Create or Optimistic Revision Lock 409)
  saveRadioEpisode: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        id: z.number().int().positive().optional(),
        expectedRevision: z.number().int().min(1).optional(),
        titleAr: z.string().trim().min(3).max(200),
        episodeDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        themeTopicAr: z.string().trim().min(2).max(160),
        linkedModuleCode: z.string().trim().max(32).optional().nullable(),
        gradeScopeAr: z.string().trim().max(120).optional().nullable(),
        supervisorNameAr: z.string().trim().max(160).optional().nullable(),
        segments: z.array(radioSegmentSchema).min(1).max(20),
        status: z.enum(RADIO_EPISODE_STATUSES).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const readinessScore = computeRadioEpisodeReadiness(input.segments);

      if (input.id === undefined) {
        const createdEpisode = await db.transaction(async tx => {
          const inserted = await tx.insert(actRadioEpisodes).values({
            organizationId: org.id,
            titleAr: input.titleAr,
            episodeDateIso: input.episodeDateIso,
            themeTopicAr: input.themeTopicAr,
            linkedModuleCode: input.linkedModuleCode ?? null,
            gradeScopeAr: input.gradeScopeAr ?? null,
            supervisorNameAr: input.supervisorNameAr ?? null,
            segmentsJson: input.segments,
            readinessScore,
            status: input.status ?? "draft",
            revision: 1,
            createdByUserId: ctx.user.id,
            updatedByUserId: ctx.user.id,
          });

          const episodeId = insertIdOf(inserted);
          await writeActivityAuditLog(tx, {
            userId: ctx.user.id,
            action: "act_radio.episode.create",
            resourceType: "act_radio_episode",
            resourceId: episodeId,
            metadata: {
              organizationId: org.id,
              segmentsCount: input.segments.length,
              readinessScore,
            },
          });

          const [created] = await tx
            .select()
            .from(actRadioEpisodes)
            .where(eq(actRadioEpisodes.id, episodeId))
            .limit(1);

          return formatRadioEpisodeView(created!);
        });

        return {
          created: true,
          episode: createdEpisode,
        };
      }

      if (input.expectedRevision === undefined) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "رقم الإصدار المتوقع (expectedRevision) مطلوب لتحديث الحلقة الإذاعية بأمان.",
        });
      }

      const episodeId = input.id;
      const expectedRevision = input.expectedRevision;

      const updatedEpisode = await db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(actRadioEpisodes)
          .where(
            and(
              eq(actRadioEpisodes.id, episodeId),
              eq(actRadioEpisodes.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الحلقة الإذاعية المطلوبة غير موجودة ضمن هذه المدرسة.",
          });
        }

        if (existing.revision !== expectedRevision) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${RADIO_REVISION_CONFLICT_CODE}: تم تعديل الحلقة الإذاعية مسبقاً (الإصدار الحالي ${existing.revision} مقابل المتوقع ${expectedRevision}). يرجى تحديث البيانات وإعادة المحاولة.`,
            cause: {
              code: RADIO_REVISION_CONFLICT_CODE,
              currentRevision: existing.revision,
              expectedRevision,
            },
          });
        }

        const nextRevision = expectedRevision + 1;
        const updateRes = await tx
          .update(actRadioEpisodes)
          .set({
            titleAr: input.titleAr,
            episodeDateIso: input.episodeDateIso,
            themeTopicAr: input.themeTopicAr,
            linkedModuleCode:
              input.linkedModuleCode !== undefined
                ? input.linkedModuleCode
                : existing.linkedModuleCode,
            gradeScopeAr:
              input.gradeScopeAr !== undefined
                ? input.gradeScopeAr
                : existing.gradeScopeAr,
            supervisorNameAr:
              input.supervisorNameAr !== undefined
                ? input.supervisorNameAr
                : existing.supervisorNameAr,
            segmentsJson: input.segments,
            readinessScore,
            status: input.status ?? existing.status,
            revision: nextRevision,
            updatedByUserId: ctx.user.id,
          })
          .where(
            and(
              eq(actRadioEpisodes.id, episodeId),
              eq(actRadioEpisodes.organizationId, org.id),
              eq(actRadioEpisodes.revision, expectedRevision),
            ),
          );

        if (affectedRowsOf(updateRes) !== 1) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${RADIO_REVISION_CONFLICT_CODE}: تعارض تزامن أثناء حفظ الحلقة الإذاعية؛ يرجى تحديث البيانات والمحاولة مجدداً.`,
            cause: {
              code: RADIO_REVISION_CONFLICT_CODE,
              expectedRevision,
            },
          });
        }

        await writeActivityAuditLog(tx, {
          userId: ctx.user.id,
          action: "act_radio.episode.update",
          resourceType: "act_radio_episode",
          resourceId: episodeId,
          metadata: {
            organizationId: org.id,
            previousRevision: expectedRevision,
            nextRevision,
            readinessScore,
          },
        });

        const [updated] = await tx
          .select()
          .from(actRadioEpisodes)
          .where(eq(actRadioEpisodes.id, episodeId))
          .limit(1);

        return formatRadioEpisodeView(updated!);
      });

      return {
        created: false,
        episode: updatedEpisode,
      };
    }),

  // ── 3C. School Radio: Update Episode Status ───────────────────────────────
  updateRadioStatus: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        id: z.number().int().positive(),
        status: z.enum(RADIO_EPISODE_STATUSES),
        expectedRevision: z.number().int().min(1).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const updatedEpisode = await db.transaction(async tx => {
        const [existing] = await tx
          .select()
          .from(actRadioEpisodes)
          .where(
            and(
              eq(actRadioEpisodes.id, input.id),
              eq(actRadioEpisodes.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "الحلقة الإذاعية المطلوبة غير موجودة ضمن هذه المدرسة.",
          });
        }

        if (
          input.expectedRevision !== undefined &&
          existing.revision !== input.expectedRevision
        ) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${RADIO_REVISION_CONFLICT_CODE}: تم تعديل الحلقة الإذاعية مسبقاً (الإصدار الحالي ${existing.revision} مقابل المتوقع ${input.expectedRevision}).`,
            cause: {
              code: RADIO_REVISION_CONFLICT_CODE,
              currentRevision: existing.revision,
              expectedRevision: input.expectedRevision,
            },
          });
        }

        const expectedRev = input.expectedRevision ?? existing.revision;
        const nextRevision = expectedRev + 1;

        const updateRes = await tx
          .update(actRadioEpisodes)
          .set({
            status: input.status,
            revision: nextRevision,
            updatedByUserId: ctx.user.id,
          })
          .where(
            and(
              eq(actRadioEpisodes.id, input.id),
              eq(actRadioEpisodes.organizationId, org.id),
              eq(actRadioEpisodes.revision, expectedRev),
            ),
          );

        if (affectedRowsOf(updateRes) !== 1) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${RADIO_REVISION_CONFLICT_CODE}: تعارض تزامن أثناء تحديث حالة الحلقة الإذاعية.`,
          });
        }

        await writeActivityAuditLog(tx, {
          userId: ctx.user.id,
          action: "act_radio.episode.status",
          resourceType: "act_radio_episode",
          resourceId: input.id,
          metadata: {
            organizationId: org.id,
            previousStatus: existing.status,
            nextStatus: input.status,
            nextRevision,
          },
        });

        const [updated] = await tx
          .select()
          .from(actRadioEpisodes)
          .where(eq(actRadioEpisodes.id, input.id))
          .limit(1);

        return formatRadioEpisodeView(updated!);
      });

      return { episode: updatedEpisode };
    }),

  // ── 3D. School Radio: Export Script as Commercial RTL A4 PDF ──────────────
  exportRadioScriptPdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        id: z.number().int().positive(),
        numeralMode: z.enum(["arabic_indic", "western"]).default("western"),
        themeId: z.string().trim().max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const [episode] = await db
        .select()
        .from(actRadioEpisodes)
        .where(
          and(
            eq(actRadioEpisodes.id, input.id),
            eq(actRadioEpisodes.organizationId, org.id),
          ),
        )
        .limit(1);

      if (!episode) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الحلقة الإذاعية المطلوبة غير موجودة ضمن هذه المدرسة.",
        });
      }

      const html = buildRadioScriptPdfHtml({
        schoolNameAr: org.name,
        episode,
        issuedDateIso: getTodayRiyadhDateIso(),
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

      return {
        episodeId: episode.id,
        titleAr: episode.titleAr,
        filename: `sers-radio-ep-${episode.id}-${sanitizeFilenameSegment(episode.episodeDateIso)}.pdf`,
        mimeType: "application/pdf" as const,
        bytes: pdfBuffer.byteLength,
        pdfBase64: pdfBuffer.toString("base64"),
        html,
      };
    }),

  // ── 4A. Cultural Ambassador & 13 Partnership Forms (`KS-12` — Public) ─────
  listPartnershipForms13: publicProcedure
    .input(
      z
        .object({
          track: z.enum(PARTNERSHIP_PROGRAM_TRACKS).optional(),
          search: z.string().trim().max(120).optional(),
        })
        .optional(),
    )
    .query(({ input }) => {
      let forms = [...PARTNERSHIP_FORMS_13];
      if (input?.track) {
        forms = forms.filter(f => f.track === input.track);
      }
      if (input?.search && input.search.trim()) {
        const needle = input.search.trim().toLowerCase();
        forms = forms.filter(
          f =>
            f.code.toLowerCase().includes(needle) ||
            f.titleAr.toLowerCase().includes(needle) ||
            f.summaryAr.toLowerCase().includes(needle) ||
            f.trackLabelAr.toLowerCase().includes(needle) ||
            f.etecIndicator.toLowerCase().includes(needle),
        );
      }

      return {
        totalCount: PARTNERSHIP_FORMS_13.length,
        tracks: PARTNERSHIP_PROGRAM_TRACKS.map(code => ({
          code,
          labelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR[code],
          count: PARTNERSHIP_FORMS_13.filter(f => f.track === code).length,
        })),
        forms,
      };
    }),

  // ── 4B. Create Partnership & Cultural Ambassador Record ───────────────────
  createPartnershipRecord: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        formCode: z.enum(PARTNERSHIP_FORM_CODES),
        programTrack: z.enum(PARTNERSHIP_PROGRAM_TRACKS).optional(),
        titleAr: z.string().trim().min(3).max(200),
        academicYear: z.string().trim().min(3).max(32).default("1448هـ"),
        eventDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        partnerNameAr: z.string().trim().max(180).optional(),
        ambassadorNameAr: z.string().trim().max(160).optional(),
        beneficiariesCount: z.number().int().min(0).max(50000).default(0),
        summaryAr: z.string().trim().min(5).max(4000),
        formFields: z
          .record(z.string().max(64), z.string().max(1500))
          .default({}),
        status: z.enum(PARTNERSHIP_RECORD_STATUSES).default("published"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      const formMeta = getPartnershipFormByCode(input.formCode);
      if (!formMeta) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `رمز النموذج (${input.formCode}) غير معتمد ضمن النماذج الـ 13.`,
        });
      }

      const resolvedTrack: PartnershipProgramTrack =
        input.programTrack ?? formMeta.track;

      const record = await db.transaction(async tx => {
        const inserted = await tx.insert(partnershipCultureRecords).values({
          organizationId: org.id,
          formCode: formMeta.code,
          programTrack: resolvedTrack,
          titleAr: input.titleAr,
          academicYear: input.academicYear,
          eventDateIso: input.eventDateIso,
          partnerNameAr: input.partnerNameAr ?? null,
          ambassadorNameAr: input.ambassadorNameAr ?? null,
          beneficiariesCount: input.beneficiariesCount,
          summaryAr: input.summaryAr,
          formFieldsJson: input.formFields,
          status: input.status,
          createdByUserId: ctx.user.id,
        });

        const recordId = insertIdOf(inserted);
        await writeActivityAuditLog(tx, {
          userId: ctx.user.id,
          action: "partnership_culture.record.create",
          resourceType: "partnership_culture_record",
          resourceId: recordId,
          metadata: {
            organizationId: org.id,
            formCode: formMeta.code,
            programTrack: resolvedTrack,
            beneficiariesCount: input.beneficiariesCount,
          },
        });

        const [created] = await tx
          .select()
          .from(partnershipCultureRecords)
          .where(eq(partnershipCultureRecords.id, recordId))
          .limit(1);

        return formatPartnershipRecordView(created!);
      });

      return { record };
    }),

  // ── 4C. List Partnership & Cultural Ambassador Records ────────────────────
  listPartnershipRecords: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
          formCode: z.enum(PARTNERSHIP_FORM_CODES).optional(),
          programTrack: z.enum(PARTNERSHIP_PROGRAM_TRACKS).optional(),
          search: z.string().trim().max(120).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const conditions = [eq(partnershipCultureRecords.organizationId, org.id)];
      if (input?.formCode) {
        conditions.push(eq(partnershipCultureRecords.formCode, input.formCode));
      }
      if (input?.programTrack) {
        conditions.push(
          eq(partnershipCultureRecords.programTrack, input.programTrack),
        );
      }

      const rows = await db
        .select()
        .from(partnershipCultureRecords)
        .where(and(...conditions))
        .orderBy(
          desc(partnershipCultureRecords.eventDateIso),
          desc(partnershipCultureRecords.id),
        );

      const formatted = rows.map(formatPartnershipRecordView);
      const needle = input?.search?.trim().toLowerCase();
      const filtered = needle
        ? formatted.filter(
            r =>
              r.titleAr.toLowerCase().includes(needle) ||
              r.formCode.toLowerCase().includes(needle) ||
              r.summaryAr.toLowerCase().includes(needle) ||
              (r.partnerNameAr ?? "").toLowerCase().includes(needle) ||
              (r.ambassadorNameAr ?? "").toLowerCase().includes(needle),
          )
        : formatted;

      const distinctFormCodes = new Set(filtered.map(r => r.formCode));
      const totalBeneficiaries = filtered.reduce(
        (sum, r) => sum + r.beneficiariesCount,
        0,
      );

      return {
        organizationId: org.id,
        organizationNameAr: org.name,
        records: filtered,
        summary: {
          totalRecords: filtered.length,
          totalBeneficiaries,
          coveredFormsCount: distinctFormCodes.size,
          totalFormsCount: PARTNERSHIP_FORMS_13.length,
          byTrack: PARTNERSHIP_PROGRAM_TRACKS.map(track => ({
            track,
            labelAr: PARTNERSHIP_PROGRAM_TRACK_LABELS_AR[track],
            count: filtered.filter(r => r.programTrack === track).length,
          })),
        },
      };
    }),

  // ── 4D. Export ANY of PRT-01..PRT-13 as Commercial RTL A4 PDF ─────────────
  exportPartnershipFormPdf: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive().optional(),
        formCode: z.enum(PARTNERSHIP_FORM_CODES),
        recordId: z.number().int().positive().optional(),
        titleAr: z.string().trim().max(200).optional(),
        academicYear: z.string().trim().max(32).optional(),
        eventDateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        partnerNameAr: z.string().trim().max(180).optional(),
        ambassadorNameAr: z.string().trim().max(160).optional(),
        beneficiariesCount: z.number().int().min(0).max(50000).optional(),
        summaryAr: z.string().trim().max(4000).optional(),
        formFields: z
          .record(z.string().max(64), z.string().max(1500))
          .optional(),
        numeralMode: z.enum(["arabic_indic", "western"]).default("western"),
        themeId: z.string().trim().max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const { org } = await resolveActiveOrg(
        db,
        ctx.user.id,
        input.organizationId,
      );

      let persistedRecord: PartnershipCultureRecord | null = null;
      if (input.recordId !== undefined) {
        const [found] = await db
          .select()
          .from(partnershipCultureRecords)
          .where(
            and(
              eq(partnershipCultureRecords.id, input.recordId),
              eq(partnershipCultureRecords.organizationId, org.id),
            ),
          )
          .limit(1);

        if (!found) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "سجل الشراكة المطلوب غير موجود ضمن هذه المدرسة.",
          });
        }
        persistedRecord = found;
      }

      const resolvedFormCode = (persistedRecord?.formCode ??
        input.formCode) as PartnershipFormCode;
      const formMeta = getPartnershipFormByCode(resolvedFormCode)!;

      const html = buildPartnershipFormPdfHtml({
        formCode: resolvedFormCode,
        schoolNameAr: org.name,
        record: persistedRecord,
        titleAr: input.titleAr,
        academicYear: input.academicYear,
        eventDateIso: input.eventDateIso,
        partnerNameAr: input.partnerNameAr,
        ambassadorNameAr: input.ambassadorNameAr,
        beneficiariesCount: input.beneficiariesCount,
        summaryAr: input.summaryAr,
        formFields: input.formFields,
        issuedDateIso: getTodayRiyadhDateIso(),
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

      return {
        formCode: formMeta.code,
        formTitleAr: formMeta.titleAr,
        recordId: persistedRecord?.id ?? null,
        filename: `sers-${sanitizeFilenameSegment(formMeta.code)}${persistedRecord ? `-rec-${persistedRecord.id}` : ""}.pdf`,
        mimeType: "application/pdf" as const,
        bytes: pdfBuffer.byteLength,
        pdfBase64: pdfBuffer.toString("base64"),
        html,
      };
    }),
});

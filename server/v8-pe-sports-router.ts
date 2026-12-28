/**
 * SERS v8.1-S8 (`PE-SPORTS` + `PE-INV`) — Backend tRPC Router
 *
 * Security, PDPL & Saudi MoE Invariants:
 * - Strict org-membership & cross-org IDOR isolation on every query & mutation.
 * - Live Medical Exemption Lock (`409 CONFLICT` — `LOG-09, 10, 11`):
 *   `registerRosterMember` queries live `student_safety_badges` (`isActive = true` &
 *   `peExemptionLevel !== "none"`). If `participationMode === "athlete"`, HARD-BLOCKS with
 *   `CONFLICT` (`PE_MEDICAL_EXEMPTION_BLOCKED`) returning ONLY non-diagnostic safe guidance +
 *   suggested safe roles (ZERO medical diagnosis!). Allows registering the same student with
 *   `participationMode === "safe_role"` + `safeRoleAr`.
 * - Tournament Engine: deterministic standings (`points -> goalDiff -> goalsFor -> H2H -> fairPlay`),
 *   withdrawal/forfeit handling, weather/heatwave bulk postponement skipping Saudi Fri/Sat, and
 *   HARD `409 CONFLICT` on court or referee double-booking.
 * - Fitness Tests & Zero Body-Shaming (`403 FORBIDDEN` — `LOG-10`):
 *   `recordFitnessMeasurement` auto-excludes medically exempted students (`excluded_medical_exemption`)
 *   so they NEVER get `0` or skew class improvement average, and forces
 *   `privacyClass = "strict_health_private_only"` on `bmi_private_health`.
 *   `getClassFitnessSummary` enforces a HARD `403 FORBIDDEN` (`PE_BMI_LEADERBOARD_FORBIDDEN`)
 *   whenever BMI/weight is requested for any class leaderboard, summary, export, or certificate.
 * - Field Injury -> Atomic real `health_clinic_visits` (`sourceModule: "PE-SPORTS"`) +
 *   automatic `SAFE-LOG` record in `school_module_records` + principal & health-counselor
 *   notifications for `moderate`/`urgent_emergency` or `courtHazardFlag`.
 * - `PE-INV` sports gear custody with condition tracking & audit trail.
 */

import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { memberships, notifications, organizations } from "../drizzle/domain-core";
import {
  peEquipmentInventory,
  peFieldInjuries,
  peFitnessMeasurements,
  peMatches,
  peTournamentRoster,
  peTournaments,
  peTournamentTeams,
  type PeEquipmentAuditEntry,
} from "../drizzle/pe-sports";
import { auditLogs } from "../drizzle/schema";
import {
  healthClinicVisits,
  schoolStudentAliases,
  studentSafetyBadges,
} from "../drizzle/school-health";
import { schoolModuleRecords, workAssignments } from "../drizzle/school-modules";
import {
  buildNonDiagnosticPeExemptionGuidance,
  computeClassFitnessSummary,
  computeLeagueStandings,
  computeNextSaudiSchoolDate,
  isBmiOrPrivateFitnessMetric,
  PE_BMI_LEADERBOARD_FORBIDDEN_CODE,
  PE_COURT_DOUBLE_BOOKED_CODE,
  PE_EQUIPMENT_CATEGORIES,
  PE_EQUIPMENT_STATUSES,
  PE_FIELD_INJURY_SEVERITIES,
  PE_FIELD_INJURY_TYPE_LABELS_AR,
  PE_FIELD_INJURY_TYPES,
  PE_FITNESS_METRIC_KEYS,
  PE_FITNESS_METRICS_BY_KEY,
  PE_MEDICAL_EXEMPTION_BLOCKED_CODE,
  PE_PARTICIPATION_MODES,
  PE_PERIOD_SLOTS,
  PE_REFEREE_DOUBLE_BOOKED_CODE,
  PE_SAFE_PARTICIPATORY_ROLES_BY_ID,
  PE_SAFE_ROLE_IDS,
  PE_SAFE_ROLE_LABELS_AR,
  PE_SMART_DOC_CODES,
  PE_SPORT_TYPES,
  PE_TEACHER_STANDARD_LINKS,
  PE_TIE_BREAKER_RULES,
  PE_TOURNAMENT_FORMATS,
  PE_WEATHER_POSTPONE_LABELS_AR,
  PE_WEATHER_POSTPONE_REASONS,
  resolveFitnessPrivacyClass,
  shouldEscalateFieldInjuryToSafeLog,
  type PeFieldInjurySeverity,
  type PeFieldInjuryType,
  type PeSafeRoleId,
} from "../shared/pe-sports-contracts";
import {
  formatStudentAliasCode,
  STUDENT_ALIAS_GENDERS,
  type ClinicVisitComplaint,
  type ClinicVisitDisposition,
  type PeExemptionLevel,
} from "../shared/school-health-contracts";
import { filterSmartDocumentsByDomainOrRole } from "../shared/smart-documents-catalog";
import { isAssignmentWritableNow } from "./assignment-db";
import { protectedProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { assertPdplNoDiagnosisLeak } from "./v8-health-vault";

// ─── Internal Types & Helpers ────────────────────────────────────────────────

type DbInstance = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DbTransaction = Parameters<Parameters<DbInstance["transaction"]>[0]>[0];
type DbLike = DbInstance | DbTransaction;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const PE_ESCALATION_ROLE_PACKS = new Set<string>([
  "principal",
  "deputy-school",
  "deputy-school-affairs",
  "deputy-student",
  "counselor-health",
]);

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

function isMysqlDuplicateError(error: unknown): boolean {
  let curr: unknown = error;
  while (curr && typeof curr === "object") {
    const obj = curr as { code?: unknown; errno?: unknown; cause?: unknown };
    if (obj.code === "ER_DUP_ENTRY" || obj.errno === 1062) return true;
    curr = obj.cause;
  }
  return false;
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

async function resolveDefaultOrExplicitOrg(
  db: DbLike,
  userId: number,
  requestedOrganizationId?: number,
): Promise<{ id: number; name: string } | null> {
  if (requestedOrganizationId) {
    const { org } = await assertActiveOrgMembership(db, requestedOrganizationId, userId);
    return org;
  }

  const [firstMembership] = await db
    .select({
      orgId: organizations.id,
      orgName: organizations.name,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(
      and(eq(memberships.userId, userId), eq(memberships.status, "active")),
    )
    .orderBy(asc(memberships.id))
    .limit(1);

  if (!firstMembership) return null;
  return { id: firstMembership.orgId, name: firstMembership.orgName };
}

async function findActivePeExemptionBadge(
  db: DbLike,
  organizationId: number,
  studentAliasId: number,
) {
  const badges = await db
    .select({
      id: studentSafetyBadges.id,
      peExemptionLevel: studentSafetyBadges.peExemptionLevel,
      badgeLabelAr: studentSafetyBadges.badgeLabelAr,
      safeActionGuidanceAr: studentSafetyBadges.safeActionGuidanceAr,
      validUntil: studentSafetyBadges.validUntil,
    })
    .from(studentSafetyBadges)
    .where(
      and(
        eq(studentSafetyBadges.organizationId, organizationId),
        eq(studentSafetyBadges.studentAliasId, studentAliasId),
        eq(studentSafetyBadges.isActive, true),
        ne(studentSafetyBadges.peExemptionLevel, "none"),
      ),
    );

  if (badges.length === 0) return null;

  // Prefer full_exemption over modified
  const sorted = [...badges].sort((a, b) => {
    const rank = (lvl: PeExemptionLevel) =>
      lvl === "full_exemption" ? 2 : lvl === "modified" ? 1 : 0;
    return rank(b.peExemptionLevel) - rank(a.peExemptionLevel);
  });

  return sorted[0]!;
}

async function resolvePeEscalationRecipientsInTx(
  tx: DbTransaction,
  organizationId: number,
  fallbackActorUserId?: number,
): Promise<number[]> {
  const recipients = new Set<number>();

  const orgMembers = await tx
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.status, "active"),
      ),
    );

  for (const m of orgMembers) {
    if (m.role === "owner" || m.role === "admin") {
      recipients.add(m.userId);
    }
  }

  const now = new Date();
  const assignments = await tx
    .select()
    .from(workAssignments)
    .where(eq(workAssignments.organizationId, organizationId));

  for (const row of assignments) {
    if (isAssignmentWritableNow(row, now) && PE_ESCALATION_ROLE_PACKS.has(row.rolePackId)) {
      recipients.add(row.assigneeUserId);
    }
  }

  if (recipients.size === 0 && fallbackActorUserId) {
    recipients.add(fallbackActorUserId);
  }

  return Array.from(recipients);
}

async function insertPdplSafeNotificationsInTx(
  tx: DbTransaction,
  recipientUserIds: readonly number[],
  payload: {
    type: string;
    dedupeKeyPrefix: string;
    title: string;
    body: string;
    targetType: string;
    targetId: string;
  },
): Promise<number> {
  // PDPL guard: never leak any medical diagnosis into notifications
  assertPdplNoDiagnosisLeak(payload.title, "pe.notification.title");
  assertPdplNoDiagnosisLeak(payload.body, "pe.notification.body");

  let sent = 0;
  for (const userId of recipientUserIds) {
    const dedupeKey = `${payload.dedupeKeyPrefix}:u${userId}`.slice(0, 255);
    await tx
      .insert(notifications)
      .values({
        userId,
        type: payload.type.slice(0, 64),
        dedupeKey,
        title: payload.title.slice(0, 255),
        body: payload.body,
        targetType: payload.targetType.slice(0, 64),
        targetId: payload.targetId.slice(0, 128),
      })
      .onDuplicateKeyUpdate({
        set: {
          title: payload.title.slice(0, 255),
          body: payload.body,
        },
      });
    sent += 1;
  }
  return sent;
}

function mapFieldInjuryTypeToClinicComplaint(
  injuryType: PeFieldInjuryType,
): ClinicVisitComplaint {
  switch (injuryType) {
    case "fainting_dizziness":
      return "fainting_dizziness";
    case "heat_exhaustion":
      return "headache_dehydration";
    default:
      return "injury_yard";
  }
}

function mapFieldInjurySeverityToClinicDisposition(
  severity: PeFieldInjurySeverity,
): ClinicVisitDisposition {
  switch (severity) {
    case "urgent_emergency":
      return "phc_referral";
    case "moderate":
      return "clinic_rest";
    default:
      return "returned_to_class";
  }
}

async function computeTournamentStandingsForOrg(
  db: DbLike,
  organizationId: number,
  tournamentId: number,
) {
  const [tournament] = await db
    .select()
    .from(peTournaments)
    .where(
      and(
        eq(peTournaments.id, tournamentId),
        eq(peTournaments.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!tournament) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "البطولة الرياضية المطلوبة غير موجودة.",
    });
  }

  const teams = await db
    .select()
    .from(peTournamentTeams)
    .where(
      and(
        eq(peTournamentTeams.tournamentId, tournamentId),
        eq(peTournamentTeams.organizationId, organizationId),
      ),
    )
    .orderBy(asc(peTournamentTeams.id));

  const matches = await db
    .select()
    .from(peMatches)
    .where(
      and(
        eq(peMatches.tournamentId, tournamentId),
        eq(peMatches.organizationId, organizationId),
      ),
    )
    .orderBy(asc(peMatches.scheduledDate), asc(peMatches.scheduledPeriodSlot), asc(peMatches.id));

  const standings = computeLeagueStandings(
    teams.map(t => ({
      id: t.id,
      teamNameAr: t.teamNameAr,
      gradeSection: t.gradeSection,
      groupLabel: t.groupLabel,
      status: t.status,
      fairPlayDeductions: t.fairPlayDeductions,
    })),
    matches.map(m => ({
      id: m.id,
      homeTeamId: m.homeTeamId,
      awayTeamId: m.awayTeamId,
      status: m.status,
      homeScore: m.homeScore,
      awayScore: m.awayScore,
      homeFairPlayPenalty: m.homeFairPlayPenalty,
      awayFairPlayPenalty: m.awayFairPlayPenalty,
    })),
    {
      pointsWin: tournament.pointsWin,
      pointsDraw: tournament.pointsDraw,
      pointsLoss: tournament.pointsLoss,
    },
  );

  return { tournament, teams, matches, standings };
}

// ─── Router Definition ───────────────────────────────────────────────────────

export const peSportsRouter = router({
  // ── 1. Overview (KPIs, Live Exemptions Summary, 10 Live SUP/PE Smart Docs) ─
  overview: protectedProcedure
    .input(
      z
        .object({
          organizationId: z.number().int().positive().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      const org = await resolveDefaultOrExplicitOrg(
        db,
        ctx.user.id,
        input?.organizationId,
      );

      const smartDocs = filterSmartDocumentsByDomainOrRole({
        domain: "pe_sports_support",
      }).sort((a, b) => a.code.localeCompare(b.code));

      if (!org) {
        return {
          hasOrganization: false,
          organizationId: null as number | null,
          organizationName: null as string | null,
          kpis: {
            activeTournamentsCount: 0,
            totalTournamentsCount: 0,
            totalTeamsCount: 0,
            athletesCount: 0,
            safeRoleInclusionsCount: 0,
            scheduledMatchesCount: 0,
            completedMatchesCount: 0,
            weatherPostponedMatchesCount: 0,
            fieldInjuriesCount: 0,
            clinicRoutedCount: 0,
            safeLogEscalationsCount: 0,
            fitnessRecordsCount: 0,
            excludedMedicalFitnessCount: 0,
            equipmentTotalItems: 0,
            equipmentDamagedOrLostCount: 0,
            activeExemptionsCount: 0,
            livePeSupportDocsCount: smartDocs.length,
          },
          studentAliases: [] as Array<{
            id: number;
            aliasCode: string;
            grade: string;
            section: string;
            gender: "male" | "female";
            peExemptionLevel: PeExemptionLevel;
            nonDiagnosticBadgeAr: string | null;
          }>,
          smartDocs,
          standardsReadiness: PE_TEACHER_STANDARD_LINKS.map(link => ({
            ...link,
            evidenceCount: 0,
            isReady: false,
          })),
        };
      }

      const [
        tournaments,
        teams,
        roster,
        matches,
        injuries,
        fitnessRows,
        equipmentRows,
        aliases,
        activeExemptionBadges,
      ] = await Promise.all([
        db
          .select()
          .from(peTournaments)
          .where(eq(peTournaments.organizationId, org.id)),
        db
          .select({ id: peTournamentTeams.id })
          .from(peTournamentTeams)
          .where(eq(peTournamentTeams.organizationId, org.id)),
        db
          .select({
            id: peTournamentRoster.id,
            participationMode: peTournamentRoster.participationMode,
          })
          .from(peTournamentRoster)
          .where(eq(peTournamentRoster.organizationId, org.id)),
        db
          .select({ id: peMatches.id, status: peMatches.status })
          .from(peMatches)
          .where(eq(peMatches.organizationId, org.id)),
        db
          .select({
            id: peFieldInjuries.id,
            linkedClinicVisitId: peFieldInjuries.linkedClinicVisitId,
            linkedSafeLogRecordId: peFieldInjuries.linkedSafeLogRecordId,
          })
          .from(peFieldInjuries)
          .where(eq(peFieldInjuries.organizationId, org.id)),
        db
          .select({
            id: peFitnessMeasurements.id,
            exclusionReason: peFitnessMeasurements.exclusionReason,
            privacyClass: peFitnessMeasurements.privacyClass,
          })
          .from(peFitnessMeasurements)
          .where(eq(peFitnessMeasurements.organizationId, org.id)),
        db
          .select({
            id: peEquipmentInventory.id,
            status: peEquipmentInventory.status,
          })
          .from(peEquipmentInventory)
          .where(eq(peEquipmentInventory.organizationId, org.id)),
        db
          .select({
            id: schoolStudentAliases.id,
            aliasCode: schoolStudentAliases.aliasCode,
            grade: schoolStudentAliases.grade,
            section: schoolStudentAliases.section,
            gender: schoolStudentAliases.gender,
          })
          .from(schoolStudentAliases)
          .where(
            and(
              eq(schoolStudentAliases.organizationId, org.id),
              eq(schoolStudentAliases.status, "active"),
            ),
          )
          .orderBy(asc(schoolStudentAliases.grade), asc(schoolStudentAliases.aliasCode)),
        db
          .select({
            studentAliasId: studentSafetyBadges.studentAliasId,
            peExemptionLevel: studentSafetyBadges.peExemptionLevel,
            badgeLabelAr: studentSafetyBadges.badgeLabelAr,
          })
          .from(studentSafetyBadges)
          .where(
            and(
              eq(studentSafetyBadges.organizationId, org.id),
              eq(studentSafetyBadges.isActive, true),
              ne(studentSafetyBadges.peExemptionLevel, "none"),
            ),
          ),
      ]);

      const badgeByAlias = new Map<
        number,
        { peExemptionLevel: Exclude<PeExemptionLevel, "none">; badgeLabelAr: string }
      >();
      for (const b of activeExemptionBadges) {
        const level = b.peExemptionLevel as Exclude<PeExemptionLevel, "none">;
        const existing = badgeByAlias.get(b.studentAliasId);
        if (!existing || level === "full_exemption") {
          const safeGuidance = buildNonDiagnosticPeExemptionGuidance({
            studentAliasId: b.studentAliasId,
            studentAliasCode: String(b.studentAliasId),
            peExemptionLevel: level,
            badgeLabelAr: b.badgeLabelAr,
          });
          badgeByAlias.set(b.studentAliasId, {
            peExemptionLevel: level,
            badgeLabelAr: safeGuidance.badgeLabelAr,
          });
        }
      }

      const activeTournamentsCount = tournaments.filter(
        t => t.status === "registration_open" || t.status === "in_progress",
      ).length;
      const athletesCount = roster.filter(r => r.participationMode === "athlete").length;
      const safeRoleInclusionsCount = roster.filter(
        r => r.participationMode === "safe_role",
      ).length;
      const scheduledMatchesCount = matches.filter(m => m.status === "scheduled").length;
      const completedMatchesCount = matches.filter(
        m => m.status === "completed" || m.status === "forfeited",
      ).length;
      const weatherPostponedMatchesCount = matches.filter(
        m => m.status === "postponed_weather",
      ).length;
      const clinicRoutedCount = injuries.filter(i => i.linkedClinicVisitId !== null).length;
      const safeLogEscalationsCount = injuries.filter(
        i => i.linkedSafeLogRecordId !== null,
      ).length;
      const generalFitnessCount = fitnessRows.filter(
        f => f.privacyClass !== "strict_health_private_only",
      ).length;
      const excludedMedicalFitnessCount = fitnessRows.filter(
        f => f.exclusionReason === "excluded_medical_exemption",
      ).length;
      const equipmentDamagedOrLostCount = equipmentRows.filter(
        e => e.status === "damaged" || e.status === "lost",
      ).length;

      const standardsReadiness = PE_TEACHER_STANDARD_LINKS.map(link => {
        let evidenceCount = 0;
        if (link.standardCode === "SA-TEACHER-PERF-01") {
          evidenceCount = tournaments.length + completedMatchesCount;
        } else if (link.standardCode === "SA-TEACHER-PERF-05") {
          evidenceCount = safeRoleInclusionsCount + excludedMedicalFitnessCount;
        } else if (link.standardCode === "SA-TEACHER-PERF-07") {
          evidenceCount = injuries.length + equipmentRows.length;
        } else if (link.standardCode === "SA-TEACHER-PERF-10") {
          evidenceCount = generalFitnessCount;
        }
        return {
          ...link,
          evidenceCount,
          isReady: evidenceCount > 0,
        };
      });

      return {
        hasOrganization: true,
        organizationId: org.id,
        organizationName: org.name,
        kpis: {
          activeTournamentsCount,
          totalTournamentsCount: tournaments.length,
          totalTeamsCount: teams.length,
          athletesCount,
          safeRoleInclusionsCount,
          scheduledMatchesCount,
          completedMatchesCount,
          weatherPostponedMatchesCount,
          fieldInjuriesCount: injuries.length,
          clinicRoutedCount,
          safeLogEscalationsCount,
          fitnessRecordsCount: generalFitnessCount,
          excludedMedicalFitnessCount,
          equipmentTotalItems: equipmentRows.length,
          equipmentDamagedOrLostCount,
          activeExemptionsCount: badgeByAlias.size,
          livePeSupportDocsCount: smartDocs.length,
        },
        studentAliases: aliases.map(a => {
          const badge = badgeByAlias.get(a.id);
          return {
            id: a.id,
            aliasCode: a.aliasCode,
            grade: a.grade,
            section: a.section,
            gender: a.gender,
            peExemptionLevel: (badge?.peExemptionLevel ?? "none") as PeExemptionLevel,
            nonDiagnosticBadgeAr: badge?.badgeLabelAr ?? null,
          };
        }),
        smartDocs,
        standardsReadiness,
      };
    }),

  // ── 1b. Student Alias Helpers (Anonymous PDPL Roster Support) ─────────────
  listStudents: protectedProcedure
    .input(z.object({ organizationId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [aliases, badges] = await Promise.all([
        db
          .select({
            id: schoolStudentAliases.id,
            aliasCode: schoolStudentAliases.aliasCode,
            grade: schoolStudentAliases.grade,
            section: schoolStudentAliases.section,
            gender: schoolStudentAliases.gender,
          })
          .from(schoolStudentAliases)
          .where(
            and(
              eq(schoolStudentAliases.organizationId, input.organizationId),
              eq(schoolStudentAliases.status, "active"),
            ),
          )
          .orderBy(asc(schoolStudentAliases.grade), asc(schoolStudentAliases.aliasCode)),
        db
          .select({
            studentAliasId: studentSafetyBadges.studentAliasId,
            peExemptionLevel: studentSafetyBadges.peExemptionLevel,
            badgeLabelAr: studentSafetyBadges.badgeLabelAr,
          })
          .from(studentSafetyBadges)
          .where(
            and(
              eq(studentSafetyBadges.organizationId, input.organizationId),
              eq(studentSafetyBadges.isActive, true),
              ne(studentSafetyBadges.peExemptionLevel, "none"),
            ),
          ),
      ]);

      const badgeMap = new Map<
        number,
        { peExemptionLevel: Exclude<PeExemptionLevel, "none">; badgeLabelAr: string }
      >();
      for (const b of badges) {
        const level = b.peExemptionLevel as Exclude<PeExemptionLevel, "none">;
        const prev = badgeMap.get(b.studentAliasId);
        if (!prev || level === "full_exemption") {
          const safe = buildNonDiagnosticPeExemptionGuidance({
            studentAliasId: b.studentAliasId,
            studentAliasCode: String(b.studentAliasId),
            peExemptionLevel: level,
            badgeLabelAr: b.badgeLabelAr,
          });
          badgeMap.set(b.studentAliasId, {
            peExemptionLevel: level,
            badgeLabelAr: safe.badgeLabelAr,
          });
        }
      }

      return aliases.map(a => {
        const b = badgeMap.get(a.id);
        return {
          ...a,
          peExemptionLevel: (b?.peExemptionLevel ?? "none") as PeExemptionLevel,
          nonDiagnosticBadgeAr: b?.badgeLabelAr ?? null,
        };
      });
    }),

  createStudentAlias: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        grade: z.string().trim().min(1).max(64),
        section: z.string().trim().min(1).max(32),
        gender: z.enum(STUDENT_ALIAS_GENDERS).default("male"),
        aliasCode: z.string().trim().min(3).max(64).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [countRow] = await db
        .select({ count: sql<number>`count(*)` })
        .from(schoolStudentAliases)
        .where(eq(schoolStudentAliases.organizationId, input.organizationId));

      const nextSeq = Number(countRow?.count ?? 0) + 1;
      const aliasCode =
        input.aliasCode?.trim() || formatStudentAliasCode(input.organizationId, nextSeq);

      try {
        const [inserted] = await db.insert(schoolStudentAliases).values({
          organizationId: input.organizationId,
          aliasCode,
          grade: input.grade,
          section: input.section,
          gender: input.gender,
          status: "active",
        });

        return {
          id: Number(inserted.insertId),
          organizationId: input.organizationId,
          aliasCode,
          grade: input.grade,
          section: input.section,
          gender: input.gender,
        };
      } catch (error) {
        if (isMysqlDuplicateError(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "رمز الطالب المرمّز مستخدم مسبقاً في هذه المدرسة.",
          });
        }
        throw error;
      }
    }),

  // ── 2. Tournament Engine + Live Medical Exemption Lock (`409 CONFLICT`) ───
  createTournament: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        titleAr: z.string().trim().min(3).max(200),
        sportType: z.enum(PE_SPORT_TYPES).default("football"),
        format: z.enum(PE_TOURNAMENT_FORMATS).default("round_robin"),
        academicYearLabel: z.string().trim().min(2).max(32).default("1448هـ"),
        pointsWin: z.number().int().min(1).max(10).default(3),
        pointsDraw: z.number().int().min(0).max(5).default(1),
        pointsLoss: z.number().int().min(0).max(5).default(0),
        forfeitScoreFor: z.number().int().min(1).max(20).default(3),
        forfeitScoreAgainst: z.number().int().min(0).max(10).default(0),
        notesAr: z.string().trim().max(1000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [inserted] = await db.insert(peTournaments).values({
        organizationId: input.organizationId,
        titleAr: input.titleAr,
        sportType: input.sportType,
        format: input.format,
        academicYearLabel: input.academicYearLabel,
        pointsWin: input.pointsWin,
        pointsDraw: input.pointsDraw,
        pointsLoss: input.pointsLoss,
        forfeitScoreFor: input.forfeitScoreFor,
        forfeitScoreAgainst: input.forfeitScoreAgainst,
        status: "registration_open",
        tieBreakerRulesJson: [...PE_TIE_BREAKER_RULES],
        notesAr: input.notesAr || null,
        createdByUserId: ctx.user.id,
      });

      const id = Number(inserted.insertId);
      const [created] = await db
        .select()
        .from(peTournaments)
        .where(eq(peTournaments.id, id))
        .limit(1);

      return created!;
    }),

  listTournaments: protectedProcedure
    .input(z.object({ organizationId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [tournaments, teams, rosterRows, matches] = await Promise.all([
        db
          .select()
          .from(peTournaments)
          .where(eq(peTournaments.organizationId, input.organizationId))
          .orderBy(desc(peTournaments.createdAt), desc(peTournaments.id)),
        db
          .select()
          .from(peTournamentTeams)
          .where(eq(peTournamentTeams.organizationId, input.organizationId))
          .orderBy(asc(peTournamentTeams.id)),
        db
          .select({
            id: peTournamentRoster.id,
            tournamentId: peTournamentRoster.tournamentId,
            teamId: peTournamentRoster.teamId,
            studentAliasId: peTournamentRoster.studentAliasId,
            aliasCode: schoolStudentAliases.aliasCode,
            grade: schoolStudentAliases.grade,
            section: schoolStudentAliases.section,
            participationMode: peTournamentRoster.participationMode,
            safeRoleId: peTournamentRoster.safeRoleId,
            safeRoleAr: peTournamentRoster.safeRoleAr,
            jerseyNumber: peTournamentRoster.jerseyNumber,
            createdAt: peTournamentRoster.createdAt,
          })
          .from(peTournamentRoster)
          .innerJoin(
            schoolStudentAliases,
            eq(schoolStudentAliases.id, peTournamentRoster.studentAliasId),
          )
          .where(eq(peTournamentRoster.organizationId, input.organizationId))
          .orderBy(asc(peTournamentRoster.id)),
        db
          .select()
          .from(peMatches)
          .where(eq(peMatches.organizationId, input.organizationId))
          .orderBy(
            asc(peMatches.scheduledDate),
            asc(peMatches.scheduledPeriodSlot),
            asc(peMatches.id),
          ),
      ]);

      return tournaments.map(t => {
        const tTeams = teams.filter(tm => tm.tournamentId === t.id);
        const tRoster = rosterRows.filter(r => r.tournamentId === t.id);
        const tMatches = matches.filter(m => m.tournamentId === t.id);
        const standings = computeLeagueStandings(
          tTeams.map(tm => ({
            id: tm.id,
            teamNameAr: tm.teamNameAr,
            gradeSection: tm.gradeSection,
            groupLabel: tm.groupLabel,
            status: tm.status,
            fairPlayDeductions: tm.fairPlayDeductions,
          })),
          tMatches.map(m => ({
            id: m.id,
            homeTeamId: m.homeTeamId,
            awayTeamId: m.awayTeamId,
            status: m.status,
            homeScore: m.homeScore,
            awayScore: m.awayScore,
            homeFairPlayPenalty: m.homeFairPlayPenalty,
            awayFairPlayPenalty: m.awayFairPlayPenalty,
          })),
          {
            pointsWin: t.pointsWin,
            pointsDraw: t.pointsDraw,
            pointsLoss: t.pointsLoss,
          },
        );

        return {
          ...t,
          teams: tTeams,
          roster: tRoster,
          matches: tMatches,
          standings,
        };
      });
    }),

  createTeam: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        tournamentId: z.number().int().positive(),
        teamNameAr: z.string().trim().min(2).max(160),
        gradeSection: z.string().trim().min(1).max(80),
        groupLabel: z.string().trim().max(32).optional(),
        captainAliasId: z.number().int().positive().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [tournament] = await db
        .select({ id: peTournaments.id })
        .from(peTournaments)
        .where(
          and(
            eq(peTournaments.id, input.tournamentId),
            eq(peTournaments.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!tournament) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "البطولة المطلوبة غير موجودة ضمن هذه المدرسة.",
        });
      }

      if (input.captainAliasId) {
        const [captain] = await db
          .select({ id: schoolStudentAliases.id })
          .from(schoolStudentAliases)
          .where(
            and(
              eq(schoolStudentAliases.id, input.captainAliasId),
              eq(schoolStudentAliases.organizationId, input.organizationId),
            ),
          )
          .limit(1);
        if (!captain) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "رمز قائد الفريق غير موجود في هذه المدرسة.",
          });
        }
      }

      try {
        const [inserted] = await db.insert(peTournamentTeams).values({
          tournamentId: input.tournamentId,
          organizationId: input.organizationId,
          teamNameAr: input.teamNameAr,
          gradeSection: input.gradeSection,
          groupLabel: input.groupLabel || null,
          captainAliasId: input.captainAliasId ?? null,
          status: "active",
        });

        const id = Number(inserted.insertId);
        const [created] = await db
          .select()
          .from(peTournamentTeams)
          .where(eq(peTournamentTeams.id, id))
          .limit(1);
        return created!;
      } catch (error) {
        if (isMysqlDuplicateError(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "اسم الفريق مسجل مسبقاً في هذه البطولة.",
          });
        }
        throw error;
      }
    }),

  /**
   * Live Medical Exemption Lock (`409 CONFLICT` — `LOG-09, 10, 11`):
   * Queries live `student_safety_badges` (`isActive = true` & `peExemptionLevel !== "none"`).
   * - If `participationMode === "athlete"`: HARD-BLOCKS with `409 CONFLICT: PE_MEDICAL_EXEMPTION_BLOCKED`
   *   returning ONLY non-diagnostic safe guidance + suggested safe roles (ZERO medical diagnosis!).
   * - If `participationMode === "safe_role"`: SUCCEEDS cleanly with `safeRoleAr`.
   */
  registerRosterMember: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        tournamentId: z.number().int().positive(),
        teamId: z.number().int().positive(),
        studentAliasId: z.number().int().positive(),
        participationMode: z.enum(PE_PARTICIPATION_MODES).default("athlete"),
        safeRoleId: z.enum(PE_SAFE_ROLE_IDS).optional(),
        safeRoleAr: z.string().trim().min(2).max(120).optional(),
        jerseyNumber: z.number().int().min(1).max(99).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [team] = await db
        .select({
          id: peTournamentTeams.id,
          tournamentId: peTournamentTeams.tournamentId,
        })
        .from(peTournamentTeams)
        .where(
          and(
            eq(peTournamentTeams.id, input.teamId),
            eq(peTournamentTeams.tournamentId, input.tournamentId),
            eq(peTournamentTeams.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!team) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "الفريق أو البطولة غير موجودة في هذه المدرسة.",
        });
      }

      const [alias] = await db
        .select({
          id: schoolStudentAliases.id,
          aliasCode: schoolStudentAliases.aliasCode,
        })
        .from(schoolStudentAliases)
        .where(
          and(
            eq(schoolStudentAliases.id, input.studentAliasId),
            eq(schoolStudentAliases.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!alias) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رمز الطالب غير موجود في هذه المدرسة.",
        });
      }

      // Live query against SCH-HEALTH `student_safety_badges`
      const activeBadge = await findActivePeExemptionBadge(
        db,
        input.organizationId,
        input.studentAliasId,
      );

      if (activeBadge && input.participationMode === "athlete") {
        const block = buildNonDiagnosticPeExemptionGuidance({
          studentAliasId: alias.id,
          studentAliasCode: alias.aliasCode,
          peExemptionLevel: activeBadge.peExemptionLevel as Exclude<
            PeExemptionLevel,
            "none"
          >,
          badgeLabelAr: activeBadge.badgeLabelAr,
          safeActionGuidanceAr: activeBadge.safeActionGuidanceAr,
        });

        // Strict PDPL verification: guarantee ZERO medical diagnosis terms in error output
        assertPdplNoDiagnosisLeak(block.badgeLabelAr, "pe.exemption.badge");
        assertPdplNoDiagnosisLeak(block.safeActionGuidanceAr, "pe.exemption.guidance");

        const message =
          `${PE_MEDICAL_EXEMPTION_BLOCKED_CODE}: ${block.safeActionGuidanceAr} ` +
          `| الأدوار التشاركية الآمنة المقترحة: ${PE_SAFE_ROLE_LABELS_AR.join("، ")}`;

        assertPdplNoDiagnosisLeak(message, "pe.exemption.message");

        throw new TRPCError({
          code: "CONFLICT",
          message,
          cause: block,
        });
      }

      let resolvedSafeRoleId: PeSafeRoleId | null = null;
      let resolvedSafeRoleAr: string | null = null;

      if (input.participationMode === "safe_role") {
        resolvedSafeRoleId = input.safeRoleId ?? "assistant_referee";
        resolvedSafeRoleAr =
          input.safeRoleAr?.trim() ||
          PE_SAFE_PARTICIPATORY_ROLES_BY_ID[resolvedSafeRoleId].labelAr;
        assertPdplNoDiagnosisLeak(resolvedSafeRoleAr, "pe.safeRoleAr");
      }

      try {
        const [inserted] = await db.insert(peTournamentRoster).values({
          tournamentId: input.tournamentId,
          teamId: input.teamId,
          organizationId: input.organizationId,
          studentAliasId: input.studentAliasId,
          participationMode: input.participationMode,
          safeRoleId: resolvedSafeRoleId,
          safeRoleAr: resolvedSafeRoleAr,
          jerseyNumber:
            input.participationMode === "athlete" ? (input.jerseyNumber ?? null) : null,
          addedByUserId: ctx.user.id,
        });

        const id = Number(inserted.insertId);
        const [created] = await db
          .select()
          .from(peTournamentRoster)
          .where(eq(peTournamentRoster.id, id))
          .limit(1);

        return {
          ...created!,
          studentAliasCode: alias.aliasCode,
          exemptionSafeInclusionApplied: Boolean(
            activeBadge && input.participationMode === "safe_role",
          ),
        };
      } catch (error) {
        if (isMysqlDuplicateError(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "هذا الطالب مسجل مسبقاً في هذه البطولة.",
          });
        }
        throw error;
      }
    }),

  scheduleMatch: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        tournamentId: z.number().int().positive(),
        homeTeamId: z.number().int().positive(),
        awayTeamId: z.number().int().positive(),
        courtLabel: z.string().trim().min(2).max(96),
        scheduledDate: z.string().trim().regex(ISO_DATE_RE, "صيغة التاريخ YYYY-MM-DD"),
        scheduledPeriodSlot: z.enum(PE_PERIOD_SLOTS).or(z.string().trim().min(1).max(32)),
        refereeUserId: z.number().int().positive().optional(),
        roundNumber: z.number().int().min(1).max(30).default(1),
        matchLabelAr: z.string().trim().max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      if (input.homeTeamId === input.awayTeamId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "لا يمكن جدولة مباراة بين الفريق ونفسه.",
        });
      }

      const [homeTeam, awayTeam] = await Promise.all([
        db
          .select({ id: peTournamentTeams.id })
          .from(peTournamentTeams)
          .where(
            and(
              eq(peTournamentTeams.id, input.homeTeamId),
              eq(peTournamentTeams.tournamentId, input.tournamentId),
              eq(peTournamentTeams.organizationId, input.organizationId),
            ),
          )
          .limit(1),
        db
          .select({ id: peTournamentTeams.id })
          .from(peTournamentTeams)
          .where(
            and(
              eq(peTournamentTeams.id, input.awayTeamId),
              eq(peTournamentTeams.tournamentId, input.tournamentId),
              eq(peTournamentTeams.organizationId, input.organizationId),
            ),
          )
          .limit(1),
      ]);

      if (!homeTeam[0] || !awayTeam[0]) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "أحد الفريقين غير مسجل في هذه البطولة ضمن هذه المدرسة.",
        });
      }

      // Check court conflict (`409 CONFLICT`)
      const [courtConflict] = await db
        .select({ id: peMatches.id })
        .from(peMatches)
        .where(
          and(
            eq(peMatches.organizationId, input.organizationId),
            eq(peMatches.courtLabel, input.courtLabel),
            eq(peMatches.scheduledDate, input.scheduledDate),
            eq(peMatches.scheduledPeriodSlot, input.scheduledPeriodSlot),
            ne(peMatches.status, "cancelled"),
          ),
        )
        .limit(1);

      if (courtConflict) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `${PE_COURT_DOUBLE_BOOKED_CODE}: الملعب (${input.courtLabel}) محجوز مسبقاً في تاريخ ${input.scheduledDate} (${input.scheduledPeriodSlot}).`,
        });
      }

      // Verify referee belongs actively to this organization (prevents cross-org FK IDOR & notification injection)
      if (input.refereeUserId) {
        const [refMembership] = await db
          .select({ id: memberships.id })
          .from(memberships)
          .where(
            and(
              eq(memberships.organizationId, input.organizationId),
              eq(memberships.userId, input.refereeUserId),
              eq(memberships.status, "active"),
            ),
          )
          .limit(1);

        if (!refMembership) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "الحكم المحدد ليس عضواً نشطاً في هذه المدرسة.",
          });
        }

        // Check referee conflict (`409 CONFLICT`)
        const [refConflict] = await db
          .select({ id: peMatches.id, courtLabel: peMatches.courtLabel })
          .from(peMatches)
          .where(
            and(
              eq(peMatches.organizationId, input.organizationId),
              eq(peMatches.refereeUserId, input.refereeUserId),
              eq(peMatches.scheduledDate, input.scheduledDate),
              eq(peMatches.scheduledPeriodSlot, input.scheduledPeriodSlot),
              ne(peMatches.status, "cancelled"),
            ),
          )
          .limit(1);

        if (refConflict) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${PE_REFEREE_DOUBLE_BOOKED_CODE}: الحكم المحدد مكلّف بمباراة أخرى في تاريخ ${input.scheduledDate} (${input.scheduledPeriodSlot}) على ملعب (${refConflict.courtLabel}).`,
          });
        }
      }

      try {
        const [inserted] = await db.insert(peMatches).values({
          tournamentId: input.tournamentId,
          organizationId: input.organizationId,
          roundNumber: input.roundNumber,
          matchLabelAr: input.matchLabelAr || null,
          homeTeamId: input.homeTeamId,
          awayTeamId: input.awayTeamId,
          courtLabel: input.courtLabel,
          scheduledDate: input.scheduledDate,
          scheduledPeriodSlot: input.scheduledPeriodSlot,
          refereeUserId: input.refereeUserId ?? null,
          status: "scheduled",
        });

        // Mark tournament in_progress if still registration_open
        await db
          .update(peTournaments)
          .set({ status: "in_progress" })
          .where(
            and(
              eq(peTournaments.id, input.tournamentId),
              eq(peTournaments.organizationId, input.organizationId),
              eq(peTournaments.status, "registration_open"),
            ),
          );

        const id = Number(inserted.insertId);
        const [created] = await db
          .select()
          .from(peMatches)
          .where(eq(peMatches.id, id))
          .limit(1);

        return created!;
      } catch (error) {
        if (isMysqlDuplicateError(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `${PE_COURT_DOUBLE_BOOKED_CODE}: تعارض حجز الملعب في نفس التاريخ والحصة.`,
          });
        }
        throw error;
      }
    }),

  recordMatchResult: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        matchId: z.number().int().positive(),
        status: z.enum(["completed", "forfeited"]).default("completed"),
        homeScore: z.number().int().min(0).max(99).optional(),
        awayScore: z.number().int().min(0).max(99).optional(),
        forfeitTeamId: z.number().int().positive().optional(),
        forfeitReasonAr: z.string().trim().max(255).optional(),
        homeFairPlayPenalty: z.number().int().min(0).max(50).default(0),
        awayFairPlayPenalty: z.number().int().min(0).max(50).default(0),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [match] = await db
        .select()
        .from(peMatches)
        .where(
          and(
            eq(peMatches.id, input.matchId),
            eq(peMatches.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!match) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "المباراة المطلوبة غير موجودة في هذه المدرسة.",
        });
      }

      const [tournament] = await db
        .select()
        .from(peTournaments)
        .where(eq(peTournaments.id, match.tournamentId))
        .limit(1);

      if (!tournament) {
        throw new TRPCError({ code: "NOT_FOUND", message: "البطولة غير موجودة." });
      }

      let finalHomeScore = input.homeScore ?? 0;
      let finalAwayScore = input.awayScore ?? 0;
      let winnerTeamId: number | null = null;
      let forfeitTeamId: number | null = null;

      if (input.status === "forfeited") {
        if (
          input.forfeitTeamId !== match.homeTeamId &&
          input.forfeitTeamId !== match.awayTeamId
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "يجب تحديد الفريق المنسحب من طرفي المباراة.",
          });
        }
        forfeitTeamId = input.forfeitTeamId;
        if (forfeitTeamId === match.homeTeamId) {
          finalHomeScore = tournament.forfeitScoreAgainst;
          finalAwayScore = tournament.forfeitScoreFor;
          winnerTeamId = match.awayTeamId;
        } else {
          finalHomeScore = tournament.forfeitScoreFor;
          finalAwayScore = tournament.forfeitScoreAgainst;
          winnerTeamId = match.homeTeamId;
        }
      } else {
        if (input.homeScore === undefined || input.awayScore === undefined) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "يجب إدخال نتيجة الفريقين لإغلاق المباراة.",
          });
        }
        finalHomeScore = input.homeScore;
        finalAwayScore = input.awayScore;
        if (finalHomeScore > finalAwayScore) winnerTeamId = match.homeTeamId;
        else if (finalAwayScore > finalHomeScore) winnerTeamId = match.awayTeamId;
      }

      await db
        .update(peMatches)
        .set({
          status: input.status,
          homeScore: finalHomeScore,
          awayScore: finalAwayScore,
          homeFairPlayPenalty: input.homeFairPlayPenalty,
          awayFairPlayPenalty: input.awayFairPlayPenalty,
          winnerTeamId,
          forfeitTeamId,
          forfeitReasonAr:
            input.status === "forfeited"
              ? input.forfeitReasonAr?.trim() || "انسحاب أو عدم حضور في موعد المباراة"
              : null,
        })
        .where(eq(peMatches.id, match.id));

      const [updatedMatch] = await db
        .select()
        .from(peMatches)
        .where(eq(peMatches.id, match.id))
        .limit(1);

      const { standings } = await computeTournamentStandingsForOrg(
        db,
        input.organizationId,
        match.tournamentId,
      );

      return {
        match: updatedMatch!,
        standings,
      };
    }),

  postponeMatchesForWeather: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        tournamentId: z.number().int().positive().optional(),
        affectedDate: z.string().trim().regex(ISO_DATE_RE, "صيغة التاريخ YYYY-MM-DD"),
        reason: z.enum(PE_WEATHER_POSTPONE_REASONS),
        noteAr: z.string().trim().max(255).optional(),
        shiftSchoolDays: z.number().int().min(1).max(14).default(1),
        holidayIsoDates: z.array(z.string().regex(ISO_DATE_RE)).max(30).default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const conditions = [
        eq(peMatches.organizationId, input.organizationId),
        eq(peMatches.scheduledDate, input.affectedDate),
        eq(peMatches.status, "scheduled"),
      ];
      if (input.tournamentId) {
        conditions.push(eq(peMatches.tournamentId, input.tournamentId));
      }

      const affectedMatches = await db
        .select()
        .from(peMatches)
        .where(and(...conditions))
        .orderBy(asc(peMatches.id));

      if (affectedMatches.length === 0) {
        return {
          postponedCount: 0,
          affectedDate: input.affectedDate,
          reason: input.reason,
          reasonLabelAr: PE_WEATHER_POSTPONE_LABELS_AR[input.reason],
          rescheduledMatches: [] as Array<{
            matchId: number;
            courtLabel: string;
            scheduledPeriodSlot: string;
            previousDate: string;
            newDate: string;
          }>,
        };
      }

      const reasonLabelAr = PE_WEATHER_POSTPONE_LABELS_AR[input.reason];
      const finalNote = input.noteAr?.trim() || reasonLabelAr;

      const rescheduledMatches: Array<{
        matchId: number;
        courtLabel: string;
        scheduledPeriodSlot: string;
        previousDate: string;
        newDate: string;
      }> = [];

      await db.transaction(async tx => {
        const refereesToNotify = new Set<number>();

        for (const m of affectedMatches) {
          let candidateDate = computeNextSaudiSchoolDate(
            input.affectedDate,
            input.shiftSchoolDays,
            input.holidayIsoDates,
          );

          // Ensure candidate slot is free so UNIQUE(org, court, date, slot) is never violated
          for (let attempt = 0; attempt < 20; attempt += 1) {
            const [existing] = await tx
              .select({ id: peMatches.id })
              .from(peMatches)
              .where(
                and(
                  eq(peMatches.organizationId, input.organizationId),
                  eq(peMatches.courtLabel, m.courtLabel),
                  eq(peMatches.scheduledDate, candidateDate),
                  eq(peMatches.scheduledPeriodSlot, m.scheduledPeriodSlot),
                ),
              )
              .limit(1);

            if (!existing) break;
            candidateDate = computeNextSaudiSchoolDate(
              candidateDate,
              1,
              input.holidayIsoDates,
            );
          }

          await tx
            .update(peMatches)
            .set({
              originalScheduledDate: m.originalScheduledDate ?? m.scheduledDate,
              scheduledDate: candidateDate,
              status: "postponed_weather",
              weatherPostponeReason: input.reason,
              weatherPostponeNoteAr: finalNote,
            })
            .where(eq(peMatches.id, m.id));

          rescheduledMatches.push({
            matchId: m.id,
            courtLabel: m.courtLabel,
            scheduledPeriodSlot: m.scheduledPeriodSlot,
            previousDate: m.scheduledDate,
            newDate: candidateDate,
          });

          if (m.refereeUserId) {
            refereesToNotify.add(m.refereeUserId);
          }
        }

        if (refereesToNotify.size > 0) {
          const activeOrgMembers = await tx
            .select({ userId: memberships.userId })
            .from(memberships)
            .where(
              and(
                eq(memberships.organizationId, input.organizationId),
                eq(memberships.status, "active"),
              ),
            );
          const activeSet = new Set(activeOrgMembers.map(m => m.userId));
          for (const refId of Array.from(refereesToNotify)) {
            if (!activeSet.has(refId)) {
              refereesToNotify.delete(refId);
            }
          }
        }

        const leadership = await resolvePeEscalationRecipientsInTx(
          tx,
          input.organizationId,
          ctx.user.id,
        );
        for (const id of leadership) refereesToNotify.add(id);

        await insertPdplSafeNotificationsInTx(tx, Array.from(refereesToNotify), {
          type: "pe_weather_postponement",
          dedupeKeyPrefix: `pe-weather-${input.organizationId}-${input.affectedDate}-${input.reason}`,
          title: `تأجيل مباريات الدوري المدرسي ليوم ${input.affectedDate}`,
          body: `تم ترحيل ${rescheduledMatches.length} مباراة تلقائياً لأقرب يوم دراسي متاح بسبب: ${finalNote}`,
          targetType: "pe_tournament",
          targetId: String(input.tournamentId ?? input.organizationId),
        });
      });

      return {
        postponedCount: rescheduledMatches.length,
        affectedDate: input.affectedDate,
        reason: input.reason,
        reasonLabelAr,
        rescheduledMatches,
      };
    }),

  // ── 3. Fitness Measurements & Zero Body-Shaming (`403 FORBIDDEN` LOG-10) ──
  recordFitnessMeasurement: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        studentAliasId: z.number().int().positive(),
        metricKey: z.enum(PE_FITNESS_METRIC_KEYS),
        preValue: z.number().min(0).max(1000).nullable().optional(),
        postValue: z.number().min(0).max(1000).nullable().optional(),
        academicTermLabel: z.string().trim().min(2).max(64).default("الفصل الأول 1448هـ"),
        markAbsentPre: z.boolean().default(false),
        notesAr: z.string().trim().max(300).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [alias] = await db
        .select({
          id: schoolStudentAliases.id,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
        })
        .from(schoolStudentAliases)
        .where(
          and(
            eq(schoolStudentAliases.id, input.studentAliasId),
            eq(schoolStudentAliases.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!alias) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رمز الطالب غير موجود في هذه المدرسة.",
        });
      }

      if (input.notesAr) {
        assertPdplNoDiagnosisLeak(input.notesAr, "pe.fitness.notesAr");
      }

      const metricDef = PE_FITNESS_METRICS_BY_KEY[input.metricKey];
      // Force strict privacy class for BMI/weight regardless of client input
      const privacyClass = resolveFitnessPrivacyClass(input.metricKey);

      // Query live medical exemption badge: exempted students NEVER get 0 or skew class average
      const activeBadge = await findActivePeExemptionBadge(
        db,
        input.organizationId,
        input.studentAliasId,
      );

      let exclusionReason: "none" | "excluded_medical_exemption" | "excluded_absent_pre" =
        "none";
      let preValue: number | null = input.preValue ?? null;
      let postValue: number | null = input.postValue ?? null;

      if (activeBadge) {
        exclusionReason = "excluded_medical_exemption";
        preValue = null;
        postValue = null;
      } else if (input.markAbsentPre) {
        exclusionReason = "excluded_absent_pre";
        preValue = null;
      }

      await db
        .insert(peFitnessMeasurements)
        .values({
          organizationId: input.organizationId,
          studentAliasId: input.studentAliasId,
          grade: alias.grade,
          section: alias.section,
          academicTermLabel: input.academicTermLabel,
          metricKey: input.metricKey,
          unitAr: metricDef.unitAr,
          preValue,
          postValue,
          exclusionReason,
          privacyClass,
          notesAr: input.notesAr || null,
          recordedByUserId: ctx.user.id,
        })
        .onDuplicateKeyUpdate({
          set: {
            grade: alias.grade,
            section: alias.section,
            preValue,
            postValue,
            exclusionReason,
            privacyClass,
            notesAr: input.notesAr || null,
            recordedByUserId: ctx.user.id,
          },
        });

      const [saved] = await db
        .select()
        .from(peFitnessMeasurements)
        .where(
          and(
            eq(peFitnessMeasurements.organizationId, input.organizationId),
            eq(peFitnessMeasurements.studentAliasId, input.studentAliasId),
            eq(peFitnessMeasurements.metricKey, input.metricKey),
            eq(peFitnessMeasurements.academicTermLabel, input.academicTermLabel),
          ),
        )
        .limit(1);

      return {
        ...saved!,
        studentAliasCode: alias.aliasCode,
        autoExcludedForMedicalExemption: Boolean(activeBadge),
      };
    }),

  /**
   * Class Fitness Aggregate Summary (`LOG-10` Zero Body-Shaming Gate):
   * - HARD `403 FORBIDDEN` (`PE_BMI_LEADERBOARD_FORBIDDEN`) if `metricKey === "bmi_private_health"`
   *   or `includeBmi === true` is requested for ANY class summary, leaderboard, group export, or certificate!
   * - Excludes `excluded_medical_exemption` and `excluded_absent_pre` from class improvement average.
   */
  getClassFitnessSummary: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        metricKey: z.enum(PE_FITNESS_METRIC_KEYS),
        grade: z.string().trim().max(64).optional(),
        section: z.string().trim().max(32).optional(),
        academicTermLabel: z.string().trim().max(64).optional(),
        includeBmi: z.boolean().default(false),
        requestMode: z
          .enum(["class_summary", "class_leaderboard", "group_export", "certificate"])
          .default("class_summary"),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      // HARD 403 FORBIDDEN — Zero Body-Shaming PDPL Gate (`LOG-10`)
      if (input.includeBmi || isBmiOrPrivateFitnessMetric(input.metricKey)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            `${PE_BMI_LEADERBOARD_FORBIDDEN_CODE}: يُحظر نظامياً (PDPL / LOG-10) عرض أو ترتيب أو تصدير ` +
            `مؤشر كتلة الجسم أو الوزن (BMI) في أي لوحة صدارة صفية أو كشف جماعي أو شهادة منعاً للتنمر الجسدي.`,
        });
      }

      const conditions = [
        eq(peFitnessMeasurements.organizationId, input.organizationId),
        eq(peFitnessMeasurements.metricKey, input.metricKey),
        ne(peFitnessMeasurements.privacyClass, "strict_health_private_only"),
      ];
      if (input.grade?.trim()) {
        conditions.push(eq(peFitnessMeasurements.grade, input.grade.trim()));
      }
      if (input.section?.trim()) {
        conditions.push(eq(peFitnessMeasurements.section, input.section.trim()));
      }
      if (input.academicTermLabel?.trim()) {
        conditions.push(
          eq(peFitnessMeasurements.academicTermLabel, input.academicTermLabel.trim()),
        );
      }

      const rows = await db
        .select({
          id: peFitnessMeasurements.id,
          studentAliasId: peFitnessMeasurements.studentAliasId,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: peFitnessMeasurements.grade,
          section: peFitnessMeasurements.section,
          academicTermLabel: peFitnessMeasurements.academicTermLabel,
          metricKey: peFitnessMeasurements.metricKey,
          unitAr: peFitnessMeasurements.unitAr,
          preValue: peFitnessMeasurements.preValue,
          postValue: peFitnessMeasurements.postValue,
          exclusionReason: peFitnessMeasurements.exclusionReason,
          privacyClass: peFitnessMeasurements.privacyClass,
          notesAr: peFitnessMeasurements.notesAr,
          updatedAt: peFitnessMeasurements.updatedAt,
        })
        .from(peFitnessMeasurements)
        .innerJoin(
          schoolStudentAliases,
          eq(schoolStudentAliases.id, peFitnessMeasurements.studentAliasId),
        )
        .where(and(...conditions))
        .orderBy(asc(schoolStudentAliases.aliasCode));

      const summary = computeClassFitnessSummary(
        input.metricKey,
        rows.map(r => ({
          studentAliasId: r.studentAliasId,
          preValue: r.preValue,
          postValue: r.postValue,
          exclusionReason: r.exclusionReason,
          privacyClass: r.privacyClass,
        })),
      );

      return {
        requestMode: input.requestMode,
        summary,
        entries: rows,
      };
    }),

  // ── 4. Field Injury -> Instant `health_clinic_visits` + `SAFE-LOG` ────────
  reportFieldInjury: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        studentAliasId: z.number().int().positive(),
        courtLabel: z.string().trim().min(2).max(96),
        injuryType: z.enum(PE_FIELD_INJURY_TYPES),
        severity: z.enum(PE_FIELD_INJURY_SEVERITIES),
        courtHazardFlag: z.boolean().default(false),
        hazardDescriptionAr: z.string().trim().max(300).optional(),
        firstAidTakenAr: z.string().trim().max(1000).optional(),
        tournamentId: z.number().int().positive().optional(),
        matchId: z.number().int().positive().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [alias] = await db
        .select({
          id: schoolStudentAliases.id,
          aliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
        })
        .from(schoolStudentAliases)
        .where(
          and(
            eq(schoolStudentAliases.id, input.studentAliasId),
            eq(schoolStudentAliases.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!alias) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "رمز الطالب غير موجود في هذه المدرسة.",
        });
      }

      if (input.tournamentId) {
        const [t] = await db
          .select({ id: peTournaments.id })
          .from(peTournaments)
          .where(
            and(
              eq(peTournaments.id, input.tournamentId),
              eq(peTournaments.organizationId, input.organizationId),
            ),
          )
          .limit(1);
        if (!t) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "البطولة المحددة غير موجودة في هذه المدرسة.",
          });
        }
      }

      if (input.matchId) {
        const [m] = await db
          .select({ id: peMatches.id })
          .from(peMatches)
          .where(
            and(
              eq(peMatches.id, input.matchId),
              eq(peMatches.organizationId, input.organizationId),
            ),
          )
          .limit(1);
        if (!m) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "المباراة المحددة غير موجودة في هذه المدرسة.",
          });
        }
      }

      const injuryLabelAr = PE_FIELD_INJURY_TYPE_LABELS_AR[input.injuryType];
      const escalateSafeLog = shouldEscalateFieldInjuryToSafeLog({
        severity: input.severity,
        courtHazardFlag: input.courtHazardFlag,
      });

      const result = await db.transaction(async tx => {
        // 1. Automatically insert a REAL row in `health_clinic_visits` (`sourceModule: "PE-SPORTS"`)
        const symptomsNoteAr =
          `تحويل فوري من ملعب التربية البدنية (${input.courtLabel}) — ${injuryLabelAr}` +
          (input.courtHazardFlag && input.hazardDescriptionAr
            ? ` · ملاحظة سلامة الملعب: ${input.hazardDescriptionAr.trim()}`
            : "");

        const [insertedClinicVisit] = await tx.insert(healthClinicVisits).values({
          organizationId: input.organizationId,
          studentAliasId: input.studentAliasId,
          sourceModule: "PE-SPORTS",
          sourceRefId: input.matchId ?? input.tournamentId ?? null,
          complaintCategory: mapFieldInjuryTypeToClinicComplaint(input.injuryType),
          severity: input.severity,
          symptomsNoteAr,
          firstAidActionAr:
            input.firstAidTakenAr?.trim() || "إيقاف النشاط وتقديم الإسعاف الأولي الميداني والتحويل للعيادة.",
          medicationDispensedAr: null,
          medicationConsentVerified: false,
          disposition: mapFieldInjurySeverityToClinicDisposition(input.severity),
          triggeredAlertsJson: [],
          loggedByUserId: ctx.user.id,
        });
        const linkedClinicVisitId = Number(insertedClinicVisit.insertId);

        // 2. Escalate to REAL `SAFE-LOG` record in `school_module_records` if moderate/urgent or court hazard
        let linkedSafeLogRecordId: number | null = null;
        if (escalateSafeLog) {
          const safeLogFinding =
            `إصابة ميدانية في (${input.courtLabel}) — ${injuryLabelAr} · ` +
            `زيارة عيادة #${linkedClinicVisitId}` +
            (input.courtHazardFlag
              ? ` · تحذير خلل في الملعب: ${input.hazardDescriptionAr?.trim() || "يلزم فحص الملعب قبل إعادة الاستخدام"}`
              : "");

          const [insertedSafeLog] = await tx.insert(schoolModuleRecords).values({
            moduleCode: "SAFE-LOG",
            ownerType: "organization",
            ownerUserId: null,
            organizationId: input.organizationId,
            creatorUserId: ctx.user.id,
            assigneeUserId: null,
            assignmentId: null,
            title: `تصعيد إصابة ملعب (${input.courtLabel}) — PE-SPORTS`.slice(0, 255),
            status: "open",
            revision: 1,
            payloadJson: {
              finding: safeLogFinding,
              hazardNote:
                input.hazardDescriptionAr?.trim() ||
                "تصعيد سلامة ميداني من وحدة التربية البدنية PE-SPORTS",
              severity: input.severity === "urgent_emergency" ? "critical" : "high",
              sourceModule: "PE-SPORTS",
              courtLabel: input.courtLabel,
              courtHazardFlag: input.courtHazardFlag,
              injuryType: input.injuryType,
              linkedClinicVisitId,
              studentAliasCode: alias.aliasCode,
              proofAssetId: null as number | null,
            },
          });
          linkedSafeLogRecordId = Number(insertedSafeLog.insertId);
        }

        // 3. Persist `pe_field_injuries` linking both IDs
        const [insertedInjury] = await tx.insert(peFieldInjuries).values({
          organizationId: input.organizationId,
          studentAliasId: input.studentAliasId,
          tournamentId: input.tournamentId ?? null,
          matchId: input.matchId ?? null,
          courtLabel: input.courtLabel,
          injuryType: input.injuryType,
          severity: input.severity,
          courtHazardFlag: input.courtHazardFlag,
          hazardDescriptionAr: input.hazardDescriptionAr?.trim() || null,
          firstAidTakenAr: input.firstAidTakenAr?.trim() || null,
          linkedClinicVisitId,
          linkedSafeLogRecordId,
          reportedByUserId: ctx.user.id,
        });
        const injuryId = Number(insertedInjury.insertId);

        // 4. Send PDPL-safe notifications to principal & health counselors
        const recipients = await resolvePeEscalationRecipientsInTx(
          tx,
          input.organizationId,
          ctx.user.id,
        );
        const notificationsSentCount = await insertPdplSafeNotificationsInTx(
          tx,
          recipients,
          {
            type: escalateSafeLog ? "pe_injury_safelog_escalation" : "pe_injury_clinic_transfer",
            dedupeKeyPrefix: `pe-injury-${input.organizationId}-${injuryId}`,
            title: escalateSafeLog
              ? `بلاغ إصابة ملعب وتصعيد SAFE-LOG #${linkedSafeLogRecordId} (${input.courtLabel})`
              : `تحويل إصابة ملعب للعيادة المدرسية #${linkedClinicVisitId} (${input.courtLabel})`,
            body:
              `تم تسجيل تحويل ميداني للطالب (${alias.aliasCode}) من (${input.courtLabel}) ` +
              `إلى العيادة المدرسية (#${linkedClinicVisitId})` +
              (linkedSafeLogRecordId
                ? ` وفتح بلاغ سلامة SAFE-LOG (#${linkedSafeLogRecordId}).`
                : "."),
            targetType: linkedSafeLogRecordId ? "safe_log" : "clinic_visit",
            targetId: String(linkedSafeLogRecordId ?? linkedClinicVisitId),
          },
        );

        const [created] = await tx
          .select()
          .from(peFieldInjuries)
          .where(eq(peFieldInjuries.id, injuryId))
          .limit(1);

        return {
          ...created!,
          studentAliasCode: alias.aliasCode,
          linkedClinicVisitId,
          linkedSafeLogRecordId,
          escalatedToSafeLog: escalateSafeLog,
          notificationsSentCount,
        };
      });

      return result;
    }),

  listFieldInjuries: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      return db
        .select({
          id: peFieldInjuries.id,
          organizationId: peFieldInjuries.organizationId,
          studentAliasId: peFieldInjuries.studentAliasId,
          studentAliasCode: schoolStudentAliases.aliasCode,
          grade: schoolStudentAliases.grade,
          section: schoolStudentAliases.section,
          tournamentId: peFieldInjuries.tournamentId,
          matchId: peFieldInjuries.matchId,
          courtLabel: peFieldInjuries.courtLabel,
          injuryType: peFieldInjuries.injuryType,
          severity: peFieldInjuries.severity,
          courtHazardFlag: peFieldInjuries.courtHazardFlag,
          hazardDescriptionAr: peFieldInjuries.hazardDescriptionAr,
          firstAidTakenAr: peFieldInjuries.firstAidTakenAr,
          occurredAt: peFieldInjuries.occurredAt,
          linkedClinicVisitId: peFieldInjuries.linkedClinicVisitId,
          linkedSafeLogRecordId: peFieldInjuries.linkedSafeLogRecordId,
          reportedByUserId: peFieldInjuries.reportedByUserId,
        })
        .from(peFieldInjuries)
        .innerJoin(
          schoolStudentAliases,
          eq(schoolStudentAliases.id, peFieldInjuries.studentAliasId),
        )
        .where(eq(peFieldInjuries.organizationId, input.organizationId))
        .orderBy(desc(peFieldInjuries.occurredAt), desc(peFieldInjuries.id))
        .limit(input.limit);
    }),

  // ── 5. PE-INV Sports Equipment Custody & Audit Trail ──────────────────────
  addEquipmentItem: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        itemCode: z.string().trim().min(2).max(48),
        nameAr: z.string().trim().min(2).max(180),
        category: z.enum(PE_EQUIPMENT_CATEGORIES),
        quantityTotal: z.number().int().min(0).max(5000),
        quantityAvailable: z.number().int().min(0).max(5000).optional(),
        minThreshold: z.number().int().min(0).max(500).default(2),
        status: z.enum(PE_EQUIPMENT_STATUSES).default("good"),
        storageLocationAr: z.string().trim().max(120).optional(),
        noteAr: z.string().trim().max(300).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const qtyAvail = Math.min(
        input.quantityTotal,
        input.quantityAvailable ?? input.quantityTotal,
      );

      const initialAudit: PeEquipmentAuditEntry[] = [
        {
          atIso: new Date().toISOString(),
          actorUserId: ctx.user.id,
          previousStatus: input.status,
          newStatus: input.status,
          qtyDelta: qtyAvail,
          noteAr: input.noteAr?.trim() || "تسجيل عهدة أداة رياضية جديدة (PE-INV)",
        },
      ];

      try {
        const [inserted] = await db.insert(peEquipmentInventory).values({
          organizationId: input.organizationId,
          itemCode: input.itemCode,
          nameAr: input.nameAr,
          category: input.category,
          quantityTotal: input.quantityTotal,
          quantityAvailable: qtyAvail,
          minThreshold: input.minThreshold,
          status: input.status,
          storageLocationAr: input.storageLocationAr?.trim() || "مستودع التربية البدنية",
          custodianUserId: ctx.user.id,
          lastAuditNoteAr: input.noteAr?.trim() || null,
          auditTrailJson: initialAudit,
        });

        const id = Number(inserted.insertId);
        const [created] = await db
          .select()
          .from(peEquipmentInventory)
          .where(eq(peEquipmentInventory.id, id))
          .limit(1);

        return created!;
      } catch (error) {
        if (isMysqlDuplicateError(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "رمز الأداة الرياضية مسجل مسبقاً في عهدة هذه المدرسة.",
          });
        }
        throw error;
      }
    }),

  listEquipment: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        status: z.enum(PE_EQUIPMENT_STATUSES).optional(),
        category: z.enum(PE_EQUIPMENT_CATEGORIES).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const conditions = [eq(peEquipmentInventory.organizationId, input.organizationId)];
      if (input.status) conditions.push(eq(peEquipmentInventory.status, input.status));
      if (input.category) conditions.push(eq(peEquipmentInventory.category, input.category));

      const items = await db
        .select()
        .from(peEquipmentInventory)
        .where(and(...conditions))
        .orderBy(asc(peEquipmentInventory.itemCode), asc(peEquipmentInventory.id));

      return {
        items,
        summary: {
          totalItems: items.length,
          totalUnits: items.reduce((acc, i) => acc + i.quantityTotal, 0),
          availableUnits: items.reduce((acc, i) => acc + i.quantityAvailable, 0),
          lowStockCount: items.filter(i => i.quantityAvailable <= i.minThreshold).length,
          goodCount: items.filter(i => i.status === "good").length,
          damagedCount: items.filter(i => i.status === "damaged").length,
          lostCount: items.filter(i => i.status === "lost").length,
          replacedCount: items.filter(i => i.status === "replaced").length,
        },
      };
    }),

  updateEquipmentStatus: protectedProcedure
    .input(
      z.object({
        organizationId: z.number().int().positive(),
        equipmentId: z.number().int().positive(),
        status: z.enum(PE_EQUIPMENT_STATUSES),
        quantityTotal: z.number().int().min(0).max(5000).optional(),
        quantityAvailable: z.number().int().min(0).max(5000).optional(),
        noteAr: z.string().trim().max(300).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await assertActiveOrgMembership(db, input.organizationId, ctx.user.id);

      const [item] = await db
        .select()
        .from(peEquipmentInventory)
        .where(
          and(
            eq(peEquipmentInventory.id, input.equipmentId),
            eq(peEquipmentInventory.organizationId, input.organizationId),
          ),
        )
        .limit(1);

      if (!item) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "صنف العهدة الرياضية غير موجود في هذه المدرسة.",
        });
      }

      const nextTotal = input.quantityTotal ?? item.quantityTotal;
      const nextAvailable = Math.min(
        nextTotal,
        input.quantityAvailable ??
          (input.status === "lost" || input.status === "damaged"
            ? Math.max(0, item.quantityAvailable - 1)
            : item.quantityAvailable),
      );
      const qtyDelta = nextAvailable - item.quantityAvailable;

      const nextTrail: PeEquipmentAuditEntry[] = [
        ...(Array.isArray(item.auditTrailJson) ? item.auditTrailJson : []),
        {
          atIso: new Date().toISOString(),
          actorUserId: ctx.user.id,
          previousStatus: item.status,
          newStatus: input.status,
          qtyDelta,
          noteAr: input.noteAr?.trim() || undefined,
        },
      ];

      await db
        .update(peEquipmentInventory)
        .set({
          status: input.status,
          quantityTotal: nextTotal,
          quantityAvailable: nextAvailable,
          lastAuditNoteAr: input.noteAr?.trim() || item.lastAuditNoteAr,
          auditTrailJson: nextTrail,
        })
        .where(eq(peEquipmentInventory.id, item.id));

      // Best-effort audit_logs entry
      try {
        await db.insert(auditLogs).values({
          actorUserId: ctx.user.id,
          action: "pe_inv.status_updated",
          resourceType: "pe_equipment_inventory",
          resourceId: String(item.id),
          metadata: {
            organizationId: input.organizationId,
            itemCode: item.itemCode,
            previousStatus: item.status,
            newStatus: input.status,
            qtyDelta,
          },
        });
      } catch {
        // Non-blocking audit log
      }

      const [updated] = await db
        .select()
        .from(peEquipmentInventory)
        .where(eq(peEquipmentInventory.id, item.id))
        .limit(1);

      return updated!;
    }),

  // ── 6. 10 Live SUP/PE Smart Docs & Standards Helper ───────────────────────
  listSmartDocs: protectedProcedure.query(() => {
    const docs = filterSmartDocumentsByDomainOrRole({
      domain: "pe_sports_support",
    }).sort((a, b) => a.code.localeCompare(b.code));
    return {
      codes: PE_SMART_DOC_CODES,
      totalCount: docs.length,
      documents: docs,
      standardsLinks: PE_TEACHER_STANDARD_LINKS,
    };
  }),
});

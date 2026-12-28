import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberships, notifications, organizations } from "../drizzle/domain-core";
import {
  peEquipmentInventory,
  peFieldInjuries,
  peFitnessMeasurements,
  peMatches,
  peTournamentRoster,
  peTournaments,
  peTournamentTeams,
} from "../drizzle/pe-sports";
import { users } from "../drizzle/schema";
import {
  healthCaseRecords,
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
  PE_BMI_LEADERBOARD_FORBIDDEN_CODE,
  PE_COURT_DOUBLE_BOOKED_CODE,
  PE_MEDICAL_EXEMPTION_BLOCKED_CODE,
  PE_REFEREE_DOUBLE_BOOKED_CODE,
  PE_SAFE_ROLE_LABELS_AR,
  PE_SMART_DOC_CODES,
} from "../shared/pe-sports-contracts";
import { containsMedicalDiagnosisLeak } from "../shared/school-health-contracts";
import {
  filterSmartDocumentsByDomainOrRole,
  getSmartDocumentByCode,
  SMART_DOCUMENTS_CATALOG_BATCH1,
} from "../shared/smart-documents-catalog";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { appRouter } from "./routers";

function makeCtx(
  user: { id: number; name: string; role?: "user" | "admin" },
  ip = "10.88.1.10",
): TrpcContext {
  return {
    user: {
      id: user.id,
      openId: `s8-pe-${user.id}`,
      name: user.name,
      email: `s8-pe-${user.id}@sers.test`,
      loginMethod: "standalone",
      role: user.role ?? "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    } as TrpcContext["user"],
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

// ─── 1. Hermetic Contract, Math & Smart Docs Catalog Suite ──────────────────

describe("v8.1-S8 PE-SPORTS — Catalog Upgrade (83 -> 93) & Pure Contracts", () => {
  it("exposes all 10 live SERS-SUP-01..10 blueprints (total 93 live smart docs) with zero forbidden copy", () => {
    const supDocs = filterSmartDocumentsByDomainOrRole({
      domain: "pe_sports_support",
    });
    expect(supDocs.filter(d => d.code.startsWith("SERS-SUP-"))).toHaveLength(10);
    expect(supDocs).toHaveLength(16);
    expect(SMART_DOCUMENTS_CATALOG_BATCH1).toHaveLength(136);

    for (const code of PE_SMART_DOC_CODES) {
      const doc = getSmartDocumentByCode(code);
      expect(doc, `${code} must exist`).toBeDefined();
      expect(doc!.status).toBe("live");
      expect(doc!.domain).toBe("pe_sports_support");
      expect(doc!.fields.length).toBeGreaterThanOrEqual(5);
      expect(doc!.truthSlots.length).toBeGreaterThanOrEqual(5);
    }

    // Legacy MOE-PE-01..04 aliases resolve cleanly
    expect(getSmartDocumentByCode("MOE-PE-01")?.code).toBe("SERS-SUP-01");
    expect(getSmartDocumentByCode("MOE-PE-02")?.code).toBe("SERS-SUP-02");
    expect(getSmartDocumentByCode("MOE-PE-03")?.code).toBe("SERS-SUP-03");
    expect(getSmartDocumentByCode("MOE-PE-04")?.code).toBe("SERS-SUP-04");

    const serialized = JSON.stringify(supDocs);
    expect(serialized).not.toContain("قائد مدرسة");
    expect(serialized).not.toContain("قائدة مدرسة");
    expect(serialized).not.toContain("إبلاس");
    expect(serialized).not.toContain("إي بلس");
  });

  it("computes deterministic league standings (points -> goal diff -> goals for -> H2H -> fair play -> playoff flag)", () => {
    const teams = [
      { id: 1, teamNameAr: "فريق أول/أ", gradeSection: "1/أ", status: "active" as const },
      { id: 2, teamNameAr: "فريق أول/ب", gradeSection: "1/ب", status: "active" as const },
      { id: 3, teamNameAr: "فريق أول/ج", gradeSection: "1/ج", status: "active" as const },
      { id: 4, teamNameAr: "فريق أول/د", gradeSection: "1/د", status: "active" as const },
    ];

    // Teams 1 & 2 finish equal on points (4), goal diff (+2), goals for (3), drew H2H (1-1),
    // so Fair Play decides: Team 2 has 0 penalty vs Team 1 has 2 penalty!
    const matches = [
      {
        id: 10,
        homeTeamId: 1,
        awayTeamId: 2,
        status: "completed" as const,
        homeScore: 1,
        awayScore: 1,
        homeFairPlayPenalty: 2,
        awayFairPlayPenalty: 0,
      },
      {
        id: 11,
        homeTeamId: 1,
        awayTeamId: 3,
        status: "completed" as const,
        homeScore: 2,
        awayScore: 0,
      },
      {
        id: 12,
        homeTeamId: 2,
        awayTeamId: 4,
        status: "completed" as const,
        homeScore: 2,
        awayScore: 0,
      },
      {
        id: 13,
        homeTeamId: 3,
        awayTeamId: 4,
        status: "completed" as const,
        homeScore: 0,
        awayScore: 0,
      },
    ];

    const standings = computeLeagueStandings(teams, matches);
    expect(standings[0]!.teamId).toBe(2);
    expect(standings[0]!.tieBreakerUsed).toBe("fair_play");
    expect(standings[1]!.teamId).toBe(1);

    // Teams 3 & 4 are completely identical across all criteria -> requiresPlayoffOrDraw = true
    expect(standings[2]!.requiresPlayoffOrDraw).toBe(true);
    expect(standings[3]!.requiresPlayoffOrDraw).toBe(true);
  });

  it("skips Saudi Friday/Saturday weekend and school holidays during weather postponement", () => {
    // 2026-10-08 is Thursday -> next school day is Sunday 2026-10-11
    expect(computeNextSaudiSchoolDate("2026-10-08", 1)).toBe("2026-10-11");
    // If Sunday 2026-10-11 is a holiday -> Monday 2026-10-12
    expect(computeNextSaudiSchoolDate("2026-10-08", 1, ["2026-10-11"])).toBe("2026-10-12");
  });

  it("computes class fitness improvement excluding medical exemptions and respecting lowerIsBetter", () => {
    const summary = computeClassFitnessSummary("sprint_50m", [
      {
        studentAliasId: 1,
        preValue: null,
        postValue: null,
        exclusionReason: "excluded_medical_exemption",
        privacyClass: "general_fitness",
      },
      {
        studentAliasId: 2,
        preValue: 9.2,
        postValue: 8.4,
        exclusionReason: "none",
        privacyClass: "general_fitness",
      },
      {
        studentAliasId: 3,
        preValue: 9.0,
        postValue: 8.2,
        exclusionReason: "none",
        privacyClass: "general_fitness",
      },
    ]);

    expect(summary.eligibleEvaluatedCount).toBe(2);
    expect(summary.excludedMedicalExemptionCount).toBe(1);
    expect(summary.preAverage).toBe(9.1);
    expect(summary.postAverage).toBe(8.3);
    expect(summary.averageImprovementDelta).toBe(0.8);
    expect(summary.improvedCount).toBe(2);
  });

  it("never leaks clinical diagnosis terms in non-diagnostic PE exemption guidance", () => {
    const block = buildNonDiagnosticPeExemptionGuidance({
      studentAliasId: 99,
      studentAliasCode: "STU-1-0099",
      peExemptionLevel: "full_exemption",
      // Simulate contaminated text — guard must replace with safe allowlist
      badgeLabelAr: "ربو حاد وثقب في القلب",
      safeActionGuidanceAr: "يعاني من السكري وحساسية فول سوداني",
    });

    expect(block.code).toBe(PE_MEDICAL_EXEMPTION_BLOCKED_CODE);
    expect(containsMedicalDiagnosisLeak(block.badgeLabelAr)).toBe(false);
    expect(containsMedicalDiagnosisLeak(block.safeActionGuidanceAr)).toBe(false);
    expect(block.suggestedSafeRoles.map(r => r.labelAr)).toEqual(PE_SAFE_ROLE_LABELS_AR);
  });
});

// ─── 2. Live MySQL 8.4 Integration Suite (`sers_qa`) ────────────────────────

const HAS_LIVE_MYSQL = Boolean(process.env.DATABASE_URL);

describe.skipIf(!HAS_LIVE_MYSQL)(
  "v8.1-S8 PE-SPORTS — Live MySQL 8.4 Integration, PDPL & Conflict Gates",
  () => {
    let orgAId = 0;
    let orgBId = 0;

    let principalAId = 0;
    let peTeacherAId = 0;
    let refereeAId = 0;
    let refereeA2Id = 0;
    let healthCounselorAId = 0;
    let adminBId = 0;

    let exemptedAliasId = 0;
    let exemptedAliasCode = "";
    let healthyAliasId1 = 0;
    let healthyAliasId2 = 0;

    let tournamentId = 0;
    let team1Id = 0;
    let team2Id = 0;
    let team3Id = 0;
    let match1Id = 0;
    let match2Id = 0;
    let equipmentId = 0;

    const createdOrgIds: number[] = [];
    const createdUserIds: number[] = [];
    const createdSafeLogIds: number[] = [];

    function callAs(userId: number, name: string) {
      return appRouter.createCaller(makeCtx({ id: userId, name })).peSports;
    }

    beforeAll(async () => {
      const db = await getDb();
      if (!db) throw new Error("DATABASE_URL set but getDb() returned null");

      const tag = randomUUID().slice(0, 8);

      const insertUser = async (suffix: string, name: string) => {
        const [u] = await db
          .insert(users)
          .values({
            openId: `s8-${suffix}-${tag}`,
            name,
            email: `s8-${suffix}-${tag}@sers.test`,
            role: "user",
          })
          .$returningId();
        createdUserIds.push(u!.id);
        return u!.id;
      };

      principalAId = await insertUser("prin-a", "أ. عبدالله الدوسري");
      peTeacherAId = await insertUser("pe-a", "أ. خالد الزهراني");
      refereeAId = await insertUser("ref1-a", "أ. سعد القحطاني");
      refereeA2Id = await insertUser("ref2-a", "أ. نواف المطيري");
      healthCounselorAId = await insertUser("hlt-a", "أ. ماجد الشهري");
      adminBId = await insertUser("adm-b", "أ. عمر العتيبي");

      const [orgA] = await db
        .insert(organizations)
        .values({
          name: `ابتدائية الدرعية النموذجية ${tag}`,
          slug: `s8-pe-org-a-${tag}`,
          ownerUserId: principalAId,
          plan: "school",
          status: "active",
        })
        .$returningId();
      orgAId = orgA!.id;
      createdOrgIds.push(orgAId);

      const [orgB] = await db
        .insert(organizations)
        .values({
          name: `متوسطة الرياض المستقلة ${tag}`,
          slug: `s8-pe-org-b-${tag}`,
          ownerUserId: adminBId,
          plan: "school",
          status: "active",
        })
        .$returningId();
      orgBId = orgB!.id;
      createdOrgIds.push(orgBId);

      await db.insert(memberships).values([
        { organizationId: orgAId, userId: principalAId, role: "owner", status: "active" },
        { organizationId: orgAId, userId: peTeacherAId, role: "member", status: "active" },
        { organizationId: orgAId, userId: refereeAId, role: "member", status: "active" },
        { organizationId: orgAId, userId: refereeA2Id, role: "member", status: "active" },
        { organizationId: orgAId, userId: healthCounselorAId, role: "member", status: "active" },
        { organizationId: orgBId, userId: adminBId, role: "owner", status: "active" },
      ]);

      const startsAt = new Date(Date.now() - 86_400_000);
      const endsAt = new Date(Date.now() + 90 * 86_400_000);
      await db.insert(workAssignments).values([
        {
          organizationId: orgAId,
          assigneeUserId: principalAId,
          issuerUserId: principalAId,
          rolePackId: "principal",
          title: "مدير المدرسة",
          status: "active",
          startsAt,
          endsAt,
        },
        {
          organizationId: orgAId,
          assigneeUserId: healthCounselorAId,
          issuerUserId: principalAId,
          rolePackId: "counselor-health",
          title: "تكليف التوجيه الصحي",
          status: "active",
          startsAt,
          endsAt,
        },
      ]);

      // Create 3 anonymous students in Org A
      const peCaller = callAs(peTeacherAId, "أ. خالد الزهراني");
      const s1 = await peCaller.createStudentAlias({
        organizationId: orgAId,
        grade: "السادس الابتدائي",
        section: "أ",
        gender: "male",
      });
      exemptedAliasId = s1.id;
      exemptedAliasCode = s1.aliasCode;

      const s2 = await peCaller.createStudentAlias({
        organizationId: orgAId,
        grade: "السادس الابتدائي",
        section: "أ",
        gender: "male",
      });
      healthyAliasId1 = s2.id;

      const s3 = await peCaller.createStudentAlias({
        organizationId: orgAId,
        grade: "السادس الابتدائي",
        section: "أ",
        gender: "male",
      });
      healthyAliasId2 = s3.id;

      // Seed a CONFIDENTIAL clinical health case + LIVE non-diagnostic safety badge with PE full_exemption
      const [clinicalCase] = await db
        .insert(healthCaseRecords)
        .values({
          organizationId: orgAId,
          studentAliasId: exemptedAliasId,
          conditionCodesJson: ["HC-01", "HC-05"],
          primaryConditionCode: "HC-05",
          severity: "critical",
          triageStatus: "verified_active",
          clinicalNotesAr: "ربو حاد وثقب في القلب — تشخيص سري للغاية لدى الموجه الصحي فقط",
          requestsPeExemption: true,
          guardianConsentAccepted: true,
          createdByUserId: healthCounselorAId,
        })
        .$returningId();

      await db.insert(studentSafetyBadges).values({
        organizationId: orgAId,
        studentAliasId: exemptedAliasId,
        sourceModuleCode: "SCH-HEALTH",
        sourceRecordId: clinicalCase!.id,
        badgeCategory: "pe_medical_exemption",
        badgeLabelAr: "إعفاء طبي ساري من المجهود البدني",
        safeActionGuidanceAr:
          "يُستثنى الطالب من المجهود البدني التنافسي، ويُوصى بإشراكه في دور تشاركي آمن دون ذكر أي سبب صحي.",
        peExemptionLevel: "full_exemption",
        isActive: true,
        createdByUserId: healthCounselorAId,
      });
    });

    afterAll(async () => {
      const db = await getDb();
      if (!db) return;

      if (createdSafeLogIds.length > 0) {
        await db
          .delete(schoolModuleRecords)
          .where(inArray(schoolModuleRecords.id, createdSafeLogIds));
      }
      if (createdUserIds.length > 0) {
        await db
          .delete(notifications)
          .where(inArray(notifications.userId, createdUserIds));
      }
      if (createdOrgIds.length > 0) {
        await db
          .delete(peFieldInjuries)
          .where(inArray(peFieldInjuries.organizationId, createdOrgIds));
        await db
          .delete(peFitnessMeasurements)
          .where(inArray(peFitnessMeasurements.organizationId, createdOrgIds));
        await db
          .delete(peMatches)
          .where(inArray(peMatches.organizationId, createdOrgIds));
        await db
          .delete(peTournamentRoster)
          .where(inArray(peTournamentRoster.organizationId, createdOrgIds));
        await db
          .delete(peTournamentTeams)
          .where(inArray(peTournamentTeams.organizationId, createdOrgIds));
        await db
          .delete(peTournaments)
          .where(inArray(peTournaments.organizationId, createdOrgIds));
        await db
          .delete(peEquipmentInventory)
          .where(inArray(peEquipmentInventory.organizationId, createdOrgIds));
        await db
          .delete(healthClinicVisits)
          .where(inArray(healthClinicVisits.organizationId, createdOrgIds));
        await db
          .delete(studentSafetyBadges)
          .where(inArray(studentSafetyBadges.organizationId, createdOrgIds));
        await db
          .delete(healthCaseRecords)
          .where(inArray(healthCaseRecords.organizationId, createdOrgIds));
        await db
          .delete(schoolStudentAliases)
          .where(inArray(schoolStudentAliases.organizationId, createdOrgIds));
        await db
          .delete(workAssignments)
          .where(inArray(workAssignments.organizationId, createdOrgIds));
        await db
          .delete(memberships)
          .where(inArray(memberships.organizationId, createdOrgIds));
        await db
          .delete(organizations)
          .where(inArray(organizations.id, createdOrgIds));
      }
      if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    });

    it("HARD-BLOCKS medically exempted student as athlete (409 CONFLICT, 0 diagnosis leak) and ACCEPTS safe participatory role", async () => {
      const peCaller = callAs(peTeacherAId, "أ. خالد الزهراني");

      const tournament = await peCaller.createTournament({
        organizationId: orgAId,
        titleAr: "دوري كأس المدرسة لكرة القدم 1448هـ",
        sportType: "football",
        format: "round_robin",
      });
      tournamentId = tournament.id;

      const t1 = await peCaller.createTeam({
        organizationId: orgAId,
        tournamentId,
        teamNameAr: "صقور سادس/أ",
        gradeSection: "السادس الابتدائي - أ",
      });
      const t2 = await peCaller.createTeam({
        organizationId: orgAId,
        tournamentId,
        teamNameAr: "نجوم سادس/ب",
        gradeSection: "السادس الابتدائي - ب",
      });
      const t3 = await peCaller.createTeam({
        organizationId: orgAId,
        tournamentId,
        teamNameAr: "فرسان سادس/ج",
        gradeSection: "السادس الابتدائي - ج",
      });
      team1Id = t1.id;
      team2Id = t2.id;
      team3Id = t3.id;

      // 1. Registering exempted student as "athlete" MUST throw 409 CONFLICT with ZERO medical diagnosis leak
      let caughtError: { code?: string; message?: string } | null = null;
      try {
        await peCaller.registerRosterMember({
          organizationId: orgAId,
          tournamentId,
          teamId: team1Id,
          studentAliasId: exemptedAliasId,
          participationMode: "athlete",
          jerseyNumber: 10,
        });
      } catch (err) {
        caughtError = err as { code?: string; message?: string };
      }

      expect(caughtError).not.toBeNull();
      expect(caughtError!.code).toBe("CONFLICT");
      expect(caughtError!.message).toContain(PE_MEDICAL_EXEMPTION_BLOCKED_CODE);
      expect(caughtError!.message).toContain("حكم مساعد");
      expect(caughtError!.message).toContain("مسجل نتائج");
      // ZERO medical diagnosis terms leaked!
      expect(containsMedicalDiagnosisLeak(caughtError!.message ?? "")).toBe(false);
      expect(caughtError!.message).not.toContain("ربو");
      expect(caughtError!.message).not.toContain("قلب");

      // 2. Registering the SAME exempted student in a safe participatory role MUST SUCCEED
      const safeRoster = await peCaller.registerRosterMember({
        organizationId: orgAId,
        tournamentId,
        teamId: team1Id,
        studentAliasId: exemptedAliasId,
        participationMode: "safe_role",
        safeRoleId: "assistant_referee",
        safeRoleAr: "حكم مساعد",
      });
      expect(safeRoster.participationMode).toBe("safe_role");
      expect(safeRoster.safeRoleAr).toBe("حكم مساعد");
      expect(safeRoster.exemptionSafeInclusionApplied).toBe(true);

      // 3. Healthy student registers cleanly as athlete
      const athleteRoster = await peCaller.registerRosterMember({
        organizationId: orgAId,
        tournamentId,
        teamId: team1Id,
        studentAliasId: healthyAliasId1,
        participationMode: "athlete",
        jerseyNumber: 7,
      });
      expect(athleteRoster.participationMode).toBe("athlete");
      expect(athleteRoster.jerseyNumber).toBe(7);
    });

    it("enforces 409 CONFLICT on court & referee double-booking, bulk weather postponement, and standings tie-breakers", async () => {
      const peCaller = callAs(peTeacherAId, "أ. خالد الزهراني");

      // Schedule Match 1 on Thursday 2026-10-08, P3, ملعب 1, refereeAId
      const m1 = await peCaller.scheduleMatch({
        organizationId: orgAId,
        tournamentId,
        homeTeamId: team1Id,
        awayTeamId: team2Id,
        courtLabel: "ملعب 1",
        scheduledDate: "2026-10-08",
        scheduledPeriodSlot: "P3",
        refereeUserId: refereeAId,
        roundNumber: 1,
      });
      match1Id = m1.id;

      // Same court + same date + same slot -> 409 PE_COURT_DOUBLE_BOOKED
      await expect(
        peCaller.scheduleMatch({
          organizationId: orgAId,
          tournamentId,
          homeTeamId: team2Id,
          awayTeamId: team3Id,
          courtLabel: "ملعب 1",
          scheduledDate: "2026-10-08",
          scheduledPeriodSlot: "P3",
          refereeUserId: refereeA2Id,
        }),
      ).rejects.toThrow(PE_COURT_DOUBLE_BOOKED_CODE);

      // Different court, SAME referee + same date + same slot -> 409 PE_REFEREE_DOUBLE_BOOKED
      await expect(
        peCaller.scheduleMatch({
          organizationId: orgAId,
          tournamentId,
          homeTeamId: team2Id,
          awayTeamId: team3Id,
          courtLabel: "ملعب 2",
          scheduledDate: "2026-10-08",
          scheduledPeriodSlot: "P3",
          refereeUserId: refereeAId,
        }),
      ).rejects.toThrow(PE_REFEREE_DOUBLE_BOOKED_CODE);

      // Different court + different referee -> SUCCEEDS
      const m2 = await peCaller.scheduleMatch({
        organizationId: orgAId,
        tournamentId,
        homeTeamId: team1Id,
        awayTeamId: team3Id,
        courtLabel: "ملعب 2",
        scheduledDate: "2026-10-08",
        scheduledPeriodSlot: "P3",
        refereeUserId: refereeA2Id,
        roundNumber: 1,
      });
      match2Id = m2.id;

      // Weather postponement on Thursday 2026-10-08 -> skips Fri/Sat -> Sunday 2026-10-11
      const postponed = await peCaller.postponeMatchesForWeather({
        organizationId: orgAId,
        tournamentId,
        affectedDate: "2026-10-08",
        reason: "dust_storm",
        shiftSchoolDays: 1,
      });
      expect(postponed.postponedCount).toBe(2);
      expect(postponed.rescheduledMatches.every(r => r.newDate === "2026-10-11")).toBe(true);

      // Record completed result (team1 2 - 1 team2) + forfeit result (team3 withdraws -> team1 awarded 3-0)
      const res1 = await peCaller.recordMatchResult({
        organizationId: orgAId,
        matchId: match1Id,
        status: "completed",
        homeScore: 2,
        awayScore: 1,
      });
      expect(res1.match.winnerTeamId).toBe(team1Id);

      const res2 = await peCaller.recordMatchResult({
        organizationId: orgAId,
        matchId: match2Id,
        status: "forfeited",
        forfeitTeamId: team3Id,
        forfeitReasonAr: "عدم اكتمال نصاب الفريق",
      });
      expect(res2.match.status).toBe("forfeited");
      expect(res2.match.homeScore).toBe(3);
      expect(res2.match.awayScore).toBe(0);
      expect(res2.standings[0]!.teamId).toBe(team1Id);
      expect(res2.standings[0]!.points).toBe(6);
      expect(res2.standings[0]!.goalDiff).toBe(4);
    });

    it("auto-excludes medically exempted students in fitness tests and HARD-BANS BMI from class summaries/leaderboards (403 FORBIDDEN LOG-10)", async () => {
      const peCaller = callAs(peTeacherAId, "أ. خالد الزهراني");

      // Exempted student recorded -> auto-flagged `excluded_medical_exemption` with NULL scores (never 0!)
      const exemptedFit = await peCaller.recordFitnessMeasurement({
        organizationId: orgAId,
        studentAliasId: exemptedAliasId,
        metricKey: "sprint_50m",
        preValue: 15,
        postValue: 15,
      });
      expect(exemptedFit.autoExcludedForMedicalExemption).toBe(true);
      expect(exemptedFit.exclusionReason).toBe("excluded_medical_exemption");
      expect(exemptedFit.preValue).toBeNull();
      expect(exemptedFit.postValue).toBeNull();

      // Two eligible students
      await peCaller.recordFitnessMeasurement({
        organizationId: orgAId,
        studentAliasId: healthyAliasId1,
        metricKey: "sprint_50m",
        preValue: 9.2,
        postValue: 8.4,
      });
      await peCaller.recordFitnessMeasurement({
        organizationId: orgAId,
        studentAliasId: healthyAliasId2,
        metricKey: "sprint_50m",
        preValue: 9.0,
        postValue: 8.2,
      });

      // Class summary excludes exempted student cleanly
      const summaryRes = await peCaller.getClassFitnessSummary({
        organizationId: orgAId,
        metricKey: "sprint_50m",
        grade: "السادس الابتدائي",
        section: "أ",
      });
      expect(summaryRes.summary.eligibleEvaluatedCount).toBe(2);
      expect(summaryRes.summary.excludedMedicalExemptionCount).toBe(1);
      expect(summaryRes.summary.preAverage).toBe(9.1);
      expect(summaryRes.summary.postAverage).toBe(8.3);
      expect(summaryRes.summary.averageImprovementDelta).toBe(0.8);

      // BMI recorded forces privacyClass = strict_health_private_only
      const bmiRow = await peCaller.recordFitnessMeasurement({
        organizationId: orgAId,
        studentAliasId: healthyAliasId1,
        metricKey: "bmi_private_health",
        preValue: 21.4,
        postValue: 20.9,
      });
      expect(bmiRow.privacyClass).toBe("strict_health_private_only");

      // HARD 403 FORBIDDEN on any BMI class summary / leaderboard / export / certificate
      await expect(
        peCaller.getClassFitnessSummary({
          organizationId: orgAId,
          metricKey: "bmi_private_health",
          requestMode: "class_leaderboard",
        }),
      ).rejects.toThrow(PE_BMI_LEADERBOARD_FORBIDDEN_CODE);

      await expect(
        peCaller.getClassFitnessSummary({
          organizationId: orgAId,
          metricKey: "sprint_50m",
          includeBmi: true,
          requestMode: "group_export",
        }),
      ).rejects.toThrow(PE_BMI_LEADERBOARD_FORBIDDEN_CODE);
    });

    it("routes field injury directly into real health_clinic_visits + SAFE-LOG + principal/health notifications", async () => {
      const db = (await getDb())!;
      const peCaller = callAs(peTeacherAId, "أ. خالد الزهراني");

      // 1. Mild injury without court hazard -> real clinic visit, NO SAFE-LOG escalation
      const mild = await peCaller.reportFieldInjury({
        organizationId: orgAId,
        studentAliasId: healthyAliasId1,
        courtLabel: "ملعب 1",
        injuryType: "abrasion_cut",
        severity: "mild",
        courtHazardFlag: false,
        firstAidTakenAr: "تنظيف وتعقيم سطحي وراحة قصيرة",
        tournamentId,
        matchId: match1Id,
      });
      expect(mild.linkedClinicVisitId).toBeGreaterThan(0);
      expect(mild.linkedSafeLogRecordId).toBeNull();
      expect(mild.escalatedToSafeLog).toBe(false);

      // 2. Urgent injury WITH court hazard -> real clinic visit + real SAFE-LOG + notifications
      const escalated = await peCaller.reportFieldInjury({
        organizationId: orgAId,
        studentAliasId: healthyAliasId2,
        courtLabel: "ملعب 2",
        injuryType: "sprain_strain",
        severity: "moderate",
        courtHazardFlag: true,
        hazardDescriptionAr: "تمزق في العشب الصناعي قرب خط التماس يستدعي الصيانة الفورية",
        firstAidTakenAr: "تثبيت الكاحل وكمادات باردة وتحويل فوري للعيادة",
        tournamentId,
        matchId: match2Id,
      });

      expect(escalated.linkedClinicVisitId).toBeGreaterThan(0);
      expect(escalated.linkedSafeLogRecordId).toBeGreaterThan(0);
      expect(escalated.escalatedToSafeLog).toBe(true);
      expect(escalated.notificationsSentCount).toBeGreaterThanOrEqual(2);
      createdSafeLogIds.push(escalated.linkedSafeLogRecordId!);

      // Verify real row in `health_clinic_visits`
      const [clinicRow] = await db
        .select()
        .from(healthClinicVisits)
        .where(eq(healthClinicVisits.id, escalated.linkedClinicVisitId))
        .limit(1);
      expect(clinicRow).toBeDefined();
      expect(clinicRow!.sourceModule).toBe("PE-SPORTS");
      expect(clinicRow!.studentAliasId).toBe(healthyAliasId2);
      expect(clinicRow!.organizationId).toBe(orgAId);

      // Verify real `SAFE-LOG` row in `school_module_records`
      const [safeLogRow] = await db
        .select()
        .from(schoolModuleRecords)
        .where(eq(schoolModuleRecords.id, escalated.linkedSafeLogRecordId!))
        .limit(1);
      expect(safeLogRow).toBeDefined();
      expect(safeLogRow!.moduleCode).toBe("SAFE-LOG");
      expect(safeLogRow!.organizationId).toBe(orgAId);
      expect(safeLogRow!.status).toBe("open");

      // Verify notifications delivered to principal & health counselor
      const sentNotifs = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.targetType, "safe_log"),
            eq(notifications.targetId, String(escalated.linkedSafeLogRecordId!)),
          ),
        );
      const recipientIds = new Set(sentNotifs.map(n => n.userId));
      expect(recipientIds.has(principalAId)).toBe(true);
      expect(recipientIds.has(healthCounselorAId)).toBe(true);
    });

    it("manages PE-INV sports equipment custody, status transitions & audit trail, plus overview KPIs with 0 diagnosis leak", async () => {
      const peCaller = callAs(peTeacherAId, "أ. خالد الزهراني");

      const item = await peCaller.addEquipmentItem({
        organizationId: orgAId,
        itemCode: "PE-BALL-01",
        nameAr: "كرة قدم مدرسية مقاس 5",
        category: "balls",
        quantityTotal: 12,
        quantityAvailable: 12,
        minThreshold: 4,
      });
      equipmentId = item.id;
      expect(item.status).toBe("good");

      const damaged = await peCaller.updateEquipmentStatus({
        organizationId: orgAId,
        equipmentId,
        status: "damaged",
        quantityAvailable: 10,
        noteAr: "تلف كرتين أثناء مباريات الجولة الأولى",
      });
      expect(damaged.status).toBe("damaged");
      expect(damaged.quantityAvailable).toBe(10);
      expect(Array.isArray(damaged.auditTrailJson)).toBe(true);
      expect(damaged.auditTrailJson!.length).toBe(2);

      const listRes = await peCaller.listEquipment({ organizationId: orgAId });
      expect(listRes.summary.totalItems).toBe(1);
      expect(listRes.summary.damagedCount).toBe(1);

      // Overview KPIs & ZERO diagnosis leak
      const overview = await peCaller.overview({ organizationId: orgAId });
      expect(overview.hasOrganization).toBe(true);
      expect(overview.kpis.safeRoleInclusionsCount).toBe(1);
      expect(overview.kpis.athletesCount).toBe(1);
      expect(overview.kpis.clinicRoutedCount).toBe(2);
      expect(overview.kpis.safeLogEscalationsCount).toBe(1);
      expect(overview.kpis.excludedMedicalFitnessCount).toBe(1);
      expect(overview.kpis.livePeSupportDocsCount).toBe(16);
      expect(overview.smartDocs).toHaveLength(16);

      const serializedOverview = JSON.stringify(overview);
      expect(containsMedicalDiagnosisLeak(serializedOverview)).toBe(false);
      expect(serializedOverview).not.toContain("ربو حاد");
      expect(serializedOverview).not.toContain("ثقب في القلب");
      expect(exemptedAliasCode.length).toBeGreaterThan(3);
    });

    it("blocks all cross-org IDOR attempts (Org B actor targeting Org A resources -> 403 FORBIDDEN)", async () => {
      const orgBCaller = callAs(adminBId, "أ. عمر العتيبي");

      await expect(
        orgBCaller.overview({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        orgBCaller.listTournaments({ organizationId: orgAId }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        orgBCaller.registerRosterMember({
          organizationId: orgAId,
          tournamentId,
          teamId: team1Id,
          studentAliasId: healthyAliasId2,
          participationMode: "athlete",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        orgBCaller.getClassFitnessSummary({
          organizationId: orgAId,
          metricKey: "sprint_50m",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        orgBCaller.reportFieldInjury({
          organizationId: orgAId,
          studentAliasId: healthyAliasId1,
          courtLabel: "ملعب 1",
          injuryType: "mild" === "mild" ? "abrasion_cut" : "other",
          severity: "mild",
          courtHazardFlag: false,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        orgBCaller.updateEquipmentStatus({
          organizationId: orgAId,
          equipmentId,
          status: "lost",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // Cross-org & nonexistent refereeUserId injection blocked by Org A actor
      const orgACaller = callAs(peTeacherAId, "أ. خالد الزهراني");
      await expect(
        orgACaller.scheduleMatch({
          organizationId: orgAId,
          tournamentId,
          homeTeamId: team2Id,
          awayTeamId: team3Id,
          courtLabel: "ملعب 3",
          scheduledDate: "2026-10-14",
          scheduledPeriodSlot: "P4",
          refereeUserId: adminBId,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      await expect(
        orgACaller.scheduleMatch({
          organizationId: orgAId,
          tournamentId,
          homeTeamId: team2Id,
          awayTeamId: team3Id,
          courtLabel: "ملعب 3",
          scheduledDate: "2026-10-14",
          scheduledPeriodSlot: "P5",
          refereeUserId: 99999999,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  },
);

import { readFileSync } from "node:fs";
import path from "node:path";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import * as drizzleRelations from "../drizzle/relations";
import * as rootSchema from "../drizzle/schema";
import {
  CALENDAR_REGIONS,
  SCHOOL_ACADEMIC_YEAR_STATUSES,
  SCHOOL_GENDER_MODES,
  SCHOOL_STAGES,
  STUDENT_ENROLLMENT_STATUSES,
  schoolAcademicYears,
  schoolSections,
  staffAssignments,
  studentRosters,
} from "../drizzle/school-spine";
import {
  EXTERNAL_ACTION_TOKEN_PURPOSES,
  externalActionTokens,
  sharedDeviceSessions,
  whatsappDispatchTemplates,
} from "../drizzle/tokens-channels";
import {
  EVIDENCE_INTERLINK_FRAMEWORKS,
  EVIDENCE_SOURCE_CHANNELS,
  EVIDENCE_TRIAGE_STATUSES,
  evidenceCaptureInbox,
  evidenceMultiStandardLinks,
} from "../drizzle/evidence-interlink";
import {
  ETEC_TRACKS,
  GOVERNANCE_CALENDAR_REGIONS,
  GOVERNANCE_SCHOOL_GENDER_MODES,
  NUMERAL_MODES,
  SAAS_ANNOUNCEMENT_SEVERITIES,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  featureFlags,
  organizationGovernanceSettings,
  saasAnnouncements,
  supportTickets,
} from "../drizzle/saas-ops";
import {
  ACCEPTED_ROLE_PACK_IDS,
  CANONICAL_SAUDI_ROLES_18,
  CANONICAL_SAUDI_ROLES_18_BY_ID,
  CANONICAL_SAUDI_ROLE_IDS_18,
  ONBOARDING_ROLE_CATALOG,
  ROLE_PACK_ALIAS_IDS,
  ROLE_PACK_IDS,
  ROLE_PACK_REGISTRY_ENTRY_COUNT,
  TEAM_PACK_IDS,
  TEAM_PACK_LIST,
  isValidRolePackId,
  resolveCanonicalSaudiRole18,
} from "../shared/role-pack-registry";
import { migrationContract } from "../scripts/operations/release-contract.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

const NEW_V8_S2_TABLES = [
  { exportName: "schoolAcademicYears", sqlName: "school_academic_years", table: schoolAcademicYears },
  { exportName: "schoolSections", sqlName: "school_sections", table: schoolSections },
  { exportName: "studentRosters", sqlName: "student_rosters", table: studentRosters },
  { exportName: "staffAssignments", sqlName: "staff_assignments", table: staffAssignments },
  { exportName: "externalActionTokens", sqlName: "external_action_tokens", table: externalActionTokens },
  { exportName: "whatsappDispatchTemplates", sqlName: "whatsapp_dispatch_templates", table: whatsappDispatchTemplates },
  { exportName: "sharedDeviceSessions", sqlName: "shared_device_sessions", table: sharedDeviceSessions },
  { exportName: "evidenceCaptureInbox", sqlName: "evidence_capture_inbox", table: evidenceCaptureInbox },
  { exportName: "evidenceMultiStandardLinks", sqlName: "evidence_multi_standard_links", table: evidenceMultiStandardLinks },
  { exportName: "organizationGovernanceSettings", sqlName: "organization_governance_settings", table: organizationGovernanceSettings },
  { exportName: "featureFlags", sqlName: "feature_flags", table: featureFlags },
  { exportName: "supportTickets", sqlName: "support_tickets", table: supportTickets },
  { exportName: "saasAnnouncements", sqlName: "saas_announcements", table: saasAnnouncements },
] as const;

describe("v8.0-S2 Track A — 13 Modular MySQL 8.4 Tables & Schema Contracts", () => {
  it("exports all 13 new MySQL 8.4 tables both directly and via drizzle/schema.ts with zero PostgreSQL imports", () => {
    expect(NEW_V8_S2_TABLES).toHaveLength(13);

    for (const entry of NEW_V8_S2_TABLES) {
      const cfg = getTableConfig(entry.table);
      expect(cfg.name).toBe(entry.sqlName);
      expect((rootSchema as Record<string, unknown>)[entry.exportName]).toBe(entry.table);
      expect(cfg.name.length).toBeLessThanOrEqual(64);
      for (const idx of cfg.indexes) {
        expect(idx.config.name.length).toBeLessThanOrEqual(64);
      }
      for (const fk of cfg.foreignKeys) {
        expect(fk.getName().length).toBeLessThanOrEqual(64);
      }
    }

    const newSchemaFiles = [
      "drizzle/school-spine.ts",
      "drizzle/tokens-channels.ts",
      "drizzle/evidence-interlink.ts",
      "drizzle/saas-ops.ts",
    ];
    for (const rel of newSchemaFiles) {
      const src = readFileSync(path.join(REPO_ROOT, rel), "utf8");
      expect(src).toContain("drizzle-orm/mysql-core");
      expect(src).not.toMatch(/drizzle-orm\/pg-core|pgTable|pgEnum/);
    }
  });

  it("enforces school-spine columns, enums, defaults, PDPL pseudonymity, and composite indexes", () => {
    expect(CALENDAR_REGIONS).toEqual(["western_makkah_madinah_jeddah_taif", "general_kingdom"]);
    expect(SCHOOL_ACADEMIC_YEAR_STATUSES).toEqual(["planned", "active", "archived"]);
    expect(SCHOOL_STAGES).toEqual(["kg", "primary", "intermediate", "secondary"]);
    expect(SCHOOL_GENDER_MODES).toEqual(["boys", "girls", "early_childhood"]);
    expect(STUDENT_ENROLLMENT_STATUSES).toEqual(["active", "absent_chronic", "withdrawn", "exempt"]);

    const yearsCfg = getTableConfig(schoolAcademicYears);
    const yearCols = new Map(yearsCfg.columns.map(c => [c.name, c]));
    expect(yearCols.get("hijriDayOffset")?.default).toBe(0);
    expect(yearCols.get("isCurrent")?.default).toBe(false);
    expect(yearCols.get("calendarRegion")?.default).toBe("general_kingdom");
    expect(yearsCfg.indexes.map(i => i.config.name)).toEqual(
      expect.arrayContaining([
        "school_acad_years_org_hijri_uq",
        "school_acad_years_org_cur_stat_idx",
        "school_acad_years_region_stat_idx",
      ]),
    );

    const sectionsCfg = getTableConfig(schoolSections);
    expect(sectionsCfg.columns.map(c => c.name)).toEqual(
      expect.arrayContaining([
        "organizationId",
        "academicYearId",
        "stage",
        "gradeCode",
        "sectionName",
        "trackType",
        "genderMode",
        "homeroomTeacherUserId",
        "capacity",
      ]),
    );

    const rostersCfg = getTableConfig(studentRosters);
    const rosterColNames = rostersCfg.columns.map(c => c.name);
    expect(rosterColNames).toEqual(
      expect.arrayContaining([
        "organizationId",
        "academicYearId",
        "sectionId",
        "studentCode",
        "displayNameAr",
        "guardianPhoneHash",
        "enrollmentStatus",
        "hasMedicalFlag",
        "hasSpecialEdFlag",
      ]),
    );
    // PDPL guard: never store raw national ID or medical diagnosis text on roster spine
    expect(rosterColNames).not.toContain("nationalId");
    expect(rosterColNames).not.toContain("diagnosis");
    expect(rosterColNames).not.toContain("guardianPhone");

    const staffCfg = getTableConfig(staffAssignments);
    expect(staffCfg.columns.map(c => c.name)).toEqual(
      expect.arrayContaining([
        "organizationId",
        "academicYearId",
        "userId",
        "canonicalRoleId",
        "rolePackId",
        "subjectName",
        "weeklyQuotaPeriods",
        "isDeputyDelegated",
        "delegationExpiresAt",
      ]),
    );
    expect(staffCfg.indexes.map(i => i.config.name)).toContain("staff_assign_deputy_exp_idx");
  });

  it("enforces tokens-channels hashed tokens, purpose enum, and shared-device 15m/120m defaults", () => {
    expect(EXTERNAL_ACTION_TOKEN_PURPOSES).toEqual([
      "parent_absence_excuse",
      "parent_disclosure",
      "student_exam_access",
      "health_campaign_qr",
      "staff_vote",
      "committee_sign",
      "verify_document",
    ]);

    const tokCfg = getTableConfig(externalActionTokens);
    const tokCols = new Map(tokCfg.columns.map(c => [c.name, c]));
    expect(tokCols.has("tokenHash")).toBe(true);
    expect(tokCols.has("token")).toBe(false);
    expect(tokCols.get("maxUses")?.default).toBe(1);
    expect(tokCols.get("useCount")?.default).toBe(0);
    expect(tokCfg.indexes.some(i => i.config.unique && i.config.name === "ext_action_tok_hash_uq")).toBe(true);

    const waCfg = getTableConfig(whatsappDispatchTemplates);
    expect(waCfg.columns.map(c => c.name)).toEqual(
      expect.arrayContaining([
        "organizationId",
        "templateCode",
        "category",
        "titleAr",
        "bodyTemplateAr",
        "placeholdersJson",
        "isSystemDefault",
        "isActive",
      ]),
    );

    const sessCfg = getTableConfig(sharedDeviceSessions);
    const sessCols = new Map(sessCfg.columns.map(c => [c.name, c]));
    expect(sessCols.get("idleTimeoutMinutes")?.default).toBe(15);
    expect(sessCols.get("hardCapMinutes")?.default).toBe(120);
    expect(sessCols.get("isSharedDevice")?.default).toBe(true);
    expect(sessCfg.indexes.some(i => i.config.unique && i.config.name === "shared_dev_sess_tok_hash_uq")).toBe(true);
  });

  it("enforces evidence-interlink D007 inbox enums and anti-double-link composite unique index", () => {
    expect(EVIDENCE_SOURCE_CHANNELS).toEqual([
      "web_upload",
      "voice_note",
      "module_auto",
      "health_event",
      "pe_event",
      "timing_event",
      "companion_capture",
    ]);
    expect(EVIDENCE_TRIAGE_STATUSES).toEqual(["pending", "accepted", "linked", "dismissed"]);
    expect(EVIDENCE_INTERLINK_FRAMEWORKS).toEqual([
      "moe_teacher_1447",
      "etec_2026_v2",
      "compliance_8",
      "learner_rights_5",
    ]);

    const inboxCfg = getTableConfig(evidenceCaptureInbox);
    const inboxCols = new Map(inboxCfg.columns.map(c => [c.name, c]));
    expect(inboxCols.get("triageStatus")?.default).toBe("pending");
    expect(inboxCfg.columns.map(c => c.name)).toEqual(
      expect.arrayContaining([
        "organizationId",
        "userId",
        "sourceChannel",
        "sourceModuleCode",
        "sourceRecordId",
        "titleAr",
        "summaryAr",
        "assetId",
        "triageStatus",
        "suggestedStandardCodesJson",
        "linkedWorkItemId",
      ]),
    );

    const multiCfg = getTableConfig(evidenceMultiStandardLinks);
    const noDupIdx = multiCfg.indexes.find(i => i.config.name === "evid_multi_std_no_dup_ind_uq");
    expect(noDupIdx).toBeDefined();
    expect(noDupIdx?.config.unique).toBe(true);
    expect(noDupIdx?.config.columns.map(c => ("name" in c ? c.name : ""))).toEqual([
      "organizationId",
      "workItemId",
      "framework",
      "standardCode",
      "indicatorCode",
    ]);
  });

  it("enforces saas-ops governance defaults, feature flags, support tickets, announcements, and relations", () => {
    expect(GOVERNANCE_SCHOOL_GENDER_MODES).toEqual(["boys", "girls", "early_childhood"]);
    expect(GOVERNANCE_CALENDAR_REGIONS).toEqual(["western_makkah_madinah_jeddah_taif", "general_kingdom"]);
    expect(NUMERAL_MODES).toEqual(["arabic_indic", "western"]);
    expect(ETEC_TRACKS).toEqual(["public_49", "early_childhood_50", "private_international_52"]);
    expect(SUPPORT_TICKET_PRIORITIES).toEqual(["low", "normal", "high", "urgent"]);
    expect(SUPPORT_TICKET_STATUSES).toEqual(["open", "in_progress", "waiting_user", "resolved", "closed"]);
    expect(SAAS_ANNOUNCEMENT_SEVERITIES).toEqual(["info", "warning", "maintenance", "release"]);

    const govCfg = getTableConfig(organizationGovernanceSettings);
    const govCols = new Map(govCfg.columns.map(c => [c.name, c]));
    expect(govCols.get("hijriDayOffset")?.default).toBe(0);
    expect(govCols.get("schoolGenderMode")?.default).toBe("boys");
    expect(govCols.get("calendarRegion")?.default).toBe("general_kingdom");
    expect(govCols.get("complexMode")?.default).toBe(false);
    expect(govCols.get("numeralMode")?.default).toBe("arabic_indic");
    expect(govCols.get("etecTrack")?.default).toBe("public_49");
    expect(govCfg.indexes.some(i => i.config.unique && i.config.name === "org_gov_settings_org_uq")).toBe(true);

    const ffCfg = getTableConfig(featureFlags);
    expect(ffCfg.indexes.some(i => i.config.unique && i.config.name === "feature_flags_key_uq")).toBe(true);

    const ticketCfg = getTableConfig(supportTickets);
    expect(ticketCfg.indexes.some(i => i.config.unique && i.config.name === "support_tickets_num_uq")).toBe(true);

    const annCfg = getTableConfig(saasAnnouncements);
    expect(annCfg.columns.map(c => c.name)).toEqual(
      expect.arrayContaining([
        "titleAr",
        "bodyAr",
        "severity",
        "targetRolesJson",
        "startsAt",
        "endsAt",
        "isActive",
        "createdByUserId",
      ]),
    );

    const expectedRelationExports = [
      "schoolAcademicYearsRelations",
      "schoolSectionsRelations",
      "studentRostersRelations",
      "staffAssignmentsRelations",
      "externalActionTokensRelations",
      "whatsappDispatchTemplatesRelations",
      "sharedDeviceSessionsRelations",
      "evidenceCaptureInboxRelations",
      "evidenceMultiStandardLinksRelations",
      "organizationGovernanceSettingsRelations",
      "featureFlagsRelations",
      "supportTicketsRelations",
      "saasAnnouncementsRelations",
    ];
    for (const relName of expectedRelationExports) {
      expect((drizzleRelations as Record<string, unknown>)[relName]).toBeDefined();
    }
  });
});

describe("v8.0-S2 Track A — Migration 0034, Snapshot & Release Contract Alignment", () => {
  it("aligns _journal.json, 0034 SQL, 0034_snapshot.json (75 tables <= 136 ceiling), and release-contract", async () => {
    const journal = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "drizzle/meta/_journal.json"), "utf8"),
    ) as { dialect: string; entries: Array<{ idx: number; when: number; tag: string }> };

    expect(journal.dialect).toBe("mysql");
    expect(journal.entries.length).toBeGreaterThanOrEqual(35);
    const entry0034 = journal.entries.find(entry => entry.idx === 34);
    expect(entry0034).toBeDefined();
    expect(entry0034!.tag).toBe("0034_v8_s2_core_schema");

    const sql0034 = readFileSync(
      path.join(REPO_ROOT, `drizzle/${entry0034!.tag}.sql`),
      "utf8",
    );
    for (const entry of NEW_V8_S2_TABLES) {
      expect(sql0034).toContain(`CREATE TABLE \`${entry.sqlName}\``);
    }
    expect(sql0034).toContain("`evid_multi_std_no_dup_ind_uq`");

    const snapshot0034 = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "drizzle/meta/0034_snapshot.json"), "utf8"),
    ) as { dialect: string; tables: Record<string, { name: string }> };

    expect(snapshot0034.dialect).toBe("mysql");
    const tableNames = Object.keys(snapshot0034.tables);
    expect(tableNames).toHaveLength(75);
    expect(tableNames.length).toBeLessThanOrEqual(136);
    // Legacy `academic_years` remains 100% preserved alongside v8 `school_academic_years`
    expect(tableNames).toContain("academic_years");
    expect(tableNames).toContain("school_academic_years");
    for (const entry of NEW_V8_S2_TABLES) {
      expect(tableNames).toContain(entry.sqlName);
    }

    const contract = await migrationContract(REPO_ROOT);
    expect(contract.policy).toBe("exact-migration-history-and-columns");
    expect(contract.migrations.length).toBeGreaterThanOrEqual(35);
    expect(contract.columns.length).toBeGreaterThanOrEqual(870);
  });
});

describe("v8.0-S2 Track A — CANONICAL_SAUDI_ROLES_18 Unification & ADR-V8-SCOPE", () => {
  it("maps all 18 named Saudi school roles cleanly onto all 24 existing role-pack/team entries without breaking legacy contracts", () => {
    expect(CANONICAL_SAUDI_ROLE_IDS_18).toHaveLength(18);
    expect(CANONICAL_SAUDI_ROLES_18).toHaveLength(18);
    expect(ROLE_PACK_IDS).toHaveLength(16);
    expect(ROLE_PACK_ALIAS_IDS).toHaveLength(3);
    expect(TEAM_PACK_IDS).toHaveLength(5);
    expect(TEAM_PACK_LIST).toHaveLength(5);
    expect(ONBOARDING_ROLE_CATALOG).toHaveLength(14);
    expect(ROLE_PACK_REGISTRY_ENTRY_COUNT).toBe(24);

    // Sequential unique ordering 1..18 & clean modern Saudi official terminology
    expect(CANONICAL_SAUDI_ROLES_18.map(r => r.order)).toEqual(
      Array.from({ length: 18 }, (_, i) => i + 1),
    );
    expect(new Set(CANONICAL_SAUDI_ROLES_18.map(r => r.id)).size).toBe(18);

    const coveredPrimaryPacks = new Set<string>();
    const coveredAcceptedPacks = new Set<string>();
    const coveredTeamPacks = new Set<string>();

    for (const role of CANONICAL_SAUDI_ROLES_18) {
      expect(CANONICAL_SAUDI_ROLES_18_BY_ID[role.id]).toEqual(role);
      expect(isValidRolePackId(role.primaryRolePackId)).toBe(true);
      expect(role.mappedRolePackIds).toContain(role.primaryRolePackId);
      // Never use deprecated "قائد مدرسة" terminology
      expect(role.titleAr).not.toContain("قائد");
      expect(role.titleMaleAr).not.toContain("قائد");
      expect(role.titleFemaleAr).not.toContain("قائدة");

      coveredPrimaryPacks.add(role.primaryRolePackId);
      for (const packId of role.mappedRolePackIds) {
        expect(isValidRolePackId(packId)).toBe(true);
        coveredAcceptedPacks.add(packId);
      }
      for (const teamId of role.mappedTeamPackIds) {
        coveredTeamPacks.add(teamId);
      }
    }

    // 100% surjective coverage of all 24 existing registry entries (16 primary + 3 alias + 5 team)
    expect(coveredPrimaryPacks.size).toBe(16);
    expect(coveredAcceptedPacks).toEqual(new Set(ACCEPTED_ROLE_PACK_IDS));
    expect(coveredTeamPacks).toEqual(new Set(TEAM_PACK_IDS));
    expect(coveredAcceptedPacks.size + coveredTeamPacks.size).toBe(24);

    // Verify new v8 canonical additions + resolver parity
    const pe = resolveCanonicalSaudiRole18("pe-teacher");
    expect(pe?.primaryRolePackId).toBe("teacher-general");
    expect(pe?.isV8Addition).toBe(true);

    const career = resolveCanonicalSaudiRole18("career-guidance");
    expect(career?.primaryRolePackId).toBe("counselor-student");
    expect(career?.isV8Addition).toBe(true);

    expect(resolveCanonicalSaudiRole18("reviewer-internal")?.id).toBe("reviewer-supervisor");
    expect(resolveCanonicalSaudiRole18("teacher-remedial")?.id).toBe("teacher-general");
    expect(resolveCanonicalSaudiRole18("deputy-school-affairs")?.id).toBe("deputy-school");
    expect(resolveCanonicalSaudiRole18("health_counselor")?.id).toBe("counselor-health");
    expect(resolveCanonicalSaudiRole18("unknown-role")).toBeNull();
  });

  it("locks all required v8 architectural decisions in docs/v8/ADR-V8-SCOPE.md", () => {
    const adr = readFileSync(path.join(REPO_ROOT, "docs/v8/ADR-V8-SCOPE.md"), "utf8");
    expect(adr).toContain("CONV-10");
    expect(adr).toContain("MySQL 8.4");
    expect(adr).toContain("136");
    expect(adr).toContain("75");
    expect(adr).toContain("114");
    expect(adr).toContain("49");
    expect(adr).toContain("50");
    expect(adr).toContain("52");
    expect(adr).toContain("1447");
    expect(adr).toContain("anas8273/sers-preview");
    expect(adr).toContain("1182003064");
    expect(adr).toContain("school_academic_years");
  });
});

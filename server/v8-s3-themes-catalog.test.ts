import { readFileSync } from "node:fs";
import path from "node:path";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { organizations } from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import { migrationContract } from "../scripts/operations/release-contract.mjs";
import { CANONICAL_SAUDI_ROLES_18, CANONICAL_SAUDI_ROLE_IDS_18 } from "../shared/role-pack-registry";
import {
  SMART_DOCUMENTS_CATALOG_BATCH1,
  SMART_DOCUMENTS_ROADMAP_COUNTS,
  SMART_DOCUMENT_DOMAINS,
  filterSmartDocumentsByDomainOrRole,
  getSmartDocumentByCode,
  listLiveSmartDocuments,
  normalizeArabicSearchQuery,
  searchSmartDocumentsArabic,
} from "../shared/smart-documents-catalog";
import {
  CANONICAL_VISUAL_THEMES_8,
  CERTIFICATE_STRUCTURES_6,
  CERTIFICATE_STRUCTURE_IDS,
  DEFAULT_VISUAL_THEME_ID,
  LAYOUT_MASTERS_5,
  LAYOUT_MASTER_IDS,
  VISUAL_THEME_IDS,
  computeContrastRatio,
  evaluateThemeCompatibility,
  getCertificateStructureById,
  getLayoutMasterById,
  getVisualThemeById,
  isWcagAaCompliant,
  resolveVisualThemeCssVars,
} from "../shared/visual-themes-registry";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

describe("v8.0-S3 Track A — Visual Themes (8), Layout Masters (5), Certificate Structures (6)", () => {
  it("exports exact 8 canonical Saudi MoE-compliant visual themes with print-safe palettes and CSS variables", () => {
    expect(CANONICAL_VISUAL_THEMES_8).toHaveLength(8);
    expect(VISUAL_THEME_IDS).toHaveLength(8);
    expect(DEFAULT_VISUAL_THEME_ID).toBe("moe-formal-teal");
    expect(new Set(CANONICAL_VISUAL_THEMES_8.map(t => t.id)).size).toBe(8);
    expect(CANONICAL_VISUAL_THEMES_8.map(t => t.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    const expectedNamesEn = [
      "Diriyah Emerald",
      "MoE Formal Teal",
      "Royal Heritage Gold",
      "Modern Academic Slate",
      "Early Childhood Warmth",
      "STEM Innovation Blue",
      "Guidance Calm Sage",
      "Sports Energy Emerald",
    ];
    expect(CANONICAL_VISUAL_THEMES_8.map(t => t.nameEn)).toEqual(expectedNamesEn);

    const hexPattern = /^#[0-9A-Fa-f]{6}$/;
    for (const theme of CANONICAL_VISUAL_THEMES_8) {
      expect(theme.palette.primary).toMatch(hexPattern);
      expect(theme.palette.primaryDark).toMatch(hexPattern);
      expect(theme.palette.accent).toMatch(hexPattern);
      expect(theme.palette.surface).toMatch(hexPattern);
      expect(theme.palette.surfaceMuted).toMatch(hexPattern);
      expect(theme.palette.printSafeHex).toMatch(hexPattern);

      const vars = resolveVisualThemeCssVars(theme.id);
      expect(vars["--sers-theme-id"]).toBe(theme.id);
      expect(vars["--sers-primary"]).toBe(theme.palette.primary);
      expect(vars["--sers-surface"]).toBe(theme.palette.surface);
      expect(vars["--sers-border"]).toBe(theme.palette.border);
      expect(vars["--sers-accent"]).toBe(theme.palette.accent);
      expect(vars["--sers-font-family"]).toBe(theme.fontFamily);
    }

    // Legacy aliases and unknown fallbacks resolve cleanly
    expect(getVisualThemeById("vision-2030-forest-gold").id).toBe("diriyah-emerald");
    expect(getVisualThemeById("moe-emerald-heritage").id).toBe("moe-formal-teal");
    expect(getVisualThemeById("ceremonial-najdi-gold").id).toBe("royal-heritage-gold");
    expect(getVisualThemeById("unknown-theme-id").id).toBe(DEFAULT_VISUAL_THEME_ID);
    expect(resolveVisualThemeCssVars(undefined)["--sers-theme-id"]).toBe(DEFAULT_VISUAL_THEME_ID);

    // MoE Brand v1.4 official letter guardrail blocks ceremonial & early-childhood themes
    const royalOnLetter = evaluateThemeCompatibility("royal-heritage-gold", {
      isOfficialLetterOrDecision: true,
    });
    expect(royalOnLetter.allowed).toBe(false);
    expect(royalOnLetter.resolvedThemeId).toBe(DEFAULT_VISUAL_THEME_ID);

    const kgOnLetter = evaluateThemeCompatibility("early-childhood-warmth", {
      isOfficialLetterOrDecision: true,
    });
    expect(kgOnLetter.allowed).toBe(false);
    expect(kgOnLetter.resolvedThemeId).toBe(DEFAULT_VISUAL_THEME_ID);

    expect(
      evaluateThemeCompatibility("moe-formal-teal", { isOfficialLetterOrDecision: true }).allowed,
    ).toBe(true);
  });

  it("enforces WCAG 2.1 AA contrast (>= 4.5:1) across every foreground/background pair of all 8 themes", () => {
    for (const theme of CANONICAL_VISUAL_THEMES_8) {
      const p = theme.palette;
      const pairs: ReadonlyArray<[string, string, string]> = [
        ["onPrimary/primary", p.onPrimary, p.primary],
        ["onPrimary/primaryDark", p.onPrimary, p.primaryDark],
        ["onAccent/accent", p.onAccent, p.accent],
        ["textPrimary/surface", p.textPrimary, p.surface],
        ["textPrimary/surfaceMuted", p.textPrimary, p.surfaceMuted],
        ["textSecondary/surface", p.textSecondary, p.surface],
        ["textSecondary/surfaceMuted", p.textSecondary, p.surfaceMuted],
        ["accentText/surface", p.accentText, p.surface],
        ["accentText/surfaceMuted", p.accentText, p.surfaceMuted],
      ];

      for (const [label, fg, bg] of pairs) {
        const ratio = computeContrastRatio(fg, bg);
        expect(ratio, `${theme.id} ${label} (${fg} on ${bg})`).toBeGreaterThanOrEqual(4.5);
        expect(isWcagAaCompliant(fg, bg), `${theme.id} ${label}`).toBe(true);
      }
    }
  });

  it("exports exact 5 structural Layout Masters (L1..L5) with distinct structures and A4 safe-height budgets", () => {
    expect(LAYOUT_MASTERS_5).toHaveLength(5);
    expect(LAYOUT_MASTER_IDS).toEqual([
      "L1_OFFICIAL_LETTERHEAD",
      "L2_EXECUTIVE_KPI_REPORT",
      "L3_EVIDENCE_GALLERY_GRID",
      "L4_STRUCTURED_REGISTER_TABLE",
      "L5_OPERATIONAL_PLAN_MATRIX",
    ]);
    expect(new Set(LAYOUT_MASTERS_5.map(m => m.headerStructure)).size).toBe(5);
    expect(new Set(LAYOUT_MASTERS_5.map(m => m.cssClass)).size).toBe(5);
    expect(getLayoutMasterById("L1").id).toBe("L1_OFFICIAL_LETTERHEAD");
    expect(getLayoutMasterById("L1").safePrintableHeightMm).toBe(275);
    expect(getLayoutMasterById("L4").defaultOrientation).toBe("landscape");
    expect(getLayoutMasterById("L4").repeatTableHeaders).toBe(true);
    expect(getLayoutMasterById("L3").adaptivePhotoGrid).toBe(true);
    expect(getLayoutMasterById("nonexistent").id).toBe("L1_OFFICIAL_LETTERHEAD");
  });

  it("exports exact 6 genuinely distinct Certificate Structures (S1..S6) with unique geometries", () => {
    expect(CERTIFICATE_STRUCTURES_6).toHaveLength(6);
    expect(CERTIFICATE_STRUCTURE_IDS).toEqual([
      "S1_ROYAL_MINISTERIAL_BORDER",
      "S2_MODERN_GEOMETRIC_RIBBON",
      "S3_JOB_PERFORMANCE_OFFICIAL",
      "S4_NAFIS_EXCELLENCE_MEDALLION",
      "S5_TRAINING_HOURS_TRANSCRIPT",
      "S6_FAMILY_PARTNERSHIP_HONOR",
    ]);

    // Every structure must have a distinct visual geometry, frameStyle, and cssClass
    expect(new Set(CERTIFICATE_STRUCTURES_6.map(s => s.geometry)).size).toBe(6);
    expect(new Set(CERTIFICATE_STRUCTURES_6.map(s => s.frameStyle)).size).toBe(6);
    expect(new Set(CERTIFICATE_STRUCTURES_6.map(s => s.cssClass)).size).toBe(6);

    const s2 = getCertificateStructureById("S2_MODERN_GEOMETRIC_RIBBON");
    expect(s2.hasSidebarRibbon).toBe(true);

    const s3 = getCertificateStructureById("S3_JOB_PERFORMANCE_OFFICIAL");
    expect(s3.hasMetricsStrip).toBe(true);
    expect(s3.recommendedCertificateCodes).toContain("SERS-CRT-01");

    const s4 = getCertificateStructureById("S4_NAFIS_EXCELLENCE_MEDALLION");
    expect(s4.hasMedallionSeal).toBe(true);

    const s5 = getCertificateStructureById("S5_TRAINING_HOURS_TRANSCRIPT");
    expect(s5.orientation).toBe("portrait");
    expect(s5.hasTranscriptTable).toBe(true);

    const s6 = getCertificateStructureById("S6_FAMILY_PARTNERSHIP_HONOR");
    expect(s6.recommendedCertificateCodes).toContain("SERS-CRT-10");
  });
});

describe("v8.0-S3 + v8.1-S7 + v8.1-S8 + v8.1-S9 — Smart Documents Catalog (114 Live / 136 Total Roadmap)", () => {
  it("contains exact 114 live blueprints (incl. 14 SERS-HLT, 10 SERS-SUP, 10 ADM-15..24, 5 SAF-06..10 & 6 TIM-01..06) with exact per-domain counts and 136 total roadmap sum", () => {
    expect(SMART_DOCUMENTS_CATALOG_BATCH1).toHaveLength(114);
    expect(listLiveSmartDocuments()).toHaveLength(114);

    expect(SMART_DOCUMENTS_ROADMAP_COUNTS).toEqual({
      batch1Live: 114,
      batch2V81: 0,
      batch3V82: 22,
      totalTarget: 136,
    });
    expect(
      SMART_DOCUMENTS_ROADMAP_COUNTS.batch1Live +
        SMART_DOCUMENTS_ROADMAP_COUNTS.batch2V81 +
        SMART_DOCUMENTS_ROADMAP_COUNTS.batch3V82,
    ).toBe(SMART_DOCUMENTS_ROADMAP_COUNTS.totalTarget);

    const expectedDomainCounts: Record<string, number> = {
      covers_letters: 4,
      teacher_classroom: 14,
      admin_leadership: 30,
      etec_quality: 8,
      certificates: 10,
      diagnostics_nafs: 8,
      safety_emergency: 10,
      health_core: 14,
      counseling_guidance: 6,
      pe_sports_support: 10,
    };

    expect(SMART_DOCUMENT_DOMAINS).toHaveLength(10);
    for (const domainMeta of SMART_DOCUMENT_DOMAINS) {
      const docs = filterSmartDocumentsByDomainOrRole({ domain: domainMeta.id });
      expect(docs, `domain ${domainMeta.id}`).toHaveLength(expectedDomainCounts[domainMeta.id]);
      expect(domainMeta.batch1Count).toBe(expectedDomainCounts[domainMeta.id]);
    }
  });

  it("enforces unique codes, valid roles (covering all 18 Saudi roles), valid themes/layouts/cert structures, and parametric fields", () => {
    const codes = SMART_DOCUMENTS_CATALOG_BATCH1.map(d => d.code);
    expect(new Set(codes).size).toBe(114);

    const validRoles = new Set<string>(CANONICAL_SAUDI_ROLE_IDS_18);
    const coveredRoles = new Set<string>();
    const validThemes = new Set<string>(VISUAL_THEME_IDS);
    const validLayouts = new Set<string>(LAYOUT_MASTER_IDS);
    const validCertStructures = new Set<string>(CERTIFICATE_STRUCTURE_IDS);
    const coveredCertStructures = new Set<string>();

    for (const doc of SMART_DOCUMENTS_CATALOG_BATCH1) {
      expect(doc.code).toMatch(/^SERS-[A-Z]{3}-\d{2}$/);
      expect([1, 2]).toContain(doc.batch);
      expect(doc.status).toBe("live");
      expect(doc.titleAr.trim().length).toBeGreaterThan(5);
      expect(validThemes.has(doc.defaultThemeId), `${doc.code} theme`).toBe(true);
      expect(validLayouts.has(doc.defaultLayoutId), `${doc.code} layout`).toBe(true);
      expect(doc.roleIds.length).toBeGreaterThan(0);
      for (const roleId of doc.roleIds) {
        expect(validRoles.has(roleId), `${doc.code} invalid role ${roleId}`).toBe(true);
        coveredRoles.add(roleId);
      }
      expect(doc.truthSlots.length).toBeGreaterThanOrEqual(5);
      expect(doc.fields.length).toBeGreaterThanOrEqual(5);

      if (doc.domain === "certificates") {
        expect(doc.certificateStructureId, `${doc.code} cert structure`).toBeDefined();
        expect(validCertStructures.has(doc.certificateStructureId!)).toBe(true);
        coveredCertStructures.add(doc.certificateStructureId!);
      }
    }

    // All 18 canonical Saudi roles and all 6 certificate structures are covered
    expect(coveredRoles.size).toBe(CANONICAL_SAUDI_ROLES_18.length);
    expect(coveredCertStructures.size).toBe(6);
  });

  it("explicitly includes SERS-CRT-01 (شهادة الأداء الوظيفي), Nafis Family Cert, 4-clause Photo Consent, and confidential defaults", () => {
    // 1. SERS-CRT-01 Job Performance Certificate
    const jobPerfCert = getSmartDocumentByCode("SERS-CRT-01");
    expect(jobPerfCert).toBeDefined();
    expect(jobPerfCert!.domain).toBe("certificates");
    expect(jobPerfCert!.titleAr).toContain("الأداء الوظيفي");
    expect(jobPerfCert!.certificateStructureId).toBe("S3_JOB_PERFORMANCE_OFFICIAL");

    // 2. Nafis Family Certificate
    const nafisFamilyCert = getSmartDocumentByCode("SERS-CRT-10");
    expect(nafisFamilyCert).toBeDefined();
    expect(nafisFamilyCert!.domain).toBe("certificates");
    expect(nafisFamilyCert!.titleAr).toContain("أسر نافس");
    expect(nafisFamilyCert!.certificateStructureId).toBe("S6_FAMILY_PARTNERSHIP_HONOR");

    // 3. 4-Clause Photography Consent
    const photoConsentDoc = getSmartDocumentByCode("SERS-LTR-02");
    expect(photoConsentDoc).toBeDefined();
    expect(photoConsentDoc!.requiresPhotoConsent4Clauses).toBe(true);
    expect(photoConsentDoc!.titleAr).toContain("موافقة التصوير");
    const consentField = photoConsentDoc!.fields.find(f => f.key === "photoConsent4Clauses");
    expect(consentField).toBeDefined();
    expect(consentField!.optionsAr).toHaveLength(4);

    // Legacy alias resolution works seamlessly
    expect(getSmartDocumentByCode("MOE-LTR-02")?.code).toBe("SERS-LTR-02");
    expect(getSmartDocumentByCode("MOE-CNS-01")?.code).toBe("SERS-CNS-04");

    // Confidential counseling & health records default confidentialDefault=true -> «سري» watermark
    const confidentialDocs = filterSmartDocumentsByDomainOrRole({ confidentialOnly: true });
    expect(confidentialDocs.length).toBeGreaterThanOrEqual(10);
    expect(getSmartDocumentByCode("SERS-CNS-02")?.confidentialDefault).toBe(true);
    expect(getSmartDocumentByCode("SERS-HLT-02")?.confidentialDefault).toBe(true);
    expect(getSmartDocumentByCode("SERS-CNS-05")?.confidentialDefault).toBe(true);
  });

  it("supports Arabic-normalized search and has ZERO occurrences of forbidden Saudi MoE terminology", () => {
    expect(normalizeArabicSearchQuery("شَهَادَةُ الأَدَاءِ الوَظِيفِيّ")).toBe("شهاده الاداء الوظيفي");
    expect(normalizeArabicSearchQuery("٤ بنود")).toBe("4 بنود");

    const perfMatches = searchSmartDocumentsArabic("شهادة الاداء الوظيفي");
    expect(perfMatches.some(d => d.code === "SERS-CRT-01")).toBe(true);

    const nafisMatches = searchSmartDocumentsArabic("اسر نافس");
    expect(nafisMatches.some(d => d.code === "SERS-CRT-10")).toBe(true);

    const photoMatches = searchSmartDocumentsArabic("موافقة التصوير ٤ بنود");
    expect(photoMatches.some(d => d.code === "SERS-LTR-02")).toBe(true);

    // Strictly zero deprecated/forbidden terms across catalog & theme files
    const catalogSerialized = JSON.stringify(SMART_DOCUMENTS_CATALOG_BATCH1);
    const themesSerialized = JSON.stringify({
      themes: CANONICAL_VISUAL_THEMES_8,
      layouts: LAYOUT_MASTERS_5,
      certs: CERTIFICATE_STRUCTURES_6,
    });
    const combined = `${catalogSerialized}\n${themesSerialized}`;

    expect(combined).not.toContain("قائد مدرسة");
    expect(combined).not.toContain("قائدة مدرسة");
    expect(combined).not.toContain("قائد المدرسة");
    expect(combined).not.toContain("قائدة المدرسة");
    expect(combined).not.toContain("وزارة التربية والتعليم");
    expect(combined).not.toContain("معتمد من الوزارة");
    expect(combined).not.toContain("معتمد من وزارة التعليم");
  });
});

describe("v8.0-S3 Track A — Migration 0035 Additive Branding, Letterhead, Stamp & Signature Schema", () => {
  it("adds exact 4 nullable branding columns on organizations and 4 nullable columns on users", () => {
    const orgCfg = getTableConfig(organizations);
    const orgCols = new Map(orgCfg.columns.map(c => [c.name, c]));

    for (const colName of [
      "letterheadHeaderJson",
      "transparentStampAssetId",
      "defaultVisualThemeId",
      "defaultNumeralMode",
    ]) {
      const col = orgCols.get(colName);
      expect(col, `organizations.${colName}`).toBeDefined();
      expect(col!.notNull, `organizations.${colName} must be nullable`).toBe(false);
    }

    const userCfg = getTableConfig(users);
    const userCols = new Map(userCfg.columns.map(c => [c.name, c]));

    for (const colName of [
      "signatureAssetId",
      "signatureDataUrl",
      "preferredVisualThemeId",
      "preferredNumeralMode",
    ]) {
      const col = userCols.get(colName);
      expect(col, `users.${colName}`).toBeDefined();
      expect(col!.notNull, `users.${colName} must be nullable`).toBe(false);
    }
  });

  it("validates 0035 additive SQL, _journal.json, 0035_snapshot.json, and release-contract alignment", async () => {
    const journal = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "drizzle/meta/_journal.json"), "utf8"),
    ) as { dialect: string; entries: Array<{ idx: number; when: number; tag: string }> };

    expect(journal.dialect).toBe("mysql");
    expect(journal.entries.length).toBeGreaterThanOrEqual(36);
    const entry35 = journal.entries.find(e => e.idx === 35);
    expect(entry35).toBeDefined();
    expect(entry35!.tag).toBe("0035_v8_s3_branding_letterhead");

    const sql0035 = readFileSync(
      path.join(REPO_ROOT, `drizzle/${entry35!.tag}.sql`),
      "utf8",
    );
    expect(sql0035).toContain("ALTER TABLE `organizations` ADD `letterheadHeaderJson` json");
    expect(sql0035).toContain("ALTER TABLE `organizations` ADD `transparentStampAssetId` int");
    expect(sql0035).toContain("ALTER TABLE `organizations` ADD `defaultVisualThemeId` varchar(64)");
    expect(sql0035).toContain("ALTER TABLE `organizations` ADD `defaultNumeralMode` enum('arabic_indic','western')");
    expect(sql0035).toContain("ALTER TABLE `users` ADD `signatureAssetId` int");
    expect(sql0035).toContain("ALTER TABLE `users` ADD `signatureDataUrl` mediumtext");
    expect(sql0035).toContain("ALTER TABLE `users` ADD `preferredVisualThemeId` varchar(64)");
    expect(sql0035).toContain("ALTER TABLE `users` ADD `preferredNumeralMode` enum('arabic_indic','western')");

    // Strictly zero destructive DDL in 0035
    expect(sql0035).not.toMatch(/\b(DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE|DELETE\s+FROM)\b/i);

    const snapshot0035 = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "drizzle/meta/0035_snapshot.json"), "utf8"),
    ) as {
      dialect: string;
      tables: Record<string, { name: string; columns: Record<string, { name: string; notNull: boolean }> }>;
    };
    expect(snapshot0035.dialect).toBe("mysql");
    expect(Object.keys(snapshot0035.tables)).toHaveLength(75);
    expect(snapshot0035.tables.organizations.columns.letterheadHeaderJson.notNull).toBe(false);
    expect(snapshot0035.tables.users.columns.signatureDataUrl.notNull).toBe(false);

    const contract = await migrationContract(REPO_ROOT);
    expect(contract.policy).toBe("exact-migration-history-and-columns");
    expect(contract.migrations.length).toBeGreaterThanOrEqual(36);
    expect(contract.columns.some(c => c.table === "organizations" && c.column === "letterheadHeaderJson" && c.nullable)).toBe(true);
    expect(contract.columns.some(c => c.table === "users" && c.column === "signatureDataUrl" && c.nullable)).toBe(true);
  });
});

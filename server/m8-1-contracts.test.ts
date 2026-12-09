import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  CATALOG_HONEST_META,
  CATALOG_HONEST_STATUSES,
  resolveCatalogBoundaryNote,
  resolveCatalogCardStatus,
  resolveSectionHonestStatus,
} from "../shared/catalog-status";
import {
  getSectionEntryRoute,
  getServiceAvailability,
  getServiceEntryRoute,
  sections,
} from "../client/src/lib/data";
import {
  TEAM_PACK_IDS,
  TEAM_PACK_LIST,
  TEAM_PACK_REGISTRY,
} from "../shared/role-pack-registry";
import { getRoleStandardPackStatus } from "../shared/role-standards-catalog";
import {
  buildSmartEvidenceCoverage,
  OFFICIAL_SAUDI_STANDARD_SEEDS,
} from "../shared/saudi-standards-packs";
import {
  hasForbiddenMinistryClaim,
  normalizeReportIdentity,
} from "../shared/report-appearance";
import {
  sanitizeModuleReportIdentity,
  stripForbiddenMinistryClaims,
} from "../shared/school-modules-contracts";
import { TEACHER_PERFORMANCE_MODEL } from "../shared/teacher-performance-model";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn().mockResolvedValue(null),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import { accountRouter } from "./account-router";
import {
  sanitizeAiTextInput,
  sanitizeMinorSpecialistPayload,
} from "./ai-data-policy";
import { wrapWithFonts } from "./pdf-renderer";
import { shareGrantRouter } from "./share-grant-router";
import { standardsRouter } from "./standards-router";

function makeCallerUser(id = 401) {
  return {
    id,
    openId: `m8-1-unit-${id}`,
    name: "مستخدم اختبار M8-1",
    email: `m8-${id}@example.test`,
    loginMethod: "manus",
    role: "user" as const,
    createdAt: new Date("2026-09-01T00:00:00Z"),
    updatedAt: new Date("2026-09-01T00:00:00Z"),
    lastSignedIn: new Date("2026-09-01T00:00:00Z"),
  };
}

describe("M8-1 contracts — catalog-status, TEAM_PACK_REGISTRY, O009, reportIdentity, standards & wrapWithFonts", () => {
  it("classifies all 87 catalog cards into the 5 exact M8 honest statuses and preserves legacy data.ts API", () => {
    const entries = sections.flatMap(section =>
      section.services.map(service => ({ section, service })),
    );
    expect(entries).toHaveLength(87);

    const seenStatuses = new Set<string>();
    for (const { section, service } of entries) {
      const route = getServiceEntryRoute(section, service);
      const status = resolveCatalogCardStatus(section.id, service, Boolean(route));
      expect(CATALOG_HONEST_STATUSES).toContain(status);
      seenStatuses.add(status);

      const meta = CATALOG_HONEST_META[status];
      expect(meta.label.length).toBeGreaterThan(0);
      if (status === "store_pending_o001" || status === "planned" || status === "excluded") {
        expect(meta.executable).toBe(false);
        expect(route).toBeUndefined();
      }
    }

    expect(seenStatuses).toEqual(new Set(CATALOG_HONEST_STATUSES));

    const sec12 = sections.find(s => s.id === "12")!;
    const card12_6 = sec12.services.find(s => s.id === "12-6")!;
    expect(resolveCatalogCardStatus("12", card12_6, false)).toBe("excluded");
    expect(resolveCatalogBoundaryNote("12-6")).toBe("محجوب وفق ADJ-07 — لا يوجد فتح منشور");
    expect(getServiceAvailability(sec12, card12_6)).toBe("planned");

    const sec10 = sections.find(s => s.id === "10")!;
    for (const id of ["10-1", "10-2", "10-3", "10-4"]) {
      const svc = sec10.services.find(s => s.id === id)!;
      expect(resolveCatalogCardStatus("10", svc, false)).toBe("excluded");
      expect(resolveCatalogBoundaryNote(id)).toBe("مستبعد وفق ADJ-01 — خارج نطاق الإصدار الحالي");
    }

    const sec1 = sections.find(s => s.id === "1")!;
    const sec8 = sections.find(s => s.id === "8")!;
    expect(getServiceAvailability(sec1, sec1.services[0]!)).toBe("partial");
    expect(getServiceAvailability(sec8, sec8.services[0]!)).toBe("partial");
    expect(resolveSectionHonestStatus(sec1, Boolean(getSectionEntryRoute(sec1))).label).toContain("أداة محلية");
    expect(resolveSectionHonestStatus(sec12, false).label).toContain("12-6 مستبعد");
  });

  it("defines all 5 cross-role team packs (T-01..T-05) and O009 role standards status", () => {
    expect(TEAM_PACK_IDS).toEqual([
      "team-eval-quality",
      "team-nafs-outcomes",
      "team-pd-plc",
      "team-safety-awareness",
      "team-partnership-vol",
    ]);
    expect(TEAM_PACK_LIST).toHaveLength(5);
    expect(TEAM_PACK_LIST.map(t => t.code)).toEqual(["T-01", "T-02", "T-03", "T-04", "T-05"]);

    for (const pack of TEAM_PACK_LIST) {
      expect(TEAM_PACK_REGISTRY[pack.id]).toEqual(pack);
      expect(pack.titleAr.length).toBeGreaterThan(3);
      expect(pack.route.startsWith("/")).toBe(true);
      expect(pack.moduleCodes.length).toBeGreaterThanOrEqual(3);
      expect(pack.leadRolePacks.length).toBeGreaterThanOrEqual(1);
      expect(pack.memberRolePacks.length).toBeGreaterThanOrEqual(1);
    }

    const teacherStd = getRoleStandardPackStatus("teacher-general");
    expect(teacherStd.referenceStatus).toBe("official");
    expect(teacherStd.version).toBe("moe-ed2");

    const principalStd = getRoleStandardPackStatus("principal");
    expect(principalStd.referenceStatus).toBe("reference_unverified");
    expect(principalStd.sourceNoteAr).toContain("O009");
  });

  it("rejects forbidden ministry claims and invalid PNGs in account.saveReportIdentity and echoes sanitized personal payload", async () => {
    const caller = accountRouter.createCaller({
      user: makeCallerUser(401) as any,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });

    await expect(
      caller.saveReportIdentity({
        schoolName: "مدرسة السهل — معتمد من الوزارة",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.saveReportIdentity({
        educationOffice: "مكتب تعليم معتمد رسمياً من وزارة التعليم",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.saveReportIdentity({
        schoolName: "مدرسة السهل",
        schoolLogoPng: Buffer.from("not-a-valid-png").toString("base64"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const echoed = await caller.saveReportIdentity({
      schoolName: "مدرسة السهل التجريبية",
      schoolPrincipal: "أ. عبدالله الشهري",
      educationOffice: "تعليم السهل",
      ministryLogo: true,
    });
    expect(echoed.organizationId).toBeNull();
    expect(echoed.schoolName).toBe("مدرسة السهل التجريبية");
    expect(echoed.schoolPrincipal).toBe("أ. عبدالله الشهري");
    expect(echoed.educationOffice).toBe("تعليم السهل");
    expect(echoed.reportIdentity).toMatchObject({
      version: "1",
      schoolName: "مدرسة السهل التجريبية",
      schoolPrincipal: "أ. عبدالله الشهري",
      ministryLogo: true,
    });
  });

  it("adds row-level verificationStatus to SmartEvidenceStandardRow while preserving status", () => {
    const teacherSeeds = OFFICIAL_SAUDI_STANDARD_SEEDS.filter(
      s => s.packId === TEACHER_PERFORMANCE_MODEL.packId,
    );
    const std01 = teacherSeeds[0]!;
    const std02 = teacherSeeds[1]!;
    const std03 = teacherSeeds[2]!;

    const matrix = buildSmartEvidenceCoverage({
      packId: TEACHER_PERFORMANCE_MODEL.packId,
      standards: teacherSeeds.map((seed, idx) => ({
        id: idx + 1,
        standardKey: seed.standardKey,
        version: seed.version,
        title: seed.title,
        data: { packId: seed.packId, weightPercent: seed.weightPercent },
      })),
      assets: [
        { id: 10, title: "شاهد قيد المراجعة", kind: "file" },
        { id: 11, title: "شاهد موثق", kind: "file" },
        { id: 12, title: "شاهد مرفوض", kind: "file" },
      ],
      links: [
        { assetId: 10, standardVersionId: 1, note: null, verificationStatus: "pending_review" },
        { assetId: 11, standardVersionId: 2, note: null, verificationStatus: "verified" },
        { assetId: 12, standardVersionId: 3, note: null, verificationStatus: "rejected_relevance" },
      ],
    });

    const row1 = matrix.rows.find(r => r.standardKey === std01.standardKey)!;
    const row2 = matrix.rows.find(r => r.standardKey === std02.standardKey)!;
    const row3 = matrix.rows.find(r => r.standardKey === std03.standardKey)!;

    expect(row1.status).toBe("file_linked");
    expect(row1.verificationStatus).toBe("pending_review");
    expect(row2.status).toBe("verified_proof");
    expect(row2.verificationStatus).toBe("verified");
    expect(row3.status).toBe("rejected_relevance");
    expect(row3.verificationStatus).toBe("rejected_relevance");
  });

  it("accepts standardKey+observedAt on standards.verifyAssetLink and optional purpose on shareGrant.createAssetPersonalReuse", async () => {
    const stdCaller = standardsRouter.createCaller({
      user: makeCallerUser(402) as any,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });
    // Missing both standardVersionId & standardKey fails Zod validation (BAD_REQUEST)
    await expect(
      stdCaller.verifyAssetLink({
        assetId: 90,
        decision: "verified",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Providing standardKey + observedAt passes Zod and reaches DB check (INTERNAL_SERVER_ERROR since mockGetDb is null)
    await expect(
      stdCaller.verifyAssetLink({
        assetId: 90,
        standardKey: "04",
        decision: "verified",
        observedAt: "2026-10-15" as any,
        note: "تطبيق موثق",
      }),
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });

    const grantCaller = shareGrantRouter.createCaller({
      user: makeCallerUser(402) as any,
      req: { ip: "127.0.0.1" } as any,
      res: {} as any,
    });
    await expect(
      grantCaller.createAssetPersonalReuse({
        assetId: 90,
        granteeUserId: 403,
        purpose: "personal_performance_reuse",
        piiStripped: true,
      }),
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });

  it("defaults wrapWithFonts to embedOnlyFonts: true (zero Google Fonts links) unless explicitly false", () => {
    const defaultWrapped = wrapWithFonts("<p>تقرير تجريبي</p>");
    expect(defaultWrapped).not.toContain("fonts.googleapis.com");
    expect(defaultWrapped).not.toContain("fonts.gstatic.com");

    const explicitOffline = wrapWithFonts("<p>تقرير</p>", { embedOnlyFonts: true });
    expect(explicitOffline).not.toContain("fonts.googleapis.com");

    const explicitExternal = wrapWithFonts("<p>تقرير</p>", { embedOnlyFonts: false });
    expect(explicitExternal).toContain("fonts.googleapis.com");
    expect(explicitExternal).toContain("fonts.gstatic.com");
  });

  it("keeps /discovery and /reports/assistant routes registered in App.tsx and manus-routes.json", () => {
    const app = readFileSync(resolve("client/src/App.tsx"), "utf8");
    const manifest = JSON.parse(
      readFileSync(resolve("client/public/manus-routes.json"), "utf8"),
    ) as { routes: Array<{ path: string }> };
    expect(app).toContain('path={"/discovery"}');
    expect(app).toContain('path={"/reports/assistant"}');
    expect(manifest.routes.map(r => r.path)).toContain("/discovery");
    expect(manifest.routes.map(r => r.path)).toContain("/reports/assistant");
  });

  it("hardens Home.tsx Section 12 badge, SectionPage executable/partial gating, Unicode/bidi ministry claims & AI educationOffice stripping", () => {
    // 1. Home.tsx Section 12 honest badge (now active local_tool via /edu-tools)
    const sec11 = sections.find(s => s.id === "11")!;
    const sec12 = sections.find(s => s.id === "12")!;
    const sec12Badge = resolveSectionHonestStatus(
      sec12,
      Boolean(getSectionEntryRoute(sec12) || (sec12.id === "11" && sec12.route)),
    );
    expect(sec12Badge.primaryStatus).toBe("local_tool");
    expect(sec12Badge.label).toBe("أداة محلية");
    expect(
      resolveSectionHonestStatus(
        sec11,
        Boolean(getSectionEntryRoute(sec11) || (sec11.id === "11" && sec11.route)),
      ).primaryStatus,
    ).toBe("store_pending_o001");

    const homeSource = readFileSync(resolve("client/src/pages/Home.tsx"), "utf8");
    expect(homeSource).toContain(
      'Boolean(getSectionEntryRoute(section) || (section.id === "11" && section.route))',
    );
    expect(homeSource).not.toContain("Boolean(getSectionEntryRoute(section) || section.route)");

    // 2. SectionPage.tsx gates card "تفاعلي" pill on availability !== "partial" and counts executableCount
    const sectionPageSource = readFileSync(resolve("client/src/pages/SectionPage.tsx"), "utf8");
    expect(sectionPageSource).toContain('isInteractive && canOpen && availability !== "partial"');
    expect(sectionPageSource).toContain(
      "const executableCount = section.services.filter((s) => Boolean(getServiceEntryRoute(section, s))).length;",
    );
    expect(sectionPageSource).toContain("{executableCount} تفاعلي");
    const sec10 = sections.find(s => s.id === "10")!;
    expect(sec10.services.filter(s => Boolean(getServiceEntryRoute(sec10, s)))).toHaveLength(0);
    expect(sec12.services.filter(s => Boolean(getServiceEntryRoute(sec12, s)))).toHaveLength(10);

    // 3. stripForbiddenMinistryClaims leaves zero stray bidi/zero-width chars
    expect(stripForbiddenMinistryClaims("معتمد من وزارة التعليم\u200f")).toBe("");
    expect(stripForbiddenMinistryClaims("م\u200bعتمد من الوزارة\u202e")).toBe("");

    // 4. sanitizeModuleReportIdentity whitelists TYPED_IDENTITY_KEYS and preserves reportPreparer
    const sanitizedMod = sanitizeModuleReportIdentity(
      {
        schoolName: "م\u200bعتمد من الوزارة",
        reportPreparer: "أ. سالم",
        educationOffice: "مكتب الشمال",
      },
      "مدرسة السهل",
    );
    expect(sanitizedMod.schoolName).toBe("مدرسة السهل");
    expect(sanitizedMod.reportIdentity?.reportPreparer).toBe("أ. سالم");
    expect(() =>
      normalizeReportIdentity({
        version: "1",
        schoolName: "مدرسة السهل",
        educationOffice: "مكتب الشمال",
      }),
    ).toThrow(/Unknown report identity field/);

    // 5. Persian yeh/kaf & "رسمى" ministry claim detection
    expect(hasForbiddenMinistryClaim("معتمد رسمى من الوزارة")).toBe(true);
    expect(hasForbiddenMinistryClaim("معتمد من وزارة التعلیم")).toBe(true); // \u06CC Persian yeh
    expect(hasForbiddenMinistryClaim("معتمد من وزارة التعل\u06CCم م\u06A9تبي")).toBe(true);
    expect(hasForbiddenMinistryClaim("أعتمد على الوزارة في النشر")).toBe(false);

    // 6. AI sanitization strips educationOffice alongside reportIdentity keys
    const aiTextOut = sanitizeAiTextInput({
      description: "ملخص تربوي",
      educationOffice: "مكتب تعليم الشمال",
      reportIdentity: { schoolName: "مدرسة السهل" },
      schoolName: "مدرسة السهل",
    }) as Record<string, unknown>;
    expect(aiTextOut.description).toBe("ملخص تربوي");
    expect(aiTextOut).not.toHaveProperty("educationOffice");
    expect(aiTextOut).not.toHaveProperty("reportIdentity");
    expect(aiTextOut).not.toHaveProperty("schoolName");

    const aiMinorOut = sanitizeMinorSpecialistPayload({
      pedagogicalGoal: "تحسين القراءة",
      educationOffice: "مكتب تعليم الجنوب",
      studentName: "اسم سري",
      reportIdentity: { schoolPrincipal: "مدير" },
    }) as Record<string, unknown>;
    expect(aiMinorOut.pedagogicalGoal).toBe("تحسين القراءة");
    expect(aiMinorOut).not.toHaveProperty("educationOffice");
    expect(aiMinorOut).not.toHaveProperty("studentName");
    expect(aiMinorOut).not.toHaveProperty("reportIdentity");
  });

  it("resolves honest section badges across all 13 sections (including Section 10 excluded/store vs Section 12 planned) and recovers valid identity fields when schoolLogoPng is invalid", () => {
    const expectedBySectionId: Record<string, { primaryStatus: string; label: string }> = {
      "1": { primaryStatus: "local_tool", label: "أداة محلية (مرتبط جزئياً)" },
      "2": { primaryStatus: "local_tool", label: "أداة محلية" },
      "3": { primaryStatus: "cloud_saved", label: "سحابي محفوظ" },
      "4": { primaryStatus: "local_tool", label: "أداة محلية" },
      "5": { primaryStatus: "local_tool", label: "أداة محلية" },
      "6": { primaryStatus: "local_tool", label: "أداة محلية" },
      "7": { primaryStatus: "local_tool", label: "أداة محلية" },
      "8": { primaryStatus: "local_tool", label: "أداة محلية (مرتبط جزئياً)" },
      "9": { primaryStatus: "local_tool", label: "أداة محلية" },
      "10": { primaryStatus: "excluded", label: "مستبعد / متجر O001" },
      "11": { primaryStatus: "store_pending_o001", label: "متجر قادم - يتطلب قرار O001" },
      "12": { primaryStatus: "local_tool", label: "أداة محلية" },
      "13": { primaryStatus: "local_tool", label: "أداة محلية" },
    };

    expect(sections).toHaveLength(13);
    for (const section of sections) {
      const hasRoute = Boolean(getSectionEntryRoute(section) || (section.id === "11" && section.route));
      const resolved = resolveSectionHonestStatus(section, hasRoute);
      expect({
        primaryStatus: resolved.primaryStatus,
        label: resolved.label,
      }).toEqual(expectedBySectionId[section.id]);
    }

    // Synthetic comingSoon + excluded non-12 section must NOT claim "12-6 مستبعد"
    const syntheticComingSoon = resolveSectionHonestStatus(
      {
        id: "99",
        comingSoon: true,
        services: [{ id: "10-1", mode: "interactive", comingSoon: true }],
      },
      false,
    );
    expect(syntheticComingSoon.primaryStatus).toBe("planned");
    expect(syntheticComingSoon.label).toBe("مخطط");

    // sanitizeModuleReportIdentity recovers valid reportPreparer & schoolName when schoolLogoPng fails validation
    const recovered = sanitizeModuleReportIdentity({
      reportPreparer: "أ. سالم",
      schoolName: "مدرسة النجاح",
      schoolLogoPng: "not-a-valid-png",
    });
    expect(recovered.schoolName).toBe("مدرسة النجاح");
    expect(recovered.reportIdentity).toEqual({
      version: "1",
      schoolName: "مدرسة النجاح",
      reportPreparer: "أ. سالم",
    });
    expect(recovered.reportIdentity).not.toHaveProperty("schoolLogoPng");
  });
});

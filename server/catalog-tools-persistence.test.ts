import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getServiceAvailability, getServiceDescription, sections } from "../client/src/lib/data";
import { mergeUpdatedReportIdentity } from "../client/src/lib/tool-draft-storage";

const read = (relPath: string) =>
  readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

describe("M5a Catalog Legacy Tools Unification & Persistence", () => {
  it("forwards all 7 InstantReportLab fields through Home -> WorkHub without violating InstantReportLab isolation", () => {
    const lab = read("client/src/components/InstantReportLab.tsx");
    const home = read("client/src/pages/Home.tsx");
    const workHub = read("client/src/pages/WorkHub.tsx");

    expect(lab).not.toContain("localStorage");
    expect(lab).not.toContain("sessionStorage");
    expect(lab).not.toContain("fetch(");
    expect(lab).not.toContain("trpc.");
    for (const field of ["title", "schoolName", "preparer", "summary", "objectives", "templateId", "showMinistryLogo"]) {
      expect(lab).toContain(field);
      expect(home).toContain(field);
    }

    expect(home).toContain("prefillTemplate");
    expect(home).toContain("prefillSummary");
    expect(home).toContain("prefillObjectives");
    expect(home).toContain("prefillSchool");
    expect(home).toContain("prefillPreparer");
    expect(home).toContain("prefillMinistryLogo");

    expect(workHub).toContain("saveReportDraft.mutateAsync");
    expect(workHub).toContain("switchReportTemplate.mutateAsync");
    expect(workHub).toContain('targetTemplate !== "custom"');
  });

  it("updates catalog descriptions for 1-1, 2-1, 4-1, 6-1, 8-1, and 13-1 honestly without altering availability tiers", () => {
    const allServices = sections.flatMap(section => section.services.map(service => ({ section, service })));
    for (const id of ["4-1", "6-1", "8-1", "13-1"]) {
      const entry = allServices.find(item => item.service.id === id);
      expect(entry, `Missing service ${id}`).toBeDefined();
      const desc = getServiceDescription(entry!.service);
      expect(desc).not.toContain("تبقى المدخلات خلال الجلسة.");
      expect(desc).toContain("حفظ تلقائي مشفر");
    }

    const cert = allServices.find(item => item.service.id === "4-1")!;
    const plan = allServices.find(item => item.service.id === "6-1")!;
    const grades = allServices.find(item => item.service.id === "8-1")!;
    const cover = allServices.find(item => item.service.id === "13-1")!;
    const perf = allServices.find(item => item.service.id === "1-1")!;
    const port = allServices.find(item => item.service.id === "2-1")!;

    expect(getServiceAvailability(cert.section, cert.service)).toBe("local");
    expect(getServiceAvailability(plan.section, plan.service)).toBe("local");
    expect(getServiceAvailability(grades.section, grades.service)).toBe("partial");
    expect(getServiceAvailability(cover.section, cover.service)).toBe("local");
    expect(getServiceAvailability(perf.section, perf.service)).toBe("partial");
    expect(getServiceAvailability(port.section, port.service)).toBe("local");
  });

  it("wires durable encrypted local persistence and revision-safe cloud save in 4-1, 6-1, 8-1..4, and 13-1", () => {
    const toolFiles = [
      "client/src/pages/CertificateBuilder.tsx",
      "client/src/pages/TreatmentPlan.tsx",
      "client/src/pages/GradeAnalysis.tsx",
      "client/src/pages/CoverBuilder.tsx",
    ];
    for (const file of toolFiles) {
      const src = read(file);
      expect(src).toContain("loadToolDraft");
      expect(src).toContain("saveToolDraftSync");
      expect(src).toContain("saveToolDraftDurably");
      expect(src).toContain("ToolPersistenceBanner");
      expect(src).toContain("utils.domain.reportDraft.get.fetch");
      expect(src).toContain("expectedRevision: existingDraft?.draft.revision ?? 0");
    }
    expect(read("client/src/pages/CertificateBuilder.tsx")).toContain('const [language, setLanguage] = useState<"ar" | "en">("ar");');
  });

  it("unifies PortfolioBuilder (2-1) with Core portfolioDraft and PerformanceEvidence (1-1) with moe-ed2 + SmartEvidence", () => {
    const portfolio = read("client/src/pages/PortfolioBuilder.tsx");
    expect(portfolio).toContain("PortfolioReferencePanel");
    expect(portfolio).toContain("domain.portfolioDraft.save");
    expect(portfolio).toContain("includeContactPii");
    expect(portfolio).toContain("رفع شاهد متوقف");
    expect(portfolio).toContain("calculatePortfolioReadiness");
    expect(portfolio).toContain("safeExternalHttpUrl");

    const perf = read("client/src/pages/PerformanceEvidence.tsx");
    expect(perf).toContain("TEACHER_PERFORMANCE_MODEL.version");
    expect(perf).toContain("domain.standards.coverageMatrix");
    expect(perf).toContain("domain.standards.linkAsset");
    expect(perf).toContain("domain.work.create");
    expect(perf).toContain("const OFFLINE_DRAFT_KEY = \"performance-evidence-draft\"");
  });

  it("clears schoolName/reportPreparer when emptied while preserving unrelated reportIdentity fields", () => {
    const updated = mergeUpdatedReportIdentity(
      {
        version: "1",
        schoolName: "مدرسة قديمة",
        reportPreparer: "معد قديم",
        schoolPrincipal: "مدير ثابت",
        ministryLogo: true,
      },
      { schoolName: "   ", reportPreparer: "معد محدث" },
    );
    expect(updated).toEqual({
      version: "1",
      schoolPrincipal: "مدير ثابت",
      ministryLogo: true,
      reportPreparer: "معد محدث",
    });
    expect(updated?.schoolName).toBeUndefined();

    const clearedAll = mergeUpdatedReportIdentity(
      { version: "1", schoolName: "مدرسة قديمة", reportPreparer: "معد قديم" },
      { schoolName: "", reportPreparer: "  " },
    );
    expect(clearedAll).toBeUndefined();
  });

  it("clears WorkHub pendingPrefill on cancel/close and tracks syncedEvidenceAssetIds in PortfolioBuilder", () => {
    const workHub = read("client/src/pages/WorkHub.tsx");
    expect(workHub).toContain("const closeCreate = () =>");
    expect(workHub).toContain("onOpenChange={handleDialogOpenChange}");

    const portfolio = read("client/src/pages/PortfolioBuilder.tsx");
    expect(portfolio).toContain("syncedEvidenceAssetIds");
    expect(portfolio).toContain("SYNCED_EVIDENCE_STORAGE_KEY");
  });
});

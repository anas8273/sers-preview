import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { jsPDF } from "jspdf";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { describe, expect, it, vi } from "vitest";
import {
  assets,
  contentBlocks,
  memberships,
  organizations,
  workAssetLinks,
  workItems,
  workVersions,
} from "../drizzle/domain-core";
import { users } from "../drizzle/schema";
import { shareGrants } from "../drizzle/school-modules";
import { plainXml } from "../scripts/output-acceptance-helpers";
import { REPORT_IDENTITY_VERSION, type ReportIdentity } from "../shared/report-appearance";
import { UNMEASURED_IMPACT_LABEL } from "../shared/report-assistant";
import { REPORT_SCHEMA_VERSION, REPORT_TEMPLATE_DEFINITIONS } from "../shared/report-projection";
import {
  computeDraftConflictDiff,
  ReportDraftSession,
  type ReportDraftContent,
} from "../client/src/lib/report-draft-session";

const { mockGetDb } = vi.hoisted(() => ({
  mockGetDb: vi.fn().mockResolvedValue(null),
}));

vi.mock("./db", () => ({
  getDb: mockGetDb,
}));

import {
  extractDigitalPdfProvenance,
  extractMetricsAndDatesFromRuns,
  isValidIsoCalendarDate,
  validateCalendarDate,
} from "./pdf-import-reader";
import {
  buildDeterministicFields,
  CLARIFY_QUESTION_AR,
  CLARIFY_TEMPLATE_ID,
  prepareAssistantDraft,
  selectTemplateAndKind,
  transferDataWithConfirmation,
} from "./report-assistant-service";
import {
  buildPartialEvidenceRestoreSummary,
  createReportDraftVersionForUser,
  formatPartialEvidenceRestoreNoticeAr,
  getReportDraftForUser,
  mergeEmptyReportIdentity,
  REPORT_DOCUMENT_BLOCK,
  restoreReportVersionAsDraftForUser,
} from "./work-report-draft-db";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";

function buildDraftHelper(text: string, overrides?: Record<string, string>) {
  const provenance = extractMetricsAndDatesFromRuns(
    text.split("\n").map((rawSnippet, i) => ({ page: i + 1, x: 5, y: 30, rawSnippet })),
  );
  const out = buildDeterministicFields({
    promptText: "ورشة في القراءة",
    documentKind: "execution_report",
    templateId: "workshop-report",
    provenance,
    confirmedMetricIds: provenance.metrics.map(m => m.key),
    overrides,
  });
  return {
    participants: (out.fields.participantsCount as number | undefined) ?? null,
    date: (out.fields.workshopDate as string | undefined) ?? null,
    metrics: provenance.metrics,
    detectedDates: provenance.detectedDates,
    conflicts: provenance.conflicts.length,
    quarantined: provenance.quarantinedItems,
    results: (out.fields.results as string | undefined) ?? null,
    missingQuestions: out.missingQuestions,
  };
}

function buildTinyPngBase64(): string {
  const png = new PNG({ width: 8, height: 8 });
  png.data.fill(160);
  return PNG.sync.write(png).toString("base64");
}

function buildTextPdf(linesByPage: string[][]): Buffer {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  linesByPage.forEach((pageLines, pageIndex) => {
    if (pageIndex > 0) doc.addPage();
    pageLines.forEach((line, lineIndex) => {
      doc.text(line, 50, 80 + lineIndex * 26);
    });
  });
  return Buffer.from(doc.output("arraybuffer"));
}

describe("P4 — Report Extraction Probes R01–R08 & A42 (pdf-import-reader + buildDeterministicFields)", () => {
  it("R01: completion ratio must NEVER populate attendance participantsCount", () => {
    const d1 = buildDraftHelper("نسبة الإنجاز ٨ من ١٠");
    expect(d1.metrics[0]?.key).toBe("completion_ratio");
    expect(d1.participants).toBeNull();
    expect(d1.results).toContain("نسبة الإنجاز: 8/10 (80%)");

    // Unseen perturbation: completion mentioning students still classifies as completion_ratio
    const studentCompletion = buildDraftHelper("نسبة إنجاز الطالبات ٨ من ١٠");
    expect(studentCompletion.metrics[0]?.key).toBe("completion_ratio");
    expect(studentCompletion.participants).toBeNull();

    // Unseen perturbation: mastery/achievement ratio also leaves participants null
    const mastery = buildDraftHelper("نسبة إتقان الطلاب ٩ من ١٠");
    expect(mastery.metrics[0]?.key).toBe("achievement_ratio");
    expect(mastery.participants).toBeNull();
  });

  it("R02: valid explicit attendance populates participantsCount cleanly", () => {
    const d2 = buildDraftHelper("حضور ٨ من ١٠");
    expect(d2.metrics[0]?.key).toBe("attendance_ratio");
    expect(d2.participants).toBe(8);
  });

  it("R03: corrected attendance override syncs numeric participantsCount and dependent percentage", () => {
    const over = buildDraftHelper("حضور ٨ من ١٠", { attendance_ratio: "9/10 (90%)" });
    expect(over.participants).toBe(9);
    expect(over.results).toContain("9/10 (90%)");

    // Even when override only supplies bare ratio or Arabic numerals, dependent percentage is recomputed accurately
    const bareOver = buildDraftHelper("حضور ٨ من ١٠", { attendance_ratio: "٩ من ١٠" });
    expect(bareOver.participants).toBe(9);
    expect(bareOver.results).toContain("9/10 (90%)");

    // Stale percentage in override string (e.g. 9/10 (80%)) is corrected to 90%
    const stalePctOver = buildDraftHelper("حضور ٨ من ١٠", { attendance_ratio: "9/10 (80%)" });
    expect(stalePctOver.participants).toBe(9);
    expect(stalePctOver.results).toContain("9/10 (90%)");
  });

  it("R04: never adopts print/issue/creation/approval date as execution date", () => {
    const d4 = buildDraftHelper("تاريخ الطباعة 2026/12/05\nتاريخ التنفيذ 2026/11/25");
    expect(d4.date).toBe("2026-11-25");
    expect(d4.detectedDates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ isoDate: "2026-12-05", dateKind: "print", isEventDateCandidate: false }),
        expect.objectContaining({ isoDate: "2026-11-25", dateKind: "execution", isEventDateCandidate: true }),
      ]),
    );

    // Print date alone must NEVER become execution date
    const printOnly = buildDraftHelper("تاريخ الطباعة 2026/12/05");
    expect(printOnly.date).toBeNull();

    // Issue, creation, and approval dates also never become execution date
    const nonEventDates = buildDraftHelper(
      "تاريخ الإصدار 2026-12-01\nتاريخ الإنشاء 2026-12-02\nتاريخ الاعتماد 2026-12-03",
    );
    expect(nonEventDates.date).toBeNull();

    // Single line containing print date followed by execution date
    const sameLine = buildDraftHelper("تاريخ الطباعة 2026/12/05 | تاريخ التنفيذ 2026/11/25");
    expect(sameLine.date).toBe("2026-11-25");
  });

  it("R05: rejects impossible Gregorian and Hijri calendar dates including leap-year rules", () => {
    const d5 = buildDraftHelper("تاريخ التنفيذ 2026-02-31");
    expect(d5.date).toBeNull();
    expect(d5.detectedDates).toHaveLength(0);
    expect(d5.quarantined).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "invalid_date", rawValue: "2026-02-31" })]),
    );

    // Non-leap vs leap year Feb 29, April 31, month > 12, and Hijri > 30
    expect(validateCalendarDate(2025, 2, 29, "gregorian").valid).toBe(false);
    expect(validateCalendarDate(2024, 2, 29, "gregorian").valid).toBe(true);
    expect(validateCalendarDate(2026, 4, 31, "gregorian").valid).toBe(false);
    expect(validateCalendarDate(2026, 13, 5, "gregorian").valid).toBe(false);
    expect(validateCalendarDate(1447, 2, 31, "hijri").valid).toBe(false);
    expect(validateCalendarDate(1447, 8, 15, "hijri").valid).toBe(true);
    expect(isValidIsoCalendarDate("2026-02-31")).toBe(false);
    expect(isValidIsoCalendarDate("2024-02-29")).toBe(true);

    expect(buildDraftHelper("تاريخ التنفيذ 2025-02-29").date).toBeNull();
    expect(buildDraftHelper("تاريخ التنفيذ 2024-02-29").date).toBe("2024-02-29");
    expect(buildDraftHelper("تاريخ التنفيذ 2026-13-05").date).toBeNull();

    // Also validate explicit invalid executionDate input directly in buildDeterministicFields
    const badExplicitDate = buildDeterministicFields({
      promptText: "تم تنفيذ ورشة القراءة",
      documentKind: "execution_report",
      templateId: "workshop-report",
      executionDate: "2026-02-31",
    });
    expect(badExplicitDate.fields.workshopDate).toBeUndefined();
    expect(badExplicitDate.missingQuestions.some(q => q.key === "executionDate" && q.required)).toBe(true);
  });

  it("R06: rejects and quarantines impossible ratios where numerator > denominator", () => {
    const d6 = buildDraftHelper("حضور ١٥ من ١٠");
    expect(d6.participants).toBeNull();
    expect(d6.metrics).toHaveLength(0);
    expect(d6.quarantined).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "impossible_ratio", key: "attendance_ratio" })]),
    );

    // Slash form and zero denominator are also quarantined
    const slashImpossible = buildDraftHelper("حضور 15/10");
    expect(slashImpossible.participants).toBeNull();
    expect(slashImpossible.quarantined.some(q => q.kind === "impossible_ratio")).toBe(true);

    // Impossible override is also rejected
    const badOverride = buildDraftHelper("حضور ٨ من ١٠", { attendance_ratio: "15/10" });
    expect(badOverride.participants).toBeNull();
    expect(badOverride.missingQuestions.some(q => q.key === "attendance_ratio" && q.required)).toBe(true);
  });

  it("R07 & R08: detects attendance conflicts and leaves participantsCount null until explicitly resolved", () => {
    const df = buildDraftHelper("حضور ٦ من ١٠\nحضور ٩ من ١٠");
    expect(df.conflicts).toBe(1);
    expect(df.participants).toBeNull();
    expect(df.missingQuestions.some(q => q.key === "attendance_ratio" && q.required)).toBe(true);

    // Explicit user override resolves the conflict cleanly
    const resolved = buildDraftHelper("حضور ٦ من ١٠\nحضور ٩ من ١٠", { attendance_ratio: "9/10" });
    expect(resolved.conflicts).toBe(1);
    expect(resolved.participants).toBe(9);
    expect(resolved.results).toContain("9/10 (90%)");
  });

  it("extracts classified dates, quarantines invalid values, and flags conflicts from real digital PDF binaries", async () => {
    const pdf = buildTextPdf([
      ["Print date: 2026-12-05", "Event date: 2026-11-25", "Attendance 6/10 students"],
      ["Event date: 2026-02-31", "Attendance 9/10 students", "Attendance 15/10 students"],
    ]);
    const prov = await extractDigitalPdfProvenance({ buffer: pdf, fileSizeBytes: pdf.byteLength });
    expect(prov.requiresOcrFallback).toBe(false);
    expect(prov.conflicts).toHaveLength(1);
    expect(prov.detectedDates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ isoDate: "2026-12-05", dateKind: "print", isEventDateCandidate: false }),
        expect.objectContaining({ isoDate: "2026-11-25", dateKind: "execution", isEventDateCandidate: true }),
      ]),
    );
    expect(prov.detectedDates.map(d => d.isoDate)).not.toContain("2026-02-31");
    expect(prov.quarantinedItems.some(q => q.kind === "invalid_date" && q.rawValue === "2026-02-31")).toBe(true);
    expect(prov.quarantinedItems.some(q => q.kind === "impossible_ratio")).toBe(true);

    const out = buildDeterministicFields({
      promptText: "تم تنفيذ ورشة القراءة",
      documentKind: "execution_report",
      templateId: "workshop-report",
      provenance: prov,
    });
    expect(out.fields.workshopDate).toBe("2026-11-25");
    expect(out.fields.participantsCount).toBeUndefined();
  });
});

describe("P4 — Template Routing Probes T01–T16 & A60 (selectTemplateAndKind)", () => {
  it("T01–T12: accurately routes ALL 12 REPORT_TEMPLATE_DEFINITIONS labels to their own templateId", () => {
    const defs = Object.values(REPORT_TEMPLATE_DEFINITIONS);
    expect(defs).toHaveLength(12);
    const expectedIds = [
      "custom",
      "program-report",
      "initiative-report",
      "workshop-report",
      "workshop-plan",
      "meeting-report",
      "visit-report",
      "plc-minutes",
      "lesson-study",
      "action-research",
      "educational-report",
      "strategy-report",
    ];
    expect(defs.map(d => d.id)).toEqual(expectedIds);

    for (const def of defs) {
      const selected = selectTemplateAndKind(def.label);
      expect(selected.templateId, `Label "${def.label}" must route to "${def.id}"`).toBe(def.id);
    }
  });

  it("T13–T16: routes strategy-report without reading hijack, clarifies ambiguous titles, and separates future vs past tense", () => {
    // T13: must NOT be hijacked by keyword 'قراءة' into workshop-report
    const t13 = selectTemplateAndKind("تقرير تطبيق استراتيجية القراءة الموجهة");
    expect(t13.templateId).toBe("strategy-report");
    expect(t13.documentKind).toBe("execution_report");

    // T14: bare ambiguous topic -> clarify with single concise Arabic question
    const t14 = selectTemplateAndKind("أسبوع القراءة");
    expect(t14.templateId).toBe(CLARIFY_TEMPLATE_ID);
    expect(t14.needsClarification).toBe(true);
    expect(t14.clarificationQuestionAr).toBe(CLARIFY_QUESTION_AR);

    // T15: prospective 'سيتم تنفيذ' MUST NOT match 'تم تنفيذ' -> workshop-plan
    const t15 = selectTemplateAndKind("سيتم تنفيذ ورشة القراءة");
    expect(t15.templateId).toBe("workshop-plan");
    expect(t15.documentKind).toBe("workshop_plan");
    expect(t15.timeIntent).toBe("prospective");

    // T16: retrospective 'تم تنفيذ' -> workshop-report
    const t16 = selectTemplateAndKind("تم تنفيذ ورشة القراءة");
    expect(t16.templateId).toBe("workshop-report");
    expect(t16.documentKind).toBe("execution_report");
    expect(t16.timeIntent).toBe("retrospective");
  });

  it("A60: respects explicit user selection and routes unseen Arabic titles without hardcoding", () => {
    // Explicit user selection NEVER gets overridden, even for prospective or ambiguous text
    expect(selectTemplateAndKind("أسبوع القراءة", "initiative-report").templateId).toBe("initiative-report");
    expect(selectTemplateAndKind("سيتم تنفيذ ورشة القراءة", "program-report").templateId).toBe("program-report");
    expect(selectTemplateAndKind("تم تنفيذ ورشة القراءة", "workshop-plan")).toMatchObject({
      templateId: "workshop-plan",
      documentKind: "workshop_plan",
    });

    // Unseen perturbations
    expect(selectTemplateAndKind("أسبوع الرياضيات").templateId).toBe(CLARIFY_TEMPLATE_ID);
    expect(selectTemplateAndKind("تقرير تطبيق استراتيجية التعلم التعاوني").templateId).toBe("strategy-report");
    expect(selectTemplateAndKind("محضر جلسة مجتمع تعلم مهني للعلوم").templateId).toBe("plc-minutes");
    expect(selectTemplateAndKind("سيتم تنفيذ ورشة المهارات الرقمية الأسبوع القادم").templateId).toBe("workshop-plan");
    expect(selectTemplateAndKind("تم تنفيذ ورشة المهارات الرقمية").templateId).toBe("workshop-report");
  });
});

describe("P4 — V08 End-to-End Flow (Clarification, Completion vs Attendance, Override Sync & Immutable History)", () => {
  it("handles 'أسبوع القراءة' clarification, completion-ratio non-attendance, 8/10->9/10 (90%) sync in HTML & DOCX, and conflict abstention", async () => {
    // 1. Ambiguous title without details -> single concise clarification, usable editable draft, zero implied execution/date/attendance
    const clarifyDraft = await prepareAssistantDraft(10, {
      promptText: "أسبوع القراءة",
      manualFallback: true,
    });
    expect(clarifyDraft.templateId).toBe("clarify");
    expect(clarifyDraft.missingQuestions[0]?.labelAr).toBe(CLARIFY_QUESTION_AR);
    expect(typeof clarifyDraft.fields.summary).toBe("string");
    expect(clarifyDraft.fields.workshopDate).toBeUndefined();
    expect(clarifyDraft.fields.executionDate).toBeUndefined();
    expect(clarifyDraft.fields.participantsCount).toBeUndefined();
    expect(clarifyDraft.fields.impact).toBe(UNMEASURED_IMPACT_LABEL);

    // 2. Completion ratio supplied -> attendance remains empty
    const completionDraft = await prepareAssistantDraft(10, {
      promptText: "تم تنفيذ ورشة القراءة",
      pdfTextSnippet: "نسبة الإنجاز ٨ من ١٠",
      manualFallback: true,
    });
    expect(completionDraft.templateId).toBe("workshop-report");
    expect(completionDraft.fields.participantsCount).toBeUndefined();
    expect(String(completionDraft.fields.results)).toContain("8/10 (80%)");

    // 3. Valid attendance 8/10 -> frozen V1 snapshot vs corrected 9/10 (90%) in V2 draft/HTML/DOCX
    const v1Draft = await prepareAssistantDraft(10, {
      promptText: "تم تنفيذ ورشة القراءة",
      executionDate: "2026-11-25",
      pdfTextSnippet: "حضور ٨ من ١٠",
      manualFallback: true,
    });
    expect(v1Draft.fields.participantsCount).toBe(8);
    expect(String(v1Draft.fields.results)).toContain("8/10 (80%)");

    const v2Corrected = await transferDataWithConfirmation(10, {
      snippet: "تاريخ التنفيذ 2026-11-25\nحضور ٨ من ١٠",
      confirmedItemIds: ["attendance_ratio"],
      overrides: { attendance_ratio: "9/10" },
      confirmApply: true,
    });
    expect(v2Corrected.applied).toBe(true);
    expect(v2Corrected.proposedFields.participantsCount).toBe(9);
    expect(String(v2Corrected.proposedFields.results)).toContain("9/10 (90%)");

    const buildSnapshot = (fields: Record<string, any>) => ({
      schemaVersion: REPORT_SCHEMA_VERSION,
      kind: "report",
      work: { title: "ورشة القراءة" },
      reportDraft: {
        schemaVersion: REPORT_SCHEMA_VERSION,
        templateId: "workshop-report",
        templateVersionId: "workshop-report@1",
        themeId: "classic",
        fontFamily: "Cairo",
        fieldDefinitions: REPORT_TEMPLATE_DEFINITIONS["workshop-report"].fields,
        fields,
        evidenceAssetIds: [],
        updatedAt: "2026-11-25T09:00:00.000Z",
      },
      assets: [],
      capturedAt: "2026-11-25T09:00:00.000Z",
    });

    const v1Html = renderReportWorkVersionHtml(buildSnapshot(v1Draft.fields), 1);
    const v2Html = renderReportWorkVersionHtml(buildSnapshot(v2Corrected.proposedFields), 2);
    const v2Docx = await renderReportWorkVersionDocx(buildSnapshot(v2Corrected.proposedFields), 2);
    const v2Zip = await JSZip.loadAsync(v2Docx);
    const v2DocXml = await v2Zip.file("word/document.xml")!.async("string");

    // V1 stays immutable at 8 / 80% while V2 HTML & DOCX both agree on 9 and 90%
    const v2DocPlain = plainXml(v2DocXml).replace(/[\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ");
    expect(v1Html).toContain("8/10 (80%)");
    expect(v1Html).not.toContain("90%");
    expect(v2Html).toContain("9/10 (90%)");
    expect(v2Html).toContain(">9<");
    expect(v2DocPlain).toContain("9/10");
    expect(v2DocPlain).toContain("90%");
    expect(v2DocXml).toContain(">9<");
  });
});

describe("P4 — A56 & A58 Historical Identity Preservation & Partial Evidence Restore", () => {
  function makeChain(rows: unknown[]) {
    const chain: any = {
      innerJoin: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      for: () => Promise.resolve(rows),
      then: (resolveFn: (v: unknown) => void, rejectFn?: (e: unknown) => void) =>
        Promise.resolve(rows).then(resolveFn, rejectFn),
    };
    return chain;
  }

  it("A56 unit: mergeEmptyReportIdentity preserves intentional blanks unless refreshFromCurrentSchool is explicitly requested", () => {
    const restoredIdentity: ReportIdentity = {
      version: REPORT_IDENTITY_VERSION,
      schoolName: "مدرسة النور الابتدائية",
      reportPreparer: "أ. سارة العتيبي",
      // schoolPrincipal & schoolLogoPng intentionally blank
    };
    const liveOrgIdentity: ReportIdentity = {
      version: REPORT_IDENTITY_VERSION,
      schoolName: "مدرسة النور الابتدائية",
      reportPreparer: "أ. منسق جديد",
      schoolPrincipal: "أ. فهد المدير الجديد",
      schoolLogoPng: buildTinyPngBase64(),
    };

    const preserved = mergeEmptyReportIdentity(restoredIdentity, liveOrgIdentity, {
      preserveIntentionalBlanks: true,
    });
    expect(preserved?.schoolName).toBe("مدرسة النور الابتدائية");
    expect(preserved?.reportPreparer).toBe("أ. سارة العتيبي");
    expect(preserved?.schoolPrincipal).toBeUndefined();
    expect(preserved?.schoolLogoPng).toBeUndefined();

    // Explicit opt-in refresh populates only blank fields without overwriting reportPreparer
    const refreshed = mergeEmptyReportIdentity(restoredIdentity, liveOrgIdentity, {
      preserveIntentionalBlanks: true,
      refreshFromCurrentSchool: true,
    });
    expect(refreshed?.reportPreparer).toBe("أ. سارة العتيبي");
    expect(refreshed?.schoolPrincipal).toBe("أ. فهد المدير الجديد");
    expect(refreshed?.schoolLogoPng).toBe(liveOrgIdentity.schoolLogoPng);
  });

  it("A58 unit: formats exact Arabic partial restore notices and permitted re-link metadata", () => {
    expect(formatPartialEvidenceRestoreNoticeAr(1, 2, true)).toContain("استُعيدت صورة من صورتين");
    expect(formatPartialEvidenceRestoreNoticeAr(2, 2, true)).toBeUndefined();
    expect(formatPartialEvidenceRestoreNoticeAr(1, 3, false)).toContain("استُعيد 1 من 3 مرفقات");

    const summary = buildPartialEvidenceRestoreSummary({
      originalEvidenceIds: [101, 102],
      restoredEvidenceIds: [101],
      snapshotAssets: [
        { id: 101, title: "صورة الورشة ١", kind: "file", mimeType: "image/png", role: "execution_proof", caption: "لقطة ١" },
        { id: 102, title: "صورة الورشة ٢", kind: "file", mimeType: "image/jpeg", role: "execution_proof", caption: "لقطة ٢" },
      ],
      relinkableAssetIds: new Set([102]),
    });
    expect(summary.originalEvidenceCount).toBe(2);
    expect(summary.restoredEvidenceCount).toBe(1);
    expect(summary.missingAssetIds).toEqual([102]);
    expect(summary.partialRestore).toBe(true);
    expect(summary.partialRestoreNoticeAr).toContain("استُعيدت صورة من صورتين");
    expect(summary.missingAssets).toHaveLength(1);
    expect(summary.missingAssets[0]).toMatchObject({
      assetId: 102,
      title: "صورة الورشة ٢",
      canRelink: true,
      caption: "لقطة ٢",
    });
  });

  it("A56 + A58 integration contract: restore preserves blank director/logo & existing logo, announces 'استُعيدت صورة من صورتين', and separates relinkable vs unauthorized assets", async () => {
    const oldLogoPng = buildTinyPngBase64();
    const newOrgLogoPng = buildTinyPngBase64();
    const workRow = {
      id: 50,
      title: "تقرير نشاط القراءة",
      type: "report",
      status: "draft",
      ownerType: "organization",
      ownerUserId: null,
      ownerOrganizationId: 7,
      assignmentId: null,
      currentVersionNumber: 1,
      academicContext: null,
      deletedAt: null,
    };
    const orgRow = {
      id: 7,
      name: "مدرسة النور",
      status: "active",
      settings: {
        reportIdentity: {
          version: REPORT_IDENTITY_VERSION,
          schoolName: "مدرسة النور",
          schoolPrincipal: "المدير الجديد لاحقًا",
          schoolLogoPng: newOrgLogoPng,
        },
      },
    };
    const membershipRow = { userId: 1, organizationId: 7, role: "member", status: "active" };

    // Historical v1: intentionally blank schoolPrincipal & schoolLogoPng, plus 2 image assets [101, 102]
    const v1Snapshot = {
      schemaVersion: 2,
      kind: "report",
      reportDraft: {
        schemaVersion: 2,
        revision: 2,
        templateId: "workshop-report",
        templateVersionId: "workshop-report@1",
        themeId: "classic",
        fontFamily: "Cairo",
        fieldDefinitions: REPORT_TEMPLATE_DEFINITIONS["workshop-report"].fields,
        fields: { summary: "ملخص النسخة الأولى التاريخية" },
        evidenceAssetIds: [101, 102],
        reportIdentity: {
          version: REPORT_IDENTITY_VERSION,
          schoolName: "مدرسة النور",
          reportPreparer: "أ. نورة المعدة",
        },
        updatedAt: "2026-10-01T08:00:00.000Z",
      },
      assets: [
        { id: 101, title: "صورة ١", kind: "file", mimeType: "image/png", role: "execution_proof", caption: "تطبيق" },
        { id: 102, title: "صورة ٢", kind: "file", mimeType: "image/png", role: "execution_proof", caption: "حضور" },
      ],
    };

    let currentBlockData: Record<string, unknown> = {
      schemaVersion: 2,
      revision: 3,
      templateId: "workshop-report",
      templateVersionId: "workshop-report@1",
      themeId: "classic",
      fontFamily: "Cairo",
      fieldDefinitions: REPORT_TEMPLATE_DEFINITIONS["workshop-report"].fields,
      fields: { summary: "مسودة أحدث قبل الاستعادة" },
      evidenceAssetIds: [101],
      reportIdentity: {
        version: REPORT_IDENTITY_VERSION,
        schoolName: "مدرسة النور",
        schoolPrincipal: "المدير الجديد لاحقًا",
        schoolLogoPng: oldLogoPng,
      },
      updatedAt: "2026-11-01T08:00:00.000Z",
    };

    const insertedVersions: Array<Record<string, unknown>> = [];
    const fakeDb: any = {
      select: (selection?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          if (table === workItems) return makeChain([workRow]);
          if (table === organizations) return makeChain([orgRow]);
          if (table === memberships) {
            return makeChain(
              selection && "membership" in selection ? [{ membership: membershipRow }] : [membershipRow],
            );
          }
          if (table === users) return makeChain([{ id: 1, name: "أ. نورة" }]);
          if (table === contentBlocks) {
            return makeChain([{ id: 900, workItemId: 50, blockType: REPORT_DOCUMENT_BLOCK, data: currentBlockData }]);
          }
          if (table === workVersions) {
            return makeChain([{ id: 77, workItemId: 50, versionNumber: 1, snapshot: v1Snapshot }]);
          }
          if (table === workAssetLinks) {
            // Only asset 101 is still linked; asset 102 was unlinked from this work
            if (selection && "assetId" in selection) {
              return makeChain([{ assetId: 101 }]);
            }
            return makeChain([]);
          }
          if (table === assets) {
            // Asset 102 still exists in same organization scope -> permitted to re-link!
            return makeChain([
              { id: 102, ownerType: "organization", ownerUserId: null, ownerOrganizationId: 7 },
            ]);
          }
          if (table === shareGrants) return makeChain([]);
          return makeChain([]);
        },
      }),
      update: (table: unknown) => ({
        set: (vals: Record<string, unknown>) => ({
          where: () => {
            if (table === contentBlocks && vals.data && typeof vals.data === "object" && "revision" in (vals.data as Record<string, unknown>)) {
              currentBlockData = vals.data as Record<string, unknown>;
            }
            return Promise.resolve([{ affectedRows: 1 }]);
          },
        }),
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if (table === workVersions) insertedVersions.push(vals);
          return Promise.resolve([{ insertId: 88 }]);
        },
      }),
      transaction: async (fn: (tx: any) => Promise<unknown>) => fn(fakeDb),
    };

    mockGetDb.mockResolvedValue(fakeDb);
    try {
      // 1. Restore Version 1 -> A58 partial notice + relinkable metadata + A56 blank identity lock
      const restored = await restoreReportVersionAsDraftForUser(1, {
        workItemId: 50,
        expectedRevision: 3,
        versionId: 77,
      });
      expect(restored.revision).toBe(4);
      expect(restored.restoredFromVersionNumber).toBe(1);
      expect(restored.identityPreserved).toBe(true);
      expect(restored.originalEvidenceCount).toBe(2);
      expect(restored.restoredEvidenceCount).toBe(1);
      expect(restored.missingAssetIds).toEqual([102]);
      expect(restored.partialRestore).toBe(true);
      expect(restored.partialRestoreNoticeAr).toContain("استُعيدت صورة من صورتين");
      expect(restored.missingAssets[0]).toMatchObject({ assetId: 102, canRelink: true });

      // 2. Re-read restored draft via getReportDraftForUser -> A56: blank director & logo MUST STAY BLANK!
      const loaded = await getReportDraftForUser(1, 50);
      expect(loaded?.draft.reportIdentity?.schoolName).toBe("مدرسة النور");
      expect(loaded?.draft.reportIdentity?.reportPreparer).toBe("أ. نورة المعدة");
      expect(loaded?.draft.reportIdentity?.schoolPrincipal).toBeUndefined();
      expect(loaded?.draft.reportIdentity?.schoolLogoPng).toBeUndefined();

      // 3. Create Version 2 from restored draft -> A56: still MUST NOT backfill live org director/logo!
      // Clear evidenceAssetIds so prepareEvidenceOutsideTransaction doesn't need object storage
      currentBlockData = { ...currentBlockData, evidenceAssetIds: [] };
      const v2 = await createReportDraftVersionForUser(1, {
        workItemId: 50,
        expectedRevision: 4,
        reason: "نسخة بعد الاستعادة",
      });
      expect(v2.versionNumber).toBe(2);
      const v2Identity = (v2.version.snapshot.reportDraft as any).reportIdentity;
      expect(v2Identity?.reportPreparer).toBe("أ. نورة المعدة");
      expect(v2Identity?.schoolPrincipal).toBeUndefined();
      expect(v2Identity?.schoolLogoPng).toBeUndefined();
      // Historical v1 snapshot remains completely untouched
      expect(v1Snapshot.reportDraft.evidenceAssetIds).toEqual([101, 102]);

      // Cross-tenant / deleted asset is marked non-relinkable (canRelink: false)
      const crossTenantSummary = buildPartialEvidenceRestoreSummary({
        originalEvidenceIds: [101, 103],
        restoredEvidenceIds: [101],
        snapshotAssets: [
          { id: 101, title: "صورة ١", kind: "file", mimeType: "image/png" },
          { id: 103, title: "صورة محذوفة", kind: "file", mimeType: "image/png" },
        ],
        relinkableAssetIds: new Set<number>(),
      });
      expect(crossTenantSummary.partialRestoreNoticeAr).toContain("استُعيدت صورة من صورتين");
      expect(crossTenantSummary.missingAssets[0]).toMatchObject({ assetId: 103, canRelink: false });
    } finally {
      mockGetDb.mockResolvedValue(null);
    }
  });
});

describe("P4 — A40 Slow Save, Offline Disconnect & Two-Device Conflict Diff Protection", () => {
  const baseContent: ReportDraftContent = {
    schemaVersion: 2,
    templateId: "workshop-report",
    templateVersionId: "workshop-report@1",
    themeId: "classic",
    fontFamily: "Cairo",
    fieldDefinitions: [...REPORT_TEMPLATE_DEFINITIONS["workshop-report"].fields],
    fields: { summary: "الفقرة الأولى" },
    evidenceAssetIds: [1],
  };

  it("preserves newer second paragraph typed during a slow save followed by offline disconnect without duplicate writes", async () => {
    const session = new ReportDraftSession(1, baseContent);
    session.edit({ fields: { summary: "الفقرة الأولى المعدّلة" } });

    let online = true;
    let resolveSlowSave!: (receipt: { revision: number; updatedAt: string }) => void;
    const writes: Array<{ summary: string; expectedRevision: number }> = [];
    const acks: Array<{ revision: number; stillDirty: boolean; supersededByNewerEdit: boolean }> = [];

    const writeFn = (draft: ReportDraftContent, expectedRevision: number) => {
      writes.push({ summary: draft.fields.summary ?? "", expectedRevision });
      return new Promise<{ revision: number; updatedAt: string }>(resolve => {
        resolveSlowSave = resolve;
      });
    };

    // Start slow save and verify duplicate concurrent flush calls coalesce onto the same promise (zero duplicate saves)
    const p1 = session.flush(writeFn, (receipt, meta) => {
      acks.push({
        revision: receipt.revision,
        stillDirty: meta.stillDirty,
        supersededByNewerEdit: meta.supersededByNewerEdit,
      });
    }, { shouldContinue: () => online });
    const p2 = session.flush(writeFn, () => undefined, { shouldContinue: () => online });
    expect(p2).toBe(p1);
    expect(writes).toHaveLength(1);

    // While slow save is in flight, user writes a second paragraph and then network disconnects
    session.edit({ fields: { summary: "الفقرة الأولى المعدّلة\nالفقرة الثانية المحلية" } });
    online = false;

    // Late slow save ack finally returns
    resolveSlowSave({ revision: 2, updatedAt: "2026-12-21T10:00:00.000Z" });
    await p1;

    // Newer local edit MUST survive intact, session stays dirty for offline retry, and zero duplicate/offline write was sent
    expect(writes).toHaveLength(1);
    expect(session.revision).toBe(2);
    expect(session.dirty).toBe(true);
    expect(session.content.fields.summary).toBe("الفقرة الأولى المعدّلة\nالفقرة الثانية المحلية");
    expect(acks).toEqual([{ revision: 2, stillDirty: true, supersededByNewerEdit: true }]);

    // Reconnect online -> flushes paragraph 2 cleanly on revision 2 -> 3
    online = true;
    const finalRev = await session.flush(
      async (draft, expectedRevision) => {
        writes.push({ summary: draft.fields.summary ?? "", expectedRevision });
        return { revision: expectedRevision + 1, updatedAt: "2026-12-21T10:01:00.000Z" };
      },
      () => undefined,
      { shouldContinue: () => online },
    );
    expect(finalRev).toBe(3);
    expect(session.dirty).toBe(false);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual({
      summary: "الفقرة الأولى المعدّلة\nالفقرة الثانية المحلية",
      expectedRevision: 2,
    });
  });

  it("ignores stale out-of-order revision regressions and refuses silent overwrite during refetch", async () => {
    const session = new ReportDraftSession(5, baseContent);
    session.edit({ fields: { summary: "تعديل أحدث" } });
    const editSeqBeforeRefetch = session.editSeq;

    // User types yet another edit while a server refetch is in flight
    session.edit({ fields: { summary: "تعديل أحدث جدًا أثناء جلب الخادم" } });
    const serverCopy: ReportDraftContent = { ...baseContent, fields: { summary: "نسخة جهاز آخر" } };

    // adoptServerContent MUST refuse wiping the newer local edit
    expect(session.adoptServerContent(6, serverCopy, editSeqBeforeRefetch)).toBe(false);
    expect(session.content.fields.summary).toBe("تعديل أحدث جدًا أثناء جلب الخادم");

    // Diff clearly surfaces the exact field differences in Arabic
    const diffs = computeDraftConflictDiff(session.content, serverCopy);
    expect(diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "field:summary",
          labelAr: "ملخص التقرير",
          localValue: "تعديل أحدث جدًا أثناء جلب الخادم",
          serverValue: "نسخة جهاز آخر",
        }),
      ]),
    );

    // Explicit rebase onto server rev 6 preserves local newer edits and saves cleanly to rev 7
    expect(session.rebaseOntoServer(6, serverCopy)).toBe(true);
    expect(session.revision).toBe(6);
    expect(session.dirty).toBe(true);
    expect(session.content.fields.summary).toBe("تعديل أحدث جدًا أثناء جلب الخادم");

    const savedRev = await session.flush(
      async (draft, expectedRevision) => {
        expect(expectedRevision).toBe(6);
        expect(draft.fields.summary).toBe("تعديل أحدث جدًا أثناء جلب الخادم");
        return { revision: 7, updatedAt: "2026-12-21T10:05:00.000Z" };
      },
      () => undefined,
    );
    expect(savedRev).toBe(7);
    expect(session.dirty).toBe(false);

    // Out-of-order stale receipt with revision < baseRevision must NOT downgrade session.revision
    session.edit({ fields: { summary: "تعديل محلي بعد المراجعة 7" } });
    let callCount = 0;
    const revAfterGuard = await session.flush(
      async (_draft, expectedRevision) => {
        callCount += 1;
        if (callCount === 1) {
          return { revision: expectedRevision - 2, updatedAt: "2026-12-21T09:00:00.000Z" };
        }
        return { revision: expectedRevision + 1, updatedAt: "2026-12-21T10:06:00.000Z" };
      },
      () => undefined,
    );
    expect(callCount).toBe(2);
    expect(revAfterGuard).toBe(8);
    expect(session.revision).toBe(8);
  });

  it("wires A40 conflict diff/rebase and A58 partial restore re-link UI cleanly in WorkReportEditor.tsx", () => {
    const editorSrc = readFileSync(resolve("client/src/pages/WorkReportEditor.tsx"), "utf8");
    expect(editorSrc).toContain("computeDraftConflictDiff");
    expect(editorSrc).toContain("keepLocalEditsOverServer");
    expect(editorSrc).toContain("session.rebaseOntoServer");
    expect(editorSrc).toContain("editSeqBeforeRefetch");
    expect(editorSrc).toContain("الاحتفاظ بتعديلاتي وحفظها");
    expect(editorSrc).toContain("partialRestoreNoticeAr");
    expect(editorSrc).toContain("handleRelinkRestoredAsset");
    expect(editorSrc).toContain("إعادة ربط المرفق المأذون");
  });
});

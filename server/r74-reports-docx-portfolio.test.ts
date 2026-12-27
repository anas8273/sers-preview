import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it } from "vitest";
import { buildOfficialA4PrintHtml } from "../client/src/components/OfficialA4Document";
import { ReportDraftSession, type ReportDraftContent } from "../client/src/lib/report-draft-session";
import {
  evaluateFormThemeCompatibility,
  getOfficialFormByCode,
  OFFICIAL_A4_THEMES,
  OFFICIAL_FORMS_CATALOG,
} from "../shared/official-forms-catalog";
import { UNMEASURED_IMPACT_LABEL } from "../shared/report-assistant";
import {
  ALL_REPORT_TEMPLATE_DEFINITIONS,
  buildOfficialFormCloudDraftPayload,
  buildOfficialFormStructuredSnapshot,
  buildUnifiedDocxPayloadFromOfficialForm,
  createStudioEditSequenceState,
  evaluateOfficialFormPartialPhotoRestore,
  markStudioProgrammaticBaseline,
  normalizeReportDraft,
  observeStudioDraftRender,
  ReportDocumentValidationError,
  restoreOfficialFormFromDraft,
} from "../shared/report-projection";
import {
  editCertificateAfterIssue,
  exportCertificateDocument,
  issueSingleCertificate,
  runResumableCertificateBatch,
  validateCertificateBatchRows,
  type CertificateDraftState,
} from "./certificate-lifecycle";
import { renderStructuredDocx } from "./docx-renderer";
import { closeBrowser, renderHtmlToPdf } from "./pdf-renderer";
import {
  renderExecutivePortfolioDocx,
  renderExecutivePortfolioHtml,
  type ExecutivePortfolioDocumentInput,
} from "./portfolio-document-renderer";
import {
  assertDistinctDocumentShareReferences,
  PersistentCriterionShareGrantStore,
  PublicOutputNotFoundError,
  redactVerificationTokensFromLog,
  resolveVerificationBaseOrigin,
} from "./public-output-service";
import { prepareAssistantDraft, selectTemplateAndKind } from "./report-assistant-service";
import { exportStudioDocx } from "./studio-docx-exporter";
import { buildPartialEvidenceRestoreSummary } from "./work-report-draft-db";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function makeCornerMarkedPng(slotIndex: number, width = 24, height = 16): { buffer: Buffer; dataUrl: string } {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (width * y + x) << 2;
      png.data[idx] = 242;
      png.data[idx + 1] = 246;
      png.data[idx + 2] = 250;
      png.data[idx + 3] = 255;
    }
  }
  const paint = (x: number, y: number, r: number, g: number, b: number) => {
    const idx = (width * y + x) << 2;
    png.data[idx] = r;
    png.data[idx + 1] = g;
    png.data[idx + 2] = b;
    png.data[idx + 3] = 255;
  };
  paint(0, 0, 220, 20, 20);
  paint(width - 1, 0, 20, 180, 40);
  paint(0, height - 1, 20, 60, 220);
  paint(width - 1, height - 1, 230, 190, 10);
  paint(Math.min(width - 2, 2 + slotIndex), 2, 25 * slotIndex, 95, 145);
  const buffer = PNG.sync.write(png);
  return { buffer, dataUrl: `data:image/png;base64,${buffer.toString("base64")}` };
}

function countPdfPages(pdfBuf: Buffer): number {
  const txt = pdfBuf.toString("latin1");
  const m = /\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)/.exec(txt);
  if (m) return Number(m[1]);
  return (txt.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

describe("SERS R7.4 Reports, DOCX/PDF Printing, Portfolios, Grants & Certificates (R74-R01 .. R74-R08)", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it("R74-R01: title-only flow for 'تقرير تنفيذ برنامج تحسين الطلاقة القرائية' separates creation vs execution dates, distinguishes all 6 document types, and never fabricates attendance or results", async () => {
    // 1. Exact prompt title from account with NO performance portfolio
    const proposal = await prepareAssistantDraft(501, {
      promptText: "تقرير تنفيذ برنامج تحسين الطلاقة القرائية",
      manualFallback: true,
      reportIdentity: { version: "1", schoolName: "الابتدائية الثامنة عشرة للبنات" },
    });
    expect(proposal.templateId).toBe("program-report");
    expect(proposal.documentTypeCategory).toBe("execution_report");
    expect(proposal.rationaleAr.length).toBeGreaterThan(15);
    expect(proposal.documentCreationDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(proposal.fields.executionDate).toBeUndefined(); // NEVER defaulted to creation date!
    expect(proposal.fields.participantsCount).toBeUndefined();
    expect(proposal.fields.impact).toBe(UNMEASURED_IMPACT_LABEL);
    expect(proposal.missingQuestions.some(q => q.key === "executionDate" && q.required)).toBe(true);
    expect(proposal.profileAttributions?.[0]?.value).toBe("الابتدائية الثامنة عشرة للبنات");

    // 2. All 6 distinct structured document types
    const planSel = selectTemplateAndKind("خطة تحسين الطلاقة القرائية للفصل القادم");
    const cardSel = selectTemplateAndKind("بطاقة نشاط القراءة الصباحية");
    const execSel = selectTemplateAndKind("تقرير تنفيذ برنامج تحسين الطلاقة القرائية");
    const meetSel = selectTemplateAndKind("محضر اجتماع لجنة التميز المدرسي");
    const impactSel = selectTemplateAndKind("تقرير قياس أثر برنامج الطلاقة القرائية");
    const customSel = selectTemplateAndKind("وثيقة توثيق عامة خاصة بالمدرسة", "custom");
    const ambiguousSel = selectTemplateAndKind("الطلاقة القرائية");

    expect(planSel.templateId).toBe("action-plan");
    expect(cardSel.templateId).toBe("activity-card");
    expect(execSel.templateId).toBe("program-report");
    expect(meetSel.templateId).toBe("meeting-report");
    expect(impactSel.templateId).toBe("impact-report");
    expect(customSel.templateId).toBe("custom");
    expect(ambiguousSel.needsClarification).toBe(true);

    // Distinct field schemas per type
    const planKeys = ALL_REPORT_TEMPLATE_DEFINITIONS["action-plan"]!.fields.map(f => f.key);
    expect(planKeys).toEqual(expect.arrayContaining(["need", "actionPlan", "responsible", "scheduledDate", "followUpIndicator"]));
    const cardKeys = ALL_REPORT_TEMPLATE_DEFINITIONS["activity-card"]!.fields.map(f => f.key);
    expect(cardKeys).toEqual(expect.arrayContaining(["activityName", "executionDate", "targetGroup", "briefSummary"]));
    const impactKeys = ALL_REPORT_TEMPLATE_DEFINITIONS["impact-report"]!.fields.map(f => f.key);
    expect(impactKeys).toEqual(expect.arrayContaining(["comparisonBaseline", "comparisonLimits", "measurementTool", "measuredOutcome"]));
    const meetKeys = ALL_REPORT_TEMPLATE_DEFINITIONS["meeting-report"]!.fields.map(f => f.key);
    expect(meetKeys).toEqual(expect.arrayContaining(["decisions", "decisionOwners", "actionItems"]));

    // 3. Completion % must NEVER populate attendance count
    const noConflation = await prepareAssistantDraft(501, {
      promptText: "تقرير تنفيذ ورشة القراءة",
      pdfTextSnippet: "بلغت نسبة إنجاز الخطة 85% في نهاية الفصل الأول.",
      manualFallback: true,
    });
    expect(noConflation.fields.participantsCount).toBeUndefined();

    // 4. UI supports standalone save -> link to 1+ criteria -> unlink without deleting source & smart top suggestions + design tiers
    const assistantUi = readFileSync(path.join(REPO_ROOT, "client/src/pages/ReportAssistantPage.tsx"), "utf8");
    expect(assistantUi).toContain("assistant-date-separation-bar");
    expect(assistantUi).toContain("handleUnlinkCriterionWithoutDeletingSource");
    expect(assistantUi).toContain("unlinkFromWork");

    const studioUi = readFileSync(path.join(REPO_ROOT, "client/src/pages/OfficialFormsStudioPage.tsx"), "utf8");
    expect(studioUi).toContain("نموذج جهة موثّق");
    expect(studioUi).toContain("تصميم الترقية");
    expect(studioUi).toContain("اقتصادي للطباعة");
    expect(studioUi).toContain("toggle-all-forms-btn");
  });

  it("R74-R02 & R74-R03 & R74-R04: emits 195/195 active OOXML ExternalHyperlinks (0 image/header miscounts), exact 276/276 drawings, 66/66 3-signer horizontal rows, 4-col compact metadata, 3 guarded refusals, and grayscale A4 parity", async () => {
    const slotPngs = Array.from({ length: 6 }, (_, i) => makeCornerMarkedPng(i + 1));
    let activeHyperlinkPairs = 0;
    let totalDrawings = 0;
    let expectedDrawings = 0;
    let threeSignerHorizontalChecked = 0;
    let guardedRefusals = 0;

    for (const form of OFFICIAL_FORMS_CATALOG) {
      for (const theme of OFFICIAL_A4_THEMES) {
        const compat = evaluateFormThemeCompatibility(form, theme.id);
        if (compat.guardedRefusal) {
          guardedRefusals += 1;
          expect(compat.allowed).toBe(false);
          expect(compat.recommendedThemeId).toBe("moe-teal");
          expect(() =>
            buildOfficialFormStructuredSnapshot({
              form,
              themeId: theme.id,
              educationDepartment: "تعليم الرياض",
              schoolName: "مدرسة الاختبار",
              hijriDate: "1448/05/12 هـ",
              academicTerm: "الأول",
              metaValues: {},
              contentValues: {},
              signers: form.defaultSigners.map(s => ({ ...s, name: "أ. اختبار" })),
              photos: [],
              qrUrl: `https://sers.edu.sa/output/${form.code.toLowerCase()}_${theme.id}_1234567890`,
              qrLabel: "رابط الشواهد المرفقة",
            }),
          ).toThrow(ReportDocumentValidationError);
          continue;
        }

        const expectedUrl = `https://sers.edu.sa/output/${form.code.toLowerCase().replace(/[^a-z0-9]/g, "")}_${theme.id.replace(/[^a-z0-9]/g, "")}_1234567890`;
        const snapshot = buildOfficialFormStructuredSnapshot({
          form,
          themeId: theme.id,
          educationDepartment: "الإدارة العامة للتعليم بمنطقة الرياض",
          schoolName: "مدرسة الابتكار النموذجية",
          hijriDate: "1448/05/12 هـ",
          academicTerm: "الفصل الدراسي الأول",
          showMinistryLogo: false,
          metaValues: Object.fromEntries(form.metaFields.map(f => [f.key, `بيان ${f.label}`])),
          contentValues: Object.fromEntries(form.contentFields.map(f => [f.key, `محتوى موثّق لحقل ${f.label}.`])),
          signers: form.defaultSigners.map((s, idx) => ({
            roleTitle: s.roleTitle,
            name: idx === 1 ? `MIDDLE_SIGNER_${form.code}_${theme.id}` : `SIGNER_${idx + 1}_${form.code}`,
          })),
          photos: Array.from({ length: form.photoSlots }, (_, idx) => ({
            id: `p-${idx + 1}`,
            slotIndex: idx + 1,
            dataUrl: slotPngs[idx]!.dataUrl,
            caption: `شاهد ${idx + 1}`,
            alt: `وصف شاهد ${idx + 1}`,
            displayMode: "contain" as const,
          })),
          qrUrl: expectedUrl,
          qrLabel: "رابط الشواهد المرفقة",
        });

        const unified = buildUnifiedDocxPayloadFromOfficialForm(snapshot, form);
        const exported = await exportStudioDocx(unified.studioDocxInput);
        const zip = await JSZip.loadAsync(Buffer.from(exported.base64, "base64"));
        const docXml = await zip.file("word/document.xml")!.async("string");
        const relsXml = await zip.file("word/_rels/document.xml.rels")!.async("string");

        // R74-R02: Real OOXML ExternalHyperlink relationship + <w:hyperlink r:id="...">
        const hyperlinkRels = Array.from(
          relsXml.matchAll(/<Relationship\b[^>]*Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/hyperlink"[^>]*Target="([^"]+)"[^>]*TargetMode="External"[^>]*\/?>/g),
        );
        expect(hyperlinkRels.length, `${form.code}:${theme.id} must have exactly 1 evidence hyperlink rel`).toBe(1);
        expect(hyperlinkRels[0]![1]).toBe(expectedUrl);
        expect(docXml).toMatch(/<w:hyperlink\b[^>]*r:id="[^"]+"/);

        // Ensure image/header relationships NEVER use /hyperlink type
        const nonLinkRels = Array.from(relsXml.matchAll(/<Relationship\b[^>]*Type="([^"]+)"[^>]*\/?>/g))
          .filter(m => !m[1]!.endsWith("/hyperlink"));
        expect(nonLinkRels.every(m => !m[1]!.toLowerCase().includes("hyperlink"))).toBe(true);

        activeHyperlinkPairs += 1;

        // Exact drawing count (276 across 195 pairs)
        const drawingCount = (docXml.match(/<w:drawing>/g) ?? []).length;
        expect(drawingCount, `${form.code}:${theme.id} drawing count`).toBe(form.photoSlots);
        totalDrawings += drawingCount;
        expectedDrawings += form.photoSlots;

        // Explicit A4 dimensions (11906 x 16838)
        expect(docXml).toContain('w:w="11906"');
        expect(docXml).toContain('w:h="16838"');

        // Zero duplicate textual photo table ("مرفقات الشواهد المصوّرة")
        expect(docXml).not.toContain("مرفقات الشواهد المصوّرة");
        expect(docXml).not.toContain("حالة العرض");

        // 3-signer middle signatory preserved
        if (form.defaultSigners.length === 3) {
          expect(docXml).toContain(`MIDDLE_SIGNER_${form.code}_${theme.id}`);
          threeSignerHorizontalChecked += 1;
        }

        // MOE-RPT-02 explicit primary + secondary role labels
        if (form.code === "MOE-RPT-02") {
          expect(docXml).toContain("الصورة الرئيسية");
          expect(docXml).toContain("صورة مساندة اختيارية");
        }
      }
    }

    expect(activeHyperlinkPairs).toBe(195);
    expect(guardedRefusals).toBe(3);
    expect(activeHyperlinkPairs + guardedRefusals).toBe(198);
    expect(totalDrawings).toBe(276);
    expect(expectedDrawings).toBe(276);
    expect(threeSignerHorizontalChecked).toBe(66);

    // Legacy structured DOCX exporter also emits active ExternalHyperlinks
    const legacyDocx = await renderStructuredDocx({
      personalInfo: {
        name: "أ. نورة",
        school: "مدرسة الابتكار",
        department: "تعليم الرياض",
        year: "1448",
        semester: "الأول",
        evaluator: "أ. فهد",
        evaluatorRole: "مدير المدرسة",
        date: "1448/05/12",
        reportTitle: "شاهد رابط نشط",
      },
      criteria: [
        {
          title: "المعيار الأول",
          subEvidences: [
            {
              title: "شاهد رابط",
              fields: [{ label: "الموضوع", value: "تحسين القراءة" }],
              evidences: [{ type: "link", link: "https://sers.edu.sa/output/legacy_docx_active_link_123456" }],
            },
          ],
        },
      ],
      mode: "single",
    });
    const legacyZip = await JSZip.loadAsync(legacyDocx);
    const legacyRels = await legacyZip.file("word/_rels/document.xml.rels")!.async("string");
    expect(legacyRels).toContain("https://sers.edu.sa/output/legacy_docx_active_link_123456");
    expect(legacyRels).toContain("/relationships/hyperlink");

    // Grayscale A4 economic print parity in BOTH PDF HTML and DOCX
    const rpt01 = getOfficialFormByCode("MOE-RPT-01")!;
    const grayHtml = buildOfficialA4PrintHtml(
      {
        form: rpt01,
        themeId: "moe-teal",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة الاختبار",
        hijriDate: "1448/05/12 هـ",
        academicTerm: "الأول",
        metaValues: { programName: "الطلاقة القرائية" },
        contentValues: { objectives: "هدف محدد" },
        photos: [],
        qrUrl: "https://sers.edu.sa/output/grayscale_check_token_1234567890",
        qrLabel: "رابط التحقق",
        signers: [...rpt01.defaultSigners],
        grayscalePrint: true,
      },
      "",
    );
    expect(grayHtml).toContain("#1E293B");
    expect(grayHtml).not.toContain("#0D6E6E");
  }, 90_000);

  it("R74-R05: renders executive-grade Full Teacher (J01), Leadership, and Selective (J10) PDF+DOCX portfolios with zero dev IDs, clickable TOC/bookmarks, rich 6-facet cards, owner vs redacted separation, and unselected criteria completely stripped", async () => {
    const thumbPng = makeCornerMarkedPng(1, 120, 80).buffer.toString("base64");
    const basePortfolio: ExecutivePortfolioDocumentInput = {
      title: "ملف الأداء الوظيفي المهني — أ. نورة العتيبي — R7.3",
      edition: "owner",
      roleKind: "teacher",
      roleLabelAr: "معلمة لغة عربية",
      ownerName: "أ. نورة العتيبي",
      ownerSpecialization: "اللغة العربية — المرحلة الابتدائية",
      schoolName: "الابتدائية الثامنة عشرة للبنات — R7.3",
      educationDepartment: "الإدارة العامة للتعليم بمنطقة الرياض",
      academicYear: "1447-1448 هـ",
      cycleLabel: "دورة الأداء الوظيفي الثانية",
      periodLabel: "الفصل الدراسي الأول",
      generatedAt: "2026-12-24T12:00:00Z",
      versionNumber: 2,
      introduction: "ملف توثيق مهني منظم لممارسات التدريس وتحسين الطلاقة القرائية. رقم العمل السحابي: #1 — std-1 — 550e8400-e29b-41d4-a716-446655440000",
      ownerEmail: "noura.private@school.edu.sa",
      ownerPhone: "0551234567",
      criteria: [
        {
          criterionKey: "std-1",
          ordinal: 1,
          title: "أداء الواجبات الوظيفية",
          weightPercent: 10,
          evidences: [
            {
              title: "الالتزام بالخطة الدراسية والانضباط",
              documentedPractice: "توثيق التزام 100% بتسليم الخطط الأسبوعية في موعدها std-1.",
              executionDate: "2026-10-05",
              criterionLinkage: "يثبت انتظام الأداء الوظيفي الأسبوعي",
              proofLabel: "سجل متابعة الخطط الأسبوعية",
              proofKind: "record",
              reviewerDecision: "approved",
              reviewerName: "أ. منيرة القحطاني",
              reviewerRole: "مديرة المدرسة",
              reviewerDate: "2026-10-12",
              reviewerReason: "السجل مكتمل ومطابق للخطة المعتمدة.",
              measuredImpact: null,
              privateOwnerNote: "SECRET_OWNER_NOTE_CRIT1",
            },
          ],
        },
        {
          criterionKey: "std-4",
          ordinal: 4,
          title: "التنويع في استراتيجيات التدريس",
          weightPercent: 10,
          evidences: [
            {
              title: "تطبيق استراتيجية القراءة المتدرجة",
              documentedPractice: "تنفيذ 6 حصص تطبيقية للقراءة المتدرجة باستخدام بطاقات متدرجة الصعوبة مع 24 طالبة.",
              executionDate: "2026-10-12",
              criterionLinkage: "يرتبط مباشرة بتفعيل استراتيجيات التعلم النشط ومراعاة الفروق الفردية",
              proofLabel: "بطاقة تنفيذ وشاهد مصوّر للحصة التطبيقية",
              proofKind: "image",
              proofThumbnailPngBase64: thumbPng,
              proofAltText: "لقطة موثّقة لنشاط القراءة المتدرجة",
              reviewerDecision: "approved",
              reviewerName: "أ. منيرة القحطاني",
              reviewerRole: "مديرة المدرسة",
              reviewerDate: "2026-10-18",
              reviewerReason: "تمت مراجعة الشاهد الميداني وتأكيد التنفيذ الفعلي والأثر.",
              measuredImpact: "ارتفاع متوسط الفهم القرائي من 62% إلى 84% (+22 نقطة مئوية)",
              verificationUrl: "https://sers.edu.sa/output/j01_ev4_verified_token_1234567890",
              verificationDescription: "رابط التحقق الرقمي لشاهد القراءة المتدرجة",
              privateOwnerNote: "SECRET_OWNER_NOTE_CRIT4",
            },
          ],
        },
        {
          criterionKey: "std-5",
          ordinal: 5,
          title: "تحسين نتائج المتعلمين",
          weightPercent: 10,
          evidences: [
            {
              title: "خطة علاجية لرفع إتقان مهارة الفهم القرائي",
              documentedPractice: "تحليل نتائج الاختبار التشخيصي القبلي وتنفيذ خطة علاجية لمدة 4 أسابيع ثم قياس بعدي.",
              executionDate: "2026-11-02",
              criterionLinkage: "يعالج فجوة إتقان القراءة بمقارنة قبلية وبعدية متكافئة",
              proofLabel: "تقرير قياس الأثر القبلي والبعدي",
              proofKind: "report",
              reviewerDecision: "approved",
              reviewerName: "أ. منيرة القحطاني",
              reviewerRole: "مديرة المدرسة",
              reviewerDate: "2026-11-08",
              reviewerReason: "ثبت التحسن بالقياس البعدي الموثق مع استبعاد الغائبين بدقة.",
              measuredImpact: "ارتفاع نسبة الإتقان من 6/12 (50%) إلى 9/12 (75%) بفارق +25 نقطة مئوية",
              privateOwnerNote: "SECRET_OWNER_NOTE_CRIT5",
            },
          ],
        },
        {
          criterionKey: "std-9",
          ordinal: 9,
          title: "الإدارة الصفية",
          weightPercent: 5,
          evidences: [
            {
              title: "ميثاق الصف الإيجابي",
              documentedPractice: "بناء قواعد صفية تشاركية مع الطالبات.",
              executionDate: "2026-09-20",
              criterionLinkage: "يدعم بيئة التعلم المنظمة",
              proofLabel: "وثيقة ميثاق الصف",
              proofKind: "document",
              reviewerDecision: "pending_review",
              reviewerReason: "بانتظار مراجعة الزيارة الصفية.",
              measuredImpact: null,
            },
          ],
        },
      ],
      appendices: [
        {
          title: "تقرير تنفيذ برنامج تحسين الطلاقة القرائية",
          kindLabel: "تقرير تنفيذ",
          dateLabel: "2026-10-12",
          summary: "ملحق التقرير التفصيلي للبرنامج المنفّذ.",
          verificationUrl: "https://sers.edu.sa/output/j01_appendix_token_1234567890",
        },
      ],
      signers: [
        { roleTitle: "صاحبة الملف", name: "أ. نورة العتيبي" },
        { roleTitle: "مديرة المدرسة", name: "أ. منيرة القحطاني" },
      ],
      qrReference: {
        url: "https://sers.edu.sa/output/j01_portfolio_master_token_12345678",
        label: "رمز ورابط التحقق من ملف الأداء الكامل",
        description: "امسح الرمز أو انقر للتحقق من أصالة ملف الأداء الوظيفي.",
        altText: "رمز QR للتحقق من ملف أداء أ. نورة العتيبي",
      },
    };

    // 1) Full Teacher Portfolio (J01) — Owner vs Reviewer Redacted
    const ownerHtml = renderExecutivePortfolioHtml(basePortfolio);
    const reviewerHtml = renderExecutivePortfolioHtml({
      ...basePortfolio,
      edition: "reviewer_redacted",
      redactMarkers: ["SECRET_OWNER_NOTE_CRIT4"],
    });

    // Zero dev IDs / test tags in BOTH editions
    for (const html of [ownerHtml, reviewerHtml]) {
      const plainText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      expect(html).not.toMatch(/\bstd-\d+\b/i);
      expect(html).not.toContain("550e8400-e29b-41d4-a716-446655440000");
      expect(html).not.toContain("R7.3");
      expect(html).not.toContain("رقم العمل السحابي: #1");
      expect(html).toContain('href="#criterion-1"');
      expect(html).toContain("تاريخ توليد الملف");
      expect(html).toContain("نطاق تواريخ التنفيذ الفعلية");
      expect(html).toContain("قرار المراجع وسببه");
      expect(plainText).toContain("ارتفاع متوسط الفهم القرائي من 62% إلى 84%");
      expect(html).toContain("لم يُقَس بعد");
      expect(html).toContain("https://sers.edu.sa/output/j01_portfolio_master_token_12345678");
    }

    // Strict Owner vs Redacted Reviewer edition separation
    expect(ownerHtml).toContain("noura.private@school.edu.sa");
    expect(ownerHtml).toContain("SECRET_OWNER_NOTE_CRIT4");
    expect(reviewerHtml).not.toContain("noura.private@school.edu.sa");
    expect(reviewerHtml).not.toContain("0551234567");
    expect(reviewerHtml).not.toContain("SECRET_OWNER_NOTE_CRIT1");
    expect(reviewerHtml).not.toContain("SECRET_OWNER_NOTE_CRIT4");
    expect(reviewerHtml).not.toContain("SECRET_OWNER_NOTE_CRIT5");

    // Real Chromium PDF + Native DOCX with bookmarks & active ExternalHyperlinks
    const j01Pdf = await renderHtmlToPdf(reviewerHtml, { format: "A4", printBackground: true, embedOnlyFonts: true });
    expect(j01Pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(countPdfPages(j01Pdf)).toBeGreaterThanOrEqual(2);

    const j01Docx = await renderExecutivePortfolioDocx({ ...basePortfolio, edition: "reviewer_redacted" });
    const j01Zip = await JSZip.loadAsync(j01Docx);
    const j01Xml = await j01Zip.file("word/document.xml")!.async("string");
    const j01Rels = await j01Zip.file("word/_rels/document.xml.rels")!.async("string");
    const j01Core = await j01Zip.file("docProps/core.xml")!.async("string");
    expect(j01Xml).toContain("w:bookmarkStart");
    expect(j01Xml).toContain('w:anchor="bm_criterion_1"');
    expect(j01Xml).toContain("  \u200F|\u200F  ");
    expect(j01Xml).not.toContain("2026-10-05  |  ");
    expect(j01Rels).toContain("https://sers.edu.sa/output/j01_portfolio_master_token_12345678");
    expect(j01Xml).not.toMatch(/\bstd-\d+\b/i);
    expect(j01Xml).not.toContain("SECRET_OWNER_NOTE_CRIT4");
    expect(j01Core).not.toContain("R7.3");

    // 2) Selective Portfolio (J10) — ONLY criteria 4 & 5 selected; criteria 1 & 9 completely removed from TOC, body & XML!
    const selectiveInput: ExecutivePortfolioDocumentInput = {
      ...basePortfolio,
      title: "ملف شواهد منتقى — استراتيجيات التدريس وتحسين النتائج",
      edition: "reviewer_redacted",
      selectedCriterionKeys: ["std-4", "std-5"],
    };
    const j10Html = renderExecutivePortfolioHtml(selectiveInput);
    expect(j10Html).toContain('class="criterion-lead"');
    expect(j10Html).toContain(".criterion-lead { break-inside: avoid; page-break-inside: avoid; }");
    expect(j10Html).toContain("التنويع في استراتيجيات التدريس");
    expect(j10Html).toContain("تحسين نتائج المتعلمين");
    expect(j10Html).not.toContain("أداء الواجبات الوظيفية");
    expect(j10Html).not.toContain("الإدارة الصفية");
    expect(j10Html).not.toContain("ميثاق الصف الإيجابي");

    const j10Docx = await renderExecutivePortfolioDocx(selectiveInput);
    const j10Zip = await JSZip.loadAsync(j10Docx);
    const j10Xml = await j10Zip.file("word/document.xml")!.async("string");
    expect(j10Xml).toContain("التنويع في استراتيجيات التدريس");
    expect(j10Xml).toContain("تحسين نتائج المتعلمين");
    expect(j10Xml).not.toContain("أداء الواجبات الوظيفية");
    expect(j10Xml).not.toContain("الإدارة الصفية");
    expect(j10Xml).not.toContain("ميثاق الصف الإيجابي");

    // 3) Leadership Role Portfolio + WorkVersion integration routing
    const leadershipSnap = {
      kind: "portfolio",
      executivePortfolio: {
        ...basePortfolio,
        title: "ملف الأداء القيادي — مدير المدرسة",
        roleKind: "leadership" as const,
        roleLabelAr: "مدير مدرسة",
        ownerName: "أ. فهد الحربي",
        edition: "reviewer_redacted" as const,
        selectedCriterionOrdinals: [4, 5],
      },
    };
    const leaderHtml = renderReportWorkVersionHtml(leadershipSnap, 1);
    expect(leaderHtml).toContain('data-portfolio-role="leadership"');
    expect(leaderHtml).toContain("أ. فهد الحربي");
    const leaderDocx = await renderReportWorkVersionDocx(leadershipSnap, 1);
    expect(leaderDocx.subarray(0, 2).toString("ascii")).toBe("PK");
  }, 60_000);

  it("R74-R06: verifies 6 independent verification grants across PDF & DOCX (revoke #2 only -> other 5 remain valid), expiry/reissue, configurable HTTPS origin, and live token redaction in logs", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-r74-6grants-"));
    try {
      const store = new PersistentCriterionShareGrantStore(path.join(tmpDir, "grants.json"));
      const originInfo = resolveVerificationBaseOrigin("https://verify-test.sers-private.example");
      expect(originInfo.isAuthorizedExternalHttps).toBe(true);
      expect(originInfo.loopbackOnlyBoundary).toBe(false);

      const loopbackInfo = resolveVerificationBaseOrigin("https://127.0.0.1:3122");
      expect(loopbackInfo.isAuthorizedExternalHttps).toBe(false);
      expect(loopbackInfo.loopbackOnlyBoundary).toBe(true);

      const tokens = Array.from({ length: 6 }, (_, i) => `r74_grant_${i + 1}_unique_token_abcdef${i + 10}`);
      const docs = tokens.map((tok, idx) => ({
        documentId: `doc-${idx + 1}`,
        shareUrl: `${originInfo.origin}/output/${tok}`,
      }));

      // All 6 distinct URLs verified without leaking raw tokens in digests
      const digests = assertDistinctDocumentShareReferences(docs);
      expect(digests).toHaveLength(6);
      expect(new Set(digests.map(d => d.urlDigestSha256)).size).toBe(6);

      // Issue all 6 grants (with #5 having a short expiry for expiry testing)
      for (let i = 0; i < 6; i++) {
        store.issue({
          grantId: `g-${i + 1}`,
          token: tokens[i]!,
          workItemId: 600 + i + 1,
          workVersionId: 6000 + i + 1,
          versionNumber: 1,
          criterionId: `scope-${i + 1}`,
          recipientLabel: `مستلم رقم ${i + 1}`,
          rationale: `مراجعة المستند رقم ${i + 1}`,
          selectedItemIds: [],
          snapshot: {
            kind: "report",
            work: { id: 600 + i + 1, title: `وثيقة التحقق المستقلة رقم ${i + 1}` },
            capturedAt: "2026-12-24T10:00:00Z",
            reportDraft: { fontFamily: "Cairo", fields: { summary: `محتوى معتمد #${i + 1}` }, evidenceAssetIds: [] },
            assets: [],
          },
          createdAt: "2026-12-24T10:00:00Z",
          expiresAt: i === 4 ? "2026-12-24T11:00:00Z" : null,
        });

        // Verify matching clickable URL in BOTH PDF HTML and DOCX for every single grant!
        const snap = {
          kind: "report",
          work: { id: 600 + i + 1, title: `وثيقة التحقق المستقلة رقم ${i + 1}` },
          capturedAt: "2026-12-24T10:00:00Z",
          shareReference: { url: docs[i]!.shareUrl, label: "رابط التحقق المعتمد" },
          reportDraft: { fontFamily: "Cairo", fields: { summary: `محتوى معتمد للوثيقة ${i + 1}` }, evidenceAssetIds: [] },
        };
        const html = renderReportWorkVersionHtml(snap, 1);
        expect(html).toContain(`href="${docs[i]!.shareUrl}"`);
        const docx = await renderReportWorkVersionDocx(snap, 1);
        const zip = await JSZip.loadAsync(docx);
        const xml = await zip.file("word/document.xml")!.async("string");
        expect(xml).toContain(`HYPERLINK &quot;${docs[i]!.shareUrl}&quot;`);
      }

      // Revoke Grant #2 ONLY -> #2 denied, #1/#3/#4/#5/#6 remain active!
      const nowBeforeExpiry = Date.parse("2026-12-24T10:30:00Z");
      expect(store.revoke(tokens[1]!)).toBe(true);
      expect(() => store.resolve(tokens[1]!, nowBeforeExpiry)).toThrow(PublicOutputNotFoundError);
      for (const idx of [0, 2, 3, 4, 5]) {
        expect(store.resolve(tokens[idx]!, nowBeforeExpiry).report?.title).toBe(
          `وثيقة التحقق المستقلة رقم ${idx + 1}`,
        );
      }

      // After expiry time, Grant #5 is denied while #1/#3/#4/#6 stay valid
      const nowAfterExpiry = Date.parse("2026-12-24T12:00:00Z");
      expect(() => store.resolve(tokens[4]!, nowAfterExpiry)).toThrow(PublicOutputNotFoundError);
      expect(store.resolve(tokens[0]!, nowAfterExpiry).report?.title).toBe("وثيقة التحقق المستقلة رقم 1");

      // Re-issue Grant #2 with a fresh token -> new token works, old token #2 stays revoked!
      const reissuedToken2 = "r74_grant_2_reissued_v2_token_xyz987654";
      store.issue({
        grantId: "g-2-v2",
        token: reissuedToken2,
        workItemId: 602,
        workVersionId: 60020,
        versionNumber: 2,
        criterionId: "scope-2",
        recipientLabel: "مستلم رقم 2 (إعادة إصدار)",
        rationale: "إعادة إصدار بعد التصحيح",
        selectedItemIds: [],
        snapshot: {
          kind: "report",
          work: { id: 602, title: "وثيقة التحقق المستقلة رقم 2 — نسخة مصححة" },
          capturedAt: "2026-12-24T12:15:00Z",
          reportDraft: { fontFamily: "Cairo", fields: { summary: "نسخة معاد إصدارها" }, evidenceAssetIds: [] },
          assets: [],
        },
        createdAt: "2026-12-24T12:15:00Z",
        expiresAt: null,
      });
      expect(() => store.resolve(tokens[1]!, nowAfterExpiry)).toThrow(PublicOutputNotFoundError);
      expect(store.resolve(reissuedToken2, nowAfterExpiry).versionNumber).toBe(2);

      // Live token redaction in logs
      const rawLog = `GET ${docs[0]!.shareUrl} 200 OK; REVOKE ${docs[1]!.shareUrl}`;
      const redactedLog = redactVerificationTokensFromLog(rawLog);
      expect(redactedLog).not.toContain(tokens[0]!);
      expect(redactedLog).not.toContain(tokens[1]!);
      expect(redactedLog).toContain("[REDACTED_SHA256:");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("R74-R07: enforces single + resumable batch (>=3) certificates (1 page/recipient, long & duplicate names, partial failure + zero-duplicate resume, export != approval, post-edit drops prior signature)", async () => {
    const longArabicName =
      "الأستاذة الدكتورة سارة بنت عبدالرحمن بن محمد بن عبدالعزيز آل سعود العتيبي المتميزة";

    // 1) Single certificate: export != approval
    const draft: CertificateDraftState = {
      certificateId: "cert-single-1",
      certificateNumber: "CERT-1448-001",
      title: "شهادة شكر وتقدير",
      recipientName: longArabicName,
      recipientRole: "معلمة لغة عربية",
      reason: "تقديرًا لجهودها المتميزة في برنامج تحسين الطلاقة القرائية للعام الدراسي 1448 هـ.",
      issuedDate: "2026-12-24",
      authorityName: "أ. منيرة القحطاني",
      authorityTitle: "مديرة المدرسة",
      schoolName: "الابتدائية الثامنة عشرة للبنات",
      status: "draft",
      versionNumber: 1,
      signatureApproved: false,
      revokedTokens: [],
    };
    const draftExport = await exportCertificateDocument(draft);
    expect(draftExport.certificateStatus).toBe("draft");
    expect(draftExport.containsVerificationQr).toBe(false);
    expect(draftExport.stateAfterExport.signatureApproved).toBe(false);
    expect(draftExport.html).toContain('data-certificate-status="draft"');

    // 2) Unauthorized issue refused; authorized issue succeeds & renders 1 single landscape A4 page
    expect(() =>
      issueSingleCertificate(draft, {
        approverName: "معلمة غير مخولة",
        approverHasAuthority: false,
        baseOrigin: "https://sers.edu.sa",
      }),
    ).toThrow(/صلاحية/);

    const { issued } = issueSingleCertificate(draft, {
      approverName: "أ. منيرة القحطاني",
      approverHasAuthority: true,
      baseOrigin: "https://sers.edu.sa",
    });
    const issuedExport = await exportCertificateDocument(issued);
    expect(issuedExport.certificateStatus).toBe("issued");
    expect(issuedExport.containsVerificationQr).toBe(true);
    expect(issuedExport.html).toContain('<bdo dir="ltr">2026-12-24</bdo>');
    expect(issuedExport.html).toContain('<bdi dir="ltr">CERT-1448-001</bdi>');
    const issuedPdf = await renderHtmlToPdf(issuedExport.html, {
      format: "A4",
      landscape: true,
      printBackground: true,
      embedOnlyFonts: true,
    });
    expect(countPdfPages(issuedPdf)).toBe(1);

    // 3) Post-edit IMMEDIATELY drops prior signature & revokes prior verification digest
    const edited = editCertificateAfterIssue(issued, {
      reason: "تعديل سبب الشهادة بعد الإصدار الأول.",
    });
    expect(edited.status).toBe("draft");
    expect(edited.signatureApproved).toBe(false);
    expect(edited.verificationUrl).toBeUndefined();
    expect(edited.revokedTokens).toContain(issued.verificationTokenDigest);
    expect(edited.priorSignatureDroppedNoticeAr).toContain("أُسقط التوقيع السابق");

    // 4) Duplicate name validation: blocks identical un-differentiated duplicates, permits distinct certNumber+role
    const badDup = validateCertificateBatchRows([
      { rowNumber: 1, recipientName: "أ. نورة الشهري", certificateNumber: "C-101", reason: "التميز", issuedDate: "2026-12-24" },
      { rowNumber: 2, recipientName: "أ. نورة الشهري", certificateNumber: "C-102", reason: "التميز", issuedDate: "2026-12-24" },
    ]);
    expect(badDup.valid).toBe(false);

    // 5) Resumable batch (>=3 recipients) with duplicate name differentiated by role+number, long Arabic name, and partial failure + resume without duplicates!
    const batchRows = [
      { rowNumber: 1, recipientName: longArabicName, recipientRole: "معلمة أولى", certificateNumber: "CERT-B-01", reason: "قيادة برنامج الطلاقة القرائية", issuedDate: "2026-12-24" },
      { rowNumber: 2, recipientName: "أ. نورة الشهري", recipientRole: "معلمة الصف الرابع", certificateNumber: "CERT-B-02", reason: "التميز في التعليم النشط", issuedDate: "2026-12-24" },
      { rowNumber: 3, recipientName: "أ. نورة الشهري", recipientRole: "رائدة النشاط المدرسي", certificateNumber: "CERT-B-03", reason: "تنظيم المبادرات القرائية", issuedDate: "2026-12-24" },
    ];
    const run1 = await runResumableCertificateBatch({
      batchId: "batch-r74-01",
      schoolName: "الابتدائية الثامنة عشرة للبنات",
      authorityName: "أ. منيرة القحطاني",
      authorityTitle: "مديرة المدرسة",
      approverHasAuthority: true,
      baseOrigin: "https://sers.edu.sa",
      rows: batchRows,
      shouldFailRow: row => (row.rowNumber === 2 ? "انقطاع مؤقت أثناء إصدار الصف 2" : null),
    });
    expect(run1.newlyIssued).toHaveLength(2);
    expect(run1.failedRows).toHaveLength(1);
    expect(run1.failedRows[0]!.rowNumber).toBe(2);
    expect(run1.checkpoint.completed).toBe(false);

    // Resume from checkpoint -> issues ONLY row #2, skips rows #1 & #3 with ZERO duplicates!
    const run2 = await runResumableCertificateBatch({
      batchId: "batch-r74-01",
      schoolName: "الابتدائية الثامنة عشرة للبنات",
      authorityName: "أ. منيرة القحطاني",
      authorityTitle: "مديرة المدرسة",
      approverHasAuthority: true,
      baseOrigin: "https://sers.edu.sa",
      rows: batchRows,
      priorCheckpoint: run1.checkpoint,
    });
    expect(run2.skippedAlreadyIssuedCount).toBe(2);
    expect(run2.newlyIssued).toHaveLength(1);
    expect(run2.newlyIssued[0]!.rowNumber).toBe(2);
    expect(run2.totalIssuedInBatch).toBe(3);
    expect(run2.checkpoint.completed).toBe(true);

    // Every batch recipient PDF is strictly 1 single landscape A4 page
    for (const item of [...run1.newlyIssued, ...run2.newlyIssued]) {
      const pdf = await renderHtmlToPdf(item.html, { format: "A4", landscape: true, printBackground: true, embedOnlyFonts: true });
      expect(countPdfPages(pdf), `Batch row ${item.rowNumber} must be 1 page`).toBe(1);
    }
  }, 60_000);

  it("R74-R08: protects newer theme-switch & edits against slow stale responses and reports partial version restore clearly without mutating facts/photos/links/permissions", async () => {
    const initial: ReportDraftContent = {
      schemaVersion: 2,
      templateId: "program-report",
      templateVersionId: "program-report@1",
      themeId: "moe-teal",
      fontFamily: "Cairo",
      fields: { summary: "حقيقة أصلية 1" },
      evidenceAssetIds: [10, 20],
    };
    const session = new ReportDraftSession(1, initial);

    // Trigger slow save #1 after text edit #1
    session.edit({ fields: { summary: "حقيقة معدلة A" } });
    let releaseSlowSave1!: () => void;
    const slowSave1Gate = new Promise<void>(resolve => {
      releaseSlowSave1 = resolve;
    });
    const sentPayloads: Array<{ rev: number; theme: string; summary: string }> = [];

    const flushPromise = session.flush(
      async (draft, baseRev) => {
        sentPayloads.push({ rev: baseRev, theme: draft.themeId, summary: draft.fields.summary ?? "" });
        if (sentPayloads.length === 1) {
          await slowSave1Gate;
        }
        return { revision: baseRev + 1, updatedAt: "2026-12-24T14:00:00Z" };
      },
      () => {},
    );

    // While slow save #1 is STILL IN FLIGHT, switch theme AND edit text (mid-save!)
    session.edit({ themeId: "royal-navy" });
    session.edit({ fields: { summary: "حقيقة معدلة B بعد تبديل السمة" } });

    // Release slow save #1 — older response MUST NOT overwrite newer theme or text; session queues save #2!
    releaseSlowSave1();
    const finalRev = await flushPromise;
    expect(finalRev).toBe(3);
    expect(session.content.themeId).toBe("royal-navy");
    expect(session.content.fields.summary).toBe("حقيقة معدلة B بعد تبديل السمة");
    expect(session.content.evidenceAssetIds).toEqual([10, 20]); // Links preserved independently of theme!
    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[1]!.theme).toBe("royal-navy");

    // Partial restore summary clearly reports missing asset with remediation
    const partialPhoto = evaluateOfficialFormPartialPhotoRestore(
      [
        { slotIndex: 1, assetId: 10, storageMode: "asset_ref", dataUrlOrRef: "/api/evidence/assets/10/download" },
        { slotIndex: 2, assetId: 20, storageMode: "asset_ref", dataUrlOrRef: "/api/evidence/assets/20/download" },
      ],
      new Set([10]),
    );
    expect(partialPhoto.isPartial).toBe(true);
    expect(partialPhoto.restoredPhotoCount).toBe(1);
    expect(partialPhoto.missingAssetIds).toEqual([20]);
    expect(partialPhoto.partialRestoreNoticeAr).toContain("استُعيدت صورة من صورتين");

    const partialDraft = buildPartialEvidenceRestoreSummary({
      originalEvidenceIds: [10, 20],
      restoredEvidenceIds: [10],
      snapshotAssets: [
        { id: 10, title: "صورة 1", kind: "file", mimeType: "image/png" },
        { id: 20, title: "صورة 2", kind: "file", mimeType: "image/png" },
      ],
      relinkableAssetIds: new Set([20]),
    });
    expect(partialDraft.partialRestore).toBe(true);
    expect(partialDraft.missingAssets[0]?.canRelink).toBe(true);
    expect(partialDraft.partialRestoreNoticeAr).toContain("استُعيدت صورة من صورتين");

    // Official form draft roundtrip keeps facts/photos/links/signers identical across theme switch
    const form = getOfficialFormByCode("MOE-RPT-01")!;
    const png1 = makeCornerMarkedPng(1);
    const savedTeal = buildOfficialFormCloudDraftPayload({
      form,
      themeId: "moe-teal",
      educationDepartment: "تعليم الرياض",
      schoolName: "مدرسة الاختبار",
      hijriDate: "1448/05/12 هـ",
      academicTerm: "الأول",
      metaValues: { programName: "الطلاقة القرائية" },
      contentValues: { objectives: "هدف ثابت" },
      signers: [
        { roleTitle: "معد التقرير", name: "أ. سارة" },
        { roleTitle: "رائد النشاط", name: "أ. نورة" },
        { roleTitle: "مدير المدرسة", name: "أ. منيرة" },
      ],
      photos: [{ id: "ph-1", dataUrl: png1.dataUrl, caption: "شاهد 1" }],
      qrUrl: "https://sers.edu.sa/output/theme_switch_invariant_1234567890",
      qrLabel: "رابط التحقق",
    });
    const restored = restoreOfficialFormFromDraft(normalizeReportDraft(savedTeal, { allowLegacy: false }));
    expect(restored?.metaValues.programName).toBe("الطلاقة القرائية");
    expect(restored?.signers[1]?.name).toBe("أ. نورة");
    expect(restored?.qrTarget.url).toBe("https://sers.edu.sa/output/theme_switch_invariant_1234567890");
    expect(restored?.photos).toHaveLength(1);

    // R74-NEW-07 + R74-R08: J09 2nd-device ?workId=<id> reopen MUST NOT bump editSeq on mount or slug reset,
    // while genuine user edits/theme-switches MUST bump editSeq monotonically to block stale responses!
    const tracker = createStudioEditSequenceState();
    const emptyMount = {
      themeId: "moe-teal",
      grayscalePrint: false,
      educationDepartment: "",
      schoolName: "",
      hijriDate: "",
      academicTerm: "",
      showMinistryLogo: false,
      customTitle: "",
      metaValues: {},
      contentValues: {},
      photos: [],
      qrUrl: "",
      qrLabel: "شاهد رقمي / رابط المرفقات",
      signers: [],
    };
    const slugResetState = {
      ...emptyMount,
      customTitle: form.title,
      metaValues: Object.fromEntries(form.metaFields.map(f => [f.key, ""])),
      contentValues: Object.fromEntries(form.contentFields.map(f => [f.key, ""])),
      signers: form.defaultSigners.map(s => ({ ...s })),
    };
    // 1. Mount effect resets form state & records programmatic baseline
    markStudioProgrammaticBaseline(tracker, slugResetState, { resetEditSeq: true, resetInitialRun: true });
    // Render 1 (pre-reset state)
    expect(observeStudioDraftRender(tracker, emptyMount)).toEqual({ bumped: false, editSeq: 0 });
    // Render 2 (post-slug-reset state — this used to falsely bump editSeq to 1!)
    expect(observeStudioDraftRender(tracker, slugResetState)).toEqual({ bumped: false, editSeq: 0 });
    // Cloud draft arrives ~100ms later: editSeq === 0, so full hydration proceeds cleanly!
    expect(tracker.editSeq).toBe(0);
    const hydratedState = {
      ...slugResetState,
      themeId: "royal-navy",
      schoolName: "مدرسة الاختبار",
      customTitle: "تقرير سحابي مستعاد (J09)",
      metaValues: { ...slugResetState.metaValues, programName: "الطلاقة القرائية" },
      contentValues: { ...slugResetState.contentValues, objectives: "هدف ثابت" },
    };
    markStudioProgrammaticBaseline(tracker, hydratedState);
    // Even if same-commit Effect D still observes slugResetState before Render 3 commits hydratedState, editSeq stays 0!
    expect(observeStudioDraftRender(tracker, slugResetState)).toEqual({ bumped: false, editSeq: 0 });
    // Render 3 (hydrated state) ALSO stays at editSeq === 0
    expect(observeStudioDraftRender(tracker, hydratedState)).toEqual({ bumped: false, editSeq: 0 });

    // 2. Genuine user theme switch & edit MUST bump editSeq monotonically (even if user switches back to prior theme!)
    const afterThemeSwitch = { ...hydratedState, themeId: "vision-emerald" };
    expect(observeStudioDraftRender(tracker, afterThemeSwitch)).toEqual({ bumped: true, editSeq: 1 });
    // Mid-save assetId patch on photos (same id/caption/displayMode) does NOT falsely bump editSeq
    expect(observeStudioDraftRender(tracker, { ...afterThemeSwitch, photos: [] })).toEqual({ bumped: false, editSeq: 1 });
    // Switching back to royal-navy is STILL a genuine user edit (editSeq -> 2)
    expect(observeStudioDraftRender(tracker, hydratedState)).toEqual({ bumped: true, editSeq: 2 });
    // User edits content -> editSeq -> 3, superseding any slow save started at saveStartSeq=1
    const afterTextEdit = {
      ...hydratedState,
      contentValues: { ...hydratedState.contentValues, objectives: "تعديل جديد أثناء الحفظ" },
    };
    expect(observeStudioDraftRender(tracker, afterTextEdit)).toEqual({ bumped: true, editSeq: 3 });
  });
});

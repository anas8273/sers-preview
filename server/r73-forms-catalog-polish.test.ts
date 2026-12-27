import { afterAll, describe, expect, it } from "vitest";
import { buildOfficialA4PrintHtml } from "../client/src/components/OfficialA4Document";
import {
  evaluateFormThemeCompatibility,
  getOfficialA4Theme,
  getOfficialFormByCode,
  getOfficialFormProfile,
  OFFICIAL_A4_THEMES,
  OFFICIAL_DOCUMENT_FAMILY_SPECS,
  OFFICIAL_FORMS_CATALOG,
  resolveOfficialDocumentIntent,
} from "../shared/official-forms-catalog";
import { closeBrowser, renderHtmlToPdf } from "./pdf-renderer";

// Minimal 1x1 PNG (valid base64) for real 1-page A4 PDF layout proof with photo slots populated
const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function countPdfPagesByCatalog(pdfBuf: Buffer): number {
  const txt = pdfBuf.toString("latin1");
  const pagesMatch = /\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)/.exec(txt);
  if (pagesMatch) return Number(pagesMatch[1]);
  return (txt.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

describe("R7.3-NEW-08: Official Forms Catalog Polish (Neutral Theme, Photo-Coverage Separation, v1.4 p.57 & A57 Fields, NIEPD PDPL Guidance)", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it("renames moe-teal display label to neutral 'أخضر زمردي مدرسي' while preserving theme ID and exact 33x6=198 B3 matrix (195 exportable + 3 guarded refusals)", () => {
    const moeTeal = getOfficialA4Theme("moe-teal");
    expect(moeTeal.id).toBe("moe-teal");
    expect(moeTeal.label).toBe("أخضر زمردي مدرسي");

    for (const theme of OFFICIAL_A4_THEMES) {
      expect(theme.label).not.toContain("أخضر وزارة التعليم");
    }

    expect(OFFICIAL_FORMS_CATALOG).toHaveLength(33);
    expect(OFFICIAL_A4_THEMES).toHaveLength(6);

    const refusals: string[] = [];
    let exportableCount = 0;
    for (const form of OFFICIAL_FORMS_CATALOG) {
      const profile = getOfficialFormProfile(form);
      if (profile.incompatibilityReasonAr) {
        expect(profile.incompatibilityReasonAr).not.toContain("أخضر وزارة التعليم");
        expect(profile.incompatibilityReasonAr).toContain("أخضر زمردي مدرسي");
      }
      for (const theme of OFFICIAL_A4_THEMES) {
        const res = evaluateFormThemeCompatibility(form, theme.id);
        if (res.guardedRefusal) {
          refusals.push(`${form.code}:${theme.id}`);
          expect(res.reasonAr).toContain("أخضر زمردي مدرسي");
        } else if (res.allowed) {
          exportableCount += 1;
        }
      }
    }

    expect(exportableCount).toBe(195);
    expect(refusals.sort()).toEqual([
      "MOE-ADM-03:modern-violet",
      "MOE-LTR-01:modern-violet",
      "MOE-LTR-02:modern-violet",
    ]);
    expect(exportableCount + refusals.length).toBe(198);
  });

  it("separates 4-field photo-coverage forms (MOE-RPT-02/03/04) cleanly from the 15-field activity_implementation_card intent", () => {
    const photoSpec = OFFICIAL_DOCUMENT_FAMILY_SPECS.photo_coverage_evidence;
    const actCardSpec = OFFICIAL_DOCUMENT_FAMILY_SPECS.activity_implementation_card;

    expect(photoSpec.canonicalFormCodes).toEqual(["MOE-RPT-02", "MOE-RPT-03", "MOE-RPT-04"]);
    expect(photoSpec.distinctFromIntents).toContain("activity_implementation_card");

    expect(actCardSpec.canonicalFormCodes).toEqual(["MOE-RPT-01"]);
    expect(actCardSpec.canonicalFormCodes).not.toContain("MOE-RPT-02");
    expect(actCardSpec.canonicalFormCodes).not.toContain("MOE-RPT-03");
    expect(actCardSpec.canonicalFormCodes).not.toContain("MOE-RPT-04");
    expect(actCardSpec.distinctFromIntents).toContain("photo_coverage_evidence");

    for (const code of ["MOE-RPT-02", "MOE-RPT-03", "MOE-RPT-04"]) {
      const profile = getOfficialFormProfile(code);
      expect(profile.documentIntent).toBe("photo_coverage_evidence");
      expect(profile.documentIntent).not.toBe("activity_implementation_card");
    }

    const resolvedPhoto = resolveOfficialDocumentIntent("تغطية فعالية مصورة 4 صور");
    expect(resolvedPhoto.intent).toBe("photo_coverage_evidence");
    expect(resolvedPhoto.suggestedFormCodes).toEqual(["MOE-RPT-02", "MOE-RPT-03", "MOE-RPT-04"]);

    const resolvedAppendix = resolveOfficialDocumentIntent("ملحق شواهد مصورة للمعيار الثالث");
    expect(resolvedAppendix.intent).toBe("photo_coverage_evidence");

    const resolvedCard = resolveOfficialDocumentIntent("بطاقة تنفيذ نشاط مدرسي");
    expect(resolvedCard.intent).toBe("activity_implementation_card");
    expect(resolvedCard.suggestedFormCodes).toEqual(["MOE-RPT-01"]);
  });

  it("adds optional v1.4 p.57 fields (الرقم / المشفوعات) to MOE-LTR-01/02 and optional A57 lab kit fields (requiredGroups / usableKits) to MOE-SPC-01 and renders all 3 on ONE single A4 PDF page", async () => {
    const ltr01 = getOfficialFormByCode("MOE-LTR-01")!;
    const ltr02 = getOfficialFormByCode("MOE-LTR-02")!;
    const spc01 = getOfficialFormByCode("MOE-SPC-01")!;

    for (const ltr of [ltr01, ltr02]) {
      const keys = ltr.metaFields.map(f => f.key);
      expect(keys).toContain("letterNo");
      expect(keys).toContain("attachments");
      const letterNoField = ltr.metaFields.find(f => f.key === "letterNo")!;
      const attachmentsField = ltr.metaFields.find(f => f.key === "attachments")!;
      expect(letterNoField.label).toContain("الرقم");
      expect(attachmentsField.label).toContain("المشفوعات");

      const profile = getOfficialFormProfile(ltr);
      expect(profile.requiredVsOptionalSource.optionalMetaKeys).toContain("letterNo");
      expect(profile.requiredVsOptionalSource.optionalMetaKeys).toContain("attachments");
      expect(profile.requiredVsOptionalSource.requiredMetaKeys).not.toContain("letterNo");
      expect(profile.requiredVsOptionalSource.requiredMetaKeys).not.toContain("attachments");
    }

    const spcKeys = spc01.metaFields.map(f => f.key);
    expect(spcKeys).toContain("requiredGroups");
    expect(spcKeys).toContain("usableKits");
    const spcProfile = getOfficialFormProfile(spc01);
    expect(spcProfile.requiredVsOptionalSource.optionalMetaKeys).toContain("requiredGroups");
    expect(spcProfile.requiredVsOptionalSource.optionalMetaKeys).toContain("usableKits");
    expect(spcProfile.requiredVsOptionalSource.requiredMetaKeys).not.toContain("requiredGroups");
    expect(spcProfile.requiredVsOptionalSource.requiredMetaKeys).not.toContain("usableKits");

    // Verify 1-page A4 PDF rendering with all new optional fields populated (and 2 photos on MOE-SPC-01)
    const ltr01Html = buildOfficialA4PrintHtml(
      {
        form: ltr01,
        themeId: "moe-teal",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة الابتكار",
        hijriDate: "1448/05/12 هـ",
        academicTerm: "الفصل الدراسي الأول",
        metaValues: {
          recipientName: "أ. سارة العتيبي",
          recipientRole: "معلمة العلوم",
          occasion: "التميّز في الأنشطة العملية",
          date: "1448/05/12 هـ",
          letterNo: "48/215",
          attachments: "شهادة تقدير مرفقة",
        },
        contentValues: {
          letterBody: "تتقدم إدارة المدرسة بخالص الشكر وعظيم التقدير لجهودكم المتميزة في تفعيل المختبر المدرسي.",
        },
        photos: [],
        qrUrl: "",
        qrLabel: "",
        signers: [{ roleTitle: "مدير المدرسة", name: "أ. فهد القحطاني" }],
        showMinistryLogo: false,
      },
      "",
    );
    expect(ltr01Html).toContain("48/215");
    expect(ltr01Html).toContain("شهادة تقدير مرفقة");

    const ltr02Html = buildOfficialA4PrintHtml(
      {
        form: ltr02,
        themeId: "royal-navy",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة الابتكار",
        hijriDate: "1448/05/12 هـ",
        academicTerm: "الفصل الدراسي الأول",
        metaValues: {
          guardianName: "المكرم ولي أمر الطالب",
          studentLabel: "طالب الصف الخامس — أ",
          subject: "إشعار تميّز وتعاون أسري",
          date: "1448/05/12 هـ",
          letterNo: "48/216",
          attachments: "خطة إثرائية مرفقة",
        },
        contentValues: {
          message: "نشكر لكم شراكتكم الفاعلة ومتابعتكم المستمرة لتقدم الطالب خلال الفصل الدراسي.",
          guardianReply: "تم الاطلاع مع خالص الشكر لإدارة المدرسة.",
        },
        photos: [],
        qrUrl: "",
        qrLabel: "",
        signers: [
          { roleTitle: "المعلم / الموجه", name: "أ. خالد" },
          { roleTitle: "مدير المدرسة", name: "أ. فهد" },
        ],
        showMinistryLogo: false,
      },
      "",
    );
    expect(ltr02Html).toContain("48/216");
    expect(ltr02Html).toContain("خطة إثرائية مرفقة");

    const spc01Html = buildOfficialA4PrintHtml(
      {
        form: spc01,
        themeId: "national-gold",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة الابتكار",
        hijriDate: "1448/05/12 هـ",
        academicTerm: "الفصل الدراسي الأول",
        metaValues: {
          labName: "مختبر العلوم 1",
          experimentTitle: "الكشف عن الأحماض والقواعد",
          teacherAndGrade: "أ. نورة الدوسري — الثاني المتوسط",
          date: "1448/05/12 هـ",
          requiredGroups: "6 مجموعات",
          usableKits: "6 أطقم صالحة",
        },
        contentValues: {
          materials: "أنابيب اختبار، كواشف قياسية، ورق تباع الشمس — تم التحقق من اكتمال الأطقم.",
          safetyNotes: "التزام كامل بإجراءات السلامة والنظارات الواقية.",
        },
        photos: [
          { id: "lab-1", dataUrl: TINY_PNG_DATA_URL, caption: "تجهيز أطقم المجموعات" },
          { id: "lab-2", dataUrl: TINY_PNG_DATA_URL, caption: "إجراءات السلامة المخبرية" },
        ],
        qrUrl: "",
        qrLabel: "",
        signers: [
          { roleTitle: "محضّر المختبر", name: "أ. سعد" },
          { roleTitle: "معلم المادة", name: "أ. نورة" },
          { roleTitle: "مدير المدرسة", name: "أ. فهد" },
        ],
        showMinistryLogo: false,
      },
      "",
    );
    expect(spc01Html).toContain("6 مجموعات");
    expect(spc01Html).toContain("6 أطقم صالحة");

    for (const [label, html] of [
      ["MOE-LTR-01", ltr01Html],
      ["MOE-LTR-02", ltr02Html],
      ["MOE-SPC-01", spc01Html],
    ] as const) {
      const pdfBuf = await renderHtmlToPdf(html, {
        format: "A4",
        printBackground: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
        embedOnlyFonts: true,
      });
      expect(pdfBuf.subarray(0, 5).toString("ascii"), `${label} PDF header`).toBe("%PDF-");
      expect(countPdfPagesByCatalog(pdfBuf), `${label} must remain 1 single A4 page`).toBe(1);
    }
  }, 60_000);

  it("provides honest compatibility metadata and PDPL-safe guidance for NIEPD families (canonicalFormCodes: [], zero false official NIEPD claim)", () => {
    const lessonSpec = OFFICIAL_DOCUMENT_FAMILY_SPECS.niepd_pd_lesson_report;
    const attendSpec = OFFICIAL_DOCUMENT_FAMILY_SPECS.niepd_pd_activity_attendance_card;

    for (const spec of [lessonSpec, attendSpec]) {
      expect(spec.canonicalFormCodes).toEqual([]);
      expect(spec.compatibility).toBeDefined();
      expect(spec.compatibility!.availabilityStatus).toBe("external_issuer_guidance_only");
      expect(spec.compatibility!.isOfficialIssuerTemplateBundled).toBe(false);
      expect(spec.compatibility!.issuerNameAr).toContain("NIEPD");
      expect(spec.compatibility!.pdplSafeGuidanceAr).toContain("PDPL");
      expect(spec.compatibility!.pdplSafeGuidanceAr).toContain("السجل المدني");
      expect(spec.compatibility!.disallowedPersonalDataAr?.length).toBeGreaterThanOrEqual(2);
    }

    const resLesson = resolveOfficialDocumentIntent("تقرير درس تطبيقي نموذج 4");
    expect(resLesson.intent).toBe("niepd_pd_lesson_report");
    expect(resLesson.suggestedFormCodes).toEqual([]);
    expect(resLesson.compatibility?.availabilityStatus).toBe("external_issuer_guidance_only");
    expect(resLesson.compatibility?.isOfficialIssuerTemplateBundled).toBe(false);
    expect(resLesson.compatibility?.suggestedWorkaroundFormCode).toBe("MOE-TCH-02");
    expect(resLesson.guidanceNoticeAr).toContain("PDPL");

    const resAttend = resolveOfficialDocumentIntent("بطاقة اعتماد حضور نشاط نموذج 6-2");
    expect(resAttend.intent).toBe("niepd_pd_activity_attendance_card");
    expect(resAttend.suggestedFormCodes).toEqual([]);
    expect(resAttend.compatibility?.availabilityStatus).toBe("external_issuer_guidance_only");
    expect(resAttend.compatibility?.isOfficialIssuerTemplateBundled).toBe(false);
    expect(resAttend.compatibility?.suggestedWorkaroundFormCode).toBe("MOE-TCH-07");
    expect(resAttend.guidanceNoticeAr).toContain("PDPL");
  });
});

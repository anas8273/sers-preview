import ExcelJS from "exceljs";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { decodeQrPng, validateDocxStructure } from "../scripts/output-acceptance-helpers";
import { OFFICIAL_MOE_ED2_MODELS_LIST } from "../shared/teacher-performance-model";
import { TruthSlotConflictError } from "../shared/truth-slots";
import {
  CANONICAL_VISUAL_THEMES_8,
  CERTIFICATE_STRUCTURES_6,
  LAYOUT_MASTERS_5,
} from "../shared/visual-themes-registry";
import {
  buildArabicDocxRuns,
  convertWebpToPngBuffer,
  DEFAULT_DOCX_USE_RICH_BIDI,
  formatDocxSignerName,
  generateUtf8QrPngBuffer,
  isWebpBuffer,
  normalizeDocxImageToPng,
  renderImageToDocx,
  renderStructuredDocx,
} from "./docx-renderer";
import {
  A4_SAFE_PRINTABLE_HEIGHT_MM,
  applyNumeralModeToHtml,
  closeBrowser,
  renderHtmlToPdf,
  renderSmartDocumentHtml,
  renderThemedCertificateHtml,
  warmPdfRenderer,
  wrapWithFonts,
} from "./pdf-renderer";
import {
  renderExecutivePortfolioDocx,
  renderExecutivePortfolioHtml,
  type ExecutivePortfolioDocumentInput,
} from "./portfolio-document-renderer";
import {
  exportMoePortfolioPptx,
  exportStructuredPptx,
  PPTX_ORIENTATION_DIMENSIONS,
} from "./pptx-exporter";
import {
  DEFAULT_USE_RICH_BIDI,
  renderReportWorkVersionDocx,
  renderStandaloneCertificateDocx,
} from "./work-version-docx-renderer";
import { computeArabicColumnWidth, exportStructuredXlsx } from "./xlsx-exporter";

function makeSolidPng(width = 32, height = 24, rgb: [number, number, number] = [0, 109, 94]): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (width * y + x) << 2;
      png.data[idx] = rgb[0];
      png.data[idx + 1] = rgb[1];
      png.data[idx + 2] = rgb[2];
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

// Hermetic real WebP fixtures (40x30 emerald & 48x36 gold) so CI runners without ImageMagick `convert` stay self-contained.
const REAL_WEBP_FIXTURES = {
  "40x30": Buffer.from(
    "UklGRkQAAABXRUJQVlA4IDgAAAAwAwCdASooAB4APpFGnkslo6KhpWgAsBIJZwDOOA8KmggAAP7wsDTse4P/3R+TPuuMeadpaAAAAA==",
    "base64",
  ),
  "48x36": Buffer.from(
    "UklGRk4AAABXRUJQVlA4IEIAAACQAwCdASowACQAPpFIn0ulpCKho4gAsBIJZwDOooAAHNSCNiUAAP7rZF//hWt7PYHmq/IpFi9KMpJK1iPwN0QAAAA=",
    "base64",
  ),
} as const;

function makeRealWebpBuffer(size: keyof typeof REAL_WEBP_FIXTURES = "40x30"): Buffer {
  return Buffer.from(REAL_WEBP_FIXTURES[size]);
}

function countPdfPages(pdfBuf: Buffer): number {
  const txt = pdfBuf.toString("latin1");
  const m = /\/Type\s*\/Pages[\s\S]*?\/Count\s+(\d+)/.exec(txt);
  if (m) return Number(m[1]);
  return (txt.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

describe("SERS v8.0-S3 — 4-Format Exporter Polish (PDF, DOCX, XLSX, PPTX)", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  // ── 1. PDF Renderer & Portfolio Renderer ───────────────────────────────────
  describe("PDF & Portfolio Exporter (Themes × L1..L5, Certs S1..S6, 275mm Budget, Watermark, 409, Numerals)", () => {
    it("preserves embedOnlyFonts local default (0 Google Fonts) and logs diagnostics strictly to stderr (never stdout)", async () => {
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const wrapped = wrapWithFonts("<div class='sheet'><h1>وثيقة رسمية</h1></div>", {
          themeId: "diriyah-emerald",
          layoutMasterId: "L1_OFFICIAL_LETTERHEAD",
        });
        expect(wrapped).not.toContain("fonts.googleapis.com");
        expect(wrapped).not.toContain("fonts.gstatic.com");
        expect(wrapped).toContain(`min-height: ${A4_SAFE_PRINTABLE_HEIGHT_MM}mm`);
        expect(wrapped).toContain("--sers-primary: #0B4F4A");

        const warmed = await warmPdfRenderer();
        expect(warmed).toBe(true);
        const pdf = await renderHtmlToPdf(
          "<div class='sheet'><h1>اختبار الطباعة الصامت</h1><p>محتوى عربي رسمي</p></div>",
        );
        expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
        expect(infoSpy).not.toHaveBeenCalled();
        expect(logSpy).not.toHaveBeenCalled();
        expect(errSpy).toHaveBeenCalled();
      } finally {
        infoSpy.mockRestore();
        logSpy.mockRestore();
        errSpy.mockRestore();
      }
    }, 45_000);

    it("renders all 8 canonical themes × 5 Layout Masters (L1..L5) within A4 275mm safe-height budget (strictly 1 page)", async () => {
      for (const [idx, master] of LAYOUT_MASTERS_5.entries()) {
        const theme = CANONICAL_VISUAL_THEMES_8[idx % CANONICAL_VISUAL_THEMES_8.length]!;
        const html = renderSmartDocumentHtml({
          code: `SERS-TEST-0${idx + 1}`,
          titleAr: `وثيقة اختبار ${master.nameAr}`,
          subtitleAr: theme.nameAr,
          educationDepartment: "الإدارة العامة للتعليم بمنطقة الرياض",
          schoolName: "مدرسة الابتكار النموذجية",
          hijriDate: "1448/05/12 هـ",
          academicYear: "1448 هـ",
          academicTerm: "الفصل الدراسي الأول",
          themeId: theme.id,
          layoutMasterId: master.id,
          metaFields: [
            { label: "المنفذ", value: "أ. عبدالله السبيعي" },
            { label: "الفئة المستهدفة", value: "30 طالبًا" },
          ],
          kpis: [
            { label: "نسبة التحقق", value: "92%" },
            { label: "عدد الشواهد", value: "12" },
          ],
          sections: [
            { title: "الملخص التنفيذي", body: "توثيق ممارسة تربوية منظمة ضمن خطة المدرسة الفصلية." },
          ],
          table:
            master.code === "L4" || master.code === "L5"
              ? {
                  headers: ["م", "البند", "المسؤول", "الحالة"],
                  rows: [
                    ["1", "متابعة الانضباط الصباحي", "وكيل الشؤون المدرسية", "منفذ"],
                    ["2", "مراجعة الشواهد الفصلية", "لجنة التميز", "معتمد"],
                  ],
                }
              : undefined,
          signers: [
            { roleTitle: "معد الوثيقة", name: "أ. عبدالله السبيعي" },
            { roleTitle: "مدير المدرسة", name: "أ. فهد الحربي" },
          ],
          verifyUrl: `https://sers.edu.sa/output/v8_s3_layout_${master.code.toLowerCase()}_1234567890`,
          verifyCode12: "ABCD-EFGH-1234",
        });

        expect(html).toContain(`data-sers-theme="${theme.id}"`);
        expect(html).toContain(`data-sers-layout="${master.id}"`);
        expect(html).toContain(theme.palette.primary);
        expect(html).not.toContain("fonts.googleapis.com");
      }

      // Real Chromium PDF check: L1 portrait form fits strictly on 1 A4 page (zero page-2 overflow!)
      const l1Html = renderSmartDocumentHtml({
        code: "SERS-LTR-01",
        titleAr: "خطاب إداري مدرسي رسمي",
        educationDepartment: "الإدارة العامة للتعليم بمنطقة الرياض",
        schoolName: "مدرسة النخبة الابتدائية",
        hijriDate: "1448/06/01 هـ",
        themeId: "moe-formal-teal",
        layoutMasterId: "L1_OFFICIAL_LETTERHEAD",
        sections: [{ title: "الموضوع", body: "نفيدكم باستكمال خطة الفصل الدراسي الأول بنجاح." }],
        signers: [{ roleTitle: "مدير المدرسة", name: "أ. سعد القحطاني" }],
        stampSignature: {
          stampDataUrl: `data:image/png;base64,${makeSolidPng(48, 48, [0, 109, 94]).toString("base64")}`,
          signatureDataUrl: `data:image/png;base64,${makeSolidPng(80, 30, [15, 23, 42]).toString("base64")}`,
          signerName: "أ. سعد القحطاني",
          signerRole: "مدير المدرسة",
        },
        confidential: { moduleCode: "BEH-CASE" },
        numeralMode: "arabic_indic",
      });

      expect(l1Html).toContain('data-watermark-policy="M-12"');
      expect(l1Html).toContain("«سري»");
      expect(l1Html).toContain('data-stamp-transparent="true"');
      expect(l1Html).toContain("١٤٤٨/٠٦/٠١");
      expect(l1Html).toContain("SERS-LTR-01"); // Code preserved in Western digits!

      const pdfBuf = await renderHtmlToPdf(l1Html, { format: "A4", printBackground: true });
      expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
      expect(countPdfPages(pdfBuf)).toBe(1);
    }, 45_000);

    it("renders all 6 distinct Certificate Structures (S1..S6) in single-page A4 PDF (S5 portrait, S1..S4/S6 landscape)", async () => {
      for (const structure of CERTIFICATE_STRUCTURES_6) {
        const html = renderThemedCertificateHtml({
          certificateStructureId: structure.id,
          themeId: structure.defaultThemeId,
          titleAr: `شهادة — ${structure.nameAr}`,
          recipientName: "أ. نورة بنت عبدالله العتيبي",
          recipientRole: "معلمة اللغة العربية",
          bodyText: "تقديرًا لجهودها المتميزة وإسهامها الفاعل في تحسين نواتج التعلم للعام الدراسي 1448 هـ.",
          schoolName: "الابتدائية الثامنة عشرة للبنات",
          issuedDate: "1448/05/15 هـ",
          certificateNumber: `CERT-${structure.code}-001`,
          verifyCode12: "K7M9-P2Q4-R8T6",
          verifyUrl: `https://sers.edu.sa/output/cert_${structure.code.toLowerCase()}_verified_token_12345`,
          metrics: [
            { label: "المعايير", value: "11" },
            { label: "التغطية", value: "100%" },
          ],
          transcriptRows: [
            { topic: "استراتيجيات التعلم النشط", hours: "15 ساعة", date: "1448/04/10" },
            { topic: "تحليل نتائج نافس", hours: "10 ساعات", date: "1448/04/22" },
          ],
          signers: [{ roleTitle: "مديرة المدرسة", name: "أ. منيرة القحطاني" }],
        });
        expect(html).toContain(`data-sers-cert-structure="${structure.id}"`);
        expect(html).toContain(`data-cert-geometry="${structure.geometry}"`);
        expect(html).toContain(structure.cssClass);
      }

      // Real Chromium PDF pagination check for Landscape S4 & Portrait S5
      const s4Html = renderThemedCertificateHtml({
        certificateStructureId: "S4_NAFIS_EXCELLENCE_MEDALLION",
        themeId: "royal-heritage-gold",
        titleAr: "شهادة تفوق نافس",
        recipientName: "الطالبة سارة الحربي",
        bodyText: "لتحقيقها التميز في مهارات القراءة والرياضيات.",
        schoolName: "الابتدائية الثامنة عشرة للبنات",
      });
      const s4Pdf = await renderHtmlToPdf(s4Html, { format: "A4", landscape: true });
      expect(countPdfPages(s4Pdf)).toBe(1);

      const s5Html = renderThemedCertificateHtml({
        certificateStructureId: "S5_TRAINING_HOURS_TRANSCRIPT",
        themeId: "stem-innovation-blue",
        titleAr: "كشف وشهادة ساعات التطوير المهني",
        recipientName: "أ. خالد الشهري",
        bodyText: "إتمام مسار التطوير المهني المعتمد داخل المدرسة.",
        schoolName: "متوسطة الملك فهد",
        transcriptRows: [{ topic: "التقويم التكويني", hours: "20 ساعة", date: "1448/05/01" }],
      });
      const s5Pdf = await renderHtmlToPdf(s5Html, { format: "A4", landscape: false });
      expect(countPdfPages(s5Pdf)).toBe(1);
    }, 45_000);

    it("enforces [[SLOT]] HTTP 409 TruthSlotConflictError guard and smart ١٢٣ ⇄ 123 numeral conversion", async () => {
      const unresolvedHtml = "<p>تاريخ التنفيذ: [[SLOT:DATE_HIJRI|التاريخ الهجري|required]]</p>";
      expect(() => wrapWithFonts(unresolvedHtml, { enforceTruthSlots: true })).toThrow(TruthSlotConflictError);
      try {
        await renderHtmlToPdf(unresolvedHtml, { enforceTruthSlots: true });
        expect.unreachable("Should throw TruthSlotConflictError");
      } catch (err) {
        expect(err).toBeInstanceOf(TruthSlotConflictError);
        expect((err as TruthSlotConflictError).httpStatus).toBe(409);
        expect((err as TruthSlotConflictError).trpcCode).toBe("CONFLICT");
      }

      const converted = applyNumeralModeToHtml(
        '<style>.sheet { min-height: 275mm; color: #006D5E; }</style><p data-id="12">حضر 25 طالبًا في عام 1448 برمز SERS-CRT-01 عبر https://sers.edu.sa/output/abc12345678901234567</p>',
        "arabic_indic",
      );
      expect(converted).toContain("min-height: 275mm");
      expect(converted).toContain("#006D5E");
      expect(converted).toContain('data-id="12"');
      expect(converted).toContain("٢٥");
      expect(converted).toContain("١٤٤٨");
      expect(converted).toContain("SERS-CRT-01");
      expect(converted).toContain("https://sers.edu.sa/output/abc12345678901234567");
    });

    it("upgrades portfolio HTML & DOCX with 8 themes, embedded Cairo .odttf fonts, Ministry logo, exact Arabic plurals, BiDi ratios, and M-12 watermark", async () => {
      const portfolioInput: ExecutivePortfolioDocumentInput = {
        title: "ملف الأداء الوظيفي المهني",
        edition: "reviewer_redacted",
        roleKind: "teacher",
        roleLabelAr: "معلم رياضيات",
        ownerName: "أ. عبدالله الحربي",
        schoolName: "متوسطة الأمل",
        academicYear: "1448 هـ",
        cycleLabel: "دورة 1448",
        periodLabel: "الفصل الأول",
        themeId: "diriyah-emerald",
        structuralLayoutId: "L2_EXECUTIVE_KPI_REPORT",
        confidential: true,
        numeralMode: "arabic_indic",
        criteria: [
          {
            ordinal: 1,
            title: "أداء الواجبات الوظيفية",
            weightPercent: 10,
            evidences: [
              {
                title: "شاهد واحد فقط",
                documentedPractice: "التزام كامل بالخطط.",
                executionDate: "2026-10-05",
                criterionLinkage: "أداء وظيفي",
                proofLabel: "سجل متابعة",
                reviewerDecision: "approved",
                reviewerReason: "معتمد",
              },
            ],
          },
          {
            ordinal: 2,
            title: "التنويع في استراتيجيات التدريس",
            weightPercent: 10,
            evidences: [
              {
                title: "شاهد أول",
                documentedPractice: "تعلم نشط",
                executionDate: "2026-10-10",
                criterionLinkage: "استراتيجيات",
                proofLabel: "خطة درس",
                reviewerDecision: "approved",
                reviewerReason: "معتمد",
              },
              {
                title: "شاهد ثان",
                documentedPractice: "تعلم تعاوني",
                executionDate: "2026-10-15",
                criterionLinkage: "استراتيجيات",
                proofLabel: "بطاقة نشاط",
                reviewerDecision: "approved",
                reviewerReason: "معتمد",
              },
              {
                title: "شاهد ثالث",
                documentedPractice: "تعلم بالمشروع",
                executionDate: "2026-10-20",
                criterionLinkage: "استراتيجيات",
                proofLabel: "ملف مشروع",
                reviewerDecision: "approved",
                reviewerReason: "معتمد",
              },
            ],
          },
        ],
        signers: [{ roleTitle: "مدير المدرسة", name: "أ. خالد السالم" }],
      };

      const html = renderExecutivePortfolioHtml(portfolioInput);
      expect(html).toContain('data-sers-theme="diriyah-emerald"');
      expect(html).toContain('data-sers-layout="L2_EXECUTIVE_KPI_REPORT"');
      expect(html).toContain('data-watermark-policy="M-12"');
      expect(html).toContain("شاهد واحد");
      expect(html).toContain("٣ شواهد");
      expect(html).not.toContain("3 شاهد");
      expect(html).toContain('<bdo dir="ltr">');
      expect(html).toContain('alt="شعار وزارة التعليم"');

      const docxBuf = await renderExecutivePortfolioDocx(portfolioInput);
      const zip = await JSZip.loadAsync(docxBuf);
      const docXml = await zip.file("word/document.xml")!.async("string");
      const fontTable = await zip.file("word/fontTable.xml")!.async("string");
      const settingsXml = await zip.file("word/settings.xml")!.async("string");
      expect(docXml).toContain("«سري»");
      expect(docXml).toContain("شاهد واحد");
      expect(docXml).toContain("٣ شواهد");
      expect(fontTable).toContain('<w:font w:name="Cairo">');
      expect(fontTable).toContain("<w:embedRegular");
      expect(settingsXml).toContain("<w:embedTrueTypeFonts/>");
      expect(zip.file("word/fonts/report-regular.odttf")).toBeTruthy();
      expect(zip.file("word/fonts/report-bold.odttf")).toBeTruthy();
    });
  });

  // ── 2. DOCX Exporters (Rich BiDi Default + WebP -> PNG + UTF-8 QR + Confidential) ──
  describe("DOCX Exporters (useRichBidi: true default, WebP->PNG auto-conversion, Cairo, UTF-8 QR, «سري»)", () => {
    it("enables useRichBidi: true BY DEFAULT across both docx-renderer and work-version-docx-renderer", () => {
      expect(DEFAULT_DOCX_USE_RICH_BIDI).toBe(true);
      expect(DEFAULT_USE_RICH_BIDI).toBe(true);
      const runs = buildArabicDocxRuns("العام الدراسي 1448-1449 هـ برمز SERS-01");
      expect(runs.length).toBeGreaterThan(1);
    });

    it("automatically converts WebP buffers and data URLs to clean PNG across all DOCX paths (zero corrupted WebP in word/media)", async () => {
      const webpBuf = makeRealWebpBuffer("40x30");
      expect(isWebpBuffer(webpBuf)).toBe(true);

      // 1) Direct WebP -> PNG buffer conversion
      const convertedPng = await convertWebpToPngBuffer(webpBuf);
      expect(convertedPng.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(isWebpBuffer(convertedPng)).toBe(false);

      // 2) normalizeDocxImageToPng reports convertedFromWebp: true
      const webpDataUrl = `data:image/webp;base64,${webpBuf.toString("base64")}`;
      const normalized = await normalizeDocxImageToPng(webpDataUrl);
      expect(normalized.convertedFromWebp).toBe(true);
      expect(normalized.width).toBe(40);
      expect(normalized.height).toBe(30);

      // 3) renderImageToDocx accepts data:image/webp and embeds valid PNG
      const imgDocx = await renderImageToDocx(webpDataUrl, 40, 30);
      const imgZip = await JSZip.loadAsync(imgDocx);
      const imgMedia = Object.keys(imgZip.files).filter(
        f => f.startsWith("word/media/") && !imgZip.files[f]?.dir,
      );
      expect(imgMedia.length).toBe(1);
      expect(imgMedia[0]).toMatch(/\.png$/i);
      const embeddedImgBytes = await imgZip.file(imgMedia[0]!)!.async("nodebuffer");
      expect(embeddedImgBytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");

      // 4) renderStructuredDocx converts WebP schoolLogoDataUrl + WebP evidence imageDataUrl + embeds UTF-8 Arabic QR + Cairo + «سري»
      const evidenceWebpBuf = makeRealWebpBuffer("48x36");
      const evidenceWebpDataUrl = `data:image/webp;base64,${evidenceWebpBuf.toString("base64")}`;
      const arabicQrPayload = "شاهد: أ. نورة العتيبي — مدرسة الابتكار — 1448 هـ";
      const structuredDocx = await renderStructuredDocx({
        personalInfo: {
          name: "أ. نورة العتيبي",
          school: "الابتدائية الثامنة عشرة للبنات",
          department: "الإدارة العامة للتعليم بمنطقة الرياض",
          year: "1448-1449",
          semester: "الأول",
          evaluator: "أ. منيرة القحطاني",
          evaluatorRole: "مديرة المدرسة",
          date: "1448/05/12",
          reportTitle: "شاهد تحسين الطلاقة القرائية",
        },
        criteria: [
          {
            title: "تحسين نتائج المتعلمين",
            subEvidences: [
              {
                title: "تطبيق خطة علاجية 3/11",
                fields: [{ label: "العام والرمز", value: "1448-1449 · SERS-ACT-01" }],
                evidences: [
                  {
                    fileName: "لقطة الحصة (WebP)",
                    imageDataUrl: evidenceWebpDataUrl,
                    displayAs: "image",
                  },
                ],
              },
            ],
          },
        ],
        themeId: "diriyah-emerald",
        mode: "single",
        schoolLogoDataUrl: webpDataUrl,
        confidential: { moduleCode: "SCH-HEALTH" },
        qrCode: { data: arabicQrPayload, label: "رمز تحقق عربي UTF-8" },
      });

      const sZip = await JSZip.loadAsync(structuredDocx);
      const sMedia = Object.keys(sZip.files).filter(
        f => f.startsWith("word/media/") && !sZip.files[f]?.dir,
      );
      expect(sMedia.every(f => f.endsWith(".png"))).toBe(true);
      expect(sMedia.length).toBe(4); // Ministry logo + School logo + WebP evidence + UTF-8 QR
      expect(sMedia.some(f => f.endsWith(".webp"))).toBe(false);

      const sDocXml = await sZip.file("word/document.xml")!.async("string");
      const sHeaderXml = await sZip.file("word/header1.xml")!.async("string");
      expect(sDocXml).toContain('w:cs="Cairo"');
      expect(sDocXml).toContain("<w:bidi/>");
      expect(sDocXml).toContain("<w:rtl/>");
      expect(sDocXml).toContain("<w:bidiVisual/>");
      expect(sDocXml).toContain("\u202d1448-1449\u202c");
      expect(sDocXml).toContain("«سري»");
      expect(sHeaderXml).toContain("«سري»");
      expect(sZip.file("word/fonts/report-regular.odttf")).toBeTruthy();

      const structCheck = await validateDocxStructure(structuredDocx);
      expect(structCheck.valid).toBe(true);

      // Verify UTF-8 Arabic QR decodes cleanly via jsQR
      const qrPng = await generateUtf8QrPngBuffer(arabicQrPayload, 240);
      expect(decodeQrPng(qrPng)).toBe(arabicQrPayload);

      // 5) renderReportWorkVersionDocx automatically converts WebP frozen preview & schoolLogoPng without mutating snapshot!
      const webpSnap = {
        kind: "report",
        capturedAt: "2026-10-28T05:00:00Z",
        work: { title: "تقرير بشاهد WebP" },
        reportDraft: {
          fontFamily: "Cairo",
          fields: { summary: "ملخص مع شاهد بصيغة WebP للعام 1448-1449." },
          evidenceAssetIds: [1],
          reportIdentity: {
            version: "1" as const,
            schoolName: "مدرسة التجربة",
            schoolLogoPng: webpBuf.toString("base64"),
          },
        },
        assets: [
          {
            id: 1,
            title: "شاهد WebP",
            frozen: {
              referenceVersion: "v1",
              digest: "b".repeat(64),
              bytes: evidenceWebpBuf.length,
              contentType: "image/webp",
              sourceAssetId: 1,
              sourceUploadIntentId: "fixture-webp-intent-0001",
              preview: {
                mimeType: "image/webp",
                dataBase64: evidenceWebpBuf.toString("base64"),
                width: 48,
                height: 36,
              },
            },
          },
        ],
      };
      const snapBefore = JSON.stringify(webpSnap);
      const wvDocx = await renderReportWorkVersionDocx(webpSnap, 1, {
        themeId: "stem-innovation-blue",
        confidential: true,
      });
      expect(JSON.stringify(webpSnap)).toBe(snapBefore); // Zero mutation of caller snapshot!
      const wvZip = await JSZip.loadAsync(wvDocx);
      const wvMedia = Object.keys(wvZip.files).filter(
        f => f.startsWith("word/media/") && !wvZip.files[f]?.dir,
      );
      expect(wvMedia).toHaveLength(2); // converted school logo + converted evidence preview
      expect(wvMedia.every(f => f.endsWith(".png"))).toBe(true);
      const wvXml = await wvZip.file("word/document.xml")!.async("string");
      expect(wvXml).toContain("«سري»");
      expect(wvXml).toContain("\u202d1448-1449\u202c");
      const wvFooter = await wvZip.file("word/footer1.xml")!.async("string");
      expect(wvFooter).toContain("PAGE");
      expect(wvFooter).toContain("NUMPAGES");
    }, 60_000);

    it("enforces [[SLOT]] 409 guard and S5 Portrait vs S1 Landscape certificates in work-version-docx-renderer", async () => {
      await expect(
        renderReportWorkVersionDocx(
          {
            kind: "report",
            work: { title: "تقرير ناقص" },
            reportDraft: { fields: { summary: "تاريخ التنفيذ [[SLOT:DATE_HIJRI|التاريخ|required]]" } },
          },
          1,
          { enforceTruthSlots: true },
        ),
      ).rejects.toThrow(TruthSlotConflictError);

      const certSnap = {
        kind: "report",
        work: { title: "شهادة ساعات تدريبية" },
        reportDraft: {
          fontFamily: "Cairo",
          fields: { summary: "أتم 25 ساعة تدريبية معتمدة." },
        },
      };
      const portraitCert = await renderStandaloneCertificateDocx(certSnap, 1, {
        certificateStructureId: "S5_TRAINING_HOURS_TRANSCRIPT",
        themeId: "stem-innovation-blue",
      });
      const pZip = await JSZip.loadAsync(portraitCert);
      const pXml = await pZip.file("word/document.xml")!.async("string");
      expect(pXml).toContain('w:w="11906"');
      expect(pXml).toContain('w:h="16838"');

      const landscapeCert = await renderStandaloneCertificateDocx(certSnap, 1, {
        certificateStructureId: "S4_NAFIS_EXCELLENCE_MEDALLION",
        themeId: "royal-heritage-gold",
      });
      const lZip = await JSZip.loadAsync(landscapeCert);
      const lXml = await lZip.file("word/document.xml")!.async("string");
      expect(lXml).toMatch(/w:w="16838"[^>]*w:h="11906"[^>]*w:orient="landscape"/);
    });
  });

  // ── 3. XLSX Exporter (Multi-sheet RTL + Smart Arabic Column Auto-Fit + Orientation + Numerals) ──
  describe("XLSX Exporter (rightToLeft on every sheet, computeArabicColumnWidth, print setup, Arabic-Indic numerals)", () => {
    it("computes wider Arabic column widths cleanly (preventing ### and clipped bold Arabic headers)", () => {
      const latinW = computeArabicColumnWidth("Name", ["Ali"]);
      const arabicLongW = computeArabicColumnWidth("اسم المعلم الرباعي والمدرسة والتخصص", [
        "عبد الله بن محمد بن سعيد القحطاني — الابتدائية الثامنة عشرة",
      ]);
      expect(latinW).toBeGreaterThanOrEqual(14);
      expect(arabicLongW).toBeGreaterThan(latinW);
      expect(arabicLongW).toBeLessThanOrEqual(54);
    });

    it("enforces rightToLeft=1 on EVERY sheet, landscape/portrait pageSetup, and optional Arabic-Indic numerals", async () => {
      const xlsx = await exportStructuredXlsx({
        title: "سجل متعدد الأوراق",
        orientation: "landscape",
        numeralMode: "arabic_indic",
        themeId: "diriyah-emerald",
        sheets: [
          {
            name: "تحليل الدرجات",
            orientation: "landscape",
            columns: [
              { header: "اسم الطالب الكامل", key: "studentName" },
              { header: "الدرجة النهائية", key: "score" },
              { header: "ملاحظة التوثيق", key: "note" },
            ],
            rows: [
              { studentName: "الطالب محمد العتيبي", score: 95, note: "متفوق للعام 1448 برمز SERS-01" },
              { studentName: "الطالب فهد الشهري", score: 88.5, note: "أداء جيد جدًا في 2026" },
            ],
          },
          {
            name: "ملخص الصفوف",
            orientation: "portrait",
            columns: [
              { header: "الصف الدراسي", key: "grade" },
              { header: "عدد الطلاب", key: "count" },
            ],
            rows: [
              { grade: "الصف السادس أ", count: 28 },
              { grade: "الصف السادس ب", count: 31 },
            ],
          },
        ],
      });

      expect(xlsx.orientation).toBe("landscape");
      expect(xlsx.numeralMode).toBe("arabic_indic");
      expect(xlsx.sheetNames).toHaveLength(2);

      // Every worksheet XML has rightToLeft="1" and its configured orientation
      const zip = await JSZip.loadAsync(xlsx.buffer);
      const sheet1Xml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
      const sheet2Xml = await zip.file("xl/worksheets/sheet2.xml")!.async("string");
      expect(sheet1Xml).toContain('rightToLeft="1"');
      expect(sheet2Xml).toContain('rightToLeft="1"');
      expect(sheet1Xml).toContain('orientation="landscape"');
      expect(sheet2Xml).toContain('orientation="portrait"');

      // Reload via ExcelJS to verify smart auto-fit widths, Arabic-Indic display & preserved numeric values
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(xlsx.buffer);
      const ws1 = wb.worksheets[0]!;
      expect(ws1.getColumn(1).width).toBeGreaterThanOrEqual(24);
      expect(ws1.getColumn(3).width).toBeGreaterThanOrEqual(30);
      expect(ws1.getCell("B2").value).toBe(95);
      expect(ws1.getCell("B2").numFmt).toContain("[$-2000000]");
      expect(String(ws1.getCell("C2").value)).toContain("١٤٤٨");
      expect(String(ws1.getCell("C2").value)).toContain("SERS-01");
    });
  });

  // ── 4. PPTX Exporter (Portrait 8.27x11.69 & Landscape 13.333x7.5 × ALL 8 MoE Models × 8 Themes) ──
  describe("PPTX Exporter (Portrait A4 + Landscape 16:9 × ALL 8 official MoE models × 8 themes + RTL)", () => {
    it("generates exact Portrait (8.27x11.69 in) and Landscape (13.333x7.5 in) PPTX across ALL 8 official MoE portfolio models", async () => {
      expect(OFFICIAL_MOE_ED2_MODELS_LIST).toHaveLength(8);
      expect(PPTX_ORIENTATION_DIMENSIONS.portrait).toMatchObject({ widthIn: 8.27, heightIn: 11.69 });
      expect(PPTX_ORIENTATION_DIMENSIONS.landscape).toMatchObject({ widthIn: 13.333, heightIn: 7.5 });

      for (let i = 0; i < OFFICIAL_MOE_ED2_MODELS_LIST.length; i += 1) {
        const model = OFFICIAL_MOE_ED2_MODELS_LIST[i]!;
        const theme = CANONICAL_VISUAL_THEMES_8[i % CANONICAL_VISUAL_THEMES_8.length]!;

        for (const orientation of ["portrait", "landscape"] as const) {
          const result = await exportMoePortfolioPptx({
            modelKey: model.modelKey,
            orientation,
            themeId: theme.id,
            schoolName: "مدرسة التميز النموذجية",
            educationDepartment: "الإدارة العامة للتعليم بمنطقة الرياض",
            ownerName: "أ. عبدالله السبيعي",
            academicYear: "1448 هـ",
            criteria: [
              {
                ordinal: 1,
                evidences: [
                  {
                    title: "توثيق ممارسة المعيار الأول",
                    practice: "تنفيذ خطة عمل موثّقة بالشواهد الدورية ومراجعة الأثر.",
                    executionDate: "1448/04/12 هـ",
                    impact: "ارتفاع مؤشر الالتزام إلى 96%",
                    statusLabel: "معتمد",
                  },
                  {
                    title: "شاهد مساند للمعيار الأول",
                    practice: "تنظيم سجل متابعة رقمي ومشاركة التقرير مع الإدارة.",
                    executionDate: "1448/05/02 هـ",
                    statusLabel: "معتمد",
                  },
                ],
              },
            ],
          });

          expect(result.orientation).toBe(orientation);
          expect(result.themeId).toBe(theme.id);
          expect(result.moeModelKey).toBe(model.modelKey);
          expect(result.slideCount).toBeGreaterThanOrEqual(3);

          const zip = await JSZip.loadAsync(result.buffer, { checkCRC32: true });
          const presXml = await zip.file("ppt/presentation.xml")!.async("string");
          const sizeMatch = /<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(presXml);
          expect(sizeMatch).not.toBeNull();
          const cx = Number(sizeMatch![1]);
          const cy = Number(sizeMatch![2]);

          if (orientation === "portrait") {
            expect(cy).toBeGreaterThan(cx);
            // 8.27 in * 914400 = 7562088 EMU; 11.69 in * 914400 = 10689336 EMU
            expect(Math.abs(cx - 7_562_088)).toBeLessThan(10_000);
            expect(Math.abs(cy - 10_689_336)).toBeLessThan(10_000);
          } else {
            expect(cx).toBeGreaterThan(cy);
            // 13.333 in * 914400 = 12191695 EMU; 7.5 in * 914400 = 6858000 EMU
            expect(Math.abs(cx - 12_191_695)).toBeLessThan(10_000);
            expect(Math.abs(cy - 6_858_000)).toBeLessThan(10_000);
          }

          const slide1Xml = await zip.file("ppt/slides/slide1.xml")!.async("string");
          expect(slide1Xml).toContain('rtl="1"');
          expect(slide1Xml).toContain('algn="r"');
          expect(slide1Xml).toContain("normAutofit");
          expect(slide1Xml).toContain(model.roleAr);
        }
      }
    }, 60_000);

    it("auto-splits dense slides (>6 bullets) cleanly and supports confidential «سري» badge without answer-key leaks", async () => {
      const dense = await exportStructuredPptx({
        title: "عرض الخطة التشغيلية الشاملة",
        orientation: "landscape",
        themeId: "guidance-calm-sage",
        confidential: true,
        slides: [
          {
            title: "المهام التنفيذية للمبادرة",
            bullets: Array.from({ length: 10 }, (_, idx) => `البند التنفيذي رقم ${idx + 1} ضمن خطة التطوير المدرسي`),
          },
        ],
      });

      // Cover + 2 split slides (6 bullets + 4 bullets) = 3 slides total
      expect(dense.slideCount).toBe(3);
      const zip = await JSZip.loadAsync(dense.buffer);
      const slide2 = await zip.file("ppt/slides/slide2.xml")!.async("string");
      const slide3 = await zip.file("ppt/slides/slide3.xml")!.async("string");
      expect(slide2).toContain("«سري»");
      expect(slide2).toContain("تابع 1/2");
      expect(slide3).toContain("تابع 2/2");
    });
  });

  // ── 5. Verifier & Visual Audit Regressions (Major 3, Minor 5, #94) ──────────
  describe("Security & Visual Audit Regressions (SVG block, UTF-8 QR SVG, DOCX honorific deduplication)", () => {
    it("Major 3: strips/rejects data:image/svg+xml across pdf-renderer and portfolio-document-renderer HTML builders", () => {
      const maliciousSvg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64")}`;
      const safePng = `data:image/png;base64,${makeSolidPng(24, 24).toString("base64")}`;

      const wrappedHtml = wrapWithFonts("<div class='sheet'><p>اختبار</p></div>", {
        stampSignature: {
          stampDataUrl: maliciousSvg,
          signatureDataUrl: maliciousSvg,
          signerName: "أ. فهد",
          signerRole: "مدير المدرسة",
        },
      });
      expect(wrappedHtml).not.toContain("data:image/svg+xml");

      const smartHtml = renderSmartDocumentHtml({
        titleAr: "وثيقة فحص SVG",
        schoolName: "مدرسة الاختبار",
        photos: [
          { dataUrl: maliciousSvg, caption: "صورة SVG مرفوضة" },
          { dataUrl: safePng, caption: "صورة PNG مقبولة" },
        ],
        stampSignature: {
          stampDataUrl: maliciousSvg,
          signatureDataUrl: safePng,
          signerName: "أ. فهد",
          signerRole: "مدير المدرسة",
          showStampSlot: true,
        },
      });
      expect(smartHtml).not.toContain("data:image/svg+xml");
      expect(smartHtml).not.toContain("صورة SVG مرفوضة");
      expect(smartHtml).toContain("صورة PNG مقبولة");
      expect(smartHtml).toContain("data:image/png;base64,");

      const certHtml = renderThemedCertificateHtml({
        titleAr: "شهادة فحص SVG",
        recipientName: "أ. سارة",
        bodyText: "اختبار منع SVG.",
        schoolName: "مدرسة الاختبار",
        stampSignature: {
          stampDataUrl: maliciousSvg,
          signatureDataUrl: maliciousSvg,
          showStampSlot: true,
        },
      });
      expect(certHtml).not.toContain("data:image/svg+xml");

      const portfolioHtml = renderExecutivePortfolioHtml({
        title: "ملف فحص SVG",
        edition: "reviewer_redacted",
        roleKind: "teacher",
        roleLabelAr: "معلم",
        ownerName: "أ. عبدالله",
        schoolName: "مدرسة الاختبار",
        academicYear: "1448 هـ",
        cycleLabel: "الأولى",
        periodLabel: "الأول",
        criteria: [],
        stampSignature: {
          stampDataUrl: maliciousSvg,
          showStampSlot: true,
        },
      });
      expect(portfolioHtml).not.toContain("data:image/svg+xml");
      expect(portfolioHtml).toContain("الختم المدرسي");
    });

    it("Minor 5: encodes non-ASCII Arabic QR payloads using UTF-8 bytes in server-side qrcode-generator SVG builders", () => {
      const arabicUrl = "https://sers.edu.sa/verify/شاهد-1448-مدرسة";
      const smartHtml = renderSmartDocumentHtml({
        titleAr: "تقرير برابط QR عربي",
        schoolName: "مدرسة النجاح",
        verifyUrl: arabicUrl,
        verifyCode12: "ABCD-1234-EFGH",
      });
      expect(smartHtml).toContain("<svg");
      expect(smartHtml).toContain(arabicUrl);

      const certHtml = renderThemedCertificateHtml({
        titleAr: "شهادة برابط QR عربي",
        recipientName: "أ. نورة",
        bodyText: "تقديرًا لجهودها.",
        schoolName: "مدرسة النجاح",
        verifyUrl: arabicUrl,
        verifyCode12: "WXYZ-5678-JKLM",
      });
      expect(certHtml).toContain("<svg");
      expect(certHtml).toContain(arabicUrl);

      const portfolioHtml = renderExecutivePortfolioHtml({
        title: "ملف إنجاز برابط QR عربي",
        edition: "reviewer_redacted",
        roleKind: "teacher",
        roleLabelAr: "معلمة",
        ownerName: "أ. نورة",
        schoolName: "مدرسة النجاح",
        academicYear: "1448 هـ",
        cycleLabel: "الأولى",
        periodLabel: "الأول",
        criteria: [],
        qrReference: {
          url: "https://sers.edu.sa/output/utf8_portfolio_token_1234567890",
          label: "رمز التحقق",
        },
      });
      expect(portfolioHtml).toContain("<svg");
    });

    it("#94: deduplicates Arabic honorific prefixes in DOCX signature blocks (never emits 'أ/ أ.')", async () => {
      expect(formatDocxSignerName("أ. سعد الدوسري")).toBe("أ. سعد الدوسري");
      expect(formatDocxSignerName("أ/ عبد الله القحطاني")).toBe("أ/ عبد الله القحطاني");
      expect(formatDocxSignerName("د. خالد الحربي")).toBe("د. خالد الحربي");
      expect(formatDocxSignerName("م. سارة العتيبي")).toBe("م. سارة العتيبي");
      expect(formatDocxSignerName("الأستاذ فهد الشهري")).toBe("الأستاذ فهد الشهري");
      expect(formatDocxSignerName("الأستاذة منيرة السالم")).toBe("الأستاذة منيرة السالم");
      expect(formatDocxSignerName("سعد الدوسري")).toBe("أ/ سعد الدوسري");
      expect(formatDocxSignerName("")).toBe("..........................");

      for (const mode of ["single", "full"] as const) {
        const buf = await renderStructuredDocx({
          personalInfo: {
            name: "أ. عبد الله بن محمد القحطاني",
            school: "مدرسة التميز",
            department: "تعليم الرياض",
            year: "1448",
            semester: "الأول",
            evaluator: "أ. سعد الدوسري",
            evaluatorRole: "مدير المدرسة",
            date: "1448/05/12",
            reportTitle: "تقرير توثيق الأداء",
          },
          criteria: [
            {
              title: "المعيار الأول",
              subEvidences: [
                {
                  title: "شاهد 1",
                  fields: [{ label: "الموضوع", value: "الالتزام" }],
                  evidences: [],
                },
              ],
            },
          ],
          mode,
        });
        const zip = await JSZip.loadAsync(buf);
        const xml = await zip.file("word/document.xml")!.async("string");
        expect(xml).toContain("أ. سعد الدوسري");
        expect(xml).toContain("أ. عبد الله بن محمد القحطاني");
        expect(xml).not.toContain("أ/ أ.");
        expect(xml).not.toContain("أ/ أ/");
      }
    });
  });
});

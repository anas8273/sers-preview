import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import express from "express";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { afterAll, describe, expect, it } from "vitest";
import { buildOfficialA4PrintHtml } from "../client/src/components/OfficialA4Document";
import {
  evaluateFormThemeCompatibility,
  getOfficialFormByCode,
  OFFICIAL_A4_THEMES,
  OFFICIAL_FORMS_CATALOG,
} from "../shared/official-forms-catalog";
import { closeBrowser, renderHtmlToPdf, wrapWithFonts } from "./pdf-renderer";
import {
  PersistentCriterionShareGrantStore,
  PublicOutputNotFoundError,
} from "./public-output-service";
import { validateTitleOnlyLlmGrounding } from "./report-assistant-service";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "./work-version-report-renderer";
import { registerDocumentExportRoutes, registerImageProxyRoute } from "./_core/index";

function makePng(w: number, h: number): string {
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 20;
    png.data[i + 1] = 130;
    png.data[i + 2] = 115;
    png.data[i + 3] = 255;
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString("base64")}`;
}

function countPdfPagesByCatalog(pdfBuf: Buffer): number {
  const latin = pdfBuf.toString("latin1");
  const m = /\/Type\s*\/Pages\b[\s\S]*?\/Count\s+(\d+)/.exec(latin);
  if (m) return Number(m[1]);
  return (latin.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

describe("R7.2 P4.1–P4.4 Official Forms, Certificates, Portfolio QR, Demo Server & Assistant", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it("P4.3: MOE-RPT-01 with 2 photos + QR + 3 signers renders on ONE single A4 page (NO detached signature page) and wrapWithFonts never double-nests DOCTYPE", async () => {
    const rpt01 = getOfficialFormByCode("MOE-RPT-01")!;
    const photo = makePng(600, 400);
    const html = buildOfficialA4PrintHtml(
      {
        form: rpt01,
        themeId: "moe-teal",
        educationDepartment: "الإدارة العامة للتعليم بمنطقة الرياض",
        schoolName: "مدرسة الابتكار الابتدائية",
        hijriDate: "1448/04/12 هـ",
        academicTerm: "الفصل الدراسي الأول 1448 هـ",
        metaValues: {
          programName: "برنامج القراءة الإثرائية وتنمية الفهم القرائي",
          domain: "ثقافي وعلمي",
          executionDate: "1448/04/10 هـ",
          duration: "أسبوع كامل",
          targetGroup: "طلاب الصفوف العليا (الرابع – السادس)",
          beneficiariesCount: "85 طالبًا",
          location: "مركز مصادر التعلم وقاعات الصفوف",
          executor: "أ. عبدالله السبيعي ورائد النشاط",
        },
        contentValues: {
          objectives:
            "1- تنمية مهارات الفهم القرائي والاستيعاب والتحليل لدى طلاب الصفوف العليا.\n2- تعزيز الدافعية نحو القراءة الحرة وتوظيف مصادر التعلم المدرسية.\n3- إشراك الأسرة في متابعة القراءة المنزلية اليومية.",
          procedures:
            "تم الإعلان المسبق عن البرنامج وتوزيع بطاقات التحدي القرائي، ثم تنفيذ أربع ورش قرائية موجهة داخل مركز مصادر التعلم مع توثيق أعمال الطلاب وتقييمها وفق بطاقة ملاحظة معتمدة.",
          outcomes:
            "تحسّن ملحوظ في طلاقة القراءة ومشاركة 85 طالبًا بانتظام، مع التوصية باستمرار المسابقة شهريًا وتوسيعها لتشمل الصفوف الأولية.",
        },
        photos: [
          { id: "p1", dataUrl: photo, caption: "جانب من تنفيذ ورشة القراءة" },
          { id: "p2", dataUrl: photo, caption: "تكريم الطلاب المشاركين" },
        ],
        qrUrl: "https://sers.edu.sa/output/rpt01_verified_token_1234567890",
        qrLabel: "رابط الشواهد المرفقة",
        signers: [
          { roleTitle: "معد التقرير", name: "أ. عبدالله السبيعي" },
          { roleTitle: "رائد النشاط / المنسق", name: "أ. محمد القحطاني" },
          { roleTitle: "مدير المدرسة", name: "أ. فهد الحربي" },
        ],
        showMinistryLogo: false,
      },
      makePng(120, 120),
    );

    // Clickable URL next to QR
    expect(html).toContain('href="https://sers.edu.sa/output/rpt01_verified_token_1234567890"');
    // wrapWithFonts does NOT double-nest <!DOCTYPE html>
    const wrapped = wrapWithFonts(html, { embedOnlyFonts: true });
    expect((wrapped.match(/<!DOCTYPE html>/gi) ?? []).length).toBe(1);

    const pdfBuf = await renderHtmlToPdf(html, {
      format: "A4",
      printBackground: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
      embedOnlyFonts: true,
    });
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(countPdfPagesByCatalog(pdfBuf)).toBe(1);
  }, 45_000);

  it("NEW-08 + MOE-RPT-02 + 198-pair catalog: blank fields stay empty (no 1447 هـ injection), MOE-RPT-02 distinguishes primary + optional secondary, and exactly 3 guarded refusals exist", () => {
    const rpt01 = getOfficialFormByCode("MOE-RPT-01")!;
    const blankHtml = buildOfficialA4PrintHtml(
      {
        form: rpt01,
        themeId: "moe-teal",
        educationDepartment: "",
        schoolName: "",
        hijriDate: "",
        academicTerm: "",
        metaValues: {},
        contentValues: {},
        photos: [],
        qrUrl: "",
        qrLabel: "",
        signers: [],
        showMinistryLogo: false,
      },
      "",
    );
    expect(blankHtml).not.toContain("1447 هـ");
    expect(blankHtml).not.toContain("الفصل الدراسي الثاني");
    expect(blankHtml).not.toContain("الإدارة العامة للتعليم");
    expect(blankHtml).not.toContain("<div>المدرسة</div>");

    const rpt02 = getOfficialFormByCode("MOE-RPT-02")!;
    expect(rpt02.title).toContain("صورة رئيسية");
    expect(rpt02.title).toContain("مساندة");
    const rpt02Html = buildOfficialA4PrintHtml(
      {
        form: rpt02,
        themeId: "moe-teal",
        educationDepartment: "",
        schoolName: "",
        hijriDate: "",
        academicTerm: "",
        metaValues: {},
        contentValues: {},
        photos: [
          { id: "1", dataUrl: makePng(300, 200), caption: "رئيسية" },
          { id: "2", dataUrl: makePng(300, 200), caption: "ثانوية" },
        ],
        qrUrl: "",
        qrLabel: "",
        signers: [],
        showMinistryLogo: false,
      },
      "",
    );
    expect(rpt02Html).toContain("cols-hero-secondary");
    expect(rpt02Html).toContain("الصورة الرئيسية");
    expect(rpt02Html).toContain("صورة مساندة اختيارية");

    // 33 forms x 6 themes = 198 pairs, exactly 3 guarded refusals
    expect(OFFICIAL_FORMS_CATALOG).toHaveLength(33);
    expect(OFFICIAL_A4_THEMES).toHaveLength(6);
    const refusals: string[] = [];
    for (const form of OFFICIAL_FORMS_CATALOG) {
      for (const theme of OFFICIAL_A4_THEMES) {
        const res = evaluateFormThemeCompatibility(form, theme.id);
        if (res.guardedRefusal) refusals.push(`${form.code}:${theme.id}`);
      }
    }
    expect(refusals.sort()).toEqual([
      "MOE-ADM-03:modern-violet",
      "MOE-LTR-01:modern-violet",
      "MOE-LTR-02:modern-violet",
    ]);
  });

  it("NEW-10 + A47/V11: CERT-BATCH renders 1-page landscape Certificate PDF & DOCX with inline QR + clickable URL, while draft certificate omits QR", async () => {
    const certBatchSnapshot = {
      schemaVersion: 1,
      kind: "module_record" as const,
      moduleCode: "CERT-BATCH",
      moduleTitleAr: "شهادة شكر وتقدير",
      work: { id: 99, title: "شهادة شكر وتقدير — أ. سارة", ownerType: "organization" as const, ownerOrganizationId: 1 },
      reportIdentity: { version: "1", schoolName: "مدرسة الابتكار", reportPreparer: "أ. نورة" },
      sections: [{ title: "شهادة شكر وتقدير", paragraphs: ["تُمنح هذه الشهادة إلى: أ. سارة العتيبي"] }],
      capturedAt: "2026-12-22T10:00:00Z",
      shareReference: {
        url: "https://sers.edu.sa/output/cert_batch_token_1234567890abcdef",
        label: "رمز التحقق المعتمد",
      },
    };

    const issuedHtml = renderReportWorkVersionHtml(certBatchSnapshot, 1);
    expect(issuedHtml).toContain('data-certificate-layout="single-page"');
    expect(issuedHtml).toContain("https://sers.edu.sa/output/cert_batch_token_1234567890abcdef");
    expect(issuedHtml).toContain("certificate-inline-qr");

    const issuedPdf = await renderHtmlToPdf(issuedHtml, {
      format: "A4",
      landscape: true,
      printBackground: true,
      embedOnlyFonts: true,
    });
    expect(countPdfPagesByCatalog(issuedPdf)).toBe(1);

    const issuedDocx = await renderReportWorkVersionDocx(certBatchSnapshot, 1);
    const issuedZip = await JSZip.loadAsync(issuedDocx);
    const issuedXml = await issuedZip.file("word/document.xml")!.async("string");
    expect(issuedXml).toMatch(/<w:pgSz[^>]*w:w="16838"[^>]*w:h="11906"[^>]*w:orient="landscape"/);
    expect(issuedXml).toContain("https://sers.edu.sa/output/cert_batch_token_1234567890abcdef");
    expect(issuedXml).toContain("HYPERLINK");

    // Draft certificate MUST contain ZERO verification QR!
    const draftHtml = renderReportWorkVersionHtml(certBatchSnapshot, 1, {
      certificateMode: true,
      certificateStatus: "draft",
    });
    expect(draftHtml).toContain("certificate-draft-banner");
    expect(draftHtml).not.toContain("certificate-inline-qr");

    const draftDocx = await renderReportWorkVersionDocx(certBatchSnapshot, 1, {
      certificateMode: true,
      certificateStatus: "draft",
    });
    const draftZip = await JSZip.loadAsync(draftDocx);
    const draftXml = await draftZip.file("word/document.xml")!.async("string");
    expect(draftXml).toMatch(/<w:pgSz[^>]*w:w="16838"[^>]*w:h="11906"[^>]*w:orient="landscape"/);
    expect(draftXml).toContain("غير مُصدرة رسميًا ولا تحمل رمز تحقق بعد");
    expect(draftXml).not.toContain("cert_batch_token_1234567890abcdef");
  }, 45_000);

  it("F09 + V13: PersistentCriterionShareGrantStore persists across restarts and revokes Grant 1 independently without breaking Grant 2", () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-crit-grants-"));
    try {
      const storeFile = path.join(tmpDir, "grants.json");
      const storeBefore = new PersistentCriterionShareGrantStore(storeFile);
      const snapshot = {
        kind: "portfolio",
        work: { id: 5, title: "ملف إنجاز معلم" },
        portfolioDraft: { introduction: "ملف إنجاز", entries: [] },
        resolvedReferences: [
          { id: "e1", title: "شاهد المعيار 1", kind: "asset", refId: 10 },
          { id: "e2", title: "شاهد المعيار 2", kind: "asset", refId: 20 },
        ],
      };
      storeBefore.issue({
        grantId: "g-1",
        token: "tok_criterion_one_1234567890",
        workItemId: 5,
        workVersionId: 50,
        versionNumber: 1,
        criterionId: "certificates",
        recipientLabel: "قائد المدرسة",
        rationale: "مراجعة الدورات",
        selectedItemIds: ["e1"],
        snapshot,
        createdAt: "2026-12-22T10:00:00Z",
        expiresAt: null,
      });
      storeBefore.issue({
        grantId: "g-2",
        token: "tok_criterion_two_1234567890",
        workItemId: 5,
        workVersionId: 50,
        versionNumber: 1,
        criterionId: "achievements",
        recipientLabel: "مشرف دعم التميز",
        rationale: "مراجعة الإنجازات",
        selectedItemIds: ["e2"],
        snapshot,
        createdAt: "2026-12-22T10:00:00Z",
        expiresAt: null,
      });

      // Simulate server restart by creating a new store instance pointing to the same file
      const storeAfter = new PersistentCriterionShareGrantStore(storeFile);
      expect(storeAfter.listByWorkItem(5)).toHaveLength(2);
      expect(storeAfter.revoke("tok_criterion_one_1234567890")).toBe(true);

      // Grant 1 denied; Grant 2 still resolves cleanly!
      expect(() => storeAfter.resolve("tok_criterion_one_1234567890")).toThrow(PublicOutputNotFoundError);
      const view2 = storeAfter.resolve("tok_criterion_two_1234567890");
      expect(view2.criterionId).toBe("achievements");
      expect(view2.directoryExposed).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("NEW-07 + NEW-09: image-proxy route guards auth, unknown /api/* returns JSON 404 (never HTML), and LLM grounding rejects fabricated title-only dates/counts/impact", async () => {
    const app = express();
    const fakeAuth = async () => null;
    registerDocumentExportRoutes(app, { authenticate: fakeAuth });
    registerImageProxyRoute(app, { authenticate: fakeAuth });
    app.all("/api/*", (_req, res) => res.status(404).json({ error: "API route not found" }));

    const srv = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (srv.address() as { port: number }).port;
    try {
      const proxyRes = await fetch(`http://127.0.0.1:${port}/api/image-proxy?url=https://example.com/a.png`);
      expect(proxyRes.status).toBe(401);

      const unknownRes = await fetch(`http://127.0.0.1:${port}/api/does-not-exist`);
      expect(unknownRes.status).toBe(404);
      expect(unknownRes.headers.get("content-type")).toContain("application/json");
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }

    // NEW-09 grounding guard on title-only prompt
    expect(validateTitleOnlyLlmGrounding("خطة ورشة القراءة", "تم تنفيذ الورشة بتاريخ 2026-10-12").grounded).toBe(false);
    expect(validateTitleOnlyLlmGrounding("خطة ورشة القراءة", "شارك 45 طالبًا في الورشة").grounded).toBe(false);
    expect(validateTitleOnlyLlmGrounding("خطة ورشة القراءة", "ارتفعت نسبة الإتقان لدى الطلاب").grounded).toBe(false);
    expect(
      validateTitleOnlyLlmGrounding(
        "خطة ورشة القراءة",
        "إطار تنظيمي مقترح لورشة القراءة بانتظار استكمال التاريخ وعدد المشاركين وأداة قياس الأثر.",
      ).grounded,
    ).toBe(true);
  });

  it("R7.2-OBS-01 (P4.4): Redacted portfolio PDF with TOC + signers + QR verification keeps closing group atomic with ZERO lonely QR trailing page", async () => {
    const redactedPortfolioSnapshot = {
      kind: "report",
      work: { title: "ملف الإنجاز المهني المنقّى — أ. سارة العتيبي" },
      capturedAt: "2026-12-23T08:00:00Z",
      redaction: { audience: "recipient" as const },
      shareReference: {
        url: "https://sers.edu.sa/output/portfolio_verified_token_1234567890",
        label: "رمز التحقق المعتمد للملف المنقّى",
      },
      reportDraft: {
        fontFamily: "Cairo",
        layoutMaster: "portfolio-grid" as const,
        reportIdentity: {
          version: "1" as const,
          schoolName: "مدرسة الابتكار الابتدائية — أ",
          reportPreparer: "أ. سارة العتيبي",
          schoolPrincipal: "أ. فهد الحربي",
        },
        fields: {
          summary:
            "ملف إنجاز منقّى للمستلم الخارجي — الهاتف الخاص 0551234567 والبريد secret@private.test محجوبان تلقائيًا.",
          objectives:
            "توثيق معيار تنوع استراتيجيات التدريس بشواهد تنفيذ فعلية مموهة ومعتمدة من قيادة المدرسة.",
          results:
            "تم اعتماد تقرير استراتيجية القراءة الإثرائية وتحسن الإتقان من 6/12 إلى 9/12 (+25 نقطة مئوية).",
        },
        evidenceAssetIds: [],
      },
      assets: [],
    };

    const html = renderReportWorkVersionHtml(redactedPortfolioSnapshot, 1, {
      audience: "recipient",
      redactMarkers: ["0551234567", "secret@private.test"],
    });
    expect(html).not.toContain("0551234567");
    expect(html).not.toContain("secret@private.test");
    expect(html).toContain("report-closing-group");
    expect(html).toContain("break-before: avoid");
    expect(html).toContain("report-share-link");

    const pdfBuf = await renderHtmlToPdf(html, {
      format: "A4",
      printBackground: true,
      embedOnlyFonts: true,
    });
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    // Must stay on ONE balanced A4 page — ZERO orphaned QR-only Page 2!
    expect(countPdfPagesByCatalog(pdfBuf)).toBe(1);
  }, 45_000);
});

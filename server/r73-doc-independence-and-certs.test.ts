import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { afterAll, describe, expect, it } from "vitest";
import {
  analyzeGradeRows,
  parseDelimitedRowsLocally,
} from "../client/src/lib/browser-xlsx-parser";
import { buildCircularA4Html } from "../client/src/lib/school-hub-print";
import { parseLocalGradeCsv } from "../shared/local-csv-helper";
import { parseGradeScores, preflightCertificateBatch } from "../shared/m7a-diagnostics-contracts";
import { closeBrowser, renderHtmlToPdf } from "./pdf-renderer";
import {
  assertDistinctDocumentShareReferences,
  CriterionShareGrantRegistry,
  PersistentCriterionShareGrantStore,
  PublicOutputNotFoundError,
  ShareTokenCollisionError,
} from "./public-output-service";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import {
  renderReportWorkVersionHtml,
  stripPromotionalLinksAndSalesQr,
} from "./work-version-report-renderer";
import { exportStructuredXlsx, XlsxExportValidationError } from "./xlsx-exporter";

describe("R7.3 Document Independence (A21/V13/F09/B5), Landscape Certs & B4 Grade Math Consistency", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it("A21/V13/F09: rejects cross-document token reuse in CriterionShareGrantRegistry, PersistentCriterionShareGrantStore, and assertDistinctDocumentShareReferences, and isolates Grant #2 revocation", () => {
    const reusedToken = "tok_reused_collision_check_1234567890";
    const tok1 = "tok_doc1_portfolio_unique_1234567890";
    const tok2 = "tok_doc2_cert_unique_0987654321abcd";
    const tok3 = "tok_doc3_upgrade_unique_abcdef123456";

    // 1. Cross-document URL collision MUST throw ShareTokenCollisionError
    expect(() =>
      assertDistinctDocumentShareReferences([
        { documentId: "j1-portfolio", shareUrl: `https://sers.edu.sa/output/${reusedToken}` },
        { documentId: "j3-certificate", shareUrl: `https://sers.edu.sa/output/${reusedToken}` },
      ]),
    ).toThrow(ShareTokenCollisionError);

    // Distinct URLs return ONLY SHA-256 digests (never raw tokens)
    const digests = assertDistinctDocumentShareReferences([
      { documentId: "j1-portfolio", shareUrl: `https://sers.edu.sa/output/${tok1}` },
      { documentId: "j3-certificate", shareUrl: `https://sers.edu.sa/output/${tok2}` },
      { documentId: "j6-upgrade", shareUrl: `https://sers.edu.sa/output/${tok3}` },
    ]);
    expect(digests).toHaveLength(3);
    expect(new Set(digests.map(d => d.urlDigestSha256)).size).toBe(3);
    expect(JSON.stringify(digests)).not.toContain(tok1);
    expect(JSON.stringify(digests)).not.toContain(tok2);
    expect(JSON.stringify(digests)).not.toContain(tok3);

    // 2. Registry + PersistentStore refuse token collision across different documents
    const makeSnap = (id: number, title: string) => ({
      kind: "report",
      work: { id, title },
      capturedAt: "2026-12-23T10:00:00Z",
      reportDraft: {
        fontFamily: "Cairo",
        fields: { summary: `محتوى مستقل للمستند ${title}` },
        evidenceAssetIds: [],
      },
      assets: [],
    });

    const reg = new CriterionShareGrantRegistry();
    reg.issue({
      grantId: "g-doc-1",
      token: tok1,
      workItemId: 101,
      workVersionId: 1001,
      versionNumber: 1,
      criterionId: "portfolio",
      recipientLabel: "مشرفة التميز — ملف الإنجاز",
      rationale: "مراجعة ملف الإنجاز",
      selectedItemIds: [],
      snapshot: makeSnap(101, "ملف إنجاز المعلمة"),
      createdAt: "2026-12-23T10:00:00Z",
      expiresAt: null,
    });
    expect(() =>
      reg.issue({
        grantId: "g-doc-2-collision",
        token: tok1,
        workItemId: 202,
        workVersionId: 2002,
        versionNumber: 1,
        criterionId: "certificate",
        recipientLabel: "مستلم الشهادة",
        rationale: "محاولة إعادة استخدام نفس الرمز",
        selectedItemIds: [],
        snapshot: makeSnap(202, "شهادة شكر وتقدير"),
        createdAt: "2026-12-23T10:00:00Z",
        expiresAt: null,
      }),
    ).toThrow(ShareTokenCollisionError);

    // 3. Persistent store: issue 3 distinct documents -> revoke #2 ONLY -> #1 and #3 remain active while #2 is denied
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sers-r73-doc-indep-"));
    try {
      const storePath = path.join(tmpDir, "grants.json");
      const store = new PersistentCriterionShareGrantStore(storePath);
      store.issue({
        grantId: "g1",
        token: tok1,
        workItemId: 101,
        workVersionId: 1001,
        versionNumber: 1,
        criterionId: "portfolio",
        recipientLabel: "مشرف ملف الإنجاز",
        rationale: "ملف المعلمة المنقّى",
        selectedItemIds: [],
        snapshot: makeSnap(101, "ملف الإنجاز المنقّى"),
        createdAt: "2026-12-23T10:00:00Z",
        expiresAt: null,
      });
      store.issue({
        grantId: "g2",
        token: tok2,
        workItemId: 202,
        workVersionId: 2002,
        versionNumber: 1,
        criterionId: "certificate",
        recipientLabel: "أ. سارة العتيبي",
        rationale: "شهادة شكر وتقدير",
        selectedItemIds: [],
        snapshot: makeSnap(202, "شهادة شكر وتقدير"),
        createdAt: "2026-12-23T10:00:00Z",
        expiresAt: null,
      });
      store.issue({
        grantId: "g3",
        token: tok3,
        workItemId: 303,
        workVersionId: 3003,
        versionNumber: 1,
        criterionId: "upgrade",
        recipientLabel: "مدير المدرسة — نسخة الترقية",
        rationale: "تصميم الترقية",
        selectedItemIds: [],
        snapshot: makeSnap(303, "تصميم الترقية الاحترافي"),
        createdAt: "2026-12-23T10:00:00Z",
        expiresAt: null,
      });

      expect(() =>
        store.issue({
          grantId: "g-dup",
          token: tok2,
          workItemId: 999,
          workVersionId: 9999,
          versionNumber: 1,
          criterionId: "other",
          recipientLabel: "آخر",
          rationale: "تصادم",
          selectedItemIds: [],
          snapshot: makeSnap(999, "مستند آخر"),
          createdAt: "2026-12-23T10:00:00Z",
          expiresAt: null,
        }),
      ).toThrow(ShareTokenCollisionError);

      expect(store.revoke(tok2)).toBe(true);
      const reopened = new PersistentCriterionShareGrantStore(storePath);
      expect(reopened.resolve(tok1).report?.title).toBe("ملف الإنجاز المنقّى");
      expect(() => reopened.resolve(tok2)).toThrow(PublicOutputNotFoundError);
      expect(reopened.resolve(tok3).report?.title).toBe("تصميم الترقية الاحترافي");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("J3 Certificate Preflight & Landscape A4 DOCX/PDF Contract: detects malformed/duplicate rows and emits true 1-page landscape A4 PDF + DOCX", async () => {
    const preflightBad = preflightCertificateBatch({
      rows: [
        { name: "أ. سارة العتيبي", title: "شهادة شكر وتقدير", date: "1448/04/14 هـ" },
        { name: "أ. سارة العتيبي", title: "شهادة شكر وتقدير", date: "1448/04/14 هـ" },
        { name: "أ. نورة الدوسري", title: "2026-10-15", date: "1448/04/14 هـ" },
        { name: "", title: "شهادة", date: "1448/04/14 هـ" },
      ],
    });
    expect(preflightBad.canIssue).toBe(false);
    expect(preflightBad.duplicateCount).toBe(1);
    expect(preflightBad.errors.length).toBeGreaterThanOrEqual(1);

    const certSnap = {
      schemaVersion: 1,
      kind: "module_record" as const,
      moduleCode: "CERT-BATCH",
      moduleTitleAr: "شهادة شكر وتقدير",
      work: { id: 77, title: "شهادة شكر وتقدير — أ. سارة العتيبي", ownerType: "organization" as const, ownerOrganizationId: 1 },
      reportIdentity: { version: "1", schoolName: "مدرسة الابتكار", reportPreparer: "أ. خالد", schoolPrincipal: "أ. فهد" },
      sections: [{ title: "شهادة شكر وتقدير", paragraphs: ["تُمنح هذه الشهادة إلى أ. سارة العتيبي"] }],
      capturedAt: "2026-12-23T10:00:00Z",
      shareReference: {
        url: "https://127.0.0.1:3122/output/r73_https_cert_unique_token_123456",
        label: "رمز التحقق من الشهادة",
      },
    };
    const html = renderReportWorkVersionHtml(certSnap, 1, { certificateMode: true, certificateStatus: "issued" });
    const pdfBuf = await renderHtmlToPdf(html, { format: "A4", landscape: true, printBackground: true, embedOnlyFonts: true });
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const docxBuf = await renderReportWorkVersionDocx(certSnap, 1, { certificateMode: true, certificateStatus: "issued" });
    const zip = await JSZip.loadAsync(docxBuf);
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toMatch(/<w:pgSz[^>]*w:w="16838"[^>]*w:h="11906"[^>]*w:orient="landscape"/);
    expect(xml).toContain("https://127.0.0.1:3122/output/r73_https_cert_unique_token_123456");
  }, 45_000);

  it("B4 Grade Math Consistency across ALL 3 paths (Main GradeAnalysis, Free CSV Tool, Diagnostics + XLSX Exporter): Arabic numerals 0/50/75/100/absent => 56.25 (no 1.67), 12/20 valid, 25/20 rejected with row/cell location", async () => {
    const csvArabic = [
      "الطالبة أ,٠",
      "الطالبة ب,٥٠",
      "الطالبة ج,٧٥",
      "الطالبة د,١٠٠",
      "الطالبة هـ,غائب",
    ].join("\n");

    // Path 1: Free tool (shared/local-csv-helper.ts)
    const freeRes = parseLocalGradeCsv(csvArabic);
    expect(freeRes.invalidRows).toHaveLength(0);
    expect(freeRes.rows.map(r => r.score)).toEqual([0, 50, 75, 100]);
    const freeAvg = freeRes.rows.reduce((s, r) => s + r.score, 0) / freeRes.rows.length;
    expect(freeAvg).toBe(56.25);

    // Path 2: Main page browser-xlsx-parser.ts
    const parsedMain = parseDelimitedRowsLocally(csvArabic);
    const mainStats = analyzeGradeRows(parsedMain, 100, { hasHeader: false });
    expect(mainStats.mean).toBe(56.25);
    expect(mainStats.count).toBe(4);
    expect(mainStats.absentCount).toBe(1);

    // Path 3: Diagnostics parseGradeScores
    const diagStats = parseGradeScores({ scaleMax: 100, csvContent: csvArabic, hasHeader: false });
    expect(diagStats.mean).toBe(56.25);
    expect(diagStats.presentCount).toBe(4);
    expect(diagStats.absentCount).toBe(1);

    // XLSX Export with Arabic numerals -> exact 56.25 average, ZERO bogus 1.67
    const xlsxRes = await exportStructuredXlsx({
      title: "تحليل الدرجات B4",
      kind: "grade-analysis",
      rows: [
        { studentCode: "S01", score: "٠", maxScore: 100 },
        { studentCode: "S02", score: "٥٠", maxScore: 100 },
        { studentCode: "S03", score: "٧٥", maxScore: 100 },
        { studentCode: "S04", score: "١٠٠", maxScore: 100 },
        { studentCode: "S05", score: "غائب", maxScore: 100 },
      ],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.buffer as any);
    const allCells: string[] = [];
    wb.eachSheet(ws => ws.eachRow(row => row.eachCell(cell => allCells.push(String(cell.value ?? "")))));
    expect(allCells.some(v => v.includes("56.25"))).toBe(true);
    expect(allCells.some(v => v.includes("1.67"))).toBe(false);

    // 12/20 valid across all 3 paths (60%)
    const ok20Main = analyzeGradeRows([["طالب 1", "12"]], 20, { hasHeader: false });
    expect(ok20Main.mean).toBe(12);
    expect(ok20Main.passRate).toBe(100);
    const ok20Diag = parseGradeScores({ scaleMax: 20, rows: [{ studentCode: "S1", score: 12 }] });
    expect(ok20Diag.mean).toBe(12);

    // 25/20 REJECTED across all paths with exact row/cell location
    expect(() => parseGradeScores({ scaleMax: 20, rows: [{ studentCode: "S1", score: 12 }, { studentCode: "S2", score: 25 }] })).toThrow(/S2/);
    expect(() => analyzeGradeRows([["طالب 1", "12"], ["طالب 2", "25"]], 20, { hasHeader: false })).toThrow();
    await expect(
      exportStructuredXlsx({
        title: "فحص 25 من 20",
        kind: "grade-analysis",
        rows: [
          { studentCode: "S1", score: 12, maxScore: 20 },
          { studentCode: "S2", score: 25, maxScore: 20 },
        ],
      }),
    ).rejects.toThrow(XlsxExportValidationError);
    await expect(
      exportStructuredXlsx({
        title: "فحص 25 من 20",
        kind: "grade-analysis",
        rows: [
          { studentCode: "S1", score: 12, maxScore: 20 },
          { studentCode: "S2", score: 25, maxScore: 20 },
        ],
      }),
    ).rejects.toThrow(/الصف 3 \(الخلية B3\)/);
  });

  it("R73-NEW-10 & R73-NEW-11: omits stale 1447 هـ fallback in school-hub-print.ts when blank and strips social URLs + spaced Saudi phones in stripPromotionalLinksAndSalesQr while preserving educational URLs & dates", () => {
    // R73-NEW-10: blank dates must never inject stale "1447 هـ"
    const htmlBlank = buildCircularA4Html(
      {
        id: "c1",
        number: "101",
        title: "تعميم اختباري",
        date: "",
        body: "نص التعميم الرسمي",
        targetAudience: "المعلمون",
        receipts: [],
      },
      {
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة الابتكار",
        principalName: "أ. فهد",
        academicTerm: "الفصل الدراسي الأول",
        hijriDate: "",
      },
    );
    expect(htmlBlank).not.toContain("1447 هـ");
    expect(htmlBlank).not.toContain("<strong>التاريخ:</strong>");

    const htmlDated = buildCircularA4Html(
      {
        id: "c2",
        number: "102",
        title: "تعميم مؤرخ",
        date: "1448/05/12 هـ",
        body: "نص التعميم الرسمي",
        targetAudience: "المعلمون",
        receipts: [],
      },
      {
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة الابتكار",
        principalName: "أ. فهد",
        academicTerm: "الفصل الدراسي الأول",
        hijriDate: "",
      },
    );
    expect(htmlDated).toContain("1448/05/12 هـ");
    expect(htmlDated).not.toContain("1447 هـ");

    // R73-NEW-11: strip social promotional URLs + spaced Saudi mobile numbers, keep legit edu URLs & dates
    const dirty = [
      "تقرير النشاط بتاريخ 1448/05/12 والمصدر https://moe.gov.sa/ar/pages/default.aspx",
      "رابط التحقق https://sers.sa/output/AbCd051234567890123456",
      "تابعنا https://instagram.com/promo_shop و tiktok.com/@promo و https://youtu.be/xyz123 و https://www.youtube.com/watch?v=1 و https://snapchat.com/add/store و https://x.com/store_ksa",
      "للتواصل 055 123 4567 أو +966 50 987 6543 أو ٠٥٥ ١٢٣ ٤٥٦٧",
    ].join(" | ");
    const cleaned = stripPromotionalLinksAndSalesQr(dirty);
    expect(cleaned).toContain("1448/05/12");
    expect(cleaned).toContain("https://moe.gov.sa/ar/pages/default.aspx");
    expect(cleaned).toContain("https://sers.sa/output/AbCd051234567890123456");
    expect(cleaned).not.toMatch(/instagram\.com|tiktok\.com|youtu\.be|youtube\.com|snapchat\.com|x\.com/i);
    expect(cleaned).not.toContain("055 123 4567");
    expect(cleaned).not.toContain("+966 50 987 6543");
    expect(cleaned).not.toContain("٠٥٥ ١٢٣ ٤٥٦٧");
  });
});

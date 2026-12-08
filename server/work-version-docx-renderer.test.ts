import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import QRCode from "qrcode";
import { renderReportWorkVersionDocx, ReportDocxValidationError } from "./work-version-docx-renderer";
import { sanitizeInlinePng } from "./work-version-inline-image";
import { validateDocxStructure } from "../scripts/output-acceptance-helpers";

const snapshot = () => ({ kind: "report", academicContext: { yearLabel: "١٤٤٨ هـ", termLabel: "الفصل الدراسي الأول" }, capturedAt: "2026-10-28T05:00:00Z", work: { title: "تقرير تنمية مهارات القراءة" }, reportDraft: {
  fontFamily: "Arial", fields: { summary: "النص العربي ثابت وقابل للتحرير في Word.", objectives: "هدف أول\nهدف ثان" }, evidenceAssetIds: [1],
}, assets: [{ id: 1, title: "شاهد مختار", caption: "نتائج النشاط", storageKey: "private/secret-object", externalUrl: "https://secret.example/original" }, { id: 2, title: "شاهد غير مختار" }] });
async function unpack(buffer: Buffer) {
  const zip = await JSZip.loadAsync(buffer);
  return { zip, document: await zip.file("word/document.xml")!.async("string") };
}

describe("editable immutable WorkVersion DOCX", () => {
  it("uses native Arabic paragraphs, RTL evidence tables, headers, footers and page breaks", async () => {
    const { zip, document } = await unpack(await renderReportWorkVersionDocx(snapshot(), 3));
    expect(document.replace(/<[^>]+>/g, "")).toContain("النص العربي ثابت وقابل للتحرير في Word.");
    expect(document).toContain("العام الدراسي ١٤٤٨ هـ");
    expect(document).toContain("الفصل الدراسي الأول");
    expect(document).toContain('<w:jc w:val="start"/>');
    expect(document).toContain("<w:bidi/>");
    expect(document).toContain("<w:rtl/>");
    expect(document).toContain("<w:bidiVisual/>");
    expect(document).toContain("<w:tblHeader/>");
    expect(document).toContain("<w:cantSplit/>");
    expect(document).not.toContain("<w:pageBreakBefore/>");
    expect(document).toContain("شاهد مختار");
    expect(document).not.toContain("شاهد غير مختار");
    expect(document).not.toContain("private/secret-object");
    expect(document).not.toContain("secret.example");
    expect(document).not.toContain("w:altChunk");
    expect(document).not.toContain("w:drawing");
    expect(await zip.file("word/header1.xml")!.async("string")).toContain("تقرير تنمية مهارات القراءة");
    expect((await zip.file("word/footer1.xml")!.async("string")).replace(/<[^>]+>/g, "")).toContain("نسخة 3");
    expect(await zip.file("word/footer1.xml")!.async("string")).toContain("PAGE");
  });

  it("is byte-stable for the same frozen snapshot and version", async () => {
    const value = snapshot();
    const before = JSON.stringify(value);
    const first = await renderReportWorkVersionDocx(value, 1);
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(await renderReportWorkVersionDocx(value, 1)).toEqual(first);
    expect(JSON.stringify(value)).toBe(before);
    expect(await renderReportWorkVersionDocx(value, 2)).not.toEqual(first);
  });

  it.each(["1448–1449", "١٤٤٨–١٤٤٩", "۱۴۴۸–۱۴۴۹"])("keeps the academic-year range %s in a bounded LTR run", async yearLabel => {
    const value = { ...snapshot(), academicContext: { yearLabel, termLabel: "الفصل الدراسي الأول" } };
    const { document } = await unpack(await renderReportWorkVersionDocx(value, 1));
    expect(document).toContain(`\u202d${yearLabel}\u202c`);
    const rangeRun = document.split("<w:r>").find(run => run.includes(yearLabel));
    expect(rangeRun).toContain('<w:rtl w:val="false"/>');
    expect(document).toContain("العام الدراسي ");
  });

  it("retains the complete long cover title while bounding the repeated running header", async () => {
    const title = "تقرير توثيق المبادرة التعليمية وتنمية المهارات وتحسين جودة الممارسات ".repeat(5).slice(0, 255);
    const value = { ...snapshot(), work: { title }, reportDraft: { ...snapshot().reportDraft, fontFamily: "Noto Kufi Arabic" } };
    const { zip, document } = await unpack(await renderReportWorkVersionDocx(value, 1));
    expect(document).toContain(title);
    const header = (await zip.file("word/header1.xml")!.async("string")).replace(/<[^>]+>/g, "");
    expect(Array.from(header).length).toBeLessThanOrEqual(64);
    expect(header).toMatch(/…$/);
    expect(header).not.toContain(title);
    expect(await zip.file("docProps/core.xml")!.async("string")).toContain(title);
  });

  it("embeds both chosen Arabic font weights and native institutional identity from a frozen snapshot", async () => {
    const base = snapshot(), schoolLogo = await QRCode.toBuffer("synthetic school logo", { width: 100 });
    const legacy = {
      ...base,
      reportDraft: {
        ...base.reportDraft,
        fontFamily: "Noto Kufi Arabic",
        fields: {
          ...base.reportDraft.fields,
          reportIdentityVersion: "1",
          ministryLogo: "yes",
          schoolLogoPng: schoolLogo.toString("base64"),
          schoolName: "مدرسة التجربة",
          reportPreparer: "مريم",
          schoolPrincipal: "خالد",
        },
      },
    };
    const typed = {
      ...base,
      reportDraft: {
        ...base.reportDraft,
        fontFamily: "Noto Kufi Arabic",
        reportIdentity: {
          version: "1" as const,
          ministryLogo: true,
          schoolLogoPng: schoolLogo.toString("base64"),
          schoolName: "مدرسة التجربة",
          reportPreparer: "مريم",
          schoolPrincipal: "خالد",
        },
      },
    };
    const bytes = await renderReportWorkVersionDocx(typed, 1);
    expect(await renderReportWorkVersionDocx(legacy, 1)).toEqual(bytes);
    const { zip, document } = await unpack(bytes);
    const fontTable = await zip.file("word/fontTable.xml")!.async("string");
    expect(fontTable).toContain('<w:font w:name="Noto Kufi Arabic">');
    expect(fontTable).toContain("<w:embedRegular ");
    expect(fontTable).toContain("<w:embedBold ");
    expect(await zip.file("word/settings.xml")!.async("string")).toContain("<w:embedTrueTypeFonts/>");
    expect(document).toContain('w:cs="Noto Kufi Arabic"');
    expect(document).toContain("<w:rtl/>");
    for (const word of ["مدرسة التجربة", "معد التقرير", "مدير المدرسة", "مريم", "خالد"]) expect(document).toContain(word);
    expect(await zip.file("word/header1.xml")!.async("string")).toContain("مدرسة التجربة");
    expect(document.match(/<w:drawing>/g)).toHaveLength(2);
    expect(zip.file("word/fonts/report-regular.odttf")).toBeTruthy();
    expect(zip.file("word/fonts/report-bold.odttf")).toBeTruthy();
    expect(await renderReportWorkVersionDocx(typed, 1)).toEqual(bytes);
  });

  it("omits blank principal signature cells when only the preparer is populated", async () => {
    const base = snapshot();
    const value = {
      ...base,
      reportDraft: {
        ...base.reportDraft,
        reportIdentity: { version: "1" as const, reportPreparer: "سارة" },
      },
    };
    const { document } = await unpack(await renderReportWorkVersionDocx(value, 1));
    expect(document).toContain("معد التقرير");
    expect(document).toContain("سارة");
    expect(document).not.toContain("مدير المدرسة");
  });

  it("treats markup and source fields as plain text without making network requests", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No network allowed"));
    try {
      const value = snapshot();
      value.reportDraft.fields.summary = '<script>alert("x")</script> & <img src="http://127.0.0.1/private">';
      const { zip, document } = await unpack(await renderReportWorkVersionDocx(value, 1));
      expect(document.replace(/<[^>]+>/g, "")).toContain("&lt;script&gt;");
      expect(document).not.toContain("<script>");
      expect(await zip.file("word/_rels/document.xml.rels")!.async("string")).not.toContain('TargetMode="External"');
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it("embeds only bounded sanitized selected PNG previews and an explicit share QR", async () => {
    const preview = await QRCode.toBuffer("synthetic-preview", { type: "png", width: 128 });
    const value = { ...snapshot(), shareReference: { url: "https://demo.example/output/abcdefghijklmnopqrstuvwx", label: "رابط التقرير" },
      assets: [{ id: 1, title: "صورة ثابتة", frozen: { referenceVersion: "fixture-version-1", digest: "a".repeat(64), bytes: preview.length, contentType: "image/png" as const, sourceAssetId: 1, sourceUploadIntentId: "fixture-intent-0000001", preview: { mimeType: "image/png" as const, dataBase64: preview.toString("base64"), width: 128, height: 128 } } },
        { id: 2, title: "غير مختارة", preview: { mimeType: "image/png", dataBase64: "not-valid" } }],
    };
    const { zip, document } = await unpack(await renderReportWorkVersionDocx(value, 1));
    expect(document.match(/<w:drawing>/g)).toHaveLength(2);
    expect(Object.keys(zip.files).filter(path => path.startsWith("word/media/") && path.endsWith(".png"))).toHaveLength(2);
    expect(document).toContain("رابط التقرير");
    expect(await renderReportWorkVersionDocx(value, 1)).toEqual(await renderReportWorkVersionDocx(value, 1));
  });

  it("rejects a selected preview that is not frozen and permits an intentional label-only witness", async () => {
    const value = snapshot();
    await expect(renderReportWorkVersionDocx({ ...value, assets: [{ id: 1, title: "صورة غير موثقة", preview: { mimeType: "image/png", dataBase64: "not-valid" } }] }, 1)).rejects.toBeInstanceOf(ReportDocxValidationError);
    await expect(renderReportWorkVersionDocx({ ...value, assets: [{ id: 1, title: "شاهد بلا صورة" }] }, 1)).resolves.toBeTruthy();
  });

  it.each(["file:///etc/passwd", "http://localhost/output/abcdefghijklmnopqrst", "https://demo.example/private/source", "https://demo.example/output/abcdefghijklmnopqrst?password=secret"])("rejects an invalid snapshotted share reference %s", async url => {
    await expect(renderReportWorkVersionDocx({ ...snapshot(), shareReference: { url } }, 1)).rejects.toBeInstanceOf(ReportDocxValidationError);
  });

  it("rejects oversize text and malformed/bomb PNG previews without silent truncation", async () => {
    const value = snapshot(); value.reportDraft.fields.summary = "x".repeat(40_001);
    await expect(renderReportWorkVersionDocx(value, 1)).rejects.toBeInstanceOf(ReportDocxValidationError);
    expect(() => sanitizeInlinePng(Buffer.from("not a PNG").toString("base64"))).toThrow();
    const large = await QRCode.toBuffer("oversize preview", { type: "png", width: 2000 });
    expect(() => sanitizeInlinePng(large.toString("base64"))).toThrow(/dimensions/);
    const valid = await QRCode.toBuffer("CRC", { type: "png", width: 128 });
    valid[valid.length - 1] ^= 1;
    expect(() => sanitizeInlinePng(valid.toString("base64"))).toThrow(/checksum/);
  });

  it("validates per-row cantSplit across all native table rows and accepts Word 16 styles bidi defaults", async () => {
    const base = snapshot();
    const multiAssetSnapshot = {
      ...base,
      reportDraft: {
        ...base.reportDraft,
        evidenceAssetIds: [1, 2],
        reportIdentity: { version: "1" as const, reportPreparer: "سارة" },
      },
      assets: [
        { id: 1, title: "شاهد أول", caption: "وصف 1" },
        { id: 2, title: "شاهد ثان", caption: "وصف 2" },
      ],
    };
    const docx = await renderReportWorkVersionDocx(multiAssetSnapshot, 1);
    const baseline = await validateDocxStructure(docx, { expectTableHeader: true, expectCantSplit: true });
    expect(baseline.valid).toBe(true);
    expect(baseline.rowsWithoutCantSplit).toBe(0);
    expect(baseline.tableRowCount).toBe(4); // 1 header + 2 evidence + 1 signers row

    // Mutate DOCX: strip <w:cantSplit/> from the evidence rows while keeping header & signers <w:cantSplit/>
    const zip = await JSZip.loadAsync(docx);
    const origDocXml = await zip.file("word/document.xml")!.async("string");
    let removed = 0;
    const strippedDocXml = origDocXml.replace(/<w:cantSplit\s*\/>/g, match => {
      removed += 1;
      return removed === 2 || removed === 3 ? "" : match;
    });
    expect(removed).toBe(4);
    zip.file("word/document.xml", strippedDocXml);
    const mutatedDocx = await zip.generateAsync({ type: "nodebuffer" });
    const strippedResult = await validateDocxStructure(mutatedDocx, { expectTableHeader: true, expectCantSplit: true });
    expect(strippedResult.valid).toBe(false);
    expect(strippedResult.cantSplitRows).toBe(2);
    expect(strippedResult.rowsWithoutCantSplit).toBe(2);
    expect(strippedResult.errors.some(e => e.includes("2 row(s) missing <w:cantSplit/>"))).toBe(true);

    // Mutate DOCX: move bidi defaults into word/styles.xml using Word 16 explicit values
    const noInlineBidiDoc = origDocXml.replace(/<w:bidi(?:\s*\/>|\s+w:val="(?:1|true)")/g, "");
    const origStylesXml = await zip.file("word/styles.xml")!.async("string");
    for (const styleTag of ['<w:bidi w:val="1"/>', '<w:bidi w:val="true"/>', '<w:rtl w:val="1"/>', '<w:rtl w:val="true"/>']) {
      const styleZip = await JSZip.loadAsync(docx);
      styleZip.file("word/document.xml", noInlineBidiDoc);
      styleZip.file("word/styles.xml", origStylesXml.replace("</w:styles>", `<w:docDefaults><w:pPrDefault><w:pPr>${styleTag}</w:pPr></w:pPrDefault></w:docDefaults></w:styles>`));
      const styleBuf = await styleZip.generateAsync({ type: "nodebuffer" });
      const styleCheck = await validateDocxStructure(styleBuf, { expectTableHeader: true, expectCantSplit: true });
      expect(styleCheck.stylesHasBidiDefaults, `Expected ${styleTag} to satisfy stylesHasBidiDefaults`).toBe(true);
      expect(styleCheck.valid).toBe(true);
    }

    // Disabled bidi (<w:bidi w:val="0"/>) must NOT be accepted
    const disabledZip = await JSZip.loadAsync(docx);
    disabledZip.file("word/document.xml", noInlineBidiDoc);
    disabledZip.file("word/styles.xml", origStylesXml.replace(/<w:bidi[^/]*\/>/g, "").replace(/<w:rtl[^/]*\/>/g, "").replace("</w:styles>", '<w:docDefaults><w:pPrDefault><w:pPr><w:bidi w:val="0"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>'));
    const disabledCheck = await validateDocxStructure(await disabledZip.generateAsync({ type: "nodebuffer" }));
    expect(disabledCheck.stylesHasBidiDefaults).toBe(false);
    expect(disabledCheck.valid).toBe(false);
  });
});

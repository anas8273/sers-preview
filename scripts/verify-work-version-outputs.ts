import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { renderReportWorkVersionDocx } from "../server/work-version-docx-renderer";
import { renderReportWorkVersionHtml } from "../server/work-version-report-renderer";
import puppeteer from "puppeteer";
import { closeBrowser, renderHtmlToPdf, wrapWithFonts } from "../server/pdf-renderer";
import { createGoldenWorkVersionSnapshot } from "../tests/fixtures/work-version-golden";
import { comparableText, decodeQrPng, inspectNativeDocx, plainXml, validateDocxStructure } from "./output-acceptance-helpers";

// Requires installed Puppeteer Chrome, Poppler (pdfinfo/pdftotext/pdftoppm),
// and an Arabic font. Exports synthetic fixtures only; never connects to a DB.
const directory = resolve(process.argv[2] || "qa-artifacts/work-version-outputs");
const desktopPrint = process.argv.includes("--desktop-print");
await mkdir(directory, { recursive: true });
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const arabicCount = (value: string) => (value.match(/[\u0621-\u064a]/g) ?? []).length;
const base = createGoldenWorkVersionSnapshot();
const stress = createGoldenWorkVersionSnapshot();
const markers: string[] = [];
const paragraph = base.reportDraft.fields.summary.split("\n")[0];
stress.reportDraft.fields.summary = Array.from({ length: 24 }, (_, index) => {
  const marker = `B09LONG${String(index + 1).padStart(3, "0")}`;
  markers.push(marker); return `${paragraph}\n${marker}`;
}).join("\n");
for (const [index, asset] of stress.assets.entries()) {
  const marker = `B09EVIDENCE${String(index + 1).padStart(3, "0")}`;
  markers.push(marker);
  asset.caption = `${asset.caption.repeat(index === 0 ? 12 : 1)} ${marker}`;
}
stress.reportDraft.fields.recommendations += "\nB09FINALFIELD";
markers.push("B09FINALFIELD");
const manifest: Record<string, unknown> = {
  fixture: "synthetic immutable Arabic WorkVersion", version: 7,
  scope: "Digital QR decoding, native document text/table checks, rendered PDF text retention and page bounds. No physical-camera or Microsoft Word application test is claimed.",
  pdfGenerator: desktopPrint ? "Offline desktop Chromium print of the production report HTML and print wrapper. Linux worker resource limits are a separate check." : "production renderReportWorkVersionHtml + renderHtmlToPdf",
  checks: {}, artifacts: [], status: "running",
};
const artifacts: Array<Record<string, unknown>> = [];
const checks: Record<string, unknown> = {};
const boundaryFixtures = [11, 12, 13].map(count => {
  const snapshot = createGoldenWorkVersionSnapshot();
  // The thirteenth ordinary row repeats no ID and has no embedded preview.
  const last = snapshot.assets[snapshot.assets.length - 1];
  snapshot.assets.push({ ...last, id: 13, title: "شاهد تجريبي 13 لتوثيق النشاط" });
  snapshot.assets = snapshot.assets.slice(0, count);
  snapshot.reportDraft.evidenceAssetIds = snapshot.assets.map(asset => asset.id);
  const rowMarkers = snapshot.assets.map(asset => `TABLEROW${String(asset.id).padStart(2, "0")}`);
  snapshot.assets.forEach((asset, index) => { asset.caption += ` ${rowMarkers[index]}`; });
  snapshot.assets[1].title += " FIGURETWO";
  return { name: `rows-${count}`, snapshot, rowMarkers };
});
const fixtures = [
  { name: "golden", snapshot: base, expectedMarkers: [], rowMarkers: [] },
  { name: "long-rtl", snapshot: stress, expectedMarkers: markers, rowMarkers: [] },
  ...boundaryFixtures.map(fixture => ({ ...fixture, expectedMarkers: fixture.rowMarkers })),
  ...[
    { name: "teacher-short", title: "تقرير المعلم عن جلسة قراءة", summary: "نفّذ المعلم جلسة قراءة واحدة. TEACHER01", results: "اكتملت الجلسة. يحتاج قياس الأثر إلى متابعة لاحقة.", asset: 0, marker: "TEACHER01" },
    { name: "specialist-private", title: "بطاقة ملاحظة فردية للمعلمة المكلّفة", summary: "سجلت المعلمة ملاحظة فردية داخل مجموعتها. PRIVATECASE17", results: "اختار الطفل قطعتين بعد تلميح لفظي.", asset: 2, marker: "PRIVATECASE17" },
    { name: "school-aggregate", title: "ملخص المدرسة للفترة", summary: "تعرض القيادة مجموع الحالات المسجلة. SCHOOLGROUP03", results: "ثلاث ملاحظات تخص طفلين خلال أسبوع. المقام عدد الأطفال المرصودين.", asset: 2, marker: "SCHOOLGROUP03" },
  ].map(spec => {
    const snapshot = createGoldenWorkVersionSnapshot();
    snapshot.work.title = spec.title;
    snapshot.reportDraft.fields = { summary: spec.summary, objectives: "", audience: "", implementation: "", results: spec.results, impact: "", recommendations: "" };
    snapshot.assets = [{ ...snapshot.assets[spec.asset], title: "شاهد واحد للوثيقة", caption: "وصف شاهد عينة الاختبار." }];
    snapshot.reportDraft.evidenceAssetIds = [snapshot.assets[0].id];
    return { name: spec.name, snapshot: { ...snapshot, shareReference: undefined }, expectedMarkers: [spec.marker], rowMarkers: [] as string[] };
  }),
];
// A desktop print proof accepts only the synthetic fixtures above. The CI
// path exercises the production queue, page parser and Linux resource limits.
const desktopBrowser = desktopPrint ? await puppeteer.launch({ headless: true }) : undefined;
try {
  for (const { name, snapshot, expectedMarkers, rowMarkers } of fixtures) {
    const frozen = JSON.stringify(snapshot);
    const docx = await renderReportWorkVersionDocx(snapshot, 7);
    const inspected = await inspectNativeDocx(docx);
    const structure = await validateDocxStructure(docx, {
      expectTableHeader: true,
      expectCantSplit: true,
    });
    assert.ok(structure.valid, `${name}: DOCX structure failed: ${structure.errors.join("; ")}`);
    assert.ok(structure.cantSplitRows > 0, `${name}: DOCX evidence rows must include <w:cantSplit/>`);
    const shareUrls = snapshot.shareReference ? [snapshot.shareReference.url] : [];
    const previewCount = snapshot.assets.filter(asset => asset.frozen?.preview).length;
    assert.deepEqual(inspected.decodedQr, shareUrls, `${name}: DOCX sharing must match the frozen reference`);
    assert.equal(inspected.nativeTables, 1);
    assert.equal(inspected.imageCount, previewCount + shareUrls.length);
    for (const field of Object.values(snapshot.reportDraft.fields)) assert.ok(comparableText(inspected.text).includes(comparableText(field)), `${name}: editable DOCX field missing`);
    assert.deepEqual(await renderReportWorkVersionDocx(snapshot, 7), docx, `${name}: DOCX bytes changed on retry`);
    const html = renderReportWorkVersionHtml(snapshot, 7);
    assert.equal(JSON.stringify(snapshot), frozen, "Renderer mutated the source snapshot");
    await writeFile(resolve(directory, `${name}.docx`), docx);
    await writeFile(resolve(directory, `${name}.html`), html);
    await writeFile(resolve(directory, `${name}-snapshot.json`), `${frozen}\n`);
    artifacts.push({ name: `${name}.docx`, bytes: docx.length, sha256: hash(docx) });
    checks[name] = { stage: "word-passed", snapshotSha256: hash(frozen), docxQrDecoded: inspected.decodedQr, cantSplitRows: structure.cantSplitRows };
    let pdf: Buffer;
    if (desktopBrowser) {
      const page = await desktopBrowser.newPage();
      try {
        await page.setJavaScriptEnabled(false);
        await page.setOfflineMode(true);
        await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 3 });
        await page.setContent(wrapWithFonts(html, { embedOnlyFonts: true }), { waitUntil: "load" });
        await page.evaluate(() => document.fonts.ready);
        pdf = Buffer.from(await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true }));
      } finally {
        await page.close();
      }
    } else {
      pdf = await renderHtmlToPdf(html, { embedOnlyFonts: true });
    }
    const pdfName = `${name}.pdf`, pdfPath = resolve(directory, pdfName);
    await writeFile(pdfPath, pdf);
    const extracted = execFileSync("pdftotext", ["-enc", "UTF-8", pdfPath, "-"], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    if (!shareUrls.length) {
      for (const text of [extracted, inspected.text, html]) {
        assert.ok(!text.includes("fixture_token_not_a_live_link"), `${name}: an unrequested share reference escaped into the document`);
        if (name === "school-aggregate") assert.ok(!text.includes("PRIVATECASE17"), "Individual record entered the aggregate");
      }
    }
    await writeFile(resolve(directory, `${name}-text.txt`), extracted);
    assert.ok(comparableText(extracted).includes("2026–2027"), `${name}: academic-year numeric range is reversed`);
    for (const marker of expectedMarkers) assert.ok(extracted.includes(marker), `${name}: clipped paragraph or table row ${marker}`);
    const pageTexts = extracted.split("\f").filter(page => page.trim());
    const rowsOnPage = pageTexts.map(page => rowMarkers.filter(marker => page.includes(marker)).length);
    if (rowMarkers.length) {
      assert.equal(rowsOnPage.reduce((sum, rows) => sum + rows, 0), rowMarkers.length, `${name}: duplicated or missing evidence row`);
      assert.ok(rowsOnPage.filter(Boolean).at(-1)! >= 2, `${name}: a lone final table row was printed`);
    }
    const sourceArabic = arabicCount(Object.values(snapshot.reportDraft.fields).join(" "));
    assert.ok(arabicCount(extracted) >= sourceArabic * 0.98, `${name}: Arabic text extraction lost report content`);
    const bbox = execFileSync("pdftotext", ["-bbox-layout", "-enc", "UTF-8", pdfPath, "-"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    await writeFile(resolve(directory, `${name}-bounds.xhtml`), bbox);
    const pages = Array.from(bbox.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g));
    assert.ok(pages.length >= 1, `${name}: expected a printable PDF`);
    if (!shareUrls.length) assert.ok(pages.length <= (previewCount ? 2 : 1), `${name}: unnecessary cover or evidence page in a short report`);
    let words = 0, lines = 0;
    for (const [pageIndex, page] of pages.entries()) {
      const width = Number(page[1]), height = Number(page[2]);
      assert.ok(Math.abs(width - 595.28) < 2 && Math.abs(height - 841.89) < 2, "PDF page must be A4");
      lines += (page[3].match(/<line /g) ?? []).length;
      for (const word of page[3].matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([\s\S]*?)<\/word>/g)) {
        words++;
        const [left, top, right, bottom] = word.slice(1, 5).map(Number);
        assert.ok(left >= 8 && top >= 8 && right <= width - 8 && bottom <= height - 8 && right >= left && bottom >= top,
          `${name}: page ${pageIndex + 1} text exceeds printable bounds: ${plainXml(word[5])}`);
      }
    }
    assert.ok(words > (shareUrls.length ? 150 : 20) && lines > (shareUrls.length ? 20 : 5), `${name}: PDF does not contain sufficient native text`);
    const imageList = execFileSync("pdfimages", ["-list", pdfPath], { encoding: "utf8" });
    assert.ok((imageList.match(/^\s*\d+\s+\d+\s+image\s/gm) ?? []).length >= previewCount, `${name}: embedded evidence previews missing`);
    await writeFile(resolve(directory, `${name}-images.txt`), imageList);
    for (const old of (await readdir(directory)).filter(file => new RegExp(`^${name}-page-[0-9]+[.]png$`).test(file))) await rm(resolve(directory, old));
    execFileSync("pdftoppm", ["-png", "-r", "120", pdfPath, resolve(directory, `${name}-page`)], { timeout: 120_000, maxBuffer: 1024 * 1024 });
    const pngs = (await readdir(directory)).filter(file => file.startsWith(`${name}-page-`) && file.endsWith(".png")).sort();
    assert.equal(pngs.length, pages.length, `${name}: missing rendered page`);
    const decodedPages: Array<{ page: string; url: string }> = [];
    for (const png of pngs) {
      const decoded = decodeQrPng(await readFile(resolve(directory, png)));
      if (decoded) decodedPages.push({ page: png, url: decoded });
    }
    assert.deepEqual(decodedPages.map(value => value.url), shareUrls, `${name}: rendered PDF sharing differs from the frozen reference`);
    if (rowMarkers.length) {
      const qrPage = pngs.indexOf(decodedPages[0].page);
      assert.ok(pageTexts[qrPage]?.includes("FIGURETWO"), `${name}: expected QR to fit with the preceding evidence`);
    }
    checks[name] = { snapshotSha256: hash(frozen), pages: pages.length, words, lines, requiredMarkers: expectedMarkers.length, retainedMarkers: expectedMarkers.length,
      arabicSourceLetters: sourceArabic, arabicExtractedLetters: arabicCount(extracted), nativeDocxTable: true, editableDocxText: true,
      cantSplitRows: structure.cantSplitRows, docxStructureValid: structure.valid,
      docxQrDecoded: inspected.decodedQr, pdfQrDecoded: decodedPages, pageBoundsPassed: true, evidencePreviews: previewCount,
      ...(rowMarkers.length ? { rowsOnPage } : {}), academicYearRangePreserved: "2026–2027" };
    artifacts.push({ name: pdfName, bytes: pdf.length, sha256: hash(pdf) });
  }
  assert.ok((checks["long-rtl"] as { pages: number }).pages > (checks.golden as { pages: number }).pages, "Long content did not paginate beyond the golden report");
  manifest.status = "passed";
} catch (error) {
  manifest.status = "failed";
  manifest.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  manifest.checks = checks; manifest.artifacts = artifacts;
  await writeFile(resolve(directory, "acceptance.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await desktopBrowser?.close();
  await closeBrowser();
}
console.log(`Verified immutable PDF/Word/QR outputs; synthetic artifacts: ${directory}`);

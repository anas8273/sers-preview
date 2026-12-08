import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  checkPdfDocxParity,
  checkStressMarkers,
  comparableText,
  comparableWordText,
} from "../tests/e2e-opaque/harness/artifact-inspectors";
import { fillSchoolFormFromDocx } from "./report-assistant-service";

async function buildMinimalDocxBase64(documentXmlBody: string): Promise<string> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${documentXmlBody}</w:body>
</w:document>`,
  );
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  return buf.toString("base64");
}

async function readDocxXml(base64: string): Promise<string> {
  const zip = await JSZip.loadAsync(Buffer.from(base64, "base64"));
  return (await zip.file("word/document.xml")?.async("string")) ?? "";
}

describe("Tier 5 Adversarial — Candidate 3: Artifact Inspectors strict token & word-boundary checks", () => {
  it("rejects split markers, bidi-corrupted markers, empty/whitespace markers, and prefix collisions", () => {
    const split = checkStressMarkers("B09LONG 001", ["B09LONG001"]);
    expect(split.retained).toBe(0);
    expect(split.missing).toEqual(["B09LONG001"]);

    const bidiCorrupted = checkStressMarkers("B09LONG\u200f001", ["B09LONG001"]);
    expect(bidiCorrupted.retained).toBe(0);
    expect(bidiCorrupted.missing).toEqual(["B09LONG001"]);

    const emptyMarker = checkStressMarkers("anything", [""]);
    expect(emptyMarker.retained).toBe(0);
    expect(emptyMarker.missing).toEqual([""]);

    const whitespaceMarker = checkStressMarkers("anything", ["   "]);
    expect(whitespaceMarker.retained).toBe(0);
    expect(whitespaceMarker.missing).toEqual(["   "]);

    const prefixCollision = checkStressMarkers("B09LONG0010", ["B09LONG001"]);
    expect(prefixCollision.retained).toBe(0);
    expect(prefixCollision.missing).toEqual(["B09LONG001"]);
  });

  it("rejects lost word spacing and empty expected tokens in checkPdfDocxParity", () => {
    const parityLostSpaces = checkPdfDocxParity(
      "تقريرالأداءالمدرسي",
      "تقرير الأداء المدرسي",
      ["تقرير الأداء المدرسي"],
    );
    expect(parityLostSpaces.matched).toBe(false);
    expect(parityLostSpaces.missingInPdf).toEqual(["تقرير الأداء المدرسي"]);
    expect(parityLostSpaces.missingInDocx).toEqual([]);

    const parityEmptyToken = checkPdfDocxParity("تقرير الأداء", "تقرير الأداء", [""]);
    expect(parityEmptyToken.matched).toBe(false);
    expect(parityEmptyToken.missingInPdf).toEqual([""]);
    expect(parityEmptyToken.missingInDocx).toEqual([""]);
  });

  it("normalizes NFKC first, preserves word spacing in comparableWordText, and passes valid RTL/ASCII tokens", () => {
    expect(comparableWordText("تقرير\u00a0الأداء\u200f\nالمدرسي")).toBe("تقرير الأداء المدرسي");
    expect(comparableText("تقرير\u00a0الأداء\u200f\nالمدرسي")).toBe("تقريرالأداءالمدرسي");

    const okMarkers = checkStressMarkers("مقدمة\n\u200fB09LONG001\u200f\nB09FINALFIELD", [
      "B09LONG001",
      "B09FINALFIELD",
    ]);
    expect(okMarkers.retained).toBe(2);
    expect(okMarkers.missing).toEqual([]);

    const okParity = checkPdfDocxParity(
      "تقرير\nالأداء المدرسي B09LONG001",
      "تقرير الأداء المدرسي B09LONG001",
      ["تقرير الأداء المدرسي", "B09LONG001"],
    );
    expect(okParity.matched).toBe(true);
  });
});

describe("Tier 5 Adversarial — G-05: fillSchoolFormFromDocx XML injection & multi-section safety", () => {
  it("escapes $& $$ $' replacement sequences literally without corrupting <w:sectPr>", async () => {
    const base64 = await buildMinimalDocxBase64(
      `<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:t>عنوان النموذج</w:t></w:r></w:p><w:sectPr/>`,
    );

    const res = await fillSchoolFormFromDocx({
      docxBase64: base64,
      fields: { subject: "Amount $& $$ $' test" },
      manualFallback: true,
    });

    expect(res.validation.valid).toBe(true);
    const docXml = await readDocxXml(res.filledDocxBase64);
    expect(docXml).not.toContain("<w:sectPramp");
    expect(docXml).toContain("Amount $&amp; $$ $&apos; test");
    expect(docXml).toMatch(/<w:sectPr\s*\/>\s*<\/w:body>/);
  });

  it("never nests <w:p> inside paragraph-level <w:pPr><w:sectPr/> in a 2-section DOCX", async () => {
    const twoSectionXml =
      `<w:p><w:pPr><w:bidi/><w:sectPr/></w:pPr><w:r><w:t>Sec1</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>Sec2</w:t></w:r></w:p><w:sectPr/>`;
    const base64 = await buildMinimalDocxBase64(twoSectionXml);

    const res = await fillSchoolFormFromDocx({
      docxBase64: base64,
      fields: { subject: "Normal Value" },
      manualFallback: true,
    });

    expect(res.validation.valid).toBe(true);
    const docXml = await readDocxXml(res.filledDocxBase64);
    const pPrBlocks = docXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/g) ?? [];
    for (const block of pPrBlocks) {
      expect(block).not.toContain("<w:p>");
      expect(block).not.toContain("<w:p ");
    }
    expect(docXml).toContain("subject: Normal Value");
    expect(docXml).toMatch(/subject: Normal Value<\/w:t><\/w:r><\/w:p><w:sectPr\s*\/>\s*<\/w:body>/);
  });

  it("appends cleanly before </w:body> when the only <w:sectPr/> is inside a paragraph <w:pPr>", async () => {
    const paraSectOnlyXml =
      `<w:p><w:pPr><w:bidi/><w:sectPr/></w:pPr><w:r><w:t>Sec1</w:t></w:r></w:p>` +
      `<w:p><w:r><w:t>Sec2</w:t></w:r></w:p>`;
    const base64 = await buildMinimalDocxBase64(paraSectOnlyXml);

    const res = await fillSchoolFormFromDocx({
      docxBase64: base64,
      fields: { subject: "Final $& Field" },
      manualFallback: true,
    });

    expect(res.validation.valid).toBe(true);
    const docXml = await readDocxXml(res.filledDocxBase64);
    const pPrBlocks = docXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/g) ?? [];
    for (const block of pPrBlocks) {
      expect(block).not.toContain("<w:p>");
      expect(block).not.toContain("<w:p ");
    }
    expect(docXml).toContain("Final $&amp; Field");
    expect(docXml).toMatch(/Final \$&amp; Field<\/w:t><\/w:r><\/w:p>\s*<\/w:body>/);
  });
});

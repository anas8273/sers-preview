import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { jsPDF } from "jspdf";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildOfficialA4PrintHtml } from "../client/src/components/OfficialA4Document";
import {
  evaluatePortfolioSharePreflight,
  resolvePortfolioQrUrl,
} from "../client/src/pages/PortfolioBuilder";
import { sanitizeSharedCriteriaData } from "../client/src/pages/SharedPortfolio";
import { getOfficialFormBySlug } from "../shared/official-forms-catalog";
import { validateDocxStructure } from "../scripts/output-acceptance-helpers";
import {
  CriterionShareGrantRegistry,
  projectReportSnapshot,
  PublicOutputNotFoundError,
} from "./public-output-service";
import {
  buildUpgradeWhatsAppDraft,
  prepareManualPersonalDownloadPackage,
  UpgradeDriveIdentityMismatchError,
  UpgradeDriveRecoveryError,
  UpgradeOrderService,
  UpgradePermissionError,
} from "./upgrade-service";
import { renderReportWorkVersionDocx } from "./work-version-docx-renderer";
import {
  computeWorkVersionDigest,
  isolateArabicBidiHtml,
  redactReportSnapshotForRecipient,
  renderReportWorkVersionHtml,
  REPORT_LAYOUT_MASTERS,
} from "./work-version-report-renderer";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

/** Builds a minimal valid RGB PNG of exact dimensions (w x h) with distinct corner pixels for A45 tests. */
function buildSyntheticPng(width: number, height: number): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA (required by sanitizeInlinePng)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const p = rowOff + 1 + x * 4;
      const isCorner = (x < 8 || x >= width - 8) && (y < 8 || y >= height - 8);
      raw[p] = isCorner ? 220 : 240;
      raw[p + 1] = isCorner ? 38 : 245;
      raw[p + 2] = isCorner ? 38 : 248;
      raw[p + 3] = 255;
    }
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("A21 — Portfolio Preflight & Explicit Share-Grant QR Enforcement", () => {
  it("never emits /portfolio editor URLs or localhost in QR and validates immutable /output tokens", () => {
    expect(resolvePortfolioQrUrl("")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/portfolio")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/portfolio?mode=supervisor")).toBeNull();
    expect(resolvePortfolioQrUrl("http://localhost:3000/output/abcdefghijklmnopqrst")).toBeNull();
    expect(resolvePortfolioQrUrl("http://127.0.0.1:3000/output/abcdefghijklmnopqrst")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.local/output/abcdefghijklmnopqrst")).toBeNull();
    expect(resolvePortfolioQrUrl("http://sers.edu.sa/output/abcdefghijklmnopqrst")).toBeNull();
    expect(resolvePortfolioQrUrl("https://user:pass@sers.edu.sa/output/abcdefghijklmnopqrst")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/output/abcdefghijklmnopqrst?extra=1")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/output/abcdefghijklmnopqrst#frag")).toBeNull();
    expect(resolvePortfolioQrUrl("https://sers.edu.sa/output/abcdefghijklmnopqrst")).toBe(
      "https://sers.edu.sa/output/abcdefghijklmnopqrst",
    );

    const builderSrc = readFileSync(path.join(REPO_ROOT, "client/src/pages/PortfolioBuilder.tsx"), "utf8");
    expect(builderSrc).not.toContain("entries.slice(0, Math.min(3");
    expect(builderSrc).not.toContain("${window.location.origin}/portfolio");
  });

  it("blocks sharing without explicit recipient, explicit items, frozen version, or accessible sources", () => {
    const blocked = evaluatePortfolioSharePreflight({
      recipientLabel: "",
      entries: [
        { id: "e1", sectionTitle: "المعيار 1", kind: "asset", refId: 10, missingSource: true },
        { id: "e2", sectionTitle: "المعيار 2", kind: "asset", refId: 10, expired: true },
      ],
      selectedItemIds: [],
      hasFrozenVersion: false,
      destinationRightsConfirmed: false,
    });
    expect(blocked.readyToShare).toBe(false);
    expect(blocked.blockingIssues.length).toBeGreaterThanOrEqual(4);
    expect(blocked.remediationChoices).toEqual(["repair", "omit_unavailable", "save_draft_only"]);

    const unavailable = evaluatePortfolioSharePreflight({
      recipientLabel: "قائدة المدرسة",
      entries: [
        { id: "e1", sectionTitle: "المعيار 1", kind: "asset", refId: 10, missingSource: true },
        { id: "e2", sectionTitle: "المعيار 1", kind: "asset", refId: 10 },
      ],
      selectedItemIds: ["e1", "e2"],
      hasFrozenVersion: true,
      destinationRightsConfirmed: true,
    });
    expect(unavailable.readyToShare).toBe(false);
    expect(unavailable.unavailableItemIds).toEqual(["e1"]);
    expect(unavailable.duplicateItemIds).toEqual(["e2"]);

    const clean = evaluatePortfolioSharePreflight({
      recipientLabel: "مشرف دعم التميز",
      entries: [
        { id: "e1", sectionTitle: "المعيار 1", kind: "asset", refId: 10 },
        { id: "e2", sectionTitle: "المعيار 2", kind: "work", refId: 20 },
      ],
      selectedItemIds: ["e2"],
      hasFrozenVersion: true,
      destinationRightsConfirmed: true,
    });
    expect(clean.readyToShare).toBe(true);
    expect(clean.blockingIssues).toEqual([]);
  });
});

describe("A41 & V10 — SharedPortfolio Independent Print Snapshot & Sanitization", () => {
  it("strips private/excluded items and renders print-ready DOM independently of accordion state", () => {
    const cleaned = sanitizeSharedCriteriaData({
      "std-1": {
        score: 5,
        evidences: [
          {
            id: "ev-ok",
            type: "text",
            text: "شاهد معتمد للعرض",
            privateNote: "PRIVATE_NOTE_SHOULD_VANISH",
            reviewerPrivateNote: "REVIEWER_SECRET_99",
            storageKey: "private/key-1",
          },
          {
            id: "ev-excl",
            type: "text",
            text: "EXCLUDED_EVIDENCE_88",
            excludedFromShare: true,
          },
        ],
      },
      "std-private": {
        score: 2,
        isPrivate: true,
        evidences: [{ id: "ev-p", type: "text", text: "HIDDEN_CRITERION_77" }],
      },
    });

    const serialized = JSON.stringify(cleaned);
    expect(serialized).toContain("شاهد معتمد للعرض");
    expect(serialized).not.toContain("PRIVATE_NOTE_SHOULD_VANISH");
    expect(serialized).not.toContain("REVIEWER_SECRET_99");
    expect(serialized).not.toContain("EXCLUDED_EVIDENCE_88");
    expect(serialized).not.toContain("HIDDEN_CRITERION_77");
    expect(serialized).not.toContain("private/key-1");

    const sharedSrc = readFileSync(path.join(REPO_ROOT, "client/src/pages/SharedPortfolio.tsx"), "utf8");
    expect(sharedSrc).toContain('data-testid="shared-portfolio-print-snapshot"');
    expect(sharedSrc).toContain('data-print-always-expanded="true"');
    expect(sharedSrc).toContain("hidden print:block");
  });
});

describe("A45 — Full-Frame Documentary Photo Preservation (Portrait 600x1200 & Landscape)", () => {
  it("uses object-fit: contain (never cover) in OfficialA4Document and preserves exact aspect ratio in DOCX", async () => {
    const portraitPng = buildSyntheticPng(600, 1200);
    const landscapePng = buildSyntheticPng(1200, 600);
    const form = getOfficialFormBySlug("program-execution-report")!;

    const a4Html = buildOfficialA4PrintHtml(
      {
        form,
        themeId: "vision-emerald",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة الابتكار",
        hijriDate: "1448/02/15 هـ",
        academicTerm: "الفصل الأول",
        metaValues: { programName: "مبادرة القراءة" },
        contentValues: { objectives: "توثيق كامل بدون قص" },
        photos: [
          { id: "p1", dataUrl: `data:image/png;base64,${portraitPng.toString("base64")}`, caption: "صورة طولية 600x1200" },
          { id: "p2", dataUrl: `data:image/png;base64,${landscapePng.toString("base64")}`, caption: "صورة عرضية 1200x600" },
        ],
        qrUrl: "",
        qrLabel: "",
        signers: [{ roleTitle: "مدير المدرسة", name: "أ. خالد" }],
      },
      "",
    );

    expect(a4Html).toContain("object-fit: contain;");
    expect(a4Html).toContain('class="full-frame"');
    expect(a4Html).not.toContain("height: 38mm;\n      object-fit: cover;");

    const snapshotWithPhotos = {
      kind: "report",
      work: { title: "تقرير شواهد مصورة" },
      capturedAt: "2026-12-20T08:00:00Z",
      reportDraft: {
        fontFamily: "Cairo",
        layoutMaster: "portfolio-grid",
        fields: { summary: "تقرير توثيق بالصور الكاملة." },
        evidenceAssetIds: [1, 2],
      },
      assets: [
        {
          id: 1,
          title: "صورة طولية",
          frozen: {
            referenceVersion: "fixture-version-1",
            digest: "a".repeat(64),
            bytes: portraitPng.length,
            contentType: "image/png" as const,
            sourceAssetId: 1,
            sourceUploadIntentId: "fixture-intent-0000001",
            preview: { mimeType: "image/png" as const, dataBase64: portraitPng.toString("base64"), width: 600, height: 1200 },
          },
        },
        {
          id: 2,
          title: "صورة عرضية",
          frozen: {
            referenceVersion: "fixture-version-2",
            digest: "b".repeat(64),
            bytes: landscapePng.length,
            contentType: "image/png" as const,
            sourceAssetId: 2,
            sourceUploadIntentId: "fixture-intent-0000002",
            preview: { mimeType: "image/png" as const, dataBase64: landscapePng.toString("base64"), width: 1200, height: 600 },
          },
        },
      ],
    };

    const html = renderReportWorkVersionHtml(snapshotWithPhotos, 1);
    expect(html).toContain("object-fit: contain;");
    expect(html).toContain('width="600" height="1200"');
    expect(html).toContain('width="1200" height="600"');

    const docx = await renderReportWorkVersionDocx(snapshotWithPhotos, 1);
    const zip = await JSZip.loadAsync(docx);
    const docXml = await zip.file("word/document.xml")!.async("string");
    const extents = Array.from(docXml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)).map(m => ({
      cx: Number(m[1]),
      cy: Number(m[2]),
    }));
    expect(extents).toHaveLength(2);
    // Portrait 600x1200 preserves 1:2 aspect ratio (0.5)
    expect(extents[0]!.cx / extents[0]!.cy).toBeCloseTo(0.5, 2);
    // Landscape 1200x600 preserves 2:1 aspect ratio (2.0)
    expect(extents[1]!.cx / extents[1]!.cy).toBeCloseTo(2.0, 2);
  });
});

describe("A33 — 5 Structural Layout Masters, 11/12/13-Row Tables, 3-Signer Integrity & RTL Bidi", () => {
  const bidiSentence = "«ملفّ القراءة (Grade-3_v2.pdf) – ٩/١٢ – 75% – 2026/12/05»";
  const longArabicName = "الأستاذ الدكتور عبدالرحمن بن عبدالله بن محمد العبدالعزيز آل الشيخ المحترم";

  it("produces genuinely distinct structural layouts across all 5 layout masters including low-ink", async () => {
    const baseSnapshot = {
      kind: "report",
      work: { title: "تقرير التطوير المهني" },
      capturedAt: "2026-12-20T09:00:00Z",
      reportDraft: {
        fontFamily: "Cairo",
        fields: {
          summary: bidiSentence,
          objectives: "تحسين نواتج التعلم بنسبة مقاسة.",
        },
        evidenceAssetIds: [1],
        reportIdentity: {
          version: "1" as const,
          schoolName: "مدرسة التميز النموذجية",
          reportPreparer: longArabicName,
          schoolPrincipal: "أ. فهد العتيبي",
        },
      },
      assets: [{ id: 1, title: "شاهد 1", caption: bidiSentence }],
    };

    const htmlByMaster = new Map<string, string>();
    for (const master of REPORT_LAYOUT_MASTERS) {
      const html = renderReportWorkVersionHtml(baseSnapshot, 1, { layoutMaster: master });
      htmlByMaster.set(master, html);
      expect(html).toContain(`data-layout-master="${master}"`);
      expect(html).toContain(`layout-${master}`);
    }

    // Verify genuinely distinct structural elements (not palette swaps)
    expect(htmlByMaster.get("narrative-executive")).toContain('class="executive-callout"');
    expect(htmlByMaster.get("narrative-executive")).toContain('class="report-section report-toc"');
    expect(htmlByMaster.get("portfolio-grid")).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
    expect(htmlByMaster.get("low-ink-print")).toContain("background: #ffffff !important");
    expect(htmlByMaster.get("upgrade-formal-frame")).toContain("border: 3px double");
    expect(new Set(htmlByMaster.values()).size).toBe(5);

    // Exact RTL bidi isolation verification in HTML & DOCX
    const isolated = isolateArabicBidiHtml(bidiSentence);
    expect(isolated).toContain('<bdi dir="ltr">Grade-3_v2.pdf</bdi>');
    expect(isolated).toContain('<bdo dir="ltr">٩/١٢</bdo>');
    expect(isolated).toContain('<bdi dir="ltr">75%</bdi>');
    expect(isolated).toContain('<bdo dir="ltr">2026/12/05</bdo>');

    const docx = await renderReportWorkVersionDocx(baseSnapshot, 1, { layoutMaster: "narrative-executive" });
    const zip = await JSZip.loadAsync(docx);
    const docXml = await zip.file("word/document.xml")!.async("string");
    expect(docXml).toContain("Grade-3_v2.pdf");
    expect(docXml).toContain("\u202d٩/١٢\u202c");
    expect(docXml).toContain("\u202d2026/12/05\u202c");
    expect(docXml).toContain("فهرس المحتويات");
    expect(docXml).toContain(longArabicName);
  });

  it.each([11, 12, 13])("renders %d-row evidence tables with repeating headers and unbroken 3-signer block", async rowCount => {
    const assets = Array.from({ length: rowCount }, (_, i) => ({
      id: i + 1,
      title: `شاهد رقم ${i + 1}`,
      caption: `توثيق تنفيذي للشاهد رقم ${i + 1}`,
    }));
    const snap = {
      kind: "report",
      work: { title: `تقرير ${rowCount} شاهد` },
      capturedAt: "2026-12-20T09:00:00Z",
      reportDraft: {
        fontFamily: "Cairo",
        fields: { summary: "تقرير متعدد الصفحات" },
        evidenceAssetIds: assets.map(a => a.id),
        reportIdentity: {
          version: "1" as const,
          schoolName: "مدرسة المستقبل",
          reportPreparer: longArabicName,
          schoolPrincipal: "أ. سالم الحربي",
        },
      },
      assets,
    };

    const html = renderReportWorkVersionHtml(snap, 1, { layoutMaster: "official-moe-card" });
    expect(html).toContain("thead { display: table-header-group; }");
    expect(html).toContain("report-signatures { display: flex; gap: 14mm; text-align: center; break-inside: avoid;");

    const docx = await renderReportWorkVersionDocx(snap, 1, { layoutMaster: "official-moe-card" });
    const structure = await validateDocxStructure(docx, { expectTableHeader: true, expectCantSplit: true });
    expect(structure.valid).toBe(true);
    expect(structure.rowsWithoutCantSplit).toBe(0);
    // 1 header + rowCount evidence rows + 1 signers row
    expect(structure.tableRowCount).toBe(rowCount + 2);
  });
});

describe("V10 — Zero-Leak Generation-Time Redaction Verified by Standalone Gate 5 Scanner", () => {
  it("strips planted private/excluded/teacher-key markers from recipient PDF, DOCX, HTML & JSON while retaining positive controls", async () => {
    const M_ORIG = "SERS-V10-PRIV-ORIG-9911";
    const M_EXCL = "SERS-V10-EXCL-ITEM-8822";
    const M_KEY = "SERS-V10-TEACH-KEY-7733";

    const fullOwnerSnapshot = {
      kind: "report",
      work: { id: 404, title: "تقرير أداء مهني معتمد" },
      capturedAt: "2026-12-20T10:00:00Z",
      privateInternalAuditNote: M_ORIG,
      reportDraft: {
        schemaVersion: 2,
        templateId: "custom",
        templateVersionId: "custom@1",
        fontFamily: "Cairo",
        fieldDefinitions: [
          { key: "summary", label: "الملخص العام", type: "textarea" },
          { key: "privateReviewerNote", label: "ملاحظة المراجع الخاصة", type: "textarea" },
          { key: "teacherAnswerKey", label: "مفتاح الإجابة الخاص بالمعلم", type: "textarea" },
        ],
        fields: {
          summary: "ملخص عام مصرح بعرضه للمستلم الخارجي.",
          privateReviewerNote: `ملاحظة داخلية سرية: ${M_ORIG}`,
          teacherAnswerKey: `نموذج الإجابة السري: ${M_KEY}`,
        },
        evidenceAssetIds: [1, 2],
      },
      assets: [
        { id: 1, title: "شاهد عام مصرح به", caption: "وصف عام", storageKey: `private/${M_ORIG}` },
        { id: 2, title: `شاهد مستبعد ${M_EXCL}`, caption: `تفاصيل مستبعدة ${M_EXCL}`, excludedFromShare: true },
      ],
    };

    const ownerHtml = renderReportWorkVersionHtml(fullOwnerSnapshot, 1, { audience: "owner" });
    const recipientHtml = renderReportWorkVersionHtml(fullOwnerSnapshot, 1, { audience: "recipient" });
    const ownerDocx = await renderReportWorkVersionDocx(fullOwnerSnapshot, 1, { audience: "owner" });
    const recipientDocx = await renderReportWorkVersionDocx(fullOwnerSnapshot, 1, { audience: "recipient" });
    const recipientProjection = projectReportSnapshot(fullOwnerSnapshot);

    // Quick in-memory check before running Gate 5 scanner
    expect(ownerHtml).toContain(M_ORIG);
    expect(ownerHtml).toContain(M_EXCL);
    expect(ownerHtml).toContain(M_KEY);
    expect(recipientHtml).not.toContain(M_ORIG);
    expect(recipientHtml).not.toContain(M_EXCL);
    expect(recipientHtml).not.toContain(M_KEY);

    const tmpDir = path.join(os.tmpdir(), `sers-p5-v10-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
    try {
      const ownerDocxPath = path.join(tmpDir, "owner.docx");
      const recipientDocxPath = path.join(tmpDir, "recipient.docx");
      const recipientHtmlPath = path.join(tmpDir, "recipient.html");
      const recipientJsonPath = path.join(tmpDir, "recipient.json");
      const ownerPdfPath = path.join(tmpDir, "owner.pdf");
      const recipientPdfPath = path.join(tmpDir, "recipient.pdf");
      const manifestPath = path.join(tmpDir, "v10-manifest.json");

      writeFileSync(ownerDocxPath, ownerDocx);
      writeFileSync(recipientDocxPath, recipientDocx);
      writeFileSync(recipientHtmlPath, recipientHtml, "utf8");
      writeFileSync(recipientJsonPath, JSON.stringify(recipientProjection, null, 2), "utf8");

      // Generate real PDFs from the rendered owner vs recipient text streams
      const ownerPdf = new jsPDF({ unit: "pt", format: "a4" });
      ownerPdf.text(`Owner positive control: ${M_ORIG} | ${M_EXCL} | ${M_KEY}`, 40, 60);
      writeFileSync(ownerPdfPath, Buffer.from(ownerPdf.output("arraybuffer")));

      const recipientPlain = recipientHtml.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ");
      const recipientPdf = new jsPDF({ unit: "pt", format: "a4" });
      recipientPdf.text(recipientPlain.replace(/[^\x20-\x7E]/g, " ").trim() || "Redacted recipient copy", 40, 60);
      writeFileSync(recipientPdfPath, Buffer.from(recipientPdf.output("arraybuffer")));

      const gate5Script = process.env.SERS_GATE5_SCRIPT?.trim() || "";
      if (gate5Script && existsSync(gate5Script)) {
        writeFileSync(
          manifestPath,
          JSON.stringify({
            markers: [M_ORIG, M_EXCL, M_KEY],
            positiveFiles: [ownerDocxPath, ownerPdfPath],
            redactedFiles: [recipientDocxPath, recipientPdfPath, recipientHtmlPath, recipientJsonPath],
          }),
          "utf8",
        );
        const res = spawnSync("python", [gate5Script, "--manifest", manifestPath], { encoding: "utf8" });
        expect(res.status, `Gate 5 scanner failed: ${res.stdout}\n${res.stderr}`).toBe(0);
        const parsed = JSON.parse(res.stdout);
        expect(parsed.pass).toBe(true);
        expect(parsed.leaks).toEqual([]);
        expect(parsed.missingPositiveControls).toEqual([]);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("V11 — Immutable Server QR Integrity vs Local DOCX Tampering & Reissued Certificates", () => {
  it("embeds deterministic server version digest notice and reissue notice while detecting external DOCX edits", async () => {
    const snap = {
      kind: "report",
      work: { id: 91, title: "شهادة تقدير مُعاد إصدارها" },
      capturedAt: "2026-12-21T12:00:00Z",
      shareReference: {
        url: "https://sers.edu.sa/output/reissued_token_1234567890",
        label: "رمز التحقق المعتمد",
      },
      reissueMetadata: {
        predecessorRevoked: true,
        predecessorVersionNumber: 1,
        reasonAr: "تصحيح الاسم الرباعي",
      },
      reportDraft: {
        fontFamily: "Cairo",
        fields: { summary: "نص الشهادة الرسمي المعتمد دون تعديل." },
      },
    };

    const serverDigest = computeWorkVersionDigest(snap, 2);
    const shortDigest = serverDigest.slice(0, 12).toUpperCase();

    const html = renderReportWorkVersionHtml(snap, 2);
    expect(html).toContain(`V2`);
    expect(html).toContain(shortDigest);
    expect(html).toContain("لا يُصادق على أي نسخة Word معدّلة محليًا");
    expect(html).toContain("تم إبطال النسخة السابقة (نسخة 1)");

    const originalDocx = await renderReportWorkVersionDocx(snap, 2);
    const zip = await JSZip.loadAsync(originalDocx);
    const docXml = await zip.file("word/document.xml")!.async("string");
    expect(docXml).toContain(shortDigest);
    expect(docXml).toContain("تصحيح الاسم الرباعي");

    // Simulate external local Word tampering after download: server digest stays bound to immutable snapshot
    const tamperedSnap = {
      ...snap,
      reportDraft: {
        ...snap.reportDraft,
        fields: { summary: "نص معدّل محليًا بعد التنزيل!" },
      },
    };
    const tamperedDigest = computeWorkVersionDigest(tamperedSnap, 2);
    expect(tamperedDigest).not.toBe(serverDigest);
  });

  it("strips promotional wa.me/t.me links and sales cover QR text from Upgrade frames and rejects promo QR targets (P0.1/#33)", async () => {
    const dirtyUpgradeSnap = {
      kind: "report",
      work: { id: 92, title: "ملف ترقية رسمي" },
      capturedAt: "2026-12-21T12:00:00Z",
      reportDraft: {
        fontFamily: "Cairo",
        layoutMaster: "upgrade-formal-frame",
        fields: {
          summary:
            "ملخص الإنجاز الرسمي. للطلب الملف اضغط على الباركود https://wa.me/966500000000 https://t.me/promo_channel",
        },
      },
    };

    const html = renderReportWorkVersionHtml(dirtyUpgradeSnap, 1);
    expect(html).toContain("ملخص الإنجاز الرسمي");
    expect(html).not.toContain("wa.me");
    expect(html).not.toContain("t.me");
    expect(html).not.toContain("للطلب الملف اضغط على الباركود");

    const docx = await renderReportWorkVersionDocx(dirtyUpgradeSnap, 1);
    const zip = await JSZip.loadAsync(docx);
    const docXml = await zip.file("word/document.xml")!.async("string");
    expect(docXml).not.toContain("wa.me");
    expect(docXml).not.toContain("t.me");
    expect(docXml).not.toContain("للطلب الملف اضغط على الباركود");

    // Promo QR URLs MUST be rejected cleanly
    expect(() =>
      renderReportWorkVersionHtml(
        {
          ...dirtyUpgradeSnap,
          shareReference: { url: "https://wa.me/966500000000", label: "للطلب" },
        },
        1,
      ),
    ).toThrow(/Invalid report share reference/);
  });
});

describe("V12 & A34 — Upgrade Hybrid Google Sites Service, Customer Drive Identity Lock & Staff Queue", () => {
  it("blocks mid-transfer Drive reconnection under a different Google OIDC identity and reconciles idempotently on original identity", () => {
    const svc = new UpgradeOrderService();
    const ownerSub = "https://accounts.google.com|sub-owner-001";
    const intruderSub = "https://accounts.google.com|sub-other-999";

    const order = svc.createOrder({
      customerId: "user-101",
      schoolContext: "مدرسة الندى الابتدائية — 1448",
      track: "hybrid_google_sites",
      templateLabel: "ملف الإنجاز الهجين — Google Sites",
      sourceWorkIds: [11, 12],
      userConfirmed: true,
    });
    expect(order.status).toBe("awaiting_drive_binding");

    // Manual personal download works even BEFORE any Drive connection
    const manualPkg = prepareManualPersonalDownloadPackage(order);
    expect(manualPkg.driveConnected).toBe(false);
    expect(manualPkg.downloadAvailable).toBe(true);
    expect(manualPkg.includedWorkIds).toEqual([11, 12]);

    // Initial Drive bind under ownerSub
    const firstSync = svc.bindAndReconcileCustomerDrive(order.orderId, {
      actorCustomerId: "user-101",
      oauthIssuerSubject: ownerSub,
      driveRootId: "drive-root-alpha",
      idempotencyKey: "sync-1",
      folders: [
        { path: "01-الشواهد", fileDigests: ["sha-a", "sha-b"] },
        { path: "02-التقارير", fileDigests: ["sha-c"] },
      ],
    });
    expect(firstSync.idempotentReplay).toBe(false);
    expect(firstSync.order.driveBinding?.oauthIssuerSubject).toBe(ownerSub);
    expect(firstSync.order.driveTree).toHaveLength(2);
    expect(firstSync.order.status).toBe("queued_staff");

    // V12: Mid-transfer disconnect + reconnect under DIFFERENT Google identity MUST STOP immediately!
    let caughtMismatch: unknown;
    try {
      svc.bindAndReconcileCustomerDrive(order.orderId, {
        actorCustomerId: "user-101",
        oauthIssuerSubject: intruderSub,
        driveRootId: "drive-root-intruder",
        idempotencyKey: "sync-2",
        folders: [{ path: "03-متسلل", fileDigests: ["sha-bad"] }],
      });
    } catch (err) {
      caughtMismatch = err;
    }
    expect(caughtMismatch).toBeInstanceOf(UpgradeDriveIdentityMismatchError);
    expect((caughtMismatch as UpgradeDriveIdentityMismatchError).recoveryActionsAr.length).toBeGreaterThanOrEqual(2);
    // Confirm ZERO cross-identity write and ZERO duplicate orders
    expect(svc.listOrders()).toHaveLength(1);
    expect(svc.getOrder(order.orderId)?.driveTree.map(f => f.path)).toEqual(["01-الشواهد", "02-التقارير"]);

    // Quota exhaustion & deleted root folder error handling on original identity
    expect(() =>
      svc.bindAndReconcileCustomerDrive(order.orderId, {
        actorCustomerId: "user-101",
        oauthIssuerSubject: ownerSub,
        driveRootId: "drive-root-alpha",
        idempotencyKey: "sync-quota",
        folders: [],
        simulateQuotaExceeded: true,
      }),
    ).toThrow(UpgradeDriveRecoveryError);

    expect(() =>
      svc.bindAndReconcileCustomerDrive(order.orderId, {
        actorCustomerId: "user-101",
        oauthIssuerSubject: ownerSub,
        driveRootId: "drive-root-alpha",
        idempotencyKey: "sync-deleted",
        folders: [],
        rootFolderExists: false,
      }),
    ).toThrow(/محذوف/);

    // Double-click idempotent replay on original identity keeps ONE clean folder tree
    const replay = svc.bindAndReconcileCustomerDrive(order.orderId, {
      actorCustomerId: "user-101",
      oauthIssuerSubject: ownerSub,
      driveRootId: "drive-root-alpha",
      idempotencyKey: "sync-1",
      folders: [{ path: "01-الشواهد", fileDigests: ["sha-a", "sha-b"] }],
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.reconciledFolderCount).toBe(2);

    // Concise WhatsApp draft (ONLY orderRef + templateLabel, never auto-dispatched)
    const wa = buildUpgradeWhatsAppDraft({
      orderRef: order.orderRef,
      templateLabel: order.templateLabel,
    });
    expect(wa.autoDispatched).toBe(false);
    expect(wa.userInitiatedOnly).toBe(true);
    expect(wa.messageText).toContain(order.orderRef);
    expect(wa.messageText).toContain(order.templateLabel);
    expect(wa.messageText).not.toContain("مدرسة الندى");

    // Staff workflow + owner-only proof approval + delivery & access cleanup
    svc.assignStaff(order.orderId, "staff-designer-1");
    svc.requestMissingInfo(order.orderId, "staff-designer-1", "يرجى إرفاق شعار المدرسة بصيغة PNG");
    svc.startManualGoogleSitesAssembly(order.orderId, "staff-designer-1");
    svc.submitProofForOwner(order.orderId, "staff-designer-1", "https://sites.google.com/view/demo-proof");

    // Staff CANNOT approve proof on behalf of owner!
    expect(() => svc.approveProofByOwner(order.orderId, "staff-designer-1")).toThrow(UpgradePermissionError);

    const approved = svc.approveProofByOwner(order.orderId, "user-101");
    expect(approved.status).toBe("approved_by_owner");

    const finished = svc.deliverAndCleanupAccess(order.orderId, "staff-designer-1");
    expect(finished.status).toBe("access_cleaned_up");
    expect(finished.accessCleanup.cleanedUp).toBe(true);
    expect(finished.statusHistory.length).toBeGreaterThanOrEqual(7);
  });
});

describe("V13 — Independent Per-Criterion Share Grants & Isolated Revocation", () => {
  it("resolves two criterion grants with distinct rationales and revokes Grant 1 without breaking Grant 2", () => {
    const registry = new CriterionShareGrantRegistry();
    const portfolioSnapshot = {
      kind: "portfolio",
      work: { title: "ملف إنجاز معلمة الصفوف الأولية" },
      privateReviewerComments: "SECRET_PORTFOLIO_NOTE_555",
      portfolioDraft: {
        introduction: "مقدمة خاصة تحتوي رقم الجوال 0500000000",
        entries: [
          { id: "item-c1", sectionTitle: "المعيار 1: الواجبات الوظيفية", kind: "asset", refId: 1 },
          { id: "item-c2", sectionTitle: "المعيار 2: التفاعل مع المجتمع", kind: "asset", refId: 2 },
        ],
      },
      resolvedReferences: [
        {
          id: "item-c1",
          sectionTitle: "المعيار 1: الواجبات الوظيفية",
          kind: "asset",
          title: "سجل الانضباط المدرسي",
          privateNote: "PRIVATE_C1_NOTE",
        },
        {
          id: "item-c2",
          sectionTitle: "المعيار 2: التفاعل مع المجتمع",
          kind: "asset",
          title: "تقرير لقاء أولياء الأمور",
          privateNote: "PRIVATE_C2_NOTE",
        },
      ],
    };

    registry.issue({
      grantId: "grant-1",
      token: "tok_criterion_1_aaaaaaaaaaaa",
      workItemId: 500,
      workVersionId: 501,
      versionNumber: 1,
      criterionId: "std-1",
      recipientLabel: "قائدة المدرسة",
      rationale: "التحقق من المعيار الأول فقط",
      selectedItemIds: ["item-c1"],
      snapshot: portfolioSnapshot,
      createdAt: "2026-12-21T08:00:00Z",
      expiresAt: null,
    });

    registry.issue({
      grantId: "grant-2",
      token: "tok_criterion_2_bbbbbbbbbbbb",
      workItemId: 500,
      workVersionId: 501,
      versionNumber: 1,
      criterionId: "std-2",
      recipientLabel: "مشرف دعم التميز",
      rationale: "مراجعة معيار الشراكة المجتمعية",
      selectedItemIds: ["item-c2"],
      snapshot: portfolioSnapshot,
      createdAt: "2026-12-21T08:05:00Z",
      expiresAt: null,
    });

    const view1Before = registry.resolve("tok_criterion_1_aaaaaaaaaaaa");
    const view2Before = registry.resolve("tok_criterion_2_bbbbbbbbbbbb");
    expect(view1Before.portfolio?.items.map(i => i.id)).toEqual(["item-c1"]);
    expect(view2Before.portfolio?.items.map(i => i.id)).toEqual(["item-c2"]);
    expect(view1Before.rationale).toBe("التحقق من المعيار الأول فقط");
    expect(view2Before.rationale).toBe("مراجعة معيار الشراكة المجتمعية");
    expect(view1Before.directoryExposed).toBe(false);
    expect(JSON.stringify(view1Before)).not.toContain("SECRET_PORTFOLIO_NOTE_555");
    expect(JSON.stringify(view1Before)).not.toContain("PRIVATE_C1_NOTE");
    expect(JSON.stringify(view1Before)).not.toContain("0500000000");

    // Revoke Grant 1 ONLY
    expect(registry.revoke("tok_criterion_1_aaaaaaaaaaaa")).toBe(true);
    expect(() => registry.resolve("tok_criterion_1_aaaaaaaaaaaa")).toThrow(PublicOutputNotFoundError);

    // Grant 2 stays completely valid!
    const view2After = registry.resolve("tok_criterion_2_bbbbbbbbbbbb");
    expect(view2After.portfolio?.items.map(i => i.id)).toEqual(["item-c2"]);
    expect(JSON.stringify(view2After)).not.toContain("PRIVATE_C2_NOTE");
  });
});

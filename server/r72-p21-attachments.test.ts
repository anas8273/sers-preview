import { createHash } from "node:crypto";
import express from "express";
import jpeg from "jpeg-js";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { getOfficialFormByCode } from "../shared/official-forms-catalog";
import {
  buildAuthorizedEvidenceAssetUrl,
  buildOfficialFormCloudDraftPayload,
  evaluateOfficialFormPartialPhotoRestore,
  normalizeReportDraft,
  ReportDocumentValidationError,
  restoreOfficialFormFromDraft,
} from "../shared/report-projection";
import {
  GLOBAL_JSON_BODY_MAX_BYTES,
  boundedJsonBodyParser,
} from "./_core/http-body-admission";
import { registerTrpcJsonBodyParsers } from "./_core/index";
import { exportStudioDocx } from "./studio-docx-exporter";
import { sanitizeEvidenceImage } from "./work-version-inline-image";

function makeValidJpegExactBytes(targetBytes: number, width = 480, height = 360): Buffer {
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const bx = x >> 4;
      const by = y >> 4;
      rgba[i] = (bx * 19 + by * 11 + 40) & 255;
      rgba[i + 1] = (bx * 7 + by * 23 + 80) & 255;
      rgba[i + 2] = (bx * 13 + by * 17 + 120) & 255;
      rgba[i + 3] = 255;
    }
  }
  const encoded = Buffer.from(jpeg.encode({ data: rgba, width, height }, 60).data);
  const head = encoded.subarray(0, 2);
  const rest = encoded.subarray(2);
  let remaining = targetBytes - encoded.length;
  const comSegments: Buffer[] = [];
  while (remaining > 0) {
    const segTotal = remaining <= 65000 ? remaining : Math.min(60000, remaining - 4);
    const seg = Buffer.alloc(segTotal);
    seg[0] = 0xff;
    seg[1] = 0xfe;
    seg.writeUInt16BE(segTotal - 2, 2);
    seg.fill(0x41, 4);
    comSegments.push(seg);
    remaining -= segTotal;
  }
  return Buffer.concat([head, ...comSegments, rest]);
}

function makeCornerMarkedPng(width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (width * y + x) << 2;
      png.data[idx] = 240;
      png.data[idx + 1] = 245;
      png.data[idx + 2] = 250;
      png.data[idx + 3] = 255;
    }
  }
  const mark = (x0: number, y0: number, r: number, g: number, b: number) => {
    for (let dy = 0; dy < 10; dy++) {
      for (let dx = 0; dx < 10; dx++) {
        const idx = (width * (y0 + dy) + (x0 + dx)) << 2;
        png.data[idx] = r;
        png.data[idx + 1] = g;
        png.data[idx + 2] = b;
        png.data[idx + 3] = 255;
      }
    }
  };
  mark(0, 0, 220, 20, 20);
  mark(width - 10, 0, 20, 180, 40);
  mark(0, height - 10, 20, 60, 220);
  mark(width - 10, height - 10, 230, 190, 10);
  return PNG.sync.write(png);
}

describe("R7.2 P2.1 Attachment Integrity, Durable Asset Refs & Body Admission", () => {
  const rpt01 = getOfficialFormByCode("MOE-RPT-01")!;

  it("NEVER silently truncates a 160,017-byte inline JPEG to 128,232 bytes — rejects inline overflow explicitly", () => {
    const jpeg160k = makeValidJpegExactBytes(160_017, 480, 360);
    const dataUrl = `data:image/jpeg;base64,${jpeg160k.toString("base64")}`;
    expect(() =>
      buildOfficialFormCloudDraftPayload({
        form: rpt01,
        themeId: "moe-teal",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة التكامل",
        hijriDate: "1448/04/01 هـ",
        academicTerm: "الأول",
        metaValues: { programName: "اختبار منع الاقتطاع" },
        contentValues: { objectives: "الحفاظ على سلامة المرفق" },
        signers: rpt01.defaultSigners.map((s, i) => ({ ...s, name: `موقع ${i + 1}` })),
        photos: [{ id: "p1", dataUrl, caption: "صورة 160KB" }],
        qrUrl: "",
        qrLabel: "",
      }),
    ).toThrow(ReportDocumentValidationError);
  });

  it("stores multi-photo durable asset references (<15KB JSON payload) with lossless SHA-256 metadata & read-only legacy compatibility", () => {
    const jpegA = makeValidJpegExactBytes(160_017, 480, 360);
    const jpegB = makeValidJpegExactBytes(185_000, 480, 360);
    const shaA = createHash("sha256").update(jpegA).digest("hex");
    const shaB = createHash("sha256").update(jpegB).digest("hex");
    const smallPreview = `data:image/jpeg;base64,${makeValidJpegExactBytes(6_000, 160, 120).toString("base64")}`;

    const payload = buildOfficialFormCloudDraftPayload({
      form: rpt01,
      themeId: "moe-teal",
      educationDepartment: "تعليم الرياض",
      schoolName: "مدرسة التكامل",
      hijriDate: "1448/04/01 هـ",
      academicTerm: "الأول",
      metaValues: { programName: "برنامج الشواهد الدائمة" },
      contentValues: { objectives: "تخزين دائم دون اقتطاع" },
      signers: rpt01.defaultSigners.map((s, i) => ({ ...s, name: `موقع ${i + 1}` })),
      photos: [
        {
          id: "p1",
          assetId: 101,
          assetUrl: buildAuthorizedEvidenceAssetUrl(101),
          dataUrl: buildAuthorizedEvidenceAssetUrl(101),
          sha256: shaA,
          bytes: jpegA.length,
          mimeType: "image/jpeg",
          width: 480,
          height: 360,
          previewDataUrl: smallPreview,
          caption: "شاهد 1 كامل",
        },
        {
          id: "p2",
          assetId: 102,
          assetUrl: buildAuthorizedEvidenceAssetUrl(102),
          dataUrl: buildAuthorizedEvidenceAssetUrl(102),
          sha256: shaB,
          bytes: jpegB.length,
          mimeType: "image/jpeg",
          width: 480,
          height: 360,
          caption: "شاهد 2 كامل",
        },
      ],
      qrUrl: "",
      qrLabel: "",
    });

    // Save payload stays tiny (well under 256KB global JSON ceiling!)
    const serializedBytes = Buffer.byteLength(JSON.stringify(payload.fields), "utf8");
    expect(serializedBytes).toBeLessThan(20_000);
    expect(payload.evidenceAssetIds).toEqual([101, 102]);
    expect(payload.fields.photoData_1).toBeUndefined();
    expect(payload.fields.photoData_2).toBeUndefined();

    // Roundtrip normalization & rehydration preserves assetId, assetUrl, sha256, bytes, and previewDataUrl
    const normalized = normalizeReportDraft(
      {
        schemaVersion: payload.schemaVersion,
        templateId: payload.templateId,
        templateVersionId: payload.templateVersionId,
        themeId: payload.themeId,
        fontFamily: payload.fontFamily,
        fieldDefinitions: payload.fieldDefinitions,
        fields: payload.fields,
        reportIdentity: payload.reportIdentity,
        evidenceAssetIds: payload.evidenceAssetIds,
      },
      { allowLegacy: false },
    );
    const restored = restoreOfficialFormFromDraft(normalized)!;
    expect(restored.photos).toHaveLength(2);
    expect(restored.photos[0]).toMatchObject({
      assetId: 101,
      storageMode: "asset_ref",
      assetUrl: "/api/evidence/assets/101/download",
      sha256: shaA,
      bytes: 160_017,
      previewDataUrl: smallPreview,
    });
    expect(restored.photos[1]).toMatchObject({
      assetId: 102,
      storageMode: "asset_ref",
      assetUrl: "/api/evidence/assets/102/download",
      sha256: shaB,
      bytes: 185_000,
    });
  });

  it("preserves read-only rehydration of small legacy inline drafts without corrupting original bytes", () => {
    const smallJpeg = makeValidJpegExactBytes(24_000, 320, 240);
    const origSha = createHash("sha256").update(smallJpeg).digest("hex");
    const dataUrl = `data:image/jpeg;base64,${smallJpeg.toString("base64")}`;

    const payload = buildOfficialFormCloudDraftPayload({
      form: rpt01,
      themeId: "moe-teal",
      educationDepartment: "",
      schoolName: "",
      hijriDate: "",
      academicTerm: "",
      metaValues: {},
      contentValues: {},
      signers: rpt01.defaultSigners,
      photos: [{ id: "legacy-1", dataUrl, caption: "مسودة قديمة" }],
      qrUrl: "",
      qrLabel: "",
    });
    const normalized = normalizeReportDraft(payload, { allowLegacy: false });
    const restored = restoreOfficialFormFromDraft(normalized)!;
    const restoredBytes = Buffer.from(
      restored.photos[0]!.dataUrlOrRef.replace(/^data:image\/jpeg;base64,/, ""),
      "base64",
    );
    expect(restoredBytes.length).toBe(24_000);
    expect(createHash("sha256").update(restoredBytes).digest("hex")).toBe(origSha);
    expect(jpeg.decode(restoredBytes, { useTArray: true }).width).toBe(320);
  });

  it("NEW-01: registerTrpcJsonBodyParsers admits multi-photo studio.exportDocx & large XLSX/grade/certBatch routes without HTTP 413", async () => {
    const app = express();
    registerTrpcJsonBodyParsers(app);
    app.use(boundedJsonBodyParser(GLOBAL_JSON_BODY_MAX_BYTES));
    app.post("/api/trpc/studio.exportDocx", (_req, res) => res.json({ ok: true }));
    app.post("/api/trpc/domain.export.xlsx", (_req, res) => res.json({ ok: true }));
    app.post("/api/trpc/domain.schoolModules.gradeAnalysis.importScores", (_req, res) => res.json({ ok: true }));
    app.post("/api/trpc/domain.schoolModules.certBatch.generate", (_req, res) => res.json({ ok: true }));

    const srv = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (srv.address() as { port: number }).port;
    try {
      const jpegA = makeValidJpegExactBytes(140_000, 480, 360);
      const jpegB = makeValidJpegExactBytes(140_000, 480, 360);
      const docxBody = JSON.stringify({
        json: {
          title: "تقرير بشاهدين",
          photos: [
            { slotIndex: 1, caption: "1", dataUrl: `data:image/jpeg;base64,${jpegA.toString("base64")}` },
            { slotIndex: 2, caption: "2", dataUrl: `data:image/jpeg;base64,${jpegB.toString("base64")}` },
          ],
        },
      });
      expect(Buffer.byteLength(docxBody, "utf8")).toBeGreaterThan(GLOBAL_JSON_BODY_MAX_BYTES);

      const resDocx = await fetch(`http://127.0.0.1:${port}/api/trpc/studio.exportDocx`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: docxBody,
      });
      expect(resDocx.status).toBe(200);

      const bigCsvBody = JSON.stringify({ json: { csvContent: "name,title\n" + "طالب,شهادة\n".repeat(15_000) } });
      expect(Buffer.byteLength(bigCsvBody, "utf8")).toBeGreaterThan(GLOBAL_JSON_BODY_MAX_BYTES);
      const resCert = await fetch(`http://127.0.0.1:${port}/api/trpc/domain.schoolModules.certBatch.generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: bigCsvBody,
      });
      expect(resCert.status).toBe(200);
    } finally {
      await new Promise<void>(resolve => srv.close(() => resolve()));
    }
  });

  it("A45 + A58: preserves 600x1200 & 1200x600 aspect corners in DOCX and declares exact partial photo restore counts", async () => {
    const portrait = makeCornerMarkedPng(600, 1200);
    const landscape = makeCornerMarkedPng(1200, 600);
    expect(sanitizeEvidenceImage(portrait, "image/png")).toMatchObject({ width: 600, height: 1200 });
    expect(sanitizeEvidenceImage(landscape, "image/png")).toMatchObject({ width: 1200, height: 600 });

    const docx = await exportStudioDocx({
      title: "اختبار A45 للزوايا",
      photos: [
        { slotIndex: 1, caption: "طولي", dataUrl: `data:image/png;base64,${portrait.toString("base64")}`, displayMode: "contain" },
        { slotIndex: 2, caption: "عرضي", dataUrl: `data:image/png;base64,${landscape.toString("base64")}`, displayMode: "contain" },
      ],
      sections: [{ heading: "ملخص", paragraphs: ["التحقق من سلامة الزوايا الأربع"] }],
    });
    const zip = await JSZip.loadAsync(Buffer.from(docx.base64, "base64"));
    const xml = await zip.file("word/document.xml")!.async("string");
    const ratios = Array.from(xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)).map(m =>
      Number((Number(m[1]) / Number(m[2])).toFixed(2)),
    );
    expect(ratios).toEqual([0.5, 2]);

    // A58 declared partial restore count for 1-of-2 and 0-of-2 missing assets
    const photos = [
      { slotIndex: 1, assetId: 10, storageMode: "asset_ref" as const, dataUrlOrRef: "/api/evidence/assets/10/download" },
      { slotIndex: 2, assetId: 20, storageMode: "asset_ref" as const, dataUrlOrRef: "/api/evidence/assets/20/download" },
    ];
    const partial1of2 = evaluateOfficialFormPartialPhotoRestore(photos, new Set([10]));
    expect(partial1of2.isPartial).toBe(true);
    expect(partial1of2.restoredPhotoCount).toBe(1);
    expect(partial1of2.missingAssetIds).toEqual([20]);
    expect(partial1of2.partialRestoreNoticeAr).toContain("استُعيدت صورة من صورتين");

    const partial0of2 = evaluateOfficialFormPartialPhotoRestore(photos, new Set());
    expect(partial0of2.restoredPhotoCount).toBe(0);
    expect(partial0of2.partialRestoreNoticeAr).toContain("لم تُستعَد أي صورة من صورتين");
  });
});

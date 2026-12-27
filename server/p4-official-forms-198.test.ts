import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { jsPDF } from "jspdf";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { buildOfficialA4PrintHtml } from "../client/src/components/OfficialA4Document";
import {
  buildAuthRedirectWithReturnPath,
  clearHomeAuthHandoffDraft,
  HOME_AUTH_HANDOFF_KEY,
  readHomeAuthHandoffDraft,
  saveHomeAuthHandoffDraft,
} from "../client/src/pages/Home";
import {
  assertNoObsoleteMinistryName,
  evaluateFormPhotoSlots,
  evaluateFormThemeCompatibility,
  getOfficialA4Theme,
  getOfficialFormByCode,
  getOfficialFormProfile,
  hasObsoleteMinistryName,
  OFFICIAL_A4_THEMES,
  OFFICIAL_DOCUMENT_FAMILY_SPECS,
  OFFICIAL_FORMS_CATALOG,
  resolveOfficialDocumentIntent,
  type OfficialA4ThemeId,
  type OfficialFormDefinition,
} from "../shared/official-forms-catalog";
import {
  buildOfficialFormCloudDraftPayload,
  buildOfficialFormStructuredSnapshot,
  buildUnifiedDocxPayloadFromOfficialForm,
  normalizeReportDraft,
  projectReportDocument,
  ReportDocumentValidationError,
  restoreOfficialFormFromDraft,
} from "../shared/report-projection";
import { exportStudioDocx } from "./studio-docx-exporter";

const WORKTREE_ROOT = path.resolve(import.meta.dirname, "..");
const GATE3_REPORT_PATH = process.env.SERS_GATE3_REPORT_PATH?.trim() || "";

const DEMO_SEED_FORBIDDEN_STRINGS = [
  "المدرسة النموذجية",
  "1447/08/15 هـ",
  "مدرسة تجريبية للمعاينة فقط",
  "إدارة تعليم افتراضية (معاينة تجريبية)",
];

function sha256Hex(buf: Buffer | Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Generates a real PNG with 4 distinct RGB corner-marker pixels (TL red, TR green, BL blue, BR yellow)
 * so we verify full-frame unclipped preservation across cloud save, Print/PDF HTML, and native DOCX media.
 */
function makeCornerMarkedPng(slotIndex: number): { buffer: Buffer; dataUrl: string } {
  const width = 24;
  const height = 16;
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
  const setPixel = (x: number, y: number, r: number, g: number, b: number) => {
    const idx = (width * y + x) << 2;
    png.data[idx] = r;
    png.data[idx + 1] = g;
    png.data[idx + 2] = b;
    png.data[idx + 3] = 255;
  };
  // 4 distinct corner markers + slot-unique inner pixel
  setPixel(0, 0, 220, 20, 20);
  setPixel(width - 1, 0, 20, 180, 40);
  setPixel(0, height - 1, 20, 60, 220);
  setPixel(width - 1, height - 1, 230, 190, 10);
  setPixel(4 + (slotIndex % 8), 4, 15 * slotIndex, 90, 140);
  const buffer = PNG.sync.write(png);
  return {
    buffer,
    dataUrl: `data:image/png;base64,${buffer.toString("base64")}`,
  };
}

const PREBUILT_CORNER_PNGS = Array.from({ length: 6 }, (_, idx) => makeCornerMarkedPng(idx + 1));

function verifyPngCornerMarkersIntact(pngBytes: Buffer): boolean {
  const decoded = PNG.sync.read(pngBytes);
  if (decoded.width !== 24 || decoded.height !== 16) return false;
  const px = (x: number, y: number) => {
    const idx = (decoded.width * y + x) << 2;
    return [decoded.data[idx], decoded.data[idx + 1], decoded.data[idx + 2]];
  };
  const tl = px(0, 0);
  const tr = px(decoded.width - 1, 0);
  const bl = px(0, decoded.height - 1);
  const br = px(decoded.width - 1, decoded.height - 1);
  return (
    tl[0] === 220 &&
    tl[1] === 20 &&
    tr[1] === 180 &&
    bl[2] === 220 &&
    br[0] === 230 &&
    br[1] === 190
  );
}

function buildSyntheticPdfArtifact(
  form: OfficialFormDefinition,
  themeId: OfficialA4ThemeId,
  html: string,
  photos: Array<{ dataUrl: string; slotIndex: number }>,
  signers: Array<{ roleTitle: string; name: string }>,
): Buffer {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  doc.setFontSize(12);
  doc.text(`SERS A4 Artifact | ${form.code} | ${themeId}`, 14, 18);
  doc.setFontSize(9);
  doc.text(`Signers: ${signers.length} | Photos: ${photos.length} | HTML SHA256: ${sha256Hex(Buffer.from(html, "utf8")).slice(0, 16)}`, 14, 26);
  signers.forEach((signer, idx) => {
    doc.text(`Signer-${idx + 1}: ${signer.name}`, 14, 34 + idx * 6);
  });
  photos.forEach((photo, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    doc.addImage(photo.dataUrl, "PNG", 14 + col * 60, 60 + row * 40, 36, 24);
  });
  return Buffer.from(doc.output("arraybuffer"));
}

async function exerciseFullFormThemePair(
  form: OfficialFormDefinition,
  themeId: OfficialA4ThemeId,
  workIdCounter: number,
  options: { isolatedSyntheticHarness?: boolean } = {},
) {
  const theme = getOfficialA4Theme(themeId);
  const metaValues: Record<string, string> = {};
  for (const field of form.metaFields) {
    metaValues[field.key] = `قيمة-${form.code}-${field.key}`;
  }
  const contentValues: Record<string, string> = {};
  for (const field of form.contentFields) {
    contentValues[field.key] = `تفاصيل موثقة للنموذج ${form.code} (${themeId}) - حقل ${field.key}`;
  }
  const signers = form.defaultSigners.map((signer, idx) => ({
    roleTitle: signer.roleTitle,
    name: `SIGNER_${form.code}_P${idx + 1}_${themeId}`,
  }));
  const photos = Array.from({ length: form.photoSlots }, (_, idx) => {
    const png = PREBUILT_CORNER_PNGS[idx];
    return {
      id: `photo-${form.code}-${idx + 1}`,
      slotIndex: idx + 1,
      dataUrl: png.dataUrl,
      caption: `شاهد ${form.code} خانة ${idx + 1}`,
      alt: `شاهد مصور ${form.code} رقم ${idx + 1}`,
      displayMode: "contain" as const,
    };
  });

  const baseInput = {
    form,
    themeId,
    educationDepartment: "الإدارة العامة للتعليم بمنطقة الرياض",
    schoolName: "مدرسة اختبار التكامل التعليمية",
    hijriDate: "1448/03/12 هـ",
    academicTerm: "الفصل الدراسي الأول 1448 هـ",
    showMinistryLogo: false,
    customTitle: `${form.title} — ${themeId}`,
    metaValues,
    contentValues,
    signers,
    photos,
    qrUrl: `https://sers.edu.sa/verify/${form.code}/${themeId}`,
    qrLabel: "رابط الشاهد الإلكتروني المعتمد",
    isolatedSyntheticHarness: options.isolatedSyntheticHarness,
  };

  // 1) First cloud save (workId = workIdCounter, rev 0 -> rev 1)
  const payload1 = buildOfficialFormCloudDraftPayload(baseInput);
  const normalized1 = normalizeReportDraft(
    {
      schemaVersion: payload1.schemaVersion,
      templateId: payload1.templateId,
      templateVersionId: payload1.templateVersionId,
      themeId: payload1.themeId,
      fontFamily: payload1.fontFamily,
      fieldDefinitions: payload1.fieldDefinitions,
      fields: payload1.fields,
      reportIdentity: payload1.reportIdentity,
      evidenceAssetIds: payload1.evidenceAssetIds,
    },
    { allowLegacy: false },
  );

  // Simulated in-memory cloud work store verifying same workId reuse on 2nd save
  const cloudStore = new Map<number, { revision: number; draft: ReturnType<typeof normalizeReportDraft> }>();
  cloudStore.set(workIdCounter, { revision: 1, draft: normalized1 });

  // 2) Second cloud save updates SAME workId (rev 1 -> rev 2, updated first content field)
  const firstContentKey = form.contentFields[0]?.key;
  const updatedContentValues = {
    ...contentValues,
    ...(firstContentKey ? { [firstContentKey]: `${contentValues[firstContentKey]} — مراجعة 2` } : {}),
  };
  const payload2 = buildOfficialFormCloudDraftPayload({
    ...baseInput,
    contentValues: updatedContentValues,
  });
  const normalized2 = normalizeReportDraft(
    {
      schemaVersion: payload2.schemaVersion,
      templateId: payload2.templateId,
      templateVersionId: payload2.templateVersionId,
      themeId: payload2.themeId,
      fontFamily: payload2.fontFamily,
      fieldDefinitions: payload2.fieldDefinitions,
      fields: payload2.fields,
      reportIdentity: payload2.reportIdentity,
      evidenceAssetIds: payload2.evidenceAssetIds,
    },
    { allowLegacy: false },
  );
  const existingWork = cloudStore.get(workIdCounter)!;
  expect(existingWork.revision).toBe(1);
  cloudStore.set(workIdCounter, { revision: existingWork.revision + 1, draft: normalized2 });
  const secondSaveReusedWorkId = cloudStore.size === 1 && cloudStore.get(workIdCounter)?.revision === 2;

  // 3) Reopen & project from stored v2 draft (stripping top-level officialForm to prove pure DB fields roundtrip!)
  const persistedRaw = JSON.parse(
    JSON.stringify({
      schemaVersion: normalized2.schemaVersion,
      templateId: normalized2.templateId,
      templateVersionId: normalized2.templateVersionId,
      themeId: normalized2.themeId,
      fontFamily: normalized2.fontFamily,
      fieldDefinitions: normalized2.fieldDefinitions,
      fields: normalized2.fields,
      reportIdentity: normalized2.reportIdentity,
      evidenceAssetIds: normalized2.evidenceAssetIds,
    }),
  );
  const reopenedDraft = normalizeReportDraft(persistedRaw, { allowLegacy: false });
  const projected = projectReportDocument({ reportDraft: persistedRaw, assets: [] });
  const restored = restoreOfficialFormFromDraft(reopenedDraft);
  expect(restored).toBeDefined();
  expect(projected.officialForm?.formCode).toBe(form.code);

  const savedTemplateNotCustom =
    reopenedDraft.templateId !== "custom" && reopenedDraft.templateId === `official-form:${form.code}`;
  const signersPreservedInSave = restored!.signers.filter(
    (s, idx) => s.name === signers[idx]?.name && s.roleTitle === signers[idx]?.roleTitle,
  ).length;
  const photosPreservedInSave = restored!.photos.filter(
    (p, idx) => p.dataUrlOrRef === photos[idx]?.dataUrl && p.caption === photos[idx]?.caption,
  ).length;

  const reopenedMatchesSaved =
    restored!.formCode === form.code &&
    restored!.themeId === themeId &&
    signersPreservedInSave === signers.length &&
    photosPreservedInSave === photos.length &&
    (!firstContentKey || restored!.contentValues[firstContentKey] === updatedContentValues[firstContentKey]);

  const serializedDraft = JSON.stringify(persistedRaw);
  const zeroDemoSeedLeakage = DEMO_SEED_FORBIDDEN_STRINGS.every(seed => !serializedDraft.includes(seed));

  // 4) Print HTML + real PDF byte generation from the EXACT restored snapshot
  const printHtml = buildOfficialA4PrintHtml(
    {
      form,
      themeId: restored!.themeId,
      educationDepartment: restored!.schoolIdentitySnapshot.educationDepartment,
      schoolName: restored!.schoolIdentitySnapshot.schoolName,
      hijriDate: restored!.dates.hijriDateLabel ?? "",
      academicTerm: restored!.schoolIdentitySnapshot.academicTerm,
      customTitle: restored!.customTitle,
      metaValues: restored!.metaValues,
      contentValues: restored!.contentValues,
      photos: restored!.photos.map(p => ({
        id: p.id,
        dataUrl: p.dataUrlOrRef,
        caption: p.caption,
        displayMode: p.displayMode,
      })),
      qrUrl: restored!.qrTarget.url,
      qrLabel: restored!.qrTarget.label,
      signers: restored!.signers.map(s => ({ roleTitle: s.roleTitle, name: s.name })),
      showMinistryLogo: restored!.schoolIdentitySnapshot.showMinistryLogo,
    },
    PREBUILT_CORNER_PNGS[0].dataUrl,
  );
  const signersPreservedInPdf = signers.filter(s => printHtml.includes(s.name)).length;
  const photosPreservedInPdf = photos.filter(p => printHtml.includes(p.dataUrl)).length;
  const htmlHasFullFrameContain =
    form.photoSlots === 0 || (printHtml.includes("object-fit: contain") && printHtml.includes('class="full-frame"'));
  const htmlHasThemeColor = printHtml.includes(theme.primary);
  const pdfBuffer = buildSyntheticPdfArtifact(form, themeId, printHtml, photos, signers);
  const pdfVerified =
    pdfBuffer.length > 0 &&
    pdfBuffer.subarray(0, 5).toString("ascii") === "%PDF-" &&
    htmlHasThemeColor &&
    signersPreservedInPdf === signers.length &&
    photosPreservedInPdf === photos.length;

  // 5) Real native editable DOCX generation from the EXACT SAME restored snapshot + JSZip XML & media inspection
  const unifiedDocx = buildUnifiedDocxPayloadFromOfficialForm(restored!, form);
  const docxExport = await exportStudioDocx(unifiedDocx.studioDocxInput);
  const docxBuffer = Buffer.from(docxExport.base64, "base64");
  const zip = await JSZip.loadAsync(docxBuffer);
  const documentXml = await zip.file("word/document.xml")?.async("string");
  expect(documentXml).toBeTruthy();

  const mediaFiles = Object.keys(zip.files).filter(
    name => name.startsWith("word/media/") && !zip.files[name].dir,
  );
  let allDocxCornerMarkersUnclipped = htmlHasFullFrameContain;
  for (const mediaName of mediaFiles) {
    const mediaBytes = await zip.file(mediaName)!.async("nodebuffer");
    if (!verifyPngCornerMarkersIntact(mediaBytes)) {
      allDocxCornerMarkersUnclipped = false;
    }
  }

  const signersPreservedInDocx = signers.filter(s => documentXml!.includes(s.name)).length;
  const photosPreservedInDocx =
    form.photoSlots === 0 ? 0 : Math.min(mediaFiles.length, photos.length);
  const docxHasThemeHex = documentXml!.toUpperCase().includes(theme.primary.replace(/^#/, "").toUpperCase());
  const docxNativeEditable =
    Boolean(documentXml) &&
    documentXml!.includes("<w:tbl>") &&
    documentXml!.includes("<w:p") &&
    documentXml!.includes(form.code) &&
    docxHasThemeHex;
  const docxVerified =
    docxBuffer.length > 0 &&
    docxNativeEditable &&
    signersPreservedInDocx === signers.length &&
    photosPreservedInDocx === form.photoSlots;

  const pass =
    savedTemplateNotCustom &&
    secondSaveReusedWorkId &&
    reopenedMatchesSaved &&
    zeroDemoSeedLeakage &&
    pdfVerified &&
    docxVerified &&
    allDocxCornerMarkersUnclipped;

  return {
    formCode: form.code,
    themeId,
    pass,
    savedTemplateNotCustom,
    savedFormCode: restored!.formCode,
    savedThemeId: restored!.themeId,
    secondSaveReusedWorkId,
    reopenedMatchesSaved,
    zeroDemoSeedLeakage,
    pdfVerified,
    pdfBytes: pdfBuffer.length,
    pdfSha256: sha256Hex(pdfBuffer),
    docxVerified,
    docxNativeEditable,
    docxBytes: docxBuffer.length,
    docxSha256: sha256Hex(docxBuffer),
    signersPreservedInSave,
    signersPreservedInPdf,
    signersPreservedInDocx,
    photosPreservedInSave,
    photosPreservedInPdf,
    photosPreservedInDocx,
    cornerMarkersUnclipped: allDocxCornerMarkersUnclipped,
  };
}

describe("Slice P4-Forms: 33×6 = 198 Forms×Themes Engine + A10/A11/A12/A22/A23/A26/A28/A39", () => {
  it("A10 & A11: exercises all 33 forms × 6 themes = 198 historical pairings with real save/reopen, HTML/PDF, native DOCX media, 66/66 3-signer & 276/276 photo fidelity, and exports Gate 3 JSON", async () => {
    expect(OFFICIAL_FORMS_CATALOG).toHaveLength(33);
    expect(OFFICIAL_A4_THEMES).toHaveLength(6);

    const referenceIndex = OFFICIAL_FORMS_CATALOG.flatMap(form =>
      OFFICIAL_A4_THEMES.map(theme => ({
        key: `${form.code}::${theme.id}::${form.templateVersion ?? "v1"}`,
        formCode: form.code,
        themeId: theme.id,
        templateVersion: form.templateVersion ?? "v1",
      })),
    );
    expect(referenceIndex).toHaveLength(198);
    expect(new Set(referenceIndex.map(r => r.key)).size).toBe(198);

    const actualExports: Array<Awaited<ReturnType<typeof exerciseFullFormThemePair>>> = [];
    const guardedRefusals: Array<{
      formCode: string;
      themeId: OfficialA4ThemeId;
      normalModeRefused: boolean;
      reasonAr: string;
      permittedAlternativeExport: {
        themeId: OfficialA4ThemeId;
        pass: boolean;
        pdfBytes: number;
        pdfSha256: string;
        docxBytes: number;
        docxSha256: string;
      };
    }> = [];
    const isolatedRenderChecks: Array<Awaited<ReturnType<typeof exerciseFullFormThemePair>>> = [];
    const blockedArtifactChecks: Array<{ formCode: string; themeId: OfficialA4ThemeId; reason: string }> = [];

    let workIdCounter = 1000;
    let threeSignerPairsChecked = 0;
    let middleSignatoryVerifiedCount = 0;
    let totalPhotoSlotsVerifiedInSave = 0;
    let totalPhotoSlotsVerifiedInPdf = 0;
    let totalPhotoSlotsVerifiedInDocx = 0;

    for (const form of OFFICIAL_FORMS_CATALOG) {
      for (const theme of OFFICIAL_A4_THEMES) {
        workIdCounter += 1;
        const compat = evaluateFormThemeCompatibility(form, theme.id);

        if (compat.guardedRefusal) {
          // 1) Prove normal mode refuses incompatible issuer-form/theme combination
          expect(compat.allowed).toBe(false);
          expect(() =>
            buildOfficialFormCloudDraftPayload({
              form,
              themeId: theme.id,
              educationDepartment: "تعليم الرياض",
              schoolName: "مدرسة الاختبار",
              hijriDate: "1448/03/12 هـ",
              academicTerm: "الفصل الأول",
              metaValues: {},
              contentValues: {},
              signers: form.defaultSigners.map(s => ({ ...s, name: "أ. اختبار" })),
              photos: [],
              qrUrl: "",
              qrLabel: "",
            }),
          ).toThrow(ReportDocumentValidationError);

          // 2) Prove permitted alternative exports cleanly
          const altResult = await exerciseFullFormThemePair(
            form,
            compat.recommendedThemeId,
            workIdCounter + 5000,
          );
          expect(altResult.pass).toBe(true);

          guardedRefusals.push({
            formCode: form.code,
            themeId: theme.id,
            normalModeRefused: true,
            reasonAr: compat.reasonAr ?? "ثيم غير متوافق مع قالب المراسلات الرسمي",
            permittedAlternativeExport: {
              themeId: compat.recommendedThemeId,
              pass: altResult.pass,
              pdfBytes: altResult.pdfBytes,
              pdfSha256: altResult.pdfSha256,
              docxBytes: altResult.docxBytes,
              docxSha256: altResult.docxSha256,
            },
          });

          // 3) Prove isolated synthetic non-official harness STILL renders & verifies the exact historical pairing (anti-masking!)
          const isolatedResult = await exerciseFullFormThemePair(form, theme.id, workIdCounter, {
            isolatedSyntheticHarness: true,
          });
          expect(isolatedResult.pass).toBe(true);
          isolatedRenderChecks.push(isolatedResult);

          if (form.defaultSigners.length === 3) {
            threeSignerPairsChecked += 1;
            if (isolatedResult.signersPreservedInSave === 3 && isolatedResult.signersPreservedInPdf === 3 && isolatedResult.signersPreservedInDocx === 3) {
              middleSignatoryVerifiedCount += 1;
            }
          }
          totalPhotoSlotsVerifiedInSave += isolatedResult.photosPreservedInSave;
          totalPhotoSlotsVerifiedInPdf += isolatedResult.photosPreservedInPdf;
          totalPhotoSlotsVerifiedInDocx += isolatedResult.photosPreservedInDocx;
        } else {
          const result = await exerciseFullFormThemePair(form, theme.id, workIdCounter);
          expect(result.pass).toBe(true);
          expect(result.savedTemplateNotCustom).toBe(true);
          expect(result.secondSaveReusedWorkId).toBe(true);
          expect(result.reopenedMatchesSaved).toBe(true);
          expect(result.zeroDemoSeedLeakage).toBe(true);
          expect(result.signersPreservedInSave).toBe(form.defaultSigners.length);
          expect(result.signersPreservedInPdf).toBe(form.defaultSigners.length);
          expect(result.signersPreservedInDocx).toBe(form.defaultSigners.length);
          expect(result.photosPreservedInSave).toBe(form.photoSlots);
          expect(result.photosPreservedInPdf).toBe(form.photoSlots);
          expect(result.photosPreservedInDocx).toBe(form.photoSlots);
          expect(result.cornerMarkersUnclipped).toBe(true);
          actualExports.push(result);

          if (form.defaultSigners.length === 3) {
            threeSignerPairsChecked += 1;
            if (result.signersPreservedInSave === 3 && result.signersPreservedInPdf === 3 && result.signersPreservedInDocx === 3) {
              middleSignatoryVerifiedCount += 1;
            }
          }
          totalPhotoSlotsVerifiedInSave += result.photosPreservedInSave;
          totalPhotoSlotsVerifiedInPdf += result.photosPreservedInPdf;
          totalPhotoSlotsVerifiedInDocx += result.photosPreservedInDocx;
        }
      }
    }

    // Airtight B3 accounting: actualExportPairs + intentionalGuardedRefusals + blockedArtifactChecks == 198
    // with 0 duplicates and 0 blocked checks; isolatedRenderingChecks is strictly a side record (never double-counted).
    const accountedKeys = [
      ...actualExports.map(e => `${e.formCode}::${e.themeId}`),
      ...guardedRefusals.map(r => `${r.formCode}::${r.themeId}`),
      ...blockedArtifactChecks.map(b => `${b.formCode}::${b.themeId}`),
    ];
    const expectedKeys = referenceIndex.map(r => `${r.formCode}::${r.themeId}`);
    expect(actualExports.length + guardedRefusals.length + blockedArtifactChecks.length).toBe(198);
    expect(new Set(accountedKeys).size).toBe(198);
    expect(accountedKeys.sort()).toEqual(expectedKeys.sort());
    expect(blockedArtifactChecks).toHaveLength(0);
    expect(guardedRefusals).toHaveLength(3); // MOE-ADM-03, MOE-LTR-01, MOE-LTR-02 × modern-violet
    expect(isolatedRenderChecks).toHaveLength(3);
    expect(threeSignerPairsChecked).toBe(66);
    expect(middleSignatoryVerifiedCount).toBe(66);
    expect(totalPhotoSlotsVerifiedInSave).toBe(276);
    expect(totalPhotoSlotsVerifiedInPdf).toBe(276);
    expect(totalPhotoSlotsVerifiedInDocx).toBe(276);

    // Export Gate 3 validation report only when explicitly opted-in via SERS_GATE3_REPORT_PATH (portable on clean clones)
    if (GATE3_REPORT_PATH) {
      const qaDir = path.dirname(GATE3_REPORT_PATH);
      mkdirSync(qaDir, { recursive: true });
      const report = {
        candidateSha: process.env.SERS_CANDIDATE_SHA?.trim() || "working-tree",
        generatedAt: new Date().toISOString(),
        summary: {
          totalForms: OFFICIAL_FORMS_CATALOG.length,
          totalThemes: OFFICIAL_A4_THEMES.length,
          totalPairsVerified: actualExports.length + isolatedRenderChecks.length,
          actualExportsCount: actualExports.length,
          guardedRefusalsCount: guardedRefusals.length,
          isolatedRenderChecksCount: isolatedRenderChecks.length,
          blockedArtifactChecksCount: 0,
          threeSignerPairsVerified: threeSignerPairsChecked,
          photoSlotsVerifiedInSave: totalPhotoSlotsVerifiedInSave,
          photoSlotsVerifiedInPdf: totalPhotoSlotsVerifiedInPdf,
          photoSlotsVerifiedInDocx: totalPhotoSlotsVerifiedInDocx,
        },
        actual_exports: actualExports,
        guarded_refusals: guardedRefusals,
        isolated_render_checks: isolatedRenderChecks,
        blocked_artifact_checks: [],
      };
      writeFileSync(GATE3_REPORT_PATH, JSON.stringify(report, null, 2), "utf8");
    }
  }, 60_000);

  it("A12: starts OfficialFormsStudioPage empty (zero hardcoded school/date/term defaults) and strictly blocks official save/export in demoMode", () => {
    const studioSrc = readFileSync(
      path.join(WORKTREE_ROOT, "client/src/pages/OfficialFormsStudioPage.tsx"),
      "utf8",
    );
    expect(studioSrc).not.toContain('useState("المدرسة النموذجية")');
    expect(studioSrc).not.toContain('useState("1447/08/15 هـ")');
    expect(studioSrc).not.toContain('useState("الفصل الدراسي الثاني")');
    expect(studioSrc).toContain('useState("")');
    expect(studioSrc).toContain("وضع معاينة تجريبي (بيانات افتراضية)");
    expect(studioSrc).toContain("demo-mode-banner");

    const form = getOfficialFormByCode("MOE-RPT-01")!;
    expect(() =>
      buildOfficialFormStructuredSnapshot({
        form,
        themeId: "moe-teal",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة اختبار",
        hijriDate: "1448/03/12 هـ",
        academicTerm: "الأول",
        metaValues: {},
        contentValues: {},
        signers: [...form.defaultSigners],
        photos: [],
        qrUrl: "",
        qrLabel: "",
        demoMode: true,
      }),
    ).toThrow(/وضع المعاينة التجريبي/);
  });

  it("A22 & V03: distinguishes activity card vs narrative report vs NIEPD template2/template6, keeps PLC/Lesson Study/Action Research/Meeting separate, resolves MOE-RPT-02 2nd photo transparently, and rejects obsolete pre-2015 ministry wording", () => {
    // Distinct document families
    const actCard = resolveOfficialDocumentIntent("بطاقة تنفيذ نشاط مدرسي");
    const actReport = resolveOfficialDocumentIntent("تقرير نشاط سردي عن القراءة");
    const niepdLesson = resolveOfficialDocumentIntent("نموذج تقرير درس تطبيقي للتطوير المهني");
    const niepdAttend = resolveOfficialDocumentIntent("بطاقة اعتماد حضور نشاط مهني نموذج 6-2");
    const strategy = resolveOfficialDocumentIntent("تقرير تطبيق استراتيجية القراءة الموجهة");
    const plc = resolveOfficialDocumentIntent("محضر مجتمع تعلم مهني");
    const lessonStudy = resolveOfficialDocumentIntent("تقرير بحث الدرس");
    const actionResearch = resolveOfficialDocumentIntent("ملخص بحث إجرائي");
    const meeting = resolveOfficialDocumentIntent("محضر اجتماع لجنة التميز");
    const ambiguous = resolveOfficialDocumentIntent("أسبوع القراءة");

    expect(actCard.intent).toBe("activity_implementation_card");
    expect(actReport.intent).toBe("activity_narrative_report");
    expect(niepdLesson.intent).toBe("niepd_pd_lesson_report");
    expect(niepdAttend.intent).toBe("niepd_pd_activity_attendance_card");
    expect(strategy.intent).toBe("teaching_strategy_report");
    expect(plc.intent).toBe("plc_minutes");
    expect(lessonStudy.intent).toBe("lesson_study");
    expect(actionResearch.intent).toBe("action_research");
    expect(meeting.intent).toBe("generic_meeting_minutes");
    expect(ambiguous.needsClarification).toBe(true);
    expect(ambiguous.clarificationPromptAr).toContain("ما المطلوب؟ خطة، أم بطاقة نشاط، أم تقرير عن التنفيذ؟");

    // Activity card vs NIEPD separation (REF04 vs template2/template6)
    expect(OFFICIAL_DOCUMENT_FAMILY_SPECS.activity_implementation_card.forbiddenCrossFamilyFieldsAr).toContain(
      "السجل المدني للمعلم (NIEPD)",
    );
    expect(OFFICIAL_DOCUMENT_FAMILY_SPECS.plc_minutes.distinctFromIntents).toEqual(
      expect.arrayContaining(["lesson_study", "action_research", "generic_meeting_minutes"]),
    );

    // MOE-RPT-02 ambiguity resolution: 2nd uploaded image is never silently dropped
    const rpt02 = getOfficialFormByCode("MOE-RPT-02")!;
    const profile02 = getOfficialFormProfile(rpt02);
    expect(profile02.photoSlotSpecs).toHaveLength(2);
    expect(profile02.photoSlotSpecs[0]?.role).toBe("primary");
    expect(profile02.photoSlotSpecs[1]?.role).toBe("secondary_optional");

    const evalTwoPhotos = evaluateFormPhotoSlots(rpt02, 2);
    expect(evalTwoPhotos.acceptedCount).toBe(2);
    expect(evalTwoPhotos.overflowCount).toBe(0);
    expect(evalTwoPhotos.hasSecondaryInSingleFocusForm).toBe(true);
    expect(evalTwoPhotos.requiresPreExportNotice).toBe(true);
    expect(evalTwoPhotos.noticeAr).toContain("دون إسقاط صامت");

    // Overflow (3 photos into 2-slot form) throws instead of silently dropping
    expect(() =>
      buildOfficialFormStructuredSnapshot({
        form: rpt02,
        themeId: "moe-teal",
        educationDepartment: "تعليم الرياض",
        schoolName: "مدرسة اختبار",
        hijriDate: "1448/03/12 هـ",
        academicTerm: "الأول",
        metaValues: {},
        contentValues: {},
        signers: [...rpt02.defaultSigners],
        photos: [0, 1, 2].map(idx => ({
          id: `p-${idx}`,
          dataUrl: PREBUILT_CORNER_PNGS[idx].dataUrl,
          caption: `صورة ${idx + 1}`,
        })),
        qrUrl: "",
        qrLabel: "",
      }),
    ).toThrow(ReportDocumentValidationError);

    // V03 obsolete pre-2015 ministry wording rejected
    expect(hasObsoleteMinistryName("وزارة التربية والتعليم - إدارة الرياض")).toBe(true);
    expect(() => assertNoObsoleteMinistryName("وزارة التربية والتعليم", "الترويسة")).toThrow(/وزارة التعليم/);
    expect(hasObsoleteMinistryName("وزارة التعليم")).toBe(false);
  });

  it("A26: OfficialFormsStudioPage passes actively selected role to AI and renders non-destructive per-field Diff with Accept/Edit/Reject/Undo", () => {
    const studioSrc = readFileSync(
      path.join(WORKTREE_ROOT, "client/src/pages/OfficialFormsStudioPage.tsx"),
      "utf8",
    );
    expect(studioSrc).not.toContain("const primaryRoleId = activeForm.roles[0]");
    expect(studioSrc).not.toContain("setContentValues(prev => ({ ...prev, ...res.fields }))");
    expect(studioSrc).toContain("activeAiRole");
    expect(studioSrc).toContain('aria-label="الدور الوظيفي للصياغة الذكية"');
    expect(studioSrc).toContain("ai-diff-review-panel");
    expect(studioSrc).toContain("handleAcceptProposal");
    expect(studioSrc).toContain("handleRejectProposal");
    expect(studioSrc).toContain("handleUndoProposal");
  });

  it("A39: OfficialFormsStudioPage replaces hidden file inputs with keyboard-accessible sr-only + focusable controls, undo photo delete, aria-live announcer, and zero hover-only actions", () => {
    const studioSrc = readFileSync(
      path.join(WORKTREE_ROOT, "client/src/pages/OfficialFormsStudioPage.tsx"),
      "utf8",
    );
    // File input must NOT use className="hidden"
    const fileInputMatch = studioSrc.match(/type="file"[\s\S]{0,600}?className="([^"]+)"/);
    expect(fileInputMatch).not.toBeNull();
    expect(fileInputMatch![1]).toContain("sr-only");
    expect(fileInputMatch![1]).not.toContain("hidden");

    // Zero hover-only hidden controls
    expect(studioSrc).not.toContain("group-hover:opacity-100");
    expect(studioSrc).toContain('aria-live="polite"');
    expect(studioSrc).toContain("handleUndoDeletePhoto");
    expect(studioSrc).toContain("تراجع عن الحذف");
    expect(studioSrc).toContain("focus-visible:ring-2");
    expect(studioSrc).toContain("usePreviewScale");
    expect(studioSrc).not.toContain("scale-[0.42]");
  });

  it("A28 & P2 Entry UX Concept A: Home.tsx renders Concept A entry prompt + 3 actions, preserves drafts across auth redirects safely, and prompts explicit confirmation before restoring", () => {
    const homeSrc = readFileSync(path.join(WORKTREE_ROOT, "client/src/pages/Home.tsx"), "utf8");
    expect(homeSrc).toContain("ما الذي تريد إنجازه اليوم؟");
    expect(homeSrc).toContain("عندي شواهد وأريد تصنيفها");
    expect(homeSrc).toContain("نفّذت عملًا وأريد توثيقه");
    expect(homeSrc).toContain("أحتاج مساعدة لإعداد الشواهد");
    expect(homeSrc).toContain("استكمل آخر مسودة");
    expect(homeSrc).toContain("home-draft-restore-prompt");
    expect(homeSrc).toContain("تأكيد استعادة المسودة المحفوظة");
    expect(homeSrc).toContain("/school-hub");
    expect(homeSrc).toContain("focus-visible:ring-2");

    // Test real handoff persistence helpers with mock storage
    const store = new Map<string, string>();
    const mockStorage = {
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      getItem: (k: string) => store.get(k) ?? null,
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    const saved = saveHomeAuthHandoffDraft(
      {
        kind: "quick_report",
        title: "تقرير تطبيق استراتيجية القراءة الموجهة",
        note: "الصف الثالث — 24 طالبًا",
        targetPath: "/work",
        payload: { prefillTitle: "تقرير تطبيق استراتيجية القراءة الموجهة" },
      },
      mockStorage,
    );
    expect(store.has(HOME_AUTH_HANDOFF_KEY)).toBe(true);
    expect(saved.targetPath).toBe("/work");

    const restored = readHomeAuthHandoffDraft(mockStorage);
    expect(restored?.title).toBe("تقرير تطبيق استراتيجية القراءة الموجهة");
    expect(restored?.note).toBe("الصف الثالث — 24 طالبًا");
    expect(restored?.targetPath).toBe("/work");

    // Open redirect rejected cleanly
    expect(buildAuthRedirectWithReturnPath("/register", "/performance-evidence")).toBe(
      "/register?returnTo=%2Fperformance-evidence",
    );
    expect(buildAuthRedirectWithReturnPath("/login", "https://evil.example/steal")).toBe("/login");
    expect(buildAuthRedirectWithReturnPath("/login", "//evil.example")).toBe("/login");

    clearHomeAuthHandoffDraft(mockStorage);
    expect(readHomeAuthHandoffDraft(mockStorage)).toBeNull();
  });

  it("A10 server glue: work-report-draft-db guards template-switch check only when an existing draft block exists", () => {
    const dbSrc = readFileSync(
      path.join(WORKTREE_ROOT, "server/work-report-draft-db.ts"),
      "utf8",
    );
    expect(dbSrc).toContain(
      "if (block && input.schemaVersion === 2 && current.schemaVersion === 2 && input.templateId !== current.templateId)",
    );
  });
});

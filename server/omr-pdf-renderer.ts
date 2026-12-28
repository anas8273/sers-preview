/**
 * SERS v8.1-S6 — RTL Arabic OMR Bubble Sheet PDF Renderer (A4 & A5)
 *
 * Generates crisp, single-page, 100% offline RTL Arabic bubble sheets using the
 * shared `renderHtmlToPdf` pipeline (embedded local Cairo fonts, zero CDN calls)
 * and the exact coordinate geometry from `shared/omr-cv-core.ts`.
 *
 * Strictly enforces Saudi 2025 Exam Guide compliance:
 *   - Hard-refuses `assessmentType === "official_final_exam"` (403 FORBIDDEN)
 *   - Prints the mandatory non-summative 2025 Exam Guide header on every sheet
 *   - Includes 4 high-contrast asymmetric corner fiducials (TL hollow target for orientation),
 *     left/right side timing tracks, UTF-8 QR code encoding `{v:1, assessmentId, sheetLayout,
 *     questionCount, choiceCount}`, and student numeric ID bubbles / code field.
 */

import qrcode from "qrcode-generator";
import { formatNumeralString } from "../shared/arabic-plural";
import {
  getOmrChoiceLabels,
  isOfficialFinalExamType,
  OMR_ASSESSMENT_TYPE_LABELS_AR,
  OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR,
  OMR_MAX_QUESTIONS,
  OMR_MIN_QUESTIONS,
  OMR_PDPL_LOCAL_ONLY_NOTICE_AR,
  OMR_SHEET_LAYOUT_SPECS,
  OMR_SHEET_NON_SUMMATIVE_HEADER_AR,
  type OmrQrPayload,
  type OmrSheetRenderOutput,
  type OmrSheetRenderSpec,
} from "../shared/omr-contracts";
import { computeOmrSheetGeometry, type OmrSheetGeometry } from "../shared/omr-cv-core";
import { renderHtmlToPdf } from "./pdf-renderer";

const UTF8_ENCODER = new TextEncoder();

export class OmrForbiddenAssessmentTypeError extends Error {
  readonly code = "FORBIDDEN" as const;
  readonly statusCode = 403 as const;

  constructor(message: string = OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR) {
    super(message);
    this.name = "OmrForbiddenAssessmentTypeError";
  }
}

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function createOmrQrSvg(payload: OmrQrPayload): string {
  const json = JSON.stringify(payload);
  (qrcode as unknown as { stringToBytes: (s: string) => number[] }).stringToBytes = (s: string) =>
    Array.from(UTF8_ENCODER.encode(s));
  const qr = qrcode(0, "M");
  qr.addData(json, "Byte");
  qr.make();
  return qr.createSvgTag({ cellSize: 2, margin: 2, scalable: true });
}

function formatNumber(value: number | string, numeralMode?: "arabic" | "western"): string {
  const text = String(value);
  return numeralMode === "arabic" ? formatNumeralString(text, "arabic_indic") : text;
}

function buildOmrVectorLayerSvg(
  geometry: OmrSheetGeometry,
  numeralMode?: "arabic" | "western",
  preprintedStudentCode?: string | null,
): string {
  const { pageWidthMm, pageHeightMm, fiducialSizeMm, fiducialCentersMm, fiducialInnerHoleRatio } =
    geometry;
  const halfFid = fiducialSizeMm * 0.5;
  const innerSize = fiducialSizeMm * fiducialInnerHoleRatio;
  const halfInner = innerSize * 0.5;

  const parts: string[] = [];

  // 1. Four High-Contrast Corner Fiducial Markers (TL has inner white orientation square)
  const cornerList = [
    { key: "tl", pt: fiducialCentersMm.tl, hollow: true },
    { key: "tr", pt: fiducialCentersMm.tr, hollow: false },
    { key: "br", pt: fiducialCentersMm.br, hollow: false },
    { key: "bl", pt: fiducialCentersMm.bl, hollow: false },
  ] as const;

  for (const c of cornerList) {
    // Crisp white quiet zone around each fiducial
    const qz = fiducialSizeMm + 4;
    parts.push(
      `<rect x="${(c.pt.x - qz * 0.5).toFixed(2)}" y="${(c.pt.y - qz * 0.5).toFixed(2)}" width="${qz.toFixed(2)}" height="${qz.toFixed(2)}" fill="#FFFFFF" />`,
    );
    parts.push(
      `<rect data-fiducial="${c.key}" x="${(c.pt.x - halfFid).toFixed(2)}" y="${(c.pt.y - halfFid).toFixed(2)}" width="${fiducialSizeMm.toFixed(2)}" height="${fiducialSizeMm.toFixed(2)}" fill="#000000" />`,
    );
    if (c.hollow) {
      parts.push(
        `<rect data-fiducial-orientation="tl-hole" x="${(c.pt.x - halfInner).toFixed(2)}" y="${(c.pt.y - halfInner).toFixed(2)}" width="${innerSize.toFixed(2)}" height="${innerSize.toFixed(2)}" fill="#FFFFFF" />`,
      );
    }
  }

  // 2. Left & Right Side Timing Tracks aligned with every question row
  for (const mark of geometry.timingMarks) {
    const halfW = mark.widthMm * 0.5;
    const halfH = mark.heightMm * 0.5;
    parts.push(
      `<rect data-timing="left-${mark.rowIndex}" x="${(mark.leftXMm - halfW).toFixed(2)}" y="${(mark.yMm - halfH).toFixed(2)}" width="${mark.widthMm.toFixed(2)}" height="${mark.heightMm.toFixed(2)}" fill="#000000" />`,
      `<rect data-timing="right-${mark.rowIndex}" x="${(mark.rightXMm - halfW).toFixed(2)}" y="${(mark.yMm - halfH).toFixed(2)}" width="${mark.widthMm.toFixed(2)}" height="${mark.heightMm.toFixed(2)}" fill="#000000" />`,
    );
  }

  // 3. Column Frames, Column Choice Headers & Alternating Light Row Striping (below CV threshold)
  const choiceLabels = getOmrChoiceLabels(geometry.choiceCount);
  const isA4 = geometry.pageSize === "A4";
  const colGapMm =
    geometry.columns === 1 ? 0 : geometry.columns === 2 ? (isA4 ? 12 : 7) : 7.5;
  const totalGridWidthMm = geometry.gridRightMm - geometry.gridLeftMm;
  const colWidthMm = (totalGridWidthMm - colGapMm * (geometry.columns - 1)) / geometry.columns;
  const rowPitchMm = (geometry.gridBottomMm - geometry.gridTopMm) / geometry.rowsPerColumn;
  const qNumBandMm = isA4
    ? geometry.columns === 3
      ? 9.5
      : 13
    : geometry.columns === 2
      ? 8.5
      : 13;
  const bubblesSpanMm = colWidthMm - qNumBandMm - 2;
  const bubbleStepMm = bubblesSpanMm / geometry.choiceCount;

  const headerBarH = isA4 ? 5.2 : 4.4;
  const headerBarY = geometry.gridTopMm - headerBarH - 0.6;

  for (let col = 0; col < geometry.columns; col += 1) {
    const colRightX = geometry.gridRightMm - col * (colWidthMm + colGapMm);
    const colLeftX = colRightX - colWidthMm;

    // Outer subtle border around column block
    parts.push(
      `<rect x="${colLeftX.toFixed(2)}" y="${headerBarY.toFixed(2)}" width="${colWidthMm.toFixed(2)}" height="${(geometry.gridBottomMm - headerBarY + 1).toFixed(2)}" rx="1.6" fill="none" stroke="#CBD5E1" stroke-width="0.35" />`,
    );
    // Emerald tinted column header strip
    parts.push(
      `<rect x="${colLeftX.toFixed(2)}" y="${headerBarY.toFixed(2)}" width="${colWidthMm.toFixed(2)}" height="${headerBarH.toFixed(2)}" rx="1.4" fill="#ECFDF5" stroke="#A7F3D0" stroke-width="0.25" />`,
    );

    const headerTextY = headerBarY + headerBarH * 0.68;
    const qHeaderX = colRightX - qNumBandMm * 0.5;
    parts.push(
      `<text x="${qHeaderX.toFixed(2)}" y="${headerTextY.toFixed(2)}" text-anchor="middle" font-family="Cairo, Tajawal, sans-serif" font-size="${isA4 ? 2.7 : 2.2}" font-weight="700" fill="#065F46">س</text>`,
    );

    const firstChoiceX = colRightX - qNumBandMm - bubbleStepMm * 0.5;
    for (let c = 0; c < geometry.choiceCount; c += 1) {
      const cx = firstChoiceX - c * bubbleStepMm;
      parts.push(
        `<text x="${cx.toFixed(2)}" y="${headerTextY.toFixed(2)}" text-anchor="middle" font-family="Cairo, Tajawal, sans-serif" font-size="${isA4 ? 2.8 : 2.3}" font-weight="700" fill="#065F46">${escapeHtml(choiceLabels[c] ?? "")}</text>`,
      );
    }

    // Ultra-light row guide lines between every 5th row for visual scanning
    for (let r = 1; r < geometry.rowsPerColumn; r += 1) {
      if (r % 5 !== 0) continue;
      const lineY = geometry.gridTopMm + r * rowPitchMm;
      parts.push(
        `<line x1="${(colLeftX + 1).toFixed(2)}" y1="${lineY.toFixed(2)}" x2="${(colRightX - 1).toFixed(2)}" y2="${lineY.toFixed(2)}" stroke="#E2E8F0" stroke-width="0.25" stroke-dasharray="1.2,1.2" />`,
      );
    }
  }

  // 4. Question Numbers & Exact RTL Answer Bubbles
  const seenQuestions = new Set<number>();
  const labelFontSize = isA4 ? (geometry.columns === 3 ? 2.0 : 2.3) : 1.75;
  const qNumFontSize = isA4 ? (geometry.columns === 3 ? 2.8 : 3.2) : 2.35;

  for (const b of geometry.bubbles) {
    if (!seenQuestions.has(b.questionNumber)) {
      seenQuestions.add(b.questionNumber);
      const colRightX = geometry.gridRightMm - b.columnIndex * (colWidthMm + colGapMm);
      const qNumX = colRightX - qNumBandMm * 0.5;
      parts.push(
        `<text x="${qNumX.toFixed(2)}" y="${(b.yMm + qNumFontSize * 0.34).toFixed(2)}" text-anchor="middle" font-family="Cairo, Tajawal, sans-serif" font-size="${qNumFontSize.toFixed(2)}" font-weight="700" fill="#1E293B">${escapeHtml(formatNumber(b.questionNumber, numeralMode))}</text>`,
      );
    }

    // Soft cool-gray circle & letter so students read easily while adaptive CV ignores unshaded marks
    parts.push(
      `<circle data-q="${b.questionNumber}" data-c="${b.choiceIndex}" cx="${b.xMm.toFixed(2)}" cy="${b.yMm.toFixed(2)}" r="${b.radiusMm.toFixed(2)}" fill="#FFFFFF" stroke="#94A3B8" stroke-width="0.42" />`,
      `<text x="${b.xMm.toFixed(2)}" y="${(b.yMm + labelFontSize * 0.34).toFixed(2)}" text-anchor="middle" font-family="Cairo, Tajawal, sans-serif" font-size="${labelFontSize.toFixed(2)}" font-weight="600" fill="#94A3B8">${escapeHtml(b.choiceLabel)}</text>`,
    );
  }

  // 5. Optional A4 Student Numeric ID Bubble Grid (4 digits × 0..9)
  if (geometry.hasStudentIdBubbles && geometry.studentIdBubbles.length > 0) {
    const digitsOnly = (preprintedStudentCode ?? "").replace(/\D/g, "").slice(0, 4);
    // Box frame aligned flush with QR box & metadata card (top 22.5mm .. bottom 85mm)
    parts.push(
      `<rect x="50" y="22.5" width="31" height="62.5" rx="1.8" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="0.35" />`,
      `<rect x="50" y="22.5" width="31" height="7.8" rx="1.6" fill="#ECFDF5" stroke="#A7F3D0" stroke-width="0.25" />`,
      `<text x="65.5" y="27.4" text-anchor="middle" font-family="Cairo, Tajawal, sans-serif" font-size="2.45" font-weight="700" fill="#065F46">رقم الطالب</text>`,
      `<text x="65.5" y="34.8" text-anchor="middle" font-family="Cairo, Tajawal, sans-serif" font-size="1.95" font-weight="600" fill="#475569">اكتب الرقم ثم ظلل الدوائر</text>`,
    );
    // 4 write-in digit squares above the bubble columns
    for (let dCol = 0; dCol < 4; dCol += 1) {
      const cx = 54 + dCol * 6.2;
      const preDigit = digitsOnly[dCol] ?? "";
      parts.push(
        `<rect x="${(cx - 2.3).toFixed(2)}" y="37.6" width="4.6" height="4.8" rx="0.6" fill="#FFFFFF" stroke="#64748B" stroke-width="0.32" />`,
      );
      if (preDigit) {
        parts.push(
          `<text x="${cx.toFixed(2)}" y="41.1" text-anchor="middle" font-family="Cairo, Tajawal, sans-serif" font-size="2.75" font-weight="700" fill="#0F172A">${escapeHtml(formatNumber(preDigit, numeralMode))}</text>`,
        );
      }
    }
    // 4 × 10 numeric bubbles (exact coordinates matching geometry.studentIdBubbles)
    for (const idb of geometry.studentIdBubbles) {
      parts.push(
        `<circle data-sid-col="${idb.digitColumn}" data-sid-val="${idb.digitValue}" cx="${idb.xMm.toFixed(2)}" cy="${idb.yMm.toFixed(2)}" r="${idb.radiusMm.toFixed(2)}" fill="#FFFFFF" stroke="#94A3B8" stroke-width="0.32" />`,
        `<text x="${idb.xMm.toFixed(2)}" y="${(idb.yMm + 0.65).toFixed(2)}" text-anchor="middle" font-family="Cairo, Tajawal, sans-serif" font-size="1.65" font-weight="600" fill="#94A3B8">${idb.digitValue}</text>`,
      );
    }
  }

  return `<svg class="omr-vector-layer" xmlns="http://www.w3.org/2000/svg" width="${pageWidthMm}mm" height="${pageHeightMm}mm" viewBox="0 0 ${pageWidthMm} ${pageHeightMm}" shape-rendering="geometricPrecision">${parts.join("")}</svg>`;
}

export interface OmrSheetHtmlBuildResult {
  readonly html: string;
  readonly qrPayload: OmrQrPayload;
  readonly headerNoticeAr: string;
  readonly filename: string;
  readonly geometry: OmrSheetGeometry;
}

export function buildOmrSheetHtml(spec: OmrSheetRenderSpec): OmrSheetHtmlBuildResult {
  // HARD REGULATORY GATE — Saudi 2025 Exam Guide (1447H)
  if (isOfficialFinalExamType(spec.assessmentType)) {
    throw new OmrForbiddenAssessmentTypeError(OMR_EXAM_GUIDE_2025_BLOCK_MESSAGE_AR);
  }

  const layoutSpec = OMR_SHEET_LAYOUT_SPECS[spec.sheetLayout];
  if (!layoutSpec) {
    throw new Error(`تخطيط الورقة غير مدعوم: ${String(spec.sheetLayout)}`);
  }

  if (
    !Number.isInteger(spec.questionCount) ||
    spec.questionCount < OMR_MIN_QUESTIONS ||
    spec.questionCount > Math.min(OMR_MAX_QUESTIONS, layoutSpec.maxQuestions)
  ) {
    throw new Error(
      `عدد الأسئلة (${spec.questionCount}) خارج النطاق المسموح لتخطيط ${layoutSpec.code} (${OMR_MIN_QUESTIONS}–${layoutSpec.maxQuestions}).`,
    );
  }

  if (spec.choiceCount !== 4 && spec.choiceCount !== 5) {
    throw new Error(`عدد الخيارات يجب أن يكون 4 أو 5 فقط.`);
  }

  const geometry = computeOmrSheetGeometry({
    sheetLayout: spec.sheetLayout,
    questionCount: spec.questionCount,
    choiceCount: spec.choiceCount,
  });

  const qrPayload: OmrQrPayload = {
    v: 1,
    assessmentId: spec.assessmentId,
    sheetLayout: spec.sheetLayout,
    questionCount: spec.questionCount,
    choiceCount: spec.choiceCount,
    formCode: spec.formCode,
    ...(spec.studentCode ? { studentCode: spec.studentCode.trim() } : {}),
    ...(spec.sheetNonce ? { sheetNonce: spec.sheetNonce.trim() } : {}),
  };

  const qrSvg = createOmrQrSvg(qrPayload);
  const vectorLayerSvg = buildOmrVectorLayerSvg(geometry, spec.numeralMode, spec.studentCode);
  const isA4 = geometry.pageSize === "A4";
  const assessmentTypeLabel =
    OMR_ASSESSMENT_TYPE_LABELS_AR[spec.assessmentType] ?? "تقييم تكويني / تشخيصي";
  const headerNoticeAr = OMR_SHEET_NON_SUMMATIVE_HEADER_AR;

  const safeTitle = escapeHtml(spec.title);
  const safeSubject = escapeHtml(spec.subject?.trim() || "غير محددة");
  const safeGrade = escapeHtml(spec.grade?.trim() || "غير محدد");
  const safeSchool = escapeHtml(spec.schoolName?.trim() || "المدرسة");
  const safeTeacher = escapeHtml(spec.teacherName?.trim() || "المعلم / المعلمة");
  const safeStudentName = spec.studentName?.trim() ? escapeHtml(spec.studentName.trim()) : "";
  const safeStudentCode = spec.studentCode?.trim() ? escapeHtml(spec.studentCode.trim()) : "";
  const formLabel = escapeHtml(spec.formCode);
  const qCountText = escapeHtml(formatNumber(spec.questionCount, spec.numeralMode));
  const choiceListText = escapeHtml(getOmrChoiceLabels(spec.choiceCount).join(" ، "));

  const filename = `sers-omr-${spec.assessmentId}-${spec.sheetLayout}-${spec.formCode}.pdf`;

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle} — ورقة إجابة SERS OMR</title>
  <style>
    @page {
      size: ${geometry.pageWidthMm}mm ${geometry.pageHeightMm}mm;
      margin: 0;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: ${geometry.pageWidthMm}mm;
      height: ${geometry.pageHeightMm}mm;
      overflow: hidden;
      background: #FFFFFF;
      color: #0F172A;
      font-family: 'Cairo', 'Tajawal', sans-serif;
      direction: rtl;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .omr-page {
      position: relative;
      width: ${geometry.pageWidthMm}mm;
      height: ${geometry.pageHeightMm}mm;
      overflow: hidden;
      background: #FFFFFF;
    }
    .omr-vector-layer {
      position: absolute;
      inset: 0;
      width: ${geometry.pageWidthMm}mm;
      height: ${geometry.pageHeightMm}mm;
      pointer-events: none;
      z-index: 2;
    }
    .omr-compliance-banner {
      position: absolute;
      top: ${isA4 ? "8.2mm" : "5.8mm"};
      left: ${isA4 ? "22mm" : "16mm"};
      right: ${isA4 ? "22mm" : "16mm"};
      height: ${isA4 ? "11.5mm" : "9.8mm"};
      background: linear-gradient(90deg, #ECFDF5 0%, #FFFBEB 50%, #ECFDF5 100%);
      border: 0.45mm solid #047857;
      border-right: 1.4mm solid #B45309;
      border-radius: 1.6mm;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0 3mm;
      text-align: center;
      font-size: ${isA4 ? "8.4pt" : "6.3pt"};
      font-weight: 700;
      color: #064E3B;
      line-height: 1.25;
      z-index: 3;
    }
    .omr-qr-box {
      position: absolute;
      top: ${isA4 ? "22.5mm" : "17.4mm"};
      left: ${isA4 ? "22mm" : "16mm"};
      width: ${isA4 ? "25.5mm" : "20.5mm"};
      text-align: center;
      z-index: 3;
    }
    .omr-qr-frame {
      width: ${isA4 ? "24.5mm" : "19.5mm"};
      height: ${isA4 ? "24.5mm" : "19.5mm"};
      margin: 0 auto;
      padding: 1mm;
      background: #FFFFFF;
      border: 0.35mm solid #047857;
      border-radius: 1.4mm;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .omr-qr-frame svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .omr-qr-caption {
      margin-top: 1.1mm;
      font-size: ${isA4 ? "7pt" : "5.8pt"};
      font-weight: 700;
      color: #065F46;
      background: #ECFDF5;
      border: 0.25mm solid #A7F3D0;
      border-radius: 1mm;
      padding: 0.6mm 1mm;
    }
    .omr-qr-id {
      margin-top: 0.8mm;
      font-size: ${isA4 ? "6.2pt" : "5.3pt"};
      color: #475569;
      direction: ltr;
    }
    .omr-meta-card {
      position: absolute;
      top: ${isA4 ? "22.5mm" : "17.4mm"};
      right: ${isA4 ? "22mm" : "16mm"};
      left: ${isA4 ? "84mm" : "39mm"};
      height: ${isA4 ? "62.5mm" : "42.5mm"};
      border: 0.35mm solid #CBD5E1;
      border-radius: 1.8mm;
      padding: ${isA4 ? "2.6mm 3.4mm" : "2mm 2.6mm"};
      background: #FFFFFF;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      z-index: 3;
    }
    .omr-title-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 2mm;
      border-bottom: 0.25mm solid #E2E8F0;
      padding-bottom: ${isA4 ? "1.6mm" : "1mm"};
    }
    .omr-title {
      font-size: ${isA4 ? "9.5pt" : "7.8pt"};
      font-weight: 700;
      color: #064E3B;
      margin: 0;
      line-height: 1.3;
    }
    .omr-type-pill {
      font-size: ${isA4 ? "7pt" : "5.8pt"};
      font-weight: 700;
      color: #92400E;
      background: #FEF3C7;
      border: 0.25mm solid #F59E0B;
      border-radius: 999px;
      padding: 0.4mm 2.2mm;
      white-space: nowrap;
    }
    .omr-meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: ${isA4 ? "1.2mm 3mm" : "0.7mm 2mm"};
      font-size: ${isA4 ? "7.8pt" : "6.4pt"};
      color: #334155;
    }
    .omr-meta-item strong {
      color: #0F172A;
    }
    .omr-student-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 2mm;
      background: #F8FAFC;
      border: 0.25mm solid #CBD5E1;
      border-radius: 1.2mm;
      padding: ${isA4 ? "1.5mm 2.4mm" : "1.1mm 1.8mm"};
      font-size: ${isA4 ? "8pt" : "6.5pt"};
    }
    .omr-student-line {
      flex: 1;
      border-bottom: ${safeStudentName ? "none" : "0.3mm dotted #64748B"};
      min-height: ${isA4 ? "4mm" : "3.2mm"};
      font-weight: 700;
      color: #0F172A;
    }
    .omr-a5-code-boxes {
      display: flex;
      align-items: center;
      gap: 0.9mm;
      direction: ltr;
    }
    .omr-a5-code-cell {
      width: 4.5mm;
      height: 4.4mm;
      border: 0.3mm solid #475569;
      border-radius: 0.5mm;
      background: #FFFFFF;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 6.8pt;
      font-weight: 700;
      color: #0F172A;
    }
    .omr-guide-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 2mm;
      font-size: ${isA4 ? "6.8pt" : "5.6pt"};
      color: #475569;
      border-top: 0.25mm dashed #CBD5E1;
      padding-top: ${isA4 ? "1.2mm" : "0.8mm"};
    }
    .omr-guide-ok {
      color: #047857;
      font-weight: 700;
    }
    .omr-guide-bad {
      color: #B91C1C;
      font-weight: 700;
    }
    .omr-pdpl-tag {
      color: #065F46;
      font-weight: 700;
    }
    .omr-footer {
      position: absolute;
      bottom: ${isA4 ? "8.5mm" : "6mm"};
      left: ${isA4 ? "22mm" : "16mm"};
      right: ${isA4 ? "22mm" : "16mm"};
      height: ${isA4 ? "10mm" : "8mm"};
      border-top: 0.3mm solid #CBD5E1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: ${isA4 ? "6.8pt" : "5.5pt"};
      color: #475569;
      z-index: 3;
    }
    .omr-footer strong {
      color: #065F46;
    }
  </style>
</head>
<body>
  <div class="omr-page" data-layout="${escapeHtml(spec.sheetLayout)}" data-assessment-id="${spec.assessmentId}">
    <div class="omr-compliance-banner" role="banner">
      ${escapeHtml(headerNoticeAr)}
    </div>

    <div class="omr-qr-box">
      <div class="omr-qr-frame">${qrSvg}</div>
      <div class="omr-qr-caption">نموذج (${formLabel}) · ${qCountText} سؤالاً</div>
      <div class="omr-qr-id">ID #${spec.assessmentId} · ${escapeHtml(spec.sheetLayout.toUpperCase())}</div>
    </div>

    <div class="omr-meta-card">
      <div class="omr-title-row">
        <h1 class="omr-title">${safeTitle}</h1>
        <span class="omr-type-pill">${escapeHtml(assessmentTypeLabel)}</span>
      </div>

      <div class="omr-meta-grid">
        <div class="omr-meta-item"><strong>المدرسة:</strong> ${safeSchool}</div>
        <div class="omr-meta-item"><strong>المادة:</strong> ${safeSubject}</div>
        <div class="omr-meta-item"><strong>المعلم/ة:</strong> ${safeTeacher}</div>
        <div class="omr-meta-item"><strong>الصف:</strong> ${safeGrade}</div>
      </div>

      <div class="omr-student-row">
        <span><strong>اسم الطالب/ة:</strong></span>
        <span class="omr-student-line">${safeStudentName}</span>
        ${
          !isA4
            ? `<span><strong>الرقم:</strong></span>
        <span class="omr-a5-code-boxes">${[0, 1, 2, 3]
          .map(idx => {
            const d = safeStudentCode.replace(/\D/g, "")[idx] ?? "";
            return `<span class="omr-a5-code-cell">${escapeHtml(d)}</span>`;
          })
          .join("")}</span>`
            : safeStudentCode
              ? `<span><strong>الرمز:</strong> ${safeStudentCode}</span>`
              : ""
        }
      </div>

      <div class="omr-guide-strip">
        <span>
          <span class="omr-guide-ok">التظليل الصحيح: ● كامل</span>
          &nbsp;|&nbsp;
          <span class="omr-guide-bad">مرفوض: ✗ أو ✓ أو ◐</span>
          &nbsp;|&nbsp;
          الخيارات: ${choiceListText}
        </span>
        <span class="omr-pdpl-tag">${escapeHtml(OMR_PDPL_LOCAL_ONLY_NOTICE_AR)}</span>
      </div>
    </div>

    ${vectorLayerSvg}

    <div class="omr-footer">
      <span><strong>منصة سيرس SERS — التصحيح الذكي OMR</strong> · ${escapeHtml(layoutSpec.labelAr)}</span>
      <span>حافظ على العلامات السوداء في الزوايا الأربع واضحة وغير مطوية أثناء التصوير</span>
    </div>
  </div>
</body>
</html>`;

  return {
    html,
    qrPayload,
    headerNoticeAr,
    filename,
    geometry,
  };
}

export async function renderOmrSheetPdf(spec: OmrSheetRenderSpec): Promise<OmrSheetRenderOutput> {
  const built = buildOmrSheetHtml(spec);
  const pdfBuffer = await renderHtmlToPdf(built.html, {
    embedOnlyFonts: true,
    printBackground: true,
    margin: { top: "0", right: "0", bottom: "0", left: "0" },
    scale: 1,
  });

  return {
    pdfBuffer,
    filename: built.filename,
    mimeType: "application/pdf",
    qrPayload: built.qrPayload,
    headerNoticeAr: built.headerNoticeAr,
  };
}

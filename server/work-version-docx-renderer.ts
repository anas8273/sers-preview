import { createHash } from "node:crypto";
import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun,
  Packer, PageNumber, PageOrientation, Paragraph, ShadingType, SimpleField, Table, TableCell, TableLayoutType,
  TableRow, TextRun, VerticalAlign, WidthType, type IParagraphOptions,
} from "docx";
import JSZip from "jszip";
import {
  formatNumeralString,
  normalizeNumeralMode,
  type NumeralMode,
} from "../shared/arabic-plural";
import {
  assertNoUnresolvedTruthSlots,
  resolveConfidentialWatermarkPolicy,
  type ConfidentialDocumentMeta,
} from "../shared/truth-slots";
import {
  getCertificateStructureById,
  getVisualThemeById,
  type CertificateStructureId,
  type VisualThemeId,
} from "../shared/visual-themes-registry";
import { reportFontFamily, reportInstitution, type ReportFontFamily } from "../shared/report-appearance";
import {
  formatScanStatusAr,
  formatVerificationStatusAr,
  formatWorkAssetRoleAr,
} from "../shared/evidence-readiness";
import { formatReportFieldValue, isShortGeneralReport, normalizeReportDraft, projectReportDocument, type ReportProjectionAsset } from "../shared/report-projection";
import {
  SELF_EVALUATION_INDICATORS,
  type ImprovementActionStatus,
  type SelfEvaluationFrozenSnapshot,
} from "../shared/self-evaluation";
import type { ModuleRecordFrozenSnapshot } from "../shared/school-modules-contracts";
import { coerceDiagPairSnapshot } from "../shared/m7a-diagnostics-contracts";
import {
  convertWebpToPngBuffer,
  generateUtf8QrPngBuffer,
  isWebpBuffer,
} from "./docx-renderer";
import { sanitizeInlinePng } from "./work-version-inline-image";
import { reportFontAssets, reportInstitutionLogos } from "./work-version-report-assets";
import {
  computeWorkVersionDigest,
  redactReportSnapshotForRecipient,
  REPORT_LAYOUT_MASTERS,
  type ReportLayoutMasterId,
  type ReportRenderOptions,
} from "./work-version-report-renderer";
import {
  renderExecutivePortfolioDocx,
  type ExecutivePortfolioDocumentInput,
} from "./portfolio-document-renderer";

/** R7.5 L732 fix: Rich Arabic BiDi run isolation is ALWAYS enabled by default. */
export const DEFAULT_USE_RICH_BIDI = true;

export interface WorkVersionDocxRenderOptions extends ReportRenderOptions {
  /** Defaults to `true` (fixes R7.5 L732 BiDi regression). */
  useRichBidi?: boolean;
  /** Canonical SERS v8 visual theme (8 MoE-compliant themes). */
  themeId?: VisualThemeId | string;
  /** Canonical SERS v8 certificate structure (`S1..S6`) when rendering certificates. */
  certificateStructureId?: CertificateStructureId | string;
  /** Optional M-12 confidential red header/banner («سري»). */
  confidential?: boolean | ConfidentialDocumentMeta;
  /** When true, throws TruthSlotConflictError (HTTP 409) on unresolved [[SLOT]] tokens. */
  enforceTruthSlots?: boolean;
  /** Optional numeral mode (western 123 vs arabic_indic ١٢٣). */
  numeralMode?: NumeralMode;
}

export class ReportDocxValidationError extends Error {}
type ReportSnapshot = {
  kind?: string; work?: { title?: string };
  academicContext?: { yearLabel?: string; termLabel?: string | null };
  reportDraft?: Record<string, unknown>;
  assets?: ReportProjectionAsset[]; capturedAt?: string;
  shareReference?: { url?: string; label?: string };
  confidential?: boolean | ConfidentialDocumentMeta;
  redaction?: {
    audience?: "owner" | "recipient";
    excludedAssetIds?: number[];
    redactMarkers?: string[];
  };
  reissueMetadata?: {
    predecessorRevoked?: boolean;
    predecessorVersionNumber?: number;
    reasonAr?: string;
  };
};
function text(value: unknown, max = 40_000) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max) throw new ReportDocxValidationError("Report text exceeds the export limit");
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").trim();
}
function normalize(value: unknown) {
  if (!value || typeof value !== "object") throw new ReportDocxValidationError("Missing report snapshot");
  const snapshot = value as ReportSnapshot;
  if (snapshot.kind !== "report" || !snapshot.work || !snapshot.reportDraft) throw new ReportDocxValidationError("WorkVersion is not a report snapshot");
  if (snapshot.assets && (!Array.isArray(snapshot.assets) || snapshot.assets.length > 100)) throw new ReportDocxValidationError("Too many report evidence entries");
  return snapshot;
}
function normalizeFrozenDraft(value: Record<string, unknown>) {
  return normalizeReportDraft(value);
}

async function stabilizeExternalHyperlinkIds(zip: JSZip) {
  const relsPath = "word/_rels/document.xml.rels";
  const docPath = "word/document.xml";
  const relsFile = zip.file(relsPath);
  const docFile = zip.file(docPath);
  if (!relsFile || !docFile) return;
  let relsXml = await relsFile.async("string");
  let docXml = await docFile.async("string");
  const matches = Array.from(
    relsXml.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTargetMode="External"[^>]*\/?>/g),
  );
  if (matches.length === 0) return;
  let seq = 0;
  for (const m of matches) {
    const oldId = m[1];
    if (!oldId) continue;
    seq += 1;
    const newId = `rIdSersLink${seq}`;
    if (oldId === newId) continue;
    relsXml = relsXml.split(`Id="${oldId}"`).join(`Id="${newId}"`);
    docXml = docXml.split(`r:id="${oldId}"`).join(`r:id="${newId}"`);
  }
  zip.file(relsPath, relsXml);
  zip.file(docPath, docXml);
}

async function embedReportFonts(zip: JSZip, family: ReportFontFamily) {
  const fonts = reportFontAssets(family);
  if (!fonts) return;
  const part = "word/fontTable.xml", relationships = "word/_rels/fontTable.xml.rels";
  const fontTable = await zip.file(part)!.async("string"), rels = await zip.file(relationships)!.async("string");
  if (!fontTable.endsWith("/>") || !rels.endsWith("/>") || fontTable.includes("<w:font ") || rels.includes("<Relationship ")) throw new Error("Unexpected generated font table");
  const entries = Object.entries(fonts).map(([weight, source], index) => {
    const id = `rId${index + 1}`, target = `fonts/report-${weight}.odttf`;
    const guid = createHash("sha256").update(source).digest().subarray(0, 16);
    guid[6] = (guid[6] & 0x0f) | 0x40;
    guid[8] = (guid[8] & 0x3f) | 0x80;
    const hex = guid.toString("hex").toUpperCase();
    const key = `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}}`;
    const bytes = Buffer.from(source), mask = Buffer.from(hex, "hex").reverse();
    for (let i = 0; i < 32; i++) bytes[i] ^= mask[i % 16];
    zip.file(`word/${target}`, bytes);
    return {
      reference: `<w:embed${weight === "regular" ? "Regular" : "Bold"} r:id="${id}" w:fontKey="${key}"/>`,
      relationship: `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="${target}"/>`,
    };
  });
  zip.file(part, `${fontTable.slice(0, -2)}><w:font w:name="${family}">${entries.map(entry => entry.reference).join("")}</w:font></w:fonts>`);
  zip.file(relationships, `${rels.slice(0, -2)}>${entries.map(entry => entry.relationship).join("")}</Relationships>`);
  const settings = await zip.file("word/settings.xml")!.async("string");
  zip.file("word/settings.xml", settings.replace("<w:evenAndOddHeaders", "<w:embedTrueTypeFonts/><w:evenAndOddHeaders"));
}

const ACTION_STATUS_AR_DOCX: Record<ImprovementActionStatus, string> = {
  planned: "مخطط",
  in_progress: "قيد التنفيذ",
  executed_pending_measure: "منفذ بانتظار القياس البعدي",
  closed: "مغلق باعتماد المراجع",
  extended: "ممدد",
};

async function renderSelfEvaluationWorkVersionDocx(snapshot: SelfEvaluationFrozenSnapshot, versionNumber: number) {
  const title = text(snapshot.work?.title, 255) || "دورة التقويم الذاتي المدرسي";
  const font = reportFontFamily("Cairo", "Arial");
  const captured = snapshot.capturedAt;
  const timestamp = captured && Number.isFinite(Date.parse(captured)) ? new Date(captured) : new Date("2000-01-01T00:00:00Z");
  const dateLabel = new Intl.DateTimeFormat("ar-SA", { calendar: "gregory", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(timestamp);
  const numericRange = /^[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+$/;
  const runs = (val: string, options: { bold?: boolean; color?: string; size?: number } = {}) =>
    val.split(/([0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+|[A-Za-z0-9]+(?:[ \t]*[A-Za-z0-9.,:%/–—_-]+)*)/g).filter(Boolean).map(part => new TextRun({
      text: numericRange.test(part) ? `\u202d${part}\u202c` : /^[0-9][0-9.,:%/–—_-]+$/.test(part) ? `\u200e${part}\u200e` : part,
      font, size: options.size ?? 24, sizeComplexScript: options.size ?? 24,
      rightToLeft: !numericRange.test(part) && !/^[A-Za-z0-9]/.test(part),
      language: { value: "ar-SA", bidirectional: "ar-SA" },
      bold: options.bold, boldComplexScript: options.bold, color: options.color ?? "263445",
    }));
  const paragraph = (val: string, options: IParagraphOptions = {}) => new Paragraph({
    bidirectional: true, alignment: AlignmentType.START, spacing: { after: 140, line: 340 },
    widowControl: true, children: runs(val), ...options,
  });
  const heading = (val: string) => paragraph(val, {
    heading: HeadingLevel.HEADING_1, keepNext: true,
    spacing: { before: 240, after: 160 }, children: runs(val, { bold: true, size: 30, color: "000000" }),
  });
  const cell = (val: string, header = false, width = 2250) => new TableCell({
    width: { size: width, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
    margins: { top: 90, bottom: 90, left: 120, right: 120 },
    shading: header ? { type: ShadingType.CLEAR, fill: "EAF1F8" } : undefined,
    children: [paragraph(val || "—", { children: runs(val || "—", { bold: header, size: 20 }), spacing: { after: 0, line: 300 } })],
  });
  const borders = Object.fromEntries(["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"].map(k => [k, { style: BorderStyle.SINGLE, size: 3, color: "D9D9D9" }]));

  const summary = snapshot.cycle.summary;
  const meta = snapshot.frameworkMeta;
  const contents: (Paragraph | Table)[] = [
    paragraph(meta.titleAr, { alignment: AlignmentType.CENTER, children: runs(meta.titleAr, { bold: true, size: 28, color: "000000" }) }),
    paragraph(title, { heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, children: runs(title, { bold: true, size: 38, color: "000000" }) }),
    paragraph(`نسخة ${versionNumber} · ${dateLabel}`, { alignment: AlignmentType.CENTER }),
    heading("تنبيه الإطار المرجعي"),
    paragraph(`حالة الإطار المرجعي: ${meta.status} (إصدار ${meta.version}) — ${meta.sourceNoteAr}`),
    heading("ملخص تغطية التقويم الذاتي"),
    paragraph(`تغطية المؤشرات المنطبقة: ${summary.ratedIndicators} / ${summary.totalIndicators} (${summary.completionPercent}%)`),
    paragraph("نسبة الجاهزية الكلية: غير محتسبة (يلزم استكمال المؤشرات واعتماد الإطار المرجعي)"),
    paragraph(`متوسط المؤشرات المقيّمة: ${summary.ratedAverageLevel !== null ? `${summary.ratedAverageLevel} من 4` : "—"} · فجوات الأولوية: ${summary.gapIndicatorKeys.length}`),
  ];

  if (snapshot.cycle.executiveSummary) {
    contents.push(heading("الملخص التنفيذي"), paragraph(text(snapshot.cycle.executiveSummary, 4000)));
  }

  contents.push(heading("ملخص المجالات"));
  const domainRows = [
    new TableRow({ tableHeader: true, cantSplit: true, children: [cell("المجال", true, 3600), cell("المقيّم / الكلي", true, 1800), cell("المتوسط", true, 1800), cell("الفجوات", true, 1800)] }),
    ...summary.domains.map(d => new TableRow({
      cantSplit: true,
      children: [cell(`${d.code}. ${d.title}`, false, 3600), cell(`${d.ratedCount} / ${d.totalCount}`, false, 1800), cell(d.averageLevel !== null ? `${d.averageLevel} من 4` : "—", false, 1800), cell(String(d.gapCount), false, 1800)],
    })),
  ];
  contents.push(new Table({ rows: domainRows, visuallyRightToLeft: true, width: { size: 9000, type: WidthType.DXA }, columnWidths: [3600, 1800, 1800, 1800], layout: TableLayoutType.FIXED, borders }));

  const indicatorByKey = new Map(SELF_EVALUATION_INDICATORS.map(i => [i.key, i]));
  const assetById = new Map((snapshot.evidenceAssets ?? []).map(a => [a.id, a]));
  const rated = Object.values(snapshot.cycle.assessments).filter(a => a.level !== null && a.rationale.trim().length >= 5);
  if (rated.length > 0) {
    contents.push(heading("المؤشرات المقيّمة"));
    const indRows = [
      new TableRow({ tableHeader: true, cantSplit: true, children: [cell("الرمز", true, 1400), cell("المؤشر", true, 2800), cell("التقدير", true, 1200), cell("المبرر والشواهد", true, 3600)] }),
      ...rated.map(a => {
        const ind = indicatorByKey.get(a.indicatorKey);
        const evNames = a.evidenceAssetIds.map(id => assetById.get(id)?.title || `#${id}`).join("، ");
        const detail = evNames ? `${text(a.rationale, 3000)} (الشواهد: ${evNames})` : text(a.rationale, 3000);
        return new TableRow({ cantSplit: true, children: [cell(ind?.code ?? a.indicatorKey, false, 1400), cell(ind?.title ?? a.indicatorKey, false, 2800), cell(`${a.level} من 4`, false, 1200), cell(detail, false, 3600)] });
      }),
    ];
    contents.push(new Table({ rows: indRows, visuallyRightToLeft: true, width: { size: 9000, type: WidthType.DXA }, columnWidths: [1400, 2800, 1200, 3600], layout: TableLayoutType.FIXED, borders }));
  }

  if (snapshot.cycle.improvementActions.length > 0) {
    contents.push(heading("خطة التحسين والقياس البعدي"));
    const actRows = [
      new TableRow({ tableHeader: true, cantSplit: true, children: [cell("المؤشر", true, 1200), cell("الهدف والإجراء", true, 2600), cell("الحالة", true, 1600), cell("القياس", true, 1800), cell("اعتماد الإغلاق", true, 1800)] }),
      ...snapshot.cycle.improvementActions.map(act => {
        const unit = act.unit ? ` ${act.unit}` : "";
        const measures = [
          act.baseline !== null && act.baseline !== undefined ? `القبلي: ${act.baseline}${unit}` : "",
          act.target !== null && act.target !== undefined ? `المستهدف: ${act.target}${unit}` : "",
          act.postMeasure !== null && act.postMeasure !== undefined ? `البعدي: ${act.postMeasure}${unit}` : "البعدي: لم يسجل",
        ].filter(Boolean).join(" · ");
        const closure = act.closureApproval ? `معتمد من ${act.closureApproval.approvedByName}` : "غير مغلق بعد";
        return new TableRow({ cantSplit: true, children: [cell(act.indicatorKey, false, 1200), cell(`${act.goal} — ${act.action}`, false, 2600), cell(ACTION_STATUS_AR_DOCX[act.status] ?? act.status, false, 1600), cell(measures || "—", false, 1800), cell(closure, false, 1800)] });
      }),
    ];
    contents.push(new Table({ rows: actRows, visuallyRightToLeft: true, width: { size: 9000, type: WidthType.DXA }, columnWidths: [1200, 2600, 1600, 1800, 1800], layout: TableLayoutType.FIXED, borders }));
  }

  const doc = new Document({
    creator: "SERS", lastModifiedBy: "SERS", title, subject: `نسخة التقويم الذاتي ${versionNumber}`, revision: versionNumber,
    styles: { default: { document: { run: { font, size: 24, sizeComplexScript: 24, language: { value: "ar-SA", bidirectional: "ar-SA" } }, paragraph: { alignment: AlignmentType.START, spacing: { after: 140, line: 340 } } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1100, bottom: 1100, left: 1453, right: 1453, header: 500, footer: 500 } } },
      headers: { default: new Header({ children: [paragraph(title.slice(0, 64), { children: runs(title.slice(0, 64), { color: "000000", size: 18 }), spacing: { after: 0, line: 240 } })] }) },
      footers: { default: new Footer({ children: [paragraph(`نسخة ${versionNumber}`, { alignment: AlignmentType.CENTER, children: [...runs(`نسخة ${versionNumber}   |   صفحة `, { size: 18 }), new TextRun({ children: [PageNumber.CURRENT], font, size: 18 }), ...runs(" من ", { size: 18 }), new TextRun({ children: [PageNumber.TOTAL_PAGES], font, size: 18 })] })] }) },
      children: contents,
    }],
  });
  const packed = await Packer.toBuffer(doc);
  const zip = await JSZip.loadAsync(packed);
  await stabilizeExternalHyperlinkIds(zip);
  await embedReportFonts(zip, font);
  const corePath = "docProps/core.xml";
  const core = await zip.file(corePath)!.async("string");
  zip.file(corePath, core.replace(/(<dcterms:(?:created|modified)[^>]*>)[^<]*(<\/dcterms:(?:created|modified)>)/g, `$1${timestamp.toISOString()}$2`));
  const epoch = new Date("2000-01-01T00:00:00Z");
  for (const item of Object.values(zip.files)) item.date = epoch;
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

async function renderModuleRecordWorkVersionDocx(snapshot: ModuleRecordFrozenSnapshot, versionNumber: number) {
  const title = text(snapshot.work?.title, 255) || text(snapshot.moduleTitleAr, 255) || "سجل مدرسي";
  const moduleLabel = text(snapshot.moduleTitleAr, 255) || text(snapshot.moduleCode, 64);
  const font = reportFontFamily("Cairo", "Arial");
  const captured = snapshot.capturedAt;
  const timestamp = captured && Number.isFinite(Date.parse(captured)) ? new Date(captured) : new Date("2000-01-01T00:00:00Z");
  const dateLabel = new Intl.DateTimeFormat("ar-SA", { calendar: "gregory", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(timestamp);
  const numericRange = /^[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+$/;
  const runs = (val: string, options: { bold?: boolean; color?: string; size?: number } = {}) =>
    val.split(/([0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+|[A-Za-z0-9]+(?:[ \t]*[A-Za-z0-9.,:%/–—_-]+)*)/g).filter(Boolean).map(part => new TextRun({
      text: numericRange.test(part) ? `\u202d${part}\u202c` : /^[0-9][0-9.,:%/–—_-]+$/.test(part) ? `\u200e${part}\u200e` : part,
      font, size: options.size ?? 24, sizeComplexScript: options.size ?? 24,
      rightToLeft: !numericRange.test(part) && !/^[A-Za-z0-9]/.test(part),
      language: { value: "ar-SA", bidirectional: "ar-SA" },
      bold: options.bold, boldComplexScript: options.bold, color: options.color ?? "263445",
    }));
  const paragraph = (val: string, options: IParagraphOptions = {}) => new Paragraph({
    bidirectional: true, alignment: AlignmentType.START, spacing: { after: 140, line: 340 },
    widowControl: true, children: runs(val), ...options,
  });
  const heading = (val: string) => paragraph(val, {
    heading: HeadingLevel.HEADING_1, keepNext: true,
    spacing: { before: 240, after: 160 }, children: runs(val, { bold: true, size: 30, color: "000000" }),
  });
  const borders = Object.fromEntries(["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"].map(k => [k, { style: BorderStyle.SINGLE, size: 3, color: "D9D9D9" }]));

  const institution = reportInstitution(snapshot.reportIdentity);
  const contents: (Paragraph | Table)[] = [];
  if (institution.schoolName) {
    contents.push(paragraph(institution.schoolName, { alignment: AlignmentType.CENTER, children: runs(institution.schoolName, { bold: true, size: 26 }) }));
  }
  contents.push(
    paragraph(moduleLabel, { alignment: AlignmentType.CENTER, children: runs(moduleLabel, { bold: true, size: 28, color: "000000" }) }),
    paragraph(title, { heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, children: runs(title, { bold: true, size: 38, color: "000000" }) }),
    paragraph(`نسخة ${versionNumber} · ${dateLabel}`, { alignment: AlignmentType.CENTER }),
  );
  const yearLabel = text(snapshot.academicContext?.yearLabel, 100);
  const termLabel = text(snapshot.academicContext?.termLabel, 100);
  if (yearLabel) contents.push(paragraph(`العام الدراسي ${yearLabel}`, { alignment: AlignmentType.CENTER }));
  if (termLabel) contents.push(paragraph(termLabel, { alignment: AlignmentType.CENTER }));

  if ((snapshot.notices ?? []).length) {
    contents.push(heading("تنبيهات وملاحظات"));
    for (const notice of snapshot.notices!) {
      contents.push(paragraph(text(notice, 1000)));
    }
  }

  if (snapshot.denominatorSummary) {
    const d = snapshot.denominatorSummary;
    contents.push(
      heading(text(d.label, 255)),
      paragraph(`المعدل / التغطية: ${text(d.badge, 128)} (${d.percent !== null ? `${d.percent}%` : "غير محسوبة"})`),
    );
  }

  for (const sec of snapshot.sections ?? []) {
    contents.push(heading(text(sec.title, 255)));
    for (const p of sec.paragraphs ?? []) {
      contents.push(paragraph(text(p, 10_000)));
    }
    for (const item of sec.items ?? []) {
      contents.push(paragraph(`• ${text(item, 2000)}`));
    }
  }

  for (const tbl of snapshot.tables ?? []) {
    if (!tbl.headers.length) continue;
    contents.push(heading(text(tbl.title, 255)));
    const colCount = tbl.headers.length;
    const colWidth = Math.max(1000, Math.floor(9000 / colCount));
    const widths = Array.from({ length: colCount }, () => colWidth);
    const makeCell = (val: string, header: boolean) => new TableCell({
      width: { size: colWidth, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
      margins: { top: 90, bottom: 90, left: 120, right: 120 },
      shading: header ? { type: ShadingType.CLEAR, fill: "EAF1F8" } : undefined,
      children: [paragraph(val || "—", { children: runs(val || "—", { bold: header, size: 20 }), spacing: { after: 0, line: 300 } })],
    });
    const rows = [
      new TableRow({ tableHeader: true, cantSplit: true, children: tbl.headers.map(h => makeCell(text(h, 255), true)) }),
      ...tbl.rows.map(row => new TableRow({
        cantSplit: true,
        children: tbl.headers.map((_, idx) => makeCell(text(row[idx] ?? "—", 4000), false)),
      })),
    ];
    contents.push(new Table({
      rows,
      visuallyRightToLeft: true,
      width: { size: colWidth * colCount, type: WidthType.DXA },
      columnWidths: widths,
      layout: TableLayoutType.FIXED,
      borders,
    }));
  }

  if (institution.signers.length) {
    const colWidth = Math.floor(9000 / institution.signers.length);
    const cells = institution.signers.map(({ label, name }) => new TableCell({
      width: { size: colWidth, type: WidthType.DXA },
      margins: { top: 140, bottom: 100, left: 200, right: 200 },
      children: [
        paragraph(label, { alignment: AlignmentType.CENTER, children: runs(label, { bold: true }), keepNext: true }),
        paragraph(name, { alignment: AlignmentType.CENTER, keepNext: true }),
      ],
    }));
    const noBorders = Object.fromEntries(["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"].map(k => [k, { style: BorderStyle.NONE }]));
    contents.push(new Table({
      rows: [new TableRow({ children: cells, cantSplit: true })],
      visuallyRightToLeft: true,
      width: { size: 9000, type: WidthType.DXA },
      columnWidths: institution.signers.map(() => colWidth),
      layout: TableLayoutType.FIXED,
      borders: noBorders,
    }));
  }

  if (snapshot.shareReference) {
    const reference = snapshot.shareReference;
    let url: URL;
    try { url = new URL(text(reference.url, 512)); } catch { throw new ReportDocxValidationError("Invalid report share reference"); }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      (url.search && url.search !== "?mode=supervisor") ||
      !/^\/output\/[A-Za-z0-9_-]{20,128}$/.test(url.pathname)
    ) throw new ReportDocxValidationError("Invalid report share reference");
    const qr = await generateUtf8QrPngBuffer(url.href, 256);
    const label = text(reference.label, 255) || "رابط النسخة المشتركة";
    contents.push(
      heading(label),
      new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, children: [new ImageRun({ type: "png", data: qr, transformation: { width: 136, height: 136 }, altText: { name: "module-share-qr", title: label } })] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 120, line: 280 },
        children: [
          new SimpleField(`HYPERLINK "${url.href}"`, url.href),
        ],
      }),
    );
  }

  const runningTitle = (institution.schoolName || title).slice(0, 64);
  const doc = new Document({
    creator: "SERS", lastModifiedBy: "SERS", title, subject: `نسخة ${moduleLabel} ${versionNumber}`, revision: versionNumber,
    styles: { default: { document: { run: { font, size: 24, sizeComplexScript: 24, language: { value: "ar-SA", bidirectional: "ar-SA" } }, paragraph: { alignment: AlignmentType.START, spacing: { after: 140, line: 340 } } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1100, bottom: 1100, left: 1453, right: 1453, header: 500, footer: 500 } } },
      headers: { default: new Header({ children: [paragraph(runningTitle, { children: runs(runningTitle, { color: "000000", size: 18 }), spacing: { after: 0, line: 240 } })] }) },
      footers: { default: new Footer({ children: [paragraph(`نسخة ${versionNumber}`, { alignment: AlignmentType.CENTER, children: [...runs(`نسخة ${versionNumber}   |   صفحة `, { size: 18 }), new TextRun({ children: [PageNumber.CURRENT], font, size: 18 }), ...runs(" من ", { size: 18 }), new TextRun({ children: [PageNumber.TOTAL_PAGES], font, size: 18 })] })] }) },
      children: contents,
    }],
  });
  const packed = await Packer.toBuffer(doc);
  const zip = await JSZip.loadAsync(packed);
  await stabilizeExternalHyperlinkIds(zip);
  await embedReportFonts(zip, font);
  const corePath = "docProps/core.xml";
  const core = await zip.file(corePath)!.async("string");
  zip.file(corePath, core.replace(/(<dcterms:(?:created|modified)[^>]*>)[^<]*(<\/dcterms:(?:created|modified)>)/g, `$1${timestamp.toISOString()}$2`));
  const epoch = new Date("2000-01-01T00:00:00Z");
  for (const item of Object.values(zip.files)) item.date = epoch;
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

/**
 * V11 / A47 / NEW-10 / v8.0-S3: Standalone 1-page A4 certificate DOCX renderer.
 * - Supports all 8 canonical visual themes and all 6 certificate structures (`S1..S6`).
 * - Draft certificates carry ZERO verification QR and display a clear draft notice.
 * - Issued certificates include inline verification QR + clickable text URL + integrity notice.
 */
export async function renderStandaloneCertificateDocx(
  value: unknown,
  versionNumber: number,
  renderOptions?: WorkVersionDocxRenderOptions,
): Promise<Buffer> {
  if (!Number.isSafeInteger(versionNumber) || versionNumber < 1) {
    throw new ReportDocxValidationError("Invalid version number");
  }
  if (!value || typeof value !== "object") {
    throw new ReportDocxValidationError("Missing certificate snapshot");
  }
  if (renderOptions?.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(value);
  }
  const rawMod = value as Partial<ModuleRecordFrozenSnapshot>;
  const isModuleCert = rawMod.kind === "module_record" && rawMod.moduleCode === "CERT-BATCH";
  const rawSnap = value as ReportSnapshot;
  const draftRaw = rawSnap.reportDraft ?? {};
  const institution = reportInstitution(
    (draftRaw.reportIdentity as Parameters<typeof reportInstitution>[0]) ??
      (rawMod.reportIdentity as Parameters<typeof reportInstitution>[0]),
  );
  const font = reportFontFamily(draftRaw.fontFamily, "Cairo");
  const useRichBidi = renderOptions?.useRichBidi ?? DEFAULT_USE_RICH_BIDI;
  const numeralMode = normalizeNumeralMode(renderOptions?.numeralMode);
  const certStructure = renderOptions?.certificateStructureId
    ? getCertificateStructureById(renderOptions.certificateStructureId)
    : null;
  const canonicalTheme =
    renderOptions?.themeId || certStructure
      ? getVisualThemeById(renderOptions?.themeId ?? certStructure?.defaultThemeId)
      : null;
  const primaryHex = canonicalTheme
    ? canonicalTheme.palette.primary.replace(/^#/, "").toUpperCase()
    : "006D5E";
  const accentHex = canonicalTheme
    ? canonicalTheme.palette.accent.replace(/^#/, "").toUpperCase()
    : primaryHex;
  const confidentialMeta = renderOptions?.confidential ?? rawSnap.confidential;
  const confidentialPolicy = confidentialMeta
    ? resolveConfidentialWatermarkPolicy(
        confidentialMeta === true ? { isConfidential: true } : confidentialMeta,
      )
    : null;
  const isPortraitCert = certStructure?.orientation === "portrait";
  const frameWidthDxa = isPortraitCert ? 10100 : 14800;
  const signerWidthDxa = isPortraitCert ? 9200 : 13200;

  const title = text(rawSnap.work?.title, 255) || (isModuleCert ? rawMod.moduleTitleAr : undefined) || "شهادة شكر وتقدير";
  const fieldsObj = (draftRaw.fields ?? {}) as Record<string, unknown>;
  const bodyLines = isModuleCert
    ? (rawMod.sections ?? [])
        .flatMap(sec => [...(sec.paragraphs ?? []), ...(sec.items ?? [])])
        .map(v => text(v, 1000))
        .filter(Boolean)
    : [fieldsObj.summary, fieldsObj.results, fieldsObj.implementation, fieldsObj.objectives]
        .flatMap(v => (typeof v === "string" ? v.split(/\r?\n/) : []))
        .map(v => v.trim())
        .filter(Boolean);
  if (bodyLines.length === 0) {
    bodyLines.push("تقديرًا للجهود المتميزة والمشاركة الفاعلة.");
  }

  const captured = rawSnap.capturedAt || (draftRaw.updatedAt as string | undefined);
  const timestamp = captured && Number.isFinite(Date.parse(captured)) ? new Date(captured) : new Date("2000-01-01T00:00:00Z");
  const dateLabel = new Intl.DateTimeFormat("ar-SA", { calendar: "gregory", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(timestamp);

  const certificateStatus = renderOptions?.certificateStatus ?? "issued";
  const isDraft = certificateStatus === "draft";
  const digestShort = computeWorkVersionDigest(value, versionNumber).slice(0, 12).toUpperCase();

  const certNumericRange = /^[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+$/;
  const certRuns = (str: string, opts: { bold?: boolean; size?: number; color?: string } = {}): TextRun[] => {
    const formatted =
      numeralMode === "arabic_indic"
        ? formatNumeralString(str, "arabic_indic", { smartPreserve: true })
        : str;
    if (!useRichBidi || !formatted) {
      return [
        new TextRun({
          text: formatted,
          font,
          bold: opts.bold,
          boldComplexScript: opts.bold,
          size: opts.size ?? 24,
          sizeComplexScript: opts.size ?? 24,
          color: opts.color ?? "1E293B",
          rightToLeft: true,
          language: { value: "ar-SA", bidirectional: "ar-SA" },
        }),
      ];
    }
    return formatted
      .split(/([0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+|[A-Za-z0-9]+(?:[ \t]+[A-Za-z0-9._-]+|[.,:%/_-][A-Za-z0-9.,:%/_-]*|%)*)/g)
      .filter(Boolean)
      .map(part => {
        const isRange = certNumericRange.test(part);
        const isLtr = isRange || /^[A-Za-z0-9]/.test(part);
        return new TextRun({
          text: isRange ? `\u202d${part}\u202c` : /^[0-9][0-9.,:%/–—_-]+$/.test(part) ? `\u200e${part}\u200e` : part,
          font,
          bold: opts.bold,
          boldComplexScript: opts.bold,
          size: opts.size ?? 24,
          sizeComplexScript: opts.size ?? 24,
          color: opts.color ?? "1E293B",
          rightToLeft: !isLtr,
          language: { value: "ar-SA", bidirectional: "ar-SA" },
        });
      });
  };

  const frameChildren: (Paragraph | Table)[] = [];
  if (confidentialPolicy?.required) {
    frameChildren.push(
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        spacing: { after: 80 },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: "FEE2E2" },
        children: certRuns(`«${confidentialPolicy.watermarkText}» — وثيقة مقيدة التداول`, {
          bold: true,
          size: 18,
          color: "B91C1C",
        }),
      }),
    );
  }

  frameChildren.push(
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.CENTER,
      spacing: { before: 80, after: 120 },
      children: certRuns(
        `المملكة العربية السعودية · وزارة التعليم${institution.schoolName ? ` · ${institution.schoolName}` : ""}`,
        { bold: true, size: 22, color: primaryHex },
      ),
    }),
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.CENTER,
      spacing: { after: 140 },
      children: certRuns(`إصدار V${versionNumber} · ${dateLabel}`, { size: 18, color: "475569" }),
    }),
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.CENTER,
      spacing: { before: 100, after: 150 },
      children: certRuns(title, {
        bold: true,
        size: title.length > 65 ? 32 : title.length > 45 ? 38 : 44,
        color: primaryHex,
      }),
    }),
    ...bodyLines.slice(0, 6).map(
      line =>
        new Paragraph({
          bidirectional: true,
          alignment: AlignmentType.CENTER,
          spacing: { after: 90, line: 310 },
          children: certRuns(line, { size: bodyLines.join(" ").length > 260 ? 22 : 25, color: "0F172A" }),
        }),
    ),
  );

  const reissueNoticeText =
    renderOptions?.reissueNoticeAr ||
    (rawSnap.reissueMetadata?.predecessorRevoked
      ? `تنبيه إعادة الإصدار: تم إبطال النسخة السابقة${rawSnap.reissueMetadata.predecessorVersionNumber ? ` (نسخة ${rawSnap.reissueMetadata.predecessorVersionNumber})` : ""} واستبدالها بهذه النسخة المعتمدة.${rawSnap.reissueMetadata.reasonAr ? ` (${rawSnap.reissueMetadata.reasonAr})` : ""}`
      : "");
  if (reissueNoticeText) {
    frameChildren.push(
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        spacing: { before: 80, after: 120 },
        children: certRuns(text(reissueNoticeText, 1000), { size: 18, color: "92400E" }),
      }),
    );
  }

  if (institution.signers.length > 0) {
    const colWidth = Math.floor(signerWidthDxa / institution.signers.length);
    const noBorders = Object.fromEntries(
      ["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"].map(k => [k, { style: BorderStyle.NONE }]),
    );
    frameChildren.push(
      new Table({
        visuallyRightToLeft: true,
        width: { size: signerWidthDxa, type: WidthType.DXA },
        columnWidths: institution.signers.map(() => colWidth),
        layout: TableLayoutType.FIXED,
        borders: noBorders,
        rows: [
          new TableRow({
            cantSplit: true,
            children: institution.signers.map(
              ({ label, name }) =>
                new TableCell({
                  width: { size: colWidth, type: WidthType.DXA },
                  margins: { top: 100, bottom: 80, left: 140, right: 140 },
                  children: [
                    new Paragraph({
                      bidirectional: true,
                      alignment: AlignmentType.CENTER,
                      spacing: { after: 40 },
                      children: certRuns(label, { bold: true, size: 20, color: primaryHex }),
                    }),
                    new Paragraph({
                      bidirectional: true,
                      alignment: AlignmentType.CENTER,
                      spacing: { after: 60 },
                      children: certRuns(name || "........................", { size: 20 }),
                    }),
                  ],
                }),
            ),
          }),
        ],
      }),
    );
  }

  if (isDraft) {
    frameChildren.push(
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        spacing: { before: 140, after: 40 },
        children: certRuns("مسودة شهادة قابلة للتحرير — غير مُصدرة رسميًا ولا تحمل رمز تحقق بعد.", {
          bold: true,
          size: 18,
          color: "92400E",
        }),
      }),
    );
  } else if (rawSnap.shareReference?.url) {
    let url: URL;
    try {
      url = new URL(text(rawSnap.shareReference.url, 512));
    } catch {
      throw new ReportDocxValidationError("Invalid certificate share reference");
    }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      (url.search && url.search !== "?mode=supervisor") ||
      !/^\/output\/[A-Za-z0-9_-]{20,128}$/.test(url.pathname)
    ) {
      throw new ReportDocxValidationError("Invalid certificate share reference");
    }
    const qrPng = await generateUtf8QrPngBuffer(url.href, 180);
    const label = text(rawSnap.shareReference.label, 255) || "رمز التحقق المعتمد";
    frameChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 100, after: 40 },
        children: [
          new ImageRun({
            type: "png",
            data: qrPng,
            transformation: { width: 82, height: 82 },
            altText: { name: "certificate-qr", title: label },
          }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 40 },
        children: [new SimpleField(`HYPERLINK "${url.href}"`, url.href)],
      }),
      new Paragraph({
        bidirectional: true,
        alignment: AlignmentType.CENTER,
        spacing: { after: 20 },
        children: certRuns(
          `${label} (V${versionNumber} · ${digestShort}) — لا يُصادق هذا الرمز على أي نسخة Word معدّلة محليًا بعد التنزيل.`,
          { size: 16, color: "475569" },
        ),
      }),
    );
  }

  const borderStyle =
    certStructure?.frameStyle === "rounded-sadu"
      ? BorderStyle.DASHED
      : certStructure?.frameStyle === "ministerial-band" || certStructure?.frameStyle === "transcript-grid"
        ? BorderStyle.SINGLE
        : BorderStyle.DOUBLE;

  const framedTable = new Table({
    visuallyRightToLeft: true,
    width: { size: frameWidthDxa, type: WidthType.DXA },
    columnWidths: [frameWidthDxa],
    layout: TableLayoutType.FIXED,
    borders: {
      top: { style: borderStyle, size: 12, color: primaryHex },
      bottom: { style: borderStyle, size: 12, color: accentHex },
      left: { style: borderStyle, size: 12, color: primaryHex },
      right: { style: borderStyle, size: certStructure?.hasSidebarRibbon ? 36 : 12, color: primaryHex },
      insideHorizontal: { style: BorderStyle.NONE },
      insideVertical: { style: BorderStyle.NONE },
    },
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: frameWidthDxa, type: WidthType.DXA },
            margins: { top: 260, bottom: 260, left: 420, right: 420 },
            verticalAlign: VerticalAlign.CENTER,
            children: frameChildren,
          }),
        ],
      }),
    ],
  });

  const doc = new Document({
    creator: "SERS",
    lastModifiedBy: "SERS",
    title,
    subject: `شهادة نسخة ${versionNumber}`,
    revision: versionNumber,
    sections: [
      {
        properties: {
          page: {
            // docx@9 swaps width and height internally when PageOrientation.LANDSCAPE is set,
            // so supply portrait A4 dimensions (11906x16838 twips) for both orientations.
            size: {
              width: 11906,
              height: 16838,
              orientation: isPortraitCert ? PageOrientation.PORTRAIT : PageOrientation.LANDSCAPE,
            },
            margin: { top: 720, bottom: 720, left: 900, right: 900 },
          },
        },
        children: [framedTable],
      },
    ],
  });

  const packed = await Packer.toBuffer(doc);
  const zip = await JSZip.loadAsync(packed);
  await stabilizeExternalHyperlinkIds(zip);
  await embedReportFonts(zip, font);
  const corePath = "docProps/core.xml";
  const core = await zip.file(corePath)!.async("string");
  zip.file(
    corePath,
    core.replace(
      /(<dcterms:(?:created|modified)[^>]*>)[^<]*(<\/dcterms:(?:created|modified)>)/g,
      `$1${timestamp.toISOString()}$2`,
    ),
  );
  const epoch = new Date("2000-01-01T00:00:00Z");
  for (const item of Object.values(zip.files)) item.date = epoch;
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

async function normalizeSnapshotWebpForDocx(snapshot: ReportSnapshot): Promise<ReportSnapshot> {
  let changed = false;
  let nextAssets = snapshot.assets;
  if (Array.isArray(snapshot.assets)) {
    const mappedAssets = await Promise.all(
      snapshot.assets.map(async asset => {
        const rawFrozen = asset?.frozen as
          | {
              referenceVersion?: string;
              digest?: string;
              bytes?: number;
              contentType?: string;
              sourceAssetId?: number;
              sourceUploadIntentId?: string;
              preview?: { mimeType?: string; dataBase64?: string; width?: number; height?: number };
            }
          | undefined;
        const preview = rawFrozen?.preview;
        if (!rawFrozen || !preview || typeof preview.dataBase64 !== "string") return asset;
        const cleanedBase64 = preview.dataBase64.replace(/^data:image\/webp;base64,/i, "").trim();
        let isWebp = rawFrozen.contentType === "image/webp" || preview.mimeType === "image/webp";
        if (!isWebp && /^[A-Za-z0-9+/=]+$/.test(cleanedBase64) && cleanedBase64.length >= 16) {
          const head = Buffer.from(cleanedBase64.slice(0, 24), "base64");
          if (isWebpBuffer(head)) isWebp = true;
        }
        if (!isWebp) return asset;
        const webpBytes = Buffer.from(cleanedBase64, "base64");
        const pngBytes = await convertWebpToPngBuffer(webpBytes);
        const pngWidth = pngBytes.readUInt32BE(16);
        const pngHeight = pngBytes.readUInt32BE(20);
        changed = true;
        return {
          ...asset,
          frozen: {
            ...rawFrozen,
            contentType: "image/png" as const,
            bytes: pngBytes.byteLength,
            preview: {
              ...preview,
              mimeType: "image/png" as const,
              dataBase64: pngBytes.toString("base64"),
              width: pngWidth,
              height: pngHeight,
            },
          },
        } as ReportProjectionAsset;
      }),
    );
    if (changed) nextAssets = mappedAssets;
  }

  let nextDraft = snapshot.reportDraft;
  if (nextDraft && typeof nextDraft === "object") {
    const draftCopy = { ...nextDraft };
    let draftChanged = false;
    const identityObj = draftCopy.reportIdentity as Record<string, unknown> | undefined;
    if (identityObj && typeof identityObj.schoolLogoPng === "string" && identityObj.schoolLogoPng.length >= 16) {
      const cleaned = identityObj.schoolLogoPng.replace(/^data:image\/webp;base64,/i, "").trim();
      if (/^[A-Za-z0-9+/=]+$/.test(cleaned) && isWebpBuffer(Buffer.from(cleaned.slice(0, 24), "base64"))) {
        const pngBytes = await convertWebpToPngBuffer(Buffer.from(cleaned, "base64"));
        draftCopy.reportIdentity = { ...identityObj, schoolLogoPng: pngBytes.toString("base64") };
        draftChanged = true;
      }
    }
    const fieldsObj = draftCopy.fields as Record<string, unknown> | undefined;
    if (fieldsObj && typeof fieldsObj.schoolLogoPng === "string" && fieldsObj.schoolLogoPng.length >= 16) {
      const cleaned = fieldsObj.schoolLogoPng.replace(/^data:image\/webp;base64,/i, "").trim();
      if (/^[A-Za-z0-9+/=]+$/.test(cleaned) && isWebpBuffer(Buffer.from(cleaned.slice(0, 24), "base64"))) {
        const pngBytes = await convertWebpToPngBuffer(Buffer.from(cleaned, "base64"));
        draftCopy.fields = { ...fieldsObj, schoolLogoPng: pngBytes.toString("base64") };
        draftChanged = true;
      }
    }
    if (draftChanged) {
      nextDraft = draftCopy;
      changed = true;
    }
  }

  return changed ? { ...snapshot, assets: nextAssets, reportDraft: nextDraft } : snapshot;
}

/** All text comes from the immutable snapshot. No HTML evaluation, external
 * relationship, file URL or storage key is fetched or copied into the document. */
export async function renderReportWorkVersionDocx(
  value: unknown,
  versionNumber: number,
  renderOptions?: WorkVersionDocxRenderOptions,
) {
  if (!Number.isSafeInteger(versionNumber) || versionNumber < 1) throw new ReportDocxValidationError("Invalid version number");
  if (renderOptions?.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(value);
  }
  if (value && typeof value === "object" && (value as { kind?: unknown }).kind === "portfolio") {
    const pSnap = value as {
      executivePortfolio?: ExecutivePortfolioDocumentInput;
      portfolioDraft?: { introduction?: string; entries?: Array<{ id?: string; sectionTitle?: string; kind?: string; note?: string }> };
      resolvedReferences?: Array<{ id?: string; sectionTitle?: string; kind?: string; title?: string; note?: string }>;
      work?: { title?: string };
      capturedAt?: string;
      shareReference?: { url?: string; label?: string };
    };
    if (pSnap.executivePortfolio) {
      return renderExecutivePortfolioDocx({
        ...pSnap.executivePortfolio,
        versionNumber,
        edition: renderOptions?.audience === "recipient" ? "reviewer_redacted" : pSnap.executivePortfolio.edition,
        layoutMaster: renderOptions?.layoutMaster ?? pSnap.executivePortfolio.layoutMaster,
        themeId: renderOptions?.themeId ?? pSnap.executivePortfolio.themeId,
        confidential: renderOptions?.confidential ?? pSnap.executivePortfolio.confidential,
        enforceTruthSlots: renderOptions?.enforceTruthSlots ?? pSnap.executivePortfolio.enforceTruthSlots,
        numeralMode: renderOptions?.numeralMode ?? pSnap.executivePortfolio.numeralMode,
        redactMarkers: renderOptions?.redactMarkers ?? pSnap.executivePortfolio.redactMarkers,
      });
    }
    if (pSnap.portfolioDraft && Array.isArray(pSnap.portfolioDraft.entries)) {
      const refs = Array.isArray(pSnap.resolvedReferences) ? pSnap.resolvedReferences : [];
      const bySection = new Map<string, typeof refs>();
      for (const item of refs) {
        const key = item.sectionTitle?.trim() || "شواهد الأداء المهني";
        const list = bySection.get(key) ?? [];
        list.push(item);
        bySection.set(key, list);
      }
      const criteria = Array.from(bySection.entries()).map(([secTitle, items], idx) => ({
        ordinal: idx + 1,
        title: secTitle,
        evidences: items.map(it => ({
          title: it.title?.trim() || secTitle,
          documentedPractice: it.note?.trim() || it.title?.trim() || "ممارسة مهنية موثّقة.",
          executionDate: "مُثبت في المرجع",
          criterionLinkage: `مرتبط بقسم «${secTitle}»`,
          proofLabel: it.title?.trim() || "شاهد مرفق",
          proofKind: it.kind === "work" ? ("report" as const) : ("document" as const),
          reviewerDecision: "pending_review" as const,
          reviewerReason: "مشمول في نسخة ملف الإنجاز المجمّعة.",
          measuredImpact: null,
        })),
      }));
      return renderExecutivePortfolioDocx({
        title: pSnap.work?.title || "ملف الإنجاز المهني",
        edition: renderOptions?.audience === "recipient" ? "reviewer_redacted" : "owner",
        roleKind: "teacher",
        roleLabelAr: "معلم / معلمة",
        ownerName: "صاحب الملف",
        schoolName: "المدرسة",
        academicYear: "العام الدراسي الحالي",
        cycleLabel: "دورة الأداء الوظيفي",
        periodLabel: "الفصل الدراسي",
        generatedAt: pSnap.capturedAt || new Date().toISOString(),
        versionNumber,
        introduction: pSnap.portfolioDraft.introduction,
        criteria,
        ...(pSnap.shareReference?.url
          ? { qrReference: { url: pSnap.shareReference.url, label: pSnap.shareReference.label || "رمز التحقق المعتمد" } }
          : {}),
        layoutMaster: renderOptions?.layoutMaster,
        themeId: renderOptions?.themeId,
        confidential: renderOptions?.confidential,
        enforceTruthSlots: renderOptions?.enforceTruthSlots,
        numeralMode: renderOptions?.numeralMode,
        redactMarkers: renderOptions?.redactMarkers,
      });
    }
  }
  if (value && typeof value === "object" && (value as { kind?: unknown }).kind === "self_evaluation") {
    return renderSelfEvaluationWorkVersionDocx(value as SelfEvaluationFrozenSnapshot, versionNumber);
  }
  if (value && typeof value === "object" && (value as { kind?: unknown }).kind === "module_record") {
    const modSnap = value as ModuleRecordFrozenSnapshot;
    if (modSnap.moduleCode === "CERT-BATCH" || renderOptions?.certificateMode === true) {
      return renderStandaloneCertificateDocx(value, versionNumber, {
        ...renderOptions,
        certificateMode: true,
      });
    }
    return renderModuleRecordWorkVersionDocx(modSnap, versionNumber);
  }
  const coercedDiagPair = coerceDiagPairSnapshot(value);
  if (coercedDiagPair) {
    return renderModuleRecordWorkVersionDocx(coercedDiagPair, versionNumber);
  }
  const rawSnapObj = value && typeof value === "object" ? (value as ReportSnapshot) : undefined;
  const isCertificateSnapshot =
    renderOptions?.certificateMode === true ||
    (rawSnapObj?.reportDraft as { documentRole?: unknown } | undefined)?.documentRole === "certificate" ||
    Boolean(rawSnapObj?.reissueMetadata && /شهادة/.test(String(rawSnapObj?.work?.title ?? "")));
  if (isCertificateSnapshot) {
    return renderStandaloneCertificateDocx(value, versionNumber, {
      ...renderOptions,
      certificateMode: true,
    });
  }
  const effectiveAudience =
    renderOptions?.audience ?? rawSnapObj?.redaction?.audience ?? "owner";
  const workingValue =
    effectiveAudience === "recipient" ||
    renderOptions?.layoutMaster === "upgrade-formal-frame" ||
    (rawSnapObj?.reportDraft as { layoutMaster?: unknown } | undefined)?.layoutMaster === "upgrade-formal-frame"
      ? redactReportSnapshotForRecipient(value, {
          excludedAssetIds: renderOptions?.excludedAssetIds,
          redactMarkers: renderOptions?.redactMarkers,
        })
      : value;

  const rawNormalizedSnapshot = normalize(workingValue);
  let snapshot: ReportSnapshot;
  try {
    snapshot = await normalizeSnapshotWebpForDocx(rawNormalizedSnapshot);
  } catch (error) {
    if (error instanceof ReportDocxValidationError) throw error;
    throw new ReportDocxValidationError(error instanceof Error ? error.message : "Invalid report WebP image");
  }

  let draft;
  let model;
  try {
    draft = normalizeFrozenDraft(snapshot.reportDraft!);
    model = projectReportDocument({ reportDraft: draft, assets: snapshot.assets });
  } catch (error) {
    if (error instanceof ReportDocxValidationError) throw error;
    throw new ReportDocxValidationError(error instanceof Error ? error.message : "Invalid report document");
  }
  const draftLayoutMaster =
    typeof snapshot.reportDraft?.layoutMaster === "string" &&
    (REPORT_LAYOUT_MASTERS as readonly string[]).includes(snapshot.reportDraft.layoutMaster)
      ? (snapshot.reportDraft.layoutMaster as ReportLayoutMasterId)
      : undefined;
  const layoutMaster = renderOptions?.layoutMaster ?? draftLayoutMaster;
  const isLowInk = layoutMaster === "low-ink-print";
  const canonicalTheme = renderOptions?.themeId ? getVisualThemeById(renderOptions.themeId) : null;
  const headingColor = isLowInk
    ? "111827"
    : canonicalTheme
      ? canonicalTheme.palette.primaryDark.replace(/^#/, "").toUpperCase()
      : layoutMaster === "official-moe-card"
        ? "134E4A"
        : "000000";
  const tableHeaderFill = isLowInk
    ? "FFFFFF"
    : canonicalTheme
      ? canonicalTheme.palette.surfaceMuted.replace(/^#/, "").toUpperCase()
      : layoutMaster === "upgrade-formal-frame"
        ? "E9F6F3"
        : "EAF1F8";
  const confidentialMeta = renderOptions?.confidential ?? snapshot.confidential;
  const confidentialPolicy = confidentialMeta
    ? resolveConfidentialWatermarkPolicy(
        confidentialMeta === true ? { isConfidential: true } : confidentialMeta,
      )
    : null;
  const useRichBidi = renderOptions?.useRichBidi ?? DEFAULT_USE_RICH_BIDI;
  const numeralMode = normalizeNumeralMode(renderOptions?.numeralMode);

  const title = text(snapshot.work!.title, 255) || "تقرير";
  const font = reportFontFamily(draft.fontFamily, "Cairo");
  const institution = model.identity;
  // A running header is a locator, not a second copy of the cover. Repeating a
  // 255-character title can consume several lines on every page in Word.
  const headerSource = institution.schoolName || title;
  const headerTitle = Array.from(headerSource.replace(/\s+/g, " "));
  const headerPrefix = headerTitle.slice(0, 63).join("").trimEnd();
  const headerBreak = headerPrefix.lastIndexOf(" ");
  const runningTitle = headerTitle.length > 64
    ? `${headerBreak >= 40 ? headerPrefix.slice(0, headerBreak) : headerPrefix}…`
    : headerTitle.join("");
  const shortReport = isShortGeneralReport(model);
  const compactCover = shortReport || title.length > 120 || institution.schoolName.length > 80;
  const coverTitleSize = title.length > 180 ? 34 : title.length > 120 ? 38 : 44;
  const captured = snapshot.capturedAt || (snapshot.reportDraft?.updatedAt as string | undefined);
  const timestamp = captured && Number.isFinite(Date.parse(captured)) ? new Date(captured) : new Date("2000-01-01T00:00:00Z");
  const dateLabel = new Intl.DateTimeFormat("ar-SA", { calendar: "gregory", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(timestamp);
  const numericRange = /^[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+$/;
  const runs = (val: string, options: { bold?: boolean; color?: string; size?: number } = {}) => {
    const formatted =
      numeralMode === "arabic_indic"
        ? formatNumeralString(val, "arabic_indic", { smartPreserve: true })
        : val;
    if (!useRichBidi || !formatted) {
      return [
        new TextRun({
          text: formatted,
          font,
          size: options.size ?? 24,
          sizeComplexScript: options.size ?? 24,
          rightToLeft: true,
          language: { value: "ar-SA", bidirectional: "ar-SA" },
          bold: options.bold,
          boldComplexScript: options.bold,
          color: options.color ?? "263445",
        }),
      ];
    }
    return formatted.split(/([0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+|[A-Za-z0-9]+(?:[ \t]+[A-Za-z0-9._-]+|[.,:%/_-][A-Za-z0-9.,:%/_-]*|%)*)/g).filter(Boolean).map(part => new TextRun({
      // Explicit LTR direction alone does not preserve AN-class Arabic digits
      // across separators. Apply an override to numeric-only ranges, with a
      // closing PDF control so it cannot affect the surrounding Arabic text.
      text: numericRange.test(part) ? `\u202d${part}\u202c` : /^[0-9][0-9.,:%/–—_-]+$/.test(part) ? `\u200e${part}\u200e` : part, font, size: options.size ?? 24, sizeComplexScript: options.size ?? 24,
      // Native runs keep Latin identifiers and numeric ranges in their own order.
      rightToLeft: !numericRange.test(part) && !/^[A-Za-z0-9]/.test(part), language: { value: "ar-SA", bidirectional: "ar-SA" },
      bold: options.bold, boldComplexScript: options.bold, color: options.color ?? "263445",
    }));
  };
  const paragraph = (val: string, options: IParagraphOptions = {}) => new Paragraph({
    bidirectional: true, alignment: AlignmentType.START, spacing: { after: 140, line: 360 },
    widowControl: true, children: runs(val), ...options,
  });
  const heading = (val: string, pageBreakBefore = false) => paragraph(val, {
    heading: HeadingLevel.HEADING_1, pageBreakBefore, keepNext: true,
    spacing: { before: 260, after: 180 }, children: runs(val, { bold: true, size: 32, color: headingColor }),
  });
  const contents: (Paragraph | Table)[] = [
    paragraph(model.template.label, { alignment: AlignmentType.CENTER, spacing: { before: compactCover ? 300 : 900, after: compactCover ? 200 : 360, line: 280 }, children: runs(model.template.label, { bold: true, color: "000000", size: 28 }) }),
    paragraph(title, {
      heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, keepNext: true, keepLines: true,
      spacing: { after: compactCover ? 240 : 400, line: compactCover ? 280 : 320 }, children: runs(title, { bold: true, size: coverTitleSize, color: "000000" }),
    }),
    paragraph(`نسخة ${versionNumber}`, { alignment: AlignmentType.CENTER }),
    paragraph(dateLabel, { alignment: AlignmentType.CENTER }),
  ];
  const logos = (() => {
    try { return reportInstitutionLogos(institution); } catch { throw new ReportDocxValidationError("Invalid report logo"); }
  })();
  if (institution.schoolName) contents.unshift(paragraph(institution.schoolName, { alignment: AlignmentType.CENTER, children: runs(institution.schoolName, { bold: true, size: 26 }) }));
  if (logos.length) contents.unshift(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 500, after: 300 }, children: logos.slice().reverse().flatMap((logo, index) => {
    const scale = Math.min(115 / logo.width, 76 / logo.height);
    const image = new ImageRun({ type: "png", data: logo.bytes, transformation: { width: Math.max(1, Math.round(logo.width * scale)), height: Math.max(1, Math.round(logo.height * scale)) }, altText: { name: `report-logo-${index}`, title: logo.alt } });
    return index ? [new TextRun({ text: "        ", font }), image] : [image];
  }) }));
  if (confidentialPolicy?.required) {
    contents.unshift(
      paragraph(`«${confidentialPolicy.watermarkText}» — وثيقة محمية الخصوصية للتداول المقيّد فقط`, {
        alignment: AlignmentType.CENTER,
        spacing: { after: 140, line: 280 },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: "FEE2E2" },
        border: {
          top: { style: BorderStyle.SINGLE, size: 6, color: "B91C1C" },
          bottom: { style: BorderStyle.SINGLE, size: 6, color: "B91C1C" },
          left: { style: BorderStyle.SINGLE, size: 6, color: "B91C1C" },
          right: { style: BorderStyle.SINGLE, size: 6, color: "B91C1C" },
        },
        children: runs(`«${confidentialPolicy.watermarkText}» — وثيقة محمية الخصوصية للتداول المقيّد فقط`, {
          bold: true,
          size: 20,
          color: "B91C1C",
        }),
      }),
    );
  }
  const yearLabel = text(snapshot.academicContext?.yearLabel, 100);
  const termLabel = text(snapshot.academicContext?.termLabel, 100);
  if (yearLabel) contents.push(paragraph(`العام الدراسي ${yearLabel}`, { alignment: AlignmentType.CENTER }));
  if (termLabel) contents.push(paragraph(termLabel, { alignment: AlignmentType.CENTER }));
  if (layoutMaster === "narrative-executive") {
    contents.push(
      heading("بطاقة الملخص التنفيذي", false),
      paragraph(`عدد المحاور: ${model.fields.length} · الشواهد المرتبطة: ${model.evidence.length} · نسخة ${versionNumber}`),
    );
  }
  const showDocxToc =
    renderOptions?.includeToc === true ||
    layoutMaster === "narrative-executive" ||
    layoutMaster === "portfolio-grid" ||
    layoutMaster === "upgrade-formal-frame";
  if (showDocxToc && model.fields.length > 0) {
    contents.push(heading("فهرس المحتويات", false));
    model.fields.forEach((f, idx) => {
      contents.push(paragraph(`${idx + 1}. ${f.label}`, { spacing: { after: 60, line: 280 } }));
    });
    if (model.evidence.length > 0) {
      contents.push(paragraph(`${model.fields.length + 1}. الشواهد المستخدمة`, { spacing: { after: 100, line: 280 } }));
    }
  }
  let populated = 0, totalText = 0;
  for (const field of model.fields) {
    const content = text(formatReportFieldValue(field.value));
    totalText += content.length;
    if (totalText > 180_000) throw new ReportDocxValidationError("Report text exceeds the export limit");
    if (!content) continue;
    contents.push(heading(field.label, populated === 0 && !shortReport));
    populated++;
    for (const line of content.split(/\r?\n/)) contents.push(paragraph(line || " "));
  }
  if (!populated) contents.push(heading("محتوى التقرير", !shortReport), paragraph("لا يوجد محتوى نصي مثبت في هذه النسخة."));

  const selected = model.evidence;
  if (selected.length) {
    contents.push(heading("الشواهد المستخدمة", !shortReport));
    const cell = (val: string, header = false, width = 4500) => new TableCell({
      width: { size: width, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER, margins: { top: 100, bottom: 100, left: 140, right: 140 },
      shading: header ? { type: ShadingType.CLEAR, fill: tableHeaderFill } : undefined,
      children: [paragraph(val, { children: runs(val, { bold: header, size: 22 }), spacing: { after: 0, line: 320 } })],
    });
    const rows = [new TableRow({ tableHeader: true, cantSplit: true, children: [cell("الشاهد والدور", true, 2500), cell("الوصف وتاريخ الملاحظة", true, 2300), cell("الفحص التقني", true, 1700), cell("التحقق البشري", true, 2500)] })];
    for (const [index, asset] of Array.from(selected.entries())) {
      const roleLabel = formatWorkAssetRoleAr(asset.role);
      const observedDate = asset.observedAt && Number.isFinite(Date.parse(asset.observedAt))
        ? new Intl.DateTimeFormat("ar-SA", { calendar: "gregory", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(asset.observedAt))
        : null;
      const descText = [text(asset.caption, 4000) || "—", observedDate ? `تاريخ التنفيذ: ${observedDate}` : ""].filter(Boolean).join("\n");
      const scanLabel = formatScanStatusAr(asset.scanStatus ?? (asset.kind === "file" ? "pending" : "not_applicable"), asset.kind);
      const verifyStatus = asset.verificationStatus ?? "pending_review";
      const verifyBase = formatVerificationStatusAr(verifyStatus, asset.verifiedByName);
      const verifyDate = asset.verifiedAt && Number.isFinite(Date.parse(asset.verifiedAt))
        ? new Intl.DateTimeFormat("ar-SA", { calendar: "gregory", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(asset.verifiedAt))
        : null;
      const verifyText = [verifyBase, verifyDate ? `(${verifyDate})` : "", asset.verificationNote ? text(asset.verificationNote, 1000) : ""].filter(Boolean).join(" — ");
      rows.push(new TableRow({
        cantSplit: true,
        children: [
          cell(`${index + 1}. ${text(asset.title, 255) || "شاهد"} (${roleLabel})`, false, 2500),
          cell(descText, false, 2300),
          cell(scanLabel, false, 1700),
          cell(verifyText, false, 2500),
        ],
      }));
    }
    contents.push(new Table({ rows, visuallyRightToLeft: true, width: { size: 9000, type: WidthType.DXA }, columnWidths: [2500, 2300, 1700, 2500], layout: TableLayoutType.FIXED,
      borders: Object.fromEntries(["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"].map(key => [key, { style: BorderStyle.SINGLE, size: 3, color: "D9D9D9" }])),
    }));
    let images = 0;
    for (const asset of selected) {
      // Never render a mutable/raw asset preview. The shared projection has
      // already rejected selected previews without frozen provenance.
      const frozenPreview = asset.frozen?.preview;
      if (!frozenPreview) continue;
      if (++images > 4 || frozenPreview.mimeType !== "image/png" || typeof frozenPreview.dataBase64 !== "string") throw new ReportDocxValidationError("Unsupported report preview");
      let preview;
      try { preview = sanitizeInlinePng(frozenPreview.dataBase64); } catch { throw new ReportDocxValidationError("Invalid report preview"); }
      const scale = Math.min(1, 470 / preview.width, 400 / preview.height);
      contents.push(paragraph(text(asset.title, 255) || "صورة الشاهد", { keepNext: true, children: runs(text(asset.title, 255) || "صورة الشاهد", { bold: true }) }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: "png", data: preview.bytes, transformation: { width: Math.round(preview.width * scale), height: Math.round(preview.height * scale) }, altText: { name: `evidence-${images}`, title: text(asset.title, 255) || "صورة الشاهد", description: text(asset.caption, 1000) } })] }));
    }
  }
  if (institution.signers.length) {
    const colWidth = Math.floor(9000 / institution.signers.length);
    const cells = institution.signers.map(({ label, name }) => new TableCell({
      width: { size: colWidth, type: WidthType.DXA },
      margins: { top: 140, bottom: 100, left: 200, right: 200 },
      children: [
        paragraph(label, { alignment: AlignmentType.CENTER, children: runs(label, { bold: true }), keepNext: true }),
        paragraph(name, { alignment: AlignmentType.CENTER, keepNext: true }),
        paragraph(" ", { alignment: AlignmentType.CENTER, indent: { left: 550, right: 550 }, border: { bottom: { style: BorderStyle.SINGLE, color: "94A3B8", size: 4 } } }),
      ],
    }));
    const borders = Object.fromEntries(["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"].map(key => [key, { style: BorderStyle.NONE }]));
    contents.push(new Table({
      rows: [new TableRow({ children: cells, cantSplit: true })],
      visuallyRightToLeft: true,
      width: { size: 9000, type: WidthType.DXA },
      columnWidths: institution.signers.map(() => colWidth),
      layout: TableLayoutType.FIXED,
      borders,
    }));
  }
  const reissueNoticeText =
    renderOptions?.reissueNoticeAr ||
    (snapshot.reissueMetadata?.predecessorRevoked
      ? `تنبيه إعادة الإصدار: تم إبطال النسخة السابقة${snapshot.reissueMetadata.predecessorVersionNumber ? ` (نسخة ${snapshot.reissueMetadata.predecessorVersionNumber})` : ""} واستبدالها بهذه النسخة المعتمدة.${snapshot.reissueMetadata.reasonAr ? ` (${snapshot.reissueMetadata.reasonAr})` : ""}`
      : "");
  if (reissueNoticeText) {
    contents.push(paragraph(text(reissueNoticeText, 1000), { spacing: { before: 120, after: 120, line: 320 } }));
  }

  if (snapshot.shareReference) {
    const reference = snapshot.shareReference;
    let url: URL;
    try { url = new URL(text(reference.url, 512)); } catch { throw new ReportDocxValidationError("Invalid report share reference"); }
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      (url.search && url.search !== "?mode=supervisor") ||
      !/^\/output\/[A-Za-z0-9_-]{20,128}$/.test(url.pathname)
    ) throw new ReportDocxValidationError("Invalid report share reference");
    const qr = await generateUtf8QrPngBuffer(url.href, 256);
    const label = text(reference.label, 255) || "رابط النسخة المشتركة";
    const digestShort = computeWorkVersionDigest(workingValue, versionNumber).slice(0, 12).toUpperCase();
    contents.push(
      heading(label),
      new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, children: [new ImageRun({ type: "png", data: qr, transformation: { width: 136, height: 136 }, altText: { name: "report-share-qr", title: label } })] }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 120, line: 280 },
        children: [
          new SimpleField(`HYPERLINK "${url.href}"`, url.href),
        ],
      }),
    );
    if (renderOptions?.includeIntegrityNotice !== false) {
      contents.push(
        paragraph(
          `تحقق الأصالة: يرتبط رمز QR بالنسخة الخادمية الثابتة رقم (V${versionNumber}) وبصمتها (${digestShort})، ولا يُصادق على أي نسخة Word معدّلة محليًا بعد التنزيل.`,
          { alignment: AlignmentType.CENTER, spacing: { after: 100, line: 280 }, children: runs(`تحقق الأصالة: يرتبط رمز QR بالنسخة الخادمية الثابتة رقم (V${versionNumber}) وبصمتها (${digestShort})، ولا يُصادق على أي نسخة Word معدّلة محليًا بعد التنزيل.`, { size: 18, color: "475569" }) },
        ),
      );
    }
  }

  const headerParagraphs = confidentialPolicy?.required
    ? [
        paragraph(`«${confidentialPolicy.watermarkText}» · ${runningTitle}`, {
          children: runs(`«${confidentialPolicy.watermarkText}» · ${runningTitle}`, {
            color: "B91C1C",
            bold: true,
            size: 18,
          }),
          spacing: { after: 0, line: 240 },
        }),
      ]
    : [paragraph(runningTitle, { children: runs(runningTitle, { color: "000000", size: 18 }), spacing: { after: 0, line: 240 } })];

  const doc = new Document({ creator: "SERS", lastModifiedBy: "SERS", title, subject: `نسخة التقرير ${versionNumber}`, revision: versionNumber,
    styles: { default: { document: { run: { font, size: 24, sizeComplexScript: 24, language: { value: "ar-SA", bidirectional: "ar-SA" } }, paragraph: { alignment: AlignmentType.START, spacing: { after: 140, line: 360 } } } } },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1100, bottom: 1100, left: 1453, right: 1453, header: 500, footer: 500 } } },
      headers: { default: new Header({ children: headerParagraphs }) },
      footers: { default: new Footer({ children: [paragraph(`نسخة ${versionNumber}`, { alignment: AlignmentType.CENTER, children: [...runs(`نسخة ${versionNumber}   |   صفحة `, { size: 18 }), new TextRun({ children: [PageNumber.CURRENT], font, size: 18 }), ...runs(" من ", { size: 18 }), new TextRun({ children: [PageNumber.TOTAL_PAGES], font, size: 18 })] })] }) },
      children: contents,
    }],
  });
  // Stabilize archive metadata as well as the visible snapshot content. It also
  // prevents concurrent retries from writing byte-distinct copies of one version.
  const packed = await Packer.toBuffer(doc);
  const zip = await JSZip.loadAsync(packed);
  await stabilizeExternalHyperlinkIds(zip);
  await embedReportFonts(zip, font);
  const corePath = "docProps/core.xml";
  const core = await zip.file(corePath)!.async("string");
  zip.file(corePath, core.replace(/(<dcterms:(?:created|modified)[^>]*>)[^<]*(<\/dcterms:(?:created|modified)>)/g, `$1${timestamp.toISOString()}$2`));
  const epoch = new Date("2000-01-01T00:00:00Z");
  for (const item of Object.values(zip.files)) item.date = epoch;
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

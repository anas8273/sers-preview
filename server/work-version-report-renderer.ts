import qrcode from "qrcode-generator";
import { reportFontFamily } from "../shared/report-appearance";
import {
  formatScanStatusAr,
  formatVerificationStatusAr,
  formatWorkAssetRoleAr,
} from "../shared/evidence-readiness";
import {
  formatReportFieldValue,
  isShortGeneralReport,
  normalizeReportDraft,
  projectReportDocument,
  type ReportProjectionAsset,
} from "../shared/report-projection";
import {
  SELF_EVALUATION_INDICATORS,
  type ImprovementActionStatus,
  type SelfEvaluationFrozenSnapshot,
} from "../shared/self-evaluation";
import { reportInstitution } from "../shared/report-appearance";
import type { ModuleRecordFrozenSnapshot } from "../shared/school-modules-contracts";
import { coerceDiagPairSnapshot } from "../shared/m7a-diagnostics-contracts";
import { sanitizeInlinePng } from "./work-version-inline-image";
import { reportFontAssets, reportInstitutionLogos } from "./work-version-report-assets";

type ReportVersionSnapshot = {
  kind?: string; work?: { title?: string };
  reportDraft?: Record<string, unknown>;
  assets?: ReportProjectionAsset[]; capturedAt?: string;
  academicContext?: { yearLabel?: string; termLabel?: string | null };
  shareReference?: { url?: string; label?: string };
};
const THEME_COLORS: Record<string, string> = { classic: "#0f172a", formal: "#134e4a", minimal: "#334155" };

function text(value: unknown, maximum = 40_000) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > maximum) throw new Error("Report text exceeds the PDF export limit");
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").trim();
}
function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}
export function escapeCssString(value: string) {
  return value
    .replace(/[\r\n\u0000-\u001f\u007f]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
}
function normalizeSnapshot(value: unknown) {
  if (!value || typeof value !== "object") throw new Error("WorkVersion snapshot is missing");
  const snapshot = value as ReportVersionSnapshot;
  if (snapshot.kind !== "report") throw new Error("WorkVersion is not a report snapshot");
  if (!snapshot.work || typeof snapshot.work !== "object") throw new Error("Report snapshot work metadata is missing");
  if (!snapshot.reportDraft || typeof snapshot.reportDraft !== "object") throw new Error("Report draft snapshot is missing");
  if (snapshot.assets && (!Array.isArray(snapshot.assets) || snapshot.assets.length > 100)) throw new Error("Too many report evidence entries");
  return snapshot;
}
function normalizeFrozenDraft(value: Record<string, unknown>) {
  return normalizeReportDraft(value);
}
function formatSnapshotDate(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "غير محدد";
  return new Intl.DateTimeFormat("ar-SA", { calendar: "gregory", year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(value));
}

function formatEvidenceVerificationHtml(asset: ReportProjectionAsset) {
  const status = asset.verificationStatus ?? "pending_review";
  const label = formatVerificationStatusAr(status, asset.verifiedByName);
  const parts = [escapeHtml(label)];
  if (asset.verifiedAt) {
    parts.push(`<small>بتاريخ: ${escapeHtml(formatSnapshotDate(asset.verifiedAt))}</small>`);
  }
  if (asset.verificationNote) {
    parts.push(`<small>${escapeHtml(text(asset.verificationNote, 1000))}</small>`);
  }
  return parts.join("<br/>");
}

const ACTION_STATUS_AR: Record<ImprovementActionStatus, string> = {
  planned: "مخطط",
  in_progress: "قيد التنفيذ",
  executed_pending_measure: "منفذ بانتظار القياس البعدي",
  closed: "مغلق باعتماد المراجع",
  extended: "ممدد",
};

function renderSelfEvaluationWorkVersionHtml(snapshot: SelfEvaluationFrozenSnapshot, versionNumber: number) {
  const rawTitle = text(snapshot.work?.title, 255) || "دورة التقويم الذاتي المدرسي";
  const title = escapeHtml(rawTitle);
  const fonts = reportFontAssets("Cairo");
  const printFont = fonts ? "'SERS Cairo'" : "Arial";
  const fontFaces = fonts
    ? Object.entries(fonts).map(([weight, bytes]) => `@font-face { font-family: ${printFont}; src: url(data:font/ttf;base64,${bytes.toString("base64")}) format('truetype'); font-weight: ${weight === "regular" ? 400 : 700}; }`).join("\n")
    : "";
  const date = escapeHtml(formatSnapshotDate(snapshot.capturedAt));
  const year = escapeHtml(text(snapshot.academicContext?.yearLabel, 100)).replace(/[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+/g, range => `<bdo dir="ltr">${range}</bdo>`);
  const term = escapeHtml(text(snapshot.academicContext?.termLabel, 100));
  const summary = snapshot.cycle.summary;
  const meta = snapshot.frameworkMeta;
  const assetById = new Map((snapshot.evidenceAssets ?? []).map(a => [a.id, a]));
  const indicatorByKey = new Map(SELF_EVALUATION_INDICATORS.map(i => [i.key, i]));

  const domainRows = summary.domains.map(d =>
    `<tr><td>${escapeHtml(d.code)}. ${escapeHtml(d.title)}</td><td>${d.ratedCount} / ${d.totalCount}</td><td>${d.averageLevel !== null ? `${d.averageLevel} من 4` : "—"}</td><td>${d.gapCount}</td></tr>`,
  ).join("");

  const ratedEntries = Object.values(snapshot.cycle.assessments)
    .filter(a => a.level !== null && a.rationale.trim().length >= 5)
    .map(a => {
      const ind = indicatorByKey.get(a.indicatorKey);
      const evNames = a.evidenceAssetIds.map(id => assetById.get(id)?.title || `#${id}`).join("، ");
      return `<tr><td>${escapeHtml(ind?.code ?? a.indicatorKey)}</td><td>${escapeHtml(ind?.title ?? a.indicatorKey)}</td><td>${a.level} من 4</td><td>${escapeHtml(text(a.rationale, 3000))}${evNames ? `<br/><small>الشواهد: ${escapeHtml(evNames)}</small>` : ""}</td></tr>`;
    }).join("");

  const actionRows = snapshot.cycle.improvementActions.map(act => {
    const unit = act.unit ? ` ${escapeHtml(act.unit)}` : "";
    const measures = [
      act.baseline !== null && act.baseline !== undefined ? `القبلي: ${act.baseline}${unit}` : "",
      act.target !== null && act.target !== undefined ? `المستهدف: ${act.target}${unit}` : "",
      act.postMeasure !== null && act.postMeasure !== undefined ? `البعدي: ${act.postMeasure}${unit}` : "البعدي: لم يسجل",
    ].filter(Boolean).join(" · ");
    const closure = act.closureApproval
      ? `معتمد من ${escapeHtml(act.closureApproval.approvedByName)} (${escapeHtml(formatSnapshotDate(act.closureApproval.approvedAt))})`
      : "غير مغلق بعد";
    return `<tr><td>${escapeHtml(act.indicatorKey)}</td><td>${escapeHtml(act.goal)}<br/><small>${escapeHtml(act.action)}</small></td><td>${escapeHtml(ACTION_STATUS_AR[act.status] ?? act.status)}</td><td>${measures}</td><td>${closure}</td></tr>`;
  }).join("");

  return `<style>
    ${fontFaces}
    @page { size: A4; margin: 18mm 16mm; @top-right { content: "${escapeCssString(rawTitle.slice(0, 64))}"; font: 9pt ${printFont}; color: #64748b; } @bottom-center { content: "نسخة ${versionNumber} · " counter(page); font: 9pt ${printFont}; color: #64748b; } }
    .work-version-document { font-family: ${printFont}, 'Noto Naskh Arabic', 'DejaVu Sans', sans-serif; direction: rtl; color: #263445; font-size: 11pt; line-height: 1.75; overflow-wrap: anywhere; }
    .work-version-document h1, .work-version-document h2 { color: #134e4a; break-after: avoid; }
    .se-notice { border: 1px solid #f59e0b; background: #fffbeb; padding: 4mm; border-radius: 2mm; margin: 5mm 0; font-size: 10pt; }
    .work-version-document table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 10pt; margin: 4mm 0 8mm; }
    .work-version-document th, .work-version-document td { border: 1px solid #d9d9d9; padding: 2mm 2.5mm; text-align: right; vertical-align: top; }
    .work-version-document th { background: #eaf1f8; font-weight: bold; }
    .work-version-document tr { break-inside: avoid; }
  </style><article class="work-version-document" dir="rtl"><header class="report-cover"><p><strong>${escapeHtml(meta.titleAr)}</strong></p><h1>${title}</h1><p>نسخة ${versionNumber} · ${date}</p>${year ? `<p>العام الدراسي <bdi>${year}</bdi></p>` : ""}${term ? `<p>${term}</p>` : ""}</header><aside class="se-notice"><strong>حالة الإطار المرجعي: ${escapeHtml(meta.status)} (إصدار ${escapeHtml(meta.version)})</strong><p>${escapeHtml(meta.sourceNoteAr)}</p></aside><section class="report-section"><h2>ملخص تغطية التقويم الذاتي</h2><table><tbody><tr><th>نسبة تغطية المؤشرات المنطبقة</th><td>${summary.ratedIndicators} / ${summary.totalIndicators} (${summary.completionPercent}%)</td></tr><tr><th>نسبة الجاهزية الكلية</th><td>غير محتسبة (يلزم استكمال المؤشرات واعتماد الإطار المرجعي)</td></tr><tr><th>متوسط المؤشرات المقيّمة</th><td>${summary.ratedAverageLevel !== null ? `${summary.ratedAverageLevel} من 4` : "—"}</td></tr><tr><th>فجوات الأولوية (مستوى 1 أو 2)</th><td>${summary.gapIndicatorKeys.length} (غير مغطاة: ${summary.uncoveredGapIndicatorKeys.length})</td></tr></tbody></table>${snapshot.cycle.executiveSummary ? `<p>${escapeHtml(text(snapshot.cycle.executiveSummary, 4000))}</p>` : ""}</section><section class="report-section"><h2>ملخص المجالات</h2><table><thead><tr><th>المجال</th><th>المقيّم / الكلي</th><th>المتوسط</th><th>الفجوات</th></tr></thead><tbody>${domainRows}</tbody></table></section>${ratedEntries ? `<section class="report-section"><h2>المؤشرات المقيّمة</h2><table><thead><tr><th>الرمز</th><th>المؤشر</th><th>التقدير</th><th>المبرر والشواهد</th></tr></thead><tbody>${ratedEntries}</tbody></table></section>` : ""}${actionRows ? `<section class="report-section"><h2>خطة التحسين والقياس البعدي</h2><table><thead><tr><th>المؤشر</th><th>الهدف والإجراء</th><th>الحالة</th><th>القياس</th><th>اعتماد الإغلاق</th></tr></thead><tbody>${actionRows}</tbody></table></section>` : ""}</article>`;
}

function renderModuleRecordWorkVersionHtml(snapshot: ModuleRecordFrozenSnapshot, versionNumber: number) {
  const rawTitle = text(snapshot.work?.title, 255) || text(snapshot.moduleTitleAr, 255) || "سجل مدرسي";
  const title = escapeHtml(rawTitle);
  const moduleLabel = escapeHtml(text(snapshot.moduleTitleAr, 255) || text(snapshot.moduleCode, 64));
  const fonts = reportFontAssets("Cairo");
  const printFont = fonts ? "'SERS Cairo'" : "Arial";
  const fontFaces = fonts
    ? Object.entries(fonts).map(([weight, bytes]) => `@font-face { font-family: ${printFont}; src: url(data:font/ttf;base64,${bytes.toString("base64")}) format('truetype'); font-weight: ${weight === "regular" ? 400 : 700}; }`).join("\n")
    : "";
  const institution = reportInstitution(snapshot.reportIdentity);
  const logos = reportInstitutionLogos(institution)
    .map(logo => `<img src="data:image/png;base64,${logo.bytes.toString("base64")}" width="${logo.width}" height="${logo.height}" alt="${logo.alt}"/>`)
    .join("");
  const runningHeader = (institution.schoolName || rawTitle).replace(/\s+/g, " ").trim().slice(0, 64);
  const date = escapeHtml(formatSnapshotDate(snapshot.capturedAt));
  const year = escapeHtml(text(snapshot.academicContext?.yearLabel, 100)).replace(/[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+/g, range => `<bdo dir="ltr">${range}</bdo>`);
  const term = escapeHtml(text(snapshot.academicContext?.termLabel, 100));

  const noticesHtml = (snapshot.notices ?? []).length
    ? `<aside class="se-notice">${snapshot.notices!.map(n => `<p>${escapeHtml(text(n, 1000))}</p>`).join("")}</aside>`
    : "";

  const denominatorHtml = snapshot.denominatorSummary
    ? `<section class="report-section"><h2>${escapeHtml(text(snapshot.denominatorSummary.label, 255))}</h2><table><tbody><tr><th>البسط / المقام</th><td>${escapeHtml(text(snapshot.denominatorSummary.badge, 128))}</td><th>النسبة</th><td>${snapshot.denominatorSummary.percent !== null ? `${snapshot.denominatorSummary.percent}%` : "غير محسوبة"}</td></tr></tbody></table></section>`
    : "";

  const sectionsHtml = (snapshot.sections ?? []).map(sec => {
    const paragraphs = (sec.paragraphs ?? []).map(p => `<p>${escapeHtml(text(p, 10_000))}</p>`).join("");
    const items = (sec.items ?? []).length
      ? `<ul>${sec.items!.map(it => `<li>${escapeHtml(text(it, 2000))}</li>`).join("")}</ul>`
      : "";
    return `<section class="report-section"><h2>${escapeHtml(text(sec.title, 255))}</h2>${paragraphs}${items}</section>`;
  }).join("");

  const tablesHtml = (snapshot.tables ?? []).map(tbl => {
    const ths = tbl.headers.map(h => `<th>${escapeHtml(text(h, 255))}</th>`).join("");
    const trs = tbl.rows.map(row => `<tr>${row.map(c => `<td>${escapeHtml(text(c, 4000)) || "—"}</td>`).join("")}</tr>`).join("");
    return `<section class="report-section"><h2>${escapeHtml(text(tbl.title, 255))}</h2><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></section>`;
  }).join("");

  const signaturesHtml = institution.signers.length
    ? `<section class="report-section report-signatures" aria-label="التوقيعات">${institution.signers.map(({ label, name }) => `<div><strong>${escapeHtml(label)}</strong><p>${escapeHtml(name)}</p><span></span></div>`).join("")}</section>`
    : "";

  let shareHtml = "";
  if (snapshot.shareReference) {
    const reference = snapshot.shareReference;
    let url: URL;
    try { url = new URL(text(reference.url, 512)); } catch { throw new Error("Invalid report share reference"); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !/^\/output\/[A-Za-z0-9_-]{20,128}$/.test(url.pathname)) throw new Error("Invalid report share reference");
    const code = qrcode(0, "M"); code.addData(url.href, "Byte"); code.make();
    shareHtml = `<section class="report-section report-share"><h2>${escapeHtml(text(reference.label, 255) || "رابط النسخة المشتركة")}</h2><div class="report-qr">${code.createSvgTag({ cellSize: 4, margin: 16, scalable: true })}</div><p dir="ltr">${escapeHtml(url.href)}</p></section>`;
  }

  return `<style>
    ${fontFaces}
    @page { size: A4; margin: 18mm 16mm; @top-right { content: "${escapeCssString(runningHeader)}"; font: 9pt ${printFont}; color: #64748b; } @bottom-center { content: "نسخة ${versionNumber} · " counter(page); font: 9pt ${printFont}; color: #64748b; } }
    .work-version-document { font-family: ${printFont}, 'Noto Naskh Arabic', 'DejaVu Sans', sans-serif; direction: rtl; color: #263445; font-size: 11pt; line-height: 1.75; overflow-wrap: anywhere; }
    .work-version-document h1, .work-version-document h2 { color: #134e4a; break-after: avoid; }
    .se-notice { border: 1px solid #f59e0b; background: #fffbeb; padding: 4mm; border-radius: 2mm; margin: 5mm 0; font-size: 10pt; }
    .work-version-document table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 10pt; margin: 4mm 0 8mm; }
    .work-version-document th, .work-version-document td { border: 1px solid #d9d9d9; padding: 2mm 2.5mm; text-align: right; vertical-align: top; }
    .work-version-document th { background: #eaf1f8; font-weight: bold; }
    .work-version-document tr, .report-share { break-inside: avoid; }
    .report-cover-logos { display: flex; align-items: center; justify-content: center; gap: 12mm; margin-bottom: 5mm; }
    .report-cover-logos img { max-width: 35mm; max-height: 24mm; }
    .report-signatures { display: flex; gap: 14mm; text-align: center; break-inside: avoid; border-top: 1px solid #d9d9d9; padding-top: 5mm; }
    .report-signatures div { flex: 1; min-width: 0; }
    .report-signatures span { display: block; width: 65%; margin: auto; border-bottom: 1px solid #94a3b8; }
    .report-share { display: grid; grid-template-columns: 36mm minmax(0, 1fr); column-gap: 6mm; align-items: center; }
    .report-qr { grid-column: 1; grid-row: 1 / 3; width: 36mm; height: 36mm; }
    .report-qr svg { width: 100%; height: 100%; }
  </style><article class="work-version-document" dir="rtl"><header class="report-cover">${logos ? `<div class="report-cover-logos">${logos}</div>` : ""}${institution.schoolName ? `<p><strong>${escapeHtml(institution.schoolName)}</strong></p>` : ""}<p>${moduleLabel}</p><h1>${title}</h1><p>نسخة ${versionNumber} · ${date}</p>${year ? `<p>العام الدراسي <bdi>${year}</bdi></p>` : ""}${term ? `<p>${term}</p>` : ""}</header>${noticesHtml}${denominatorHtml}${sectionsHtml}${tablesHtml}${signaturesHtml}${shareHtml}</article>`;
}

/** A flowing print document: page fragmentation belongs to Chromium, not a fixed
 * height overflow-hidden frame. All content is frozen text or bounded inline PNG;
 * source URLs and storage keys are never fetched or included. */
export function renderReportWorkVersionHtml(snapshotValue: unknown, versionNumber: number) {
  if (!Number.isSafeInteger(versionNumber) || versionNumber < 1) throw new Error("Invalid version number");
  if (snapshotValue && typeof snapshotValue === "object" && (snapshotValue as { kind?: unknown }).kind === "self_evaluation") {
    return renderSelfEvaluationWorkVersionHtml(snapshotValue as SelfEvaluationFrozenSnapshot, versionNumber);
  }
  if (snapshotValue && typeof snapshotValue === "object" && (snapshotValue as { kind?: unknown }).kind === "module_record") {
    return renderModuleRecordWorkVersionHtml(snapshotValue as ModuleRecordFrozenSnapshot, versionNumber);
  }
  const coercedDiagPair = coerceDiagPairSnapshot(snapshotValue);
  if (coercedDiagPair) {
    return renderModuleRecordWorkVersionHtml(coercedDiagPair, versionNumber);
  }
  const snapshot = normalizeSnapshot(snapshotValue), draft = normalizeFrozenDraft(snapshot.reportDraft!);
  const model = projectReportDocument({ reportDraft: draft, assets: snapshot.assets });
  const rawTitle = text(snapshot.work!.title, 255) || "تقرير بدون عنوان";
  const title = escapeHtml(rawTitle);
  const templateLabel = escapeHtml(model.template.label);
  const color = THEME_COLORS[draft.themeId] || THEME_COLORS.classic;
  const font = reportFontFamily(draft.fontFamily);
  const fonts = reportFontAssets(font);
  const printFont = fonts ? `'SERS ${font}'` : "Arial";
  const fontFaces = fonts
    ? Object.entries(fonts).map(([weight, bytes]) => `@font-face { font-family: ${printFont}; src: url(data:font/ttf;base64,${bytes.toString("base64")}) format('truetype'); font-weight: ${weight === "regular" ? 400 : 700}; }`).join("\n")
    : "";
  const institution = model.identity;
  const logos = reportInstitutionLogos(institution)
    .map(logo => `<img src="data:image/png;base64,${logo.bytes.toString("base64")}" width="${logo.width}" height="${logo.height}" alt="${logo.alt}"/>`)
    .join("");
  const runningHeader = (institution.schoolName || rawTitle).replace(/\s+/g, " ").trim().slice(0, 64);
  const date = escapeHtml(formatSnapshotDate(snapshot.capturedAt || (snapshot.reportDraft?.updatedAt as string | undefined)));
  // Arabic-Indic digits have bidi class AN: an LTR isolate alone still reverses
  // the two sides of a range. Override only the numeric range, never Arabic text.
  const year = escapeHtml(text(snapshot.academicContext?.yearLabel, 100)).replace(/[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+/g, range => `<bdo dir="ltr">${range}</bdo>`);
  const term = escapeHtml(text(snapshot.academicContext?.termLabel, 100));
  let totalText = 0;
  const sections = model.fields.map(field => {
    const value = formatReportFieldValue(field.value); totalText += value.length;
    if (totalText > 180_000) throw new Error("Report text exceeds the PDF export limit");
    return `<section class="report-section"><h2>${escapeHtml(field.label)}</h2>${value.split(/\r?\n/).map(line => `<p>${escapeHtml(line) || "&nbsp;"}</p>`).join("")}</section>`;
  });
  if (!sections.length) sections.push('<section class="report-section"><h2>لا يوجد محتوى نصي مثبت في هذه النسخة</h2></section>');
  const selected = model.evidence;
  if (selected.length) {
    const rows = selected.map((asset, index) => {
      const roleLabel = formatWorkAssetRoleAr(asset.role);
      const observedLabel = asset.observedAt ? `<br/><small>تاريخ التنفيذ: ${escapeHtml(formatSnapshotDate(asset.observedAt))}</small>` : "";
      const scanLabel = formatScanStatusAr(asset.scanStatus ?? (asset.kind === "file" ? "pending" : "not_applicable"), asset.kind);
      return `<tr><td>${index + 1}. ${escapeHtml(text(asset.title, 255) || "شاهد")}<br/><small>${escapeHtml(roleLabel)}</small></td><td>${escapeHtml(text(asset.caption, 4000)) || "—"}${observedLabel}</td><td>${escapeHtml(scanLabel)}</td><td>${formatEvidenceVerificationHtml(asset)}</td></tr>`;
    });
    // Keep the last two ordinary rows together if the table crosses a page.
    const precedingRows = rows.length > 2 ? `<tbody>${rows.slice(0, -2).join("")}</tbody>` : "";
    sections.push(`<section class="report-section report-page-start"><h2>الشواهد المستخدمة</h2><table><thead><tr><th>الشاهد والدور</th><th>الوصف وتاريخ الملاحظة</th><th>الفحص التقني</th><th>التحقق البشري</th></tr></thead>${precedingRows}<tbody class="report-table-end">${rows.slice(-2).join("")}</tbody></table></section>`);
    const images: string[] = [];
    for (const asset of selected) {
      // projectReportDocument rejects a selected raw preview. A selected
      // evidence item without a preview is intentionally label-only.
      const frozenPreview = asset.frozen?.preview;
      if (!frozenPreview) continue;
      if (images.length >= 4 || frozenPreview.mimeType !== "image/png" || typeof frozenPreview.dataBase64 !== "string") throw new Error("Unsupported report preview");
      const preview = sanitizeInlinePng(frozenPreview.dataBase64);
      images.push(`<figure><figcaption>${escapeHtml(text(asset.title, 255) || "صورة الشاهد")}</figcaption><img src="data:image/png;base64,${preview.bytes.toString("base64")}" width="${preview.width}" height="${preview.height}" alt="${escapeHtml(text(asset.title, 255))}"/></figure>`);
    }
    if (images.length) sections.push(`<section class="report-section report-previews"><h2>صور الشواهد</h2>${images.join("")}</section>`);
  }
  if (institution.signers.length) {
    sections.push(`<section class="report-section report-signatures" aria-label="التوقيعات">${institution.signers.map(({ label, name }) => `<div><strong>${label}</strong><p>${escapeHtml(name)}</p><span></span></div>`).join("")}</section>`);
  }
  if (snapshot.shareReference) {
    const reference = snapshot.shareReference;
    let url: URL;
    try { url = new URL(text(reference.url, 512)); } catch { throw new Error("Invalid report share reference"); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !/^\/output\/[A-Za-z0-9_-]{20,128}$/.test(url.pathname)) throw new Error("Invalid report share reference");
    const code = qrcode(0, "M"); code.addData(url.href, "Byte"); code.make();
    sections.push(`<section class="report-section report-share"><h2>${escapeHtml(text(reference.label, 255) || "رابط النسخة المشتركة")}</h2><div class="report-qr">${code.createSvgTag({ cellSize: 4, margin: 16, scalable: true })}</div><p dir="ltr">${escapeHtml(url.href)}</p></section>`);
  }
  return `<style>
    ${fontFaces}
    @page { size: A4; margin: 18mm 16mm; @top-right { content: "${escapeCssString(runningHeader)}"; font: 9pt ${printFont}; color: #64748b; } @bottom-center { content: "نسخة ${versionNumber} · " counter(page); font: 9pt ${printFont}; color: #64748b; } }
    body { width: auto; min-height: 0; }
    .work-version-document { font-family: ${printFont}, 'Noto Naskh Arabic', 'DejaVu Sans', sans-serif; direction: rtl; color: #263445; font-size: 12pt; line-height: 1.8; overflow-wrap: break-word; }
    .work-version-document h1, .work-version-document h2 { font-family: inherit; color: ${color}; break-after: avoid; }
    .work-version-document h1 { font-size: 24pt; line-height: 1.65; margin: 12mm 0; }
    .work-version-document h2 { font-size: 18pt; line-height: 1.5; margin: 0 0 8mm; }
    .work-version-document p { margin: 0 0 5mm; orphans: 3; widows: 3; }
    .report-cover { min-height: 250mm; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
    .report-cover + .report-section, .report-page-start { break-before: page; }
    .short-report .report-cover { min-height: 0; margin-bottom: 4mm; }
    .short-report .report-cover h1 { margin: 2mm 0; font-size: 20pt; }
    .short-report .report-cover p { margin-bottom: 1mm; }
    .short-report .report-cover + .report-section, .short-report .report-page-start { break-before: auto; }
    .short-report .report-section { margin-top: 4mm; }
    .short-report h2 { margin-bottom: 3mm; }
    .report-section + .report-section:not(.report-page-start) { margin-top: 8mm; }
    .work-version-document table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 11pt; }
    .work-version-document thead { display: table-header-group; }
    .work-version-document th, .work-version-document td { border: 1px solid #d9d9d9; padding: 2mm 3mm; line-height: 1.55; vertical-align: middle; text-align: right; }
    .work-version-document th:first-child { width: 28%; }
    .work-version-document th:nth-child(2) { width: 38%; }
    .work-version-document th:nth-child(3) { width: 16%; }
    .work-version-document th:nth-child(4) { width: 18%; }
    .work-version-document th { background: #eaf1f8; color: #000; font-weight: bold; }
    .work-version-document tr, .report-table-end, .report-share { break-inside: avoid; }
    .work-version-document figure { margin: 0 0 8mm; break-inside: avoid; text-align: center; }
    .work-version-document figcaption { text-align: right; font-weight: bold; margin-bottom: 4mm; }
    .work-version-document img { width: auto; height: auto; max-width: 100%; max-height: 180mm; object-fit: contain; }
    .report-cover-logos { display: flex; align-items: center; justify-content: center; gap: 12mm; margin-bottom: 7mm; }
    .report-cover-logos img { max-width: 35mm; max-height: 24mm; }
    .report-moe-bar { width: 100%; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 6mm; border-bottom: 2px solid ${color}; padding-bottom: 4mm; margin-bottom: 6mm; text-align: right; }
    .report-moe-right { font-size: 9.5pt; line-height: 1.5; font-weight: bold; color: ${color}; }
    .report-moe-center { display: flex; align-items: center; justify-content: center; gap: 6mm; }
    .report-moe-center img { max-width: 32mm; max-height: 22mm; }
    .report-moe-left { text-align: left; font-size: 9pt; line-height: 1.5; color: #475569; }
    .report-signatures { display: flex; gap: 14mm; text-align: center; break-inside: avoid; border-top: 1px solid #d9d9d9; padding-top: 5mm; }
    .report-signatures div { flex: 1; min-width: 0; }
    .report-signatures p { margin: 2mm 0 6mm; }
    .report-signatures span { display: block; width: 65%; margin: auto; border-bottom: 1px solid #94a3b8; }
    .report-share { display: grid; grid-template-columns: 36mm minmax(0, 1fr); column-gap: 6mm; align-items: center; }
    .report-share h2 { grid-column: 2; grid-row: 1; align-self: end; margin-bottom: 2mm; }
    .report-qr { grid-column: 1; grid-row: 1 / 3; width: 36mm; height: 36mm; }
    .report-qr svg { width: 100%; height: 100%; }
    .report-share p { grid-column: 2; grid-row: 2; align-self: start; margin: 0; text-align: right; font-size: 9pt; }
  </style><article class="work-version-document${isShortGeneralReport(model) ? " short-report" : ""}" dir="rtl"><header class="report-cover"><div class="report-moe-bar"><div class="report-moe-right"><div>المملكة العربية السعودية</div><div>وزارة التعليم</div>${institution.schoolName ? `<div>${escapeHtml(institution.schoolName)}</div>` : ""}</div><div class="report-moe-center">${logos}</div><div class="report-moe-left"><div>نسخة ${versionNumber}</div><div>${date}</div>${year ? `<div>العام الدراسي <bdi>${year}</bdi></div>` : ""}${term ? `<div>${term}</div>` : ""}</div></div><p>${templateLabel}</p><h1>${title}</h1></header>${sections.join("")}</article>`;
}

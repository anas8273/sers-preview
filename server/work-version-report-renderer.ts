import { createHash } from "node:crypto";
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
import {
  renderExecutivePortfolioHtml,
  type ExecutivePortfolioDocumentInput,
} from "./portfolio-document-renderer";

export const REPORT_LAYOUT_MASTERS = [
  "official-moe-card",
  "narrative-executive",
  "portfolio-grid",
  "low-ink-print",
  "upgrade-formal-frame",
] as const;

export type ReportLayoutMasterId = (typeof REPORT_LAYOUT_MASTERS)[number];

export interface ReportRenderOptions {
  layoutMaster?: ReportLayoutMasterId;
  audience?: "owner" | "recipient";
  excludedAssetIds?: number[];
  redactMarkers?: string[];
  includeToc?: boolean;
  includeIntegrityNotice?: boolean;
  reissueNoticeAr?: string;
  certificateMode?: boolean;
  certificateStatus?: "draft" | "issued";
}

function isValidOutputShareUrl(rawUrl: string): URL | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return null;
    if (!/^\/output\/[A-Za-z0-9_-]{20,128}$/.test(url.pathname)) return null;
    if (url.search && url.search !== "?mode=supervisor") return null;
    return url;
  } catch {
    return null;
  }
}

type ReportVersionSnapshot = {
  kind?: string;
  work?: { id?: number; title?: string };
  reportDraft?: Record<string, unknown>;
  assets?: ReportProjectionAsset[];
  capturedAt?: string;
  academicContext?: { yearLabel?: string; termLabel?: string | null };
  shareReference?: { url?: string; label?: string };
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

const PRIVATE_SNAPSHOT_KEY_RE =
  /(?:private|internal|secret|answerKey|teacherKey|reviewerNote|reviewerPrivate|excluded|storageKey|externalUrl|ownerEmail|ownerPhone|ownerUserId|comment|footnote|docProps|ownerMetadata)/i;

const PROMOTIONAL_LINK_OR_SALES_QR_RE =
  /(?:https?:\/\/(?:www\.|m\.)?(?:wa\.me|api\.whatsapp\.com|t\.me|telegram\.me|salla\.sa|zid\.sa|bit\.ly|linktr\.ee|instagram\.com|tiktok\.com|youtube\.com|youtu\.be|snapchat\.com|x\.com|twitter\.com)(?:\/[^\s"'<>)]*)?|\b(?:www\.|m\.)?(?:wa\.me|t\.me|telegram\.me|salla\.sa|zid\.sa|bit\.ly|linktr\.ee|instagram\.com|tiktok\.com|youtube\.com|youtu\.be|snapchat\.com|x\.com|twitter\.com)\/[^\s"'<>)]*|(?<![A-Za-z0-9٠-٩/_-])(?:(?:\+|00)(?:966|٩٦٦)[\s.\-]?|(?:0|٠)[\s.\-]?)(?:5|٥)[\s.\-]?[0-9٠-٩](?:[\s.\-]?[0-9٠-٩]){7}(?![A-Za-z0-9٠-٩/_-])|للطلب\s+الملف\s+اضغط\s+على\s+الباركود|للطلب\s+اضغط\s+على\s+الباركود)/gi;

/**
 * Strips promotional WhatsApp/Telegram/social links (`wa.me`, `t.me`, `instagram.com`,
 * `tiktok.com`, `youtube.com`, `youtu.be`, `snapchat.com`, `x.com`, `twitter.com`),
 * spaced/compact Saudi mobile phone numbers (`05x xxx xxxx` / `+966 5x xxx xxxx`), and
 * commercial cover sales-QR prompts inherited from third-party specimens (P0.1 REF03/REF06/REF07 -> A32/A33/V10).
 */
export function stripPromotionalLinksAndSalesQr(value: string): string {
  if (!value) return value;
  return value.replace(PROMOTIONAL_LINK_OR_SALES_QR_RE, "").replace(/[ \t]{2,}/g, " ").trim();
}

function stripMarkersFromText(value: string, markers: readonly string[]): string {
  if (!value) return value;
  let result = stripPromotionalLinksAndSalesQr(value);
  for (const marker of markers) {
    if (!marker) continue;
    result = result.split(marker).join("");
  }
  return result.trim();
}

/**
 * Deterministic SHA-256 content digest for immutable server WorkVersion verification (V11).
 */
export function computeWorkVersionDigest(snapshotValue: unknown, versionNumber: number): string {
  const payload = JSON.stringify({ versionNumber, snapshot: snapshotValue ?? null });
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Generation-time V10 redaction: removes private fields, private reviewer notes,
 * teacher answer keys, excluded evidence assets, and explicit redacted markers
 * BEFORE HTML/PDF/DOCX rendering so zero private bytes enter recipient outputs.
 */
export function redactReportSnapshotForRecipient(
  snapshotValue: unknown,
  options?: { excludedAssetIds?: readonly number[]; redactMarkers?: readonly string[] },
): unknown {
  if (!snapshotValue || typeof snapshotValue !== "object") return snapshotValue;
  const raw = structuredClone(snapshotValue) as Record<string, unknown>;
  const snapshotRedaction =
    raw.redaction && typeof raw.redaction === "object"
      ? (raw.redaction as { excludedAssetIds?: unknown; redactMarkers?: unknown })
      : undefined;

  const excludedSet = new Set<number>([
    ...(options?.excludedAssetIds ?? []),
    ...(Array.isArray(snapshotRedaction?.excludedAssetIds)
      ? snapshotRedaction.excludedAssetIds.filter((id): id is number => typeof id === "number")
      : []),
  ]);
  const markers = [
    ...(options?.redactMarkers ?? []),
    ...(Array.isArray(snapshotRedaction?.redactMarkers)
      ? snapshotRedaction.redactMarkers.filter((m): m is string => typeof m === "string" && m.length > 0)
      : []),
  ];

  // Strip top-level private properties
  for (const key of Object.keys(raw)) {
    if (PRIVATE_SNAPSHOT_KEY_RE.test(key)) {
      delete raw[key];
    }
  }
  delete raw.redaction;

  if (raw.work && typeof raw.work === "object") {
    const workObj = raw.work as Record<string, unknown>;
    if (typeof workObj.title === "string") {
      workObj.title = stripMarkersFromText(workObj.title, markers);
    }
    for (const key of Object.keys(workObj)) {
      if (PRIVATE_SNAPSHOT_KEY_RE.test(key)) delete workObj[key];
    }
  }

  if (raw.reportDraft && typeof raw.reportDraft === "object") {
    const draft = raw.reportDraft as Record<string, unknown>;
    for (const key of Object.keys(draft)) {
      if (PRIVATE_SNAPSHOT_KEY_RE.test(key)) delete draft[key];
    }
    if (draft.fields && typeof draft.fields === "object") {
      const fields = draft.fields as Record<string, unknown>;
      for (const [fk, fv] of Object.entries(fields)) {
        if (PRIVATE_SNAPSHOT_KEY_RE.test(fk)) {
          delete fields[fk];
          continue;
        }
        if (typeof fv === "string") {
          fields[fk] = stripMarkersFromText(fv, markers);
        } else if (Array.isArray(fv)) {
          fields[fk] = fv.map(item =>
            typeof item === "string" ? stripMarkersFromText(item, markers) : item,
          );
        }
      }
    }
    if (draft.reportIdentity && typeof draft.reportIdentity === "object") {
      const idObj = draft.reportIdentity as Record<string, unknown>;
      for (const [ik, iv] of Object.entries(idObj)) {
        if (PRIVATE_SNAPSHOT_KEY_RE.test(ik)) {
          delete idObj[ik];
          continue;
        }
        if (typeof iv === "string" && ik !== "schoolLogo") {
          idObj[ik] = stripMarkersFromText(iv, markers);
        }
      }
    }
    if (Array.isArray(draft.fieldDefinitions)) {
      draft.fieldDefinitions = draft.fieldDefinitions.filter(
        def =>
          def &&
          typeof def === "object" &&
          !PRIVATE_SNAPSHOT_KEY_RE.test(String((def as { key?: unknown }).key ?? "")),
      );
    }
    if (Array.isArray(draft.evidenceAssetIds)) {
      draft.evidenceAssetIds = draft.evidenceAssetIds.filter(
        id => typeof id === "number" && !excludedSet.has(id),
      );
    }
  }

  if (Array.isArray(raw.assets)) {
    const keptIds = new Set<number>();
    raw.assets = raw.assets
      .filter(asset => {
        if (!asset || typeof asset !== "object") return false;
        const a = asset as Record<string, unknown>;
        if (typeof a.id === "number" && excludedSet.has(a.id)) return false;
        if (a.excludedFromShare === true || a.isPrivate === true || a.visibility === "private") {
          return false;
        }
        if (typeof a.id === "number") keptIds.add(a.id);
        return true;
      })
      .map(asset => {
        const a = asset as Record<string, unknown>;
        for (const key of Object.keys(a)) {
          if (PRIVATE_SNAPSHOT_KEY_RE.test(key)) delete a[key];
        }
        // Strip verificationNote in recipient copy if it contains private reviewer notes
        if (typeof a.verificationNote === "string") {
          if (markers.some(m => (a.verificationNote as string).includes(m))) {
            delete a.verificationNote;
          } else {
            a.verificationNote = stripMarkersFromText(a.verificationNote, markers);
          }
        }
        if (typeof a.title === "string") a.title = stripMarkersFromText(a.title, markers);
        if (typeof a.caption === "string") a.caption = stripMarkersFromText(a.caption, markers);
        if (typeof a.altText === "string") a.altText = stripMarkersFromText(a.altText, markers);
        return a;
      });
    if (raw.reportDraft && typeof raw.reportDraft === "object") {
      const draft = raw.reportDraft as Record<string, unknown>;
      if (Array.isArray(draft.evidenceAssetIds)) {
        draft.evidenceAssetIds = draft.evidenceAssetIds.filter(
          id => typeof id === "number" && keptIds.has(id),
        );
      }
    }
  }

  return raw;
}

/**
 * Isolates mixed LTR filenames, numeric ratios, percentages, and dates inside Arabic RTL HTML
 * without altering ordinary Arabic text or HTML entities.
 */
export function isolateArabicBidiHtml(escapedText: string): string {
  if (!escapedText) return escapedText;
  return escapedText.replace(
    /([A-Za-z][A-Za-z0-9._-]+\.[A-Za-z0-9]{1,8}|[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+|[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+|[0-9٠-٩۰-۹]+(?:\.[0-9٠-٩۰-۹]+)?%)/g,
    token => {
      if (/^[0-9٠-٩۰-۹]+(?:[-–—/][0-9٠-٩۰-۹]+)+$/.test(token)) {
        return `<bdo dir="ltr">${token}</bdo>`;
      }
      return `<bdi dir="ltr">${token}</bdi>`;
    },
  );
}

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
    const url = isValidOutputShareUrl(text(reference.url, 512));
    if (!url) throw new Error("Invalid report share reference");
    const code = qrcode(0, "M"); code.addData(url.href, "Byte"); code.make();
    shareHtml = `<section class="report-section report-share"><h2>${escapeHtml(text(reference.label, 255) || "رابط النسخة المشتركة")}</h2><div class="report-qr">${code.createSvgTag({ cellSize: 4, margin: 16, scalable: true })}</div><p dir="ltr"><a class="report-share-link" href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url.href)}</a></p></section>`;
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

/**
 * Renders a standalone single-page balanced Certificate (F06 + A47):
 * - Strictly single-page layout (zero multi-page report cover or trailing blank page).
 * - Explicit separation between editable draft (`certificateStatus: "draft"`) and issued certificate (`"issued"`).
 * - QR code + clickable verification URL on the SAME single page when issued.
 */
export function renderStandaloneCertificateHtml(
  snapshotValue: unknown,
  versionNumber: number,
  renderOptions?: ReportRenderOptions,
): string {
  const rawMod = snapshotValue && typeof snapshotValue === "object"
    ? (snapshotValue as Partial<ModuleRecordFrozenSnapshot>)
    : undefined;
  const isModuleCert = rawMod?.kind === "module_record" && rawMod.moduleCode === "CERT-BATCH";
  const snapshot = isModuleCert
    ? (snapshotValue as ReportVersionSnapshot)
    : normalizeSnapshot(snapshotValue);
  const draft = isModuleCert ? undefined : normalizeFrozenDraft(snapshot.reportDraft!);
  const model = isModuleCert ? undefined : projectReportDocument({ reportDraft: draft!, assets: snapshot.assets });
  const rawTitle = text(snapshot.work?.title, 255) || (isModuleCert ? rawMod?.moduleTitleAr : undefined) || "شهادة شكر وتقدير";
  const title = escapeHtml(rawTitle);
  const certificateStatus: "draft" | "issued" =
    renderOptions?.certificateStatus ??
    ((snapshot.reportDraft as { certificateStatus?: unknown } | undefined)?.certificateStatus === "draft"
      ? "draft"
      : "issued");
  const isDraft = certificateStatus === "draft";
  const font = reportFontFamily(draft?.fontFamily);
  const fonts = reportFontAssets(font);
  const printFont = fonts ? `'SERS ${font}'` : "Arial";
  const fontFaces = fonts
    ? Object.entries(fonts)
        .map(
          ([weight, bytes]) =>
            `@font-face { font-family: ${printFont}; src: url(data:font/ttf;base64,${bytes.toString("base64")}) format('truetype'); font-weight: ${weight === "regular" ? 400 : 700}; }`,
        )
        .join("\n")
    : "";
  const institution = model
    ? model.identity
    : reportInstitution(rawMod?.reportIdentity as Parameters<typeof reportInstitution>[0]);
  const date = escapeHtml(formatSnapshotDate(snapshot.capturedAt || (snapshot.reportDraft?.updatedAt as string | undefined)));
  const bodyText = isModuleCert
    ? (rawMod?.sections ?? [])
        .flatMap(sec => [...(sec.paragraphs ?? []), ...(sec.items ?? [])])
        .map(v => text(v, 1000))
        .filter(Boolean)
        .join(" — ")
    : model!.fields
        .map(f => formatReportFieldValue(f.value))
        .filter(Boolean)
        .join(" — ");

  const reissueNoticeText =
    renderOptions?.reissueNoticeAr ||
    (snapshot.reissueMetadata?.predecessorRevoked
      ? `تنبيه إعادة الإصدار: تم إبطال النسخة السابقة${snapshot.reissueMetadata.predecessorVersionNumber ? ` (نسخة ${snapshot.reissueMetadata.predecessorVersionNumber})` : ""} واستبدالها بهذه النسخة المعتمدة.${snapshot.reissueMetadata.reasonAr ? ` (${snapshot.reissueMetadata.reasonAr})` : ""}`
      : "");

  const digestShort = computeWorkVersionDigest(snapshotValue, versionNumber).slice(0, 12).toUpperCase();
  let qrFooterHtml = "";
  if (!isDraft && snapshot.shareReference?.url) {
    const url = isValidOutputShareUrl(text(snapshot.shareReference.url, 512));
    if (!url) throw new Error("Invalid report share reference");
    const code = qrcode(0, "M");
    code.addData(url.href, "Byte");
    code.make();
    const label = escapeHtml(text(snapshot.shareReference.label, 255) || "رمز التحقق المعتمد");
    qrFooterHtml = `<div class="cert-verify" data-testid="certificate-inline-qr">
      <div class="cert-qr">${code.createSvgTag({ cellSize: 3, margin: 8, scalable: true })}</div>
      <div class="cert-verify-meta">
        <strong>${label} (V${versionNumber} · ${digestShort})</strong>
        <a class="report-share-link" href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer" dir="ltr">${escapeHtml(url.href)}</a>
        <small>تحقق الأصالة: يرتبط رمز QR بالنسخة الخادمية الثابتة رقم (V${versionNumber}) وبصمتها (${digestShort})، ولا يُصادق على أي نسخة Word معدّلة محليًا بعد التنزيل.</small>
      </div>
    </div>`;
  } else if (isDraft) {
    qrFooterHtml = `<div class="cert-draft-notice" data-testid="certificate-draft-banner">مسودة شهادة قابلة للتحرير — غير مُصدرة رسميًا ولا تحمل رمز تحقق بعد.</div>`;
  }

  const signersHtml = institution.signers.length
    ? `<div class="cert-signers">${institution.signers
        .map(
          ({ label, name }) =>
            `<div class="cert-signer"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(name)}</span></div>`,
        )
        .join("")}</div>`
    : "";

  return `<style>
    ${fontFaces}
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 0; background: #ffffff; }
    .standalone-certificate {
      font-family: ${printFont}, 'Noto Naskh Arabic', 'DejaVu Sans', sans-serif;
      direction: rtl;
      width: 277mm;
      height: 184mm;
      max-height: 184mm;
      overflow: hidden;
      border: 3px double #006d5e;
      border-radius: 4mm;
      padding: 8mm 12mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      text-align: center;
      color: #1e293b;
      break-inside: avoid;
      page-break-inside: avoid;
      position: relative;
    }
    .cert-header { border-bottom: 1.5px solid #008a76; padding-bottom: 3mm; display: flex; justify-content: space-between; align-items: center; font-size: 9.5pt; color: #006d5e; font-weight: bold; }
    .cert-title { font-size: ${rawTitle.length > 65 ? "18pt" : rawTitle.length > 45 ? "21pt" : "24pt"}; font-weight: 900; color: #006d5e; margin: 3.5mm 0 2mm; line-height: 1.3; overflow-wrap: anywhere; }
    .cert-body { font-size: ${bodyText.length > 260 ? "11pt" : "12.5pt"}; line-height: 1.68; max-width: 226mm; margin: 0 auto; color: #0f172a; overflow-wrap: anywhere; }
    .cert-reissue { margin: 2mm auto 0; padding: 1.5mm 4mm; border: 1px solid #f59e0b; background: #fffbeb; color: #92400e; border-radius: 2mm; font-size: 8.5pt; max-width: 230mm; }
    .cert-footer { display: flex; align-items: flex-end; justify-content: space-between; gap: 6mm; border-top: 1px solid #cbd5e1; padding-top: 3mm; }
    .cert-signers { display: flex; gap: 10mm; flex: 1; justify-content: space-around; }
    .cert-signer { display: flex; flex-direction: column; gap: 1.5mm; font-size: 9.5pt; }
    .cert-verify { display: flex; align-items: center; gap: 3mm; text-align: right; max-width: 110mm; border: 1px solid #cbd5e1; border-radius: 2mm; padding: 2mm; background: #f8fafc; }
    .cert-qr { width: 22mm; height: 22mm; flex-shrink: 0; }
    .cert-qr svg { width: 100%; height: 100%; display: block; }
    .cert-verify-meta { display: flex; flex-direction: column; gap: 0.8mm; font-size: 7.5pt; line-height: 1.35; }
    .cert-verify-meta a { color: #0f766e; text-decoration: underline; word-break: break-all; }
    .cert-draft-notice { width: 100%; padding: 2mm 4mm; border: 1.5px dashed #b45309; background: #fef3c7; color: #92400e; font-size: 9pt; font-weight: bold; border-radius: 2mm; }
  </style><article class="standalone-certificate" data-certificate-layout="single-page" data-certificate-status="${certificateStatus}" dir="rtl"><header class="cert-header"><div>المملكة العربية السعودية · وزارة التعليم${institution.schoolName ? ` · ${escapeHtml(institution.schoolName)}` : ""}</div><div>إصدار V${versionNumber} · ${date}</div></header><main><h1 class="cert-title">${isolateArabicBidiHtml(title)}</h1><p class="cert-body">${isolateArabicBidiHtml(escapeHtml(bodyText || "تقديرًا للجهود المتميزة والمشاركة الفاعلة."))}</p>${reissueNoticeText ? `<aside class="cert-reissue" role="note">${isolateArabicBidiHtml(escapeHtml(text(reissueNoticeText, 1000)))}</aside>` : ""}</main><footer class="cert-footer">${signersHtml}${qrFooterHtml}</footer></article>`;
}

/** A flowing print document: page fragmentation belongs to Chromium, not a fixed
 * height overflow-hidden frame. All content is frozen text or bounded inline PNG;
 * source URLs and storage keys are never fetched or included. */
export function renderReportWorkVersionHtml(
  snapshotValue: unknown,
  versionNumber: number,
  renderOptions?: ReportRenderOptions,
) {
  if (!Number.isSafeInteger(versionNumber) || versionNumber < 1) throw new Error("Invalid version number");
  if (snapshotValue && typeof snapshotValue === "object" && (snapshotValue as { kind?: unknown }).kind === "portfolio") {
    const pSnap = snapshotValue as {
      executivePortfolio?: ExecutivePortfolioDocumentInput;
      portfolioDraft?: { introduction?: string; entries?: Array<{ id?: string; sectionTitle?: string; kind?: string; note?: string }> };
      resolvedReferences?: Array<{ id?: string; sectionTitle?: string; kind?: string; title?: string; note?: string }>;
      work?: { title?: string };
      capturedAt?: string;
      shareReference?: { url?: string; label?: string };
    };
    if (pSnap.executivePortfolio) {
      return renderExecutivePortfolioHtml({
        ...pSnap.executivePortfolio,
        versionNumber,
        edition: renderOptions?.audience === "recipient" ? "reviewer_redacted" : pSnap.executivePortfolio.edition,
        layoutMaster: renderOptions?.layoutMaster ?? pSnap.executivePortfolio.layoutMaster,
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
      return renderExecutivePortfolioHtml({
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
        redactMarkers: renderOptions?.redactMarkers,
      });
    }
  }
  if (snapshotValue && typeof snapshotValue === "object" && (snapshotValue as { kind?: unknown }).kind === "self_evaluation") {
    return renderSelfEvaluationWorkVersionHtml(snapshotValue as SelfEvaluationFrozenSnapshot, versionNumber);
  }
  if (snapshotValue && typeof snapshotValue === "object" && (snapshotValue as { kind?: unknown }).kind === "module_record") {
    const modSnap = snapshotValue as ModuleRecordFrozenSnapshot;
    // NEW-10: CERT-BATCH snapshots render as balanced 1-page landscape certificates (not multi-section reports).
    if (modSnap.moduleCode === "CERT-BATCH" || renderOptions?.certificateMode === true) {
      return renderStandaloneCertificateHtml(snapshotValue, versionNumber, {
        ...renderOptions,
        certificateMode: true,
      });
    }
    return renderModuleRecordWorkVersionHtml(modSnap, versionNumber);
  }
  const coercedDiagPair = coerceDiagPairSnapshot(snapshotValue);
  if (coercedDiagPair) {
    return renderModuleRecordWorkVersionHtml(coercedDiagPair, versionNumber);
  }

  const rawSnapObj = snapshotValue && typeof snapshotValue === "object"
    ? (snapshotValue as ReportVersionSnapshot)
    : undefined;
  const isCertificateSnapshot =
    renderOptions?.certificateMode === true ||
    (rawSnapObj?.reportDraft as { documentRole?: unknown } | undefined)?.documentRole === "certificate" ||
    Boolean(rawSnapObj?.reissueMetadata && /شهادة/.test(String(rawSnapObj?.work?.title ?? "")));
  if (isCertificateSnapshot) {
    return renderStandaloneCertificateHtml(snapshotValue, versionNumber, renderOptions);
  }
  const effectiveAudience =
    renderOptions?.audience ?? rawSnapObj?.redaction?.audience ?? "owner";
  const workingSnapshotValue =
    effectiveAudience === "recipient" ||
    renderOptions?.layoutMaster === "upgrade-formal-frame" ||
    (rawSnapObj?.reportDraft as { layoutMaster?: unknown } | undefined)?.layoutMaster === "upgrade-formal-frame"
      ? redactReportSnapshotForRecipient(snapshotValue, {
          excludedAssetIds: renderOptions?.excludedAssetIds,
          redactMarkers: renderOptions?.redactMarkers,
        })
      : snapshotValue;

  const snapshot = normalizeSnapshot(workingSnapshotValue), draft = normalizeFrozenDraft(snapshot.reportDraft!);
  const model = projectReportDocument({ reportDraft: draft, assets: snapshot.assets });
  const rawTitle = text(snapshot.work!.title, 255) || "تقرير بدون عنوان";
  const title = escapeHtml(rawTitle);
  const templateLabel = escapeHtml(model.template.label);
  const draftLayoutMaster =
    typeof snapshot.reportDraft?.layoutMaster === "string" &&
    (REPORT_LAYOUT_MASTERS as readonly string[]).includes(snapshot.reportDraft.layoutMaster)
      ? (snapshot.reportDraft.layoutMaster as ReportLayoutMasterId)
      : undefined;
  const layoutMaster: ReportLayoutMasterId | undefined =
    renderOptions?.layoutMaster ?? draftLayoutMaster;
  const isLowInk = layoutMaster === "low-ink-print";
  const color = isLowInk ? "#111827" : (THEME_COLORS[draft.themeId] || THEME_COLORS.classic);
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
  const useRichBidi = Boolean(layoutMaster);
  const renderParagraphLine = (line: string) => {
    const escaped = escapeHtml(line);
    if (!escaped) return "&nbsp;";
    return useRichBidi ? isolateArabicBidiHtml(escaped) : escaped;
  };
  let totalText = 0;
  const tocEntries: Array<{ id: string; label: string }> = [];
  const sections = model.fields.map((field, idx) => {
    const value = formatReportFieldValue(field.value); totalText += value.length;
    if (totalText > 180_000) throw new Error("Report text exceeds the PDF export limit");
    const sectionId = `sec-${idx + 1}`;
    tocEntries.push({ id: sectionId, label: field.label });
    return `<section id="${sectionId}" class="report-section"><h2>${escapeHtml(field.label)}</h2>${value.split(/\r?\n/).map(line => `<p>${renderParagraphLine(line)}</p>`).join("")}</section>`;
  });
  if (!sections.length) sections.push('<section class="report-section"><h2>لا يوجد محتوى نصي مثبت في هذه النسخة</h2></section>');

  const selected = model.evidence;
  if (selected.length) {
    tocEntries.push({ id: "sec-evidence", label: "الشواهد المستخدمة" });
    const rows = selected.map((asset, index) => {
      const roleLabel = formatWorkAssetRoleAr(asset.role);
      const observedLabel = asset.observedAt ? `<br/><small>تاريخ التنفيذ: ${escapeHtml(formatSnapshotDate(asset.observedAt))}</small>` : "";
      const scanLabel = formatScanStatusAr(asset.scanStatus ?? (asset.kind === "file" ? "pending" : "not_applicable"), asset.kind);
      const safeTitle = renderParagraphLine(text(asset.title, 255) || "شاهد");
      const safeCaption = renderParagraphLine(text(asset.caption, 4000) || "—");
      return `<tr><td>${index + 1}. ${safeTitle}<br/><small>${escapeHtml(roleLabel)}</small></td><td>${safeCaption}${observedLabel}</td><td>${escapeHtml(scanLabel)}</td><td>${formatEvidenceVerificationHtml(asset)}</td></tr>`;
    });
    // Keep the last two ordinary rows together if the table crosses a page.
    const precedingRows = rows.length > 2 ? `<tbody>${rows.slice(0, -2).join("")}</tbody>` : "";
    sections.push(`<section id="sec-evidence" class="report-section report-page-start"><h2>الشواهد المستخدمة</h2><table><thead><tr><th>الشاهد والدور</th><th>الوصف وتاريخ الملاحظة</th><th>الفحص التقني</th><th>التحقق البشري</th></tr></thead>${precedingRows}<tbody class="report-table-end">${rows.slice(-2).join("")}</tbody></table></section>`);
    const images: string[] = [];
    for (const asset of selected) {
      // projectReportDocument rejects a selected raw preview. A selected
      // evidence item without a preview is intentionally label-only.
      const frozenPreview = asset.frozen?.preview;
      if (!frozenPreview) continue;
      if (images.length >= 4 || frozenPreview.mimeType !== "image/png" || typeof frozenPreview.dataBase64 !== "string") throw new Error("Unsupported report preview");
      const preview = sanitizeInlinePng(frozenPreview.dataBase64);
      images.push(`<figure class="doc-photo-figure"><figcaption>${escapeHtml(text(asset.title, 255) || "صورة الشاهد")}</figcaption><div class="doc-photo-frame"><img src="data:image/png;base64,${preview.bytes.toString("base64")}" width="${preview.width}" height="${preview.height}" alt="${escapeHtml(text(asset.title, 255))}"/></div></figure>`);
    }
    if (images.length) {
      tocEntries.push({ id: "sec-previews", label: "صور الشواهد" });
      sections.push(`<section id="sec-previews" class="report-section report-previews"><h2>صور الشواهد</h2><div class="doc-photo-grid">${images.join("")}</div></section>`);
    }
  }

  const showToc =
    renderOptions?.includeToc === true ||
    layoutMaster === "narrative-executive" ||
    layoutMaster === "portfolio-grid" ||
    layoutMaster === "upgrade-formal-frame";
  if (showToc && tocEntries.length > 0) {
    sections.unshift(
      `<nav class="report-section report-toc" aria-label="فهرس المحتويات"><h2>فهرس المحتويات</h2><ol>${tocEntries.map((entry, idx) => `<li><a href="#${entry.id}">${idx + 1}. ${escapeHtml(entry.label)}</a></li>`).join("")}</ol></nav>`,
    );
  }

  if (layoutMaster === "narrative-executive") {
    const firstField = model.fields[0];
    const execText = firstField ? formatReportFieldValue(firstField.value).slice(0, 320) : "";
    sections.unshift(
      `<aside class="executive-callout" aria-label="ملخص تنفيذي"><strong>بطاقة الملخص التنفيذي</strong><div class="executive-kpis"><span>عدد المحاور: ${model.fields.length}</span><span>الشواهد المرتبطة: ${selected.length}</span><span>رقم النسخة: ${versionNumber}</span></div>${execText ? `<p>${renderParagraphLine(execText)}</p>` : ""}</aside>`,
    );
  }

  const closingBlocks: string[] = [];
  if (institution.signers.length) {
    closingBlocks.push(`<section class="report-section report-signatures" aria-label="التوقيعات">${institution.signers.map(({ label, name }) => `<div><strong>${label}</strong><p>${escapeHtml(name)}</p><span></span></div>`).join("")}</section>`);
  }

  const reissueNoticeText =
    renderOptions?.reissueNoticeAr ||
    (snapshot.reissueMetadata?.predecessorRevoked
      ? `تنبيه إعادة الإصدار: تم إبطال النسخة السابقة${snapshot.reissueMetadata.predecessorVersionNumber ? ` (نسخة ${snapshot.reissueMetadata.predecessorVersionNumber})` : ""} واستبدالها بهذه النسخة المعتمدة.${snapshot.reissueMetadata.reasonAr ? ` (${snapshot.reissueMetadata.reasonAr})` : ""}`
      : "");
  if (reissueNoticeText) {
    closingBlocks.push(`<aside class="report-integrity-notice report-reissue-notice" role="note">${escapeHtml(text(reissueNoticeText, 1000))}</aside>`);
  }

  if (snapshot.shareReference) {
    const reference = snapshot.shareReference;
    const url = isValidOutputShareUrl(text(reference.url, 512));
    if (!url) throw new Error("Invalid report share reference");
    const code = qrcode(0, "M"); code.addData(url.href, "Byte"); code.make();
    const digestShort = computeWorkVersionDigest(workingSnapshotValue, versionNumber).slice(0, 12).toUpperCase();
    const integrityBlock =
      renderOptions?.includeIntegrityNotice !== false
        ? `<p class="report-integrity-note">تحقق الأصالة: يرتبط رمز QR بالنسخة الخادمية الثابتة رقم (V${versionNumber}) وبصمتها (${digestShort})، ولا يُصادق على أي نسخة Word معدّلة محليًا بعد التنزيل.</p>`
        : "";
    closingBlocks.push(`<section class="report-section report-share"><h2>${escapeHtml(text(reference.label, 255) || "رابط النسخة المشتركة")}</h2><div class="report-qr">${code.createSvgTag({ cellSize: 4, margin: 16, scalable: true })}</div><p dir="ltr"><a class="report-share-link" href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url.href)}</a></p>${integrityBlock}</section>`);
  }

  if (closingBlocks.length) {
    sections.push(`<div class="report-closing-group">${closingBlocks.join("")}</div>`);
  }

  const layoutMasterCss =
    layoutMaster === "official-moe-card"
      ? `.layout-official-moe-card .report-section { border: 1px solid #cbd5e1; border-radius: 3mm; padding: 4mm 5mm; background: #ffffff; }
         .layout-official-moe-card .report-section h2 { border-bottom: 1.5px solid ${color}; padding-bottom: 2mm; margin-bottom: 3mm; font-size: 14pt; }`
      : layoutMaster === "narrative-executive"
        ? `.layout-narrative-executive .report-cover { min-height: 0; border-right: 4px solid ${color}; padding-right: 6mm; text-align: right; align-items: flex-start; margin-bottom: 6mm; }
           .layout-narrative-executive .executive-callout { border: 1px solid ${color}; background: #f8fafc; padding: 4mm 5mm; border-radius: 2mm; margin-bottom: 6mm; break-inside: avoid; }
           .layout-narrative-executive .executive-kpis { display: flex; gap: 6mm; font-size: 9.5pt; font-weight: bold; color: ${color}; margin: 2mm 0; }`
        : layoutMaster === "portfolio-grid"
          ? `.layout-portfolio-grid .doc-photo-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4mm; }
             .layout-portfolio-grid .doc-photo-figure { border: 1px solid #cbd5e1; border-radius: 2.5mm; padding: 2.5mm; background: #f8fafc; margin: 0; }`
          : layoutMaster === "low-ink-print"
            ? `.layout-low-ink-print, .layout-low-ink-print * { background: #ffffff !important; color: #111827 !important; box-shadow: none !important; }
               .layout-low-ink-print th { border-bottom: 2px solid #111827 !important; }
               .layout-low-ink-print .report-moe-bar { border-bottom: 1.5px solid #111827; }`
            : layoutMaster === "upgrade-formal-frame"
              ? `.layout-upgrade-formal-frame { border: 3px double ${color}; padding: 8mm; border-radius: 3mm; }
                 .layout-upgrade-formal-frame .report-cover { border-bottom: 2px solid ${color}; padding-bottom: 6mm; min-height: 0; margin-bottom: 6mm; }`
              : "";

  const articleClasses = [
    "work-version-document",
    isShortGeneralReport(model) ? "short-report" : "",
    layoutMaster ? `layout-${layoutMaster}` : "",
  ].filter(Boolean).join(" ");

  return `<style>
    ${fontFaces}
    @page { size: A4; margin: 18mm 16mm; @top-right { content: "${escapeCssString(runningHeader)}"; font: 9pt ${printFont}; color: #64748b; } @bottom-center { content: "نسخة ${versionNumber} · " counter(page); font: 9pt ${printFont}; color: #64748b; } }
    body { width: auto; min-height: 0; }
    .work-version-document { font-family: ${printFont}, 'Noto Naskh Arabic', 'DejaVu Sans', sans-serif; direction: rtl; color: #263445; font-size: 12pt; line-height: 1.8; overflow-wrap: break-word; }
    .work-version-document h1, .work-version-document h2 { font-family: inherit; color: ${color}; break-after: avoid; }
    .work-version-document h1 { font-size: 24pt; line-height: 1.65; margin: 12mm 0; }
    .work-version-document h2 { font-size: 18pt; line-height: 1.5; margin: 0 0 8mm; }
    .work-version-document p { margin: 0 0 5mm; orphans: 3; widows: 3; }
    .report-cover { min-height: 210mm; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
    .report-cover + .report-section, .report-page-start { break-before: page; }
    .report-section:last-child { margin-bottom: 0; padding-bottom: 0; }
    .report-share-link { color: #0f766e; text-decoration: underline; word-break: break-all; }
    .short-report .report-cover { min-height: 0; margin-bottom: 3mm; }
    .short-report .report-cover h1 { margin: 1.5mm 0; font-size: 18pt; line-height: 1.45; }
    .short-report .report-cover p { margin-bottom: 1mm; }
    .short-report .report-cover + .report-section, .short-report .report-page-start { break-before: auto; }
    .short-report .report-section { margin-top: 3.5mm; }
    .short-report h2 { font-size: 14pt; margin-bottom: 2mm; }
    .short-report p { margin-bottom: 2.5mm; font-size: 11pt; line-height: 1.65; }
    .report-section + .report-section:not(.report-page-start) { margin-top: 8mm; }
    .report-toc { border: 1px solid #cbd5e1; border-radius: 2.5mm; padding: 3mm 4.5mm; background: #f8fafc; break-inside: avoid; }
    .report-toc h2 { font-size: 12pt; margin: 0 0 2mm; }
    .report-toc ol { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 1.5mm 6mm; font-size: 10pt; line-height: 1.5; }
    .report-toc a { color: ${color}; text-decoration: none; font-weight: 600; }
    .work-version-document table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 11pt; }
    .work-version-document thead { display: table-header-group; }
    .work-version-document th, .work-version-document td { border: 1px solid #d9d9d9; padding: 2mm 3mm; line-height: 1.55; vertical-align: middle; text-align: right; }
    .work-version-document th:first-child { width: 28%; }
    .work-version-document th:nth-child(2) { width: 38%; }
    .work-version-document th:nth-child(3) { width: 16%; }
    .work-version-document th:nth-child(4) { width: 18%; }
    .work-version-document th { background: #eaf1f8; color: #000; font-weight: bold; }
    .work-version-document tr, .report-table-end, .report-share, .report-closing-group { break-inside: avoid; page-break-inside: avoid; }
    .report-closing-group { margin-top: 5mm; break-before: avoid; page-break-before: avoid; }
    .short-report .report-closing-group { margin-top: 4mm; }
    .report-closing-group > .report-section { margin-top: 0; }
    .report-closing-group > .report-section + .report-section { margin-top: 4mm; }
    .work-version-document figure { margin: 0 0 8mm; break-inside: avoid; text-align: center; }
    .work-version-document figcaption { text-align: right; font-weight: bold; margin-bottom: 4mm; }
    .doc-photo-frame { display: flex; align-items: center; justify-content: center; background: #ffffff; padding: 2mm; }
    .work-version-document img { width: auto; height: auto; max-width: 100%; max-height: 180mm; object-fit: contain; }
    .report-cover-logos { display: flex; align-items: center; justify-content: center; gap: 12mm; margin-bottom: 7mm; }
    .report-cover-logos img { max-width: 35mm; max-height: 24mm; }
    .report-moe-bar { width: 100%; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 6mm; border-bottom: 2px solid ${color}; padding-bottom: 4mm; margin-bottom: 6mm; text-align: right; }
    .short-report .report-moe-bar { padding-bottom: 2.5mm; margin-bottom: 3.5mm; }
    .report-moe-right { font-size: 9.5pt; line-height: 1.5; font-weight: bold; color: ${color}; }
    .report-moe-center { display: flex; align-items: center; justify-content: center; gap: 6mm; }
    .report-moe-center img { max-width: 32mm; max-height: 22mm; }
    .report-moe-left { text-align: left; font-size: 9pt; line-height: 1.5; color: #475569; }
    .report-signatures { display: flex; gap: 14mm; text-align: center; break-inside: avoid; page-break-inside: avoid; border-top: 1px solid #d9d9d9; padding-top: 5mm; }
    .short-report .report-signatures { gap: 10mm; padding-top: 3mm; }
    .report-signatures div { flex: 1; min-width: 0; }
    .report-signatures p { margin: 2mm 0 6mm; }
    .short-report .report-signatures p { margin: 1mm 0 4mm; }
    .report-signatures span { display: block; width: 65%; margin: auto; border-bottom: 1px solid #94a3b8; }
    .report-share { display: grid; grid-template-columns: 28mm minmax(0, 1fr); column-gap: 5mm; align-items: center; break-before: avoid; page-break-before: avoid; border-top: 1px dashed #cbd5e1; padding-top: 3.5mm; }
    .report-share h2 { grid-column: 2; grid-row: 1; align-self: end; font-size: 11.5pt; margin: 0 0 1mm; }
    .report-qr { grid-column: 1; grid-row: 1 / 4; width: 28mm; height: 28mm; }
    .report-qr svg { width: 100%; height: 100%; }
    .report-share p { grid-column: 2; margin: 0; text-align: right; font-size: 9pt; line-height: 1.5; }
    .report-integrity-note, .report-integrity-notice { margin-top: 2mm; padding: 2mm 3mm; border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 2mm; font-size: 8.5pt; color: #334155; break-inside: avoid; }
    .report-reissue-notice { border-color: #f59e0b; background: #fffbeb; color: #92400e; }
    ${layoutMasterCss}
  </style><article class="${articleClasses}" data-layout-master="${layoutMaster ?? "default"}" dir="rtl"><header class="report-cover"><div class="report-moe-bar"><div class="report-moe-right"><div>المملكة العربية السعودية</div><div>وزارة التعليم</div>${institution.schoolName ? `<div>${escapeHtml(institution.schoolName)}</div>` : ""}</div><div class="report-moe-center">${logos}</div><div class="report-moe-left"><div>نسخة ${versionNumber}</div><div>${date}</div>${year ? `<div>العام الدراسي <bdi>${year}</bdi></div>` : ""}${term ? `<div>${term}</div>` : ""}</div></div><p>${templateLabel}</p><h1>${title}</h1></header>${sections.join("")}</article>`;
}

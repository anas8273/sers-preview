/**
 * SERS v8.1-S7 (`SCH-HEALTH`) — Official School Health PDF Renderers
 *
 * Exports 4 crisp Arabic RTL A4 PDF generators built on SERS's local-font
 * Puppeteer pipeline (`embedOnlyFonts: true`, zero external network requests)
 * with luxury Diriyah Emerald/Gold independent school headers (zero MoE logo
 * or ministerial branding by default, respecting SERS independence):
 *
 * 1. `renderElevenSecondHealthReportPdf` (`KS-07`): Executive health readiness
 *    PDF (<11s SLA) — 25 Joint-Plan 1448H programs, strictly anonymized
 *    screening & clinic KPIs, Canteen `م ن 107` & `SAFE-LOG` escalation status,
 *    PHC 3-day referral SLA metrics, 5 Health Committee Minutes status, and
 *    14 ETEC/Health standard evidence checklist.
 * 2. `renderCanteen107Pdf`: Official Canteen Inspection `م ن 107` 32-item
 *    checklist PDF with pass/fail/critical badges, score %, operator
 *    acknowledgement line, and `SAFE-LOG` escalation stamp when escalated.
 * 3. `renderHealthCommitteeMinutePdf`: Official Health Committee Minute PDF
 *    supporting all 5 minute types (`HCM-01`..`HCM-05`) with agenda, decisions,
 *    attendee roles, linked standards, and digital verification code/QR.
 * 4. `renderHealthQrPosterPdf`: Printable 1-page A4 Parent QR Poster PDF for
 *    either the 16-condition health intake campaign or vaccination consent
 *    campaign, featuring a high-contrast inline SVG QR code, 2-minute steps,
 *    and a prominent PDPL encryption & zero-diagnosis assurance badge.
 *
 * Locked PDPL compliance (`LOG-09`, `LOG-11`):
 * Every builder recursively scans all textual input fields AND the final
 * rendered visible HTML text using `containsMedicalDiagnosisLeak` and throws
 * `PDPL_DIAGNOSIS_LEAK_BLOCKED` if any student medical diagnosis leaks.
 */

import qrcode from "qrcode-generator";
import {
  formatNumeralString,
  normalizeNumeralMode,
  type NumeralMode,
} from "../shared/arabic-plural";
import {
  CANTEEN_MN107_CHECKLIST,
  containsMedicalDiagnosisLeak,
  evaluateCanteenChecklist,
  findMedicalDiagnosisLeaks,
  HEALTH_14_STANDARD_LINKS,
  HEALTH_COMMITTEE_MINUTE_TEMPLATES,
  JOINT_PLAN_1448H_PROGRAMS,
  type CanteenChecklistEntry,
  type CanteenEscalationStatus,
  type CommitteeMinuteStatus,
  type HealthCommitteeAttendee,
  type HealthCommitteeMinuteCode,
  type HealthQrCampaignType,
  type JointPlanProgramStatus,
} from "../shared/school-health-contracts";
import { getVisualThemeById } from "../shared/visual-themes-registry";
import {
  renderHtmlToPdf,
  type PdfStampSignatureBlock,
} from "./pdf-renderer";
import { formatVerificationCode12Display } from "./verify-router";
import { reportFontAssets } from "./work-version-report-assets";

// ─── Constants & Types ───────────────────────────────────────────────────────

export const HEALTH_KS07_TARGET_MS = 11_000 as const;

export interface HealthPdfRenderResult {
  readonly pdfBuffer: Buffer;
  readonly html: string;
  readonly filename: string;
  readonly mimeType: "application/pdf";
  readonly bytes: number;
  readonly elapsedMs: number;
}

export interface HealthPdfRenderOptions {
  /** Optional renderer override for hermetic unit tests; defaults to real Puppeteer `renderHtmlToPdf`. */
  readonly renderPdf?: (html: string) => Promise<Buffer>;
}

export interface HealthSchoolHeaderConfig {
  readonly schoolName: string;
  readonly educationDepartment?: string | null;
  readonly schoolLogoDataUrl?: string | null;
  readonly headerSubtitleAr?: string | null;
  readonly academicYear?: string | null;
  readonly academicTerm?: string | null;
  readonly hijriDate?: string | null;
  readonly gregorianDate?: string | null;
  readonly numeralMode?: NumeralMode;
}

export interface JointPlanReportProgramInput {
  readonly programCode: string;
  readonly status: JointPlanProgramStatus;
  readonly participantsCount?: number | null;
  readonly impactSummaryAr?: string | null;
  readonly preMetricValue?: number | null;
  readonly postMetricValue?: number | null;
  readonly completedAt?: string | null;
}

export interface CommitteeMinuteReportStatusInput {
  readonly code: HealthCommitteeMinuteCode;
  readonly status: CommitteeMinuteStatus;
  readonly meetingDate?: string | null;
  readonly decisionsCount?: number | null;
  readonly attendeesCount?: number | null;
}

export interface HealthStandardEvidenceInput {
  readonly standardCode: string;
  readonly evidenceCount: number;
  readonly ready?: boolean;
  readonly notesAr?: string | null;
}

export interface ElevenSecondHealthReportInput extends HealthSchoolHeaderConfig {
  readonly reportCode?: string;
  readonly healthCounselorName?: string | null;
  readonly principalName?: string | null;
  readonly principalTitleAr?: string | null;
  readonly verifyCode12?: string | null;
  readonly verifyUrl?: string | null;
  readonly stampSignature?: PdfStampSignatureBlock;
  /** Strictly anonymized aggregate counts — ZERO student names, aliases, or diagnoses. */
  readonly screeningAndClinic: {
    readonly totalEnrolledStudents?: number;
    readonly qrIntakeSubmissionsCount: number;
    readonly verifiedActiveCasesCount: number;
    readonly activeSafetyBadgesCount: number;
    readonly peExemptionsCount?: number;
    readonly peModifiedCount?: number;
    readonly clinicVisitsTotal: number;
    readonly clinicVisitsWithConsentCount?: number;
    readonly urgentVisitsCount?: number;
    readonly activePatternAlertsCount?: number;
    readonly vaccinationTotalConsents?: number;
    readonly vaccinationConsentedCount?: number;
    readonly vaccinationDeclinedCount?: number;
    readonly inventoryTotalItems?: number;
    readonly inventoryValidItems?: number;
    readonly inventoryExpiringSoonCount?: number;
    readonly inventoryExpiredLockedCount?: number;
  };
  readonly canteen: {
    readonly totalInspections: number;
    readonly averageScorePercent: number;
    readonly latestScorePercent: number | null;
    readonly latestInspectionDate?: string | null;
    readonly criticalFailuresTotal: number;
    readonly consecutiveFailCount: number;
    readonly escalationStatus: CanteenEscalationStatus;
    readonly safeLogEscalationsCount: number;
    readonly anonymousAllergenAlertsActiveCount?: number;
  };
  readonly phcReferrals: {
    readonly totalReferrals: number;
    readonly closedOrRepliedCount: number;
    readonly withinThreeDaySlaCount: number;
    readonly overdueCount: number;
    readonly slaCompliancePercent?: number;
  };
  readonly jointPlanPrograms?: readonly JointPlanReportProgramInput[];
  readonly committeeMinutes?: readonly CommitteeMinuteReportStatusInput[];
  readonly standardsEvidence?: readonly HealthStandardEvidenceInput[];
  readonly executiveSummaryNotesAr?: string | null;
}

export interface Canteen107PdfInput extends HealthSchoolHeaderConfig {
  readonly inspectionDate: string;
  readonly inspectorName: string;
  readonly inspectorRoleAr?: string | null;
  readonly operatorName?: string | null;
  readonly operatorAcknowledged?: boolean;
  readonly principalName?: string | null;
  readonly principalTitleAr?: string | null;
  readonly entries: readonly CanteenChecklistEntry[];
  readonly scorePercent?: number;
  readonly criticalFailuresCount?: number;
  readonly consecutiveFailCount?: number;
  readonly escalationStatus?: CanteenEscalationStatus;
  readonly linkedSafeLogRecordId?: number | string | null;
  readonly generalNotesAr?: string | null;
  readonly anonymousAllergenRemindersAr?: readonly string[];
  readonly verifyCode12?: string | null;
  readonly verifyUrl?: string | null;
  readonly stampSignature?: PdfStampSignatureBlock;
}

export interface HealthCommitteeMinutePdfInput extends HealthSchoolHeaderConfig {
  readonly minuteCode: HealthCommitteeMinuteCode;
  readonly titleAr?: string | null;
  readonly meetingNumber?: string | number | null;
  readonly meetingDate: string;
  readonly meetingLocationAr?: string | null;
  readonly status?: CommitteeMinuteStatus;
  readonly agendaItems?: readonly string[];
  readonly decisions?: readonly string[];
  readonly recommendationsAr?: readonly string[];
  readonly attendees?: readonly HealthCommitteeAttendee[];
  readonly linkedStandardCodes?: readonly string[];
  readonly principalName?: string | null;
  readonly principalTitleAr?: string | null;
  readonly healthCounselorName?: string | null;
  readonly verifyCode12?: string | null;
  readonly verifyUrl?: string | null;
  readonly stampSignature?: PdfStampSignatureBlock;
}

export interface HealthQrPosterPdfInput extends HealthSchoolHeaderConfig {
  readonly campaignType: HealthQrCampaignType;
  readonly campaignTitleAr?: string | null;
  readonly campaignSubtitleAr?: string | null;
  readonly qrUrl: string;
  readonly campaignCode?: string | null;
  readonly vaccineNameAr?: string | null;
  readonly targetGradesAr?: string | null;
  readonly expiresAt?: string | null;
  readonly healthCounselorName?: string | null;
  readonly contactNoteAr?: string | null;
}

// ─── Shared Internal Helpers ─────────────────────────────────────────────────

const DIRIYAH = getVisualThemeById("diriyah-emerald").palette;
const UTF8_QR_ENCODER = new TextEncoder();
let cachedHealthFontCss: string | null = null;

function getEmbeddedHealthFontFaceCss(): string {
  if (cachedHealthFontCss !== null) return cachedHealthFontCss;
  const rules: string[] = [];
  for (const family of ["Cairo", "Tajawal"] as const) {
    const assets = reportFontAssets(family);
    if (!assets) continue;
    rules.push(
      `@font-face { font-family: '${family}'; src: url(data:font/ttf;base64,${assets.regular.toString("base64")}) format('truetype'); font-style: normal; font-weight: 400; }`,
      `@font-face { font-family: '${family}'; src: url(data:font/ttf;base64,${assets.bold.toString("base64")}) format('truetype'); font-style: normal; font-weight: 700; }`,
    );
  }
  cachedHealthFontCss = rules.join("\n");
  return cachedHealthFontCss;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function isSafeDataImageUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function createNumeralFormatter(mode?: NumeralMode): (raw: string | number) => string {
  const safeMode = normalizeNumeralMode(mode);
  return (raw: string | number) => {
    const str = String(raw);
    return safeMode === "arabic_indic"
      ? formatNumeralString(str, "arabic_indic", { smartPreserve: true })
      : str;
  };
}

function resolvePrincipalTitleAr(raw?: string | null): string {
  const cleaned = (raw ?? "").trim();
  if (!cleaned) return "مدير / مديرة المدرسة";
  return cleaned;
}

function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "document";
}

function defaultIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * High-contrast UTF-8 inline SVG QR code generator suitable for A4 posters
 * and verification footers (pure `#063330` or `#000000` modules on white).
 */
export function createHealthQrSvg(
  payload: string,
  options: {
    cellSize?: number;
    margin?: number;
    errorCorrection?: "L" | "M" | "Q" | "H";
    darkColor?: string;
  } = {},
): string {
  (qrcode as unknown as { stringToBytes: (s: string) => number[] }).stringToBytes = (s: string) =>
    Array.from(UTF8_QR_ENCODER.encode(s));
  const code = qrcode(0, options.errorCorrection ?? "M");
  code.addData(payload, "Byte");
  code.make();
  let svg = code.createSvgTag({
    cellSize: options.cellSize ?? 4,
    margin: options.margin ?? 4,
    scalable: true,
  });
  if (options.darkColor && options.darkColor !== "#000000") {
    svg = svg.replace(/fill="black"/g, `fill="${escapeHtml(options.darkColor)}"`);
  }
  return svg;
}

/**
 * Recursively extracts all human-readable string fields from an input object
 * (skipping base64 data URLs) and enforces strict PDPL zero-diagnosis leak guard.
 */
function collectScannableStrings(value: unknown, out: string[]): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value.startsWith("data:image/")) return;
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectScannableStrings(item, out);
    }
    return;
  }
  if (typeof value === "object") {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (key === "schoolLogoDataUrl" || key === "stampDataUrl" || key === "signatureDataUrl") {
        continue;
      }
      collectScannableStrings(val, out);
    }
  }
}

function stripHtmlToVisibleText(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Enforces `LOG-09` & `LOG-11`: guarantees ZERO student medical diagnosis
 * strings can leak into executive reports, canteen forms, committee minutes,
 * or parent QR posters. Throws immediately on any match.
 */
export function assertHealthPdfPayloadClean(
  input: unknown,
  renderedHtml: string,
  contextLabel: string,
): void {
  const strings: string[] = [];
  collectScannableStrings(input, strings);
  for (const s of strings) {
    if (containsMedicalDiagnosisLeak(s)) {
      const leaks = findMedicalDiagnosisLeaks(s);
      throw new Error(
        `PDPL_DIAGNOSIS_LEAK_BLOCKED (${contextLabel}): تم رصد لفظ طبي تشخيصي محظور (${leaks.length}) في مخرج غير سريري`,
      );
    }
  }
  const visibleText = stripHtmlToVisibleText(renderedHtml);
  if (containsMedicalDiagnosisLeak(visibleText)) {
    const leaks = findMedicalDiagnosisLeaks(visibleText);
    throw new Error(
      `PDPL_DIAGNOSIS_LEAK_BLOCKED (${contextLabel}/html): تم رصد لفظ طبي تشخيصي محظور (${leaks.length}) في وثيقة PDF`,
    );
  }
}

function buildDiriyahCrestSvg(): string {
  return `<svg width="42" height="42" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="2" y="2" width="44" height="44" rx="10" fill="${DIRIYAH.primaryDark}" stroke="${DIRIYAH.accent}" stroke-width="2.2"/>
    <rect x="7" y="7" width="34" height="34" rx="6" fill="none" stroke="${DIRIYAH.accent}" stroke-width="0.9" stroke-dasharray="3 2"/>
    <path d="M24 13V35M13 24H35" stroke="${DIRIYAH.accent}" stroke-width="3.6" stroke-linecap="round"/>
    <circle cx="24" cy="24" r="3.4" fill="#FFFFFF"/>
  </svg>`;
}

function buildIndependentSchoolHeaderHtml(
  config: HealthSchoolHeaderConfig,
  meta: {
    docCode: string;
    subtitleDefaultAr: string;
    dateLabelAr?: string;
    dateValueAr?: string;
  },
  fmt: (raw: string | number) => string,
): string {
  const safeLogo = isSafeDataImageUrl(config.schoolLogoDataUrl);
  const schoolName = config.schoolName.trim() || "المدرسة";
  const dept = config.educationDepartment?.trim();
  const subtitle = config.headerSubtitleAr?.trim() || meta.subtitleDefaultAr;
  const academicYear = config.academicYear?.trim() || "1448هـ";
  const academicTerm = config.academicTerm?.trim();
  const dateDisplay =
    meta.dateValueAr ||
    config.hijriDate?.trim() ||
    config.gregorianDate?.trim() ||
    defaultIsoDate();

  return `<header class="hl-header" data-sers-header-mode="commercial" data-sers-theme="diriyah-emerald">
    <div class="hl-header-right">
      <div class="hl-school-name">${escapeHtml(fmt(schoolName))}</div>
      <div class="hl-school-sub">${escapeHtml(fmt(subtitle))}</div>
      ${dept ? `<div class="hl-school-meta">${escapeHtml(fmt(dept))}</div>` : ""}
    </div>
    <div class="hl-header-center">
      ${
        safeLogo
          ? `<img src="${safeLogo}" alt="شعار المدرسة" class="hl-school-logo" />`
          : `<div class="hl-crest-wrap">${buildDiriyahCrestSvg()}<span class="hl-crest-tag" dir="ltr">SERS HEALTH</span></div>`
      }
    </div>
    <div class="hl-header-left">
      <div><strong>الرمز:</strong> <bdi dir="ltr">${escapeHtml(meta.docCode)}</bdi></div>
      <div><strong>${escapeHtml(meta.dateLabelAr || "التاريخ")}:</strong> ${escapeHtml(fmt(dateDisplay))}</div>
      <div><strong>العام الدراسي:</strong> ${escapeHtml(fmt(academicYear))}${academicTerm ? ` · ${escapeHtml(fmt(academicTerm))}` : ""}</div>
    </div>
  </header>`;
}

function buildStampSignatureHtml(block?: PdfStampSignatureBlock): string {
  if (!block) return "";
  const safeStamp = isSafeDataImageUrl(block.stampDataUrl);
  const safeSig = isSafeDataImageUrl(block.signatureDataUrl);
  if (!safeStamp && !safeSig && !block.showStampSlot && !block.signerName) return "";

  const stampMarkup = safeStamp
    ? `<div class="hl-stamp-box"><img src="${safeStamp}" alt="${escapeHtml(block.stampLabelAr || "الختم المدرسي")}" /></div>`
    : block.showStampSlot
      ? `<div class="hl-stamp-box"><span>${escapeHtml(block.stampLabelAr || "الختم المدرسي")}</span></div>`
      : "";

  const sigMarkup =
    safeSig || block.signerName || block.signerRole
      ? `<div class="hl-sig-box">
          ${block.signerRole ? `<div class="hl-sig-role">${escapeHtml(block.signerRole)}</div>` : ""}
          ${safeSig ? `<img src="${safeSig}" alt="التوقيع الإلكتروني" />` : `<div class="hl-sig-line"></div>`}
          ${block.signerName ? `<div class="hl-sig-name">${escapeHtml(block.signerName)}</div>` : ""}
        </div>`
      : "";

  return `<div class="hl-stamp-sig-wrap">${sigMarkup}${stampMarkup}</div>`;
}

function buildVerifyQrFooterHtml(
  verifyCode12?: string | null,
  verifyUrl?: string | null,
): string {
  if (!verifyCode12 && !verifyUrl) return "";
  const cleanCode = verifyCode12?.trim() || "";
  const displayCode =
    cleanCode.length === 12 ? formatVerificationCode12Display(cleanCode) : cleanCode;
  const qrPayload = verifyUrl?.trim() || (cleanCode ? `SERS-VERIFY:${cleanCode}` : "");
  const qrSvg = qrPayload
    ? createHealthQrSvg(qrPayload, {
        cellSize: 2,
        margin: 3,
        errorCorrection: "M",
        darkColor: DIRIYAH.primaryDark,
      })
    : "";

  return `<div class="hl-verify-box">
    ${qrSvg ? `<div class="hl-verify-qr">${qrSvg}</div>` : ""}
    <div class="hl-verify-meta">
      <div class="hl-verify-title">رمز التحقق الرقمي</div>
      ${displayCode ? `<div class="hl-verify-code" dir="ltr">${escapeHtml(displayCode)}</div>` : ""}
      ${verifyUrl ? `<div class="hl-verify-url" dir="ltr">${escapeHtml(verifyUrl)}</div>` : ""}
    </div>
  </div>`;
}

function buildSharedBaseStyles(): string {
  return `
    ${getEmbeddedHealthFontFaceCss()}
    :root {
      --hl-primary: ${DIRIYAH.primary};
      --hl-primary-dark: ${DIRIYAH.primaryDark};
      --hl-accent: ${DIRIYAH.accent};
      --hl-accent-text: ${DIRIYAH.accentText};
      --hl-surface: ${DIRIYAH.surface};
      --hl-surface-muted: ${DIRIYAH.surfaceMuted};
      --hl-border: ${DIRIYAH.border};
      --hl-text: ${DIRIYAH.textPrimary};
      --hl-muted: ${DIRIYAH.textSecondary};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: 'Cairo', 'Tajawal', sans-serif;
      direction: rtl;
      text-align: right;
      background: #FFFFFF;
      color: var(--hl-text);
      font-size: 8.6pt;
      line-height: 1.42;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .hl-header {
      display: grid;
      grid-template-columns: 1.2fr auto 1.1fr;
      align-items: center;
      gap: 3.5mm;
      padding-bottom: 2.5mm;
      border-bottom: 2.5px solid var(--hl-primary);
      position: relative;
    }
    .hl-header::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      bottom: -4.5px;
      height: 1.5px;
      background: var(--hl-accent);
    }
    .hl-school-name { font-size: 11pt; font-weight: 800; color: var(--hl-primary-dark); }
    .hl-school-sub { font-size: 8pt; font-weight: 700; color: var(--hl-accent-text); margin-top: 0.4mm; }
    .hl-school-meta { font-size: 7.5pt; color: var(--hl-muted); }
    .hl-header-center { text-align: center; }
    .hl-school-logo { max-height: 14mm; max-width: 28mm; object-fit: contain; display: block; margin: 0 auto; }
    .hl-crest-wrap { display: inline-flex; flex-direction: column; align-items: center; gap: 0.8mm; }
    .hl-crest-tag { font-size: 6.4pt; font-weight: 800; letter-spacing: 0.08em; color: var(--hl-primary-dark); }
    .hl-header-left { text-align: left; font-size: 7.7pt; color: var(--hl-muted); line-height: 1.45; }
    .hl-header-left strong { color: var(--hl-primary-dark); }
    .hl-title-banner {
      margin-top: 3mm;
      background: linear-gradient(135deg, var(--hl-primary-dark) 0%, var(--hl-primary) 100%);
      color: #FFFFFF;
      padding: 2.8mm 4.5mm;
      border-radius: 6px;
      border-right: 5px solid var(--hl-accent);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 4mm;
    }
    .hl-title-banner h1 { margin: 0; font-size: 12.2pt; font-weight: 800; color: #FFFFFF; }
    .hl-title-banner p { margin: 0.6mm 0 0; font-size: 7.8pt; color: #E2F1EC; }
    .hl-pdpl-strip {
      margin-top: 2.2mm;
      background: #EEF6F4;
      border: 1px solid var(--hl-border);
      border-right: 4px solid var(--hl-primary);
      border-radius: 5px;
      padding: 1.6mm 3mm;
      font-size: 7.5pt;
      color: var(--hl-primary-dark);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 3mm;
    }
    .hl-pdpl-pill {
      display: inline-block;
      background: var(--hl-primary-dark);
      color: #FFFFFF;
      border: 1px solid var(--hl-accent);
      border-radius: 999px;
      padding: 0.4mm 2.4mm;
      font-size: 7pt;
      font-weight: 700;
      white-space: nowrap;
    }
    .hl-section {
      margin-top: 3mm;
      border: 1px solid var(--hl-border);
      border-radius: 6px;
      overflow: visible;
    }
    .hl-section-head {
      background: var(--hl-surface-muted);
      border-bottom: 1px solid var(--hl-border);
      padding: 1.6mm 3mm;
      display: flex;
      justify-content: space-between;
      align-items: center;
      break-after: avoid;
      page-break-after: avoid;
    }
    .hl-section-head h2 {
      margin: 0;
      font-size: 9.2pt;
      font-weight: 800;
      color: var(--hl-primary-dark);
    }
    .hl-section-tag {
      font-size: 7.2pt;
      font-weight: 700;
      color: var(--hl-accent-text);
      background: #FDF8E7;
      border: 1px solid #E5CE89;
      padding: 0.3mm 2mm;
      border-radius: 999px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .hl-section-body { padding: 2.2mm 3mm; }
    .hl-kpi-grid {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 2mm;
      margin-top: 2.5mm;
    }
    .hl-kpi-grid-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 2.2mm;
      margin-top: 2.5mm;
    }
    .hl-kpi-card {
      background: var(--hl-surface-muted);
      border: 1px solid var(--hl-border);
      border-top: 3px solid var(--hl-primary);
      border-radius: 5px;
      padding: 1.8mm 1.5mm;
      text-align: center;
      break-inside: avoid;
    }
    .hl-kpi-card.gold { border-top-color: var(--hl-accent); }
    .hl-kpi-card.danger { border-top-color: #B91C1C; background: #FEF2F2; border-color: #FECACA; }
    .hl-kpi-val { font-size: 11.5pt; font-weight: 800; color: var(--hl-primary-dark); line-height: 1.2; }
    .hl-kpi-card.danger .hl-kpi-val { color: #991B1B; }
    .hl-kpi-lbl { font-size: 6.9pt; color: var(--hl-muted); margin-top: 0.6mm; }
    .hl-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 7.5pt;
    }
    .hl-table thead { display: table-header-group; }
    .hl-table tr { break-inside: avoid; page-break-inside: avoid; }
    .hl-table th, .hl-table td {
      border: 1px solid var(--hl-border);
      padding: 1.1mm 1.8mm;
      vertical-align: middle;
    }
    .hl-table th {
      background: #EBF4F1;
      color: var(--hl-primary-dark);
      font-weight: 800;
      text-align: right;
    }
    .hl-table tbody tr:nth-child(even) { background: #FAFDFB; }
    .hl-center { text-align: center !important; }
    .hl-nowrap { white-space: nowrap; }
    .hl-badge {
      display: inline-block;
      padding: 0.3mm 2mm;
      border-radius: 999px;
      font-size: 6.9pt;
      font-weight: 700;
      white-space: nowrap;
      border: 1px solid transparent;
    }
    .hl-badge-pass { background: #DCFCE7; color: #14532D; border-color: #86EFAC; }
    .hl-badge-warn { background: #FEF3C7; color: #92400E; border-color: #FCD34D; }
    .hl-badge-fail { background: #FEE2E2; color: #991B1B; border-color: #FCA5A5; }
    .hl-badge-critical { background: #991B1B; color: #FFFFFF; border-color: #7F1D1D; }
    .hl-badge-neutral { background: #F1F5F9; color: #334155; border-color: #CBD5E1; }
    .hl-badge-emerald { background: #E6F4F1; color: #063330; border-color: #99D5CB; }
    .hl-page-break { page-break-before: always; break-before: page; }
    .hl-footer {
      margin-top: 4mm;
      padding-top: 2.5mm;
      border-top: 1.5px solid var(--hl-border);
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 4mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .hl-signers {
      display: flex;
      gap: 6mm;
      flex: 1;
      justify-content: space-around;
      text-align: center;
    }
    .hl-signer { flex: 1; }
    .hl-signer-role { font-weight: 800; font-size: 8.2pt; color: var(--hl-primary-dark); }
    .hl-signer-name { font-size: 8pt; margin: 1mm 0 2.5mm; color: var(--hl-text); }
    .hl-signer-line { width: 72%; margin: 0 auto; border-bottom: 1px solid #334155; }
    .hl-verify-box {
      display: flex;
      align-items: center;
      gap: 2mm;
      border: 1px dashed var(--hl-primary);
      background: var(--hl-surface-muted);
      border-radius: 5px;
      padding: 1.5mm 2mm;
      flex-shrink: 0;
    }
    .hl-verify-qr { width: 17mm; height: 17mm; flex-shrink: 0; }
    .hl-verify-qr svg { width: 100%; height: 100%; display: block; }
    .hl-verify-meta { font-size: 7pt; line-height: 1.45; display: flex; flex-direction: column; gap: 0.7mm; }
    .hl-verify-title { font-weight: 800; color: var(--hl-primary-dark); }
    .hl-verify-code { font-family: monospace; font-weight: 800; font-size: 7.6pt; color: var(--hl-primary-dark); letter-spacing: 0.03em; }
    .hl-verify-url { font-size: 6.5pt; color: var(--hl-muted); word-break: break-all; max-width: 44mm; }
    .hl-stamp-sig-wrap { display: flex; align-items: center; gap: 3mm; }
    .hl-stamp-box {
      width: 24mm;
      height: 24mm;
      border: 1.2px dashed #64748B;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
      font-size: 6.8pt;
      color: #475569;
    }
    .hl-stamp-box img { max-width: 22mm; max-height: 22mm; object-fit: contain; mix-blend-mode: multiply; }
    .hl-sig-box { text-align: center; min-width: 34mm; }
    .hl-sig-role { font-size: 7.6pt; font-weight: 800; color: var(--hl-primary-dark); }
    .hl-sig-name { font-size: 7.4pt; color: var(--hl-text); }
    .hl-sig-box img { max-width: 32mm; max-height: 12mm; object-fit: contain; mix-blend-mode: multiply; display: block; margin: 1mm auto; }
    .hl-sig-line { height: 7mm; border-bottom: 1px solid #334155; width: 30mm; margin: 1mm auto; }
    .hl-foot-note {
      margin-top: 2mm;
      font-size: 6.8pt;
      color: var(--hl-muted);
      display: flex;
      justify-content: space-between;
      border-top: 1px dotted var(--hl-border);
      padding-top: 1.2mm;
    }
  `;
}

async function renderHealthPdfDocument(
  html: string,
  filename: string,
  options?: HealthPdfRenderOptions,
): Promise<HealthPdfRenderResult> {
  const startedAt = Date.now();
  const pdfBuffer = options?.renderPdf
    ? await options.renderPdf(html)
    : await renderHtmlToPdf(html, {
        format: "A4",
        printBackground: true,
        embedOnlyFonts: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
        scale: 1,
      });
  const elapsedMs = Date.now() - startedAt;
  return {
    pdfBuffer,
    html,
    filename,
    mimeType: "application/pdf",
    bytes: pdfBuffer.byteLength,
    elapsedMs,
  };
}

// ─── Status Label Maps ───────────────────────────────────────────────────────

const JOINT_PLAN_STATUS_META: Record<
  JointPlanProgramStatus,
  { labelAr: string; badgeClass: string }
> = {
  planned: { labelAr: "مخطط", badgeClass: "hl-badge-neutral" },
  in_progress: { labelAr: "قيد التنفيذ", badgeClass: "hl-badge-warn" },
  completed: { labelAr: "مكتمل", badgeClass: "hl-badge-pass" },
  completed_with_impact: { labelAr: "مكتمل بقياس أثر", badgeClass: "hl-badge-emerald" },
};

const TERM_LABELS_AR: Record<"term1" | "term2" | "year_round", string> = {
  term1: "الفصل الأول",
  term2: "الفصل الثاني",
  year_round: "طوال العام",
};

const MINUTE_STATUS_META: Record<
  CommitteeMinuteStatus,
  { labelAr: string; badgeClass: string }
> = {
  draft: { labelAr: "مسودة", badgeClass: "hl-badge-warn" },
  approved: { labelAr: "معتمد", badgeClass: "hl-badge-pass" },
  archived: { labelAr: "مؤرشف", badgeClass: "hl-badge-emerald" },
};

const CANTEEN_ESCALATION_META: Record<
  CanteenEscalationStatus,
  { labelAr: string; badgeClass: string }
> = {
  none: { labelAr: "مستقر — لا يوجد تصعيد", badgeClass: "hl-badge-pass" },
  operator_warning: { labelAr: "تنبيه رسمي لمشغل المقصف", badgeClass: "hl-badge-warn" },
  escalated_to_principal: {
    labelAr: "مصعّد لإدارة المدرسة وسجل SAFE-LOG",
    badgeClass: "hl-badge-critical",
  },
  resolved_verified: { labelAr: "تمت المعالجة والتحقق", badgeClass: "hl-badge-emerald" },
};

// ─── 1. KS-07: 11-Second Executive Health Readiness Report PDF ───────────────

export function buildElevenSecondHealthReportHtml(
  input: ElevenSecondHealthReportInput,
): string {
  const fmt = createNumeralFormatter(input.numeralMode);
  const reportCode = input.reportCode?.trim() || "SERS-HLT-KS07";
  const principalTitleAr = resolvePrincipalTitleAr(input.principalTitleAr);

  // Merge 25 Joint-Plan 1448H programs
  const programMap = new Map<string, JointPlanReportProgramInput>(
    (input.jointPlanPrograms ?? []).map(p => [p.programCode, p]),
  );
  const mergedPrograms = JOINT_PLAN_1448H_PROGRAMS.map(def => {
    const state = programMap.get(def.programCode);
    return {
      def,
      status: state?.status ?? ("planned" as JointPlanProgramStatus),
      participantsCount: state?.participantsCount ?? null,
      impactSummaryAr: state?.impactSummaryAr?.trim() || "",
      preMetricValue: state?.preMetricValue ?? null,
      postMetricValue: state?.postMetricValue ?? null,
      completedAt: state?.completedAt ?? null,
    };
  });
  const completedProgramsCount = mergedPrograms.filter(
    p => p.status === "completed" || p.status === "completed_with_impact",
  ).length;
  const jointPlanPct = Math.round((completedProgramsCount / JOINT_PLAN_1448H_PROGRAMS.length) * 100);

  // Merge 5 Health Committee Minutes
  const minuteMap = new Map<HealthCommitteeMinuteCode, CommitteeMinuteReportStatusInput>(
    (input.committeeMinutes ?? []).map(m => [m.code, m]),
  );
  const mergedMinutes = HEALTH_COMMITTEE_MINUTE_TEMPLATES.map(tpl => {
    const state = minuteMap.get(tpl.code);
    return {
      tpl,
      status: state?.status ?? ("draft" as CommitteeMinuteStatus),
      meetingDate: state?.meetingDate ?? null,
      decisionsCount: state?.decisionsCount ?? null,
      attendeesCount: state?.attendeesCount ?? null,
    };
  });
  const approvedMinutesCount = mergedMinutes.filter(
    m => m.status === "approved" || m.status === "archived",
  ).length;

  // Merge 14 ETEC/Health Standards
  const standardMap = new Map<string, HealthStandardEvidenceInput>(
    (input.standardsEvidence ?? []).map(s => [s.standardCode, s]),
  );
  const mergedStandards = HEALTH_14_STANDARD_LINKS.map(def => {
    const state = standardMap.get(def.standardCode);
    const evidenceCount = state?.evidenceCount ?? 0;
    const ready = state?.ready ?? evidenceCount > 0;
    return {
      def,
      evidenceCount,
      ready,
      notesAr: state?.notesAr?.trim() || "",
    };
  });
  const readyStandardsCount = mergedStandards.filter(s => s.ready).length;
  const readyWeightPct = mergedStandards.reduce(
    (sum, s) => sum + (s.ready ? s.def.weightPct : 0),
    0,
  );

  // PHC SLA Calculation
  const phcTotal = Math.max(0, input.phcReferrals.totalReferrals);
  const phcSlaPct =
    input.phcReferrals.slaCompliancePercent ??
    (phcTotal > 0
      ? Math.round((input.phcReferrals.withinThreeDaySlaCount / phcTotal) * 100)
      : 100);

  // Inventory readiness
  const invTotal = input.screeningAndClinic.inventoryTotalItems ?? 0;
  const invValid = input.screeningAndClinic.inventoryValidItems ?? invTotal;
  const invReadyPct = invTotal > 0 ? Math.round((invValid / invTotal) * 100) : 100;

  // Vaccination summary
  const vacTotal = input.screeningAndClinic.vaccinationTotalConsents ?? 0;
  const vacConsented = input.screeningAndClinic.vaccinationConsentedCount ?? 0;
  const vacDeclined = input.screeningAndClinic.vaccinationDeclinedCount ?? 0;

  const canteenEsc = CANTEEN_ESCALATION_META[input.canteen.escalationStatus];
  const headerHtml = buildIndependentSchoolHeaderHtml(
    input,
    {
      docCode: reportCode,
      subtitleDefaultAr: "وحدة التوجيه الصحي المدرسي — منصة سيرس SERS",
      dateLabelAr: "تاريخ الإصدار",
    },
    fmt,
  );

  const programsRowsHtml = mergedPrograms
    .map(item => {
      const st = JOINT_PLAN_STATUS_META[item.status];
      let kpiText = "—";
      if (item.preMetricValue != null && item.postMetricValue != null) {
        kpiText = `${fmt(item.preMetricValue)}% ← ${fmt(item.postMetricValue)}%`;
      } else if (item.impactSummaryAr) {
        kpiText = item.impactSummaryAr;
      } else if (item.participantsCount != null && item.participantsCount > 0) {
        kpiText = `${fmt(item.participantsCount)} مستفيد`;
      }
      return `<tr>
        <td class="hl-center hl-nowrap"><strong>${escapeHtml(fmt(item.def.ordinal))}</strong></td>
        <td class="hl-nowrap"><bdi dir="ltr">${escapeHtml(item.def.programCode)}</bdi></td>
        <td>${escapeHtml(fmt(item.def.titleAr))}</td>
        <td class="hl-nowrap">${escapeHtml(item.def.domainAr)}</td>
        <td class="hl-center hl-nowrap">${escapeHtml(TERM_LABELS_AR[item.def.recommendedTerm])}</td>
        <td class="hl-center hl-nowrap"><span class="hl-badge ${st.badgeClass}">${escapeHtml(st.labelAr)}</span></td>
        <td>${escapeHtml(fmt(kpiText))}</td>
      </tr>`;
    })
    .join("");

  const minutesRowsHtml = mergedMinutes
    .map(item => {
      const st = MINUTE_STATUS_META[item.status];
      return `<tr>
        <td class="hl-center hl-nowrap"><bdi dir="ltr"><strong>${escapeHtml(item.tpl.code)}</strong></bdi></td>
        <td>${escapeHtml(fmt(item.tpl.titleAr))}</td>
        <td class="hl-nowrap">${escapeHtml(fmt(item.tpl.meetingPeriodAr))}</td>
        <td class="hl-center hl-nowrap">${escapeHtml(item.meetingDate ? fmt(item.meetingDate) : "—")}</td>
        <td class="hl-center hl-nowrap"><span class="hl-badge ${st.badgeClass}">${escapeHtml(st.labelAr)}</span></td>
      </tr>`;
    })
    .join("");

  const standardsRowsHtml = mergedStandards
    .map(item => {
      const statusBadge = item.ready
        ? `<span class="hl-badge hl-badge-pass">مستوفى (${escapeHtml(fmt(item.evidenceCount))})</span>`
        : `<span class="hl-badge hl-badge-warn">قيد الاستكمال</span>`;
      const specialTag = item.def.isHealthSpecialized
        ? ` <span class="hl-badge hl-badge-emerald">تخصصي صحي</span>`
        : "";
      return `<tr>
        <td class="hl-center hl-nowrap"><strong>${escapeHtml(fmt(item.def.ordinal))}</strong></td>
        <td class="hl-nowrap"><bdi dir="ltr">${escapeHtml(item.def.standardCode)}</bdi></td>
        <td>${escapeHtml(fmt(item.def.titleAr))}${specialTag}</td>
        <td class="hl-center hl-nowrap"><strong>${escapeHtml(fmt(item.def.weightPct))}%</strong></td>
        <td style="font-size:6.8pt;"><bdi dir="ltr">${escapeHtml(item.def.etecIndicatorCodes.join(" · "))}</bdi></td>
        <td>${escapeHtml(fmt(item.notesAr || item.def.automatedEvidenceSourceAr))}</td>
        <td class="hl-center hl-nowrap">${statusBadge}</td>
      </tr>`;
    })
    .join("");

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>التقرير التنفيذي لجاهزية الصحة المدرسية — ${escapeHtml(input.schoolName)}</title>
  <style>
    @page { size: A4 portrait; margin: 9mm 10mm; }
    ${buildSharedBaseStyles()}
    .hl-two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; margin-top: 2.8mm; }
    .hl-stat-list { width: 100%; border-collapse: collapse; font-size: 7.8pt; }
    .hl-stat-list td { padding: 1.1mm 1.5mm; border-bottom: 1px dashed #D7E5DE; }
    .hl-stat-list tr:last-child td { border-bottom: none; }
    .hl-stat-val { text-align: left; font-weight: 800; color: var(--hl-primary-dark); white-space: nowrap; }
    .hl-progress-track {
      height: 6px;
      background: #E2ECE8;
      border-radius: 999px;
      overflow: hidden;
      margin-top: 1.5mm;
    }
    .hl-progress-fill {
      height: 100%;
      background: linear-gradient(90deg, var(--hl-primary) 0%, var(--hl-accent) 100%);
      border-radius: 999px;
    }
    .hl-compact-table th, .hl-compact-table td {
      padding: 0.85mm 1.4mm;
      font-size: 7.1pt;
      line-height: 1.32;
    }
  </style>
</head>
<body>
  <main class="hl-doc" data-sers-health-doc="KS-07" dir="rtl">
    <!-- PAGE 1: Executive Overview, Anonymized KPIs, Canteen, PHC SLA, 5 Minutes -->
    ${headerHtml}

    <div class="hl-title-banner">
      <div>
        <h1>التقرير التنفيذي الشامل لجاهزية الصحة المدرسية (1448هـ)</h1>
        <p>تقرير قيادي منزوع الهوية — الخطة المشتركة (25 برنامجًا) · العيادة والإحالات · المقصف (م ن 107) · المحاضر والمعايير الـ 14</p>
      </div>
      <span class="hl-pdpl-pill">KS-07 · PDPL مُوثَّق</span>
    </div>

    <div class="hl-pdpl-strip">
      <span><strong>ضمان الخصوصية (PDPL — LOG-09 / LOG-11):</strong> جميع مؤشرات هذا التقرير إحصائية تجميعية منزوعة الهوية بالكامل، وتخلو تمامًا من أسماء الطلبة أو أي ألفاظ طبية تشخيصية فردية.</span>
      <span class="hl-badge hl-badge-pass">0 تسرب تشخيصي</span>
    </div>

    <div class="hl-kpi-grid">
      <div class="hl-kpi-card gold">
        <div class="hl-kpi-val">${escapeHtml(fmt(jointPlanPct))}%</div>
        <div class="hl-kpi-lbl">إنجاز الخطة المشتركة (${escapeHtml(fmt(completedProgramsCount))}/${escapeHtml(fmt(JOINT_PLAN_1448H_PROGRAMS.length))})</div>
      </div>
      <div class="hl-kpi-card ${input.canteen.escalationStatus === "escalated_to_principal" ? "danger" : ""}">
        <div class="hl-kpi-val">${escapeHtml(fmt(input.canteen.averageScorePercent))}%</div>
        <div class="hl-kpi-lbl">متوسط التزام المقصف <span class="hl-nowrap">(م ن 107)</span></div>
      </div>
      <div class="hl-kpi-card ${input.phcReferrals.overdueCount > 0 ? "danger" : ""}">
        <div class="hl-kpi-val">${escapeHtml(fmt(phcSlaPct))}%</div>
        <div class="hl-kpi-lbl">التزام إحالات المركز الصحي (3 أيام)</div>
      </div>
      <div class="hl-kpi-card">
        <div class="hl-kpi-val">${escapeHtml(fmt(input.screeningAndClinic.activeSafetyBadgesCount))}</div>
        <div class="hl-kpi-lbl">شارات السلامة الوقائية (PDPL)</div>
      </div>
      <div class="hl-kpi-card">
        <div class="hl-kpi-val">${escapeHtml(fmt(approvedMinutesCount))}/${escapeHtml(fmt(HEALTH_COMMITTEE_MINUTE_TEMPLATES.length))}</div>
        <div class="hl-kpi-lbl">محاضر اللجنة الصحية المعتمدة</div>
      </div>
      <div class="hl-kpi-card gold">
        <div class="hl-kpi-val">${escapeHtml(fmt(readyStandardsCount))}/${escapeHtml(fmt(HEALTH_14_STANDARD_LINKS.length))}</div>
        <div class="hl-kpi-lbl">جاهزية المعايير الـ 14 (${escapeHtml(fmt(readyWeightPct))}%)</div>
      </div>
    </div>

    <div class="hl-two-col">
      <section class="hl-section" style="margin-top:0;">
        <div class="hl-section-head">
          <h2>1. الحصر الصحي والعيادة والمخزون (مؤشرات مجمّعة منزوعة الهوية)</h2>
          <span class="hl-section-tag">PDPL</span>
        </div>
        <div class="hl-section-body">
          <table class="hl-stat-list">
            <tbody>
              ${input.screeningAndClinic.totalEnrolledStudents != null ? `<tr><td>إجمالي طلبة المدرسة</td><td class="hl-stat-val">${escapeHtml(fmt(input.screeningAndClinic.totalEnrolledStudents))}</td></tr>` : ""}
              <tr><td>استجابات حملة الحصر الصحي للـ 16 حالة (QR)</td><td class="hl-stat-val">${escapeHtml(fmt(input.screeningAndClinic.qrIntakeSubmissionsCount))}</td></tr>
              <tr><td>الحالات النشطة الموثّقة بالخزنة السرية (إجمالي عددي فقط)</td><td class="hl-stat-val">${escapeHtml(fmt(input.screeningAndClinic.verifiedActiveCasesCount))}</td></tr>
              <tr><td>شارات السلامة غير التشخيصية / الإعفاء والتعديل البدني</td><td class="hl-stat-val">${escapeHtml(fmt(input.screeningAndClinic.activeSafetyBadgesCount))} (${escapeHtml(fmt(input.screeningAndClinic.peExemptionsCount ?? 0))} إعفاء · ${escapeHtml(fmt(input.screeningAndClinic.peModifiedCount ?? 0))} تعديل)</td></tr>
              <tr><td>إجمالي زيارات العيادة المدرسية (بموافقة دوائية موثقة)</td><td class="hl-stat-val">${escapeHtml(fmt(input.screeningAndClinic.clinicVisitsTotal))} (${escapeHtml(fmt(input.screeningAndClinic.clinicVisitsWithConsentCount ?? 0))})</td></tr>
              <tr><td>تنبيهات أنماط الزيارات المتكررة / الطارئة</td><td class="hl-stat-val">${escapeHtml(fmt(input.screeningAndClinic.activePatternAlertsCount ?? 0))} تنبيه · ${escapeHtml(fmt(input.screeningAndClinic.urgentVisitsCount ?? 0))} طارئة</td></tr>
              <tr><td>جاهزية جرد العيادة والإسعافات (HLT-INV)</td><td class="hl-stat-val">${escapeHtml(fmt(invReadyPct))}% (${escapeHtml(fmt(invValid))}/${escapeHtml(fmt(invTotal))} · ${escapeHtml(fmt(input.screeningAndClinic.inventoryExpiredLockedCount ?? 0))} مقفل)</td></tr>
              <tr><td>موافقات حملات التحصين والتطعيم (QR)</td><td class="hl-stat-val">${escapeHtml(fmt(vacConsented))} موافقة · ${escapeHtml(fmt(vacDeclined))} اعتذار (من ${escapeHtml(fmt(vacTotal))})</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="hl-section" style="margin-top:0;">
        <div class="hl-section-head">
          <h2>2. المقصف (م ن 107) وإحالات المركز الصحي (SLA 3 أيام)</h2>
          <span class="hl-section-tag">SAFE-LOG · PHC</span>
        </div>
        <div class="hl-section-body">
          <table class="hl-stat-list">
            <tbody>
              <tr><td>عدد جولات الفحص اليومي للمقصف (م ن 107)</td><td class="hl-stat-val">${escapeHtml(fmt(input.canteen.totalInspections))} جولة</td></tr>
              <tr><td>أحدث درجة التزام للمقصف (${escapeHtml(input.canteen.latestInspectionDate ? fmt(input.canteen.latestInspectionDate) : "آخر جولة")})</td><td class="hl-stat-val">${input.canteen.latestScorePercent != null ? `${escapeHtml(fmt(input.canteen.latestScorePercent))}%` : "—"}</td></tr>
              <tr><td>المخالفات الحرجة / أيام الإخفاق المتتالية</td><td class="hl-stat-val">${escapeHtml(fmt(input.canteen.criticalFailuresTotal))} حرجة · ${escapeHtml(fmt(input.canteen.consecutiveFailCount))} متتالية</td></tr>
              <tr><td>حالة التصعيد وبلاغات الأمن والسلامة (SAFE-LOG)</td><td class="hl-stat-val"><span class="hl-badge ${canteenEsc.badgeClass}">${escapeHtml(canteenEsc.labelAr)}</span> (${escapeHtml(fmt(input.canteen.safeLogEscalationsCount))})</td></tr>
              <tr><td>التنبيهات الغذائية العامة المجهولة للمقصف</td><td class="hl-stat-val">${escapeHtml(fmt(input.canteen.anonymousAllergenAlertsActiveCount ?? 0))} تنبيه عام</td></tr>
              <tr><td>إجمالي إحالات مركز الرعاية الصحية الأولية (PHC)</td><td class="hl-stat-val">${escapeHtml(fmt(phcTotal))} إحالة</td></tr>
              <tr><td>الإحالات المغلقة / المستوفاة ضمن مهلة 3 أيام عمل</td><td class="hl-stat-val">${escapeHtml(fmt(input.phcReferrals.closedOrRepliedCount))} مغلقة · ${escapeHtml(fmt(input.phcReferrals.withinThreeDaySlaCount))} ضمن المهلة</td></tr>
              <tr><td>الإحالات المتأخرة عن مهلة 3 أيام عمل</td><td class="hl-stat-val">${input.phcReferrals.overdueCount > 0 ? `<span class="hl-badge hl-badge-fail">${escapeHtml(fmt(input.phcReferrals.overdueCount))} متأخرة</span>` : `<span class="hl-badge hl-badge-pass">0 متأخرة</span>`}</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <section class="hl-section">
      <div class="hl-section-head">
        <h2>3. حالة محاضر لجنة الصحة المدرسية الخمسة (HCM-01 .. HCM-05)</h2>
        <span class="hl-section-tag">${escapeHtml(fmt(approvedMinutesCount))} من 5 معتمدة</span>
      </div>
      <div class="hl-section-body" style="padding:1.5mm 2mm;">
        <table class="hl-table">
          <thead>
            <tr>
              <th class="hl-center hl-nowrap">الرمز</th>
              <th>عنوان المحضر الرسمي</th>
              <th class="hl-nowrap">موعد الانعقاد النظامي</th>
              <th class="hl-center hl-nowrap">تاريخ التوثيق</th>
              <th class="hl-center hl-nowrap">الحالة</th>
            </tr>
          </thead>
          <tbody>${minutesRowsHtml}</tbody>
        </table>
      </div>
    </section>

    ${
      input.executiveSummaryNotesAr?.trim()
        ? `<section class="hl-section">
            <div class="hl-section-head"><h2>ملخص الموجه الصحي والتوصيات التنفيذية</h2></div>
            <div class="hl-section-body" style="font-size:8pt;">${escapeHtml(fmt(input.executiveSummaryNotesAr.trim()))}</div>
          </section>`
        : ""
    }

    <!-- PAGE 2: 25 Named Joint-Plan 1448H Programs -->
    <div class="hl-page-break"></div>
    ${headerHtml}

    <section class="hl-section" style="margin-top:3mm;">
      <div class="hl-section-head">
        <h2>4. جدول متابعة برامج الخطة المشتركة للصحة المدرسية 1448هـ (25 برنامجًا مسمّى)</h2>
        <span class="hl-section-tag">الإنجاز: ${escapeHtml(fmt(completedProgramsCount))}/${escapeHtml(fmt(JOINT_PLAN_1448H_PROGRAMS.length))} (${escapeHtml(fmt(jointPlanPct))}%)</span>
      </div>
      <div class="hl-section-body" style="padding:1.5mm 2mm;">
        <div class="hl-progress-track" style="margin-bottom:2mm;">
          <div class="hl-progress-fill" style="width:${Math.min(100, Math.max(0, jointPlanPct))}%;"></div>
        </div>
        <table class="hl-table hl-compact-table">
          <thead>
            <tr>
              <th class="hl-center hl-nowrap">#</th>
              <th class="hl-nowrap">الرمز</th>
              <th>اسم البرنامج الصحي المعتمد (1448هـ)</th>
              <th class="hl-nowrap">المجال</th>
              <th class="hl-center hl-nowrap">الفترة</th>
              <th class="hl-center hl-nowrap">الحالة</th>
              <th>مؤشر الأثر / الإنجاز</th>
            </tr>
          </thead>
          <tbody>${programsRowsHtml}</tbody>
        </table>
      </div>
    </section>

    <!-- PAGE 3: 14 ETEC / Health Performance Standards Checklist + Signers -->
    <div class="hl-page-break"></div>
    ${headerHtml}

    <section class="hl-section" style="margin-top:3mm;">
      <div class="hl-section-head">
        <h2>5. قائمة شواهد المعايير الـ 14 للأداء الوظيفي ومؤشرات التقويم المدرسي (ETEC)</h2>
        <span class="hl-section-tag">الجاهزية: ${escapeHtml(fmt(readyStandardsCount))}/14 · الوزن المستوفى ${escapeHtml(fmt(readyWeightPct))}%</span>
      </div>
      <div class="hl-section-body" style="padding:1.5mm 2mm;">
        <table class="hl-table hl-compact-table">
          <thead>
            <tr>
              <th class="hl-center hl-nowrap">#</th>
              <th class="hl-nowrap">رمز المعيار</th>
              <th>عنوان المعيار الوظيفي</th>
              <th class="hl-center hl-nowrap">الوزن</th>
              <th class="hl-nowrap">مؤشرات ETEC</th>
              <th>مصدر الشاهد الآلي في منصة سيرس</th>
              <th class="hl-center hl-nowrap">الجاهزية</th>
            </tr>
          </thead>
          <tbody>${standardsRowsHtml}</tbody>
        </table>
      </div>
    </section>

    <footer class="hl-footer">
      <div class="hl-signers">
        <div class="hl-signer">
          <div class="hl-signer-role">الموجه / الموجهة الصحية</div>
          <div class="hl-signer-name">${escapeHtml(fmt(input.healthCounselorName?.trim() || "..............................."))}</div>
          <div class="hl-signer-line"></div>
        </div>
        <div class="hl-signer">
          <div class="hl-signer-role">${escapeHtml(fmt(principalTitleAr))}</div>
          <div class="hl-signer-name">${escapeHtml(fmt(input.principalName?.trim() || "..............................."))}</div>
          <div class="hl-signer-line"></div>
        </div>
      </div>
      ${buildStampSignatureHtml(input.stampSignature)}
      ${buildVerifyQrFooterHtml(input.verifyCode12, input.verifyUrl)}
    </footer>

    <div class="hl-foot-note">
      <span>وثيقة مستقلة صادرة عن وحدة الصحة المدرسية — منصة سيرس SERS (ملخص منزوع الهوية متوافق مع نظام PDPL).</span>
      <span>الرمز المرجعي: <bdi dir="ltr">${escapeHtml(reportCode)}</bdi></span>
    </div>
  </main>
</body>
</html>`;

  assertHealthPdfPayloadClean(input, html, "KS-07-eleven-second-report");
  return html;
}

export async function renderElevenSecondHealthReportPdf(
  input: ElevenSecondHealthReportInput,
  options?: HealthPdfRenderOptions,
): Promise<HealthPdfRenderResult> {
  const html = buildElevenSecondHealthReportHtml(input);
  const code = sanitizeFilenameSegment(input.reportCode || "KS07");
  const datePart = sanitizeFilenameSegment(input.gregorianDate || defaultIsoDate());
  return renderHealthPdfDocument(html, `sers-health-report-${code}-${datePart}.pdf`, options);
}

// ─── 2. Official Canteen Inspection `م ن 107` PDF ────────────────────────────

export function buildCanteen107Html(input: Canteen107PdfInput): string {
  const fmt = createNumeralFormatter(input.numeralMode);
  const principalTitleAr = resolvePrincipalTitleAr(input.principalTitleAr);

  const entryByCode = new Map<string, CanteenChecklistEntry>(
    input.entries.map(e => [e.code, e]),
  );

  const mergedEntries = CANTEEN_MN107_CHECKLIST.map(def => {
    const submitted = entryByCode.get(def.code);
    return {
      def,
      passed: submitted ? submitted.passed : true,
      noteAr: submitted?.noteAr?.trim() || "",
    };
  });

  const computed = evaluateCanteenChecklist(
    mergedEntries.map(item => ({
      code: item.def.code,
      passed: item.passed,
      isCritical: item.def.isCritical,
    })),
  );

  const scorePercent = input.scorePercent ?? computed.scorePercent;
  const criticalFailuresCount = input.criticalFailuresCount ?? computed.criticalFailuresCount;
  const consecutiveFailCount = input.consecutiveFailCount ?? 0;
  const escalationStatus: CanteenEscalationStatus =
    input.escalationStatus ??
    (criticalFailuresCount >= 1 || consecutiveFailCount >= 2
      ? "escalated_to_principal"
      : scorePercent < 80
        ? "operator_warning"
        : "none");

  const isEscalated =
    escalationStatus === "escalated_to_principal" ||
    input.linkedSafeLogRecordId != null ||
    criticalFailuresCount >= 1 ||
    consecutiveFailCount >= 2;
  const isPass = criticalFailuresCount === 0 && scorePercent >= 80;
  const escalationMeta = CANTEEN_ESCALATION_META[escalationStatus];

  const headerHtml = buildIndependentSchoolHeaderHtml(
    input,
    {
      docCode: "SERS-HLT-MN107",
      subtitleDefaultAr: "استمارة الفحص اليومي للمقصف المدرسي (نموذج م ن 107)",
      dateLabelAr: "تاريخ الفحص",
      dateValueAr: input.hijriDate?.trim() || input.inspectionDate,
    },
    fmt,
  );

  // Group 32 items by their 5 sections
  const sectionsOrder: Array<{ id: string; titleAr: string; rows: typeof mergedEntries }> = [];
  const sectionBucket = new Map<string, { id: string; titleAr: string; rows: typeof mergedEntries }>();
  for (const item of mergedEntries) {
    let bucket = sectionBucket.get(item.def.sectionId);
    if (!bucket) {
      bucket = { id: item.def.sectionId, titleAr: item.def.sectionAr, rows: [] };
      sectionBucket.set(item.def.sectionId, bucket);
      sectionsOrder.push(bucket);
    }
    bucket.rows.push(item);
  }

  const checklistRowsHtml = sectionsOrder
    .map((sec, secIdx) => {
      const secHeaderRow = `<tr class="hl-sec-row"><td colspan="6"><strong>القسم ${escapeHtml(fmt(secIdx + 1))}: ${escapeHtml(sec.titleAr)}</strong></td></tr>`;
      const itemRows = sec.rows
        .map(row => {
          const critBadge = row.def.isCritical
            ? `<span class="hl-badge hl-badge-critical">بند حرج</span>`
            : `<span class="hl-badge hl-badge-neutral">قياسي</span>`;
          const statusBadge = row.passed
            ? `<span class="hl-badge hl-badge-pass">مطابق</span>`
            : row.def.isCritical
              ? `<span class="hl-badge hl-badge-critical">غير مطابق — حرج</span>`
              : `<span class="hl-badge hl-badge-fail">غير مطابق</span>`;
          return `<tr class="${!row.passed ? "hl-row-fail" : ""}">
            <td class="hl-center hl-nowrap"><bdi dir="ltr">${escapeHtml(row.def.code)}</bdi></td>
            <td>${escapeHtml(fmt(row.def.labelAr))}</td>
            <td class="hl-center hl-nowrap">${critBadge}</td>
            <td class="hl-center hl-nowrap">${escapeHtml(fmt(row.def.weight))}</td>
            <td class="hl-center hl-nowrap">${statusBadge}</td>
            <td>${escapeHtml(fmt(row.noteAr || "—"))}</td>
          </tr>`;
        })
        .join("");
      return secHeaderRow + itemRows;
    })
    .join("");

  const safeLogStampHtml = isEscalated
    ? `<div class="hl-safelog-stamp" data-safe-log-escalated="true">
        <div class="hl-safelog-stamp-badge">ختم تصعيد SAFE-LOG</div>
        <div class="hl-safelog-stamp-body">
          <strong>تصعيد تلقائي إلزامي إلى سجل الأمن والسلامة (SAFE-LOG) وإدارة المدرسة</strong>
          <div>
            الحالة: ${escapeHtml(escalationMeta.labelAr)}
            ${input.linkedSafeLogRecordId != null ? ` · رقم البلاغ المرجعي: <bdi dir="ltr"><strong>SAFE-LOG-${escapeHtml(String(input.linkedSafeLogRecordId))}</strong></bdi>` : ""}
            · مخالفات حرجة: ${escapeHtml(fmt(criticalFailuresCount))} · إخفاق متتالٍ: ${escapeHtml(fmt(consecutiveFailCount))} يوم.
            لا يُغلق البلاغ إلا بعد إعادة فحص ناجح موثق بشاهد معالجة.
          </div>
        </div>
      </div>`
    : "";

  const allergenNoticesHtml =
    (input.anonymousAllergenRemindersAr?.length ?? 0) > 0
      ? `<section class="hl-section">
          <div class="hl-section-head">
            <h2>تنبيهات السلامة الغذائية العامة للمقصف (مجهولة المصدر — PDPL)</h2>
            <span class="hl-section-tag">بدون بيانات طلاب</span>
          </div>
          <div class="hl-section-body">
            <ul style="margin:0;padding-right:4.5mm;font-size:7.8pt;">
              ${input.anonymousAllergenRemindersAr!
                .map(n => `<li style="margin-bottom:0.8mm;">${escapeHtml(fmt(n))}</li>`)
                .join("")}
            </ul>
          </div>
        </section>`
      : "";

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>استمارة فحص المقصف المدرسي م ن 107 — ${escapeHtml(input.schoolName)}</title>
  <style>
    @page { size: A4 portrait; margin: 9mm 10mm; }
    ${buildSharedBaseStyles()}
    .hl-sec-row td {
      background: #DFECE8 !important;
      color: var(--hl-primary-dark);
      font-size: 7.8pt;
      padding: 1.2mm 2mm !important;
    }
    .hl-row-fail td { background: #FFF5F5 !important; }
    .hl-compact-107 th, .hl-compact-107 td {
      padding: 0.9mm 1.5mm;
      font-size: 7.2pt;
      line-height: 1.32;
    }
    .hl-safelog-stamp {
      margin-top: 2.8mm;
      border: 2px solid #991B1B;
      background: #FEF2F2;
      border-radius: 6px;
      padding: 2.2mm 3mm;
      display: flex;
      align-items: center;
      gap: 3.5mm;
      break-inside: avoid;
    }
    .hl-safelog-stamp-badge {
      border: 2px double #991B1B;
      color: #991B1B;
      background: #FFFFFF;
      padding: 1.5mm 3mm;
      border-radius: 5px;
      font-weight: 900;
      font-size: 8.5pt;
      white-space: nowrap;
      transform: rotate(-3deg);
    }
    .hl-safelog-stamp-body { font-size: 7.7pt; color: #7F1D1D; line-height: 1.45; }
    .hl-operator-ack {
      margin-top: 3mm;
      border: 1.5px solid var(--hl-primary);
      background: var(--hl-surface-muted);
      border-radius: 6px;
      padding: 2.4mm 3.5mm;
      break-inside: avoid;
    }
    .hl-operator-ack h3 {
      margin: 0 0 1.2mm;
      font-size: 8.6pt;
      color: var(--hl-primary-dark);
    }
    .hl-ack-grid {
      display: grid;
      grid-template-columns: 1.2fr 1fr 1fr;
      gap: 3mm;
      margin-top: 2mm;
      font-size: 7.8pt;
    }
  </style>
</head>
<body>
  <main class="hl-doc" data-sers-health-doc="MN-107" dir="rtl">
    ${headerHtml}

    <div class="hl-title-banner">
      <div>
        <h1>استمارة الفحص اليومي للمقصف المدرسي (م ن 107)</h1>
        <p>قائمة التحقق المعتمدة للاشتراطات الصحية والغذائية والتبريد والنظافة (${escapeHtml(fmt(CANTEEN_MN107_CHECKLIST.length))} بندًا مرجعيًا)</p>
      </div>
      <span class="hl-pdpl-pill">${isPass ? "نتيجة الفحص: مطابق" : "نتيجة الفحص: غير مطابق"}</span>
    </div>

    <div class="hl-kpi-grid-4">
      <div class="hl-kpi-card ${scorePercent < 80 ? "danger" : "gold"}">
        <div class="hl-kpi-val">${escapeHtml(fmt(scorePercent))}%</div>
        <div class="hl-kpi-lbl">نسبة الالتزام الإجمالية</div>
      </div>
      <div class="hl-kpi-card">
        <div class="hl-kpi-val">${escapeHtml(fmt(computed.passedCount))}/${escapeHtml(fmt(computed.totalCount))}</div>
        <div class="hl-kpi-lbl">البنود المطابقة</div>
      </div>
      <div class="hl-kpi-card ${criticalFailuresCount > 0 ? "danger" : ""}">
        <div class="hl-kpi-val">${escapeHtml(fmt(criticalFailuresCount))}</div>
        <div class="hl-kpi-lbl">المخالفات الحرجة</div>
      </div>
      <div class="hl-kpi-card ${consecutiveFailCount >= 2 ? "danger" : ""}">
        <div class="hl-kpi-val">${escapeHtml(fmt(consecutiveFailCount))}</div>
        <div class="hl-kpi-lbl">أيام الإخفاق المتتالية</div>
      </div>
    </div>

    ${safeLogStampHtml}
    ${allergenNoticesHtml}

    <section class="hl-section">
      <div class="hl-section-head">
        <h2>تفاصيل بنود الفحص الميداني (نموذج م ن 107)</h2>
        <span class="hl-section-tag">القائم بالفحص: ${escapeHtml(fmt(input.inspectorName))}</span>
      </div>
      <div class="hl-section-body" style="padding:1.2mm 1.8mm;">
        <table class="hl-table hl-compact-107">
          <thead>
            <tr>
              <th class="hl-center hl-nowrap">الرمز</th>
              <th>بند الاشتراط الصحي والغذائي</th>
              <th class="hl-center hl-nowrap">التصنيف</th>
              <th class="hl-center hl-nowrap">الوزن</th>
              <th class="hl-center hl-nowrap">الحالة</th>
              <th>الملاحظات</th>
            </tr>
          </thead>
          <tbody>${checklistRowsHtml}</tbody>
        </table>
      </div>
    </section>

    ${
      input.generalNotesAr?.trim()
        ? `<section class="hl-section">
            <div class="hl-section-head"><h2>ملاحظات وتوصيات الفحص اليومي</h2></div>
            <div class="hl-section-body" style="font-size:8pt;">${escapeHtml(fmt(input.generalNotesAr.trim()))}</div>
          </section>`
        : ""
    }

    <section class="hl-operator-ack" data-operator-ack="true">
      <h3>إقرار مشغل المقصف المدرسي بالاطلاع والالتزام</h3>
      <div style="font-size:7.8pt;color:var(--hl-text);">
        أقرّ أنا ممثل مشغل المقصف المدرسي بالاطلاع على نتائج الفحص اليومي وفق استمارة (م ن 107) أعلاه، والالتزام بمعالجة جميع الملاحظات المرصودة فورًا قبل إعادة التشغيل.
      </div>
      <div class="hl-ack-grid">
        <div><strong>اسم المشغل / الممثل:</strong> ${escapeHtml(fmt(input.operatorName?.trim() || "..............................."))}</div>
        <div><strong>حالة الإقرار الإلكتروني:</strong> ${input.operatorAcknowledged ? `<span class="hl-badge hl-badge-pass">تم الإقرار والاطلاع</span>` : `<span class="hl-badge hl-badge-warn">بانتظار التوقيع الخطي</span>`}</div>
        <div><strong>توقيع مشغل المقصف:</strong> ___________________</div>
      </div>
    </section>

    <footer class="hl-footer">
      <div class="hl-signers">
        <div class="hl-signer">
          <div class="hl-signer-role">${escapeHtml(fmt(input.inspectorRoleAr?.trim() || "الموجه / الموجهة الصحية"))}</div>
          <div class="hl-signer-name">${escapeHtml(fmt(input.inspectorName))}</div>
          <div class="hl-signer-line"></div>
        </div>
        <div class="hl-signer">
          <div class="hl-signer-role">${escapeHtml(fmt(principalTitleAr))}</div>
          <div class="hl-signer-name">${escapeHtml(fmt(input.principalName?.trim() || "..............................."))}</div>
          <div class="hl-signer-line"></div>
        </div>
      </div>
      ${buildStampSignatureHtml(input.stampSignature)}
      ${buildVerifyQrFooterHtml(input.verifyCode12, input.verifyUrl)}
    </footer>

    <div class="hl-foot-note">
      <span>وثيقة رقابة صحية مدرسية مستقلة — منصة سيرس SERS (المعيار SA-HEALTH-PERF-14 · ETEC 4-2-1-1).</span>
      <span>تاريخ الجولة: <bdi dir="ltr">${escapeHtml(input.inspectionDate)}</bdi></span>
    </div>
  </main>
</body>
</html>`;

  assertHealthPdfPayloadClean(input, html, "canteen-mn107");
  return html;
}

export async function renderCanteen107Pdf(
  input: Canteen107PdfInput,
  options?: HealthPdfRenderOptions,
): Promise<HealthPdfRenderResult> {
  const html = buildCanteen107Html(input);
  const datePart = sanitizeFilenameSegment(input.inspectionDate || defaultIsoDate());
  return renderHealthPdfDocument(html, `sers-canteen-mn107-${datePart}.pdf`, options);
}

// ─── 3. Official Health Committee Minute PDF (HCM-01 .. HCM-05) ──────────────

export function buildHealthCommitteeMinuteHtml(
  input: HealthCommitteeMinutePdfInput,
): string {
  const fmt = createNumeralFormatter(input.numeralMode);
  const principalTitleAr = resolvePrincipalTitleAr(input.principalTitleAr);
  const template =
    HEALTH_COMMITTEE_MINUTE_TEMPLATES.find(t => t.code === input.minuteCode) ??
    HEALTH_COMMITTEE_MINUTE_TEMPLATES[0]!;

  const titleAr = input.titleAr?.trim() || template.titleAr;
  const status = input.status ?? "approved";
  const statusMeta = MINUTE_STATUS_META[status];
  const agendaItems =
    input.agendaItems && input.agendaItems.length > 0
      ? input.agendaItems
      : template.defaultAgendaAr;
  const decisions =
    input.decisions && input.decisions.length > 0
      ? input.decisions
      : template.defaultDecisionsTemplateAr;
  const linkedStandards =
    input.linkedStandardCodes && input.linkedStandardCodes.length > 0
      ? input.linkedStandardCodes
      : template.linkedStandardCodes;

  const attendees: readonly HealthCommitteeAttendee[] =
    input.attendees && input.attendees.length > 0
      ? input.attendees
      : template.defaultAttendeeRolesAr.map(roleAr => ({
          name: "",
          roleAr,
          attended: true,
        }));

  const docCode = `SERS-HLT-${input.minuteCode}`;
  const headerHtml = buildIndependentSchoolHeaderHtml(
    input,
    {
      docCode,
      subtitleDefaultAr: "لجنة الصحة المدرسية — منصة سيرس SERS",
      dateLabelAr: "تاريخ الاجتماع",
      dateValueAr: input.hijriDate?.trim() || input.meetingDate,
    },
    fmt,
  );

  const attendeesRowsHtml = attendees
    .map(
      (att, idx) => `<tr>
        <td class="hl-center hl-nowrap">${escapeHtml(fmt(idx + 1))}</td>
        <td>${escapeHtml(fmt(att.roleAr))}</td>
        <td>${escapeHtml(fmt(att.name?.trim() || "..............................."))}</td>
        <td class="hl-center hl-nowrap">${att.attended ? `<span class="hl-badge hl-badge-pass">حاضر</span>` : `<span class="hl-badge hl-badge-neutral">معتذر</span>`}</td>
        <td class="hl-center" style="min-width:26mm;">&nbsp;</td>
      </tr>`,
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(titleAr)} — ${escapeHtml(input.schoolName)}</title>
  <style>
    @page { size: A4 portrait; margin: 9mm 10mm; }
    ${buildSharedBaseStyles()}
    .hl-meta-table { width: 100%; border-collapse: collapse; margin-top: 2.5mm; font-size: 8pt; }
    .hl-meta-table th, .hl-meta-table td { border: 1px solid var(--hl-border); padding: 1.3mm 2.2mm; }
    .hl-meta-table th { background: var(--hl-surface-muted); color: var(--hl-primary-dark); width: 18%; font-weight: 800; }
    .hl-ordered-list { margin: 0; padding-right: 5mm; font-size: 8.3pt; line-height: 1.55; }
    .hl-ordered-list li { margin-bottom: 1.2mm; }
    .hl-std-tags { display: flex; flex-wrap: wrap; gap: 1.8mm; margin-top: 1.5mm; }
  </style>
</head>
<body>
  <main class="hl-doc" data-sers-health-doc="${escapeHtml(input.minuteCode)}" dir="rtl">
    ${headerHtml}

    <div class="hl-title-banner">
      <div>
        <h1>${escapeHtml(fmt(titleAr))}</h1>
        <p>محضر اجتماع رسمي للجنة الصحة المدرسية (${escapeHtml(template.meetingPeriodAr)})</p>
      </div>
      <span class="hl-pdpl-pill">${escapeHtml(statusMeta.labelAr)}</span>
    </div>

    <table class="hl-meta-table">
      <tbody>
        <tr>
          <th>رمز المحضر</th>
          <td><bdi dir="ltr"><strong>${escapeHtml(input.minuteCode)}</strong></bdi> (${escapeHtml(fmt(`الاجتماع رقم ${input.meetingNumber ?? template.ordinal}`))})</td>
          <th>تاريخ الانعقاد</th>
          <td>${escapeHtml(fmt(input.hijriDate?.trim() || input.meetingDate))}</td>
        </tr>
        <tr>
          <th>مقر الاجتماع</th>
          <td>${escapeHtml(fmt(input.meetingLocationAr?.trim() || "مقر إدارة المدرسة / قاعة الاجتماعات"))}</td>
          <th>حالة الاعتماد</th>
          <td><span class="hl-badge ${statusMeta.badgeClass}">${escapeHtml(statusMeta.labelAr)}</span></td>
        </tr>
      </tbody>
    </table>

    <section class="hl-section">
      <div class="hl-section-head">
        <h2>أولًا: جدول أعمال الاجتماع</h2>
        <span class="hl-section-tag">${escapeHtml(fmt(agendaItems.length))} بنود</span>
      </div>
      <div class="hl-section-body">
        <ol class="hl-ordered-list">
          ${agendaItems.map(item => `<li>${escapeHtml(fmt(item))}</li>`).join("")}
        </ol>
      </div>
    </section>

    <section class="hl-section">
      <div class="hl-section-head">
        <h2>ثانيًا: القرارات والإجراءات المعتمدة</h2>
        <span class="hl-section-tag">${escapeHtml(fmt(decisions.length))} قرارات</span>
      </div>
      <div class="hl-section-body">
        <ol class="hl-ordered-list">
          ${decisions.map(item => `<li>${escapeHtml(fmt(item))}</li>`).join("")}
        </ol>
        ${
          (input.recommendationsAr?.length ?? 0) > 0
            ? `<div style="margin-top:2.5mm;padding-top:2mm;border-top:1px dashed var(--hl-border);">
                <strong style="color:var(--hl-primary-dark);font-size:8.2pt;">توصيات إضافية للمتابعة:</strong>
                <ul style="margin:1mm 0 0;padding-right:4.5mm;font-size:8pt;">
                  ${input.recommendationsAr!.map(r => `<li>${escapeHtml(fmt(r))}</li>`).join("")}
                </ul>
              </div>`
            : ""
        }
        <div class="hl-std-tags">
          <span style="font-size:7.3pt;font-weight:700;color:var(--hl-muted);">المعايير المرتبطة:</span>
          ${linkedStandards.map(c => `<span class="hl-badge hl-badge-emerald" dir="ltr">${escapeHtml(c)}</span>`).join("")}
        </div>
      </div>
    </section>

    <section class="hl-section">
      <div class="hl-section-head">
        <h2>ثالثًا: أعضاء لجنة الصحة المدرسية الحاضرون والتوقيعات</h2>
        <span class="hl-section-tag">${escapeHtml(fmt(attendees.filter(a => a.attended).length))} حاضر</span>
      </div>
      <div class="hl-section-body" style="padding:1.5mm 2mm;">
        <table class="hl-table">
          <thead>
            <tr>
              <th class="hl-center hl-nowrap">#</th>
              <th>الصفة / الدور في اللجنة</th>
              <th>الاسم</th>
              <th class="hl-center hl-nowrap">الحضور</th>
              <th class="hl-center hl-nowrap">التوقيع</th>
            </tr>
          </thead>
          <tbody>${attendeesRowsHtml}</tbody>
        </table>
      </div>
    </section>

    <footer class="hl-footer">
      <div class="hl-signers">
        <div class="hl-signer">
          <div class="hl-signer-role">مقرر اللجنة (الموجه / الموجهة الصحية)</div>
          <div class="hl-signer-name">${escapeHtml(fmt(input.healthCounselorName?.trim() || "..............................."))}</div>
          <div class="hl-signer-line"></div>
        </div>
        <div class="hl-signer">
          <div class="hl-signer-role">رئيس اللجنة (${escapeHtml(fmt(principalTitleAr))})</div>
          <div class="hl-signer-name">${escapeHtml(fmt(input.principalName?.trim() || "..............................."))}</div>
          <div class="hl-signer-line"></div>
        </div>
      </div>
      ${buildStampSignatureHtml(input.stampSignature)}
      ${buildVerifyQrFooterHtml(input.verifyCode12, input.verifyUrl)}
    </footer>

    <div class="hl-foot-note">
      <span>محضر رسمي منزوع البيانات الطبية التشخيصية (متوافق مع نظام PDPL) — منصة سيرس SERS.</span>
      <span>الرمز: <bdi dir="ltr">${escapeHtml(docCode)}</bdi></span>
    </div>
  </main>
</body>
</html>`;

  assertHealthPdfPayloadClean(input, html, `committee-minute-${input.minuteCode}`);
  return html;
}

export async function renderHealthCommitteeMinutePdf(
  input: HealthCommitteeMinutePdfInput,
  options?: HealthPdfRenderOptions,
): Promise<HealthPdfRenderResult> {
  const html = buildHealthCommitteeMinuteHtml(input);
  const code = sanitizeFilenameSegment(input.minuteCode);
  const datePart = sanitizeFilenameSegment(input.meetingDate || defaultIsoDate());
  return renderHealthPdfDocument(html, `sers-health-minute-${code}-${datePart}.pdf`, options);
}

// ─── 4. Printable 1-Page A4 Parent QR Poster PDF ─────────────────────────────

export function buildHealthQrPosterHtml(input: HealthQrPosterPdfInput): string {
  const fmt = createNumeralFormatter(input.numeralMode);
  const isVaccination = input.campaignType === "vaccination_consent";
  const docCode = input.campaignCode?.trim() || (isVaccination ? "SERS-HLT-QR-VAC" : "SERS-HLT-QR-16");

  const defaultTitle = isVaccination
    ? "بوابة موافقة ولي الأمر على التحصين المدرسي"
    : "الحملة المدرسية للحصر الصحي الآمن للـ 16 حالة";
  const defaultSubtitle = isVaccination
    ? input.vaccineNameAr?.trim()
      ? `حملة التحصين المستهدفة: ${input.vaccineNameAr.trim()} — تسجيل الموافقة أو الاعتذار إلكترونيًا خلال دقيقتين`
      : "توثيق موافقة أو اعتذار ولي الأمر على التحصين المدرسي إلكترونيًا خلال دقيقتين دون الحاجة لتسجيل دخول"
    : "استمارة سريعة وآمنة لتحديث بيانات السلامة الصحية للطالب/الطالبة خلال دقيقتين — دون تسجيل دخول";

  const titleAr = input.campaignTitleAr?.trim() || defaultTitle;
  const subtitleAr = input.campaignSubtitleAr?.trim() || defaultSubtitle;
  const targetGrades = input.targetGradesAr?.trim() || "جميع صفوف المدرسة";
  const qrUrl = input.qrUrl.trim();
  if (!qrUrl) {
    throw new Error("HEALTH_QR_POSTER_URL_REQUIRED: رابط رمز QR مطلوب لإنشاء الملصق");
  }

  const highContrastQrSvg = createHealthQrSvg(qrUrl, {
    cellSize: 6,
    margin: 4,
    errorCorrection: "H",
    darkColor: "#000000",
  });

  const headerHtml = buildIndependentSchoolHeaderHtml(
    input,
    {
      docCode,
      subtitleDefaultAr: "ملصق إرشادي لأولياء الأمور — وحدة التوجيه الصحي المدرسي",
      dateLabelAr: input.expiresAt ? "متاح حتى" : "تاريخ الإصدار",
      dateValueAr: input.expiresAt?.trim() || input.hijriDate?.trim() || defaultIsoDate(),
    },
    fmt,
  );

  const steps = isVaccination
    ? [
        {
          num: "1",
          title: "وجّه كاميرا الجوال نحو الرمز",
          desc: "افتح كاميرا الهاتف الذكي وامسح رمز الاستجابة السريعة (QR) أدناه مباشرة.",
        },
        {
          num: "2",
          title: "أكمل الموافقة خلال دقيقتين",
          desc: "أدخل بيانات الطالب/الطالبة وحدّد قرار التحصين (موافقة، اعتذار، أو تم التحصين سابقًا) دون تسجيل دخول.",
        },
        {
          num: "3",
          title: "توثيق مشفر وفوري للعيادة",
          desc: "تُحفظ استجابتك فورًا داخل خزنة التوجيه الصحي المشفرة بالمدرسة مع إشعار تأكيد فوري.",
        },
      ]
    : [
        {
          num: "1",
          title: "وجّه كاميرا الجوال نحو الرمز",
          desc: "افتح كاميرا الهاتف الذكي وامسح رمز الاستجابة السريعة (QR) أدناه مباشرة.",
        },
        {
          num: "2",
          title: "أكمل استمارة الـ 16 حالة بدقيقتين",
          desc: "حدّد وجود أي حالة تتطلب عناية وقائية أو تعديلًا بدنيًا دون الحاجة لإنشاء حساب أو تسجيل دخول.",
        },
        {
          num: "3",
          title: "حماية وخصوصية تامة (PDPL)",
          desc: "تُشفّر بيانات الطالب فور الإرسال ولا يطلع عليها سوى الموجه الصحي المعتمد بالمدرسة.",
        },
      ];

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(titleAr)} — ${escapeHtml(input.schoolName)}</title>
  <style>
    @page { size: A4 portrait; margin: 9mm 10mm; }
    ${buildSharedBaseStyles()}
    .hl-poster-sheet {
      width: 100%;
      height: 276mm;
      max-height: 276mm;
      overflow: hidden;
      border: 2.5px solid var(--hl-primary);
      border-radius: 12px;
      padding: 6mm 7mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      background: linear-gradient(180deg, #FFFFFF 0%, #F8FBF9 100%);
      position: relative;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .hl-poster-sheet::before {
      content: "";
      position: absolute;
      inset: 2.2mm;
      border: 1px solid var(--hl-accent);
      border-radius: 9px;
      pointer-events: none;
    }
    .hl-poster-hero {
      text-align: center;
      margin-top: 3.5mm;
      background: linear-gradient(135deg, var(--hl-primary-dark) 0%, var(--hl-primary) 100%);
      color: #FFFFFF;
      padding: 5.5mm 6mm;
      border-radius: 10px;
      border-bottom: 4px solid var(--hl-accent);
    }
    .hl-poster-kicker {
      display: inline-block;
      background: rgba(200, 169, 81, 0.22);
      border: 1px solid var(--hl-accent);
      color: #FDE68A;
      border-radius: 999px;
      padding: 0.7mm 4mm;
      font-size: 8.2pt;
      font-weight: 700;
      margin-bottom: 2mm;
    }
    .hl-poster-hero h1 {
      margin: 0;
      font-size: 18pt;
      font-weight: 900;
      line-height: 1.3;
      color: #FFFFFF;
    }
    .hl-poster-hero p {
      margin: 2mm auto 0;
      font-size: 9.8pt;
      color: #E2F1EC;
      max-width: 155mm;
      line-height: 1.5;
    }
    .hl-qr-stage {
      margin: 4mm auto;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
    }
    .hl-qr-frame {
      background: #FFFFFF;
      border: 3px solid var(--hl-primary-dark);
      box-shadow: 0 0 0 3px var(--hl-accent);
      border-radius: 14px;
      padding: 4.5mm;
      width: 74mm;
      height: 74mm;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .hl-qr-frame svg {
      width: 100%;
      height: 100%;
      display: block;
      shape-rendering: crispEdges;
    }
    .hl-qr-caption {
      margin-top: 3mm;
      font-size: 11pt;
      font-weight: 800;
      color: var(--hl-primary-dark);
    }
    .hl-qr-url-pill {
      margin-top: 1.5mm;
      display: inline-block;
      background: #EEF6F4;
      border: 1px solid var(--hl-border);
      border-radius: 6px;
      padding: 1mm 3.5mm;
      font-size: 8pt;
      font-family: monospace;
      color: var(--hl-primary-dark);
      word-break: break-all;
      max-width: 155mm;
    }
    .hl-steps-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 3.5mm;
      margin-top: 2mm;
    }
    .hl-step-card {
      background: #FFFFFF;
      border: 1.2px solid var(--hl-border);
      border-top: 3.5px solid var(--hl-accent);
      border-radius: 8px;
      padding: 3mm;
      text-align: center;
    }
    .hl-step-num {
      width: 8mm;
      height: 8mm;
      margin: 0 auto 1.5mm;
      border-radius: 50%;
      background: var(--hl-primary-dark);
      color: #FFFFFF;
      font-weight: 900;
      font-size: 10pt;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1.5px solid var(--hl-accent);
    }
    .hl-step-title { font-size: 9pt; font-weight: 800; color: var(--hl-primary-dark); margin-bottom: 1mm; }
    .hl-step-desc { font-size: 7.7pt; color: var(--hl-muted); line-height: 1.45; }
    .hl-pdpl-badge-box {
      margin-top: 3.5mm;
      background: linear-gradient(135deg, #EEF6F4 0%, #FDF9EE 100%);
      border: 1.8px solid var(--hl-primary);
      border-radius: 10px;
      padding: 3.2mm 4.5mm;
      display: flex;
      align-items: center;
      gap: 4mm;
    }
    .hl-pdpl-shield {
      width: 14mm;
      height: 14mm;
      flex-shrink: 0;
      background: var(--hl-primary-dark);
      border: 2px solid var(--hl-accent);
      border-radius: 10px;
      color: #FDE68A;
      font-weight: 900;
      font-size: 8.5pt;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      line-height: 1.15;
    }
    .hl-pdpl-badge-text h3 {
      margin: 0 0 0.8mm;
      font-size: 9.2pt;
      font-weight: 800;
      color: var(--hl-primary-dark);
    }
    .hl-pdpl-badge-text p {
      margin: 0;
      font-size: 7.7pt;
      color: var(--hl-text);
      line-height: 1.45;
    }
    .hl-poster-footer {
      margin-top: 2.5mm;
      padding-top: 2mm;
      border-top: 1px solid var(--hl-border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 7.8pt;
      color: var(--hl-muted);
    }
  </style>
</head>
<body>
  <article class="hl-poster-sheet" data-sers-health-doc="QR-POSTER" data-campaign-type="${escapeHtml(input.campaignType)}" dir="rtl">
    <div>
      ${headerHtml}

      <div class="hl-poster-hero">
        <div class="hl-poster-kicker">${isVaccination ? "حملة التحصين المدرسي · دقيقتان فقط" : "بوابة أولياء الأمور · دقيقتان فقط بدون تسجيل دخول"}</div>
        <h1>${escapeHtml(fmt(titleAr))}</h1>
        <p>${escapeHtml(fmt(subtitleAr))}</p>
      </div>
    </div>

    <div class="hl-qr-stage">
      <div class="hl-qr-frame" data-qr-svg="true">
        ${highContrastQrSvg}
      </div>
      <div class="hl-qr-caption">امسح الرمز بكاميرا الجوال للبدء فورًا</div>
      <div class="hl-qr-url-pill" dir="ltr">${escapeHtml(qrUrl)}</div>
      <div style="margin-top:1.5mm;font-size:8pt;color:var(--hl-muted);">
        <strong>الفئة المستهدفة:</strong> ${escapeHtml(fmt(targetGrades))}
        ${input.expiresAt ? ` · <strong>آخر موعد:</strong> ${escapeHtml(fmt(input.expiresAt))}` : ""}
      </div>
    </div>

    <div>
      <div class="hl-steps-grid">
        ${steps
          .map(
            s => `<div class="hl-step-card">
              <div class="hl-step-num">${escapeHtml(fmt(s.num))}</div>
              <div class="hl-step-title">${escapeHtml(fmt(s.title))}</div>
              <div class="hl-step-desc">${escapeHtml(fmt(s.desc))}</div>
            </div>`,
          )
          .join("")}
      </div>

      <div class="hl-pdpl-badge-box" data-pdpl-assurance="true">
        <div class="hl-pdpl-shield" dir="ltr">
          <span>PDPL</span>
          <span style="font-size:6.5pt;color:#FFFFFF;">AES-256</span>
        </div>
        <div class="hl-pdpl-badge-text">
          <h3>ضمان السرية وحماية البيانات الشخصية للطلبة (PDPL)</h3>
          <p>
            تُشفّر بيانات الهوية والبيانات الصحية تلقائيًا بتشفير معتمد (AES-256-GCM) مع حصر الاطلاع على الموجه الصحي المعتمد وتسجيل كل عملية عرض في سجل التدقيق. لا يظهر أي تشخيص طبي للمعلمين أو المقصف أو التقارير العامة؛ بل إرشادات سلامة وقائية عامة فقط.
          </p>
        </div>
      </div>

      <div class="hl-poster-footer">
        <span>${escapeHtml(fmt(input.contactNoteAr?.trim() || "للاستفسار: التواصل مع وحدة التوجيه الصحي بالمدرسة"))}${input.healthCounselorName?.trim() ? ` — ${escapeHtml(fmt(input.healthCounselorName.trim()))}` : ""}</span>
        <span>منصة سيرس SERS · <bdi dir="ltr">${escapeHtml(docCode)}</bdi></span>
      </div>
    </div>
  </article>
</body>
</html>`;

  assertHealthPdfPayloadClean(input, html, `qr-poster-${input.campaignType}`);
  return html;
}

export async function renderHealthQrPosterPdf(
  input: HealthQrPosterPdfInput,
  options?: HealthPdfRenderOptions,
): Promise<HealthPdfRenderResult> {
  const html = buildHealthQrPosterHtml(input);
  const typePart = input.campaignType === "vaccination_consent" ? "vaccination" : "intake-16";
  const codePart = sanitizeFilenameSegment(input.campaignCode || typePart);
  return renderHealthPdfDocument(html, `sers-health-qr-poster-${codePart}.pdf`, options);
}

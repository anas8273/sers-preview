import { createHash } from "node:crypto";
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  InternalHyperlink,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
  type IBorderOptions,
} from "docx";
import JSZip from "jszip";
import QRCode from "qrcode";
import qrcode from "qrcode-generator";
import {
  formatArabicCount,
  formatNumeralString,
  normalizeNumeralMode,
  type ArabicCountForms,
  type NumeralMode,
} from "../shared/arabic-plural";
import {
  assertNoUnresolvedTruthSlots,
  resolveConfidentialWatermarkPolicy,
  type ConfidentialDocumentMeta,
} from "../shared/truth-slots";
import {
  getLayoutMasterById,
  getVisualThemeById,
  resolveVisualThemeCssVars,
  type LayoutMasterId,
  type VisualThemeId,
} from "../shared/visual-themes-registry";
import { reportFontAssets, reportInstitutionLogos } from "./work-version-report-assets";
import {
  escapeCssString,
  isolateArabicBidiHtml,
  stripPromotionalLinksAndSalesQr,
  type ReportLayoutMasterId,
} from "./work-version-report-renderer";

const CRITERION_ITEM_FORMS: ArabicCountForms = {
  one: "بند واحد",
  singular: "بند",
  dual: "بندان",
  plural: "بنود",
  accusativeSingular: "بندًا",
  genitiveSingular: "بند",
};

const APPENDIX_ITEM_FORMS: ArabicCountForms = {
  one: "ملحق واحد",
  singular: "ملحق",
  dual: "ملحقان",
  plural: "ملاحق",
  accusativeSingular: "ملحقًا",
  genitiveSingular: "ملحق",
};

export type PortfolioEdition = "owner" | "reviewer_redacted";
export type PortfolioRoleKind = "teacher" | "leadership" | "specialist";
export type PortfolioReviewerDecision = "approved" | "returned" | "pending_review";

export interface PortfolioEvidenceCard {
  /** Internal identifier used strictly for selection/filtering — NEVER rendered to output! */
  id?: string;
  title: string;
  documentedPractice: string;
  executionDate: string;
  criterionLinkage: string;
  proofLabel: string;
  proofKind?: "image" | "pdf" | "report" | "document" | "link" | "record";
  proofThumbnailPngBase64?: string;
  proofAltText?: string;
  reviewerDecision: PortfolioReviewerDecision;
  reviewerName?: string;
  reviewerRole?: string;
  reviewerDate?: string;
  reviewerReason: string;
  measuredImpact?: string | null;
  verificationUrl?: string;
  verificationDescription?: string;
  /** Stripped automatically in reviewer_redacted edition. */
  privateOwnerNote?: string;
}

export interface PortfolioCriterionSection {
  /** Internal criterion key (e.g. "std-1") used ONLY for selective filtering — NEVER rendered! */
  criterionKey?: string;
  ordinal: number;
  title: string;
  weightPercent?: number;
  domainLabel?: string;
  summary?: string;
  evidences: PortfolioEvidenceCard[];
}

export interface PortfolioAppendixItem {
  title: string;
  kindLabel: string;
  dateLabel?: string;
  summary: string;
  verificationUrl?: string;
}

export interface PortfolioSigner {
  roleTitle: string;
  name: string;
}

export interface ExecutivePortfolioDocumentInput {
  title: string;
  subtitle?: string;
  edition: PortfolioEdition;
  roleKind: PortfolioRoleKind;
  roleLabelAr: string;
  ownerName: string;
  ownerSpecialization?: string;
  schoolName: string;
  educationDepartment?: string;
  academicYear: string;
  cycleLabel: string;
  periodLabel: string;
  generatedAt?: string;
  generatedAtIso?: string;
  versionNumber?: number;
  introduction?: string;
  /** Optional contact info — stripped completely in reviewer_redacted edition. */
  ownerEmail?: string;
  ownerPhone?: string;
  /** When provided, ONLY criteria whose criterionKey or ordinal matches are included (selective portfolio J10). */
  selectedCriterionKeys?: readonly string[];
  selectedCriterionOrdinals?: readonly number[];
  criteria: PortfolioCriterionSection[];
  appendices?: PortfolioAppendixItem[];
  signers?: PortfolioSigner[];
  qrReference?: {
    url: string;
    label: string;
    description?: string;
    altText?: string;
  };
  layoutMaster?: ReportLayoutMasterId;
  /** Canonical SERS v8 visual theme (8 MoE-compliant themes). */
  themeId?: VisualThemeId | string;
  /** Canonical SERS v8 structural Layout Master (L1..L5). */
  structuralLayoutId?: LayoutMasterId | string;
  /** Numeral formatting mode (western 123 vs arabic_indic ١٢٣). */
  numeralMode?: NumeralMode;
  /** Optional M-12 confidential red diagonal watermark («سري»). */
  confidential?: boolean | ConfidentialDocumentMeta;
  /** When true, rejects unresolved [[SLOT]]/placeholder tokens with TruthSlotConflictError (HTTP 409). */
  enforceTruthSlots?: boolean;
  /** Optional transparent school stamp & signature block. */
  stampSignature?: {
    stampDataUrl?: string;
    stampLabelAr?: string;
    signatureDataUrl?: string;
    showStampSlot?: boolean;
  };
  grayscalePrint?: boolean;
  /** Explicit privacy markers to strip in reviewer_redacted edition. */
  redactMarkers?: readonly string[];
}

const DEV_ID_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:std|sub|crit|ev|work|asset|item|usr|org|grant)[-_][a-z0-9_-]{1,32}\b/gi,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
  /(?:—|\||-|·)\s*R\d+(?:\.\d+)+\b/gi,
  /\bR7\.\d+\b/gi,
  /رقم\s+العمل\s+السحابي\s*[:：]?\s*#?\d+/gi,
  /رقم\s+النسخة\s*[:：]?\s*#\d+/gi,
  /(?:^|\s)#\d{1,6}(?=\s|[.,،؛]|$)/g,
  /idb:\/\/[^\s"'<>]+/gi,
  /\b(?:storageKey|workItemId|workVersionId|ownerUserId|privateNote|reviewerPrivateNote)\s*[:=]\s*[^\s,;]+/gi,
];

const PRIVATE_CONTACT_PATTERNS: ReadonlyArray<RegExp> = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  /(?:\+966|00966|0)5[0-9]{8}/g,
];

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function validateHttpUrl(raw?: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Strips all dev/test IDs (`std-1`, UUIDs, `#1`, `R7.3`, `idb://`, raw internal keys),
 * promotional links, and (in reviewer_redacted mode) private contact data & custom redaction markers.
 */
export function sanitizePortfolioText(
  raw: string | undefined | null,
  options: { edition: PortfolioEdition; redactMarkers?: readonly string[] },
): string {
  if (!raw || typeof raw !== "string") return "";
  let out = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, " ");
  out = stripPromotionalLinksAndSalesQr(out);
  for (const pattern of DEV_ID_PATTERNS) {
    out = out.replace(pattern, " ");
  }
  if (options.edition === "reviewer_redacted") {
    for (const pattern of PRIVATE_CONTACT_PATTERNS) {
      out = out.replace(pattern, "");
    }
    for (const marker of options.redactMarkers ?? []) {
      if (marker) out = out.split(marker).join("");
    }
  }
  return out
    .replace(/\s*[—–-]\s*$/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface SanitizedPortfolioDocument {
  title: string;
  subtitle: string;
  edition: PortfolioEdition;
  editionLabelAr: string;
  roleKind: PortfolioRoleKind;
  roleLabelAr: string;
  ownerName: string;
  ownerSpecialization: string;
  schoolName: string;
  educationDepartment: string;
  academicYear: string;
  cycleLabel: string;
  periodLabel: string;
  generatedDateAr: string;
  executionDateRangeAr: string;
  versionNumber: number;
  introduction: string;
  ownerContactLine: string;
  isSelective: boolean;
  criteria: Array<{
    anchorId: string;
    ordinal: number;
    title: string;
    weightPercent?: number;
    domainLabel: string;
    summary: string;
    evidences: Array<{
      title: string;
      documentedPractice: string;
      executionDate: string;
      criterionLinkage: string;
      proofLabel: string;
      proofKindLabelAr: string;
      proofThumbnailPngBase64?: string;
      proofAltText: string;
      reviewerDecision: PortfolioReviewerDecision;
      reviewerDecisionLabelAr: string;
      reviewerName: string;
      reviewerRole: string;
      reviewerDate: string;
      reviewerReason: string;
      measuredImpact: string;
      hasMeasuredImpact: boolean;
      verificationUrl?: string;
      verificationDescription: string;
      privateOwnerNote: string;
    }>;
  }>;
  appendices: Array<{
    title: string;
    kindLabel: string;
    dateLabel: string;
    summary: string;
    verificationUrl?: string;
  }>;
  signers: PortfolioSigner[];
  qrReference?: {
    url: string;
    label: string;
    description: string;
    altText: string;
  };
  metrics: {
    includedCriteriaCount: number;
    documentedCriteriaCount: number;
    totalEvidencesCount: number;
    approvedEvidencesCount: number;
    returnedEvidencesCount: number;
    pendingEvidencesCount: number;
    measuredImpactCount: number;
  };
  contentDigestShort: string;
  layoutMaster: ReportLayoutMasterId;
  grayscalePrint: boolean;
}

const PROOF_KIND_LABEL_AR: Record<NonNullable<PortfolioEvidenceCard["proofKind"]>, string> = {
  image: "شاهد مصوّر",
  pdf: "وثيقة PDF",
  report: "تقرير موثّق",
  document: "مستند رسمي",
  link: "رابط إلكتروني",
  record: "سجل متابعة",
};

const DECISION_LABEL_AR: Record<PortfolioReviewerDecision, string> = {
  approved: "معتمد من المراجع",
  returned: "مُعاد للتصحيح",
  pending_review: "بانتظار المراجعة",
};

function formatArabicDate(raw: string): string {
  if (!raw) return "غير محدد";
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return raw;
  return new Intl.DateTimeFormat("ar-SA", {
    calendar: "gregory",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(ts));
}

function readPngDims(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height || width > 4000 || height > 4000) return null;
  return { width, height };
}

function sanitizeBase64Png(raw?: string): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/^data:image\/png;base64,/i, "").trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned) || cleaned.length > 2_000_000) return undefined;
  const buf = Buffer.from(cleaned, "base64");
  if (!readPngDims(buf)) return undefined;
  return cleaned;
}

export function sanitizePortfolioDocumentSnapshot(
  input: ExecutivePortfolioDocumentInput,
): SanitizedPortfolioDocument {
  const cleanOpts = { edition: input.edition, redactMarkers: input.redactMarkers };
  const s = (v?: string | null) => sanitizePortfolioText(v, cleanOpts);

  const hasKeyFilter = Array.isArray(input.selectedCriterionKeys) && input.selectedCriterionKeys.length > 0;
  const hasOrdFilter = Array.isArray(input.selectedCriterionOrdinals) && input.selectedCriterionOrdinals.length > 0;
  const keySet = hasKeyFilter ? new Set(input.selectedCriterionKeys) : null;
  const ordSet = hasOrdFilter ? new Set(input.selectedCriterionOrdinals) : null;
  const isSelective = Boolean(hasKeyFilter || hasOrdFilter);

  const filteredCriteria = [...input.criteria]
    .filter(c => {
      if (!isSelective) return true;
      const keyMatch = keySet ? Boolean(c.criterionKey && keySet.has(c.criterionKey)) : false;
      const ordMatch = ordSet ? ordSet.has(c.ordinal) : false;
      return keyMatch || ordMatch;
    })
    .sort((a, b) => a.ordinal - b.ordinal);

  const executionDates: string[] = [];
  let totalEvidencesCount = 0;
  let approvedEvidencesCount = 0;
  let returnedEvidencesCount = 0;
  let pendingEvidencesCount = 0;
  let measuredImpactCount = 0;
  let documentedCriteriaCount = 0;

  const criteria = filteredCriteria.map((crit, idx) => {
    const cleanTitle = s(crit.title) || `البند رقم ${crit.ordinal}`;
    const cleanEvidences = crit.evidences.map(ev => {
      totalEvidencesCount += 1;
      if (ev.reviewerDecision === "approved") approvedEvidencesCount += 1;
      else if (ev.reviewerDecision === "returned") returnedEvidencesCount += 1;
      else pendingEvidencesCount += 1;

      const execDate = s(ev.executionDate) || "غير محدد";
      if (execDate !== "غير محدد") executionDates.push(execDate);

      const impactClean = s(ev.measuredImpact);
      const hasMeasuredImpact = Boolean(
        impactClean && impactClean !== "لم يُقَس بعد" && impactClean !== "لم يُقَس",
      );
      if (hasMeasuredImpact) measuredImpactCount += 1;

      const safeUrl = validateHttpUrl(ev.verificationUrl) ?? undefined;
      const thumb = sanitizeBase64Png(ev.proofThumbnailPngBase64);

      return {
        title: s(ev.title) || "شاهد ممارسة مهنية",
        documentedPractice: s(ev.documentedPractice) || "ممارسة مهنية موثّقة.",
        executionDate: execDate,
        criterionLinkage: s(ev.criterionLinkage) || `يرتبط ببند «${cleanTitle}»`,
        proofLabel: s(ev.proofLabel) || "مرفق توثيقي معتمد",
        proofKindLabelAr: PROOF_KIND_LABEL_AR[ev.proofKind ?? "document"],
        ...(thumb ? { proofThumbnailPngBase64: thumb } : {}),
        proofAltText: s(ev.proofAltText) || s(ev.proofLabel) || `صورة شاهد لبند ${cleanTitle}`,
        reviewerDecision: ev.reviewerDecision,
        reviewerDecisionLabelAr: DECISION_LABEL_AR[ev.reviewerDecision],
        reviewerName: s(ev.reviewerName) || "المراجع المخوّل",
        reviewerRole: s(ev.reviewerRole) || "مدير المدرسة",
        reviewerDate: s(ev.reviewerDate),
        reviewerReason:
          s(ev.reviewerReason) ||
          (ev.reviewerDecision === "approved"
            ? "تم التحقق من اكتمال الممارسة ومطابقة القرينة للبند."
            : ev.reviewerDecision === "returned"
              ? "يلزم استكمال التفاصيل المطلوبة وإعادة الرفع."
              : "لم يصدر قرار المراجعة بعد."),
        measuredImpact: hasMeasuredImpact ? impactClean : "لم يُقَس بعد",
        hasMeasuredImpact,
        ...(safeUrl ? { verificationUrl: safeUrl } : {}),
        verificationDescription:
          s(ev.verificationDescription) || "رابط تحقق رقمي للقرينة المرفقة",
        privateOwnerNote: input.edition === "owner" ? s(ev.privateOwnerNote) : "",
      };
    });

    if (cleanEvidences.length > 0) documentedCriteriaCount += 1;

    return {
      anchorId: `criterion-${idx + 1}`,
      ordinal: crit.ordinal,
      title: cleanTitle,
      weightPercent: crit.weightPercent,
      domainLabel: s(crit.domainLabel),
      summary: s(crit.summary),
      evidences: cleanEvidences,
    };
  });

  const sortedDates = [...executionDates].sort();
  const executionDateRangeAr =
    sortedDates.length === 0
      ? "لم تُسجّل تواريخ تنفيذ بعد"
      : sortedDates.length === 1 || sortedDates[0] === sortedDates[sortedDates.length - 1]
        ? sortedDates[0]!
        : `من ${sortedDates[0]} إلى ${sortedDates[sortedDates.length - 1]}`;

  const appendices = (input.appendices ?? []).map(app => {
    const safeUrl = validateHttpUrl(app.verificationUrl) ?? undefined;
    return {
      title: s(app.title) || "ملحق توثيقي",
      kindLabel: s(app.kindLabel) || "ملحق",
      dateLabel: s(app.dateLabel),
      summary: s(app.summary),
      ...(safeUrl ? { verificationUrl: safeUrl } : {}),
    };
  });

  const signers = (input.signers ?? [])
    .map(sig => ({
      roleTitle: s(sig.roleTitle) || "التوقيع",
      name: s(sig.name),
    }))
    .filter(sig => sig.roleTitle);

  const qrUrl = validateHttpUrl(input.qrReference?.url);
  const qrReference = qrUrl
    ? {
        url: qrUrl,
        label: s(input.qrReference?.label) || "رمز ورابط التحقق الرقمي لملف الأداء",
        description:
          s(input.qrReference?.description) ||
          "امسح رمز الاستجابة السريعة أو انقر على الرابط للتحقق من أصالة النسخة المعتمدة.",
        altText:
          s(input.qrReference?.altText) || "رمز QR للتحقق الرقمي من ملف الأداء المهني",
      }
    : undefined;

  const ownerContactParts =
    input.edition === "owner"
      ? [input.ownerEmail?.trim(), input.ownerPhone?.trim()].filter(Boolean)
      : [];

  const layoutMaster: ReportLayoutMasterId = input.layoutMaster ?? "narrative-executive";
  const grayscalePrint = input.grayscalePrint === true || layoutMaster === "low-ink-print";
  const versionNumber = Number.isSafeInteger(input.versionNumber) && (input.versionNumber ?? 0) > 0
    ? input.versionNumber!
    : 1;

  const baseObj = {
    title: s(input.title) || "ملف الأداء الوظيفي المهني",
    subtitle: s(input.subtitle),
    edition: input.edition,
    editionLabelAr:
      input.edition === "reviewer_redacted"
        ? "نسخة المراجع المنقّحة (البيانات الخاصة محجوبة)"
        : "نسخة المالك الكاملة",
    roleKind: input.roleKind,
    roleLabelAr: s(input.roleLabelAr) || (input.roleKind === "leadership" ? "القيادة المدرسية" : "معلم / معلمة"),
    ownerName: s(input.ownerName) || "غير محدد",
    ownerSpecialization: s(input.ownerSpecialization),
    schoolName: s(input.schoolName) || "غير محدد",
    educationDepartment: s(input.educationDepartment),
    academicYear: s(input.academicYear) || "غير محدد",
    cycleLabel: s(input.cycleLabel) || "دورة الأداء الوظيفي",
    periodLabel: s(input.periodLabel) || "الفصل الدراسي",
    generatedDateAr: formatArabicDate(
      input.generatedAt || input.generatedAtIso || new Date().toISOString().slice(0, 10),
    ),
    executionDateRangeAr,
    versionNumber,
    introduction: s(input.introduction),
    ownerContactLine: ownerContactParts.join(" · "),
    isSelective,
    criteria,
    appendices,
    signers,
    ...(qrReference ? { qrReference } : {}),
    metrics: {
      includedCriteriaCount: criteria.length,
      documentedCriteriaCount,
      totalEvidencesCount,
      approvedEvidencesCount,
      returnedEvidencesCount,
      pendingEvidencesCount,
      measuredImpactCount,
    },
    layoutMaster,
    grayscalePrint,
  };

  const contentDigestShort = createHash("sha256")
    .update(JSON.stringify({ ...baseObj, criteriaCount: criteria.length }))
    .digest("hex")
    .slice(0, 12)
    .toUpperCase();

  return { ...baseObj, contentDigestShort };
}

/**
 * Renders an executive publication-grade Arabic RTL HTML/PDF portfolio (Full Teacher J01,
 * Leadership Portfolio, or Selective Portfolio J10) with zero dev IDs, zero excessive whitespace,
 * clickable TOC, ordered criteria, rich 6-facet evidence cards, scannable QR + clickable URL,
 * and accurate page numbering.
 */
export function renderExecutivePortfolioHtml(input: ExecutivePortfolioDocumentInput): string {
  if (input.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(input);
  }
  const doc = sanitizePortfolioDocumentSnapshot(input);
  const numeralMode = normalizeNumeralMode(input.numeralMode);
  const fmtNum = (val: string | number) =>
    numeralMode === "arabic_indic"
      ? formatNumeralString(val, "arabic_indic", { smartPreserve: true })
      : String(val);
  const canonicalTheme = input.themeId ? getVisualThemeById(input.themeId) : null;
  const structuralLayout = input.structuralLayoutId
    ? getLayoutMasterById(input.structuralLayoutId)
    : null;
  const watermarkPolicy = input.confidential
    ? resolveConfidentialWatermarkPolicy(
        input.confidential === true ? { isConfidential: true } : input.confidential,
      )
    : null;
  const themeCssVars = canonicalTheme
    ? Object.entries(resolveVisualThemeCssVars(canonicalTheme.id))
        .map(([k, v]) => `      ${k}: ${v};`)
        .join("\n")
    : "";

  const fonts = reportFontAssets("Cairo");
  const printFont = fonts ? "'SERS Cairo'" : "Arial";
  const fontFaces = fonts
    ? Object.entries(fonts)
        .map(
          ([weight, bytes]) =>
            `@font-face { font-family: ${printFont}; src: url(data:font/ttf;base64,${bytes.toString("base64")}) format('truetype'); font-weight: ${weight === "regular" ? 400 : 700}; }`,
        )
        .join("\n")
    : "";

  const ministryLogos = reportInstitutionLogos({ ministryLogo: true, schoolLogo: "" });
  const ministryLogoSrc = ministryLogos[0]
    ? `data:image/png;base64,${ministryLogos[0].bytes.toString("base64")}`
    : "";

  const primary = doc.grayscalePrint
    ? "#111827"
    : canonicalTheme
      ? canonicalTheme.palette.primary
      : doc.roleKind === "leadership"
        ? "#1E3A5F"
        : "#0D6E6E";
  const primaryDark = doc.grayscalePrint
    ? "#0F172A"
    : canonicalTheme
      ? canonicalTheme.palette.primaryDark
      : doc.roleKind === "leadership"
        ? "#0F294A"
        : "#0B4F4F";
  const softBg = doc.grayscalePrint
    ? "#F8FAFC"
    : canonicalTheme
      ? canonicalTheme.palette.surfaceMuted
      : doc.roleKind === "leadership"
        ? "#EFF6FF"
        : "#F0FDFA";
  const border = doc.grayscalePrint
    ? "#CBD5E1"
    : canonicalTheme
      ? canonicalTheme.palette.border
      : doc.roleKind === "leadership"
        ? "#BFDBFE"
        : "#99F6E4";

  const renderText = (val: string) =>
    isolateArabicBidiHtml(escapeHtml(numeralMode === "arabic_indic" ? fmtNum(val) : val));
  const runningHeader = fmtNum(`${doc.schoolName} — ${doc.title}`.slice(0, 64));

  const tocRowsHtml = doc.criteria
    .map(
      c => `<li>
        <a href="#${c.anchorId}">
          <span class="toc-num">${fmtNum(c.ordinal)}</span>
          <span class="toc-title">${renderText(c.title)}</span>
          <span class="toc-meta">${c.weightPercent !== undefined ? `الوزن ${fmtNum(c.weightPercent)}% · ` : ""}${formatArabicCount(c.evidences.length, "evidence", numeralMode)}</span>
        </a>
      </li>`,
    )
    .join("");

  const appendicesTocItem =
    doc.appendices.length > 0
      ? `<li><a href="#section-appendices"><span class="toc-num">م</span><span class="toc-title">الملاحق والوثائق المساندة</span><span class="toc-meta">${formatArabicCount(doc.appendices.length, APPENDIX_ITEM_FORMS, numeralMode)}</span></a></li>`
      : "";

  const criteriaHtml = doc.criteria
    .map(c => {
      const approvedCount = c.evidences.filter(e => e.reviewerDecision === "approved").length;
      const cardItems =
        c.evidences.length === 0
          ? [`<div class="empty-criterion">لم تُرفق شواهد موثّقة لهذا البند ضمن نطاق هذا الملف.</div>`]
          : c.evidences.map((ev, eIdx) => {
              const statusClass =
                ev.reviewerDecision === "approved"
                  ? "badge-approved"
                  : ev.reviewerDecision === "returned"
                    ? "badge-returned"
                    : "badge-pending";
              const thumbHtml = ev.proofThumbnailPngBase64
                ? `<div class="ev-thumb"><img src="data:image/png;base64,${ev.proofThumbnailPngBase64}" alt="${escapeHtml(ev.proofAltText)}" /></div>`
                : "";
              const linkHtml = ev.verificationUrl
                ? `<div class="ev-link"><strong>رابط التحقق:</strong> <a href="${escapeHtml(ev.verificationUrl)}" target="_blank" rel="noopener noreferrer" dir="ltr">${escapeHtml(ev.verificationUrl)}</a> <span>(${renderText(ev.verificationDescription)})</span></div>`
                : "";
              const ownerNoteHtml =
                doc.edition === "owner" && ev.privateOwnerNote
                  ? `<div class="ev-owner-note"><strong>ملاحظة المالك الخاصة:</strong> ${renderText(ev.privateOwnerNote)}</div>`
                  : "";
              return `<article class="evidence-card">
                  <div class="ev-head">
                    <div class="ev-title"><bdo dir="ltr">${fmtNum(c.ordinal)}.${fmtNum(eIdx + 1)}</bdo> ${renderText(ev.title)}</div>
                    <span class="decision-badge ${statusClass}">${escapeHtml(ev.reviewerDecisionLabelAr)}</span>
                  </div>
                  <div class="ev-body-grid${thumbHtml ? " has-thumb" : ""}">
                    <div class="ev-facts">
                      <p class="ev-practice"><strong>الممارسة الموثّقة:</strong> ${renderText(ev.documentedPractice)}</p>
                      <div class="ev-meta-grid">
                        <div><strong>تاريخ التنفيذ الفعلي:</strong> ${renderText(ev.executionDate)}</div>
                        <div><strong>صِلة الشاهد بالبند:</strong> ${renderText(ev.criterionLinkage)}</div>
                        <div><strong>القرينة والمرفق:</strong> ${renderText(ev.proofKindLabelAr)} — ${renderText(ev.proofLabel)}</div>
                        <div><strong>الأثر المقاس:</strong> ${renderText(ev.measuredImpact)}</div>
                      </div>
                      <div class="ev-review-box">
                        <strong>قرار المراجع وسببه:</strong>
                        <span>${escapeHtml(ev.reviewerDecisionLabelAr)} — ${renderText(ev.reviewerName)} (${renderText(ev.reviewerRole)})${ev.reviewerDate ? ` بتاريخ ${renderText(ev.reviewerDate)}` : ""}</span>
                        <p>${renderText(ev.reviewerReason)}</p>
                      </div>
                      ${linkHtml}
                      ${ownerNoteHtml}
                    </div>
                    ${thumbHtml}
                  </div>
                </article>`;
            });

      const firstCardHtml = cardItems[0] ?? "";
      const remainingCardsHtml = cardItems.slice(1).join("");

      return `<section id="${c.anchorId}" class="criterion-section">
        <div class="criterion-lead">
          <div class="criterion-divider">
            <div class="criterion-ordinal">${fmtNum(c.ordinal)}</div>
            <div class="criterion-heading">
              <h2>${renderText(c.title)}</h2>
              <div class="criterion-sub">
                ${c.domainLabel ? `<span>${renderText(c.domainLabel)}</span> · ` : ""}
                ${c.weightPercent !== undefined ? `<span>الوزن المرجعي: ${fmtNum(c.weightPercent)}%</span> · ` : ""}
                <span>الشواهد الموثّقة: ${formatArabicCount(c.evidences.length, "evidence", numeralMode)}</span> ·
                <span>المعتمدة من المراجع: <bdo dir="ltr">${fmtNum(approvedCount)}/${fmtNum(c.evidences.length)}</bdo></span>
              </div>
            </div>
          </div>
          ${c.summary ? `<p class="criterion-summary">${renderText(c.summary)}</p>` : ""}
          ${firstCardHtml}
        </div>
        ${remainingCardsHtml}
      </section>`;
    })
    .join("");

  const appendicesHtml =
    doc.appendices.length > 0
      ? `<section id="section-appendices" class="appendices-section">
          <h2 class="section-bar">الملاحق والوثائق المساندة (${doc.appendices.length})</h2>
          <table class="appendix-table">
            <thead>
              <tr>
                <th>م</th>
                <th>عنوان الملحق</th>
                <th>النوع</th>
                <th>التاريخ</th>
                <th>الوصف والرابط</th>
              </tr>
            </thead>
            <tbody>
              ${doc.appendices
                .map(
                  (app, idx) => `<tr>
                    <td>${idx + 1}</td>
                    <td><strong>${renderText(app.title)}</strong></td>
                    <td>${renderText(app.kindLabel)}</td>
                    <td>${renderText(app.dateLabel || "—")}</td>
                    <td>${renderText(app.summary)}${app.verificationUrl ? `<br/><a class="inline-link" href="${escapeHtml(app.verificationUrl)}" target="_blank" rel="noopener noreferrer" dir="ltr">${escapeHtml(app.verificationUrl)}</a>` : ""}</td>
                  </tr>`,
                )
                .join("")}
            </tbody>
          </table>
        </section>`
      : "";

  let qrHtml = "";
  if (doc.qrReference) {
    const utf8Encoder = new TextEncoder();
    (qrcode as unknown as { stringToBytes: (s: string) => number[] }).stringToBytes = (s: string) =>
      Array.from(utf8Encoder.encode(s));
    const code = qrcode(0, "M");
    code.addData(doc.qrReference.url, "Byte");
    code.make();
    const svg = code.createSvgTag({ cellSize: 3, margin: 10, scalable: true });
    qrHtml = `<section class="qr-box" aria-label="${escapeHtml(doc.qrReference.altText)}">
      <div class="qr-svg" role="img" aria-label="${escapeHtml(doc.qrReference.altText)}">${svg}</div>
      <div class="qr-details">
        <strong>${renderText(doc.qrReference.label)}</strong>
        <p>${renderText(doc.qrReference.description)}</p>
        <p class="qr-href" dir="ltr"><a href="${escapeHtml(doc.qrReference.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(doc.qrReference.url)}</a></p>
        <small>بصمة النسخة الثابتة: ${doc.contentDigestShort} · إصدار ${doc.versionNumber} · ${escapeHtml(doc.editionLabelAr)}</small>
      </div>
    </section>`;
  }

  const signersHtml =
    doc.signers.length > 0
      ? `<footer class="signers-row">
          ${doc.signers
            .map(
              sig => `<div class="signer-box">
                <div class="signer-role">${renderText(sig.roleTitle)}</div>
                <div class="signer-name">${renderText(sig.name || "........................")}</div>
                <div class="signer-line"></div>
              </div>`,
            )
            .join("")}
        </footer>`
      : "";

  const useSeparateCoverBreak = !doc.isSelective && doc.criteria.length >= 4;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(doc.title)}</title>
  <style>
    ${fontFaces}
    @page {
      size: A4 portrait;
      margin: 14mm 12mm 15mm;
      @top-right {
        content: "${escapeCssString(runningHeader)}";
        font: 8pt ${printFont};
        color: #64748b;
      }
      @bottom-center {
        content: "صفحة " counter(page) " من " counter(pages);
        font: 8.5pt ${printFont};
        color: #475569;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: ${printFont}, 'Cairo', 'Tajawal', Arial, sans-serif;
      direction: rtl;
      color: #0f172a;
      background: #ffffff;
      font-size: 9.2pt;
      line-height: 1.5;
    }
    .portfolio-doc { width: 100%; }
    .inst-header {
      display: grid;
      grid-template-columns: 1fr 1fr;
      align-items: center;
      border-bottom: 2px solid ${primary};
      padding-bottom: 3mm;
      margin-bottom: 4mm;
    }
    .inst-right { font-size: 8.8pt; font-weight: 700; color: ${primaryDark}; line-height: 1.45; }
    .inst-left { text-align: left; font-size: 8.2pt; color: #334155; line-height: 1.45; }
    .hero-banner {
      background: ${doc.grayscalePrint ? "#F8FAFC" : primary};
      color: ${doc.grayscalePrint ? "#111827" : "#FFFFFF"};
      border: 1.5px solid ${primary};
      border-radius: 5px;
      padding: 4.5mm 6mm;
      margin-bottom: 4mm;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 4mm;
    }
    .hero-banner h1 { margin: 0; font-size: 16pt; font-weight: 800; line-height: 1.35; }
    .hero-banner p { margin: 1mm 0 0; font-size: 9pt; opacity: 0.92; }
    .edition-pill {
      display: inline-block;
      padding: 1.2mm 3mm;
      border-radius: 999px;
      font-size: 7.8pt;
      font-weight: 700;
      border: 1px solid ${doc.grayscalePrint ? "#334155" : "rgba(255,255,255,0.55)"};
      background: ${doc.grayscalePrint ? "#FFFFFF" : "rgba(255,255,255,0.16)"};
      white-space: nowrap;
    }
    .meta-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 4mm;
      font-size: 8.4pt;
    }
    .meta-table th, .meta-table td {
      border: 1px solid ${border};
      padding: 1.5mm 2.5mm;
      text-align: right;
    }
    .meta-table th {
      background: ${softBg};
      color: ${primaryDark};
      font-weight: 700;
      width: 19%;
    }
    .meta-table td { width: 31%; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 2.5mm;
      margin-bottom: 4mm;
      break-inside: avoid;
    }
    .kpi-card {
      border: 1px solid ${border};
      background: ${softBg};
      border-radius: 4px;
      padding: 2.5mm 3mm;
      text-align: center;
    }
    .kpi-val { font-size: 13pt; font-weight: 800; color: ${primaryDark}; }
    .kpi-lbl { font-size: 7.5pt; color: #334155; margin-top: 0.5mm; }
    .intro-box {
      border: 1px solid ${border};
      border-right: 3.5px solid ${primary};
      background: #ffffff;
      padding: 3mm 4mm;
      border-radius: 4px;
      margin-bottom: 4mm;
      font-size: 8.8pt;
    }
    .toc-nav {
      border: 1px solid ${border};
      border-radius: 5px;
      padding: 3mm 4mm;
      background: #f8fafc;
      margin-bottom: 5mm;
      break-inside: avoid;
    }
    .toc-nav h2 { margin: 0 0 2mm; font-size: 10.5pt; color: ${primaryDark}; }
    .toc-nav ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1.2mm; }
    .toc-nav a {
      display: flex;
      align-items: center;
      gap: 2.5mm;
      text-decoration: none;
      color: #0f172a;
      font-size: 8.5pt;
      padding: 1mm 2mm;
      border-bottom: 1px dotted #cbd5e1;
    }
    .toc-num {
      display: inline-flex;
      min-width: 6mm;
      height: 5.5mm;
      align-items: center;
      justify-content: center;
      border-radius: 3px;
      background: ${primary};
      color: #ffffff;
      font-size: 7.5pt;
      font-weight: 700;
    }
    .toc-title { flex: 1; font-weight: 700; }
    .toc-meta { font-size: 7.8pt; color: #475569; }
    .cover-end-break { page-break-after: always; break-after: page; }
    .criterion-section { margin-bottom: 5mm; }
    .criterion-lead { break-inside: avoid; page-break-inside: avoid; }
    .criterion-divider {
      display: flex;
      align-items: center;
      gap: 3mm;
      background: ${softBg};
      border: 1px solid ${border};
      border-right: 4px solid ${primary};
      border-radius: 4px;
      padding: 2mm 3.5mm;
      margin-bottom: 2.5mm;
      break-after: avoid;
      page-break-after: avoid;
    }
    .criterion-ordinal {
      width: 7.5mm;
      height: 7.5mm;
      border-radius: 4px;
      background: ${primary};
      color: #ffffff;
      font-weight: 800;
      font-size: 10pt;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .criterion-heading h2 { margin: 0; font-size: 10.5pt; color: ${primaryDark}; }
    .criterion-sub { font-size: 7.8pt; color: #475569; margin-top: 0.5mm; }
    .criterion-summary { margin: 0 0 2.5mm; font-size: 8.6pt; color: #334155; }
    .evidence-card {
      border: 1px solid #cbd5e1;
      border-radius: 5px;
      padding: 2.8mm 3.5mm;
      margin-bottom: 2.8mm;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ev-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 3mm;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 1.4mm;
      margin-bottom: 2mm;
    }
    .ev-title { font-size: 9.5pt; font-weight: 800; color: #0f172a; }
    .decision-badge {
      padding: 0.6mm 2.5mm;
      border-radius: 999px;
      font-size: 7.4pt;
      font-weight: 700;
      white-space: nowrap;
    }
    .badge-approved { background: ${doc.grayscalePrint ? "#F1F5F9" : "#DCFCE7"}; color: ${doc.grayscalePrint ? "#111827" : "#166534"}; border: 1px solid ${doc.grayscalePrint ? "#64748B" : "#86EFAC"}; }
    .badge-returned { background: ${doc.grayscalePrint ? "#F1F5F9" : "#FEF3C7"}; color: ${doc.grayscalePrint ? "#111827" : "#92400E"}; border: 1px solid ${doc.grayscalePrint ? "#64748B" : "#FCD34D"}; }
    .badge-pending { background: #F1F5F9; color: #334155; border: 1px solid #CBD5E1; }
    .ev-body-grid { display: block; }
    .ev-body-grid.has-thumb { display: grid; grid-template-columns: minmax(0, 1fr) 36mm; gap: 3mm; align-items: start; }
    .ev-practice { margin: 0 0 1.8mm; font-size: 8.6pt; }
    .ev-meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1.2mm 3mm;
      font-size: 8pt;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 3px;
      padding: 1.6mm 2.2mm;
      margin-bottom: 1.8mm;
    }
    .ev-review-box {
      font-size: 8pt;
      background: ${softBg};
      border: 1px solid ${border};
      border-radius: 3px;
      padding: 1.5mm 2.2mm;
    }
    .ev-review-box p { margin: 0.8mm 0 0; color: #1e293b; }
    .ev-thumb {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 1mm;
      background: #ffffff;
      text-align: center;
    }
    .ev-thumb img { width: 100%; max-height: 30mm; object-fit: contain; display: block; }
    .ev-link { margin-top: 1.4mm; font-size: 7.8pt; }
    .ev-link a, .inline-link, .qr-href a { color: #0563c1; text-decoration: underline; word-break: break-all; }
    .ev-owner-note { margin-top: 1.4mm; font-size: 7.8pt; color: #475569; border-top: 1px dashed #cbd5e1; padding-top: 1mm; }
    .empty-criterion { padding: 2.5mm; border: 1px dashed #cbd5e1; border-radius: 4px; color: #64748b; font-size: 8.3pt; }
    .section-bar {
      background: ${softBg};
      color: ${primaryDark};
      border: 1px solid ${border};
      border-right: 4px solid ${primary};
      padding: 2mm 3.5mm;
      font-size: 10pt;
      margin: 4mm 0 2mm;
      break-after: avoid;
    }
    .appendix-table { width: 100%; border-collapse: collapse; font-size: 8.2pt; margin-bottom: 4mm; }
    .appendix-table thead { display: table-header-group; }
    .appendix-table th, .appendix-table td { border: 1px solid #cbd5e1; padding: 1.6mm 2.2mm; text-align: right; vertical-align: top; }
    .appendix-table th { background: ${softBg}; color: ${primaryDark}; font-weight: 700; }
    .appendix-table tr { break-inside: avoid; }
    .closing-group { break-inside: avoid; page-break-inside: avoid; margin-top: 4mm; }
    .qr-box {
      display: grid;
      grid-template-columns: 24mm minmax(0, 1fr);
      gap: 3.5mm;
      align-items: center;
      border: 1px dashed ${primary};
      background: ${softBg};
      border-radius: 5px;
      padding: 2.5mm 3.5mm;
      margin-bottom: 3.5mm;
    }
    .qr-svg { width: 24mm; height: 24mm; background: #ffffff; padding: 1mm; border-radius: 3px; }
    .qr-svg svg { width: 100%; height: 100%; display: block; }
    .qr-details strong { display: block; font-size: 9pt; color: ${primaryDark}; }
    .qr-details p { margin: 0.8mm 0; font-size: 8pt; }
    .qr-details small { font-size: 7.4pt; color: #475569; }
    .signers-row {
      display: flex;
      gap: 8mm;
      border-top: 1.2px solid ${border};
      padding-top: 3mm;
      text-align: center;
    }
    .signer-box { flex: 1; }
    .signer-role { font-size: 8.4pt; font-weight: 800; color: ${primaryDark}; }
    .signer-name { font-size: 8.4pt; margin: 1mm 0 2.5mm; }
    .signer-line { width: 70%; margin: 0 auto; border-bottom: 1.2px solid #334155; }
    .inst-header { grid-template-columns: 1fr auto 1fr; gap: 3mm; }
    .inst-center { text-align: center; }
    .inst-center img { max-height: 13mm; max-width: 28mm; object-fit: contain; display: block; margin: 0 auto; }
    ${themeCssVars ? `:root {\n${themeCssVars}\n    }` : ""}
    .sers-portfolio-stamp-row {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 6mm;
      margin-top: 3mm;
      break-inside: avoid;
    }
    .sers-stamp-circle {
      width: 28mm;
      height: 28mm;
      border: 1.2px dashed #475569;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 7.4pt;
      color: #475569;
      text-align: center;
    }
    .sers-stamp-circle img { max-width: 26mm; max-height: 26mm; object-fit: contain; mix-blend-mode: multiply; }
    .sers-confidential-watermark {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 9999;
    }
    .sers-confidential-watermark span {
      font-family: ${printFont}, 'Cairo', sans-serif;
      font-size: 96pt;
      font-weight: 900;
      color: #B91C1C;
      opacity: 0.14;
      transform: rotate(-35deg);
    }
  </style>
</head>
<body>
  <article class="portfolio-doc${structuralLayout ? ` ${structuralLayout.cssClass}` : ""}" data-portfolio-edition="${doc.edition}" data-portfolio-role="${doc.roleKind}" data-portfolio-selective="${doc.isSelective ? "true" : "false"}"${canonicalTheme ? ` data-sers-theme="${canonicalTheme.id}"` : ""}${structuralLayout ? ` data-sers-layout="${structuralLayout.id}"` : ""} dir="rtl">
    <div class="${useSeparateCoverBreak ? "cover-end-break" : ""}">
      <header class="inst-header">
        <div class="inst-right">
          <div>المملكة العربية السعودية · وزارة التعليم</div>
          ${doc.educationDepartment ? `<div>${renderText(doc.educationDepartment)}</div>` : ""}
          <div>${renderText(doc.schoolName)}</div>
        </div>
        <div class="inst-center">
          ${ministryLogoSrc ? `<img src="${ministryLogoSrc}" alt="شعار وزارة التعليم" />` : ""}
        </div>
        <div class="inst-left">
          <div><strong>العام الدراسي:</strong> ${renderText(doc.academicYear)}</div>
          <div><strong>الدورة والفترة:</strong> ${renderText(doc.cycleLabel)} — ${renderText(doc.periodLabel)}</div>
          <div><strong>تاريخ توليد الملف:</strong> ${renderText(doc.generatedDateAr)}</div>
        </div>
      </header>

      <div class="hero-banner">
        <div>
          <h1>${renderText(doc.title)}</h1>
          <p>${renderText(doc.subtitle || `${doc.roleLabelAr} — ${doc.ownerName}`)}</p>
        </div>
        <span class="edition-pill">${escapeHtml(doc.editionLabelAr)}</span>
      </div>

      <table class="meta-table">
        <tbody>
          <tr>
            <th>الاسم الكامل</th>
            <td>${renderText(doc.ownerName)}</td>
            <th>الدور الوظيفي</th>
            <td>${renderText(doc.roleLabelAr)}${doc.ownerSpecialization ? ` — ${renderText(doc.ownerSpecialization)}` : ""}</td>
          </tr>
          <tr>
            <th>المدرسة</th>
            <td>${renderText(doc.schoolName)}</td>
            <th>العام والدورة</th>
            <td>${renderText(doc.academicYear)} · ${renderText(doc.cycleLabel)}</td>
          </tr>
          <tr>
            <th>تاريخ توليد الملف</th>
            <td>${renderText(doc.generatedDateAr)}</td>
            <th>نطاق تواريخ التنفيذ الفعلية</th>
            <td>${renderText(doc.executionDateRangeAr)}</td>
          </tr>
          ${
            doc.ownerContactLine
              ? `<tr><th>بيانات التواصل (للمالك فقط)</th><td colspan="3"><span dir="ltr">${escapeHtml(doc.ownerContactLine)}</span></td></tr>`
              : ""
          }
        </tbody>
      </table>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-val"><bdo dir="ltr">${fmtNum(doc.metrics.documentedCriteriaCount)} / ${fmtNum(doc.metrics.includedCriteriaCount)}</bdo></div>
          <div class="kpi-lbl">البنود الموثّقة من المشمولة</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val">${fmtNum(doc.metrics.totalEvidencesCount)}</div>
          <div class="kpi-lbl">إجمالي شواهد الممارسة</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val"><bdo dir="ltr">${fmtNum(doc.metrics.approvedEvidencesCount)} / ${fmtNum(doc.metrics.totalEvidencesCount)}</bdo></div>
          <div class="kpi-lbl">الشواهد المعتمدة من المراجع</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val"><bdo dir="ltr">${fmtNum(doc.metrics.measuredImpactCount)} / ${fmtNum(doc.metrics.totalEvidencesCount)}</bdo></div>
          <div class="kpi-lbl">شواهد بأثر مقاس موثّق</div>
        </div>
      </div>

      ${doc.introduction ? `<div class="intro-box"><strong>مقدمة الملف:</strong> ${renderText(doc.introduction)}</div>` : ""}

      <nav class="toc-nav" aria-label="فهرس المحتويات">
        <h2>فهرس المحتويات القابل للنقر (${formatArabicCount(doc.criteria.length, CRITERION_ITEM_FORMS, numeralMode)})</h2>
        <ol>${tocRowsHtml}${appendicesTocItem}</ol>
      </nav>
    </div>

    ${criteriaHtml}
    ${appendicesHtml}

    <div class="closing-group">
      ${qrHtml}
      ${signersHtml}
      ${
        input.stampSignature &&
        (input.stampSignature.stampDataUrl || input.stampSignature.showStampSlot)
          ? `<div class="sers-portfolio-stamp-row"><div class="sers-stamp-circle">${
              input.stampSignature.stampDataUrl &&
              /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(
                input.stampSignature.stampDataUrl.trim(),
              )
                ? `<img src="${input.stampSignature.stampDataUrl.trim()}" alt="${escapeHtml(input.stampSignature.stampLabelAr || "الختم المدرسي")}" />`
                : `<span>${escapeHtml(input.stampSignature.stampLabelAr || "الختم المدرسي")}</span>`
            }</div></div>`
          : ""
      }
    </div>
  </article>
  ${watermarkPolicy?.required ? `<div class="sers-confidential-watermark" data-watermark-policy="M-12" aria-hidden="true"><span>«${watermarkPolicy.watermarkText}»</span></div>` : ""}
</body>
</html>`;
}

/**
 * Renders a matching executive publication-grade editable Arabic RTL DOCX portfolio
 * with internal clickable TOC bookmarks, ordered criteria, rich evidence cards/tables,
 * embedded full-frame thumbnails with altText, scannable QR + active OOXML ExternalHyperlink,
 * accurate page numbering (PAGE / NUMPAGES), and zero dev IDs or unselected criteria.
 */
export async function renderExecutivePortfolioDocx(
  input: ExecutivePortfolioDocumentInput,
): Promise<Buffer> {
  if (input.enforceTruthSlots) {
    assertNoUnresolvedTruthSlots(input);
  }
  const docData = sanitizePortfolioDocumentSnapshot(input);
  const numeralMode = normalizeNumeralMode(input.numeralMode);
  const fmtNum = (val: string | number) =>
    numeralMode === "arabic_indic"
      ? formatNumeralString(val, "arabic_indic", { smartPreserve: true })
      : String(val);
  const canonicalTheme = input.themeId ? getVisualThemeById(input.themeId) : null;
  const watermarkPolicy = input.confidential
    ? resolveConfidentialWatermarkPolicy(
        input.confidential === true ? { isConfidential: true } : input.confidential,
      )
    : null;
  const stripHexColor = (hex: string) => hex.trim().replace(/^#/, "").toUpperCase();

  const contentWidth = 10466; // A4 (11906) - 2*720 margins
  const primaryHex = docData.grayscalePrint
    ? "111827"
    : canonicalTheme
      ? stripHexColor(canonicalTheme.palette.primary)
      : docData.roleKind === "leadership"
        ? "1E3A5F"
        : "0D6E6E";
  const primaryDarkHex = docData.grayscalePrint
    ? "0F172A"
    : canonicalTheme
      ? stripHexColor(canonicalTheme.palette.primaryDark)
      : docData.roleKind === "leadership"
        ? "0F294A"
        : "0B4F4F";
  const softBgHex = docData.grayscalePrint
    ? "F8FAFC"
    : canonicalTheme
      ? stripHexColor(canonicalTheme.palette.surfaceMuted)
      : docData.roleKind === "leadership"
        ? "EFF6FF"
        : "F0FDFA";
  const borderHex = docData.grayscalePrint
    ? "CBD5E1"
    : canonicalTheme
      ? stripHexColor(canonicalTheme.palette.border)
      : docData.roleKind === "leadership"
        ? "BFDBFE"
        : "99F6E4";

  const noneB: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const solidB = (color = borderHex, size = 4): IBorderOptions => ({
    style: BorderStyle.SINGLE,
    size,
    color,
  });
  const gridBorders = (color = borderHex) => ({
    top: solidB(color),
    bottom: solidB(color),
    left: solidB(color),
    right: solidB(color),
    insideHorizontal: solidB(color),
    insideVertical: solidB(color),
  });

  const run = (
    text: string,
    opts: { bold?: boolean; size?: number; color?: string; rightToLeft?: boolean } = {},
  ) =>
    new TextRun({
      text: numeralMode === "arabic_indic" ? fmtNum(text) : text,
      font: { ascii: "Cairo", hAnsi: "Cairo", cs: "Cairo" },
      bold: opts.bold,
      boldComplexScript: opts.bold,
      size: opts.size ?? 18,
      sizeComplexScript: opts.size ?? 18,
      color: opts.color ?? "0F172A",
      rightToLeft: opts.rightToLeft ?? !/^[A-Za-z0-9]/.test(text),
      language: { value: "ar-SA", bidirectional: "ar-SA" },
    });

  const activeLink = (url: string, label?: string, size = 16) =>
    new ExternalHyperlink({
      link: url,
      children: [
        new TextRun({
          text: `\u200e${label || url}\u200e`,
          font: { ascii: "Cairo", hAnsi: "Cairo", cs: "Cairo" },
          size,
          sizeComplexScript: size,
          color: docData.grayscalePrint ? "111827" : "0563C1",
          underline: { type: UnderlineType.SINGLE, color: docData.grayscalePrint ? "111827" : "0563C1" },
          rightToLeft: false,
        }),
      ],
    });

  const children: Array<Paragraph | Table> = [];

  if (watermarkPolicy?.required) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        spacing: { after: 60 },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: "FEE2E2" },
        border: {
          top: solidB("B91C1C", 8),
          bottom: solidB("B91C1C", 8),
          left: solidB("B91C1C", 8),
          right: solidB("B91C1C", 8),
        },
        children: [
          run(`«${watermarkPolicy.watermarkText}» — وثيقة محمية الخصوصية للتداول المقيّد فقط`, {
            bold: true,
            size: 18,
            color: "B91C1C",
          }),
        ],
      }),
    );
  }

  const ministryLogo = reportInstitutionLogos({ ministryLogo: true, schoolLogo: "" })[0];
  const ministryLogoCellChildren: Paragraph[] = ministryLogo
    ? [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 0 },
          children: [
            new ImageRun({
              type: "png",
              data: ministryLogo.bytes,
              transformation: {
                width: Math.max(1, Math.round(ministryLogo.width * Math.min(72 / ministryLogo.width, 46 / ministryLogo.height))),
                height: Math.max(1, Math.round(ministryLogo.height * Math.min(72 / ministryLogo.width, 46 / ministryLogo.height))),
              },
              altText: { name: "portfolio-ministry-logo", title: ministryLogo.alt },
            }),
          ],
        }),
      ]
    : [new Paragraph({ alignment: AlignmentType.CENTER, children: [] })];

  // 1. Institutional Header Table (3-column Saudi MoE header with embedded logo)
  children.push(
    new Table({
      visuallyRightToLeft: true,
      width: { size: contentWidth, type: WidthType.DXA },
      columnWidths: [4466, 1500, 4500],
      layout: TableLayoutType.FIXED,
      borders: {
        top: noneB,
        left: noneB,
        right: noneB,
        insideHorizontal: noneB,
        insideVertical: noneB,
        bottom: solidB(primaryHex, 12),
      },
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: 4466, type: WidthType.DXA },
              margins: { top: 20, bottom: 70, left: 40, right: 40 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.START,
                  bidirectional: true,
                  spacing: { after: 20 },
                  children: [run("المملكة العربية السعودية · وزارة التعليم", { bold: true, size: 18, color: primaryDarkHex })],
                }),
                ...(docData.educationDepartment
                  ? [
                      new Paragraph({
                        alignment: AlignmentType.START,
                        bidirectional: true,
                        spacing: { after: 20 },
                        children: [run(docData.educationDepartment, { size: 17, color: primaryDarkHex })],
                      }),
                    ]
                  : []),
                new Paragraph({
                  alignment: AlignmentType.START,
                  bidirectional: true,
                  spacing: { after: 0 },
                  children: [run(docData.schoolName, { bold: true, size: 17 })],
                }),
              ],
            }),
            new TableCell({
              width: { size: 1500, type: WidthType.DXA },
              verticalAlign: VerticalAlign.CENTER,
              margins: { top: 20, bottom: 70, left: 20, right: 20 },
              children: ministryLogoCellChildren,
            }),
            new TableCell({
              width: { size: 4500, type: WidthType.DXA },
              margins: { top: 20, bottom: 70, left: 40, right: 40 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.END,
                  bidirectional: true,
                  spacing: { after: 20 },
                  children: [run(`العام الدراسي: ${docData.academicYear}`, { size: 16, color: "334155" })],
                }),
                new Paragraph({
                  alignment: AlignmentType.END,
                  bidirectional: true,
                  spacing: { after: 20 },
                  children: [run(`الدورة: ${docData.cycleLabel} — ${docData.periodLabel}`, { size: 16, color: "334155" })],
                }),
                new Paragraph({
                  alignment: AlignmentType.END,
                  bidirectional: true,
                  spacing: { after: 0 },
                  children: [run(`تاريخ توليد الملف: ${docData.generatedDateAr}`, { size: 16, color: "334155" })],
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  );

  // 2. Hero Title Banner
  children.push(
    new Paragraph({ spacing: { after: 60 }, children: [] }),
    new Table({
      visuallyRightToLeft: true,
      width: { size: contentWidth, type: WidthType.DXA },
      columnWidths: [contentWidth],
      layout: TableLayoutType.FIXED,
      borders: gridBorders(primaryHex),
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: contentWidth, type: WidthType.DXA },
              shading: {
                type: ShadingType.CLEAR,
                color: "auto",
                fill: docData.grayscalePrint ? "F1F5F9" : primaryHex,
              },
              margins: { top: 90, bottom: 90, left: 120, right: 120 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  keepNext: true,
                  spacing: { after: 30 },
                  children: [
                    run(docData.title, {
                      bold: true,
                      size: 28,
                      color: docData.grayscalePrint ? "111827" : "FFFFFF",
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  spacing: { after: 0 },
                  children: [
                    run(
                      `${docData.roleLabelAr} — ${docData.ownerName} · ${docData.editionLabelAr}`,
                      { size: 17, color: docData.grayscalePrint ? "334155" : "E2E8F0" },
                    ),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  );

  // 3. 4-Column Metadata & KPI Summary Table
  const metaWidths = [1950, 3283, 1950, 3283];
  const metaCell = (text: string, isHeader: boolean, w: number) =>
    new TableCell({
      width: { size: w, type: WidthType.DXA },
      shading: isHeader ? { type: ShadingType.CLEAR, color: "auto", fill: softBgHex } : undefined,
      margins: { top: 45, bottom: 45, left: 75, right: 75 },
      children: [
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { after: 0 },
          children: [run(text || "—", { bold: isHeader, size: 16, color: isHeader ? primaryDarkHex : "0F172A" })],
        }),
      ],
    });

  children.push(
    new Paragraph({ spacing: { after: 60 }, children: [] }),
    new Table({
      visuallyRightToLeft: true,
      width: { size: contentWidth, type: WidthType.DXA },
      columnWidths: metaWidths,
      layout: TableLayoutType.FIXED,
      borders: gridBorders(borderHex),
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            metaCell("الاسم الكامل", true, metaWidths[0]!),
            metaCell(docData.ownerName, false, metaWidths[1]!),
            metaCell("الدور الوظيفي", true, metaWidths[2]!),
            metaCell(
              docData.ownerSpecialization
                ? `${docData.roleLabelAr} — ${docData.ownerSpecialization}`
                : docData.roleLabelAr,
              false,
              metaWidths[3]!,
            ),
          ],
        }),
        new TableRow({
          cantSplit: true,
          children: [
            metaCell("تاريخ توليد الملف", true, metaWidths[0]!),
            metaCell(docData.generatedDateAr, false, metaWidths[1]!),
            metaCell("نطاق تواريخ التنفيذ الفعلية", true, metaWidths[2]!),
            metaCell(docData.executionDateRangeAr, false, metaWidths[3]!),
          ],
        }),
        new TableRow({
          cantSplit: true,
          children: [
            metaCell("البنود الموثّقة", true, metaWidths[0]!),
            metaCell(
              `${fmtNum(docData.metrics.documentedCriteriaCount)} من ${formatArabicCount(docData.metrics.includedCriteriaCount, CRITERION_ITEM_FORMS, numeralMode)}`,
              false,
              metaWidths[1]!,
            ),
            metaCell("الشواهد المعتمدة / الأثر المقاس", true, metaWidths[2]!),
            metaCell(
              `معتمد: \u202d${fmtNum(docData.metrics.approvedEvidencesCount)}/${fmtNum(docData.metrics.totalEvidencesCount)}\u202c · أثر مقاس: \u202d${fmtNum(docData.metrics.measuredImpactCount)}/${fmtNum(docData.metrics.totalEvidencesCount)}\u202c`,
              false,
              metaWidths[3]!,
            ),
          ],
        }),
      ],
    }),
  );

  if (docData.introduction) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        spacing: { before: 80, after: 60, line: 260 },
        children: [
          run("مقدمة الملف: ", { bold: true, size: 17, color: primaryDarkHex }),
          run(docData.introduction, { size: 17 }),
        ],
      }),
    );
  }

  // 4. Clickable Bookmarked Table of Contents (ONLY included criteria!)
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.START,
      bidirectional: true,
      keepNext: true,
      spacing: { before: 90, after: 50 },
      shading: { type: ShadingType.CLEAR, color: "auto", fill: softBgHex },
      children: [
        run(`فهرس المحتويات القابل للنقر (${formatArabicCount(docData.criteria.length, CRITERION_ITEM_FORMS, numeralMode)})`, {
          bold: true,
          size: 19,
          color: primaryDarkHex,
        }),
      ],
    }),
  );
  for (const crit of docData.criteria) {
    const bookmarkId = `bm_${crit.anchorId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    children.push(
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        spacing: { before: 20, after: 25, line: 235 },
        children: [
          new InternalHyperlink({
            anchor: bookmarkId,
            children: [
              new TextRun({
                text: `${fmtNum(crit.ordinal)}. ${crit.title}`,
                font: { ascii: "Cairo", hAnsi: "Cairo", cs: "Cairo" },
                bold: true,
                boldComplexScript: true,
                size: 17,
                sizeComplexScript: 17,
                color: docData.grayscalePrint ? "111827" : "0563C1",
                underline: { type: UnderlineType.SINGLE, color: docData.grayscalePrint ? "111827" : "0563C1" },
                rightToLeft: true,
                language: { value: "ar-SA", bidirectional: "ar-SA" },
              }),
            ],
          }),
          run(
            ` — ${crit.weightPercent !== undefined ? `الوزن ${fmtNum(crit.weightPercent)}% · ` : ""}${formatArabicCount(crit.evidences.length, "evidence", numeralMode)}`,
            { size: 16, color: "475569" },
          ),
        ],
      }),
    );
  }

  // 5. Ordered Criteria Sections & Rich 6-Facet Evidence Cards
  for (let critIdx = 0; critIdx < docData.criteria.length; critIdx++) {
    const crit = docData.criteria[critIdx]!;
    const bookmarkId = `bm_${crit.anchorId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    const approvedCount = crit.evidences.filter(e => e.reviewerDecision === "approved").length;

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.START,
        bidirectional: true,
        keepNext: true,
        pageBreakBefore: !docData.isSelective && docData.criteria.length >= 4 && critIdx === 0,
        spacing: { before: 140, after: 45 },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: softBgHex },
        border: { right: solidB(primaryHex, 18), bottom: solidB(borderHex, 4) },
        children: [
          new Bookmark({
            id: bookmarkId,
            children: [
              run(`${fmtNum(crit.ordinal)}. ${crit.title}`, { bold: true, size: 20, color: primaryDarkHex }),
            ],
          }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.START,
        bidirectional: true,
        keepNext: true,
        spacing: { after: 55 },
        children: [
          run(
            `${crit.weightPercent !== undefined ? `الوزن المرجعي: ${fmtNum(crit.weightPercent)}% · ` : ""}الشواهد الموثّقة: ${formatArabicCount(crit.evidences.length, "evidence", numeralMode)} · المعتمدة من المراجع: \u202d${fmtNum(approvedCount)}/${fmtNum(crit.evidences.length)}\u202c`,
            { size: 16, color: "475569" },
          ),
        ],
      }),
    );

    if (crit.evidences.length === 0) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { after: 60 },
          children: [run("لم تُرفق شواهد موثّقة لهذا البند ضمن نطاق هذا الملف.", { size: 16, color: "64748B" })],
        }),
      );
      continue;
    }

    for (let eIdx = 0; eIdx < crit.evidences.length; eIdx++) {
      const ev = crit.evidences[eIdx]!;
      const cardParas: Paragraph[] = [
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          keepNext: true,
          spacing: { after: 35 },
          children: [
            run(`${crit.ordinal}.${eIdx + 1} ${ev.title}  `, { bold: true, size: 18, color: primaryDarkHex }),
            run(`[${ev.reviewerDecisionLabelAr}]`, { bold: true, size: 16, color: primaryHex }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { after: 30, line: 245 },
          children: [
            run("الممارسة الموثّقة: ", { bold: true, size: 16, color: primaryDarkHex }),
            run(ev.documentedPractice, { size: 16 }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { after: 30, line: 240 },
          children: [
            run("تاريخ التنفيذ الفعلي: ", { bold: true, size: 16, color: primaryDarkHex, rightToLeft: true }),
            run(ev.executionDate, {
              size: 16,
              rightToLeft: !/^[0-9A-Za-z]/.test(ev.executionDate),
            }),
            run("  \u200F|\u200F  ", { size: 16, color: "64748B", rightToLeft: true }),
            run("صِلة الشاهد بالبند: ", { bold: true, size: 16, color: primaryDarkHex, rightToLeft: true }),
            run(ev.criterionLinkage, { size: 16, rightToLeft: true }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { after: 30, line: 240 },
          children: [
            run("القرينة والمرفق: ", { bold: true, size: 16, color: primaryDarkHex, rightToLeft: true }),
            run(`${ev.proofKindLabelAr} — ${ev.proofLabel}`, { size: 16, rightToLeft: true }),
            run("  \u200F|\u200F  ", { size: 16, color: "64748B", rightToLeft: true }),
            run("الأثر المقاس: ", { bold: true, size: 16, color: primaryDarkHex, rightToLeft: true }),
            run(ev.measuredImpact, { size: 16, rightToLeft: true }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.START,
          bidirectional: true,
          spacing: { after: ev.verificationUrl ? 30 : 0, line: 240 },
          children: [
            run("قرار المراجع وسببه: ", { bold: true, size: 16, color: primaryDarkHex, rightToLeft: true }),
            run(`${ev.reviewerDecisionLabelAr} (${ev.reviewerName} — ${ev.reviewerRole}`, {
              size: 16,
              rightToLeft: true,
            }),
            ...(ev.reviewerDate
              ? [
                  run(" · ", { size: 16, rightToLeft: true }),
                  run(ev.reviewerDate, {
                    size: 16,
                    rightToLeft: !/^[0-9A-Za-z]/.test(ev.reviewerDate),
                  }),
                ]
              : []),
            run(`): ${ev.reviewerReason}`, { size: 16, rightToLeft: true }),
          ],
        }),
      ];

      if (ev.verificationUrl) {
        cardParas.push(
          new Paragraph({
            alignment: AlignmentType.START,
            bidirectional: true,
            spacing: { after: 0, line: 230 },
            children: [
              run(`رابط التحقق (${ev.verificationDescription}): `, { bold: true, size: 15, color: "334155" }),
              activeLink(ev.verificationUrl, ev.verificationUrl, 15),
            ],
          }),
        );
      }

      if (ev.proofThumbnailPngBase64) {
        const pngBuf = Buffer.from(ev.proofThumbnailPngBase64, "base64");
        const dims = readPngDims(pngBuf);
        if (dims) {
          const scale = Math.min(180 / dims.width, 110 / dims.height, 1);
          cardParas.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 40, after: 15 },
              children: [
                new ImageRun({
                  type: "png",
                  data: pngBuf,
                  transformation: {
                    width: Math.max(32, Math.round(dims.width * scale)),
                    height: Math.max(32, Math.round(dims.height * scale)),
                  },
                  altText: {
                    name: `portfolio-proof-${crit.ordinal}-${eIdx + 1}`,
                    title: ev.title,
                    description: ev.proofAltText,
                  },
                }),
              ],
            }),
          );
        }
      }

      children.push(
        new Table({
          visuallyRightToLeft: true,
          width: { size: contentWidth, type: WidthType.DXA },
          columnWidths: [contentWidth],
          layout: TableLayoutType.FIXED,
          borders: gridBorders("CBD5E1"),
          rows: [
            new TableRow({
              cantSplit: true,
              children: [
                new TableCell({
                  width: { size: contentWidth, type: WidthType.DXA },
                  margins: { top: 60, bottom: 60, left: 100, right: 100 },
                  children: cardParas,
                }),
              ],
            }),
          ],
        }),
        new Paragraph({ spacing: { after: 55 }, children: [] }),
      );
    }
  }

  // 6. Appendices Table (with repeating tblHeader)
  if (docData.appendices.length > 0) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.START,
        bidirectional: true,
        keepNext: true,
        spacing: { before: 120, after: 50 },
        shading: { type: ShadingType.CLEAR, color: "auto", fill: softBgHex },
        children: [run(`الملاحق والوثائق المساندة (${docData.appendices.length})`, { bold: true, size: 19, color: primaryDarkHex })],
      }),
    );
    const appWidths = [700, 2600, 1500, 1500, 4166];
    const appHeader = new TableRow({
      tableHeader: true,
      cantSplit: true,
      children: ["م", "عنوان الملحق", "النوع", "التاريخ", "الوصف والرابط"].map(
        (h, idx) =>
          new TableCell({
            width: { size: appWidths[idx]!, type: WidthType.DXA },
            shading: { type: ShadingType.CLEAR, color: "auto", fill: softBgHex },
            margins: { top: 45, bottom: 45, left: 65, right: 65 },
            children: [
              new Paragraph({
                alignment: AlignmentType.START,
                bidirectional: true,
                spacing: { after: 0 },
                children: [run(h, { bold: true, size: 16, color: primaryDarkHex })],
              }),
            ],
          }),
      ),
    });
    const appRows = docData.appendices.map(
      (app, idx) =>
        new TableRow({
          cantSplit: true,
          children: [
            String(idx + 1),
            app.title,
            app.kindLabel,
            app.dateLabel || "—",
            app.summary,
          ].map((val, cIdx) => {
            const cellParas = [
              new Paragraph({
                alignment: AlignmentType.START,
                bidirectional: true,
                spacing: { after: cIdx === 4 && app.verificationUrl ? 25 : 0 },
                children: [run(val, { size: 15 })],
              }),
            ];
            if (cIdx === 4 && app.verificationUrl) {
              cellParas.push(
                new Paragraph({
                  alignment: AlignmentType.RIGHT,
                  spacing: { after: 0 },
                  children: [activeLink(app.verificationUrl, app.verificationUrl, 14)],
                }),
              );
            }
            return new TableCell({
              width: { size: appWidths[cIdx]!, type: WidthType.DXA },
              margins: { top: 40, bottom: 40, left: 65, right: 65 },
              children: cellParas,
            });
          }),
        }),
    );
    children.push(
      new Table({
        visuallyRightToLeft: true,
        width: { size: contentWidth, type: WidthType.DXA },
        columnWidths: appWidths,
        layout: TableLayoutType.FIXED,
        borders: gridBorders("CBD5E1"),
        rows: [appHeader, ...appRows],
      }),
      new Paragraph({ spacing: { after: 65 }, children: [] }),
    );
  }

  // 7. Scannable QR + Active Clickable Verification Hyperlink Box
  if (docData.qrReference) {
    const qrPng = await QRCode.toBuffer(docData.qrReference.url, {
      type: "png",
      width: 180,
      margin: 1,
      errorCorrectionLevel: "M",
    });
    children.push(
      new Table({
        visuallyRightToLeft: true,
        width: { size: contentWidth, type: WidthType.DXA },
        columnWidths: [8666, 1800],
        layout: TableLayoutType.FIXED,
        borders: {
          top: { style: BorderStyle.DASHED, size: 6, color: primaryHex },
          bottom: { style: BorderStyle.DASHED, size: 6, color: primaryHex },
          left: { style: BorderStyle.DASHED, size: 6, color: primaryHex },
          right: { style: BorderStyle.DASHED, size: 6, color: primaryHex },
          insideHorizontal: noneB,
          insideVertical: noneB,
        },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: 8666, type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                shading: { type: ShadingType.CLEAR, color: "auto", fill: softBgHex },
                margins: { top: 60, bottom: 60, left: 90, right: 90 },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.START,
                    bidirectional: true,
                    keepNext: true,
                    spacing: { after: 25 },
                    children: [run(docData.qrReference.label, { bold: true, size: 17, color: primaryDarkHex })],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.START,
                    bidirectional: true,
                    keepNext: true,
                    spacing: { after: 25 },
                    children: [run(docData.qrReference.description, { size: 15, color: "334155" })],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    spacing: { after: 25 },
                    children: [activeLink(docData.qrReference.url, docData.qrReference.url, 15)],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.START,
                    bidirectional: true,
                    spacing: { after: 0 },
                    children: [
                      run(
                        `بصمة النسخة الثابتة: ${docData.contentDigestShort} · إصدار ${docData.versionNumber} · ${docData.editionLabelAr}`,
                        { size: 14, color: "475569" },
                      ),
                    ],
                  }),
                ],
              }),
              new TableCell({
                width: { size: 1800, type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                shading: { type: ShadingType.CLEAR, color: "auto", fill: softBgHex },
                margins: { top: 50, bottom: 50, left: 50, right: 50 },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { after: 0 },
                    children: [
                      new ImageRun({
                        type: "png",
                        data: qrPng,
                        transformation: { width: 88, height: 88 },
                        altText: {
                          name: "portfolio-verification-qr",
                          title: docData.qrReference.label,
                          description: docData.qrReference.altText,
                        },
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
      new Paragraph({ spacing: { after: 65 }, children: [] }),
    );
  }

  // 8. Horizontal Unbroken Signatures Row
  if (docData.signers.length > 0) {
    const colW = Math.floor(contentWidth / docData.signers.length);
    const widths = docData.signers.map((_, i) =>
      i === docData.signers.length - 1 ? contentWidth - colW * (docData.signers.length - 1) : colW,
    );
    children.push(
      new Table({
        visuallyRightToLeft: true,
        width: { size: contentWidth, type: WidthType.DXA },
        columnWidths: widths,
        layout: TableLayoutType.FIXED,
        borders: {
          top: solidB(borderHex, 6),
          bottom: noneB,
          left: noneB,
          right: noneB,
          insideHorizontal: noneB,
          insideVertical: noneB,
        },
        rows: [
          new TableRow({
            cantSplit: true,
            children: docData.signers.map(
              (sig, idx) =>
                new TableCell({
                  width: { size: widths[idx]!, type: WidthType.DXA },
                  margins: { top: 65, bottom: 30, left: 60, right: 60 },
                  children: [
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      bidirectional: true,
                      keepNext: true,
                      spacing: { after: 25 },
                      children: [run(sig.roleTitle, { bold: true, size: 17, color: primaryDarkHex })],
                    }),
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      bidirectional: true,
                      keepNext: true,
                      spacing: { after: 45 },
                      children: [run(sig.name || "........................", { size: 17 })],
                    }),
                    new Paragraph({
                      alignment: AlignmentType.CENTER,
                      spacing: { after: 0 },
                      children: [run("____________________", { size: 14, color: "94A3B8" })],
                    }),
                  ],
                }),
            ),
          }),
        ],
      }),
    );
  }

  const runningHeaderText = `${watermarkPolicy?.required ? "«سري» · " : ""}${docData.schoolName} — ${docData.title}`.slice(0, 64);
  const doc = new Document({
    creator: "SERS",
    lastModifiedBy: "SERS",
    title: docData.title,
    subject: `${docData.roleLabelAr} — ${docData.academicYear}`,
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 820, right: 720, bottom: 820, left: 720, header: 420, footer: 420 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.START,
                bidirectional: true,
                spacing: { after: 0 },
                children: [
                  run(runningHeaderText, {
                    size: 15,
                    bold: Boolean(watermarkPolicy?.required),
                    color: watermarkPolicy?.required ? "B91C1C" : "64748B",
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                bidirectional: true,
                spacing: { after: 0 },
                children: [
                  run("صفحة ", { size: 16, color: "475569" }),
                  new TextRun({ children: [PageNumber.CURRENT], font: "Cairo", size: 16, color: "475569" }),
                  run(" من ", { size: 16, color: "475569" }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], font: "Cairo", size: 16, color: "475569" }),
                  run(`  ·  ${docData.editionLabelAr}`, { size: 15, color: "64748B" }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const packed = Buffer.from(await Packer.toBuffer(doc));
  const cairoFonts = reportFontAssets("Cairo");
  if (!cairoFonts) return packed;

  const zip = await JSZip.loadAsync(packed);
  const part = "word/fontTable.xml";
  const relsPart = "word/_rels/fontTable.xml.rels";
  const fontTable = await zip.file(part)?.async("string");
  const rels = await zip.file(relsPart)?.async("string");
  if (fontTable && rels && fontTable.endsWith("/>") && rels.endsWith("/>") && !fontTable.includes("<w:font ")) {
    const entries = Object.entries(cairoFonts).map(([weight, source], index) => {
      const id = `rId${index + 1}`;
      const target = `fonts/report-${weight}.odttf`;
      const guid = createHash("sha256").update(source).digest().subarray(0, 16);
      guid[6] = (guid[6]! & 0x0f) | 0x40;
      guid[8] = (guid[8]! & 0x3f) | 0x80;
      const hex = guid.toString("hex").toUpperCase();
      const key = `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}}`;
      const bytes = Buffer.from(source);
      const mask = Buffer.from(hex, "hex").reverse();
      for (let i = 0; i < 32; i++) bytes[i] = bytes[i]! ^ mask[i % 16]!;
      zip.file(`word/${target}`, bytes);
      return {
        reference: `<w:embed${weight === "regular" ? "Regular" : "Bold"} r:id="${id}" w:fontKey="${key}"/>`,
        relationship: `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="${target}"/>`,
      };
    });
    zip.file(part, `${fontTable.slice(0, -2)}><w:font w:name="Cairo">${entries.map(e => e.reference).join("")}</w:font></w:fonts>`);
    zip.file(relsPart, `${rels.slice(0, -2)}>${entries.map(e => e.relationship).join("")}</Relationships>`);
    const settings = await zip.file("word/settings.xml")?.async("string");
    if (settings && !settings.includes("<w:embedTrueTypeFonts")) {
      zip.file("word/settings.xml", settings.replace("<w:evenAndOddHeaders", "<w:embedTrueTypeFonts/><w:evenAndOddHeaders"));
    }
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

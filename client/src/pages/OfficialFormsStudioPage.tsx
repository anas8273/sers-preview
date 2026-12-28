import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useLocation, useRoute } from "wouter";
import {
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  Clock,
  CloudUpload,
  FileDown,
  FileText,
  ImagePlus,
  Layers,
  LayoutGrid,
  Link2,
  ListOrdered,
  Loader2,
  Lock,
  MoreHorizontal,
  Palette,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Undo2,
  Users,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import AppSidebar from "@/components/AppSidebar";
import { aiFailureMessage } from "@/lib/ai-feedback";
import { downloadOrShareExportBlob } from "@/lib/pdf-export";
import { usePreviewScale } from "@/hooks/usePreviewScale";
import OfficialA4Document, {
  printOfficialA4Document,
  type OfficialA4DocumentData,
  type OfficialA4PhotoItem,
} from "@/components/OfficialA4Document";
import {
  LetterheadStampPad,
  type LetterheadStampValue,
} from "@/components/LetterheadStampPad";
import { useAuth } from "@/_core/hooks/useAuth";
import { resolveAutoFillIdentity } from "@/lib/report-identity-autofill";
import { trpc } from "@/lib/trpc";
import { toMutableFieldDefinitions } from "@/lib/tool-draft-storage";
import {
  buildAuthorizedEvidenceAssetUrl,
  buildOfficialFormCloudDraftPayload,
  buildOfficialFormStructuredSnapshot,
  buildUnifiedDocxPayloadFromOfficialForm,
  createStudioEditSequenceState,
  evaluateOfficialFormPartialPhotoRestore,
  markStudioProgrammaticBaseline,
  observeStudioDraftRender,
  OFFICIAL_PREVIEW_THUMB_MAX_CHARS,
  restoreOfficialFormFromDraft,
  ReportDocumentValidationError,
} from "@shared/report-projection";
import {
  evaluateFormPhotoSlots,
  evaluateFormThemeCompatibility,
  getOfficialA4Theme,
  getOfficialFormBySlug,
  getOfficialFormProfile,
  hasObsoleteMinistryName,
  OFFICIAL_A4_THEMES,
  OFFICIAL_DOCUMENT_FAMILY_SPECS,
  OFFICIAL_FORM_CATEGORIES,
  OFFICIAL_FORM_ROLES,
  OFFICIAL_FORMS_CATALOG,
  resolveOfficialDocumentIntent,
  type OfficialA4ThemeId,
  type OfficialDocumentIntent,
  type OfficialFormCategory,
  type OfficialFormDefinition,
  type OfficialFormRole,
  type OfficialFormSigner,
} from "@shared/official-forms-catalog";
import {
  SMART_DOCUMENT_DOMAINS,
  SMART_DOCUMENTS_CATALOG_BATCH1,
  SMART_DOCUMENTS_ROADMAP_COUNTS,
  getSmartDocumentByCode,
  searchSmartDocumentsArabic,
  type SmartDocumentBlueprint,
  type SmartDocumentDomain,
} from "@shared/smart-documents-catalog";
import {
  CANONICAL_VISUAL_THEMES_8,
  DEFAULT_VISUAL_THEME_ID,
  LAYOUT_MASTERS_5,
  evaluateThemeCompatibility,
  getLayoutMasterById,
  getVisualThemeById,
  resolveVisualThemeCssVars,
  type LayoutMasterId,
  type VisualThemeId,
} from "@shared/visual-themes-registry";
import {
  PHOTO_CONSENT_4_CLAUSES_STRUCTURED,
  resolveConfidentialWatermarkPolicy,
  scanUnresolvedTruthSlots,
} from "@shared/truth-slots";
import {
  CANONICAL_SAUDI_ROLES_18,
  type CanonicalSaudiRoleId,
} from "@shared/role-pack-registry";

const RECENT_FORMS_STORAGE_KEY = "sers:official-forms:recent:v1";
const FAVORITE_FORMS_STORAGE_KEY = "sers:official-forms:favorites:v1";
const FORM_LOCAL_DRAFT_PREFIX = "sers:official-form-draft:v2:";
const NAMED_DRAFTS_SESSION_KEY = "sers:official-forms:named-drafts:v1";

export interface AutoTocEntry {
  index: number;
  id: string;
  titleAr: string;
  kind: "header" | "metadata" | "section" | "photos" | "photo_consent" | "signers";
  wordCount: number;
  filled: boolean;
}

export interface NamedStudioDraftSnapshot {
  themeId: OfficialA4ThemeId;
  visualThemeId: VisualThemeId;
  layoutId: LayoutMasterId;
  educationDepartment: string;
  schoolName: string;
  hijriDate: string;
  academicTerm: string;
  showMinistryLogo: boolean;
  customTitle: string;
  metaValues: Record<string, string>;
  contentValues: Record<string, string>;
  qrUrl: string;
  qrLabel: string;
  signers: OfficialFormSigner[];
  isConfidential: boolean;
  includePhotoConsent4Clauses: boolean;
}

export interface NamedStudioDraft {
  id: string;
  name: string;
  formSlug: string;
  formCode: string;
  formTitle: string;
  updatedAt: string;
  snapshot: NamedStudioDraftSnapshot;
}

/**
 * Maps any of the 8 canonical SERS v8 visual themes to its closest compatible OfficialA4ThemeId
 * for backwards-compatible cloud draft storage & Word/PDF export.
 */
export function mapVisualThemeToOfficialA4Theme(themeId: VisualThemeId): OfficialA4ThemeId {
  switch (themeId) {
    case "diriyah-emerald":
    case "sports-energy-emerald":
    case "guidance-calm-sage":
      return "vision-emerald";
    case "royal-heritage-gold":
    case "early-childhood-warmth":
      return "national-gold";
    case "modern-academic-slate":
      return "classic-charcoal";
    case "stem-innovation-blue":
      return "royal-navy";
    case "moe-formal-teal":
    default:
      return "moe-teal";
  }
}

function mapSmartDomainToOfficialCategory(domain: SmartDocumentDomain): OfficialFormCategory {
  switch (domain) {
    case "covers_letters":
    case "certificates":
      return "covers-letters";
    case "teacher_classroom":
      return "teaching";
    case "admin_leadership":
    case "etec_quality":
      return "leadership-admin";
    case "diagnostics_nafs":
      return "reports";
    case "safety_emergency":
    case "health_core":
    case "counseling_guidance":
    default:
      return "counseling-safety";
  }
}

function mapCanonicalRolesToOfficialRoles(
  roleIds: readonly CanonicalSaudiRoleId[],
): OfficialFormRole[] {
  const mapped = new Set<OfficialFormRole>();
  for (const r of roleIds) {
    if (r === "principal" || r === "admin-assistant") mapped.add("principal");
    else if (r.startsWith("deputy-")) mapped.add("vice-principal");
    else if (r === "counselor-student" || r === "career-guidance") mapped.add("counselor");
    else if (r === "counselor-health") mapped.add("health");
    else if (r === "activity-leader" || r === "gifted-coordinator") mapped.add("activity");
    else if (r === "kindergarten-teacher") mapped.add("kg");
    else if (r === "special-ed-teacher") mapped.add("special-ed");
    else if (r === "lab-technician" || r === "lrc-librarian") mapped.add("lab-lrc");
    else mapped.add("teacher");
  }
  return mapped.size > 0 ? Array.from(mapped) : ["teacher"];
}

/**
 * Adapts any of the 75 live Batch 1 parametric Smart Documents (`@shared/smart-documents-catalog`)
 * into a full editable `OfficialFormDefinition` for split-screen editing, A4 preview, and export.
 */
export function adaptSmartDocumentToOfficialForm(
  doc: SmartDocumentBlueprint,
): OfficialFormDefinition {
  const nonCommonFields = doc.fields.filter(
    f =>
      f.key !== "schoolName" &&
      f.key !== "academicYear" &&
      f.key !== "hijriDate" &&
      f.key !== "principalName",
  );
  const metaFieldCandidates = nonCommonFields.filter(
    f =>
      f.type === "text" ||
      f.type === "date_hijri" ||
      f.type === "number" ||
      f.type === "select" ||
      f.type === "boolean",
  );
  const contentFieldCandidates = nonCommonFields.filter(
    f =>
      f.type === "textarea" ||
      f.type === "list" ||
      f.type === "table" ||
      f.type === "consent_clauses",
  );

  const metaFields =
    metaFieldCandidates.length > 0
      ? metaFieldCandidates.map(f => ({
          key: f.key,
          label: f.labelAr,
          placeholder: f.placeholderAr || (f.optionsAr ? f.optionsAr.join(" / ") : f.labelAr),
        }))
      : [
          { key: "targetGroup", label: "الفئة المستهدفة", placeholder: "الفئة المستهدفة أو الجهة" },
          { key: "referenceCode", label: "المرجع التنظيمي", placeholder: doc.code },
        ];

  const contentFields =
    contentFieldCandidates.length > 0
      ? contentFieldCandidates.map(f => ({
          key: f.key,
          label: f.labelAr,
          placeholder: f.placeholderAr || `أدخل تفاصيل ${f.labelAr}`,
          rows: f.type === "table" ? 4 : 3,
        }))
      : [
          {
            key: "executiveSummary",
            label: "تفاصيل التنفيذ والتوثيق",
            placeholder: doc.summaryAr,
            rows: 4,
          },
        ];

  const hasPhotoGallery = doc.fields.some(f => f.type === "photo_gallery");
  const photoSlots: 0 | 2 | 4 | 6 = hasPhotoGallery
    ? 4
    : doc.requiresPhotoConsent4Clauses
      ? 2
      : 0;

  return {
    slug: doc.code.toLowerCase(),
    code: doc.code,
    title: doc.titleAr,
    description: doc.summaryAr,
    category: mapSmartDomainToOfficialCategory(doc.domain),
    roles: mapCanonicalRolesToOfficialRoles(doc.roleIds),
    defaultLayout:
      doc.domain === "covers_letters" && doc.code === "SERS-COV-01"
        ? "cover"
        : photoSlots === 4
          ? "photo-grid-4"
          : photoSlots === 2
            ? "photo-grid-2"
            : "compact-1page",
    photoSlots,
    supportsQr: true,
    metaFields,
    contentFields,
    defaultSigners: [
      { roleTitle: "مُعدّ الوثيقة", name: "" },
      { roleTitle: "مدير / مديرة المدرسة", name: "" },
    ],
  };
}

function countArabicWords(text: string): number {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Generates an automatic structured Table of Contents (`فهرس تلقائي`) from live document sections,
 * metadata completion, evidence photo slots, 4-clause photo consent, and signatories.
 */
export function buildAutoTableOfContents(input: {
  documentTitle: string;
  metaValues: Record<string, string>;
  contentFields: ReadonlyArray<{ key: string; label: string }>;
  contentValues: Record<string, string>;
  photosCount: number;
  includePhotoConsent4Clauses: boolean;
  signersCount: number;
}): AutoTocEntry[] {
  const entries: AutoTocEntry[] = [];
  let idx = 1;

  const metaFilledCount = Object.values(input.metaValues).filter(v => v.trim().length > 0).length;
  entries.push({
    index: idx++,
    id: "toc-header",
    titleAr: input.documentTitle.trim() || "الترويسة والبيانات الأساسية",
    kind: "header",
    wordCount: countArabicWords(input.documentTitle),
    filled: Boolean(input.documentTitle.trim()),
  });

  entries.push({
    index: idx++,
    id: "toc-metadata",
    titleAr: "جدول البيانات الأساسية للوثيقة",
    kind: "metadata",
    wordCount: Object.values(input.metaValues).reduce((sum, val) => sum + countArabicWords(val), 0),
    filled: metaFilledCount > 0,
  });

  for (const field of input.contentFields) {
    const val = input.contentValues[field.key] ?? "";
    entries.push({
      index: idx++,
      id: `content-${field.key}`,
      titleAr: field.label,
      kind: "section",
      wordCount: countArabicWords(val),
      filled: val.trim().length > 0,
    });
  }

  if (input.photosCount > 0) {
    entries.push({
      index: idx++,
      id: "toc-photos",
      titleAr: `الشواهد المصوّرة (${input.photosCount})`,
      kind: "photos",
      wordCount: input.photosCount,
      filled: true,
    });
  }

  if (input.includePhotoConsent4Clauses) {
    entries.push({
      index: idx++,
      id: "toc-photo-consent",
      titleAr: "إقرار موافقة ولي الأمر على التصوير والنشر (4 بنود PDPL)",
      kind: "photo_consent",
      wordCount: 4,
      filled: true,
    });
  }

  if (input.signersCount > 0) {
    entries.push({
      index: idx++,
      id: "toc-signers",
      titleAr: `الاعتماد والتواقيع الرسمية (${input.signersCount})`,
      kind: "signers",
      wordCount: input.signersCount,
      filled: true,
    });
  }

  return entries;
}

/**
 * Pure helper to upsert a named draft cleanly (most-recently-updated first, bounded to `maxDrafts`).
 */
export function upsertNamedDraft(
  list: readonly NamedStudioDraft[],
  draft: NamedStudioDraft,
  maxDrafts = 20,
): NamedStudioDraft[] {
  const next = [draft, ...list.filter(item => item.id !== draft.id)];
  return next.slice(0, Math.max(1, maxDrafts));
}

/**
 * Pure helper to delete a named draft by id.
 */
export function removeNamedDraft(
  list: readonly NamedStudioDraft[],
  draftId: string,
): NamedStudioDraft[] {
  return list.filter(item => item.id !== draftId);
}

function readNamedDraftsFromSession(): NamedStudioDraft[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(NAMED_DRAFTS_SESSION_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NamedStudioDraft[]) : [];
  } catch {
    return [];
  }
}

function writeNamedDraftsToSession(drafts: readonly NamedStudioDraft[]): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(NAMED_DRAFTS_SESSION_KEY, JSON.stringify(drafts));
  } catch {
    // Ignore sessionStorage quota errors
  }
}

type IntentFilterOption =
  | "all"
  | "activity_implementation_card"
  | "activity_narrative_report"
  | "teaching_strategy_report"
  | "plc_lesson_research"
  | "official_correspondence"
  | "operational_record";

const INTENT_FILTER_CHIPS: ReadonlyArray<{ id: IntentFilterOption; label: string }> = [
  { id: "all", label: "كل الأغراض" },
  { id: "activity_implementation_card", label: "بطاقة تنفيذ نشاط" },
  { id: "activity_narrative_report", label: "تقرير نشاط سردي" },
  { id: "teaching_strategy_report", label: "استراتيجية وزيارة" },
  { id: "plc_lesson_research", label: "مجتمع تعلم / بحث درس / إجرائي" },
  { id: "official_correspondence", label: "خطابات وقرارات رسمية" },
  { id: "operational_record", label: "سجلات وتوجيه وصحة" },
];

type AiFieldProposal = {
  key: string;
  label: string;
  previousValue: string;
  proposedValue: string;
  status: "pending" | "accepted" | "rejected";
};

type DeletedPhotoRecord = {
  photo: OfficialA4PhotoItem;
  index: number;
};

type LocalDraftEnvelope = {
  themeId: OfficialA4ThemeId;
  educationDepartment: string;
  schoolName: string;
  hijriDate: string;
  academicTerm: string;
  showMinistryLogo: boolean;
  customTitle: string;
  metaValues: Record<string, string>;
  contentValues: Record<string, string>;
  photos: OfficialA4PhotoItem[];
  qrUrl: string;
  qrLabel: string;
  signers: OfficialFormSigner[];
  savedWorkId: number | null;
  savedRevision: number;
  updatedAt: string;
};

function readStringArrayFromStorage(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function writeStringArrayToStorage(key: string, items: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function parsePositiveWorkIdFromSearch(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("workId");
    if (!raw || !/^[1-9][0-9]*$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

async function buildLightweightThumbnail(sourceDataUrl: string, maxDimension = 320, quality = 0.65): Promise<string | undefined> {
  return new Promise(resolve => {
    const img = new Image();
    img.onerror = () => resolve(undefined);
    img.onload = () => {
      const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(undefined);
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const thumb = canvas.toDataURL("image/jpeg", quality);
      resolve(thumb.length <= OFFICIAL_PREVIEW_THUMB_MAX_CHARS ? thumb : undefined);
    };
    img.src = sourceDataUrl;
  });
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

function makeUploadIdempotencyKey(): string {
  const rand = new Uint8Array(16);
  crypto.getRandomValues(rand);
  return `formphoto_${Array.from(rand, b => b.toString(16).padStart(2, "0")).join("")}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

function dataUrlToBinaryImage(dataUrl: string, fallbackIdx: number): {
  bytes: Uint8Array;
  mimeType: "image/jpeg" | "image/png";
  fileName: string;
} {
  const match = /^data:(image\/(?:jpeg|jpg|png));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error("صيغة الصورة غير مدعومة للرفع السحابي (يُقبل JPEG أو PNG فقط).");
  }
  const mimeType: "image/jpeg" | "image/png" =
    match[1].toLowerCase() === "image/png" ? "image/png" : "image/jpeg";
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  const ext = mimeType === "image/png" ? "png" : "jpg";
  return { bytes, mimeType, fileName: `official-photo-${fallbackIdx + 1}.${ext}` };
}

async function fetchAuthorizedPhotoAsDataUrl(assetUrl: string): Promise<string> {
  const res = await fetch(assetUrl, { credentials: "include" });
  if (!res.ok) {
    throw new Error("تعذر قراءة الصورة الأصلية من التخزين السحابي المعتمد.");
  }
  const contentType = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
  const mime = contentType === "image/png" ? "image/png" : "image/jpeg";
  const buf = new Uint8Array(await res.arrayBuffer());
  return `data:${mime};base64,${bytesToBase64(buf)}`;
}

async function readOriginalImagePreserveBytes(file: File): Promise<{
  dataUrl: string;
  previewDataUrl?: string;
  bytes: number;
  mimeType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  sha256: string;
}> {
  const rawBuffer = new Uint8Array(await file.arrayBuffer());
  const isJpeg = file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name);
  const isPng = file.type === "image/png" || /\.png$/i.test(file.name);

  if (isJpeg || isPng) {
    const mimeType: "image/jpeg" | "image/png" = isPng ? "image/png" : "image/jpeg";
    const dataUrl = `data:${mimeType};base64,${bytesToBase64(rawBuffer)}`;
    const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.onerror = () => reject(new Error("صيغة الصورة غير صالحة أو تالفة"));
      img.onload = () => resolve({ width: img.naturalWidth || img.width, height: img.naturalHeight || img.height });
      img.src = dataUrl;
    });
    const [sha256, previewDataUrl] = await Promise.all([
      computeSha256Hex(rawBuffer),
      buildLightweightThumbnail(dataUrl),
    ]);
    return {
      dataUrl,
      previewDataUrl,
      bytes: rawBuffer.byteLength,
      mimeType,
      width: dims.width,
      height: dims.height,
      sha256,
    };
  }

  // Convert unsupported browser image types (e.g. WebP) to lossless PNG once without cropping
  const sourceUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("تعذر قراءة الصورة"));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
  const converted = await new Promise<{ dataUrl: string; width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error("صيغة الصورة غير مدعومة"));
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("تعذر معالجة الصورة"));
        return;
      }
      ctx.drawImage(img, 0, 0);
      resolve({ dataUrl: canvas.toDataURL("image/png"), width: img.width, height: img.height });
    };
    img.src = sourceUrl;
  });
  const { bytes } = dataUrlToBinaryImage(converted.dataUrl, 0);
  const [sha256, previewDataUrl] = await Promise.all([
    computeSha256Hex(bytes),
    buildLightweightThumbnail(converted.dataUrl),
  ]);
  return {
    dataUrl: converted.dataUrl,
    previewDataUrl,
    bytes: bytes.byteLength,
    mimeType: "image/png",
    width: converted.width,
    height: converted.height,
    sha256,
  };
}

function downloadBase64File(base64: string, filename: string, mimeType: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  void downloadOrShareExportBlob(blob, filename, { title: filename }).catch(() => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  });
}

function matchesIntentFilter(intent: OfficialDocumentIntent, filter: IntentFilterOption): boolean {
  if (filter === "all") return true;
  if (filter === "plc_lesson_research") {
    return intent === "plc_minutes" || intent === "lesson_study" || intent === "action_research";
  }
  if (filter === "teaching_strategy_report") {
    return intent === "teaching_strategy_report" || intent === "classroom_visit_observation";
  }
  if (filter === "operational_record") {
    return (
      intent === "operational_record" ||
      intent === "counseling_health_safety" ||
      intent === "generic_meeting_minutes" ||
      intent === "cover_divider"
    );
  }
  return intent === filter;
}

export default function OfficialFormsStudioPage() {
  const { isAuthenticated, user } = useAuth();
  const [location, navigate] = useLocation();
  const [matchedSlug, slugParams] = useRoute("/forms/:slug");

  const activeSmartDoc: SmartDocumentBlueprint | undefined = useMemo(() => {
    if (!matchedSlug || !slugParams?.slug) return undefined;
    const exactLegacy = getOfficialFormBySlug(slugParams.slug);
    if (exactLegacy) {
      return getSmartDocumentByCode(exactLegacy.code);
    }
    return getSmartDocumentByCode(slugParams.slug);
  }, [matchedSlug, slugParams?.slug]);

  const activeForm: OfficialFormDefinition | undefined = useMemo(() => {
    if (!matchedSlug || !slugParams?.slug) return undefined;
    const legacy = getOfficialFormBySlug(slugParams.slug);
    if (legacy) return legacy;
    if (activeSmartDoc) return adaptSmartDocumentToOfficialForm(activeSmartDoc);
    return undefined;
  }, [matchedSlug, slugParams?.slug, activeSmartDoc]);

  const activeProfile = useMemo(
    () => (activeForm ? getOfficialFormProfile(activeForm) : undefined),
    [activeForm],
  );

  // Library filter & discovery state (P07 Concept A / F10 compact mobile drawer + v8.0-S3 75 Smart Docs)
  const [catalogMode, setCatalogMode] = useState<"smart75" | "official33">("smart75");
  const [smartDomainFilter, setSmartDomainFilter] = useState<SmartDocumentDomain | "all">("all");
  const [smartRoleFilter, setSmartRoleFilter] = useState<CanonicalSaudiRoleId | "all">("all");
  const [smartConfidentialOnly, setSmartConfidentialOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedRole, setSelectedRole] = useState<OfficialFormRole | "all">("all");
  const [selectedCategory, setSelectedCategory] = useState<OfficialFormCategory | "all">("all");
  const [selectedIntent, setSelectedIntent] = useState<IntentFilterOption>("all");
  const [filtersDrawerOpen, setFiltersDrawerOpen] = useState(false);
  const [familiesGuideOpen, setFamiliesGuideOpen] = useState(false);
  const [showAllCatalogForms, setShowAllCatalogForms] = useState(false);
  const [mobileMoreActionsOpen, setMobileMoreActionsOpen] = useState(false);
  const [recentSlugs, setRecentSlugs] = useState<string[]>(() =>
    readStringArrayFromStorage(RECENT_FORMS_STORAGE_KEY),
  );
  const [favoriteSlugs, setFavoriteSlugs] = useState<string[]>(() =>
    readStringArrayFromStorage(FAVORITE_FORMS_STORAGE_KEY),
  );
  const activeAdvancedFilterCount =
    (selectedRole !== "all" ? 1 : 0) + (selectedCategory !== "all" ? 1 : 0);

  // A12: Empty clean initial state — ZERO hardcoded dummy school, date, or term!
  const [themeId, setThemeId] = useState<OfficialA4ThemeId>("moe-teal");
  const [visualThemeId, setVisualThemeId] = useState<VisualThemeId>(DEFAULT_VISUAL_THEME_ID);
  const [layoutId, setLayoutId] = useState<LayoutMasterId>("L1_OFFICIAL_LETTERHEAD");
  const [isConfidential, setIsConfidential] = useState(false);
  const [includePhotoConsent4Clauses, setIncludePhotoConsent4Clauses] = useState(false);
  const [showAutoTocInPreview, setShowAutoTocInPreview] = useState(false);
  const [namedDrafts, setNamedDrafts] = useState<NamedStudioDraft[]>(() =>
    readNamedDraftsFromSession(),
  );
  const [namedDraftInput, setNamedDraftInput] = useState("");
  const [brandingAssets, setBrandingAssets] = useState<LetterheadStampValue | null>(null);
  const [grayscalePrint, setGrayscalePrint] = useState(false);
  const [educationDepartment, setEducationDepartment] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [hijriDate, setHijriDate] = useState("");
  const [academicTerm, setAcademicTerm] = useState("");
  const [showMinistryLogo, setShowMinistryLogo] = useState(false);
  const [customTitle, setCustomTitle] = useState("");
  const [metaValues, setMetaValues] = useState<Record<string, string>>({});
  const [contentValues, setContentValues] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<OfficialA4PhotoItem[]>([]);
  const [lastDeletedPhoto, setLastDeletedPhoto] = useState<DeletedPhotoRecord | null>(null);
  const [qrUrl, setQrUrl] = useState("");
  const [qrLabel, setQrLabel] = useState("شاهد رقمي / رابط المرفقات");
  const [signers, setSigners] = useState<OfficialFormSigner[]>([]);

  // A12: Explicit demo mode (strictly blocked from real cloud save / Word / official PDF export)
  const [demoMode, setDemoMode] = useState(false);

  // A10: Cloud persistence & CAS revision state (2nd save updates the SAME workId!)
  const [savedWorkId, setSavedWorkId] = useState<number | null>(() => parsePositiveWorkIdFromSearch());
  const [savedRevision, setSavedRevision] = useState<number>(0);
  const [cloudConflictNotice, setCloudConflictNotice] = useState<string | null>(null);
  const [partialRestoreNotice, setPartialRestoreNotice] = useState<string | null>(null);
  const [savingCloud, setSavingCloud] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [hasNewerEditsAfterSave, setHasNewerEditsAfterSave] = useState(false);
  const editTrackerRef = useRef(createStudioEditSequenceState());
  const savedRevisionRef = useRef<number>(0);

  // A26: Active role selection + per-field AI diff / undo state
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiTopicContext, setAiTopicContext] = useState("");
  const [activeAiRole, setActiveAiRole] = useState<OfficialFormRole>("teacher");
  const [aiProposals, setAiProposals] = useState<Record<string, AiFieldProposal>>({});
  const [aiUsedForDoc, setAiUsedForDoc] = useState(false);

  // A39 & P07 Mobile position-preserving toggle + polite screen-reader announcements
  const [mobileTab, setMobileTab] = useState<"editor" | "preview">("editor");
  const [srStatusMessage, setSrStatusMessage] = useState("");
  const [startedFromTitle, setStartedFromTitle] = useState(false);
  const [autoFilledFields, setAutoFilledFields] = useState<string[]>([]);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const editorScrollYRef = useRef<number>(0);
  const lastFocusedFieldIdRef = useRef<string | null>(null);
  const hydratedWorkIdRef = useRef<number | null>(null);

  const announceStatus = (msg: string) => {
    setSrStatusMessage(msg);
  };

  const {
    containerRef: previewContainerRef,
    pageRef: previewPageRef,
    previewScale,
    wrapperWidth,
    wrapperHeight,
    recalculate: recalculatePreview,
    zoomLevel,
    zoomIn,
    zoomOut,
    resetZoom,
  } = usePreviewScale();

  const orgsQuery = trpc.domain.organization.listMine.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const activeOrgId = orgsQuery.data?.[0]?.id;
  const exportDocx = trpc.studio.exportDocx.useMutation();
  const fillOfficialForm = trpc.studio.fillOfficialForm.useMutation();
  const createWork = trpc.domain.work.create.useMutation();
  const saveReportDraft = trpc.domain.reportDraft.save.useMutation();
  const beginEvidenceUpload = trpc.evidenceUpload.begin.useMutation();
  const completeEvidenceUpload = trpc.evidenceUpload.complete.useMutation();

  const reopenWorkId = useMemo(() => parsePositiveWorkIdFromSearch(), [location]);
  const cloudDraftQuery = trpc.domain.reportDraft.get.useQuery(
    { workItemId: reopenWorkId ?? 0 },
    {
      enabled: Boolean(reopenWorkId && isAuthenticated && activeForm),
      retry: false,
      refetchOnWindowFocus: false,
    },
  );
  const myAssetsQuery = trpc.domain.asset.list.useQuery(undefined, {
    enabled: Boolean(reopenWorkId && isAuthenticated && activeForm),
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Recalculate preview scale when layout changes
  useEffect(() => {
    const id = requestAnimationFrame(() => recalculatePreview());
    const timer = setTimeout(() => recalculatePreview(), 120);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(timer);
    };
  }, [mobileTab, activeForm?.slug, photos.length, qrUrl, themeId, recalculatePreview]);

  // Initialize form state cleanly (A12: empty fields unless restoring from local/cloud draft)
  useEffect(() => {
    if (!activeForm) return;
    hydratedWorkIdRef.current = null;
    setRecentSlugs(prev => {
      const next = [activeForm.slug, ...prev.filter(s => s !== activeForm.slug)].slice(0, 6);
      writeStringArrayToStorage(RECENT_FORMS_STORAGE_KEY, next);
      return next;
    });

    const preferredRole: OfficialFormRole =
      selectedRole !== "all" && activeForm.roles.includes(selectedRole)
        ? selectedRole
        : activeForm.roles[0];
    setActiveAiRole(preferredRole);

    const urlWorkId = parsePositiveWorkIdFromSearch();
    const searchParams =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const requestedTitle = !urlWorkId ? (searchParams?.get("title") ?? "").trim().slice(0, 180) : "";
    const shouldAutofillAllowedProfile = !urlWorkId && searchParams?.get("autofill") === "1";

    const initialMeta: Record<string, string> = {};
    for (const f of activeForm.metaFields) initialMeta[f.key] = "";
    const initialContent: Record<string, string> = {};
    for (const f of activeForm.contentFields) initialContent[f.key] = "";

    let restoredFromSession = false;
    if (!urlWorkId && !requestedTitle && typeof window !== "undefined") {
      try {
        const raw = window.sessionStorage.getItem(`${FORM_LOCAL_DRAFT_PREFIX}${activeForm.slug}`);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<LocalDraftEnvelope>;
          if (parsed && typeof parsed === "object") {
            const sessThemeId = parsed.themeId ?? "moe-teal";
            const sessEduDept = parsed.educationDepartment ?? "";
            const sessSchool = parsed.schoolName ?? "";
            const sessHijri = parsed.hijriDate ?? "";
            const sessTerm = parsed.academicTerm ?? "";
            const sessShowLogo = Boolean(parsed.showMinistryLogo);
            const sessTitle = parsed.customTitle || activeForm.title;
            const sessMeta = { ...initialMeta, ...(parsed.metaValues ?? {}) };
            const sessContent = { ...initialContent, ...(parsed.contentValues ?? {}) };
            const sessPhotos = Array.isArray(parsed.photos) ? parsed.photos : [];
            const sessQrUrl = parsed.qrUrl ?? "";
            const sessQrLabel = parsed.qrLabel || "شاهد رقمي / رابط المرفقات";
            const sessSigners =
              Array.isArray(parsed.signers) && parsed.signers.length > 0
                ? parsed.signers
                : activeForm.defaultSigners.map(s => ({ ...s }));
            markStudioProgrammaticBaseline(
              editTrackerRef.current,
              {
                themeId: sessThemeId,
                grayscalePrint: false,
                educationDepartment: sessEduDept,
                schoolName: sessSchool,
                hijriDate: sessHijri,
                academicTerm: sessTerm,
                showMinistryLogo: sessShowLogo,
                customTitle: sessTitle,
                metaValues: sessMeta,
                contentValues: sessContent,
                photos: sessPhotos,
                qrUrl: sessQrUrl,
                qrLabel: sessQrLabel,
                signers: sessSigners,
              },
              { resetEditSeq: true, resetInitialRun: true },
            );
            setGrayscalePrint(false);
            setThemeId(sessThemeId);
            setEducationDepartment(sessEduDept);
            setSchoolName(sessSchool);
            setHijriDate(sessHijri);
            setAcademicTerm(sessTerm);
            setShowMinistryLogo(sessShowLogo);
            setCustomTitle(sessTitle);
            setMetaValues(sessMeta);
            setContentValues(sessContent);
            setPhotos(sessPhotos);
            setQrUrl(sessQrUrl);
            setQrLabel(sessQrLabel);
            setSigners(sessSigners);
            setSavedWorkId(typeof parsed.savedWorkId === "number" ? parsed.savedWorkId : null);
            const sessRev = typeof parsed.savedRevision === "number" ? parsed.savedRevision : 0;
            savedRevisionRef.current = sessRev;
            setSavedRevision(sessRev);
            restoredFromSession = true;
          }
        }
      } catch {
        // Ignore corrupt session draft
      }
    }

    if (!restoredFromSession) {
      const filledLabels: string[] = [];
      let initialSchool = "";
      const nextSigners = activeForm.defaultSigners.map(s => ({ ...s }));
      if (shouldAutofillAllowedProfile) {
        const identityPatch = resolveAutoFillIdentity({});
        if (identityPatch.schoolName?.trim()) {
          initialSchool = identityPatch.schoolName.trim();
          filledLabels.push("اسم المدرسة");
        }
        const preparer = identityPatch.reportPreparer?.trim() || (user?.name ?? "").trim();
        if (preparer && nextSigners[0]) {
          nextSigners[0] = { ...nextSigners[0], name: preparer };
          filledLabels.push("اسم مُعدّ الوثيقة");
        }
        if (identityPatch.schoolPrincipal?.trim() && nextSigners.length > 1) {
          const lastIdx = nextSigners.length - 1;
          nextSigners[lastIdx] = { ...nextSigners[lastIdx], name: identityPatch.schoolPrincipal.trim() };
          filledLabels.push("اسم مدير/ة المدرسة");
        }
      }
      if (requestedTitle) {
        filledLabels.unshift("عنوان الوثيقة");
      }

      const nextTitle = requestedTitle || activeForm.title;
      markStudioProgrammaticBaseline(
        editTrackerRef.current,
        {
          themeId: "moe-teal",
          grayscalePrint: false,
          educationDepartment: "",
          schoolName: initialSchool,
          hijriDate: "",
          academicTerm: "",
          showMinistryLogo: false,
          customTitle: nextTitle,
          metaValues: initialMeta,
          contentValues: initialContent,
          photos: [],
          qrUrl: "",
          qrLabel: "شاهد رقمي / رابط المرفقات",
          signers: nextSigners,
        },
        { resetEditSeq: true, resetInitialRun: true },
      );

      setGrayscalePrint(false);
      setThemeId("moe-teal");
      setEducationDepartment("");
      setSchoolName(initialSchool);
      setHijriDate("");
      setAcademicTerm("");
      setShowMinistryLogo(false);
      setCustomTitle(nextTitle);
      setMetaValues(initialMeta);
      setContentValues(initialContent);
      setSigners(nextSigners);
      setPhotos([]);
      setQrUrl("");
      setQrLabel("شاهد رقمي / رابط المرفقات");
      setSavedWorkId(urlWorkId);
      savedRevisionRef.current = 0;
      setSavedRevision(0);
      setStartedFromTitle(Boolean(requestedTitle));
      setAutoFilledFields(filledLabels);
    } else {
      setStartedFromTitle(false);
      setAutoFilledFields([]);
    }

    setDemoMode(false);
    setLastDeletedPhoto(null);
    setCloudConflictNotice(null);
    setPartialRestoreNotice(null);
    setLastSavedAt(null);
    setMobileTab("editor");
    setAiPanelOpen(false);
    setAiTopicContext("");
    setAiProposals({});
    setAiUsedForDoc(false);
    if (activeSmartDoc) {
      setVisualThemeId(activeSmartDoc.defaultThemeId);
      setThemeId(mapVisualThemeToOfficialA4Theme(activeSmartDoc.defaultThemeId));
      setLayoutId(activeSmartDoc.defaultLayoutId);
      setIsConfidential(activeSmartDoc.confidentialDefault);
      setIncludePhotoConsent4Clauses(activeSmartDoc.requiresPhotoConsent4Clauses);
    } else {
      setVisualThemeId(DEFAULT_VISUAL_THEME_ID);
      setLayoutId("L1_OFFICIAL_LETTERHEAD");
      setIsConfidential(false);
      setIncludePhotoConsent4Clauses(false);
    }
  }, [activeForm?.slug]);

  // A10: Rehydrate faithfully from saved Cloud Draft when reopening ?workId=...
  useEffect(() => {
    if (!activeForm || !reopenWorkId || !cloudDraftQuery.data?.draft) return;
    if (hydratedWorkIdRef.current === reopenWorkId) return;
    // R74-R08 + R74-NEW-07: Never overwrite genuine newer user edits with a slow stale fetch,
    // while programmatic mount/slug resets keep editSeq === 0 so clean 2nd-device reopen always hydrates!
    if (editTrackerRef.current.editSeq > 0) return;
    const restored = restoreOfficialFormFromDraft(cloudDraftQuery.data.draft);
    if (!restored || restored.formCode !== activeForm.code) return;

    hydratedWorkIdRef.current = reopenWorkId;
    const nextTitle = restored.customTitle || activeForm.title;
    const nextHijri = restored.dates.hijriDateLabel ?? "";
    const nextMeta: Record<string, string> = {};
    for (const f of activeForm.metaFields) nextMeta[f.key] = restored.metaValues[f.key] ?? "";

    const nextContent: Record<string, string> = {};
    for (const f of activeForm.contentFields) nextContent[f.key] = restored.contentValues[f.key] ?? "";

    const nextSigners =
      restored.signers.length > 0
        ? restored.signers.map(s => ({ roleTitle: s.roleTitle, name: s.name }))
        : signers;
    const rawDraftContainer = cloudDraftQuery.data as unknown as { assets?: Array<{ id: number }> };
    const linkedAssets = Array.isArray(rawDraftContainer?.assets)
      ? rawDraftContainer.assets
      : Array.isArray(myAssetsQuery.data)
        ? myAssetsQuery.data
        : [];
    const availableAssetIds = new Set<number>(linkedAssets.map(a => a.id));
    const hasAssetInventoryLoaded = Boolean(
      Array.isArray(rawDraftContainer?.assets) || myAssetsQuery.isSuccess,
    );
    const partialSummary = hasAssetInventoryLoaded
      ? evaluateOfficialFormPartialPhotoRestore(restored.photos, availableAssetIds)
      : {
          originalPhotoCount: restored.photos.length,
          restoredPhotoCount: restored.photos.length,
          missingAssetIds: [] as number[],
          missingSlots: [] as number[],
          isPartial: false,
          partialRestoreNoticeAr: null as string | null,
        };
    const nextPhotos: OfficialA4PhotoItem[] = restored.photos
      .filter(p => !(typeof p.assetId === "number" && partialSummary.missingAssetIds.includes(p.assetId)))
      .map(p => ({
        id: p.id,
        dataUrl: p.assetUrl || p.dataUrlOrRef || p.previewDataUrl || "",
        caption: p.caption,
        assetId: p.assetId,
        assetUrl: p.assetUrl,
        sha256: p.sha256,
        bytes: p.bytes,
        mimeType: p.mimeType,
        width: p.width,
        height: p.height,
        previewDataUrl: p.previewDataUrl,
        storageMode: p.storageMode,
        displayMode: p.displayMode,
      }));
    const nextQrUrl = restored.qrTarget.url;
    const nextQrLabel = restored.qrTarget.label || "شاهد رقمي / رابط المرفقات";

    markStudioProgrammaticBaseline(editTrackerRef.current, {
      themeId: restored.themeId,
      grayscalePrint,
      educationDepartment: restored.schoolIdentitySnapshot.educationDepartment,
      schoolName: restored.schoolIdentitySnapshot.schoolName,
      hijriDate: nextHijri,
      academicTerm: restored.schoolIdentitySnapshot.academicTerm,
      showMinistryLogo: restored.schoolIdentitySnapshot.showMinistryLogo,
      customTitle: nextTitle,
      metaValues: nextMeta,
      contentValues: nextContent,
      photos: nextPhotos,
      qrUrl: nextQrUrl,
      qrLabel: nextQrLabel,
      signers: nextSigners,
    });

    setThemeId(restored.themeId);
    setEducationDepartment(restored.schoolIdentitySnapshot.educationDepartment);
    setSchoolName(restored.schoolIdentitySnapshot.schoolName);
    setAcademicTerm(restored.schoolIdentitySnapshot.academicTerm);
    setHijriDate(nextHijri);
    setShowMinistryLogo(restored.schoolIdentitySnapshot.showMinistryLogo);
    setCustomTitle(nextTitle);
    setMetaValues(nextMeta);
    setContentValues(nextContent);
    if (restored.signers.length > 0) {
      setSigners(nextSigners);
    }
    setPartialRestoreNotice(partialSummary.partialRestoreNoticeAr);
    setPhotos(nextPhotos);
    setQrUrl(nextQrUrl);
    setQrLabel(nextQrLabel);
    setSavedWorkId(reopenWorkId);
    const loadedRev = cloudDraftQuery.data.draft.revision ?? 0;
    savedRevisionRef.current = loadedRev;
    setSavedRevision(loadedRev);
    setHasNewerEditsAfterSave(false);
    setDemoMode(false);
    setCloudConflictNotice(null);
    announceStatus(
      partialSummary.partialRestoreNoticeAr
        ? partialSummary.partialRestoreNoticeAr
        : `تمت استعادة النموذج السحابي المحفوظ (${activeForm.code}) بجميع الحقول والتواقيع والشواهد`,
    );
  }, [activeForm, reopenWorkId, cloudDraftQuery.data]);

  // Local session autosave (skipping demoMode so demo data never pollutes real drafts)
  useEffect(() => {
    if (!activeForm || demoMode || typeof window === "undefined") return;
    const hasRealInput = Boolean(
      educationDepartment.trim() ||
        schoolName.trim() ||
        hijriDate.trim() ||
        academicTerm.trim() ||
        qrUrl.trim() ||
        photos.length > 0 ||
        Object.values(metaValues).some(v => v.trim()) ||
        Object.values(contentValues).some(v => v.trim()) ||
        signers.some(s => s.name.trim()) ||
        savedWorkId !== null,
    );
    if (!hasRealInput) return;
    try {
      const envelope: LocalDraftEnvelope = {
        themeId,
        educationDepartment,
        schoolName,
        hijriDate,
        academicTerm,
        showMinistryLogo,
        customTitle,
        metaValues,
        contentValues,
        photos,
        qrUrl,
        qrLabel,
        signers,
        savedWorkId,
        savedRevision,
        updatedAt: new Date().toISOString(),
      };
      window.sessionStorage.setItem(
        `${FORM_LOCAL_DRAFT_PREFIX}${activeForm.slug}`,
        JSON.stringify(envelope),
      );
    } catch {
      // Ignore storage quota overflow on large inline images
    }
  }, [
    activeForm,
    demoMode,
    themeId,
    educationDepartment,
    schoolName,
    hijriDate,
    academicTerm,
    showMinistryLogo,
    customTitle,
    metaValues,
    contentValues,
    photos,
    qrUrl,
    qrLabel,
    signers,
    savedWorkId,
    savedRevision,
  ]);

  const queryIntentResolution = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 3) return null;
    return resolveOfficialDocumentIntent(trimmed);
  }, [searchQuery]);

  const filteredForms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return OFFICIAL_FORMS_CATALOG.filter(form => {
      if (selectedRole !== "all" && !form.roles.includes(selectedRole)) return false;
      if (selectedCategory !== "all" && form.category !== selectedCategory) return false;
      const profile = getOfficialFormProfile(form);
      if (!matchesIntentFilter(profile.documentIntent, selectedIntent)) return false;
      if (!q) return true;
      return (
        form.title.toLowerCase().includes(q) ||
        form.description.toLowerCase().includes(q) ||
        form.code.toLowerCase().includes(q) ||
        profile.arabicAliases.some(alias => alias.toLowerCase().includes(q))
      );
    });
  }, [searchQuery, selectedRole, selectedCategory, selectedIntent]);

  // v8.0-S3: Batch 1 75 live parametric Smart Documents Arabic-normalized search & filter
  const filteredSmartDocs = useMemo(
    () =>
      searchSmartDocumentsArabic(searchQuery, {
        domain: smartDomainFilter,
        roleId: smartRoleFilter,
        confidentialOnly: smartConfidentialOnly,
      }),
    [searchQuery, smartDomainFilter, smartRoleFilter, smartConfidentialOnly],
  );

  const activeVisualTheme = useMemo(() => getVisualThemeById(visualThemeId), [visualThemeId]);
  const activeVisualThemeVars = useMemo(
    () => resolveVisualThemeCssVars(visualThemeId),
    [visualThemeId],
  );
  const activeLayoutMaster = useMemo(() => getLayoutMasterById(layoutId), [layoutId]);

  const visualThemeCompatibility = useMemo(
    () =>
      evaluateThemeCompatibility(visualThemeId, {
        isOfficialLetterOrDecision:
          activeForm?.category === "covers-letters" ||
          activeSmartDoc?.domain === "covers_letters",
      }),
    [visualThemeId, activeForm?.category, activeSmartDoc?.domain],
  );

  const confidentialPolicy = useMemo(
    () =>
      resolveConfidentialWatermarkPolicy({
        domain: activeSmartDoc?.domain,
        documentCode: activeForm?.code,
        confidentialDefault: activeSmartDoc?.confidentialDefault,
        isConfidential,
      }),
    [activeSmartDoc?.domain, activeSmartDoc?.confidentialDefault, activeForm?.code, isConfidential],
  );

  const truthSlotScan = useMemo(() => {
    if (!activeForm) {
      return { valid: true, unresolvedSlots: [], requiredCount: 0, optionalCount: 0 };
    }
    return scanUnresolvedTruthSlots(
      {
        customTitle,
        educationDepartment,
        schoolName,
        hijriDate,
        academicTerm,
        metaValues,
        contentValues,
        signers,
      },
      { rootPath: activeForm.code },
    );
  }, [
    activeForm,
    customTitle,
    educationDepartment,
    schoolName,
    hijriDate,
    academicTerm,
    metaValues,
    contentValues,
    signers,
  ]);

  const autoTocEntries = useMemo(() => {
    if (!activeForm) return [];
    return buildAutoTableOfContents({
      documentTitle: customTitle || activeForm.title,
      metaValues,
      contentFields: activeForm.contentFields,
      contentValues,
      photosCount: photos.length,
      includePhotoConsent4Clauses,
      signersCount: signers.length,
    });
  }, [
    activeForm,
    customTitle,
    metaValues,
    contentValues,
    photos.length,
    includePhotoConsent4Clauses,
    signers.length,
  ]);

  const activeFormNamedDrafts = useMemo(
    () => (activeForm ? namedDrafts.filter(d => d.formSlug === activeForm.slug) : namedDrafts),
    [namedDrafts, activeForm],
  );

  const handleSaveNamedDraft = () => {
    if (!activeForm) return;
    const draftTitle =
      namedDraftInput.trim() ||
      `${customTitle.trim() || activeForm.title} — ${new Date().toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}`;
    const entry: NamedStudioDraft = {
      id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: draftTitle,
      formSlug: activeForm.slug,
      formCode: activeForm.code,
      formTitle: activeForm.title,
      updatedAt: new Date().toISOString(),
      snapshot: {
        themeId,
        visualThemeId,
        layoutId,
        educationDepartment,
        schoolName,
        hijriDate,
        academicTerm,
        showMinistryLogo,
        customTitle,
        metaValues: { ...metaValues },
        contentValues: { ...contentValues },
        qrUrl,
        qrLabel,
        signers: signers.map(s => ({ ...s })),
        isConfidential,
        includePhotoConsent4Clauses,
      },
    };
    setNamedDrafts(prev => {
      const next = upsertNamedDraft(prev, entry);
      writeNamedDraftsToSession(next);
      return next;
    });
    setNamedDraftInput("");
    toast.success(`تم حفظ المسودة المسمّاة «${draftTitle}»`);
    announceStatus(`تم حفظ المسودة المسمّاة ${draftTitle}`);
  };

  const handleRestoreNamedDraft = (draft: NamedStudioDraft) => {
    const snap = draft.snapshot;
    setThemeId(snap.themeId);
    setVisualThemeId(snap.visualThemeId);
    setLayoutId(snap.layoutId);
    setEducationDepartment(snap.educationDepartment);
    setSchoolName(snap.schoolName);
    setHijriDate(snap.hijriDate);
    setAcademicTerm(snap.academicTerm);
    setShowMinistryLogo(snap.showMinistryLogo);
    setCustomTitle(snap.customTitle);
    setMetaValues({ ...snap.metaValues });
    setContentValues({ ...snap.contentValues });
    setQrUrl(snap.qrUrl);
    setQrLabel(snap.qrLabel);
    setSigners(snap.signers.map(s => ({ ...s })));
    setIsConfidential(snap.isConfidential);
    setIncludePhotoConsent4Clauses(snap.includePhotoConsent4Clauses);
    toast.success(`تمت استعادة المسودة «${draft.name}»`);
    announceStatus(`تمت استعادة المسودة ${draft.name}`);
  };

  const handleDeleteNamedDraft = (draftId: string) => {
    setNamedDrafts(prev => {
      const next = removeNamedDraft(prev, draftId);
      writeNamedDraftsToSession(next);
      return next;
    });
    announceStatus("تم حذف المسودة المسمّاة");
  };

  const themeCompatibility = useMemo(
    () => (activeForm ? evaluateFormThemeCompatibility(activeForm, themeId) : null),
    [activeForm, themeId],
  );

  const photoSlotEvaluation = useMemo(
    () => (activeForm ? evaluateFormPhotoSlots(activeForm, photos.length) : null),
    [activeForm, photos.length],
  );

  const obsoleteMinistryHeadingDetected = useMemo(
    () =>
      hasObsoleteMinistryName(customTitle) ||
      hasObsoleteMinistryName(educationDepartment) ||
      hasObsoleteMinistryName(schoolName),
    [customTitle, educationDepartment, schoolName],
  );

  const pendingProposalsCount = useMemo(
    () => Object.values(aiProposals).filter(p => p.status === "pending").length,
    [aiProposals],
  );

  // R74-R08 + R74-NEW-07: Track genuine user edits/theme switches monotonically while skipping mount, slug reset, and cloud hydration baselines
  useEffect(() => {
    if (!activeForm) return;
    observeStudioDraftRender(editTrackerRef.current, {
      themeId,
      grayscalePrint,
      educationDepartment,
      schoolName,
      hijriDate,
      academicTerm,
      showMinistryLogo,
      customTitle,
      metaValues,
      contentValues,
      photos,
      qrUrl,
      qrLabel,
      signers,
    });
  }, [
    activeForm,
    themeId,
    grayscalePrint,
    educationDepartment,
    schoolName,
    hijriDate,
    academicTerm,
    showMinistryLogo,
    customTitle,
    metaValues,
    contentValues,
    photos,
    qrUrl,
    qrLabel,
    signers,
  ]);

  const documentData: OfficialA4DocumentData | null = activeForm
    ? {
        form: activeForm,
        themeId,
        educationDepartment,
        schoolName,
        hijriDate,
        academicTerm,
        customTitle,
        metaValues,
        contentValues,
        photos,
        qrUrl,
        qrLabel,
        signers,
        showMinistryLogo,
        grayscalePrint,
      }
    : null;

  const toggleFavoriteSlug = (slug: string) => {
    setFavoriteSlugs(prev => {
      const exists = prev.includes(slug);
      const next = exists ? prev.filter(item => item !== slug) : [slug, ...prev];
      writeStringArrayToStorage(FAVORITE_FORMS_STORAGE_KEY, next);
      announceStatus(exists ? "أُزيل النموذج من المفضلة" : "أُضيف النموذج إلى المفضلة");
      return next;
    });
  };

  // Mobile position-preserving switch (P07 Concept A / §8.1)
  const switchMobileTab = (nextTab: "editor" | "preview") => {
    if (nextTab === mobileTab) return;
    if (nextTab === "preview") {
      editorScrollYRef.current = typeof window !== "undefined" ? window.scrollY : 0;
      const activeEl = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
      if (activeEl?.id) {
        lastFocusedFieldIdRef.current = activeEl.id;
      }
      setMobileTab("preview");
      announceStatus("تم الانتقال إلى معاينة ورقة A4 الرسمية");
    } else {
      setMobileTab("editor");
      requestAnimationFrame(() => {
        if (typeof window !== "undefined") {
          window.scrollTo({ top: editorScrollYRef.current, behavior: "auto" });
        }
        if (lastFocusedFieldIdRef.current && typeof document !== "undefined") {
          const el = document.getElementById(lastFocusedFieldIdRef.current);
          el?.focus({ preventScroll: true });
        }
      });
      announceStatus("تمت العودة إلى موقع التحرير السابق");
    }
  };

  // A12: Explicit Demo Mode (clearly badged & blocked from official save/export)
  const handleQuickSampleFill = () => {
    if (!activeForm) return;
    const nextMeta: Record<string, string> = {};
    for (const f of activeForm.metaFields) {
      nextMeta[f.key] = f.placeholder.replace(/^مثال:\s*/, "");
    }
    const nextContent: Record<string, string> = {};
    for (const f of activeForm.contentFields) {
      nextContent[f.key] = f.placeholder;
    }
    setEducationDepartment("إدارة تعليم افتراضية (معاينة تجريبية)");
    setSchoolName("مدرسة تجريبية للمعاينة فقط");
    setHijriDate("تاريخ افتراضي للمعاينة");
    setAcademicTerm("فصل افتراضي للمعاينة");
    setMetaValues(nextMeta);
    setContentValues(nextContent);
    setQrUrl("https://sers.edu.sa/forms/" + activeForm.slug);
    const sampleNames = ["معد تجريبي (1)", "مشارك تجريبي (2)", "معتمد تجريبي (3)"];
    setSigners(prev =>
      prev.map((s, idx) => ({
        ...s,
        name: s.name.trim() ? s.name : (sampleNames[idx % sampleNames.length] ?? "اسم تجريبي"),
      })),
    );
    setDemoMode(true);
    toast.info("تم تفعيل وضع المعاينة التجريبي — البيانات افتراضية ومقفلة عن التصدير الرسمي حتى استبدالها ببياناتك");
    announceStatus("تم تفعيل وضع المعاينة التجريبي");
  };

  const handleClearDemoMode = () => {
    if (!activeForm) return;
    setEducationDepartment("");
    setSchoolName("");
    setHijriDate("");
    setAcademicTerm("");
    const emptyMeta: Record<string, string> = {};
    for (const f of activeForm.metaFields) emptyMeta[f.key] = "";
    const emptyContent: Record<string, string> = {};
    for (const f of activeForm.contentFields) emptyContent[f.key] = "";
    setMetaValues(emptyMeta);
    setContentValues(emptyContent);
    setSigners(activeForm.defaultSigners.map(s => ({ ...s, name: "" })));
    setQrUrl("");
    setDemoMode(false);
    toast.success("تم مسح البيانات التجريبية — يمكنك الآن إدخال بياناتك الفعلية وحفظها أو تصديرها رسميًا");
    announceStatus("تم مسح بيانات المعاينة التجريبية");
  };

  const handleConfirmUserEditedFromDemo = () => {
    setDemoMode(false);
    toast.success("تم الخروج من وضع المعاينة التجريبي — تأكد من مراجعة جميع الحقول قبل الحفظ أو التصدير");
    announceStatus("تم إنهاء وضع المعاينة التجريبي");
  };

  const handleFixObsoleteMinistryHeading = () => {
    const fix = (v: string) => v.replace(/وزارة\s+التربي[ةه]\s+والتعليم/g, "وزارة التعليم");
    setCustomTitle(prev => fix(prev));
    setEducationDepartment(prev => fix(prev));
    setSchoolName(prev => fix(prev));
    toast.success("تم تحديث التسمية إلى «وزارة التعليم»");
    announceStatus("تم تصحيح التسمية إلى وزارة التعليم");
  };

  // A26: Active user-chosen role + non-destructive per-field AI Diff proposals
  const handleAiAutoFill = async () => {
    if (!activeForm) return;
    if (!isAuthenticated) {
      toast.info("الصياغة الذكية تتطلب تسجيل الدخول — يمكنك التحرير اليدوي أو المعاينة التجريبية مجانًا");
      return;
    }
    const metaContext = activeForm.metaFields
      .map(f => {
        const v = metaValues[f.key]?.trim();
        return v ? `${f.label}: ${v}` : "";
      })
      .filter(Boolean)
      .join(" | ");
    const combinedContext = [aiTopicContext.trim(), customTitle.trim(), metaContext]
      .filter(Boolean)
      .join(" — ");
    const topicOrContext =
      combinedContext.length >= 3
        ? combinedContext
        : `${activeForm.title} — ${activeForm.description}`;

    // A26: Use explicitly selected activeAiRole (NEVER hardcoded activeForm.roles[0]!)
    const roleLabel =
      OFFICIAL_FORM_ROLES.find(r => r.id === activeAiRole)?.label ?? "معلم / معلمة";

    try {
      const res = await fillOfficialForm.mutateAsync({
        formTitle: customTitle.trim() || activeForm.title,
        formCategory: activeForm.category,
        roleTitle: roleLabel,
        topicOrContext: topicOrContext.slice(0, 2400),
        contentFieldKeys: activeForm.contentFields.map(f => ({
          key: f.key,
          label: f.label,
        })),
      });
      if (res.fields && Object.keys(res.fields).length > 0) {
        const nextProposals: Record<string, AiFieldProposal> = {};
        for (const field of activeForm.contentFields) {
          const proposed = res.fields[field.key];
          if (typeof proposed === "string" && proposed.trim()) {
            nextProposals[field.key] = {
              key: field.key,
              label: field.label,
              previousValue: contentValues[field.key] ?? "",
              proposedValue: proposed.trim(),
              status: "pending",
            };
          }
        }
        setAiProposals(nextProposals);
        toast.success("أُنشئت مقترحات الذكاء الاصطناعي للمراجعة — راجع الفروقات لكل حقل واختر القبول أو التعديل أو الرفض");
        announceStatus(`تم استلام ${Object.keys(nextProposals).length} مقترحًا نصيًا للمراجعة قبل الاعتماد`);
      } else {
        toast.info("لم تُرجع الصياغة حقولًا جديدة — جرّب كتابة تفاصيل أوضح للموضوع");
      }
    } catch (err) {
      toast.error(aiFailureMessage(err));
    }
  };

  const handleAcceptProposal = (fieldKey: string) => {
    const proposal = aiProposals[fieldKey];
    if (!proposal) return;
    setContentValues(prev => ({ ...prev, [fieldKey]: proposal.proposedValue }));
    setAiProposals(prev => ({
      ...prev,
      [fieldKey]: { ...proposal, status: "accepted" },
    }));
    setAiUsedForDoc(true);
    announceStatus(`تم قبول المقترح لحقل ${proposal.label}`);
  };

  const handleRejectProposal = (fieldKey: string) => {
    const proposal = aiProposals[fieldKey];
    if (!proposal) return;
    setAiProposals(prev => ({
      ...prev,
      [fieldKey]: { ...proposal, status: "rejected" },
    }));
    announceStatus(`تم رفض المقترح لحقل ${proposal.label} والإبقاء على نصك`);
  };

  const handleUndoProposal = (fieldKey: string) => {
    const proposal = aiProposals[fieldKey];
    if (!proposal) return;
    setContentValues(prev => ({ ...prev, [fieldKey]: proposal.previousValue }));
    setAiProposals(prev => ({
      ...prev,
      [fieldKey]: { ...proposal, status: "pending" },
    }));
    announceStatus(`تم التراجع عن تطبيق المقترح لحقل ${proposal.label}`);
  };

  const handleAcceptAllPendingProposals = () => {
    const pendingEntries = Object.values(aiProposals).filter(p => p.status === "pending");
    if (!pendingEntries.length) return;
    setContentValues(prev => {
      const next = { ...prev };
      for (const entry of pendingEntries) next[entry.key] = entry.proposedValue;
      return next;
    });
    setAiProposals(prev => {
      const next = { ...prev };
      for (const entry of pendingEntries) {
        next[entry.key] = { ...entry, status: "accepted" };
      }
      return next;
    });
    setAiUsedForDoc(true);
    announceStatus(`تم قبول ${pendingEntries.length} مقترحًا نصيًا`);
  };

  const handlePhotoUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    if (!activeForm) return;
    const files = Array.from(event.target.files ?? []);
    if (!files.length) return;
    const remaining = Math.max(0, activeForm.photoSlots - photos.length);
    if (remaining === 0) {
      toast.info(`الحد الأقصى لهذا النموذج هو ${activeForm.photoSlots} صور دون إسقاط صامت`);
      event.target.value = "";
      return;
    }
    const selectedFiles = files.slice(0, remaining);
    const overflowCount = Math.max(0, files.length - selectedFiles.length);
    try {
      const processed = await Promise.all(
        selectedFiles.map(async (file, idx) => {
          const orig = await readOriginalImagePreserveBytes(file);
          return {
            id: `${Date.now()}-${idx}`,
            dataUrl: orig.dataUrl,
            previewDataUrl: orig.previewDataUrl,
            bytes: orig.bytes,
            mimeType: orig.mimeType,
            width: orig.width,
            height: orig.height,
            sha256: orig.sha256,
            caption: `شاهد رقم ${photos.length + idx + 1}`,
            displayMode: "contain" as const,
          };
        }),
      );
      setPhotos(prev => [...prev, ...processed]);
      setLastDeletedPhoto(null);
      if (overflowCount > 0) {
        toast.warning(
          `تمت إضافة ${processed.length} صورة بأصلها الكامل ولم تُسقط ${overflowCount} صور إضافية صمتًا؛ الحد الأقصى للنموذج ${activeForm.photoSlots} صور.`,
        );
      } else {
        toast.success(`تمت إضافة ${processed.length} صورة بأصلها الكامل دون قص أو اقتطاع`);
      }
      announceStatus(`تمت إضافة ${processed.length} صورة شواهد`);
    } catch {
      toast.error("تعذر معالجة بعض الصور المختارة");
    } finally {
      event.target.value = "";
    }
  };

  const handleDeletePhoto = (idx: number) => {
    const removed = photos[idx];
    if (!removed) return;
    setPhotos(prev => prev.filter((_, i) => i !== idx));
    setLastDeletedPhoto({ photo: removed, index: idx });
    announceStatus(`تم حذف الصورة ${removed.caption || `رقم ${idx + 1}`} — يمكنك التراجع الآن`);
  };

  const handleUndoDeletePhoto = () => {
    if (!lastDeletedPhoto) return;
    const { photo, index } = lastDeletedPhoto;
    setPhotos(prev => {
      const next = [...prev];
      next.splice(Math.min(index, next.length), 0, photo);
      return next;
    });
    setLastDeletedPhoto(null);
    announceStatus("تمت استعادة الصورة المحذوفة");
  };

  const validateOfficialOutputSnapshot = () => {
    if (!activeForm) return null;
    if (!truthSlotScan.valid) {
      const firstToken = truthSlotScan.unresolvedSlots[0]?.token ?? "[[SLOT]]";
      const msg = `تم إيقاف التصدير والحفظ الرسمي: توجد ${truthSlotScan.requiredCount} خانة غير مكتملة (${firstToken}) يجب تعبئتها ببيانات فعلية أولًا.`;
      toast.error(msg);
      announceStatus(msg);
      return null;
    }
    try {
      return buildOfficialFormStructuredSnapshot({
        form: activeForm,
        themeId,
        educationDepartment,
        schoolName,
        hijriDate,
        academicTerm,
        showMinistryLogo,
        customTitle,
        metaValues,
        contentValues,
        signers,
        photos: photos.map((p, idx) => ({
          id: p.id,
          dataUrl: p.dataUrl,
          caption: p.caption,
          alt: p.caption,
          assetId: p.assetId,
          assetUrl: p.assetUrl,
          sha256: p.sha256,
          bytes: p.bytes,
          mimeType: p.mimeType,
          width: p.width,
          height: p.height,
          previewDataUrl: p.previewDataUrl,
          storageMode: p.storageMode,
          slotIndex: idx + 1,
          displayMode: p.displayMode ?? "contain",
        })),
        qrUrl,
        qrLabel,
        source: aiUsedForDoc ? "ai_assisted_reviewed" : "manual",
        roleUsed: activeAiRole,
        demoMode,
      });
    } catch (error) {
      const msg =
        error instanceof ReportDocumentValidationError || error instanceof Error
          ? error.message
          : "يرجى مراجعة بيانات النموذج قبل التصدير";
      toast.error(msg);
      announceStatus(msg);
      return null;
    }
  };

  const uploadPhotoToAuthorizedStorage = async (
    photo: OfficialA4PhotoItem,
    slotIdx: number,
    workId: number,
  ): Promise<OfficialA4PhotoItem> => {
    if (typeof photo.assetId === "number" && photo.assetId > 0) {
      const assetUrl = photo.assetUrl || buildAuthorizedEvidenceAssetUrl(photo.assetId);
      return { ...photo, assetUrl, storageMode: "asset_ref" };
    }
    const { bytes, mimeType, fileName } = dataUrlToBinaryImage(photo.dataUrl, slotIdx);
    const sha256 = photo.sha256 || (await computeSha256Hex(bytes));
    const previewDataUrl = photo.previewDataUrl || (await buildLightweightThumbnail(photo.dataUrl));

    const begun = await beginEvidenceUpload.mutateAsync({
      idempotencyKey: makeUploadIdempotencyKey(),
      fileName,
      mimeType,
      expectedBytes: bytes.byteLength,
      ownerType: "personal",
      workId,
    });
    const uploadResponse = await fetch(
      `/api/evidence/uploads/${begun.id}?revision=${begun.revision}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
        credentials: "include",
      },
    );
    if (!uploadResponse.ok) {
      throw new Error(`فشل رفع الصورة رقم ${slotIdx + 1} إلى التخزين المعتمد (رمز ${uploadResponse.status}).`);
    }
    const completed = await completeEvidenceUpload.mutateAsync({ id: begun.id });
    const assetId = completed?.assetId;
    if (completed?.state !== "ready" || typeof assetId !== "number" || assetId <= 0) {
      throw new Error(`لم يكتمل التحقق من الصورة رقم ${slotIdx + 1} في التخزين الدائم؛ أُلغي الحفظ لمنع الحفظ الجزئي.`);
    }
    const assetUrl = buildAuthorizedEvidenceAssetUrl(assetId);
    return {
      ...photo,
      assetId,
      assetUrl,
      storageMode: "asset_ref",
      sha256,
      bytes: bytes.byteLength,
      mimeType,
      previewDataUrl,
      dataUrl: assetUrl,
    };
  };

  const resolvePhotosForExport = async (items: OfficialA4PhotoItem[]): Promise<OfficialA4PhotoItem[]> => {
    return Promise.all(
      items.map(async photo => {
        if (/^data:image\//i.test(photo.dataUrl)) return photo;
        if (photo.assetUrl) {
          const inlineData = await fetchAuthorizedPhotoAsDataUrl(photo.assetUrl);
          return { ...photo, dataUrl: inlineData };
        }
        return photo;
      }),
    );
  };

  const handlePrintPdf = async () => {
    if (!documentData) return;
    const snapshot = validateOfficialOutputSnapshot();
    if (!snapshot) return;
    try {
      const resolvedPhotos = await resolvePhotosForExport(documentData.photos);
      const ok = await printOfficialA4Document({ ...documentData, photos: resolvedPhotos });
      if (!ok) {
        toast.error("يرجى السماح بالنوافذ المنبثقة لفتح معاينة الطباعة الرسمية A4");
      } else {
        announceStatus("تم فتح نافذة الطباعة وحفظ PDF الرسمية");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تجهيز الصور الأصلية للطباعة");
    }
  };

  // A11: Unified editable Word (.docx) from the EXACT SAME structured snapshot as Print/PDF
  const handleExportWord = async () => {
    if (!documentData || !activeForm) return;
    const snapshot = validateOfficialOutputSnapshot();
    if (!snapshot) return;
    if (!isAuthenticated) {
      toast.info("تصدير Word (.docx) يتطلب تسجيل الدخول — الطباعة وحفظ PDF متاحة مجانًا للجميع");
      navigate(`/login?returnTo=${encodeURIComponent(`/forms/${activeForm.slug}`)}`);
      return;
    }
    try {
      const resolvedPhotos = await resolvePhotosForExport(photos);
      const resolvedSnapshot = {
        ...snapshot,
        photos: snapshot.photos.map((p, idx) => ({
          ...p,
          dataUrlOrRef: resolvedPhotos[idx]?.dataUrl || p.dataUrlOrRef,
        })),
      };
      const unifiedDocx = buildUnifiedDocxPayloadFromOfficialForm(resolvedSnapshot, activeForm, {
        grayscalePrint,
      });
      const result = await exportDocx.mutateAsync(unifiedDocx.studioDocxInput);
      downloadBase64File(result.base64, result.filename, result.mimeType);
      toast.success("تم تصدير ملف Word القابل للتعديل (.docx) بكل التواقيع والشواهد");
      announceStatus("تم تصدير ملف Word الرسمي بنجاح");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تصدير ملف Word حاليًا");
    }
  };

  // A10 + P2.1: Lossless cloud save via persistent authorized asset storage (ZERO silent truncation, ZERO HTTP 413!)
  const handleSaveToCloud = async () => {
    if (!documentData || !activeForm) return;
    const precheck = validateOfficialOutputSnapshot();
    if (!precheck) return;

    if (!isAuthenticated) {
      toast.info("سجّل الدخول لحفظ النموذج في سحابة «أعمالي الرسمية» — مسودتك محفوظة مؤقتًا في هذه الجلسة");
      navigate(`/login?returnTo=${encodeURIComponent(`/forms/${activeForm.slug}`)}`);
      return;
    }

    setSavingCloud(true);
    setCloudConflictNotice(null);
    const saveStartSeq = editTrackerRef.current.editSeq;
    try {
      let targetWorkId = savedWorkId;
      let expectedRevision = Math.max(savedRevision, savedRevisionRef.current);

      if (targetWorkId === null) {
        const title = (documentData.customTitle?.trim() || activeForm.title).slice(0, 255);
        const created = await createWork.mutateAsync({
          title,
          type: "report",
          ownerType: "personal",
        });
        if (!created?.id) throw new Error("missing id");
        targetWorkId = created.id;
        expectedRevision = 0;
        setSavedWorkId(targetWorkId);
      }

      // Upload all local photos to durable authorized private storage first (abort cleanly on ANY failure — NO silent partial save!)
      const persistedPhotos: OfficialA4PhotoItem[] = [];
      for (let i = 0; i < photos.length; i++) {
        const uploaded = await uploadPhotoToAuthorizedStorage(photos[i], i, targetWorkId);
        persistedPhotos.push(uploaded);
      }
      if (persistedPhotos.length > 0) {
        // R74-R08: Patch durable asset refs by photo ID only — never overwrite photos added/removed mid-save!
        const byId = new Map(persistedPhotos.map(p => [p.id, p]));
        setPhotos(prev => prev.map(item => byId.get(item.id) ?? item));
      }

      const payload = buildOfficialFormCloudDraftPayload({
        form: activeForm,
        themeId,
        educationDepartment,
        schoolName,
        hijriDate,
        academicTerm,
        showMinistryLogo,
        customTitle,
        metaValues,
        contentValues,
        signers,
        photos: persistedPhotos.map((p, idx) => ({
          id: p.id,
          dataUrl: p.assetUrl || p.dataUrl,
          caption: p.caption,
          alt: p.caption,
          assetId: p.assetId,
          assetUrl: p.assetUrl,
          sha256: p.sha256,
          bytes: p.bytes,
          mimeType: p.mimeType,
          width: p.width,
          height: p.height,
          previewDataUrl: p.previewDataUrl,
          storageMode: p.storageMode,
          slotIndex: idx + 1,
          displayMode: p.displayMode ?? "contain",
        })),
        qrUrl,
        qrLabel,
        source: aiUsedForDoc ? "ai_assisted_reviewed" : "manual",
        roleUsed: activeAiRole,
        demoMode,
      });

      const saved = await saveReportDraft.mutateAsync({
        workItemId: targetWorkId,
        expectedRevision,
        schemaVersion: payload.schemaVersion,
        templateId: payload.templateId,
        templateVersionId: payload.templateVersionId,
        themeId: payload.themeId,
        fontFamily: payload.fontFamily,
        fieldDefinitions: toMutableFieldDefinitions(payload.fieldDefinitions),
        fields: payload.fields,
        reportIdentity: payload.reportIdentity,
        evidenceAssetIds: payload.evidenceAssetIds,
      });

      const nextRev = saved?.draft?.revision ?? saved?.revision ?? expectedRevision + 1;
      const monotonicRev = Math.max(savedRevisionRef.current, nextRev);
      savedRevisionRef.current = monotonicRev;
      setSavedWorkId(targetWorkId);
      setSavedRevision(monotonicRev);
      setPartialRestoreNotice(null);
      setLastSavedAt(new Date().toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" }));
      const supersededByNewerEdit = editTrackerRef.current.editSeq > saveStartSeq;
      setHasNewerEditsAfterSave(supersededByNewerEdit);
      if (typeof window !== "undefined") {
        const nextUrl = `/forms/${activeForm.slug}?workId=${targetWorkId}`;
        window.history.replaceState(null, "", nextUrl);
      }
      toast.success(
        supersededByNewerEdit
          ? `حُفظت المراجعة ${monotonicRev} مع الاحتفاظ بتعديلك/تغيير السمة الأحدث دون استبداله — احفظ مجددًا لتثبيت الأحدث`
          : expectedRevision === 0
            ? `تم حفظ النموذج (${activeForm.code}) في سحابة أعمالي (معرّف #${targetWorkId})`
            : `تم تحديث نفس العمل المحفوظ (#${targetWorkId} — المراجعة ${monotonicRev}) دون تكرار`,
      );
      announceStatus(`تم الحفظ السحابي بنجاح للعمل رقم ${targetWorkId} مراجعة ${monotonicRev}`);
    } catch (err: any) {
      const code = err?.data?.code;
      if (code === "CONFLICT") {
        setCloudConflictNotice(
          "تغيّر هذا النموذج في جلسة أخرى قبل الحفظ؛ حدّث النسخة السحابية لمراجعة الفروقات ثم احفظ مجددًا.",
        );
        toast.error("تعارض في رقم المراجعة — يرجى التحديث قبل إعادة الحفظ");
      } else {
        toast.error(err?.message || "تعذر الحفظ في السحابة، يرجى المحاولة مرة أخرى دون حفظ جزئي");
      }
    } finally {
      setSavingCloud(false);
    }
  };

  const recentForms = useMemo(
    () =>
      recentSlugs
        .map(slug => getOfficialFormBySlug(slug))
        .filter((f): f is OfficialFormDefinition => Boolean(f)),
    [recentSlugs],
  );

  const favoriteForms = useMemo(
    () =>
      favoriteSlugs
        .map(slug => getOfficialFormBySlug(slug))
        .filter((f): f is OfficialFormDefinition => Boolean(f)),
    [favoriteSlugs],
  );

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#F8FAFC] pb-24 lg:pb-10" dir="rtl">
      <AppSidebar currentPath={location} />

      {/* A39: Screen-reader polite status announcer */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {srStatusMessage}
      </div>

      <main className="lg:mr-72">
        <div className="mx-auto max-w-7xl px-3 pt-16 pb-5 sm:px-6 sm:pt-16 sm:pb-7 lg:py-7">
          {!activeForm ? (
            /* ═══ Search-First Library View (33 Official Forms + F10 Compact Mobile Filters) ═══ */
            <div className="space-y-3 sm:space-y-5">
              {matchedSlug && slugParams?.slug && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900"
                >
                  <span>لم يتم العثور على نموذج بالمعرّف المطلوب — يمكنك اختيار أي نموذج رسمي من المكتبة أدناه.</span>
                  <button
                    type="button"
                    onClick={() => navigate("/forms")}
                    className="min-h-11 rounded-lg bg-amber-200/80 px-3 py-1 text-amber-950 hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                  >
                    العودة للمكتبة
                  </button>
                </div>
              )}

              <section className="rounded-2xl sm:rounded-3xl bg-gradient-to-l from-teal-900 via-teal-800 to-emerald-800 px-4 py-3.5 text-white shadow-md sm:px-6 sm:py-6">
                <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="max-w-2xl">
                    <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-teal-50">
                      <Layers className="h-3.5 w-3.5 text-amber-300" />
                      محرك الوثائق الذكية الموحّد — {SMART_DOCUMENTS_ROADMAP_COUNTS.batch1Live} وثيقة حية + {OFFICIAL_FORMS_CATALOG.length} نموذجًا رسميًا · 8 ثيمات × 5 تخطيطات
                    </span>
                    <h1
                      className="text-lg font-black leading-snug sm:mt-2.5 sm:text-2xl lg:text-3xl"
                      style={{ fontFamily: "'Tajawal', sans-serif" }}
                    >
                      استوديو الوثائق الذكية ({SMART_DOCUMENTS_CATALOG_BATCH1.length} وثيقة حية) والنماذج الرسمية
                    </h1>
                    <p className="mt-1 hidden text-sm leading-6 text-teal-50/90 sm:block">
                      ابحث بالاحتياج أو بالعنوان لتوجيهك مباشرة بين الوثائق الذكية البارامترية الـ 75 (الدفعة الأولى من {SMART_DOCUMENTS_ROADMAP_COUNTS.totalTarget}) والنماذج الرسمية A4 — مع الترويسة والختم الشفاف وفحص الخانات غير المكتملة.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => navigate("/forms/program-execution-report")}
                      className="inline-flex min-h-11 flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-xl bg-amber-300 px-3.5 py-2 text-xs font-black text-slate-950 shadow-sm hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:px-4 sm:text-sm"
                    >
                      <Sparkles className="h-4 w-4 shrink-0" />
                      <span>ابدأ تقرير تنفيذ برنامج</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate("/edu-tools")}
                      className="hidden sm:inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 py-2 text-xs font-bold text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:text-sm"
                    >
                      أدوات المعلم السريعة
                    </button>
                  </div>
                </div>
              </section>

              {/* v8.0-S3: Batch 1 75 Live Parametric Smart Documents Switcher & Catalog */}
              <section
                data-testid="smart-documents-75-section"
                className="space-y-3 rounded-2xl border border-teal-200/80 bg-white p-4 shadow-sm"
                aria-label="كتالوج الوثائق الذكية البارامترية الدفعة الأولى"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    <h2 className="text-sm font-black text-slate-900">
                      مكتبة الوثائق الذكية البارامترية ({SMART_DOCUMENTS_CATALOG_BATCH1.length} وثيقة حية / {SMART_DOCUMENTS_ROADMAP_COUNTS.totalTarget} مستهدفة)
                    </h2>
                  </div>
                  <div className="flex items-center gap-1.5" role="group" aria-label="تبديل عرض الكتالوج">
                    <button
                      type="button"
                      data-testid="catalog-mode-smart75"
                      aria-pressed={catalogMode === "smart75"}
                      onClick={() => setCatalogMode("smart75")}
                      className={`min-h-10 rounded-xl border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        catalogMode === "smart75"
                          ? "border-teal-700 bg-teal-700 text-white"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      الوثائق الذكية ({SMART_DOCUMENTS_CATALOG_BATCH1.length})
                    </button>
                    <button
                      type="button"
                      data-testid="catalog-mode-official33"
                      aria-pressed={catalogMode === "official33"}
                      onClick={() => setCatalogMode("official33")}
                      className={`min-h-10 rounded-xl border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        catalogMode === "official33"
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      النماذج الموحدة ({OFFICIAL_FORMS_CATALOG.length})
                    </button>
                  </div>
                </div>

                {catalogMode === "smart75" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <div className="relative sm:col-span-6">
                        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input
                          type="search"
                          aria-label="بحث ذكي بالتطبيع العربي في الوثائق الـ 75"
                          value={searchQuery}
                          onChange={e => setSearchQuery(e.target.value)}
                          placeholder="ابحث بالاسم أو الرمز (مثل: SERS-CRT-01، نافس، تصوير، ETEC، سري)..."
                          className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-3 text-xs text-slate-900 focus:border-teal-600 focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                        />
                      </div>
                      <label className="sm:col-span-4">
                        <span className="sr-only">تصفية الوثائق الذكية حسب الدور الوظيفي</span>
                        <select
                          aria-label="تصفية الوثائق الذكية حسب الدور الوظيفي"
                          value={smartRoleFilter}
                          onChange={e =>
                            setSmartRoleFilter(e.target.value as CanonicalSaudiRoleId | "all")
                          }
                          className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:border-teal-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                        >
                          <option value="all">جميع الأدوار المدرسية (18 دورًا)</option>
                          {CANONICAL_SAUDI_ROLES_18.map(role => (
                            <option key={role.id} value={role.id}>
                              {role.titleAr}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        aria-pressed={smartConfidentialOnly}
                        onClick={() => setSmartConfidentialOnly(prev => !prev)}
                        className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 sm:col-span-2 ${
                          smartConfidentialOnly
                            ? "border-rose-700 bg-rose-700 text-white"
                            : "border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100"
                        }`}
                      >
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>«سري» فقط</span>
                      </button>
                    </div>

                    {/* 9 Domain Filter Chips */}
                    <div
                      className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible"
                      role="group"
                      aria-label="تصفية الوثائق الذكية حسب المجال"
                    >
                      <button
                        type="button"
                        aria-pressed={smartDomainFilter === "all"}
                        onClick={() => setSmartDomainFilter("all")}
                        className={`min-h-10 shrink-0 rounded-full px-3 py-1 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                          smartDomainFilter === "all"
                            ? "bg-teal-800 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        جميع المجالات ({SMART_DOCUMENTS_CATALOG_BATCH1.length})
                      </button>
                      {SMART_DOCUMENT_DOMAINS.map(domain => (
                        <button
                          key={domain.id}
                          type="button"
                          aria-pressed={smartDomainFilter === domain.id}
                          onClick={() => setSmartDomainFilter(domain.id)}
                          className={`min-h-10 shrink-0 rounded-full px-3 py-1 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                            smartDomainFilter === domain.id
                              ? "bg-teal-800 text-white"
                              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                          }`}
                        >
                          {domain.labelAr} ({domain.batch1Count})
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>
                        المعروض: <strong className="text-slate-900">{filteredSmartDocs.length}</strong> من{" "}
                        {SMART_DOCUMENTS_CATALOG_BATCH1.length} وثيقة ذكية حية
                      </span>
                      {(searchQuery || smartDomainFilter !== "all" || smartRoleFilter !== "all" || smartConfidentialOnly) && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery("");
                            setSmartDomainFilter("all");
                            setSmartRoleFilter("all");
                            setSmartConfidentialOnly(false);
                          }}
                          className="text-xs font-bold text-teal-800 underline hover:text-teal-950"
                        >
                          إعادة ضبط الفلاتر
                        </button>
                      )}
                    </div>

                    <div
                      data-testid="smart-documents-grid"
                      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
                    >
                      {(showAllCatalogForms || searchQuery.trim() || smartDomainFilter !== "all" || smartRoleFilter !== "all" || smartConfidentialOnly
                        ? filteredSmartDocs
                        : filteredSmartDocs.slice(0, 12)
                      ).map(doc => {
                        const docTheme = getVisualThemeById(doc.defaultThemeId);
                        const docLayout = getLayoutMasterById(doc.defaultLayoutId);
                        return (
                          <article
                            key={doc.code}
                            data-smart-doc-code={doc.code}
                            className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-50/40 p-3.5 transition hover:border-teal-400 hover:bg-white hover:shadow-sm"
                          >
                            <div>
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span
                                  className="rounded-md px-2 py-0.5 font-mono text-[10px] font-black text-white"
                                  style={{ backgroundColor: docTheme.palette.primary }}
                                >
                                  {doc.code}
                                </span>
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                                    {docLayout.code}
                                  </span>
                                  {doc.confidentialDefault && (
                                    <span className="inline-flex items-center gap-0.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-black text-rose-800">
                                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                                      سري
                                    </span>
                                  )}
                                  {doc.requiresPhotoConsent4Clauses && (
                                    <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-900">
                                      تصوير 4 بنود
                                    </span>
                                  )}
                                </div>
                              </div>
                              <h3 className="mt-2 text-sm font-extrabold text-slate-900 leading-snug">
                                {doc.titleAr}
                              </h3>
                              <p className="mt-1 text-[11px] leading-5 text-slate-600 line-clamp-2">
                                {doc.summaryAr}
                              </p>
                            </div>
                            <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
                              <span className="text-[10px] text-slate-500">
                                {doc.fields.length} حقول · {doc.allowedFormats.map(f => f.toUpperCase()).join("/")}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (doc.domain === "certificates" && (doc.code === "SERS-CRT-01" || doc.code === "SERS-CRT-10")) {
                                    navigate(`/forms/${doc.code.toLowerCase()}`);
                                    return;
                                  }
                                  navigate(`/forms/${doc.code.toLowerCase()}`);
                                }}
                                className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                              >
                                فتح وتخصيص
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>

                    {!searchQuery.trim() &&
                      smartDomainFilter === "all" &&
                      smartRoleFilter === "all" &&
                      !smartConfidentialOnly &&
                      filteredSmartDocs.length > 12 && (
                        <div className="text-center">
                          <button
                            type="button"
                            data-testid="toggle-all-smart-docs-btn"
                            onClick={() => setShowAllCatalogForms(prev => !prev)}
                            className="min-h-11 rounded-xl border border-teal-300 bg-teal-50 px-5 py-2 text-xs font-extrabold text-teal-900 hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            {showAllCatalogForms
                              ? "عرض مختصر (12 وثيقة)"
                              : `عرض جميع الوثائق الذكية (${filteredSmartDocs.length} وثيقة)`}
                          </button>
                        </div>
                      )}
                  </div>
                )}
              </section>

              {/* Recent & Favorites Quick Access Bar (P4.1 / P07 Concept A) */}
              {(recentForms.length > 0 || favoriteForms.length > 0) && (
                <section className="grid gap-2.5 md:grid-cols-2">
                  {recentForms.length > 0 && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
                      <h2 className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                        <Clock className="h-3.5 w-3.5 text-teal-700" />
                        المستخدمة مؤخرًا
                      </h2>
                      <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
                        {recentForms.map(form => (
                          <button
                            key={form.slug}
                            type="button"
                            onClick={() => navigate(`/forms/${form.slug}`)}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-800 hover:border-teal-300 hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            <span className="text-[10px] text-teal-700">{form.code}</span>
                            <span>{form.title}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {favoriteForms.length > 0 && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
                      <h2 className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                        <Star className="h-3.5 w-3.5 text-amber-500" />
                        النماذج المفضلة ({favoriteForms.length})
                      </h2>
                      <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
                        {favoriteForms.map(form => (
                          <button
                            key={form.slug}
                            type="button"
                            onClick={() => navigate(`/forms/${form.slug}`)}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                          >
                            <span className="text-[10px] text-amber-700">{form.code}</span>
                            <span>{form.title}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {/* Search + Single-Row Intent Chips + Collapsible Advanced Filter Drawer (F10) */}
              <section className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 shadow-sm">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      role="searchbox"
                      aria-label="ابحث عن نموذج أو اكتب عنوان العمل"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder="ابحث بالاسم أو الغرض: بطاقة نشاط، تقرير، محضر، خطاب..."
                      className="min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pr-10 pl-10 text-sm text-slate-900 outline-none focus:border-teal-500 focus:bg-white focus-visible:ring-2 focus-visible:ring-teal-500"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        aria-label="مسح البحث"
                        className="absolute left-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="forms-advanced-filters-toggle"
                    aria-expanded={filtersDrawerOpen}
                    aria-controls="forms-advanced-filters-panel"
                    onClick={() => setFiltersDrawerOpen(prev => !prev)}
                    className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 lg:hidden ${
                      filtersDrawerOpen || activeAdvancedFilterCount > 0
                        ? "border-teal-600 bg-teal-50 text-teal-900"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <SlidersHorizontal className="h-4 w-4" />
                    <span>تصفية</span>
                    {activeAdvancedFilterCount > 0 && (
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-teal-700 px-1 text-[10px] font-black text-white">
                        {activeAdvancedFilterCount}
                      </span>
                    )}
                  </button>
                </div>

                {/* Smart Intent Routing Hint + Title-First Quick Start (A22 / Pillar 3) */}
                {queryIntentResolution && (
                  <div
                    role="region"
                    aria-label="توجيه نوع الوثيقة"
                    data-testid="forms-title-intent-banner"
                    className="rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs text-teal-950"
                  >
                    {queryIntentResolution.needsClarification ? (
                      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                        <span className="font-bold">{queryIntentResolution.clarificationPromptAr}</span>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            data-testid="forms-start-title-card"
                            onClick={() =>
                              navigate(
                                `/forms/activity-execution-card?title=${encodeURIComponent(searchQuery.trim())}&autofill=1`,
                              )
                            }
                            className="min-h-11 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            ابدأ بطاقة نشاط بهذا العنوان
                          </button>
                          <button
                            type="button"
                            data-testid="forms-start-title-report"
                            onClick={() =>
                              navigate(
                                `/forms/program-execution-report?title=${encodeURIComponent(searchQuery.trim())}&autofill=1`,
                              )
                            }
                            className="min-h-11 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-bold text-teal-900 hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            ابدأ تقريرًا سرديًا بهذا العنوان
                          </button>
                        </div>
                      </div>
                    ) : (() => {
                      const recommendedForm =
                        OFFICIAL_FORMS_CATALOG.find(
                          f => getOfficialFormProfile(f).documentIntent === queryIntentResolution.intent,
                        ) ??
                        filteredForms[0] ??
                        OFFICIAL_FORMS_CATALOG[0];
                      return (
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                          <span>
                            <strong>النوع المطابق لعنوانك:</strong>{" "}
                            {queryIntentResolution.familySpec?.labelAr ?? queryIntentResolution.matchedAlias}
                            {queryIntentResolution.familySpec?.sourceReferenceAr
                              ? ` — ${queryIntentResolution.familySpec.sourceReferenceAr}`
                              : ""}
                          </span>
                          {recommendedForm && (
                            <button
                              type="button"
                              data-testid="forms-start-from-title-btn"
                              onClick={() =>
                                navigate(
                                  `/forms/${recommendedForm.slug}?title=${encodeURIComponent(searchQuery.trim())}&autofill=1`,
                                )
                              }
                              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              ابدأ «{recommendedForm.title}» بهذا العنوان
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Document Intent / Need Filter (A22) — Single horizontal scroll row on mobile */}
                <div
                  className="flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:flex-wrap lg:overflow-visible"
                  style={{ scrollbarWidth: "none" }}
                  role="group"
                  aria-label="تصفية حسب غرض الوثيقة"
                >
                  <span className="ml-1 hidden shrink-0 items-center gap-1 text-xs font-bold text-slate-600 sm:inline-flex">
                    الغرض:
                  </span>
                  {INTENT_FILTER_CHIPS.map(chip => (
                    <button
                      key={chip.id}
                      type="button"
                      aria-pressed={selectedIntent === chip.id}
                      onClick={() => setSelectedIntent(chip.id)}
                      className={`min-h-11 shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        selectedIntent === chip.id
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                {/* Role & Category Filters — Collapsible drawer on mobile, always expanded on desktop */}
                <div
                  id="forms-advanced-filters-panel"
                  className={`${filtersDrawerOpen ? "space-y-3 border-t border-slate-100 pt-3" : "hidden lg:block lg:space-y-3 lg:border-t lg:border-slate-100 lg:pt-3"}`}
                >
                  {/* Role Chips */}
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية حسب الدور الوظيفي">
                    <span className="ml-1 inline-flex items-center gap-1 text-xs font-bold text-slate-600">
                      <Users className="h-3.5 w-3.5" />
                      الدور:
                    </span>
                    <button
                      type="button"
                      aria-pressed={selectedRole === "all"}
                      onClick={() => setSelectedRole("all")}
                      className={`min-h-11 rounded-full px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        selectedRole === "all"
                          ? "bg-teal-700 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      الكل ({OFFICIAL_FORMS_CATALOG.length})
                    </button>
                    {OFFICIAL_FORM_ROLES.map(role => (
                      <button
                        key={role.id}
                        type="button"
                        aria-pressed={selectedRole === role.id}
                        onClick={() => setSelectedRole(role.id)}
                        className={`min-h-11 rounded-full px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                          selectedRole === role.id
                            ? "bg-teal-700 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {role.label}
                      </button>
                    ))}
                  </div>

                  {/* Category Chips */}
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية حسب التصنيف">
                    <span className="ml-1 inline-flex items-center gap-1 text-xs font-bold text-slate-600">
                      <FileText className="h-3.5 w-3.5" />
                      التصنيف:
                    </span>
                    <button
                      type="button"
                      aria-pressed={selectedCategory === "all"}
                      onClick={() => setSelectedCategory("all")}
                      className={`min-h-11 rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                        selectedCategory === "all"
                          ? "bg-emerald-700 text-white"
                          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      جميع التصنيفات
                    </button>
                    {OFFICIAL_FORM_CATEGORIES.map(cat => (
                      <button
                        key={cat.id}
                        type="button"
                        aria-pressed={selectedCategory === cat.id}
                        onClick={() => setSelectedCategory(cat.id)}
                        className={`min-h-11 rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                          selectedCategory === cat.id
                            ? "bg-emerald-700 text-white"
                            : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Compact Document Families Quick Reference Toggle (A22) */}
                <div className="border-t border-slate-100 pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-700">
                    النتائج: {filteredForms.length} من {OFFICIAL_FORMS_CATALOG.length} نموذج
                  </span>
                  <button
                    type="button"
                    aria-expanded={familiesGuideOpen}
                    onClick={() => setFamiliesGuideOpen(prev => !prev)}
                    className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-bold text-teal-800 hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <span>الفرق بين أنواع الوثائق (بطاقة ≠ تقرير ≠ NIEPD)</span>
                    <ChevronDown className={`h-4 w-4 transition-transform ${familiesGuideOpen ? "rotate-180" : ""}`} />
                  </button>
                </div>

                {familiesGuideOpen && (
                  <div className="grid gap-2 pt-1 sm:grid-cols-2 lg:grid-cols-4">
                    {(
                      [
                        OFFICIAL_DOCUMENT_FAMILY_SPECS.activity_implementation_card,
                        OFFICIAL_DOCUMENT_FAMILY_SPECS.activity_narrative_report,
                        OFFICIAL_DOCUMENT_FAMILY_SPECS.niepd_pd_lesson_report,
                        OFFICIAL_DOCUMENT_FAMILY_SPECS.niepd_pd_activity_attendance_card,
                      ] as const
                    ).map(spec => (
                      <div key={spec.intent} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                        <p className="text-xs font-extrabold text-teal-900">{spec.labelAr}</p>
                        <p className="mt-1 text-[11px] leading-5 text-slate-600">{spec.sourceReferenceAr}</p>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Smart Top Suggestions vs Full Catalog Toggle (R74-R01) */}
              {(() => {
                const isFiltering = Boolean(
                  searchQuery.trim() ||
                    selectedRole !== "all" ||
                    selectedCategory !== "all" ||
                    selectedIntent !== "all",
                );
                const visibleForms =
                  isFiltering || showAllCatalogForms ? filteredForms : filteredForms.slice(0, 6);
                return (
                  <>
                    {!isFiltering && filteredForms.length > 6 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs">
                        <span className="font-bold text-teal-950">
                          {showAllCatalogForms
                            ? `عرض المكتبة الكاملة (${filteredForms.length} نموذجًا)`
                            : `أهم الاقتراحات الذكية (${visibleForms.length} من ${filteredForms.length} نموذجًا) — ابحث بالعنوان أو اعرض الكل`}
                        </span>
                        <button
                          type="button"
                          data-testid="toggle-all-forms-btn"
                          onClick={() => setShowAllCatalogForms(prev => !prev)}
                          className="min-h-10 rounded-xl border border-teal-300 bg-white px-3 py-1.5 font-bold text-teal-900 hover:bg-teal-100"
                        >
                          {showAllCatalogForms
                            ? "العودة لأهم الاقتراحات"
                            : `عرض كل النماذج (${filteredForms.length})`}
                        </button>
                      </div>
                    )}
                    <section data-testid="forms-catalog-grid" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {visibleForms.map(form => {
                        const isFav = favoriteSlugs.includes(form.slug);
                        const profile = getOfficialFormProfile(form);
                        const tierBadge =
                          profile.sourceCategory === "official_issuer"
                            ? { label: "نموذج جهة موثّق", cls: "bg-slate-900 text-white" }
                            : profile.sourceCategory === "licensed_upgrade"
                              ? { label: "تصميم الترقية", cls: "bg-violet-100 text-violet-900" }
                              : { label: "تنظيمي · اقتصادي للطباعة", cls: "bg-emerald-50 text-emerald-800" };
                        return (
                          <article
                            key={form.slug}
                            className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-teal-400 hover:shadow-md"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                                  {form.code}
                                </span>
                                <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                                  {form.photoSlots > 0 && (
                                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800">
                                      {form.photoSlots} صور
                                    </span>
                                  )}
                                  <span className={`rounded px-1.5 py-0.5 font-bold ${tierBadge.cls}`}>
                                    {tierBadge.label}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={isFav ? `إزالة ${form.title} من المفضلة` : `إضافة ${form.title} إلى المفضلة`}
                                    aria-pressed={isFav}
                                    onClick={() => toggleFavoriteSlug(form.slug)}
                                    className={`flex h-11 w-11 items-center justify-center rounded-lg border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                                      isFav
                                        ? "border-amber-300 bg-amber-50 text-amber-600"
                                        : "border-slate-200 bg-white text-slate-400 hover:text-amber-600"
                                    }`}
                                  >
                                    <Star className={`h-4 w-4 ${isFav ? "fill-current" : ""}`} />
                                  </button>
                                </div>
                              </div>
                              <h2 className="mt-2 text-base font-extrabold text-slate-900">{form.title}</h2>
                              <p className="mt-1.5 text-xs leading-5 text-slate-600">{form.description}</p>
                            </div>

                            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                              <span className="text-[11px] text-slate-600">
                                {form.metaFields.length} حقول · {form.defaultSigners.length} تواقيع
                              </span>
                              <button
                                type="button"
                                onClick={() => navigate(`/forms/${form.slug}`)}
                                className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                              >
                                تعبئة وطباعة A4
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </section>
                  </>
                );
              })()}

              {filteredForms.length === 0 && (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                  <p className="text-sm font-bold text-slate-700">لم يتم العثور على نماذج مطابقة لبحثك.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSelectedRole("all");
                      setSelectedCategory("all");
                      setSelectedIntent("all");
                    }}
                    className="mt-3 min-h-11 rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    عرض جميع النماذج ({OFFICIAL_FORMS_CATALOG.length})
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* ═══ Split-Screen Interactive Editor + Live Scaled A4 Preview ═══ */
            <div className="space-y-4">
              {/* Top Action Bar */}
              <header className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => navigate("/forms")}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                    aria-label="العودة لمكتبة النماذج"
                  >
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-teal-50 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                        {activeForm.code}
                      </span>
                      {savedWorkId !== null && (
                        <>
                          <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                            عمل محفوظ #{savedWorkId} · مراجعة {savedRevision}
                            {lastSavedAt ? ` (${lastSavedAt})` : ""}
                          </span>
                          <button
                            type="button"
                            data-testid="forms-link-to-evidence-btn"
                            onClick={() => navigate(`/performance-evidence?workId=${savedWorkId}`)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 text-[11px] font-bold text-teal-900 hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                            ربط بشاهد أداء وظيفي
                          </button>
                          <button
                            type="button"
                            data-testid="forms-open-work-detail-btn"
                            onClick={() => navigate(`/work/${savedWorkId}`)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            فتح في أعمالي
                          </button>
                        </>
                      )}
                      {confidentialPolicy.required && (
                        <span
                          data-testid="studio-confidential-badge"
                          className="inline-flex items-center gap-1 rounded bg-rose-700 px-2 py-0.5 text-[11px] font-black text-white"
                        >
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          «سري» (M-12)
                        </span>
                      )}
                      {demoMode && (
                        <span
                          data-testid="demo-mode-badge"
                          className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold text-amber-950"
                        >
                          وضع معاينة تجريبي (بيانات افتراضية)
                        </span>
                      )}
                      <h1 className="truncate text-base font-black text-slate-900 sm:text-lg">
                        {activeForm.title}
                      </h1>
                    </div>
                    <p className="text-xs text-slate-600">
                      {activeForm.description}
                      {activeProfile ? ` — ${activeProfile.sourceAuthorityAr}` : ""}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
                  {/* Single clean primary action row on mobile; full toolbar on desktop */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handlePrintPdf}
                      disabled={demoMode || Boolean(themeCompatibility?.guardedRefusal) || !truthSlotScan.valid}
                      className="inline-flex min-h-11 flex-1 lg:flex-none items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Printer className="h-3.5 w-3.5 shrink-0" />
                      <span className="sm:hidden">طباعة PDF</span>
                      <span className="hidden sm:inline">طباعة / حفظ PDF رسمي A4</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveToCloud}
                      disabled={savingCloud || demoMode || Boolean(themeCompatibility?.guardedRefusal) || !truthSlotScan.valid}
                      className="inline-flex min-h-11 flex-1 lg:flex-none items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {savingCloud ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <CloudUpload className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="sm:hidden">{savedWorkId !== null ? "تحديث" : "حفظ سحابي"}</span>
                      <span className="hidden sm:inline">{savedWorkId !== null ? "حفظ التحديث السحابي" : "حفظ في سحابة أعمالي"}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="forms-editor-more-actions"
                      aria-expanded={mobileMoreActionsOpen}
                      aria-controls="forms-editor-secondary-actions"
                      aria-label="خيارات إضافية للتصدير والصياغة"
                      onClick={() => setMobileMoreActionsOpen(prev => !prev)}
                      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 lg:hidden ${
                        mobileMoreActionsOpen
                          ? "border-teal-600 bg-teal-50 text-teal-800"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Secondary actions: collapsed cleanly on mobile until opened, always visible on desktop */}
                  <div
                    id="forms-editor-secondary-actions"
                    className={`${mobileMoreActionsOpen ? "flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2" : "hidden lg:flex lg:flex-wrap lg:items-center lg:gap-2"}`}
                  >
                    <button
                      type="button"
                      onClick={handleExportWord}
                      disabled={exportDocx.isPending || demoMode || Boolean(themeCompatibility?.guardedRefusal) || !truthSlotScan.valid}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-900 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {exportDocx.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileDown className="h-3.5 w-3.5" />
                      )}
                      تصدير Word (.docx)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!isAuthenticated) {
                          toast.info("الصياغة الذكية تتطلب تسجيل الدخول — يمكنك التحرير اليدوي أو المعاينة التجريبية مجانًا");
                          return;
                        }
                        setAiPanelOpen(prev => !prev);
                      }}
                      disabled={fillOfficialForm.isPending}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-gradient-to-l from-violet-700 to-indigo-700 px-3 py-2 text-xs font-bold text-white shadow-sm hover:from-violet-800 hover:to-indigo-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 disabled:opacity-60"
                    >
                      {fillOfficialForm.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Wand2 className="h-3.5 w-3.5" />
                      )}
                      صياغة مقترحة بالذكاء الاصطناعي
                    </button>
                    <button
                      type="button"
                      onClick={handleQuickSampleFill}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      معاينة ببيانات تجريبية
                    </button>
                  </div>
                </div>
              </header>

              {/* v8.0-S3: [[SLOT]] Pre-Export Blocker Alert (409 Anti-Fabrication Truth Guard) */}
              {!truthSlotScan.valid && (
                <div
                  role="alert"
                  data-testid="studio-truth-slot-blocker"
                  className="rounded-2xl border-2 border-rose-400 bg-rose-50 px-4 py-3 text-xs text-rose-950 space-y-1.5"
                >
                  <div className="flex items-center gap-2 font-black text-rose-900">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
                    <span>
                      حاجز ما قبل التصدير ([[SLOT]]): توجد {truthSlotScan.requiredCount} خانة غير مكتملة يجب تعبئتها ببيانات فعلية
                    </span>
                  </div>
                  <p className="text-[11px] text-rose-900/90">
                    تم إيقاف تصدير PDF و Word والحفظ السحابي مؤقتًا لمنع خروج مستند رسمي بخانات فارغة أو رموز مؤقتة:
                  </p>
                  <ul className="list-disc pr-5 space-y-0.5 font-mono text-[11px]">
                    {truthSlotScan.unresolvedSlots.slice(0, 6).map((slot, idx) => (
                      <li key={`${slot.path}-${idx}`}>
                        {slot.token} — <span className="font-sans">{slot.path}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Pillar 3: Title-First Allowed Profile Fill & Missing-Only Fields Cue */}
              {startedFromTitle && (() => {
                const missingLabels: string[] = [];
                if (!schoolName.trim()) missingLabels.push("اسم المدرسة");
                if (!hijriDate.trim()) missingLabels.push("التاريخ");
                for (const mf of activeForm.metaFields) {
                  if (!(metaValues[mf.key] ?? "").trim()) {
                    missingLabels.push(mf.label);
                    if (missingLabels.length >= 5) break;
                  }
                }
                const firstEmptyContent = activeForm.contentFields.find(
                  cf => !(contentValues[cf.key] ?? "").trim(),
                );
                if (firstEmptyContent) missingLabels.push(firstEmptyContent.label);

                return (
                  <div
                    role="status"
                    data-testid="forms-missing-fields-guide"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs text-teal-950"
                  >
                    <div className="space-y-1">
                      <p className="font-extrabold">
                        بدأنا من عنوانك مباشرةً
                        {autoFilledFields.length > 0
                          ? ` — استرجعنا بياناتك المسموحة (${autoFilledFields.join("، ")})`
                          : ""}
                      </p>
                      <p className="text-[11px] text-teal-900">
                        {missingLabels.length > 0
                          ? `الحقول المتبقية لإكمال الوثيقة فقط: ${missingLabels.join(" · ")}`
                          : "جميع الحقول الأساسية مكتملة وجاهزة للمعاينة والحفظ."}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStartedFromTitle(false)}
                      className="min-h-10 rounded-lg border border-teal-300 bg-white px-3 py-1 text-xs font-bold text-teal-900 hover:bg-teal-100"
                    >
                      إخفاء التوجيه
                    </button>
                  </div>
                );
              })()}

              {/* A58: Declared partial photo restore banner when an asset-backed photo is missing on reopen */}
              {partialRestoreNotice && (
                <div
                  role="alert"
                  data-testid="official-partial-restore-banner"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div>
                      <p className="font-extrabold">استعادة جزئية للشواهد المصوّرة</p>
                      <p className="mt-0.5">{partialRestoreNotice}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPartialRestoreNotice(null)}
                    className="min-h-10 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                  >
                    إغلاق التنبيه
                  </button>
                </div>
              )}

              {/* A12: Explicit Demo Mode Lockout Banner */}
              {demoMode && (
                <div
                  role="alert"
                  data-testid="demo-mode-banner"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div>
                      <p className="font-extrabold">وضع معاينة تجريبي (بيانات افتراضية)</p>
                      <p className="mt-0.5">
                        التصدير الرسمي (PDF / Word) والحفظ السحابي موقوفان تلقائيًا حتى لا تتسرب بيانات تجريبية إلى مستندك الرسمي. امسح البيانات التجريبية أو عدّلها ببياناتك الفعلية ثم أكّد الاعتماد.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleClearDemoMode}
                      className="min-h-11 rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                    >
                      مسح البيانات التجريبية والبدء فارغًا
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmUserEditedFromDemo}
                      className="min-h-11 rounded-xl border border-amber-400 bg-white px-3.5 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                    >
                      أؤكد استبدالها ببياناتي الفعلية
                    </button>
                  </div>
                </div>
              )}

              {/* A11: Guarded Theme Refusal Banner with 1-click safe alternative (no content loss!) */}
              {themeCompatibility?.guardedRefusal && (
                <div
                  role="alert"
                  data-testid="theme-guarded-refusal"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-950"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                    <div>
                      <p className="font-extrabold">حماية توافق الهوية الرسمية (دليل هوية وزارة التعليم v1.4)</p>
                      <p className="mt-0.5">{themeCompatibility.reasonAr}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setThemeId(themeCompatibility.recommendedThemeId);
                      toast.success(
                        `تم التبديل إلى البديل المعتمد (${getOfficialA4Theme(themeCompatibility.recommendedThemeId).label}) مع الاحتفاظ بكل بياناتك`,
                      );
                    }}
                    className="min-h-11 shrink-0 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    التبديل إلى البديل المعتمد ({getOfficialA4Theme(themeCompatibility.recommendedThemeId).label})
                  </button>
                </div>
              )}

              {/* V03: Obsolete pre-2015 Ministry Name Guard */}
              {obsoleteMinistryHeadingDetected && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-950"
                >
                  <span>
                    تم رصد التسمية القديمة الملغاة «وزارة التربية والتعليم»؛ يجب استخدام التسمية الرسمية المعتمدة «وزارة التعليم».
                  </span>
                  <button
                    type="button"
                    onClick={handleFixObsoleteMinistryHeading}
                    className="min-h-11 rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800"
                  >
                    استبدال تلقائي بـ «وزارة التعليم»
                  </button>
                </div>
              )}

              {/* A10: Cloud CAS Conflict Banner */}
              {cloudConflictNotice && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                >
                  <span className="font-bold">{cloudConflictNotice}</span>
                  <button
                    type="button"
                    onClick={() => {
                      hydratedWorkIdRef.current = null;
                      void cloudDraftQuery.refetch();
                    }}
                    className="min-h-11 rounded-xl bg-amber-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-800"
                  >
                    تحديث النسخة السحابية
                  </button>
                </div>
              )}

              {/* A26: Role-Aware AI Panel + Non-Destructive Per-Field Diff Review */}
              {aiPanelOpen && (
                <section className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50/70 p-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wand2 className="h-4 w-4 text-violet-700" />
                      <h2 className="text-sm font-extrabold text-violet-950">
                        مقترحات الصياغة الذكية ({activeForm.contentFields.length} حقول — مراجعة قبل الاعتماد)
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAiPanelOpen(false)}
                      aria-label="إغلاق لوحة الصياغة الذكية"
                      className="flex h-11 w-11 items-center justify-center rounded-lg text-violet-700 hover:bg-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="text-xs text-violet-900/90">
                    اختر دورك الوظيفي الفعلي واكتب نبذة مختصرة دون أسماء طلاب أو أرقام هوية؛ ستظهر المقترحات للمقارنة حقلًا بحقل دون استبدال نصوصك تلقائيًا.
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <label className="sm:col-span-4">
                      <span className="sr-only">الدور الوظيفي للصياغة الذكية</span>
                      <select
                        aria-label="الدور الوظيفي للصياغة الذكية"
                        value={activeAiRole}
                        onChange={e => setActiveAiRole(e.target.value as OfficialFormRole)}
                        className="min-h-11 w-full rounded-xl border border-violet-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-violet-500 focus-visible:ring-2 focus-visible:ring-violet-600"
                      >
                        {activeForm.roles.map(roleId => {
                          const roleLabel =
                            OFFICIAL_FORM_ROLES.find(r => r.id === roleId)?.label ?? roleId;
                          return (
                            <option key={roleId} value={roleId}>
                              الدور: {roleLabel}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                    <input
                      type="text"
                      value={aiTopicContext}
                      onChange={e => setAiTopicContext(e.target.value)}
                      placeholder={`مثال: تنفيذ ${activeForm.title} للصف الخامس بمشاركة 28 طالبًا...`}
                      className="min-h-11 rounded-xl border border-violet-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-violet-500 focus-visible:ring-2 focus-visible:ring-violet-600 sm:col-span-5"
                    />
                    <button
                      type="button"
                      onClick={handleAiAutoFill}
                      disabled={fillOfficialForm.isPending}
                      className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-violet-700 px-4 py-2 text-xs font-bold text-white hover:bg-violet-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 disabled:opacity-60 sm:col-span-3"
                    >
                      {fillOfficialForm.isPending ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          جاري تجهيز المقترحات...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" />
                          توليد مقترحات للمراجعة
                        </>
                      )}
                    </button>
                  </div>

                  {/* Per-Field AI Diff Review Panel (A26) */}
                  {Object.keys(aiProposals).length > 0 && (
                    <div
                      data-testid="ai-diff-review-panel"
                      className="space-y-3 rounded-xl border border-violet-300 bg-white p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                        <span className="text-xs font-extrabold text-slate-900">
                          مقارنة الفروقات قبل الاعتماد ({pendingProposalsCount} قيد المراجعة)
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {pendingProposalsCount > 0 && (
                            <button
                              type="button"
                              onClick={handleAcceptAllPendingProposals}
                              className="min-h-10 rounded-lg bg-emerald-700 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-800"
                            >
                              قبول جميع المقترحات المتبقية
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setAiProposals({})}
                            className="min-h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100"
                          >
                            إغلاق المقارنة
                          </button>
                        </div>
                      </div>

                      {Object.values(aiProposals).map(proposal => (
                        <div
                          key={proposal.key}
                          className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-slate-900">{proposal.label}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                proposal.status === "accepted"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : proposal.status === "rejected"
                                    ? "bg-slate-200 text-slate-700"
                                    : "bg-violet-100 text-violet-800"
                              }`}
                            >
                              {proposal.status === "accepted"
                                ? "تم القبول"
                                : proposal.status === "rejected"
                                  ? "مرفوض"
                                  : "بانتظار قرارك"}
                            </span>
                          </div>
                          <div className="grid gap-2 md:grid-cols-2">
                            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                              <p className="text-[10px] font-bold text-slate-500">نصك الحالي</p>
                              <p className="mt-1 whitespace-pre-line text-xs text-slate-700">
                                {proposal.previousValue.trim() || "— (فارغ)"}
                              </p>
                            </div>
                            <div className="rounded-lg border border-violet-200 bg-violet-50/40 p-2.5">
                              <label className="block">
                                <span className="text-[10px] font-bold text-violet-800">
                                  المقترح الذكي (قابل للتعديل قبل القبول)
                                </span>
                                <textarea
                                  rows={3}
                                  value={proposal.proposedValue}
                                  onChange={e =>
                                    setAiProposals(prev => ({
                                      ...prev,
                                      [proposal.key]: {
                                        ...proposal,
                                        proposedValue: e.target.value,
                                      },
                                    }))
                                  }
                                  className="mt-1 w-full rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-violet-500 focus:outline-none"
                                />
                              </label>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {proposal.status !== "accepted" && (
                              <button
                                type="button"
                                onClick={() => handleAcceptProposal(proposal.key)}
                                className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                              >
                                <Check className="h-3.5 w-3.5" />
                                قبول الحقل
                              </button>
                            )}
                            {proposal.status === "pending" && (
                              <button
                                type="button"
                                onClick={() => handleRejectProposal(proposal.key)}
                                className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                              >
                                <X className="h-3.5 w-3.5" />
                                رفض
                              </button>
                            )}
                            {proposal.status === "accepted" && (
                              <button
                                type="button"
                                onClick={() => handleUndoProposal(proposal.key)}
                                className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-950 hover:bg-amber-100"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                تراجع (Undo)
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Mobile Switcher (P07 Concept A: single column + position-preserving toggle) */}
              <div className="grid grid-cols-2 gap-2 xl:hidden">
                <button
                  type="button"
                  aria-pressed={mobileTab === "editor"}
                  onClick={() => switchMobileTab("editor")}
                  className={`min-h-11 rounded-xl text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    mobileTab === "editor"
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  تحرير البيانات
                </button>
                <button
                  type="button"
                  aria-pressed={mobileTab === "preview"}
                  onClick={() => switchMobileTab("preview")}
                  className={`min-h-11 rounded-xl text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    mobileTab === "preview"
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  معاينة ورقة A4 الرسمية
                </button>
              </div>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
                {/* Right Column: Interactive Form Controls */}
                <div className={`space-y-4 xl:col-span-5 ${mobileTab === "preview" ? "hidden xl:block" : ""}`}>
                  {/* Theme & Official Header Card */}
                  <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="flex items-center justify-between gap-2 text-sm font-extrabold text-slate-900">
                      <span className="inline-flex items-center gap-1.5">
                        <Palette className="h-4 w-4 text-teal-700" />
                        الهوية البصرية والترويسة الرسمية
                      </span>
                      <button
                        type="button"
                        data-testid="grayscale-print-toggle"
                        aria-pressed={grayscalePrint}
                        onClick={() => setGrayscalePrint(prev => !prev)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                          grayscalePrint
                            ? "border-slate-900 bg-slate-900 text-white"
                            : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {grayscalePrint ? "اقتصادي للطباعة (رمادي A4) ✓" : "اقتصادي للطباعة"}
                      </button>
                    </h2>
                    {hasNewerEditsAfterSave && (
                      <div
                        role="status"
                        data-testid="newer-edits-preserved-banner"
                        className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-950"
                      >
                        توجد تعديلات أو تغييرات سمة أحدث من آخر حفظ — محفوظة محليًا ولن تُستبدل، اضغط «حفظ سحابي» لتثبيتها.
                      </div>
                    )}
                    {/* v8.0-S3: 8 Canonical Visual Themes × 5 Layout Masters (L1..L5) Switcher */}
                    <div className="space-y-2.5 rounded-xl border border-teal-200/80 bg-teal-50/30 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-teal-950">
                          الهوية الموحدة (8 ثيمات × 5 تخطيطات L1–L5)
                        </span>
                        <span className="rounded bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-teal-800 border border-teal-200">
                          {activeLayoutMaster.code} · {activeLayoutMaster.safePrintableHeightMm}mm
                        </span>
                      </div>

                      <div
                        data-testid="studio-8-themes-switcher"
                        className="grid grid-cols-2 gap-1.5"
                        role="group"
                        aria-label="اختيار الثيم البصري من الثيمات الثمانية المعتمدة"
                      >
                        {CANONICAL_VISUAL_THEMES_8.map(vt => {
                          const selected = visualThemeId === vt.id;
                          return (
                            <button
                              key={vt.id}
                              type="button"
                              data-visual-theme-id={vt.id}
                              aria-pressed={selected}
                              onClick={() => {
                                setVisualThemeId(vt.id);
                                setThemeId(mapVisualThemeToOfficialA4Theme(vt.id));
                                announceStatus(`تم تطبيق الثيم ${vt.nameAr}`);
                              }}
                              className={`flex min-h-10 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-right text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                                selected
                                  ? "border-teal-800 bg-teal-800 text-white shadow-sm"
                                  : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/70"
                                style={{ backgroundColor: vt.palette.primary }}
                              />
                              <span className="truncate">{vt.nameAr}</span>
                            </button>
                          );
                        })}
                      </div>

                      {!visualThemeCompatibility.allowed && visualThemeCompatibility.reasonAr && (
                        <p
                          role="alert"
                          className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-950"
                        >
                          {visualThemeCompatibility.reasonAr}
                        </p>
                      )}

                      <div
                        data-testid="studio-5-layouts-switcher"
                        className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
                        role="group"
                        aria-label="اختيار تخطيط الصفحة من القوالب الخمسة"
                      >
                        {LAYOUT_MASTERS_5.map(lm => {
                          const selected = layoutId === lm.id;
                          return (
                            <button
                              key={lm.id}
                              type="button"
                              data-layout-master-id={lm.id}
                              aria-pressed={selected}
                              onClick={() => {
                                setLayoutId(lm.id);
                                announceStatus(`تم التبديل إلى تخطيط ${lm.nameAr}`);
                              }}
                              className={`flex min-h-10 items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-right text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                                selected
                                  ? "border-slate-900 bg-slate-900 text-white"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              <span className="inline-flex items-center gap-1.5 min-w-0">
                                <LayoutGrid className="h-3.5 w-3.5 shrink-0 opacity-75" aria-hidden="true" />
                                <span className="truncate">{lm.nameAr}</span>
                              </span>
                              <span className="shrink-0 font-mono text-[10px] opacity-80">{lm.code}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="group" aria-label="اختيار ثيم الورقة">
                      {OFFICIAL_A4_THEMES.map(t => {
                        const compat = evaluateFormThemeCompatibility(activeForm, t.id);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            aria-pressed={themeId === t.id}
                            onClick={() => {
                              setThemeId(t.id);
                              if (compat.guardedRefusal) {
                                announceStatus(compat.reasonAr ?? "الثيم المختار مقيد لهذا النموذج الرسمي");
                              }
                            }}
                            className={`flex min-h-11 items-center gap-2 rounded-xl border px-2.5 py-2 text-right text-[11px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                              themeId === t.id
                                ? "border-slate-900 bg-slate-900 text-white"
                                : compat.guardedRefusal
                                  ? "border-rose-200 bg-rose-50/60 text-rose-900 hover:bg-rose-100"
                                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            <span
                              className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/50"
                              style={{ backgroundColor: t.primary }}
                            />
                            <span className="truncate">{t.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-700">إدارة التعليم</span>
                        <input
                          id="field-education-department"
                          type="text"
                          value={educationDepartment}
                          onChange={e => setEducationDepartment(e.target.value)}
                          placeholder="أدخل إدارة التعليم (مثال: تعليم الرياض)"
                          className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-700">اسم المدرسة</span>
                        <input
                          id="field-school-name"
                          type="text"
                          value={schoolName}
                          onChange={e => setSchoolName(e.target.value)}
                          placeholder="أدخل اسم مدرستك الفعلي"
                          className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-700">التاريخ الهجري / الميلادي</span>
                        <input
                          id="field-hijri-date"
                          type="text"
                          value={hijriDate}
                          onChange={e => setHijriDate(e.target.value)}
                          placeholder="أدخل التاريخ الفعلي عند الإصدار"
                          className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-700">الفصل الدراسي</span>
                        <input
                          id="field-academic-term"
                          type="text"
                          value={academicTerm}
                          onChange={e => setAcademicTerm(e.target.value)}
                          placeholder="أدخل الفصل الدراسي الفعلي"
                          className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                        />
                      </label>
                    </div>

                    <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800">
                      <input
                        type="checkbox"
                        checked={showMinistryLogo}
                        onChange={e => setShowMinistryLogo(e.target.checked)}
                        className="h-4 w-4 accent-teal-700"
                      />
                      <span>إظهار شعار وزارة التعليم في الترويسة (عند التفويض المدرسي المعتمد فقط)</span>
                    </label>
                  </section>

                  {/* Metadata Fields */}
                  <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="text-sm font-extrabold text-slate-900">البيانات الأساسية للنموذج</h2>
                    <label className="block">
                      <span className="text-[11px] font-bold text-slate-700">عنوان الوثيقة الرسمي</span>
                      <input
                        id="field-custom-title"
                        type="text"
                        value={customTitle}
                        onChange={e => setCustomTitle(e.target.value)}
                        className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                      />
                    </label>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {activeForm.metaFields.map(field => (
                        <label key={field.key} className="block">
                          <span className="text-[11px] font-bold text-slate-700">{field.label}</span>
                          <input
                            id={`meta-${field.key}`}
                            type="text"
                            value={metaValues[field.key] ?? ""}
                            onChange={e =>
                              setMetaValues(prev => ({ ...prev, [field.key]: e.target.value }))
                            }
                            placeholder={field.placeholder}
                            className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                          />
                        </label>
                      ))}
                    </div>
                  </section>

                  {/* Framed Content Fields */}
                  <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="text-sm font-extrabold text-slate-900">محتوى وتفاصيل التقرير / السجل</h2>
                    {activeForm.contentFields.map(field => (
                      <label key={field.key} className="block">
                        <span className="text-[11px] font-bold text-slate-700">{field.label}</span>
                        <textarea
                          id={`content-${field.key}`}
                          rows={field.rows ?? 3}
                          value={contentValues[field.key] ?? ""}
                          onChange={e =>
                            setContentValues(prev => ({ ...prev, [field.key]: e.target.value }))
                          }
                          placeholder={field.placeholder}
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs leading-5 outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                        />
                      </label>
                    ))}
                  </section>

                  {/* Photos Upload (A22 MOE-RPT-02 + A39 Keyboard/Touch WCAG 2.2 AA — ZERO hidden inputs, ZERO hover-only controls!) */}
                  {activeForm.photoSlots > 0 && (
                    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                          <ImagePlus className="h-4 w-4 text-teal-700" />
                          الشواهد المصوّرة ({photos.length} / {activeForm.photoSlots})
                        </h2>
                        <div className="flex items-center gap-2">
                          <input
                            ref={photoInputRef}
                            id="official-form-photo-upload"
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            multiple
                            aria-label={`رفع صور شواهد للنموذج ${activeForm.title} (الحد الأقصى ${activeForm.photoSlots} صور)`}
                            onChange={handlePhotoUpload}
                            className="sr-only"
                          />
                          <button
                            type="button"
                            onClick={() => photoInputRef.current?.click()}
                            aria-controls="official-form-photo-upload"
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
                          >
                            <ImagePlus className="h-4 w-4" />
                            إضافة صور شواهد
                          </button>
                        </div>
                      </div>

                      {/* Slot Guide & MOE-RPT-02 Dual-Slot Transparency Notice (A22) */}
                      {photoSlotEvaluation && (
                        <div className="space-y-1.5">
                          {photoSlotEvaluation.requiresPreExportNotice && photoSlotEvaluation.noticeAr && (
                            <p
                              role="status"
                              className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-950"
                            >
                              {photoSlotEvaluation.noticeAr}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-1.5">
                            {photoSlotEvaluation.slotAssignments.map(slot => (
                              <span
                                key={slot.slotIndex}
                                className={`rounded-lg border px-2 py-1 text-[10px] font-bold ${
                                  slot.filled
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                    : "border-slate-200 bg-slate-50 text-slate-600"
                                }`}
                              >
                                خانة {slot.slotIndex}: {slot.labelAr}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {lastDeletedPhoto && (
                        <div
                          role="status"
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950"
                        >
                          <span>تم حذف الصورة «{lastDeletedPhoto.photo.caption}»</span>
                          <button
                            type="button"
                            onClick={handleUndoDeletePhoto}
                            className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-amber-700 px-3 py-1 text-xs font-bold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                          >
                            <Undo2 className="h-3.5 w-3.5" />
                            تراجع عن الحذف
                          </button>
                        </div>
                      )}

                      {photos.length > 0 && (
                        <div className="space-y-2">
                          {photos.map((photo, idx) => (
                            <div
                              key={photo.id}
                              className="flex items-center gap-2 rounded-xl border border-slate-200 p-2"
                            >
                              <img
                                src={photo.dataUrl}
                                alt={photo.caption || `شاهد رقم ${idx + 1}`}
                                className="h-12 w-16 rounded border border-slate-200 bg-white object-contain"
                              />
                              <input
                                type="text"
                                aria-label={`وصف الصورة رقم ${idx + 1}`}
                                value={photo.caption}
                                onChange={e =>
                                  setPhotos(prev =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, caption: e.target.value } : item,
                                    ),
                                  )
                                }
                                placeholder={`وصف الشاهد رقم ${idx + 1}`}
                                className="min-h-11 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                              />
                              <button
                                type="button"
                                aria-label={`حذف الصورة رقم ${idx + 1}`}
                                onClick={() => handleDeletePhoto(idx)}
                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}

                  {/* Inline QR & Ordered Signers (ALL 2 or 3 signatories preserved!) */}
                  <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                      <QrCode className="h-4 w-4 text-teal-700" />
                      رمز QR المرفق والتواقيع الرسمية ({signers.length})
                    </h2>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-700">
                          رابط الشاهد (Drive / OneDrive / SERS)
                        </span>
                        <input
                          id="field-qr-url"
                          type="url"
                          dir="ltr"
                          value={qrUrl}
                          onChange={e => setQrUrl(e.target.value)}
                          placeholder="https://drive.google.com/..."
                          className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] font-bold text-slate-700">وصف رمز QR</span>
                        <input
                          id="field-qr-label"
                          type="text"
                          value={qrLabel}
                          onChange={e => setQrLabel(e.target.value)}
                          className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500"
                        />
                      </label>
                    </div>

                    <div className="space-y-2 border-t border-slate-100 pt-2">
                      <span className="text-[11px] font-bold text-slate-700">
                        خانات التوقيع والاعتماد (تُحفظ جميعها بالترتيب في السحابة والطباعة و Word):
                      </span>
                      {signers.map((signer, idx) => (
                        <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            id={`signer-role-${idx + 1}`}
                            type="text"
                            aria-label={`صفة الموقع رقم ${idx + 1}`}
                            value={signer.roleTitle}
                            onChange={e =>
                              setSigners(prev =>
                                prev.map((s, i) => (i === idx ? { ...s, roleTitle: e.target.value } : s)),
                              )
                            }
                            placeholder="الصفة (معد التقرير / رائد النشاط / مدير المدرسة)"
                            className="min-h-11 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                          />
                          <input
                            id={`signer-name-${idx + 1}`}
                            type="text"
                            aria-label={`اسم الموقع رقم ${idx + 1}`}
                            value={signer.name}
                            onChange={e =>
                              setSigners(prev =>
                                prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)),
                              )
                            }
                            placeholder="الاسم الثلاثي"
                            className="min-h-11 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:border-teal-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                          />
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* v8.0-S3: Confidential «سري» (M-12) & 4-Clause Photography Consent (PDPL) */}
                  <section
                    data-testid="studio-privacy-consent-section"
                    className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                  >
                    <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                      <Lock className="h-4 w-4 text-rose-700" aria-hidden="true" />
                      الخصوصية والسرية وإقرار التصوير (PDPL / M-12)
                    </h2>

                    <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/60 px-3 py-2.5 text-xs font-bold text-rose-950">
                      <input
                        type="checkbox"
                        data-testid="studio-confidential-toggle"
                        checked={confidentialPolicy.required}
                        disabled={Boolean(activeSmartDoc?.confidentialDefault)}
                        onChange={e => setIsConfidential(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-rose-700"
                      />
                      <span>
                        تفعيل تصنيف «سري» والعلامة المائية الحمراء المائلة (#B91C1C)
                        {confidentialPolicy.reasonAr && (
                          <span className="mt-0.5 block text-[11px] font-normal text-rose-900/90">
                            {confidentialPolicy.reasonAr}
                          </span>
                        )}
                      </span>
                    </label>

                    <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl border border-teal-200 bg-teal-50/50 px-3 py-2.5 text-xs font-bold text-teal-950">
                      <input
                        type="checkbox"
                        data-testid="studio-photo-consent-toggle"
                        checked={includePhotoConsent4Clauses}
                        onChange={e => setIncludePhotoConsent4Clauses(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-teal-700"
                      />
                      <span className="flex-1">
                        <span className="inline-flex items-center gap-1">
                          <Camera className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                          تضمين إقرار موافقة ولي الأمر على التصوير والنشر (4 بنود PDPL دون رقم هوية)
                        </span>
                      </span>
                    </label>

                    {includePhotoConsent4Clauses && (
                      <ol
                        data-testid="studio-photo-consent-clauses"
                        className="space-y-1.5 rounded-xl border border-teal-100 bg-slate-50 p-3 text-[11px] leading-5 text-slate-700"
                      >
                        {PHOTO_CONSENT_4_CLAUSES_STRUCTURED.map(clause => (
                          <li key={clause.id}>
                            <strong className="text-teal-900">
                              {clause.order}. {clause.titleAr}:
                            </strong>{" "}
                            {clause.textAr}
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>

                  {/* v8.0-S3: Named Drafts & Auto-Generated Table of Contents (فهرس تلقائي) */}
                  <section
                    data-testid="studio-drafts-toc-section"
                    className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                  >
                    <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                      <ListOrdered className="h-4 w-4 text-teal-700" aria-hidden="true" />
                      المسودات المسمّاة والفهرس التلقائي (فهرس تلقائي)
                    </h2>

                    <div className="space-y-2">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          aria-label="اسم المسودة المسمّاة"
                          value={namedDraftInput}
                          onChange={e => setNamedDraftInput(e.target.value)}
                          placeholder="اسم المسودة (مثال: نسخة الفصل الأول قبل الاعتماد)"
                          className="min-h-11 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-teal-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                        />
                        <button
                          type="button"
                          data-testid="studio-save-named-draft-btn"
                          onClick={handleSaveNamedDraft}
                          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                        >
                          <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
                          حفظ مسودة مسمّاة
                        </button>
                      </div>

                      {activeFormNamedDrafts.length > 0 && (
                        <ul className="space-y-1.5" aria-label="قائمة المسودات المسمّاة المحفوظة">
                          {activeFormNamedDrafts.map(draft => (
                            <li
                              key={draft.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-bold text-slate-900">{draft.name}</p>
                                <p className="text-[10px] text-slate-500">
                                  {draft.formCode} · {new Date(draft.updatedAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleRestoreNamedDraft(draft)}
                                  className="min-h-9 rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-[11px] font-bold text-teal-900 hover:bg-teal-50"
                                >
                                  استعادة
                                </button>
                                <button
                                  type="button"
                                  aria-label={`حذف المسودة ${draft.name}`}
                                  onClick={() => handleDeleteNamedDraft(draft.id)}
                                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="border-t border-slate-100 pt-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-slate-800">
                          فهرس تلقائي لمحتويات الوثيقة ({autoTocEntries.length} بنود)
                        </span>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-teal-900">
                          <input
                            type="checkbox"
                            checked={showAutoTocInPreview}
                            onChange={e => setShowAutoTocInPreview(e.target.checked)}
                            className="h-4 w-4 accent-teal-700"
                          />
                          <span>إظهار الفهرس بالمعاينة</span>
                        </label>
                      </div>
                      <ol
                        data-testid="studio-auto-toc-list"
                        className="space-y-1 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-[11px]"
                      >
                        {autoTocEntries.map(entry => (
                          <li
                            key={entry.id}
                            className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-white"
                          >
                            <span className="truncate font-semibold text-slate-800">
                              {entry.index}. {entry.titleAr}
                            </span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                entry.filled
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-slate-200 text-slate-600"
                              }`}
                            >
                              {entry.filled ? "مكتمل" : "فارغ"}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  </section>

                  {/* v8.0-S3: Luxury School Letterhead + Transparent Stamp + Signature Pad (M-01) */}
                  <LetterheadStampPad
                    compact
                    organizationId={activeOrgId}
                    titleAr="مصمم الكليشة والختم الشفاف ولوحة التوقيع"
                    value={{
                      letterhead: {
                        ministryHeader: "المملكة العربية السعودية — وزارة التعليم",
                        educationRegion: educationDepartment,
                        schoolName,
                        schoolCode: brandingAssets?.letterhead.schoolCode ?? "",
                        showMinistryLogo,
                      },
                      transparentStampDataUrl: brandingAssets?.transparentStampDataUrl,
                      signatureDataUrl: brandingAssets?.signatureDataUrl,
                    }}
                    onChange={next => {
                      setBrandingAssets(next);
                      if (next.letterhead.educationRegion.trim() && !educationDepartment.trim()) {
                        setEducationDepartment(next.letterhead.educationRegion.trim());
                      }
                      if (next.letterhead.schoolName.trim() && !schoolName.trim()) {
                        setSchoolName(next.letterhead.schoolName.trim());
                      }
                    }}
                  />
                </div>

                {/* Left Column: Live Scaled A4 Preview */}
                <div className={`xl:col-span-7 ${mobileTab === "editor" ? "hidden xl:block" : ""}`}>
                  <div className="sticky top-4 rounded-2xl border border-slate-200 bg-slate-200/80 p-3 shadow-inner">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                      <span className="text-xs font-bold text-slate-800">
                        معاينة حية لورقة A4 الرسمية · {activeVisualTheme.nameAr} ({activeLayoutMaster.code})
                      </span>
                      <div className="flex items-center gap-1.5">
                        <div className="flex items-center rounded-lg border border-slate-300 bg-white p-0.5 text-[11px] font-bold text-slate-700">
                          <button
                            type="button"
                            onClick={zoomOut}
                            aria-label="تصغير المعاينة"
                            className="flex h-9 w-9 items-center justify-center rounded hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            <ZoomOut className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={resetZoom}
                            aria-label="إعادة ضبط التكبير"
                            className="min-h-9 px-2 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            {zoomLevel}%
                          </button>
                          <button
                            type="button"
                            onClick={zoomIn}
                            aria-label="تكبير المعاينة"
                            className="flex h-9 w-9 items-center justify-center rounded hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                          >
                            <ZoomIn className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={handlePrintPdf}
                          disabled={demoMode || Boolean(themeCompatibility?.guardedRefusal) || !truthSlotScan.valid}
                          className="min-h-10 rounded-lg bg-teal-700 px-3 py-1 text-[11px] font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50"
                        >
                          طباعة / PDF
                        </button>
                      </div>
                    </div>
                    <div
                      ref={previewContainerRef}
                      className="overflow-auto rounded-xl"
                      style={{ padding: "8px 4px", minHeight: "200px" }}
                    >
                      <div
                        style={{
                          width: `${wrapperWidth}px`,
                          height: `${wrapperHeight}px`,
                          margin: "0 auto",
                          position: "relative",
                          overflow: "hidden",
                        }}
                      >
                        <div
                          className={activeLayoutMaster.cssClass}
                          style={{
                            ...(activeVisualThemeVars as Record<string, string>),
                            width: "794px",
                            transformOrigin: "top right",
                            transform: `scale(${previewScale})`,
                            transition: "transform 0.15s ease-out",
                            position: "relative",
                          }}
                        >
                          <div ref={previewPageRef} className="relative">
                            {/* M-12 Confidential Diagonal Red Watermark («سري») */}
                            {confidentialPolicy.required && (
                              <div
                                aria-hidden="true"
                                data-testid="studio-confidential-watermark"
                                className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center overflow-hidden select-none"
                              >
                                <span
                                  style={{
                                    color: confidentialPolicy.colorHex,
                                    opacity: confidentialPolicy.opacity,
                                    transform: `rotate(${confidentialPolicy.angleDeg}deg)`,
                                    fontSize: "132px",
                                    fontWeight: 900,
                                    letterSpacing: "0.08em",
                                    fontFamily: "'Tajawal', 'Cairo', sans-serif",
                                  }}
                                >
                                  {confidentialPolicy.watermarkText}
                                </span>
                              </div>
                            )}

                            {/* Optional Auto-TOC Preview Strip */}
                            {showAutoTocInPreview && autoTocEntries.length > 0 && (
                              <div className="mb-2 rounded-lg border border-teal-200 bg-white px-4 py-2.5 text-right text-[11px] shadow-sm">
                                <p className="font-extrabold text-teal-900">فهرس تلقائي لمحتويات الوثيقة</p>
                                <ol className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-slate-700">
                                  {autoTocEntries.map(entry => (
                                    <li key={entry.id} className="truncate">
                                      {entry.index}. {entry.titleAr}
                                    </li>
                                  ))}
                                </ol>
                              </div>
                            )}

                            {documentData && <OfficialA4Document data={documentData} />}

                            {/* 4-Clause PDPL Photography Consent Preview Box */}
                            {includePhotoConsent4Clauses && (
                              <section
                                data-testid="studio-photo-consent-preview"
                                className="mt-3 rounded-lg border border-teal-300 bg-white px-5 py-3.5 text-right text-[11px] leading-6 text-slate-800 shadow-sm"
                              >
                                <h3 className="font-black text-teal-900">
                                  إقرار موافقة ولي الأمر على التصوير والنشر التربوي (4 بنود PDPL — دون رقم هوية)
                                </h3>
                                <ol className="mt-1.5 space-y-1">
                                  {PHOTO_CONSENT_4_CLAUSES_STRUCTURED.map(clause => (
                                    <li key={clause.id}>
                                      <strong>{clause.order}. {clause.titleAr}:</strong> {clause.textAr}
                                    </li>
                                  ))}
                                </ol>
                              </section>
                            )}

                            {/* Floating Transparent School Stamp & Digital Signature */}
                            {(brandingAssets?.transparentStampDataUrl || brandingAssets?.signatureDataUrl) && (
                              <div
                                data-testid="studio-branding-overlay"
                                className="pointer-events-none absolute bottom-6 left-8 z-20 flex items-end gap-4"
                              >
                                {brandingAssets?.signatureDataUrl && (
                                  <img
                                    src={brandingAssets.signatureDataUrl}
                                    alt="التوقيع الرقمي الشفاف"
                                    className="h-14 max-w-[140px] object-contain"
                                  />
                                )}
                                {brandingAssets?.transparentStampDataUrl && (
                                  <img
                                    src={brandingAssets.transparentStampDataUrl}
                                    alt="الختم المدرسي الشفاف"
                                    className="h-20 w-20 object-contain opacity-90"
                                  />
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

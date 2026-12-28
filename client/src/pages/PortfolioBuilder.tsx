import { privateLocalStorage as localStorage } from "@/lib/private-browser-storage";
/**
 * ملف الإنجاز المهني التفاعلي - SERS
 * يتيح للمعلم بناء ملف إنجاز رقمي شامل مع:
 * - تعبئة بالذكاء الاصطناعي
 * - معاينة حية بتصميم احترافي
 * - تصدير PDF
 * - 6 ثيمات/قوالب مختلفة
 */
import { useState, useCallback, useMemo, useEffect } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowLeft, User, GraduationCap, Award, Briefcase,
  Target, Plus, Trash2, Save, Eye,
  Sparkles, FolderOpen, ChevronDown, ChevronLeft, Loader2,
  FileDown, Printer, Maximize2, Minimize2, Building2, Star, ZoomIn, ZoomOut, RotateCcw, ScanSearch, CircleCheck, CircleAlert, Link2, FileText, Cloud, HardDrive, ExternalLink, UploadCloud,
  QrCode, LockKeyhole, Globe, ShieldCheck, ListOrdered, Copy, Check, KeyRound
} from "lucide-react";
import QRCode from "qrcode";
import AppSidebar from "@/components/AppSidebar";
import PortfolioReferencePanel from "@/components/PortfolioReferencePanel";
import { UpgradeOrderCustomerPanel } from "@/components/UpgradeOrderCustomerPanel";
import type { PortfolioEntry } from "@shared/portfolio-projection";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { safeExternalHttpUrl } from "@/lib/safe-url";
import { LegacyUploadNotice, LEGACY_UPLOAD_MESSAGE } from "@/components/LegacyUploadNotice";
import { aiFailureMessage } from "@/lib/ai-feedback";
import TemplateSelector, { THEMES, type ThemeConfig } from "@/components/TemplateSelector";
import { exportToPDF, printElement } from "@/lib/pdf-export";
import { usePreviewScale } from "@/hooks/usePreviewScale";

const A4_WIDTH_PX = 793.7;

// ═══════════════════════════════════════════════════════════════
// Types
// ═══════════════════════════════════════════════════════════════

interface PersonalInfo {
  fullName: string; jobTitle: string; school: string; department: string;
  qualification: string; experience: string; email: string; phone: string;
}

interface Certificate {
  id: string; title: string; issuer: string; date: string; hours: string;
  type: "training" | "academic" | "professional";
}

interface Achievement {
  id: string; title: string; description: string; date: string;
  category: "award" | "initiative" | "project" | "community";
}

interface Activity {
  id: string; title: string; description: string; date: string;
  type: "school" | "department" | "ministry" | "external";
}

interface PortfolioEvidence {
  id: string;
  title: string;
  description: string;
  url: string;
  fileName: string;
  mimeType: string;
}

interface PortfolioData {
  personalInfo: PersonalInfo; certificates: Certificate[];
  achievements: Achievement[]; activities: Activity[];
  evidences: PortfolioEvidence[]; goals: string[]; notes: string;
}

export interface PortfolioReadinessCheck {
  id: string;
  tab: TabId;
  label: string;
  recommendation: string;
  complete: boolean;
  weight: number;
}

type TabId = "personal" | "certificates" | "achievements" | "activities" | "evidences" | "goals" | "cloud" | "preview";

export function calculatePortfolioReadiness(data: PortfolioData) {
  const personalFilled = Object.values(data.personalInfo).filter((value) => value.trim()).length;
  const checks: PortfolioReadinessCheck[] = [
    { id: "personal", tab: "personal", label: "البيانات المهنية", recommendation: "أكمل ستة حقول شخصية ومهنية على الأقل لتمثيل صاحب الملف بوضوح.", complete: personalFilled >= 6, weight: 15 },
    { id: "certificates", tab: "certificates", label: "الدورات والشهادات", recommendation: "أضف دورة أو شهادة موثقة باسمها وجهتها وتاريخها.", complete: data.certificates.some((item) => item.title.trim() && item.issuer.trim() && item.date.trim()), weight: 15 },
    { id: "achievements", tab: "achievements", label: "الإنجازات والجوائز", recommendation: "أضف إنجازاً موثقاً بوصف يوضح أثره المهني.", complete: data.achievements.some((item) => item.title.trim() && item.description.trim().length >= 40), weight: 15 },
    { id: "activities", tab: "activities", label: "الأنشطة والمبادرات", recommendation: "أضف نشاطاً أو مبادرة مع وصف واضح لمشاركتك ونتيجتها.", complete: data.activities.some((item) => item.title.trim() && item.description.trim().length >= 40), weight: 15 },
    { id: "evidences", tab: "evidences", label: "الشواهد والمرفقات", recommendation: "أضف شاهداً واحداً على الأقل مع رابط أو ملف موثق يدعم إنجازاتك.", complete: data.evidences.some((item) => item.title.trim() && item.url.trim()), weight: 10 },
    { id: "goals", tab: "goals", label: "الأهداف المهنية", recommendation: "أضف هدفين مهنيين محددين قابلين للمتابعة.", complete: data.goals.filter((goal) => goal.trim().length >= 10).length >= 2, weight: 15 },
    { id: "notes", tab: "goals", label: "الانعكاس المهني", recommendation: "أضف ملخصاً أو ملاحظات مهنية لا تقل عن 80 حرفاً لتعزيز سياق الملف.", complete: data.notes.trim().length >= 80, weight: 15 },
  ];
  return { score: checks.reduce((total, check) => total + (check.complete ? check.weight : 0), 0), checks, completed: checks.filter((check) => check.complete).length };
}

const TABS: { id: TabId; label: string; icon: React.ComponentType<any> }[] = [
  { id: "personal", label: "البيانات الشخصية", icon: User },
  { id: "certificates", label: "الدورات والشهادات", icon: GraduationCap },
  { id: "achievements", label: "الإنجازات والجوائز", icon: Award },
  { id: "activities", label: "الأنشطة والمبادرات", icon: Target },
  { id: "evidences", label: "الشواهد والمرفقات", icon: FolderOpen },
  { id: "goals", label: "الأهداف المهنية", icon: Sparkles },
  { id: "cloud", label: "المزامنة والنسخ السحابي", icon: Cloud },
  { id: "preview", label: "المعاينة والتصدير", icon: Eye },
];

const CERT_TYPES = [
  { value: "training", label: "تدريبية", color: "#0d9488" },
  { value: "academic", label: "أكاديمية", color: "#7c3aed" },
  { value: "professional", label: "مهنية", color: "#ea580c" },
];

const ACHIEVEMENT_CATS = [
  { value: "award", label: "جائزة", color: "#eab308" },
  { value: "initiative", label: "مبادرة", color: "#0d9488" },
  { value: "project", label: "مشروع", color: "#3b82f6" },
  { value: "community", label: "مجتمعي", color: "#ec4899" },
];

const ACTIVITY_TYPES = [
  { value: "school", label: "مدرسي" },
  { value: "department", label: "إداري" },
  { value: "ministry", label: "وزاري" },
  { value: "external", label: "خارجي" },
];

function genId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
const STORAGE_KEY = "sers-portfolio-data";
const LINKED_WORK_STORAGE_KEY = "sers-portfolio-linked-work-id";
const SYNCED_EVIDENCE_STORAGE_KEY = "sers-portfolio-synced-assets";

type SyncedEvidenceRecord = { assetId: number; url: string };

function loadSyncedEvidenceAssets(): Record<string, SyncedEvidenceRecord> {
  try {
    if (!localStorage.activeScope) return {};
    const raw = localStorage.getItem(SYNCED_EVIDENCE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const cleaned: Record<string, SyncedEvidenceRecord> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (
        value &&
        typeof value === "object" &&
        typeof (value as SyncedEvidenceRecord).assetId === "number" &&
        typeof (value as SyncedEvidenceRecord).url === "string"
      ) {
        cleaned[key] = {
          assetId: (value as SyncedEvidenceRecord).assetId,
          url: (value as SyncedEvidenceRecord).url,
        };
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function saveSyncedEvidenceAssets(records: Record<string, SyncedEvidenceRecord>) {
  try {
    if (!localStorage.activeScope) return;
    localStorage.setItem(SYNCED_EVIDENCE_STORAGE_KEY, JSON.stringify(records));
  } catch {}
}

function loadPortfolio(): PortfolioData {
  try {
    if (!localStorage.activeScope) throw new Error("locked");
    const s = localStorage.getItem(STORAGE_KEY);
    if (s) {
      const parsed = JSON.parse(s);
      return { ...parsed, evidences: parsed.evidences ?? [] };
    }
  } catch {}
  return {
    personalInfo: { fullName: "", jobTitle: "", school: "", department: "", qualification: "", experience: "", email: "", phone: "" },
    certificates: [], achievements: [], activities: [], evidences: [], goals: [""], notes: "",
  };
}
function savePortfolioToStorage(data: PortfolioData) {
  try {
    if (!localStorage.activeScope) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {}
}

function loadLinkedWorkId(): number | null {
  try {
    if (typeof window !== "undefined") {
      const param = new URLSearchParams(window.location.search).get("workId");
      if (param && /^\d+$/.test(param)) return Number(param);
    }
    if (!localStorage.activeScope) return null;
    const raw = localStorage.getItem(LINKED_WORK_STORAGE_KEY);
    if (raw && /^\d+$/.test(raw)) return Number(raw);
  } catch {}
  return null;
}

function saveLinkedWorkId(workId: number | null) {
  try {
    if (!localStorage.activeScope) return;
    if (workId) localStorage.setItem(LINKED_WORK_STORAGE_KEY, String(workId));
    else localStorage.removeItem(LINKED_WORK_STORAGE_KEY);
  } catch {}
}

// ═══════════════════════════════════════════════════════════════
// Per-Criterion Scannable QR Helper
// ═══════════════════════════════════════════════════════════════

type PortfolioAccessMode = "public_summary" | "pin_protected";

export interface PortfolioSharePreflightEntry {
  id: string;
  sectionTitle?: string;
  kind: "work" | "asset";
  refId: number;
  note?: string;
  title?: string;
  expired?: boolean;
  inaccessible?: boolean;
  missingSource?: boolean;
}

export interface PortfolioSharePreflightResult {
  readyToShare: boolean;
  blockingIssues: string[];
  warnings: string[];
  unavailableItemIds: string[];
  duplicateItemIds: string[];
  remediationChoices: Array<"repair" | "omit_unavailable" | "save_draft_only">;
}

export interface IndependentCriterionShareGrant {
  grantId?: number;
  criterionId: string;
  token: string;
  url: string;
  recipientLabel: string;
  revoked?: boolean;
}

/**
 * Resolves the canonical public origin for QR/share URLs (X007 + F09).
 * Never emits localhost / 127.0.0.1 / .local in production/canonical QR URLs;
 * uses configured `VITE_APP_PUBLIC_ORIGIN` or canonical `https://sers.edu.sa`.
 */
export function resolveCanonicalShareOrigin(
  configuredOrigin?: string | null,
  fallbackWindowOrigin?: string | null,
): string {
  const candidates = [
    configuredOrigin,
    typeof import.meta !== "undefined"
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_APP_PUBLIC_ORIGIN
      : undefined,
    fallbackWindowOrigin,
  ];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "string") continue;
    try {
      const parsed = new URL(candidate.trim());
      const host = parsed.hostname.toLowerCase();
      if (
        parsed.protocol === "https:" &&
        host !== "localhost" &&
        host !== "127.0.0.1" &&
        host !== "[::1]" &&
        !host.endsWith(".local")
      ) {
        return parsed.origin;
      }
    } catch {
      continue;
    }
  }
  return "https://sers.edu.sa";
}

/**
 * Resolves a verified public `/output/<token>` URL for QR badges (A21 + F09 + X007).
 * - Supports authorized supervisor read-only query `?mode=supervisor` on `/output/<token>`.
 * - NEVER emits `/portfolio` editor URLs, plain HTTP, credentials, arbitrary query params,
 *   `#fragment` hacks, or `localhost`/`127.0.0.1`/`.local` URLs.
 */
export function resolvePortfolioQrUrl(generatedShareUrl: string | null | undefined): string | null {
  if (!generatedShareUrl || typeof generatedShareUrl !== "string") return null;
  const trimmed = generatedShareUrl.trim();
  if (!trimmed) return null;
  if (trimmed.includes("/portfolio")) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password || parsed.hash) return null;
    if (parsed.search && parsed.search !== "?mode=supervisor") return null;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".local")) {
      return null;
    }
    if (!/^\/output\/[A-Za-z0-9_-]{16,128}$/.test(parsed.pathname)) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Resolves an INDEPENDENT revocable grant URL for a specific criterion/scope (F09 + V13).
 * Never derives criterion URLs by appending `#criterion-...` to one shared token!
 */
export function resolveIndependentCriterionQrUrl(
  criterionId: string,
  grantsByCriterion: Readonly<Record<string, IndependentCriterionShareGrant | undefined>>,
): string | null {
  const grant = grantsByCriterion[criterionId];
  if (!grant || grant.revoked) return null;
  return resolvePortfolioQrUrl(grant.url);
}

/**
 * Preflight recipient verification before creating an immutable portfolio share grant (A21).
 * Enforces explicit recipient + explicit item selection (zero silent `slice(0, 3)`).
 */
export function evaluatePortfolioSharePreflight(input: {
  recipientLabel: string;
  entries: PortfolioSharePreflightEntry[];
  selectedItemIds: string[];
  hasFrozenVersion: boolean;
  destinationRightsConfirmed: boolean;
}): PortfolioSharePreflightResult {
  const blockingIssues: string[] = [];
  const warnings: string[] = [];
  const unavailableItemIds: string[] = [];
  const duplicateItemIds: string[] = [];

  if (!input.recipientLabel.trim()) {
    blockingIssues.push("حدّد اسم أو صفة المستلم صراحةً قبل إنشاء رابط المشاركة.");
  }
  if (!input.hasFrozenVersion) {
    blockingIssues.push("ثبّت نسخة معتمدة/مجمدة من ملف الإنجاز في السحابة قبل المشاركة.");
  }
  if (input.selectedItemIds.length === 0) {
    blockingIssues.push("اختر بندًا واحدًا على الأقل صراحةً للمشاركة (لا يختار النظام بنودًا تلقائيًا).");
  }
  if (!input.destinationRightsConfirmed) {
    blockingIssues.push("أكّد صلاحية المستلم والغرض من المشاركة قبل توليد الرابط.");
  }

  const entryById = new Map(input.entries.map(e => [e.id, e]));
  const seenRefs = new Set<string>();

  for (const id of input.selectedItemIds) {
    const entry = entryById.get(id);
    if (!entry) {
      unavailableItemIds.push(id);
      blockingIssues.push(`البند المحدد (${id}) لم يعد موجودًا في المسودة الحالية.`);
      continue;
    }
    if (entry.missingSource) {
      unavailableItemIds.push(id);
      blockingIssues.push(`المصدر الأصلي مفقود للبند (${entry.title || entry.sectionTitle || id}).`);
    }
    if (entry.expired || entry.inaccessible) {
      unavailableItemIds.push(id);
      blockingIssues.push(`المرفق منتهي الصلاحية أو غير قابل للوصول للبند (${entry.title || entry.sectionTitle || id}).`);
    }
    if (!entry.sectionTitle?.trim()) {
      warnings.push(`البند (${id}) يفتقر إلى عنوان معيار واضح.`);
    }
    const refKey = `${entry.kind}:${entry.refId}`;
    if (seenRefs.has(refKey)) {
      duplicateItemIds.push(id);
      warnings.push(`يوجد تمثيل مكرر للمرجع نفسه (${entry.title || entry.sectionTitle || refKey}).`);
    }
    seenRefs.add(refKey);
  }

  return {
    readyToShare: blockingIssues.length === 0,
    blockingIssues,
    warnings,
    unavailableItemIds,
    duplicateItemIds,
    remediationChoices: ["repair", "omit_unavailable", "save_draft_only"],
  };
}

function CriterionQrBadge({ url, label, borderColor }: { url: string | null; label: string; borderColor: string }) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    if (!url) {
      setQrDataUrl("");
      return;
    }
    void QRCode.toDataURL(url, {
      width: 140,
      margin: 1,
      errorCorrectionLevel: "M",
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#ffffff",
        border: `1px solid ${borderColor}`,
        borderRadius: "8px",
        padding: "4px",
        minWidth: "66px",
        flexShrink: 0,
      }}
      title={url ?? "أنشئ رابط مشاركة معتمدًا لتفعيل رمز QR"}
    >
      {qrDataUrl ? (
        <img
          src={qrDataUrl}
          alt={`رمز QR — ${label}`}
          style={{ width: "54px", height: "54px", display: "block", borderRadius: "4px" }}
        />
      ) : (
        <div style={{ width: "54px", height: "54px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "8px", color: "#64748b", textAlign: "center", padding: "2px" }}>
          بدون رابط معتمد
        </div>
      )}
      <span style={{ fontSize: "8px", fontWeight: 700, color: "#334155", marginTop: "2px", textAlign: "center", lineHeight: 1.2 }}>
        {label}
      </span>
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          dir="ltr"
          data-testid="criterion-qr-link"
          style={{
            fontSize: "7px",
            color: "#0f766e",
            textDecoration: "underline",
            marginTop: "2px",
            maxWidth: "110px",
            overflowWrap: "anywhere",
            textAlign: "center",
          }}
        >
          {url}
        </a>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// Portfolio Preview Component
// ═══════════════════════════════════════════════════════════════

function PortfolioPreview({
  data,
  theme,
  fontFamily,
  shareReferenceBaseUrl,
  criterionShareGrants = {},
  accessMode,
  supervisorReadOnly,
}: {
  data: PortfolioData;
  theme: ThemeConfig;
  fontFamily: string;
  shareReferenceBaseUrl: string | null;
  criterionShareGrants?: Record<string, IndependentCriterionShareGrant>;
  accessMode: PortfolioAccessMode;
  supervisorReadOnly: boolean;
}) {
  const p = data.personalInfo;
  const nonEmptyGoals = data.goals.filter((g) => g.trim());

  const criterionQrUrl = useCallback(
    (criterionId: string): string | null => {
      // Strictly use independent per-criterion revocable grant token (F09 + V13); never `#criterion` fragment on one shared grant!
      const independent = resolveIndependentCriterionQrUrl(criterionId, criterionShareGrants);
      if (independent) return independent;
      return null;
    },
    [criterionShareGrants],
  );

  const tocItems = useMemo(() => {
    const items: { id: string; title: string; countLabel: string }[] = [
      {
        id: "personal",
        title: "البيانات الشخصية والهوية المهنية",
        countLabel: `${Object.values(p).filter((v) => v.trim()).length} / 8 حقول`,
      },
    ];
    if (data.certificates.length > 0) {
      items.push({
        id: "certificates",
        title: "الدورات التدريبية والشهادات",
        countLabel: `${data.certificates.length} شهادة`,
      });
    }
    if (data.achievements.length > 0) {
      items.push({
        id: "achievements",
        title: "الإنجازات والجوائز المهنية",
        countLabel: `${data.achievements.length} إنجاز`,
      });
    }
    if (data.activities.length > 0) {
      items.push({
        id: "activities",
        title: "الأنشطة والمبادرات",
        countLabel: `${data.activities.length} نشاط`,
      });
    }
    if (data.evidences.length > 0) {
      items.push({
        id: "evidences",
        title: "الشواهد والمرفقات الموثقة",
        countLabel: `${data.evidences.length} شاهد`,
      });
    }
    if (nonEmptyGoals.length > 0 || data.notes.trim()) {
      items.push({
        id: "goals",
        title: "الأهداف المهنية والانعكاس التطويري",
        countLabel: `${nonEmptyGoals.length} هدف`,
      });
    }
    return items;
  }, [data.achievements.length, data.activities.length, data.certificates.length, data.evidences.length, data.notes, nonEmptyGoals.length, p]);

  const handleTocClick = (event: React.MouseEvent<HTMLAnchorElement>, criterionId: string) => {
    const target = document.getElementById(`criterion-${criterionId}`);
    if (target) {
      event.preventDefault();
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div style={{ width: "210mm", minHeight: "297mm", fontFamily: `'${fontFamily}', sans-serif`, direction: "rtl", background: "#fff" }}>
      {/* Cover Page */}
      <div style={{ width: "210mm", height: "297mm", background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", color: theme.headerText, padding: "40px", textAlign: "center", pageBreakAfter: "always" }}>
        {supervisorReadOnly && (
          <div style={{ marginBottom: "18px", padding: "6px 16px", borderRadius: "999px", backgroundColor: "rgba(255,255,255,0.2)", border: "1px solid rgba(255,255,255,0.35)", fontSize: "11px", fontWeight: 700 }}>
            وضع عرض مشرف دعم التميز (للقراءة فقط)
          </div>
        )}
        <div style={{ width: "100px", height: "100px", borderRadius: "50%", backgroundColor: "rgba(255,255,255,0.15)", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: "24px" }}>
          <span style={{ fontSize: "40px", fontWeight: "800" }}>{p.fullName ? p.fullName.charAt(0) : "م"}</span>
        </div>
        <div style={{ width: "60px", height: "3px", backgroundColor: "rgba(255,255,255,0.3)", margin: "12px auto" }} />
        <h1 style={{ fontSize: "32px", fontWeight: "900", margin: "12px 0", fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>ملف الإنجاز المهني</h1>
        <p style={{ fontSize: "14px", opacity: 0.8, marginBottom: "24px" }}>Professional Portfolio</p>
        <div style={{ width: "60px", height: "3px", backgroundColor: "rgba(255,255,255,0.3)", margin: "12px auto" }} />
        <h2 style={{ fontSize: "24px", fontWeight: "700", marginTop: "16px" }}>{p.fullName || "الاسم الكامل"}</h2>
        <p style={{ fontSize: "14px", opacity: 0.8, marginTop: "8px" }}>{p.jobTitle || "المسمى الوظيفي"}</p>
        {p.school && <p style={{ fontSize: "12px", opacity: 0.6, marginTop: "4px" }}>{p.school}</p>}
        <div style={{ marginTop: "24px", display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "8px", fontSize: "10px" }}>
          <span style={{ padding: "4px 12px", borderRadius: "999px", backgroundColor: "rgba(255,255,255,0.16)", fontWeight: 700 }}>
            {accessMode === "pin_protected" ? "نسخة كاملة محمية برمز PIN" : "نسخة ملخص عام للمشاركة"}
          </span>
          <span style={{ padding: "4px 12px", borderRadius: "999px", backgroundColor: "rgba(255,255,255,0.16)", fontWeight: 700 }}>
            فهرس تفاعلي + رموز QR لكل معيار
          </span>
        </div>
        <div style={{ marginTop: "40px", fontSize: "11px", opacity: 0.5 }}>
          <p>نظام السجلات التعليمية الذكي - SERS</p>
          <p style={{ marginTop: "4px" }}>{new Date().toLocaleDateString("ar-SA", { year: "numeric", month: "long" })}</p>
        </div>
      </div>

      {/* Interactive Table of Contents & Personal Info Page */}
      <div style={{ width: "210mm", minHeight: "297mm", padding: "32px", pageBreakAfter: "always" }}>
        {/* Interactive Hyperlinked Table of Contents */}
        <nav
          aria-label="فهرس تفاعلي قابل للنقر"
          data-testid="portfolio-interactive-toc"
          style={{
            marginBottom: "24px",
            padding: "16px 20px",
            borderRadius: "12px",
            border: `1.5px solid ${theme.borderColor}`,
            backgroundColor: "#f8fafc",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
            <h2 style={{ fontSize: "16px", fontWeight: "800", color: theme.primaryColor, margin: 0, fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>
              فهرس تفاعلي قابل للنقر — معايير ملف الإنجاز
            </h2>
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "10px", fontWeight: 700, padding: "2px 8px", borderRadius: "999px", backgroundColor: accessMode === "pin_protected" ? "#fef3c7" : "#e0f2fe", color: accessMode === "pin_protected" ? "#92400e" : "#075985" }}>
                {accessMode === "pin_protected" ? "قسم محمي برمز PIN" : "قسم عام"}
              </span>
              {supervisorReadOnly && (
                <span style={{ fontSize: "10px", fontWeight: 700, padding: "2px 8px", borderRadius: "999px", backgroundColor: "#ecfdf5", color: "#065f46" }}>
                  عرض مشرف دعم التميز (للقراءة فقط)
                </span>
              )}
            </div>
          </div>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
            {tocItems.map((item, idx) => (
              <li key={item.id}>
                <a
                  href={`#criterion-${item.id}`}
                  onClick={(event) => handleTocClick(event, item.id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    padding: "8px 12px",
                    borderRadius: "8px",
                    backgroundColor: "#ffffff",
                    border: `1px solid ${theme.borderColor}`,
                    textDecoration: "none",
                    color: "#0f172a",
                    fontSize: "12px",
                    fontWeight: 700,
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span
                      style={{
                        width: "22px",
                        height: "22px",
                        borderRadius: "6px",
                        backgroundColor: theme.primaryColor,
                        color: "#ffffff",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "11px",
                        fontWeight: 800,
                        flexShrink: 0,
                      }}
                    >
                      {idx + 1}
                    </span>
                    <span>{item.title}</span>
                  </span>
                  <span style={{ fontSize: "10px", fontWeight: 600, color: theme.primaryColor, whiteSpace: "nowrap" }}>
                    {item.countLabel}
                  </span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <section id="criterion-personal">
        <div data-pdf-header style={{ background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`, color: theme.headerText, padding: "12px 18px", borderRadius: "12px", marginBottom: "20px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", backgroundColor: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <span style={{ fontSize: "18px" }}>👤</span>
            </div>
            <h2 style={{ fontSize: "18px", fontWeight: "800", margin: 0, fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>البيانات الشخصية</h2>
          </div>
          <CriterionQrBadge url={criterionQrUrl("personal")} label="QR الهوية" borderColor={theme.borderColor} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px", fontSize: "13px" }}>
          {[
            { label: "الاسم الكامل", value: p.fullName },
            { label: "المسمى الوظيفي", value: p.jobTitle },
            { label: "المدرسة / الجهة", value: p.school },
            { label: "القسم / التخصص", value: p.department },
            { label: "المؤهل العلمي", value: p.qualification },
            { label: "سنوات الخبرة", value: p.experience },
            { label: "البريد الإلكتروني", value: p.email },
            { label: "رقم الهاتف", value: p.phone },
          ].map((item, i) => (
            <div key={i} style={{ padding: "12px 16px", borderRadius: "8px", backgroundColor: "#f9fafb", border: `1px solid ${theme.borderColor}` }}>
              <div style={{ fontSize: "10px", color: "#9ca3af", marginBottom: "4px" }}>{item.label}</div>
              <div style={{ fontWeight: "600", color: "#1f2937" }}>{item.value || "---"}</div>
            </div>
          ))}
        </div>
        </section>

        {/* Certificates */}
        {data.certificates.length > 0 && (
          <section id="criterion-certificates">
            <div data-pdf-header style={{ background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`, color: theme.headerText, padding: "12px 18px", borderRadius: "12px", marginTop: "32px", marginBottom: "16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div style={{ width: "36px", height: "36px", borderRadius: "8px", backgroundColor: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <span style={{ fontSize: "18px" }}>🎓</span>
                </div>
                <h2 style={{ fontSize: "18px", fontWeight: "800", margin: 0, fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>الدورات والشهادات ({data.certificates.length})</h2>
              </div>
              <CriterionQrBadge url={criterionQrUrl("certificates")} label="QR الشهادات" borderColor={theme.borderColor} />
            </div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
              <thead>
                <tr style={{ backgroundColor: theme.primaryColor + "10" }}>
                  <th style={{ padding: "10px 12px", textAlign: "right", fontWeight: "700", color: theme.primaryColor, borderBottom: `2px solid ${theme.borderColor}` }}>م</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", fontWeight: "700", color: theme.primaryColor, borderBottom: `2px solid ${theme.borderColor}` }}>اسم الدورة / الشهادة</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", fontWeight: "700", color: theme.primaryColor, borderBottom: `2px solid ${theme.borderColor}` }}>الجهة المانحة</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", fontWeight: "700", color: theme.primaryColor, borderBottom: `2px solid ${theme.borderColor}` }}>التاريخ</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", fontWeight: "700", color: theme.primaryColor, borderBottom: `2px solid ${theme.borderColor}` }}>الساعات</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", fontWeight: "700", color: theme.primaryColor, borderBottom: `2px solid ${theme.borderColor}` }}>النوع</th>
                </tr>
              </thead>
              <tbody>
                {data.certificates.map((cert, i) => {
                  const ct = CERT_TYPES.find((t) => t.value === cert.type);
                  return (
                    <tr key={cert.id} style={{ borderBottom: `1px solid ${theme.borderColor}` }}>
                      <td style={{ padding: "8px 12px", color: "#6b7280" }}>{i + 1}</td>
                      <td style={{ padding: "8px 12px", fontWeight: "600", color: "#1f2937" }}>{cert.title || "---"}</td>
                      <td style={{ padding: "8px 12px", color: "#4b5563" }}>{cert.issuer || "---"}</td>
                      <td style={{ padding: "8px 12px", color: "#4b5563" }}>{cert.date || "---"}</td>
                      <td style={{ padding: "8px 12px", color: "#4b5563" }}>{cert.hours || "---"}</td>
                      <td style={{ padding: "8px 12px" }}>
                        <span style={{ padding: "2px 8px", borderRadius: "12px", fontSize: "10px", fontWeight: "600", backgroundColor: (ct?.color || "#6b7280") + "15", color: ct?.color || "#6b7280" }}>
                          {ct?.label || "---"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}
      </div>

      {/* Achievements & Activities Page */}
      {(data.achievements.length > 0 || data.activities.length > 0 || data.evidences.length > 0 || nonEmptyGoals.length > 0 || data.notes.trim().length > 0) && (
        <div style={{ width: "210mm", minHeight: "297mm", padding: "32px", pageBreakAfter: "always" }}>
          {data.achievements.length > 0 && (
            <section id="criterion-achievements">
              <div data-pdf-header style={{ background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`, color: theme.headerText, padding: "12px 18px", borderRadius: "12px", marginBottom: "16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <div style={{ width: "36px", height: "36px", borderRadius: "8px", backgroundColor: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <span style={{ fontSize: "18px" }}>🏆</span>
                  </div>
                  <h2 style={{ fontSize: "18px", fontWeight: "800", margin: 0, fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>الإنجازات والجوائز ({data.achievements.length})</h2>
                </div>
                <CriterionQrBadge url={criterionQrUrl("achievements")} label="QR الإنجازات" borderColor={theme.borderColor} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "28px" }}>
                {data.achievements.map((ach) => {
                  const cat = ACHIEVEMENT_CATS.find((c) => c.value === ach.category);
                  return (
                    <div key={ach.id} style={{ padding: "14px", borderRadius: "10px", border: `1px solid ${theme.borderColor}`, backgroundColor: "#fafafa" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "6px" }}>
                        <span style={{ fontSize: "13px", fontWeight: "700", color: "#1f2937" }}>{ach.title || "---"}</span>
                        <span style={{ padding: "2px 8px", borderRadius: "12px", fontSize: "10px", fontWeight: "600", backgroundColor: (cat?.color || "#6b7280") + "15", color: cat?.color || "#6b7280" }}>{cat?.label || "---"}</span>
                      </div>
                      {ach.description && <p style={{ fontSize: "11px", color: "#6b7280", lineHeight: "1.6", margin: 0 }}>{ach.description}</p>}
                      {ach.date && <p style={{ fontSize: "10px", color: "#9ca3af", marginTop: "6px" }}>{ach.date}</p>}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {data.activities.length > 0 && (
            <section id="criterion-activities">
              <div data-pdf-header style={{ background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`, color: theme.headerText, padding: "12px 18px", borderRadius: "12px", marginBottom: "16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <div style={{ width: "36px", height: "36px", borderRadius: "8px", backgroundColor: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <span style={{ fontSize: "18px" }}>🎯</span>
                  </div>
                  <h2 style={{ fontSize: "18px", fontWeight: "800", margin: 0, fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>الأنشطة والمبادرات ({data.activities.length})</h2>
                </div>
                <CriterionQrBadge url={criterionQrUrl("activities")} label="QR الأنشطة" borderColor={theme.borderColor} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "28px" }}>
                {data.activities.map((act) => {
                  const at = ACTIVITY_TYPES.find((t) => t.value === act.type);
                  return (
                    <div key={act.id} style={{ padding: "14px", borderRadius: "10px", border: `1px solid ${theme.borderColor}`, backgroundColor: "#fafafa" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "6px" }}>
                        <span style={{ fontSize: "13px", fontWeight: "700", color: "#1f2937" }}>{act.title || "---"}</span>
                        <span style={{ padding: "2px 8px", borderRadius: "12px", fontSize: "10px", fontWeight: "600", backgroundColor: theme.primaryColor + "15", color: theme.primaryColor }}>{at?.label || "---"}</span>
                      </div>
                      {act.description && <p style={{ fontSize: "11px", color: "#6b7280", lineHeight: "1.6", margin: 0 }}>{act.description}</p>}
                      {act.date && <p style={{ fontSize: "10px", color: "#9ca3af", marginTop: "6px" }}>{act.date}</p>}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {data.evidences.length > 0 && (
            <section id="criterion-evidences">
              <div data-pdf-header style={{ background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`, color: theme.headerText, padding: "12px 18px", borderRadius: "12px", marginBottom: "16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <div style={{ width: "36px", height: "36px", borderRadius: "8px", backgroundColor: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}><span style={{ fontSize: "18px" }}>📎</span></div>
                  <h2 style={{ fontSize: "18px", fontWeight: "800", margin: 0, fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>الشواهد والمرفقات ({data.evidences.length})</h2>
                </div>
                <CriterionQrBadge url={criterionQrUrl("evidences")} label="QR الشواهد" borderColor={theme.borderColor} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "28px" }}>
                {data.evidences.map((evidence, index) => (
                  <div key={evidence.id} style={{ padding: "14px", borderRadius: "10px", border: `1px solid ${theme.borderColor}`, backgroundColor: "#fafafa" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}><span style={{ color: theme.primaryColor, fontWeight: 800 }}>{index + 1}.</span><span style={{ fontSize: "13px", fontWeight: "700", color: "#1f2937" }}>{evidence.title || evidence.fileName || "شاهد مرفق"}</span></div>
                    {evidence.description && <p style={{ fontSize: "11px", color: "#6b7280", lineHeight: "1.6", margin: "0 0 6px" }}>{evidence.description}</p>}
                    {evidence.url && <p style={{ fontSize: "9px", color: theme.primaryColor, direction: "ltr", textAlign: "right", wordBreak: "break-all", margin: 0 }}>{evidence.url}</p>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {(nonEmptyGoals.length > 0 || data.notes.trim().length > 0) && (
            <section id="criterion-goals">
              {nonEmptyGoals.length > 0 && (
                <>
                  <div data-pdf-header style={{ background: `linear-gradient(135deg, ${theme.primaryColor}, ${theme.secondaryColor})`, color: theme.headerText, padding: "12px 18px", borderRadius: "12px", marginBottom: "16px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                      <div style={{ width: "36px", height: "36px", borderRadius: "8px", backgroundColor: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                        <span style={{ fontSize: "18px" }}>✨</span>
                      </div>
                      <h2 style={{ fontSize: "18px", fontWeight: "800", margin: 0, fontFamily: `'Tajawal', '${fontFamily}', sans-serif` }}>الأهداف المهنية</h2>
                    </div>
                    <CriterionQrBadge url={criterionQrUrl("goals")} label="QR الأهداف" borderColor={theme.borderColor} />
                  </div>
                  <div style={{ paddingRight: "8px" }}>
                    {nonEmptyGoals.map((goal, i) => (
                      <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: "10px", marginBottom: "10px" }}>
                        <span data-pdf-accent style={{ width: "24px", height: "24px", borderRadius: "50%", backgroundColor: theme.primaryColor, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "11px", fontWeight: "700", flexShrink: 0 }}>{i + 1}</span>
                        <p style={{ fontSize: "13px", color: "#374151", lineHeight: "1.8", margin: 0 }}>{goal}</p>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {data.notes && (
                <div style={{ marginTop: "24px", padding: "16px", borderRadius: "10px", backgroundColor: "#f9fafb", border: `1px solid ${theme.borderColor}` }}>
                  <h4 style={{ fontSize: "13px", fontWeight: "700", color: theme.primaryColor, marginBottom: "8px" }}>ملاحظات إضافية</h4>
                  <p style={{ fontSize: "12px", color: "#4b5563", lineHeight: "1.8", margin: 0 }}>{data.notes}</p>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Footer */}
      <div style={{ borderTop: `2px solid ${theme.borderColor}`, padding: "12px 32px", display: "flex", justifyContent: "space-between", fontSize: "10px", color: "#9ca3af" }}>
        <span>تم إنشاؤه بواسطة منصة SERS</span>
        <span>{new Date().toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" })}</span>
      </div>
    </div>
  );
}

/**
 * Builds the canonical cloud portfolio `introduction` string combining personal profile,
 * certificates, achievements, activities, goals, and reflection so `/output/:token`
 * renders every section cleanly even when `selectedItemIds` filters evidences (P1-03).
 */
export function buildPortfolioCloudIntroduction(
  data: Pick<PortfolioData, "personalInfo" | "certificates" | "achievements" | "activities" | "goals" | "notes">,
  includeContactPii: boolean,
): string {
  const p = data.personalInfo;
  const certs = data.certificates
    .map(c => {
      const title = c.title.trim();
      if (!title) return "";
      const extras = [c.issuer.trim(), c.date.trim(), c.hours.trim() ? `${c.hours.trim()} ساعة` : ""].filter(Boolean);
      return extras.length ? `${title} (${extras.join(" · ")})` : title;
    })
    .filter(Boolean);
  const achievements = data.achievements
    .map(a => {
      const title = a.title.trim();
      if (!title) return "";
      const extras = [a.date.trim(), a.description.trim()].filter(Boolean);
      return extras.length ? `${title} — ${extras.join(" · ")}` : title;
    })
    .filter(Boolean);
  const activities = data.activities
    .map(a => {
      const title = a.title.trim();
      if (!title) return "";
      const extras = [a.date.trim(), a.description.trim()].filter(Boolean);
      return extras.length ? `${title} — ${extras.join(" · ")}` : title;
    })
    .filter(Boolean);
  const goals = data.goals.map(g => g.trim()).filter(Boolean);

  const introParts = [
    p.fullName.trim() ? `الاسم: ${p.fullName.trim()}` : "",
    p.jobTitle.trim() ? `المسمى الوظيفي: ${p.jobTitle.trim()}` : "",
    p.school.trim() ? `المدرسة/الجهة: ${p.school.trim()}` : "",
    p.department.trim() ? `التخصص: ${p.department.trim()}` : "",
    p.qualification.trim() ? `المؤهل: ${p.qualification.trim()}` : "",
    p.experience.trim() ? `سنوات الخبرة: ${p.experience.trim()}` : "",
    includeContactPii && p.email.trim() ? `البريد: ${p.email.trim()}` : "",
    includeContactPii && p.phone.trim() ? `الهاتف: ${p.phone.trim()}` : "",
    certs.length ? `الدورات والشهادات (${certs.length}):\n- ${certs.join("\n- ")}` : "",
    achievements.length ? `الإنجازات (${achievements.length}):\n- ${achievements.join("\n- ")}` : "",
    activities.length ? `الأنشطة والمبادرات (${activities.length}):\n- ${activities.join("\n- ")}` : "",
    goals.length ? `الأهداف المهنية:\n- ${goals.join("\n- ")}` : "",
    data.notes.trim() ? `الانعكاس المهني:\n${data.notes.trim()}` : "",
  ].filter(Boolean);

  return introParts.join("\n").slice(0, 5000);
}

// ═══════════════════════════════════════════════════════════════
// Main Component
// ═══════════════════════════════════════════════════════════════

export default function PortfolioBuilder() {
  const [location, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<TabId>("personal");
  const [readinessExpanded, setReadinessExpanded] = useState(false);
  const [data, setData] = useState<PortfolioData>(loadPortfolio);
  const [selectedTheme, setSelectedTheme] = useState<ThemeConfig>(THEMES[0]);
  const [selectedFont, setSelectedFont] = useState("Cairo");
  const [aiLoading, setAiLoading] = useState(false);
  const [goalProposal, setGoalProposal] = useState("");
  const [exporting, setExporting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [linkedWorkId, setLinkedWorkId] = useState<number | null>(loadLinkedWorkId);
  const [syncedEvidenceAssetIds, setSyncedEvidenceAssetIds] = useState<Record<string, SyncedEvidenceRecord>>(loadSyncedEvidenceAssets);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [includeContactPii, setIncludeContactPii] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [shareAccessMode, setShareAccessMode] = useState<PortfolioAccessMode>("public_summary");
  const [sharePin, setSharePin] = useState("");
  const [shareRecipientLabel, setShareRecipientLabel] = useState("");
  const [selectedShareEntryIds, setSelectedShareEntryIds] = useState<string[]>([]);
  const [destinationRightsConfirmed, setDestinationRightsConfirmed] = useState(false);
  const [supervisorReadOnly, setSupervisorReadOnly] = useState(false);
  const [generatedShareUrl, setGeneratedShareUrl] = useState("");
  const [generatedShareMode, setGeneratedShareMode] = useState<PortfolioAccessMode | null>(null);
  const [generatedShareSupervisorMode, setGeneratedShareSupervisorMode] = useState(false);
  const [shareUrlCopied, setShareUrlCopied] = useState(false);
  const [criterionShareGrants, setCriterionShareGrants] = useState<Record<string, IndependentCriterionShareGrant>>({});
  const [issuingCriterionId, setIssuingCriterionId] = useState<string | null>(null);
  const [showUpgradePanel, setShowUpgradePanel] = useState(false);
  const readiness = useMemo(() => calculatePortfolioReadiness(data), [data]);

  const { containerRef: previewContainerRef, pageRef: previewPageRef, previewScale, wrapperWidth, wrapperHeight, zoomLevel, zoomIn, zoomOut, resetZoom } = usePreviewScale();

  const utils = trpc.useUtils();
  const generatePortfolioMutation = trpc.genAI.generatePortfolioContent.useMutation();
  const worksQuery = trpc.domain.work.list.useQuery(undefined, { retry: false });
  const activeWorkDetailQuery = trpc.domain.work.get.useQuery(
    { id: linkedWorkId ?? 0 },
    { enabled: Boolean(linkedWorkId), retry: false },
  );
  const activeDraftQuery = trpc.domain.portfolioDraft.get.useQuery(
    { workItemId: linkedWorkId ?? 0 },
    { enabled: Boolean(linkedWorkId), retry: false },
  );
  const createPortfolioWorkMutation = trpc.domain.work.create.useMutation();
  const createAssetRefMutation = trpc.domain.asset.createReference.useMutation();
  const savePortfolioDraftMutation = trpc.domain.portfolioDraft.save.useMutation();
  const createDualShareMutation = trpc.shareGrant.createPortfolioShare.useMutation();
  const revokeShareGrantMutation = trpc.shareGrant.revoke.useMutation();

  const portfolioWorks = useMemo(
    () =>
      (Array.isArray(worksQuery.data) ? worksQuery.data : []).filter(
        work => work.type === "portfolio" && work.metadata?.module !== "self_evaluation",
      ),
    [worksQuery.data],
  );
  const activeCloudWork = useMemo(
    () => portfolioWorks.find(work => work.id === linkedWorkId) ?? null,
    [portfolioWorks, linkedWorkId],
  );

  useEffect(() => {
    saveLinkedWorkId(linkedWorkId);
  }, [linkedWorkId]);

  const updateData = useCallback((updater: (prev: PortfolioData) => PortfolioData) => {
    setData((prev) => { const next = updater(prev); savePortfolioToStorage(next); return next; });
    setLastSavedAt(new Date().toISOString());
  }, []);

  const updatePersonal = useCallback((field: keyof PersonalInfo, value: string) => {
    updateData((prev) => ({ ...prev, personalInfo: { ...prev.personalInfo, [field]: value } }));
  }, [updateData]);

  // Certificate CRUD
  const addCertificate = useCallback(() => {
    updateData((prev) => ({ ...prev, certificates: [...prev.certificates, { id: genId(), title: "", issuer: "", date: "", hours: "", type: "training" as const }] }));
  }, [updateData]);

  const updateCertificate = useCallback((id: string, field: keyof Certificate, value: string) => {
    updateData((prev) => ({ ...prev, certificates: prev.certificates.map((c) => c.id === id ? { ...c, [field]: value } : c) }));
  }, [updateData]);

  const removeCertificate = useCallback((id: string) => {
    updateData((prev) => ({ ...prev, certificates: prev.certificates.filter((c) => c.id !== id) }));
  }, [updateData]);

  // Achievement CRUD
  const addAchievement = useCallback(() => {
    updateData((prev) => ({ ...prev, achievements: [...prev.achievements, { id: genId(), title: "", description: "", date: "", category: "award" as const }] }));
  }, [updateData]);

  const updateAchievement = useCallback((id: string, field: keyof Achievement, value: string) => {
    updateData((prev) => ({ ...prev, achievements: prev.achievements.map((a) => a.id === id ? { ...a, [field]: value } : a) }));
  }, [updateData]);

  const removeAchievement = useCallback((id: string) => {
    updateData((prev) => ({ ...prev, achievements: prev.achievements.filter((a) => a.id !== id) }));
  }, [updateData]);

  // Activity CRUD
  const addActivity = useCallback(() => {
    updateData((prev) => ({ ...prev, activities: [...prev.activities, { id: genId(), title: "", description: "", date: "", type: "school" as const }] }));
  }, [updateData]);

  const updateActivity = useCallback((id: string, field: keyof Activity, value: string) => {
    updateData((prev) => ({ ...prev, activities: prev.activities.map((a) => a.id === id ? { ...a, [field]: value } : a) }));
  }, [updateData]);

  const removeActivity = useCallback((id: string) => {
    updateData((prev) => ({ ...prev, activities: prev.activities.filter((a) => a.id !== id) }));
  }, [updateData]);

  const addEvidence = useCallback(() => {
    updateData((prev) => ({ ...prev, evidences: [...prev.evidences, { id: genId(), title: "", description: "", url: "", fileName: "", mimeType: "" }] }));
  }, [updateData]);

  const updateEvidence = useCallback((id: string, field: keyof PortfolioEvidence, value: string) => {
    updateData((prev) => ({ ...prev, evidences: prev.evidences.map((item) => item.id === id ? { ...item, [field]: value } : item) }));
  }, [updateData]);

  const removeEvidence = useCallback((id: string) => {
    updateData((prev) => ({ ...prev, evidences: prev.evidences.filter((item) => item.id !== id) }));
  }, [updateData]);

  // Goals
  const addGoal = useCallback(() => { updateData((prev) => ({ ...prev, goals: [...prev.goals, ""] })); }, [updateData]);
  const updateGoal = useCallback((index: number, value: string) => { updateData((prev) => ({ ...prev, goals: prev.goals.map((g, i) => i === index ? value : g) })); }, [updateData]);
  const removeGoal = useCallback((index: number) => { updateData((prev) => ({ ...prev, goals: prev.goals.filter((_, i) => i !== index) })); }, [updateData]);

  const handleSave = useCallback(async () => {
    try {
      savePortfolioToStorage(data);
      await localStorage.flush();
      setLastSavedAt(new Date().toISOString());
      toast.success("تم حفظ ملف الإنجاز محليًا (مشفر) بنجاح");
    } catch {
      toast.error("تعذر الحفظ على الجهاز. أبق الصفحة مفتوحة وأعد المحاولة.");
    }
  }, [data]);

  const handleCreateCloudPortfolio = useCallback(async () => {
    setIsSyncingCloud(true);
    try {
      const workTitle = data.personalInfo.fullName.trim()
        ? `ملف إنجاز — ${data.personalInfo.fullName.trim()}`
        : "ملف الإنجاز المهني";
      const created = await createPortfolioWorkMutation.mutateAsync({
        title: workTitle.slice(0, 255),
        type: "portfolio",
        ownerType: "personal",
      });
      if (!created?.id) {
        toast.error("تعذر إنشاء ملف الإنجاز السحابي");
        return null;
      }
      setLinkedWorkId(created.id);
      await utils.domain.work.list.invalidate();
      toast.success(`تم إنشاء ملف الإنجاز السحابي (#${created.id})`);
      return created;
    } catch {
      toast.error("تعذر إنشاء ملف الإنجاز السحابي");
      return null;
    } finally {
      setIsSyncingCloud(false);
    }
  }, [createPortfolioWorkMutation, data.personalInfo.fullName, utils.domain.work.list]);

  const handleImportToCloud = useCallback(async () => {
    setIsSyncingCloud(true);
    try {
      let targetWorkId = activeCloudWork?.id ?? linkedWorkId;
      let targetOwnerType: "personal" | "organization" =
        activeCloudWork?.ownerType === "organization" ? "organization" : "personal";
      let targetOrgId = activeCloudWork?.ownerOrganizationId ?? undefined;

      if (!targetWorkId) {
        const workTitle = data.personalInfo.fullName.trim()
          ? `ملف إنجاز — ${data.personalInfo.fullName.trim()}`
          : "ملف الإنجاز المهني";
        const created = await createPortfolioWorkMutation.mutateAsync({
          title: workTitle.slice(0, 255),
          type: "portfolio",
          ownerType: "personal",
        });
        if (!created?.id) {
          toast.error("تعذر إنشاء ملف الإنجاز السحابي للمزامنة");
          return;
        }
        targetWorkId = created.id;
        targetOwnerType = "personal";
        targetOrgId = undefined;
        setLinkedWorkId(created.id);
        await utils.domain.work.list.invalidate();
      }

      const introduction = buildPortfolioCloudIntroduction(data, includeContactPii);

      const existingDraft = await utils.domain.portfolioDraft.get
        .fetch({ workItemId: targetWorkId })
        .catch(() => null);
      const existingAssets = await utils.domain.asset.list
        .fetch()
        .catch(() => []);
      const assetById = new Map(existingAssets.map(asset => [asset.id, asset]));
      const existingEntries: PortfolioEntry[] = existingDraft?.draft.entries ?? [];
      const mergedEntries: PortfolioEntry[] = [...existingEntries];
      const existingKeys = new Set(existingEntries.map(e => `${e.kind}:${e.refId}`));
      const urlToAssetId = new Map<string, number>();
      for (const entry of existingEntries) {
        if (entry.kind !== "asset") continue;
        const asset = assetById.get(entry.refId);
        if (
          asset &&
          asset.kind === "link" &&
          asset.externalUrl &&
          asset.ownerType === targetOwnerType &&
          (targetOwnerType !== "organization" || asset.ownerOrganizationId === targetOrgId) &&
          !urlToAssetId.has(asset.externalUrl)
        ) {
          urlToAssetId.set(asset.externalUrl, asset.id);
        }
      }
      const nextSyncedAssets: Record<string, SyncedEvidenceRecord> = {
        ...syncedEvidenceAssetIds,
      };

      let importedAssetsCount = 0;
      for (const ev of data.evidences) {
        const validUrl = safeExternalHttpUrl(ev.url);
        if (!validUrl) continue;
        const syncKey = `${targetWorkId}:${ev.id}`;
        const prevSynced = nextSyncedAssets[syncKey];
        const prevAssetAlive =
          prevSynced &&
          prevSynced.url === validUrl &&
          (existingKeys.has(`asset:${prevSynced.assetId}`) ||
            assetById.has(prevSynced.assetId));

        let resolvedAssetId: number | null = prevAssetAlive
          ? prevSynced.assetId
          : (urlToAssetId.get(validUrl) ?? null);

        if (!resolvedAssetId) {
          const assetTitle =
            (ev.title || ev.fileName || "شاهد ملف إنجاز")
              .trim()
              .slice(0, 255) || "شاهد ملف إنجاز";
          const createdAsset = await createAssetRefMutation.mutateAsync({
            title: assetTitle.length >= 2 ? assetTitle : `${assetTitle} — شاهد`,
            kind: "link",
            externalUrl: validUrl,
            ownerType: targetOwnerType,
            organizationId:
              targetOwnerType === "organization" ? targetOrgId : undefined,
          });
          if (createdAsset?.id) {
            resolvedAssetId = createdAsset.id;
          }
        }

        if (!resolvedAssetId) continue;
        urlToAssetId.set(validUrl, resolvedAssetId);

        if (prevSynced && prevSynced.assetId !== resolvedAssetId) {
          const oldEntryIdx = mergedEntries.findIndex(
            entry => entry.kind === "asset" && entry.refId === prevSynced.assetId,
          );
          if (oldEntryIdx >= 0) {
            mergedEntries.splice(oldEntryIdx, 1);
            existingKeys.delete(`asset:${prevSynced.assetId}`);
          }
        }

        nextSyncedAssets[syncKey] = { assetId: resolvedAssetId, url: validUrl };
        const trimmedNote = ev.description.trim().slice(0, 1000);
        const existingIdx = mergedEntries.findIndex(
          entry => entry.kind === "asset" && entry.refId === resolvedAssetId,
        );
        if (existingIdx >= 0) {
          const currentEntry = mergedEntries[existingIdx]!;
          if (trimmedNote) {
            mergedEntries[existingIdx] = { ...currentEntry, note: trimmedNote };
          } else {
            const { note: _removedNote, ...withoutNote } = currentEntry;
            mergedEntries[existingIdx] = withoutNote;
          }
        } else {
          existingKeys.add(`asset:${resolvedAssetId}`);
          mergedEntries.push({
            id: `asset-${resolvedAssetId}`,
            sectionTitle: "الشواهد والمرفقات",
            kind: "asset",
            refId: resolvedAssetId,
            ...(trimmedNote ? { note: trimmedNote } : {}),
          });
          importedAssetsCount++;
        }
      }

      setSyncedEvidenceAssetIds(nextSyncedAssets);
      saveSyncedEvidenceAssets(nextSyncedAssets);

      const omittedOverLimitCount = Math.max(0, mergedEntries.length - 100);
      await savePortfolioDraftMutation.mutateAsync({
        workItemId: targetWorkId,
        expectedRevision: existingDraft?.draft.revision ?? 0,
        introduction,
        entries: mergedEntries.slice(0, 100),
      });
      await utils.domain.portfolioDraft.get.invalidate({ workItemId: targetWorkId });
      if (omittedOverLimitCount > 0) {
        toast.warning(
          `تمت مزامنة أول 100 بند مع السحابة (#${targetWorkId})؛ تجاوز العدد الحد الأقصى بمقدار ${omittedOverLimitCount} بندًا يرجى تقسيمها على ملف إنجاز آخر.`,
        );
      } else {
        toast.success(
          importedAssetsCount > 0
            ? `تمت مزامنة المسودة وربط ${importedAssetsCount} شاهد في الملف السحابي (#${targetWorkId})`
            : `تمت مزامنة المقدمة والبيانات مع الملف السحابي (#${targetWorkId})`,
        );
      }
    } catch {
      toast.error("تعذر استيراد المسودة إلى الملف السحابي");
    } finally {
      setIsSyncingCloud(false);
    }
  }, [
    activeCloudWork,
    createAssetRefMutation,
    createPortfolioWorkMutation,
    data,
    includeContactPii,
    linkedWorkId,
    savePortfolioDraftMutation,
    syncedEvidenceAssetIds,
    utils.domain.asset.list,
    utils.domain.portfolioDraft.get,
    utils.domain.work.list,
  ]);

  const handleAIGenerate = useCallback(async () => {
    if (!data.personalInfo.jobTitle) { toast.error("أدخل المسمى الوظيفي أولًا"); return; }
    setAiLoading(true);
    try {
      const result = await generatePortfolioMutation.mutateAsync({
        section: "اقترح أهداف تطوير مهنية مستقبلية فقط، كل هدف في سطر. لا تنشئ شهادات أو جوائز أو أنشطة منفذة أو مؤهلات.",
        jobTitle: data.personalInfo.jobTitle,
        existingData: data.goals.join("\n") || undefined,
      });
      if (result.content) {
        setGoalProposal(result.content);
        toast.info("الاقتراح جاهز للمراجعة. لم تتغير بيانات ملف الإنجاز.");
      }
    } catch (error) { toast.error(aiFailureMessage(error)); }
    finally { setAiLoading(false); }
  }, [data.personalInfo.jobTitle, data.goals, generatePortfolioMutation]);

  const applyGoalProposal = () => {
    const proposedGoals = goalProposal.split("\n").map(line => line.replace(/^[•\-*\d.]+\s*/, "").trim()).filter(Boolean).slice(0, 10).map(line => line.slice(0, 1000));
    if (!proposedGoals.length) return;
    updateData(previous => ({ ...previous, goals: Array.from(new Set([...previous.goals, ...proposedGoals])) }));
    setGoalProposal("");
    toast.success("أُضيفت الأهداف التي راجعتها. بقيت الشهادات والإنجازات الفعلية كما هي.");
  };

  const handleExportPDF = useCallback(async () => {
    setExporting(true);
    try { await exportToPDF("portfolio-preview-content", `ملف_الإنجاز_${data.personalInfo.fullName || "المهني"}.pdf`); toast.success("تم تصدير PDF بنجاح"); }
    catch { toast.error("حدث خطأ أثناء التصدير"); }
    finally { setExporting(false); }
  }, [data.personalInfo.fullName]);

  const handlePrint = useCallback(() => { try { printElement("portfolio-preview-content"); } catch { toast.error("حدث خطأ"); } }, []);

  const shareReferenceBaseUrl = useMemo<string | null>(
    () => resolvePortfolioQrUrl(generatedShareUrl),
    [generatedShareUrl],
  );

  const cloudEntries = useMemo<PortfolioSharePreflightEntry[]>(() => {
    const resolvedById = new Map(
      (activeDraftQuery.data?.resolvedEntries ?? []).map(resolved => [resolved.id, resolved]),
    );
    return (activeDraftQuery.data?.draft.entries ?? []).map(entry => {
      const resolved = resolvedById.get(entry.id);
      const unavailable = Boolean(resolved?.unavailable);
      return {
        id: entry.id,
        sectionTitle: entry.sectionTitle,
        kind: entry.kind,
        refId: entry.refId,
        note: entry.note,
        missingSource: unavailable,
      };
    });
  }, [activeDraftQuery.data?.draft.entries, activeDraftQuery.data?.resolvedEntries]);

  const sharePreflight = useMemo(
    () =>
      evaluatePortfolioSharePreflight({
        recipientLabel: shareRecipientLabel,
        entries: cloudEntries,
        selectedItemIds: selectedShareEntryIds,
        hasFrozenVersion: Boolean(activeCloudWork && (activeWorkDetailQuery.data?.currentVersionNumber ?? 0) >= 1),
        destinationRightsConfirmed,
      }),
    [
      activeCloudWork,
      activeWorkDetailQuery.data?.currentVersionNumber,
      cloudEntries,
      destinationRightsConfirmed,
      selectedShareEntryIds,
      shareRecipientLabel,
    ],
  );

  const toggleShareEntrySelection = useCallback((entryId: string) => {
    setSelectedShareEntryIds(prev =>
      prev.includes(entryId) ? prev.filter(id => id !== entryId) : [...prev, entryId],
    );
  }, []);

  const handleOmitUnavailableShareItems = useCallback(() => {
    if (sharePreflight.unavailableItemIds.length === 0) return;
    const blocked = new Set(sharePreflight.unavailableItemIds);
    setSelectedShareEntryIds(prev => prev.filter(id => !blocked.has(id)));
    toast.info("تم استثناء البنود غير المتاحة من نطاق المشاركة.");
  }, [sharePreflight.unavailableItemIds]);

  const handleCreateDualShare = useCallback(async () => {
    if (!activeCloudWork) {
      toast.info("قم أولًا بمزامنة ملف الإنجاز مع السحابة من تبويب المزامنة لتوليد رابط مشاركة موثق.");
      return;
    }
    if (!sharePreflight.readyToShare) {
      toast.error(sharePreflight.blockingIssues[0] ?? "أكمل فحص ما قبل المشاركة قبل توليد الرابط.");
      return;
    }
    if (shareAccessMode === "pin_protected" && sharePin.trim().length < 6) {
      toast.error("أدخل رمز PIN أو كلمة مرور من 6 أحرف/أرقام فأكثر لحماية الملف الكامل.");
      return;
    }
    // Strictly use explicit user-selected items — NEVER slice(0, 3) silently (A21).
    const selectedItemIds = [...selectedShareEntryIds];
    const sanitizedSummary = buildPortfolioCloudIntroduction(data, false).slice(0, 4000) || undefined;
    try {
      const result = await createDualShareMutation.mutateAsync({
        workItemId: activeCloudWork.id,
        purpose: "portfolio_item_read",
        selectedItemIds,
        password: shareAccessMode === "pin_protected" ? sharePin.trim() : undefined,
        ...(sanitizedSummary ? { sanitizedSummary } : {}),
      });
      if (!result?.token) {
        toast.error("تعذر إنشاء رابط المشاركة");
        return;
      }
      const origin = resolveCanonicalShareOrigin(
        undefined,
        typeof window !== "undefined" ? window.location.origin : null,
      );
      const modeQuery = supervisorReadOnly ? "?mode=supervisor" : "";
      setGeneratedShareUrl(`${origin}/output/${result.token}${modeQuery}`);
      setGeneratedShareMode(shareAccessMode);
      setGeneratedShareSupervisorMode(supervisorReadOnly);
      setSharePin("");
      setShareUrlCopied(false);
      toast.success(
        shareAccessMode === "pin_protected"
          ? `تم توليد رابط القسم المحمي برمز PIN لـ (${shareRecipientLabel.trim()}) — ${selectedItemIds.length} بند منتقى`
          : `تم توليد رابط المشاركة المخصص لـ (${shareRecipientLabel.trim()}) — ${selectedItemIds.length} بند منتقى`,
      );
    } catch {
      toast.error("تعذر توليد رابط المشاركة. تأكد من تثبيت نسخة رسمية في تبويب المزامنة السحابية.");
    }
  }, [
    activeCloudWork,
    createDualShareMutation,
    data,
    selectedShareEntryIds,
    shareAccessMode,
    sharePin,
    sharePreflight.blockingIssues,
    sharePreflight.readyToShare,
    shareRecipientLabel,
    supervisorReadOnly,
  ]);

  const handleCopyDualShareUrl = useCallback(async () => {
    if (!generatedShareUrl) return;
    try {
      await navigator.clipboard.writeText(generatedShareUrl);
      setShareUrlCopied(true);
      toast.success("تم نسخ رابط المشاركة");
    } catch {
      toast.error("تعذر نسخ الرابط تلقائيًا");
    }
  }, [generatedShareUrl]);

  // F09 / V13: Issue an INDEPENDENT revocable DB ShareGrant per criterion/section (never #fragment on one shared grant!)
  const handleIssueCriterionGrant = useCallback(
    async (criterionId: string, criterionTitle: string) => {
      if (!activeCloudWork) {
        toast.info("قم أولًا بمزامنة ملف الإنجاز مع السحابة لإصدار رمز QR مستقل لكل معيار.");
        return;
      }
      if (!shareRecipientLabel.trim()) {
        toast.error("حدّد المستلم والغرض من المشاركة قبل إصدار رمز QR مستقل للمعيار.");
        return;
      }
      if (shareAccessMode === "pin_protected" && sharePin.trim().length < 6) {
        toast.error("أدخل رمز PIN من 6 أحرف أو أرقام فأكثر قبل إصدار الرابط المحمي.");
        return;
      }
      const scopedItemIds =
        selectedShareEntryIds.length > 0
          ? [...selectedShareEntryIds]
          : cloudEntries.map(entry => entry.id);
      if (scopedItemIds.length === 0) {
        toast.error("لا توجد بنود سحابية منتقاة لربطها بهذا المعيار.");
        return;
      }
      setIssuingCriterionId(criterionId);
      try {
        const result = await createDualShareMutation.mutateAsync({
          workItemId: activeCloudWork.id,
          purpose: "portfolio_item_read",
          selectedItemIds: scopedItemIds,
          password: shareAccessMode === "pin_protected" ? sharePin.trim() : undefined,
          sanitizedTitle: `${criterionTitle} (${criterionId})`,
          sanitizedSummary: `مشاركة مستقلة لمعيار ${criterionTitle} — المستلم: ${shareRecipientLabel.trim()}`,
        });
        const issuedToken = result?.token;
        if (!issuedToken) {
          toast.error("تعذر إنشاء منحة مشاركة مستقلة لهذا المعيار");
          return;
        }
        const origin = resolveCanonicalShareOrigin(
          undefined,
          typeof window !== "undefined" ? window.location.origin : null,
        );
        const modeQuery = supervisorReadOnly ? "?mode=supervisor" : "";
        const grantUrl = `${origin}/output/${issuedToken}${modeQuery}`;
        setCriterionShareGrants(prev => ({
          ...prev,
          [criterionId]: {
            grantId: typeof result.id === "number" ? result.id : undefined,
            criterionId,
            token: issuedToken,
            url: grantUrl,
            recipientLabel: shareRecipientLabel.trim(),
            revoked: false,
          },
        }));
        toast.success(`تم إصدار رمز QR مستقل لمعيار «${criterionTitle}»`);
      } catch {
        toast.error("تعذر إصدار رابط مستقل للمعيار — تأكد من تثبيت نسخة رسمية في السحابة.");
      } finally {
        setIssuingCriterionId(null);
      }
    },
    [
      activeCloudWork,
      cloudEntries,
      createDualShareMutation,
      selectedShareEntryIds,
      shareAccessMode,
      sharePin,
      shareRecipientLabel,
      supervisorReadOnly,
    ],
  );

  // V13: Revoking ONE criterion grant denies ONLY that grant while keeping all other criteria intact.
  const handleRevokeCriterionGrant = useCallback(
    async (criterionId: string, criterionTitle: string) => {
      const existing = criterionShareGrants[criterionId];
      if (!existing || existing.revoked) return;
      try {
        if (typeof existing.grantId === "number" && existing.grantId > 0) {
          await revokeShareGrantMutation.mutateAsync({ grantId: existing.grantId });
        }
        setCriterionShareGrants(prev => ({
          ...prev,
          [criterionId]: { ...existing, revoked: true },
        }));
        toast.success(`تم إبطال رمز QR لمعيار «${criterionTitle}» فقط دون التأثير على باقي المعايير`);
      } catch {
        toast.error("تعذر إبطال منحة المعيار حاليًا");
      }
    },
    [criterionShareGrants, revokeShareGrantMutation],
  );

  const completionPercentage = useMemo(() => {
    let total = 0; let filled = 0;
    const fields = Object.values(data.personalInfo);
    total += fields.length; filled += fields.filter((v) => v.trim()).length;
    total += 2; filled += data.certificates.length > 0 ? 2 : 0;
    total += 2; filled += data.achievements.length > 0 ? 2 : 0;
    total += 2; filled += data.activities.length > 0 ? 2 : 0;
    total += 1; filled += data.goals.filter((g) => g.trim()).length > 0 ? 1 : 0;
    return Math.round((filled / total) * 100);
  }, [data]);

  const topMissingReadinessCheck = useMemo(
    () => readiness.checks.find((check) => !check.complete) ?? null,
    [readiness.checks],
  );

  return (
    <div className="min-h-screen overflow-x-hidden pb-24 lg:pb-10 bg-[#F8FAFC]" dir="rtl">
      <AppSidebar currentPath={location} />

      <div className="lg:mr-72">
      {/* Header */}
      <div className="w-full bg-gradient-to-l from-teal-800 via-teal-700 to-emerald-600">
        <div className="max-w-6xl mx-auto px-4 pt-16 pb-4 sm:px-6 sm:pt-16 sm:pb-5 lg:py-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <div className="w-11 h-11 sm:w-14 sm:h-14 shrink-0 rounded-2xl bg-white/15 backdrop-blur-sm flex items-center justify-center">
                <FolderOpen className="w-6 h-6 sm:w-7 sm:h-7 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl md:text-3xl font-black text-white truncate" style={{ fontFamily: "'Tajawal', sans-serif" }}>ملف الإنجاز المهني</h1>
                <p className="text-white/85 text-xs sm:text-sm mt-0.5">بناء ملف إنجاز رقمي منظم مع فهرس ورموز QR مستقلة</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="bg-white/15 backdrop-blur-sm rounded-xl px-3 py-1.5 sm:px-4 sm:py-2 text-center">
                <div className="text-lg sm:text-2xl font-black text-white leading-tight">{completionPercentage}%</div>
                <div className="text-[10px] text-white/80">اكتمال</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6">
        <div
          data-testid="portfolio-save-location-badge"
          className="mb-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-xs text-slate-800"
        >
          <div className="flex items-center gap-2 font-bold text-teal-900">
            {activeCloudWork ? <Cloud className="h-4 w-4 shrink-0 text-teal-700" /> : <HardDrive className="h-4 w-4 shrink-0 text-teal-700" />}
            <span>
              {activeCloudWork
                ? `حفظ محلي مشفر + مرتبط بسحابة أعمالي (#${activeCloudWork.id}: ${activeCloudWork.title})`
                : `حفظ محلي مشفر في المتصفح${lastSavedAt ? ` · ${new Date(lastSavedAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}` : ""}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("cloud")}
              className="min-h-11 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-bold text-teal-900 hover:bg-teal-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              {activeCloudWork ? "المزامنة السحابية" : "ربط بملف سحابي"}
            </button>
            {activeCloudWork ? (
              <Link
                href={`/work/${activeCloudWork.id}`}
                className="inline-flex min-h-11 items-center gap-1 px-1.5 font-bold text-teal-800 underline underline-offset-4"
              >
                فتح في أعمالي <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            ) : null}
          </div>
        </div>

        {/* Calm Top Readiness Summary (compact on mobile, expandable to full 7-item checklist) */}
        <section
          data-testid="portfolio-readiness-summary"
          className="mb-4 overflow-hidden rounded-xl border border-sky-200/80 bg-gradient-to-l from-sky-50 to-white p-3.5 sm:p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-100 text-sky-700"><ScanSearch className="h-5 w-5" /></div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900">جاهزية ملف الإنجاز</h2>
                  <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-black text-sky-800">{readiness.score}%</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">
                  {topMissingReadinessCheck
                    ? `الخطوة التالية: ${topMissingReadinessCheck.label}`
                    : "جميع عناصر الجاهزية الأساسية مكتملة وجاهزة للتصدير."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {topMissingReadinessCheck && (
                <button
                  type="button"
                  onClick={() => setActiveTab(topMissingReadinessCheck.tab)}
                  className="inline-flex min-h-11 items-center rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  استكمل الآن
                </button>
              )}
              <button
                type="button"
                data-testid="portfolio-readiness-toggle"
                aria-expanded={readinessExpanded}
                onClick={() => setReadinessExpanded((prev) => !prev)}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-bold text-sky-900 hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
              >
                <span>{readinessExpanded ? "إخفاء التفاصيل" : `تفاصيل الجاهزية (${readiness.checks.length})`}</span>
                <ChevronDown className={`h-4 w-4 transition-transform ${readinessExpanded ? "rotate-180" : ""}`} />
              </button>
            </div>
          </div>
          {readinessExpanded && (
            <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {readiness.checks.map((check) => (
                <button key={check.id} type="button" onClick={() => setActiveTab(check.tab)} className={`flex min-h-11 items-start gap-1.5 rounded-lg border px-2.5 py-2 text-right transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${check.complete ? "border-emerald-100 bg-emerald-50/70" : "border-amber-100 bg-amber-50/60 hover:border-amber-300"}`}>
                  {check.complete ? <CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />}
                  <span><span className="block text-[11px] font-semibold text-slate-700">{check.label}</span>{!check.complete && <span className="mt-0.5 block text-[10px] leading-4 text-slate-500">{check.recommendation}</span>}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Theme Selector & AI Proposal Row */}
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1 min-w-0">
            <TemplateSelector selectedTheme={selectedTheme} onThemeChange={setSelectedTheme} selectedFont={selectedFont} onFontChange={setSelectedFont} compact />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button onClick={handleAIGenerate} variant="outline" disabled={aiLoading}
              className="min-h-11 gap-1.5 border-purple-200 text-purple-700 hover:bg-purple-50">
              {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {aiLoading ? "جاري الاقتراح..." : "اقتراح أهداف تطوير"}
            </Button>
          </div>
        </div>

        {goalProposal && <section aria-labelledby="goal-proposal-heading" className="mb-4 space-y-3 rounded-xl border border-purple-200 bg-white p-4">
          <h2 id="goal-proposal-heading" className="font-bold">مراجعة أهداف التطوير المقترحة</h2>
          <p className="text-sm text-muted-foreground">عدّل المسودة ثم اعتمد ما يناسبك. الاقتراح لا يثبت الحصول على شهادة أو تنفيذ نشاط.</p>
          <label className="block text-sm" htmlFor="goal-proposal">الأهداف المقترحة</label>
          <textarea id="goal-proposal" value={goalProposal} onChange={event => setGoalProposal(event.target.value)} maxLength={10000} className="min-h-36 w-full rounded-md border bg-background p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" onClick={applyGoalProposal}>إضافة الأهداف بعد المراجعة</Button>
            <Button type="button" className="min-h-11" variant="outline" onClick={() => setGoalProposal("")}>رفض الاقتراح</Button>
          </div>
        </section>}

        <div className="flex flex-col lg:flex-row gap-4 lg:gap-6">
          {/* Tabs: horizontal scrollable pills on mobile, vertical sticky nav on desktop */}
          <div className="lg:w-56 shrink-0">
            <div className="bg-white rounded-xl border border-gray-200 p-2 lg:sticky lg:top-4">
              <div
                className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0"
                style={{ scrollbarWidth: "none" }}
                role="tablist"
                aria-label="أقسام ملف الإنجاز"
              >
                {TABS.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveTab(tab.id)}
                      className={`min-h-11 shrink-0 whitespace-nowrap lg:w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-xs sm:text-sm font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${isActive ? "bg-teal-700 text-white lg:bg-teal-50 lg:text-teal-800" : "bg-slate-50 text-gray-700 hover:bg-gray-100 lg:bg-transparent"}`}
                    >
                      <Icon className="w-4 h-4 shrink-0" /> {tab.label}
                    </button>
                  );
                })}
              </div>
              <hr className="my-2 hidden border-gray-100 lg:block" />
              <Button onClick={handleSave} variant="outline" className="mt-2 lg:mt-0 min-h-11 w-full text-sm gap-2"><Save className="w-4 h-4" /> حفظ المسودة</Button>
            </div>
          </div>

          {/* Main content */}
          <div className="flex-1 min-w-0">
            <>
              {/* Personal Info Tab */}
              {activeTab === "personal" && (
                <div key="personal">
                  <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
                    <h2 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                      <User className="w-5 h-5 text-teal-600" /> البيانات الشخصية
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {([
                        { key: "fullName" as const, label: "الاسم الكامل", placeholder: "أدخل الاسم الرباعي" },
                        { key: "jobTitle" as const, label: "المسمى الوظيفي", placeholder: "معلم / مشرف / مدير المدرسة" },
                        { key: "school" as const, label: "المدرسة / الجهة", placeholder: "اسم المدرسة أو الجهة" },
                        { key: "department" as const, label: "القسم / التخصص", placeholder: "القسم أو التخصص" },
                        { key: "qualification" as const, label: "المؤهل العلمي", placeholder: "بكالوريوس / ماجستير / دكتوراه" },
                        { key: "experience" as const, label: "سنوات الخبرة", placeholder: "عدد سنوات الخبرة" },
                        { key: "email" as const, label: "البريد الإلكتروني", placeholder: "example@email.com" },
                        { key: "phone" as const, label: "رقم الهاتف", placeholder: "05xxxxxxxx" },
                      ]).map((field) => (
                        <div key={field.key}>
                          <label htmlFor={`portfolio-personal-${field.key}`} className="block text-xs font-bold text-gray-700 mb-1">{field.label}</label>
                          <input
                            id={`portfolio-personal-${field.key}`}
                            type="text"
                            value={data.personalInfo[field.key]}
                            onChange={(e) => updatePersonal(field.key, e.target.value)}
                            placeholder={field.placeholder}
                            className="min-h-11 w-full px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Certificates Tab */}
              {activeTab === "certificates" && (
                <div key="certificates">
                  <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                        <GraduationCap className="w-5 h-5 text-teal-600" /> الدورات والشهادات ({data.certificates.length})
                      </h2>
                      <Button onClick={addCertificate} size="sm" className="min-h-11 gap-1 bg-teal-700 hover:bg-teal-800 text-white"><Plus className="w-4 h-4" /> إضافة</Button>
                    </div>
                    {data.certificates.length === 0 ? (
                      <div className="text-center py-12 text-gray-400">
                        <GraduationCap className="w-10 h-10 mx-auto mb-2 opacity-30" />
                        <p className="text-sm">لا توجد دورات مضافة بعد</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {data.certificates.map((cert, index) => (
                          <div key={cert.id} className="border border-gray-100 rounded-lg p-4 hover:border-gray-200 transition-colors">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                              <span className="text-xs font-bold text-gray-500">شهادة #{index + 1}</span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {CERT_TYPES.map((t) => (
                                  <button type="button" key={t.value} onClick={() => updateCertificate(cert.id, "type", t.value)}
                                    className={`min-h-9 px-2.5 py-1 rounded-full text-xs font-medium transition-all ${cert.type === t.value ? "text-white" : "bg-gray-100 text-gray-600"}`}
                                    style={cert.type === t.value ? { backgroundColor: t.color } : {}}>
                                    {t.label}
                                  </button>
                                ))}
                                <button type="button" aria-label={`حذف الشهادة رقم ${index + 1}`} onClick={() => removeCertificate(cert.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"><Trash2 className="w-4 h-4" /></button>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <input type="text" aria-label={`اسم الدورة أو الشهادة رقم ${index + 1}`} value={cert.title} onChange={(e) => updateCertificate(cert.id, "title", e.target.value)} placeholder="اسم الدورة / الشهادة"
                                className="min-h-11 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <input type="text" aria-label={`الجهة المانحة للشهادة رقم ${index + 1}`} value={cert.issuer} onChange={(e) => updateCertificate(cert.id, "issuer", e.target.value)} placeholder="الجهة المانحة"
                                className="min-h-11 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <input type="text" aria-label={`تاريخ الشهادة رقم ${index + 1}`} value={cert.date} onChange={(e) => updateCertificate(cert.id, "date", e.target.value)} placeholder="التاريخ (مثال: 1445/06)"
                                className="min-h-11 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <input type="text" aria-label={`عدد ساعات الشهادة رقم ${index + 1}`} value={cert.hours} onChange={(e) => updateCertificate(cert.id, "hours", e.target.value)} placeholder="عدد الساعات"
                                className="min-h-11 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Achievements Tab */}
              {activeTab === "achievements" && (
                <div key="achievements">
                  <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                        <Award className="w-5 h-5 text-teal-600" /> الإنجازات والجوائز ({data.achievements.length})
                      </h2>
                      <Button onClick={addAchievement} size="sm" className="min-h-11 gap-1 bg-teal-700 hover:bg-teal-800 text-white"><Plus className="w-4 h-4" /> إضافة</Button>
                    </div>
                    {data.achievements.length === 0 ? (
                      <div className="text-center py-12 text-gray-400">
                        <Award className="w-10 h-10 mx-auto mb-2 opacity-30" />
                        <p className="text-sm">لا توجد إنجازات مضافة بعد</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {data.achievements.map((ach, index) => (
                          <div key={ach.id} className="border border-gray-100 rounded-lg p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                              <span className="text-xs font-bold text-gray-500">إنجاز #{index + 1}</span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {ACHIEVEMENT_CATS.map((c) => (
                                  <button type="button" key={c.value} onClick={() => updateAchievement(ach.id, "category", c.value)}
                                    className={`min-h-9 px-2.5 py-1 rounded-full text-xs font-medium transition-all ${ach.category === c.value ? "text-white" : "bg-gray-100 text-gray-600"}`}
                                    style={ach.category === c.value ? { backgroundColor: c.color } : {}}>
                                    {c.label}
                                  </button>
                                ))}
                                <button type="button" aria-label={`حذف الإنجاز رقم ${index + 1}`} onClick={() => removeAchievement(ach.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"><Trash2 className="w-4 h-4" /></button>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <input type="text" aria-label={`عنوان الإنجاز رقم ${index + 1}`} value={ach.title} onChange={(e) => updateAchievement(ach.id, "title", e.target.value)} placeholder="عنوان الإنجاز"
                                className="min-h-11 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <input type="text" aria-label={`تاريخ الإنجاز رقم ${index + 1}`} value={ach.date} onChange={(e) => updateAchievement(ach.id, "date", e.target.value)} placeholder="التاريخ"
                                className="min-h-11 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <textarea aria-label={`وصف الإنجاز رقم ${index + 1}`} value={ach.description} onChange={(e) => updateAchievement(ach.id, "description", e.target.value)} placeholder="وصف الإنجاز" rows={2}
                                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 md:col-span-2 resize-y" />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Activities Tab */}
              {activeTab === "activities" && (
                <div key="activities">
                  <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                        <Target className="w-5 h-5 text-teal-600" /> الأنشطة والمبادرات ({data.activities.length})
                      </h2>
                      <Button onClick={addActivity} size="sm" className="min-h-11 gap-1 bg-teal-700 hover:bg-teal-800 text-white"><Plus className="w-4 h-4" /> إضافة</Button>
                    </div>
                    {data.activities.length === 0 ? (
                      <div className="text-center py-12 text-gray-400">
                        <Target className="w-10 h-10 mx-auto mb-2 opacity-30" />
                        <p className="text-sm">لا توجد أنشطة مضافة بعد</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {data.activities.map((act, index) => (
                          <div key={act.id} className="border border-gray-100 rounded-lg p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                              <span className="text-xs font-bold text-gray-500">نشاط #{index + 1}</span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {ACTIVITY_TYPES.map((t) => (
                                  <button type="button" key={t.value} onClick={() => updateActivity(act.id, "type", t.value)}
                                    className={`min-h-9 px-2.5 py-1 rounded-full text-xs font-medium transition-all ${act.type === t.value ? "bg-teal-100 text-teal-800" : "bg-gray-100 text-gray-600"}`}>
                                    {t.label}
                                  </button>
                                ))}
                                <button type="button" aria-label={`حذف النشاط رقم ${index + 1}`} onClick={() => removeActivity(act.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"><Trash2 className="w-4 h-4" /></button>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <input type="text" aria-label={`عنوان النشاط رقم ${index + 1}`} value={act.title} onChange={(e) => updateActivity(act.id, "title", e.target.value)} placeholder="عنوان النشاط"
                                className="min-h-11 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <input type="text" aria-label={`تاريخ النشاط رقم ${index + 1}`} value={act.date} onChange={(e) => updateActivity(act.id, "date", e.target.value)} placeholder="التاريخ"
                                className="min-h-11 w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <textarea aria-label={`وصف النشاط رقم ${index + 1}`} value={act.description} onChange={(e) => updateActivity(act.id, "description", e.target.value)} placeholder="وصف النشاط" rows={2}
                                className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 md:col-span-2 resize-y" />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Evidences Tab */}
              {activeTab === "evidences" && (
                <div key="evidences">
                  <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
                      <div>
                        <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                          <FolderOpen className="w-5 h-5 text-teal-600" /> الشواهد والمرفقات ({data.evidences.length})
                        </h2>
                        <p className="mt-1 text-xs text-gray-500">ارفع ملفاً عبر مكتبة الشواهد أو أضف رابطاً موثقاً يظهر داخل ملف الإنجاز.</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <span role="status" aria-disabled="true" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-500">
                          رفع شاهد متوقف
                        </span>
                        <Button onClick={addEvidence} size="sm" variant="outline" className="min-h-11 gap-1"><Link2 className="h-4 w-4" />إضافة رابط</Button>
                      </div>
                    </div>
                    <LegacyUploadNotice />
                    <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-800">{LEGACY_UPLOAD_MESSAGE} يمكنك إضافة رابط يدوي، أو استخدام مكتبة الشواهد للرفع والفحص.</div>
                    {data.evidences.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-teal-200 bg-teal-50/40 py-12 text-center text-gray-400">
                        <FileText className="mx-auto mb-2 h-10 w-10 opacity-30" />
                        <p className="text-sm">لا توجد شواهد مضافة بعد</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {data.evidences.map((evidence, index) => {
                          const safeEvidenceUrl = safeExternalHttpUrl(evidence.url);
                          return (
                          <div key={evidence.id} className="rounded-xl border border-gray-100 p-4 transition-colors hover:border-teal-200">
                            <div className="mb-3 flex items-center justify-between">
                              <span className="text-xs font-bold text-gray-500">شاهد #{index + 1}</span>
                              <div className="flex items-center gap-1">
                                {safeEvidenceUrl ? (
                                  <a href={safeEvidenceUrl} target="_blank" rel="noopener noreferrer" aria-label={`فتح رابط الشاهد رقم ${index + 1}`} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-teal-600 hover:bg-teal-50" title="فتح الشاهد"><Link2 className="h-4 w-4" /></a>
                                ) : evidence.url ? (
                                  <span className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-amber-700 bg-amber-50">رابط غير صالح</span>
                                ) : null}
                                <button type="button" aria-label={`حذف الشاهد رقم ${index + 1}`} onClick={() => removeEvidence(evidence.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-red-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"><Trash2 className="h-4 w-4" /></button>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                              <input type="text" aria-label={`عنوان الشاهد رقم ${index + 1}`} value={evidence.title} onChange={(event) => updateEvidence(evidence.id, "title", event.target.value)} placeholder="عنوان الشاهد" className="min-h-11 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <input type="url" aria-label={`رابط الشاهد رقم ${index + 1}`} value={evidence.url} onChange={(event) => updateEvidence(evidence.id, "url", event.target.value)} placeholder="رابط الشاهد أو الملف" dir="ltr" className="min-h-11 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                              <textarea aria-label={`وصف الشاهد رقم ${index + 1}`} value={evidence.description} onChange={(event) => updateEvidence(evidence.id, "description", event.target.value)} placeholder="وصف موجز لما يثبت هذا الشاهد" rows={2} className="w-full resize-y rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 md:col-span-2" />
                            </div>
                            {evidence.fileName && <p className="mt-2 text-[11px] text-gray-500">الملف المرفوع: {evidence.fileName}</p>}
                          </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Goals Tab */}
              {activeTab === "goals" && (
                <div key="goals">
                  <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                        <Sparkles className="w-5 h-5 text-teal-600" /> الأهداف المهنية ({data.goals.filter(g => g.trim()).length})
                      </h2>
                      <Button onClick={addGoal} size="sm" className="min-h-11 gap-1 bg-teal-700 hover:bg-teal-800 text-white"><Plus className="w-4 h-4" /> إضافة هدف</Button>
                    </div>
                    <div className="space-y-3">
                      {data.goals.map((goal, index) => (
                        <div key={index} className="flex items-center gap-2">
                          <span className="text-xs font-bold text-teal-700 shrink-0 w-7 h-7 rounded-full bg-teal-50 flex items-center justify-center">{index + 1}</span>
                          <input type="text" aria-label={`الهدف المهني رقم ${index + 1}`} value={goal} onChange={(e) => updateGoal(index, e.target.value)} placeholder="اكتب هدفاً مهنياً..."
                            className="min-h-11 flex-1 px-3 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20" />
                          {data.goals.length > 1 && (
                            <button type="button" aria-label={`حذف الهدف رقم ${index + 1}`} onClick={() => removeGoal(index)} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"><Trash2 className="w-4 h-4" /></button>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="mt-4">
                      <label htmlFor="portfolio-additional-notes" className="block text-xs font-bold text-gray-700 mb-1">ملاحظات إضافية</label>
                      <textarea id="portfolio-additional-notes" value={data.notes} onChange={(e) => updateData((prev) => ({ ...prev, notes: e.target.value }))} placeholder="أي ملاحظات أو معلومات إضافية..."
                        rows={4} className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/20 resize-y" />
                    </div>
                  </div>
                </div>
              )}

              {/* Cloud Sync Tab */}
              {activeTab === "cloud" && (
                <div key="cloud" className="space-y-4">
                  <div className="bg-white rounded-xl border border-teal-200 p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                          <Cloud className="w-5 h-5 text-teal-600" /> المزامنة والربط مع ملف الإنجاز السحابي (النواة)
                        </h2>
                        <p className="mt-1 text-xs leading-6 text-slate-600">
                          الاستيراد إلى مساحة العمل اختياري ومباشر: يحتفظ هذا المنشئ بنسختك المحلية المشفرة، ويمكنك ربطه بملف إنجاز سحابي لتثبيت النسخ الرسمية وربط الشواهد من المكتبة.
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={isSyncingCloud}
                        onClick={() => void handleCreateCloudPortfolio()}
                        className="gap-1.5 bg-teal-700 hover:bg-teal-800 text-white"
                      >
                        {isSyncingCloud ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                        إنشاء ملف إنجاز سحابي جديد
                      </Button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                      <label className="block text-xs font-bold text-slate-700">
                        ملف الإنجاز السحابي المرتبط
                        <select
                          aria-label="اختر ملف إنجاز سحابي"
                          value={linkedWorkId ?? ""}
                          onChange={event => setLinkedWorkId(Number(event.target.value) || null)}
                          className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal"
                        >
                          <option value="">غير مرتبط (حفظ محلي فقط)</option>
                          {portfolioWorks.map(work => (
                            <option key={work.id} value={work.id}>
                              #{work.id} — {work.title} ({work.ownerType === "personal" ? "شخصي" : "مدرسي"})
                            </option>
                          ))}
                        </select>
                      </label>
                      {activeCloudWork && (
                        <Link
                          href={`/work/${activeCloudWork.id}`}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900 hover:bg-teal-100"
                        >
                          فتح في أعمالي <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      )}
                    </div>

                    {(data.personalInfo.email.trim() || data.personalInfo.phone.trim()) && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950">
                        <p className="font-bold">تنبيه خصوصية البيانات الشخصية (PII)</p>
                        <p className="mt-1 leading-5">
                          تحتوي مسودتك المحلية على بريد إلكتروني أو رقم هاتف. يتم استثناء بيانات الاتصال افتراضيًا عند الاستيراد إلى النواة السحابية ما لم توافق صراحةً أدناه.
                        </p>
                        <label className="mt-2 inline-flex cursor-pointer items-center gap-2 font-bold">
                          <input
                            type="checkbox"
                            checked={includeContactPii}
                            onChange={event => setIncludeContactPii(event.target.checked)}
                            className="h-4 w-4 accent-teal-700"
                          />
                          تضمين البريد الإلكتروني ورقم الهاتف في المقدمة السحابية
                        </label>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isSyncingCloud}
                        onClick={() => void handleImportToCloud()}
                        className="gap-2 border-teal-300 text-teal-900 hover:bg-teal-50"
                      >
                        {isSyncingCloud ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
                        استيراد المسودة المحلية إلى الملف السحابي
                      </Button>
                    </div>
                  </div>

                  {activeCloudWork ? (
                    <PortfolioReferencePanel
                      workId={activeCloudWork.id}
                      ownerType={activeCloudWork.ownerType}
                      ownerOrganizationId={activeCloudWork.ownerOrganizationId ?? null}
                      canWrite={(activeWorkDetailQuery.data?.viewerCanWrite ?? activeCloudWork.ownerType === "personal") && activeCloudWork.status !== "archived"}
                    />
                  ) : (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-600">
                      اختر ملف إنجاز سحابيًا أو أنشئ ملفًا جديدًا أعلاه لتفعيل <span className="font-bold">لوحة ملف الإنجاز المرجعي</span> وتثبيت النسخ الرسمية.
                    </div>
                  )}
                </div>
              )}

              {/* Preview Tab */}
              {activeTab === "preview" && (
                <div key="preview"
                  className={fullscreen ? "fixed inset-0 z-50 bg-gray-100 overflow-auto" : "space-y-4"}>
                  {/* Dual-Access Share & Supervisor Mode Panel */}
                  {!fullscreen && (
                    <section
                      aria-label="مشاركة مزدوجة: قسم عام + قسم محمي برمز PIN"
                      data-testid="portfolio-dual-access-panel"
                      className="rounded-xl border border-teal-200 bg-white p-4 sm:p-5 shadow-sm space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                            <QrCode className="h-5 w-5" />
                          </div>
                          <div>
                            <h2 className="text-sm sm:text-base font-extrabold text-slate-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                              مشاركة مزدوجة: قسم عام + قسم محمي برمز PIN
                            </h2>
                            <p className="mt-0.5 text-xs text-slate-500">
                              اختر بين مشاركة ملخص عام مفتوح أو ملف إنجاز كامل محمي برمز PIN متوافق مع آلية التحقق الموثقة.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSupervisorReadOnly((prev) => !prev)}
                          aria-pressed={supervisorReadOnly}
                          data-testid="supervisor-readonly-toggle"
                          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
                            supervisorReadOnly
                              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          وضع عرض مشرف دعم التميز (للقراءة فقط)
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => setShareAccessMode("public_summary")}
                          aria-pressed={shareAccessMode === "public_summary"}
                          className={`flex items-start gap-2.5 rounded-xl border p-3 text-right transition-all ${
                            shareAccessMode === "public_summary"
                              ? "border-teal-500 bg-teal-50/70 ring-2 ring-teal-500/20"
                              : "border-slate-200 bg-white hover:border-slate-300"
                          }`}
                        >
                          <Globe className={`mt-0.5 h-4 w-4 shrink-0 ${shareAccessMode === "public_summary" ? "text-teal-700" : "text-slate-400"}`} />
                          <div>
                            <p className="text-xs font-extrabold text-slate-900">قسم عام (ملخص مفتوح)</p>
                            <p className="mt-0.5 text-[11px] leading-5 text-slate-600">
                              يعرض ملخص الهوية المهنية والبنود العامة المنتقاة دون الحاجة لرمز PIN.
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setShareAccessMode("pin_protected")}
                          aria-pressed={shareAccessMode === "pin_protected"}
                          className={`flex items-start gap-2.5 rounded-xl border p-3 text-right transition-all ${
                            shareAccessMode === "pin_protected"
                              ? "border-amber-500 bg-amber-50/70 ring-2 ring-amber-500/20"
                              : "border-slate-200 bg-white hover:border-slate-300"
                          }`}
                        >
                          <LockKeyhole className={`mt-0.5 h-4 w-4 shrink-0 ${shareAccessMode === "pin_protected" ? "text-amber-700" : "text-slate-400"}`} />
                          <div>
                            <p className="text-xs font-extrabold text-slate-900">قسم محمي برمز PIN (ملف كامل)</p>
                            <p className="mt-0.5 text-[11px] leading-5 text-slate-600">
                              يفتح كامل ملف الإنجاز والشواهد بعد إدخال رمز PIN المعتمد (مشفر عبر الخادم).
                            </p>
                          </div>
                        </button>
                      </div>

                      {shareAccessMode === "pin_protected" && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                          <label htmlFor="portfolio-share-pin" className="block text-xs font-bold text-slate-800">
                            رمز PIN / كلمة مرور القسم المحمي (6 أحرف أو أرقام فأكثر)
                          </label>
                          <div className="relative mt-1.5">
                            <KeyRound className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                            <input
                              id="portfolio-share-pin"
                              type="password"
                              value={sharePin}
                              onChange={(event) => setSharePin(event.target.value)}
                              autoComplete="new-password"
                              maxLength={64}
                              placeholder="أدخل رمز PIN أو كلمة مرور (6+ أحرف/أرقام)"
                              className="w-full rounded-lg border border-amber-300 bg-white py-2 pl-3 pr-9 text-xs outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20"
                            />
                          </div>
                          {sharePin.trim().length > 0 && sharePin.trim().length < 6 && (
                            <p role="alert" className="mt-1.5 text-[11px] font-bold text-amber-800">
                              يجب أن لا يقل رمز PIN عن 6 أحرف أو أرقام ليتوافق مع التشفير الآمن.
                            </p>
                          )}
                        </div>
                      )}

                      {/* فحص ما قبل المشاركة وتحديد المستلم والبنود صراحةً (A21) */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-3">
                        <div>
                          <label htmlFor="portfolio-share-recipient" className="block text-xs font-bold text-slate-800 mb-1">
                            المستلم والغرض من المشاركة (إلزامي)
                          </label>
                          <input
                            id="portfolio-share-recipient"
                            type="text"
                            value={shareRecipientLabel}
                            onChange={(e) => setShareRecipientLabel(e.target.value)}
                            placeholder="مثال: قائدة المدرسة — مراجعة المعيار الثالث / مشرف دعم التميز"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-teal-500"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <span className="text-xs font-bold text-slate-800">
                              اختيار البنود المصرح بمشاركتها ({selectedShareEntryIds.length} / {cloudEntries.length})
                            </span>
                            {cloudEntries.length > 0 && (
                              <div className="flex items-center gap-2 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setSelectedShareEntryIds(cloudEntries.map(e => e.id))}
                                  className="text-teal-700 underline"
                                >
                                  تحديد الكل
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSelectedShareEntryIds([])}
                                  className="text-slate-500 underline"
                                >
                                  إلغاء التحديد
                                </button>
                              </div>
                            )}
                          </div>
                          {cloudEntries.length === 0 ? (
                            <p className="text-[11px] text-slate-500">
                              لا توجد بنود مرتبطة بالسحابة بعد. انتقل إلى تبويب «المزامنة والنسخ السحابي» لإضافة الشواهد وتثبيت نسخة.
                            </p>
                          ) : (
                            <div className="max-h-36 overflow-y-auto space-y-1.5 rounded-lg border border-slate-200 bg-white p-2">
                              {cloudEntries.map(entry => (
                                <label key={entry.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={selectedShareEntryIds.includes(entry.id)}
                                    onChange={() => toggleShareEntrySelection(entry.id)}
                                    className="rounded border-slate-300 text-teal-600"
                                  />
                                  <span className="truncate font-medium">{entry.sectionTitle || entry.id}</span>
                                  <span className="text-[10px] text-slate-400">({entry.kind === "work" ? "تقرير" : "شاهد"} #{entry.refId})</span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>

                        <label className="flex items-start gap-2 text-[11px] text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={destinationRightsConfirmed}
                            onChange={(e) => setDestinationRightsConfirmed(e.target.checked)}
                            className="mt-0.5 rounded border-slate-300 text-teal-600"
                          />
                          <span>أؤكد أن البنود المختارة فقط هي المصرح بها لهذا المستلم ولا تتضمن بيانات خاصة بغير المعنيين.</span>
                        </label>

                        {!sharePreflight.readyToShare && (
                          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-950 space-y-1.5">
                            <p className="font-bold">فحص جاهزية المشاركة قبل الإصدار:</p>
                            <ul className="list-disc pr-4 space-y-0.5">
                              {sharePreflight.blockingIssues.map((issue, idx) => (
                                <li key={idx}>{issue}</li>
                              ))}
                            </ul>
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setActiveTab("cloud")}
                                className="rounded border border-amber-300 bg-white px-2 py-1 text-[10px] font-bold text-amber-900"
                              >
                                إصلاح البنود في السحابة
                              </button>
                              {sharePreflight.unavailableItemIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={handleOmitUnavailableShareItems}
                                  className="rounded border border-amber-300 bg-white px-2 py-1 text-[10px] font-bold text-amber-900"
                                >
                                  استثناء البنود غير المتاحة
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => toast.info("تم الإبقاء على الملف كمسودة خاصة دون مشاركة.")}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-bold text-slate-700"
                              >
                                الإبقاء كمسودة فقط
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {activeCloudWork ? (
                            <Button
                              type="button"
                              size="sm"
                              disabled={
                                createDualShareMutation.isPending ||
                                !sharePreflight.readyToShare ||
                                (shareAccessMode === "pin_protected" && sharePin.trim().length < 6)
                              }
                              onClick={() => void handleCreateDualShare()}
                              className="gap-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs"
                            >
                              {createDualShareMutation.isPending ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : shareAccessMode === "pin_protected" ? (
                                <LockKeyhole className="h-3.5 w-3.5" />
                              ) : (
                                <Globe className="h-3.5 w-3.5" />
                              )}
                              {shareAccessMode === "pin_protected"
                                ? "توليد رابط القسم المحمي برمز PIN"
                                : "توليد رابط القسم العام"}
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setActiveTab("cloud")}
                              className="gap-1.5 border-teal-300 text-teal-800 hover:bg-teal-50 text-xs"
                            >
                              <Cloud className="h-3.5 w-3.5" />
                              ربط بالسحابة لتوليد رابط مشاركة موثق
                            </Button>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                          <ListOrdered className="h-3.5 w-3.5 text-teal-600" />
                          الفهرس التفاعلي ورموز QR لكل معيار مفعّلة في المعاينة والطباعة
                        </span>
                      </div>

                      {generatedShareUrl && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-emerald-900">
                              <span>
                                {generatedShareMode === "pin_protected"
                                  ? "رابط القسم المحمي برمز PIN:"
                                  : "رابط القسم العام:"}
                              </span>
                              {generatedShareSupervisorMode && (
                                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] text-emerald-800 border border-emerald-200">
                                  وضع مشرف دعم التميز (للقراءة فقط)
                                </span>
                              )}
                            </div>
                            <p className="mt-1 truncate font-mono text-xs text-slate-800" dir="ltr">
                              {generatedShareUrl}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void handleCopyDualShareUrl()}
                            className="gap-1.5 border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100 text-xs shrink-0"
                          >
                            {shareUrlCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                            {shareUrlCopied ? "تم النسخ" : "نسخ الرابط"}
                          </Button>
                        </div>
                      )}

                      {/* F09 / V13: Independent per-criterion revocable QR grants */}
                      {activeCloudWork && (
                        <div
                          data-testid="criterion-independent-grants-panel"
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800">
                              رموز QR مستقلة وقابلة للإبطال الفردي لكل قسم / معيار
                            </span>
                            <span className="text-[11px] text-slate-500">
                              إبطال رابط قسم واحد لا يعطّل روابط بقية الأقسام
                            </span>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {(
                              [
                                { id: "personal", title: "الهوية المهنية" },
                                { id: "certificates", title: "الدورات والشهادات" },
                                { id: "achievements", title: "الإنجازات والجوائز" },
                                { id: "activities", title: "الأنشطة والمبادرات" },
                                { id: "evidences", title: "الشواهد والمرفقات" },
                                { id: "goals", title: "الأهداف المهنية" },
                              ] as const
                            ).map(sec => {
                              const grant = criterionShareGrants[sec.id];
                              const activeGrant = grant && !grant.revoked;
                              return (
                                <div
                                  key={sec.id}
                                  data-testid={`criterion-grant-card-${sec.id}`}
                                  className="rounded-lg border border-slate-200 bg-white p-2.5 flex flex-col justify-between gap-2"
                                >
                                  <div>
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-xs font-bold text-slate-900">{sec.title}</span>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                          activeGrant
                                            ? "bg-emerald-50 text-emerald-700"
                                            : grant?.revoked
                                              ? "bg-rose-50 text-rose-700"
                                              : "bg-slate-100 text-slate-500"
                                        }`}
                                      >
                                        {activeGrant ? "نشط" : grant?.revoked ? "مُبطل" : "غير مُصدر"}
                                      </span>
                                    </div>
                                    {activeGrant && (
                                      <a
                                        href={grant.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        dir="ltr"
                                        className="mt-1 block truncate font-mono text-[10px] text-teal-700 underline"
                                      >
                                        {grant.url}
                                      </a>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={issuingCriterionId === sec.id}
                                      onClick={() => void handleIssueCriterionGrant(sec.id, sec.title)}
                                      className="flex-1 rounded-md bg-teal-700 px-2 py-1 text-[11px] font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                                    >
                                      {issuingCriterionId === sec.id ? "جاري الإصدار..." : activeGrant ? "إعادة إصدار" : "إصدار QR مستقل"}
                                    </button>
                                    {activeGrant && (
                                      <button
                                        type="button"
                                        onClick={() => void handleRevokeCriterionGrant(sec.id, sec.title)}
                                        className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
                                      >
                                        إبطال
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </section>
                  )}

                  <div>
                  <div className={`bg-white border-b border-gray-200 ${fullscreen ? "sticky top-0 z-10 shadow-sm" : "rounded-t-xl border border-gray-200"}`}>
                    <div className="flex flex-wrap items-center justify-between px-3 sm:px-4 py-2 sm:py-3 gap-2">
                      <div className="flex items-center gap-2 sm:gap-3">
                        {fullscreen && <button type="button" aria-label="الخروج من ملء الشاشة" onClick={() => setFullscreen(false)} className="text-gray-400 hover:text-gray-600"><ArrowLeft className="w-5 h-5" /></button>}
                        <Eye className="w-4 h-4 text-teal-500 hidden sm:block" />
                        <span className="text-xs sm:text-sm font-semibold text-gray-800" style={{ fontFamily: "'Tajawal', sans-serif" }}>معاينة ملف الإنجاز</span>
                        {supervisorReadOnly && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            <ShieldCheck className="h-3 w-3" /> وضع عرض مشرف دعم التميز (للقراءة فقط)
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <Button size="sm" onClick={handlePrint} className="min-h-11 gap-1.5 text-xs bg-slate-900 hover:bg-slate-800 text-white">
                          <Printer className="w-3.5 h-3.5" />
                          <span className="sm:hidden">طباعة A4 + QR</span>
                          <span className="hidden sm:inline">طباعة / تصدير ملف الإنجاز التفاعلي (A4 + فهرس + QR)</span>
                        </Button>
                        <Button size="sm" onClick={handleExportPDF} disabled={exporting} className="min-h-11 gap-1 sm:gap-1.5 text-xs bg-teal-700 hover:bg-teal-800 text-white">
                          {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
                          <span className="hidden sm:inline">{exporting ? 'جاري التصدير...' : 'تصدير PDF'}</span>
                          <span className="sm:hidden">PDF</span>
                        </Button>
                        <Button variant="ghost" size="sm" aria-label="تبديل ملء الشاشة" onClick={() => setFullscreen(!fullscreen)} className="min-h-11 min-w-11 p-2">
                          {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                        </Button>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 pb-2 sm:pb-3 overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none' }}>
                      <div className="flex items-center gap-0.5 bg-white/90 backdrop-blur-sm border border-gray-200 rounded-lg shadow-sm px-1 py-0.5 shrink-0">
                        <button type="button" aria-label="تصغير المعاينة" onClick={zoomOut} className="min-h-10 min-w-10 inline-flex items-center justify-center hover:bg-gray-100 rounded-md transition-colors active:scale-95" title="تصغير">
                          <ZoomOut className="w-3.5 h-3.5 text-gray-600" />
                        </button>
                        <div className="px-1.5 min-w-[2.5rem] text-center">
                          <span className="text-[10px] font-mono text-gray-700 font-medium">{zoomLevel}%</span>
                        </div>
                        <button type="button" aria-label="تكبير المعاينة" onClick={zoomIn} className="min-h-10 min-w-10 inline-flex items-center justify-center hover:bg-gray-100 rounded-md transition-colors active:scale-95" title="تكبير">
                          <ZoomIn className="w-3.5 h-3.5 text-gray-600" />
                        </button>
                        <div className="w-px h-4 bg-gray-200 mx-0.5" />
                        <button type="button" aria-label="إعادة ضبط التكبير" onClick={resetZoom} className="min-h-10 min-w-10 inline-flex items-center justify-center hover:bg-gray-100 rounded-md transition-colors active:scale-95" title="إعادة الحجم الأصلي">
                          <RotateCcw className="w-3 h-3 text-gray-500" />
                        </button>
                      </div>
                      <Button variant="outline" size="sm" onClick={handlePrint} className="min-h-11 gap-1 text-xs shrink-0">
                        <Printer className="w-3.5 h-3.5" /><span className="hidden sm:inline">طباعة</span>
                      </Button>
                    </div>
                  </div>
                  {/* Preview Content - A4 مضغوط بـ transform: scale() */}
                  <div ref={previewContainerRef} className={`bg-gray-200 overflow-auto ${fullscreen ? "h-[calc(100vh-52px)]" : "max-h-[80vh] rounded-b-xl border-x border-b border-gray-200"}`} style={{ padding: '8px 4px', minHeight: '200px' }}>
                    <div style={{ width: `${wrapperWidth}px`, height: `${wrapperHeight}px`, margin: '0 auto', position: 'relative', overflow: 'hidden' }}>
                      <div style={{ width: `${A4_WIDTH_PX}px`, transformOrigin: 'top right', transform: `scale(${previewScale})`, transition: 'transform 0.15s ease-out' }}>
                        <div id="portfolio-preview-content" ref={previewPageRef} style={{ fontFamily: "'Cairo', sans-serif", direction: 'rtl', width: '210mm' }}>
                          <PortfolioPreview
                            data={data}
                            theme={selectedTheme}
                            fontFamily={selectedFont}
                            shareReferenceBaseUrl={shareReferenceBaseUrl}
                            criterionShareGrants={criterionShareGrants}
                            accessMode={shareAccessMode}
                            supervisorReadOnly={supervisorReadOnly}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                  </div>

                  {/* Post-Content Optional Professional Upgrade Designs & Hybrid Electronic Order Service (A33/A34/F10/V12) */}
                  {!fullscreen && (
                    <div className="rounded-xl border border-teal-200/80 bg-white p-4 shadow-sm space-y-3" data-testid="portfolio-upgrade-section">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900" style={{ fontFamily: "'Tajawal', sans-serif" }}>
                            خيارات الترقية الاحترافية والخدمة الإلكترونية (اختياري بعد تجهيز المحتوى)
                          </h3>
                          <p className="text-xs text-slate-500 mt-0.5">
                            عاين ملفك بأحد تصاميم الترقية الخمسة أو اطلب تجهيز PDF / موقع Google Sites هجين دون إعادة كتابة بياناتك.
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant={showUpgradePanel ? "outline" : "default"}
                          size="sm"
                          onClick={() => setShowUpgradePanel(prev => !prev)}
                          aria-expanded={showUpgradePanel}
                          data-testid="toggle-upgrade-panel-btn"
                          className={`min-h-11 gap-1.5 text-xs ${showUpgradePanel ? "border-teal-300 text-teal-800" : "bg-teal-700 hover:bg-teal-800 text-white"}`}
                        >
                          <Sparkles className="w-4 h-4" />
                          {showUpgradePanel ? "إخفاء خيارات الترقية" : "خيارات الترقية الاحترافية"}
                        </Button>
                      </div>
                      {showUpgradePanel && (
                        <UpgradeOrderCustomerPanel
                          defaultSchoolName={data.personalInfo.school}
                          defaultOwnerName={data.personalInfo.fullName}
                          sourceWorkIds={linkedWorkId ? [linkedWorkId] : []}
                          verifiedQrUrl={generatedShareUrl || ""}
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          </div>
        </div>
      </main>
      </div>
    </div>
  );
}
